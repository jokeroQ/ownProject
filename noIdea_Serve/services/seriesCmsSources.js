const { createHash } = require('node:crypto');
const { fetchJson } = require('./seriesService');

// Public JSON endpoints published by their providers. No HTML players, parser
// scripts, login cookies, or playback-page scraping are executed here.
const CMS_SOURCES = {
  cms360: { label: '360资源', api: 'https://360zyzz.com/api.php/provide/vod/', mediaDomains: ['maowushi.com', 'vod.360zyx.vip', 'vod.guoluche.com'] },
  // Historical CDN hosts verified from the providers' own detail APIs. Keep
  // exact hosts for old archives; do not accept arbitrary numbered domains.
  cmsLz: { label: '量子资源', api: 'https://cj.lziapi.com/api.php/provide/vod/', mediaDomains: ['lzcdn27.com', 'lzcdn33v1.com', 'lzv34.com', 'lz15uu.com', 'lfthirtytwo.com', 'cdnlz29.com', 'v.cdnlz14.com', 'v.lzcdn26.com',
    'vip1.lz-cdn5.com', 'v.cdnlz17.com', 'v.cdnlz19.com', 'v.cdnlz4.com', 'v.lzcdn25.com', 'v.lzcdn28.com', 'v.lzcdn31.com', 'v.cdnlz9.com', 'v.lzv22.com', 'v.cdnlz16.com', 'vip.lz-cdn14.com', 'vip.lz-cdn3.com', 'vip1.lz-cdn1.com'] },
};
const clean = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '';
function mediaUrl(value, provider) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !CMS_SOURCES[provider]?.mediaDomains.some(host => url.hostname === host || url.hostname.endsWith('.' + host)) ||
        !/\.(?:m3u8|mp4)$/i.test(url.pathname)) return '';
    return url.href;
  } catch { return ''; }
}
function parseEpisodes(row, provider, season = 1) {
  if (!CMS_SOURCES[provider] || typeof row.vod_play_url !== 'string' || row.vod_play_url.length > 1024 * 1024) return [];
  const groups = row.vod_play_url.split('$$$');
  // Pick a direct media group; share-page groups require a separate player and
  // must never be relabelled as HLS or run as an iframe.
  const candidates = groups.map(group => group.split('#').slice(0, 2000).flatMap((entry, index) => {
    const divider = entry.indexOf('$');
    if (divider < 1) return [];
    const title = clean(entry.slice(0, divider)), url = mediaUrl(entry.slice(divider + 1).trim(), provider);
    if (!url || !title || /预告|花絮|解说|trailer|preview/i.test(title)) return [];
    const explicit = /第?\s*(\d{1,5})\s*集/.exec(title);
    const number = explicit ? +explicit[1] : /^\d+$/.test(title) ? +title : index + 1;
    if (!Number.isSafeInteger(number) || number < 1) return [];
    return [{ id: `${row.vod_id}-s${season}-e${number}`, title, season, number,
      type: /\.m3u8$/i.test(new URL(url).pathname) ? 'hls' : 'mp4', url,
      availableAt: null, expiresAt: null, note: `${CMS_SOURCES[provider].label}提供的播放地址` }];
  })).map(episodes => [...new Map(episodes.map(episode => [`${episode.season}:${episode.number}`, episode])).values()]);
  return candidates.sort((a, b) => b.length - a.length)[0] || [];
}
function createCmsProviders({ request = fetchJson, env = process.env } = {}) {
  async function data(provider, params, signal, withPages = false) {
    const url = CMS_SOURCES[provider].api + '?' + new URLSearchParams({ ac: 'detail', ...params });
    const result = await request(url, { signal, timeoutMs: 8000 });
    if (signal?.aborted) throw new Error('已取消');
    if (result.code !== 1 || !Array.isArray(result.list)) throw new Error('采集源暂不可用');
    return withPages ? result : result.list;
  }
  async function search(seed, signal) {
    if (env.SERIES_CMS_ENABLED === '0') return [];
    // Prefer verified Chinese names, then try one original/alternate name. The
    // request count stays bounded even when the metadata contains many aliases.
    const names = [...new Set([seed.title, ...(seed.aliases || []), seed.originalTitle].map(clean).filter(Boolean))];
    const terms = [...names.filter(name => /\p{Script=Han}/u.test(name)), ...names.filter(name => !/\p{Script=Han}/u.test(name))].slice(0, 2);
    const { matchCandidate } = require('./seriesDiscoveryProviders');
    const results = await Promise.allSettled(Object.keys(CMS_SOURCES).map(async provider => {
      const found = new Map();
      let succeeded = false, lastError;
      const queue = terms.map(term => ({ term, page: 1 }));
      // Search aliases first, then continue relevant result pages if necessary.
      // At most three requests per provider, rather than crawling its archive.
      for (let index = 0; index < queue.length && index < 3; index++) {
        const { term, page } = queue[index];
        try {
          const response = await data(provider, { wd: term, pg: String(page) }, signal, true);
          const rows = response.list;
          succeeded = true;
          const candidates = rows.slice(0, 20).filter(row => /^\d+$/.test(String(row.vod_id)) && clean(row.vod_name) && !/电影解说|影视解说|预告|花絮/.test(row.vod_name)).map(row => {
            const externalId = String(row.vod_id);
            return { id: createHash('sha256').update(`${provider}:${externalId}`).digest('hex').slice(0, 24), provider, externalId,
              title: clean(row.vod_name), year: /^\d{4}$/.test(String(row.vod_year)) ? +row.vod_year : null,
              season: require('./seriesDiscoveryProviders').seasonOf(row.vod_name) || 1, kind: /动画片|电影|片$/.test(row.type_name || '') || /剧场版|大电影/.test(row.vod_name) ? 'movie' : /剧|动漫|动画|综艺/.test(row.type_name || '') ? 'tv' : null,
              url: CMS_SOURCES[provider].api + '?ac=detail&ids=' + externalId, label: CMS_SOURCES[provider].label,
              remarks: clean(row.vod_remarks) };
          });
          for (const candidate of candidates) found.set(candidate.id, candidate);
          if (candidates.some(candidate => matchCandidate(seed, candidate).state === 'save')) break;
          if (page < Number(response.pagecount) && candidates.some(candidate => matchCandidate(seed, candidate).reason !== '作品名称不匹配')) queue.push({ term, page: page + 1 });
        } catch (error) { if (signal?.aborted) throw error; lastError = error; }
      }
      if (!succeeded && lastError) throw lastError;
      const rank = candidate => ({ save: 0, review: 1, reject: 2 })[matchCandidate(seed, candidate).state];
      return [...found.values()].sort((a, b) => rank(a) - rank(b)).slice(0, 20);
    }));
    if (signal?.aborted) throw new Error('已取消');
    const failed = results.map((result, index) => result.status === 'rejected' ? CMS_SOURCES[Object.keys(CMS_SOURCES)[index]].label : null).filter(Boolean);
    if (failed.length === results.length) throw new Error('采集源暂不可用');
    const items = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    return { items, message: failed.length ? `${failed.join('、')}暂不可用，已保留其他采集源结果。` : '' };
  }
  async function resolve(candidate, signal) {
    if (!Object.hasOwn(CMS_SOURCES, candidate.provider) || !/^\d+$/.test(candidate.externalId)) throw new Error('不支持的采集来源');
    const rows = await data(candidate.provider, { ids: candidate.externalId }, signal);
    const row = rows.find(row => String(row.vod_id) === candidate.externalId);
    if (!row || clean(row.vod_name) !== candidate.title || (candidate.year && +row.vod_year !== candidate.year)) throw new Error('片源作品信息已变更，请重新检索');
    const episodes = parseEpisodes(row, candidate.provider, candidate.season || 1);
    if (!episodes.length) throw new Error('该来源未返回受支持的直接视频地址');
    const update = typeof row.vod_time === 'string' ? new Date(row.vod_time.replace(' ', 'T') + (/Z|[+-]\d\d:\d\d$/.test(row.vod_time) ? '' : '+08:00')) : null;
    return { id: `found_${candidate.id}`, label: `${candidate.label} · ${episodes.length}集`,
      updatedAt: update && Number.isFinite(update.getTime()) ? update.toISOString() : null, episodes };
  }
  return { search, resolve };
}
module.exports = { CMS_SOURCES, createCmsProviders, mediaUrl, parseEpisodes };
