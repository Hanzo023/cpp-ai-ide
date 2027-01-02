import type JSZip from 'jszip';
import type {
  DocumentChunk,
  DocumentContextExcerpt,
  DocumentOutlineItem,
  DocumentPageText,
  DocumentTextIndex,
} from '@shared/types';
import { decodeXmlEntities } from './fileImportService';
import { runOcrOnImage } from './ocrService';

export const MAX_INDEX_PDF_PAGES = 150;
export const TARGET_CHUNK_CHARS = 2200; // ~550 tokens at 4 chars/token
export const CHUNK_OVERLAP_CHARS = 100;
export const DEFAULT_MAX_CONTEXT_TOKENS = 12_000;
export const SMALL_DOC_VERBATIM_THRESHOLD_TOKENS = 8_000;
export const OUTLINE_BUDGET_TOKENS = 400;
export const VIEWPORT_BUDGET_TOKENS = 1_500;
export const MAX_DOCX_INDEX_XML_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
const SYNTHETIC_PAGE_CHARS = 3500;

export interface DocumentIndexProgress {
  stage: string;
  percent?: number;
  currentPage?: number;
  totalPages?: number;
}

export interface DocumentIndexOptions {
  onProgress?: (progress: DocumentIndexProgress) => void;
  signal?: AbortSignal;
}

export interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

export interface ActiveDocViewportHint {
  docId: string;
  page: number;
}

export interface SelectionQuoteHint {
  docId: string;
  page: number;
  text: string;
}

export interface SelectDocumentContextInput {
  indexes: DocumentTextIndex[];
  query: string;
  activeCodeIdentifiers?: string[];
  activeDocViewport?: ActiveDocViewportHint;
  selectionQuote?: SelectionQuoteHint;
  maxTotalTokens?: number;
}

export interface IndexDocumentFileInput {
  docId: string;
  title: string;
  ext: string;
  mime?: string;
  data: ArrayBuffer | Uint8Array | Blob | string;
  sha256?: string;
  runImageOcr?: boolean;
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'can', 'could',
  'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have', 'how', 'i', 'if', 'in',
  'into', 'is', 'it', 'its', 'me', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'please',
  'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then',
  'there', 'these', 'they', 'this', 'to', 'up', 'us', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
]);

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Document indexing cancelled.');
    err.name = 'AbortError';
    throw err;
  }
}

async function loadJsZip(): Promise<typeof JSZip> {
  const mod = await import('jszip');
  return (mod.default ?? mod) as typeof JSZip;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export async function computeBufferSha256(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a hex if subtle crypto is unavailable in an unusual runtime
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < view.length; i++) {
    h1 ^= view[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= view[view.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Reconstructs readable line-ordered text from pdfjs-dist text items using Y-axis
 * line grouping and X-axis gap detection.
 */
export function reconstructPdfPageText(items: PdfTextItemLike[]): string {
  const positioned: Array<{ x: number; y: number; text: string; hasEOL: boolean }> = [];
  for (const item of items) {
    const text = item.str ?? '';
    if (!text && !item.hasEOL) continue;
    const x = Array.isArray(item.transform) ? (item.transform[4] ?? 0) : 0;
    const y = Array.isArray(item.transform) ? (item.transform[5] ?? 0) : 0;
    positioned.push({ x, y, text, hasEOL: Boolean(item.hasEOL) });
  }

  if (positioned.length === 0) return '';

  positioned.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: string[] = [];
  let currentLine = '';
  let currentY: number | null = null;
  let lastX = 0;

  for (const item of positioned) {
    if (currentY === null) {
      currentY = item.y;
      currentLine = item.text;
      lastX = item.x + item.text.length * 4;
    } else if (Math.abs(item.y - currentY) > 2.5) {
      lines.push(currentLine);
      currentY = item.y;
      currentLine = item.text;
      lastX = item.x + item.text.length * 4;
    } else {
      const gap = item.x - lastX;
      if (gap > 6 && !currentLine.endsWith(' ') && !item.text.startsWith(' ')) {
        currentLine += ' ';
      }
      currentLine += item.text;
      lastX = Math.max(lastX, item.x + item.text.length * 4);
    }

    if (item.hasEOL) {
      lines.push(currentLine);
      currentLine = '';
      currentY = null;
    }
  }

  if (currentLine) {
    lines.push(currentLine);
  }

  return lines.join('\n').trim();
}

function extractTextFromDocxXmlRegex(xml: string): string {
  const paragraphs: string[] = [];
  const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;

  for (let pMatch = pRegex.exec(xml); pMatch !== null; pMatch = pRegex.exec(xml)) {
    const inner = pMatch[1]
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n');

    const tokenRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|\n|\t/g;
    let line = '';
    for (let tMatch = tokenRegex.exec(inner); tMatch !== null; tMatch = tokenRegex.exec(inner)) {
      if (tMatch[1] !== undefined) {
        line += decodeXmlEntities(tMatch[1]);
      } else {
        line += tMatch[0];
      }
    }
    paragraphs.push(line);
  }

  return paragraphs.join('\n');
}

export function extractTextFromDocxXml(xml: string): string {
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xml, 'application/xml');
      const hasParseError = doc.getElementsByTagName('parsererror').length > 0;
      if (!hasParseError) {
        const paragraphs = Array.from(doc.getElementsByTagNameNS('*', 'p'));
        if (paragraphs.length > 0) {
          return paragraphs
            .map((p) => {
              let out = '';
              const walk = (node: Node) => {
                if (node.nodeType !== 1) return;
                const el = node as Element;
                const local = el.localName;
                if (local === 't') {
                  out += el.textContent ?? '';
                  return;
                }
                if (local === 'br' || local === 'cr') {
                  out += '\n';
                  return;
                }
                if (local === 'tab') {
                  out += '\t';
                  return;
                }
                for (let i = 0; i < el.childNodes.length; i++) {
                  walk(el.childNodes[i]);
                }
              };
              walk(p);
              return out;
            })
            .join('\n');
        }
      }
    } catch {
      // Fallback to regex extractor
    }
  }

  return extractTextFromDocxXmlRegex(xml);
}

function findCleanSplitIndex(text: string, maxLen: number): number {
  if (text.length <= maxLen) return text.length;
  const minAccept = Math.floor(maxLen * 0.65);

  const paraBreak = text.lastIndexOf('\n\n', maxLen);
  if (paraBreak >= minAccept) return paraBreak;

  const lineBreak = text.lastIndexOf('\n', maxLen);
  if (lineBreak >= minAccept) return lineBreak;

  const sentenceBreak = Math.max(
    text.lastIndexOf('. ', maxLen),
    text.lastIndexOf('? ', maxLen),
    text.lastIndexOf('! ', maxLen)
  );
  if (sentenceBreak >= minAccept) return sentenceBreak + 1;

  const wordBreak = text.lastIndexOf(' ', maxLen);
  if (wordBreak >= minAccept) return wordBreak;

  return maxLen;
}

function extractOverlapTail(text: string, overlapChars: number): string {
  if (overlapChars <= 0 || text.length <= overlapChars) {
    return text.trim();
  }
  const rawTail = text.slice(-overlapChars);
  const firstSpace = rawTail.indexOf(' ');
  if (firstSpace > 0 && firstSpace < Math.floor(overlapChars * 0.5)) {
    return rawTail.slice(firstSpace + 1).trim();
  }
  return rawTail.trim();
}

/**
 * Splits page-tagged document text into ~550-token (~2,200 char) chunks with
 * ~100-char overlap while preserving exact `pageStart` and `pageEnd` bounds.
 */
export function chunkDocumentPages(
  docId: string,
  pages: DocumentPageText[],
  options?: { targetChunkChars?: number; overlapChars?: number }
): DocumentChunk[] {
  const targetChars = Math.max(200, options?.targetChunkChars ?? TARGET_CHUNK_CHARS);
  const overlapChars = Math.max(
    0,
    Math.min(Math.floor(targetChars / 3), options?.overlapChars ?? CHUNK_OVERLAP_CHARS)
  );

  const chunks: DocumentChunk[] = [];
  let chunkIndex = 0;

  let bufParts: Array<{ page: number; text: string }> = [];
  let bufChars = 0;

  const flushBuffer = (): void => {
    if (bufParts.length === 0) return;
    const pageStart = bufParts[0].page;
    const pageEnd = bufParts[bufParts.length - 1].page;

    const mergedText =
      bufParts.length === 1
        ? bufParts[0].text.trim()
        : bufParts.map((part) => `[Page ${part.page}]\n${part.text.trim()}`).join('\n\n');

    if (mergedText.length > 0) {
      chunks.push({
        id: `${docId}:c${chunkIndex++}`,
        pageStart,
        pageEnd,
        text: mergedText,
        estTokens: estimateTokens(mergedText),
      });
    }
    bufParts = [];
    bufChars = 0;
  };

  for (const page of pages) {
    const trimmed = page.text.trim();
    if (!trimmed) continue;

    // Single long page: flush any pending small pages, then split with overlap on exact page bounds.
    if (trimmed.length > targetChars) {
      flushBuffer();
      let cursor = 0;
      let prevTail = '';
      while (cursor < trimmed.length) {
        const prefix = prevTail ? `${prevTail}\n` : '';
        const avail = Math.max(120, targetChars - prefix.length);
        const remaining = trimmed.slice(cursor);
        const splitLen = findCleanSplitIndex(remaining, avail);
        const slice = remaining.slice(0, splitLen).trim();
        const chunkText = `${prefix}${slice}`.trim();

        if (chunkText.length > 0) {
          chunks.push({
            id: `${docId}:c${chunkIndex++}`,
            pageStart: page.page,
            pageEnd: page.page,
            text: chunkText,
            estTokens: estimateTokens(chunkText),
          });
        }

        if (cursor + splitLen >= trimmed.length) {
          break;
        }
        prevTail = extractOverlapTail(slice, overlapChars);
        cursor += splitLen;
        while (cursor < trimmed.length && /\s/.test(trimmed[cursor])) {
          cursor++;
        }
      }
      continue;
    }

    // Small/normal page: pack together with neighbor pages while staying within targetChars.
    // Flush cleanly on page boundary rather than bleeding a prior page's tail into a new page
    // so pageStart/pageEnd citations remain exact.
    if (bufChars > 0 && bufChars + trimmed.length + 16 > targetChars) {
      flushBuffer();
    }

    bufParts.push({ page: page.page, text: trimmed });
    bufChars += trimmed.length;
  }

  flushBuffer();
  return chunks;
}

interface PdfOutlineNodeLike {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfOutlineNodeLike[];
}

interface PdfDocOutlineLike {
  numPages: number;
  getOutline: () => Promise<PdfOutlineNodeLike[] | null>;
  getDestination: (dest: string) => Promise<unknown[] | null>;
  getPageIndex: (ref: unknown) => Promise<number>;
}

/**
 * Extracts a flat table of contents from a `pdfjs-dist` document safely,
 * swallowing any malformed destinations so indexing never fails.
 */
export async function extractPdfOutlineSafe(
  pdfDoc: PdfDocOutlineLike
): Promise<DocumentOutlineItem[]> {
  let rawOutline: PdfOutlineNodeLike[] | null = null;
  try {
    rawOutline = await pdfDoc.getOutline();
  } catch {
    return [];
  }
  if (!Array.isArray(rawOutline) || rawOutline.length === 0) {
    return [];
  }

  const results: DocumentOutlineItem[] = [];
  const MAX_OUTLINE_ITEMS = 200;

  const walk = async (nodes: PdfOutlineNodeLike[]): Promise<void> => {
    for (const node of nodes) {
      if (results.length >= MAX_OUTLINE_ITEMS) return;
      const title = typeof node?.title === 'string' ? node.title.replace(/\s+/g, ' ').trim() : '';
      if (title && node.dest) {
        try {
          let destArray: unknown[] | null = null;
          if (typeof node.dest === 'string') {
            destArray = await pdfDoc.getDestination(node.dest);
          } else if (Array.isArray(node.dest)) {
            destArray = node.dest;
          }
          if (Array.isArray(destArray) && destArray.length > 0 && destArray[0] != null) {
            const firstRef = destArray[0];
            let pageIndex: number | null = null;
            if (typeof firstRef === 'number' && Number.isInteger(firstRef)) {
              pageIndex = firstRef;
            } else {
              pageIndex = await pdfDoc.getPageIndex(firstRef);
            }
            if (
              typeof pageIndex === 'number' &&
              Number.isInteger(pageIndex) &&
              pageIndex >= 0 &&
              pageIndex < pdfDoc.numPages
            ) {
              results.push({ title, page: pageIndex + 1 });
            }
          }
        } catch {
          // Swallow malformed PDF destinations gracefully
        }
      }
      if (Array.isArray(node?.items) && node.items.length > 0) {
        await walk(node.items);
      }
    }
  };

  await walk(rawOutline);
  return results;
}

export async function indexPdfDocument(
  input: {
    docId: string;
    title: string;
    data: ArrayBuffer | Uint8Array;
    sha256?: string;
  },
  options?: DocumentIndexOptions
): Promise<DocumentTextIndex> {
  throwIfAborted(options?.signal);
  options?.onProgress?.({ stage: 'Loading PDF indexer...', percent: 5 });

  const bytes = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
  const sha256 = input.sha256 || (await computeBufferSha256(bytes));

  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }

  // Copy bytes because pdfjs-dist transfers the underlying ArrayBuffer to its worker.
  const workerData = new Uint8Array(bytes.byteLength);
  workerData.set(bytes);

  const loadingTask = pdfjs.getDocument({
    data: workerData,
    // Keep CSP-safe flags explicit across pdfjs-dist versions (v6 removed isEvalSupported from TS types)
    isEvalSupported: false,
    useSystemFonts: true,
  } as Parameters<typeof pdfjs.getDocument>[0]);

  const pdfDoc = await loadingTask.promise;

  try {
    const totalPages = pdfDoc.numPages;
    const pagesToExtract = Math.min(totalPages, MAX_INDEX_PDF_PAGES);
    const pages: DocumentPageText[] = [];
    let totalChars = 0;

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum++) {
      throwIfAborted(options?.signal);
      options?.onProgress?.({
        stage: `Indexing PDF page ${pageNum}/${pagesToExtract}...`,
        percent: 10 + Math.round((pageNum / Math.max(1, pagesToExtract)) * 75),
        currentPage: pageNum,
        totalPages: pagesToExtract,
      });

      const page = await pdfDoc.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        const text = reconstructPdfPageText(content.items as PdfTextItemLike[]);
        pages.push({
          page: pageNum,
          text,
          charCount: text.length,
        });
        totalChars += text.length;
      } finally {
        try {
          page.cleanup();
        } catch {
          // Ignore page cleanup errors
        }
      }
    }

    options?.onProgress?.({ stage: 'Extracting table of contents...', percent: 90 });
    const outline = await extractPdfOutlineSafe(pdfDoc as unknown as PdfDocOutlineLike);
    const chunks = chunkDocumentPages(input.docId, pages);

    options?.onProgress?.({ stage: 'Index ready', percent: 100 });

    return {
      docId: input.docId,
      title: input.title,
      sha256,
      pageCount: totalPages,
      totalChars,
      pages,
      outline,
      chunks,
      indexedAt: Date.now(),
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

function paginatePlainText(
  text: string,
  extractMarkdownHeadings = false
): { pages: DocumentPageText[]; outline: DocumentOutlineItem[] } {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return {
      pages: [{ page: 1, text: '', charCount: 0 }],
      outline: [],
    };
  }

  const pages: DocumentPageText[] = [];
  const outline: DocumentOutlineItem[] = [];
  let cursor = 0;
  let pageNum = 1;

  while (cursor < normalized.length) {
    const remaining = normalized.slice(cursor);
    const splitLen =
      remaining.length <= SYNTHETIC_PAGE_CHARS
        ? remaining.length
        : findCleanSplitIndex(remaining, SYNTHETIC_PAGE_CHARS);
    const pageText = remaining.slice(0, splitLen).trim();

    if (extractMarkdownHeadings) {
      const headingRegex = /^(#{1,3})\s+(.+?)\s*$/gm;
      for (let m = headingRegex.exec(pageText); m !== null; m = headingRegex.exec(pageText)) {
        const headingTitle = m[2].replace(/#+\s*$/, '').trim();
        if (headingTitle) {
          outline.push({ title: headingTitle, page: pageNum });
        }
      }
    }

    pages.push({
      page: pageNum,
      text: pageText,
      charCount: pageText.length,
    });
    pageNum++;
    cursor += splitLen;
    while (cursor < normalized.length && /\s/.test(normalized[cursor])) {
      cursor++;
    }
  }

  return { pages, outline };
}

export async function indexDocxDocument(
  input: {
    docId: string;
    title: string;
    data: ArrayBuffer | Uint8Array;
    sha256?: string;
  },
  options?: DocumentIndexOptions
): Promise<DocumentTextIndex> {
  throwIfAborted(options?.signal);
  options?.onProgress?.({ stage: 'Reading DOCX archive...', percent: 20 });

  const bytes = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
  const sha256 = input.sha256 || (await computeBufferSha256(bytes));

  const JSZipLib = await loadJsZip();
  const zip = await JSZipLib.loadAsync(bytes);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Invalid DOCX document: missing word/document.xml.');
  }

  const xmlBytes = await docEntry.async('uint8array');
  if (xmlBytes.byteLength > MAX_DOCX_INDEX_XML_BYTES) {
    throw new Error('DOCX word/document.xml exceeds 10 MB indexing limit.');
  }

  throwIfAborted(options?.signal);
  options?.onProgress?.({ stage: 'Extracting DOCX text...', percent: 65 });

  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  const plainText = extractTextFromDocxXml(xml);
  const { pages, outline } = paginatePlainText(plainText, false);
  const chunks = chunkDocumentPages(input.docId, pages);
  const totalChars = pages.reduce((acc, p) => acc + p.charCount, 0);

  options?.onProgress?.({ stage: 'Index ready', percent: 100 });

  return {
    docId: input.docId,
    title: input.title,
    sha256,
    pageCount: pages.length,
    totalChars,
    pages,
    outline,
    chunks,
    indexedAt: Date.now(),
  };
}

export async function indexTextDocument(input: {
  docId: string;
  title: string;
  text: string;
  isMarkdown?: boolean;
  sha256?: string;
}): Promise<DocumentTextIndex> {
  const bytes = new TextEncoder().encode(input.text);
  const sha256 = input.sha256 || (await computeBufferSha256(bytes));
  const { pages, outline } = paginatePlainText(input.text, Boolean(input.isMarkdown));
  const chunks = chunkDocumentPages(input.docId, pages);
  const totalChars = pages.reduce((acc, p) => acc + p.charCount, 0);

  return {
    docId: input.docId,
    title: input.title,
    sha256,
    pageCount: pages.length,
    totalChars,
    pages,
    outline,
    chunks,
    indexedAt: Date.now(),
  };
}

export async function indexImageDocument(
  input: {
    docId: string;
    title: string;
    blob?: Blob;
    sha256?: string;
    runOcr?: boolean;
  },
  options?: DocumentIndexOptions
): Promise<DocumentTextIndex> {
  throwIfAborted(options?.signal);
  let sha256 = input.sha256;
  if (!sha256 && input.blob) {
    sha256 = await computeBufferSha256(await input.blob.arrayBuffer());
  }
  sha256 = sha256 || '';

  if (input.runOcr && input.blob) {
    const ocr = await runOcrOnImage(input.blob, {
      signal: options?.signal,
      onProgress: (p) => options?.onProgress?.({ stage: p.stage, percent: p.percent }),
    });
    const text = ocr.text.trim();
    const pages: DocumentPageText[] = [{ page: 1, text, charCount: text.length, ocrUsed: true }];
    const chunks = chunkDocumentPages(input.docId, pages);
    return {
      docId: input.docId,
      title: input.title,
      sha256,
      pageCount: 1,
      totalChars: text.length,
      pages,
      outline: [],
      chunks,
      indexedAt: Date.now(),
    };
  }

  return {
    docId: input.docId,
    title: input.title,
    sha256,
    pageCount: 1,
    totalChars: 0,
    pages: [{ page: 1, text: '', charCount: 0, ocrUsed: false }],
    outline: [],
    chunks: [],
    indexedAt: Date.now(),
  };
}

/**
 * Runs on-demand OCR via `ocrService.ts` for a single page (e.g., scanned PDF page
 * or uploaded diagram) and returns an updated `DocumentTextIndex` with rebuilt chunks.
 */
export async function runOcrOnDocumentPage(
  index: DocumentTextIndex,
  pageNumber: number,
  imageOrCanvas: Blob | HTMLCanvasElement,
  options?: DocumentIndexOptions
): Promise<DocumentTextIndex> {
  throwIfAborted(options?.signal);
  const ocr = await runOcrOnImage(imageOrCanvas, {
    signal: options?.signal,
    onProgress: (p) => options?.onProgress?.({ stage: p.stage, percent: p.percent }),
  });
  const text = ocr.text.trim();

  const updatedPages = index.pages.map((p) => ({ ...p }));
  const existingIdx = updatedPages.findIndex((p) => p.page === pageNumber);
  const nextPage: DocumentPageText = {
    page: pageNumber,
    text,
    charCount: text.length,
    ocrUsed: true,
  };
  if (existingIdx >= 0) {
    updatedPages[existingIdx] = nextPage;
  } else {
    updatedPages.push(nextPage);
    updatedPages.sort((a, b) => a.page - b.page);
  }

  const chunks = chunkDocumentPages(index.docId, updatedPages);
  const totalChars = updatedPages.reduce((acc, p) => acc + p.charCount, 0);

  return {
    ...index,
    pageCount: Math.max(index.pageCount, pageNumber),
    totalChars,
    pages: updatedPages,
    chunks,
    indexedAt: Date.now(),
  };
}

export async function indexDocumentFile(
  input: IndexDocumentFileInput,
  options?: DocumentIndexOptions
): Promise<DocumentTextIndex> {
  const ext = input.ext.toLowerCase();

  if (ext === '.pdf') {
    const bytes =
      input.data instanceof Blob
        ? await input.data.arrayBuffer()
        : typeof input.data === 'string'
          ? new TextEncoder().encode(input.data)
          : input.data;
    return indexPdfDocument(
      { docId: input.docId, title: input.title, data: bytes, sha256: input.sha256 },
      options
    );
  }

  if (ext === '.docx') {
    const bytes =
      input.data instanceof Blob
        ? await input.data.arrayBuffer()
        : typeof input.data === 'string'
          ? new TextEncoder().encode(input.data)
          : input.data;
    return indexDocxDocument(
      { docId: input.docId, title: input.title, data: bytes, sha256: input.sha256 },
      options
    );
  }

  if (ext === '.md' || ext === '.txt') {
    let text: string;
    if (typeof input.data === 'string') {
      text = input.data;
    } else if (input.data instanceof Blob) {
      text = await input.data.text();
    } else {
      text = new TextDecoder('utf-8').decode(input.data);
    }
    return indexTextDocument({
      docId: input.docId,
      title: input.title,
      text,
      isMarkdown: ext === '.md',
      sha256: input.sha256,
    });
  }

  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') {
    let blob: Blob | undefined;
    if (input.data instanceof Blob) {
      blob = input.data;
    } else if (input.data instanceof Uint8Array) {
      const copy = new Uint8Array(input.data.byteLength);
      copy.set(input.data);
      blob = new Blob([copy.buffer], { type: input.mime || 'image/png' });
    } else if (input.data instanceof ArrayBuffer) {
      blob = new Blob([input.data], { type: input.mime || 'image/png' });
    }
    return indexImageDocument(
      {
        docId: input.docId,
        title: input.title,
        blob,
        sha256: input.sha256,
        runOcr: Boolean(input.runImageOcr),
      },
      options
    );
  }

  throw new Error(`Unsupported document extension for indexing: ${ext}`);
}

// -----------------------------------------------------------------------------
// BM25 / TF-IDF Hybrid Context Selector (Client-Side, <= 12k tokens default)
// -----------------------------------------------------------------------------

function tokenizeForSearch(text: string): string[] {
  if (!text) return [];
  // Split camelCase / PascalCase and snake_case so C++ identifiers like `dijkstraShortestPath` match prose
  const expanded = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-/.:()[\]{}<>,;'"`!?+=*&|^~\\]/g, ' ')
    .toLowerCase();

  const rawTokens = expanded.split(/\s+/);
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    if (tok.length < 2) continue;
    if (STOPWORDS.has(tok)) continue;
    tokens.push(tok);
  }
  return tokens;
}

function buildQueryTermWeights(
  query: string,
  activeCodeIdentifiers?: string[]
): Map<string, number> {
  const weights = new Map<string, number>();

  for (const tok of tokenizeForSearch(query)) {
    weights.set(tok, (weights.get(tok) ?? 0) + 1.0);
  }

  if (Array.isArray(activeCodeIdentifiers)) {
    for (const ident of activeCodeIdentifiers) {
      const normalizedFull = ident.trim().toLowerCase();
      if (normalizedFull.length >= 2 && !STOPWORDS.has(normalizedFull)) {
        weights.set(normalizedFull, (weights.get(normalizedFull) ?? 0) + 0.7);
      }
      for (const part of tokenizeForSearch(ident)) {
        if (part !== normalizedFull) {
          weights.set(part, (weights.get(part) ?? 0) + 0.5);
        }
      }
    }
  }

  return weights;
}

function scoreChunksBm25(
  chunks: DocumentChunk[],
  termWeights: Map<string, number>
): Map<string, number> {
  const scores = new Map<string, number>();
  if (chunks.length === 0 || termWeights.size === 0) {
    return scores;
  }

  const k1 = 1.5;
  const b = 0.75;
  const N = chunks.length;

  const tokenizedDocs: Array<{ id: string; tf: Map<string, number>; len: number }> = [];
  const docFreq = new Map<string, number>();
  let totalLen = 0;

  for (const chunk of chunks) {
    const tokens = tokenizeForSearch(chunk.text);
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    for (const uniqueTerm of tf.keys()) {
      docFreq.set(uniqueTerm, (docFreq.get(uniqueTerm) ?? 0) + 1);
    }
    tokenizedDocs.push({ id: chunk.id, tf, len: tokens.length });
    totalLen += tokens.length;
  }

  const avgdl = Math.max(1, totalLen / N);

  for (const doc of tokenizedDocs) {
    let score = 0;
    for (const [term, queryWeight] of termWeights.entries()) {
      const f = doc.tf.get(term) ?? 0;
      if (f === 0) continue;
      const df = docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const tfNorm = (f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.len) / avgdl));
      score += queryWeight * idf * tfNorm;
    }
    scores.set(doc.id, score);
  }

  return scores;
}

export function formatCoveredPageLabel(
  chunks: Array<{ pageStart: number; pageEnd: number }>,
  totalPages: number
): string {
  if (chunks.length === 0) {
    return totalPages > 0 ? `0 of ${totalPages} pp.` : 'empty';
  }
  const ranges = chunks
    .map((c) => [Math.max(1, c.pageStart), Math.max(c.pageStart, c.pageEnd)] as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [];
  for (const [start, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (!prev || start > prev[1] + 1) {
      merged.push([start, end]);
    } else if (end > prev[1]) {
      prev[1] = end;
    }
  }

  const formatted = merged.map(([s, e]) => (s === e ? `${s}` : `${s}–${e}`));
  const isSinglePage = merged.length === 1 && merged[0][0] === merged[0][1];
  return `${isSinglePage ? 'p.' : 'pp.'} ${formatted.join(', ')}`;
}

function trimOutlineToBudget(
  outline: DocumentOutlineItem[],
  budgetTokens: number
): { items: DocumentOutlineItem[]; usedTokens: number } {
  if (!outline || outline.length === 0 || budgetTokens <= 0) {
    return { items: [], usedTokens: 0 };
  }
  const selected: DocumentOutlineItem[] = [];
  let usedTokens = 0;
  for (const item of outline) {
    const cost = estimateTokens(`${item.title} (p.${item.page})\n`);
    if (usedTokens + cost > budgetTokens) break;
    selected.push(item);
    usedTokens += cost;
  }
  return { items: selected, usedTokens };
}

function getEffectiveDocChunks(index: DocumentTextIndex): DocumentChunk[] {
  if (index.chunks.length > 0) {
    return index.chunks;
  }
  if (index.pages.some((p) => p.text.trim().length > 0)) {
    return chunkDocumentPages(index.docId, index.pages);
  }
  return [];
}

function computeDocVerbatimChunks(
  index: DocumentTextIndex
): Array<{ pageStart: number; pageEnd: number; text: string; estTokens: number }> {
  const nonEmptyPages = index.pages.filter((p) => p.text.trim().length > 0);
  if (nonEmptyPages.length > 0) {
    return nonEmptyPages.map((p) => {
      const text = `[Page ${p.page}]\n${p.text.trim()}`;
      return {
        pageStart: p.page,
        pageEnd: p.page,
        text,
        estTokens: estimateTokens(text),
      };
    });
  }
  return index.chunks.map((c) => ({
    pageStart: c.pageStart,
    pageEnd: c.pageEnd,
    text: c.text,
    estTokens: c.estTokens || estimateTokens(c.text),
  }));
}

function allocateDocBudgets(
  indexes: DocumentTextIndex[],
  docSizes: number[],
  maxTotalTokens: number,
  activeDocId?: string,
  selectionDocId?: string
): number[] {
  const count = indexes.length;
  if (count === 1) {
    return [maxTotalTokens];
  }

  // Weight each document by its size (capped so one massive book doesn't starve a lab sheet),
  // with a mild boost for the actively viewed or quoted document.
  const weights = indexes.map((doc, i) => {
    const base = Math.max(400, Math.min(docSizes[i], 20_000));
    const boost = doc.docId === selectionDocId || doc.docId === activeDocId ? 1.35 : 1.0;
    return base * boost;
  });

  const budgets = new Array<number>(count).fill(0);
  const needs = docSizes.map((s) => Math.max(1, s));
  const unsatisfied = new Set<number>(indexes.map((_, i) => i));
  let remaining = maxTotalTokens;

  // Water-filling proportional split: small docs receive what they actually need,
  // and unused budget flows back to larger docs.
  while (remaining > 0 && unsatisfied.size > 0) {
    let totalWeight = 0;
    for (const i of unsatisfied) {
      totalWeight += weights[i];
    }
    if (totalWeight <= 0) break;

    let progress = false;
    for (const i of Array.from(unsatisfied)) {
      const share = Math.max(1, Math.floor((remaining * weights[i]) / totalWeight));
      const stillNeeded = needs[i] - budgets[i];
      if (stillNeeded <= share) {
        budgets[i] += stillNeeded;
        remaining -= stillNeeded;
        unsatisfied.delete(i);
        progress = true;
      }
    }

    if (!progress) {
      let distributed = 0;
      const list = Array.from(unsatisfied);
      for (let k = 0; k < list.length; k++) {
        const i = list[k];
        const share =
          k === list.length - 1
            ? remaining - distributed
            : Math.floor((remaining * weights[i]) / totalWeight);
        budgets[i] += Math.max(0, share);
        distributed += Math.max(0, share);
      }
      remaining = 0;
      break;
    }
  }

  return budgets;
}

/**
 * Selects optimal page-tagged document context chunks for AI prompts within a
 * strict token budget (`maxTotalTokens`, default 12,000).
 *
 * - Small documents (`<= 8,000` est. tokens & within their allocated budget) are packed verbatim.
 * - Large documents reserve budget for outline (~400 tok), active viewport `P ± 1` + selection
 *   quote (~1,500 tok), and fill the remaining budget with top-K BM25 chunks over
 *   `query + activeCodeIdentifiers`, re-sorted by page order.
 * - Multiple pinned documents split the total budget proportionally.
 */
export function selectDocumentContextChunks(
  input: SelectDocumentContextInput
): DocumentContextExcerpt[] {
  const indexes = input.indexes ?? [];
  if (indexes.length === 0) return [];

  const maxTotalTokens = Math.max(200, input.maxTotalTokens ?? DEFAULT_MAX_CONTEXT_TOKENS);
  const termWeights = buildQueryTermWeights(input.query ?? '', input.activeCodeIdentifiers);

  const verbatimSets = indexes.map((doc) => computeDocVerbatimChunks(doc));
  const verbatimSizes = verbatimSets.map((set, i) => {
    const chunkTokens = set.reduce((sum, c) => sum + c.estTokens, 0);
    const selTokens =
      input.selectionQuote?.docId === indexes[i].docId
        ? estimateTokens(input.selectionQuote.text)
        : 0;
    return chunkTokens + selTokens;
  });

  const budgets = allocateDocBudgets(
    indexes,
    verbatimSizes,
    maxTotalTokens,
    input.activeDocViewport?.docId,
    input.selectionQuote?.docId
  );

  const excerpts: DocumentContextExcerpt[] = [];
  let runningTotalTokens = 0;

  for (let i = 0; i < indexes.length; i++) {
    const doc = indexes[i];
    const remainingGlobal = Math.max(0, maxTotalTokens - runningTotalTokens);
    const docBudget = Math.min(budgets[i], remainingGlobal);

    const matchingSelection =
      input.selectionQuote && input.selectionQuote.docId === doc.docId && input.selectionQuote.text.trim()
        ? {
            page: input.selectionQuote.page,
            text: input.selectionQuote.text.trim(),
          }
        : undefined;

    const verbatim = verbatimSets[i];
    const verbatimTokens = verbatim.reduce((sum, c) => sum + c.estTokens, 0);

    // Case 1: Small doc fits verbatim (<= 8k tokens AND <= allocated docBudget)
    const selectionTokensRaw = matchingSelection ? estimateTokens(matchingSelection.text) : 0;
    if (
      verbatimTokens <= SMALL_DOC_VERBATIM_THRESHOLD_TOKENS &&
      verbatimTokens + selectionTokensRaw <= docBudget
    ) {
      const outlineBudget = Math.min(
        OUTLINE_BUDGET_TOKENS,
        Math.max(0, docBudget - verbatimTokens - selectionTokensRaw)
      );
      const trimmedOutline = trimOutlineToBudget(doc.outline, outlineBudget);
      const usedTokens = verbatimTokens + selectionTokensRaw + trimmedOutline.usedTokens;
      runningTotalTokens += usedTokens;

      const packedChunks = verbatim.map(({ pageStart, pageEnd, text }) => ({
        pageStart,
        pageEnd,
        text,
      }));

      excerpts.push({
        docId: doc.docId,
        title: doc.title,
        totalPages: doc.pageCount,
        ...(matchingSelection ? { selection: matchingSelection } : {}),
        ...(trimmedOutline.items.length > 0 ? { outline: trimmedOutline.items } : {}),
        chunks: packedChunks,
        truncated: false,
        coveredPageLabel: formatCoveredPageLabel(packedChunks, doc.pageCount),
        estTokens: usedTokens,
      });
      continue;
    }

    // Case 2: Large doc (or multi-doc constrained) -> Outline + Viewport (P ± 1) + Selection + BM25 Top-K
    const allChunks = getEffectiveDocChunks(doc);
    let usedTokens = 0;

    // 2a. Reserve ~400 tokens for TOC outline
    const outlineCap = Math.min(OUTLINE_BUDGET_TOKENS, Math.floor(docBudget * 0.15));
    const trimmedOutline = trimOutlineToBudget(doc.outline, outlineCap);
    usedTokens += trimmedOutline.usedTokens;

    // 2b. Reserve ~1,500 tokens for selection quote + active viewport (P, P-1, P+1)
    const viewportCap = Math.min(
      VIEWPORT_BUDGET_TOKENS,
      Math.max(0, Math.min(docBudget - usedTokens, Math.floor(docBudget * 0.45)))
    );
    let viewportUsed = 0;

    let finalSelection: { page: number; text: string } | undefined;
    if (matchingSelection && viewportCap > 0) {
      const maxSelChars = Math.max(80, Math.min(matchingSelection.text.length, viewportCap * 4));
      const clipped =
        matchingSelection.text.length > maxSelChars
          ? `${matchingSelection.text.slice(0, maxSelChars - 1)}…`
          : matchingSelection.text;
      finalSelection = { page: matchingSelection.page, text: clipped };
      viewportUsed += estimateTokens(clipped);
    }

    const chosenMap = new Map<string, DocumentChunk>();
    const activePage =
      input.activeDocViewport?.docId === doc.docId ? input.activeDocViewport.page : undefined;

    if (activePage !== undefined && viewportUsed < viewportCap) {
      const viewportCandidates = allChunks
        .filter((c) => c.pageStart <= activePage + 1 && c.pageEnd >= activePage - 1)
        .sort((a, b) => {
          const distA =
            activePage >= a.pageStart && activePage <= a.pageEnd
              ? 0
              : Math.min(Math.abs(a.pageStart - activePage), Math.abs(a.pageEnd - activePage));
          const distB =
            activePage >= b.pageStart && activePage <= b.pageEnd
              ? 0
              : Math.min(Math.abs(b.pageStart - activePage), Math.abs(b.pageEnd - activePage));
          return distA - distB || a.pageStart - b.pageStart;
        });

      for (const chunk of viewportCandidates) {
        const cost = chunk.estTokens || estimateTokens(chunk.text);
        if (viewportUsed + cost <= viewportCap && usedTokens + viewportUsed + cost <= docBudget) {
          chosenMap.set(chunk.id, chunk);
          viewportUsed += cost;
        }
      }
    }

    usedTokens += viewportUsed;

    // 2c. Score remaining chunks via BM25 over query + activeCodeIdentifiers
    const remainingBudget = Math.max(0, docBudget - usedTokens);
    const remainingChunks = allChunks.filter((c) => !chosenMap.has(c.id));

    if (remainingBudget > 0 && remainingChunks.length > 0) {
      const bm25Scores = scoreChunksBm25(allChunks, termWeights);
      const scored = remainingChunks
        .map((chunk) => ({ chunk, score: bm25Scores.get(chunk.id) ?? 0 }))
        .sort((a, b) => b.score - a.score || a.chunk.pageStart - b.chunk.pageStart);

      const hasPositiveScore = scored.some((item) => item.score > 0);

      if (hasPositiveScore) {
        for (const { chunk, score } of scored) {
          if (score <= 0) break;
          const cost = chunk.estTokens || estimateTokens(chunk.text);
          if (usedTokens + cost <= docBudget) {
            chosenMap.set(chunk.id, chunk);
            usedTokens += cost;
          }
        }
      }

      // If no BM25 hits or generous budget remains, evenly sample representative pages
      // (opening, middle, closing) so summary/broad prompts still have document coverage.
      if (chosenMap.size === 0 && remainingChunks.length > 0) {
        const step = Math.max(1, Math.floor(remainingChunks.length / 8));
        for (let idx = 0; idx < remainingChunks.length; idx += step) {
          const chunk = remainingChunks[idx];
          const cost = chunk.estTokens || estimateTokens(chunk.text);
          if (usedTokens + cost <= docBudget) {
            chosenMap.set(chunk.id, chunk);
            usedTokens += cost;
          } else {
            break;
          }
        }
      }

      // Last-resort clip if even the single top chunk exceeded remaining budget
      if (chosenMap.size === 0 && remainingChunks.length > 0 && docBudget - usedTokens >= 50) {
        const top = scored[0].chunk;
        const maxChars = Math.max(100, (docBudget - usedTokens) * 4);
        const clippedText = top.text.slice(0, maxChars);
        const clippedCost = estimateTokens(clippedText);
        chosenMap.set(top.id, {
          ...top,
          text: clippedText,
          estTokens: clippedCost,
        });
        usedTokens += clippedCost;
      }
    }

    // Re-sort all selected chunks strictly by page order for coherent reading
    const orderedChunks = Array.from(chosenMap.values())
      .sort((a, b) => a.pageStart - b.pageStart || a.pageEnd - b.pageEnd || a.id.localeCompare(b.id))
      .map(({ pageStart, pageEnd, text }) => ({ pageStart, pageEnd, text }));

    runningTotalTokens += usedTokens;

    excerpts.push({
      docId: doc.docId,
      title: doc.title,
      totalPages: doc.pageCount,
      ...(finalSelection ? { selection: finalSelection } : {}),
      ...(trimmedOutline.items.length > 0 ? { outline: trimmedOutline.items } : {}),
      chunks: orderedChunks,
      truncated: orderedChunks.length < allChunks.length,
      coveredPageLabel: formatCoveredPageLabel(orderedChunks, doc.pageCount),
      estTokens: usedTokens,
    });
  }

  return excerpts;
}
