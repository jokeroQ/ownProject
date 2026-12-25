const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { normalize } = require('../services/bookCatalogService');

// Print a text page and a raster-only page in memory, with distinct centre colours.
async function makePdf(page) {
  const source = await page.context().browser().newPage();
  try {
    await source.setContent(`<style>
      @page { size: 360px 480px; margin: 0 }
      body { margin: 0; print-color-adjust: exact }
      section { width: 360px; height: 480px; background: #185fc8; color: white; break-after: page }
      h1 { margin: 0; padding: 30px; font: 24px sans-serif }
      canvas { display: block }
    </style><section><h1>第一章 · Text page</h1></section><canvas width="360" height="480"></canvas>`);
    await source.locator('canvas').evaluate(node => {
      const ctx = node.getContext('2d');
      ctx.fillStyle = '#138951'; ctx.fillRect(0, 0, node.width, node.height);
      ctx.fillStyle = 'white'; ctx.font = '24px sans-serif'; ctx.fillText('第二章 · Image page', 30, 55);
    });
    return { name: 'local-reader-check.pdf', mimeType: 'application/pdf', buffer: await source.pdf({ preferCSSPageSize: true, printBackground: true }) };
  } finally { await source.close(); }
}

async function dropFile(target, file, editable = true) {
  const accepted = await target.evaluate((node, { name, mimeType, base64 }) => {
    const dataTransfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    dataTransfer.items.add(new File([bytes], name, { type: mimeType }));
    const send = type => node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    send('dragenter');
    const canDrop = !send('dragover');
    send('drop');
    return canDrop;
  }, { name: file.name, mimeType: file.mimeType, base64: file.buffer.toString('base64') });
  if (editable) assert.ok(accepted, '拖拽目标必须阻止 dragover 的默认行为，浏览器才能接受文件');
}

async function checkPdfPage(dialog, number) {
  const canvas = dialog.locator(`canvas[aria-label="PDF 第 ${number} 页"]`);
  await canvas.waitFor();
  await dialog.getByText(`第 ${number} / 2 页`, { exact: true }).waitFor();
  const [r, g, b] = await canvas.evaluate(node => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(node, Math.floor(node.width / 2), Math.floor(node.height / 2), 1, 1, 0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  });
  assert.ok(number === 1 ? b > r + 80 && b > g + 50 : g > r + 60 && g > b + 30, `PDF 第 ${number} 页中心像素异常 ${r},${g},${b}`);
}

module.exports = async ({ page, api, artifacts }) => {
  artifacts ||= fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'books-browser-'));
  await require('../migrations/books')();
  fs.mkdirSync(artifacts, { recursive: true });
  const origin = new URL(page.url()).origin, errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const owner = await page.evaluate(() => JSON.parse(localStorage.getItem('user')));
  const request = async (method, route, body, auth = token) => {
    const response = await fetch(api + route, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.ok(response.ok, route); return response.json();
  };
  const novel = normalize({ id: 'douban:2567698', title: '三体', authors: ['刘慈欣'], year: 2008, score: 8.9, summary: '科幻小说，跨越星际的故事。' });
  const classic = normalize({ id: 'wikisource:7223', title: '三國演義', authors: ['罗贯中'], summary: '公开正文，分章节阅读。' });
  const classicEntry = normalize({ id: 'douban:1071241', title: '三国演义', authors: ['罗贯中'] });
  const foreign = normalize({ id: 'openlibrary:OL1W', title: 'A very long book title '.repeat(5), authors: ['Author'], score: 4.2 });
  let failSearch = false, failSave = false, writes = 0, editionLookups = 0;
  let waitForSource;
  page.on('request', request => { if (request.method() === 'PATCH' && request.url().includes('/series/books/library/')) writes++; });
  await page.route(url => url.pathname.startsWith('/api/series/books'), async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { status, data } : { status, message: data }) });
    if (url.pathname.includes('/library')) {
      if (failSave && method === 'PATCH') return reply('测试书架保存失败', 500);
      return route.fallback();
    }
    if (method !== 'GET') return route.fallback();
    if (/\/reading$/.test(url.pathname)) {
      const id = decodeURIComponent(url.pathname.split('/').at(-2));
      if (id === classicEntry.id) {
        editionLookups++;
        return reply({ edition: { id: classic.id, title: classic.title }, external: null, lookupFailed: false });
      }
      const external = id === novel.id ? { url: 'https://openlibrary.org/books/OL26951073M', label: '到 Open Library 试读或借阅' } : null;
      return reply({ edition: null, external, lookupFailed: false });
    }
    if (/\/content$/.test(url.pathname)) {
      const chapters = [classic.title + '/第001回', classic.title + '/第002回'];
      const chapter = url.searchParams.get('chapter') || chapters[0], current = Math.min(2, Number(url.searchParams.get('page') || 1));
      return reply({ title: classic.title, chapter, page: current, totalPages: 2, chapters, text: (current === 1 ? '<script>window.__bookPwned = true</script>\n' : '续页正文\n') + '话说天下大势，分久必合，合久必分。\n'.repeat(200), url: classic.url, attribution: '测试公开正文来源与署名' });
    }
    if (/\/books\/?$/.test(url.pathname)) {
      if (failSearch) return reply('测试图书来源失败', 503);
      const keyword = url.searchParams.get('keyword') || '', pageNumber = Number(url.searchParams.get('page') || 1);
      if (keyword === '滚动验证') {
        const source = url.searchParams.get('source');
        if (source === 'wikisource') await waitForSource;
        const items = Array.from({ length: 24 }, (_, i) => normalize({ id: `${source}:${i + 500}`, title: `公开书目 ${i + 1}` }));
        return reply({ items, page: 1, hasMore: false, unavailable: false, sources: [{ source, label: source, state: 'ok' }] });
      }
      const items = pageNumber === 1 ? [novel, classic, foreign, classicEntry].filter(book => !keyword || book.title.includes(keyword)) : [normalize({ id: 'douban:2', title: '第二页图书' })];
      return reply({ items, page: pageNumber, hasMore: pageNumber === 1, unavailable: false, sources: [{ source: 'douban', label: '豆瓣读书', state: 'ok' }] });
    }
    const id = decodeURIComponent(url.pathname.split('/').pop());
    return reply([novel, classic, foreign, classicEntry].find(book => book.id === id) || novel);
  });
  const ready = () => page.locator('.book-results[aria-busy="false"] [data-book-id]').first().waitFor();
  const card = book => page.locator(`[data-book-id="${book.id}"]`);
  const saved = () => page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/series/books/library/') && response.status() === 200);
  const state = async id => (await request('GET', '/series/books/library/status')).data.entries.find(entry => entry.id === id);
  const selectStatus = async (book, name) => { await card(book).locator('.el-select__wrapper').click(); const pending = saved(); await page.getByRole('option', { name, exact: true }).click(); await pending; };
  const screenshot = async name => { await page.waitForFunction(() => !document.querySelector('.dialog-fade-enter-active')); await page.screenshot({ path: path.join(artifacts, name + '.png'), fullPage: true }); };
  // A TXT saved before PDF support had no format field and a separate page record.
  await page.evaluate(({ userId, bookId }) => new Promise((resolve, reject) => {
    const db = indexedDB.open('noidea-books-' + userId, 1);
    db.onupgradeneeded = () => {
      db.result.createObjectStore('texts').put({ name: 'legacy.txt', pages: ['旧版第一页', '旧版续读位置'] }, bookId);
      db.result.createObjectStore('positions').put(2, bookId);
    };
    db.onerror = () => reject(db.error);
    db.onsuccess = () => { db.result.close(); resolve(); };
  }), { userId: owner.id, bookId: foreign.id });
  await page.goto(origin + '/series?view=books&fromCategory=88'); await ready();
  assert.equal(await page.locator('[data-book-id]').first().getAttribute('data-book-id'), classic.id);
  await card(foreign).getByText('继续阅读 TXT', { exact: true }).waitFor();
  await dropFile(card(foreign), { name: 'other.txt', mimeType: 'text/plain', buffer: Buffer.from('不得覆盖原书') });
  await page.getByText('本书已有本机文件，请先在阅读窗口中移除。').waitFor();
  await card(foreign).getByText('继续阅读 TXT', { exact: true }).click();
  const legacyReader = page.getByRole('dialog', { name: foreign.title.trim(), exact: true });
  await legacyReader.getByText('旧版续读位置').waitFor();
  await legacyReader.getByRole('button', { name: '移除本机 TXT' }).click();
  await page.getByRole('dialog', { name: '移除本机 TXT', exact: true }).getByRole('button', { name: '移除', exact: true }).click();
  await legacyReader.getByText('这本书暂无公开正文').waitFor();
  await legacyReader.getByRole('button', { name: '关闭', exact: true }).click();
  await legacyReader.waitFor({ state: 'hidden' });
  console.log('PASS: 旧版本 TXT 和原有页码在本机数据库升级后可正常打开');
  await dropFile(card(classic), { name: 'not-a-book.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid') });
  const invalidReader = page.getByRole('dialog', { name: classic.title, exact: true });
  await invalidReader.getByText('请选择有效的 PDF 文件。').waitFor();
  await invalidReader.getByRole('button', { name: '关闭', exact: true }).click();
  await invalidReader.waitFor({ state: 'hidden' });
  assert.equal(await state(classic.id), undefined, '导入失败不得自动打开在线版本并写入进度');
  assert.ok(await page.getByRole('button', { name: '图书检索', exact: true }).getAttribute('aria-pressed') === 'true');
  assert.equal(await page.locator('.series-search').count(), 0);
  await card(novel).getByRole('button', { name: '加入书架 三体', exact: true }).click();
  await card(novel).getByRole('button', { name: '移出书架 三体', exact: true }).waitFor();
  assert.equal((await state(novel.id)).readStatus, 'want');
  await selectStatus(novel, '已读'); assert.equal((await state(novel.id)).readStatus, 'read');
  await page.reload(); await card(novel).getByRole('button', { name: '移出书架 三体', exact: true }).waitFor();
  await card(novel).getByRole('button', { name: '查看图书 三体', exact: true }).click();
  const detail = page.getByRole('dialog', { name: '图书详情', exact: true });
  await detail.getByText('豆瓣读书 8.9 / 10').waitFor();
  assert.equal(await detail.getByRole('button', { name: '在线阅读', exact: true }).count(), 0);
  assert.equal(await detail.getByRole('link', { name: '来源页', exact: true }).getAttribute('href'), novel.url);
  const beforeExternal = writes;
  await detail.getByRole('button', { name: /查找版本.*导入/ }).click();
  const novelReader = page.getByRole('dialog', { name: novel.title, exact: true });
  const trial = novelReader.getByRole('link', { name: '到 Open Library 试读或借阅', exact: true });
  assert.equal(await trial.getAttribute('href'), 'https://openlibrary.org/books/OL26951073M');
  assert.equal(await detail.isVisible(), false);
  assert.equal(writes, beforeExternal);
  await novelReader.getByRole('button', { name: '关闭', exact: true }).click(); await novelReader.waitFor({ state: 'hidden' });
  console.log('PASS: 图书详情切换阅读窗口、正版试读或借阅入口、书架状态及来源评分');
  await page.getByRole('button', { name: /^我的书架/ }).click(); await ready();
  await page.getByRole('button', { name: /^已读 1$/ }).click(); await ready();
  await page.getByRole('button', { name: /^在读 0$/ }).click(); await page.getByText('书架中暂无符合条件的图书', { exact: true }).waitFor();
  await page.getByRole('button', { name: '发现图书', exact: true }).click(); await ready();
  const reader = page.getByRole('dialog', { name: classic.title, exact: true });
  let pending = saved(); await card(classic).getByRole('button', { name: '阅读 三國演義', exact: true }).click(); await pending;
  await reader.getByRole('article', { name: '图书正文' }).waitFor();
  assert.equal(await page.evaluate(() => window.__bookPwned), undefined);
  assert.equal((await state(classic.id)).readStatus, 'reading');
  const metrics = await reader.getByRole('article', { name: '图书正文' }).evaluate(node => ({ scroll: node.scrollHeight, height: node.clientHeight }));
  assert.ok(metrics.scroll > metrics.height);
  await reader.getByRole('combobox', { name: '阅读章节' }).click(); pending = saved();
  await page.getByRole('option', { name: '三國演義/第002回', exact: true }).click(); await pending;
  pending = saved(); await reader.getByRole('button', { name: '阅读下一页', exact: true }).click(); await pending;
  assert.deepEqual((await state(classic.id)).progress, { chapter: '三國演義/第002回', page: 2 });
  await reader.getByRole('button', { name: '关闭', exact: true }).last().click(); await reader.waitFor({ state: 'hidden' });
  await page.reload(); await ready(); pending = saved(); await card(classic).getByRole('button', { name: '阅读 三國演義', exact: true }).click(); await pending;
  await reader.getByText('第 2 / 2 页', { exact: true }).waitFor();
  await reader.getByRole('button', { name: '关闭', exact: true }).last().click(); await reader.waitFor({ state: 'hidden' });
  await selectStatus(classic, '已读'); pending = saved(); await card(classic).getByRole('button', { name: '阅读 三國演義', exact: true }).click(); await pending;
  assert.equal((await state(classic.id)).readStatus, 'read');
  await reader.getByRole('button', { name: '关闭', exact: true }).last().click(); await reader.waitFor({ state: 'hidden' });
  console.log('PASS: 站内正文按文本展示、内部滚动、章节与分页、自动在读、刷新续读、已读状态保留');
  failSave = true; const before = writes;
  await card(foreign).getByRole('button', { name: '加入书架 ' + foreign.title, exact: true }).click();
  const failure = page.getByRole('dialog', { name: '请求失败', exact: true });
  await failure.getByText('测试书架保存失败', { exact: true }).waitFor();
  await failure.getByRole('button', { name: '知道了', exact: true }).click(); await failure.waitFor({ state: 'hidden' });
  assert.equal(writes - before, 1); assert.equal(await state(foreign.id), undefined); failSave = false;
  await card(classic).getByRole('button', { name: '移出书架 三國演義', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '移出书架', exact: true });
  await confirm.getByRole('button', { name: '取消', exact: true }).click(); await confirm.waitFor({ state: 'hidden' }); assert.ok((await state(classic.id)).progress);
  await card(classic).getByRole('button', { name: '移出书架 三國演義', exact: true }).click();
  await confirm.getByRole('button', { name: '移出', exact: true }).click(); await confirm.waitFor({ state: 'hidden' });
  await card(classic).getByRole('button', { name: '加入书架 三國演義', exact: true }).waitFor(); assert.equal(await state(classic.id), undefined);
  failSearch = true; await page.getByRole('button', { name: '重新加载图书', exact: true }).click();
  await failure.getByText('测试图书来源失败', { exact: true }).waitFor(); await failure.getByRole('button', { name: '知道了', exact: true }).click(); await failure.waitFor({ state: 'hidden' });
  failSearch = false; await page.getByRole('button', { name: '重新加载图书', exact: true }).click(); await ready();
  console.log('PASS: 保存失败不伪造成功、不自动重试；移出确认/取消和阅读进度清理；查询失败可恢复');
  const linkedReader = page.getByRole('dialog', { name: classicEntry.title, exact: true });
  const linkedButton = () => card(classicEntry).getByRole('button', { name: `阅读 ${classicEntry.title}`, exact: true });
  pending = saved(); await linkedButton().click(); await pending;
  await linkedReader.getByRole('article', { name: '图书正文' }).waitFor();
  const linkedProgress = { chapter: '三國演義/第001回', page: 1, editionId: classic.id };
  assert.deepEqual((await state(classicEntry.id)).progress, linkedProgress);
  assert.equal(await state(classic.id), undefined);
  await linkedReader.getByRole('button', { name: '关闭', exact: true }).click(); await linkedReader.waitFor({ state: 'hidden' });
  await page.reload(); await ready(); await linkedButton().click();
  await linkedReader.getByRole('article', { name: '图书正文' }).waitFor();
  assert.equal(editionLookups, 1, '续读应使用已保存的版本，避免重新依赖外站查找');
  await linkedReader.getByRole('button', { name: '关闭', exact: true }).click(); await linkedReader.waitFor({ state: 'hidden' });
  console.log('PASS: 豆瓣条目打开公开版正文，进度保存在原条目并可直接刷新续读');
  const keywordInput = page.getByRole('textbox', { name: '图书关键词' });
  const searchButton = page.locator('.book-search').getByRole('button', { name: '检索', exact: true });
  await keywordInput.fill('三体');
  await searchButton.click();
  await ready();
  assert.equal(await page.locator('[data-book-id]').count(), 1);
  await page.getByRole('button', { name: '我的书架 2', exact: true }).click();
  await ready();
  assert.equal(await keywordInput.inputValue(), '', '进入书架不应沿用发现页关键词');
  assert.equal(new URL(page.url()).searchParams.has('bookKeyword'), false);
  await keywordInput.fill('刘慈欣');
  await keywordInput.press('Enter');
  await page.getByText('共 1 本 · 第 1 页', { exact: true }).waitFor();
  await card(novel).waitFor();
  await page.getByRole('button', { name: '在读 1', exact: true }).click();
  await ready();
  assert.equal(await keywordInput.inputValue(), '', '点击阅读状态应显示该状态下的所有图书');
  await card(classicEntry).waitFor();
  assert.equal(await page.locator('[data-book-id]').count(), 1);
  assert.equal(new URL(page.url()).searchParams.get('bookList'), 'reading');
  assert.equal(new URL(page.url()).searchParams.has('bookKeyword'), false);
  await keywordInput.fill('不存在的书名');
  await keywordInput.press('Enter');
  await page.getByRole('button', { name: '清空书架搜索', exact: true }).click();
  await ready(); await card(classicEntry).waitFor();
  await page.getByRole('button', { name: '发现图书', exact: true }).click();
  await ready();
  assert.equal(await keywordInput.inputValue(), '三体');
  await card(novel).waitFor();
  console.log('PASS: 发现检索与书架关键词隔离，书架支持作者搜索，点击在读展示该状态的完整列表');
  await keywordInput.fill('');
  await keywordInput.press('Enter');
  await ready();
  const textReader = page.getByRole('dialog', { name: foreign.title.trim(), exact: true });
  const openText = () => card(foreign).getByRole('button', { name: /^阅读 / }).click();
  const closeText = async () => {
    await textReader.getByRole('button', { name: '关闭', exact: true }).click();
    await textReader.waitFor({ state: 'hidden' });
  };
  await openText();
  const input = textReader.locator('input[type=file]');
  const dropZone = textReader.locator('.book-reader__drop');
  await textReader.getByText('这本书暂无公开正文').waitFor();
  assert.match(await input.getAttribute('accept'), /\.pdf|application\/pdf/i);
  assert.match(await input.getAttribute('accept'), /\.txt|text\/plain/i);
  await input.setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.from('  ') });
  await textReader.getByText('文件中没有可阅读的文字。').waitFor();
  await dropFile(dropZone, { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nbroken') });
  await textReader.getByRole('alert').filter({ hasText: /PDF/ }).waitFor();
  await screenshot('local-pdf-invalid');
  assert.equal(await textReader.locator('canvas').count(), 0);
  assert.equal(await state(foreign.id), undefined);
  const pdf = await makePdf(page);
  const file = { name: 'local-reader-check.txt', mimeType: 'text/plain', buffer: Buffer.from('<script>window.__bookPwned=true</script>\r\n' + '本机正文'.repeat(1500) + '本地续读标记') };
  const leaked = [];
  page.on('request', req => {
    const data = req.postDataBuffer();
    if (data && ['本地续读标记', file.name, pdf.name, '%PDF-', 'JVBERi0'].some(marker => data.includes(marker))) leaked.push(req.url());
  });
  pending = saved();
  const picker = page.waitForEvent('filechooser');
  await textReader.getByRole('button', { name: '选择文件' }).click();
  await (await picker).setFiles(file);
  await pending;
  const body = textReader.getByRole('article', { name: '图书正文' });
  await body.getByText(/本机正文/).waitFor();
  assert.equal(await page.evaluate(() => window.__bookPwned), undefined);
  assert.equal((await state(foreign.id)).readStatus, 'reading');
  assert.equal((await state(foreign.id)).progress, null);
  await textReader.getByRole('button', { name: '阅读下一页' }).click();
  await body.getByText(/本地续读标记/).waitFor();
  await closeText();
  await page.reload(); await ready();
  await card(foreign).getByText('继续阅读 TXT', { exact: true }).waitFor();
  await page.getByRole('button', { name: /^我的书架/ }).click(); await ready();
  await page.getByRole('button', { name: '在读 2', exact: true }).click(); await ready();
  await openText();
  await body.getByText(/本地续读标记/).waitFor();
  await textReader.getByText('第 2 / 2 页').waitFor();
  await textReader.getByRole('button', { name: '阅读上一页' }).click();
  await screenshot('local-txt-reader');
  await page.setViewportSize({ width: 320, height: 568 });
  await textReader.getByRole('button', { name: '阅读下一页' }).click({ trial: true });
  await screenshot('local-txt-reader-320');
  await page.setViewportSize({ width: 1280, height: 900 });
  await textReader.getByRole('button', { name: '移除本机 TXT' }).click();
  await page.getByRole('dialog', { name: '移除本机 TXT', exact: true }).getByRole('button', { name: '移除', exact: true }).click();
  await textReader.getByText('这本书暂无公开正文').waitFor();
  assert.equal((await state(foreign.id)).readStatus, 'reading');
  await closeText();
  await dropFile(card(foreign), pdf);
  await checkPdfPage(textReader, 1);
  const pdfWidth = await textReader.locator('canvas').evaluate(node => node.clientWidth);
  await textReader.getByRole('button', { name: '放大', exact: true }).click();
  await page.waitForFunction(width => document.querySelector('canvas[aria-label="PDF 第 1 页"]')?.clientWidth > width, pdfWidth);
  await textReader.getByRole('button', { name: '适应宽度', exact: true }).click();
  await page.waitForFunction(width => document.querySelector('canvas[aria-label="PDF 第 1 页"]')?.clientWidth === width, pdfWidth);
  await textReader.getByRole('button', { name: '阅读下一页' }).click();
  await checkPdfPage(textReader, 2);
  await screenshot('local-pdf-image-page');
  await closeText();
  await page.reload(); await ready();
  await card(foreign).getByText('继续阅读 PDF', { exact: true }).waitFor();
  await openText();
  await checkPdfPage(textReader, 2);
  await textReader.getByRole('button', { name: '阅读上一页' }).click();
  await checkPdfPage(textReader, 1);
  await textReader.getByRole('button', { name: '移除本机 PDF' }).click();
  await page.getByRole('dialog', { name: '移除本机 PDF', exact: true }).getByRole('button', { name: '移除', exact: true }).click();
  await textReader.getByText('这本书暂无公开正文').waitFor();
  assert.equal((await state(foreign.id)).readStatus, 'reading');
  assert.equal((await state(foreign.id)).progress, null);
  await dropFile(dropZone, { name: 'GBK.txt', mimeType: 'text/plain', buffer: Buffer.from([0xd6,0xd0,0xce,0xc4]) });
  await body.getByText('中文', { exact: true }).waitFor();
  await closeText();
  await page.getByRole('button', { name: '发现图书', exact: true }).click(); await ready();
  const openNovel = () => card(novel).getByRole('button', { name: '阅读 三体', exact: true }).click();
  const closeNovel = async () => {
    await novelReader.getByRole('button', { name: '关闭', exact: true }).click();
    await novelReader.waitFor({ state: 'hidden' });
  };
  await openNovel();
  await novelReader.locator('input[type=file]').setInputFiles(pdf);
  await checkPdfPage(novelReader, 1);
  await closeNovel();
  assert.equal((await state(novel.id)).readStatus, 'read');
  assert.deepEqual(leaked, []);
  console.log('PASS: 书卡拖入 PDF、选择 PDF、拒绝无效文件、文字和图片页渲染、刷新续读、移除保留书架、保留已读、阅读器拖入 TXT');
  console.log('PASS: 本机 TXT 导入与空文件校验、UTF-8 和 GBK、纯文本分页、在读续读、移除文件保留书架、正文与文件名不上传');
  const { UserBook } = require('../models');
  await UserBook.destroy({ where: { user_id: owner.id } });
  await UserBook.bulkCreate(Array.from({ length: 25 }, (_, index) => ({ user_id: owner.id, book_id: `douban:${5000 + index}`, item: normalize({ id: `douban:${5000 + index}`, title: '书架分页' + index }), read_status: 'want' })));
  await page.goto(origin + '/series?view=books&bookView=shelf&fromCategory=88'); await ready();
  assert.equal(await page.locator('[data-book-id]').count(), 24);
  await page.getByRole('button', { name: '图书下一页', exact: true }).click(); await page.getByText('共 25 本 · 第 2 页', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-book-id]').count(), 1);
  await page.locator('[data-book-id]').getByRole('button', { name: /^移出书架/ }).click(); await confirm.getByRole('button', { name: '移出', exact: true }).click();
  await page.getByText('共 24 本 · 第 1 页', { exact: true }).waitFor();
  console.log('PASS: 书架后端分页、移除末页最后一项回退到有效页');
  const settings = (await request('GET', '/theme')).data;
  for (const mode of ['light', 'dark']) {
    await request('PUT', '/theme', { ...settings, mode });
    for (const [width, height] of [[320, 568], [390, 844], [1280, 900], [844, 390]]) {
      await page.setViewportSize({ width, height }); await page.goto(origin + '/series?view=books&fromCategory=88'); await ready();
      await page.waitForFunction(value => document.documentElement.dataset.theme === value, mode);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await screenshot(`books-${mode}-${width}`);
      pending = saved(); await card(classic).getByRole('button', { name: '阅读 三國演義', exact: true }).click(); await pending;
      await reader.getByRole('article', { name: '图书正文' }).waitFor();
      await reader.getByRole('button', { name: '关闭', exact: true }).last().click({ trial: true });
      await reader.getByRole('button', { name: '阅读下一页', exact: true }).click({ trial: true });
      await screenshot(`reader-${mode}-${width}`);
      const box = await reader.boundingBox(); assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1);
      await reader.getByRole('button', { name: '关闭', exact: true }).last().click(); await reader.waitFor({ state: 'hidden' });
      await openNovel();
      await checkPdfPage(novelReader, 1);
      await novelReader.getByRole('button', { name: '阅读下一页' }).click({ trial: true });
      await screenshot(`reader-pdf-${mode}-${width}`);
      const pdfBox = await novelReader.boundingBox();
      assert.ok(pdfBox.x >= -1 && pdfBox.y >= -1 && pdfBox.x + pdfBox.width <= width + 1 && pdfBox.y + pdfBox.height <= height + 1);
      await closeNovel();
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  let releaseSource;
  waitForSource = new Promise(resolve => { releaseSource = resolve; });
  await page.goto(origin + '/series?view=books&bookSource=douban&bookKeyword=' + encodeURIComponent('滚动验证'));
  await ready();
  const seriesPage = page.locator('.series-page');
  await seriesPage.evaluate(node => { node.scrollTop = 135; });
  await page.locator('.book-source-filter .el-select').click();
  const readScrollTop = () => seriesPage.evaluate(node => node.scrollTop);
  const initialScroll = await readScrollTop();
  assert.ok(initialScroll > 100);
  try {
    await page.getByRole('option', { name: '维基文库 · 公开正文', exact: true }).click();
    await page.locator('.book-results[aria-busy="true"]').waitFor();
    assert.equal(await readScrollTop(), initialScroll);
    assert.equal(await page.locator('[data-book-id="douban:500"]').count(), 1);
    releaseSource();
    await page.locator('[data-book-id="wikisource:500"]').waitFor();
    assert.equal(await readScrollTop(), initialScroll);
    assert.equal(await page.locator('[data-book-id="douban:500"]').count(), 0);
  } finally { releaseSource(); }
  console.log(`PASS: 切换来源请求挂起期间及替换后，手机页滚动位置保持 ${initialScroll}px`);
  const bobId = (await request('POST', '/users/login', { username: 'browser-bob', password: 'browser-password' })).user.id;
  await request('PUT', `/admin/users/${bobId}/permissions`, { permissions: { series: { view: true, edit: false } } });
  const bob = await request('POST', '/users/login', { username: 'browser-bob', password: 'browser-password' });
  await page.evaluate(login => { localStorage.setItem('token', login.token); localStorage.setItem('user', JSON.stringify(login.user)); }, bob);
  await page.goto(origin + '/series?view=books'); await ready();
  const readOnlyWrites = writes;
  assert.equal(await card(novel).getByText('继续阅读 PDF').count(), 0);
  await dropFile(card(foreign), pdf, false);
  await openText();
  await textReader.getByText('这本书暂无公开正文').waitFor();
  assert.equal(await input.count(), 0);
  assert.equal(await body.count(), 0);
  assert.equal(await textReader.locator('canvas').count(), 0);
  await closeText();
  await card(classic).getByRole('button', { name: '阅读 三國演義', exact: true }).click();
  await reader.getByText('只读模式：可阅读，进度不写入书架。', { exact: true }).waitFor();
  await reader.getByRole('button', { name: '关闭', exact: true }).last().click(); await reader.waitFor({ state: 'hidden' });
  assert.equal(writes, readOnlyWrites); assert.equal((await request('GET', '/series/books/library', undefined, bob.token)).data.total, 0);
  assert.equal(await card(classic).getByRole('button', { name: '加入书架 三國演義', exact: true }).getAttribute('aria-disabled'), 'true');
  assert.deepEqual(errors, []);
  console.log('PASS: 桌面/手机/横屏深浅色、正文弹窗边界、账号隔离、只读可阅读且不写进度、无页面错误');
  fs.writeFileSync(path.join(artifacts, 'result.json'), JSON.stringify({ passed: true, pageErrors: errors, writes }, null, 2));
};
