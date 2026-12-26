import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportOptions, WorkspaceFile } from '@shared/types';
import {
  buildBatchDocxArrayBuffer,
  buildBatchPdfArrayBuffer,
  exportService,
  sanitizeExportFileName,
} from '@/services/exportService';

const SAMPLE_FILES: WorkspaceFile[] = [
  {
    id: 'file-main',
    name: 'main.cpp',
    path: 'src/main.cpp',
    language: 'cpp',
    updatedAt: 1_700_000_000_000,
    content: [
      '#include <iostream>',
      'int main() {',
      '\tstd::cout << "Hello Batch Export" << std::endl;',
      '\treturn 0;',
      '}',
    ].join('\n'),
  },
  {
    id: 'file-helper',
    name: 'math_utils.hpp',
    path: 'include/math_utils.hpp',
    language: 'cpp',
    updatedAt: 1_700_000_001_000,
    content: [
      '#pragma once',
      'inline int add(int a, int b) {',
      '    return a + b;',
      '}',
    ].join('\n'),
  },
];

function makeOptions(overrides: Partial<ExportOptions> = {}): ExportOptions {
  return {
    format: 'pdf',
    fileName: 'project-report',
    includeLineNumbers: true,
    includeCompilerOutput: true,
    forceLightTheme: true,
    ...overrides,
  };
}

describe('sanitizeExportFileName', () => {
  it('normalizes extensions case-insensitively and appends missing extension', () => {
    expect(sanitizeExportFileName('  my-report  ', 'pdf')).toBe('my-report.pdf');
    expect(sanitizeExportFileName('my-report.pdf', 'pdf')).toBe('my-report.pdf');
    expect(sanitizeExportFileName('my-report.PDF', '.pdf')).toBe('my-report.PDF');
    expect(sanitizeExportFileName('archive.v2.', 'zip')).toBe('archive.v2.zip');
  });

  it('strips invalid filesystem and control characters', () => {
    expect(sanitizeExportFileName('bad/name\\with:*?"<>|\x00\x1f\x7ffile', 'docx')).toBe(
      'badnamewithfile.docx'
    );
    expect(sanitizeExportFileName('folder/sub:file*name?.cpp')).toBe('foldersubfilename.cpp');
  });

  it('falls back to "export" when the base name is empty or dots only', () => {
    expect(sanitizeExportFileName('', 'pdf')).toBe('export.pdf');
    expect(sanitizeExportFileName('   ', 'docx')).toBe('export.docx');
    expect(sanitizeExportFileName('/\\:*?"<>|', 'zip')).toBe('export.zip');
    expect(sanitizeExportFileName('.pdf', 'pdf')).toBe('export.pdf');
    expect(sanitizeExportFileName('..', 'pdf')).toBe('export.pdf');
    expect(sanitizeExportFileName('   ')).toBe('export');
  });
});

describe('buildBatchPdfArrayBuffer', () => {
  it('rejects an empty file list', async () => {
    await expect(buildBatchPdfArrayBuffer(makeOptions(), [])).rejects.toThrow(
      /at least one file/i
    );
  });

  it('generates a valid multi-page %PDF buffer with line numbers and compiler output', async () => {
    const buffer = await buildBatchPdfArrayBuffer(
      makeOptions({ format: 'pdf', includeLineNumbers: true, includeCompilerOutput: true }),
      SAMPLE_FILES,
      {
        stdout: 'Hello Batch Export\n',
        stderr: 'warning: unused variable\n',
        exitCode: 0,
      }
    );

    const bytes = new Uint8Array(buffer);
    const header = Buffer.from(bytes.subarray(0, 5)).toString('utf8');
    const rawPdf = Buffer.from(bytes).toString('latin1');

    expect(bytes.byteLength).toBeGreaterThan(800);
    expect(header).toBe('%PDF-');
    expect(rawPdf).toContain('%%EOF');
    // Two files with page break between them -> at least 2 pages
    const pageMatches = rawPdf.match(/\/Type\s*\/Page\b/g) ?? [];
    expect(pageMatches.length).toBeGreaterThanOrEqual(2);
  });

  it('handles disabled line numbers and omitted compiler output cleanly', async () => {
    const withExtras = await buildBatchPdfArrayBuffer(
      makeOptions({ includeLineNumbers: true, includeCompilerOutput: true }),
      SAMPLE_FILES,
      { stdout: 'Output line 1\nOutput line 2', stderr: 'Error detail', exitCode: 1 }
    );
    const withoutExtras = await buildBatchPdfArrayBuffer(
      makeOptions({ includeLineNumbers: false, includeCompilerOutput: false }),
      SAMPLE_FILES,
      { stdout: 'Output line 1\nOutput line 2', stderr: 'Error detail', exitCode: 1 }
    );

    expect(Buffer.from(withoutExtras).subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(withoutExtras.byteLength).toBeLessThan(withExtras.byteLength);
  });
});

describe('buildBatchDocxArrayBuffer', () => {
  it('rejects an empty file list', async () => {
    await expect(buildBatchDocxArrayBuffer(makeOptions({ format: 'docx' }), [])).rejects.toThrow(
      /at least one file/i
    );
  });

  it('generates a valid PK ZIP/OOXML document containing all files and compiler output', async () => {
    const buffer = await buildBatchDocxArrayBuffer(
      makeOptions({ format: 'docx', includeLineNumbers: true, includeCompilerOutput: true }),
      SAMPLE_FILES,
      {
        stdout: 'Batch run OK',
        stderr: 'minor warning',
        exitCode: 0,
      }
    );

    const bytes = new Uint8Array(buffer);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K'

    const zip = await JSZip.loadAsync(buffer);
    const documentXml = await zip.file('word/document.xml')?.async('string');
    expect(documentXml).toBeTruthy();
    expect(documentXml).toContain('src/main.cpp');
    expect(documentXml).toContain('include/math_utils.hpp');
    expect(documentXml).toContain('Hello Batch Export');
    expect(documentXml).toContain('inline int add');
    expect(documentXml).toContain('Compiler Output (Exit Code: 0)');
    expect(documentXml).toContain('Batch run OK');
    expect(documentXml).toContain('minor warning');
  });
});

describe('exportService.exportBatch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockBrowserDownloadEnv() {
    const downloads: Array<{ fileName: string; blob: Blob; href: string }> = [];
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];

    const createObjectURLSpy = vi.fn((_blob: Blob) => {
      const url = `blob:mock-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    });
    const revokeObjectURLSpy = vi.fn((url: string) => {
      revokedUrls.push(url);
    });

    vi.stubGlobal('URL', {
      createObjectURL: createObjectURLSpy,
      revokeObjectURL: revokeObjectURLSpy,
    });

    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const createElement = vi.fn((tag: string) => {
      expect(tag).toBe('a');
      const anchor = {
        href: '',
        download: '',
        style: { display: '' },
        click: vi.fn(() => {
          const idx = createdUrls.indexOf(anchor.href);
          const blob = createObjectURLSpy.mock.calls[idx]?.[0] as Blob;
          downloads.push({
            fileName: anchor.download,
            blob,
            href: anchor.href,
          });
        }),
      };
      return anchor;
    });

    vi.stubGlobal('document', {
      createElement,
      body: { appendChild, removeChild },
    });

    return { downloads, appendChild, removeChild, createObjectURLSpy };
  }

  it('throws when no files are provided', async () => {
    await expect(exportService.exportBatch(makeOptions(), [])).rejects.toThrow(
      /at least one file/i
    );
  });

  it('downloads a multi-file batch PDF with sanitized custom filename', async () => {
    const { downloads, appendChild, removeChild } = mockBrowserDownloadEnv();

    await exportService.exportBatch(
      makeOptions({
        format: 'pdf',
        fileName: '  assignment:1/final*  ',
        includeLineNumbers: true,
        includeCompilerOutput: true,
      }),
      SAMPLE_FILES,
      { stdout: '42', stderr: '', exitCode: 0 }
    );

    expect(downloads).toHaveLength(1);
    expect(downloads[0].fileName).toBe('assignment1final.pdf');
    expect(downloads[0].blob.type).toBe('application/pdf');

    const bytes = new Uint8Array(await downloads[0].blob.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 5)).toString('utf8')).toBe('%PDF-');
    expect(appendChild).toHaveBeenCalledTimes(1);
    expect(removeChild).toHaveBeenCalledTimes(1);
  });

  it('downloads multi-file DOCX and ZIP batches with normalized extensions', async () => {
    const { downloads } = mockBrowserDownloadEnv();

    await exportService.exportBatch(
      makeOptions({ format: 'docx', fileName: 'lab-submission.DOCX' }),
      SAMPLE_FILES
    );
    await exportService.exportBatch(
      makeOptions({ format: 'zip', fileName: 'workspace-bundle' }),
      SAMPLE_FILES
    );

    expect(downloads).toHaveLength(2);
    expect(downloads[0].fileName).toBe('lab-submission.DOCX');
    expect(downloads[0].blob.type).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    const docxBytes = new Uint8Array(await downloads[0].blob.arrayBuffer());
    expect(docxBytes[0]).toBe(0x50);
    expect(docxBytes[1]).toBe(0x4b);

    expect(downloads[1].fileName).toBe('workspace-bundle.zip');
    expect(downloads[1].blob.type).toBe('application/zip');
    const zip = await JSZip.loadAsync(await downloads[1].blob.arrayBuffer());
    expect(zip.file('src/main.cpp')).toBeTruthy();
    expect(zip.file('include/math_utils.hpp')).toBeTruthy();
  });

  it('handles raw single-file extension preservation and multi-file raw batch downloads', async () => {
    const { downloads } = mockBrowserDownloadEnv();

    await exportService.exportBatch(
      makeOptions({ format: 'raw', fileName: 'custom_entry' }),
      [SAMPLE_FILES[0]]
    );
    await exportService.exportBatch(
      makeOptions({ format: 'raw', fileName: 'ignored-in-multi-raw' }),
      SAMPLE_FILES
    );

    expect(downloads).toHaveLength(3);
    expect(downloads[0].fileName).toBe('custom_entry.cpp');
    expect(downloads[1].fileName).toBe('main.cpp');
    expect(downloads[2].fileName).toBe('math_utils.hpp');
  });
});
