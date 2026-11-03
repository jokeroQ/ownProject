const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, artifacts }) => {
  page.setDefaultTimeout(15000);
  await require('../migrations/series')();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const origin = new URL(page.url()).origin;
  const poster = number => `https://static.tvmaze.com/uploads/images/medium_portrait/1/${number}.jpg`;
  const item = (number, title) => ({ id: `tvmaze:${number}`, source: 'tvmaze', sourceLabel: 'TVmaze', sourceId: String(number), title, originalTitle: '', url: `https://www.tvmaze.com/shows/${number}/test`, poster: poster(number), score: 8, ratingState: 'rated', ratingCount: null, year: 2026, genres: ['剧情'], regions: ['美国'], cast: [], summary: '隔离测试中的海报加载与重试场景。', episodes: '', date: '', heat: null, heatLabel: '' });
  const items = [item(1, '海报共享加载'), item(2, '海报失败重试'), item(3, '图片解码重试')];
  const image = await require('sharp')({ create: { width: 180, height: 270, channels: 3, background: '#34567a' } }).png().toBuffer();
  let release; const gate = new Promise(resolve => { release = resolve; });
  let failed = true, invalid = true;
  const counts = new Map();
  await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items, sources: [{ source: 'tvmaze', label: 'TVmaze', state: 'ok', count: items.length }], page: 1, hasMore: false, unavailable: false, fetchedAt: new Date().toISOString(), notice: '' } } }));
  await page.route('**/api/series/poster?*', async route => {
    const src = new URL(route.request().url()).searchParams.get('url');
    counts.set(src, (counts.get(src) || 0) + 1);
    if (src === poster(1)) await gate;
    if (src === poster(2) && failed) return route.fulfill({ status: 502, json: { status: 502, message: '海报暂时无法读取' } });
    if (src === poster(3) && invalid) return route.fulfill({ contentType: 'image/png', body: Buffer.from('invalid image') });
    await route.fulfill({ contentType: 'image/png', body: image });
  });
  const initialPoster = page.waitForRequest(request => new URL(request.url()).searchParams.get('url') === poster(1));
  await page.goto(origin + '/series?source=tvmaze&year=all');
  await initialPoster;
  await page.getByRole('button', { name: '查看海报共享加载详情', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '作品详情', exact: true });
  await dialog.getByRole('heading', { name: '海报共享加载', exact: true }).waitFor();
  assert.equal(counts.get(poster(1)), 1, '列表和打开的详情共享进行中的请求');
  release();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-series-id="tvmaze:1"] img, .series-detail img')].filter(img => img.complete && img.naturalWidth).length === 2);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '查看海报共享加载详情', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.series-detail img')?.naturalWidth > 0);
  assert.equal(counts.get(poster(1)), 1, '再次打开详情复用已加载海报');
  await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  console.log('PASS: 列表/详情请求合并、图片真实解码显示、再次打开复用海报');

  await page.locator('[data-series-id="tvmaze:2"]').getByText('海报暂不可用', { exact: true }).waitFor();
  await page.getByRole('button', { name: '查看海报失败重试详情', exact: true }).click();
  await dialog.getByRole('button', { name: '重新加载海报', exact: true }).waitFor();
  assert.equal(counts.get(poster(2)), 1, '列表失败后详情不重复请求');
  assert.equal(await page.getByRole('dialog', { name: '请求失败', exact: true }).count(), 0);
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async mode => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode }); }, mode);
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await page.waitForFunction(() => !document.querySelector('.dialog-fade-enter-active'));
      const box = await dialog.boundingBox(), retry = await dialog.getByRole('button', { name: '重新加载海报', exact: true }).boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1);
      assert.ok(retry.x >= box.x && retry.y >= box.y && retry.x + retry.width <= box.x + box.width && retry.y + retry.height <= box.y + box.height);
      if (artifacts) await page.screenshot({ path: path.join(artifacts, `poster-failed-${mode}-${size.width}.png`) });
    }
  }
  failed = false;
  await dialog.getByRole('button', { name: '重新加载海报', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.series-detail img')?.naturalWidth > 0);
  assert.equal(counts.get(poster(2)), 2);
  assert.equal(await page.getByRole('dialog', { name: '请求失败', exact: true }).count(), 0);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  console.log('PASS: 海报失败行内反馈，无全局报错，手动重试恢复及四种视口深浅色');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '查看图片解码重试详情', exact: true }).click();
  await dialog.getByRole('button', { name: '重新加载海报', exact: true }).waitFor();
  const before = counts.get(poster(3)); invalid = false;
  await dialog.getByRole('button', { name: '重新加载海报', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.series-detail img')?.naturalWidth > 0);
  assert.equal(counts.get(poster(3)), before + 1, '解码失败的缓存被移除，重试真正请求图片');
  assert.equal(await page.getByRole('dialog', { name: '请求失败', exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: 图片解码失败可恢复，不缓存损坏图片，无运行时错误');
};
