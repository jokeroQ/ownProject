const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../../noIdea_Front/node_modules/typescript');
const axios = require('../../noIdea_Front/node_modules/axios/dist/node/axios.cjs');
const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const exports = {};
  const source = fs.readFileSync(path.resolve(__dirname, '../../noIdea_Front/src/' + name + '.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  new Function('exports', 'require', code)(exports, name => name === 'axios' ? axios : name === '@/utils/auth' ? { getToken: () => 'current-token' } : load(name.replace('@/', '')));
  cache.set(name, exports); return exports;
}
const policy = load('utils/requestFailure');
const { configureRequestErrors } = load('api/interceptors');
function client(body, status = 200, code) {
  const notices = [];
  const instance = axios.create({ adapter: async config => {
    const response = { config, data: body, status, statusText: '', headers: {} };
    if (status >= 400 || code) throw new axios.AxiosError('internal adapter message', code, config, {}, code ? undefined : response);
    return response;
  } });
  configureRequestErrors(instance, message => notices.push(message));
  return { instance, notices };
}
test('统一拦截：成功 JSON 和下载保持原数据，不产生提示', async () => {
  for (const body of [{ status: 200, data: { id: 1 } }, new Blob(['spreadsheet'])]) {
    const { instance, notices } = client(body);
    assert.equal((await instance.get('/ok')).data, body); assert.deepEqual(notices, []);
  }
});
test('统一拦截：HTTP 错误保持拒绝，规范化提示并标记，业务失败也拒绝', async () => {
  for (const [body, status] of [[{ message: '保存失败' }, 500], [{ status: 409, message: '记录冲突' }, 200], [{ success: false, message: '操作失败' }, 200]]) {
    const { instance, notices } = client(body, status);
    await assert.rejects(instance.post('/save', {}), error => policy.isRequestErrorHandled(error) && policy.requestErrorMessage(error) === body.message);
    assert.deepEqual(notices, [body.message]);
  }
});
test('统一拦截：无正文、HTML、非法 message 均使用状态提示', async () => {
  for (const [status, expected] of [[403, '没有执行此操作的权限。'], [404, '请求的内容不存在或已被删除。'], [429, '请求过于频繁，请稍后重试。'], [502, '服务暂时不可用，请稍后重试。']]) {
    const { instance, notices } = client('<html>Bad gateway</html>', status);
    await assert.rejects(instance.get('/failed')); assert.deepEqual(notices, [expected]);
  }
  assert.equal(policy.failureMessage(new axios.AxiosError('', '', {}, {}, { status: 400, data: { message: {} } })), '请求失败，请稍后重试。');
});
test('统一拦截：网络与超时提示明确，不显示底层 Axios 英文', async () => {
  for (const [code, expected] of [['ERR_NETWORK', '网络连接失败，请检查网络及后端服务后重试。'], ['ECONNABORTED', '请求超时，请稍后重试。']]) {
    const { instance, notices } = client(null, 200, code);
    await assert.rejects(instance.get('/offline')); assert.deepEqual(notices, [expected]);
  }
});
test('统一拦截：主动取消、已更换账号的旧响应和过期登录不弹重复框', async () => {
  const cancelled = client(null, 200, 'ERR_CANCELED');
  await assert.rejects(cancelled.instance.get('/cancel')); assert.deepEqual(cancelled.notices, []);
  const stale = client({ message: '旧账号错误' }, 500);
  await assert.rejects(stale.instance.get('/stale', { headers: { Authorization: 'Bearer old-token' } })); assert.deepEqual(stale.notices, []);
  const expired = client({ message: 'token expired' }, 401);
  await assert.rejects(expired.instance.get('/expired', { headers: { Authorization: 'Bearer current-token' } })); assert.deepEqual(expired.notices, []);
  const login = client({ message: '用户名或密码不正确' }, 401);
  await assert.rejects(login.instance.post('/users/login')); assert.deepEqual(login.notices, ['用户名或密码不正确']);
});
test('统一拦截：JSON Blob 错误读出正文，保留原错误，不影响二进制下载', async () => {
  const { instance, notices } = client(new Blob([JSON.stringify({ message: '导出失败' })]), 500);
  await assert.rejects(instance.get('/export', { responseType: 'blob' }), error => error.response.data instanceof Blob && policy.requestErrorMessage(error) === '导出失败');
  assert.deepEqual(notices, ['导出失败']);
});
test('统一拦截：显式关闭公共提示时仍拒绝，允许调用方自行反馈', async () => {
  const { instance, notices } = client({ message: '由页面处理' }, 400);
  await assert.rejects(instance.get('/inline', { errorNotice: false }), error => !policy.isRequestErrorHandled(error) && policy.requestErrorMessage(error) === '由页面处理');
  assert.deepEqual(notices, []);
});
test('统一拦截：请求准备失败也进入公共反馈', async () => {
  const { instance, notices } = client(null);
  instance.interceptors.request.use(() => { throw new Error('prepare failed'); });
  await assert.rejects(instance.get('/prepare')); assert.deepEqual(notices, ['请求失败，请稍后重试。']);
});
