const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createOnlineSearchService, normalizeRow } = require('../services/seriesOnlineSearchService');
const { createSearchService } = require('../services/seriesSearchService');
const { createPlaybackService } = require('../services/seriesPlaybackService');
const { validateQuery } = require('../services/seriesService');
const row = { vod_id: 900123, vod_name: '网络新剧', vod_year: '2026', type_name: '国产剧', vod_area: '中国大陆', vod_class: '剧情,爱情', vod_content: '<p>真实 &amp; 介绍</p>', vod_pubdate: '2026-11-15(中国大陆)', vod_play_url: '第01集$https://vod1.maowushi.com/new/e1.m3u8#第02集$https://vod1.maowushi.com/new/e2.m3u8', vod_pic: 'https://p.lztutu.com/upload/vod/20261115-1/abc123.webp', vod_score: '9.9' };
const query = patch => validateQuery({ keyword: '网络新剧', source: 'catalog', year: 'all', ...patch });
const now = new Date('2026-11-17T00:00:00Z');
test('在线资源仅从明确分类/地区提取元数据，稳定来源ID，真实分集计数，不伪造评分或不可信海报', () => {
  const item = normalizeRow(row, 'cms360', query(), now);
  assert.equal(item.id, 'cms360:900123'); assert.equal(item.kind, 'tv'); assert.equal(item.episodes, '2 集');
  assert.equal(item.score, null); assert.equal(item.summary, '真实 & 介绍'); assert.equal(item.date, '2026-11-15');
  assert.deepEqual(item.regions, ['中国大陆']);
  for (const patch of [{ type_name: '电影解说' }, { type_name: '伦理片' }, { vod_name: '其他作品' }, { vod_id: '../1' }]) assert.equal(normalizeRow({ ...row, ...patch }, 'cms360', query(), now), null);
  for (const patch of [{ minScore: '8' }, { region: '欧美' }, { year: '2025' }, { genre: '科幻' }, { kind: 'anime' }]) assert.equal(normalizeRow(row, 'cms360', query(patch), now), null);
  assert.equal(normalizeRow({ ...row, vod_pic: 'https://127.0.0.1/private.webp' }, 'cms360', query(), now).poster, '');
});
test('在线检索固定API、关键词与分页，缓存结果不被调用方污染，单源失败保留其他源', async () => {
  let calls = 0, fail = false;
  const service = createOnlineSearchService({ clock: () => now, request: async (url, options) => {
    calls++; const target = new URL(url); assert.ok(['360zyzz.com', 'cj.lziapi.com'].includes(target.hostname));
    assert.equal(target.searchParams.get('wd'), '网络新剧'); assert.equal(options.timeoutMs, 6000);
    if (fail && target.hostname === '360zyzz.com') throw new Error('upstream secret');
    return { code: 1, list: [row], pagecount: 3 };
  } });
  const result = await service.search(query()); assert.equal(result.items.length, 2); assert.equal(result.hasMore, true);
  result.items[0].title = '污染'; assert.equal((await service.search(query())).items[0].title, row.vod_name); assert.equal(calls, 2);
  fail = true; const partial = await service.search(query({ page: '2' })); assert.equal(partial.items.length, 1); assert.equal(partial.sources[0].state, 'unavailable'); assert.ok(!JSON.stringify(partial).includes('secret'));
  const controller = new AbortController(); controller.abort(); await assert.rejects(service.search(query(), controller.signal), { status: 499 });
  assert.equal((await service.search(query({ keyword: '' }))).items.length, 0);
});
test('片库搜索联查在线、入库并按ID去重，入库故障保留结果，取消不写入', async () => {
  let imports = 0, broken = false; const item = normalizeRow(row, 'cms360', query(), now);
  const local = { search: async () => ({ items: [], total: 0 }), importItems: async values => { imports++; assert.equal(values[0].id, item.id); if (broken) throw new Error(); } };
  const resources = { search: async () => ({ items: [item], sources: [{ source: 'cms360', state: 'ok', message: '找到作品' }] }) };
  const remote = { search: async value => { assert.equal(value.source, 'all'); return { items: [{ ...item, summary: '优先实时资料' }], sources: [] }; } };
  const service = createSearchService({ local, remote, resources });
  const result = await service.search({ keyword: '网络新剧', source: 'catalog', year: 'all' });
  assert.equal(result.items.length, 1); assert.equal(imports, 1); assert.equal(result.items[0].summary, '优先实时资料');
  broken = true; assert.match((await service.search({ keyword: '网络新剧', source: 'catalog' })).sources[0].message, /暂未写入/);
  const controller = new AbortController(); controller.abort(); await assert.rejects(service.search({}, controller.signal), { status: 499 }); assert.equal(imports, 2);
});
test('在线新资源按来源ID自动生成真实HLS线路，刷新重读，版本不匹配拒绝', async () => {
  let calls = 0;
  const service = createPlaybackService({ env: {}, clock: () => now, publicRequest: async url => { calls++; assert.equal(new URL(url).searchParams.get('ids'), '900123'); return { code: 1, list: [row] }; } });
  const lookup = { id: 'cms360:900123', title: row.vod_name, year: 2026 };
  const result = await service.load(lookup); assert.equal(result.sources[0].episodes.length, 2); assert.equal(result.sources[0].episodes[0].type, 'hls');
  await service.load(lookup); assert.equal(calls, 1); await service.load({ ...lookup, refresh: true }); assert.equal(calls, 2);
  await assert.rejects(service.load({ ...lookup, title: '错误版本' }), { status: 502 });
});

test('关闭搜索后迟到的在线结果不写片库，纯符号检索不发起在线请求', async () => {
  let release, imports = 0, calls = 0;
  const controller = new AbortController();
  const pending = new Promise(resolve => { release = resolve; });
  const item = normalizeRow(row, 'cms360', query(), now);
  const service = createSearchService({ local: { search: async () => ({ items: [], total: 0 }), importItems: async () => { imports++; } }, remote: { search: async () => ({ items: [], sources: [] }) }, resources: { search: async () => { await pending; return { items: [item], sources: [] }; } } });
  const result = service.search({ source: 'catalog', keyword: row.vod_name }, controller.signal);
  controller.abort(); release();
  await assert.rejects(result, { status: 499 }); assert.equal(imports, 0);
  const resources = createOnlineSearchService({ request: async () => { calls++; throw new Error(); } });
  assert.equal((await resources.search(query({ keyword: '%_' }))).items.length, 0); assert.equal(calls, 0);
});
