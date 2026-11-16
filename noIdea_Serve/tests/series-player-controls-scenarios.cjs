const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ page, api, artifacts }) => {
  page.setDefaultTimeout(15000);
  await require('../migrations/series')();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const origin = new URL(page.url()).origin;
  const owner = await page.evaluate(() => ({ token: localStorage.getItem('token'), user: JSON.parse(localStorage.getItem('user')) }));
  const item = { id: 'tvmaze:1', source: 'tvmaze', sourceId: '1', sourceLabel: 'TVmaze', title: '倍速与长按测试', originalTitle: '', year: 2026, url: 'https://www.tvmaze.com/shows/1/test', poster: '', score: null, ratingState: 'unrated', genres: [], regions: [], cast: [], summary: '', episodes: '', date: '', ratingCount: null, heat: null, heatLabel: '' };
  const episode = (number, type) => ({ id: `e${number}`, title: `第${number}集`, season: 1, number, type, url: `https://video.playback.test/e${number}.${type === 'hls' ? 'm3u8' : 'mp4'}`, available: true, availableAt: null, expiresAt: null, note: '' });
  const fixtures = path.join(__dirname, 'fixtures/series-playback');
  await page.route(target => target.pathname === '/api/series', route => route.fulfill({ json: { status: 200, data: { items: [item], sources: [], page: 1, hasMore: false, fetchedAt: new Date().toISOString(), notice: '' } } }));
  await page.route(target => target.pathname === '/api/series/playback', route => route.fulfill({ json: { status: 200, data: { id: item.id, sources: [{ id: 'direct', label: '直接视频', updatedAt: null, episodes: [episode(1, 'mp4'), episode(2, 'hls')] }], notices: [], fetchedAt: new Date().toISOString() } } }));
  await page.route('https://video.playback.test/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const file = name.endsWith('.m3u8') ? 'sample.m3u8' : ['init.mp4', 'sample0.m4s', 'sample1.m4s'].includes(name) ? name : 'sample.mp4';
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' }, contentType: file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4', body: fs.readFileSync(path.join(fixtures, file)) });
  });
  const dialog = page.getByRole('dialog', { name: '选集播放', exact: true });
  const video = dialog.locator('video');
  async function open() {
    await page.getByRole('button', { name: '查看倍速与长按测试详情', exact: true }).click();
    await page.getByRole('button', { name: '选集播放', exact: true }).click();
    await dialog.getByRole('button', { name: '第1集', exact: true }).waitFor();
  }
  async function play(number = 1) {
    await dialog.getByRole('button', { name: `第${number}集`, exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.playback video')?.readyState >= 2);
    await video.evaluate(element => { element.loop = true; return element.play(); });
    await video.scrollIntoViewIfNeeded();
  }
  const speed = () => video.evaluate(element => ({ rate: element.playbackRate, defaultRate: element.defaultPlaybackRate, paused: element.paused }));
  async function selectRate(rate) {
    await dialog.locator('.player-rate-form .el-select').click();
    await page.getByRole('option', { name: `${rate}×`, exact: true }).click();
  }
  async function down() {
    await video.scrollIntoViewIfNeeded();
    const box = await video.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
    await page.mouse.down();
  }
  await page.goto(origin + '/series'); await open(); await play();
  assert.equal((await speed()).rate, 1);
  await selectRate(1.5);
  assert.deepEqual(await speed(), { rate: 1.5, defaultRate: 1.5, paused: false });
  await down(); await page.waitForTimeout(500);
  assert.equal((await speed()).rate, 3); assert.equal((await speed()).defaultRate, 1.5);
  await dialog.getByText('3× 播放中 · 松开恢复', { exact: true }).waitFor();
  await page.mouse.up();
  assert.deepEqual(await speed(), { rate: 1.5, defaultRate: 1.5, paused: false });
  assert.equal(await dialog.locator('.player-speed-indicator').count(), 0);
  console.log('PASS: 默认速度应用，鼠标长按400ms为3倍，松开恢复且不误暂停、不覆盖默认速度');

  await down(); await page.waitForTimeout(80); await page.mouse.up();
  assert.equal((await speed()).rate, 1.5);
  await video.evaluate(element => element.play());
  await down(); await page.waitForTimeout(100); await page.mouse.move(1, 1); await page.waitForTimeout(450); await page.mouse.up();
  assert.equal((await speed()).rate, 1.5);
  await video.evaluate(element => element.play());
  await down(); await page.waitForTimeout(500); await video.evaluate(element => element.pause());
  assert.equal((await speed()).rate, 1.5); await page.mouse.up();
  await video.evaluate(element => element.play());
  await down(); await page.waitForTimeout(500); await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal((await speed()).rate, 1.5); await page.mouse.up();
  await video.evaluate(element => element.play());
  const bottom = await video.boundingBox();
  await page.mouse.move(bottom.x + bottom.width / 2, bottom.y + bottom.height - 8); await page.mouse.down(); await page.waitForTimeout(500);
  assert.equal((await speed()).rate, 1.5, '原生控制条不触发长按加速'); await page.mouse.up();
  await video.evaluate(element => element.play());
  await down(); await page.waitForTimeout(500); await page.mouse.move(2, 2); await page.mouse.up();
  assert.equal((await speed()).rate, 1.5);
  console.log('PASS: 短按、拖动取消、暂停、窗口失焦和画面外释放均无倍速残留，保留原生控制条');

  await video.evaluate(element => element.requestFullscreen());
  assert.ok(await page.evaluate(() => !!document.fullscreenElement));
  await video.evaluate(element => element.play());
  await down(); await page.waitForTimeout(500); assert.equal((await speed()).rate, 3);
  await page.mouse.up(); assert.equal((await speed()).rate, 1.5);
  await page.evaluate(() => document.exitFullscreen());
  await video.evaluate(element => { element.loop = false; element.currentTime = element.duration - 0.9; return element.play(); });
  await down(); await page.waitForTimeout(850); await page.mouse.up();
  assert.equal((await speed()).rate, 1.5); assert.equal((await speed()).paused, true);
  console.log('PASS: 原生全屏长按及视频播放结束后恢复默认速度');

  await play(2); assert.equal((await speed()).rate, 1.5, 'HLS切集继承默认倍速');
  await selectRate(2);
  await page.reload(); await open(); await play(1);
  assert.equal((await speed()).rate, 2, '刷新后恢复设置');
  const bob = await fetch(api + '/users/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'browser-bob', password: 'browser-password' }) }).then(response => response.json());
  await page.evaluate(async response => { (await import('/src/utils/auth.ts')).saveLogin(response); }, bob);
  await page.goto(origin + '/series'); await open(); await play();
  assert.equal((await speed()).rate, 1, '另一账号保持自己的默认倍速');
  await selectRate(1.25);
  await page.evaluate(async response => { (await import('/src/utils/auth.ts')).saveLogin(response); }, owner);
  await page.goto(origin + '/series'); await open(); await play();
  assert.equal((await speed()).rate, 2);
  console.log('PASS: MP4/HLS切集和刷新保留默认倍速，两个账号的设备偏好隔离');

  await selectRate(1.5);
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  await page.setViewportSize({ width: 390, height: 844 }); await video.scrollIntoViewIfNeeded();
  const bounds = await video.boundingBox(), point = { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height * 0.3) };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }); await page.waitForTimeout(500);
  assert.equal((await speed()).rate, 3);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal((await speed()).rate, 1.5); assert.equal((await speed()).paused, false);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }); await page.waitForTimeout(100);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: point.y + 35 }] }); await page.waitForTimeout(450);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal((await speed()).rate, 1.5);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false }); await touch.detach();
  console.log('PASS: 实际触摸事件长按3倍、松开恢复及滑动取消，保持正常播放');

  if (artifacts) fs.mkdirSync(artifacts, { recursive: true });
  for (const mode of ['light', 'dark']) {
    await page.evaluate(async value => { const theme = await import('/src/utils/theme.ts'); theme.applyTheme({ ...theme.themeState.settings, mode: value }); }, mode);
    await page.waitForTimeout(300);
    for (const size of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await dialog.locator('.player-toolbar').scrollIntoViewIfNeeded();
      const box = await dialog.boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1);
      assert.ok(await dialog.evaluate(element => { const body = element.querySelector('.el-dialog__body'); return body.scrollWidth <= body.clientWidth + 1; }));
      if (artifacts) await page.screenshot({ path: path.join(artifacts, `player-rate-${mode}-${size.width}.png`) });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await video.evaluate(element => element.play()); await down(); await page.waitForTimeout(500);
  assert.equal((await speed()).rate, 3);
  const oldVideo = await video.elementHandle();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await page.mouse.up();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await oldVideo.evaluate(element => element.playbackRate), 1.5);
  assert.equal(await page.locator('.playback video').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: 四种视口和深浅色表单/提示布局，长按期间关闭恢复速度并销毁播放器');
};
