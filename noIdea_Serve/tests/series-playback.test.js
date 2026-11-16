const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createPlaybackService, normalizeManifest, validateLookup, requestProvider } = require('../services/seriesPlaybackService');
const { createProvider } = require('../scripts/series-provider-example');
const now = new Date('2026-11-16T02:00:00Z');
const env = { SERIES_PLAYBACK_API_URL: 'https://provider.example.com/episodes', SERIES_PLAYBACK_API_TOKEN: 'private-provider-key', SERIES_PLAYBACK_MEDIA_HOSTS: 'media.example.com' };
const lookup = { id: 'douban:12345', title: '测试剧集', year: 2026 };
const episode = { id: 'e1', title: '第1集', season: 1, number: 1, type: 'hls', url: 'https://media.example.com/e1.m3u8' };
const manifest = (...episodes) => ({ id: lookup.id, sources: [{ id: 'main', label: '测试线路', episodes }] });

test('只接受已知来源作品标识与有限身份字段，不接受用户注入接口地址或凭据', () => {
  assert.equal(validateLookup(lookup).refresh, false);
  for (const body of [null, [], { ...lookup, id: 'unknown:1' }, { ...lookup, id: 'douban:../1' }, { ...lookup, token: 'secret' }, { ...lookup, url: 'http://localhost' }, { ...lookup, title: [] }, { ...lookup, refresh: '1' }]) assert.throws(() => validateLookup(body), { status: 400 });
});

test('归一化按季集排序，预约和过期分集不可播放，签名参数保持原样', () => {
  const value = normalizeManifest(manifest({ ...episode, id: 'e3', number: 3, expiresAt: '2026-11-16T01:00:00Z' }, { ...episode, id: 'e2', number: 2, availableAt: '2026-11-17T00:00:00Z' }, { ...episode, url: episode.url + '?sign=a%2Fb&exp=123' }), lookup.id, env, now);
  assert.deepEqual(value.sources[0].episodes.map(row => row.id), ['e1', 'e2', 'e3']);
  assert.deepEqual(value.sources[0].episodes.map(row => row.available), [true, false, false]);
  assert.ok(value.sources[0].episodes[0].url.endsWith('?sign=a%2Fb&exp=123'));
});

test('拒绝串片、重复分集、错误类型、未配置域名和带凭据/端口/伪域名的地址', () => {
  for (const input of [ { ...manifest(episode), id: 'douban:2' }, manifest(episode, episode), manifest({ ...episode, id: 1 }), manifest({ ...episode, type: 'script' }), manifest({ ...episode, season: 0 }), manifest({ ...episode, expiresAt: 'bad' }), ...['http://media.example.com/a', 'javascript:alert(1)', 'https://media.example.com.evil.test/a', 'https://user:secret@media.example.com/a', 'https://media.example.com:8443/a', 'https://127.0.0.1/a'].map(url => manifest({ ...episode, url })) ]) assert.throws(() => normalizeManifest(input, lookup.id, env, now), { status: 502 });
  assert.throws(() => normalizeManifest(manifest({ ...episode, type: 'embed' }), lookup.id, env, now), { status: 502 });
  assert.throws(() => normalizeManifest(manifest(episode), lookup.id, {}, now), { status: 502 });
  assert.equal(normalizeManifest(manifest({ ...episode, type: 'external', url: 'https://v.qq.com/x/cover/abc.html' }), lookup.id, {}, now).sources[0].episodes[0].type, 'external');
});

test('自建接口收到固定作品ID、刷新标志与服务端密钥，60秒内复用且刷新实际重新请求', async () => {
  const calls = [];
  const service = createPlaybackService({ env, clock: () => now, request: async (url, token) => { calls.push({ url, token }); return manifest(episode); } });
  await service.load(lookup);
  await service.load(lookup);
  await service.load({ ...lookup, refresh: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.origin, 'https://provider.example.com');
  assert.equal(calls[0].url.searchParams.get('id'), lookup.id);
  assert.equal(calls[1].url.searchParams.get('refresh'), '1');
  assert.equal(calls[0].token, env.SERIES_PLAYBACK_API_TOKEN);
});

test('缓存不超过播放地址有效期，上游失败不回退到旧地址，取消不污染缓存', async () => {
  let time = now.getTime(), calls = 0, failed = false;
  const service = createPlaybackService({ env, clock: () => new Date(time), request: async () => { calls++; if (failed) throw new Error('contains secret'); return manifest({ ...episode, expiresAt: new Date(now.getTime() + 15000).toISOString() }); } });
  await service.load(lookup); time += 11000; failed = true;
  await assert.rejects(service.load(lookup), error => error.status === 502 && !error.message.includes('secret'));
  assert.equal(calls, 2);
  failed = false;
  const controller = new AbortController(); controller.abort();
  await assert.rejects(service.load({ ...lookup, refresh: true }, controller.signal));
  await service.load(lookup);
  assert.equal(calls, 3);
});

test('主动刷新失败会撤掉旧缓存，下次打开重新请求，不继续提供旧播放地址', async () => {
  let calls = 0, failed = false;
  const service = createPlaybackService({ env, clock: () => now, request: async () => { calls++; if (failed) throw new Error(); return manifest(episode); } });
  await service.load(lookup); failed = true;
  await assert.rejects(service.load({ ...lookup, refresh: true }));
  await assert.rejects(service.load(lookup));
  assert.equal(calls, 3);
});

test('未接入作品诚实显示空分集；B站使用实际分P构建官方播放器，不把资料地址当视频', async () => {
  const service = createPlaybackService({ env: {}, clock: () => now, publicRequest: async url => {
    assert.equal(new URL(url).hostname, 'api.bilibili.com');
    return { code: 0, data: { bvid: 'BV1B7411m7LV', pages: [{ cid: 11, page: 1, part: '第一部分' }, { cid: 12, page: 2, part: '第二部分' }] } };
  } });
  assert.equal((await service.load(lookup)).sources.length, 0);
  const value = await service.load({ id: 'bilibili:BV1B7411m7LV', title: '原视频' });
  assert.equal(value.sources[0].episodes.length, 2);
  assert.equal(value.sources[0].episodes[1].url, 'https://player.bilibili.com/player.html?bvid=BV1B7411m7LV&p=2&autoplay=0');
});

test('示例接口真实读取最新JSON、隔离凭据，项目适配器端到端读取文件更新', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'series-provider-test-'));
  const file = path.join(directory, 'episodes.json');
  const server = createProvider({ file, token: 'example-test-key' });
  try {
    await fs.writeFile(file, JSON.stringify({ [lookup.id]: manifest(episode) }));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/episodes`;
    const service = createPlaybackService({ env: { ...env, SERIES_PLAYBACK_API_URL: url, SERIES_PLAYBACK_API_TOKEN: 'example-test-key' }, clock: () => now });
    assert.equal((await service.load(lookup)).sources[0].episodes.length, 1);
    await fs.writeFile(file, JSON.stringify({ [lookup.id]: manifest(episode, { ...episode, id: 'e2', number: 2, title: '第2集' }) }));
    assert.equal((await service.load({ ...lookup, refresh: true })).sources[0].episodes.length, 2);
    assert.equal((await fetch(url + '?id=douban:12345')).status, 401);
    assert.equal((await fetch(url + '?id=douban:9', { headers: { Authorization: 'Bearer example-test-key' } }).then(r => r.json())).sources.length, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('片源传输拒绝重定向，不向重定向地址发送接口密钥', async () => {
  let redirected = false;
  const server = http.createServer((req, res) => { if (req.url === '/secret') redirected = true; res.writeHead(302, { Location: '/secret' }); res.end(); });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    await assert.rejects(requestProvider(new URL(`http://127.0.0.1:${server.address().port}/episodes`), 'private-key'), { status: 502 });
    assert.equal(redirected, false);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
