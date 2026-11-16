const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  await require('../migrations/series')();
  await require('../migrations/series-playback')(); // idempotent
  const moduleService = require('../services/seriesDiscoveryService');
  const original = { saved: moduleService.saved, discover: moduleService.discover, confirm: moduleService.confirm };
  const oldProvider = process.env.SERIES_PLAYBACK_API_URL; process.env.SERIES_PLAYBACK_API_URL = '';
  const item = { id: 'tvmaze:1', source: 'tvmaze', sourceId: '1', sourceLabel: 'TVmaze', title: 'Under the Dome', originalTitle: '', year: 2013, url: 'https://www.tvmaze.com/shows/1/under-the-dome', poster: '', score: 8, ratingState: 'rated', genres: [], regions: [], cast: [], summary: '', episodes: '', date: '', ratingCount: null, heat: null, heatLabel: '' };
  const candidate = { id: 'a'.repeat(24), provider: 'apple', externalId: '123', title: 'Under the Dome, Season 1', year: 2013, season: 1, kind: 'tv', url: 'https://itunes.apple.com/us/tv-season/test/id123', label: 'Apple · US', country: 'US' };
  const review = { ...candidate, id: 'b'.repeat(24), externalId: '124', year: 2014, label: '待确认线路' };
  let failed = false, gate, release;
  Object.assign(moduleService, moduleService.createDiscoveryService({ providers: {
    enrich: async value => ({ ...value, kind: 'tv', aliases: [] }),
    douban: async () => [], local: async () => [],
    apple: async () => { if (gate) await gate; if (failed) throw new Error('isolated error'); return [candidate, review, { ...candidate, id: 'c'.repeat(24), year: 2023 }]; },
    resolve: async value => ({ id: `found_${value.id}`, label: value.label, url: value.url, updatedAt: new Date().toISOString(), episodes: [1, 2].map(number => ({ id: `e${number}`, title: `第${number}集`, season: 1, number, type: 'external', url: `https://tv.apple.com/us/episode/fixture-e${number}`, note: '隔离测试中的官方平台入口' })) }),
  } }));
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    assert.equal((await fetch(api + '/series/playback/discover', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item }) })).status, 401);
    const userToken = await page.evaluate(() => localStorage.getItem('token'));
    const request = async (method, endpoint, body, token = userToken) => {
      const response = await fetch(api + endpoint, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    };
    const bob = (await request('POST', '/users/login', { username: 'browser-bob', password: 'browser-password' })).body.token;
    const lookup = { id: item.id, title: item.title, year: item.year };
    assert.equal((await request('POST', '/series/playback', lookup)).body.data.sources.length, 0);
    const origin = new URL(page.url()).origin;
    await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items: [item], sources: [], page: 1, hasMore: false, fetchedAt: new Date().toISOString(), notice: '' } } }));
    const dialog = page.getByRole('dialog', { name: '选集播放', exact: true });
    async function open() {
      await page.getByRole('button', { name: '查看Under the Dome详情', exact: true }).click();
      await page.getByRole('button', { name: '选集播放', exact: true }).click();
      await dialog.getByRole('button', { name: '自动查找片源', exact: true }).waitFor();
    }
    await page.goto(origin + '/series?source=tvmaze&year=all');
    await open();
    await dialog.getByRole('button', { name: '自动查找片源', exact: true }).click();
    await dialog.getByRole('button', { name: '第1集', exact: true }).waitFor();
    await dialog.getByText('名称、年份和季数匹配', { exact: true }).waitFor({ state: 'hidden' });
    const stored = (await request('GET', '/series/playback/saved/' + encodeURIComponent(item.id))).body.data;
    assert.equal(stored.sources.length, 1); assert.equal(stored.candidates.length, 2);
    assert.equal((await request('POST', '/series/playback', lookup, bob)).body.data.sources.length, 0, '共享播放缓存不能带入其他账号的个人片源');
    assert.equal((await request('GET', '/series/playback/saved/' + encodeURIComponent(item.id), null, bob)).body.data.sources.length, 0);
    assert.equal((await request('POST', '/series/playback/confirm', { item, candidateId: review.id }, bob)).status, 404);
    await dialog.getByRole('button', { name: '第1集', exact: true }).click();
    assert.equal(await dialog.getByRole('link', { name: '前往播放', exact: false }).getAttribute('href'), 'https://tv.apple.com/us/episode/fixture-e1');
    console.log('PASS: 真实接口/数据库自动匹配入库、错年排除、待确认候选、账号与播放缓存隔离、分集入口');
    if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
    for (const mode of ['light', 'dark']) {
      await page.evaluate(async mode => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode }); }, mode);
      await page.waitForTimeout(300);
      for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(size);
        const box = await dialog.boundingBox(); assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1);
        assert.ok(await dialog.evaluate(element => { const body = element.querySelector('.el-dialog__body'); return body.scrollWidth <= body.clientWidth + 1; }));
        if (artifacts) await page.screenshot({ path: path.join(artifacts, `discovery-${mode}-${size.width}.png`) });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await dialog.getByRole('button', { name: '确认加入', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.source-discovery')?.textContent.includes('已保存 2 条线路'));
    await page.reload(); await open(); await dialog.getByRole('button', { name: '第1集', exact: true }).waitFor();
    assert.equal((await request('GET', '/series/playback/saved/' + encodeURIComponent(item.id))).body.data.sources.length, 2);
    const playbackService = require('../services/seriesPlaybackService'), originalLoad = playbackService.load;
    try {
      playbackService.load = async () => { throw Object.assign(new Error('private provider details'), { status: 502 }); };
      const fallback = await request('POST', '/series/playback', lookup);
      assert.equal(fallback.status, 200); assert.equal(fallback.body.data.sources.length, 2);
      assert.ok(!JSON.stringify(fallback.body).includes('private provider details'));
    } finally { playbackService.load = originalLoad; }
    failed = true;
    await dialog.getByRole('button', { name: '自动查找片源', exact: true }).click();
    await dialog.getByText('部分来源暂不可用，已保存的片源保留；可展开来源说明或稍后重新查找。', { exact: true }).waitFor();
    assert.equal((await request('GET', '/series/playback/saved/' + encodeURIComponent(item.id))).body.data.sources.length, 2);
    console.log('PASS: 四种视口与深浅色、确认加入、刷新持久化、来源失败保留已保存片源');
    failed = false;
    const before = (await request('GET', '/series/playback/saved/' + encodeURIComponent(item.id))).body.data.checkedAt;
    gate = new Promise(resolve => { release = resolve; });
    await dialog.getByRole('button', { name: '自动查找片源', exact: true }).click();
    await dialog.getByText('正在搜索、核对作品并保存分集…', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    release(); await page.waitForTimeout(200);
    assert.equal((await request('GET', '/series/playback/saved/' + encodeURIComponent(item.id))).body.data.checkedAt, before);
    assert.deepEqual(errors, []);
    console.log('PASS: 关闭取消未完成检索，迟到结果不写库；个人片源库迁移幂等，无运行时错误');
  } finally {
    release?.(); Object.assign(moduleService, original);
    if (oldProvider === undefined) delete process.env.SERIES_PLAYBACK_API_URL; else process.env.SERIES_PLAYBACK_API_URL = oldProvider;
  }
};
