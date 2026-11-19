const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(20000);
  const service = require('../services/translationService'); let mode = 'ok', clock = 0;
  service.translate = service.createTranslationService({ clock: () => (clock += 60000), request: async (text, source, target) => {
    if (mode === 'quota') return { responseStatus: 429 };
    if (mode === 'error') throw new Error('fixture-network-failure');
    return { responseStatus: 200, responseData: { translatedText: mode === 'long' ? 'Long output.\n'.repeat(100) : target === 'en' ? (text === '你好，世界！' ? 'Hello, world!' : 'A translated paragraph. <script>literal text</script>') : '你好，世界！' } };
  } }).translate;
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const origin = new URL(page.url()).origin, token = await page.evaluate(() => localStorage.getItem('token'));
  const request = async (method, route, body) => { const response = await fetch(api + route, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); assert.ok(response.ok); return (await response.json()).data; };
  const menus = await request('GET', '/menu/getMenus'), category = menus.find(menu => menu.menuLists.some(item => item.targetUrl === '/translation'));
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  const snapshot = async name => { if (artifacts) await page.screenshot({ path: path.join(artifacts, name + '.png'), fullPage: true }); };
  const input = page.getByRole('textbox', { name: '待翻译原文', exact: true }), output = page.getByRole('textbox', { name: '翻译结果', exact: true });
  const translate = async text => { await input.fill(text); await page.getByRole('button', { name: '翻译', exact: true }).click(); await output.waitFor(); };
  await page.goto(origin + '/translation'); await input.waitFor(); await page.goto(origin + '/home');
  await page.locator(`[data-category="${category.id}"]`).click(); await page.locator('.bookmark-title').getByText('文本翻译', { exact: true }).click(); await page.waitForURL(url => url.pathname === '/translation'); await input.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('fromCategory'), String(category.id));
  assert.ok(await page.getByRole('button', { name: '翻译', exact: true }).isDisabled());
  await translate('你好，世界！'); assert.equal(await output.inputValue(), 'Hello, world!');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.__translationCopied = value; } } }));
  await page.getByRole('button', { name: '复制译文', exact: true }).click(); assert.equal(await page.evaluate(() => window.__translationCopied), 'Hello, world!');
  await page.getByRole('button', { name: '交换语言', exact: true }).click(); assert.equal(await input.inputValue(), 'Hello, world!'); assert.equal(await output.count(), 0);
  await input.press('Control+Enter'); await output.waitFor(); assert.equal(await output.inputValue(), '你好，世界！');
  await page.getByRole('button', { name: '交换语言', exact: true }).click();
  mode = 'quota'; await page.getByRole('button', { name: '翻译', exact: true }).click(); await page.getByRole('dialog', { name: '请求失败', exact: true }).getByText(/额度/).waitFor(); assert.equal(await input.inputValue(), '你好，世界！'); assert.equal(await output.count(), 0);
  await page.getByRole('dialog', { name: '请求失败', exact: true }).getByRole('button', { name: '知道了', exact: true }).click();
  mode = 'ok'; await page.getByRole('button', { name: '重试翻译', exact: true }).click(); await output.waitFor();
  mode = 'long'; await translate('长译文'); const full = await output.inputValue(); assert.ok(full.length > 1000); await page.getByRole('button', { name: '交换语言', exact: true }).click(); assert.equal(await input.inputValue(), full); await page.getByRole('alert').filter({ hasText: '内容已完整保留' }).waitFor(); assert.ok(await page.getByRole('button', { name: '翻译', exact: true }).isDisabled());
  mode = 'ok'; await page.getByRole('button', { name: '清空内容', exact: true }).click(); assert.equal(await input.inputValue(), ''); await page.getByRole('button', { name: '交换语言', exact: true }).click();
  console.log('PASS: 首页入口、真实后端编排、复制、语言交换、快捷键、配额反馈与重试、长译文反向翻译不截断');

  let release, started;
  const pending = new Promise(resolve => { started = resolve; });
  await page.route('**/api/translation', async route => { started(); await new Promise(resolve => { release = resolve; }); try { await route.fulfill({ json: { status: 200, data: { text: '不应显示的旧译文', provider: 'MyMemory', source: 'zh-CN', target: 'en' } } }); } catch { /* Request cancelled by editing the source. */ } });
  await input.fill('旧原文'); await page.getByRole('button', { name: '翻译', exact: true }).click(); await pending;
  await input.fill('新原文'); release(); await page.unroute('**/api/translation'); assert.equal(await output.count(), 0); assert.equal(await input.inputValue(), '新原文');
  const stopPending = new Promise(resolve => { started = resolve; });
  await page.route('**/api/translation', route => new Promise(resolve => { release = async () => { try { await route.abort(); } catch { /* Already cancelled. */ } resolve(); }; started(); }));
  await page.getByRole('button', { name: '翻译', exact: true }).click(); await stopPending; await page.getByRole('button', { name: '停止翻译', exact: true }).click(); await release(); await page.unroute('**/api/translation'); await page.getByText('翻译已停止，原文已保留。', { exact: true }).waitFor();
  await input.fill('键盘测试'); await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true }); assert.equal(await output.count(), 0);
  await page.locator('.translation-languages .el-select').last().click(); await page.getByRole('option', { name: '中文（简体）', exact: true }).click();
  await page.getByText('请选择不同的源语言和目标语言。', { exact: true }).waitFor(); assert.ok(await page.getByRole('button', { name: '翻译', exact: true }).isDisabled());
  await page.locator('.translation-languages .el-select').last().click(); await page.getByRole('option', { name: '英语', exact: true }).click();
  console.log('PASS: 编辑取消旧请求、停止翻译、输入法确认不误提交及相同语言禁用原因');

  const layout = () => page.evaluate(() => {
    const root = document.querySelector('.translation-page');
    const rect = node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
    return { pageHeight: root.clientHeight, scrollHeight: root.scrollHeight, scrollTop: root.scrollTop,
      input: rect(document.querySelector('#translation-input')), output: rect(document.querySelector('#translation-output,.translation-result-state,.translation-output-body > .app-loading-state')),
      content: rect(document.querySelector('.translation-content')), footer: rect(document.querySelector('.translation-footnotes')), viewport: innerHeight };
  });
  const scrollInside = async (field, selector) => {
    await field.hover(); await field.evaluate(el => el.scrollTop = 0);
    const before = (await layout()).scrollTop; await page.mouse.wheel(0, 200);
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, selector);
    assert.equal((await layout()).scrollTop, before, '长文本应在框内滚动，不能带动页面');
  };
  for (const theme of ['light', 'dark']) {
    await request('PUT', '/theme', { mode: theme, primaryColor: '#409eff', overlay: 0.35 });
    for (const size of [{ width: 1280, height: 900, fits: true }, { width: 1366, height: 768, fits: true }, { width: 1920, height: 1080, fits: true }, { width: 390, height: 844, fits: true }, { width: 320, height: 568, fits: false }, { width: 844, height: 390, fits: false }]) {
      await page.setViewportSize({ width: size.width, height: size.height }); await page.goto(origin + '/translation?fromCategory=' + category.id); await input.waitFor(); await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.translation-page,.translation-language-panel,.translation-editor')].every(el => el.scrollWidth <= el.clientWidth + 1)));
      await translate('中文测试\n第二段内容'); assert.ok((await output.inputValue()).includes('\n')); assert.equal(await page.locator('.translation-output-body script').count(), 0);
      await page.locator('.translation-page').evaluate(el => el.scrollTop = 0);
      const dimensions = await layout();
      assert.ok(dimensions.input.height >= 119 && dimensions.output.height >= 119, '文本框必须保留120px的最小编辑高度：' + JSON.stringify(dimensions));
      if (size.fits) {
        assert.ok(dimensions.scrollHeight <= dimensions.pageHeight + 1, '常用屏幕应一屏放满、不出现页面滚动：' + JSON.stringify(dimensions));
        assert.ok(dimensions.footer.bottom <= dimensions.viewport + 1 && Math.abs(dimensions.content.height - (dimensions.pageHeight - dimensions.content.top - (dimensions.viewport - dimensions.footer.bottom))) < 3, '内容应填满可用高度：' + JSON.stringify(dimensions));
      } else assert.ok(dimensions.scrollHeight > dimensions.pageHeight + 1, '低于最小高度时应可滚动，而不是压扁或裁切文本框');
      await snapshot(`translation-${theme}-${size.width}`);
      await input.fill('多行输入内容。\n'.repeat(70)); await scrollInside(input, '#translation-input');
      mode = 'long'; await translate('长译文滚动检查'); await scrollInside(output, '#translation-output'); mode = 'ok';
      const withLongText = await layout();
      if (size.fits) assert.ok(withLongText.scrollHeight <= withLongText.pageHeight + 1, '长译文不能撑高页面');
      if (size.width === 1280) {
        const before = (await layout()).input.height, savedInput = await input.inputValue(), savedOutput = await output.inputValue();
        await page.setViewportSize({ width: 1280, height: 1100 });
        await page.waitForFunction(value => document.querySelector('#translation-input').getBoundingClientRect().height > value + 100, before);
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.waitForFunction(value => document.querySelector('#translation-input').getBoundingClientRect().height < value, before);
        assert.equal(await input.inputValue(), savedInput); assert.equal(await output.inputValue(), savedOutput);
        const smaller = await layout(); assert.ok(smaller.scrollHeight <= smaller.pageHeight + 1);
        await page.setViewportSize({ width: size.width, height: size.height });
      }
      await page.locator('.translation-languages .el-select').first().click(); const option = page.getByRole('option', { name: '日语', exact: true }); await option.waitFor();
      const bounds = await option.evaluate(el => { const r = el.closest('.el-popper').getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: innerWidth, height: innerHeight }; });
      assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds)); await option.click();
      if (!size.fits) { await page.locator('.translation-page').evaluate(el => el.scrollTop = 0); await page.locator('.translation-page').focus(); await page.keyboard.press('PageDown'); await page.waitForFunction(() => document.querySelector('.translation-page').scrollTop > 0); }
      console.log(`PASS: ${theme} ${size.width}×${size.height} ${size.fits ? '一屏填满' : '最小高度与滚动兜底'}、框内滚动、窗口缩放与下拉框边界`);
    }
  }
  const { User } = require('../models'), owner = await User.findOne({ where: { username: 'cara' } });
  for (let index = 0; index < 51; index++) await require('../services/translationHistoryService').record(owner.id, { text: '历史原文' + index }, { text: 'History result ' + index, source: 'zh-CN', target: 'en', provider: 'MyMemory' });
  await page.getByRole('button', { name: '翻译历史', exact: true }).click();
  const history = page.getByRole('dialog', { name: '翻译历史', exact: true });
  await history.getByText('历史原文50', { exact: true }).waitFor(); assert.equal(await history.locator('.translation-history__item').count(), 50);
  await snapshot('translation-history-844x390');
  for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) { await page.setViewportSize(size); await snapshot('translation-history-' + size.width); }
  await history.locator('.translation-history__item').first().getByRole('button').click();
  assert.equal(await input.inputValue(), '历史原文50'); assert.equal(await output.inputValue(), 'History result 50');
  await page.reload(); await page.getByRole('button', { name: '翻译历史', exact: true }).click(); await history.getByText('历史原文50', { exact: true }).waitFor();
  await history.getByRole('button', { name: '清空翻译历史', exact: true }).click();
  await page.getByRole('dialog', { name: '清空翻译历史', exact: true }).getByRole('button', { name: '取消', exact: true }).click(); assert.equal(await history.locator('.translation-history__item').count(), 50);
  await history.getByRole('button', { name: '清空翻译历史', exact: true }).click();
  await page.getByRole('dialog', { name: '清空翻译历史', exact: true }).getByRole('button', { name: '清空', exact: true }).click(); await history.getByText('暂无翻译历史', { exact: true }).waitFor();
  await history.getByRole('button', { name: '关闭', exact: true }).click(); await history.waitFor({ state: 'hidden' });
  console.log('PASS: 最近50条翻译历史、完整恢复、刷新持久化、清空确认及取消保留');
  await page.getByRole('button', { name: '返回收藏', exact: true }).click(); await page.waitForURL(url => url.pathname === '/home'); assert.equal(new URL(page.url()).searchParams.get('category'), String(category.id));
  assert.deepEqual(errors, []);
};
