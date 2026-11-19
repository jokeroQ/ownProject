const http = require('node:http');
const https = require('node:https');
const { fetchJson } = require('./seriesService');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (value, max = 200) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const list = value => (value || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const linkHosts = env => [...new Set(Object.keys(require('./seriesPlatforms').SOURCES).flatMap(source => require('./seriesPlatforms').hosts(source)).flatMap(host => [host, `www.${host}`])), 'itunes.apple.com', 'tv.apple.com', ...list(env.SERIES_PLAYBACK_LINK_HOSTS)];

function validateLookup(body) {
  const platforms = require('./seriesPlatforms').SOURCES;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['id', 'title', 'originalTitle', 'year', 'refresh'].includes(key)) ||
      typeof body.id !== 'string' || !/^[a-z][a-z0-9_-]{1,31}:[\w-]{1,64}$/.test(body.id) ||
      !Object.hasOwn(platforms, body.id.split(':')[0]) || !text(body.title) || body.title.length > 255 ||
      (body.originalTitle !== undefined && (typeof body.originalTitle !== 'string' || body.originalTitle.length > 255)) ||
      (body.year != null && (!Number.isInteger(body.year) || body.year < 1800 || body.year > 2200)) ||
      (body.refresh !== undefined && typeof body.refresh !== 'boolean')) throw fail('播放检索参数不正确');
  return { id: body.id, title: text(body.title, 255), originalTitle: text(body.originalTitle, 255), year: body.year || null, refresh: body.refresh === true };
}

function playbackUrl(value, allowedHosts) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !allowedHosts.includes(url.hostname.toLowerCase())) return '';
    return url.href;
  } catch { return ''; }
}

function normalizeManifest(input, id, env = process.env, now = new Date()) {
  if (!input || input.id !== id || !Array.isArray(input.sources) || input.sources.length > 10) throw fail('片源接口返回的作品标识或线路格式不正确', 502);
  const sourceIds = new Set();
  const sources = input.sources.map(source => {
    if (!source || typeof source.id !== 'string' || !/^[\w-]{1,64}$/.test(source.id) || sourceIds.has(source.id) || !text(source.label, 80) ||
        !Array.isArray(source.episodes) || source.episodes.length > 2000) throw fail('片源线路或分集格式不正确', 502);
    sourceIds.add(source.id);
    const episodeIds = new Set();
    const episodes = source.episodes.map(episode => {
      if (!episode || typeof episode.id !== 'string' || !/^[\w-]{1,64}$/.test(episode.id) || episodeIds.has(episode.id) ||
          !text(episode.title) || !['mp4', 'hls', 'embed', 'external'].includes(episode.type) ||
          !Number.isSafeInteger(episode.number) || episode.number < 1 || episode.number > 100000 ||
          !Number.isSafeInteger(episode.season) || episode.season < 1 || episode.season > 10000) throw fail('片源分集标识、集数或播放类型不正确', 502);
      episodeIds.add(episode.id);
      const allowed = episode.type === 'embed' ? ['player.bilibili.com', ...list(env.SERIES_PLAYBACK_EMBED_HOSTS)]
        : ['mp4', 'hls'].includes(episode.type) ? [...list(env.SERIES_PLAYBACK_MEDIA_HOSTS), ...(require('./seriesCmsSources').mediaUrl(episode.url, 'cms360') || require('./seriesCmsSources').mediaUrl(episode.url, 'cmsLz') ? [new URL(episode.url).hostname] : [])]
          : linkHosts(env);
      // Exact host matching for executable embeds and media; metadata is never an arbitrary fetch URL.
      const url = playbackUrl(episode.url, allowed);
      if (!url) throw fail('片源地址不在对应的 HTTPS 域名白名单内，请检查后端配置', 502);
      const availableAt = episode.availableAt == null ? null : date(episode.availableAt);
      const expiresAt = episode.expiresAt == null ? null : date(episode.expiresAt);
      if ((episode.availableAt != null && !availableAt) || (episode.expiresAt != null && !expiresAt)) throw fail('片源分集时间格式不正确', 502);
      return { id: episode.id, title: text(episode.title), season: episode.season, number: episode.number,
        type: episode.type, url, availableAt, expiresAt, note: text(episode.note),
        available: (!availableAt || Date.parse(availableAt) <= now.getTime()) && (!expiresAt || Date.parse(expiresAt) > now.getTime() + 5000) };
    }).sort((a, b) => a.season - b.season || a.number - b.number || a.id.localeCompare(b.id));
    const url = source.url ? playbackUrl(source.url, linkHosts(env)) : '';
    if (source.url && !url) throw fail('平台选集入口地址不正确', 502);
    return { id: source.id, label: text(source.label, 80), updatedAt: date(source.updatedAt), episodes, ...(url ? { url } : {}) };
  });
  return { id, sources, fetchedAt: now.toISOString(), notices: [] };
}

// Only the administrator-configured endpoint is requested. Redirects are rejected so
// the provider token cannot be forwarded to a different origin.
function requestProvider(url, token, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'http:' ? http : https;
    const request = transport.get(url, { signal, headers: {
      Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'noIdea-Playback/1.0',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    } }, response => {
      const max = 2 * 1024 * 1024;
      if (response.statusCode !== 200 || Number(response.headers['content-length']) > max) {
        response.resume(); reject(fail('片源接口暂不可用，请检查接口状态和服务端凭据', 502)); return;
      }
      const chunks = []; let size = 0;
      response.on('data', chunk => { size += chunk.length; if (size > max) request.destroy(fail('片源响应超过2MB', 502)); else chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(fail('片源接口需要返回有效 JSON', 502)); } });
    });
    const timer = setTimeout(() => request.destroy(fail('片源接口响应超时，请稍后重试', 504)), 10000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', reject);
  });
}

function createPlaybackService({ request = requestProvider, publicRequest = fetchJson, env = process.env, clock = () => new Date() } = {}) {
  const cache = new Map();
  async function load(body, signal) {
    if (signal?.aborted) throw fail('请求已取消', 499);
    const query = validateLookup(body), now = clock();
    const key = JSON.stringify({ ...query, refresh: false });
    const previous = cache.get(key);
    if (!query.refresh && previous && previous.until > now.getTime()) return previous.value;
    if (query.refresh) cache.delete(key);
    let value;
    if (env.SERIES_PLAYBACK_API_URL) {
      let endpoint;
      try {
        endpoint = new URL(env.SERIES_PLAYBACK_API_URL);
        if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
            (endpoint.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))) throw new Error();
      } catch { throw fail('片源接口配置不正确：远程接口须使用 HTTPS，本机可使用 HTTP', 503); }
      for (const [name, field] of Object.entries(query)) if (name !== 'refresh' && field != null) endpoint.searchParams.set(name, String(field));
      if (query.refresh) endpoint.searchParams.set('refresh', '1');
      try {
        value = normalizeManifest(await request(endpoint, env.SERIES_PLAYBACK_API_TOKEN || '', signal), query.id, env, now);
      } catch (error) {
        if (signal?.aborted) throw error;
        throw fail(error.status ? error.message : '片源接口连接失败，请检查服务后重试', error.status || 502);
      }
    } else if (/^(cms360|cmslz):\d{1,12}$/.test(query.id) && env.SERIES_CMS_ENABLED !== '0') {
      const provider = require('./seriesOnlineSearchService').PROVIDERS[query.id.split(':')[0]];
      const externalId = query.id.split(':')[1];
      const candidate = { id: require('node:crypto').createHash('sha256').update(`${provider}:${externalId}`).digest('hex').slice(0, 24), provider, externalId, title: query.title, year: query.year, season: require('./seriesDiscoveryProviders').seasonOf(query.title) || 1, label: require('./seriesCmsSources').CMS_SOURCES[provider].label };
      try {
        const source = await require('./seriesCmsSources').createCmsProviders({ request: publicRequest, env }).resolve(candidate, signal);
        value = normalizeManifest({ id: query.id, sources: [source] }, query.id, env, now);
      } catch (error) { if (signal?.aborted) throw error; throw fail('该在线片源暂时无法读取分集，请刷新或切换其他来源', 502); }
    } else if (/^bilibili:BV[a-zA-Z0-9]{10}$/.test(query.id)) {
      const bvid = query.id.split(':')[1];
      try {
        const result = await publicRequest(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`);
        if (result.code !== 0 || result.data?.bvid !== bvid || !Array.isArray(result.data.pages) || !result.data.pages.length) throw new Error();
        value = normalizeManifest({ id: query.id, sources: [{ id: 'bilibili', label: '哔哩哔哩官方播放器', episodes: result.data.pages.map(page => ({
          id: String(page.cid), title: text(page.part) || `分P ${page.page}`, season: 1, number: page.page, type: 'embed',
          url: `https://player.bilibili.com/player.html?bvid=${bvid}&p=${page.page}&autoplay=0`, note: '平台原视频分P，可能是预告或解说，请以原视频为准。',
        })) }] }, query.id, env, now);
      } catch {
        if (signal?.aborted) throw fail('请求已取消', 499);
        throw fail('暂时无法读取 B站分P，请稍后重试或前往原视频', 502);
      }
    } else {
      value = { id: query.id, sources: [], fetchedAt: now.toISOString(), notices: ['此作品尚未接入分集片源。接入自己的片源接口后，可在这里选集播放。'] };
    }
    if (signal?.aborted) throw fail('请求已取消', 499);
    // Do not serve stale or expired signed media URLs after a provider failure.
    const deadlines = value.sources.flatMap(source => source.episodes.map(episode => [episode.expiresAt, episode.availableAt])).flat().filter(Boolean).map(Date.parse).filter(time => time > now.getTime());
    const until = Math.min(now.getTime() + 60000, ...deadlines.map(time => time - 5000));
    cache.delete(key); cache.set(key, { value, until });
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return value;
  }
  return { load };
}

module.exports = { ...createPlaybackService(), createPlaybackService, validateLookup, normalizeManifest, requestProvider };
