const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../../noIdea_Front/node_modules/typescript');
const axios = require('../../noIdea_Front/node_modules/axios/dist/node/axios.cjs');
function load(name, client = {}) {
  const exports = {};
  const source = fs.readFileSync(path.resolve(__dirname, '../../noIdea_Front/src/' + name + '.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  new Function('exports', 'require', code)(exports, dependency => dependency === './apiClient' ? { default: client } : dependency === 'axios' ? axios : dependency === '@/utils/auth' ? { getToken: () => 'current-token' } : load(dependency.replace('@/', ''), client));
  return exports;
}
const { createSeriesPosterLoader } = load('api/seriesPoster');
const image = () => new Blob([Buffer.from([255, 216, 255])], { type: 'image/jpeg' });
const signal = () => new AbortController().signal;
const tick = () => new Promise(resolve => setImmediate(resolve));

test('海报客户端合并列表和详情请求，复用成功缓存，过期后重新获取', async () => {
  let calls = 0, now = 0;
  const blob = image();
  const loader = createSeriesPosterLoader(async () => { calls++; await tick(); return blob; }, () => now);
  assert.deepEqual(await Promise.all([loader.load('cover', signal()), loader.load('cover', signal())]), [blob, blob]);
  assert.equal(calls, 1);
  assert.equal(await loader.load('cover', signal()), blob); assert.equal(calls, 1);
  now = 3600001; await loader.load('cover', signal()); assert.equal(calls, 2);
});

test('海报失败短时复用，显式重试可立即恢复，失败过期后也可再请求', async () => {
  let calls = 0, now = 0, fail = true;
  const loader = createSeriesPosterLoader(async () => { calls++; if (fail) throw new Error('upstream'); return image(); }, () => now);
  await assert.rejects(loader.load('cover', signal()));
  await assert.rejects(loader.load('cover', signal())); assert.equal(calls, 1);
  now = 30001; await assert.rejects(loader.load('cover', signal())); assert.equal(calls, 2);
  fail = false; await loader.load('cover', signal(), true); assert.equal(calls, 3);
});

test('关闭详情只取消自己的读取，不中断仍在加载的列表海报', async () => {
  let release, upstreamSignal;
  const loader = createSeriesPosterLoader(async (_, current) => { upstreamSignal = current; return new Promise(resolve => { release = resolve; }); });
  const controller = new AbortController();
  const first = loader.load('cover', controller.signal), second = loader.load('cover', signal());
  const aborted = assert.rejects(first, { name: 'AbortError' });
  await tick(); controller.abort(); await aborted;
  assert.equal(upstreamSignal.aborted, false);
  const blob = image(); release(blob); assert.equal(await second, blob);
});

test('全部读取取消后新请求独立，旧请求的迟到结果不覆盖缓存', async () => {
  const releases = [], signals = [];
  const loader = createSeriesPosterLoader(async (_, current) => { signals.push(current); return new Promise(resolve => releases.push(resolve)); });
  const controller = new AbortController();
  const old = assert.rejects(loader.load('cover', controller.signal), { name: 'AbortError' });
  await tick(); controller.abort(); await old; assert.equal(signals[0].aborted, true);
  const fresh = loader.load('cover', signal()); await tick();
  const blob = image(); releases[1](blob); assert.equal(await fresh, blob);
  releases[0](image()); await tick(); assert.equal(await loader.load('cover', signal()), blob);
});

test('错误正文、空图片与过大图片不写入海报成功缓存', async () => {
  for (const blob of [new Blob(['<html>failed</html>'], { type: 'text/html' }), new Blob([], { type: 'image/jpeg' }), new Blob([new Uint8Array(1024 * 1024 + 1)], { type: 'image/png' })]) {
    const loader = createSeriesPosterLoader(async () => blob);
    await assert.rejects(loader.load('cover', signal()));
  }
});

test('海报成功缓存受总大小限制，可主动移除无法解码的图片', async () => {
  let calls = 0;
  const blob = new Blob([new Uint8Array(1024 * 1024)], { type: 'image/png' });
  const loader = createSeriesPosterLoader(async () => { calls++; return blob; });
  for (let index = 0; index < 17; index++) await loader.load(String(index), signal());
  await loader.load('0', signal()); assert.equal(calls, 18);
  loader.forget('0'); await loader.load('0', signal()); assert.equal(calls, 19);
});

test('海报失败由组件反馈，保留公共鉴权和响应拦截但不触发全局弹窗', async () => {
  const notices = []; let config;
  const client = axios.create({ adapter: async current => {
    config = current;
    throw new axios.AxiosError('poster unavailable', '', current, {}, { status: 502, data: new Blob([JSON.stringify({ message: '海报暂时无法读取' })], { type: 'application/json' }) });
  } });
  load('api/interceptors').configureRequestErrors(client, message => notices.push(message));
  await assert.rejects(load('api/seriesPoster', client).createSeriesPosterLoader().load('cover', signal()));
  assert.equal(config.errorNotice, false); assert.equal(config.responseType, 'blob');
  assert.deepEqual(notices, []);
});
