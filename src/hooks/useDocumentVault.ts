import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DocumentCachedSummary,
  DocumentTextIndex,
  StorageMode,
  WorkspaceDocumentMeta,
} from '@shared/types';
import { ApiHttpError, resolveTrustedAppApiUrl } from '@/services/apiClient';
import { getFirebaseIdToken } from '@/services/authService';
import {
  computeBufferSha256,
  indexDocumentFile,
  runOcrOnDocumentPage,
} from '@/services/documentIndexService';
import {
  deleteDocumentArtifacts,
  deleteDocumentIndex,
  getDocumentBlob,
  getDocumentIndex,
  listDocumentIndexes,
  listDocumentMetas,
  saveDocumentBlob,
  saveDocumentIndex,
  saveDocumentMeta,
} from '@/storage/idbStore';

export const MAX_DOCUMENT_FILE_BYTES = 100 * 1024 * 1024; // 100 MB per file
export const DEFAULT_MAX_VAULT_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB private per-browser/device cap
const LAST_ACTIVE_DOC_PREFIX = 'cpp_studio_last_active_doc_v1:';

function getLastActiveDocKey(activeUid?: string | null): string {
  return `${LAST_ACTIVE_DOC_PREFIX}${activeUid?.trim() || 'guest'}`;
}

function readSavedActiveDocId(activeUid?: string | null): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getLastActiveDocKey(activeUid));
    return raw?.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export const ALLOWED_VAULT_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.docx',
  '.md',
  '.txt',
] as const;

const ALLOWED_EXTENSION_SET = new Set<string>(ALLOWED_VAULT_EXTENSIONS);

const EXTENSION_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export interface UseDocumentVaultOptions {
  diskAvailable: boolean;
  activeUid?: string | null;
}

export interface UseDocumentVaultResult {
  documents: WorkspaceDocumentMeta[];
  indexesById: Record<string, DocumentTextIndex>;
  totalBytes: number;
  maxBytes: number;
  storageMode: StorageMode;
  loading: boolean;
  error: string | null;
  indexingIds: string[];
  activeDocId: string | null;
  openDocument: (id: string) => void;
  closeDocument: () => void;
  uploadDocument: (file: File, folder?: string) => Promise<WorkspaceDocumentMeta>;
  deleteDocument: (id: string) => Promise<void>;
  renameDocument: (id: string, name: string) => Promise<WorkspaceDocumentMeta>;
  updateDocumentFolder: (id: string, folder: string | null) => Promise<WorkspaceDocumentMeta>;
  refreshDocuments: () => Promise<void>;
  getDocumentBlobUrl: (id: string) => Promise<string>;
  getDocumentBytes: (id: string) => Promise<Uint8Array>;
  updateLastPage: (docId: string, page: number) => Promise<void>;
  saveCachedSummary: (docId: string, summary: DocumentCachedSummary) => Promise<void>;
  runPageOcr: (
    docId: string,
    page: number,
    canvas: HTMLCanvasElement | Blob
  ) => Promise<DocumentTextIndex>;
}

interface DiskListResponse {
  documents: WorkspaceDocumentMeta[];
  totalBytes: number;
  maxBytes: number;
  mode: StorageMode;
}

function getFileExtension(name: string): string {
  const base = (name || '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const dotIdx = base.lastIndexOf('.');
  return dotIdx > 0 ? base.slice(dotIdx) : '';
}

function sanitizeClientDocName(rawName: string): string {
  const normalized = (rawName || '').replace(/\\/g, '/').trim();
  const base = normalized.split('/').filter(Boolean).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) {
    throw new Error('Invalid document filename.');
  }
  return cleaned.slice(0, 160);
}

function validateDocumentExtension(name: string): { ext: string; mime: string } {
  const ext = getFileExtension(name);
  if (ext === '.html' || ext === '.htm' || ext === '.xhtml' || ext === '.svg') {
    throw new Error(`Executable or active file type "${ext}" is not allowed in Documents.`);
  }
  if (!ext || !ALLOWED_EXTENSION_SET.has(ext)) {
    throw new Error(
      `Unsupported document type "${ext || 'unknown'}". Allowed: ${ALLOWED_VAULT_EXTENSIONS.join(', ')}.`
    );
  }
  return {
    ext,
    mime: EXTENSION_TO_MIME[ext] ?? 'application/octet-stream',
  };
}

export function isAllowedDocumentFile(fileOrName: File | string): boolean {
  const name = typeof fileOrName === 'string' ? fileOrName : fileOrName.name;
  const ext = getFileExtension(name);
  return ALLOWED_EXTENSION_SET.has(ext);
}

function resolveRawUploadContentType(file: File, ext: string): string {
  const declared = (file.type || '').trim().toLowerCase();
  if (
    declared === 'application/pdf' ||
    declared === 'application/octet-stream' ||
    declared === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    declared.startsWith('image/') ||
    declared.startsWith('text/')
  ) {
    return declared;
  }
  if (ext === '.md' || ext === '.txt') return 'text/plain; charset=utf-8';
  return EXTENSION_TO_MIME[ext] ?? 'application/octet-stream';
}

function generateDocumentId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `doc_${ts}_${rand}`;
}

async function resolveOptionalAuthHeader(): Promise<Record<string, string>> {
  try {
    const token = await getFirebaseIdToken(false);
    if (token?.trim()) {
      return { Authorization: `Bearer ${token.trim()}` };
    }
  } catch {
    // Non-fatal when Firebase Auth is unavailable
  }
  return {};
}

async function parseError(response: Response): Promise<ApiHttpError> {
  let message = `HTTP ${response.status} ${response.statusText}`;
  let code: string | undefined;
  try {
    const text = await response.text();
    if (text) {
      try {
        const parsed = JSON.parse(text) as { error?: string; message?: string; code?: string };
        message = parsed.error || parsed.message || message;
        code = parsed.code;
      } catch {
        message = text.slice(0, 300);
      }
    }
  } catch {
    // Fallback to status message
  }
  return new ApiHttpError(message, response.status, { code });
}

export function useDocumentVault({
  diskAvailable,
  activeUid,
}: UseDocumentVaultOptions): UseDocumentVaultResult {
  const [documents, setDocuments] = useState<WorkspaceDocumentMeta[]>([]);
  const [indexesById, setIndexesById] = useState<Record<string, DocumentTextIndex>>({});
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [maxBytes, setMaxBytes] = useState<number>(DEFAULT_MAX_VAULT_BYTES);
  const [storageMode, setStorageMode] = useState<StorageMode>(
    diskAvailable ? 'disk' : 'indexeddb'
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [indexingIds, setIndexingIds] = useState<string[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(() =>
    readSavedActiveDocId(activeUid)
  );
  const prevScopeUidRef = useRef<string | null | undefined>(activeUid);
  const hasLoadedDocsRef = useRef<boolean>(false);

  const documentsRef = useRef<WorkspaceDocumentMeta[]>(documents);
  documentsRef.current = documents;

  const indexesRef = useRef<Record<string, DocumentTextIndex>>(indexesById);
  indexesRef.current = indexesById;

  const storageModeRef = useRef<StorageMode>(storageMode);
  storageModeRef.current = storageMode;

  const indexingSetRef = useRef<Set<string>>(new Set());
  const blobUrlCacheRef = useRef<Map<string, { key: string; url: string }>>(new Map());
  const rawBytesCacheRef = useRef<Map<string, { sha256: string; bytes: Uint8Array }>>(new Map());
  const mountedRef = useRef<boolean>(true);
  const persistRequestedRef = useRef<boolean>(false);

  const cacheRawBytes = useCallback((docId: string, sha256: string, bytes: Uint8Array) => {
    if (bytes.byteLength === 0) return;
    const copy = bytes.slice();
    const cache = rawBytesCacheRef.current;
    cache.delete(docId);
    cache.set(docId, { sha256, bytes: copy });
    // Keep cache bounded to 5 recent docs
    while (cache.size > 5) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }, []);

  const revokeCachedUrl = useCallback((docId: string) => {
    const existing = blobUrlCacheRef.current.get(docId);
    if (existing) {
      URL.revokeObjectURL(existing.url);
      blobUrlCacheRef.current.delete(docId);
    }
    rawBytesCacheRef.current.delete(docId);
  }, []);

  const revokeAllCachedUrls = useCallback(() => {
    for (const entry of blobUrlCacheRef.current.values()) {
      URL.revokeObjectURL(entry.url);
    }
    blobUrlCacheRef.current.clear();
    rawBytesCacheRef.current.clear();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokeAllCachedUrls();
    };
  }, [revokeAllCachedUrls]);

  const setDocIndexing = useCallback((docId: string, active: boolean) => {
    if (active) {
      indexingSetRef.current.add(docId);
    } else {
      indexingSetRef.current.delete(docId);
    }
    if (!mountedRef.current) return;
    setIndexingIds(Array.from(indexingSetRef.current));
  }, []);

  const loadIndexesFromIdb = useCallback(async (): Promise<Record<string, DocumentTextIndex>> => {
    const all = await listDocumentIndexes();
    const map: Record<string, DocumentTextIndex> = {};
    for (const idx of all) {
      map[idx.docId] = idx;
    }
    return map;
  }, []);

  const refreshDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let nextDocs: WorkspaceDocumentMeta[] = [];
      let nextTotal = 0;
      let nextMax = DEFAULT_MAX_VAULT_BYTES;
      let resolvedMode: StorageMode = diskAvailable ? 'disk' : 'indexeddb';

      if (diskAvailable) {
        try {
          const authHeader = await resolveOptionalAuthHeader();
          const res = await fetch(resolveTrustedAppApiUrl('/api/workspace/documents'), {
            method: 'GET',
            credentials: 'include',
            headers: { ...authHeader },
          });
          if (!res.ok) {
            if (res.status === 403 || res.status === 404) {
              resolvedMode = 'indexeddb';
            } else {
              throw await parseError(res);
            }
          } else {
            const payload = (await res.json()) as DiskListResponse;
            if (payload.mode === 'indexeddb') {
              resolvedMode = 'indexeddb';
            } else {
              resolvedMode = 'disk';
              nextDocs = Array.isArray(payload.documents) ? payload.documents : [];
              nextTotal =
                typeof payload.totalBytes === 'number'
                  ? payload.totalBytes
                  : nextDocs.reduce((sum, d) => sum + (d.size || 0), 0);
              nextMax =
                typeof payload.maxBytes === 'number' && payload.maxBytes > 0
                  ? payload.maxBytes
                  : DEFAULT_MAX_VAULT_BYTES;
            }
          }
        } catch {
          // Graceful offline/cloud fallback to IndexedDB
          resolvedMode = 'indexeddb';
        }
      }

      if (resolvedMode === 'indexeddb') {
        if (!persistRequestedRef.current) {
          persistRequestedRef.current = true;
          try {
            const alreadyPersisted = await navigator.storage?.persisted?.();
            if (!alreadyPersisted) {
              void navigator.storage?.persist?.();
            }
          } catch {
            // Persistent storage API unsupported in this browser
          }
        }
        nextDocs = await listDocumentMetas();
        nextTotal = nextDocs.reduce((sum, d) => sum + (d.size || 0), 0);
        nextMax = DEFAULT_MAX_VAULT_BYTES;
        try {
          const estimate = await navigator.storage?.estimate?.();
          if (typeof estimate?.quota === 'number' && estimate.quota > 0) {
            const safeBrowserCap = Math.floor(estimate.quota * 0.5);
            nextMax = Math.min(DEFAULT_MAX_VAULT_BYTES, Math.max(250 * 1024 * 1024, safeBrowserCap));
          }
        } catch {
          // Keep 5 GB default cap when storage estimate is unavailable
        }
      }

      const idxMap = await loadIndexesFromIdb();

      if (!mountedRef.current) return;
      hasLoadedDocsRef.current = true;
      setStorageMode(resolvedMode);
      setDocuments(nextDocs);
      setTotalBytes(nextTotal);
      setMaxBytes(nextMax);
      setIndexesById(idxMap);
      setActiveDocId((curr) => {
        const candidate = curr ?? readSavedActiveDocId(activeUid);
        return candidate && nextDocs.some((doc) => doc.id === candidate) ? candidate : null;
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load documents.');
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [activeUid, diskAvailable, loadIndexesFromIdb]);

  // Persist active open document per user across reloads (only after initial doc list loads)
  useEffect(() => {
    if (!hasLoadedDocsRef.current) return;
    try {
      if (typeof localStorage === 'undefined') return;
      const key = getLastActiveDocKey(activeUid);
      if (activeDocId) {
        localStorage.setItem(key, activeDocId);
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage write errors
    }
  }, [activeDocId, activeUid]);

  // Reload whenever storage availability or authenticated UID scope changes
  useEffect(() => {
    const uidChanged = prevScopeUidRef.current !== activeUid;
    prevScopeUidRef.current = activeUid;
    revokeAllCachedUrls();
    if (uidChanged) {
      hasLoadedDocsRef.current = false;
      setActiveDocId(readSavedActiveDocId(activeUid));
    }
    void refreshDocuments();
  }, [activeUid, refreshDocuments, revokeAllCachedUrls]);

  const getDocumentBytes = useCallback(async (id: string): Promise<Uint8Array> => {
    const doc = documentsRef.current.find((d) => d.id === id);
    const cached = rawBytesCacheRef.current.get(id);
    if (cached && cached.bytes.byteLength > 0 && (!doc?.sha256 || cached.sha256 === doc.sha256)) {
      return cached.bytes.slice();
    }

    const effectiveMode = doc?.storage ?? storageModeRef.current;

    if (effectiveMode === 'disk') {
      const authHeader = await resolveOptionalAuthHeader();
      const baseUrl = resolveTrustedAppApiUrl(
        `/api/workspace/documents/${encodeURIComponent(id)}/raw`
      );
      const fetchFresh = async (url: string): Promise<Uint8Array> => {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          headers: { ...authHeader },
        });
        if (!res.ok) {
          throw await parseError(res);
        }
        return new Uint8Array(await res.arrayBuffer());
      };

      let result = await fetchFresh(baseUrl);
      if (result.byteLength === 0) {
        result = await fetchFresh(`${baseUrl}?t=${Date.now()}`);
      }
      if (result.byteLength === 0) {
        throw new Error('The document returned zero bytes from local storage. Try re-uploading it.');
      }
      cacheRawBytes(id, doc?.sha256 ?? '', result);
      return result.slice();
    }

    const blobRecord = await getDocumentBlob(id);
    if (!blobRecord) {
      throw new Error('Document binary payload not found in local vault.');
    }
    const result = new Uint8Array(await blobRecord.blob.arrayBuffer());
    if (result.byteLength === 0) {
      throw new Error('The stored document payload is empty (0 bytes). Try re-uploading it.');
    }
    cacheRawBytes(id, doc?.sha256 ?? '', result);
    return result.slice();
  }, [cacheRawBytes]);

  const getDocumentBlobUrl = useCallback(
    async (id: string): Promise<string> => {
      const doc = documentsRef.current.find((d) => d.id === id);
      const cacheKey = `${id}:${doc?.sha256 ?? ''}:${doc?.updatedAt ?? 0}`;
      const cached = blobUrlCacheRef.current.get(id);
      if (cached && cached.key === cacheKey) {
        return cached.url;
      }

      if (cached) {
        URL.revokeObjectURL(cached.url);
        blobUrlCacheRef.current.delete(id);
      }

      const bytes = await getDocumentBytes(id);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const mime = doc?.mime || 'application/octet-stream';
      const blob = new Blob([copy.buffer], { type: mime });
      const url = URL.createObjectURL(blob);
      blobUrlCacheRef.current.set(id, { key: cacheKey, url });
      return url;
    },
    [getDocumentBytes]
  );

  const persistPageCount = useCallback(async (doc: WorkspaceDocumentMeta, pageCount: number) => {
    if (!Number.isInteger(pageCount) || pageCount <= 0 || doc.pageCount === pageCount) {
      return;
    }

    const updatedDoc: WorkspaceDocumentMeta = { ...doc, pageCount };
    if (mountedRef.current) {
      setDocuments((prev) => prev.map((d) => (d.id === doc.id ? updatedDoc : d)));
    }

    try {
      if (doc.storage === 'disk') {
        const authHeader = await resolveOptionalAuthHeader();
        await fetch(
          resolveTrustedAppApiUrl(`/api/workspace/documents/${encodeURIComponent(doc.id)}`),
          {
            method: 'PATCH',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              ...authHeader,
            },
            body: JSON.stringify({ pageCount }),
          }
        );
      } else {
        await saveDocumentMeta(updatedDoc);
      }
    } catch {
      // Non-fatal metadata update
    }
  }, []);

  const runIndexingForDoc = useCallback(
    async (
      doc: WorkspaceDocumentMeta,
      bytesInput?: Uint8Array
    ): Promise<DocumentTextIndex | null> => {
      if (indexingSetRef.current.has(doc.id)) {
        return indexesRef.current[doc.id] ?? null;
      }
      setDocIndexing(doc.id, true);
      try {
        const bytes = bytesInput ?? (await getDocumentBytes(doc.id));
        const previousIndex = indexesRef.current[doc.id] ?? (await getDocumentIndex(doc.id));
        const freshIndex = await indexDocumentFile({
          docId: doc.id,
          title: doc.name,
          ext: doc.ext,
          mime: doc.mime,
          data: bytes,
          sha256: doc.sha256,
        });

        // Preserve reading position & summary only if content hash did not change
        const mergedIndex: DocumentTextIndex =
          previousIndex && previousIndex.sha256 === freshIndex.sha256
            ? {
                ...freshIndex,
                lastPage: previousIndex.lastPage,
                cachedSummary: previousIndex.cachedSummary,
              }
            : freshIndex;

        await saveDocumentIndex(mergedIndex);
        if (mountedRef.current) {
          setIndexesById((prev) => ({ ...prev, [doc.id]: mergedIndex }));
        }
        if (mergedIndex.pageCount > 0 && doc.pageCount !== mergedIndex.pageCount) {
          void persistPageCount(doc, mergedIndex.pageCount);
        }
        return mergedIndex;
      } catch (err) {
        if (mountedRef.current) {
          setError(
            err instanceof Error
              ? `Indexing failed for ${doc.name}: ${err.message}`
              : `Indexing failed for ${doc.name}.`
          );
        }
        return null;
      } finally {
        setDocIndexing(doc.id, false);
      }
    },
    [getDocumentBytes, persistPageCount, setDocIndexing]
  );

  const openDocument = useCallback(
    (id: string) => {
      setActiveDocId(id);
      const doc = documentsRef.current.find((d) => d.id === id);
      if (!doc) return;

      const existing = indexesRef.current[id];
      if (!existing || existing.sha256 !== doc.sha256) {
        void (async () => {
          const fromIdb = existing ?? (await getDocumentIndex(id));
          if (fromIdb && fromIdb.sha256 === doc.sha256) {
            if (mountedRef.current) {
              setIndexesById((prev) => ({ ...prev, [id]: fromIdb }));
            }
            return;
          }
          await runIndexingForDoc(doc);
        })();
      }
    },
    [runIndexingForDoc]
  );

  const closeDocument = useCallback(() => {
    setActiveDocId(null);
  }, []);

  const uploadDocument = useCallback(
    async (file: File, folder?: string): Promise<WorkspaceDocumentMeta> => {
      setError(null);
      const safeName = sanitizeClientDocName(file.name);
      const { ext, mime } = validateDocumentExtension(safeName);

      if (file.size <= 0) {
        throw new Error('Cannot upload an empty document.');
      }
      if (file.size > MAX_DOCUMENT_FILE_BYTES) {
        throw new Error(
          `Document exceeds the ${Math.round(MAX_DOCUMENT_FILE_BYTES / (1024 * 1024))} MB per-file limit.`
        );
      }

      const rawBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(rawBuffer);
      let savedDoc: WorkspaceDocumentMeta;

      if (storageModeRef.current === 'disk') {
        const authHeader = await resolveOptionalAuthHeader();
        const headers: Record<string, string> = {
          'Content-Type': resolveRawUploadContentType(file, ext),
          'X-Document-Name': encodeURIComponent(safeName),
          ...authHeader,
        };
        const trimmedFolder = folder?.trim();
        if (trimmedFolder) {
          headers['X-Document-Folder'] = encodeURIComponent(trimmedFolder);
        }

        const res = await fetch(resolveTrustedAppApiUrl('/api/workspace/documents'), {
          method: 'POST',
          credentials: 'include',
          headers,
          body: bytes.slice(),
        });

        if (!res.ok) {
          throw await parseError(res);
        }

        const payload = (await res.json()) as { document: WorkspaceDocumentMeta };
        savedDoc = payload.document;
      } else {
        const currentTotal = documentsRef.current.reduce((sum, d) => sum + (d.size || 0), 0);
        if (currentTotal + file.size > maxBytes) {
          throw new Error(
            `Document vault limit (${Math.round(maxBytes / (1024 * 1024))} MB) exceeded. Delete older documents to free space.`
          );
        }

        const sha256 = await computeBufferSha256(bytes);
        const now = Date.now();
        const id = generateDocumentId();
        savedDoc = {
          id,
          name: safeName,
          mime,
          ext,
          size: bytes.byteLength,
          sha256,
          createdAt: now,
          updatedAt: now,
          storage: 'indexeddb',
          ...(folder?.trim() ? { folder: folder.trim() } : {}),
        };

        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        await saveDocumentBlob({
          docId: id,
          blob: new Blob([copy.buffer], { type: mime }),
          mime,
          updatedAt: now,
        });
        await saveDocumentMeta(savedDoc);
      }

      if (mountedRef.current) {
        setDocuments((prev) => [savedDoc, ...prev.filter((d) => d.id !== savedDoc.id)]);
        setTotalBytes((prev) => prev + savedDoc.size);
      }

      cacheRawBytes(savedDoc.id, savedDoc.sha256, bytes);

      // Automatically index on upload using an isolated copy so caller buffers stay intact
      void runIndexingForDoc(savedDoc, bytes.slice());

      return savedDoc;
    },
    [cacheRawBytes, maxBytes, runIndexingForDoc]
  );

  const deleteDocument = useCallback(
    async (id: string): Promise<void> => {
      setError(null);
      const target = documentsRef.current.find((d) => d.id === id);
      const effectiveMode = target?.storage ?? storageModeRef.current;

      if (effectiveMode === 'disk') {
        const authHeader = await resolveOptionalAuthHeader();
        const res = await fetch(
          resolveTrustedAppApiUrl(`/api/workspace/documents/${encodeURIComponent(id)}`),
          {
            method: 'DELETE',
            credentials: 'include',
            headers: { ...authHeader },
          }
        );
        if (!res.ok && res.status !== 404) {
          throw await parseError(res);
        }
        await deleteDocumentIndex(id);
      } else {
        await deleteDocumentArtifacts(id);
      }

      revokeCachedUrl(id);

      if (mountedRef.current) {
        setDocuments((prev) => prev.filter((d) => d.id !== id));
        setIndexesById((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setTotalBytes((prev) => Math.max(0, prev - (target?.size ?? 0)));
        setActiveDocId((curr) => (curr === id ? null : curr));
      }
    },
    [revokeCachedUrl]
  );

  const renameDocument = useCallback(
    async (id: string, name: string): Promise<WorkspaceDocumentMeta> => {
      setError(null);
      const target = documentsRef.current.find((d) => d.id === id);
      if (!target) {
        throw new Error('Document not found.');
      }

      const safeName = sanitizeClientDocName(name);
      validateDocumentExtension(safeName);

      let updated: WorkspaceDocumentMeta;
      if (target.storage === 'disk') {
        const authHeader = await resolveOptionalAuthHeader();
        const res = await fetch(
          resolveTrustedAppApiUrl(`/api/workspace/documents/${encodeURIComponent(id)}`),
          {
            method: 'PATCH',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              ...authHeader,
            },
            body: JSON.stringify({ name: safeName }),
          }
        );
        if (!res.ok) {
          throw await parseError(res);
        }
        const payload = (await res.json()) as { document: WorkspaceDocumentMeta };
        updated = payload.document;
      } else {
        updated = {
          ...target,
          name: safeName,
          updatedAt: Date.now(),
        };
        await saveDocumentMeta(updated);
      }

      // Keep cached index title synchronized
      const existingIndex = indexesRef.current[id] ?? (await getDocumentIndex(id));
      if (existingIndex) {
        const updatedIndex: DocumentTextIndex = { ...existingIndex, title: updated.name };
        await saveDocumentIndex(updatedIndex);
        if (mountedRef.current) {
          setIndexesById((prev) => ({ ...prev, [id]: updatedIndex }));
        }
      }

      if (mountedRef.current) {
        setDocuments((prev) => prev.map((d) => (d.id === id ? updated : d)));
      }
      return updated;
    },
    []
  );

  const updateDocumentFolder = useCallback(
    async (id: string, folder: string | null): Promise<WorkspaceDocumentMeta> => {
      setError(null);
      const target = documentsRef.current.find((d) => d.id === id);
      if (!target) {
        throw new Error('Document not found.');
      }

      const normalizedFolder = folder?.trim() || null;
      let updated: WorkspaceDocumentMeta;

      if (target.storage === 'disk') {
        const authHeader = await resolveOptionalAuthHeader();
        const res = await fetch(
          resolveTrustedAppApiUrl(`/api/workspace/documents/${encodeURIComponent(id)}`),
          {
            method: 'PATCH',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              ...authHeader,
            },
            body: JSON.stringify({ folder: normalizedFolder }),
          }
        );
        if (!res.ok) {
          throw await parseError(res);
        }
        const payload = (await res.json()) as { document: WorkspaceDocumentMeta };
        updated = payload.document;
      } else {
        const { folder: _removed, ...rest } = target;
        updated = {
          ...rest,
          ...(normalizedFolder ? { folder: normalizedFolder } : {}),
          updatedAt: Date.now(),
        };
        await saveDocumentMeta(updated);
      }

      if (mountedRef.current) {
        setDocuments((prev) => prev.map((d) => (d.id === id ? updated : d)));
      }
      return updated;
    },
    []
  );

  const updateLastPage = useCallback(async (docId: string, page: number): Promise<void> => {
    const normalizedPage = Math.max(1, Math.floor(page));
    const existing = indexesRef.current[docId] ?? (await getDocumentIndex(docId));
    if (!existing || existing.lastPage === normalizedPage) return;

    const updated: DocumentTextIndex = {
      ...existing,
      lastPage: normalizedPage,
    };
    await saveDocumentIndex(updated);
    if (mountedRef.current) {
      setIndexesById((prev) => ({ ...prev, [docId]: updated }));
    }
  }, []);

  const saveCachedSummary = useCallback(
    async (docId: string, summary: DocumentCachedSummary): Promise<void> => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      const existing = indexesRef.current[docId] ?? (await getDocumentIndex(docId));
      const baseIndex: DocumentTextIndex = existing ?? {
        docId,
        title: doc?.name ?? 'Document',
        sha256: doc?.sha256 ?? '',
        pageCount: doc?.pageCount ?? 1,
        totalChars: 0,
        pages: [],
        outline: [],
        chunks: [],
        indexedAt: Date.now(),
      };

      const updated: DocumentTextIndex = {
        ...baseIndex,
        cachedSummary: summary,
      };
      await saveDocumentIndex(updated);
      if (mountedRef.current) {
        setIndexesById((prev) => ({ ...prev, [docId]: updated }));
      }
    },
    []
  );

  const runPageOcr = useCallback(
    async (
      docId: string,
      page: number,
      canvas: HTMLCanvasElement | Blob
    ): Promise<DocumentTextIndex> => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      const existing = indexesRef.current[docId] ?? (await getDocumentIndex(docId));
      const baseIndex: DocumentTextIndex = existing ?? {
        docId,
        title: doc?.name ?? 'Document',
        sha256: doc?.sha256 ?? '',
        pageCount: Math.max(doc?.pageCount ?? 1, page),
        totalChars: 0,
        pages: [],
        outline: [],
        chunks: [],
        indexedAt: Date.now(),
      };

      setDocIndexing(docId, true);
      try {
        const updated = await runOcrOnDocumentPage(baseIndex, page, canvas);
        await saveDocumentIndex(updated);
        if (mountedRef.current) {
          setIndexesById((prev) => ({ ...prev, [docId]: updated }));
        }
        return updated;
      } finally {
        setDocIndexing(docId, false);
      }
    },
    [setDocIndexing]
  );

  return {
    documents,
    indexesById,
    totalBytes,
    maxBytes,
    storageMode,
    loading,
    error,
    indexingIds,
    activeDocId,
    openDocument,
    closeDocument,
    uploadDocument,
    deleteDocument,
    renameDocument,
    updateDocumentFolder,
    refreshDocuments,
    getDocumentBlobUrl,
    getDocumentBytes,
    updateLastPage,
    saveCachedSummary,
    runPageOcr,
  };
}
