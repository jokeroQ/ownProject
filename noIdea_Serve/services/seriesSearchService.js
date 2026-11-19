const live = require('./seriesService');
const catalog = require('./seriesCatalogService');
const online = require('./seriesOnlineSearchService');
const { PLATFORMS } = require('./seriesPlatforms');
function createSearchService({ local = catalog, remote = live, resources = online } = {}) {
  async function search(input, signal) {
    const query = live.validateQuery(input);
    const aborted = () => { if (signal?.aborted) throw Object.assign(new Error('检索已取消'), { status: 499 }); };
    aborted();
    const catalogOnly = query.source === 'catalog' || (query.source !== 'all' && !PLATFORMS[query.source]?.live);
    const searchLive = !catalogOnly || (query.source === 'catalog' && /[\p{L}\p{N}]/u.test(query.keyword));
    const [localResult, remoteResult, resourceResult] = await Promise.allSettled([
      local.search(input), searchLive ? remote.search(query.source === 'catalog' ? { ...input, source: 'all' } : input) : Promise.resolve(null), resources.search(query, signal),
    ]);
    aborted();
    const stored = localResult.status === 'fulfilled' ? localResult.value : null;
    const network = remoteResult.status === 'fulfilled' ? remoteResult.value : null;
    const found = resourceResult.status === 'fulfilled' ? resourceResult.value : { items: [], sources: [{ source: 'online', label: '在线片源', state: 'unavailable', count: 0, updatedAt: null, message: '在线检索暂不可用，已有结果保留。' }], hasMore: false };
    if (!stored && !network && !found.items.length) throw localResult.reason || remoteResult.reason || resourceResult.reason;
    let saved = false;
    if (found.items.length) {
      try { await local.importItems(found.items, { signal }); saved = true; }
      catch { aborted(); found.sources = found.sources.map(source => ({ ...source, message: source.message + ' 本次结果暂未写入片库，可稍后重新检索。' })); }
    }
    aborted();
    const storedItems = stored?.items || [], liveItems = network?.items || [];
    const refreshed = new Map([...storedItems, ...found.items, ...liveItems].map(item => [item.id, item]));
    const items = [...new Set([...liveItems, ...found.items, ...storedItems].map(item => item.id))].map(id => refreshed.get(id));
    if (query.sort === 'rating') items.sort((a, b) => (b.score || 0) - (a.score || 0));
    else if (query.sort === 'latest') items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const searchedOnline = searchLive || found.sources.length > 0;
    const localSource = { source: 'catalog', label: ['catalog', 'all'].includes(query.source) ? '自建片库' : PLATFORMS[query.source].label,
      state: stored ? 'ok' : 'unavailable', message: !stored ? '自建片库暂时无法读取，已保留其余来源结果。' : stored.total ? `自建片库匹配${stored.total}部作品。` : query.keyword && searchedOnline ? '本地暂无匹配作品，已联查当前接入的在线来源。' : '当前来源片库暂无匹配作品。', count: stored?.items.length || 0, updatedAt: null };
    if (saved) localSource.message += ` 新发现的${found.items.length}条资源记录已收录，可直接选集读取对应片源。`;
    const sources = [...(network?.sources || []), ...found.sources, localSource];
    return { items, sources, page: query.page, hasMore: Boolean(stored?.hasMore || network?.hasMore || found.hasMore),
      unavailable: !items.length && sources.every(source => source.state === 'unavailable' || source.state === 'unsupported'), fetchedAt: new Date().toISOString(),
      notice: query.keyword && searchedOnline ? '已联查当前接入的在线资料与片源。新发现的资源条目自动收录，分集打开时核实；名称相同但来源、年份或季数不同的作品保留独立记录。收录不代表所有地区都可播放，缺失评分不补造。' : query.keyword ? '已检索当前来源片库；可切换聚合来源或自建片库联查在线资源。' : '聚合实时来源与自建片库；输入关键词可联查在线资料和片源。各来源独立评分，同名作品不自动混合。' };
  }
  return { search, detail: remote.detail };
}
module.exports = { ...createSearchService(), createSearchService };
