const https = require('node:https');
const { HttpsProxyAgent } = require('https-proxy-agent');
const LANGUAGES = [
  { code: 'zh-CN', name: '中文（简体）' }, { code: 'zh-TW', name: '中文（繁体）' },
  { code: 'en', name: '英语' }, { code: 'ja', name: '日语' }, { code: 'ko', name: '韩语' },
  { code: 'fr', name: '法语' }, { code: 'de', name: '德语' }, { code: 'es', name: '西班牙语' },
  { code: 'ru', name: '俄语' }, { code: 'pt', name: '葡萄牙语' }, { code: 'it', name: '意大利语' },
];
const fail = (message, status = 400) => Object.assign(new Error(message), { status, public: true });
function validateInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['text', 'source', 'target'].includes(key))) throw fail('翻译内容格式不正确');
  if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.text)) throw fail('请输入1–1000字的文本，不能含控制字符');
  if (![body.source, body.target].every(code => LANGUAGES.some(language => language.code === code))) throw fail('请选择支持的源语言和目标语言');
  if (body.source === body.target) throw fail('源语言和目标语言不能相同');
  return { text: body.text.replace(/\r\n?/g, '\n'), source: body.source, target: body.target };
}
// Preserve paragraph separators locally and respect the provider's 500-byte limit.
function splitText(text) {
  const parts = [], lines = text.split(/(\n+)/);
  let segments = 0;
  for (const line of lines) {
    if (!line.trim()) { parts.push({ literal: line }); continue; }
    const leading = /^\s*/.exec(line)[0], trailing = /\s*$/.exec(line)[0];
    if (leading) parts.push({ literal: leading });
    const chars = Array.from(line.trim());
    let start = 0;
    while (start < chars.length) {
      let end = start, bytes = 0, boundary = start;
      while (end < chars.length && bytes + Buffer.byteLength(chars[end]) <= 500) {
        bytes += Buffer.byteLength(chars[end]); end++;
        if (/[\s.!?。！？,，;；:：]/u.test(chars[end - 1])) boundary = end;
      }
      if (end < chars.length && boundary > start + (end - start) / 2) end = boundary;
      const value = chars.slice(start, end).join('');
      const suffix = /\s*$/.exec(value)[0];
      parts.push({ text: value.trim(), join: start > 0 }); segments++;
      if (suffix) parts.push({ literal: suffix });
      start = end;
    }
    if (trailing) parts.push({ literal: trailing });
  }
  if (segments > 12) throw fail('段落或分段过多，请分批翻译（单次最多12个文本片段）');
  return parts;
}
function fetchTranslation(text, source, target, signal) {
  const url = new URL('https://api.mymemory.translated.net/get');
  url.search = new URLSearchParams({ q: text, langpair: `${source}|${target}`, mt: '1' });
  const email = process.env.TRANSLATION_CONTACT_EMAIL;
  if (email) url.searchParams.set('de', email);
  const proxy = process.env.TRANSLATION_PROXY_URL;
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      signal, agent: proxy ? new HttpsProxyAgent(proxy) : false,
      headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'noIdea-Translation/1.0' },
    }, response => {
      response.on('error', reject);
      if (response.statusCode !== 200) { response.resume(); reject(fail(response.statusCode === 429 ? '翻译服务额度或频率受限，请稍后再试' : '翻译服务暂时不可用，请稍后重试', response.statusCode === 429 ? 429 : 502)); return; }
      const chunks = []; let bytes = 0;
      response.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 128 * 1024) { request.destroy(fail('翻译服务返回内容异常，请稍后重试', 502)); return; }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(fail('翻译服务返回内容异常，请稍后重试', 502)); }
      });
    });
    request.on('error', reject);
  });
}
function translatedText(data) {
  const details = typeof data?.responseDetails === 'string' ? data.responseDetails : '';
  if (data?.quotaFinished || Number(data?.responseStatus) === 429 || /quota|limit|too many/i.test(details)) throw fail('翻译服务免费额度已用尽或请求过于频繁，请稍后再试', 429);
  if (Number(data?.responseStatus) !== 200) throw fail('翻译服务未能完成请求，请检查所选语言或稍后重试', 502);
  const value = data?.responseData?.translatedText;
  if (typeof value !== 'string' || !value.trim() || value.length > 12000) throw fail('翻译服务返回内容异常，请稍后重试', 502);
  // Decode common provider entities, retaining literal markup as plain text.
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, name) => {
    if (name[0] !== '#') return entities[name.toLowerCase()];
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
  }).trim();
}
function createTranslationService({ request = fetchTranslation, clock = Date.now, timeoutMs = 25000 } = {}) {
  const active = new Set(), rates = new Map();
  async function translate(userId, body, signal) {
    const input = validateInput(body), parts = splitText(input.text);
    const now = clock();
    for (const [id, rate] of rates) if (now - rate.start >= 60000) rates.delete(id);
    if (active.has(userId)) throw fail('上一条翻译还在处理中，请稍候或先停止', 409);
    if (active.size >= 4 || (rates.get(userId)?.count || 0) >= 12 || (!rates.has(userId) && rates.size >= 2048)) throw fail('翻译请求过于频繁，请稍后再试', 429);
    const rate = rates.get(userId) || { start: now, count: 0 }; rate.count++; rates.set(userId, rate);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, timeoutMs);
    active.add(userId);
    try {
      const results = new Array(parts.length); let next = 0;
      async function worker() {
        while (next < parts.length) {
          const index = next++, part = parts[index];
          controller.signal.throwIfAborted();
          results[index] = part.text ? translatedText(await request(part.text, input.source, input.target, controller.signal)) : part.literal;
        }
      }
      await Promise.all([worker(), worker()]);
      let output = '';
      for (let index = 0; index < parts.length; index++) {
        if (parts[index].join && !/[\s]$/.test(output) && !['zh-CN', 'zh-TW', 'ja'].includes(input.target)) output += ' ';
        output += results[index];
      }
      if (output.length > 24000) throw fail('译文过长，请缩短原文后重试', 502);
      return { text: output, source: input.source, target: input.target, provider: 'MyMemory' };
    } catch (error) {
      if (error.public) throw error;
      if (controller.signal.aborted) throw fail(signal?.aborted ? '翻译已停止' : '翻译超时，请稍后重试或缩短原文', signal?.aborted ? 499 : 504);
      throw fail('暂时无法连接翻译服务，请稍后重试', 502);
    } finally {
      clearTimeout(timer); controller.abort(); signal?.removeEventListener('abort', abort); active.delete(userId);
    }
  }
  return { translate };
}
module.exports = { LANGUAGES, validateInput, splitText, translatedText, createTranslationService, fetchTranslation, ...createTranslationService() };
