const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  const origin = new URL(page.url()).origin;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const token = await page.evaluate(() => localStorage.getItem('token'));
  async function request(method, route, body, auth = token, expected = 200) {
    const response = await fetch(api + route, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, expected, `${method} ${route}: ${result.message || ''}`);
    return result.data || result;
  }
  const menus = auth => request('GET', '/menu/getMenus', undefined, auth);
  const alice = (await request('POST', '/users/login', { username: 'browser-alice', password: 'browser-password' }, null)).token;
  const bob = (await request('POST', '/users/login', { username: 'browser-bob', password: 'browser-password' }, null)).token;
  const aliceMenus = await menus(alice), bobMenus = await menus(bob);
  assert.ok(aliceMenus.some(menu => menu.menuLists.some(item => item.targetUrl === '/dinner')), 'New users inherit dinner entry');
  assert.equal((await require('../migrations/workspace-features')()).added, 0, 'Migration is idempotent');
  const own = await request('POST', '/menu/addSubmenus/' + aliceMenus[0].id, { title: '可编辑项目', targetUrl: '/test' }, alice, 201);
  const locked = aliceMenus.flatMap(menu => menu.menuLists).find(item => !item.can_edit);
  await request('POST', '/menu/subMenus/batch', { action: 'delete', ids: [own.id, locked.id] }, alice, 403);
  assert.ok((await menus(alice)).flatMap(menu => menu.menuLists).some(item => item.id === own.id), 'Mixed permission delete rolls back every item');
  await request('POST', '/menu/subMenus/batch', { action: 'move', ids: [own.id, locked.id], menuId: aliceMenus[1].id }, alice, 403);
  assert.equal((await menus(alice)).flatMap(menu => menu.menuLists).find(item => item.id === own.id).menu_id, aliceMenus[0].id);
  await request('POST', '/menu/subMenus/batch', { action: 'delete', ids: [own.id, bobMenus[0].menuLists[0].id] }, alice, 404);
  await request('POST', '/menu/subMenus/batch', { action: 'move', ids: [own.id], menuId: bobMenus[0].id }, alice, 404);
  await request('POST', '/menu/subMenus/batch', { action: 'delete', ids: [own.id, own.id] }, alice, 400);
  await request('PUT', '/menu/order', { ids: aliceMenus.map(menu => menu.id).slice(1) }, alice, 409);
  await request('PUT', '/menu/order', { ids: [...aliceMenus.map(menu => menu.id).slice(1), bobMenus[0].id] }, alice, 409);
  const reversed = aliceMenus.map(menu => menu.id).reverse();
  await request('PUT', '/menu/order', { ids: reversed }, alice);
  assert.deepEqual((await menus(alice)).map(menu => menu.id), reversed);
  assert.deepEqual((await menus(bob)).map(menu => menu.id), bobMenus.map(menu => menu.id));
  console.log('PASS: 批量操作全量权限检查、跨账号隔离、事务回滚、只读分类个人排序及迁移幂等');
  const source = await request('POST', '/menu/addMenus', { title: '批量来源' }, token, 201);
  const target = await request('POST', '/menu/addMenus', { title: '批量目标' }, token, 201);
  const bookmarks = [];
  for (const title of ['批量书签甲', '批量书签乙']) bookmarks.push(await request('POST', '/menu/addSubmenus/' + source.id, { title, targetUrl: '/test' }, token, 201));
  await page.reload();
  await page.locator(`[data-category="${source.id}"]`).click();
  await page.getByRole('button', { name: '编辑书签', exact: true }).click();
  for (const item of bookmarks) { await page.locator(`[data-bookmark-id="${item.id}"] .bookmark-title`).click(); assert.equal(await page.locator(`[data-bookmark-id="${item.id}"]`).getAttribute('aria-pressed'), 'true'); }
  const toolbar = page.getByLabel('批量书签操作');
  assert.match(await toolbar.textContent(), /已选 2 项/);
  await toolbar.getByRole('button', { name: '移动到', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '批量移动书签', exact: true });
  await dialog.locator('.el-select__wrapper').click();
  await page.getByRole('option', { name: '批量目标', exact: true }).click();
  await dialog.getByRole('button', { name: '确认移动', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.ok((await menus()).find(menu => menu.id === target.id).menuLists.filter(item => bookmarks.some(bookmark => bookmark.id === item.id)).length === 2);
  await page.locator(`[data-category="${target.id}"]`).click();
  for (const item of bookmarks) { await page.locator(`[data-bookmark-id="${item.id}"] .bookmark-title`).click(); assert.equal(await page.locator(`[data-bookmark-id="${item.id}"]`).getAttribute('aria-pressed'), 'true'); }
  await toolbar.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '取消', exact: true }).last().click();
  assert.equal((await menus()).find(menu => menu.id === target.id).menuLists.length, 2);
  await toolbar.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.selection-count')?.textContent.includes('0'));
  assert.equal((await menus()).find(menu => menu.id === target.id).menuLists.length, 0);
  const beforeSort = (await menus()).map(menu => menu.id);
  await page.getByRole('button', { name: '调整分类顺序', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '调整分类顺序', exact: true });
  await dialog.locator('li').nth(0).dragTo(dialog.locator('li').nth(1));
  await dialog.getByRole('button', { name: '保存顺序', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const expectedOrder = [beforeSort[1], beforeSort[0], ...beforeSort.slice(2)];
  assert.deepEqual((await menus()).map(menu => menu.id), expectedOrder);
  await page.reload();
  await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('[data-category]')].map(item => Number(item.dataset.category))) === JSON.stringify(expected), expectedOrder);
  console.log('PASS: 首页多选、批量移动、取消删除、确认删除及分类拖动排序刷新保留');
  await page.goto(origin + '/test');
  await page.locator('[data-color-variable]').first().waitFor();
  const rootColor = variable => page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), variable);
  const beforeColor = await rootColor('--background-main');
  await page.getByRole('button', { name: '编辑页面背景', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑色卡', exact: true });
  await dialog.getByRole('textbox', { name: '色卡颜色值', exact: true }).fill('#e6eef7');
  assert.equal(await rootColor('--background-main'), beforeColor, 'Draft does not change page theme');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '新增色卡', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '新增色卡', exact: true });
  await dialog.getByRole('textbox', { name: '色卡名称', exact: true }).fill('品牌珊瑚');
  await dialog.getByRole('textbox', { name: '色卡变量名', exact: true }).fill('--custom-coral');
  await dialog.getByRole('textbox', { name: '色卡颜色值', exact: true }).fill('#d06655');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await rootColor('--custom-coral'), '#d06655');
  await page.reload();
  await page.locator('[data-color-variable="--custom-coral"]').waitFor();
  assert.equal(await rootColor('--custom-coral'), '#d06655');
  await page.getByRole('button', { name: '编辑页面背景', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑色卡', exact: true });
  assert.ok(await dialog.getByRole('textbox', { name: '色卡变量名', exact: true }).isDisabled());
  await dialog.getByRole('textbox', { name: '色卡颜色值', exact: true }).fill('#e6eef7');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await rootColor('--background-main'), '#e6eef7');
  assert.equal(await rootColor('--theme-page'), '#e6eef7', 'Palette background updates the actual page theme');
  await page.locator('.preview-theme-select .el-select__wrapper').click();
  await page.getByRole('option', { name: '深色', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await rootColor('--custom-coral'), '', 'Light color does not bleed into dark theme');
  assert.notEqual(await rootColor('--background-main'), '#e6eef7');
  assert.notEqual(await rootColor('--theme-page'), '#e6eef7', 'Theme aliases are cleaned up when changing modes');
  const theme = await request('GET', '/theme');
  await request('PUT', '/theme', { ...theme, colorCards: [{ label: '不合法', variable: '--app-height', light: '#ffffff' }] }, token, 400);
  assert.deepEqual(await request('GET', '/theme'), theme);
  assert.deepEqual((await request('GET', '/theme', undefined, bob)).colorCards, []);
  await request('PUT', '/theme', { ...theme, colorCards: theme.colorCards.map(card => card.variable === '--background-main' ? { ...card, dark: '#223344' } : card) });
  await page.reload();
  await page.getByRole('button', { name: '编辑页面背景', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑色卡', exact: true });
  await dialog.getByRole('button', { name: '恢复默认', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const restoredCard = (await request('GET', '/theme')).colorCards.find(card => card.variable === '--background-main');
  assert.equal(restoredCard.light, '#e6eef7'); assert.equal(restoredCard.dark, undefined, 'Restoring current mode preserves the other mode');
  await page.getByRole('button', { name: '编辑品牌珊瑚', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑色卡', exact: true });
  await dialog.getByRole('button', { name: '删除色卡', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(!(await request('GET', '/theme')).colorCards.some(card => card.variable === '--custom-coral'));
  console.log('PASS: 内置色卡编辑、自定义 CSS 变量、新增保存、取消不生效、深浅色及账号隔离');
  await page.goto(origin + '/dinner');
  await page.getByRole('button', { name: '编辑选项', exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-dinner-spin]')?.disabled);
  assert.equal(await page.locator('.dinner-options li').count(), 8);
  const wheelSectorPaths = 'path[fill]:not([fill="none"])';
  const wheelPaths = '.dinner-wheel svg ' + wheelSectorPaths;
  const wheelLabels = page.locator('.dinner-wheel svg text');
  const wheelLabelLines = page.locator('.dinner-wheel svg path[fill="none"][stroke], .dinner-wheel svg polyline');
  const showNames = page.getByRole('switch', { name: '显示选项名称', exact: true });
  async function assertWheelNamesInside(names) {
    await page.waitForFunction(count => document.querySelectorAll('.dinner-wheel svg text').length === count, names.length);
    assert.deepEqual((await wheelLabels.allTextContents()).sort(), [...names].sort());
    assert.equal(await wheelLabelLines.count(), 0);
    assert.ok(await page.locator('.dinner-wheel svg').evaluate((svg, { names, wheelSectorPaths }) => {
      const sectors = svg.querySelectorAll(wheelSectorPaths);
      return [...svg.querySelectorAll('text')].every(label => {
        const sector = sectors[names.indexOf(label.textContent)];
        const labelToSector = sector.getCTM().inverse().multiply(label.getCTM());
        const box = label.getBBox();
        return [box.x, box.x + box.width].every(x => [box.y, box.y + box.height].every(y =>
          sector.isPointInFill(new DOMPoint(x, y).matrixTransform(labelToSector))));
      });
    }, { names, wheelSectorPaths }), 'Every full label fits within its own sector');
  }
  const defaultNames = await page.locator('.dinner-options li > span:first-of-type').allTextContents();
  await assertWheelNamesInside(defaultNames);
  const sectorGeometry = await page.locator(wheelPaths).evaluateAll(paths => paths.map(sector => sector.getAttribute('d')));
  await page.locator('.wheel-names-switch .el-switch__core').click();
  await wheelLabels.first().waitFor({ state: 'hidden' });
  assert.deepEqual(await page.locator(wheelPaths).evaluateAll(paths => paths.map(sector => sector.getAttribute('d'))), sectorGeometry);
  await page.locator('.wheel-names-switch .el-switch__core').click();
  await assertWheelNamesInside(defaultNames);
  await page.getByRole('button', { name: '编辑选项', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑晚餐方案', exact: true });
  await dialog.getByRole('textbox', { name: '选项 1', exact: true }).fill('不保存');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal((await request('GET', '/dinner')).options[0], '火锅');
  await page.getByRole('button', { name: '编辑选项', exact: true }).click();
  while (await dialog.locator('.option-row').count() > 2) await dialog.getByRole('button', { name: '删除选项 1', exact: true }).click();
  await dialog.getByRole('textbox', { name: '选项 1', exact: true }).fill('咖喱饭');
  await dialog.getByRole('textbox', { name: '选项 2', exact: true }).fill('番茄面');
  await dialog.getByRole('button', { name: '添加选项', exact: true }).click();
  await dialog.getByRole('textbox', { name: '选项 1', exact: true }).fill('寿司');
  await dialog.getByRole('button', { name: '保存方案', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('.dinner-options li').length === 3 && !document.querySelector('[data-dinner-spin]')?.disabled);
  await page.locator('[data-dinner-spin]').click();
  assert.ok(await page.locator('[data-dinner-spin]').isDisabled());
  assert.ok(await page.getByRole('button', { name: '编辑选项', exact: true }).isDisabled());
  assert.ok(await showNames.isDisabled());
  await wheelLabels.first().waitFor({ state: 'hidden' });
  async function assertWheelResult(optionCount) {
    const chosen = page.locator('.dinner-options .chosen > span:first-of-type');
    const name = await chosen.textContent({ timeout: 8000 });
    assert.equal(await page.locator(wheelPaths).count(), optionCount);
    const pointer = await page.locator('.wheel-pointer').boundingBox();
    await page.mouse.move(pointer.x + pointer.width / 2, pointer.y + pointer.height);
    const tooltip = page.locator('.dinner-wheel-tip');
    await tooltip.waitFor({ timeout: 7000 });
    assert.equal(await tooltip.textContent(), name, 'The sector under the pointer has the winning name');
    await page.mouse.move(2, 2);
    return page.locator('.dinner-options li').evaluateAll(items => items.findIndex(item => item.classList.contains('chosen')));
  }
  await assertWheelResult(3);
  await assertWheelNamesInside(['寿司', '咖喱饭', '番茄面']);
  assert.equal((await request('GET', '/dinner', undefined, bob)).options.length, 8);
  await request('PUT', '/dinner', { options: ['重复', '重复'] }, token, 400);
  console.log('PASS: 转盘选项增删改、取消编辑、刷新保留、旋转锁定、结果与指针对齐及账号隔离');

  const { User, UserPreference } = require('../models');
  const bobUser = await User.findOne({ where: { username: 'browser-bob' } });
  await UserPreference.create({ user_id: bobUser.id, tool: 'dinner', content: { options: ['炒面', '西红柿汤'] } });
  const legacy = await request('GET', '/dinner', undefined, bob);
  assert.deepEqual(legacy.options, ['炒面', '西红柿汤']);
  assert.deepEqual(legacy.plans[0].options, [{ label: '炒面', category: '' }, { label: '西红柿汤', category: '' }]);
  const makePlan = name => ({ name, options: [{ label: '皮蛋粥', category: '早餐' }, { label: '鲜肉包', category: '早餐' }] });
  await Promise.all(['快捷早餐', '周末早饭'].map(name => request('POST', '/dinner/plans', makePlan(name), alice, 201)));
  const alicePlans = (await request('GET', '/dinner', undefined, alice)).plans;
  assert.deepEqual(alicePlans.map(plan => plan.name).sort(), ['默认方案', '快捷早餐', '周末早饭'].sort());
  const privatePlan = alicePlans.find(plan => plan.name === '快捷早餐');
  await request('PUT', '/dinner/active-plan', { planId: privatePlan.id }, bob, 404);
  await request('PUT', `/dinner/plans/${privatePlan.id}`, makePlan('试改'), bob, 404);
  await request('DELETE', `/dinner/plans/${privatePlan.id}`, undefined, bob, 404);
  await request('DELETE', '/dinner/plans/default', undefined, bob, 409);
  await request('POST', '/dinner/plans', makePlan('默认方案'), alice, 409);
  const invalid = makePlan('试验方案');
  invalid.options[1].category = '类型'.repeat(7);
  await request('POST', '/dinner/plans', invalid, alice, 400);
  await request('PUT', '/dinner', { options: ['鲜肉包', '馄饨'] }, bob);
  assert.deepEqual((await request('GET', '/dinner', undefined, bob)).options, ['鲜肉包', '馄饨']);

  const planSelect = page.getByRole('combobox', { name: '当前方案', exact: true });
  const categorySelect = page.getByRole('combobox', { name: '参与类型', exact: true });
  const optionCategory = index => page.getByRole('combobox', { name: `选项 ${index} 的类型`, exact: true });
  const spin = page.locator('[data-dinner-spin]');
  const openSelect = select => page.locator('.el-select').filter({ has: select }).click();
  const choose = async (select, name) => {
    await openSelect(select);
    const option = page.getByRole('option', { name, exact: true });
    await option.click();
    await option.waitFor({ state: 'hidden' });
  };
  const createCategory = async (select, value) => {
    await openSelect(select);
    await select.fill(value);
    const option = page.getByRole('option', { name: value.trim(), exact: true });
    await option.waitFor();
    await select.press('Enter');
    await option.waitFor({ state: 'hidden' });
  };
  const toggleParticipation = async (...names) => {
    await openSelect(categorySelect);
    for (const name of names) await page.getByRole('option', { name, exact: true }).click();
    await categorySelect.press('Escape');
    await page.getByRole('option', { name: names.at(-1), exact: true }).waitFor({ state: 'hidden' });
  };
  const clearParticipation = async () => {
    const field = page.locator('.el-select').filter({ has: categorySelect });
    await field.hover();
    await field.locator('.el-select__clear').click();
  };
  await page.getByRole('button', { name: '新建方案', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '新建晚餐方案', exact: true });
  await dialog.getByRole('textbox', { name: '方案名称', exact: true }).fill('工作日菜单');
  await dialog.getByRole('button', { name: '添加选项', exact: true }).click();
  await dialog.getByRole('button', { name: '添加选项', exact: true }).click();
  for (const [index, label] of ['卤肉饭', '鸡腿饭', '乌冬面', '披萨'].entries()) {
    await dialog.getByRole('textbox', { name: `选项 ${index + 1}`, exact: true }).fill(label);
  }
  await createCategory(optionCategory(1), ' 便当 ');
  await choose(optionCategory(2), '便当');
  await createCategory(optionCategory(3), '外卖');
  await dialog.getByRole('button', { name: '保存方案', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const created = await request('GET', '/dinner');
  const newPlan = created.plans.find(plan => plan.id === created.activePlanId);
  assert.equal(newPlan.name, '工作日菜单');
  assert.deepEqual(created.options, ['卤肉饭', '鸡腿饭', '乌冬面', '披萨']);
  assert.deepEqual(newPlan.options.map(option => option.category), ['便当', '便当', '外卖', '']);
  await page.reload();
  await page.getByText('卤肉饭', { exact: true }).last().waitFor();
  await toggleParticipation('外卖');
  await page.getByText('至少 2 项才能转动，请切换类型。', { exact: true }).waitFor();
  assert.equal(await page.locator('.dinner-options li').count(), 1);
  assert.ok(await spin.isDisabled());
  await toggleParticipation('便当');
  assert.deepEqual(await page.locator('.dinner-options li > span:first-of-type').allTextContents(), ['卤肉饭', '鸡腿饭', '乌冬面']);
  await toggleParticipation('外卖');
  assert.equal(await page.locator('.dinner-options li').count(), 2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await spin.click();
  await page.locator('.dinner-options .chosen').waitFor();
  assert.match(await page.locator('.dinner-result h2').textContent(), /^(卤肉饭|鸡腿饭)$/);
  await page.emulateMedia({ reducedMotion: null });
  await clearParticipation();
  assert.equal(await page.locator('.dinner-options li').count(), 4);
  await toggleParticipation('未标类型');
  assert.deepEqual(await page.locator('.dinner-options li > span:first-of-type').allTextContents(), ['披萨']);
  await choose(planSelect, '默认方案');
  await page.locator('.dinner-options').getByText('咖喱饭', { exact: true }).waitFor();
  const original = await request('GET', '/dinner');
  assert.deepEqual(original.options, ['寿司', '咖喱饭', '番茄面']);
  await page.getByRole('button', { name: '编辑选项', exact: true }).click();
  const defaultEditor = page.getByRole('dialog', { name: '编辑晚餐方案', exact: true });
  await choose(optionCategory(1), '便当');
  await createCategory(optionCategory(1), '长'.repeat(13));
  await page.getByText('类型名称需要 1–12 个字', { exact: true }).waitFor();
  await choose(optionCategory(1), '不指定类型');
  await createCategory(optionCategory(2), '临时类型');
  await defaultEditor.getByRole('button', { name: '取消', exact: true }).click();
  await defaultEditor.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '编辑选项', exact: true }).click();
  await openSelect(optionCategory(1));
  await page.getByRole('option', { name: '便当', exact: true }).waitFor();
  assert.equal(await page.getByRole('option', { name: '临时类型', exact: true }).count(), 0);
  await optionCategory(1).press('Escape');
  await defaultEditor.getByRole('button', { name: '取消', exact: true }).click();
  await defaultEditor.waitFor({ state: 'hidden' });
  console.log('PASS: 类型下拉复用、键盘创建、清空、长度校验、刷新后在其他方案中使用及取消不保存');
  await choose(planSelect, '工作日菜单');
  await page.locator('.dinner-options').getByText('卤肉饭', { exact: true }).waitFor();
  assert.equal(await page.locator('.dinner-options li').count(), 4);
  await page.getByRole('button', { name: '删除当前方案', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '删除晚餐方案', exact: true });
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal((await request('GET', '/dinner')).activePlanId, newPlan.id);
  await page.getByRole('button', { name: '删除当前方案', exact: true }).click();
  await confirm.getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.dinner-options').getByText('咖喱饭', { exact: true }).waitFor();
  assert.deepEqual((await request('GET', '/dinner')).plans.map(plan => plan.id), ['default']);

  await request('PUT', `/admin/users/${bobUser.id}/permissions`, { permissions: { dinner: { view: true, edit: false } } });
  const readOnly = (await request('POST', '/users/login', { username: 'browser-bob', password: 'browser-password' }, null)).token;
  assert.deepEqual((await request('GET', '/dinner', undefined, readOnly)).options, ['鲜肉包', '馄饨']);
  await request('POST', '/dinner/plans', makePlan('只读方案'), readOnly, 403);
  await request('PUT', '/dinner/active-plan', { planId: 'default' }, readOnly, 403);
  console.log('PASS: 晚餐方案兼容旧选项、并发新建、账号隔离、类型多选并集、未标类型、清空及切换重置、删除确认和只读权限');

  const largePlan = {
    name: '工作日晚餐与周末聚餐',
    options: Array.from({ length: 98 }, (_, index) => ({
      label: `晚餐候选 ${index + 1}`,
      category: index % 2 ? '外卖' : '自己做',
    })),
  };
  const { activePlanId: largePlanId } = await request('POST', '/dinner/plans', largePlan, token, 201);
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('.dinner-options li').length === 98);
  await page.getByRole('button', { name: '编辑选项', exact: true }).click();
  dialog = page.getByRole('dialog', { name: '编辑晚餐方案', exact: true });
  const editorBody = dialog.locator('.el-dialog__body');
  await dialog.getByRole('textbox', { name: '选项 98', exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await editorBody.evaluate(body => body.scrollTop > 0));
  const addOption = dialog.getByRole('button', { name: '添加选项', exact: true });
  assert.ok(await addOption.evaluate(button => {
    const body = button.closest('.el-dialog__body').getBoundingClientRect();
    const box = button.getBoundingClientRect();
    return box.top >= body.top && box.bottom <= body.bottom;
  }), 'The Add button is reachable while the existing list is scrolled');
  await addOption.click();
  const firstOption = dialog.getByRole('textbox', { name: '选项 1', exact: true });
  assert.ok(await firstOption.evaluate(input => document.activeElement === input));
  assert.equal(await editorBody.evaluate(body => body.scrollTop), 0);
  await firstOption.fill('晚餐候选 99');
  await choose(optionCategory(1), '自己做');
  assert.ok(await addOption.isDisabled());
  assert.ok(await dialog.getByText('已达 99 项，删除后可添加。', { exact: true }).isVisible());
  await dialog.getByRole('button', { name: '保存方案', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const savedLargePlan = (await request('GET', '/dinner')).plans.find(plan => plan.id === largePlanId);
  assert.deepEqual(savedLargePlan.options, [{ label: '晚餐候选 99', category: '自己做' }, ...largePlan.options]);
  const oversizedOptions = [...savedLargePlan.options, { label: '晚餐候选 100', category: '外卖' }];
  await request('PUT', `/dinner/plans/${largePlanId}`, { name: largePlan.name, options: oversizedOptions }, token, 400);
  await request('PUT', '/dinner', { options: oversizedOptions.map(option => option.label) }, token, 400);
  await page.reload();
  await page.waitForFunction(selector => document.querySelectorAll(selector).length === 99, wheelPaths);
  assert.equal(await page.locator('.dinner-options li > span').first().textContent(), '晚餐候选 99');
  assert.equal(await wheelLabels.count(), 0, 'A dense wheel skips labels that cannot fit');
  assert.equal(await wheelLabelLines.count(), 0);
  await toggleParticipation('自己做');
  assert.equal(await page.locator('.dinner-options li').count(), 50);
  await assertWheelNamesInside(savedLargePlan.options.filter(option => option.category === '自己做').map(option => option.label));
  await toggleParticipation('外卖');
  assert.equal(await page.locator('.dinner-options li').count(), 99);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    const getRandomValues = crypto.getRandomValues;
    crypto.getRandomValues = values => {
      crypto.getRandomValues = getRandomValues;
      values[0] = 0;
      return values;
    };
  });
  await spin.click();
  assert.equal(await assertWheelResult(99), 0);
  assert.equal(await page.locator('.dinner-result h2').textContent(), '晚餐候选 99');
  await page.emulateMedia({ reducedMotion: null });
  console.log('PASS: 滚动后仍可在顶部添加并聚焦首行、保存与刷新顺序、99 项上限和满盘指针对齐');
  console.log('PASS: 名称完整放在对应扇区、开关不改变盘径、密集时隐藏、筛选或转动后重算及完整名称提示');
  const screenshot = async name => { if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); await page.screenshot({ path: path.join(artifacts, name + '.png'), fullPage: true, animations: 'disabled' }); } };
  async function assertLayout(name) {
    await page.waitForFunction(() => !document.querySelector('.dialog-fade-enter-active'));
    const layout = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, dialogs: [...document.querySelectorAll('[role="dialog"]')].filter(item => item.getBoundingClientRect().height > 0).map(item => { const box = item.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }; }), height: innerHeight }));
    assert.ok(layout.scroll <= layout.width + 1, name + ' horizontal overflow');
    for (const box of layout.dialogs) assert.ok(box.left >= -1 && box.right <= layout.width + 1 && box.top >= -1 && box.bottom <= layout.height + 1, `${name}: dialog stays inside viewport`);
    await screenshot(name);
  }
  for (const mode of ['light', 'dark']) {
    const settings = await request('GET', '/theme'); await request('PUT', '/theme', { ...settings, mode, colorCards: [] });
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      const routes = size.height === 390 ? ['dinner'] : ['dinner', 'test', 'chat', 'signPad'];
      for (const route of routes) {
        await page.goto(origin + '/' + route);
        await page.locator(route === 'dinner' ? '.dinner-options li' : route === 'test' ? '[data-color-variable]' : route === 'chat' ? '.chat-layout' : 'canvas').first().waitFor();
        if (route === 'dinner') {
          const wheel = await page.locator('.wheel-frame').boundingBox();
          assert.ok(wheel.width > 80 && wheel.height > 80 && wheel.y >= 0 && wheel.y + wheel.height <= size.height, `Wheel fits ${mode} ${size.width}×${size.height}`);
          await toggleParticipation('自己做', '外卖');
          await page.getByText('已选 2 类', { exact: true }).waitFor();
          await page.waitForFunction(selector => document.querySelectorAll(selector).length === 99, wheelPaths);
          assert.equal(await wheelLabels.count(), 0);
          assert.equal(await wheelLabelLines.count(), 0);
        }
        if (route === 'signPad') await page.waitForFunction(() => document.querySelector('canvas')?.width > 100);
        await assertLayout(`${route}-${mode}-${size.width}`);
        if (route === 'dinner' || route === 'test') {
          await page.getByRole('button', { name: route === 'dinner' ? '编辑选项' : '新增色卡', exact: true }).click();
          await assertLayout(`${route}-dialog-${mode}-${size.width}`);
          if (route === 'dinner') {
            const edit = page.getByRole('dialog', { name: '编辑晚餐方案', exact: true });
            await openSelect(optionCategory(1));
            const typeOption = page.getByRole('option', { name: '自己做', exact: true });
            await typeOption.waitFor();
            const menu = await typeOption.boundingBox();
            assert.ok(menu.x >= 0 && menu.x + menu.width <= size.width && menu.y >= 0 && menu.y + menu.height <= size.height, 'Type choices are reachable inside the viewport');
            await screenshot(`dinner-type-${mode}-${size.width}`);
            await optionCategory(1).press('Escape');
            await typeOption.waitFor({ state: 'hidden' });
            await edit.getByRole('textbox', { name: '选项 99', exact: true }).scrollIntoViewIfNeeded();
            const save = await edit.getByRole('button', { name: '保存方案', exact: true }).boundingBox();
            assert.ok(save.y >= 0 && save.y + save.height <= size.height, 'Save stays within the viewport while editing the last option');
          }
          await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
        }
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS: 桌面/390px/320px、深浅色及弹窗布局，99 项转盘、表单滚动和保存入口在横屏内可用，无运行时错误');
};
