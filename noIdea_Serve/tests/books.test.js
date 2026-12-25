const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBookCatalog, normalize, validateId, validateQuery, parseDoubanList, parseDoubanDetail, parseWikiPage, request } = require('../services/bookCatalogService');
const { validatePatch } = require('../services/bookLibraryService');
const item = { id: 'douban:2567698', title: '三体', authors: ['刘慈欣'], score: 8.9, cover: 'https://img3.doubanio.com/view/subject/s/test.jpg' };
const chart = '<table><tr><td><a href="https://book.douban.com/subject/2567698/"><img src="https://img3.doubanio.com/a.jpg"></a></td><td><div class="pl2"><a href="https://book.douban.com/subject/2567698/">三体</a></div><p class="pl">刘慈欣 / 重庆出版社 / 2008-1 / 23.00元</p><span class="rating_nums">8.9</span><span class="inq">科幻小说</span></td></tr></table>';
const html = '<h1><span property="v:itemreviewed">三体</span></h1><div id="info">作者：<a href="/author/1/">刘慈欣</a> 出版时间: 2008-1</div><a class="nbg" href="https://img3.doubanio.com/a.jpg"></a><strong property="v:average">8.9</strong><span property="v:votes">1000</span><div class="intro">正文 &lt;script&gt; 只作文字</div>';
const wiki = (title = '三國演義', text = '<p>第一段</p><p>第二段</p>') => ({ parse: { title, text: { '*': text }, links: [{ ns: 0, exists: '', '*': '三國演義/第001回' }, { ns: 0, exists: '', '*': '三國演義/第002回' }, { ns: 14, exists: '', '*': 'Category:小说' }] } });

test('图书标识、来源URL、封面与评分按真实来源校验，不接受任意URL', async () => {
  assert.equal(normalize(item).url, 'https://book.douban.com/subject/2567698/');
  assert.equal(normalize({ ...item, readable: true }).readable, false);
  assert.equal(normalize({ ...item, id: 'openlibrary:OL1W', score: 8.9 }).score, null);
  assert.equal(normalize({ ...item, id: 'openlibrary:OL1W', score: 4.5 }).scoreMax, 5);
  assert.equal(normalize({ ...item, cover: 'https://img3.doubanio.com.evil.test/a' }).cover, '');
  assert.equal(normalize({ ...item, cover: 'http://localhost/a' }).cover, '');
  for (const id of ['other:1', 'douban:../1', 'wikisource:-1', ['douban:1'], 'openlibrary:OL1M']) assert.throws(() => validateId(id), { status: 400 });
  await assert.rejects(request('https://localhost/a'), { status: 400 });
});
test('图书检索与书架补丁拒绝数组、越权参数及异常阅读进度', () => {
  assert.equal(validateQuery({ keyword: ' 三体 ', page: '2' }).keyword, '三体');
  for (const query of [{ source: 'constructor' }, { page: '0' }, { page: '1.5' }, { page: 2 }, { keyword: [] }, { keyword: 'a'.repeat(81) }]) assert.throws(() => validateQuery(query), { status: 400 });
  assert.equal(validatePatch(item.id, { item, readStatus: 'read' }).read_status, 'read');
  for (const body of [{ readStatus: 'watched' }, { readStatus: 'read', userId: 2 }, {}, [], { item: { ...item, id: 'douban:1' }, readStatus: 'want' }, { progress: { chapter: 'x', page: 1 } }]) assert.throws(() => validatePatch(item.id, body), { status: 400 });
  assert.deepEqual(validatePatch('wikisource:7223', { progress: { chapter: '三國演義/第001回', page: 2 } }).progress, { chapter: '三國演義/第001回', page: 2 });
  const linkedProgress = { editionId: 'wikisource:7223', chapter: '三國演義/第001回', page: 2 };
  assert.deepEqual(validatePatch(item.id, { progress: linkedProgress }).progress, linkedProgress);
  assert.throws(() => validatePatch(item.id, { progress: { ...linkedProgress, editionId: 'https://example.org/' } }), { status: 400 });
  for (const progress of [{ chapter: 'x', page: 0 }, { chapter: 'x', page: '1' }, { chapter: 'x', page: 1, url: 'https://localhost' }]) assert.throws(() => validatePatch('wikisource:7223', { progress }), { status: 400 });
});
test('豆瓣书榜与详情提取图书、作者、出版时间、真实评分和简介', () => {
  const list = parseDoubanList(chart);
  assert.equal(list.length, 1); assert.equal(list[0].year, 2008); assert.equal(list[0].score, 8.9);
  const detail = parseDoubanDetail(html, item.id);
  assert.equal(detail.year, 2008); assert.deepEqual(detail.authors, ['刘慈欣']); assert.equal(detail.ratingCount, 1000);
  assert.ok(detail.summary.includes('<script>')); // Text only; never interpreted by the reader.
  assert.throws(() => parseDoubanDetail('<html>登录验证</html>', item.id), { status: 502 });
});
test('图书聚合来源独立降级、分页与有界缓存，不虚构缺失结果', async () => {
  let calls = 0, now = 1000;
  const service = createBookCatalog({ clock: () => now, fetchText: async url => {
    calls++;
    if (url.includes('book.douban.com')) return chart;
    if (url.includes('openlibrary.org')) throw new Error('offline');
    assert.ok(new URL(url).searchParams.get('titles').includes('三國演義'));
    return JSON.stringify({ query: { pages: [{ pageid: 7223, title: '三國演義' }, { title: '已移除', missing: true }] } });
  } });
  const result = await service.search({});
  assert.equal(result.items.length, 2); assert.equal(result.unavailable, false); assert.equal(result.sources.find(row => row.source === 'openlibrary').state, 'unavailable');
  assert.deepEqual(result.items.filter(book => book.readable).map(book => book.id), ['wikisource:7223']);
  await service.search({}); assert.equal(calls, 4, 'Successful sources are cached; failed sources can retry');
  now += 5 * 60 * 1000 + 1; await service.search({}); assert.equal(calls, 7);
  assert.equal((await service.search({ source: 'douban', page: '11' })).items.length, 0);
  const offline = createBookCatalog({ fetchText: async () => { throw new Error('offline'); } });
  assert.equal((await offline.search({})).unavailable, true);
});
test('公开正文在超时预算内重试一次临时网关故障，遇到限流或取消则停止', async () => {
  for (const mode of ['recover', 'rate-limit', 'abort']) {
    let calls = 0;
    const controller = new AbortController();
    const service = createBookCatalog({ fetchText: async (_url, options) => {
      calls++;
      if (mode === 'abort') controller.abort();
      if (calls === 1) throw Object.assign(new Error(mode), { upstreamStatus: mode === 'rate-limit' ? 429 : 503 });
      assert.ok(options.timeoutMs <= 10000);
      return JSON.stringify(wiki('短篇', '<p>短篇正文</p>'));
    } });
    const result = service.read('wikisource:1', {}, controller.signal);
    if (mode === 'recover') assert.equal((await result).text, '短篇正文');
    else await assert.rejects(result, new RegExp(mode));
    assert.equal(calls, mode === 'recover' ? 2 : 1);
  }
});
test('短中文书名编码为字段检索，豆瓣建议不误称没有评分', async () => {
  const urls = [];
  const service = createBookCatalog({ fetchText: async url => {
    urls.push(new URL(url));
    if (url.includes('book.douban.com')) return JSON.stringify([{ id: '1', type: 'b', title: '三体' }, { id: '2', type: 'movie', title: '电影' }]);
    return JSON.stringify(url.includes('openlibrary.org') ? { docs: [], numFound: 0 } : { query: { search: [] } });
  } });
  const result = await service.search({ keyword: '三体' });
  assert.equal(result.items[0].ratingState, 'pending');
  assert.equal(urls.find(url => url.hostname === 'openlibrary.org').searchParams.get('q'), 'title:"三体"');
  assert.equal(urls.find(url => url.hostname === 'zh.wikisource.org').searchParams.get('srsearch'), 'intitle:"三体"');
});
test('聚合检索优先展示同名公开版，合并繁简重定向且不把带续集名的书关联到原作', async () => {
  const service = createBookCatalog({ fetchText: async url => {
    const { hostname, searchParams } = new URL(url);
    if (hostname === 'book.douban.com') return JSON.stringify([
      { id: '1', type: 'b', title: '三国演义（全二册）' },
      { id: '2', type: 'b', title: '三国演义（续篇）' },
    ]);
    if (hostname === 'openlibrary.org') return JSON.stringify({ docs: [] });
    assert.equal(searchParams.get('titles'), '三国演义');
    assert.equal(searchParams.get('srsearch'), 'intitle:"三国演义"');
    const page = { ns: 0, pageid: 7223, title: '三國演義' };
    return JSON.stringify({ query: { pages: [page], search: [page, { pageid: 123, title: '三国演义公司民事判决书' }] } });
  } });
  const { items } = await service.search({ keyword: '《三国演义》（全二册）' });
  assert.deepEqual(items.map(row => row.id), ['wikisource:7223', 'douban:1', 'douban:2']);
  assert.equal(items[1].publicEditionId, 'wikisource:7223');
  assert.equal(items[2].publicEditionId, undefined);
  assert.equal(normalize(items[1]).publicEditionId, undefined, '客户端提交的版本提示不得写入图书资料');
});
test('豆瓣套装匹配公开正文，史记的旧版本目录可直接打开卷一，其他消歧页不自动关联', async () => {
  const title = '史記 (維基文庫點校本)', chapter = title + '/卷001';
  const service = createBookCatalog({ fetchText: async url => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'book.douban.com') return html.replace('三体', pathname.includes('/1/') ? '史记（全十册）' : '同名书（下册）');
    if (hostname === 'openlibrary.org') return JSON.stringify({ docs: [] });
    if (searchParams.get('action') === 'parse') {
      if (searchParams.get('page') === chapter) return JSON.stringify(wiki(chapter, '<p>卷一正文</p>'));
      assert.equal(searchParams.get('pageid'), '7534');
      const root = wiki(title, '<p>版本目录</p>');
      root.parse.links = [{ ns: 0, exists: '', '*': chapter }];
      return JSON.stringify(root);
    }
    const name = searchParams.get('titles');
    assert.ok(['史记', '同名书（下册）'].includes(name));
    return JSON.stringify({ query: { pages: [{ ns: 0, title: name, pageid: name === '史记' ? 11062697 : 10, pageprops: { disambiguation: '' } }], search: [] } });
  } });
  assert.equal((await service.search({ keyword: '史记', source: 'wikisource' })).items[0].id, 'wikisource:11062697');
  assert.deepEqual((await service.reading('douban:1')).edition, { id: 'wikisource:11062697', title });
  assert.equal((await service.read('wikisource:11062697', { chapter: '史記' })).text, '卷一正文');
  assert.equal((await service.reading('douban:2')).edition, null);
});
test('公开正文剔除脚本和导航，保留段落；章节只允许当前作品目录中的条目', async () => {
  const source = wiki('三國演義', '<div id="headerContainer">导航</div><table class="ws-header"><tr><td>上一回 下一回</td></tr></table><script>恶意脚本</script><p>第一段</p><p>第二段</p>');
  const parsed = parseWikiPage(source);
  assert.equal(parsed.text, '第一段\n\n第二段'); assert.equal(parsed.chapters.length, 2);
  const requests = [];
  const service = createBookCatalog({ fetchText: async url => {
    const params = new URL(url).searchParams; requests.push(params);
    return JSON.stringify(params.has('page') ? wiki(params.get('page'), '<p>' + '🙂'.repeat(6001) + '</p>') : source);
  } });
  const first = await service.read('wikisource:7223', { chapter: '三國演義/第001回', page: '1' });
  const second = await service.read('wikisource:7223', { chapter: '三國演義/第001回', page: '2' });
  assert.equal(Array.from(first.text).length, 6000); assert.equal(second.text, '🙂'); assert.equal(first.totalPages, 2); assert.equal(requests.length, 2);
  assert.equal((await service.read('wikisource:7223')).chapter, '三國演義/第001回');
  assert.equal((await service.read('wikisource:7223', { chapter: '三國演義' })).chapter, '三國演義/第001回');
  assert.equal(first.chapters[0], '三國演義/第001回');
  await assert.rejects(service.read('wikisource:7223', { chapter: '其他作品/第一回' }), { status: 400 });
  await assert.rejects(service.read('douban:1'), { status: 404 });
  await assert.rejects(service.read('wikisource:7223', { page: '-1' }), { status: 400 });
  assert.equal(requests.length, 2, 'Unrelated chapters cannot trigger arbitrary upstream requests');
});

test('短篇集按目录顺序直开独立篇目，保留自序且拒绝目录外链接', async () => {
  const root = wiki('吶喊', '<div class="ws-summary"><a href="/wiki/a" title="狂人日記">狂人日記</a><a href="/wiki/b" title="孔乙己">孔乙己</a></div><p>自序</p><a href="/wiki/c" title="野草">野草</a>');
  root.parse.links = ['孔乙己', '狂人日記', '野草'].map(title => ({ ns: 0, exists: '', '*': title }));
  const service = createBookCatalog({ fetchText: async url => {
    const page = new URL(url).searchParams.get('page');
    return JSON.stringify(page ? wiki(page, '<p>短篇正文</p>') : root);
  } });
  const first = await service.read('wikisource:7931');
  assert.deepEqual(first.chapters, ['吶喊', '狂人日記', '孔乙己']);
  assert.equal(first.chapter, '狂人日記');
  assert.equal(first.text, '短篇正文');
  assert.match((await service.read('wikisource:7931', { chapter: '吶喊' })).text, /自序/);
  await assert.rejects(service.read('wikisource:7931', { chapter: '野草' }), { status: 400 });
});

test('水浒传旧书架目录位置可以续读到公开版本第一回', async () => {
  const title = '水滸傳 (120回本)', chapter = `${title}/第001回`;
  const service = createBookCatalog({ fetchText: async url => {
    const params = new URL(url).searchParams;
    if (params.get('page') === chapter) return JSON.stringify(wiki(chapter, '<p>話說大宋仁宗天子在位</p>'));
    assert.equal(params.get('pageid'), '101371');
    const root = wiki(title, '<p>目录</p>');
    root.parse.links = [{ ns: 0, exists: '', '*': chapter }];
    return JSON.stringify(root);
  } });
  const body = await service.read('wikisource:101364', { chapter: '水滸傳', page: '1' });
  assert.equal(body.chapter, chapter);
  assert.equal(body.text, '話說大宋仁宗天子在位');
});

test('阅读入口提供维基文库版本以及匹配书名、作者和作品号的正版入口', async () => {
  const service = createBookCatalog({ fetchText: async url => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'book.douban.com') {
      return pathname.includes('1007305') ? html.replace(/三体/g, '红楼梦').replace('刘慈欣', '曹雪芹') : html;
    }
    if (hostname === 'zh.wikisource.org') {
      const title = searchParams.get('titles');
      return JSON.stringify({ query: { pages: title === '红楼梦' ? [{ pageid: 7683, ns: 0, title: '紅樓夢' }] : [] } });
    }
    if (pathname.endsWith('.json') && pathname.startsWith('/works/')) return JSON.stringify({ title: 'Pride and Prejudice' });
    const q = searchParams.get('q');
    const sameTitle = { title: '三体', author_name: ['刘慈欣'], key: '/works/OL17267881W', ebook_access: 'borrowable', availability: {
      openlibrary_work: 'OL17267881W', openlibrary_edition: 'OL26951073M', is_previewable: true, is_restricted: true,
    } };
    const wrongAuthor = { ...sameTitle, key: '/works/OL10W', author_name: ['同名图书的作者'], availability: { openlibrary_work: 'OL10W', openlibrary_edition: 'OL11M', is_previewable: true } };
    const publicWork = { key: '/works/OL66554W', ebook_access: 'public', availability: {
      openlibrary_work: 'OL66554W', openlibrary_edition: 'OL50444320M', is_readable: true, is_restricted: false,
    } };
    const docs = q === 'title:"三体"' ? [wrongAuthor, sameTitle] : q === 'key:/works/OL66554W' ? [publicWork] : [];
    return JSON.stringify({ docs });
  } });
  assert.deepEqual((await service.reading('douban:1007305')).edition, { id: 'wikisource:7683', title: '紅樓夢' });
  const modern = await service.reading(item.id);
  assert.equal(modern.edition, null);
  assert.deepEqual(modern.external, { url: 'https://openlibrary.org/books/OL26951073M', label: '到 Open Library 试读或借阅' });
  assert.deepEqual((await service.reading('openlibrary:OL66554W')).external, { url: 'https://openlibrary.org/books/OL50444320M', label: '到 Open Library 阅读公开版' });
});
