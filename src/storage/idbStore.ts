import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ChatThread, LLMProvider, WorkspaceFile } from '@shared/types';

export const IDB_NAME = 'cpp-ai-studio-db';
export const IDB_VERSION = 1;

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
}

let currentScopeUid: string | null = null;
let dbPromise: Promise<IDBPDatabase<WorkbenchDBSchema>> | null = null;

interface MemoryFallbackStore {
  threads: Map<string, ChatThread>;
  sandboxFiles: Map<string, WorkspaceFile>;
  vaultKeys: Map<string, VaultRecord>;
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
 * sandbox files, chat threads, or encrypted API keys on a shared browser.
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
