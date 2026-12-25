import type { PDFDocumentProxy } from 'pdfjs-dist';

export type LocalFormat = 'TXT' | 'PDF';
export type LocalBook = { name: string; page: number; totalPages: number } & (
  | { format: 'TXT'; pages: string[] }
  | { format: 'PDF'; pdf: PDFDocumentProxy }
);
type StoredBook =
  | { name: string; format?: 'TXT'; pages: string[] }
  | { name: string; format: 'PDF'; file: Blob };

export const fileLimits = { TXT: 10, PDF: 100 };

function decodeText(bytes: Uint8Array) {
  const bom = (bytes[0] << 8) | bytes[1];
  const encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    if (encoding === 'utf-8') {
      try {
        return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
      } catch {
        // Neither supported encoding decoded the complete file.
      }
    }
    throw new Error('无法识别文本编码，请将文件另存为 UTF-8 格式再导入。');
  }
}

function paginate(text: string) {
  const pages: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start;
    let lineBreak = 0;
    for (let i = 0; i < 6000 && end < text.length; i++) {
      if (i >= 4500 && text[end] === '\n') lineBreak = end + 1;
      end += (text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1;
    }
    if (end < text.length && lineBreak) end = lineBreak;
    pages.push(text.slice(start, end));
    start = end;
  }
  return pages;
}

// Separate stores let page changes commit without copying the entire text.
async function withBooks<T>(
  userId: number,
  mode: IDBTransactionMode,
  run: (texts: IDBObjectStore, positions: IDBObjectStore) => T,
): Promise<T> {
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('noidea-books-' + userId, 2);
      open.onupgradeneeded = (event) => {
        if (event.oldVersion < 1) {
          open.result.createObjectStore('texts');
          open.result.createObjectStore('positions');
        }
        // Version 1 records have no format and remain readable as TXT.
        open.transaction!.objectStore('texts').createIndex('format', 'format');
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(['texts', 'positions'], mode);
        tx.onabort = () => reject(tx.error);
        const result = run(tx.objectStore('texts'), tx.objectStore('positions'));
        tx.oncomplete = () => resolve(result);
      });
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof DOMException) {
      if (error.name === 'QuotaExceededError')
        throw new Error('浏览器存储空间不足，请清理空间后重试。');
      if (error.name === 'ConstraintError')
        throw new Error('本书已有关联文件，请刷新后查看或移除。');
    }
    throw new Error('无法访问本机书籍，请检查浏览器是否允许本站存储数据。');
  }
}

async function openFile(
  book: StoredBook,
  position: number,
  signal: AbortSignal,
): Promise<LocalBook> {
  signal.throwIfAborted();
  const name = book.name;
  if (book.format === 'PDF') {
    const { openPdf } = await import('./bookPdf');
    const pdf = await openPdf(book.file, signal);
    return {
      format: 'PDF',
      name,
      pdf,
      page: Math.min(position, pdf.numPages),
      totalPages: pdf.numPages,
    };
  }
  return {
    format: 'TXT',
    name,
    pages: book.pages,
    page: Math.min(position, book.pages.length),
    totalPages: book.pages.length,
  };
}

async function prepareFile(file: File): Promise<StoredBook> {
  const format = file.name.match(/\.(txt|pdf)$/i)?.[1].toUpperCase();
  if (format !== 'TXT' && format !== 'PDF') throw new Error('请选择 TXT 或 PDF 文件。');
  if (file.size > fileLimits[format] * 1024 * 1024) {
    throw new Error(`${format} 文件不能超过 ${fileLimits[format]} MB。`);
  }
  if (format === 'PDF') {
    if (!(await file.slice(0, 1024).text()).includes('%PDF-'))
      throw new Error('请选择有效的 PDF 文件。');
    return { name: file.name, format, file: file.slice(0, file.size, 'application/pdf') };
  }
  const bytes = await file.arrayBuffer().catch(() => {
    throw new Error('文件读取失败，请重新选择文件。');
  });
  const text = decodeText(new Uint8Array(bytes)).replace(/\r\n?/g, '\n');
  if (/[^\P{Cc}\t\n\f]/u.test(text)) throw new Error('文件包含二进制数据，请选择纯文本文件。');
  if (!text.trim()) throw new Error('文件中没有可阅读的文字。');
  return { name: file.name, format, pages: paginate(text) };
}

export async function importLocalBook(
  userId: number,
  bookId: string,
  file: File,
  signal: AbortSignal,
): Promise<LocalBook> {
  const stored = await prepareFile(file);
  const book = await openFile(stored, 1, signal);
  signal.throwIfAborted();
  await withBooks(userId, 'readwrite', (texts, positions) => {
    signal.throwIfAborted();
    texts.add(stored, bookId);
    positions.put(1, bookId);
  });
  return book;
}

export async function getLocalBook(
  userId: number,
  bookId: string,
  signal: AbortSignal,
): Promise<LocalBook | undefined> {
  const [text, position] = await withBooks(userId, 'readonly', (texts, positions) => [
    texts.get(bookId),
    positions.get(bookId),
  ]);
  const book: StoredBook | undefined = text.result;
  if (!book) return;
  const page = position.result;
  return openFile(book, Number.isInteger(page) && page >= 1 ? page : 1, signal);
}

export async function listLocalBooks(userId: number): Promise<Map<string, LocalFormat>> {
  const [keys, pdfKeys] = await withBooks(userId, 'readonly', (texts) => [
    texts.getAllKeys(),
    texts.index('format').getAllKeys('PDF'),
  ]);
  const pdf = new Set(pdfKeys.result);
  return new Map(keys.result.map((key) => [String(key), pdf.has(key) ? 'PDF' : 'TXT']));
}

export async function setLocalPage(userId: number, bookId: string, page: number): Promise<void> {
  await withBooks(userId, 'readwrite', (_, positions) => positions.put(page, bookId));
}

export async function removeLocalBook(userId: number, bookId: string): Promise<void> {
  await withBooks(userId, 'readwrite', (texts, positions) => {
    texts.delete(bookId);
    positions.delete(bookId);
  });
}
