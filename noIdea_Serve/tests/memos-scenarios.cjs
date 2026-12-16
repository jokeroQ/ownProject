const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  const origin = new URL(page.url()).origin;
  const owner = await page.evaluate(() => localStorage.getItem('token'));
  const request = async (method, route, token, body) => {
    const response = await fetch(api + route, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const menus = (await request('GET', '/menu/getMenus', owner)).data.data;
  const category = menus.find(menu => menu.menuLists.some(bookmark => bookmark.targetUrl === '/memos'));
  assert.ok(category?.title.startsWith('有趣功能点'));
  await page.locator(`[data-category="${category.id}"]`).click();
  await page.locator('.bookmark-title').getByText('备忘清单', { exact: true }).click();
  await page.waitForURL(url => url.pathname === '/memos');
  await page.getByText('暂无备忘', { exact: true }).waitFor();

  const body = page.getByRole('textbox', { name: '备忘正文', exact: true });
  const matches = page.locator('.memo-highlight mark');
  const panel = page.getByRole('region', { name: '备忘编辑区', exact: true });
  const save = panel.getByRole('button', { name: '保存', exact: true });
  const search = page.getByRole('textbox', { name: '搜索备忘', exact: true });
  const showing = title => page.waitForFunction(value => document.querySelector('input[aria-label="备忘标题"]')?.value === value, title);
  const original = '  行程概要\nC++ 与 c++，标签 <b>原文</b>  ';
  const add = async (title, content) => {
    await page.getByRole('button', { name: '新增备忘', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '新增备忘', exact: true });
    await editor.getByLabel('标题', { exact: true }).fill(title);
    await editor.getByLabel('正文', { exact: true }).fill(content);
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await showing(title);
    await editor.waitFor({ state: 'hidden' });
  };
  await add('出发准备', original);
  assert.equal(await body.inputValue(), original);
  await add('周末计划', '散步\n买菜');
  await page.getByRole('button', { name: '设为默认', exact: true }).click();
  await page.locator('.memo-item').filter({ hasText: '周末计划' }).getByText('默认', { exact: true }).waitFor();
  await page.reload();
  await showing('周末计划');
  assert.equal(await body.getAttribute('readonly'), null);
  await search.fill('c++');
  await showing('出发准备');
  assert.deepEqual(await matches.allTextContents(), ['C++', 'c++']);
  assert.equal(await page.locator('.memo-highlight').textContent(), original);
  await body.fill(original + '\n准备证件');
  assert.deepEqual(await matches.allTextContents(), ['C++', 'c++']);
  await search.fill('没有这个关键词');
  await page.getByText('没有匹配的备忘', { exact: true }).waitFor();
  await search.fill('周末');
  await showing('周末计划');
  assert.deepEqual(await page.locator('.memo-items mark').allTextContents(), ['周末']);
  await search.fill('');
  const longBody = '周末计划\n' + '活动安排\n'.repeat(45) + '散步买菜 '.repeat(110);
  await body.fill(longBody);
  await page.locator('.memo-item').filter({ hasText: '出发准备' }).click();
  assert.equal(await body.inputValue(), original + '\n准备证件');
  await page.getByRole('button', { name: '返回收藏', exact: true }).click();
  const discard = page.getByRole('dialog', { name: '放弃修改', exact: true });
  await discard.getByRole('button', { name: '继续编辑', exact: true }).click();
  await discard.waitFor({ state: 'hidden' });
  assert.equal(await body.inputValue(), original + '\n准备证件');
  const saved = page.waitForResponse(response => response.request().method() === 'PUT' && /\/memos\/[\da-f-]+$/.test(response.url()));
  await body.press('Control+s');
  assert.equal((await saved).status(), 200);
  await page.locator('.memo-item').filter({ hasText: '周末计划' }).click();
  assert.equal(await body.inputValue(), longBody);
  await page.getByRole('textbox', { name: '备忘标题', exact: true }).fill('周末安排');
  await save.click();
  await page.locator('.memo-item').filter({ hasText: '周末安排' }).waitFor();
  await page.reload();
  await showing('周末安排');
  assert.equal(await body.inputValue(), longBody);
  await search.fill('买菜');
  await matches.first().waitFor();
  await page.waitForFunction(() => {
    const editor = document.querySelector('textarea[aria-label="备忘正文"]');
    const highlight = document.querySelector('.memo-highlight');
    return editor?.scrollTop > 0 && editor.scrollTop === highlight?.scrollTop;
  });
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async mode => {
      const theme = await import('/src/utils/theme.ts');
      theme.applyTheme({ ...theme.themeState.settings, mode });
    }, mode);
    for (const [width, height] of [[1280, 900], [390, 844], [320, 568], [568, 320]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(height => document.documentElement.style.getPropertyValue('--app-height') === `${height}px`, height);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await showing('周末安排');
      await page.waitForFunction(() => {
        const first = document.querySelector('.memo-highlight mark')?.getBoundingClientRect();
        const pane = document.querySelector('.memo-highlight')?.getBoundingClientRect();
        return first && pane && first.bottom > pane.top && first.top < pane.bottom;
      });
      await search.click({ trial: true });
      await body.click({ trial: true });
      if (artifacts) {
        await page.mouse.move(width - 1, 1);
        fs.mkdirSync(artifacts, { recursive: true });
        await page.screenshot({ path: path.join(artifacts, `memos-${mode}-${width}x${height}.png`) });
      }
    }
  }

  await search.fill('');
  await page.getByRole('button', { name: '删除备忘', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '删除备忘', exact: true });
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await confirm.waitFor({ state: 'hidden' });
  await showing('周末安排');
  await page.getByRole('button', { name: '删除备忘', exact: true }).click();
  await confirm.getByRole('button', { name: '删除', exact: true }).click();
  await showing('出发准备');
  await page.reload();
  await showing('出发准备');

  const snapshot = (await request('GET', '/memos', owner)).data.data;
  const savedId = snapshot.items[0].id;
  assert.equal(snapshot.defaultId, savedId);
  assert.equal(snapshot.items.length, 1);
  const { token: peer, user: peerUser } = (await request('POST', '/users/login', null, { username: 'browser-bob', password: 'browser-password' })).data;
  assert.equal((await request('GET', '/memos', null)).status, 401);
  assert.deepEqual((await request('GET', '/memos', peer)).data.data, { items: [], defaultId: null });
  assert.equal((await request('PUT', '/memos/default', peer, { id: savedId })).status, 404);
  assert.equal((await request('DELETE', `/memos/${savedId}`, peer)).status, 404);
  assert.equal((await request('POST', '/memos', peer, { title: ' ', content: '' })).status, 400);
  const parallel = await Promise.all(['旅行', '采购'].map(title => request('POST', '/memos', peer, { title, content: '' })));
  assert.deepEqual(parallel.map(result => result.status), [201, 201]);
  const stored = (await request('GET', '/memos', peer)).data.data;
  assert.equal(stored.items.length, 2);
  assert.ok(stored.items.some(item => item.id === stored.defaultId));
  const changed = await request('PUT', `/admin/users/${peerUser.id}/permissions`, owner, { permissions: { memos: { view: true, edit: false } } });
  assert.equal(changed.status, 200);
  assert.equal((await request('GET', '/memos', peer)).status, 401);
  const reader = (await request('POST', '/users/login', null, { username: 'browser-bob', password: 'browser-password' })).data;
  assert.equal((await request('GET', '/memos', reader.token)).status, 200);
  assert.equal((await request('PUT', '/memos/default', reader.token, { id: stored.items[0].id })).status, 403);
  assert.equal((await request('POST', '/memos', reader.token, { title: '只读', content: '' })).status, 403);
  const readerContext = await page.context().browser().newContext();
  try {
    await readerContext.addInitScript(({ token, user }) => {
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));
    }, reader);
    const readerPage = await readerContext.newPage();
    await readerPage.goto(origin + '/memos');
    const readOnlyBody = readerPage.getByRole('textbox', { name: '备忘正文', exact: true });
    await readOnlyBody.waitFor();
    assert.equal(await readOnlyBody.getAttribute('readonly'), '');
    assert.equal(await readerPage.getByRole('button', { name: '保存', exact: true }).count(), 0);
  } finally {
    await readerContext.close();
  }
  await page.getByRole('button', { name: '返回收藏', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/home' && url.searchParams.get('category') === String(category.id));
  assert.equal(new URL(page.url()).origin, origin);
  console.log('PASS: 默认备忘直接编辑、切换保留草稿、离开确认、快捷保存与刷新、正文实时高亮、八种主题和视口组合、账号权限');
};
