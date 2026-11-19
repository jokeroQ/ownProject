const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(20000);
  await require('../migrations/series')();
  const { SeriesCatalog } = require('../models');
  const { createOnlineSearchService } = require('../services/seriesOnlineSearchService');
  const { createSearchService } = require('../services/seriesSearchService');
  const { createPlaybackService } = require('../services/seriesPlaybackService');
  let offline = false, clockTime = Date.now() - 300000;
  const row = { vod_id: 902201, vod_name: '网络新剧测试', vod_year: '2026', type_name: '国产剧', vod_area: '中国大陆', vod_class: '剧情', vod_content: '仅测试在线检索和持久化，不写入真实数据库', vod_play_url: '第01集$https://vod1.maowushi.com/online-test/index.m3u8' };
  const resources = createOnlineSearchService({ clock: () => new Date(clockTime), request: async url => {
    if (offline) throw new Error('来源暂不可用');
    const target = new URL(url);
    assert.equal(target.searchParams.get('wd'), '网络新剧测试');
    return { code: 1, pagecount: 1, list: [{ ...row, vod_id: target.hostname === '360zyzz.com' ? 902201 : 902202 }] };
  } });
  Object.assign(require('../services/seriesSearchService'), createSearchService({ resources, remote: { search: async () => ({ items: [], sources: [], hasMore: false }) } }));
  Object.assign(require('../services/seriesPlaybackService'), createPlaybackService({ env: {}, publicRequest: async url => {
    assert.equal(new URL(url).searchParams.get('ids'), '902201'); return { code: 1, list: [row] };
  } }));
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const request = async (route, options = {}, auth = token) => {
    const response = await fetch(api + route, { ...options, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + auth } : {}) } });
    return { status: response.status, body: await response.json() };
  };
  const fixtureRoot = path.join(__dirname, 'fixtures/series-playback');
  await page.route('https://vod1.maowushi.com/online-test/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const file = name === 'index.m3u8' ? 'sample.m3u8' : name;
    return route.fulfill({ contentType: file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(path.join(fixtureRoot, file)) });
  });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  let discovers = 0; page.on('request', request => { if (new URL(request.url()).pathname === '/api/series/playback/discover') discovers++; });
  assert.equal(await SeriesCatalog.count(), 0);
  const origin = new URL(page.url()).origin;
  await page.goto(origin + '/series?source=catalog&year=all&keyword=' + encodeURIComponent(row.vod_name));
  const card = page.locator('[data-series-id="cms360:902201"]');
  await card.waitFor();
  assert.equal(await SeriesCatalog.count(), 2, '本地为空时在线发现的两条来源记录已自动入库');
  await card.getByRole('button', { name: '查看网络新剧测试详情', exact: true }).click();
  await page.getByRole('button', { name: '选集播放', exact: true }).click();
  const player = page.getByRole('dialog', { name: '选集播放', exact: true });
  await player.getByRole('button', { name: '第01集', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2);
  await player.locator('video').evaluate(video => { video.loop = true; return video.play(); });
  await page.waitForFunction(() => document.querySelector('.playback video')?.currentTime > 0.2);
  assert.equal(discovers, 0, '新作品按来源ID直接读取分集，不再要求额外点击搜源');
  await player.getByRole('button', { name: '关闭', exact: true }).click(); await player.waitFor({ state: 'hidden' });
  console.log('PASS: 本地空片库 → 在线检索 → 自动入库 → 新来源直接选集 → 实际HLS解码，无需手动搜源');
  await card.getByRole('button', { name: '收藏作品', exact: true }).click();
  await card.getByRole('button', { name: '取消收藏', exact: true }).waitFor();
  async function setStatus(label, remainsVisible = true) {
    await card.getByRole('button', { name: '设置观看状态', exact: true }).click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
    if (remainsVisible) await card.getByText(label, { exact: true }).waitFor();
  }
  for (const label of ['想看', '正在观看', '已看完']) await setStatus(label);
  assert.deepEqual((await request('/series/library/status')).body.data.counts, { all: 1, favorite: 1, want: 0, watching: 0, watched: 1 });
  await page.locator('.page-tabs').getByRole('button', { name: /我的片单/ }).click();
  await page.locator('.library-tabs').getByRole('button', { name: /^已看完/ }).click();
  await card.waitFor(); await page.reload(); await card.waitFor();
  assert.ok((await page.url()).includes('list=watched'));
  const bob = await request('/users/login', { method: 'POST', body: JSON.stringify({ username: 'browser-bob', password: 'browser-password' }) }, null);
  assert.equal((await request('/series/library?list=watched', {}, bob.body.token)).body.data.total, 0);
  await setStatus('想看', false); await page.getByText('这个片单还没有作品', { exact: true }).waitFor();
  assert.equal((await request('/series/library?list=favorite')).body.data.total, 1);
  await page.locator('.library-tabs').getByRole('button', { name: /^想看/ }).click(); await card.waitFor();
  await setStatus('已看完', false); await page.locator('.library-tabs').getByRole('button', { name: /^已看完/ }).click(); await card.waitFor();
  console.log('PASS: 已看完与想看/在看互斥、收藏独立、筛选计数、刷新持久化与账号隔离');
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async value => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode: value }); }, mode);
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      assert.ok(await page.locator('.series-page').evaluate(element => element.scrollWidth <= element.clientWidth + 1), '页面不横向溢出');
      await card.getByRole('button', { name: '设置观看状态' }).click(); await page.getByRole('menuitem', { name: '已看完', exact: true }).waitFor();
      if (artifacts) await page.screenshot({ path: path.join(artifacts, `online-watched-${mode}-${viewport.width}.png`) });
      await page.keyboard.press('Escape');
    }
  }
  offline = true; clockTime += 61000;
  const fallback = await request('/series?source=catalog&year=all&keyword=' + encodeURIComponent(row.vod_name));
  assert.equal(fallback.body.data.items.length, 2); assert.ok(fallback.body.data.sources.some(source => source.state === 'unavailable'));
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(require('../services/seriesCatalogService').importItems([{ ...fallback.body.data.items[0], kind: 'tv' }], { signal: aborted.signal }), { status: 499 });
  assert.deepEqual(errors, []);
  console.log('PASS: 在线来源故障保留已入库条目、取消导入保护，以及四种视口深浅色和状态菜单');
};
