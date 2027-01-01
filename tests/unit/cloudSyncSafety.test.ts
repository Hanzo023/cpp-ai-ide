import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceFile } from '@shared/types';

// ---------------------------------------------------------------------------
// In-Memory Firestore Mock (hoisted for vi.mock)
// ---------------------------------------------------------------------------

type StoredDoc = Record<string, unknown>;

const firestoreState = vi.hoisted(() => ({
  docs: new Map<string, StoredDoc>(),
  setDocCalls: [] as Array<{ path: string; data: StoredDoc; options?: unknown }>,
  batchWrites: [] as Array<{ path: string; data: StoredDoc; options?: unknown }>,
  batchCommits: 0,
  failNextSetDoc: null as Error | null,
}));

function makeDocRef(segments: string[]) {
  return { path: segments.join('/'), id: segments[segments.length - 1] };
}

function makeColRef(segments: string[]) {
  return { path: segments.join('/'), isCollection: true };
}

vi.mock('@/services/authService', () => ({
  getFirebaseAuth: () => ({ app: { name: 'mock-app' } }),
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: () => ({ mock: true }),
  collection: (_db: unknown, ...segments: string[]) => makeColRef(segments),
  doc: (_db: unknown, ...segments: string[]) => makeDocRef(segments),
  query: (col: { path: string }) => col,
  orderBy: () => ({}),
  limit: () => ({}),
  onSnapshot: () => () => {},
  getDoc: async (ref: { path: string }) => {
    const data = firestoreState.docs.get(ref.path);
    return {
      exists: () => data !== undefined,
      data: () => data,
      id: ref.path.split('/').pop() ?? '',
    };
  },
  getDocs: async (col: { path: string }) => {
    const prefix = `${col.path}/`;
    const matches: Array<{ id: string; data: () => StoredDoc }> = [];
    for (const [path, data] of firestoreState.docs.entries()) {
      if (!path.startsWith(prefix)) continue;
      const remainder = path.slice(prefix.length);
      if (remainder.includes('/')) continue;
      matches.push({ id: remainder, data: () => data });
    }
    return {
      forEach: (cb: (snap: { id: string; data: () => StoredDoc }) => void) => {
        for (const match of matches) cb(match);
      },
    };
  },
  setDoc: async (ref: { path: string }, data: StoredDoc, options?: { merge?: boolean }) => {
    firestoreState.setDocCalls.push({ path: ref.path, data, options });
    if (firestoreState.failNextSetDoc) {
      const err = firestoreState.failNextSetDoc;
      firestoreState.failNextSetDoc = null;
      throw err;
    }
    if (options?.merge) {
      const prev = firestoreState.docs.get(ref.path) ?? {};
      firestoreState.docs.set(ref.path, { ...prev, ...data });
    } else {
      firestoreState.docs.set(ref.path, { ...data });
    }
  },
  writeBatch: () => {
    const pending: Array<{ path: string; data: StoredDoc; options?: { merge?: boolean } }> = [];
    return {
      set: (ref: { path: string }, data: StoredDoc, options?: { merge?: boolean }) => {
        pending.push({ path: ref.path, data, options });
      },
      commit: async () => {
        firestoreState.batchCommits += 1;
        for (const op of pending) {
          firestoreState.batchWrites.push(op);
          if (op.options?.merge) {
            const prev = firestoreState.docs.get(op.path) ?? {};
            firestoreState.docs.set(op.path, { ...prev, ...op.data });
          } else {
            firestoreState.docs.set(op.path, { ...op.data });
          }
        }
      },
    };
  },
}));

import {
  MAX_SYNC_CONTENT_BYTES,
  MAX_SYNC_CONTENT_CHARS,
  addCloudExcludedPaths,
  dismissMergePrompt,
  getCloudExcludedPaths,
  getLocalMergePromptDismissed,
  getUtf8ByteLength,
  isSafeSyncRelativePath,
  mergeSelectedFiles,
  pushWorkspaceFiles,
  resolveDeviceFileScope,
  softDeleteCloudFiles,
  splitFileToDevice,
  unmergeFromSnapshot,
  validateSyncFilePayload,
  type MergeSnapshot,
  type SyncFileRecord,
} from '@/services/syncService';
import {
  applySyncedFilesForMode,
  normalizeSyncedWorkspaceFiles,
  type ApplySyncedFilesAdapters,
} from '@/hooks/useWorkspace';
import {
  SYNC_CIRCUIT_COOLDOWN_MS,
  SYNC_LOOP_MAX_CALLS,
  SYNC_LOOP_WINDOW_MS,
  buildSyncFileOverview,
  computeFilesSignature,
  evaluateSyncLoopGuard,
  executeDeleteSyncedFiles,
  executePullFilesFromCloud,
  executeSaveFilesToCloud,
  executeSendFilesToDevice,
  reconcileMergedBootstrap,
} from '@/hooks/useCloudSync';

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
      store.set(key, String(value));
    },
  };
}

function makeWorkspaceFile(overrides: Partial<WorkspaceFile> = {}): WorkspaceFile {
  return {
    id: 'file-1',
    name: 'main.cpp',
    path: 'main.cpp',
    content: 'int main() { return 0; }',
    language: 'cpp',
    updatedAt: 1000,
    isDirty: false,
    ...overrides,
  };
}

function makeSyncRecord(overrides: Partial<SyncFileRecord> = {}): SyncFileRecord {
  return {
    id: 'file-1',
    name: 'main.cpp',
    path: 'main.cpp',
    content: 'int main() { return 0; }',
    language: 'cpp',
    updatedAt: 1000,
    updatedByDeviceId: 'dev-a',
    originDeviceId: 'dev-a',
    originDeviceLabel: 'Laptop',
    deleted: false,
    ...overrides,
  };
}

describe('cloud sync safety & regression guards', () => {
  const originalLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  beforeEach(() => {
    firestoreState.docs.clear();
    firestoreState.setDocCalls.length = 0;
    firestoreState.batchWrites.length = 0;
    firestoreState.batchCommits = 0;
    firestoreState.failNextSetDoc = null;
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLocalStorage,
        configurable: true,
        writable: true,
      });
    }
  });

  describe('syncService payload validation', () => {
    it('mirrors firestore.rules relative path traversal checks', () => {
      expect(isSafeSyncRelativePath('main.cpp')).toBe(true);
      expect(isSafeSyncRelativePath('src/utils/a..b.cpp')).toBe(true);
      expect(isSafeSyncRelativePath('..')).toBe(false);
      expect(isSafeSyncRelativePath('../secret.cpp')).toBe(false);
      expect(isSafeSyncRelativePath('src/../secret.cpp')).toBe(false);
      expect(isSafeSyncRelativePath('src\\..\\secret.cpp')).toBe(false);
      expect(isSafeSyncRelativePath('')).toBe(false);
      expect(isSafeSyncRelativePath('a'.repeat(1025))).toBe(false);
    });

    it('measures UTF-8 byte lengths including multi-byte and astral characters', () => {
      expect(getUtf8ByteLength('abc')).toBe(3);
      expect(getUtf8ByteLength('é')).toBe(2);
      expect(getUtf8ByteLength('中')).toBe(3);
      expect(getUtf8ByteLength('🚀')).toBe(4);
    });

    it('rejects files over 900k chars, 900 KiB UTF-8, or unsafe paths', () => {
      expect(validateSyncFilePayload(makeSyncRecord())).toBeNull();
      expect(
        validateSyncFilePayload(makeSyncRecord({ path: '../escape.cpp' }))
      ).toMatch(/unsafe relative path/i);
      expect(
        validateSyncFilePayload(makeSyncRecord({ content: 'a'.repeat(MAX_SYNC_CONTENT_CHARS + 1) }))
      ).toMatch(/900,000-character/i);
      // 300,001 CJK chars = 300,001 JS length (< 900k chars), but 900,003 UTF-8 bytes (> 900 KiB).
      const multiByte = '中'.repeat(Math.floor(MAX_SYNC_CONTENT_BYTES / 3) + 1);
      expect(multiByte.length).toBeLessThan(MAX_SYNC_CONTENT_CHARS);
      expect(validateSyncFilePayload(makeSyncRecord({ content: multiByte }))).toMatch(
        /900 KiB UTF-8/i
      );
    });
  });

  describe('pushWorkspaceFiles tombstone & pre-commit validation', () => {
    it('never soft-deletes remote files absent locally when allowDeletes is false', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/remote-only',
        makeSyncRecord({ id: 'remote-only', name: 'remote.cpp', path: 'remote.cpp' }) as unknown as StoredDoc
      );

      const res = await pushWorkspaceFiles(
        'u1',
        'dev-local',
        'merged',
        [makeWorkspaceFile({ id: 'local-1', name: 'local.cpp', path: 'local.cpp' })],
        { allowDeletes: false }
      );

      expect(res.pushed).toBe(1);
      expect(res.deleted).toBe(0);
      expect(firestoreState.docs.get('users/u1/sharedFiles/remote-only')?.deleted).toBe(false);
    });

    it('soft-deletes existing remote files when allowDeletes is true', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/remote-only',
        makeSyncRecord({ id: 'remote-only', name: 'remote.cpp', path: 'remote.cpp' }) as unknown as StoredDoc
      );

      const res = await pushWorkspaceFiles(
        'u1',
        'dev-local',
        'merged',
        [makeWorkspaceFile({ id: 'local-1', name: 'local.cpp', path: 'local.cpp' })],
        { allowDeletes: true }
      );

      expect(res.pushed).toBe(1);
      expect(res.deleted).toBe(1);
      expect(firestoreState.docs.get('users/u1/sharedFiles/remote-only')?.deleted).toBe(true);
    });

    it('aborts before batch commit if any file fails path or size validation', async () => {
      await expect(
        pushWorkspaceFiles('u1', 'dev-local', 'merged', [
          makeWorkspaceFile({ id: 'ok', name: 'ok.cpp', path: 'ok.cpp' }),
          makeWorkspaceFile({ id: 'bad', name: 'bad.cpp', path: '../bad.cpp' }),
        ])
      ).rejects.toThrow(/unsafe relative path/i);

      expect(firestoreState.batchCommits).toBe(0);
    });

    it('automatically excludes dot-env and private key files from cloud upload', async () => {
      const res = await pushWorkspaceFiles(
        'u1',
        'dev-local',
        'merged',
        [
          makeWorkspaceFile({ id: 'ok-1', name: 'main.cpp', path: 'main.cpp' }),
          makeWorkspaceFile({ id: 'sec-1', name: '.env', path: '.env', content: 'SECRET=1' }),
          makeWorkspaceFile({
            id: 'sec-2',
            name: '.env.local',
            path: 'config/.env.local',
            content: 'API_KEY=2',
          }),
          makeWorkspaceFile({
            id: 'sec-3',
            name: 'server.key',
            path: 'certs/server.key',
            content: 'PRIVATE KEY',
          }),
          makeWorkspaceFile({
            id: 'sec-4',
            name: 'cert.pem',
            path: 'cert.pem',
            content: 'BEGIN PRIVATE KEY',
          }),
        ],
        { allowDeletes: false }
      );

      expect(res.pushed).toBe(1);
      expect(firestoreState.docs.has('users/u1/sharedFiles/ok-1')).toBe(true);
      expect(firestoreState.docs.has('users/u1/sharedFiles/sec-1')).toBe(false);
      expect(firestoreState.docs.has('users/u1/sharedFiles/sec-2')).toBe(false);
      expect(firestoreState.docs.has('users/u1/sharedFiles/sec-3')).toBe(false);
      expect(firestoreState.docs.has('users/u1/sharedFiles/sec-4')).toBe(false);
    });

    it('validates merge payloads before creating a dangling snapshot document', async () => {
      const oversized = '中'.repeat(Math.floor(MAX_SYNC_CONTENT_BYTES / 3) + 1);
      await expect(
        mergeSelectedFiles('u1', {
          sourceDeviceId: 'dev-b',
          sourceDeviceLabel: 'Phone',
          targetScope: 'shared',
          sourceFiles: [makeSyncRecord({ id: 's-1', content: oversized })],
          targetFiles: [],
          selections: { 's-1': 'use_source' },
          actingDeviceId: 'dev-a',
        })
      ).rejects.toThrow(/900 KiB UTF-8/i);

      expect(firestoreState.setDocCalls).toHaveLength(0);
      expect(firestoreState.batchCommits).toBe(0);
    });
  });

  describe('dismissMergePrompt persistence ordering', () => {
    it('does not persist localStorage dismissal when Firestore write fails', async () => {
      firestoreState.failNextSetDoc = new Error('network offline');
      await expect(dismissMergePrompt('u1', 'dev-1', true)).rejects.toThrow('network offline');
      expect(getLocalMergePromptDismissed('u1', 'dev-1')).toBe(false);

      await dismissMergePrompt('u1', 'dev-1', true);
      expect(getLocalMergePromptDismissed('u1', 'dev-1')).toBe(true);
    });
  });

  describe('orphan tombstone prevention', () => {
    it('unmergeFromSnapshot skips tombstoning created docs that no longer exist or are already deleted', async () => {
      const snapshot: MergeSnapshot = {
        id: 'snap-1',
        createdAt: 100,
        label: 'Merge',
        sourceDeviceId: 'dev-b',
        targetScope: 'shared',
        entries: [
          {
            fileId: 'active-created',
            name: 'a.cpp',
            path: 'a.cpp',
            language: 'cpp',
            previousContent: null,
            previousUpdatedAt: null,
            action: 'created',
            nextContent: 'a',
          },
          {
            fileId: 'already-gone',
            name: 'b.cpp',
            path: 'b.cpp',
            language: 'cpp',
            previousContent: null,
            previousUpdatedAt: null,
            action: 'created',
            nextContent: 'b',
          },
          {
            fileId: 'already-deleted',
            name: 'c.cpp',
            path: 'c.cpp',
            language: 'cpp',
            previousContent: null,
            previousUpdatedAt: null,
            action: 'created',
            nextContent: 'c',
          },
        ],
      };

      firestoreState.docs.set('users/u1/snapshots/snap-1', snapshot as unknown as StoredDoc);
      firestoreState.docs.set(
        'users/u1/sharedFiles/active-created',
        makeSyncRecord({ id: 'active-created', name: 'a.cpp', path: 'a.cpp' }) as unknown as StoredDoc
      );
      firestoreState.docs.set(
        'users/u1/sharedFiles/already-deleted',
        makeSyncRecord({
          id: 'already-deleted',
          name: 'c.cpp',
          path: 'c.cpp',
          deleted: true,
        }) as unknown as StoredDoc
      );

      await unmergeFromSnapshot('u1', 'snap-1');

      const writtenPaths = firestoreState.batchWrites.map((w) => w.path);
      expect(writtenPaths).toEqual(['users/u1/sharedFiles/active-created']);
      expect(firestoreState.docs.get('users/u1/sharedFiles/active-created')?.deleted).toBe(true);
      expect(firestoreState.docs.has('users/u1/sharedFiles/already-gone')).toBe(false);
    });

    it('splitFileToDevice skips creating an orphan shared tombstone when shared doc is missing', async () => {
      const file = makeSyncRecord({ id: 'missing-shared', name: 'solo.cpp', path: 'solo.cpp' });
      const ok = await splitFileToDevice('u1', file, 'dev-b');
      expect(ok).toBe(true);
      expect(firestoreState.docs.has('users/u1/deviceFiles/dev-b/files/missing-shared')).toBe(true);
      expect(firestoreState.docs.has('users/u1/sharedFiles/missing-shared')).toBe(false);
    });
  });

  describe('applySyncedFilesForMode storageMode isolation', () => {
    it('in disk mode writes to disk, preserves untouched local disk files, and never touches IndexedDB or IDB drafts', async () => {
      const clearSandboxFiles = vi.fn(async () => {});
      const saveSandboxFilesBulk = vi.fn(async () => {});
      const clearDirtyDraft = vi.fn();
      const saveLanguageOverride = vi.fn();
      const clearLanguageOverride = vi.fn();
      const writeDiskFile = vi.fn(async (filePath: string, content: string): Promise<WorkspaceFile> => ({
        id: `disk:${filePath}`,
        name: filePath.split('/').pop() || filePath,
        path: filePath,
        content,
        language: 'cpp',
        updatedAt: 2000,
        isDirty: false,
      }));

      const adapters: ApplySyncedFilesAdapters = {
        writeDiskFile,
        clearSandboxFiles,
        saveSandboxFilesBulk,
        clearDirtyDraft,
        saveLanguageOverride,
        clearLanguageOverride,
      };

      const prevFiles = [
        makeWorkspaceFile({ id: 'disk:local.cpp', name: 'local.cpp', path: 'local.cpp' }),
      ];
      const incoming = [
        makeWorkspaceFile({
          id: 'remote-1',
          name: '  app.cpp  ',
          path: '/app.cpp',
          content: 'int main(){}',
          language: 'c',
          isDirty: true,
        }),
      ];

      const result = await applySyncedFilesForMode(incoming, prevFiles, 'disk', true, adapters);

      expect(writeDiskFile).toHaveBeenCalledWith('app.cpp', 'int main(){}');
      expect(clearSandboxFiles).not.toHaveBeenCalled();
      expect(saveSandboxFilesBulk).not.toHaveBeenCalled();
      expect(clearDirtyDraft).toHaveBeenCalledWith('disk', 'app.cpp');
      expect(clearDirtyDraft).not.toHaveBeenCalledWith('indexeddb', expect.anything());
      expect(saveLanguageOverride).toHaveBeenCalledWith('app.cpp', 'c');
      expect(result.map((f) => f.id)).toEqual(['disk:app.cpp', 'disk:local.cpp']);
      expect(result.find((f) => f.id === 'disk:app.cpp')?.language).toBe('c');
    });

    it('in indexeddb mode replaces sandbox files and clears only indexeddb drafts', async () => {
      const writeDiskFile = vi.fn(async () => makeWorkspaceFile());
      const clearSandboxFiles = vi.fn(async () => {});
      const saveSandboxFilesBulk = vi.fn(async () => {});
      const clearDirtyDraft = vi.fn();

      const adapters: ApplySyncedFilesAdapters = {
        writeDiskFile,
        clearSandboxFiles,
        saveSandboxFilesBulk,
        clearDirtyDraft,
        saveLanguageOverride: vi.fn(),
        clearLanguageOverride: vi.fn(),
      };

      const prevFiles = [makeWorkspaceFile({ id: 'old', name: 'old.cpp', path: 'old.cpp' })];
      const incoming = [
        makeWorkspaceFile({ id: 'new', name: '  new.py ', path: '/new.py', isDirty: true, language: '' as WorkspaceFile['language'] }),
      ];

      const result = await applySyncedFilesForMode(incoming, prevFiles, 'indexeddb', true, adapters);

      expect(writeDiskFile).not.toHaveBeenCalled();
      expect(clearSandboxFiles).toHaveBeenCalledTimes(1);
      expect(saveSandboxFilesBulk).toHaveBeenCalledTimes(1);
      expect(clearDirtyDraft).toHaveBeenCalledWith('indexeddb', 'new.py');
      expect(clearDirtyDraft).toHaveBeenCalledWith('indexeddb', 'old.cpp');
      expect(clearDirtyDraft).not.toHaveBeenCalledWith('disk', expect.anything());
      expect(result[0]).toMatchObject({
        id: 'new',
        name: 'new.py',
        path: 'new.py',
        language: 'python',
        isDirty: false,
      });
    });
  });

  describe('reconcileMergedBootstrap & echo-free signature guard', () => {
    it('establishes baseline cleanly on empty remote', () => {
      expect(reconcileMergedBootstrap([], [makeWorkspaceFile()])).toEqual({
        action: 'baseline_empty_remote',
        signature: null,
        hasBaseline: true,
      });
    });

    it('pulls remote instead of pushing empty deletions when local is empty', () => {
      expect(reconcileMergedBootstrap([makeSyncRecord()], [])).toEqual({
        action: 'apply_remote',
        signature: null,
        hasBaseline: true,
      });
    });

    it('marks baseline synced when remote matches local after normalization', () => {
      const remote = [makeSyncRecord({ name: ' main.cpp ', path: '/main.cpp' })];
      const local = [makeWorkspaceFile({ name: 'main.cpp', path: 'main.cpp' })];
      const decision = reconcileMergedBootstrap(remote, local);

      expect(decision.action).toBe('baseline_synced');
      expect(decision.hasBaseline).toBe(true);
      expect(decision.signature).toBe(computeFilesSignature(local));
    });

    it('locks current signature with hasBaseline=false when remote and local diverge', () => {
      const remote = [
        makeSyncRecord({ id: 'file-1', name: 'main.cpp', path: 'main.cpp' }),
        makeSyncRecord({ id: 'file-2', name: 'keep.cpp', path: 'keep.cpp' }),
      ];
      const local = [makeWorkspaceFile({ id: 'file-1', name: 'main.cpp', path: 'main.cpp' })];
      const decision = reconcileMergedBootstrap(remote, local);

      expect(decision.action).toBe('diverged_no_delete');
      expect(decision.hasBaseline).toBe(false);
      expect(decision.signature).toBe(computeFilesSignature(local));
    });

    it('produces identical signatures for pre-normalized and normalized synced files', () => {
      const raw = [
        makeWorkspaceFile({ name: ' main.cpp ', path: '/main.cpp', isDirty: true }),
      ];
      const normalized = normalizeSyncedWorkspaceFiles(raw);
      expect(normalized[0].path).toBe('main.cpp');
      expect(normalized[0].name).toBe('main.cpp');
      expect(computeFilesSignature(normalized)).toBe(
        computeFilesSignature(normalizeSyncedWorkspaceFiles(normalized))
      );
    });
  });

  describe('resolveDeviceFileScope & directional device-to-device merge', () => {
    it('resolves shared scope for merged devices and device:<id> for separate devices', () => {
      expect(resolveDeviceFileScope({ id: 'dev-win', syncMode: 'merged' })).toBe('shared');
      expect(resolveDeviceFileScope({ id: 'dev-android', syncMode: 'separate' })).toBe(
        'device:dev-android'
      );
    });

    it('pushes Windows PC files directly into Android separate bucket, updates fileCount, and unmerges cleanly', async () => {
      const androidExistingMain = makeSyncRecord({
        id: 'android-main',
        name: 'main.cpp',
        path: 'main.cpp',
        content: '// Android original main',
        updatedAt: 1000,
        updatedByDeviceId: 'dev-android',
        originDeviceId: 'dev-android',
        originDeviceLabel: 'Pixel 9',
      });
      const androidUntouched = makeSyncRecord({
        id: 'android-notes',
        name: 'notes.cpp',
        path: 'notes.cpp',
        content: '// Android local notes',
        updatedAt: 1100,
        updatedByDeviceId: 'dev-android',
        originDeviceId: 'dev-android',
        originDeviceLabel: 'Pixel 9',
      });

      firestoreState.docs.set('users/u1/devices/dev-android', {
        id: 'dev-android',
        label: 'Pixel 9',
        platform: 'Android',
        syncMode: 'separate',
        mergePromptDismissed: false,
        lastSeenAt: 1100,
        fileCount: 2,
      });
      firestoreState.docs.set(
        'users/u1/deviceFiles/dev-android/files/android-main',
        androidExistingMain as unknown as StoredDoc
      );
      firestoreState.docs.set(
        'users/u1/deviceFiles/dev-android/files/android-notes',
        androidUntouched as unknown as StoredDoc
      );

      const winMain = makeSyncRecord({
        id: 'win-main',
        name: 'main.cpp',
        path: 'main.cpp',
        content: '// Windows updated main',
        updatedAt: 2000,
        updatedByDeviceId: 'dev-win',
        originDeviceId: 'dev-win',
        originDeviceLabel: 'Windows PC',
      });
      const winAlgo = makeSyncRecord({
        id: 'win-algo',
        name: 'algo.cpp',
        path: 'algo.cpp',
        content: 'int solve() { return 42; }',
        updatedAt: 2100,
        updatedByDeviceId: 'dev-win',
        originDeviceId: 'dev-win',
        originDeviceLabel: 'Windows PC',
      });

      // Verify pre-merge snapshot failure aborts BEFORE any batch writes touch Android's bucket.
      firestoreState.failNextSetDoc = new Error('snapshot write failed');
      await expect(
        mergeSelectedFiles('u1', {
          sourceDeviceId: 'dev-win',
          sourceDeviceLabel: 'Windows PC',
          targetScope: 'device:dev-android',
          sourceFiles: [winMain, winAlgo],
          targetFiles: [androidExistingMain, androidUntouched],
          selections: { 'win-main': 'use_source', 'win-algo': 'use_source' },
          actingDeviceId: 'dev-win',
        })
      ).rejects.toThrow('snapshot write failed');
      expect(firestoreState.batchCommits).toBe(0);
      expect(
        firestoreState.docs.get('users/u1/deviceFiles/dev-android/files/android-main')?.content
      ).toBe('// Android original main');

      firestoreState.setDocCalls.length = 0;

      // Perform directional Windows -> Android separate bucket push.
      const merged = await mergeSelectedFiles('u1', {
        sourceDeviceId: 'dev-win',
        sourceDeviceLabel: 'Windows PC',
        targetScope: 'device:dev-android',
        sourceFiles: [winMain, winAlgo],
        targetFiles: [androidExistingMain, androidUntouched],
        selections: { 'win-main': 'use_source', 'win-algo': 'use_source' },
        actingDeviceId: 'dev-win',
      });

      expect(merged.snapshot).not.toBeNull();
      const snapshot = merged.snapshot!;
      expect(snapshot.sourceDeviceId).toBe('dev-win');
      expect(snapshot.targetScope).toBe('device:dev-android');

      // Snapshot doc written first, device fileCount updated after batch writes.
      expect(firestoreState.setDocCalls[0]?.path).toBe(`users/u1/snapshots/${snapshot.id}`);
      expect(firestoreState.docs.has(`users/u1/snapshots/${snapshot.id}`)).toBe(true);
      expect(firestoreState.setDocCalls[1]?.path).toBe('users/u1/devices/dev-android');

      // Files written directly to Android's separate bucket (not sharedFiles).
      expect(
        firestoreState.docs.get('users/u1/deviceFiles/dev-android/files/android-main')
      ).toMatchObject({
        content: '// Windows updated main',
        updatedByDeviceId: 'dev-win',
        deleted: false,
      });
      expect(
        firestoreState.docs.get('users/u1/deviceFiles/dev-android/files/win-algo')
      ).toMatchObject({
        name: 'algo.cpp',
        content: 'int solve() { return 42; }',
        updatedByDeviceId: 'dev-win',
        deleted: false,
      });
      expect(firestoreState.docs.has('users/u1/sharedFiles/win-algo')).toBe(false);
      expect(firestoreState.docs.has('users/u1/sharedFiles/android-main')).toBe(false);

      // Android's devices/dev-android metadata reflects the updated fileCount (3 active files).
      expect(firestoreState.docs.get('users/u1/devices/dev-android')?.fileCount).toBe(3);

      // Rollback via unmergeFromSnapshot restores Android's bucket cleanly.
      const rolledBack = await unmergeFromSnapshot('u1', snapshot.id);
      expect(rolledBack.snapshot?.id).toBe(snapshot.id);
      expect(
        firestoreState.docs.get('users/u1/deviceFiles/dev-android/files/android-main')
      ).toMatchObject({
        content: '// Android original main',
        deleted: false,
      });
      expect(
        firestoreState.docs.get('users/u1/deviceFiles/dev-android/files/win-algo')?.deleted
      ).toBe(true);
      expect(
        firestoreState.docs.get('users/u1/deviceFiles/dev-android/files/android-notes')
      ).toMatchObject({
        content: '// Android local notes',
        deleted: false,
      });
      expect(rolledBack.restoredFiles.map((f) => `${f.id}:${f.content}`).sort()).toEqual([
        'android-main:// Android original main',
        'android-notes:// Android local notes',
      ]);
    });
  });

  describe('buildSyncFileOverview diffing & offline fallback', () => {
    it('classifies synced, modified (content & language), local-only, and cloud-only files accurately', () => {
      const localFiles = [
        makeWorkspaceFile({
          id: 'disk:main.cpp',
          name: 'main.cpp',
          path: 'main.cpp',
          content: 'int main() { return 0; }',
          language: 'cpp',
        }),
        makeWorkspaceFile({
          id: 'disk:algo.cpp',
          name: 'algo.cpp',
          path: 'src\\algo.cpp',
          content: 'int solve() { return 2; }',
          language: 'cpp',
        }),
        makeWorkspaceFile({
          id: 'disk:script.txt',
          name: 'script.txt',
          path: 'script.txt',
          content: 'print(1)',
          language: 'python',
        }),
        makeWorkspaceFile({
          id: 'disk:draft.cpp',
          name: 'draft.cpp',
          path: 'draft.cpp',
          content: '// local only draft',
          language: 'cpp',
        }),
      ];

      const cloudFiles = [
        makeSyncRecord({
          id: 'sandbox:main.cpp',
          name: 'main.cpp',
          path: '/main.cpp',
          content: 'int main() { return 0; }',
          language: 'cpp',
          updatedAt: 2000,
          originDeviceLabel: 'Windows PC',
        }),
        makeSyncRecord({
          id: 'sandbox:algo.cpp',
          name: 'algo.cpp',
          path: 'src/algo.cpp',
          content: 'int solve() { return 1; }',
          language: 'cpp',
          updatedAt: 2100,
          originDeviceLabel: 'Pixel 9',
        }),
        makeSyncRecord({
          id: 'sandbox:script.txt',
          name: 'script.txt',
          path: 'script.txt',
          content: 'print(1)',
          language: 'cpp',
          updatedAt: 2200,
          originDeviceLabel: 'Pixel 9',
        }),
        makeSyncRecord({
          id: 'sandbox:phone.cpp',
          name: 'phone.cpp',
          path: 'phone.cpp',
          content: '// from phone',
          language: 'cpp',
          updatedAt: 2300,
          originDeviceLabel: 'Pixel 9',
        }),
        makeSyncRecord({
          id: 'sandbox:deleted.cpp',
          name: 'deleted.cpp',
          path: 'deleted.cpp',
          content: '// ignored deleted',
          deleted: true,
        }),
      ];

      const overview = buildSyncFileOverview(localFiles, cloudFiles);
      expect(overview.map((item) => `${item.path}:${item.status}`)).toEqual([
        'draft.cpp:local-only',
        'main.cpp:synced',
        'phone.cpp:cloud-only',
        'script.txt:modified',
        'src\\algo.cpp:modified',
      ]);

      const mainItem = overview.find((i) => i.name === 'main.cpp')!;
      expect(mainItem.localSize).toBe(getUtf8ByteLength('int main() { return 0; }'));
      expect(mainItem.cloudSize).toBe(getUtf8ByteLength('int main() { return 0; }'));
      expect(mainItem.cloudUpdatedAt).toBe(2000);
      expect(mainItem.cloudUpdatedBy).toBe('Windows PC');

      const phoneItem = overview.find((i) => i.name === 'phone.cpp')!;
      expect(phoneItem.localFile).toBeNull();
      expect(phoneItem.cloudFile?.id).toBe('sandbox:phone.cpp');
      expect(phoneItem.localSize).toBe(0);
      expect(phoneItem.cloudSize).toBe(getUtf8ByteLength('// from phone'));
    });

    it('gracefully lists all local files as local-only when offline/signed out and rejects actions cleanly', async () => {
      const localFiles = [
        makeWorkspaceFile({ id: 'f1', name: 'a.cpp', path: 'a.cpp' }),
        makeWorkspaceFile({ id: 'f2', name: 'b.cpp', path: 'b.cpp' }),
      ];

      const overview = buildSyncFileOverview(localFiles, []);
      expect(overview.every((item) => item.status === 'local-only' && item.cloudFile === null)).toBe(
        true
      );

      const baseCtx = {
        uid: null,
        enabled: false,
        configured: false,
        localDeviceId: 'dev-local',
        localFiles,
      };
      expect((await executeSaveFilesToCloud(baseCtx, ['a.cpp'])).summary).toMatchObject({
        ok: false,
        count: 0,
      });
      expect(
        (await executeSendFilesToDevice({ ...baseCtx, allDevices: [] }, 'dev-phone', ['a.cpp']))
          .summary
      ).toMatchObject({ ok: false, count: 0 });
      expect(
        (
          await executePullFilesFromCloud(
            { ...baseCtx, allDevices: [], device: null, applyRecords: async () => {} },
            ['a.cpp']
          )
        ).summary
      ).toMatchObject({ ok: false, count: 0 });
      expect(
        (
          await executeDeleteSyncedFiles(
            { ...baseCtx, applyRecords: async () => {} },
            ['a.cpp'],
            'cloud-only'
          )
        ).summary
      ).toMatchObject({ ok: false, count: 0 });
    });
  });

  describe('selective saveFilesToCloud, sendFilesToDevice, pullFilesFromCloud', () => {
    it('saveFilesToCloud creates a pre-merge snapshot first, clears cloudExcludedPaths, and uploads ONLY selected local files', async () => {
      addCloudExcludedPaths('u1', 'dev-win', ['main.cpp', 'keep-excluded.cpp']);

      firestoreState.docs.set(
        'users/u1/sharedFiles/existing-cloud',
        makeSyncRecord({
          id: 'existing-cloud',
          name: 'existing.cpp',
          path: 'existing.cpp',
          content: '// untouched cloud file',
        }) as unknown as StoredDoc
      );

      const localFiles = [
        makeWorkspaceFile({
          id: 'disk:main.cpp',
          name: 'main.cpp',
          path: 'main.cpp',
          content: 'int main() { return 42; }',
        }),
        makeWorkspaceFile({
          id: 'disk:private.cpp',
          name: 'private.cpp',
          path: 'private.cpp',
          content: '// should NOT be uploaded',
        }),
      ];

      const res = await executeSaveFilesToCloud(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          localFiles,
        },
        ['main.cpp']
      );

      expect(res.summary.ok).toBe(true);
      expect(res.summary.count).toBe(1);
      expect(res.summary.snapshotId).toBeTruthy();

      // Snapshot must be created FIRST before writing files.
      expect(firestoreState.setDocCalls[0]?.path).toBe(`users/u1/snapshots/${res.summary.snapshotId}`);
      expect(firestoreState.docs.get('users/u1/sharedFiles/disk:main.cpp')).toMatchObject({
        name: 'main.cpp',
        content: 'int main() { return 42; }',
        originDeviceId: 'dev-win',
        originDeviceLabel: 'Windows PC',
        deleted: false,
      });
      // Unselected local file must NOT be uploaded; existing cloud file stays untouched.
      expect(firestoreState.docs.has('users/u1/sharedFiles/disk:private.cpp')).toBe(false);
      expect(firestoreState.docs.get('users/u1/sharedFiles/existing-cloud')?.content).toBe(
        '// untouched cloud file'
      );
      // Only main.cpp was cleared from cloudExcludedPaths; keep-excluded.cpp remains excluded.
      expect(getCloudExcludedPaths('u1', 'dev-win')).toEqual(['keep-excluded.cpp']);
    });

    it('sendFilesToDevice snapshots target scope first and pushes ONLY selected files stamped with sender metadata', async () => {
      firestoreState.docs.set('users/u1/devices/dev-phone', {
        id: 'dev-phone',
        label: 'Pixel 9',
        platform: 'Android',
        syncMode: 'separate',
        mergePromptDismissed: true,
        lastSeenAt: 1000,
        fileCount: 1,
      });
      firestoreState.docs.set(
        'users/u1/deviceFiles/dev-phone/files/phone-existing',
        makeSyncRecord({
          id: 'phone-existing',
          name: 'phone_notes.cpp',
          path: 'phone_notes.cpp',
          content: '// phone existing',
          updatedByDeviceId: 'dev-phone',
        }) as unknown as StoredDoc
      );

      const localFiles = [
        makeWorkspaceFile({
          id: 'win-algo',
          name: 'algo.cpp',
          path: 'algo.cpp',
          content: 'int fast() { return 99; }',
        }),
        makeWorkspaceFile({
          id: 'win-other',
          name: 'other.cpp',
          path: 'other.cpp',
          content: '// do not send',
        }),
      ];

      const res = await executeSendFilesToDevice(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          allDevices: [
            {
              id: 'dev-phone',
              label: 'Pixel 9',
              platform: 'Android',
              syncMode: 'separate',
              mergePromptDismissed: true,
              lastSeenAt: 1000,
              fileCount: 1,
            },
          ],
          localFiles,
        },
        'dev-phone',
        ['win-algo']
      );

      expect(res.summary.ok).toBe(true);
      expect(res.summary.count).toBe(1);
      expect(res.summary.snapshotId).toBeTruthy();

      const snapDoc = firestoreState.docs.get(`users/u1/snapshots/${res.summary.snapshotId}`);
      expect(snapDoc).toMatchObject({
        sourceDeviceId: 'dev-win',
        targetScope: 'device:dev-phone',
      });
      expect(firestoreState.docs.get('users/u1/deviceFiles/dev-phone/files/win-algo')).toMatchObject({
        name: 'algo.cpp',
        content: 'int fast() { return 99; }',
        updatedByDeviceId: 'dev-win',
        originDeviceId: 'dev-win',
        originDeviceLabel: 'Windows PC',
        deleted: false,
      });
      expect(firestoreState.docs.has('users/u1/deviceFiles/dev-phone/files/win-other')).toBe(false);
      expect(firestoreState.docs.has('users/u1/sharedFiles/win-algo')).toBe(false);
      expect(firestoreState.docs.get('users/u1/devices/dev-phone')?.fileCount).toBe(2);
    });

    it('pullFilesFromCloud creates a pre-merge snapshot first and applies ONLY selected cloud files while preserving untouched local files', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/cloud-main',
        makeSyncRecord({
          id: 'cloud-main',
          name: 'main.cpp',
          path: 'main.cpp',
          content: '// updated from cloud',
          originDeviceId: 'dev-phone',
          originDeviceLabel: 'Pixel 9',
        }) as unknown as StoredDoc
      );
      firestoreState.docs.set(
        'users/u1/sharedFiles/cloud-extra',
        makeSyncRecord({
          id: 'cloud-extra',
          name: 'extra.cpp',
          path: 'extra.cpp',
          content: '// unselected cloud file',
          originDeviceId: 'dev-phone',
          originDeviceLabel: 'Pixel 9',
        }) as unknown as StoredDoc
      );

      const localFiles = [
        makeWorkspaceFile({
          id: 'local-main',
          name: 'main.cpp',
          path: 'main.cpp',
          content: '// old local main',
        }),
        makeWorkspaceFile({
          id: 'local-keep',
          name: 'keep_local.cpp',
          path: 'keep_local.cpp',
          content: '// untouched local file',
        }),
      ];

      let applied: SyncFileRecord[] = [];
      const applyRecords = vi.fn(async (records: SyncFileRecord[]) => {
        // Snapshot must ALREADY exist in Firestore before local workspace is mutated.
        expect(firestoreState.setDocCalls.some((c) => c.path.startsWith('users/u1/snapshots/'))).toBe(
          true
        );
        applied = records;
      });

      const res = await executePullFilesFromCloud(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          device: {
            id: 'dev-win',
            label: 'Windows PC',
            platform: 'Windows',
            syncMode: 'merged',
            mergePromptDismissed: true,
            lastSeenAt: 1000,
            fileCount: 2,
          },
          allDevices: [],
          localFiles,
          applyRecords,
        },
        ['main.cpp'],
        'shared'
      );

      expect(res.summary.ok).toBe(true);
      expect(res.summary.count).toBe(1);
      expect(res.summary.snapshotId).toBeTruthy();
      expect(applyRecords).toHaveBeenCalledTimes(1);

      expect(applied.find((f) => f.path === 'main.cpp')?.content).toBe('// updated from cloud');
      expect(applied.find((f) => f.path === 'keep_local.cpp')?.content).toBe(
        '// untouched local file'
      );
      expect(applied.find((f) => f.path === 'extra.cpp')).toBeUndefined();
    });

    it('pullFilesFromCloud supports pulling directly from a specific device bucket', async () => {
      firestoreState.docs.set(
        'users/u1/deviceFiles/dev-phone/files/phone-1',
        makeSyncRecord({
          id: 'phone-1',
          name: 'mobile.cpp',
          path: 'mobile.cpp',
          content: '// written on phone',
          updatedByDeviceId: 'dev-phone',
          originDeviceId: 'dev-phone',
          originDeviceLabel: 'Pixel 9',
        }) as unknown as StoredDoc
      );

      let applied: SyncFileRecord[] = [];
      const res = await executePullFilesFromCloud(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          device: null,
          allDevices: [],
          localFiles: [
            makeWorkspaceFile({ id: 'local-1', name: 'local.cpp', path: 'local.cpp', content: 'x' }),
          ],
          applyRecords: async (records) => {
            applied = records;
          },
        },
        ['mobile.cpp'],
        'dev-phone'
      );

      expect(res.summary.ok).toBe(true);
      expect(res.summary.count).toBe(1);
      expect(applied.map((f) => f.path).sort()).toEqual(['local.cpp', 'mobile.cpp']);
    });
  });

  describe('explicit two-scope deleteSyncedFiles & cloudExcludedPaths guard', () => {
    it('cloud-only delete snapshots first, soft-deletes cloud copy, keeps local intact, and blocks Merged auto-sync re-upload until saveFilesToCloud', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/f-secret',
        makeSyncRecord({
          id: 'f-secret',
          name: 'secret.cpp',
          path: 'secret.cpp',
          content: '// secret local copy',
        }) as unknown as StoredDoc
      );
      firestoreState.docs.set(
        'users/u1/sharedFiles/f-shared',
        makeSyncRecord({
          id: 'f-shared',
          name: 'shared.cpp',
          path: 'shared.cpp',
          content: '// stays synced',
        }) as unknown as StoredDoc
      );

      const localFiles = [
        makeWorkspaceFile({
          id: 'f-secret',
          name: 'secret.cpp',
          path: 'secret.cpp',
          content: '// secret local copy',
        }),
        makeWorkspaceFile({
          id: 'f-shared',
          name: 'shared.cpp',
          path: 'shared.cpp',
          content: '// stays synced',
        }),
      ];

      const applyRecords = vi.fn(async () => {});

      const delRes = await executeDeleteSyncedFiles(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          localFiles,
          applyRecords,
        },
        ['secret.cpp'],
        'cloud-only',
        'shared'
      );

      expect(delRes.summary.ok).toBe(true);
      expect(delRes.summary.count).toBe(1);
      expect(delRes.summary.snapshotId).toBeTruthy();

      // Pre-delete snapshot written FIRST, local workspace NOT mutated.
      expect(firestoreState.setDocCalls[0]?.path).toBe(
        `users/u1/snapshots/${delRes.summary.snapshotId}`
      );
      expect(applyRecords).not.toHaveBeenCalled();

      // Cloud file soft-deleted; other cloud file stays active.
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-secret')?.deleted).toBe(true);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-shared')?.deleted).toBe(false);

      // Path recorded in cloudExcludedPaths so auto-sync in Merged mode does NOT re-upload it.
      const excluded = getCloudExcludedPaths('u1', 'dev-win');
      expect(excluded).toEqual(['secret.cpp']);

      const autoPush = await pushWorkspaceFiles('u1', 'dev-win', 'merged', localFiles, {
        deviceLabel: 'Windows PC',
        allowDeletes: true,
        excludedPaths: excluded,
      });
      expect(autoPush.pushed).toBe(1);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-secret')?.deleted).toBe(true);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-shared')?.deleted).toBe(false);

      // Explicit saveFilesToCloud re-uploads secret.cpp and clears it from cloudExcludedPaths!
      const reSave = await executeSaveFilesToCloud(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          localFiles,
        },
        ['secret.cpp']
      );
      expect(reSave.summary.ok).toBe(true);
      expect(reSave.summary.count).toBe(1);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-secret')?.deleted).toBe(false);
      expect(getCloudExcludedPaths('u1', 'dev-win')).toEqual([]);
    });

    it('aborts cloud soft-delete when pre-delete snapshot write fails', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/f-1',
        makeSyncRecord({ id: 'f-1', name: 'main.cpp', path: 'main.cpp' }) as unknown as StoredDoc
      );
      firestoreState.failNextSetDoc = new Error('snapshot write failed');

      await expect(
        softDeleteCloudFiles('u1', {
          targetScope: 'shared',
          filePathsOrIds: ['main.cpp'],
          actingDeviceId: 'dev-win',
        })
      ).rejects.toThrow('snapshot write failed');

      expect(firestoreState.batchCommits).toBe(0);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-1')?.deleted).toBe(false);
    });

    it('local-and-cloud delete snapshots first, soft-deletes in cloud, removes from local via applyRecords, and restores cleanly via unmergeFromSnapshot', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/f-1',
        makeSyncRecord({
          id: 'f-1',
          name: 'remove_me.cpp',
          path: 'remove_me.cpp',
          content: '// original content',
        }) as unknown as StoredDoc
      );
      firestoreState.docs.set(
        'users/u1/sharedFiles/f-2',
        makeSyncRecord({
          id: 'f-2',
          name: 'keep.cpp',
          path: 'keep.cpp',
          content: '// stay alive',
        }) as unknown as StoredDoc
      );

      const localFiles = [
        makeWorkspaceFile({
          id: 'f-1',
          name: 'remove_me.cpp',
          path: 'remove_me.cpp',
          content: '// original content',
        }),
        makeWorkspaceFile({
          id: 'f-2',
          name: 'keep.cpp',
          path: 'keep.cpp',
          content: '// stay alive',
        }),
      ];

      const captured: SyncFileRecord[][] = [];
      const res = await executeDeleteSyncedFiles(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          localFiles,
          applyRecords: async (records) => {
            captured.push(records);
          },
        },
        ['remove_me.cpp'],
        'local-and-cloud',
        'shared'
      );

      expect(res.summary.ok).toBe(true);
      expect(res.summary.count).toBe(1);
      expect(res.summary.snapshotId).toBeTruthy();
      expect(res.clearedLastLocalFile).toBe(false);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-1')?.deleted).toBe(true);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-2')?.deleted).toBe(false);
      expect(captured).toHaveLength(1);
      expect(captured[0].map((f) => f.path)).toEqual(['keep.cpp']);

      // Restore from the pre-delete snapshot brings f-1 right back in cloud.
      const restored = await unmergeFromSnapshot('u1', res.summary.snapshotId!);
      expect(firestoreState.docs.get('users/u1/sharedFiles/f-1')).toMatchObject({
        content: '// original content',
        deleted: false,
      });
      expect(restored.restoredFiles.map((f) => f.path).sort()).toEqual([
        'keep.cpp',
        'remove_me.cpp',
      ]);
    });

    it('local-and-cloud delete safely handles deleting the last remaining local file', async () => {
      firestoreState.docs.set(
        'users/u1/sharedFiles/only-file',
        makeSyncRecord({
          id: 'only-file',
          name: 'solo.cpp',
          path: 'solo.cpp',
          content: 'int main(){}',
        }) as unknown as StoredDoc
      );

      const localFiles = [
        makeWorkspaceFile({
          id: 'only-file',
          name: 'solo.cpp',
          path: 'solo.cpp',
          content: 'int main(){}',
        }),
      ];

      const captured: SyncFileRecord[][] = [];
      const res = await executeDeleteSyncedFiles(
        {
          uid: 'u1',
          enabled: true,
          configured: true,
          localDeviceId: 'dev-win',
          deviceLabel: 'Windows PC',
          localFiles,
          applyRecords: async (records) => {
            captured.push(records);
          },
        },
        ['solo.cpp'],
        'local-and-cloud',
        'shared'
      );

      expect(res.summary.ok).toBe(true);
      expect(res.summary.count).toBe(1);
      expect(res.clearedLastLocalFile).toBe(true);
      expect(captured).toEqual([[]]);
      expect(firestoreState.docs.get('users/u1/sharedFiles/only-file')?.deleted).toBe(true);
    });
  });

  describe('evaluateSyncLoopGuard circuit-breaker fail-safe', () => {
    it('allows normal sync bursts up to the threshold, trips on runaway loops, and resets on manual force or cooldown expiry', () => {
      let state = { timestamps: [] as number[], trippedUntil: 0 };
      const t0 = 1_000_000;

      for (let i = 0; i < SYNC_LOOP_MAX_CALLS; i += 1) {
        const res = evaluateSyncLoopGuard(state, t0 + i * 200);
        expect(res.allowed).toBe(true);
        expect(res.tripped).toBe(false);
        state = res.nextState;
      }

      // Exceeding SYNC_LOOP_MAX_CALLS inside SYNC_LOOP_WINDOW_MS trips the circuit breaker.
      const tripped = evaluateSyncLoopGuard(state, t0 + SYNC_LOOP_MAX_CALLS * 200);
      expect(tripped.allowed).toBe(false);
      expect(tripped.tripped).toBe(true);
      expect(tripped.retryAfterMs).toBe(SYNC_CIRCUIT_COOLDOWN_MS);
      state = tripped.nextState;

      // Subsequent automatic calls during cooldown remain blocked.
      const blocked = evaluateSyncLoopGuard(state, t0 + SYNC_LOOP_MAX_CALLS * 200 + 5_000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.tripped).toBe(true);

      // Manual force:true immediately clears the breaker so the user can resume sync.
      const forced = evaluateSyncLoopGuard(state, t0 + SYNC_LOOP_MAX_CALLS * 200 + 5_000, {
        force: true,
      });
      expect(forced.allowed).toBe(true);
      expect(forced.tripped).toBe(false);
      expect(forced.nextState.trippedUntil).toBe(0);

      // After cooldown + window elapse naturally, automatic calls resume cleanly.
      const recovered = evaluateSyncLoopGuard(
        state,
        t0 + SYNC_LOOP_MAX_CALLS * 200 + SYNC_CIRCUIT_COOLDOWN_MS + SYNC_LOOP_WINDOW_MS + 1
      );
      expect(recovered.allowed).toBe(true);
      expect(recovered.tripped).toBe(false);
    });
  });
});
