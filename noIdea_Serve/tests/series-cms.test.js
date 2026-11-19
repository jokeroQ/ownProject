const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCmsProviders, parseEpisodes, mediaUrl } = require('../services/seriesCmsSources');
const { normalizeManifest } = require('../services/seriesPlaybackService');
const row = { vod_id: 123, vod_name: '测试剧', vod_year: '2026', type_name: '国产剧', vod_play_from: 'cloud$$$hls', vod_play_url: '第01集$https://v.lzcdn27.com/share/page$$$第01集$https://v.lzcdn27.com/show/e1.m3u8#第02集$https://v.lzcdn27.com/show/e2.m3u8', vod_time: '2026-11-16 10:00:00' };

test('采集组解析选择真正HLS而非分享页，保留集数、顺序和稳定标识', () => {
  const episodes = parseEpisodes(row, 'cmsLz');
  assert.equal(episodes.length, 2); assert.equal(episodes[0].type, 'hls');
  assert.equal(episodes[1].number, 2); assert.ok(episodes[0].url.endsWith('e1.m3u8'));
  const normalized = normalizeManifest({ id: 'douban:123', sources: [{ id: 'cms-test', label: '测试', episodes }] }, 'douban:123', {});
  assert.equal(normalized.sources[0].episodes[0].available, true);
  const duplicate = parseEpisodes({ ...row, vod_play_url: row.vod_play_url + '#第02集$https://v.lzcdn27.com/show/e2-fixed.m3u8' }, 'cmsLz');
  assert.equal(duplicate.length, 2); assert.ok(duplicate[1].url.endsWith('e2-fixed.m3u8'));
  assert.equal(duplicate[1].id, episodes[1].id);
});

test('不执行分享页/解析脚本，不接受伪域名、私网、凭据、端口或非媒体地址', () => {
  for (const url of ['javascript:alert(1)', 'https://127.0.0.1/a.m3u8', 'https://v.lzcdn27.com.evil.test/a.m3u8', 'https://user:secret@v.lzcdn27.com/a.m3u8', 'https://v.lzcdn27.com:8443/a.m3u8', 'https://v.lzcdn27.com/share/a']) assert.equal(mediaUrl(url, 'cmsLz'), '');
  assert.equal(parseEpisodes({ ...row, vod_play_url: '预告$https://v.lzcdn27.com/show/p.m3u8#第01集$https://evil.test/a.m3u8' }, 'cmsLz').length, 0);
});

test('补充经来源详情核实的动漫媒体域名，同时继续阻止分享页及相似域名', () => {
  for (const [provider, host] of [['cms360', 'vod.360zyx.vip'], ['cms360', 'vod.guoluche.com'], ['cmsLz', 'v.cdnlz14.com'], ['cmsLz', 'v.lzcdn26.com'], ['cmsLz', 'vip1.lz-cdn5.com'], ['cmsLz', 'v.cdnlz17.com']]) {
    const episodes = parseEpisodes({ ...row, vod_play_url: `第01集$https://${host}/anime/e1.m3u8` }, provider);
    assert.equal(episodes.length, 1);
    assert.equal(normalizeManifest({ id: 'bangumi:400602', sources: [{ id: 'anime', label: '动漫', episodes }] }, 'bangumi:400602', {}).sources[0].episodes[0].available, true);
    assert.equal(mediaUrl(`https://${host}.evil.test/e1.m3u8`, provider), '');
    assert.equal(mediaUrl(`https://${host}/share/e1`, provider), '');
  }
});

test('首屏只有续季/剧场版时，在有相关结果的后续页继续查找原季，并限制每源最多三次请求', async () => {
  const calls = [];
  const cms = createCmsProviders({ request: async url => {
    const target = new URL(url); calls.push(target);
    const page = Number(target.searchParams.get('pg'));
    return { code: 1, pagecount: 50, list: [{ ...row, vod_name: page === 1 ? '测试剧 第二季' : '测试剧 第一季', vod_year: page === 1 ? '2027' : '2026' }] };
  } });
  const result = await cms.search({ title: '测试剧', year: 2026, kind: 'tv' });
  assert.equal(result.items.filter(item => item.year === 2026).length, 2);
  assert.ok(calls.some(url => url.searchParams.get('pg') === '2'));
  assert.ok(calls.length <= 6);
  const onlyNoise = createCmsProviders({ request: async () => ({ code: 1, pagecount: 50, list: [{ ...row, vod_name: '完全不相关' }] }) });
  assert.equal((await onlyNoise.search({ title: '测试剧', year: 2026 })).items.length, 2);
});

test('动画电影与TV动画类型分开，不能因中文名称相同而混入同年的电影版本', async () => {
  const cms = createCmsProviders({ request: async () => ({ code: 1, list: [{ ...row, type_name: '动画片' }] }) });
  const result = await cms.search({ title: row.vod_name, year: 2026, kind: 'tv' });
  assert.ok(result.items.every(item => item.kind === 'movie'));
  assert.equal(require('../services/seriesDiscoveryProviders').matchCandidate({ title: row.vod_name, year: 2026, kind: 'tv' }, result.items[0]).state, 'reject');
});

test('采集优先查询核实过的中文别名，补查原名并将匹配项排在噪声结果之前', async () => {
  const queries = [];
  const cms = createCmsProviders({ request: async url => {
    const term = new URL(url).searchParams.get('wd'); queries.push(term);
    return { code: 1, list: term === '原名' ? [{ ...row, vod_name: '原名' }] : Array.from({ length: 20 }, (_, index) => ({ ...row, vod_id: index + 1000, vod_name: `无关作品${index}` })) };
  } });
  const result = await cms.search({ title: 'Foreign Show', originalTitle: '原名', aliases: ['中文别名'], year: 2026, kind: 'tv' });
  assert.equal(result.items[0].title, '原名');
  assert.ok(queries.every(term => ['中文别名', '原名'].includes(term)));
  assert.equal(queries.length, 4, '每源最多两个关键词');
  assert.equal(result.items.length, 40);
});

test('备用关键词请求失败不丢掉此前候选；第一个关键词失败仍可补查', async () => {
  for (const failFirst of [false, true]) {
    const cms = createCmsProviders({ request: async url => {
      const first = new URL(url).searchParams.get('wd') === '关键词一';
      if (first === failFirst) throw new Error('temporary failure');
      return { code: 1, list: [{ ...row, vod_name: '测试剧 第一季' }] };
    } });
    const result = await cms.search({ title: '关键词一', aliases: ['关键词二'], year: null });
    assert.equal(result.items.length, 2);
  }
});

test('固定源按关键词检索，详情按来源ID获取并再次核对作品；一个源故障不丢另一个', async () => {
  const calls = [];
  const cms = createCmsProviders({ request: async (url, options) => {
    calls.push(new URL(url)); assert.equal(options.timeoutMs, 8000);
    if (new URL(url).hostname === '360zyzz.com') throw new Error('source unavailable');
    return { code: 1, list: [row] };
  } });
  const result = await cms.search({ title: row.vod_name });
  assert.equal(result.items.length, 1); assert.match(result.message, /360/);
  const source = await cms.resolve(result.items[0]); assert.equal(source.episodes.length, 2);
  assert.equal(calls.at(-1).searchParams.get('ids'), '123');
  await assert.rejects(cms.resolve({ ...result.items[0], title: '其他剧' }));
  await assert.rejects(cms.resolve({ ...result.items[0], provider: 'unknown' }));
});

test('可关闭公开采集源；取消不会继续返回待写入的结果', async () => {
  const disabled = createCmsProviders({ env: { SERIES_CMS_ENABLED: '0' }, request: async () => { throw new Error('must not request'); } });
  assert.deepEqual(await disabled.search({ title: 'test' }), []);
  const abort = new AbortController(); abort.abort();
  const cms = createCmsProviders({ request: async () => ({ code: 1, list: [row] }) });
  await assert.rejects(cms.search({ title: 'test' }, abort.signal));
});
