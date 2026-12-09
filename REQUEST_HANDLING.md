# 统一接口请求与错误提示

所有本站后端 HTTP 请求复用 `noIdea_Front/src/api/apiClient.ts`，包括 `src/api/request.ts` 与兼容的 `src/utils/httpService.ts`。现有接口调用及成功数据格式保持兼容，本次不需要后端部署或数据库迁移。

## 请求与响应约定

- 请求拦截从当前登录状态添加 Bearer Token，默认超时10秒。翻译、导出等业务可以覆盖超时，文件上传保留各自的 Content-Type，AbortSignal 取消继续有效。
- HTTP 非成功状态、网络失败、超时，以及 JSON 响应显式 `status >= 400` 或 `success: false` 均拒绝 Promise；成功响应和二进制下载原样返回。
- 错误优先展示服务端非空字符串 `message`；没有可用文案时，按网络、超时、401、403、404、413、429或服务器错误转换为中文提示。HTML 错误页不直接展示；JSON 中的文字按纯文本渲染。
- 下载接口出错时，从不超过1MB的 Blob 中尝试读取 JSON 错误，保留原错误和响应对象。正常下载不读取或修改文件内容。
- `configureRequestErrors` 先规范化错误，再由 `configureAuth` 处理登录失效。当前令牌收到 401 时清理账号缓存并返回登录页，保留当前页面路径、查询参数和锚点。重新登录后按最新权限进入原页面。错误密码等未登录的 401 使用普通公共提示。
- 主动取消、已经换号或退出后的旧请求错误不弹窗。新账号不会看到旧账号的错误文案。

## 错误弹窗与页面职责

公共提示沿用 Element Plus `ElMessageBox` 和共享 `overlays.css`。同时失败的请求追加到同一个弹窗，相同文案只展示一条，关闭后新的失败可以再次提示。长消息可以滚动，手机、横屏、深浅色沿用统一规范。

页面仍需要捕获错误、结束 loading，并保留未保存的输入和重试入口。拦截器不吞掉异常，也不自动重试写操作。

```ts
import { showErrorMessage } from '@/utils/errors';

try {
  await saveItem(draft);
  visible.value = false;
} catch (error) {
  // 公共请求错误已弹窗，这里只补充尚未反馈的本地错误。
  showErrorMessage(error, '保存失败，请重试');
} finally {
  saving.value = false;
}
```

列表和表单可以继续用 `getErrorMessage(error, fallback)` 显示行内错误，便于用户关闭弹窗后重试。不要再直接调用 `ElMessage.error(getErrorMessage(...))`，避免公共弹窗与页面提示重复出现。

特殊业务已经提供完整错误反馈时，可在单次请求指定 `{ errorNotice: false }` 接管提示，异常仍会抛出，`getErrorMessage` 仍返回规范化文案。默认请求不需要设置此选项。

剧集海报是这一选项的业务用例：图片失败在海报区域显示“海报暂不可用”，详情提供重新加载图标，避免列表和详情的可选图片失败打断阅读。海报仍复用公共 Axios 客户端与鉴权；检索、片单保存和详情资料等请求继续使用默认公共报错。

第三方地图数据 `fetch`、Socket.IO 的实时连接和浏览器本地文件解析有各自的业务反馈，不经过本站 Axios 的 HTTP 拦截器。

## 验证

先分别安装前后端依赖；逻辑测试直接编译并加载前端 TypeScript 实现，浏览器测试沿用隔离数据库工具。

- 后端目录 `node --test tests/request-interceptors.test.js`：成功数据、业务失败、状态文案、网络/超时、取消、账号切换、JSON Blob、显式接管及请求准备失败。
- 后端目录 `npm run test:request-errors-browser`：真实弹窗、并发去重、无重复页面提示、登录失效、错误密码和保存失败重试，以及320/390/1280像素和低高度横屏的深浅色。
- 浏览器配置沿用现有隔离数据库测试，设置 `PLAYWRIGHT_MODULE`、`CHROMIUM_PATH`、`THEME_FRONTEND_URL`，截图目录可通过 `THEME_SETTINGS_ARTIFACT_DIR` 指定。测试不会使用或清理正式用户数据。
