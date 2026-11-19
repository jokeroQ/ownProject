const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createProviders, matchCandidate, seasonOf } = require('../services/seriesDiscoveryProviders');
const { createDiscoveryService } = require('../services/seriesDiscoveryService');
const item = { id: 'douban:12345', source: 'douban', sourceId: '12345', title: '穹顶之下', originalTitle: 'Under the Dome', year: 2013, url: 'https://movie.douban.com/subject/12345/' };
const candidate = { id: 'a'.repeat(24), provider: 'apple', externalId: '123', title: 'Under the Dome, Season 1', year: 2013, season: 1, kind: 'tv', url: 'https://itunes.apple.com/us/tv-season/test/id123', label: 'Apple · US', country: 'US' };
const source = value => ({ id: `found_${value.id}`, label: value.label, url: value.url, episodes: [{ id: 'episode-1', title: '第1集', season: 1, number: 1, type: 'external', url: 'https://tv.apple.com/us/episode/test' }] });
function memoryStore() {
  const records = new Map();
  return { async get(user, id) { return structuredClone(records.get(`${user}:${id}`) || { sources: [], candidates: [], checks: [], checkedAt: null }); }, async update(user, item, change) { const value = await change(await this.get(user, item.id)); records.set(`${user}:${item.id}`, structuredClone(value)); return value; } };
}
const fixtures = overrides => ({ enrich: async value => ({ ...value, aliases: [], kind: 'tv' }), apple: async () => [candidate], douban: async () => [], local: async () => [], resolve: async value => source(value), ...overrides });

test('名称、原名、年份、类型和季数共同匹配，未知信息保留待确认，预告UGC不自动入库', () => {
  const seed = { ...item, kind: 'tv' };
  assert.equal(matchCandidate(seed, candidate).state, 'save');
  assert.equal(matchCandidate({ ...seed, year: null }, candidate).state, 'review');
  assert.equal(matchCandidate(seed, { ...candidate, year: 2014 }).state, 'review');
  for (const patch of [{ year: 2023 }, { kind: 'movie' }, { title: 'Another Show' }]) assert.equal(matchCandidate(seed, { ...candidate, ...patch }).state, 'reject');
  assert.equal(matchCandidate({ ...seed, title: '穹顶之下 第一季' }, { ...candidate, season: 2 }).state, 'reject');
  assert.equal(matchCandidate(seed, { ...candidate, season: 2 }).state, 'review');
  assert.equal(matchCandidate(seed, { ...candidate, title: 'Under the Dome Trailer' }).state, 'review');
  assert.equal(matchCandidate(seed, { ...candidate, provider: 'bilibili', externalId: 'BV1B7411m7LV' }).state, 'review');
  assert.equal(seasonOf('测试 第二十一季'), 21);
  assert.equal(seasonOf('Test, Season 12'), 12);
});

test('匹配明确的分集自动保存，读取复用且账号隔离；一个来源失败不丢其他结果', async () => {
  let calls = 0;
  const service = createDiscoveryService({ providers: fixtures({ apple: async () => { calls++; return [candidate]; }, douban: async () => { throw new Error('upstream secret'); } }), store: memoryStore() });
  const result = await service.discover(1, { item });
  assert.equal(result.sources.length, 1);
  assert.equal(result.candidates[0].status, 'saved');
  assert.equal(result.checks.find(check => check.id === 'douban').state, 'unavailable');
  assert.ok(!JSON.stringify(result).includes('secret'));
  await service.discover(1, { item }); assert.equal(calls, 1);
  assert.equal((await service.saved(2, item.id)).sources.length, 0);
});

test('模糊匹配需要显式确认，不能注入任意URL、跨账号确认或确认不存在的候选', async () => {
  const service = createDiscoveryService({ providers: fixtures({ apple: async () => [{ ...candidate, year: null }] }), store: memoryStore() });
  const result = await service.discover(1, { item });
  assert.equal(result.sources.length, 0); assert.equal(result.candidates[0].status, 'review');
  await assert.rejects(service.confirm(2, { item, candidateId: candidate.id }), { status: 404 });
  await assert.rejects(service.confirm(1, { item, candidateId: candidate.id, url: 'https://evil.test' }), { status: 400 });
  const accepted = await service.confirm(1, { item, candidateId: candidate.id });
  assert.equal(accepted.sources.length, 1); assert.equal(accepted.candidates[0].status, 'saved');
});

test('刷新、来源失败和取消不会丢失已保存片源或写入迟到结果', async () => {
  let failed = false;
  const service = createDiscoveryService({ providers: fixtures({ apple: async () => { if (failed) throw new Error(); return [candidate]; } }), store: memoryStore() });
  await service.discover(1, { item }); failed = true;
  assert.equal((await service.discover(1, { item, refresh: true })).sources.length, 1);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(service.discover(2, { item, refresh: true }, abort.signal));
  assert.equal((await service.saved(2, item.id)).checkedAt, null);
});

test('来源适配器仅使用固定公开API，电影和电视剧区分，不把预览地址当正片', async () => {
  const urls = [];
  const providers = createProviders({ catalogSearch: async () => [], request: async url => {
    urls.push(new URL(url));
    if (url.includes('/rexxar/api/v2/tv/')) return url.includes('/vendors') ? { sections: [{ vendors: [{ url: 'https://v.qq.com/x/cover/abc.html' }, { url: 'https://evil.test/' }] }] } : { id: '12345', title: item.title, original_title: item.originalTitle, year: '2013', is_tv: true, aka: ['Test Alias'] };
    if (url.includes('/search?')) return { results: [{ collectionType: 'TV Season', collectionId: 123, collectionName: candidate.title, collectionViewUrl: candidate.url, releaseDate: '2013-06-24T00:00:00Z' }] };
    return { results: [{ kind: 'tv-episode', collectionId: 123, trackId: 10, trackNumber: 1, trackName: 'Pilot', trackViewUrl: 'https://tv.apple.com/us/episode/actual', previewUrl: 'https://preview.test/trailer.mp4', releaseDate: '2013-06-24T00:00:00Z' }, { kind: 'tv-episode', collectionId: 123, trackId: 11, trackNumber: 2, trackName: 'Trailer', trackViewUrl: 'https://tv.apple.com/us/episode/trailer' }, { kind: 'tv-episode', collectionId: 999, trackId: 12, trackNumber: 3, trackName: 'Wrong Show', trackViewUrl: 'https://tv.apple.com/us/episode/wrong' }] };
  } });
  const seed = await providers.enrich(item);
  assert.equal(seed.aliases[0], 'Test Alias');
  const vendors = await providers.douban(seed); assert.equal(vendors.length, 1); assert.equal(vendors[0].trustedIdentity, true);
  const found = await providers.apple(seed); assert.equal(found.length, 1);
  const resolved = await providers.resolve(found[0]); assert.equal(resolved.episodes.length, 1);
  assert.equal(resolved.episodes[0].type, 'external'); assert.ok(!JSON.stringify(resolved).includes('preview.test'));
  assert.deepEqual([...new Set(urls.map(url => url.hostname))].sort(), ['itunes.apple.com', 'm.douban.com']);
});

test('平台作品入口可保存但不虚构分集；不接受不可信跳转或非法地址', async () => {
  const service = createDiscoveryService({ providers: fixtures({ resolve: async value => ({ id: `found_${value.id}`, label: '官方选集入口', url: value.url, episodes: [] }) }), store: memoryStore() });
  const result = await service.discover(1, { item });
  assert.equal(result.sources[0].episodes.length, 0); assert.equal(result.sources[0].url, candidate.url);
  const invalid = createDiscoveryService({ providers: fixtures({ resolve: async () => ({ id: 'bad', label: 'bad', url: 'https://evil.test', episodes: [] }) }), store: memoryStore() });
  assert.equal((await invalid.discover(1, { item })).sources.length, 0);
});

test('电影使用电影检索与实际片名，保留作品页；第一个别名没有结果时尝试下一个', async () => {
  const queried = [];
  const providers = createProviders({ request: async url => {
    const query = new URL(url).searchParams; queried.push(query.get('term'));
    assert.equal(query.get('entity'), 'movie');
    return { results: query.get('term') === 'Missing Alias' ? [] : [{ kind: 'feature-movie', trackId: 456, trackName: 'Actual Movie', collectionName: 'Movie Bundle', releaseDate: '2020-01-01T00:00:00Z', trackViewUrl: 'https://tv.apple.com/us/movie/actual', previewUrl: 'https://preview.test/a.mp4' }] };
  } });
  const rows = await providers.apple({ title: '中文电影', year: 2020, aliases: ['Missing Alias', 'Actual Movie'], kind: 'movie' });
  assert.deepEqual(queried, ['Missing Alias', 'Actual Movie']);
  assert.equal(rows[0].title, 'Actual Movie');
  assert.equal((await providers.resolve(rows[0])).episodes.length, 0);
});

test('外文作品使用同年且原名一致的豆瓣详情补充中文别名，不改写原始来源ID', async () => {
  const calls = [];
  const original = { ...item, id: 'tvmaze:5', source: 'tvmaze', sourceId: '5', title: 'True Detective', originalTitle: 'True Detective', year: 2014, url: 'https://www.tvmaze.com/shows/5/true-detective' };
  const providers = createProviders({ request: async (url, options) => {
    const target = new URL(url); calls.push(target);
    assert.equal(options.timeoutMs, 3000);
    return target.hostname === 'movie.douban.com' ? [{ id: '10748120', title: '真探 第一季', sub_title: 'True Detective', year: '2014' }]
      : { id: '10748120', title: '真探 第一季', original_title: 'True Detective Season 1', year: '2014', is_tv: true, aka: ['刑警双雄'] };
  } });
  const seed = await providers.enrich(original);
  assert.equal(seed.id, 'tvmaze:5'); assert.equal(seed.title, 'True Detective');
  assert.ok(seed.aliases.includes('真探 第一季'));
  assert.equal(matchCandidate(seed, { ...candidate, title: '真探第一季', year: 2014 }).state, 'save');
  assert.equal(matchCandidate(seed, { ...candidate, title: '真探第四季', year: 2024, season: 4 }).state, 'reject');
  assert.equal(calls[0].searchParams.get('q'), 'True Detective');
});

test('中文别名核对拒绝错年、错原名、错类型、错季与歧义结果，失败或缺失年份保留原作品', async () => {
  const original = { ...item, source: 'tvmaze', title: 'Original Show', originalTitle: 'Original Show', year: 2014 };
  const suggestion = { id: '123', title: '中文名', sub_title: 'Original Show', year: '2014' };
  const detail = { id: '123', title: '中文名', original_title: 'Original Show', year: '2014', is_tv: true };
  for (const scenario of [{ suggested: [{ ...suggestion, year: '2026' }] }, { detail: { ...detail, year: '2026' } }, { detail: { ...detail, original_title: 'Other Show' } }, { detail: { ...detail, is_tv: false } }, { suggested: [suggestion, { ...suggestion, id: '456' }] }, { error: true }, { input: { ...original, title: 'Original Show Season 2' }, detail: { ...detail, original_title: 'Original Show Season 1' } }]) {
    const providers = createProviders({ request: async url => { if (scenario.error) throw new Error('offline'); return new URL(url).hostname === 'movie.douban.com' ? scenario.suggested || [suggestion] : scenario.detail || detail; } });
    assert.deepEqual((await providers.enrich(scenario.input || original)).aliases, []);
  }
  const noRequest = createProviders({ request: async () => { throw new Error('不应请求'); } });
  assert.deepEqual((await noRequest.enrich({ ...original, year: null })).aliases, []);
  assert.deepEqual((await noRequest.enrich({ ...original, title: '已有中文名' })).aliases, []);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(noRequest.enrich(original, controller.signal));
});

test('首个CMS源返回20条无关候选不应截掉第二个源的有效分集', async () => {
  const noise = Array.from({ length: 20 }, (_, index) => ({ ...candidate, id: String(index).padStart(24, '0'), title: '无关剧名' }));
  const service = createDiscoveryService({ providers: fixtures({ cms: async () => ({ items: [...noise, candidate] }), apple: async () => [] }), store: memoryStore() });
  const result = await service.discover(1, { item });
  assert.equal(result.sources.length, 1);
  assert.equal(result.candidates[0].status, 'saved');
});

test('Bangumi按公开条目ID补充别名和平台，剧场版与TV区分；失败保留已有资料', async () => {
  const providers = createProviders({ request: async url => {
    assert.equal(url, 'https://api.bgm.tv/v0/subjects/55770');
    return { id: 55770, type: 2, platform: '剧场版', name: 'Original Movie', name_cn: '动画电影', date: '2020-01-01', infobox: [{ key: '别名', value: [{ v: 'Verified Alias' }] }] };
  } });
  const seed = await providers.enrich({ source: 'bangumi', sourceId: '55770', title: '动画电影', year: 2020 });
  assert.equal(seed.kind, 'movie'); assert.ok(seed.aliases.includes('Verified Alias'));
  const offline = createProviders({ request: async () => { throw new Error('offline'); } });
  assert.equal((await offline.enrich({ source: 'bangumi', sourceId: '55770', title: '既有名称', year: 2013 })).title, '既有名称');
  const mismatched = await providers.enrich({ source: 'bangumi', sourceId: '55770', title: '其他作品', year: 2020 });
  assert.deepEqual(mismatched.aliases, []); assert.equal(mismatched.kind, 'tv');
  const wrongYear = await providers.enrich({ source: 'bangumi', sourceId: '55770', title: '动画电影', year: 2013 });
  assert.equal(wrongYear.year, 2013); assert.deepEqual(wrongYear.aliases, []);
});

test('读取个人片源和负缓存时按当前时间重新计算视频可用性，不复用旧available标记', async () => {
  let now = new Date('2026-11-17T00:00:00Z');
  const service = createDiscoveryService({ clock: () => now, store: memoryStore(), providers: fixtures({
    resolve: async value => ({ id: `found_${value.id}`, label: '有时效的视频', episodes: [{ id: 'e1', title: '第1集', season: 1, number: 1, type: 'hls', url: 'https://vod.guoluche.com/test/index.m3u8', expiresAt: '2026-11-17T00:00:20Z' }] }),
  }) });
  assert.equal((await service.discover(1, { item })).sources[0].episodes[0].available, true);
  now = new Date('2026-11-17T00:00:22Z');
  assert.equal((await service.saved(1, item.id)).sources[0].episodes[0].available, false);
  assert.equal((await service.discover(1, { item })).sources[0].episodes[0].available, false);
});

test('修复后的查询策略不沿用旧版本的空结果，当前版本60秒内继续复用缓存', async () => {
  const store = memoryStore(); let calls = 0;
  await store.update(1, item, () => ({ sources: [], candidates: [], checks: [], checkedAt: new Date().toISOString() }));
  const service = createDiscoveryService({ store, providers: fixtures({ apple: async () => { calls++; return [candidate]; } }) });
  assert.equal((await service.discover(1, { item })).sources.length, 1);
  const cached = await service.discover(1, { item });
  assert.equal(calls, 1); assert.ok(!Object.hasOwn(cached, 'lookupVersion'));
});
