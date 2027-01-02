import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentPageText, DocumentTextIndex, WorkspaceDocumentMeta } from '@shared/types';
import {
  chunkDocumentPages,
  estimateTokens,
  extractPdfOutlineSafe,
  formatCoveredPageLabel,
  indexDocxDocument,
  indexImageDocument,
  indexTextDocument,
  MAX_INDEX_PDF_PAGES,
  reconstructPdfPageText,
  runOcrOnDocumentPage,
  selectDocumentContextChunks,
} from '@/services/documentIndexService';
import * as ocrService from '@/services/ocrService';
import {
  deleteDocumentArtifacts,
  getDocumentBlob,
  getDocumentIndex,
  getDocumentMeta,
  IDB_VERSION,
  listDocumentIndexes,
  listDocumentMetas,
  saveDocumentBlob,
  saveDocumentIndex,
  saveDocumentMeta,
  setStorageScopeUid,
} from '@/storage/idbStore';

function buildSyntheticIndex(
  docId: string,
  title: string,
  pageTexts: string[],
  outline: Array<{ title: string; page: number }> = []
): DocumentTextIndex {
  const pages: DocumentPageText[] = pageTexts.map((text, idx) => ({
    page: idx + 1,
    text,
    charCount: text.length,
  }));
  const chunks = chunkDocumentPages(docId, pages);
  return {
    docId,
    title,
    sha256: `sha_${docId}`,
    pageCount: pages.length,
    totalChars: pages.reduce((sum, p) => sum + p.charCount, 0),
    pages,
    outline,
    chunks,
    indexedAt: Date.now(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  setStorageScopeUid(null);
});

describe('documentIndexService — chunking, extraction, and indexing', () => {
  it('chunks long pages into ~550-token slices with overlap and exact page bounds', () => {
    const longPage = Array.from({ length: 60 }, (_, i) =>
      `Paragraph ${i + 1}: Red-black trees maintain logarithmic height through color invariants and tree rotations.`
    ).join('\n');

    const pages: DocumentPageText[] = [
      { page: 1, text: longPage, charCount: longPage.length },
      { page: 2, text: 'Short summary on page two.', charCount: 26 },
      { page: 3, text: 'Short exercises on page three.', charCount: 30 },
    ];

    const chunks = chunkDocumentPages('doc_rb', pages);
    expect(chunks.length).toBeGreaterThanOrEqual(3);

    // Every chunk from page 1 stays strictly on page 1
    const page1Chunks = chunks.filter((c) => c.pageStart === 1 && c.pageEnd === 1);
    expect(page1Chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of page1Chunks) {
      expect(c.estTokens).toBe(estimateTokens(c.text));
      expect(c.text.length).toBeLessThanOrEqual(2350);
    }

    // Consecutive chunks on page 1 share trailing overlap text
    const tailWords = page1Chunks[0].text.slice(-50).trim();
    expect(page1Chunks[1].text).toContain(tailWords);

    // Short pages 2 and 3 merge together with exact pageStart=2, pageEnd=3
    const lastChunk = chunks[chunks.length - 1];
    expect(lastChunk.pageStart).toBe(2);
    expect(lastChunk.pageEnd).toBe(3);
    expect(lastChunk.text).toContain('[Page 2]');
    expect(lastChunk.text).toContain('[Page 3]');
  });

  it('reconstructs PDF text lines cleanly using Y-grouping and X-gap spacing', () => {
    const text = reconstructPdfPageText([
      { str: 'Hello', transform: [1, 0, 0, 1, 10, 700] },
      { str: 'World', transform: [1, 0, 0, 1, 60, 700] },
      { str: 'Second line', transform: [1, 0, 0, 1, 10, 680] },
    ]);
    expect(text).toBe('Hello World\nSecond line');
  });

  it('extracts PDF outline items safely while swallowing malformed destinations', async () => {
    const outline = await extractPdfOutlineSafe({
      numPages: 20,
      getOutline: async () => [
        {
          title: 'Chapter 1: Intro',
          dest: 'chap1',
          items: [
            { title: '1.1 Broken Ref', dest: 'broken_dest' },
            { title: '1.2 Explicit Dest', dest: [{ num: 42 }, { name: 'XYZ' }] },
          ],
        },
        { title: 'Chapter 2: Out of Range', dest: [999] },
      ],
      getDestination: async (name) => {
        if (name === 'chap1') return [{ num: 1 }];
        throw new Error('Malformed named destination');
      },
      getPageIndex: async (ref) => {
        const obj = ref as { num?: number };
        if (obj.num === 1) return 0;
        if (obj.num === 42) return 4;
        throw new Error('Unknown page ref');
      },
    });

    expect(outline).toEqual([
      { title: 'Chapter 1: Intro', page: 1 },
      { title: '1.2 Explicit Dest', page: 5 },
    ]);
  });

  it('indexes markdown, DOCX archives, and image documents with on-demand OCR hook', async () => {
    // Markdown with headings
    const mdIndex = await indexTextDocument({
      docId: 'doc_md',
      title: 'Notes.md',
      text: '# Graph Algorithms\nBFS uses a queue.\n## Shortest Paths\nDijkstra uses a priority queue.',
      isMarkdown: true,
    });
    expect(mdIndex.pageCount).toBe(1);
    expect(mdIndex.outline).toEqual([
      { title: 'Graph Algorithms', page: 1 },
      { title: 'Shortest Paths', page: 1 },
    ]);
    expect(mdIndex.chunks.length).toBe(1);

    // DOCX archive
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:body>' +
        '<w:p><w:r><w:t>Lab 4 &amp; Rubric</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Implement mergeSort in O(n log n).</w:t></w:r></w:p>' +
        '</w:body></w:document>'
    );
    const docxBytes = await zip.generateAsync({ type: 'uint8array' });
    const docxIndex = await indexDocxDocument({
      docId: 'doc_docx',
      title: 'Lab4.docx',
      data: docxBytes,
    });
    expect(docxIndex.pages[0].text).toContain('Lab 4 & Rubric');
    expect(docxIndex.pages[0].text).toContain('Implement mergeSort in O(n log n).');

    // Image placeholder + on-demand OCR update
    const imgIndex = await indexImageDocument({
      docId: 'doc_img',
      title: 'Whiteboard.png',
      sha256: 'abc123',
    });
    expect(imgIndex.totalChars).toBe(0);
    expect(imgIndex.pages[0].ocrUsed).toBe(false);

    vi.spyOn(ocrService, 'runOcrOnImage').mockResolvedValue({
      text: 'AVL Balance Factor = height(left) - height(right)',
      confidence: 92,
      invertedDarkMode: false,
    });

    const ocrUpdated = await runOcrOnDocumentPage(
      imgIndex,
      1,
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
    );
    expect(ocrUpdated.pages[0].ocrUsed).toBe(true);
    expect(ocrUpdated.pages[0].text).toContain('AVL Balance Factor');
    expect(ocrUpdated.chunks.length).toBe(1);
  });

  it('configures pdfjs-dist safely (isEvalSupported: false, useSystemFonts: true) and caps at 150 pages', async () => {
    expect(MAX_INDEX_PDF_PAGES).toBe(150);

    const cleanupSpy = vi.fn();
    const destroySpy = vi.fn(async () => {});
    const getDocumentSpy = vi.fn(() => ({
      promise: Promise.resolve({
        numPages: 165,
        getPage: async (pageNum: number) => ({
          getTextContent: async () => ({
            items: [{ str: `Lecture slide page ${pageNum}`, transform: [1, 0, 0, 1, 10, 700] }],
          }),
          cleanup: cleanupSpy,
        }),
        getOutline: async () => [{ title: 'Cover', dest: [0] }],
        getDestination: async () => null,
        getPageIndex: async () => 0,
      }),
      destroy: destroySpy,
    }));

    vi.doMock('pdfjs-dist', () => ({
      GlobalWorkerOptions: { workerSrc: '' },
      getDocument: getDocumentSpy,
    }));

    // Re-import dynamically to pick up the pdfjs-dist mock cleanly
    const mod = await import('@/services/documentIndexService');
    const result = await mod.indexPdfDocument({
      docId: 'doc_bigpdf',
      title: 'Textbook.pdf',
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });

    expect(getDocumentSpy).toHaveBeenCalledTimes(1);
    const callArg = (getDocumentSpy.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(callArg.isEvalSupported).toBe(false);
    expect(callArg.useSystemFonts).toBe(true);
    expect(result.pageCount).toBe(165);
    expect(result.pages).toHaveLength(150);
    expect(cleanupSpy).toHaveBeenCalledTimes(150);
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(result.outline).toEqual([{ title: 'Cover', page: 1 }]);

    vi.doUnmock('pdfjs-dist');
  });
});

describe('selectDocumentContextChunks (BM25 + viewport + multi-doc budgeting)', () => {
  it('packs small documents (<= 8k tokens) verbatim with [Page N] headers', () => {
    const smallDoc = buildSyntheticIndex(
      'doc_small',
      'Lab1.pdf',
      [
        'Page one introduces dynamic memory allocation with new and delete.',
        'Page two explains RAII and std::unique_ptr ownership semantics.',
      ],
      [{ title: 'RAII Overview', page: 2 }]
    );

    const excerpts = selectDocumentContextChunks({
      indexes: [smallDoc],
      query: 'How does unique_ptr work?',
    });

    expect(excerpts).toHaveLength(1);
    expect(excerpts[0].truncated).toBe(false);
    expect(excerpts[0].chunks).toHaveLength(2);
    expect(excerpts[0].chunks[0].text).toContain('[Page 1]');
    expect(excerpts[0].chunks[1].text).toContain('[Page 2]');
    expect(excerpts[0].coveredPageLabel).toBe('pp. 1–2');
    expect(excerpts[0].outline).toEqual([{ title: 'RAII Overview', page: 2 }]);
  });

  it('retrieves outline + active viewport P±1 + selection + top BM25 chunks sorted by page on large docs', () => {
    // Build a 40-page large doc (> 8,000 tokens total, ~40 * 350 = ~14,000 tokens)
    const filler =
      'General systems architecture notes covering cache lines, pipelines, virtual memory tables, and OS schedulers. '.repeat(
        13
      );
    const pages: string[] = [];
    for (let p = 1; p <= 40; p++) {
      if (p === 7) {
        pages.push(
          `Page 7 viewport context: Hash table probing strategies and load factor thresholds. ${filler}`
        );
      } else if (p === 33) {
        pages.push(
          `Page 33 specification: Implement dijkstraShortestPath using a binary min-heap priority queue with edge relaxation and O((V + E) log V) complexity. ${filler}`
        );
      } else {
        pages.push(`Page ${p} lecture notes. ${filler}`);
      }
    }

    const largeDoc = buildSyntheticIndex('doc_large', 'CLRS_Notes.pdf', pages, [
      { title: 'Hash Tables', page: 7 },
      { title: 'Shortest Paths', page: 33 },
    ]);

    const excerpts = selectDocumentContextChunks({
      indexes: [largeDoc],
      query: 'Explain edge relaxation complexity',
      activeCodeIdentifiers: ['dijkstraShortestPath', 'min_heap'],
      activeDocViewport: { docId: 'doc_large', page: 7 },
      selectionQuote: {
        docId: 'doc_large',
        page: 7,
        text: 'load factor thresholds',
      },
      maxTotalTokens: 4500,
    });

    expect(excerpts).toHaveLength(1);
    const excerpt = excerpts[0];
    expect(excerpt.truncated).toBe(true);
    expect(excerpt.estTokens ?? 0).toBeLessThanOrEqual(4500);
    expect(excerpt.outline?.length).toBeGreaterThan(0);
    expect(excerpt.selection).toEqual({ page: 7, text: 'load factor thresholds' });

    // Must include viewport page 7 AND BM25 top hit page 33
    const includedPages = excerpt.chunks.map((c) => c.pageStart);
    expect(includedPages).toContain(7);
    expect(includedPages).toContain(33);

    // Chunks must be strictly sorted in ascending page order
    for (let i = 1; i < excerpt.chunks.length; i++) {
      expect(excerpt.chunks[i].pageStart).toBeGreaterThanOrEqual(excerpt.chunks[i - 1].pageStart);
    }

    expect(formatCoveredPageLabel([{ pageStart: 1, pageEnd: 2 }, { pageStart: 3, pageEnd: 4 }, { pageStart: 9, pageEnd: 9 }], 10)).toBe(
      'pp. 1–4, 9'
    );
  });

  it('splits context budget proportionally across multiple pinned documents within maxTotalTokens', () => {
    const filler = 'Algorithm complexity proof and asymptotic bounds for recurrence relations. '.repeat(25);
    const docA = buildSyntheticIndex('doc_a', 'SmallSheet.pdf', [
      'Small sheet: QuickSort partition invariant and pivot selection.',
    ]);
    const docB = buildSyntheticIndex(
      'doc_b',
      'LargeBook.pdf',
      Array.from({ length: 30 }, (_, i) => `Chapter ${i + 1}: ${filler}`)
    );

    const excerpts = selectDocumentContextChunks({
      indexes: [docA, docB],
      query: 'partition invariant and recurrence relations',
      maxTotalTokens: 5000,
    });

    expect(excerpts).toHaveLength(2);
    // Small doc gets packed verbatim without truncation
    expect(excerpts[0].docId).toBe('doc_a');
    expect(excerpts[0].truncated).toBe(false);
    // Large doc uses remaining budget cleanly
    expect(excerpts[1].docId).toBe('doc_b');
    expect(excerpts[1].truncated).toBe(true);
    expect(excerpts[1].chunks.length).toBeGreaterThan(0);

    const totalTokens = excerpts.reduce((sum, e) => sum + (e.estTokens ?? 0), 0);
    expect(totalTokens).toBeLessThanOrEqual(5000);
  });
});

describe('idbStore v2 document stores (memory fallback + UID scope isolation)', () => {
  it('exposes IDB_VERSION 2 and supports documentMetas, documentBlobs, documentIndexes CRUD per scope', async () => {
    expect(IDB_VERSION).toBe(2);

    const meta: WorkspaceDocumentMeta = {
      id: 'doc_idb_1',
      name: 'Midterm.pdf',
      mime: 'application/pdf',
      ext: '.pdf',
      size: 128,
      pageCount: 2,
      sha256: 'deadbeef',
      createdAt: 1000,
      updatedAt: 2000,
      storage: 'indexeddb',
    };
    const index = buildSyntheticIndex('doc_idb_1', 'Midterm.pdf', ['Q1', 'Q2']);
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'application/pdf' });

    setStorageScopeUid('user-a');
    await saveDocumentMeta(meta);
    await saveDocumentBlob({ docId: meta.id, blob, mime: meta.mime, updatedAt: 2000 });
    await saveDocumentIndex(index);

    expect(await getDocumentMeta(meta.id)).toEqual(meta);
    expect((await listDocumentMetas()).map((m) => m.id)).toEqual(['doc_idb_1']);
    expect((await getDocumentBlob(meta.id))?.mime).toBe('application/pdf');
    expect((await getDocumentIndex(meta.id))?.docId).toBe('doc_idb_1');
    expect((await listDocumentIndexes()).map((i) => i.docId)).toEqual(['doc_idb_1']);

    // Different UID must not see user-a's documents
    setStorageScopeUid('user-b');
    expect(await listDocumentMetas()).toEqual([]);
    expect(await getDocumentBlob(meta.id)).toBeUndefined();
    expect(await listDocumentIndexes()).toEqual([]);

    // Cleanup user-a artifacts atomically
    setStorageScopeUid('user-a');
    await deleteDocumentArtifacts(meta.id);
    expect(await getDocumentMeta(meta.id)).toBeUndefined();
    expect(await getDocumentBlob(meta.id)).toBeUndefined();
    expect(await getDocumentIndex(meta.id)).toBeUndefined();
  });
});
