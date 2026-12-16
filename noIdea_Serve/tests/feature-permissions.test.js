require('../config/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { io } = require('socket.io-client');
test('功能权限：默认兼容、管理员授权、路由读写隔离、会话撤销和迁移保留', { timeout: 60000 }, async t => {
  const database = `ownproject_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = await mysql.createConnection({ host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', multipleStatements: true });
  let sequelize, server, socket;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``); await admin.query(`USE \`${database}\``);
    await admin.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy.sql'), 'utf8')); process.env.DB_NAME = database;
    const models = require('../models'); sequelize = models.sequelize;
    await admin.query('INSERT INTO users (username,email,password,created_at) VALUES (?,?,?,NOW())', ['cara', 'permissions@example.test', await require('bcryptjs').hash('test-password', 4)]);
    await require('../migrations/user-data')(); await models.UserTodo.sync(); await require('../migrations/themes')();
    server = require('../app').createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = async (method, route, token, body) => {
      const response = await fetch(origin + '/api' + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, headers: response.headers, body: await response.json() };
    };
    const login = async username => (await request('POST', '/users/login', null, { username, password: 'test-password' })).body;
    const operator = await login('cara');
    const member = (await request('POST', '/users/register', null, { username: 'member', email: 'member@example.test', password: 'test-password' })).body.user;
    let session = await login('member');
    const route = `/admin/users/${member.id}/permissions`;
    await t.test('旧账号和新账号默认全部可用，管理员页面双重拦截，不泄漏凭据', async () => {
      assert.deepEqual(session.user.permissions.memos, { view: true, edit: true });
      assert.ok(Object.values(session.user.permissions).every(access => access.view && access.edit));
      assert.equal((await request('GET', route)).status, 401);
      assert.equal((await request('GET', route, session.token)).status, 403);
      assert.equal((await request('PUT', route, session.token, { permissions: { todos: { view: false, edit: false } } })).status, 403);
      const result = await request('GET', route, operator.token);
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.data.features.map(feature => feature.key).sort(), Object.keys(session.user.permissions).sort());
      assert.ok(!JSON.stringify(result.body).includes('password'));
      assert.match(result.headers.get('cache-control'), /no-store/);
    });
    await t.test('配置校验及管理员全权限保护，不接受未知功能、越权参数或无查看的编辑权限', async () => {
      for (const body of [{ permissions: { unknown: { view: true, edit: true } } }, { permissions: { todos: { view: false, edit: true } } }, { permissions: { home: { view: false, edit: false } } }, { permissions: { todos: { view: 'yes', edit: true } } }, { permissions: {}, role: 'admin' }]) assert.equal((await request('PUT', route, operator.token, body)).status, 400);
      assert.equal((await request('PUT', `/admin/users/${operator.user.id}/permissions`, operator.token, { permissions: { todos: { view: true, edit: false } } })).status, 409);
    });
    const patch = { home: { view: true, edit: false }, todos: { view: true, edit: false }, reports: { view: false, edit: false }, chat: { view: false, edit: false }, test: { view: true, edit: false } };
    await t.test('保存撤销旧会话，重新登录取得权限；只读查询可用，写操作与隐藏功能拒绝', async () => {
      assert.equal((await request('PUT', route, operator.token, { permissions: patch })).body.requiresLogin, true);
      assert.equal((await request('GET', '/users/me', session.token)).status, 401);
      session = await login('member'); assert.deepEqual(session.user.permissions.todos, patch.todos);
      assert.equal((await request('GET', '/todos', session.token)).status, 200);
      for (const [method, endpoint] of [['POST', '/todos'], ['PATCH', '/todos/1'], ['DELETE', '/todos/1'], ['POST', '/menu/addMenus'], ['PUT', '/menu/order'], ['GET', '/reports'], ['POST', '/reports'], ['GET', '/chat/conversations'], ['POST', '/chat/conversations/1/messages']]) assert.equal((await request(method, endpoint, session.token, method === 'GET' ? undefined : { title: '不应写入' })).status, 403, endpoint);
      const parent = await models.Menu.findOne({ where: { user_id: member.id } });
      await models.MenuList.create({ menu_id: parent.id, title: '聊天大小写入口', targetUrl: '/CHAT/', order: 999, is_locked: false });
      const menus = (await request('GET', '/menu/getMenus', session.token)).body.data;
      assert.ok(menus.every(menu => !menu.can_edit && !menu.can_delete && menu.menuLists.every(item => !item.can_edit && item.targetUrl.toLowerCase().replace(/\/+$/, '') !== '/chat')));
      assert.equal((await request('PUT', '/theme', session.token, { mode: 'light', primaryColor: '#409eff', overlay: 0.35, colorCards: [{ variable: '--custom-test-color', label: '测试', light: '#ffffff', dark: '#000000' }] })).status, 403);
      assert.equal(await models.UserTodo.count({ where: { user_id: member.id } }), 0);
      socket = io(origin, { auth: { token: session.token }, transports: ['websocket'], reconnection: false, autoConnect: false });
      const denied = new Promise(resolve => socket.once('connect_error', resolve)); socket.connect(); assert.equal((await denied).data.status, 403); socket.disconnect();
    });
    await t.test('授权更新后读写恢复；旧规则不覆盖其他功能，重复迁移保留配置', async () => {
      const allowed = await request('PUT', route, operator.token, { permissions: { todos: { view: true, edit: true } } }); assert.equal(allowed.status, 200);
      session = await login('member');
      assert.equal((await request('POST', '/todos', session.token, { title: '授权后可新增' })).status, 201);
      assert.equal(session.user.permissions.reports.view, false);
      const before = (await models.User.findByPk(member.id)).feature_permissions;
      await require('../migrations/permissions')();
      assert.deepEqual((await models.User.findByPk(member.id)).feature_permissions, before);
      assert.equal((await request('PUT', route, operator.token, { permissions: { todos: { view: true, edit: true } } })).body.requiresLogin, false);
      assert.equal((await request('GET', '/users/me', session.token)).status, 200);
      const changed = await request('PATCH', `/admin/users/${member.id}`, operator.token, { role: 'admin' }); assert.equal(changed.status, 200);
      const manager = await login('member'); assert.ok(Object.values(manager.user.permissions).every(access => access.view && access.edit));
    });
  } finally {
    socket?.disconnect(); if (server) { server.io.close(); server.closeAllConnections?.(); if (server.listening) await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close(); await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); await admin.end();
  }
});
