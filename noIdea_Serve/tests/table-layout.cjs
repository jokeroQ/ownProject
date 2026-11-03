const assert = require('node:assert/strict');

module.exports = async (page, label) => {
  const table = page.getByRole('table', { name: label, exact: true });
  assert.equal(await table.getByRole('columnheader').count(), label === '待办列表' ? 7 : 6);
  assert.equal(await table.getByRole('columnheader').last().textContent(), '操作');
  const scroller = page.locator('.app-table-scroll');
  await table.locator('tbody tr').first().scrollIntoViewIfNeeded();
  await scroller.evaluate(node => { node.scrollLeft = 0; });
  const checkActions = async () => {
    const view = await scroller.boundingBox();
    const actions = await table.locator('tbody .app-table__actions').first().boundingBox();
    assert.ok(actions.x >= view.x - 1 && actions.x + actions.width <= view.x + view.width + 1, '操作列应始终位于表格可见区域');
    const buttons = table.locator('tbody .app-table__actions').first().getByRole('button');
    assert.equal(await buttons.count(), 2);
    for (const button of await buttons.all()) assert.ok(await button.isEnabled());
  };
  await checkActions();
  if (await scroller.evaluate(node => node.scrollWidth > node.clientWidth + 1)) {
    await scroller.focus();
    for (let index = 0; index < 8; index++) await scroller.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.app-table-scroll').scrollLeft > 0);
    await scroller.evaluate(node => new Promise(resolve => {
      let previous = node.scrollLeft, stable = 0;
      const check = () => { stable = Math.abs(node.scrollLeft - previous) < 0.5 ? stable + 1 : 0; previous = node.scrollLeft; if (stable >= 4) resolve(); else requestAnimationFrame(check); };
      requestAnimationFrame(check);
    }));
    await checkActions();
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await checkActions();
  }
  await scroller.evaluate(node => { node.blur(); node.scrollTo({ left: 0, behavior: 'instant' }); });
  await page.waitForFunction(() => document.querySelector('.app-table-scroll').scrollLeft < 1);
  await page.locator('.app-page').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
};
