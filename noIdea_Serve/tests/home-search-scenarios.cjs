const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const origin = new URL(page.url()).origin, token = await page.evaluate(() => localStorage.getItem('token'));
  const request = async (method, route, body, auth = token) => { const response = await fetch(api + route, { method, headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); const result = await response.json(); assert.ok(response.ok, result.message); return result.data || result; };
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  const category = await request('POST', '/menu/addMenus', { title: '搜索来源分类' });
  const another = await request('POST', '/menu/addMenus', { title: '搜索目标分类' });
  const fullTitle = '自定义页面的完整名称，应完整展示并支持换行，不因为标题很长就省略后面的关键文字。';
  const fullDescription = '这里是完整的页面简介，包含独有关键字：全量模糊匹配。<script>这只是文字，不执行脚本</script>。';
  const bookmark = await request('POST', '/menu/addSubmenus/' + another.id, { title: fullTitle, desc: fullDescription, targetUrl: origin + '/test?sample=exact%20path#detail' });
  await request('POST', '/menu/addSubmenus/' + category.id, { title: '流程图编辑器', desc: '整理工作步骤', targetUrl: '/flowchart?view=search#step' });
  const external = await request('POST', '/menu/addSubmenus/' + category.id, { title: '外部页面完整路径', desc: '原始网址的查询和锚点都应保留', targetUrl: 'https://example.test/articles/one?q=detail#anchor' });
  for (let index = 0; index < 28; index++) await request('POST', '/menu/addSubmenus/' + category.id, { title: `全量检索页面${String(index).padStart(2, '0')}`, targetUrl: '/test?entry=' + index, desc: '全部结果都要展示在浮框中' });
  await page.goto(origin + '/home?category=' + category.id); await page.locator('[data-section]').first().waitFor();
  const input = page.getByRole('combobox', { name: '搜索页面', exact: true });
  const popup = page.locator('.home-search-popover:visible'), options = popup.getByRole('option');
  const search = async value => { await page.locator('[data-section]').first().waitFor(); await input.fill(value); await popup.waitFor(); };
  await search('全量检索'); assert.equal(await options.count(), 28); await popup.getByText('找到 28 个匹配页面', { exact: true }).waitFor();
  assert.ok((await options.last().textContent()).includes('全量检索页面27'));
  await input.press('ArrowUp'); assert.equal(await input.getAttribute('aria-activedescendant'), 'home-search-option-27');
  await input.press('ArrowDown'); assert.equal(await input.getAttribute('aria-activedescendant'), 'home-search-option-0');
  await input.press('Escape'); await popup.waitFor({ state: 'hidden' }); assert.equal(await input.inputValue(), '全量检索');
  await input.click(); await popup.waitFor(); await page.locator('main.el-main').click({ position: { x: 10, y: 10 } }); await popup.waitFor({ state: 'hidden' });
  await search('全量模糊'); const complete = popup.locator(`[data-search-result="bookmark-${bookmark.id}"]`);
  assert.equal(await complete.locator('.home-search-title').textContent(), fullTitle); assert.equal(await complete.locator('.home-search-description').textContent(), fullDescription); assert.equal(await popup.locator('script').count(), 0);
  await search('搜索目标 颜色变量'); assert.equal(await options.count(), 1); assert.equal(await options.first().getAttribute('data-search-result'), 'bookmark-' + bookmark.id);
  await search('sample=exact'); const href = new URL(await options.first().getAttribute('href'), origin); assert.equal(href.searchParams.get('sample'), 'exact path'); assert.equal(href.searchParams.get('fromCategory'), String(another.id)); assert.equal(href.hash, '#detail');
  await options.first().click(); await page.waitForURL(url => url.pathname === '/test'); assert.equal(new URL(page.url()).searchParams.get('sample'), 'exact path'); assert.equal(new URL(page.url()).hash, '#detail');
  await page.getByRole('button', { name: '返回收藏', exact: true }).click(); await page.waitForURL(url => url.pathname === '/home'); assert.equal(new URL(page.url()).searchParams.get('category'), String(another.id));
  await page.locator(`[data-bookmark-id="${bookmark.id}"]`).click();
  await page.waitForURL(url => url.pathname === '/test' && url.hash === '#detail');
  const fromCard = new URL(page.url());
  assert.equal(fromCard.searchParams.get('sample'), 'exact path');
  assert.equal(fromCard.searchParams.get('fromCategory'), String(another.id));
  await page.getByRole('button', { name: '返回收藏', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/home' && url.searchParams.get('category') === String(another.id));
  console.log('PASS: 跨分类模糊匹配、完整标题简介、同源书签在卡片与搜索中保留参数、锚点和来源分类');

  await search('整理 流图'); assert.equal(await options.count(), 1); await input.press('ArrowDown'); await input.press('Enter'); await page.waitForURL(url => url.pathname === '/flowchart'); assert.equal(new URL(page.url()).searchParams.get('view'), 'search');
  await page.getByRole('button', { name: '返回收藏', exact: true }).click(); await page.waitForURL(url => url.pathname === '/home');
  await search('文本翻译'); assert.equal(await options.count(), 1); assert.equal(await options.first().getAttribute('data-search-result'), 'route-/translation');
  await search('外部页面'); const outside = popup.locator(`[data-search-result="bookmark-${external.id}"]`); assert.equal(await outside.getAttribute('href'), 'https://example.test/articles/one?q=detail#anchor'); assert.equal(await outside.getAttribute('target'), '_blank'); assert.match(await outside.getAttribute('rel'), /noopener/);
  await page.context().route('https://example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>External fixture</h1>' }));
  const opened = page.context().waitForEvent('page'); await outside.click(); const tab = await opened; await tab.waitForLoadState(); assert.equal(tab.url(), 'https://example.test/articles/one?q=detail#anchor'); await tab.close();
  await search('没有这个页面12345'); await popup.getByText('没有匹配的页面，换个名称、简介关键词或路径试试。', { exact: true }).waitFor();
  await input.fill(''); await popup.waitFor({ state: 'hidden' }); assert.equal(await input.getAttribute('aria-expanded'), 'false');
  for (let attempt = 0; attempt < 15; attempt++) {
    await search('没有这个页面12345'); await popup.waitFor(); await input.fill('');
    await popup.waitFor({ state: 'hidden', timeout: 2000 });
  }
  await search('全量检索'); await input.hover(); await page.locator('.home-search .el-input__clear').click(); await popup.waitFor({ state: 'hidden' }); assert.equal(await input.inputValue(), '');
  await search('全量检索'); await input.dispatchEvent('compositionstart'); await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true }); assert.equal(new URL(page.url()).pathname, '/home'); await input.dispatchEvent('compositionend');
  console.log('PASS: 不连续文字模糊匹配、未收藏站内页面、外链安全新窗口、无结果与清空、输入法确认');

  for (const mode of ['light', 'dark']) {
    await request('PUT', '/theme', { mode, primaryColor: '#409eff', overlay: 0.35 });
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size); await page.goto(origin + '/home'); await input.waitFor(); await page.waitForFunction(value => document.documentElement.dataset.theme === value, mode);
      await search('全量检索'); assert.equal(await options.count(), 28);
      await popup.evaluate(async el => { const animations = []; for (let node = el; node; node = node.parentElement) animations.push(...node.getAnimations()); await Promise.all(animations.map(item => item.finished.catch(() => {}))); });
      const box = await popup.boundingBox(); assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1, JSON.stringify({ size, box }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const list = popup.locator('.home-search-list'); await list.hover(); await page.mouse.wheel(0, 500); await page.waitForFunction(() => document.querySelector('.home-search-popover .home-search-list').scrollTop > 0);
      await input.press('Escape'); await input.click(); await popup.waitFor();
      for (let index = 0; index < 28; index++) await input.press('ArrowDown'); await options.last().waitFor({ state: 'visible' });
      const end = await options.last().boundingBox(), viewport = await list.boundingBox(); assert.ok(end.y + end.height <= viewport.y + viewport.height + 1);
      await search('全量模糊'); const item = popup.locator(`[data-search-result="bookmark-${bookmark.id}"]`);
      assert.equal(await item.locator('.home-search-title').textContent(), fullTitle); assert.ok(await item.locator('.home-search-title').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1));
      if (artifacts) await page.screenshot({ path: path.join(artifacts, `home-search-${mode}-${size.width}.png`), fullPage: true });
      await input.press('Tab'); await popup.waitFor({ state: 'hidden' });
      console.log(`PASS: ${mode} ${size.width}×${size.height} 浮框边界、全量结果滚动、完整文字和键盘定位`);
    }
  }
  const login = await request('POST', '/users/login', { username: 'browser-bob', password: 'browser-password' });
  const bobCategory = await request('POST', '/menu/addMenus', { title: 'Bob独有分类' }, login.token);
  await request('POST', '/menu/addSubmenus/' + bobCategory.id, { title: '隔离私有入口', targetUrl: '/test' }, login.token);
  await request('POST', '/menu/addSubmenus/' + bobCategory.id, { title: '伪装管理入口', targetUrl: '/admin/users' }, login.token);
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto(origin + '/home'); await search('隔离私有入口'); assert.equal(await options.count(), 0);
  await search('用户管理'); assert.ok(await options.count() >= 1);
  await page.evaluate(session => { localStorage.setItem('token', session.token); localStorage.setItem('user', JSON.stringify(session.user)); }, login);
  await page.reload(); await input.waitFor(); await search('隔离私有入口'); assert.equal(await options.count(), 1);
  await search('用户管理'); assert.equal(await options.count(), 0); await search('伪装管理入口'); assert.equal(await options.count(), 0);
  assert.deepEqual(errors, []); console.log('PASS: 账号书签隔离、普通账号隐藏管理员路由与伪装的管理书签、无前端运行时错误');
};
