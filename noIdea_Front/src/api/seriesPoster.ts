import apiClient from './apiClient';

type DownloadPoster = (src: string, signal: AbortSignal) => Promise<Blob>;
interface CachedPoster {
  blob: Blob | null;
  expires: number;
}
interface PendingPoster {
  controller: AbortController;
  promise: Promise<Blob>;
  readers: number;
  settled: boolean;
}
const canceled = () => new DOMException('海报请求已取消', 'AbortError');
const unavailable = () => new Error('海报暂不可用');

export function createSeriesPosterLoader(
  download: DownloadPoster = async (src, signal) =>
    (
      await apiClient.get<Blob>('/series/poster', {
        params: { url: src },
        responseType: 'blob',
        signal,
        timeout: 20000,
        // Posters provide their own placeholder and retry; optional images must not block details.
        errorNotice: false,
      })
    ).data,
  clock = Date.now,
) {
  const cache = new Map<string, CachedPoster>();
  const pending = new Map<string, PendingPoster>();
  let bytes = 0;
  function forget(src: string) {
    bytes -= cache.get(src)?.blob?.size || 0;
    cache.delete(src);
  }
  function remember(src: string, blob: Blob | null) {
    forget(src);
    cache.set(src, { blob, expires: clock() + (blob ? 3600000 : 30000) });
    bytes += blob?.size || 0;
    while (cache.size > 128 || bytes > 16 * 1024 * 1024) forget(cache.keys().next().value!);
  }
  function load(src: string, signal: AbortSignal, retry = false): Promise<Blob> {
    if (signal.aborted) return Promise.reject(canceled());
    if (retry) forget(src);
    const existing = cache.get(src);
    if (existing && existing.expires > clock())
      return existing.blob ? Promise.resolve(existing.blob) : Promise.reject(unavailable());
    if (existing) forget(src);
    let work = pending.get(src);
    if (!work) {
      const controller = new AbortController();
      const current: PendingPoster = {
        controller,
        readers: 0,
        settled: false,
        promise: Promise.resolve().then(async () => {
          try {
            if (controller.signal.aborted) throw canceled();
            const blob = await download(src, controller.signal);
            if (controller.signal.aborted) throw canceled();
            if (
              !(blob instanceof Blob) ||
              !blob.size ||
              blob.size > 1024 * 1024 ||
              !/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(blob.type)
            )
              throw unavailable();
            remember(src, blob);
            return blob;
          } catch (error) {
            if (!controller.signal.aborted) remember(src, null);
            throw error;
          } finally {
            current.settled = true;
            if (pending.get(src) === current) pending.delete(src);
          }
        }),
      };
      work = current;
      pending.set(src, current);
    }
    const current = work;
    current.readers++;
    return new Promise((resolve, reject) => {
      let finished = false;
      function release() {
        if (finished) return false;
        finished = true;
        signal.removeEventListener('abort', abort);
        current.readers--;
        if (!current.readers && !current.settled) {
          if (pending.get(src) === current) pending.delete(src);
          current.controller.abort();
        }
        return true;
      }
      function abort() {
        if (release()) reject(canceled());
      }
      signal.addEventListener('abort', abort, { once: true });
      current.promise.then(
        (blob) => {
          if (release()) resolve(blob);
        },
        (error) => {
          if (release()) reject(error);
        },
      );
    });
  }
  return { load, forget };
}

export const seriesPosters = createSeriesPosterLoader();
