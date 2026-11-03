const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateInput, splitText, translatedText, createTranslationService } = require('../services/translationService');
const input = { text: '你好，世界！', source: 'zh-CN', target: 'en' };
const response = text => ({ responseStatus: 200, responseData: { translatedText: text } });
test('翻译校验：必填、长度、语种、控制字符和额外字段', () => {
  assert.deepEqual(validateInput({ ...input, text: 'a\r\nb' }).text, 'a\nb');
  for (const value of [null, [], { ...input, text: '' }, { ...input, text: 'x'.repeat(1001) }, { ...input, text: '\0' }, { ...input, source: 'auto' }, { ...input, target: ['en'] }, { ...input, target: 'zh-CN' }, { ...input, userId: 3 }]) assert.throws(() => validateInput(value), { status: 400 });
});
test('分段保留换行及首尾空白、符合500字节、不会切开Emoji', () => {
  for (const text of ['你'.repeat(1000), '😀'.repeat(500), 'one two three '.repeat(70), '  中文一\n\n中文二  ', '\nHello\t world!\n']) {
    const parts = splitText(text);
    assert.equal(parts.map(part => part.text || part.literal).join(''), text);
    assert.ok(parts.filter(part => part.text).every(part => Buffer.byteLength(part.text) <= 500 && !/[\ud800-\udbff]$/.test(part.text)));
  }
  assert.throws(() => splitText(Array.from({ length: 13 }, () => 'a').join('\n')), /分批翻译/);
});
test('上游结果：解码常见实体但保留文字标签，拒绝配额/错误/空结果', () => {
  assert.equal(translatedText(response('&lt;script&gt;literal&lt;/script&gt; &quot;你好&quot; &#x1F600;')), '<script>literal</script> "你好" 😀');
  for (const data of [{}, response(''), { responseStatus: 403 }, { responseStatus: 429 }, { responseStatus: 200, quotaFinished: true }, { responseStatus: 403, responseDetails: 'DAILY LIMIT' }]) assert.throws(() => translatedText(data));
});
test('真实服务编排：分段有序合并、保留段落，每个分段只访问固定语言参数', async () => {
  const calls = [], service = createTranslationService({ request: async (text, source, target) => { calls.push({ text, source, target }); return response(text === '甲' ? 'First' : 'Second'); } });
  assert.equal((await service.translate(1, { ...input, text: '甲\n\n乙' })).text, 'First\n\nSecond');
  assert.deepEqual(calls, [{ text: '甲', source: 'zh-CN', target: 'en' }, { text: '乙', source: 'zh-CN', target: 'en' }]);
  const english = createTranslationService({ request: async () => response('word') });
  const joined = (await english.translate(2, { ...input, text: '中'.repeat(600) })).text;
  assert.equal(joined, 'word word word word');
});
test('并发、每分钟限流和不同账号隔离；停止/超时/上游失败不返回半段结果', async () => {
  let release, now = 0;
  const service = createTranslationService({ clock: () => now, request: () => new Promise(resolve => { release = () => resolve(response('done')); }) });
  const pending = service.translate(1, input);
  await assert.rejects(service.translate(1, input), { status: 409 }); release(); await pending;
  const fast = createTranslationService({ clock: () => now, request: async () => response('done') });
  for (let index = 0; index < 12; index++) await fast.translate(1, input);
  await assert.rejects(fast.translate(1, input), { status: 429 }); await fast.translate(2, input);
  now = 60000; await fast.translate(1, input);
  const abortingRequest = (text, source, target, signal) => new Promise((resolve, reject) => { if (signal.aborted) reject(new Error('aborted')); else signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); });
  const timed = createTranslationService({ request: abortingRequest, timeoutMs: 15 });
  await assert.rejects(timed.translate(1, input), { status: 504 });
  const controller = new AbortController(), cancellation = timed.translate(1, input, controller.signal); controller.abort(); await assert.rejects(cancellation, { status: 499 });
  const down = createTranslationService({ request: async () => { throw new Error('private-network-detail'); } });
  await assert.rejects(down.translate(1, input), error => error.status === 502 && !error.message.includes('private-network-detail'));
});
