require('../config/env');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');
const sharp = require('sharp');

test('签名历史按账号保存、分页、预览、重命名及删除', { timeout: 45000 }, async t => {
  const database = `ownproject_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    socketPath: process.env.DB_SOCKET,
    multipleStatements: true,
  });
  let created = false;
  let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``);
    created = true;
    await admin.query(`USE \`${database}\``);
    await admin.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy.sql'), 'utf8'));
    process.env.DB_NAME = database;
    const models = require('../models');
    ({ sequelize } = models);
    const { UserSignature } = models;
    const password = 'signature-integration-password';
    const hash = await require('bcryptjs').hash(password, 4);
    await admin.execute('INSERT INTO users (username,email,password,created_at) VALUES (?,?,?,NOW())',
      ['cara', 'signatures-admin@example.test', hash]);
    await require('../migrations/user-data')();
    const migrate = require('../migrations/signatures');
    await migrate();

    await new Promise(resolve => { server = require('../app').app.listen(0, '127.0.0.1', resolve); });
    const api = `http://127.0.0.1:${server.address().port}/api`;
    const request = (method, route, token, data) => {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (data !== undefined) headers['Content-Type'] = Buffer.isBuffer(data) ? 'image/png' : 'application/json';
      return fetch(api + route, { method, headers, body: Buffer.isBuffer(data) ? data : JSON.stringify(data) });
    };
    const login = async username => {
      const result = await request('POST', '/users/login', null, { username, password });
      assert.equal(result.status, 200);
      return result.json();
    };
    const operator = await login('cara');
    const username = 'signature-owner';
    const registered = await request('POST', '/users/register', null, {
      username, password, email: 'signature-owner@example.test',
    });
    assert.equal(registered.status, 201);
    const owner = await login(username);
    const png = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#172033' } }).png().toBuffer();
    const list = async (token, query = '') => {
      const response = await request('GET', '/signatures' + query, token);
      assert.equal(response.status, 200);
      return (await response.json()).data;
    };
    let record, image;

    await t.test('验证图片请求并以北京时间命名，列表独立于原图', async () => {
      assert.equal((await request('GET', '/signatures')).status, 401);
      assert.equal((await request('POST', '/signatures', owner.token, Buffer.from('not a PNG'))).status, 400);
      assert.equal((await request('POST', '/signatures', owner.token, Buffer.alloc(4 * 1024 * 1024 + 1))).status, 413);
      assert.deepEqual(await list(owner.token), { items: [], nextBefore: null });
      const uploaded = await request('POST', '/signatures', owner.token, png);
      assert.equal(uploaded.status, 201);
      ({ data: record } = await uploaded.json());
      assert.deepEqual(Object.keys(record).sort(), ['createdAt', 'id', 'name']);
      const localTime = new Date(Date.parse(record.createdAt) + 8 * 60 * 60 * 1000);
      assert.equal(record.name, localTime.toISOString().slice(0, 19).replace('T', ' '));
      assert.deepEqual((await list(owner.token)).items, [record]);
      const response = await request('GET', `/signatures/${record.id}/image`, owner.token);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/png');
      assert.match(response.headers.get('cache-control'), /no-store/);
      image = Buffer.from(await response.arrayBuffer());
      assert.equal((await sharp(image).metadata()).width, 96);
    });

    await t.test('只修改名称，保持签名图片、保存时间与历史顺序', async () => {
      const nameRoute = `/signatures/${record.id}`;
      for (const name of ['', 'a\nb', '长'.repeat(81)]) {
        assert.equal((await request('PATCH', nameRoute, owner.token, { name })).status, 400);
      }
      const renamed = await request('PATCH', nameRoute, owner.token, { name: '  练习签名  ' });
      assert.equal(renamed.status, 200);
      assert.deepEqual((await renamed.json()).data, { ...record, name: '练习签名' });
      await migrate();
      assert.equal((await list(owner.token)).items[0].name, '练习签名');
      const response = await request('GET', nameRoute + '/image', owner.token);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), image);
    });

    await t.test('时间顺序与倒序在同秒记录间连续翻页，且保持账号隔离', async () => {
      const seeded = await UserSignature.bulkCreate(Array.from({ length: 21 }, (_, index) => ({
        user_id: owner.user.id, name: `分页记录 ${index + 1}`, image: png,
        created_at: new Date(index === 20 ? '2024-01-01T00:00:00Z' : '2024-02-01T00:00:00Z'),
      })));
      const first = await list(owner.token);
      const second = await list(owner.token, `?before=${first.nextBefore}`);
      assert.equal(first.items.length, 20);
      assert.equal(second.items.length, 2);
      assert.equal(second.nextBefore, null);
      const ids = [...first.items, ...second.items].map(item => item.id);
      assert.equal(new Set(ids).size, 22);
      assert.deepEqual(ids, [...ids].sort((a, b) => b - a));
      assert.equal(ids.at(-1), record.id);
      const expectedAscending = [seeded.at(-1).id, ...seeded.slice(0, -1).map(item => item.id), record.id];
      for (const order of ['asc', 'desc']) {
        const firstByTime = await list(owner.token, `?order=${order}`);
        assert.equal(firstByTime.items.length, 20);
        assert.ok(firstByTime.nextCursor);
        const remaining = await list(owner.token, `?${new URLSearchParams({ order, cursor: firstByTime.nextCursor })}`);
        assert.equal(remaining.nextCursor, null);
        const expected = order === 'asc' ? expectedAscending : [...expectedAscending].reverse();
        assert.deepEqual([...firstByTime.items, ...remaining.items].map(item => item.id), expected);
      }
      assert.equal((await request('GET', '/signatures?before=invalid', owner.token)).status, 400);
      assert.equal((await request('GET', '/signatures?order=invalid', owner.token)).status, 400);
      assert.equal((await request('GET', '/signatures?order=asc&cursor=invalid', owner.token)).status, 400);
      assert.deepEqual((await list(operator.token)).items, []);
      assert.deepEqual(await list(operator.token, '?order=asc'), { items: [], nextCursor: null });
      assert.equal((await request('GET', `/signatures/${record.id}/image`, operator.token)).status, 404);
      assert.equal((await request('PATCH', `/signatures/${record.id}`, operator.token, { name: '他人记录' })).status, 404);
      assert.equal((await request('DELETE', `/signatures/${record.id}`, operator.token)).status, 404);
    });

    await t.test('删除只影响指定签名，并发请求只成功一次', async () => {
      const before = (await list(owner.token)).items;
      const target = before[0];
      const route = `/signatures/${target.id}`;
      assert.equal((await request('DELETE', route)).status, 401);
      assert.equal((await request('DELETE', '/signatures/0', owner.token)).status, 400);
      const results = await Promise.all([request('DELETE', route, owner.token), request('DELETE', route, owner.token)]);
      assert.deepEqual(results.map(response => response.status).sort(), [200, 404]);
      assert.deepEqual((await results.find(response => response.ok).json()).data, { id: target.id });
      assert.equal(await UserSignature.findByPk(target.id), null);
      assert.equal((await request('GET', route + '/image', owner.token)).status, 404);
      assert.equal((await request('PATCH', route, owner.token, { name: '已删除记录' })).status, 404);
      assert.deepEqual((await list(owner.token)).items.slice(0, before.length - 1), before.slice(1));
    });

    await t.test('只读权限可查看自己的历史，无法保存、重命名或删除', async () => {
      const response = await request('PUT', `/admin/users/${owner.user.id}/permissions`, operator.token, {
        permissions: { signPad: { view: true, edit: false } },
      });
      assert.equal(response.status, 200);
      const reader = await login(username);
      assert.equal((await list(reader.token)).items.length, 20);
      assert.equal((await list(reader.token, '?order=desc')).items[0].id, record.id);
      assert.equal((await request('GET', `/signatures/${record.id}/image`, reader.token)).status, 200);
      assert.equal((await request('POST', '/signatures', reader.token, png)).status, 403);
      assert.equal((await request('PATCH', `/signatures/${record.id}`, reader.token, { name: '无权修改' })).status, 403);
      assert.equal((await request('DELETE', `/signatures/${record.id}`, reader.token)).status, 403);
    });
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
    if (sequelize) await sequelize.close();
    if (created) await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});
