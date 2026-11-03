// src/api/apiClient.ts

import axios from 'axios';
import { configureAuth } from '@/utils/auth';
import { configureRequestErrors } from './interceptors';
import {
  rememberExpiredSession,
  reportRequestError,
  restoreExpiredSessionNotice,
} from '@/utils/requestErrorDialog';

// 创建 Axios 实例
const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api',
  timeout: 10000, // 设置请求超时
  headers: {
    'Content-Type': 'application/json',
  },
});
configureRequestErrors(apiClient, reportRequestError);
configureAuth(apiClient, () => {
  if (window.location.pathname === '/') reportRequestError('登录已失效，请重新登录。');
  else rememberExpiredSession();
});
restoreExpiredSessionNotice();

export default apiClient;
