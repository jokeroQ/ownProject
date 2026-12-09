const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(20000);
  for (const migration of ['todos', 'reports', 'questions', 'translation', 'series']) await require('../migrations/' + migration)();
  const { User, UserTodo } = require('../models');
  const owner = await User.findOne({ where: { username: 'cara' } }), bob = await User.findOne({ where: { username: 'browser-bob' } });
  await User.bulkCreate(Array.from({ length: 45 }, (_, index) => ({ username: '列表滚动测试用户' + index, email: `scroll-${index}@example.test`, password: owner.password })));
  await UserTodo.create({ user_id: bob.id, title: '只读账号已有事项', notes: '备注可以查看与复制，不能修改。' });
  await require('../services/translationHistoryService').record(bob.id, { text: '个人历史原文' }, { text: 'Private translation', source: 'zh-CN', target: 'en', provider: 'MyMemory' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const origin = new URL(page.url()).origin, token = await page.evaluate(() => localStorage.getItem('token'));
  const saveArtifact = async name => { if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); await page.screenshot({ path: path.join(artifacts, name + '.png') }); } };
  await page.goto(origin + '/admin/users');
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async mode => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode }); }, mode);
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      const list = page.locator('[data-admin-list]'); await list.waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const box = await list.evaluate(element => ({ height: element.clientHeight, scrollHeight: element.scrollHeight })); assert.ok(box.scrollHeight > box.height && box.height >= 200);
      const outer = await page.locator('.admin-users-page').evaluate(element => element.scrollTop);
      await list.evaluate(element => { element.scrollTop = 0; }); await list.focus(); await page.keyboard.press('PageDown');
      await page.waitForFunction(() => document.querySelector('[data-admin-list]').scrollTop > 0);
      assert.equal(await page.locator('.admin-users-page').evaluate(element => element.scrollTop), outer, '表格翻页阅读不推动页面');
      await page.getByRole('button', { name: '权限管理', exact: true }).scrollIntoViewIfNeeded();
      await saveArtifact(`admin-contained-${mode}-${size.width}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(origin + '/admin/permissions?user=' + bob.id);
  await page.locator('.permission-user .el-select__wrapper').click();
  await page.getByRole('option', { name: `cara · ID ${owner.id}`, exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('user') === String(owner.id));
  await page.getByText('管理员拥有全部功能权限', { exact: true }).waitFor();
  await page.locator('.permission-user .el-select__wrapper').click();
  await page.getByRole('option', { name: `browser-bob · ID ${bob.id}`, exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('user') === String(bob.id));
  await page.getByRole('checkbox', { name: '待办清单编辑权限', exact: true }).waitFor({ state: 'attached' });
  for (const label of ['首页收藏编辑权限', '待办清单编辑权限', '聊天社区查看权限', '工作日报查看权限', '流程图编辑权限', '可视化地图编辑权限', '签名板编辑权限', '今晚吃什么编辑权限', '颜色变量测试编辑权限', '最新剧集检索编辑权限', '自定义刷题编辑权限', '文本翻译编辑权限']) {
    const input = page.getByRole('checkbox', { name: label, exact: true });
    if (await input.isChecked()) await page.locator('label.el-checkbox').filter({ has: input }).click();
  }
  assert.equal(await page.getByRole('checkbox', { name: '工作日报编辑权限', exact: true }).isChecked(), false);
  const responsePromise = page.waitForResponse(response => response.url().endsWith(`/admin/users/${bob.id}/permissions`) && response.request().method() === 'PUT');
  await page.getByRole('button', { name: '保存权限', exact: true }).click(); assert.equal((await responsePromise).status(), 200);
  await page.waitForFunction(() => document.querySelector('.app-table-pagination')?.textContent.includes('权限设置已同步'));
  await page.reload(); await page.getByRole('checkbox', { name: '待办清单编辑权限', exact: true }).waitFor({ state: 'attached' }); assert.equal(await page.getByRole('checkbox', { name: '待办清单编辑权限', exact: true }).isChecked(), false);
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async mode => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode }); }, mode);
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size); await saveArtifact(`permissions-${mode}-${size.width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  const context = await page.context().browser().newContext({ viewport: { width: 390, height: 844 } });
  try {
    const memberPage = await context.newPage(); memberPage.on('pageerror', error => errors.push(error.message));
    await memberPage.goto(origin); await memberPage.locator('input').first().fill('browser-bob'); await memberPage.locator('input[type=password]').fill('browser-password'); await memberPage.getByRole('button', { name: '登录', exact: true }).click(); await memberPage.waitForURL(url => url.pathname === '/home');
    await memberPage.locator('[data-section]').first().waitFor();
    assert.equal(await memberPage.locator('[data-admin-entry]').count(), 0);
    assert.equal(await memberPage.locator('[data-home-edit-mode]').getAttribute('aria-disabled'), 'true');
    assert.equal(await memberPage.locator('.bookmark-title').getByText('工作日报', { exact: true }).count(), 0);
    for (const denied of ['/reports', '/REPORTS/', '/chat', '/CHAT', '/admin/users', '/admin/permissions']) { await memberPage.goto(origin + denied); await memberPage.waitForURL(url => url.pathname === '/home'); }
    await memberPage.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items: [{ id: 'tvmaze:1', source: 'tvmaze', sourceId: '1', sourceLabel: 'TVmaze', title: '只读测试剧集', originalTitle: '', url: 'https://www.tvmaze.com/shows/1/test', year: 2013, poster: '', score: null, ratingState: 'unrated', ratingCount: null, genres: [], regions: [], cast: [], summary: '', episodes: '', date: '', heat: null, heatLabel: '' }], sources: [], page: 1, hasMore: false, notice: '' } } }));
    for (const route of ['/todos', '/reports', '/questions', '/dinner', '/test', '/series', '/flowchart', '/signPad', '/map', '/translation']) {
      if (route === '/reports') continue;
      await memberPage.goto(origin + route);
      await memberPage.getByText(route === '/map' ? '仅可查看' : '当前功能仅可查看，编辑权限由管理员设置。', { exact: true }).waitFor();
      if (route === '/series') await memberPage.locator('.library-actions [inert]').first().waitFor({ state: 'attached' });
      if (route === '/dinner') {
        assert.equal(await memberPage.locator('.dinner-plan-actions').count(), 0);
        await memberPage.locator('[data-dinner-spin]:enabled').waitFor();
      } else if (route !== '/translation') {
        assert.ok(await memberPage.locator('[inert][aria-disabled="true"]').count() > 0, '只读操作入口被禁用：' + route);
      }
      if (artifacts && ['/map', '/flowchart', '/signPad'].includes(route)) await memberPage.screenshot({ path: path.join(artifacts, 'readonly-' + route.slice(1) + '-390.png') });
    }
    assert.equal(await memberPage.getByRole('textbox', { name: '待翻译原文', exact: true }).getAttribute('readonly'), '');
    await memberPage.getByRole('button', { name: '翻译历史', exact: true }).click();
    const history = memberPage.getByRole('dialog', { name: '翻译历史', exact: true }); await history.getByText('个人历史原文', { exact: true }).waitFor();
    assert.equal(await history.getByRole('button', { name: '清空翻译历史', exact: true }).isDisabled(), true);
    await history.getByRole('button', { name: /查看翻译记录/ }).click(); assert.equal(await memberPage.getByRole('textbox', { name: '翻译结果', exact: true }).inputValue(), 'Private translation');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  const current = await fetch(api + '/users/me', { headers: { Authorization: 'Bearer ' + token } }); assert.equal(current.status, 200);
  console.log('PASS: 用户表格内部滚动、公共表格和四视口深浅色；逐功能授权、刷新持久化、普通账号入口/直达路由拦截及只读操作、历史查看恢复');
};
