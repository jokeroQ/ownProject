import { isAxiosError } from 'axios';
import { ElMessage } from 'element-plus';
import { isRequestCanceled, isRequestErrorHandled, requestErrorMessage } from './requestFailure';

export function getErrorMessage(error: unknown, fallback: string): string {
  const message = requestErrorMessage(error);
  if (message) return message;
  if (isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message ?? error.message ?? fallback;
  }
  return error instanceof Error ? error.message || fallback : fallback;
}

export function showErrorMessage(
  error: unknown,
  fallback: string,
  type: 'error' | 'warning' = 'error',
) {
  if (isRequestCanceled(error) || isRequestErrorHandled(error)) return;
  ElMessage[type](getErrorMessage(error, fallback));
}
