import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';

export interface QuestionCategory {
  id: number;
  name: string;
  count: number;
}
export interface QuestionItem {
  id: number;
  categoryId: number;
  question: string;
  answer: string;
  updatedAt: string;
}
export interface QuestionInput {
  categoryId: number | undefined;
  question: string;
  answer: string;
}
export interface QuestionPage {
  items: QuestionItem[];
  total: number;
  page: number;
  pageSize: number;
}
const scopeParams = (categoryIds: readonly number[]) =>
  categoryIds.length ? { categoryIds: categoryIds.join(',') } : {};
export const getQuestionCategories = async (signal?: AbortSignal) =>
  (await apiClient.get<ApiResponse<QuestionCategory[]>>('/questions/categories', { signal })).data
    .data;
export const createQuestionCategory = async (name: string) =>
  (await apiClient.post<ApiResponse<QuestionCategory>>('/questions/categories', { name })).data
    .data;
export const renameQuestionCategory = async (id: number, name: string) =>
  (await apiClient.put(`/questions/categories/${id}`, { name })).data.data;
export const deleteQuestionCategory = async (id: number) =>
  (await apiClient.delete(`/questions/categories/${id}`)).data.data;
export const getQuestions = async (
  { categoryIds, ...query }: { categoryIds: readonly number[]; keyword: string; page: number },
  signal?: AbortSignal,
) =>
  (
    await apiClient.get<ApiResponse<QuestionPage>>('/questions', {
      params: { ...query, ...scopeParams(categoryIds) },
      signal,
    })
  ).data.data;
export const getQuestion = async (id: number, signal?: AbortSignal) =>
  (await apiClient.get<ApiResponse<QuestionItem>>(`/questions/${id}`, { signal })).data.data;
export const createQuestion = async (input: QuestionInput) =>
  (await apiClient.post<ApiResponse<QuestionItem>>('/questions', input)).data.data;
export const updateQuestion = async (id: number, input: QuestionInput) =>
  (await apiClient.put<ApiResponse<QuestionItem>>(`/questions/${id}`, input)).data.data;
export const deleteQuestion = async (id: number) =>
  (await apiClient.delete(`/questions/${id}`)).data.data;
export const getPractice = async (categoryIds: readonly number[], signal?: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<{ ids: number[] }>>('/questions/practice', {
      params: scopeParams(categoryIds),
      signal,
    })
  ).data.data;
export const importQuestions = async (file: File, categoryId: number) =>
  (
    await apiClient.post<ApiResponse<{ imported: number; skipped: number }>>(
      '/questions/import',
      file,
      {
        params: { categoryId, format: file.name.split('.').pop()?.toLowerCase() },
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: 30000,
      },
    )
  ).data.data;
