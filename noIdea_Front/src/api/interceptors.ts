import { AxiosError, isAxiosError, type AxiosInstance, type AxiosRequestConfig } from 'axios';
import { getToken } from '@/utils/auth';
import {
  businessErrorStatus,
  failureMessage,
  isRequestCanceled,
  markRequestError,
} from '@/utils/requestFailure';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Only opt out when the caller provides its own complete error feedback. */
    errorNotice?: boolean;
  }
}

export function configureRequestErrors(client: AxiosInstance, notify: (message: string) => void) {
  async function reject(error: unknown) {
    if (isRequestCanceled(error)) return Promise.reject(error);
    const response = isAxiosError(error) ? error.response : undefined;
    let body: unknown = response?.data;
    // Exports use blob responses even when the server sends a JSON error.
    if (body instanceof Blob && body.size <= 1024 * 1024) {
      try {
        body = JSON.parse(await body.text());
      } catch {
        body = undefined;
      }
    }
    const message = failureMessage(error, body);
    const config: AxiosRequestConfig | undefined = isAxiosError(error) ? error.config : undefined;
    const authorization = config?.headers?.Authorization;
    const token = getToken();
    const stale = Boolean(authorization && authorization !== `Bearer ${token}`);
    const expired =
      response?.status === 401 && Boolean(token && authorization === `Bearer ${token}`);
    if (typeof error === 'object' && error !== null)
      markRequestError(error, message, stale || expired || config?.errorNotice !== false);
    if (!stale && !expired && !config?.signal?.aborted && config?.errorNotice !== false)
      notify(message);
    return Promise.reject(error);
  }
  client.interceptors.response.use((response) => {
    const status = businessErrorStatus(response.data);
    if (status) {
      return reject(
        new AxiosError(
          'API business error',
          'ERR_BAD_RESPONSE',
          response.config,
          response.request,
          {
            ...response,
            status,
          },
        ),
      );
    }
    return response;
  }, reject);
}
