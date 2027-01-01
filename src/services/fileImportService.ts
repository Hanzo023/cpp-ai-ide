import type JSZip from 'jszip';

async function loadJsZip(): Promise<typeof JSZip> {
  const mod = await import('jszip');
  return (mod.default ?? mod) as typeof JSZip;
}
import {
  DEFAULT_GEMINI_FAST_MODEL,
  getGeminiFallbackChain,
  isOverloadOrQuotaError,
  normalizeGeminiModel,
} from '@shared/geminiModels';
import type { SupportedLanguageId } from '@shared/types';
import { resolveApiUrl } from './apiClient';
import {
  applyOcrCppFixes,
  extractCppBlocks,
  inferLanguageFromFilename,
  normalizeCppText,
} from './cppCodeExtractor';
import { runOcrOnImage } from './ocrService';

export type ImportConfidence = 'exact' | 'heuristic' | 'ocr' | 'ai_byok';

export interface ImportedCodeItem {
  filename: string;
  content: string;
  language: SupportedLanguageId;
  confidence: ImportConfidence;
  warnings: string[];
  sourceKind: 'file' | 'zip' | 'docx' | 'pdf' | 'image' | 'drive_link';
}

export interface ImportProgress {
  stage: string;
  percent?: number;
}

export interface ImportOptions {
  onProgress?: (p: ImportProgress) => void;
  signal?: AbortSignal;
}

export interface ByokExtractOptions {
  mimeType: string;
  apiKey: string;
  model?: string;
  signal?: AbortSignal;
}

const DIRECT_SOURCE_EXTENSIONS = new Set([
  '.cpp',
  '.cc',
  '.cxx',
  '.c',
  '.h',
  '.hpp',
  '.py',
  '.js',
  '.ts',
  '.sql',
  '.html',
  '.css',
]);

const TEXT_DOC_EXTENSIONS = new Set(['.txt', '.md']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export const MAX_LOCAL_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_DOCX_XML_UNCOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_TEXT_PAGES = 50;
export const MAX_PDF_CANVAS_DIMENSION = 2400;

const MAX_ZIP_FILES = 50;
const MAX_ZIP_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_SCANNED_PDF_PAGES = 5;
const SCANNED_PDF_TEXT_THRESHOLD = 25;

function getExtension(filename: string): string {
  const base = (filename || '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? '' : base.slice(dotIdx);
}

function getBasename(filename: string): string {
  return (filename || 'imported.cpp').split(/[\\/]/).pop() || 'imported.cpp';
}

function replaceExtension(filename: string, ext: string): string {
  const base = getBasename(filename);
  const dotIdx = base.lastIndexOf('.');
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  return `${stem}${ext}`;
}

function extensionForLanguage(language: SupportedLanguageId): string {
  switch (language) {
    case 'c':
      return '.c';
    case 'python':
      return '.py';
    case 'javascript':
      return '.js';
    case 'typescript':
      return '.ts';
    case 'sql':
      return '.sql';
    case 'html':
      return '.html';
    case 'css':
      return '.css';
    default:
      return '.cpp';
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Import cancelled.');
    err.name = 'AbortError';
    throw err;
  }
}

function isUnsafeZipPath(entryPath: string): boolean {
  if (!entryPath || entryPath.includes('\0')) return true;
  if (entryPath.startsWith('/') || entryPath.startsWith('\\')) return true;
  if (/^[A-Za-z]:/.test(entryPath)) return true;
  const segments = entryPath.split(/[\\/]/);
  return segments.some((seg) => seg === '..');
}

function isIgnoredZipEntry(entryPath: string): boolean {
  const normalized = entryPath.replace(/\\/g, '/');
  return (
    normalized.startsWith('__MACOSX/') ||
    normalized.includes('/__MACOSX/') ||
    normalized.endsWith('/.DS_Store') ||
    normalized === '.DS_Store'
  );
}

export function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (entity.startsWith('#x')) {
          const code = Number.parseInt(entity.slice(2), 16);
          return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : full;
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10);
          return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : full;
        }
        return full;
    }
  });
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

function extractTextFromDocxXml(xml: string): string {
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

function blocksToItems(
  blocks: ReturnType<typeof extractCppBlocks>,
  sourceFilename: string,
  sourceKind: ImportedCodeItem['sourceKind'],
  baseWarnings: string[] = []
): ImportedCodeItem[] {
  if (blocks.length === 0) {
    return [
      {
        filename: replaceExtension(sourceFilename, '.cpp'),
        content: '',
        language: 'cpp',
        confidence: 'heuristic',
        warnings: [...baseWarnings, 'No code content could be extracted from this file.'],
        sourceKind,
      },
    ];
  }

  return blocks.map((block, index) => {
    const ext = extensionForLanguage(block.language);
    const stem = getBasename(sourceFilename).replace(/\.[^.]+$/, '') || 'imported';
    const filename = blocks.length === 1 ? `${stem}${ext}` : `${stem}_part${index + 1}${ext}`;
    const warnings = [...baseWarnings];
    if (block.confidence === 'heuristic') {
      warnings.push('Extracted heuristically — review code and formatting before compiling.');
    }
    return {
      filename,
      content: block.code,
      language: block.language,
      confidence: block.confidence,
      warnings,
      sourceKind,
    };
  });
}

interface NestedDecompressionBudget {
  remainingBytes: number;
  onBytesDecompressed?: (bytes: number) => void;
}

function docxSizeLimitError(): Error {
  return new Error(
    `DOCX word/document.xml exceeds the ${Math.round(MAX_DOCX_XML_UNCOMPRESSED_BYTES / (1024 * 1024))} MB uncompressed size limit.`
  );
}

async function importDocxBytes(
  bytes: ArrayBuffer | Uint8Array,
  filename: string,
  sourceKind: ImportedCodeItem['sourceKind'],
  options?: ImportOptions,
  budget?: NestedDecompressionBudget
): Promise<ImportedCodeItem[]> {
  options?.onProgress?.({ stage: 'Reading DOCX document...', percent: 25 });
  throwIfAborted(options?.signal);

  const JSZipLib = await loadJsZip();
  const zip = await JSZipLib.loadAsync(bytes);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Invalid DOCX archive: missing word/document.xml.');
  }

  const maxXmlBytes =
    budget !== undefined
      ? Math.max(0, Math.min(MAX_DOCX_XML_UNCOMPRESSED_BYTES, budget.remainingBytes))
      : MAX_DOCX_XML_UNCOMPRESSED_BYTES;
  const limitErrorFactory =
    budget !== undefined && budget.remainingBytes < MAX_DOCX_XML_UNCOMPRESSED_BYTES
      ? zipSizeLimitError
      : docxSizeLimitError;

  const xmlBytes = await readZipEntryBytes(
    docEntry,
    maxXmlBytes,
    options?.signal,
    limitErrorFactory
  );
  budget?.onBytesDecompressed?.(xmlBytes.byteLength);

  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  const text = extractTextFromDocxXml(xml);
  const blocks = extractCppBlocks(text);

  options?.onProgress?.({ stage: 'Done', percent: 100 });
  return blocksToItems(blocks, filename, sourceKind);
}

interface PdfTextItemLike {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

function reconstructPdfPageText(items: PdfTextItemLike[]): string {
  const positioned: Array<{ x: number; y: number; text: string; hasEOL: boolean }> = [];
  for (const item of items) {
    const text = item.str ?? '';
    if (!text && !item.hasEOL) continue;
    const x = Array.isArray(item.transform) ? item.transform[4] ?? 0 : 0;
    const y = Array.isArray(item.transform) ? item.transform[5] ?? 0 : 0;
    positioned.push({ x, y, text, hasEOL: Boolean(item.hasEOL) });
  }

  if (positioned.length === 0) return '';

  // Sort top-to-bottom (descending Y), grouping items within 2.5 units on the same line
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

  return lines.join('\n');
}

async function importPdfBytes(
  bytes: ArrayBuffer | Uint8Array,
  filename: string,
  sourceKind: ImportedCodeItem['sourceKind'],
  options?: ImportOptions
): Promise<ImportedCodeItem[]> {
  options?.onProgress?.({ stage: 'Loading PDF parser...', percent: 15 });
  throwIfAborted(options?.signal);

  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();

  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;

  try {
    const pagesToExtract = Math.min(doc.numPages, MAX_PDF_TEXT_PAGES);
    const pageTexts: string[] = [];
    const baseWarnings: string[] = [];
    if (doc.numPages > MAX_PDF_TEXT_PAGES) {
      baseWarnings.push(
        `PDF contains ${doc.numPages} pages; text extraction was capped at the first ${MAX_PDF_TEXT_PAGES} pages.`
      );
    }

    for (let pageNum = 1; pageNum <= pagesToExtract; pageNum++) {
      throwIfAborted(options?.signal);
      options?.onProgress?.({
        stage: `Extracting text from PDF page ${pageNum}/${pagesToExtract}...`,
        percent: 20 + Math.round((pageNum / Math.max(1, pagesToExtract)) * 40),
      });

      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      pageTexts.push(reconstructPdfPageText(content.items as PdfTextItemLike[]));
    }

    const combinedText = normalizeCppText(pageTexts.join('\n\n'));

    // Scanned PDF fallback: render up to 5 pages to canvas and run OCR
    if (combinedText.length < SCANNED_PDF_TEXT_THRESHOLD) {
      if (typeof document === 'undefined') {
        return [
          {
            filename: replaceExtension(filename, '.cpp'),
            content: '',
            language: 'cpp',
            confidence: 'ocr',
            warnings: ['Scanned PDF detected (<25 text chars), but OCR requires a browser canvas environment.'],
            sourceKind,
          },
        ];
      }

      const pagesToOcr = Math.min(doc.numPages, MAX_SCANNED_PDF_PAGES);
      const ocrPages: string[] = [];
      const warnings: string[] = [
        `Scanned PDF detected — OCR ran on ${pagesToOcr} of ${doc.numPages} page(s).`,
      ];
      if (doc.numPages > MAX_SCANNED_PDF_PAGES) {
        warnings.push(`Only the first ${MAX_SCANNED_PDF_PAGES} pages were scanned.`);
      }

      let lowestConfidence = 100;
      for (let pageNum = 1; pageNum <= pagesToOcr; pageNum++) {
        throwIfAborted(options?.signal);
        const page = await doc.getPage(pageNum);
        const baseViewport = page.getViewport({ scale: 2 });
        const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
        const boundedScale =
          maxDim > MAX_PDF_CANVAS_DIMENSION ? (2 * MAX_PDF_CANVAS_DIMENSION) / maxDim : 2;
        const viewport =
          boundedScale < 2 ? page.getViewport({ scale: boundedScale }) : baseViewport;
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(
          MAX_PDF_CANVAS_DIMENSION,
          Math.max(1, Math.round(viewport.width))
        );
        canvas.height = Math.min(
          MAX_PDF_CANVAS_DIMENSION,
          Math.max(1, Math.round(viewport.height))
        );

        await page.render({ canvas, viewport }).promise;

        const ocrResult = await runOcrOnImage(canvas, {
          signal: options?.signal,
          onProgress: (p) => {
            const basePct = 55 + Math.round(((pageNum - 1) / pagesToOcr) * 40);
            const stepPct = p.percent ? Math.round((p.percent / 100) * (40 / pagesToOcr)) : 0;
            options?.onProgress?.({
              stage: `OCR page ${pageNum}/${pagesToOcr}: ${p.stage}`,
              percent: Math.min(98, basePct + stepPct),
            });
          },
        });

        lowestConfidence = Math.min(lowestConfidence, ocrResult.confidence);
        ocrPages.push(ocrResult.text);
      }

      const { code, fixesApplied } = applyOcrCppFixes(ocrPages.join('\n\n'));
      if (fixesApplied.length > 0) {
        warnings.push(`Applied OCR fixes: ${fixesApplied.join(', ')}.`);
      }
      if (lowestConfidence < 65) {
        warnings.push(`Low OCR confidence (${Math.round(lowestConfidence)}%). Verify punctuation carefully.`);
      }

      options?.onProgress?.({ stage: 'Done', percent: 100 });
      return [
        {
          filename: replaceExtension(filename, '.cpp'),
          content: code,
          language: 'cpp',
          confidence: 'ocr',
          warnings,
          sourceKind,
        },
      ];
    }

    const blocks = extractCppBlocks(combinedText);
    options?.onProgress?.({ stage: 'Done', percent: 100 });
    return blocksToItems(blocks, filename, sourceKind, baseWarnings);
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

async function importImageBlob(
  blob: Blob,
  filename: string,
  sourceKind: ImportedCodeItem['sourceKind'],
  options?: ImportOptions
): Promise<ImportedCodeItem[]> {
  throwIfAborted(options?.signal);
  const ocrResult = await runOcrOnImage(blob, {
    signal: options?.signal,
    onProgress: options?.onProgress,
  });

  const { code, fixesApplied } = applyOcrCppFixes(ocrResult.text);
  const warnings: string[] = ['Extracted via offline OCR — review syntax and symbols before running.'];
  if (ocrResult.invertedDarkMode) {
    warnings.push('Auto-inverted dark-mode screenshot for OCR contrast.');
  }
  if (fixesApplied.length > 0) {
    warnings.push(`Applied conservative OCR fixes: ${fixesApplied.join(', ')}.`);
  }
  if (ocrResult.confidence < 65) {
    warnings.push(`Low OCR confidence (${Math.round(ocrResult.confidence)}%).`);
  }

  options?.onProgress?.({ stage: 'Done', percent: 100 });
  return [
    {
      filename: replaceExtension(filename, '.cpp'),
      content: code,
      language: 'cpp',
      confidence: 'ocr',
      warnings,
      sourceKind,
    },
  ];
}

interface ZipEntryInternal extends JSZip.JSZipObject {
  _data?: {
    uncompressedSize?: unknown;
  };
  internalStream?: (type: 'uint8array') => JSZip.JSZipStreamHelper<Uint8Array>;
}

function zipSizeLimitError(): Error {
  return new Error(
    `ZIP archive exceeds the ${Math.round(MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024))} MB uncompressed size limit.`
  );
}

function getDeclaredZipUncompressedSize(entry: JSZip.JSZipObject): number | null {
  const raw = (entry as ZipEntryInternal)._data?.uncompressedSize;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

function concatUint8Arrays(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function readZipEntryBytes(
  entry: JSZip.JSZipObject,
  maxBytes: number,
  signal?: AbortSignal,
  limitErrorFactory: () => Error = zipSizeLimitError
): Promise<Uint8Array> {
  throwIfAborted(signal);

  const declaredSize = getDeclaredZipUncompressedSize(entry);
  if (declaredSize !== null && declaredSize > maxBytes) {
    throw limitErrorFactory();
  }

  const streamFn = (entry as ZipEntryInternal).internalStream;
  if (typeof streamFn === 'function') {
    return new Promise<Uint8Array>((resolve, reject) => {
      const stream = streamFn.call(entry, 'uint8array');
      let chunks: Uint8Array[] = [];
      let receivedBytes = 0;
      let settled = false;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        chunks = [];
        try {
          stream.pause();
        } catch {
          // Ignore pause failures during teardown
        }
        reject(err);
      };

      stream
        .on('data', (chunk) => {
          if (settled) return;
          if (signal?.aborted) {
            const err = new Error('Import cancelled.');
            err.name = 'AbortError';
            fail(err);
            return;
          }
          receivedBytes += chunk.byteLength;
          if (receivedBytes > maxBytes) {
            fail(limitErrorFactory());
            return;
          }
          chunks.push(chunk);
        })
        .on('error', (err) => {
          fail(err instanceof Error ? err : new Error(String(err)));
        })
        .on('end', () => {
          if (settled) return;
          settled = true;
          const merged = concatUint8Arrays(chunks, receivedBytes);
          chunks = [];
          resolve(merged);
        });

      try {
        stream.resume();
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  const data = await entry.async('uint8array');
  if (data.byteLength > maxBytes) {
    throw limitErrorFactory();
  }
  return data;
}

function createNestedImportOptions(
  options: ImportOptions | undefined,
  entryName: string,
  entryIndex: number,
  totalEntries: number
): ImportOptions | undefined {
  if (!options?.signal && !options?.onProgress) return undefined;
  const label = getBasename(entryName);
  const startPct = 15 + Math.round((entryIndex / Math.max(1, totalEntries)) * 80);
  const endPct = 15 + Math.round(((entryIndex + 1) / Math.max(1, totalEntries)) * 80);
  return {
    signal: options.signal,
    onProgress: options.onProgress
      ? (p) => {
          const innerRatio =
            typeof p.percent === 'number' && Number.isFinite(p.percent)
              ? Math.max(0, Math.min(1, p.percent / 100))
              : 0;
          options.onProgress?.({
            stage: `${label}: ${p.stage}`,
            percent: Math.min(95, startPct + Math.round((endPct - startPct) * innerRatio)),
          });
        }
      : undefined,
  };
}

async function importZipFile(
  bytes: ArrayBuffer,
  options?: ImportOptions
): Promise<ImportedCodeItem[]> {
  options?.onProgress?.({ stage: 'Opening ZIP archive...', percent: 10 });
  throwIfAborted(options?.signal);

  const JSZipLib = await loadJsZip();
  const zip = await JSZipLib.loadAsync(bytes);
  const entries = Object.values(zip.files).filter(
    (entry) => !entry.dir && !isIgnoredZipEntry(entry.name)
  );

  for (const entry of entries) {
    const rawName = (entry as { unsafeOriginalName?: string }).unsafeOriginalName;
    if (isUnsafeZipPath(entry.name) || (rawName !== undefined && isUnsafeZipPath(rawName))) {
      throw new Error(`Rejected unsafe path in ZIP archive: ${rawName ?? entry.name}`);
    }
  }

  if (entries.length > MAX_ZIP_FILES) {
    throw new Error(`ZIP archive contains ${entries.length} files (limit is ${MAX_ZIP_FILES}).`);
  }

  let totalDeclaredUncompressedBytes = 0;
  for (const entry of entries) {
    const declaredSize = getDeclaredZipUncompressedSize(entry);
    if (declaredSize !== null) {
      totalDeclaredUncompressedBytes += declaredSize;
      if (totalDeclaredUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw zipSizeLimitError();
      }
    }
  }

  let totalUncompressedBytes = 0;
  const results: ImportedCodeItem[] = [];

  for (let i = 0; i < entries.length; i++) {
    throwIfAborted(options?.signal);
    const entry = entries[i];
    const ext = getExtension(entry.name);
    const remainingBytes = MAX_ZIP_UNCOMPRESSED_BYTES - totalUncompressedBytes;

    const declaredSize = getDeclaredZipUncompressedSize(entry);
    if (declaredSize !== null && declaredSize > remainingBytes) {
      throw zipSizeLimitError();
    }

    options?.onProgress?.({
      stage: `Extracting ${getBasename(entry.name)} (${i + 1}/${entries.length})...`,
      percent: 15 + Math.round(((i + 1) / Math.max(1, entries.length)) * 80),
    });

    const data = await readZipEntryBytes(entry, remainingBytes, options?.signal);
    totalUncompressedBytes += data.byteLength;
    if (totalUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw zipSizeLimitError();
    }

    const nestedOptions = createNestedImportOptions(options, entry.name, i, entries.length);

    if (DIRECT_SOURCE_EXTENSIONS.has(ext)) {
      const content = new TextDecoder('utf-8').decode(data);
      results.push({
        filename: entry.name.replace(/\\/g, '/'),
        content,
        language: inferLanguageFromFilename(entry.name),
        confidence: 'exact',
        warnings: [],
        sourceKind: 'zip',
      });
    } else if (TEXT_DOC_EXTENSIONS.has(ext)) {
      const content = new TextDecoder('utf-8').decode(data);
      const blocks = extractCppBlocks(content);
      results.push(...blocksToItems(blocks, entry.name, 'zip'));
    } else if (ext === '.docx') {
      const remainingForDocx = MAX_ZIP_UNCOMPRESSED_BYTES - totalUncompressedBytes;
      const docxItems = await importDocxBytes(data, entry.name, 'zip', nestedOptions, {
        remainingBytes: remainingForDocx,
        onBytesDecompressed: (decompressedBytes) => {
          totalUncompressedBytes += decompressedBytes;
          if (totalUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
            throw zipSizeLimitError();
          }
        },
      });
      results.push(...docxItems);
    } else if (ext === '.pdf') {
      const pdfItems = await importPdfBytes(data, entry.name, 'zip', nestedOptions);
      results.push(...pdfItems);
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      const mime =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const blob = new Blob([toArrayBuffer(data)], { type: mime });
      const imgItems = await importImageBlob(blob, entry.name, 'zip', nestedOptions);
      results.push(...imgItems);
    }
  }

  options?.onProgress?.({ stage: 'Done', percent: 100 });
  return results;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

function blobToBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    if (typeof btoa === 'function') {
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      return btoa(binary);
    }
    return Buffer.from(bytes).toString('base64');
  });
}

function stripMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```[A-Za-z0-9_+-]*\n([\s\S]*?)\n?```$/);
  return match ? match[1].trim() : trimmed;
}

export async function importLocalFile(
  file: File,
  options?: ImportOptions
): Promise<ImportedCodeItem[]> {
  throwIfAborted(options?.signal);
  if (typeof file.size === 'number' && file.size > MAX_LOCAL_UPLOAD_BYTES) {
    throw new Error(
      `File "${getBasename(file.name)}" exceeds the ${Math.round(MAX_LOCAL_UPLOAD_BYTES / (1024 * 1024))} MB upload size limit.`
    );
  }
  const ext = getExtension(file.name);

  if (DIRECT_SOURCE_EXTENSIONS.has(ext)) {
    options?.onProgress?.({ stage: `Reading ${file.name}...`, percent: 50 });
    const content = await file.text();
    options?.onProgress?.({ stage: 'Done', percent: 100 });
    return [
      {
        filename: getBasename(file.name),
        content,
        language: inferLanguageFromFilename(file.name),
        confidence: 'exact',
        warnings: [],
        sourceKind: 'file',
      },
    ];
  }

  if (TEXT_DOC_EXTENSIONS.has(ext)) {
    options?.onProgress?.({ stage: `Extracting code from ${file.name}...`, percent: 40 });
    const raw = await file.text();
    const blocks = extractCppBlocks(raw);
    options?.onProgress?.({ stage: 'Done', percent: 100 });
    return blocksToItems(blocks, file.name, 'file');
  }

  if (ext === '.zip') {
    return importZipFile(await file.arrayBuffer(), options);
  }

  if (ext === '.docx') {
    return importDocxBytes(await file.arrayBuffer(), file.name, 'docx', options);
  }

  if (ext === '.pdf') {
    return importPdfBytes(await file.arrayBuffer(), file.name, 'pdf', options);
  }

  if (IMAGE_EXTENSIONS.has(ext) || file.type.startsWith('image/')) {
    return importImageBlob(file, file.name || 'screenshot.png', 'image', options);
  }

  throw new Error(
    `Unsupported file type: "${ext || file.type || 'unknown'}". Supported formats: source files, .txt, .md, .zip, .docx, .pdf, and images (.png, .jpg, .webp).`
  );
}

export async function importFromDriveUrl(
  url: string,
  options?: ImportOptions
): Promise<ImportedCodeItem[]> {
  throwIfAborted(options?.signal);
  const trimmed = (url ?? '').trim();
  if (!trimmed) {
    throw new Error('Enter a public Google Drive share link.');
  }

  options?.onProgress?.({ stage: 'Fetching file from Google Drive...', percent: 15 });

  const response = await fetch(resolveApiUrl('/api/import/drive-link'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: trimmed }),
    signal: options?.signal,
  });

  if (!response.ok) {
    let message = `Failed to import Google Drive link (HTTP ${response.status}).`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // Keep fallback message
    }
    throw new Error(message);
  }

  const data = (await response.json()) as {
    ok?: boolean;
    filename: string;
    mimeType: string;
    contentBase64: string;
  };

  const bytes = base64ToUint8Array(data.contentBase64);
  const file = new File([toArrayBuffer(bytes)], data.filename || 'drive-import.cpp', {
    type: data.mimeType || 'application/octet-stream',
  });

  const items = await importLocalFile(file, options);
  return items.map((item) => ({
    ...item,
    sourceKind: 'drive_link',
  }));
}

/**
 * Extracts clean C++ source from an image/PDF blob directly from the browser
 * using ONLY the caller-provided Gemini API key (never hits the server or owner key).
 */
export async function extractCppWithUserByok(
  fileOrBlob: Blob,
  options: ByokExtractOptions
): Promise<string> {
  const apiKey = (options.apiKey ?? '').trim();
  if (!apiKey) {
    throw new Error('A personal Gemini API key is required for AI vision extraction.');
  }

  throwIfAborted(options.signal);

  const requestedModel = normalizeGeminiModel(options.model?.trim() || DEFAULT_GEMINI_FAST_MODEL);
  const candidates = getGeminiFallbackChain(requestedModel);
  const base64Data = await blobToBase64(fileOrBlob);
  throwIfAborted(options.signal);

  const requestBody = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: [
              'Transcribe the C/C++ (or programming) source code visible in this image or document accurately.',
              'Fix obvious glare/blur ambiguities only when syntax makes them unmistakable.',
              'Return ONLY the raw code with no explanation or surrounding prose.',
            ].join(' '),
          },
          {
            inlineData: {
              mimeType: options.mimeType || fileOrBlob.type || 'image/png',
              data: base64Data,
            },
          },
        ],
      },
    ],
  });

  let lastError: Error | null = null;

  for (let i = 0; i < candidates.length; i++) {
    throwIfAborted(options.signal);
    const model = candidates[i];
    const hasFallback = i < candidates.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: requestBody,
        signal: options.signal,
      });
    } catch (err) {
      if (options.signal?.aborted) {
        throw err;
      }
      const wrapped = err instanceof Error ? err : new Error(String(err));
      lastError = wrapped;
      if (hasFallback && isOverloadOrQuotaError(wrapped)) {
        continue;
      }
      throw wrapped;
    }

    if (!response.ok) {
      let errDetail = `Gemini API returned HTTP ${response.status}.`;
      try {
        const json = (await response.json()) as { error?: { message?: string } };
        if (json?.error?.message) {
          errDetail = json.error.message;
        }
      } catch {
        // Keep status message
      }
      const httpErr = new Error(errDetail);
      lastError = httpErr;
      const isRetryableStatus =
        response.status === 429 || response.status === 503 || response.status === 504;
      if (hasFallback && (isRetryableStatus || isOverloadOrQuotaError(httpErr))) {
        continue;
      }
      throw httpErr;
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!rawText) {
      throw new Error('Gemini returned an empty transcription. Try a clearer image or local OCR.');
    }

    return normalizeCppText(stripMarkdownCodeFence(rawText));
  }

  throw lastError ?? new Error('Gemini extraction failed across all fallback models.');
}
