// Public page keys are stable identifiers; administrator pages are always role protected.
const FEATURES = [
  { key: 'home', label: '首页收藏', path: '/home', alwaysView: true },
  { key: 'chat', label: '聊天社区', path: '/chat' },
  { key: 'flowchart', label: '流程图', path: '/flowchart' },
  { key: 'map', label: '可视化地图', path: '/map' },
  { key: 'signPad', label: '签名板', path: '/signPad' },
  { key: 'dinner', label: '今晚吃什么', path: '/dinner' },
  { key: 'test', label: '颜色变量测试', path: '/test' },
  { key: 'series', label: '最新剧集检索', path: '/series' },
  { key: 'todos', label: '待办清单', path: '/todos' },
  { key: 'memos', label: '备忘清单', path: '/memos' },
  { key: 'reports', label: '工作日报', path: '/reports' },
  { key: 'questions', label: '自定义刷题', path: '/questions' },
  { key: 'translation', label: '文本翻译', path: '/translation' },
];
function effectivePermissions(user) {
  return Object.fromEntries(FEATURES.map(feature => {
    const saved = user?.role === 'admin' ? null : user?.feature_permissions?.[feature.key];
    const view = feature.alwaysView || saved?.view !== false;
    return [feature.key, { view: Boolean(view), edit: Boolean(view && saved?.edit !== false) }];
  }));
}
function permissionPatch(body) {
  const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!body || Object.keys(body).length !== 1 || !body.permissions || typeof body.permissions !== 'object' || Array.isArray(body.permissions)) fail('请提交功能权限设置');
  const entries = Object.entries(body.permissions);
  if (!entries.length) fail('请选择需要调整的功能');
  for (const [key, value] of entries) {
    const feature = FEATURES.find(item => item.key === key);
    if (!feature || !value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'edit,view' || typeof value.view !== 'boolean' || typeof value.edit !== 'boolean') fail('功能权限格式不正确');
    if (value.edit && !value.view) fail('编辑权限需要同时具有查看权限');
    if (feature.alwaysView && !value.view) fail('首页是返回入口，必须保留查看权限');
  }
  return body.permissions;
}
module.exports = { FEATURES, effectivePermissions, permissionPatch };
