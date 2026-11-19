const { Parser } = require('htmlparser2');
const { fetchJson } = require('./seriesService');
const { CMS_SOURCES, parseEpisodes } = require('./seriesCmsSources');
const { matchesRegion, regionsFromTags } = require('./seriesRegions');
const text = (value, max = 255) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const words = value => text(value).split(/[,，/、|]+/).map(value => value.trim()).filter(Boolean).slice(0, 15);
const name = value => text(value).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
const PROVIDERS = { cms360: 'cms360', cmslz: 'cmsLz' };
function kindOf(category) {
  if (/解说|预告|伦理片|色情|体育/.test(category)) return null;
  if (/AI.*剧|AI.*漫/i.test(category)) return 'ai';
  if (/短剧/.test(category)) return 'short';
  if (/动漫|动画/.test(category)) return 'anime';
  if (/综艺/.test(category)) return 'variety';
  if (/纪录|记录/.test(category)) return 'documentary';
  if (/电影|片$/.test(category)) return 'movie';
  if (/剧/.test(category)) return 'tv';
  return null;
}
function normalizeRow(row, source, query, now) {
  if (!/^\d{1,12}$/.test(String(row.vod_id)) || !text(row.vod_name) || /电影解说|影视解说|预告|花絮/.test(row.vod_name)) return null;
  const kind = kindOf(row.type_name || '');
  if (!kind || (query.kind !== 'all' && kind !== query.kind)) return null;
  const keyword = name(query.keyword);
  if (!keyword || ![row.vod_name, row.vod_sub, row.vod_en].some(value => name(value).includes(keyword))) return null;
  const year = /^\d{4}$/.test(String(row.vod_year)) ? +row.vod_year : null;
  if (query.year !== 'all' && (!year || (query.year === 'recent' ? year < now.getFullYear() - 1 || year > now.getFullYear() : year !== +query.year))) return null;
  const regions = regionsFromTags(words(row.vod_area));
  const genres = words(row.vod_class);
  if (!matchesRegion(regions, query.region) || (query.genre && !genres.includes(query.genre)) || query.minScore > 0) return null;
  let summary = '';
  new Parser({ ontext: value => { summary += value; } }, { decodeEntities: true }).end(text(row.vod_content, 10000));
  const provider = PROVIDERS[source];
  const episodes = parseEpisodes(row, provider);
  let poster = '';
  try { poster = require('./seriesPosterService').validatePosterUrl(row.vod_pic); } catch { /* Unsupported images use the existing title placeholder. */ }
  return { id: `${source}:${row.vod_id}`, source, sourceId: String(row.vod_id), sourceLabel: CMS_SOURCES[provider].label,
    title: text(row.vod_name), originalTitle: text(row.vod_sub), kind,
    url: CMS_SOURCES[provider].api + '?ac=detail&ids=' + row.vod_id, poster,
    score: null, ratingState: 'unrated', ratingCount: null, year, genres, regions, cast: words(row.vod_actor),
    summary: text(summary, 600), episodes: episodes.length ? `${episodes.length} 集` : text(row.vod_remarks, 80),
    date: /^\d{4}-\d{2}-\d{2}/.test(row.vod_pubdate || '') ? row.vod_pubdate.slice(0, 10) : '',
    heat: null, heatLabel: '', fetchedAt: now.toISOString() };
}
function createOnlineSearchService({ request = fetchJson, clock = () => new Date(), env = process.env } = {}) {
  const cache = new Map();
  async function search(query, signal) {
    if (!name(query.keyword) || env.SERIES_CMS_ENABLED === '0' || !['all', 'catalog', ...Object.keys(PROVIDERS)].includes(query.source)) return { items: [], sources: [], hasMore: false };
    const aborted = () => { if (signal?.aborted) throw Object.assign(new Error('检索已取消'), { status: 499 }); };
    aborted();
    const now = clock(), key = JSON.stringify(query), previous = cache.get(key);
    if (previous && now.getTime() - previous.time < 60000) return structuredClone(previous.value);
    const selected = Object.entries(PROVIDERS).filter(([source]) => ['all', 'catalog'].includes(query.source) || query.source === source);
    const results = await Promise.all(selected.map(async ([source, provider]) => {
      const base = { source, label: CMS_SOURCES[provider].label, updatedAt: now.toISOString() };
      try {
        const url = CMS_SOURCES[provider].api + '?' + new URLSearchParams({ ac: 'detail', wd: query.keyword, pg: String(query.page) });
        const data = await request(url, { signal, timeoutMs: 6000 });
        if (data.code !== 1 || !Array.isArray(data.list)) throw new Error('来源格式变化');
        const items = data.list.slice(0, 20).map(row => normalizeRow(row, source, query, now)).filter(Boolean);
        return { ...base, state: 'ok', count: items.length, message: `在线检索到${items.length}部匹配作品，分集以来源实时返回为准；未提供可核实评分。`, items, hasMore: query.page < 50 && Number(data.pagecount) > query.page };
      } catch {
        return { ...base, state: 'unavailable', count: 0, message: '在线来源暂不可用，已有片库与其他来源结果保留。', items: [], hasMore: false };
      }
    }));
    aborted();
    const value = { items: results.flatMap(result => result.items), sources: results.map(({ items: _items, hasMore: _more, ...source }) => source), hasMore: results.some(result => result.hasMore) };
    if (results.every(result => result.state === 'ok')) {
      cache.delete(key); cache.set(key, { time: now.getTime(), value });
      if (cache.size > 100) cache.delete(cache.keys().next().value);
    }
    return structuredClone(value);
  }
  return { search };
}
module.exports = { ...createOnlineSearchService(), createOnlineSearchService, normalizeRow, kindOf, PROVIDERS };
