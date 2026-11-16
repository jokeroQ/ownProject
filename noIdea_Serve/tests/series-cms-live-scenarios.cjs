// Optional live-network acceptance test. Source availability may change.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async ({ page, artifacts }) => {
  page.setDefaultTimeout(15000);
  await require('../migrations/series')();
  const { createProviders } = require('../services/seriesDiscoveryProviders');
  const discoveryService = require('../services/seriesDiscoveryService');
  // Retain real upstream traffic while recording which transport failed.
  Object.assign(discoveryService, discoveryService.createDiscoveryService({ providers: createProviders({ request: async (url, options) => {
    try { return await require('../services/seriesService').fetchJson(url, options); }
    catch (error) { console.log('UPSTREAM: ' + new URL(url).hostname + ' / ' + error.message); throw error; }
  } }) }));
  const base = {id:'douban:37191789',source:'douban',sourceId:'37191789',sourceLabel:'豆瓣',title:'嫁金钗',originalTitle:'Where the Mask Ends',year:2026,url:'https://movie.douban.com/subject/37191789/',poster:'',score:null,ratingState:'unrated',genres:[],regions:[],cast:[],summary:'',episodes:'',date:'',ratingCount:null,heat:null,heatLabel:''};
  const cases = process.env.SERIES_CMS_COVERAGE === '1' ? [
    { ...base, id: 'bangumi:400602', source: 'bangumi', sourceId: '400602', sourceLabel: 'Bangumi', title: '葬送的芙莉莲', originalTitle: '葬送のフリーレン', year: 2023, url: 'https://bgm.tv/subject/400602' },
    { ...base, id: 'douban:36689621', sourceId: '36689621', title: '今天是太阳雨', originalTitle: '', year: 2026, url: 'https://movie.douban.com/subject/36689621/' },
    { ...base, id: 'tvmaze:5', source: 'tvmaze', sourceId: '5', sourceLabel: 'TVmaze', title: 'True Detective', originalTitle: 'True Detective', year: 2014, url: 'https://www.tvmaze.com/shows/5/true-detective' },
  ] : [base];
  // Only discovery cards and optional ratings are fixtures. Source discovery,
  // persistence, playback API, HLS manifests/segments and decoding are real.
  await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items: cases, sources: [], page: 1, hasMore: false, fetchedAt: new Date().toISOString(), notice: '' } } }));
  await page.route(target => /^\/api\/series\/douban\/\d+$/.test(target.pathname), route => route.fulfill({ json: { status: 200, data: { title: cases.find(item => route.request().url().endsWith(item.sourceId))?.title || base.title, score: null, genres: [], regions: [], cast: [], directors: [], episodes: '', duration: '', updatedAt: new Date().toISOString(), stale: false } } }));
  const origin = new URL(page.url()).origin;
  const dialog = page.getByRole('dialog', { name: '选集播放', exact: true });
  const results = [];
  const network = [];
  page.on('requestfailed', request => { if (!request.url().includes('/poster')) network.push({ url: request.url(), error: request.failure()?.errorText }); });
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) network.push({ console: message.text().slice(0, 500) }); });
  for (const item of cases) {
    await page.goto(origin + '/series');
    await page.getByRole('button', { name: '查看' + item.title + '详情', exact: true }).click();
    await page.getByRole('button', { name: '选集播放', exact: true }).click();
    const [response] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/series/playback/discover', { timeout: 45000 }),
      dialog.getByRole('button', { name: '自动查找片源', exact: true }).click(),
    ]);
    const discovery = await response.json();
    assert.equal(discovery.status, 200, JSON.stringify(discovery));
    if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); fs.writeFileSync(path.join(artifacts, item.source + '-discovery.json'), JSON.stringify(discovery, null, 2)); }
    const direct = discovery.data.sources.filter(source => source.episodes.some(episode => ['hls', 'mp4'].includes(episode.type)));
    assert.ok(direct.length, item.title + '应找到实际视频分集：' + JSON.stringify(discovery.data.checks));
    for (const source of direct) {
      network.length = 0;
      await dialog.locator('form.app-form .el-select').first().click();
      await page.getByRole('option', { name: source.label, exact: true }).click();
      let rejectRequest;
      const transportFailure = new Promise((_, reject) => { rejectRequest = reject; });
      // A fast network failure can precede the click promise settling.
      transportFailure.catch(() => {});
      const checkRequest = request => { if (request.url() === source.episodes[0].url) rejectRequest(new Error('媒体清单请求失败')); };
      page.on('requestfailed', checkRequest);
      await dialog.getByRole('button', { name: source.episodes[0].title, exact: true }).click();
      try {
      await Promise.race([page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2, {}, { timeout: 30000 }), transportFailure]);
      await dialog.locator('video').evaluate(video => video.play());
      await page.waitForFunction(() => document.querySelector('.playback video')?.currentTime >= 3, {}, { timeout: 30000 });
      const media = await dialog.locator('video').evaluate(video => ({ readyState: video.readyState, currentTime: video.currentTime, duration: video.duration, width: video.videoWidth, height: video.videoHeight, error: video.error?.code }));
      assert.ok(media.currentTime >= 3 && media.width > 0 && media.duration > 1000);
      results.push({ id: item.id, title: item.title, sourceId: source.id, label: source.label, episodes: source.episodes.length, ...media });
      await dialog.locator('video').evaluate(video => video.pause());
      console.log('PASS: 真实播放 ' + item.title + ' / ' + source.label + ' / ' + media.width + '×' + media.height);
      } catch (error) {
        const state = await dialog.locator('video').evaluate(video => ({ readyState: video.readyState, error: video.error?.message, networkState: video.networkState }));
        let regionRestricted = false;
        const probeContext = await page.context().browser().newContext();
        const probe = await probeContext.newPage();
        try {
          const response = await probe.goto(source.episodes[0].url, { timeout: 8000 });
          regionRestricted = response?.status() === 404 && /请使用国内网络访问/.test(await probe.locator('body').innerText());
        } catch { /* Unknown transport failures remain failures, never successful playback. */ }
        finally { await probeContext.close(); }
        results.push({ id: item.id, title: item.title, sourceId: source.id, label: source.label, episodes: source.episodes.length, failed: true, regionRestricted, state, network: [...network] });
        console.log((regionRestricted ? 'LIMIT: 源站拒绝当前浏览器地区，未通过实际播放 ' : 'FAIL: ') + item.title + ' / ' + source.label + ' / ' + JSON.stringify({ state, network }));
      } finally { page.off('requestfailed', checkRequest); }
    }
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByRole('button', { name: '查看' + item.title + '详情', exact: true }).click();
    await page.getByRole('button', { name: '选集播放', exact: true }).click();
    await dialog.getByRole('button', { name: direct[0].episodes[0].title, exact: true }).waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.equal(new Set(results.map(result => result.id + ':' + result.sourceId)).size, results.length, '逐条验证不同线路，避免重复验证同一源');
  if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); fs.writeFileSync(path.join(artifacts, 'live-playback.json'), JSON.stringify(results, null, 2)); }
  assert.ok(results.some(result => !result.failed), '至少一条线路应实际播放');
  assert.ok(results.every(result => !result.failed || result.regionRestricted), '未核实的播放失败，详情见live-playback.json');
  console.log('PASS: 真实检索、作品匹配、分集写入及刷新保留；地区受限线路明确记录为未通过播放');
  console.log(JSON.stringify({ works: cases.length, playedSources: results.filter(result => !result.failed).length, regionRestricted: results.filter(result => result.regionRestricted).length, results }));
};
