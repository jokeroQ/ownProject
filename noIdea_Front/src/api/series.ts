import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';
export type SeriesKind =
  | 'all'
  | 'tv'
  | 'short'
  | 'ai'
  | 'anime'
  | 'movie'
  | 'variety'
  | 'documentary';
export interface SeriesQuery {
  keyword: string;
  kind: SeriesKind;
  source: string;
  sort: 'hot' | 'latest' | 'rating';
  genre: string;
  region: string;
  year: string;
  minScore: string;
  page: number;
}
export interface SeriesItem {
  id: string;
  source: string;
  sourceLabel: string;
  sourceId: string;
  title: string;
  originalTitle: string;
  url: string;
  poster: string;
  score: number | null;
  ratingState: 'rated' | 'unrated' | 'unavailable';
  ratingCount: number | null;
  year: number | null;
  genres: string[];
  regions: string[];
  cast: string[];
  summary: string;
  episodes: string;
  date: string;
  heat: number | null;
  heatLabel: string;
  catalogFetchedAt?: string;
}
export interface SeriesSource {
  source: string;
  label: string;
  state: 'ok' | 'unavailable' | 'stale' | 'unsupported';
  message: string;
  updatedAt: string | null;
  count: number;
}
export interface SeriesResult {
  items: SeriesItem[];
  sources: SeriesSource[];
  page: number;
  hasMore: boolean;
  unavailable: boolean;
  fetchedAt: string;
  notice: string;
}
export interface SeriesDetail {
  title: string;
  score: number | null;
  year: number | null;
  genres: string[];
  regions: string[];
  cast: string[];
  directors: string[];
  episodes: string;
  duration: string;
  updatedAt: string;
  stale: boolean;
}
export const searchSeries = async (query: SeriesQuery, signal: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<SeriesResult>>('/series', {
      params: query,
      signal,
      timeout: 20000,
    })
  ).data.data;
export const fetchSeriesDetail = async (id: string, signal: AbortSignal) =>
  (await apiClient.get<ApiResponse<SeriesDetail>>(`/series/douban/${id}`, { signal })).data.data;

export interface SeriesEpisode {
  id: string;
  title: string;
  season: number;
  number: number;
  type: 'mp4' | 'hls' | 'embed' | 'external';
  url: string;
  availableAt: string | null;
  expiresAt: string | null;
  available: boolean;
  note: string;
}
export interface SeriesPlayback {
  id: string;
  sources: {
    id: string;
    label: string;
    updatedAt: string | null;
    url?: string;
    episodes: SeriesEpisode[];
  }[];
  fetchedAt: string;
  notices: string[];
}
export const fetchSeriesPlayback = async (
  item: SeriesItem,
  refresh: boolean,
  signal: AbortSignal,
  quiet = false,
) =>
  (
    await apiClient.post<ApiResponse<SeriesPlayback>>(
      '/series/playback',
      {
        id: item.id,
        title: item.title,
        originalTitle: item.originalTitle,
        year: item.year,
        refresh,
      },
      { signal, timeout: 15000, errorNotice: quiet ? false : undefined },
    )
  ).data.data;

export interface SeriesDiscovery {
  id: string;
  sources: SeriesPlayback['sources'];
  candidates: {
    id: string;
    title: string;
    label: string;
    year: number | null;
    season: number;
    url: string;
    status: 'review' | 'saved';
    reason: string;
  }[];
  checks: { id: string; label: string; state: 'ok' | 'empty' | 'unavailable'; message: string }[];
  checkedAt: string | null;
}
export const fetchSeriesDiscovery = async (id: string, signal: AbortSignal, quiet = false) =>
  (
    await apiClient.get<ApiResponse<SeriesDiscovery>>(
      `/series/playback/saved/${encodeURIComponent(id)}`,
      { signal, errorNotice: quiet ? false : undefined },
    )
  ).data.data;
export const discoverSeriesSources = async (
  item: SeriesItem,
  signal: AbortSignal,
  refresh = true,
  quiet = false,
) =>
  (
    await apiClient.post<ApiResponse<SeriesDiscovery>>(
      '/series/playback/discover',
      { item, refresh },
      { signal, timeout: 45000, errorNotice: quiet ? false : undefined },
    )
  ).data.data;
export const confirmSeriesSource = async (
  item: SeriesItem,
  candidateId: string,
  signal: AbortSignal,
) =>
  (
    await apiClient.post<ApiResponse<SeriesDiscovery>>(
      '/series/playback/confirm',
      { item, candidateId },
      { signal, timeout: 45000 },
    )
  ).data.data;

export type WatchStatus = 'none' | 'want' | 'watching' | 'watched';
export type SeriesList = 'all' | 'favorite' | 'want' | 'watching' | 'watched';
export interface SeriesLibraryState {
  id: string;
  favorite: boolean;
  watchStatus: WatchStatus;
}
export interface SeriesLibraryItem extends SeriesItem, SeriesLibraryState {
  savedAt: string;
  updatedAt: string;
}
export interface SeriesLibraryResult {
  items: SeriesLibraryItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}
export const fetchSeriesLibraryStatus = async (signal: AbortSignal) =>
  (
    await apiClient.get<ApiResponse<{ entries: SeriesLibraryState[] }>>('/series/library/status', {
      signal,
    })
  ).data.data;
export const fetchSeriesLibrary = async (
  query: { list: SeriesList; keyword: string; page: number; region?: string },
  signal: AbortSignal,
) =>
  (
    await apiClient.get<ApiResponse<SeriesLibraryResult>>('/series/library', {
      params: query,
      signal,
    })
  ).data.data;
export const updateSeriesLibrary = async (
  item: SeriesItem,
  patch: Partial<Pick<SeriesLibraryState, 'favorite' | 'watchStatus'>>,
) =>
  (
    await apiClient.patch<ApiResponse<SeriesLibraryState>>(
      `/series/library/${encodeURIComponent(item.id)}`,
      { item, ...patch },
    )
  ).data.data;
export const removeSeriesLibrary = async (id: string) =>
  (
    await apiClient.delete<ApiResponse<SeriesLibraryState>>(
      `/series/library/${encodeURIComponent(id)}`,
    )
  ).data.data;

export interface SeriesCatalogStatus {
  total: number;
  sources: {
    source: string;
    label: string;
    count: number;
    lastFetchedAt: string | null;
    live: boolean;
  }[];
}
export const fetchSeriesCatalogStatus = async (signal: AbortSignal) =>
  (await apiClient.get<ApiResponse<SeriesCatalogStatus>>('/series/catalog/status', { signal })).data
    .data;
