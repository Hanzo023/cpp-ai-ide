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
  dismissMergePrompt,
  getLocalMergePromptDismissed,
  getUtf8ByteLength,
  isSafeSyncRelativePath,
  mergeSelectedFiles,
  pushWorkspaceFiles,
  resolveDeviceFileScope,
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
import { computeFilesSignature, reconcileMergedBootstrap } from '@/hooks/useCloudSync';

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
});
