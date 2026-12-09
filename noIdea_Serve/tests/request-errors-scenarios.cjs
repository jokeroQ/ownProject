const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  const origin = new URL(page.url()).origin;
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const box = page.getByRole('dialog', { name: '请求失败', exact: true });
  const dismiss = async () => { await box.getByRole('button', { name: '知道了', exact: true }).click(); await box.waitFor({ state: 'hidden' }); };
  const request = async (name, config = {}) => page.evaluate(async ({ name, config }) => {
    const { default: client } = await import('/src/api/apiClient.ts');
    const { getErrorMessage, showErrorMessage } = await import('/src/utils/errors.ts');
    try { const response = await client.get('/__error-smoke/' + name, config); return { success: true, data: response.data }; }
    catch (error) { showErrorMessage(error, '不应重复显示的页面提示'); return { success: false, message: getErrorMessage(error, 'fallback') }; }
  }, { name, config });
  await page.route('**/api/__error-smoke/**', route => {
    const kind = new URL(route.request().url()).pathname.split('/').pop();
    if (kind === 'network') return route.abort('failed');
    if (kind === 'timeout') return new Promise(resolve => setTimeout(() => route.fulfill({ json: { status: 200 } }).catch(() => {}).finally(resolve), 300));
    if (kind === 'stale') return new Promise(resolve => setTimeout(() => route.fulfill({ status: 500, json: { message: '旧账号错误' } }).catch(() => {}).finally(resolve), 200));
    if (kind === 'business') return route.fulfill({ json: { status: 409, message: '业务冲突，请重新加载。' } });
    if (kind === 'html') return route.fulfill({ status: 502, contentType: 'text/html', body: '<html>upstream error</html>' });
    if (kind === 'success') return route.fulfill({ json: { status: 200, data: '成功' } });
    return route.fulfill({ status: kind === 'permission' ? 403 : kind === 'quota' ? 429 : 500, json: { message: kind === 'blob' ? '导出错误，文件未生成。' : kind === 'permission' ? '没有权限访问此内容。' : kind === 'quota' ? '请稍后再试，调用频率受限。' : '保存失败，请稍后重试。<script>只显示文字</script>' } });
  });
  assert.equal((await request('success')).success, true); assert.equal(await box.count(), 0);
  await Promise.all([request('server'), request('server'), request('permission'), request('quota')]);
  await box.waitFor(); assert.equal(await page.locator('.el-message-box:visible').count(), 1);
  assert.equal(await box.locator('.app-request-errors p').count(), 3); assert.equal(await box.locator('script').count(), 0); assert.equal(await page.locator('.el-message--error').count(), 0);
  await dismiss(); assert.equal(await request('business').then(result => result.message), '业务冲突，请重新加载。'); await dismiss();
  assert.equal((await request('network')).message, '网络连接失败，请检查网络及后端服务后重试。'); await dismiss();
  assert.equal((await request('timeout', { timeout: 40 })).message, '请求超时，请稍后重试。'); await dismiss();
  assert.equal((await request('html')).message, '服务暂时不可用，请稍后重试。'); await dismiss();
  assert.equal((await request('blob', { responseType: 'blob' })).message, '导出错误，文件未生成。'); await dismiss();
  console.log('PASS: 成功响应、并发错误合并去重、HTML纯文本、HTTP与业务失败、网络/超时、下载错误及页面无重复提示');

  await page.evaluate(async () => {
    const { default: client } = await import('/src/api/apiClient.ts');
    const controller = new AbortController(); const promise = client.get('/__error-smoke/timeout', { signal: controller.signal }); controller.abort(); await promise.catch(() => {});
    const token = localStorage.getItem('token');
    const pending = client.get('/__error-smoke/stale').catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 50)); localStorage.setItem('token', 'newer-account'); await pending; localStorage.setItem('token', token);
    await client.get('/__error-smoke/server', { errorNotice: false }).catch(() => {});
  });
  assert.equal(await box.count(), 0);
  console.log('PASS: 主动取消、旧账号响应和调用方明确接管的错误不弹公共框');

  for (const theme of ['light', 'dark']) {
    await fetch(api + '/theme', { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: theme, primaryColor: '#409eff', overlay: 0.35 }) });
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size); await page.goto(origin + '/home'); await page.locator('[data-section]').first().waitFor(); await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
      await request('server'); await box.waitFor();
      const panel = box.locator('.el-message-box');
      await panel.evaluate(async el => { const animations = []; for (let node = el; node; node = node.parentElement) animations.push(...node.getAnimations()); await Promise.all(animations.map(item => item.finished.catch(() => {}))); });
      const bounds = await panel.boundingBox(); assert.ok(bounds.width <= 420 && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= size.width + 1 && bounds.y + bounds.height <= size.height + 1, JSON.stringify(bounds));
      if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); await page.screenshot({ path: path.join(artifacts, `request-error-${theme}-${size.width}.png`), fullPage: true }); }
      await dismiss();
    }
  }
  console.log('PASS: 统一报错弹窗在320/390/1280像素和横屏深浅色下尺寸、按钮与边界正常');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(origin + '/'); await page.waitForURL(url => url.pathname === '/home');
  const fromCategory = await page.locator('[data-category]').first().getAttribute('data-category');
  const destination = `/dinner?fromCategory=${fromCategory}#wheel`;
  await page.goto(origin + destination);
  await page.getByRole('heading', { name: '今晚吃什么', exact: true }).waitFor();
  await page.route('**/api/__error-smoke/expired', route => route.fulfill({ status: 401, json: { message: '会话已过期' } }));
  await page.evaluate(() => { import('/src/api/apiClient.ts').then(({ default: client }) => client.get('/__error-smoke/expired').catch(() => {})); });
  await page.waitForURL(url => url.pathname === '/'); await box.waitFor(); await box.getByText('登录已失效，请重新登录。', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('token')), null); assert.equal(await page.locator('.el-message-box:visible').count(), 1);
  assert.equal(new URL(page.url()).searchParams.get('redirect'), destination);
  await dismiss();
  await page.getByRole('button', { name: '注册', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/register' && url.searchParams.get('redirect') === destination);
  await page.getByRole('button', { name: '返回登录', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/' && url.searchParams.get('redirect') === destination);
  await page.getByRole('textbox', { name: '用户名', exact: true }).fill('cara'); await page.locator('input[type=password]').fill('incorrect-password'); await page.getByRole('button', { name: '登录', exact: true }).click();
  await box.waitFor(); assert.equal(new URL(page.url()).pathname, '/'); assert.equal(await page.locator('input[type=password]').inputValue(), 'incorrect-password'); assert.equal(await page.locator('.el-message--error').count(), 0); await dismiss();
  await page.locator('input[type=password]').fill('browser-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL(origin + destination);
  await page.goto(origin + '/?' + new URLSearchParams({ redirect: destination }));
  await page.waitForURL(origin + destination);
  await page.getByRole('button', { name: '返回收藏', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/home' && url.searchParams.get('category') === fromCategory);
  await page.locator('[data-section]').first().waitFor();
  let saveFails = true;
  await page.route('**/api/menu/addMenus', route => saveFails ? route.fulfill({ status: 500, json: { message: '分类保存失败，测试重试' } }) : route.fallback());
  await page.getByRole('button', { name: '添加分类', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '添加标签', exact: true });
  await editor.getByPlaceholder('请输入标签名称').fill('失败后可以重试的分类');
  await editor.getByRole('button', { name: '确认', exact: true }).click(); await box.waitFor(); await dismiss();
  assert.equal(await editor.getByPlaceholder('请输入标签名称').inputValue(), '失败后可以重试的分类'); assert.equal(await page.locator('.el-message--error').count(), 0);
  saveFails = false; await editor.getByRole('button', { name: '确认', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
  await page.locator('.el-menu-item').getByText('失败后可以重试的分类', { exact: true }).waitFor(); await page.unroute('**/api/menu/addMenus');
  await page.route('**/api/users/me', route => route.fulfill({ status: 401, json: { message: '会话已过期' } }));
  await page.goto(origin + '/'); await box.waitFor(); await box.getByText('登录已失效，请重新登录。', { exact: true }).waitFor(); assert.equal(await page.evaluate(() => localStorage.getItem('token')), null); await dismiss();
  assert.deepEqual(errors, []); console.log('PASS: 会话到期后提示一次，重新登录与已登录访问均恢复目标路径，注册往返保留参数，分类保存失败可重试');
};
