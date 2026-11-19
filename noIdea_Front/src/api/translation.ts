import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';
export interface TranslationLanguage {
  code: string;
  name: string;
}
export interface TranslationInput {
  text: string;
  source: string;
  target: string;
}
export interface TranslationResult {
  text: string;
  source: string;
  target: string;
  provider: string;
  historySaved?: boolean;
}
export interface TranslationHistoryItem {
  id: number;
  original: string;
  translated: string;
  source: string;
  target: string;
  provider: string;
  createdAt: string;
}
export const getTranslationHistory = async (signal?: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<{ items: TranslationHistoryItem[]; limit: number }>>(
      '/translation/history',
      { signal },
    )
  ).data.data;
export const clearTranslationHistory = async () =>
  (
    await apiClient.delete<ApiResponse<{ items: TranslationHistoryItem[]; limit: number }>>(
      '/translation/history',
    )
  ).data.data;
export const getTranslationLanguages = async (signal: AbortSignal) =>
  (
    await apiClient.get<
      ApiResponse<{ languages: TranslationLanguage[]; maxLength: number; provider: string }>
    >('/translation/languages', { signal })
  ).data.data;
export const translateText = async (input: TranslationInput, signal: AbortSignal) =>
  (
    await apiClient.post<ApiResponse<TranslationResult>>('/translation', input, {
      signal,
      timeout: 30000,
    })
  ).data.data;
