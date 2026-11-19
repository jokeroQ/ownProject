const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  await require('../migrations/series')();
  // This test targets a configured provider; no public upstream is needed for its failure branch.
  const discovery = require('../services/seriesDiscoveryService');
  const originalDiscover = discovery.discover;
  discovery.discover = async (_userId, body) => ({ id: body.item.id, sources: [], candidates: [], checks: [], checkedAt: new Date().toISOString() });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const item = { id: 'tvmaze:1', source: 'tvmaze', sourceLabel: 'TVmaze', sourceId: '1', title: '分集播放测试', originalTitle: '', url: 'https://www.tvmaze.com/shows/1/test', poster: '', score: 8, ratingState: 'rated', ratingCount: null, year: 2026, genres: [], regions: [], cast: [], summary: '', episodes: '2集', date: '', heat: null, heatLabel: '' };
  const episode = (id, type = 'mp4') => ({ id, title: `第${id}集`, season: 1, number: Number(id), type, url: `https://video.playback.test/${id}.${type === 'hls' ? 'm3u8' : 'mp4'}` });
  let refreshed = false, unavailable = false, requests = 0, credentialsCorrect = true;
  const provider = http.createServer((req, res) => {
    requests++; credentialsCorrect &&= req.headers.authorization === 'Bearer isolated-provider-key';
    const query = new URL(req.url, 'http://127.0.0.1').searchParams;
    if (unavailable) { res.writeHead(503); res.end(); return; }
    res.setHeader('Content-Type', 'application/json');
    const sources = [{ id: 'main', label: '测试视频线路', updatedAt: '2026-11-16T02:00:00Z', episodes: [episode('1'), episode('2', 'hls'), ...(refreshed ? [episode('3')] : []), { ...episode('4'), availableAt: '2099-01-01T00:00:00Z' }] },
      { id: 'external', label: '外部播放', episodes: [{ ...episode('1'), type: 'external', url: 'https://v.qq.com/x/cover/test.html' }] },
      { id: 'embed', label: '官方内嵌', episodes: [{ ...episode('1'), type: 'embed', url: 'https://player.bilibili.com/player.html?bvid=BV1B7411m7LV&autoplay=0' }] }];
    res.end(JSON.stringify({ id: query.get('id'), sources }));
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const previous = { url: process.env.SERIES_PLAYBACK_API_URL, token: process.env.SERIES_PLAYBACK_API_TOKEN, hosts: process.env.SERIES_PLAYBACK_MEDIA_HOSTS };
  process.env.SERIES_PLAYBACK_API_URL = `http://127.0.0.1:${provider.address().port}/episodes`;
  process.env.SERIES_PLAYBACK_API_TOKEN = 'isolated-provider-key';
  process.env.SERIES_PLAYBACK_MEDIA_HOSTS = 'video.playback.test';
  try {
    assert.equal((await fetch(api + '/series/playback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, title: item.title }) })).status, 401);
    const origin = new URL(page.url()).origin;
    // Tiny locally generated color video, shared by MP4 and real HLS decode checks.
    const fixtures = path.join(__dirname, 'fixtures/series-playback');
    const mp4 = fs.readFileSync(path.join(fixtures, 'sample.mp4'));
    const playlist = fs.readFileSync(path.join(fixtures, 'sample.m3u8'));
    const mediaRequests = [];
    await page.route('https://video.playback.test/**', route => {
      const pathname = new URL(route.request().url()).pathname; mediaRequests.push(pathname);
      const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' };
      if (pathname.endsWith('.m3u8')) return route.fulfill({ headers, contentType: 'application/vnd.apple.mpegurl', body: playlist });
      const name = ['init.mp4', 'sample0.m4s', 'sample1.m4s'].find(name => pathname === '/' + name);
      return route.fulfill({ headers, contentType: 'video/mp4', body: name ? fs.readFileSync(path.join(fixtures, name)) : mp4 });
    });
    await page.route('https://player.bilibili.com/**', route => route.fulfill({ contentType: 'text/html', body: '<html><body>Official player test fixture</body></html>' }));
    await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items: [item], sources: [], page: 1, hasMore: false, unavailable: false, fetchedAt: new Date().toISOString(), notice: '' } } }));
    const dialog = page.getByRole('dialog', { name: '选集播放', exact: true });
    async function open() {
      await page.getByRole('button', { name: `查看${item.title}详情`, exact: true }).click();
      await page.getByRole('button', { name: '选集播放', exact: true }).click();
      await dialog.getByRole('button', { name: '第1集', exact: true }).waitFor();
    }
    await page.goto(origin + '/series?source=tvmaze&year=all');
    await open();
    assert.equal(await dialog.locator('video').count(), 0, '不自动下载视频');
    assert.equal(await dialog.getByRole('button', { name: '第4集', exact: true }).isDisabled(), true);
    await dialog.getByRole('button', { name: '第1集', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2);
    await dialog.locator('video').evaluate(video => video.play());
    await page.waitForFunction(() => document.querySelector('.playback video')?.currentTime > 0.1);
    console.log('PASS: 实际MP4解码播放、未登录拦截、按需下载、预约分集禁用');
    await dialog.getByRole('button', { name: '第2集', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2);
    await dialog.locator('video').evaluate(video => video.play());
    await page.waitForFunction(() => document.querySelector('.playback video')?.currentTime > 0.1);
    assert.ok(mediaRequests.includes('/2.m3u8') && mediaRequests.includes('/sample0.m4s'));
    console.log('PASS: 动态加载hls.js、实际M3U8清单及fMP4分片解码播放');
    refreshed = true;
    await dialog.getByRole('button', { name: '刷新最新片源', exact: true }).click();
    await dialog.getByRole('button', { name: '第3集', exact: true }).waitFor();
    assert.ok(requests >= 2 && credentialsCorrect);
    await dialog.getByRole('button', { name: '第1集', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2);
    await dialog.locator('video').evaluate(async video => { await video.play(); video.pause(); });
    if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
    for (const mode of ['light', 'dark']) {
      await page.evaluate(async mode => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode }); }, mode);
      await page.waitForTimeout(300); // Let the shared color transition settle before screenshots.
      for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        await page.waitForFunction(() => !document.querySelector('.dialog-fade-enter-active'));
        const box = await dialog.boundingBox();
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, '弹窗在屏幕内');
        const overflow = await dialog.evaluate(element => { const body = element.querySelector('.el-dialog__body'); return { width: body.scrollWidth - body.clientWidth, scrollable: body.scrollHeight > body.clientHeight, hidden: getComputedStyle(body).scrollbarWidth === 'none' }; });
        assert.ok(overflow.width <= 1 && overflow.hidden);
        if (viewport.height === 390) assert.ok(overflow.scrollable, '横屏弹窗内容可滚动');
        if (artifacts) await page.screenshot({ path: path.join(artifacts, `playback-${mode}-${viewport.width}.png`) });
      }
    }
    console.log('PASS: 刷新真实读取新增分集、服务端凭据隔离、四种视口与深浅色边界');
    await page.setViewportSize({ width: 1280, height: 900 });
    await dialog.locator('.el-select').first().click();
    await page.getByRole('option', { name: '外部播放', exact: true }).click();
    assert.equal(await dialog.locator('video').count(), 0);
    await dialog.getByRole('button', { name: '第1集', exact: true }).click();
    assert.equal(await dialog.getByRole('link', { name: '前往播放', exact: false }).getAttribute('href'), 'https://v.qq.com/x/cover/test.html');
    await dialog.locator('.el-select').first().click();
    await page.getByRole('option', { name: '官方内嵌', exact: true }).click();
    await dialog.getByRole('button', { name: '第1集', exact: true }).click();
    await dialog.locator('iframe').waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.playback iframe, .playback video').count(), 0, '关闭销毁播放器');
    await open();
    unavailable = true;
    await dialog.getByRole('button', { name: '刷新最新片源', exact: true }).click();
    await dialog.getByText('片源暂时无法读取', { exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog', { name: '请求失败', exact: true }).count(), 0, '自动恢复后在播放弹窗内反馈最终错误');
    assert.equal(await dialog.locator('video,iframe').count(), 0);
    unavailable = false;
    await dialog.getByRole('button', { name: '重试', exact: true }).click();
    await dialog.getByRole('button', { name: '第3集', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: 切线路/关闭销毁播放器、外部播放链接、内嵌入口、失败与重试');
  } finally {
    discovery.discover = originalDiscover;
    for (const [key, value] of [['SERIES_PLAYBACK_API_URL', previous.url], ['SERIES_PLAYBACK_API_TOKEN', previous.token], ['SERIES_PLAYBACK_MEDIA_HOSTS', previous.hosts]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await new Promise(resolve => provider.close(resolve));
  }
};
