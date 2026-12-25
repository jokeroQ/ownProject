const https = require('node:https');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { parseDocument } = require('htmlparser2');

const SOURCES = { douban: '豆瓣读书', openlibrary: 'Open Library', wikisource: '维基文库' };
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const clean = (value, max = 600) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const all = (node, predicate) => (node.children || []).flatMap(child => [...(predicate(child) ? [child] : []), ...all(child, predicate)]);
const cls = (node, name) => (node.attribs?.class || '').split(/\s+/).includes(name);
const content = node => node.type === 'text' ? node.data : ['script', 'style', 'noscript'].includes(node.name) ? '' : (node.children || []).map(content).join(' ');
const one = (node, predicate) => all(node, predicate)[0];
const numeric = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const PAGE_SIZE = 20;
// Keep the original shelf key when a version index needs a specific text for reading.
const PUBLIC_EDITIONS = new Map([
  ['wikisource:101364', { id: 'wikisource:101371', index: '水滸傳', title: '水滸傳 (120回本)' }],
  ['wikisource:11062697', { id: 'wikisource:7534', index: '史記', title: '史記 (維基文庫點校本)' }],
]);
const titleQuery = title => `title:"${title.replace(/["\\]/g, ' ')}"`;

function validateId(id) {
  if (typeof id !== 'string' || !/^(?:douban:\d{1,12}|openlibrary:OL\d{1,14}W|wikisource:\d{1,12})$/.test(id)) throw fail('图书标识不正确');
  return id;
}
function bookUrl(id) {
  validateId(id);
  const [source, key] = id.split(':');
  return source === 'douban' ? `https://book.douban.com/subject/${key}/` : source === 'openlibrary' ? `https://openlibrary.org/works/${key}` : `https://zh.wikisource.org/?curid=${key}`;
}
function coverUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && /^(?:img[1239]\.doubanio\.com|covers\.openlibrary\.org)$/.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}
function normalize(value) {
  validateId(value?.id);
  const source = value.id.split(':')[0];
  if (!clean(value.title, 250)) throw fail('图书名称不能为空');
  const scoreMax = source === 'openlibrary' ? 5 : 10;
  const score = numeric(value.score);
  return { id: value.id, source, sourceLabel: SOURCES[source], title: clean(value.title, 250),
    authors: Array.isArray(value.authors) ? value.authors.filter(item => typeof item === 'string').slice(0, 12).map(item => clean(item, 100)) : [],
    year: Number.isInteger(value.year) && value.year >= 0 && value.year <= 2200 ? value.year : null,
    cover: coverUrl(value.cover), url: bookUrl(value.id), summary: clean(value.summary, 6000),
    score: score && score <= scoreMax ? score : null, scoreMax, ratingState: score && score <= scoreMax ? 'rated' : source === 'douban' && value.ratingState === 'pending' ? 'pending' : 'unrated', ratingCount: numeric(value.ratingCount), readable: source === 'wikisource' };
}
function validateQuery(input = {}) {
  const keyword = input.keyword ?? '', source = input.source ?? 'all', page = Number(input.page ?? 1);
  if (typeof keyword !== 'string' || keyword.length > 80 || /[\u0000-\u001f]/.test(keyword) || typeof source !== 'string' || !['all', ...Object.keys(SOURCES)].includes(source) || (input.page !== undefined && typeof input.page !== 'string') || !Number.isSafeInteger(page) || page < 1 || page > 50) throw fail('图书检索参数不正确');
  return { keyword: keyword.trim(), source, page };
}

// Fixed upstream origins only. Chapters and keywords are encoded API parameters, never URLs.
function request(url, { signal, timeoutMs = 10000 } = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !['book.douban.com', 'openlibrary.org', 'zh.wikisource.org'].includes(parsed.hostname)) return Promise.reject(fail('图书来源地址不正确'));
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  const proxy = process.env.BOOKS_PROXY_URL || (parsed.hostname !== 'book.douban.com' ? process.env.SERIES_PROXY_URL : '');
  return new Promise((resolve, reject) => {
    const req = https.get(url, { signal: controller.signal, agent: proxy ? new HttpsProxyAgent(proxy) : false,
      headers: { 'User-Agent': 'NoIdeaBooks/1.0 (personal book discovery)', 'Accept-Encoding': 'identity', Accept: 'application/json,text/html', Referer: `https://${parsed.hostname}/` } }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200 || Number(res.headers['content-length']) > 3 * 1024 * 1024) {
        res.destroy();
        if (res.statusCode === 429) {
          reject(fail('图书来源暂时限制访问，请稍后重试。', 429));
          return;
        }
        reject(Object.assign(fail('图书来源暂时不可用', 502), { upstreamStatus: res.statusCode }));
        return;
      }
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 3 * 1024 * 1024) req.destroy(fail('图书内容过大，请前往来源阅读', 502)); else chunks.push(chunk); });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
  }).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', abort); });
}
const wikiUrl = params => 'https://zh.wikisource.org/w/api.php?' + new URLSearchParams({ format: 'json', ...params });

function parseDoubanList(html) {
  const document = parseDocument(html);
  const rows = all(document, node => node.name === 'tr' && Boolean(one(node, child => cls(child, 'pl2'))));
  return rows.flatMap(row => {
    const link = one(row, node => node.name === 'a' && /https:\/\/book\.douban\.com\/subject\/\d+\//.test(node.attribs?.href || '') && Boolean(clean(content(node))));
    const id = link?.attribs.href.match(/\/subject\/(\d+)\//)?.[1];
    if (!id) return [];
    const image = one(row, node => node.name === 'img');
    const info = clean(content(one(row, node => node.name === 'p' && cls(node, 'pl')) || {}));
    const rating = one(row, node => cls(node, 'rating_nums'));
    return [normalize({ id: 'douban:' + id, title: content(link), authors: info ? [info.split('/')[0].trim()] : [],
      year: Number(info.match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/)?.[1]) || null, cover: image?.attribs.src,
      score: clean(content(rating || {})), summary: content(one(row, node => cls(node, 'inq')) || {}) })];
  });
}
function parseDoubanDetail(html, id) {
  const doc = parseDocument(html);
  const title = one(doc, node => node.attribs?.property === 'v:itemreviewed');
  if (!title) throw fail('图书详情暂不可读取', 502);
  const info = one(doc, node => node.attribs?.id === 'info') || {};
  const infoText = clean(content(info), 4000);
  const authors = all(info, node => node.name === 'a' && /\/author\//.test(node.attribs?.href || '')).map(node => clean(content(node)));
  const summary = all(doc, node => cls(node, 'intro')).map(node => clean(content(node), 6000)).sort((a, b) => b.length - a.length)[0];
  return normalize({ id, title: content(title), authors: authors.length ? authors : [infoText.match(/作者\s*[:：]\s*(.*?)(?:出版社|出品方|原作名|译者|出版年|页数|$)/)?.[1] || ''].filter(Boolean),
    year: Number(infoText.match(/出版(?:年|时间)\s*[:：]\s*((?:19|20)\d{2})/)?.[1]) || null,
    cover: one(doc, node => node.name === 'a' && cls(node, 'nbg'))?.attribs.href,
    score: content(one(doc, node => node.attribs?.property === 'v:average') || {}),
    ratingCount: numeric(content(one(doc, node => node.attribs?.property === 'v:votes') || {})), summary });
}
function parseWikiPage(data) {
  if (!data?.parse?.title || typeof data.parse.text?.['*'] !== 'string') throw fail('公开正文暂不可读取', 502);
  const parsed = data.parse, document = parseDocument(parsed.text['*']);
  const ignored = node => ['script', 'style', 'noscript', 'sup'].includes(node.name) || ['noprint', 'ws-noexport', 'mw-editsection', 'ws-header', 'ws-footer', 'wst-footer', 'licenseContainer'].some(name => cls(node, name)) || ['headerContainer', 'toc'].includes(node.attribs?.id);
  const plain = node => {
    if (node.type === 'text') return node.data;
    if (ignored(node)) return '';
    if (node.name === 'br') return '\n';
    const text = (node.children || []).map(plain).join('');
    return /^(?:p|div|h[1-6]|li|tr|table|dl|dd|blockquote|section)$/.test(node.name || '') ? '\n' + text + '\n' : text;
  };
  const root = parsed.title.split('/')[0];
  const linked = new Set((parsed.links || []).filter(link => link.ns === 0 && Object.hasOwn(link, 'exists')
    && typeof link['*'] === 'string' && link['*'].length <= 180 && link['*'] !== parsed.title).map(link => link['*']));
  let chapters = [...linked].filter(title => title.startsWith(root + '/'));
  // Anthologies such as 吶喊 link to standalone works in the table of contents.
  if (!chapters.length) {
    const summary = one(document, node => cls(node, 'ws-summary'));
    const titles = all(summary || {}, node => node.name === 'a' && node.attribs?.href?.startsWith('/wiki/'))
      .map(node => node.attribs.title).filter(title => linked.has(title));
    chapters = [...new Set(titles)];
  }
  chapters = chapters.slice(0, 500);
  return { title: parsed.title, text: plain(document).replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), chapters };
}

function firstNarrativeChapter(root) {
  const numbered = /^(?:第[\d〇零一二三四五六七八九十百千]+[回章节節卷]|卷[\d〇零一二三四五六七八九十百千]+)/;
  const prefix = `${root.title}/`;
  return root.chapters.find(chapter => chapter.startsWith(prefix) && numbered.test(chapter.slice(prefix.length)));
}

function titleKey(title) {
  return clean(title, 250).normalize('NFKC').toLowerCase().replace(/^[《〈]|[》〉]$/g, '').trim();
}

// Keep subtitles and volume numbers that identify a different work. Only drop packaging.
function publicTitle(value) {
  const title = clean(value, 180).replace(/\|/g, ' ');
  return title.replace(/^《(.+)》$/, '$1')
    .replace(/\s*[（(](?:套装|套裝)?(?:全|共)?(?:[0-9０-９一二两兩三四五六七八九十百]+|上中?下)[册冊卷部本][）)]$/, '')
    .replace(/^[《〈]|[》〉]$/g, '').trim() || title;
}

function editionQuery(title) {
  return { formatversion: '2', redirects: '1', converttitles: '1', titles: title, prop: 'pageprops', ppprop: 'disambiguation' };
}

function editionPage(pages) {
  return pages?.find(row => row.ns === 0 && Number.isSafeInteger(row.pageid) && row.pageid > 0
    && (PUBLIC_EDITIONS.has('wikisource:' + row.pageid) || !Object.hasOwn(row.pageprops || {}, 'disambiguation')));
}

function openLibraryLink(row) {
  const access = row?.availability;
  if (!access || row.key !== `/works/${access.openlibrary_work}` || !/^OL\d{1,14}M$/.test(access.openlibrary_edition)) return null;
  const url = `https://openlibrary.org/books/${access.openlibrary_edition}`;
  if (row.ebook_access === 'public' && access.is_readable === true && access.is_restricted === false) {
    return { url, label: '到 Open Library 阅读公开版' };
  }
  if (access.is_lendable === true || access.is_previewable === true) {
    return { url, label: '到 Open Library 试读或借阅' };
  }
  return null;
}

function createBookCatalog({ fetchText = request, clock = () => Date.now() } = {}) {
  const cache = new Map(); let cacheBytes = 0;
  async function cached(key, operation, ttl = 5 * 60 * 1000) {
    const previous = cache.get(key);
    if (previous && clock() - previous.time < ttl) return previous.value;
    const value = await operation(), bytes = Buffer.byteLength(JSON.stringify(value));
    const replaced = cache.get(key);
    if (replaced) { cacheBytes -= replaced.bytes; cache.delete(key); }
    cache.set(key, { value, bytes, time: clock() }); cacheBytes += bytes;
    while (cache.size > 100 || cacheBytes > 16 * 1024 * 1024) { const key = cache.keys().next().value; cacheBytes -= cache.get(key).bytes; cache.delete(key); }
    return value;
  }
  async function json(url, signal) {
    const started = Date.now();
    try {
      return JSON.parse(await fetchText(url, { signal }));
    } catch (error) {
      const remaining = 10000 - (Date.now() - started);
      if (signal?.aborted || remaining < 1000 || ![502, 503, 504].includes(error.upstreamStatus)) throw error;
      return JSON.parse(await fetchText(url, { signal, timeoutMs: remaining }));
    }
  }
  async function sourceSearch(source, query, signal) {
    if (source === 'douban') {
      if (query.keyword) {
        if (query.page > 1) return { items: [], hasMore: false };
        const rows = await json('https://book.douban.com/j/subject_suggest?q=' + encodeURIComponent(query.keyword), signal);
        if (!Array.isArray(rows)) throw new Error('invalid book suggestions');
        return { items: rows.filter(row => /^\d+$/.test(String(row.id)) && row.type === 'b').map(row => normalize({ id: 'douban:' + row.id, title: row.title, authors: [row.author_name].filter(Boolean), year: Number(row.year) || null, cover: row.pic, ratingState: 'pending' })), hasMore: false };
      }
      if (query.page > 10) return { items: [], hasMore: false };
      const html = await fetchText('https://book.douban.com/top250?start=' + (query.page - 1) * 25, { signal });
      const items = parseDoubanList(html);
      if (!items.length) throw new Error('invalid book chart');
      return { items, hasMore: query.page < 10 };
    }
    if (source === 'openlibrary') {
      const params = new URLSearchParams({ q: query.keyword ? titleQuery(query.keyword) : 'subject:fiction', page: String(query.page), limit: String(PAGE_SIZE), fields: 'key,title,author_name,first_publish_year,cover_i,ratings_average,ratings_count' });
      const data = await json('https://openlibrary.org/search.json?' + params, signal);
      if (!Array.isArray(data.docs)) throw new Error('invalid book search');
      return { items: data.docs.filter(row => /^\/works\/OL\d+W$/.test(row.key)).map(row => normalize({ id: 'openlibrary:' + row.key.split('/').pop(), title: row.title, authors: row.author_name, year: row.first_publish_year,
        cover: Number.isSafeInteger(row.cover_i) && row.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${row.cover_i}-M.jpg` : '', score: row.ratings_average, ratingCount: row.ratings_count })), hasMore: query.page * PAGE_SIZE < data.numFound };
    }
    if (!query.keyword && query.page > 1) return { items: [], hasMore: false };
    const title = publicTitle(query.keyword);
    const exact = title && query.page === 1 && !/[#<>\[\]{}]/.test(title);
    const parameters = query.keyword
      ? {
          action: 'query', list: 'search', srsearch: `intitle:"${title.replace(/["\\]/g, ' ')}"`,
          ...(exact ? editionQuery(title) : {}),
          srnamespace: '0', srlimit: String(PAGE_SIZE), sroffset: String((query.page - 1) * PAGE_SIZE), srprop: 'snippet',
        }
      : { action: 'query', formatversion: '2', redirects: '1', titles: '三國演義|紅樓夢|西遊記|水滸傳' };
    const data = await json(wikiUrl(parameters), signal);
    const rows = query.keyword ? data.query?.search : data.query?.pages;
    if (!Array.isArray(rows)) throw new Error('invalid public text search');
    const match = exact && editionPage(data.query.pages);
    const candidates = match ? [{ ...rows.find(row => row.pageid === match.pageid), ...match }, ...rows.filter(row => row.pageid !== match.pageid)] : rows;
    const items = candidates.filter(row => Number.isSafeInteger(row.pageid) && row.pageid > 0
      && (!query.keyword || row.title === title || !/(?:判决书|裁定书|判決書|裁定書)$/.test(row.title))).map(row => normalize({
      id: 'wikisource:' + row.pageid,
      title: row.title,
      summary: row.snippet ? content(parseDocument(row.snippet)) : '',
    }));
    return { items, hasMore: Boolean(data.continue), exactId: match ? 'wikisource:' + match.pageid : null };
  }
  async function search(input, signal) {
    const query = validateQuery(input), sources = query.source === 'all' ? Object.keys(SOURCES) : [query.source];
    const results = await Promise.all(sources.map(async source => {
      try { return { source, label: SOURCES[source], state: 'ok', ...await cached('search:' + source + ':' + query.page + ':' + query.keyword, () => sourceSearch(source, query, signal)) }; }
      catch (error) { if (signal?.aborted) throw error; return { source, label: SOURCES[source], state: 'unavailable', items: [], hasMore: false }; }
    }));
    const items = [];
    for (let index = 0; index < Math.max(0, ...results.map(row => row.items.length)); index++) for (const row of results) if (row.items[index]) items.push(row.items[index]);
    const exactId = results.find(row => row.source === 'wikisource')?.exactId;
    // Attach the verified exact edition to matching catalog cards without mutating cached source results.
    if (exactId) {
      const title = publicTitle(query.keyword);
      for (const [index, item] of items.entries()) {
        if (!item.readable && publicTitle(item.title) === title) items[index] = { ...item, publicEditionId: exactId };
      }
    }
    const priority = item => item.id === exactId ? 2 : Number(Boolean(item.readable || item.publicEditionId));
    items.sort((a, b) => priority(b) - priority(a));
    return { items, sources: results.map(({ source, label, state }) => ({ source, label, state })), page: query.page, hasMore: query.page < 50 && results.some(row => row.hasMore), unavailable: results.every(row => row.state === 'unavailable') };
  }
  async function detail(id, signal) {
    validateId(id);
    return cached('detail:' + id, async () => {
      if (id.startsWith('douban:')) return parseDoubanDetail(await fetchText(bookUrl(id), { signal }), id);
      if (id.startsWith('openlibrary:')) {
        const data = await json(bookUrl(id) + '.json', signal);
        if (typeof data.title !== 'string') throw fail('图书详情暂不可读取', 502);
        return normalize({ id, title: data.title, summary: typeof data.description === 'string' ? data.description : data.description?.value });
      }
      const page = await wiki(PUBLIC_EDITIONS.get(id)?.id || id, '', signal);
      return normalize({ id, title: page.title, summary: page.text.slice(0, 1200) });
    });
  }
  async function wiki(id, chapter, signal) {
    return cached('wiki:' + id + ':' + chapter, async () => parseWikiPage(await json(wikiUrl({ action: 'parse', ...(chapter ? { page: chapter } : { pageid: id.split(':')[1] }), prop: 'text|links', disableeditsection: '1' }), signal)), 60 * 60 * 1000);
  }
  async function publicEdition(book, signal) {
    const title = publicTitle(book.title);
    if (!/\p{Script=Han}/u.test(title)) return null;
    return cached('public-edition:' + title, async () => {
      const data = await json(wikiUrl({ action: 'query', ...editionQuery(title) }), signal);
      if (!Array.isArray(data.query?.pages)) throw new Error('invalid public edition response');
      const match = editionPage(data.query.pages);
      if (!match) return null;
      const id = `wikisource:${match.pageid}`;
      return { id, title: PUBLIC_EDITIONS.get(id)?.title || match.title };
    });
  }
  async function officialReading(book, signal) {
    return cached('official-reading:' + book.id, async () => {
      const work = book.source === 'openlibrary' ? `/works/${book.id.split(':')[1]}` : '';
      const params = new URLSearchParams({
        q: work ? `key:${work}` : titleQuery(book.title),
        limit: work ? '1' : '6', fields: 'key,title,author_name,ebook_access,availability,ia',
      });
      const data = await json('https://openlibrary.org/search.json?' + params, signal);
      if (!Array.isArray(data.docs)) throw new Error('invalid book availability');
      const authors = new Set(book.authors.map(titleKey).filter(Boolean));
      const matches = data.docs.filter(row => work
        ? row.key === work
        : titleKey(row.title) === titleKey(book.title) && Array.isArray(row.author_name) && row.author_name.some(author => authors.has(titleKey(author))));
      return matches.map(openLibraryLink).find(Boolean) || null;
    });
  }
  async function reading(id, signal) {
    validateId(id);
    const book = await detail(id, signal);
    if (book.readable) return { edition: { id, title: book.title }, external: null, lookupFailed: false };
    const [edition, external] = await Promise.allSettled([publicEdition(book, signal), officialReading(book, signal)]);
    if (signal?.aborted) throw signal.reason;
    return { edition: edition.status === 'fulfilled' ? edition.value : null,
      external: external.status === 'fulfilled' ? external.value : null,
      lookupFailed: edition.status === 'rejected' || external.status === 'rejected' };
  }
  async function read(id, query = {}, signal) {
    validateId(id);
    if (!id.startsWith('wikisource:')) throw fail('该来源未提供公开正文，请前往来源页查看试读或借阅信息', 404);
    const chapter = query.chapter ?? '', page = Number(query.page ?? 1);
    if (typeof chapter !== 'string' || chapter.length > 180 || (query.page !== undefined && typeof query.page !== 'string') || !Number.isSafeInteger(page) || page < 1 || page > 2000) throw fail('阅读位置不正确');
    const version = PUBLIC_EDITIONS.get(id);
    const edition = version?.id || id;
    const root = await wiki(edition, '', signal);
    const firstChapter = firstNarrativeChapter(root);
    const firstWork = root.chapters.find(title => !title.startsWith(root.title.split('/')[0] + '/'));
    const directory = !chapter || chapter === root.title || chapter === version?.index;
    const chapterTitle = directory ? firstChapter || (!chapter && firstWork) || root.title : chapter;
    if (chapterTitle !== root.title && !root.chapters.includes(chapterTitle)) throw fail('章节不属于当前图书');
    const section = chapterTitle === root.title ? root : await wiki(edition, chapterTitle, signal);
    if (!section.text) throw fail('此章节暂无正文，可前往维基文库查看原文', 404);
    const characters = Array.from(section.text), pageSize = 6000, totalPages = Math.max(1, Math.ceil(characters.length / pageSize));
    const current = Math.min(page, totalPages);
    return { title: root.title, chapter: section.title, text: characters.slice((current - 1) * pageSize, current * pageSize).join(''), page: current, totalPages,
      chapters: firstChapter ? root.chapters : [...new Set([root.title, ...root.chapters])], url: 'https://zh.wikisource.org/wiki/' + encodeURIComponent(section.title), attribution: '正文来自维基文库，原作与校订版本的权利及署名以来源页为准。' };
  }
  return { search, detail, reading, read };
}
module.exports = { ...createBookCatalog(), createBookCatalog, validateId, normalize, validateQuery, parseDoubanList, parseDoubanDetail, parseWikiPage, request, SOURCES };
