require('../config/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

test('账号书架：认证、分页、并发更新、阅读进度、权限及迁移保留', { timeout: 60000 }, async t => {
  const database = `ownproject_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = await mysql.createConnection({ host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', multipleStatements: true });
  let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``); await admin.query(`USE \`${database}\``);
    await admin.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy.sql'), 'utf8')); process.env.DB_NAME = database;
    const models = require('../models'); sequelize = models.sequelize;
    await admin.query('INSERT INTO users (username,email,password,created_at) VALUES (?,?,?,NOW())', ['cara', 'books@example.test', await require('bcryptjs').hash('test-password', 4)]);
    await require('../migrations/user-data')(); await require('../migrations/books')();
    server = require('../app').createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const api = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (method, route, token, body) => {
      const response = await fetch(api + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
    };
    const login = async username => (await request('POST', '/users/login', null, { username, password: 'test-password' })).body;
    const operator = await login('cara');
    await request('POST', '/users/register', null, { username: 'book-reader', password: 'test-password', email: 'reader@example.test' });
    let reader = await login('book-reader');
    const item = { id: 'wikisource:7223', title: '三國演義 %_', authors: ['罗贯中'] };
    const endpoint = '/series/books/library/' + encodeURIComponent(item.id);
    await t.test('未登录拒绝书架，校验越权参数，首次加入需完整信息', async () => {
      assert.equal((await request('GET', '/series/books/library')).status, 401);
      assert.equal((await request('PATCH', endpoint, reader.token, { readStatus: 'want' })).status, 400);
      assert.equal((await request('PATCH', endpoint, reader.token, { item, readStatus: 'want', userId: operator.user.id })).status, 400);
      assert.equal((await request('PATCH', endpoint, reader.token, { item, readStatus: 'want' })).status, 200);
    });
    await t.test('并发局部更新不会覆盖阅读状态与进度，重复加入不重复创建', async () => {
      const reading = await request('PATCH', endpoint, reader.token, { progress: { chapter: '三國演義', page: 1 } });
      assert.equal(reading.body.data.readStatus, 'reading');
      await Promise.all([request('PATCH', endpoint, reader.token, { readStatus: 'read' }), request('PATCH', endpoint, reader.token, { progress: { chapter: '三國演義/第001回', page: 2 } })]);
      const resumed = await request('PATCH', endpoint, reader.token, { progress: { chapter: '三國演義/第001回', page: 3 } });
      assert.equal(resumed.body.data.readStatus, 'read');
      const result = await request('GET', '/series/books/library/status', reader.token);
      assert.match(result.cache, /no-store/); assert.deepEqual(result.body.data.counts, { all: 1, want: 0, reading: 0, read: 1 });
      assert.deepEqual(result.body.data.entries[0].progress, { chapter: '三國演義/第001回', page: 3 });
      await require('../migrations/books')(); assert.equal(await models.UserBook.count(), 1);
    });
    await t.test('账号隔离、中文与字面百分号搜索、分页去重及状态筛选', async () => {
      assert.equal((await request('GET', '/series/books/library', operator.token)).body.data.total, 0);
      await request('DELETE', endpoint, operator.token);
      assert.equal((await request('GET', '/series/books/library?keyword=%25_', reader.token)).body.data.total, 1);
      await models.UserBook.bulkCreate(Array.from({ length: 25 }, (_, index) => ({ user_id: reader.user.id, book_id: `douban:${1000 + index}`, read_status: 'want', item: { id: `douban:${1000 + index}`, title: '分页' + index, authors: [] } })));
      const first = (await request('GET', '/series/books/library', reader.token)).body.data;
      const second = (await request('GET', '/series/books/library?page=2', reader.token)).body.data;
      assert.equal(first.items.length, 24); assert.equal(second.items.length, 2); assert.equal(new Set([...first.items, ...second.items].map(row => row.id)).size, 26);
      assert.equal((await request('GET', '/series/books/library?list=read', reader.token)).body.data.total, 1);
      assert.equal((await request('GET', '/series/books/library?page[]=1', reader.token)).status, 400);
    });
    await t.test('沿用剧集权限：只读允许查询，禁止书架写入；无查看则拒绝所有图书接口', async () => {
      const route = `/admin/users/${reader.user.id}/permissions`;
      assert.equal((await request('PUT', route, operator.token, { permissions: { series: { view: true, edit: false } } })).status, 200);
      reader = await login('book-reader');
      assert.equal((await request('GET', '/series/books/library', reader.token)).status, 200);
      for (const method of ['PATCH', 'DELETE']) assert.equal((await request(method, endpoint, reader.token, method === 'PATCH' ? { readStatus: 'reading' } : undefined)).status, 403);
      await request('PUT', route, operator.token, { permissions: { series: { view: false, edit: false } } });
      reader = await login('book-reader');
      for (const route of ['/series/books', '/series/books/library', '/series/books/wikisource:7223/content', '/series/books/douban:1007305/reading']) assert.equal((await request('GET', route, reader.token)).status, 403);
    });
    await t.test('移出书架同时清除状态与进度，其他账号数据保持', async () => {
      await request('PATCH', endpoint, operator.token, { item, readStatus: 'reading' });
      await request('DELETE', endpoint, operator.token);
      assert.equal((await request('GET', '/series/books/library', operator.token)).body.data.total, 0);
      assert.equal(await models.UserBook.count({ where: { user_id: reader.user.id } }), 26);
    });
  } finally {
    if (server) { server.io.close(); server.closeAllConnections?.(); if (server.listening) await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close(); await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); await admin.end();
  }
});
