import { isAxiosError, isCancel } from 'axios';

const handled = new WeakSet<object>();
const messages = new WeakMap<object, string>();
export function isRequestCanceled(error: unknown): boolean {
  return (
    isCancel(error) ||
    (isAxiosError(error) && error.code === 'ERR_CANCELED') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}
export function isRequestErrorHandled(error: unknown): boolean {
  return typeof error === 'object' && error !== null && handled.has(error);
}
export function markRequestError(error: object, message: string, reported = true) {
  if (reported) handled.add(error);
  messages.set(error, message);
}
export function requestErrorMessage(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? messages.get(error) : undefined;
}
export function businessErrorStatus(data: unknown): number | undefined {
  if (!data || typeof data !== 'object') return;
  const body = data as { status?: unknown; success?: unknown };
  if (typeof body.status === 'number' && Number.isInteger(body.status) && body.status >= 400)
    return body.status;
  if (body.success === false) return 400;
}
export function failureMessage(error: unknown, body?: unknown): string {
  const status = isAxiosError(error) ? error.response?.status : undefined;
  const code = isAxiosError(error) ? error.code : undefined;
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return '请求超时，请稍后重试。';
  if (isAxiosError(error) && !error.response) return '网络连接失败，请检查网络及后端服务后重试。';
  const data = body ?? (isAxiosError(error) ? error.response?.data : undefined);
  if (data && typeof data === 'object' && 'message' in data) {
    const message = data.message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  switch (status) {
    case 401:
      return '登录已失效，请重新登录。';
    case 403:
      return '没有执行此操作的权限。';
    case 404:
      return '请求的内容不存在或已被删除。';
    case 413:
      return '提交的内容或文件过大，请缩小后重试。';
    case 429:
      return '请求过于频繁，请稍后重试。';
    default:
      return status && status >= 500 ? '服务暂时不可用，请稍后重试。' : '请求失败，请稍后重试。';
  }
}
