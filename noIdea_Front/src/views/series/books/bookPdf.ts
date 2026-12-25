import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;
const resources = new URL(
  import.meta.env.BASE_URL + (import.meta.env.DEV ? 'node_modules/pdfjs-dist/' : 'pdfjs/'),
  location.href,
).href;

export async function openPdf(file: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = getDocument({
    data,
    isEvalSupported: false,
    cMapUrl: resources + 'cmaps/',
    standardFontDataUrl: resources + 'standard_fonts/',
    wasmUrl: resources + 'wasm/',
    iccUrl: resources + 'iccs/',
  });
  const dispose = () => void task.destroy();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const pdf = await task.promise;
    await pdf.getPage(1);
    return pdf;
  } catch (e) {
    signal.removeEventListener('abort', dispose);
    if (!signal.aborted) dispose();
    if (e instanceof Error && e.name === 'PasswordException') {
      throw new Error('此 PDF 需要密码，请先选择无需密码的版本。');
    }
    throw new Error('无法打开 PDF，请检查文件是否完整。');
  }
}
