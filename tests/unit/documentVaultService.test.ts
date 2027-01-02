import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CapabilitiesResponse, WorkspaceDocumentMeta } from '../../shared/types';
import { createApp } from '../../server/index';
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  createDocumentVaultService,
  DocumentVaultError,
  getSafeServeContentType,
  isValidDocumentId,
  MAX_DOCUMENT_FILE_BYTES,
  MAX_DOCUMENT_VAULT_BYTES,
  sanitizeDocumentName,
} from '../../server/workspace/documentVaultService';
import { createWorkspaceService } from '../../server/workspace/workspaceService';

const tempDirs: string[] = [];

async function makeTempWorkspace(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cpp-studio-docvault-'));
  tempDirs.push(dir);
  return dir;
}

async function startTestServer(overrides: Parameters<typeof createApp>[0]): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = createApp(overrides);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral test server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('DocumentVaultService (unit)', () => {
  it('saves, lists, streams, updates, and deletes documents with atomic manifest & SHA-256', async () => {
    const root = await makeTempWorkspace();
    const vault = createDocumentVaultService({ workspaceRoot: root });

    expect(MAX_DOCUMENT_FILE_BYTES).toBe(25 * 1024 * 1024);
    expect(MAX_DOCUMENT_VAULT_BYTES).toBe(250 * 1024 * 1024);
    expect(vault.getCapabilities()).toMatchObject({
      available: true,
      mode: 'disk',
      maxFileBytes: MAX_DOCUMENT_FILE_BYTES,
      maxVaultBytes: MAX_DOCUMENT_VAULT_BYTES,
      allowedExtensions: [...ALLOWED_DOCUMENT_EXTENSIONS],
    });

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8');
    const expectedSha = crypto.createHash('sha256').update(pdfBytes).digest('hex');

    const saved = await vault.saveDocument(pdfBytes, 'Lecture 03 - Graphs.pdf', {
      folder: 'CS201/Week 3',
      pageCount: 18,
    });

    expect(isValidDocumentId(saved.id)).toBe(true);
    expect(saved.name).toBe('Lecture 03 - Graphs.pdf');
    expect(saved.mime).toBe('application/pdf');
    expect(saved.ext).toBe('.pdf');
    expect(saved.size).toBe(pdfBytes.length);
    expect(saved.sha256).toBe(expectedSha);
    expect(saved.storage).toBe('disk');
    expect(saved.folder).toBe('CS201/Week 3');
    expect(saved.pageCount).toBe(18);

    // Ensure no lingering .tmp manifest files exist in workspace/docs/
    const docsEntries = await fsp.readdir(path.join(root, 'docs'));
    expect(docsEntries.some((entry) => entry.endsWith('.tmp'))).toBe(false);
    expect(docsEntries).toContain('manifest.json');

    // List
    const list = await vault.listDocuments();
    expect(list.mode).toBe('disk');
    expect(list.totalBytes).toBe(pdfBytes.length);
    expect(list.documents).toHaveLength(1);
    expect(list.documents[0].id).toBe(saved.id);

    // Stream back exact bytes
    const streamed = await vault.getDocumentStream(saved.id);
    const chunks: Buffer[] = [];
    for await (const chunk of streamed.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).equals(pdfBytes)).toBe(true);
    expect(streamed.contentType).toBe('application/pdf');
    expect(streamed.contentLength).toBe(pdfBytes.length);

    // Update name and folder
    const updated = await vault.updateDocumentMeta(saved.id, {
      name: 'Graphs Revised',
      folder: 'CS201/Final',
    });
    expect(updated.name).toBe('Graphs Revised.pdf');
    expect(updated.folder).toBe('CS201/Final');

    // Clear folder
    const clearedFolder = await vault.updateDocumentMeta(saved.id, { folder: null });
    expect(clearedFolder.folder).toBeUndefined();

    // Delete
    const deleted = await vault.deleteDocument(saved.id);
    expect(deleted).toEqual({ deleted: true, id: saved.id });
    const afterDelete = await vault.listDocuments();
    expect(afterDelete.documents).toHaveLength(0);
    expect(afterDelete.totalBytes).toBe(0);
  });

  it('rejects path traversal, invalid IDs, disallowed extensions, and active HTML types', async () => {
    const root = await makeTempWorkspace();
    const vault = createDocumentVaultService({ workspaceRoot: root });

    expect(() => vault.ensureSafePath('../secret.pdf')).toThrow(DocumentVaultError);
    expect(() => vault.ensureSafePath('sub/nested.pdf')).toThrow(DocumentVaultError);
    expect(() => vault.ensureSafePath('.hidden.pdf')).toThrow(DocumentVaultError);
    expect(() => vault.ensureSafePath('bad\0name.pdf')).toThrow(DocumentVaultError);

    expect(isValidDocumentId('../evil')).toBe(false);
    expect(isValidDocumentId('doc with space')).toBe(false);
    expect(isValidDocumentId('')).toBe(false);
    expect(isValidDocumentId('doc_valid-123')).toBe(true);

    expect(sanitizeDocumentName('../../dir/notes?.md')).toBe('notes.md');

    await expect(
      vault.saveDocument(Buffer.from('<script>alert(1)</script>'), 'xss.html')
    ).rejects.toMatchObject({ statusCode: 415, code: 'DOCUMENT_UNSUPPORTED_TYPE' });

    await expect(
      vault.saveDocument(Buffer.from('<svg onload="alert(1)"/>'), 'diagram.svg')
    ).rejects.toMatchObject({ statusCode: 415, code: 'DOCUMENT_UNSUPPORTED_TYPE' });

    await expect(
      vault.saveDocument(Buffer.from('binary'), 'payload.exe')
    ).rejects.toMatchObject({ statusCode: 415, code: 'DOCUMENT_UNSUPPORTED_TYPE' });

    // Defense-in-depth: tampered manifest entry with text/html must be forced to text/plain
    expect(getSafeServeContentType('text/html', '.html')).toBe('text/plain; charset=utf-8');
    expect(getSafeServeContentType('text/html; charset=utf-8', '.txt')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(getSafeServeContentType('image/svg+xml', '.svg')).toBe('text/plain; charset=utf-8');
    expect(getSafeServeContentType('application/pdf', '.pdf')).toBe('application/pdf');
  });

  it('enforces per-file and cumulative vault size limits with HTTP 413', async () => {
    const root = await makeTempWorkspace();
    const vault = createDocumentVaultService({
      workspaceRoot: root,
      maxFileBytes: 1024,
      maxVaultBytes: 1800,
    });

    await expect(
      vault.saveDocument(Buffer.alloc(1025, 0x41), 'too-big.pdf')
    ).rejects.toMatchObject({ statusCode: 413, code: 'DOCUMENT_TOO_LARGE' });

    await vault.saveDocument(Buffer.alloc(1000, 0x41), 'part1.pdf');

    await expect(
      vault.saveDocument(Buffer.alloc(900, 0x42), 'part2.pdf')
    ).rejects.toMatchObject({ statusCode: 413, code: 'DOCUMENT_VAULT_QUOTA_EXCEEDED' });
  });

  it('enforces readOnly / publicCloudMode with HTTP 403 on mutations and indexeddb mode', async () => {
    const root = await makeTempWorkspace();
    const cloudVault = createDocumentVaultService({
      workspaceRoot: root,
      publicCloudMode: true,
    });

    expect(cloudVault.getCapabilities()).toMatchObject({
      available: false,
      mode: 'indexeddb',
    });

    const list = await cloudVault.listDocuments();
    expect(list.documents).toEqual([]);
    expect(list.mode).toBe('indexeddb');

    await expect(
      cloudVault.saveDocument(Buffer.from('hello'), 'notes.txt')
    ).rejects.toMatchObject({ statusCode: 403, code: 'DOCUMENT_VAULT_READ_ONLY' });

    await expect(
      cloudVault.updateDocumentMeta('doc_abc', { name: 'new.txt' })
    ).rejects.toMatchObject({ statusCode: 403, code: 'DOCUMENT_VAULT_READ_ONLY' });

    await expect(cloudVault.deleteDocument('doc_abc')).rejects.toMatchObject({
      statusCode: 403,
      code: 'DOCUMENT_VAULT_READ_ONLY',
    });
  });

  it('excludes workspace/docs/ from WorkspaceService.listFiles()', async () => {
    const root = await makeTempWorkspace();
    const workspace = createWorkspaceService({ workspaceRoot: root });
    const vault = createDocumentVaultService({ workspaceRoot: root });

    await workspace.writeFile('main.cpp', 'int main() { return 0; }\n');
    await workspace.writeFile('lab_notes.md', '# Lab 1\n');
    await vault.saveDocument(Buffer.from('text doc inside docs vault'), 'handout.txt');
    await vault.saveDocument(Buffer.from('%PDF-1.4\n%%EOF'), 'slides.pdf');

    // Confirm docs/manifest.json exists on disk
    expect(fs.existsSync(path.join(root, 'docs', 'manifest.json'))).toBe(true);

    const files = await workspace.listFiles();
    const paths = files.map((f) => f.path);
    expect(paths).toContain('main.cpp');
    expect(paths).toContain('lab_notes.md');
    expect(paths.some((p) => p === 'docs' || p.startsWith('docs/'))).toBe(false);
  });
});

describe('Document Vault HTTP API & AI stream contract (server/index.ts)', () => {
  it('mounts /api/workspace/documents CRUD, streams with nosniff/inline, and exposes capabilities', async () => {
    const root = await makeTempWorkspace();
    const server = await startTestServer({
      workspaceRoot: root,
      publicCloudMode: false,
    });

    try {
      // 1. Capabilities include documentVault
      const capRes = await fetch(`${server.baseUrl}/api/capabilities`);
      expect(capRes.status).toBe(200);
      const cap = (await capRes.json()) as CapabilitiesResponse;
      expect(cap.documentVault).toMatchObject({
        available: true,
        mode: 'disk',
        maxFileBytes: MAX_DOCUMENT_FILE_BYTES,
        maxVaultBytes: MAX_DOCUMENT_VAULT_BYTES,
      });

      // 2. Upload PDF via raw binary endpoint
      const pdfBytes = Buffer.from('%PDF-1.7\n% Test PDF Content\n%%EOF', 'utf8');
      const uploadRes = await fetch(`${server.baseUrl}/api/workspace/documents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-Document-Name': encodeURIComponent('Algorithms Sheet #1.pdf'),
          'X-Document-Folder': encodeURIComponent('CS301/Midterm'),
        },
        body: pdfBytes,
      });
      expect(uploadRes.status).toBe(201);
      const uploaded = (await uploadRes.json()) as { document: WorkspaceDocumentMeta };
      expect(uploaded.document.name).toBe('Algorithms Sheet #1.pdf');
      expect(uploaded.document.folder).toBe('CS301/Midterm');
      expect(uploaded.document.mime).toBe('application/pdf');

      // 3. Reject HTML uploads
      const htmlRes = await fetch(`${server.baseUrl}/api/workspace/documents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/html',
          'X-Document-Name': 'evil.html',
        },
        body: '<html><script>alert(1)</script></html>',
      });
      expect(htmlRes.status).toBe(415);

      // 4. List documents
      const listRes = await fetch(`${server.baseUrl}/api/workspace/documents`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        documents: WorkspaceDocumentMeta[];
        totalBytes: number;
        maxBytes: number;
        mode: string;
      };
      expect(listJson.documents).toHaveLength(1);
      expect(listJson.totalBytes).toBe(pdfBytes.length);
      expect(listJson.mode).toBe('disk');

      // 5. Stream raw file with strict security headers
      const rawRes = await fetch(
        `${server.baseUrl}/api/workspace/documents/${uploaded.document.id}/raw`
      );
      expect(rawRes.status).toBe(200);
      expect(rawRes.headers.get('content-type')).toBe('application/pdf');
      expect(rawRes.headers.get('content-disposition')).toContain('inline;');
      expect(rawRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(rawRes.headers.get('cache-control')).toBe('private, max-age=3600');
      const streamedBuf = Buffer.from(await rawRes.arrayBuffer());
      expect(streamedBuf.equals(pdfBytes)).toBe(true);

      // 6. PATCH rename & folder
      const patchRes = await fetch(
        `${server.baseUrl}/api/workspace/documents/${uploaded.document.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Algorithms Final.pdf', folder: 'CS301/Final' }),
        }
      );
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { document: WorkspaceDocumentMeta };
      expect(patched.document.name).toBe('Algorithms Final.pdf');
      expect(patched.document.folder).toBe('CS301/Final');

      // 7. DELETE document
      const delRes = await fetch(
        `${server.baseUrl}/api/workspace/documents/${uploaded.document.id}`,
        { method: 'DELETE' }
      );
      expect(delRes.status).toBe(200);
      expect(await delRes.json()).toEqual({ deleted: true, id: uploaded.document.id });

      const missingRes = await fetch(
        `${server.baseUrl}/api/workspace/documents/${uploaded.document.id}/raw`
      );
      expect(missingRes.status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('returns 403 on document vault writes in publicCloudMode and relaxes /api/ai/stream for documentSources', async () => {
    const root = await makeTempWorkspace();
    const server = await startTestServer({
      workspaceRoot: root,
      publicCloudMode: true,
    });

    try {
      const capRes = await fetch(`${server.baseUrl}/api/capabilities`);
      const cap = (await capRes.json()) as CapabilitiesResponse;
      expect(cap.documentVault).toMatchObject({
        available: false,
        mode: 'indexeddb',
      });

      const uploadRes = await fetch(`${server.baseUrl}/api/workspace/documents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-Document-Name': 'cloud.pdf',
        },
        body: Buffer.from('%PDF-1.4'),
      });
      expect(uploadRes.status).toBe(403);

      // /api/ai/stream without fileName AND without documentSources -> 400
      const badAiRes = await fetch(`${server.baseUrl}/api/ai/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          messages: [{ role: 'user', content: 'hi' }],
          context: {
            baseHash: '',
            totalLines: 0,
            cursorLine: 1,
            activeLanguage: 'cpp',
            diagnostics: [],
            foreignDiagnostics: [],
            numberedCodeWindow: '',
          },
        }),
      });
      expect(badAiRes.status).toBe(400);

      // /api/ai/stream without fileName BUT WITH non-empty documentSources -> passes 400 validation
      // (in publicCloudMode without BYOK key, reaches auth guard 403 ADMIN_KEY_LOCKED without network calls)
      const docAiRes = await fetch(`${server.baseUrl}/api/ai/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'gemini',
          model: 'gemini-2.5-flash',
          taskIntent: 'doc_qa',
          messages: [{ role: 'user', content: 'Summarize page 1' }],
          context: {
            baseHash: '',
            totalLines: 0,
            cursorLine: 1,
            activeLanguage: 'cpp',
            diagnostics: [],
            foreignDiagnostics: [],
            numberedCodeWindow: '',
            includeActiveCode: false,
            documentSources: [
              {
                docId: 'doc_1',
                title: 'Spec.pdf',
                totalPages: 1,
                chunks: [{ pageStart: 1, pageEnd: 1, text: '[Page 1]\nSpec content.' }],
                truncated: false,
              },
            ],
          },
        }),
      });
      expect(docAiRes.status).not.toBe(400);
      expect(docAiRes.status).toBe(403);
      const docAiBody = (await docAiRes.json()) as { code?: string };
      expect(docAiBody.code).toBe('ADMIN_KEY_LOCKED');
    } finally {
      await server.close();
    }
  });
});
