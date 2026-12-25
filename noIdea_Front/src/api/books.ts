import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';

export type BookSource = 'douban' | 'openlibrary' | 'wikisource';
export type ReadStatus = 'want' | 'reading' | 'read';
export interface Book {
  id: string;
  source: BookSource;
  sourceLabel: string;
  title: string;
  authors: string[];
  year: number | null;
  cover: string;
  url: string;
  summary: string;
  score: number | null;
  scoreMax: number;
  ratingState: 'rated' | 'pending' | 'unrated';
  ratingCount: number | null;
  readable: boolean;
  publicEditionId?: string;
}
export interface BookProgress {
  chapter: string;
  page: number;
  editionId?: string;
}
export interface BookState {
  id: string;
  readStatus: ReadStatus | null;
  progress: BookProgress | null;
}
export type BookList = 'all' | ReadStatus;
export interface BookSearchResult {
  items: Book[];
  sources: { source: BookSource; label: string; state: 'ok' | 'unavailable' }[];
  page: number;
  hasMore: boolean;
  unavailable: boolean;
}
export interface BookShelfResult {
  items: (Book & BookState)[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}
export interface BookContent {
  title: string;
  chapter: string;
  text: string;
  page: number;
  totalPages: number;
  chapters: string[];
  url: string;
  attribution: string;
}
export interface BookReading {
  edition: { id: string; title: string } | null;
  external: { label: string; url: string } | null;
  lookupFailed: boolean;
}
const root = '/series/books';
export const searchBooks = async (
  query: { keyword: string; source: string; page: number },
  signal: AbortSignal,
) =>
  (
    await apiClient.get<ApiResponse<BookSearchResult>>(root, {
      params: query,
      signal,
      timeout: 15000,
    })
  ).data.data;
export const bookDetail = async (id: string, signal: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<Book>>(`${root}/${encodeURIComponent(id)}`, {
      signal,
      timeout: 15000,
    })
  ).data.data;
export const bookReading = async (id: string, signal: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<BookReading>>(`${root}/${encodeURIComponent(id)}/reading`, {
      signal,
      timeout: 25000,
      errorNotice: false,
    })
  ).data.data;
export const readBook = async (id: string, query: BookProgress, signal: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<BookContent>>(`${root}/${encodeURIComponent(id)}/content`, {
      params: { chapter: query.chapter, page: query.page },
      signal,
      timeout: 25000,
      errorNotice: false,
    })
  ).data.data;
export const bookStatus = async (signal: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<{ entries: BookState[]; counts: Record<BookList, number> }>>(
      `${root}/library/status`,
      { signal },
    )
  ).data.data;
export const bookShelf = async (
  query: { list: BookList; keyword: string; page: number },
  signal: AbortSignal,
) =>
  (await apiClient.get<ApiResponse<BookShelfResult>>(`${root}/library`, { params: query, signal }))
    .data.data;
export const saveBook = async (
  book: Book,
  patch: { readStatus?: ReadStatus; progress?: BookProgress },
  signal: AbortSignal,
) =>
  (
    await apiClient.patch<ApiResponse<BookState>>(
      `${root}/library/${encodeURIComponent(book.id)}`,
      { ...patch, item: book },
      { signal },
    )
  ).data.data;
export const removeBook = async (id: string, signal: AbortSignal) =>
  (
    await apiClient.delete<ApiResponse<BookState>>(`${root}/library/${encodeURIComponent(id)}`, {
      signal,
    })
  ).data.data;
