const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  const origin = new URL(page.url()).origin, token = await page.evaluate(() => localStorage.getItem('token'));
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const request = async (method, route, body) => {
    const response = await fetch(api + route, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json(); assert.ok(response.ok, result.message); return result.data || result;
  };
  await require('../migrations/todos')(); await require('../migrations/reports')();
  const longText = '完整内容与换行，<script>仅为文本</script>。\n'.repeat(40).trim();
  for (let i = 1; i <= 31; i++) await request('POST', '/todos', { title: `局部滚动待办${i}`, notes: i === 31 ? longText : '', recurrence: 'none', important: i === 31 });
  for (let i = 1; i <= 25; i++) await request('POST', '/reports', { type: 'daily', date: `2026-09-${String(i).padStart(2, '0')}`, accomplishments: `工作记录${i}`, plans: longText, blockers: '' });
  const category = await request('POST', '/questions/categories', { name: '滚动题库' });
  for (let i = 1; i <= 26; i++) await request('POST', '/questions', { categoryId: category.id, question: `练习题${String(i).padStart(2, '0')}\n${i === 1 ? longText : ''}`, answer: longText });
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  const snapshot = async name => { if (artifacts) await page.screenshot({ path: path.join(artifacts, name + '.png') }); };
  async function scroll(selector, minimum = 180) {
    const region = page.locator(selector);
    await region.waitFor();
    const size = await region.evaluate(el => ({ height: el.clientHeight, content: el.scrollHeight }));
    assert.ok(size.height >= minimum, JSON.stringify({ selector, size }));
    assert.ok(size.content > size.height + 1, JSON.stringify({ selector, size }));
    await region.scrollIntoViewIfNeeded(); await region.hover(); await page.mouse.wheel(0, 500);
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, selector);
    await region.evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }));
    await region.focus(); await region.press('PageDown');
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, selector);
    await region.evaluate(node => new Promise(resolve => {
      let previous = node.scrollTop, stable = 0;
      const check = () => { stable = Math.abs(node.scrollTop - previous) < 0.5 ? stable + 1 : 0; previous = node.scrollTop; if (stable >= 4) resolve(); else requestAnimationFrame(check); };
      requestAnimationFrame(check);
    }));
    await region.evaluate(el => { el.blur(); el.scrollTo({ top: 0, behavior: 'instant' }); });
    if (selector.endsWith('.app-table-scroll')) {
      await region.evaluate(el => { el.scrollTop = el.scrollHeight; }); await region.hover();
      const outer = await page.locator('.app-page').evaluate(el => el.scrollTop);
      await page.mouse.wheel(0, 600);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(Math.abs(await page.locator('.app-page').evaluate(el => el.scrollTop) - outer) <= 1, '表格到底后滚轮不应带动外层页面');
      await region.evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }));
    }
  }
  async function layout(selector, fits) {
    const result = await page.evaluate(selector => {
      const root = document.querySelector('.app-page'), body = document.querySelector(selector);
      const r = body.getBoundingClientRect(); return { height: root.clientHeight, content: root.scrollHeight, width: document.documentElement.scrollWidth, viewport: innerWidth, body: r.height, top: r.top, bottom: r.bottom, screen: innerHeight };
    }, selector);
    assert.ok(result.width <= result.viewport + 1, JSON.stringify(result));
    if (fits) assert.ok(result.content <= result.height + 1 && result.bottom <= result.screen + 1, JSON.stringify(result));
    assert.ok(result.body >= 180, JSON.stringify(result));
  }
  for (const mode of ['light', 'dark']) {
    await request('PUT', '/theme', { mode, primaryColor: '#409eff', overlay: 0.35 });
    for (const size of [{ width: 1280, height: 900, fits: true }, { width: 1366, height: 768, fits: true }, { width: 1366, height: 620, todoFits: true }, { width: 390, height: 844 }, { width: 390, height: 700, todoFits: true }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      for (const [route, ready, selector] of [
        ['/todos', '.todo-item', '.todo-results .app-table-scroll'],
        ['/reports', '.report-item', '.report-results .app-table-scroll'],
        ['/test', '.color-card', '.palette-scroll'],
      ]) {
        await page.goto(origin + route); await page.locator(ready).first().waitFor();
        await page.waitForFunction(value => document.documentElement.dataset.theme === value, mode);
        await layout(selector, size.fits || (route === '/todos' && size.todoFits)); await scroll(selector);
        if (route !== '/test') {
          const box = await page.locator(selector).boundingBox(), head = await page.locator('.app-table thead th').first().boundingBox(); assert.ok(head.y >= box.y - 1, JSON.stringify({ selector, box, head }));
          const actions = page.locator('.app-table tbody .app-table__actions').first(); await actions.getByRole('button').first().waitFor();
          const footer = await page.locator('.app-table-pagination').boundingBox(); if (size.fits) assert.ok(footer.y + footer.height <= size.height + 1);
        }
        await page.locator('.app-page').evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' })); await snapshot(`${route.slice(1)}-${mode}-${size.width}x${size.height}`);
      }
      await page.goto(origin + '/questions'); await page.getByText('全部分类 · 26 道题', { exact: true }).waitFor();
      await page.getByRole('button', { name: '开始刷题', exact: true }).last().click(); await page.getByRole('button', { name: '展开答案', exact: true }).click();
      await layout('.practice-scroll', size.fits); await scroll('.practice-scroll');
      await page.getByRole('button', { name: '下一题', exact: true }).click(); await page.getByText('第 2 / 26 题 · 滚动题库', { exact: true }).waitFor(); assert.equal(await page.locator('#practice-answer').count(), 0);
      await page.getByRole('button', { name: '题库管理', exact: true }).click(); await page.locator('.question-list-item').first().waitFor();
      await layout('.question-list-scroll', size.fits); await scroll('.question-list-scroll');
      await page.getByRole('button', { name: '下一页', exact: true }).click(); await page.getByText(/第 2 \/ 2 页/).waitFor(); assert.equal(await page.locator('.question-list-item').count(), 6);
      await page.getByRole('button', { name: '上一页', exact: true }).click(); await page.getByText(/第 1 \/ 2 页/).waitFor();
      await page.locator('.app-page').evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' })); await snapshot(`questions-${mode}-${size.width}x${size.height}`);
      console.log(`PASS: ${mode} ${size.width}×${size.height} 四页局部滚动、最小高度、滚轮键盘、分页及切题收起答案`);
    }
  }
  for (const [route, ready, selector] of [['/todos', '.todo-item', '.todo-results .app-table-scroll'], ['/reports', '.report-item', '.report-results .app-table-scroll'], ['/test', '.color-card', '.palette-scroll'], ['/questions', '.practice-area', '.practice-scroll']]) {
    await page.setViewportSize({ width: 1280, height: 900 }); await page.goto(origin + route); await page.locator(ready).first().waitFor();
    const before = await page.locator(selector).evaluate(el => el.clientHeight);
    await page.setViewportSize({ width: 1280, height: 1100 }); await page.waitForFunction(({ selector, before }) => document.querySelector(selector).clientHeight > before + 100, { selector, before });
    await page.setViewportSize({ width: 1280, height: 768 }); await page.waitForFunction(({ selector, before }) => document.querySelector(selector).clientHeight < before, { selector, before });
  }
  console.log('PASS: 四页不刷新实时缩放，滚动区域随可用高度伸缩');
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto(origin + '/todos'); await page.locator('.todo-item').first().waitFor();
  assert.equal(await page.getByText(longText, { exact: true }).count(), 0, '备注正文不铺在表格内');
  await page.getByRole('button', { name: '查看备注：局部滚动待办31', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '待办备注', exact: true }), input = dialog.getByRole('textbox', { name: '完整待办备注' });
  assert.equal(await input.inputValue(), longText);
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size); const rect = await dialog.locator('.el-dialog').count() ? await dialog.locator('.el-dialog').boundingBox() : await dialog.boundingBox();
    // Element Plus exposes the dialog itself, unlike MessageBox's full-screen wrapper.
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= size.width + 1 && rect.y + rect.height <= size.height + 1);
    assert.equal(await input.inputValue(), longText); await snapshot('notes-' + size.width);
  }
  await input.fill('取消的改动'); await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '查看备注：局部滚动待办31', exact: true }).click(); assert.equal(await input.inputValue(), longText);
  await input.fill('修改后的备注，完整保存。');
  await page.route('**/api/todos/*', route => route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { message: '测试备注保存失败' } }) : route.fallback());
  await dialog.getByRole('button', { name: '保存', exact: true }).click(); await page.getByRole('dialog', { name: '请求失败', exact: true }).getByRole('button', { name: '知道了', exact: true }).click(); assert.equal(await input.inputValue(), '修改后的备注，完整保存。');
  await page.unroute('**/api/todos/*'); await dialog.getByRole('button', { name: '保存', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  const item = (await request('GET', '/todos')).items.find(item => item.title === '局部滚动待办31'); assert.equal(item.notes, '修改后的备注，完整保存。'); assert.equal(item.important, true); assert.equal(item.recurrence, 'none');
  assert.deepEqual(errors, []); console.log('PASS: 备注独立弹窗、全文读取、取消保留、失败重试、仅修改备注字段及无运行错误');
};
