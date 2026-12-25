const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(12000);
  await require('../migrations/reports')();
  await page.reload();
  const origin = new URL(page.url()).origin;
  const navigation = page.getByRole('navigation', { name: '已打开的页面' });
  const tab = name => navigation.getByRole('link', { name, exact: true });
  const close = name => navigation.getByRole('button', { name: `关闭${name}`, exact: true });
  const labels = async () => (await navigation.getByRole('link').allTextContents()).map(label => label.trim());
  const home = tab('我的收藏');
  const reports = tab('工作日报');
  const signature = tab('我的签名板');
  const closeAll = close('全部标签');
  const canvas = page.locator('[data-signature-canvas]');
  await home.waitFor();
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const request = async (route, method = 'GET', body) => {
    const response = await fetch(api + route, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(response.ok, `${method} ${route} ${response.status}`);
    return (await response.json()).data;
  };
  const menus = await request('/menu/getMenus');

  async function openBookmark(targetUrl) {
    if (new URL(page.url()).pathname !== '/home') await home.click();
    await page.waitForURL(target => target.pathname === '/home');
    const category = menus.find(menu => menu.menuLists.some(item => item.targetUrl === targetUrl));
    assert.ok(category, `Missing ${targetUrl} bookmark`);
    const bookmark = category.menuLists.find(item => item.targetUrl === targetUrl);
    const card = page.locator(`[data-section="${category.id}"] .draggable-item`)
      .filter({ hasText: bookmark.title });
    await card.click();
    await page.waitForURL(target => target.pathname === targetUrl);
    assert.equal(new URL(page.url()).searchParams.get('fromCategory'), String(category.id));
  }
  const ink = () => canvas.evaluate(element => {
    const pixels = element.getContext('2d').getImageData(0, 0, element.width, element.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] && pixels[i] + pixels[i + 1] + pixels[i + 2] < 650) count++;
    }
    return count;
  });
  async function drawSignature() {
    await canvas.waitFor();
    const bounds = await canvas.boundingBox();
    const x = bounds.x + 25, y = bounds.y + 30;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + 80, y + 35, { steps: 12 }); await page.mouse.up();
    assert.ok(await ink() > 20);
  }

  assert.deepEqual(await labels(), ['我的收藏']);
  assert.equal(await close('我的收藏').count(), 0);
  assert.equal(await closeAll.count(), 0);
  await openBookmark('/reports');
  await page.getByRole('button', { name: '周报', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('type') === 'weekly');
  const search = page.getByRole('textbox', { name: '搜索报告内容' });
  await search.fill('跨页核对');
  await search.press('Enter');
  await page.waitForURL(url => url.searchParams.get('keyword') === '跨页核对');
  const reportUrl = page.url();
  await openBookmark('/signPad');
  await drawSignature();

  await reports.click();
  await page.waitForURL(reportUrl);
  assert.equal(await search.inputValue(), '跨页核对');
  assert.equal(await page.getByRole('button', { name: '周报', exact: true }).getAttribute('aria-pressed'), 'true');
  await signature.click();
  await page.waitForURL(url => url.pathname === '/signPad');
  assert.ok(await ink() > 20, 'Switching away keeps the unsubmitted signature');
  await page.getByRole('button', { name: '撤销上一笔', exact: true }).click();
  await reports.click();
  await page.waitForURL(reportUrl);
  await signature.click();
  await page.waitForURL(url => url.pathname === '/signPad');
  await page.getByRole('button', { name: '重做下一笔', exact: true }).click();
  assert.ok(await ink() > 20, 'The redo history belongs to the open signature tab');

  const saved = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/signatures'));
  await page.getByRole('button', { name: '保存签名', exact: true }).click();
  assert.equal((await saved).status(), 201);
  await page.locator('[data-signature-preview]').first().waitFor();
  assert.equal(await ink(), 0, 'A saved signature leaves a blank canvas');
  await drawSignature();
  await page.locator('[data-signature-preview]').first().click();
  const preview = page.getByRole('dialog', { name: '签名预览' });
  await preview.getByRole('img', { name: '已保存的签名' }).waitFor();
  await page.evaluate(() => history.back());
  await page.waitForURL(reportUrl);
  await preview.waitFor({ state: 'hidden' });
  await close('我的签名板').click();
  await signature.waitFor({ state: 'detached' });
  assert.equal(page.url(), reportUrl, 'Closing an inactive tab keeps the active page');
  await openBookmark('/signPad');
  assert.equal(await ink(), 0, 'Closing the cached tab discards its canvas');
  await page.reload();
  await signature.waitFor();
  assert.equal(await signature.getAttribute('aria-current'), 'page');
  assert.equal(await reports.count(), 1);
  await close('我的签名板').click();
  await page.waitForURL(reportUrl);
  await signature.waitFor({ state: 'detached' });
  console.log('PASS: 真实书签打开、日报筛选恢复、签名笔迹保留、预览关闭、关闭及刷新恢复');

  for (const target of ['/chat', '/flowchart', '/test', '/signPad?fromCategory=8#preview']) {
    await page.goto(origin + target);
    await navigation.waitFor();
  }
  const directSignatureUrl = page.url();
  await home.click();
  await page.waitForURL(url => url.pathname === '/home');
  await signature.click();
  await page.waitForURL(directSignatureUrl);
  assert.ok(directSignatureUrl.endsWith('/signPad?fromCategory=8#preview'));
  assert.equal(await navigation.getByRole('link').count(), 6);
  const theme = await request('/theme');
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  for (const mode of ['light', 'dark']) {
    await request('/theme', 'PUT', { ...theme, mode });
    await page.reload();
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, mode);
    for (const viewport of [
      { width: 1280, height: 900 }, { width: 320, height: 568 },
      { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 568, height: 320 },
    ]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => {
        const strip = document.querySelector('.workspace-tabs__scroller');
        const active = strip?.querySelector('.is-current');
        if (!strip || !active) return false;
        const bounds = strip.getBoundingClientRect(), row = active.getBoundingClientRect();
        return row.left >= bounds.left - 1 && row.right <= bounds.right + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          document.documentElement.scrollHeight <= innerHeight + 1;
      });
      await close('我的签名板').click({ trial: true });
      await closeAll.click({ trial: true });
      const bulk = await closeAll.boundingBox();
      assert.ok(bulk.x >= 0 && bulk.x + bulk.width <= viewport.width, 'Bulk close stays in the viewport');
      if (artifacts) await page.screenshot({
        path: path.join(artifacts, `${mode}-${viewport.width}x${viewport.height}.png`),
        animations: 'disabled',
      });
    }
  }
  await page.setViewportSize({ width: 320, height: 568 });
  const scroller = navigation.locator('.workspace-tabs__scroller');
  await scroller.hover();
  await page.mouse.wheel(0, -2000);
  await page.waitForFunction(() => document.querySelector('.workspace-tabs__scroller')?.scrollLeft === 0);
  assert.ok(await home.isVisible(), 'The pinned home tab remains available');
  await reports.click();
  await page.waitForURL(reportUrl);
  console.log('PASS: 完整地址恢复、五种视口及深浅色、窄屏可滚动切换');

  await page.setViewportSize({ width: 1280, height: 900 });
  const homeAddress = new URL(await home.getAttribute('href'), origin).href;
  await tab('流程图').click();
  await page.waitForURL(url => url.pathname === '/flowchart');
  await page.locator('[data-node]').first().waitFor();
  await page.getByRole('button', { name: '+ 步骤', exact: true }).click();
  const beforeClose = await labels();
  const leaveFlowchart = page.getByRole('dialog', { name: '离开流程图', exact: true });
  await closeAll.click();
  await leaveFlowchart.getByRole('button', { name: '继续编辑', exact: true }).click();
  assert.equal(new URL(page.url()).pathname, '/flowchart');
  assert.deepEqual(await labels(), beforeClose, 'Cancelling navigation keeps every tab');
  await closeAll.click();
  await leaveFlowchart.getByRole('button', { name: '离开', exact: true }).click();
  await page.waitForURL(homeAddress);
  await closeAll.waitFor({ state: 'detached' });
  assert.deepEqual(await labels(), ['我的收藏']);
  await page.reload();
  await home.waitFor();
  assert.deepEqual(await labels(), ['我的收藏'], 'Bulk close persists on refresh');

  await openBookmark('/signPad');
  await drawSignature();
  await home.click();
  await page.waitForURL(url => url.pathname === '/home');
  await closeAll.focus();
  await closeAll.press('Enter');
  await closeAll.waitFor({ state: 'detached' });
  assert.deepEqual(await labels(), ['我的收藏']);
  await openBookmark('/signPad');
  assert.equal(await ink(), 0, 'Bulk close releases the cached canvas');
  await page.locator('[data-signature-preview]').first().waitFor();
  console.log('PASS: 全部关闭返回原收藏分类、取消时保留标签、首页键盘操作、刷新恢复及签名历史保留');

  await page.goto(origin + '/admin/users');
  await tab('用户管理').waitFor();
  await home.click();
  await page.waitForURL(url => url.pathname === '/home');
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await page.waitForURL(origin + '/');
  await navigation.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => sessionStorage.getItem('noidea.workspace-tabs')), null);
  await page.locator('input').first().fill('browser-alice');
  await page.locator('input[type=password]').fill('browser-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/home' && url.searchParams.has('category'));
  await home.waitFor();
  assert.deepEqual(await labels(), ['我的收藏']);
  await page.evaluate(() => {
    const userId = JSON.parse(localStorage.getItem('user')).id;
    sessionStorage.setItem('noidea.workspace-tabs', JSON.stringify({
      userId, paths: ['/register', '//example.test', '/admin/users', '/signPad', '/signPad#ink'],
    }));
  });
  await page.reload();
  await signature.waitFor();
  assert.deepEqual(await labels(), ['我的收藏', '我的签名板']);
  await page.goto(origin + '/admin/users');
  await page.waitForURL(url => url.pathname === '/home');
  assert.equal(await tab('用户管理').count(), 0);
  console.log('PASS: 退出清理、账号切换、无权路由及重复标签恢复校验');
};
