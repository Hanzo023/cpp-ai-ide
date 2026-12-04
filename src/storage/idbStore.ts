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

let dbPromise: Promise<IDBPDatabase<WorkbenchDBSchema>> | null = null;

// In-memory fallback used only when IndexedDB is unavailable (e.g., Node Vitest without jsdom)
const memoryFallback = {
  threads: new Map<string, ChatThread>(),
  sandboxFiles: new Map<string, WorkspaceFile>(),
  vaultKeys: new Map<string, VaultRecord>(),
};

function hasIndexedDb(): boolean {
  return typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined';
}

async function getDb(): Promise<IDBPDatabase<WorkbenchDBSchema> | null> {
  if (!hasIndexedDb()) {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDB<WorkbenchDBSchema>(IDB_NAME, IDB_VERSION, {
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
    return Array.from(memoryFallback.threads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const all = await db.getAll('threads');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getThread(id: string): Promise<ChatThread | undefined> {
  const db = await getDb();
  if (!db) {
    return memoryFallback.threads.get(id);
  }
  return db.get('threads', id);
}

export async function saveThread(thread: ChatThread): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.threads.set(thread.id, thread);
    return;
  }
  await db.put('threads', thread);
}

export async function deleteThread(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.threads.delete(id);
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
    return Array.from(memoryFallback.sandboxFiles.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }
  const all = await db.getAll('sandboxFiles');
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveSandboxFile(file: WorkspaceFile): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.sandboxFiles.set(file.id, file);
    return;
  }
  await db.put('sandboxFiles', file);
}

export async function saveSandboxFilesBulk(files: WorkspaceFile[]): Promise<void> {
  const db = await getDb();
  if (!db) {
    for (const file of files) {
      memoryFallback.sandboxFiles.set(file.id, file);
    }
    return;
  }
  const tx = db.transaction('sandboxFiles', 'readwrite');
  await Promise.all([...files.map((f) => tx.store.put(f)), tx.done]);
}

export async function deleteSandboxFile(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.sandboxFiles.delete(id);
    return;
  }
  await db.delete('sandboxFiles', id);
}

export async function clearSandboxFiles(): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.sandboxFiles.clear();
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
    return memoryFallback.vaultKeys.get(id);
  }
  return db.get('vaultKeys', id);
}

export async function putVaultRecord(record: VaultRecord): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.vaultKeys.set(record.id, record);
    return;
  }
  await db.put('vaultKeys', record);
}

export async function deleteVaultRecord(id: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryFallback.vaultKeys.delete(id);
    return;
  }
  await db.delete('vaultKeys', id);
}

export async function getAllVaultRecords(): Promise<VaultRecord[]> {
  const db = await getDb();
  if (!db) {
    return Array.from(memoryFallback.vaultKeys.values());
  }
  return db.getAll('vaultKeys');
}
