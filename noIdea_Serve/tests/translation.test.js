require('../config/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
test('翻译：认证、接口错误、迁移幂等与账号模板', async t => {
  const database = `ownproject_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = await mysql.createConnection({ host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', socketPath: process.env.DB_SOCKET, multipleStatements: true });
  let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``); await admin.query(`USE \`${database}\``);
    await admin.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy.sql'), 'utf8')); process.env.DB_NAME = database;
    const models = require('../models'); sequelize = models.sequelize;
    await admin.query('INSERT INTO users (username,email,password,created_at) VALUES (?,?,?,NOW())', ['cara', 'translation@example.test', await require('bcryptjs').hash('test-password', 10)]);
    await require('../migrations/user-data')();
    const migrate = require('../migrations/translation');
    await t.test('只追加入口、并发与重复迁移不重复，原有书签不改动', async () => {
      const old = (await models.MenuList.findAll()).map(row => row.get({ plain: true }));
      assert.equal((await migrate()).added, 1);
      assert.deepEqual((await Promise.all([migrate(), migrate()])).map(result => result.added), [0, 0]);
      for (const row of old) assert.deepEqual((await models.MenuList.findByPk(row.id)).get({ plain: true }), row);
      assert.ok((await models.BookmarkTemplate.findByPk(1)).content.some(category => category.bookmarks.some(item => item.targetUrl === '/translation')));
    });
    const service = require('../services/translationService'); let mode = 'ok', calls = 0;
    service.translate = service.createTranslationService({ request: async text => { calls++; if (mode === 'quota') return { responseStatus: 429 }; if (mode === 'down') throw new Error('secret-network-detail'); return { responseStatus: 200, responseData: { translatedText: text === '你好' ? 'Hello' : 'World' } }; } }).translate;
    server = await new Promise(resolve => { const started = require('../app').app.listen(0, '127.0.0.1', () => resolve(started)); });
    const api = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (method, route, token, body) => {
      const response = await fetch(api + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, headers: response.headers, body: await response.json() };
    };
    const token = (await request('POST', '/users/login', null, { username: 'cara', password: 'test-password' })).body.token;
    await t.test('未登录拒绝，元数据包含语种和限制且不缓存；新账号继承入口', async () => {
      assert.equal((await request('POST', '/translation', null, { text: '你好', source: 'zh-CN', target: 'en' })).status, 401);
      assert.equal((await request('GET', '/translation/languages')).status, 401);
      const metadata = await request('GET', '/translation/languages', token);
      assert.equal(metadata.status, 200); assert.equal(metadata.body.data.maxLength, 1000); assert.ok(metadata.body.data.languages.some(item => item.code === 'ja')); assert.match(metadata.headers.get('cache-control'), /no-store/);
      await request('POST', '/users/register', null, { username: 'translation-bob', email: 'translation-bob@example.test', password: 'test-password' });
      const other = (await request('POST', '/users/login', null, { username: 'translation-bob', password: 'test-password' })).body.token;
      assert.ok((await request('GET', '/menu/getMenus', other)).body.data.some(menu => menu.menuLists.some(item => item.targetUrl === '/translation')));
    });
    await t.test('实际路由校验、按段合并、服务失败与额度不足有明确反馈，无伪造兜底', async () => {
      const body = { text: '你好\n\n世界', source: 'zh-CN', target: 'en' };
      assert.equal((await request('POST', '/translation', token, { ...body, url: 'http://127.0.0.1' })).status, 400); assert.equal(calls, 0);
      const result = await request('POST', '/translation', token, body); assert.equal(result.status, 200); assert.equal(result.body.data.text, 'Hello\n\nWorld'); assert.match(result.headers.get('cache-control'), /no-store/);
      assert.equal(result.body.data.historySaved, true);
      mode = 'quota'; const limited = await request('POST', '/translation', token, body); assert.equal(limited.status, 429); assert.match(limited.body.message, /额度/); assert.equal(limited.body.data, undefined);
      mode = 'down'; const unavailable = await request('POST', '/translation', token, body); assert.equal(unavailable.status, 502); assert.match(unavailable.body.message, /无法连接/); assert.ok(!unavailable.body.message.includes('secret-network-detail'));
      const history = await request('GET', '/translation/history', token);
      assert.equal(history.body.data.items.length, 1, '失败及额度不足不写历史');
      assert.equal(history.body.data.items[0].original, body.text);
      assert.equal(history.body.data.items[0].translated, 'Hello\n\nWorld');
    });
    await t.test('历史按账号保留最新50条，并发写入不越界，长译文不截断，取消不入库且可清空', async () => {
      const history = require('../services/translationHistoryService');
      const owner = await models.User.findOne({ where: { username: 'cara' } });
      for (let index = 0; index < 45; index++) await history.record(owner.id, { text: `原文${index}` }, { text: `译文${index}`, source: 'zh-CN', target: 'en', provider: 'MyMemory' });
      await Promise.all(Array.from({ length: 10 }, (_, index) => history.record(owner.id, { text: `并发原文${index}` }, { text: '译'.repeat(24000), source: 'zh-CN', target: 'en', provider: 'MyMemory' })));
      const response = await request('GET', '/translation/history', token);
      assert.equal(response.body.data.limit, 50); assert.equal(response.body.data.items.length, 50);
      assert.equal(response.body.data.items[0].translated.length, 24000);
      assert.equal(await models.TranslationHistory.count({ where: { user_id: owner.id } }), 50);
      assert.ok(!response.body.data.items.some(item => item.original === '你好\n\n世界'));
      const controller = new AbortController(); controller.abort();
      await assert.rejects(history.record(owner.id, { text: '已取消' }, { text: '不应保存', source: 'zh-CN', target: 'en', provider: 'MyMemory' }, controller.signal));
      assert.equal(await models.TranslationHistory.count({ where: { user_id: owner.id } }), 50);
      const bob = (await request('POST', '/users/login', null, { username: 'translation-bob', password: 'test-password' })).body.token;
      assert.equal((await request('GET', '/translation/history', bob)).body.data.items.length, 0);
      await request('DELETE', '/translation/history', bob);
      assert.equal((await request('GET', '/translation/history', token)).body.data.items.length, 50);
      assert.equal((await request('GET', '/translation/history')).status, 401);
      await request('DELETE', '/translation/history', token);
      assert.equal((await request('GET', '/translation/history', token)).body.data.items.length, 0);
      await migrate(); assert.equal(await models.TranslationHistory.count(), 0);
    });
    await t.test('入口移动后重跑保留位置且不重复', async () => {
      const entry = await models.MenuList.findOne({ where: { targetUrl: '/translation' } });
      const owner = await models.Menu.findByPk(entry.menu_id); const destination = await models.Menu.create({ user_id: owner.user_id, title: '自己的工具', sort_order: 99, is_locked: false });
      await entry.update({ menu_id: destination.id }); await migrate(); assert.equal((await models.MenuList.findByPk(entry.id)).menu_id, destination.id); assert.equal(await models.MenuList.count({ where: { targetUrl: '/translation', menu_id: destination.id } }), 1);
    });
  } finally {
    if (server) { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close(); await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); await admin.end();
  }
});
