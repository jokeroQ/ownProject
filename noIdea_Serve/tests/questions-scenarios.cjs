const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const token = await page.evaluate(() => localStorage.getItem('token')), origin = new URL(page.url()).origin;
  const request = async (method, route, body) => {
    const response = await fetch(api + route, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.ok(response.ok, route); return (await response.json()).data;
  };
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  const snap = async name => { if (artifacts) await page.screenshot({ path: path.join(artifacts, name + '.png'), fullPage: true }); };
  const menu = (await request('GET', '/menu/getMenus')).find(category => category.menuLists.some(item => item.targetUrl === '/questions'));
  await page.goto(origin + '/questions'); await page.getByText('题库还是空的', { exact: true }).waitFor();
  await page.goto(origin + '/home'); await page.locator(`[data-category="${menu.id}"]`).click();
  await page.locator('.bookmark-title').getByText('自定义刷题', { exact: true }).click();
  await page.waitForURL(url => url.pathname === '/questions');
  assert.equal(new URL(page.url()).searchParams.get('fromCategory'), String(menu.id));
  await page.getByRole('button', { name: '管理分类', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '管理分类', exact: true });
  for (const name of ['前端知识', '语言']) {
    await dialog.getByRole('textbox', { name: '分类名称', exact: true }).fill(name);
    await dialog.getByRole('button', { name: '添加分类', exact: true }).click();
    await dialog.getByText(name, { exact: true }).waitFor();
  }
  await dialog.getByRole('button', { name: '完成', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  const add = async (question, answer = '') => {
    await page.getByRole('button', { name: '新增题目', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '新增题目', exact: true });
    await editor.getByRole('textbox', { name: '题目内容', exact: true }).fill(question);
    await editor.getByRole('textbox', { name: '答案内容', exact: true }).fill(answer);
    await editor.getByRole('button', { name: '保存', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
  };
  const fullAnswer = '函数与其词法环境的组合。\n' + Array.from({ length: 100 }, (_, i) => `第${i + 1}行：中文、多行答案与<script>仅作文本展示</script>。`).join('\n');
  await add('解释闭包，以及它的应用场景。', fullAnswer); await add('这是一道等待补充答案的题目。');
  await page.reload(); await page.getByText('全部分类 · 2 道题', { exact: true }).waitFor();
  await page.getByRole('button', { name: '开始刷题', exact: true }).last().click();
  await page.getByRole('heading', { name: '解释闭包，以及它的应用场景。', exact: true }).waitFor();
  assert.equal(await page.locator('#practice-answer').count(), 0);
  await page.getByRole('button', { name: '展开答案', exact: true }).click();
  assert.equal(await page.locator('#practice-answer .question-full-text').textContent(), fullAnswer);
  assert.equal(await page.locator('#practice-answer script').count(), 0);
  await page.getByRole('button', { name: '下一题', exact: true }).click();
  await page.getByRole('heading', { name: '这是一道等待补充答案的题目。', exact: true }).waitFor();
  assert.equal(await page.locator('#practice-answer').count(), 0);
  await page.getByRole('button', { name: '展开答案', exact: true }).click();
  await page.getByRole('button', { name: '补充答案', exact: true }).click();
  let editor = page.getByRole('dialog', { name: '编辑题目', exact: true });
  await editor.getByRole('textbox', { name: '答案内容', exact: true }).fill('补充后的答案');
  const questions = await request('GET', '/questions'), second = questions.items.find(item => item.question.startsWith('这是一道'));
  const failRoute = '**/api/questions/' + second.id;
  await page.route(failRoute, route => route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: '测试保存失败' }) }) : route.continue());
  await editor.getByRole('button', { name: '保存', exact: true }).click(); await page.getByText('测试保存失败', { exact: true }).waitFor();
  await page.getByRole('dialog', { name: '请求失败', exact: true }).getByRole('button', { name: '知道了', exact: true }).click();
  assert.equal(await editor.getByRole('textbox', { name: '答案内容', exact: true }).inputValue(), '补充后的答案');
  await page.unroute(failRoute); await editor.getByRole('button', { name: '保存', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '题库管理', exact: true }).click();
  await page.getByRole('button', { name: '编辑题目：解释闭包，以及它的应用场景。', exact: true }).click();
  editor = page.getByRole('dialog', { name: '编辑题目', exact: true });
  await editor.getByRole('textbox', { name: '题目内容', exact: true }).fill('不能保存的临时修改');
  await editor.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('dialog', { name: '放弃修改', exact: true }).getByRole('button', { name: '放弃修改', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
  console.log('PASS: 首页入口、分类创建、题目持久化、答案默认隐藏、切题收起、补充答案、保存失败保留输入和放弃修改');

  await page.getByRole('button', { name: '导入题库', exact: true }).click(); dialog = page.getByRole('dialog', { name: '导入题库', exact: true });
  const download = page.waitForEvent('download'); await dialog.getByRole('button', { name: 'CSV 模板', exact: true }).click(); assert.equal((await download).suggestedFilename(), '题库模板.csv');
  const file = async (name, content) => dialog.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) });
  await file('invalid.json', '[{"question":"不能写入"},{"question":""}]'); await dialog.getByRole('button', { name: '导入', exact: true }).click();
  await page.getByText(/第2道题：题目不能为空/).waitFor(); assert.equal(await dialog.getByText('invalid.json', { exact: true }).count(), 1);
  await page.getByRole('dialog', { name: '请求失败', exact: true }).getByRole('button', { name: '知道了', exact: true }).click();
  await file('questions.csv', '\uFEFF题目,答案\r\n"解释闭包，以及它的应用场景。","重复时不覆盖"\r\n"CSV新增题目","中文\n多行答案"\r\n');
  await dialog.getByRole('button', { name: '导入', exact: true }).click(); await dialog.waitFor({ state: 'hidden' }); await page.getByText('导入1题，跳过1道重复题目', { exact: true }).waitFor();
  await page.getByRole('button', { name: '导入题库', exact: true }).click(); dialog = page.getByRole('dialog', { name: '导入题库', exact: true });
  await file('batch.json', JSON.stringify(Array.from({ length: 24 }, (_, i) => ({ question: `JSON批量题目${i}`, answer: `答案${i}` }))));
  await dialog.getByRole('button', { name: '导入', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '下一页', exact: true }).click(); await page.getByText(/第 2 \/ 2 页/).waitFor();
  await page.getByRole('textbox', { name: '搜索题目', exact: true }).fill('CSV新增'); await page.getByRole('button', { name: '搜索题库', exact: true }).click();
  await page.getByRole('heading', { name: 'CSV新增题目', exact: true }).waitFor(); assert.equal(await page.locator('.question-list-item').count(), 1);
  await page.getByRole('button', { name: '开始刷题', exact: true }).first().click();
  await page.getByRole('button', { name: '开始刷题', exact: true }).last().click(); await page.getByText('第 1 / 27 题 · 前端知识', { exact: true }).waitFor();
  const scopeSelect = page.getByRole('combobox', { name: '题目范围', exact: true });
  const openScope = async () => {
    await page.locator('#question-scope:enabled').waitFor();
    if (await scopeSelect.getAttribute('aria-expanded') !== 'true') await scopeSelect.press('ArrowDown');
  };
  const scopeOption = name => page.getByRole('option', { name, exact: true });
  const setScope = async (...names) => {
    await openScope();
    for (const name of names) await scopeOption(name).click();
    await scopeSelect.press('Escape');
    await scopeOption(names.at(-1)).waitFor({ state: 'hidden' });
  };
  const clearScope = async () => {
    await page.locator('.question-scope .el-select').hover();
    await page.locator('.question-scope .el-select__clear').click();
  };
  await setScope('语言（0）');
  await page.getByText('所选分类暂无题目', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '开始刷题', exact: true }).last().isDisabled(), true);
  await setScope('语言（0）', '前端知识（27）');
  await page.locator('.practice-area .el-switch').click(); await page.getByRole('button', { name: '开始刷题', exact: true }).last().click();
  await page.getByText(/第 1 \/ 27 题/).waitFor();
  await page.locator('.practice-area .el-switch').click(); await page.getByRole('button', { name: '重新开始', exact: true }).click();
  await page.getByRole('heading', { name: '解释闭包，以及它的应用场景。', exact: true }).waitFor();
  console.log('PASS: CSV模板下载、错误文件保留重试、CSV/JSON导入与去重、分页搜索、全量/单类别/随机练习');

  const language = (await request('GET', '/questions/categories')).find(item => item.name === '语言');
  const algorithmsName = '算法与数据结构面试专项练习分类';
  const algorithms = await request('POST', '/questions/categories', { name: algorithmsName });
  for (const [categoryId, question] of [[language.id, '如何用英语介绍自己的项目？'], [algorithms.id, '二分查找的适用条件是什么？']]) {
    await request('POST', '/questions', { categoryId, question, answer: '参考答案' });
  }
  await page.getByRole('button', { name: '刷新题库', exact: true }).click();
  await setScope('前端知识（27）', `${algorithmsName}（1）`, '语言（1）');
  await page.getByText('已选 2 个分类 · 2 道题', { exact: true }).waitFor();
  assert.equal(await page.locator('#practice-answer').count(), 0);
  await page.getByRole('button', { name: '开始刷题', exact: true }).last().click();
  await page.getByText('第 1 / 2 题 · 语言', { exact: true }).waitFor();
  await page.getByRole('button', { name: '展开答案', exact: true }).click();
  await page.getByRole('button', { name: '下一题', exact: true }).click();
  await page.getByText(`第 2 / 2 题 · ${algorithmsName}`, { exact: true }).waitFor();
  assert.equal(await page.locator('#practice-answer').count(), 0);
  assert.equal(await page.getByRole('button', { name: '下一题', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: '题库管理', exact: true }).click();
  const search = page.getByRole('textbox', { name: '搜索题目', exact: true });
  await search.fill(''); await search.press('Enter');
  await page.getByText('共 2 道题 · 答案可随时补充', { exact: true }).waitFor();
  assert.equal(await page.locator('.question-list-item').count(), 2);
  await page.getByRole('button', { name: '新增题目', exact: true }).click();
  editor = page.getByRole('dialog', { name: '新增题目', exact: true });
  await editor.getByText('请选择分类', { exact: true }).waitFor();
  await editor.getByRole('button', { name: '取消', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
  await clearScope();
  await page.getByText('共 29 道题 · 答案可随时补充', { exact: true }).waitFor();
  console.log('PASS: 多分类题目范围、跨类连续答题、排除未选分类、管理筛选、明确新增目标及清空回到全部');

  const inspect = async locator => {
    await locator.waitFor();
    await locator.evaluate(async el => { const animations = []; for (let node = el; node; node = node.parentElement) animations.push(...node.getAnimations()); await Promise.all(animations.map(item => item.finished.catch(() => {}))); });
    const bounds = await locator.evaluate(el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: innerWidth, height: innerHeight, overflow: el.scrollWidth - el.clientWidth }; });
    assert.ok(bounds.x >= -1 && bounds.y >= -1 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1, JSON.stringify(bounds)); assert.ok(bounds.overflow <= 1, '弹窗不应横向溢出');
    const rows = await locator.locator('.app-form-row').evaluateAll(rows => rows.map(row => { const label = row.querySelector('label'), control = row.querySelector('.el-input,.el-select,.el-textarea,.question-file-control'); if (!label || !control) return true; const l = label.getBoundingClientRect(), c = control.getBoundingClientRect(); return c.x > l.x && Math.abs(l.y - c.y) < 15; }));
    assert.ok(rows.every(Boolean), '表单标签应与控件同排对齐');
  };
  for (const mode of ['light', 'dark']) {
    await request('PUT', '/theme', { mode, primaryColor: '#409eff', overlay: 0.35 });
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size); await page.goto(origin + '/questions?fromCategory=' + menu.id);
      await page.getByText('全部分类 · 29 道题', { exact: true }).waitFor(); await page.waitForFunction(value => document.documentElement.dataset.theme === value, mode);
      await openScope();
      const scopeBounds = await scopeOption(`${algorithmsName}（1）`).evaluate(option => {
        const box = option.closest('.el-popper').getBoundingClientRect();
        return { x: box.x, right: box.right, y: box.y, bottom: box.bottom, width: innerWidth, height: innerHeight };
      });
      assert.ok(scopeBounds.x >= -1 && scopeBounds.right <= scopeBounds.width + 1 && scopeBounds.y >= -1 && scopeBounds.bottom <= scopeBounds.height + 1, JSON.stringify(scopeBounds));
      await setScope(`${algorithmsName}（1）`, '语言（1）');
      await page.getByText('已选 2 个分类 · 2 道题', { exact: true }).waitFor();
      await snap(`scope-${mode}-${size.width}`);
      assert.equal(await page.locator('.question-page').evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      await clearScope();
      await page.getByText('全部分类 · 29 道题', { exact: true }).waitFor();
      await page.getByRole('button', { name: '开始刷题', exact: true }).last().click(); await page.getByRole('button', { name: '展开答案', exact: true }).click();
      await snap(`practice-${mode}-${size.width}`);
      await page.locator('.practice-scroll').focus(); await page.keyboard.press('PageDown');
      await page.waitForFunction(() => document.querySelector('.practice-scroll').scrollTop > 0);
      await page.locator('.practice-scroll').evaluate(el => el.scrollTop = 0);
      await page.getByRole('button', { name: '新增题目', exact: true }).click(); editor = page.getByRole('dialog', { name: '新增题目', exact: true }); await inspect(editor); await snap(`editor-${mode}-${size.width}`);
      await editor.getByRole('button', { name: '取消', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '导入题库', exact: true }).click(); dialog = page.getByRole('dialog', { name: '导入题库', exact: true }); await inspect(dialog); await snap(`import-${mode}-${size.width}`);
      await dialog.locator('.el-select').click();
      const option = page.getByRole('option', { name: '语言', exact: true }); await option.waitFor();
      const popper = await option.evaluate(el => { const r = el.closest('.el-popper').getBoundingClientRect(); return { x: r.x, right: r.right, y: r.y, bottom: r.bottom, width: innerWidth, height: innerHeight }; });
      assert.ok(popper.x >= -1 && popper.right <= popper.width + 1 && popper.y >= -1 && popper.bottom <= popper.height + 1);
      await option.click(); await option.waitFor({ state: 'hidden' });
      await dialog.getByRole('button', { name: '取消', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '管理分类', exact: true }).click(); dialog = page.getByRole('dialog', { name: '管理分类', exact: true }); await inspect(dialog); await snap(`categories-${mode}-${size.width}`);
      await dialog.getByRole('button', { name: '完成', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
      console.log(`PASS: ${mode} ${size.width}×${size.height} 页面、长答案滚动、标签对齐、编辑/导入/分类弹窗和下拉框`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '管理分类', exact: true }).click(); dialog = page.getByRole('dialog', { name: '管理分类', exact: true });
  await dialog.getByRole('button', { name: '重命名分类：语言', exact: true }).click(); await dialog.getByRole('textbox', { name: '分类名称', exact: true }).fill('英语');
  await dialog.getByRole('button', { name: '保存分类名称', exact: true }).click(); await dialog.getByText('英语', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: '删除分类：英语', exact: true }).click();
  await page.getByRole('dialog', { name: '删除分类及题目', exact: true }).getByRole('button', { name: '取消', exact: true }).click();
  assert.ok(await dialog.getByText('英语', { exact: true }).isVisible());
  await dialog.getByRole('button', { name: '删除分类：英语', exact: true }).click();
  await page.getByRole('dialog', { name: '删除分类及题目', exact: true }).getByRole('button', { name: '全部删除', exact: true }).click();
  await dialog.getByText('英语', { exact: true }).waitFor({ state: 'hidden' }); await dialog.getByRole('button', { name: '完成', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '返回收藏', exact: true }).click(); await page.waitForURL(url => url.pathname === '/home'); assert.equal(new URL(page.url()).searchParams.get('category'), String(menu.id));
  assert.deepEqual(errors, []); console.log('PASS: 分类重命名、删除确认和取消、返回首页保留分类、无前端运行时错误');
};
