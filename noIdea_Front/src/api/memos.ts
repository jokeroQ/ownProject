import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';

export interface MemoDraft {
  title: string;
  content: string;
}

export interface Memo extends MemoDraft {
  id: string;
}

export interface MemoList {
  items: Memo[];
  defaultId: string | null;
}

export async function getMemos(signal: AbortSignal) {
  const response = await apiClient.get<ApiResponse<MemoList>>('/memos', { signal });
  return response.data.data;
}

export async function saveMemo(id: string | null, draft: MemoDraft) {
  const response = id
    ? await apiClient.put<ApiResponse<MemoList>>(`/memos/${id}`, draft)
    : await apiClient.post<ApiResponse<MemoList>>('/memos', draft);
  return response.data.data;
}

export async function setDefaultMemo(id: string) {
  const response = await apiClient.put<ApiResponse<MemoList>>('/memos/default', { id });
  return response.data.data;
}

export async function deleteMemo(id: string) {
  const response = await apiClient.delete<ApiResponse<MemoList>>(`/memos/${id}`);
  return response.data.data;
}
