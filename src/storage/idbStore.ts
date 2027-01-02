import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  ChatThread,
  DocumentTextIndex,
  LLMProvider,
  WorkspaceDocumentMeta,
  WorkspaceFile,
} from '@shared/types';

export const IDB_NAME = 'cpp-ai-studio-db';
export const IDB_VERSION = 2;

export interface DocumentBlobRecord {
  docId: string;
  blob: Blob;
  mime: string;
  updatedAt: number;
}

export type VaultRecord =
  | {
      id: '__master_aes_key__';
      kind: 'master_key';
      key: CryptoKey;
      createdAt: number;
    }
  | {
      id: string;
      kind: 'provider_key';
      provider: LLMProvider;
      label: string;
      iv: Uint8Array;
      ciphertext: ArrayBuffer;
      maskedPreview: string;
      active: boolean;
      updatedAt: number;
    };

export interface WorkbenchDBSchema extends DBSchema {
  threads: {
    key: string;
    value: ChatThread;
    indexes: { 'by-updated': number };
  };
  sandboxFiles: {
    key: string;
    value: WorkspaceFile;
    indexes: { 'by-path': string };
  };
  vaultKeys: {
    key: string;
    value: VaultRecord;
  };
  documentMetas: {
    key: string;
    value: WorkspaceDocumentMeta;
    indexes: { 'by-updated': number };
  };
  documentBlobs: {
    key: string;
    value: DocumentBlobRecord;
  };
  documentIndexes: {
    key: string;
    value: DocumentTextIndex;
    indexes: { 'by-indexed': number };
  };
}

let currentScopeUid: string | null = null;
let dbPromise: Promise<IDBPDatabase<WorkbenchDBSchema>> | null = null;

interface MemoryFallbackStore {
  threads: Map<string, ChatThread>;
  sandboxFiles: Map<string, WorkspaceFile>;
  vaultKeys: Map<string, VaultRecord>;
  documentMetas: Map<string, WorkspaceDocumentMeta>;
  documentBlobs: Map<string, DocumentBlobRecord>;
  documentIndexes: Map<string, DocumentTextIndex>;
}

// Per-UID in-memory fallback used only when IndexedDB is unavailable (e.g., Node Vitest without jsdom)
const memoryFallbacksByScope = new Map<string, MemoryFallbackStore>();

function normalizeScopeUid(uid: string | null | undefined): string | null {
  const trimmed = typeof uid === 'string' ? uid.trim() : '';
  return trimmed.length > 0 ? trimmed : null;
}

function getScopeKey(uid: string | null = currentScopeUid): string {
  return uid ?? '__default__';
}

function getMemoryFallback(uid: string | null = currentScopeUid): MemoryFallbackStore {
  const key = getScopeKey(uid);
  let store = memoryFallbacksByScope.get(key);
  if (!store) {
    store = {
      threads: new Map<string, ChatThread>(),
      sandboxFiles: new Map<string, WorkspaceFile>(),
      vaultKeys: new Map<string, VaultRecord>(),
      documentMetas: new Map<string, WorkspaceDocumentMeta>(),
      documentBlobs: new Map<string, DocumentBlobRecord>(),
      documentIndexes: new Map<string, DocumentTextIndex>(),
    };
    memoryFallbacksByScope.set(key, store);
  }
  return store;
}

export function getStorageScopeUid(): string | null {
  return currentScopeUid;
}

export function getActiveIdbName(): string {
  return currentScopeUid ? `${IDB_NAME}:${currentScopeUid}` : IDB_NAME;
}

/**
 * Switches the active IndexedDB database and in-memory fallback scope to a
 * specific authenticated user's UID (or `null` for the default local scope).
 * Closes any previously opened database handle so accounts never share
 * sandbox files, chat threads, documents, or encrypted API keys on a shared browser.
 */
export function setStorageScopeUid(uid: string | null): void {
  const normalized = normalizeScopeUid(uid);
  if (normalized === currentScopeUid) {
    return;
  }
  const previousPromise = dbPromise;
  dbPromise = null;
  currentScopeUid = normalized;
  if (previousPromise) {
    void previousPromise
      .then((db) => {
        try {
          db.close();
        } catch {
          // Ignore already-closed database handles
        }
      })
      .catch(() => {
        // Ignore failed previous opens
      });
  }
}

function hasIndexedDb(): boolean {
  return typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined';
}

async function getDb(): Promise<IDBPDatabase<WorkbenchDBSchema> | null> {
  if (!hasIndexedDb()) {
    return null;
  }
  if (!dbPromise) {
    const dbName = getActiveIdbName();
    dbPromise = openDB<WorkbenchDBSchema>(dbName, IDB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('threads')) {
          const threadStore = db.createObjectStore('threads', { keyPath: 'id' });
          threadStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('sandboxFiles')) {
          const fileStore = db.createObjectStore('sandboxFiles', { keyPath: 'id' });
          fileStore.createIndex('by-path', 'path');
        }
        if (!db.objectStoreNames.contains('vaultKeys')) {
          db.createObjectStore('vaultKeys', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('documentMetas')) {
          const metaStore = db.createObjectStore('documentMetas', { keyPath: 'id' });
          metaStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('documentBlobs')) {
          db.createObjectStore('documentBlobs', { keyPath: 'docId' });
        }
        if (!db.objectStoreNames.contains('documentIndexes')) {
          const idxStore = db.createObjectStore('documentIndexes', { keyPath: 'docId' });
          idxStore.createIndex('by-indexed', 'indexedAt');
        }
      },
      blocked() {
        // Another open tab is still holding an older IDB version connection.
        // Avoid throwing so the UI degrades gracefully while waiting for the other tab to release.
        console.warn(
          `[idbStore] IndexedDB upgrade to v${IDB_VERSION} for "${dbName}" is blocked by another open tab.`
        );
      },
      blocking(_currentVersion, _blockedVersion, event) {
        // Close this tab's connection promptly so another tab's schema upgrade never stalls.
        try {
          (event.target as IDBDatabase | null)?.close();
        } catch {
          // Ignore close errors
        }
        dbPromise = null;
      },
      terminated() {
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

// -----------------------------------------------------------------------------
// Chat Threads
// -----------------------------------------------------------------------------

export async function getAllThreads(): Promise<ChatThread[]> {
  const db = await getDb();
  if (!db) {
    return Array.from(getMemoryFallback().threads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const all = await db.getAll('threads');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getThread(id: string): Promise<ChatThread | undefined> {
  const db = await getDb();
  if (!db) {
    return getMemoryFallback().threads.get(id);
  }
  return db.get('threads', id);
}

export async function saveThread(thread: ChatThread): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().threads.set(thread.id, thread);
    return;
  }
  await db.put('threads', thread);
}

export async function deleteThread(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().threads.delete(id);
    return;
  }
  await db.delete('threads', id);
}

// -----------------------------------------------------------------------------
// Sandbox Workspace Files
// -----------------------------------------------------------------------------

export async function getAllSandboxFiles(): Promise<WorkspaceFile[]> {
  const db = await getDb();
  if (!db) {
    return Array.from(getMemoryFallback().sandboxFiles.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }
  const all = await db.getAll('sandboxFiles');
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveSandboxFile(file: WorkspaceFile): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().sandboxFiles.set(file.id, file);
    return;
  }
  await db.put('sandboxFiles', file);
}

export async function saveSandboxFilesBulk(files: WorkspaceFile[]): Promise<void> {
  const db = await getDb();
  if (!db) {
    const fallback = getMemoryFallback().sandboxFiles;
    for (const file of files) {
      fallback.set(file.id, file);
    }
    return;
  }
  const tx = db.transaction('sandboxFiles', 'readwrite');
  await Promise.all([...files.map((f) => tx.store.put(f)), tx.done]);
}

export async function deleteSandboxFile(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().sandboxFiles.delete(id);
    return;
  }
  await db.delete('sandboxFiles', id);
}

export async function clearSandboxFiles(): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().sandboxFiles.clear();
    return;
  }
  await db.clear('sandboxFiles');
}

// -----------------------------------------------------------------------------
// Vault Keys Store
// -----------------------------------------------------------------------------

export async function getVaultRecord(id: string): Promise<VaultRecord | undefined> {
  const db = await getDb();
  if (!db) {
    return getMemoryFallback().vaultKeys.get(id);
  }
  return db.get('vaultKeys', id);
}

export async function putVaultRecord(record: VaultRecord): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().vaultKeys.set(record.id, record);
    return;
  }
  await db.put('vaultKeys', record);
}

/**
 * Persists multiple vault records in a single atomic IndexedDB `readwrite`
 * transaction so master-key rotation either commits all re-encrypted records
 * together or leaves the previous vault state intact.
 */
export async function putVaultRecordsAtomic(records: VaultRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await getDb();
  if (!db) {
    const fallback = getMemoryFallback().vaultKeys;
    const staged = new Map<string, VaultRecord>(fallback);
    for (const record of records) {
      staged.set(record.id, record);
    }
    fallback.clear();
    for (const [key, value] of staged.entries()) {
      fallback.set(key, value);
    }
    return;
  }
  const tx = db.transaction('vaultKeys', 'readwrite');
  await Promise.all([...records.map((record) => tx.store.put(record)), tx.done]);
}

export async function deleteVaultRecord(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().vaultKeys.delete(id);
    return;
  }
  await db.delete('vaultKeys', id);
}

export async function getAllVaultRecords(): Promise<VaultRecord[]> {
  const db = await getDb();
  if (!db) {
    return Array.from(getMemoryFallback().vaultKeys.values());
  }
  return db.getAll('vaultKeys');
}

// -----------------------------------------------------------------------------
// Document Vault Metadata (Lightweight listing without hydrating Blobs)
// -----------------------------------------------------------------------------

export async function listDocumentMetas(): Promise<WorkspaceDocumentMeta[]> {
  const db = await getDb();
  if (!db) {
    return Array.from(getMemoryFallback().documentMetas.values()).sort(
      (a, b) => b.updatedAt - a.updatedAt
    );
  }
  const all = await db.getAll('documentMetas');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getDocumentMeta(id: string): Promise<WorkspaceDocumentMeta | undefined> {
  const db = await getDb();
  if (!db) {
    return getMemoryFallback().documentMetas.get(id);
  }
  return db.get('documentMetas', id);
}

export async function saveDocumentMeta(meta: WorkspaceDocumentMeta): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().documentMetas.set(meta.id, meta);
    return;
  }
  await db.put('documentMetas', meta);
}

export async function deleteDocumentMeta(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().documentMetas.delete(id);
    return;
  }
  await db.delete('documentMetas', id);
}

// -----------------------------------------------------------------------------
// Document Blobs (Binary fallback for browser/cloud/Android mode)
// -----------------------------------------------------------------------------

export async function saveDocumentBlob(record: DocumentBlobRecord): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().documentBlobs.set(record.docId, record);
    return;
  }
  await db.put('documentBlobs', record);
}

export async function getDocumentBlob(docId: string): Promise<DocumentBlobRecord | undefined> {
  const db = await getDb();
  if (!db) {
    return getMemoryFallback().documentBlobs.get(docId);
  }
  return db.get('documentBlobs', docId);
}

export async function deleteDocumentBlob(docId: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().documentBlobs.delete(docId);
    return;
  }
  await db.delete('documentBlobs', docId);
}

// -----------------------------------------------------------------------------
// Document Text Indexes (Extracted pages, outline, BM25 chunks, cached summary)
// -----------------------------------------------------------------------------

export async function listDocumentIndexes(): Promise<DocumentTextIndex[]> {
  const db = await getDb();
  if (!db) {
    return Array.from(getMemoryFallback().documentIndexes.values()).sort(
      (a, b) => b.indexedAt - a.indexedAt
    );
  }
  const all = await db.getAll('documentIndexes');
  return all.sort((a, b) => b.indexedAt - a.indexedAt);
}

export async function getDocumentIndex(docId: string): Promise<DocumentTextIndex | undefined> {
  const db = await getDb();
  if (!db) {
    return getMemoryFallback().documentIndexes.get(docId);
  }
  return db.get('documentIndexes', docId);
}

export async function saveDocumentIndex(index: DocumentTextIndex): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().documentIndexes.set(index.docId, index);
    return;
  }
  await db.put('documentIndexes', index);
}

export async function deleteDocumentIndex(docId: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    getMemoryFallback().documentIndexes.delete(docId);
    return;
  }
  await db.delete('documentIndexes', docId);
}

/**
 * Deletes metadata, binary blob, and text index for a document together.
 */
export async function deleteDocumentArtifacts(docId: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    const fallback = getMemoryFallback();
    fallback.documentMetas.delete(docId);
    fallback.documentBlobs.delete(docId);
    fallback.documentIndexes.delete(docId);
    return;
  }
  const tx = db.transaction(['documentMetas', 'documentBlobs', 'documentIndexes'], 'readwrite');
  await Promise.all([
    tx.objectStore('documentMetas').delete(docId),
    tx.objectStore('documentBlobs').delete(docId),
    tx.objectStore('documentIndexes').delete(docId),
    tx.done,
  ]);
}

/**
 * Clears all local document vault records (metadata, binary blobs, and text indexes)
 * for the active user scope without affecting cloud backups or code files.
 */
export async function clearAllDocumentArtifacts(): Promise<void> {
  const db = await getDb();
  if (!db) {
    const fallback = getMemoryFallback();
    fallback.documentMetas.clear();
    fallback.documentBlobs.clear();
    fallback.documentIndexes.clear();
    return;
  }
  const tx = db.transaction(['documentMetas', 'documentBlobs', 'documentIndexes'], 'readwrite');
  await Promise.all([
    tx.objectStore('documentMetas').clear(),
    tx.objectStore('documentBlobs').clear(),
    tx.objectStore('documentIndexes').clear(),
    tx.done,
  ]);
}

/**
 * Clears all local IndexedDB stores (documents, indexes, sandbox files, chat threads,
 * and cached local records) for the active user scope.
 */
export async function clearAllLocalBrowserData(): Promise<void> {
  const db = await getDb();
  if (!db) {
    const fallback = getMemoryFallback();
    fallback.threads.clear();
    fallback.sandboxFiles.clear();
    fallback.vaultKeys.clear();
    fallback.documentMetas.clear();
    fallback.documentBlobs.clear();
    fallback.documentIndexes.clear();
    return;
  }
  const storeNames: Array<
    'threads' | 'sandboxFiles' | 'vaultKeys' | 'documentMetas' | 'documentBlobs' | 'documentIndexes'
  > = ['threads', 'sandboxFiles', 'vaultKeys', 'documentMetas', 'documentBlobs', 'documentIndexes'];
  const tx = db.transaction(storeNames, 'readwrite');
  await Promise.all([...storeNames.map((name) => tx.objectStore(name).clear()), tx.done]);
}
