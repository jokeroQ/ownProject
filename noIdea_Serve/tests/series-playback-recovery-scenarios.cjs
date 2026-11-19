const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(20000);
  await require('../migrations/series')();
  const { User, UserSeriesPlayback } = require('../models');
  const owner = await User.findOne({ where: { username: 'cara' } });
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const blank = { originalTitle: '', poster: '', score: null, ratingState: 'unrated', ratingCount: null, genres: [], regions: [], cast: [], summary: '', episodes: '', date: '', heat: null, heatLabel: '' };
  const cases = [
    { ...blank, id: 'bangumi:900001', source: 'bangumi', sourceId: '900001', sourceLabel: 'Bangumi', title: '动画资料 第一季', year: 2023, url: 'https://bgm.tv/subject/900001', provider: 'cmsLz', kind: 'tv' },
    { ...blank, id: 'douban:900002', source: 'douban', sourceId: '900002', sourceLabel: '豆瓣', title: '电视剧资料 第一季', year: 2024, url: 'https://movie.douban.com/subject/900002/', provider: 'cms360', kind: 'tv' },
    { ...blank, id: 'douban:900003', source: 'douban', sourceId: '900003', sourceLabel: '豆瓣', title: '电影资料', year: 2020, url: 'https://movie.douban.com/subject/900003/', provider: 'cms360', kind: 'movie' },
    { ...blank, id: 'tvmaze:900004', source: 'tvmaze', sourceId: '900004', sourceLabel: 'TVmaze', title: 'Foreign Show Season 1', year: 2019, url: 'https://www.tvmaze.com/shows/900004/test', provider: 'cmsLz', kind: 'tv' },
    { ...blank, id: 'douban:900005', source: 'douban', sourceId: '900005', sourceLabel: '豆瓣', title: '未知年份资料', year: null, url: 'https://movie.douban.com/subject/900005/', provider: 'cmsLz', kind: 'tv' },
    { ...blank, id: 'tencent:900006', source: 'tencent', sourceId: '900006', sourceLabel: '腾讯视频', title: '没有对应资源的资料', year: 2021, url: 'https://v.qq.com/x/cover/900006.html', provider: null, kind: 'tv' },
  ];
  const makeRow = item => ({ vod_id: Number(item.sourceId), vod_name: item.title, vod_year: item.year || '', type_name: item.kind === 'movie' ? '剧情片' : '国产剧', vod_play_url: [1, 2].map(number => `第0${number}集$https://${item.provider === 'cms360' ? 'vod.guoluche.com' : 'vip1.lz-cdn5.com'}/recovery/${item.sourceId}/e${number}.${item.kind === 'movie' ? 'mp4' : 'm3u8'}`).join('#') });
  let gate, release, cancelled = false, searches = 0;
  const providers = require('../services/seriesDiscoveryProviders').createProviders({ catalogSearch: async () => [], request: async (url, options) => {
    const target = new URL(url);
    if (target.hostname === 'api.bgm.tv') {
      const item = cases.find(item => target.pathname.endsWith(item.sourceId));
      return { id: Number(item.sourceId), type: 2, platform: 'TV', name_cn: item.title, name: item.title, date: '2023-01-01', infobox: [] };
    }
    if (target.pathname.includes('subject_suggest')) return [];
    if (target.hostname === 'm.douban.com') {
      const item = cases.find(item => target.pathname.endsWith(item.sourceId));
      if (item.kind === 'movie' && target.pathname.includes('/tv/')) throw new Error('not tv');
      return { id: item.sourceId, title: item.title, original_title: '', year: item.year ? String(item.year) : '', is_tv: item.kind !== 'movie', aka: [] };
    }
    const provider = target.hostname === '360zyzz.com' ? 'cms360' : 'cmsLz';
    const id = target.searchParams.get('ids');
    if (id) return { code: 1, list: [makeRow(cases.find(item => item.sourceId === id))] };
    searches++;
    if (gate) { options.signal?.addEventListener('abort', () => { cancelled = true; }, { once: true }); await gate; }
    const item = cases.find(item => item.title === target.searchParams.get('wd'));
    if (!item || !item.provider || item.provider !== provider) return { code: 1, list: [] };
    return { code: 1, pagecount: 1, list: [makeRow(item), { ...makeRow(item), vod_id: Number(item.sourceId) + 100, vod_name: item.title + ' 第二季', vod_year: '2030' }] };
  } });
  providers.apple = async () => []; providers.douban = async () => [];
  Object.assign(require('../services/seriesDiscoveryService'), require('../services/seriesDiscoveryService').createDiscoveryService({ providers }));
  const playback = require('../services/seriesPlaybackService');
  const base = playback.createPlaybackService({ env: {} });
  playback.load = async (body, signal) => { if (body.id === cases[3].id) throw Object.assign(new Error('默认来源暂不可用'), { status: 502 }); return base.load(body, signal); };
  await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items: cases, sources: [], page: 1, hasMore: false, notice: '' } } }));
  await page.route(target => target.pathname.startsWith('/api/series/douban/'), route => route.fulfill({ json: { status: 200, data: { title: '', score: null, genres: [], regions: [], cast: [], directors: [], episodes: '', duration: '' } } }));
  await page.route(target => target.pathname === '/api/series/playback/saved/' + cases[2].id || target.pathname === '/api/series/playback/saved/' + encodeURIComponent(cases[2].id), route => route.fulfill({ status: 503, json: { status: 503, message: '片源记录读取暂不可用' } }));
  const fixtureRoot = path.join(__dirname, 'fixtures/series-playback');
  for (const host of ['vod.guoluche.com', 'vip1.lz-cdn5.com']) await page.route('https://' + host + '/recovery/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const file = name.endsWith('.m3u8') ? 'sample.m3u8' : name.startsWith('e') ? 'sample.mp4' : name;
    return route.fulfill({ contentType: file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4', headers: { 'Access-Control-Allow-Origin': '*' }, body: fs.readFileSync(path.join(fixtureRoot, file)) });
  });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const origin = new URL(page.url()).origin, dialog = page.getByRole('dialog', { name: '选集播放', exact: true });
  await page.goto(origin + '/series');
  async function open(item) { await page.getByRole('button', { name: '查看' + item.title + '详情', exact: true }).click(); await page.getByRole('button', { name: '选集播放', exact: true }).click(); }
  async function close() { await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await dialog.waitFor({ state: 'hidden' }); }
  gate = new Promise(resolve => { release = resolve; });
  await open(cases[0]); await dialog.getByText('正在匹配作品并查找可播放分集…', { exact: true }).waitFor();
  assert.equal(await dialog.getByText('暂未匹配到可播放分集', { exact: true }).count(), 0, '搜索中不提前展示空状态');
  await close(); await page.waitForTimeout(100); assert.ok(cancelled); release(); gate = null;
  await page.waitForTimeout(200);
  assert.equal(await UserSeriesPlayback.count({ where: { user_id: owner.id, series_id: cases[0].id } }), 0);
  console.log('PASS: 资料卡空线路自动搜源，检索中不误报空；关闭取消，迟到结果不写库');
  for (const item of cases.slice(0, 4)) {
    if (item.id === cases[3].id) await UserSeriesPlayback.create({ user_id: owner.id, series_id: item.id, item, content: { sources: [{ id: 'old', label: '过期旧线路', episodes: [{ id: 'old', title: '旧第1集', number: 1, season: 1, type: 'hls', url: 'https://vip1.lz-cdn5.com/recovery/old.m3u8', available: true, expiresAt: '2020-01-01T00:00:00Z' }] }], candidates: [], checks: [], checkedAt: new Date().toISOString() } });
    await open(item); await dialog.getByRole('button', { name: '第01集', exact: true }).waitFor();
    assert.equal(await dialog.getByText('暂未匹配到可播放分集', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('dialog', { name: '请求失败', exact: true }).count(), 0, '自动恢复期间用行内反馈，不弹中间失败框');
    await dialog.getByRole('button', { name: '第01集', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2);
    await dialog.locator('video').evaluate(video => { video.loop = true; return video.play(); });
    await page.waitForFunction(() => document.querySelector('.playback video')?.currentTime > 0.2);
    const saved = await UserSeriesPlayback.findOne({ where: { user_id: owner.id, series_id: item.id } });
    assert.ok(saved.content.sources.some(source => source.episodes.length === 2));
    const before = searches;
    await close(); await open(item); await dialog.getByRole('button', { name: '第01集', exact: true }).waitFor();
    assert.equal(searches, before, '已有有效分集不重复查网'); await close();
  }
  console.log('PASS: Bangumi/豆瓣/TVmaze资料卡自动匹配、电影与电视剧分开、默认源失败及过期线路恢复、真实MP4/HLS解码与保存复用');
  await open(cases[4]); await dialog.getByText('找到候选片源，尚未加载分集', { exact: true }).waitFor();
  await dialog.locator('.discovery-candidate').filter({ has: page.getByText(cases[4].title, { exact: true }) }).getByRole('button', { name: '确认加入', exact: true }).click();
  await dialog.getByRole('button', { name: '第01集', exact: true }).waitFor(); await close();
  await open(cases[5]); await dialog.getByText('暂未匹配到可播放分集', { exact: true }).waitFor();
  const before = searches;
  await close(); await open(cases[5]); await dialog.getByText('暂未匹配到可播放分集', { exact: true }).waitFor();
  assert.equal(searches, before, '无结果60秒缓存不反复请求上游');
  const bob = await fetch(api + '/users/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'browser-bob', password: 'browser-password' }) }).then(response => response.json());
  const privateSources = await fetch(api + '/series/playback/saved/' + encodeURIComponent(cases[0].id), { headers: { Authorization: 'Bearer ' + bob.token } }).then(response => response.json());
  assert.equal(privateSources.data.sources.length, 0);
  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async mode => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode }); }, mode);
    await page.waitForTimeout(300);
    for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => !document.querySelector('.dialog-fade-enter-active'));
      const box = await dialog.boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1);
      if (artifacts) await page.screenshot({ path: path.join(artifacts, `recovery-${mode}-${viewport.width}.png`) });
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS: 不确定版本待确认、真实无结果状态、负缓存、账号隔离及四视口深浅色');
};
