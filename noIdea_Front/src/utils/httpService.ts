import { AxiosResponse } from 'axios';
import apiClient from '@/api/apiClient';
import type { ApiResponse } from '@/utils/types';

// 定义接口请求的通用响应类型

// 创建一个 Axios 实例
// 封装 PUT 请求
export const putRequest = async <T>(url: string, data: unknown): Promise<ApiResponse<T>> => {
  const response: AxiosResponse<ApiResponse<T>> = await apiClient.put(url, data);
  return response.data;
};
// 封装 POST 请求
export const postRequest = async <T = ApiResponse<unknown>>(
  url: string,
  data: unknown,
): Promise<T> => {
  const response: AxiosResponse<T> = await apiClient.post(url, data);
  return response.data;
};

// 封装 GET 请求
export const getRequest = async <T>(url: string, params: unknown = {}): Promise<ApiResponse<T>> => {
  const response: AxiosResponse<ApiResponse<T>> = await apiClient.get(url, { params });
  return response.data;
};
