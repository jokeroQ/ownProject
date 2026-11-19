const { createHash } = require('node:crypto');
const { fetchJson, safeUrl } = require('./seriesService');
const { hosts, SOURCES } = require('./seriesPlatforms');
const clean = value => typeof value === 'string' ? value.trim().slice(0, 255) : '';
const key = (provider, externalId) => createHash('sha256').update(`${provider}:${externalId}`).digest('hex').slice(0, 24);
const chinese = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function seasonOf(title) {
  const match = /(?:season\s*|\bs)(\d{1,3})\b|第\s*([\d一二三四五六七八九十]{1,3})\s*季/i.exec(title || '');
  if (!match) return null;
  const value = match[1] || match[2];
  return /^\d+$/.test(value) ? +value : value.length === 1 ? chinese[value] : value.startsWith('十') ? 10 + (chinese[value[1]] || 0) : (chinese[value[0]] || 0) * 10 + (chinese[value[2]] || 0);
}
const nameKey = title => clean(title).normalize('NFKC').toLowerCase().replace(/(?:[,，\s]*season\s*\d+|第\s*[\d一二三四五六七八九十]+\s*季|\bs\d+\b)/gi, '').replace(/[\p{P}\p{Z}\s]/gu, '');
function matchCandidate(seed, candidate) {
  const names = [seed.title, seed.originalTitle, ...(seed.aliases || [])].map(nameKey).filter(Boolean);
  const name = nameKey(candidate.title);
  const exact = names.includes(name);
  if (!exact && !names.some(value => value.length >= 3 && name.length >= 3 && (name.includes(value) || value.includes(name)))) return { state: 'reject', reason: '作品名称不匹配' };
  const expectedSeason = seasonOf(seed.title) || seasonOf(seed.originalTitle);
  if (candidate.season && expectedSeason && candidate.season !== expectedSeason) return { state: 'reject', reason: '季数不匹配' };
  if (seed.kind && candidate.kind && seed.kind !== candidate.kind) return { state: 'reject', reason: '电影与剧集类型不匹配' };
  if (seed.year && candidate.year && Math.abs(seed.year - candidate.year) > 1) return { state: 'reject', reason: '发行年份不匹配' };
  if (!expectedSeason && candidate.season > 1) return { state: 'review', reason: '原作品季数未明确，请确认是否为同一季' };
  if (candidate.provider === 'bilibili' && /^BV/.test(candidate.externalId)) return { state: 'review', reason: '普通B站视频可能是预告或解说，请确认内容' };
  if (!exact) return { state: 'review', reason: '名称相近，请确认是否为同一版本' };
  if (!seed.year || !candidate.year || seed.year !== candidate.year) return { state: 'review', reason: '年份缺失或不同，请确认版本' };
  return { state: 'save', reason: '名称、年份和季数匹配' };
}

function createProviders({ request = fetchJson, env = process.env, catalogSearch, clock = () => new Date() } = {}) {
  const cms = require('./seriesCmsSources').createCmsProviders({ request, env });
  let appleNext = 0;
  const cache = new Map();
  async function json(url, signal, refresh = false, timeoutMs = 8000) {
    const cached = cache.get(url), now = clock().getTime();
    if (!refresh && cached && now - cached.time < 5 * 60 * 1000) return cached.value;
    if (new URL(url).hostname === 'itunes.apple.com') {
      const delay = Math.max(0, appleNext - Date.now()); appleNext = Math.max(appleNext, Date.now()) + 3100;
      if (delay > 15000) throw new Error('来源请求繁忙，请稍后重试');
      if (delay) await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new Error('已取消')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, delay);
        if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
      });
    }
    const host = new URL(url).hostname;
    const value = await request(url, { signal, timeoutMs, headers: host === 'm.douban.com' ? { Referer: 'https://m.douban.com/' } : host === 'movie.douban.com' ? { Referer: 'https://movie.douban.com/' } : {} });
    if (signal?.aborted) throw new Error('已取消');
    cache.delete(url); cache.set(url, { time: clock().getTime(), value });
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return value;
  }
  const country = /^[A-Z]{2}$/.test(env.SERIES_DISCOVERY_APPLE_COUNTRY || '') ? env.SERIES_DISCOVERY_APPLE_COUNTRY : 'US';
  async function enrich(item, signal, refresh) {
    const seed = { ...item, aliases: [], kind: item.source === 'tvmaze' || item.source === 'bangumi' ? 'tv' : null };
    if (item.source === 'bangumi' && /^\d{1,12}$/.test(item.sourceId)) {
      try {
        const detail = await json(`https://api.bgm.tv/v0/subjects/${item.sourceId}`, signal, refresh, 3000);
        if (String(detail.id) !== item.sourceId || ![2, 6].includes(detail.type)) return seed;
        const aliases = (Array.isArray(detail.infobox) ? detail.infobox : []).filter(field => /别名|中文名/.test(field.key || '')).flatMap(field => typeof field.value === 'string' ? [field.value] : Array.isArray(field.value) ? field.value.map(value => value?.v) : []);
        const verifiedNames = [detail.name_cn, detail.name, ...aliases].filter(value => typeof value === 'string').map(clean).filter(Boolean);
        if (![seed.title, seed.originalTitle].map(nameKey).filter(Boolean).some(name => verifiedNames.map(nameKey).includes(name))) return seed;
        const year = /^\d{4}-/.test(detail.date || '') ? +detail.date.slice(0, 4) : null;
        if (seed.year && year && seed.year !== year) return seed;
        return { ...seed, originalTitle: clean(detail.name) || seed.originalTitle,
          aliases: [...new Set(verifiedNames)].slice(0, 10),
          year: year || seed.year,
          kind: /剧场版|电影/.test(detail.platform || '') ? 'movie' : seed.kind };
      } catch (error) { if (signal?.aborted) throw error; return seed; }
    }
    if (item.source !== 'douban') {
      if (/\p{Script=Han}/u.test(item.title) || !item.year) return seed;
      // Foreign-language catalogue titles may need a Chinese name to match a
      // video catalogue. Confirm both suggestion and full metadata first; never
      // turn the first fuzzy search hit into an alias for a different work.
      try {
        const names = [item.title, item.originalTitle].map(nameKey).filter(Boolean);
        const suggested = await json('https://movie.douban.com/j/subject_suggest?' + new URLSearchParams({ q: item.originalTitle || item.title }), signal, refresh, 3000);
        if (!Array.isArray(suggested)) return seed;
        const matches = suggested.filter(row => /^\d{1,12}$/.test(String(row.id)) && +row.year === item.year && [row.title, row.sub_title].some(name => names.includes(nameKey(name))));
        if (matches.length !== 1) return seed;
        const detail = await json(`https://m.douban.com/rexxar/api/v2/${seed.kind === 'tv' ? 'tv' : 'movie'}/${matches[0].id}`, signal, refresh, 3000);
        if (String(detail.id) !== String(matches[0].id) || +detail.year !== item.year || typeof detail.is_tv !== 'boolean' ||
            ![detail.title, detail.original_title, ...(Array.isArray(detail.aka) ? detail.aka : [])].some(name => names.includes(nameKey(name))) ||
            (seed.kind && seed.kind !== (detail.is_tv ? 'tv' : 'movie'))) return seed;
        const expectedSeason = seasonOf(item.title) || seasonOf(item.originalTitle), actualSeason = seasonOf(detail.title) || seasonOf(detail.original_title);
        if (expectedSeason && actualSeason && expectedSeason !== actualSeason) return seed;
        return { ...seed, aliases: [...new Set([detail.title, detail.original_title, ...(Array.isArray(detail.aka) ? detail.aka : [])].filter(value => typeof value === 'string').map(clean).filter(Boolean))].slice(0, 10), kind: detail.is_tv ? 'tv' : 'movie' };
      } catch (error) { if (signal?.aborted) throw error; return seed; }
    }
    if (!/^\d{1,12}$/.test(item.sourceId)) return seed;
    // Public mobile metadata endpoint; do not follow login/challenge redirects.
    let detail;
    try { detail = await json(`https://m.douban.com/rexxar/api/v2/tv/${item.sourceId}`, signal, refresh, 3000); }
    catch (error) { if (signal?.aborted) throw error; detail = await json(`https://m.douban.com/rexxar/api/v2/movie/${item.sourceId}`, signal, refresh, 3000); }
    if (String(detail.id) !== item.sourceId || !clean(detail.title) || typeof detail.is_tv !== 'boolean') throw new Error('豆瓣作品信息无法核实');
    return { ...seed, title: clean(detail.title), originalTitle: clean(detail.original_title), aliases: Array.isArray(detail.aka) ? detail.aka.filter(value => typeof value === 'string').slice(0, 10).map(clean) : [], year: /^\d{4}$/.test(String(detail.year)) ? +detail.year : null, kind: detail.is_tv ? 'tv' : 'movie' };
  }
  async function douban(seed, signal, refresh) {
    if (seed.source !== 'douban' || !seed.kind) return [];
    const data = await json(`https://m.douban.com/rexxar/api/v2/${seed.kind === 'movie' ? 'movie' : 'tv'}/${seed.sourceId}/vendors`, signal, refresh);
    if (!Array.isArray(data.sections)) throw new Error('豆瓣观看入口格式变化');
    return data.sections.flatMap(section => section.vendors || []).slice(0, 20).flatMap(vendor => {
      const url = vendor.url || vendor.uri || vendor.href;
      const provider = Object.keys(SOURCES).find(provider => !['douban', 'bangumi', 'tvmaze'].includes(provider) && safeUrl(url, hosts(provider)));
      if (!provider) return [];
      const externalId = createHash('sha256').update(url).digest('hex').slice(0, 20);
      return [{ id: key('douban-vendor', externalId), provider, externalId, title: seed.title, year: seed.year, season: seasonOf(seed.title) || 1, kind: seed.kind, url: safeUrl(url, hosts(provider)), label: SOURCES[provider], trustedIdentity: true }];
    });
  }
  async function apple(seed, signal, refresh) {
    const terms = [...new Set([seed.originalTitle, ...(seed.aliases || []).filter(alias => /^[\x20-\x7e]+$/.test(alias)), seed.title].filter(Boolean))].slice(0, 2);
    const entity = seed.kind === 'movie' ? 'movie' : 'tvSeason';
    const found = new Map();
    for (const term of terms) {
    const data = await json('https://itunes.apple.com/search?' + new URLSearchParams({ term, entity, country, limit: '10' }), signal, refresh);
    if (!Array.isArray(data.results)) throw new Error('Apple检索格式变化');
    const rows = data.results.filter(row => entity === 'movie' ? row.kind === 'feature-movie' : row.collectionType === 'TV Season').map(row => {
      const externalId = String(entity === 'movie' ? row.trackId : row.collectionId);
      return { id: key('apple', externalId), provider: 'apple', externalId, title: clean(entity === 'movie' ? row.trackName : row.collectionName), year: /^\d{4}-/.test(row.releaseDate) ? +row.releaseDate.slice(0, 4) : null, season: seasonOf(row.collectionName) || 1, kind: entity === 'movie' ? 'movie' : 'tv', url: safeUrl(row.trackViewUrl || row.collectionViewUrl, ['itunes.apple.com', 'tv.apple.com']), label: `Apple · ${country}`, country };
    }).filter(candidate => /^\d+$/.test(candidate.externalId) && candidate.url && candidate.title);
    for (const row of rows) found.set(row.id, row);
    if (rows.some(candidate => matchCandidate(seed, candidate).state !== 'reject')) break;
    }
    return [...found.values()];
  }
  async function local(seed) {
    const { Op } = require('sequelize');
    const names = [...new Set([seed.title, seed.originalTitle, ...(seed.aliases || [])].filter(Boolean))];
    const rows = catalogSearch ? await catalogSearch(seed) : await require('../models').SeriesCatalog.findAll({
      where: { source: ['bilibili', 'tencent', 'youku', 'mango', 'iqiyi', 'netflix', 'hongguo', 'hanjutv'], [Op.or]: [{ title: names }, { original_title: names }] }, limit: 10,
    });
    return rows.filter(row => row.item).map(row => ({ ...row.item, kind: row.kind || row.item.kind })).map(item => ({ id: key(item.source, item.sourceId), provider: item.source, externalId: item.sourceId, title: item.title, year: item.year, season: seasonOf(item.title) || 1, kind: item.kind || null, url: safeUrl(item.url, hosts(item.source)), label: `${SOURCES[item.source]} · 已收录` })).filter(candidate => candidate.url);
  }
  async function resolve(candidate, signal, refresh) {
    if (Object.hasOwn(require('./seriesCmsSources').CMS_SOURCES, candidate.provider)) return cms.resolve(candidate, signal);
    const source = { id: `found_${candidate.id}`, label: candidate.label, url: candidate.url, updatedAt: clock().toISOString(), episodes: [] };
    if (candidate.provider !== 'apple' || candidate.kind === 'movie') return source;
    const data = await json('https://itunes.apple.com/lookup?' + new URLSearchParams({ id: candidate.externalId, entity: 'tvEpisode', country: candidate.country, limit: '200' }), signal, refresh);
    if (!Array.isArray(data.results)) throw new Error('分集信息暂不可读取');
    source.episodes = data.results.filter(row => row.kind === 'tv-episode' && String(row.collectionId) === candidate.externalId && Number.isSafeInteger(row.trackNumber) && row.trackNumber > 0 && !/trailer|preview|behind.the.scenes|预告|花絮/i.test(row.trackName || '')).flatMap(row => {
      const url = safeUrl(row.trackViewUrl, ['itunes.apple.com', 'tv.apple.com']);
      return url ? [{ id: String(row.trackId), title: `第${row.trackNumber}集 · ${clean(row.trackName)}`, season: candidate.season, number: row.trackNumber, type: 'external', url, availableAt: row.releaseDate || null, expiresAt: null, note: `Apple ${candidate.country} 商店入口，可能需购买或订阅；可用性以平台为准。` }] : [];
    });
    if (source.episodes.length >= 199) source.label += '（分集最多返回200条）';
    return source;
  }
  return { enrich, douban, apple, local, resolve, cms: cms.search, appleLabel: `Apple 官方商店 · ${country}` };
}
module.exports = { createProviders, matchCandidate, seasonOf, nameKey };
