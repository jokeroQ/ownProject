require('../config/env');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const mysql = require('mysql2/promise');

test('整库迁移按依赖准备所有表和入口，重复升级保留已保存内容', async () => {
  const database = `ownproject_test_${crypto.randomBytes(8).toString('hex')}`;
  const admin = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    socketPath: process.env.DB_SOCKET,
    multipleStatements: true,
  });
  let created = false, sequelize;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``);
    created = true;
    await admin.query(`USE \`${database}\``);
    await admin.query(fs.readFileSync(path.join(__dirname, 'fixtures/legacy.sql'), 'utf8'));
    await admin.execute('INSERT INTO users (username, email, password, created_at) VALUES (?, ?, ?, NOW())',
      ['cara', 'migration@example.test', 'unused-fixture-password']);
    process.env.DB_NAME = database;
    const models = require('../models');
    ({ sequelize } = models);
    const { User, Menu, MenuList, BookmarkTemplate, UserReport } = models;
    const migrateAll = require('../migrations/all');
    await migrateAll();

    const schema = sequelize.getQueryInterface();
    for (const model of Object.values(models).filter(model => typeof model.getTableName === 'function')) {
      const table = model.getTableName();
      const columns = await schema.describeTable(table);
      for (const attribute of Object.values(model.getAttributes())) {
        assert.ok(columns[attribute.field], `${table}.${attribute.field} exists after upgrade`);
      }
    }
    const user = await User.findOne({ where: { username: 'cara' } });
    assert.equal(user.role, 'admin');
    const report = await UserReport.create({
      user_id: user.id, type: 'daily', period_start: '2026-12-09', period_end: '2026-12-09',
      accomplishments: '核对旧库升级', details: '  保留详细内容\n  ',
    });
    const readBookmarks = async () => {
      const menus = await Menu.findAll({
        where: { user_id: user.id }, include: [{ model: MenuList, as: 'menuLists' }],
      });
      return menus.flatMap(menu => menu.menuLists.map(item => item.targetUrl)).sort();
    };
    const template = (await BookmarkTemplate.findByPk(1)).content;
    const templateUrls = template.flatMap(menu => menu.bookmarks.map(item => item.targetUrl));
    const bookmarks = await readBookmarks();
    for (const url of ['/map', '/dinner', '/todos', '/reports', '/questions', '/translation', '/series', '/memos']) {
      assert.equal(bookmarks.filter(target => target === url).length, 1, url);
      assert.equal(templateUrls.filter(target => target === url).length, 1, url);
    }

    await migrateAll();
    assert.deepEqual(await readBookmarks(), bookmarks);
    assert.deepEqual((await BookmarkTemplate.findByPk(1)).content, template);
    assert.equal((await UserReport.findByPk(report.id)).details, report.details);
  } finally {
    if (sequelize) await sequelize.close();
    if (created) await admin.query(`DROP DATABASE \`${database}\``);
    await admin.end();
  }
});
