import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';

export interface SignatureRecord {
  id: number;
  name: string;
  createdAt: string;
}

export type SignatureOrder = 'asc' | 'desc';

interface SignaturePage {
  items: SignatureRecord[];
  nextCursor: string | null;
}

export async function getSignatures(
  order: SignatureOrder,
  cursor: string | null,
  signal: AbortSignal,
) {
  const response = await apiClient.get<ApiResponse<SignaturePage>>('/signatures', {
    params: { order, cursor },
    signal,
  });
  return response.data.data;
}

export async function createSignature(image: Blob) {
  const response = await apiClient.post<ApiResponse<SignatureRecord>>('/signatures', image, {
    headers: { 'Content-Type': 'image/png' },
  });
  return response.data.data;
}

export async function getSignatureImage(id: number, signal: AbortSignal) {
  const response = await apiClient.get<Blob>(`/signatures/${id}/image`, {
    responseType: 'blob',
    signal,
  });
  return response.data;
}

export async function renameSignature(id: number, name: string) {
  const response = await apiClient.patch<ApiResponse<SignatureRecord>>(`/signatures/${id}`, {
    name,
  });
  return response.data.data;
}

export async function deleteSignature(id: number) {
  await apiClient.delete(`/signatures/${id}`);
}
