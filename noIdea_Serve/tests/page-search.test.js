const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../../noIdea_Front/node_modules/typescript');
function loadUtility(name) {
  const source = fs.readFileSync(path.resolve(__dirname, '../../noIdea_Front/src/utils', name), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const api = {};
  new Function('exports', compiled)(api);
  return api;
}
const api = loadUtility('pageSearch.ts');
const { resolveBookmarkLink } = loadUtility('bookmarkMetadata.ts');
const entry = (id, title, extra = {}) => ({ id, title, routeTitle: '', description: '', category: '全部分类', href: '/page/' + id, internal: true, ...extra });
test('页面搜索：标题包含、顺序模糊、跨字段多词、大小写与全角匹配', () => {
  const entries = [entry('1', '流程图编辑器', { description: '安排工作步骤' }), entry('2', '我的自定义名', { routeTitle: '颜色变量测试', category: '工具分类' }), entry('3', 'GitHub 开发者', { href: 'https://github.com/' })];
  assert.deepEqual(api.searchPages(entries, '流图').map(item => item.id), ['1']);
  assert.deepEqual(api.searchPages(entries, '工具 颜色').map(item => item.id), ['2']);
  assert.deepEqual(api.searchPages(entries, 'ＧＩＴＨＵＢ').map(item => item.id), ['3']);
  assert.deepEqual(api.searchPages(entries, '安排 步骤').map(item => item.id), ['1']);
  assert.deepEqual(api.searchPages(entries, '不存在'), []); assert.deepEqual(api.searchPages(entries, '  '), []);
});
test('搜索完整返回，不截断结果，精确名称优先于简介与分类匹配', () => {
  const entries = Array.from({ length: 60 }, (_, index) => entry(String(index), '翻译页面' + index));
  assert.equal(api.searchPages(entries, '翻译').length, 60);
  const ranked = api.searchPages([entry('a', '其他', { description: '翻译' }), entry('b', '翻译'), entry('c', '翻译工具')], '翻译');
  assert.deepEqual(ranked.map(item => item.id), ['b', 'c', 'a']);
});
test('搜索词不作为正则表达式执行，候选文本保持原样', () => {
  const items = [entry('1', '[测试] <script>仅文本</script>', { description: '100%_ 中文' })];
  assert.equal(api.searchPages(items, '[测试]')[0].title, items[0].title);
  assert.equal(api.searchPages(items, '100%_')[0].description, '100%_ 中文');
  assert.equal(api.searchPages(items, '.*').length, 0);
});
test('导航目标保留具体查询与锚点，拒绝脚本/协议相对网址/账号密码链接', () => {
  const origin = 'https://local.example';
  assert.deepEqual(resolveBookmarkLink('/test?view=a#detail', origin), { href: '/test?view=a#detail', internal: true });
  assert.deepEqual(resolveBookmarkLink(' https://local.example/chat?peer=2#msg ', origin), { href: '/chat?peer=2#msg', internal: true });
  assert.deepEqual(resolveBookmarkLink('https://example.com/path?q=a#full', origin), { href: 'https://example.com/path?q=a#full', internal: false });
  for (const value of ['javascript:alert(1)', '//example.com', 'data:text/html,a', 'https://user:pass@example.com', 'https://']) assert.equal(resolveBookmarkLink(value, origin), null);
});
