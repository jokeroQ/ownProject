const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// The metadata cards are fixed acceptance samples. Discovery, detail responses,
// manifests and media are real network requests, with no media interception.
module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(45000);
  await require('../migrations/series')();
  const blank = { poster: '', score: null, ratingState: 'unrated', ratingCount: null, genres: [], regions: [], cast: [], summary: '', episodes: '', date: '', heat: null, heatLabel: '' };
  const items = [
    { ...blank, id: 'bangumi:55770', source: 'bangumi', sourceId: '55770', sourceLabel: 'Bangumi', title: '进击的巨人', originalTitle: '進撃の巨人', year: 2013, url: 'https://bgm.tv/subject/55770', minimum: 25 },
    { ...blank, id: 'bangumi:245665', source: 'bangumi', sourceId: '245665', sourceLabel: 'Bangumi', title: '鬼灭之刃', originalTitle: '鬼滅の刃', year: 2019, url: 'https://bgm.tv/subject/245665', minimum: 26 },
    { ...blank, id: 'douban:25853071', source: 'douban', sourceId: '25853071', sourceLabel: '豆瓣', title: '庆余年 第一季', originalTitle: '庆余年', year: 2019, url: 'https://movie.douban.com/subject/25853071/', minimum: 46 },
  ];
  await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items, sources: [], page: 1, hasMore: false, notice: '' } } }));
  const origin = new URL(page.url()).origin, results = [];
  await page.goto(origin + '/series');
  for (const item of items) {
    await page.getByRole('button', { name: '查看' + item.title + '详情', exact: true }).click();
    await page.getByRole('button', { name: '选集播放', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '选集播放', exact: true });
    await dialog.locator('.episode-grid .el-button').first().waitFor();
    const count = await dialog.locator('.episode-grid .el-button').count(); assert.ok(count >= item.minimum, item.title + '必须自动取得正确季的分集');
    const token = await page.evaluate(() => localStorage.getItem('token'));
    const saved = (await fetch(api + '/series/playback/saved/' + encodeURIComponent(item.id), { headers: { Authorization: 'Bearer ' + token } }).then(response => response.json())).data;
    const first = saved.sources.flatMap(source => source.episodes).find(episode => episode.type === 'hls'); assert.ok(first);
    const response = await fetch(first.url, { signal: AbortSignal.timeout(10000) }); const manifest = await response.text();
    assert.equal(response.status, 200); assert.ok(manifest.startsWith('#EXTM3U'));
    await dialog.locator('.episode-grid .el-button').first().click();
    let browser;
    try {
      await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2, {}, { timeout: 10000 });
      await dialog.locator('video').evaluate(video => video.play());
      await page.waitForFunction(() => document.querySelector('.playback video')?.currentTime >= 1, {}, { timeout: 10000 });
      browser = await dialog.locator('video').evaluate(video => ({ played: true, currentTime: video.currentTime, duration: video.duration, width: video.videoWidth, height: video.videoHeight }));
    } catch {
      browser = { played: false, message: await dialog.locator('.video-feedback').textContent({ timeout: 1000 }).catch(() => '媒体未就绪，需核查上游CORS、地区或网络状态') };
    }
    results.push({ id: item.id, title: item.title, episodeCount: count, savedSources: saved.sources.map(source => ({ label: source.label, count: source.episodes.length })), mediaHost: new URL(first.url).hostname, manifestStatus: response.status, browser });
    console.log(JSON.stringify(results.at(-1)));
    await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
  }
  if (artifacts) { fs.mkdirSync(artifacts, { recursive: true }); fs.writeFileSync(path.join(artifacts, 'live-recovery-results.json'), JSON.stringify(results, null, 2)); }
  console.log('PASS: 三种真实资料卡自动搜源、正确年份/季数及真实HLS清单');
  console.log(JSON.stringify(results));
};
