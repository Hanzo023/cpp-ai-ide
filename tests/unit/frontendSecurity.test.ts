import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SqlResultSet, WorkspaceFile } from '@shared/types';
import {
  MAX_AI_ATTACHMENT_BYTES,
  MAX_AI_ATTACHMENTS,
  uint8ArrayToBase64,
} from '@/components/ai/AiRail';
import {
  MAX_PREVIEW_LOG_MESSAGE_CHARS,
  PREVIEW_IFRAME_CSP,
  buildInstrumentedSrcDoc,
  truncatePreviewLogMessage,
} from '@/components/dock/LivePreviewTab';
import { escapeCsvCell, formatCsv } from '@/components/dock/SqlResultsTab';
import { sanitizeImportFilename } from '@/components/modals/ImportFileModal';
import {
  DEFAULT_NATIVE_BACKEND_URL,
  getConfiguredBackendUrl,
  isTrustedCredentialTargetUrl,
  normalizeBaseUrl,
  resolveApiUrl,
  resolveTrustedAppApiUrl,
  setConfiguredBackendUrl,
  validateBackendUrl,
} from '@/services/apiClient';
import {
  buildWorkspaceZipArrayBuffer,
  sanitizeZipEntryPath,
} from '@/services/exportService';
import {
  MAX_DOCX_XML_UNCOMPRESSED_BYTES,
  MAX_LOCAL_UPLOAD_BYTES,
  MAX_PDF_CANVAS_DIMENSION,
  MAX_PDF_TEXT_PAGES,
  decodeXmlEntities,
  importLocalFile,
} from '@/services/fileImportService';
import {
  MAX_JS_OUTPUT_BYTES,
  createBoundedOutputBuffer,
  hardenGlobalsOnTargets,
} from '@/services/js.worker';
import {
  MAX_SQL_CELL_LENGTH,
  MAX_SQL_PAYLOAD_BYTES,
  MAX_SQL_STATEMENTS,
  truncateSqlCellValue,
} from '@/services/sql.worker';
import {
  JS_SANDBOX_CSP,
  buildJsSandboxSrcDoc,
  runJsWorker,
} from '@/services/workerRunner';

const REPO_ROOT = path.resolve(__dirname, '../..');

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('1. Strict CSP readiness (index.html & public/theme-init.js)', () => {
  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  const themeInitPath = path.join(REPO_ROOT, 'public/theme-init.js');

  it('extracts theme bootstrap into public/theme-init.js with no inline scripts in index.html', () => {
    expect(fs.existsSync(themeInitPath)).toBe(true);
    const themeScript = fs.readFileSync(themeInitPath, 'utf8');
    expect(themeScript).toContain('cpp_studio_theme');
    expect(indexHtml).toContain('<script src="/theme-init.js"></script>');
    // No inline <script> without src attribute
    expect(indexHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  });

  it('enforces strict CSP directives and referrer policy in index.html', () => {
    expect(indexHtml).toContain(
      '<meta name="referrer" content="strict-origin-when-cross-origin" />'
    );

    const cspMatch = indexHtml.match(
      /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/
    );
    expect(cspMatch).not.toBeNull();
    const csp = cspMatch![1];

    const directives = new Map(
      csp
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name, ...values] = part.split(/\s+/);
          return [name, values];
        })
    );

    const scriptSrc = directives.get('script-src') ?? [];
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).toContain("'self'");

    const frameSrc = directives.get('frame-src') ?? [];
    expect(frameSrc).not.toContain('data:');

    const connectSrc = directives.get('connect-src') ?? [];
    expect(connectSrc).not.toContain('https:');
    expect(connectSrc).not.toContain('ws:');
    expect(connectSrc).not.toContain('wss:');
    expect(connectSrc).toContain('https://*.googleapis.com');
    expect(connectSrc).toContain('https://cpp-ai-ide-docker.onrender.com');
    expect(connectSrc).toContain('wss://cpp-ai-ide-docker.onrender.com');
    expect(connectSrc).toContain('http://127.0.0.1:*');
    expect(connectSrc).toContain('http://localhost:*');
  });
});

describe('2. Opaque-origin JS/TS sandbox & worker bounds', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('embeds strict opaque-origin CSP in JS sandbox srcDoc', () => {
    const srcDoc = buildJsSandboxSrcDoc('wrk_test_1');
    expect(srcDoc).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${JS_SANDBOX_CSP}" />`
    );
    expect(JS_SANDBOX_CSP).toContain("default-src 'none'");
    expect(JS_SANDBOX_CSP).toContain("connect-src 'none'");
  });

  it('mounts hidden sandbox="allow-scripts" iframe (no allow-same-origin), enforces null origin, and removes iframe on timeout', async () => {
    const listeners = new Set<(ev: MessageEvent) => void>();
    const removed = vi.fn();
    const postedToIframe: Array<{ data: unknown; target: string }> = [];
    const attrs = new Map<string, string>();
    const fakeContentWindow = {
      postMessage: vi.fn((data: unknown, target: string) => {
        postedToIframe.push({ data, target });
      }),
    };

    const fakeIframe = {
      style: {} as Record<string, string>,
      srcdoc: '',
      contentWindow: fakeContentWindow,
      setAttribute: vi.fn((k: string, v: string) => attrs.set(k, v)),
      getAttribute: vi.fn((k: string) => attrs.get(k) ?? null),
      remove: removed,
    };

    vi.stubGlobal('document', {
      createElement: vi.fn(() => fakeIframe),
      body: {
        appendChild: vi.fn(),
      },
    });
    vi.stubGlobal('window', {
      addEventListener: vi.fn((type: string, fn: (ev: MessageEvent) => void) => {
        if (type === 'message') listeners.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: (ev: MessageEvent) => void) => {
        if (type === 'message') listeners.delete(fn);
      }),
    });
    vi.stubGlobal('MessageChannel', undefined);

    // 1. Verify sandbox attribute and origin check reject non-null origins and accept null origin
    const runPromise = runJsWorker('console.log(1 + 1);', 'javascript', 500);
    expect(attrs.get('sandbox')).toBe('allow-scripts');
    expect(attrs.get('sandbox')).not.toContain('allow-same-origin');

    const idMatch = fakeIframe.srcdoc.match(/var EXPECTED_ID = "([^"]+)";/);
    expect(idMatch).not.toBeNull();
    const requestId = idMatch![1];

    // Spoofed origin should be ignored
    for (const fn of listeners) {
      fn({
        origin: 'https://evil.example',
        source: fakeContentWindow,
        data: { type: 'sandbox-ready', id: requestId },
      } as unknown as MessageEvent);
    }
    expect(postedToIframe).toHaveLength(0);

    // Valid opaque origin ('null') from exact iframe contentWindow should dispatch code
    for (const fn of listeners) {
      fn({
        origin: 'null',
        source: fakeContentWindow,
        data: { type: 'sandbox-ready', id: requestId },
      } as unknown as MessageEvent);
    }
    expect(postedToIframe).toHaveLength(1);

    // Deliver sandbox result from valid opaque origin
    for (const fn of listeners) {
      fn({
        origin: 'null',
        source: fakeContentWindow,
        data: {
          type: 'sandbox-result',
          id: requestId,
          success: true,
          stdout: '2\n',
          stderr: '',
          exitCode: 0,
          executionTimeMs: 3,
          diagnostics: [],
        },
      } as unknown as MessageEvent);
    }

    const result = await runPromise;
    expect(result.success).toBe(true);
    expect(result.stdout).toBe('2\n');
    expect(removed).toHaveBeenCalledTimes(1);

    // 2. Verify hard timeout teardown calls iframe.remove()
    removed.mockClear();
    const timeoutResult = await runJsWorker('while (true) {}', 'javascript', 25);
    expect(timeoutResult.timedOut).toBe(true);
    expect(timeoutResult.exitCode).toBe(124);
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it('fails closed in js.worker lockdown when a critical global cannot be disabled and disables extended APIs', () => {
    const lockedTarget: Record<string, unknown> = {
      fetch: () => {},
      indexedDB: {},
      XMLHttpRequest: function () {},
      WebSocket: function () {},
      caches: {},
      WebTransport: function () {},
      WebSocketStream: function () {},
      FileReaderSync: function () {},
    };
    const fakeNav: Record<string, unknown> = {
      sendBeacon: () => true,
      storage: { estimate: () => {} },
      locks: { request: () => {} },
    };

    hardenGlobalsOnTargets([lockedTarget], fakeNav);
    expect(lockedTarget.fetch).toBeUndefined();
    expect(lockedTarget.indexedDB).toBeUndefined();
    expect(lockedTarget.WebTransport).toBeUndefined();
    expect(lockedTarget.WebSocketStream).toBeUndefined();
    expect(lockedTarget.FileReaderSync).toBeUndefined();
    expect(fakeNav.sendBeacon).toBeUndefined();
    expect(fakeNav.storage).toBeUndefined();
    expect(fakeNav.locks).toBeUndefined();

    // Non-configurable, non-writable critical global MUST throw (fail closed)
    const unpatchableTarget: Record<string, unknown> = {};
    Object.defineProperty(unpatchableTarget, 'fetch', {
      value: () => 'leaked',
      writable: false,
      configurable: false,
    });
    expect(() => hardenGlobalsOnTargets([unpatchableTarget])).toThrow(
      /Sandbox security lockdown failed.*fetch/i
    );
  });

  it('caps js.worker stdout/stderr buffers at 512 KB', () => {
    expect(MAX_JS_OUTPUT_BYTES).toBe(512 * 1024);
    const buf = createBoundedOutputBuffer(MAX_JS_OUTPUT_BYTES);
    const chunk = 'A'.repeat(100 * 1024);
    for (let i = 0; i < 8; i++) {
      buf.append(chunk);
    }
    expect(buf.truncated).toBe(true);
    expect(buf.byteLength).toBeLessThanOrEqual(MAX_JS_OUTPUT_BYTES);
    expect(buf.toString()).toContain('[Output truncated at 512 KB limit]');
  });

  it('enforces SQL worker bounds (100 statements, 16 KB cell length, 2 MB payload)', () => {
    expect(MAX_SQL_STATEMENTS).toBe(100);
    expect(MAX_SQL_CELL_LENGTH).toBe(16 * 1024);
    expect(MAX_SQL_PAYLOAD_BYTES).toBe(2 * 1024 * 1024);

    const shortCell = truncateSqlCellValue('hello');
    expect(shortCell).toEqual({ value: 'hello', truncated: false });

    const oversized = 'X'.repeat(MAX_SQL_CELL_LENGTH + 500);
    const clamped = truncateSqlCellValue(oversized);
    expect(clamped.truncated).toBe(true);
    expect(typeof clamped.value).toBe('string');
    expect((clamped.value as string).startsWith('X'.repeat(100))).toBe(true);
    expect((clamped.value as string)).toContain('[truncated]');
    expect((clamped.value as string).length).toBeLessThan(oversized.length);
  });
});

describe('3. LivePreview iframe CSP injection and log truncation', () => {
  it('injects strict CSP meta tag into documents with <head>, <html> without <head>, and fragments', () => {
    const expectedMeta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_IFRAME_CSP}" />`;

    const withHead = buildInstrumentedSrcDoc('<!doctype html><html><head><title>Test</title></head><body>Hi</body></html>');
    expect(withHead).toContain(expectedMeta);
    expect(withHead.indexOf(expectedMeta)).toBeLessThan(withHead.indexOf('<title>Test</title>'));

    const withoutHead = buildInstrumentedSrcDoc('<html><body><p>Hello</p></body></html>');
    expect(withoutHead).toContain(expectedMeta);
    expect(withoutHead).toContain('<head>');

    const fragment = buildInstrumentedSrcDoc('<h1>Fragment</h1>');
    expect(fragment).toContain(expectedMeta);
    expect(fragment.indexOf(expectedMeta)).toBeLessThan(fragment.indexOf('<h1>Fragment</h1>'));
  });

  it('truncates preview console messages at 4 KB', () => {
    expect(MAX_PREVIEW_LOG_MESSAGE_CHARS).toBe(4096);
    const okMsg = 'hello world';
    expect(truncatePreviewLogMessage(okMsg)).toBe(okMsg);

    const huge = 'Z'.repeat(10_000);
    const truncated = truncatePreviewLogMessage(huge);
    expect(truncated.length).toBeLessThan(5000);
    expect(truncated.endsWith('[truncated]')).toBe(true);
  });
});

describe('4. Backend URL trust boundary & credential transport guards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('validates backendUrl strictly, stripping credentials, query, hash, and trailing slashes', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    expect(validateBackendUrl('')).toEqual({ valid: true, normalized: '' });
    expect(
      validateBackendUrl('https://user:secret@runner.example.com:8443/api-prefix/?a=1#frag')
    ).toEqual({
      valid: true,
      normalized: 'https://runner.example.com:8443/api-prefix',
    });
    expect(validateBackendUrl('http://127.0.0.1:3001///')).toEqual({
      valid: true,
      normalized: 'http://127.0.0.1:3001',
    });
    expect(validateBackendUrl('http://localhost:3001/')).toEqual({
      valid: true,
      normalized: 'http://localhost:3001',
    });
    expect(validateBackendUrl('http://[::1]:3001/')).toEqual({
      valid: true,
      normalized: 'http://[::1]:3001',
    });

    // Reject insecure non-loopback http:, javascript:, data:, and malformed URLs
    expect(validateBackendUrl('http://evil.example.com').valid).toBe(false);
    expect(validateBackendUrl('http://192.168.1.10:3001').valid).toBe(false);
    expect(validateBackendUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateBackendUrl('data:text/html,hi').valid).toBe(false);
    expect(validateBackendUrl('not a url').valid).toBe(false);

    expect(normalizeBaseUrl('http://evil.example.com')).toBe('');
    expect(normalizeBaseUrl('javascript:alert(1)')).toBe('');

    // setConfiguredBackendUrl refuses to persist invalid URLs
    const badSave = setConfiguredBackendUrl('http://evil.example.com');
    expect(badSave.valid).toBe(false);
    expect(getConfiguredBackendUrl()).toBe('');

    // Valid custom runner persists cleanly
    const goodSave = setConfiguredBackendUrl('https://custom-runner.example.com/');
    expect(goodSave).toEqual({ valid: true, normalized: 'https://custom-runner.example.com' });
    expect(getConfiguredBackendUrl()).toBe('https://custom-runner.example.com');
    expect(resolveApiUrl('/api/run')).toBe('https://custom-runner.example.com/api/run');
  });

  it('pins resolveTrustedAppApiUrl to trusted app origin even when custom backendUrl is set', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    setConfiguredBackendUrl('https://custom-runner.example.com');

    expect(resolveApiUrl('/api/security/status')).toBe(
      'https://custom-runner.example.com/api/security/status'
    );
    expect(resolveTrustedAppApiUrl('/api/security/status')).toBe('/api/security/status');
    expect(resolveTrustedAppApiUrl('api/announcements/active')).toBe('/api/announcements/active');
    expect(DEFAULT_NATIVE_BACKEND_URL).toMatch(/^https:\/\//);
  });

  it('evaluates isTrustedCredentialTargetUrl accurately for HTTPS, loopback HTTP, and plaintext HTTP', () => {
    expect(isTrustedCredentialTargetUrl('https://cpp-ai-ide-docker.onrender.com/api/ai/stream')).toBe(true);
    expect(isTrustedCredentialTargetUrl('http://127.0.0.1:3001/api/ai/stream')).toBe(true);
    expect(isTrustedCredentialTargetUrl('http://localhost:3001/api/ai/stream')).toBe(true);
    expect(isTrustedCredentialTargetUrl('http://[::1]:3001/api/ai/stream')).toBe(true);
    expect(isTrustedCredentialTargetUrl('/api/ai/stream')).toBe(true);

    expect(isTrustedCredentialTargetUrl('http://evil.example.com/api/ai/stream')).toBe(false);
    expect(isTrustedCredentialTargetUrl('http://10.0.0.5:3001/api/ai/stream')).toBe(false);
    expect(isTrustedCredentialTargetUrl('//evil.example.com/api/ai/stream')).toBe(false);
    expect(isTrustedCredentialTargetUrl('javascript:alert(1)')).toBe(false);
    expect(isTrustedCredentialTargetUrl('')).toBe(false);

    // Same-origin relative URL on an insecure non-loopback HTTP page is rejected
    vi.stubGlobal('window', {
      location: { protocol: 'http:', hostname: 'untrusted-lan.example' },
    });
    expect(isTrustedCredentialTargetUrl('/api/ai/stream')).toBe(false);
  });
});

describe('5. File import limits, CSV formula escaping, path sanitization & input hygiene', () => {
  it('enforces 10 MB DOCX word/document.xml decompression limit', async () => {
    expect(MAX_DOCX_XML_UNCOMPRESSED_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_PDF_TEXT_PAGES).toBe(50);
    expect(MAX_PDF_CANVAS_DIMENSION).toBe(2400);

    const hugeParagraph = 'A'.repeat(11 * 1024 * 1024);
    const bigDocxXml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${hugeParagraph}</w:t></w:r></w:p></w:body></w:document>`;
    const docxZip = new JSZip();
    docxZip.file('word/document.xml', bigDocxXml);
    const docxBytes = await docxZip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });

    await expect(
      importLocalFile(
        new File([docxBytes], 'bomb.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        })
      )
    ).rejects.toThrow(/10 MB uncompressed size limit/i);
  });

  it('deducts nested DOCX decompressed bytes from enclosing ZIP 20 MB budget', async () => {
    // 3 nested DOCX files each decompressing to ~8 MB XML = 24 MB total (> 20 MB ZIP budget),
    // while each individual DOCX stays below the 10 MB per-DOCX cap.
    const eightMbText = 'B'.repeat(8 * 1024 * 1024);
    const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${eightMbText}</w:t></w:r></w:p></w:body></w:document>`;
    const docxZip = new JSZip();
    docxZip.file('word/document.xml', xml);
    const docxBytes = await docxZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

    const outerZip = new JSZip();
    outerZip.file('doc1.docx', docxBytes);
    outerZip.file('doc2.docx', docxBytes);
    outerZip.file('doc3.docx', docxBytes);
    const outerBytes = await outerZip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });

    await expect(
      importLocalFile(new File([outerBytes], 'nested-docx-bomb.zip', { type: 'application/zip' }))
    ).rejects.toThrow(/20 MB uncompressed size limit/i);
  });

  it('enforces 20 MB raw upload cap in importLocalFile and guards decodeXmlEntities against > 0x10FFFF', async () => {
    expect(MAX_LOCAL_UPLOAD_BYTES).toBe(20 * 1024 * 1024);
    const fakeOversizedFile = {
      name: 'huge.cpp',
      size: MAX_LOCAL_UPLOAD_BYTES + 1,
      type: 'text/plain',
      text: vi.fn(),
      arrayBuffer: vi.fn(),
    } as unknown as File;

    await expect(importLocalFile(fakeOversizedFile)).rejects.toThrow(/20 MB upload size limit/i);
    expect(fakeOversizedFile.text).not.toHaveBeenCalled();

    // Valid entities decode; out-of-range code points do NOT throw RangeError
    expect(decodeXmlEntities('a &lt; b &amp; &#65; &#x42;')).toBe('a < b & A B');
    expect(decodeXmlEntities('&#x110000; &#999999999;')).toBe('&#x110000; &#999999999;');
  });

  it('neutralizes CSV formula injection and properly quotes commas, quotes, CR, and LF', () => {
    expect(escapeCsvCell('=CMD|\' /C calc\'!A0')).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell('+1+2')).toBe("'+1+2");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('\t=1')).toBe("'\t=1");
    expect(escapeCsvCell('\r=1')).toBe(`"'\r=1"`);
    expect(escapeCsvCell('=SUM(A1,B1)')).toBe(`"'=SUM(A1,B1)"`);
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line1\r\nline2')).toBe('"line1\r\nline2"');
    expect(escapeCsvCell(null)).toBe('NULL');

    const rs: SqlResultSet = {
      statementIndex: 1,
      sql: 'SELECT 1',
      columns: ['=HEADER', 'note'],
      rows: [['=1+1', 'a,b']],
      executionTimeMs: 1,
    };
    expect(formatCsv(rs)).toBe("'=HEADER,note\n'=1+1,\"a,b\"");
  });

  it('sanitizes ZIP export paths and ImportFileModal filenames', async () => {
    expect(sanitizeZipEntryPath('C:\\Users\\alice\\..\\main.cpp')).toBe('Users/alice/main.cpp');
    expect(sanitizeZipEntryPath('../../etc/passwd')).toBe('etc/passwd');
    expect(sanitizeZipEntryPath('bad\x00dir\x1f/..\\file\x7f.cpp')).toBe('baddir/file.cpp');
    expect(sanitizeZipEntryPath('..\\..\\..', 'fallback.cpp')).toBe('fallback.cpp');

    const maliciousFiles: WorkspaceFile[] = [
      {
        id: '1',
        name: 'escape.cpp',
        path: 'C:\\evil\\..\\..\\escape\x00.cpp',
        language: 'cpp',
        content: 'int main(){}',
        updatedAt: Date.now(),
      },
    ];
    const zipBuf = await buildWorkspaceZipArrayBuffer(maliciousFiles);
    const loadedZip = await JSZip.loadAsync(zipBuf);
    const entryNames = Object.keys(loadedZip.files).filter((k) => !loadedZip.files[k].dir);
    expect(entryNames).toEqual(['evil/escape.cpp']);

    expect(sanitizeImportFilename('C:\\Users\\alice\\..\\lab1.cpp')).toBe('lab1.cpp');
    expect(sanitizeImportFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeImportFilename('..\\..\\..')).toBe('imported.cpp');
    expect(sanitizeImportFilename('bad\x00name\r\n.cpp')).toBe('badname.cpp');
  });

  it('bounds AI attachments with chunked base64 and disables password autofill on admin/vault inputs', () => {
    expect(MAX_AI_ATTACHMENTS).toBe(5);
    expect(MAX_AI_ATTACHMENT_BYTES).toBe(5 * 1024 * 1024);

    // Verify chunked base64 matches Node Buffer across multi-chunk payload (> 32 KB)
    const sample = new Uint8Array(70_000);
    for (let i = 0; i < sample.length; i++) sample[i] = i & 0xff;
    expect(uint8ArrayToBase64(sample)).toBe(Buffer.from(sample).toString('base64'));

    const aiRailSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/ai/AiRail.tsx'),
      'utf8'
    );
    const aiVaultSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/modals/settings/AiVaultTab.tsx'),
      'utf8'
    );
    expect(aiRailSrc).not.toContain('autoComplete="current-password"');
    expect(aiVaultSrc).not.toContain('autoComplete="current-password"');
    expect(aiRailSrc).toMatch(/data-testid="admin-unlock-password-input"[\s\S]*?autoComplete="off"/);
    expect(aiVaultSrc).toMatch(/data-testid="settings-admin-unlock-input"[\s\S]*?autoComplete="off"/);
    expect(aiVaultSrc).toMatch(/data-testid="vault-key-input"[\s\S]*?autoComplete="off"/);
  });

  it('never registers window.onmessage or wipes window.fetch when js.worker is imported on main thread', async () => {
    const fakeWindow: Record<string, unknown> = {
      fetch: vi.fn(),
      onmessage: null,
    };
    const origWindow = (globalThis as Record<string, unknown>).window;
    const origSelf = (globalThis as Record<string, unknown>).self;
    (globalThis as Record<string, unknown>).window = fakeWindow;
    (globalThis as Record<string, unknown>).self = fakeWindow;
    vi.resetModules();
    try {
      const mod = await import('../../src/services/js.worker');
      expect(fakeWindow.onmessage).toBeNull();
      expect(typeof fakeWindow.fetch).toBe('function');
      mod.hardenWorkerGlobals();
      expect(typeof fakeWindow.fetch).toBe('function');
    } finally {
      if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = origWindow;
      if (origSelf === undefined) delete (globalThis as Record<string, unknown>).self;
      else (globalThis as Record<string, unknown>).self = origSelf;
    }
  });
});
