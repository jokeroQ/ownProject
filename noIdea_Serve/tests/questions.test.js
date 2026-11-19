require('../config/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
test('自定义刷题：隔离数据库、迁移、分类题目CRUD、完整练习和原子导入', async t => {
  const database = `ownproject_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = await mysql.createConnection({ host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', socketPath: process.env.DB_SOCKET, multipleStatements: true });
  let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``); await admin.query(`USE \`${database}\``);
    await admin.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy.sql'), 'utf8'));
    process.env.DB_NAME = database;
    const models = require('../models'); sequelize = models.sequelize;
    const { User, UserQuestion, QuestionCategory, MenuList, BookmarkTemplate } = models;
    await admin.query('INSERT INTO users (username,email,password,created_at) VALUES (?,?,?,NOW())', ['cara', 'questions@example.test', await require('bcryptjs').hash('test-password', 10)]);
    await require('../migrations/user-data')();
    const migrate = require('../migrations/questions');
    await t.test('增量迁移幂等、保留旧书签、更新新账号模板', async () => {
      const old = (await MenuList.findAll()).map(row => row.get({ plain: true }));
      assert.equal((await migrate()).added, 1); assert.equal((await migrate()).added, 0);
      for (const row of old) assert.deepEqual((await MenuList.findByPk(row.id)).get({ plain: true }), row);
      assert.ok((await BookmarkTemplate.findByPk(1)).content.some(category => category.bookmarks.some(item => item.targetUrl === '/questions')));
    });
    server = await new Promise(resolve => { const started = require('../app').app.listen(0, '127.0.0.1', () => resolve(started)); });
    const api = `http://127.0.0.1:${server.address().port}/api`;
    const request = async (method, route, token, body, raw = false) => {
      const response = await fetch(api + '/questions' + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }) });
      return { status: response.status, headers: response.headers, body: await response.json() };
    };
    const auth = async (route, body) => { const response = await fetch(api + '/users/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return response.json(); };
    const a = (await auth('login', { username: 'cara', password: 'test-password' })).token;
    await auth('register', { username: 'question-bob', email: 'question-bob@example.test', password: 'test-password' });
    const b = (await auth('login', { username: 'question-bob', password: 'test-password' })).token;
    let c1, c2, q1;
    await t.test('认证、分类CRUD与同名冲突，拒绝伪造身份', async () => {
      assert.equal((await request('GET', '')).status, 401);
      assert.equal((await request('POST', '/categories', a, { name: '前端', user_id: 2 })).status, 400);
      c1 = (await request('POST', '/categories', a, { name: '前端' })).body.data;
      c2 = (await request('POST', '/categories', a, { name: '英语' })).body.data;
      assert.equal((await request('POST', '/categories', a, { name: '前端' })).status, 409);
      assert.equal((await request('PUT', '/categories/' + c2.id, a, { name: '语言' })).status, 200);
      assert.equal((await request('PUT', '/categories/' + c1.id, b, { name: '偷改' })).status, 404);
      assert.equal((await request('DELETE', '/categories/' + c1.id, b)).status, 404);
      assert.equal((await request('GET', '/categories', b)).body.data.length, 0);
    });
    await t.test('手动题目增改、空答案、多行全文、跨类别与账号隔离', async () => {
      const input = { categoryId: c1.id, question: '100%_解释闭包\n题目', answer: '' };
      q1 = (await request('POST', '', a, input)).body.data;
      assert.equal(q1.answer, '');
      assert.equal((await request('POST', '', a, input)).status, 409);
      assert.equal((await request('POST', '', b, input)).status, 404);
      assert.equal((await request('GET', '/' + q1.id, b)).status, 404);
      assert.equal((await request('PUT', '/' + q1.id, b, input)).status, 404);
      assert.equal((await request('DELETE', '/' + q1.id, b)).status, 404);
      const updated = await request('PUT', '/' + q1.id, a, { ...input, answer: '中文\n两行\n<script>alert(1)</script>' });
      assert.equal(updated.status, 200); assert.ok(updated.body.data.answer.includes('<script>'));
      assert.equal((await request('GET', '?keyword=100%25_', a)).body.data.total, 1);
      assert.equal((await request('GET', '', b)).body.data.total, 0);
      assert.equal((await request('GET', '?categoryId=' + c1.id, b)).status, 404);
      assert.equal((await request('GET', '?page[]=1', a)).status, 400);
      assert.equal((await request('POST', '', a, { ...input, question: 'z', user_id: 3 })).status, 400);
      assert.match((await request('GET', '', a)).headers.get('cache-control'), /no-store/);
    });
    await t.test('JSON/CSV/Excel实际导入、同分类去重、跨分类保留、整批验证及重试幂等', async () => {
      const route = `/import?categoryId=${c1.id}&format=json`;
      const content = JSON.stringify([{ question: '题目一', answer: '答案一' }, { question: '题目二' }, { question: '题目一', answer: '不能覆盖' }]);
      assert.deepEqual((await request('POST', route, a, content, true)).body.data, { imported: 2, skipped: 1 });
      assert.deepEqual((await request('POST', route, a, content, true)).body.data, { imported: 0, skipped: 3 });
      assert.equal((await request('POST', route, b, content, true)).status, 404);
      assert.deepEqual((await request('POST', `/import?categoryId=${c2.id}&format=json`, a, content, true)).body.data, { imported: 2, skipped: 1 });
      const before = await UserQuestion.count();
      const bad = await request('POST', route, a, '[{"question":"不能写入"},{"question":""}]', true);
      assert.equal(bad.status, 400); assert.match(bad.body.message, /第2道题/); assert.equal(await UserQuestion.count(), before);
      assert.equal((await request('POST', `/import?categoryId=${c1.id}&format=csv`, a, '\uFEFF题目,答案\r\n"CSV题目","中文\n多行"\r\n', true)).body.data.imported, 1);
      const ExcelJS = require('exceljs'), workbook = new ExcelJS.Workbook(); workbook.addWorksheet('题库').addRows([['题目', '答案'], ['Excel题目', '=1+1']]);
      assert.equal((await request('POST', `/import?categoryId=${c1.id}&format=xlsx`, a, Buffer.from(await workbook.xlsx.writeBuffer()), true)).body.data.imported, 1);
      assert.equal((await request('POST', route, a, Buffer.alloc(2097153), true)).status, 413);
      const items = (await request('GET', '', a)).body.data.items;
      assert.equal(items.find(item => item.question === '题目一' && item.categoryId === c1.id).answer, '答案一');
    });
    await t.test('全量和单类别练习不受管理分页或搜索限制，分类计数准确', async () => {
      await request('POST', `/import?categoryId=${c2.id}&format=json`, a, JSON.stringify(Array.from({ length: 35 }, (_, index) => ({ question: `分页${index}` }))), true);
      const list = (await request('GET', '', a)).body.data;
      assert.equal(list.items.length, 20); assert.ok(list.total > 20);
      const ids = (await request('GET', '/practice', a)).body.data.ids;
      assert.equal(ids.length, list.total); assert.equal(new Set(ids).size, ids.length);
      const scoped = (await request('GET', '/practice?categoryId=' + c2.id, a)).body.data.ids;
      assert.equal(scoped.length, 37);
      assert.equal((await request('GET', '/practice?categoryId=' + c2.id, b)).status, 404);
      const categories = (await request('GET', '/categories', a)).body.data;
      assert.equal(categories.reduce((sum, row) => sum + row.count, 0), list.total);
    });
    await t.test('多分类合并练习与分页搜索，去重并校验所有分类归属', async () => {
      const expected = (await request('GET', '/practice?categoryId=all', a)).body.data.ids;
      const excluded = (await request('POST', '/categories', a, { name: '范围外' })).body.data;
      const foreign = (await request('POST', '/categories', b, { name: '其他账号' })).body.data;
      const outside = (await request('POST', '', a, { categoryId: excluded.id, question: '分页范围外', answer: '' })).body.data;
      const query = `categoryIds=${c2.id},${c1.id},${c2.id}`;
      const practice = await request('GET', `/practice?${query}&keyword=不匹配&page=2`, a);
      assert.deepEqual(practice.body.data.ids, expected);
      assert.ok(!(await request('GET', `?${query}`, a)).body.data.items.some(item => item.id === outside.id));
      const found = (await request('GET', `?${query}&keyword=${encodeURIComponent('分页')}&page=2`, a)).body.data;
      assert.equal(found.total, 35);
      assert.equal(found.items.length, 15);
      assert.ok(found.items.every(item => item.categoryId === c2.id));
      for (const route of ['', '/practice']) {
        assert.equal((await request('GET', `${route}?categoryIds=${c1.id},${foreign.id}`, a)).status, 404);
        assert.equal((await request('GET', `${route}?categoryIds=${c1.id},2147483647`, a)).status, 404);
        for (const invalid of ['categoryIds=', 'categoryIds[]=1', 'categoryIds=all,1', 'categoryIds=1,,2', 'categoryIds=1&categoryId=all', `categoryIds=${Array(101).fill(1).join(',')}`]) {
          assert.equal((await request('GET', `${route}?${invalid}`, a)).status, 400, invalid);
        }
      }
    });
    await t.test('删除题目与分类仅影响当前账号目标数据，迁移再次运行保留题库', async () => {
      assert.equal((await request('DELETE', '/' + q1.id, a)).status, 200);
      assert.equal((await request('DELETE', '/' + q1.id, a)).status, 404);
      await request('DELETE', '/categories/' + c2.id, a);
      assert.equal(await UserQuestion.count({ where: { category_id: c2.id } }), 0);
      assert.ok(await QuestionCategory.findByPk(c1.id));
      const remaining = await UserQuestion.count(); await migrate(); assert.equal(await UserQuestion.count(), remaining);
      assert.ok(await User.findOne({ where: { username: 'question-bob' } }));
    });
  } finally {
    if (server) { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close();
    await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); await admin.end();
  }
});
