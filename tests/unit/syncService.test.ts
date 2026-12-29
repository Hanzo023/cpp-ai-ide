import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addCloudExcludedPaths,
  applyMergePlanToFiles,
  buildConflictSafeName,
  createSyncSnapshot,
  filterExcludedWorkspaceFiles,
  getCloudExcludedPaths,
  getLocalMergePromptDismissed,
  getOrCreateLocalDeviceId,
  isFileExcludedFromCloud,
  isSyncConfigured,
  listDevices,
  listSharedFiles,
  matchesSyncFileSelector,
  mergeSelectedFiles,
  mirrorLastSeenUpdateId,
  normalizeSyncFilePath,
  planFileMerge,
  pushWorkspaceFiles,
  registerOrLoadDevice,
  removeCloudExcludedPaths,
  restoreFilesFromSnapshot,
  setLocalMergePromptDismissed,
  softDeleteCloudFiles,
  unmergeFromSnapshot,
  type MergeSnapshot,
  type SyncFileRecord,
} from '@/services/syncService';

function makeFile(overrides: Partial<SyncFileRecord> = {}): SyncFileRecord {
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

describe('src/services/syncService', () => {
  const originalLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  beforeEach(() => {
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

  describe('buildConflictSafeName', () => {
    it('tags conflicting filenames with a sanitized device slug', () => {
      const result = buildConflictSafeName('main.cpp', 'Pixel 8 Pro!', ['main.cpp']);
      expect(result).toBe('main (pixel-8-pro).cpp');
    });

    it('increments suffix when the device-tagged name already exists (case-insensitive)', () => {
      const existing = [
        'Main.cpp',
        'main (laptop).cpp',
        'MAIN (laptop-2).CPP',
      ];
      expect(buildConflictSafeName('main.cpp', 'Laptop', existing)).toBe('main (laptop-3).cpp');
    });

    it('handles extensionless files, nested paths, and blank device labels', () => {
      expect(buildConflictSafeName('Makefile', 'Work PC', ['Makefile'])).toBe(
        'Makefile (work-pc)'
      );
      expect(buildConflictSafeName('src/util.h', '   ', ['src/util.h'])).toBe(
        'src/util (device).h'
      );
    });
  });

  describe('planFileMerge', () => {
    it('handles use_source by updating target and capturing previous content in snapshot', () => {
      const target = [makeFile({ id: 't-1', name: 'main.cpp', content: 'old target' })];
      const source = [
        makeFile({
          id: 's-1',
          name: 'main.cpp',
          content: 'new source',
          updatedByDeviceId: 'dev-b',
          originDeviceId: 'dev-b',
          originDeviceLabel: 'Phone',
        }),
      ];

      const plan = planFileMerge(source, target, { 's-1': 'use_source' }, 'Phone');
      expect(plan.updatedCount).toBe(1);
      expect(plan.createdCount).toBe(0);
      expect(plan.skippedCount).toBe(0);
      expect(plan.entries[0]).toMatchObject({
        fileId: 't-1',
        action: 'update',
        content: 'new source',
      });
      expect(plan.snapshotEntries[0]).toMatchObject({
        fileId: 't-1',
        action: 'updated',
        previousContent: 'old target',
        nextContent: 'new source',
        previousOriginDeviceLabel: 'Laptop',
      });
    });

    it('handles use_target by skipping conflicting and non-conflicting files cleanly', () => {
      const target = [makeFile({ id: 't-1', name: 'main.cpp', content: 'keep me' })];
      const source = [
        makeFile({ id: 's-1', name: 'main.cpp', content: 'ignore me' }),
        makeFile({ id: 's-2', name: 'extra.cpp', path: 'extra.cpp', content: 'skip too' }),
      ];

      const plan = planFileMerge(
        source,
        target,
        { 's-1': 'use_target', 's-2': 'use_target' },
        'Phone'
      );
      expect(plan.createdCount).toBe(0);
      expect(plan.updatedCount).toBe(0);
      expect(plan.skippedCount).toBe(2);
      expect(plan.snapshotEntries).toEqual([]);
    });

    it('handles keep_both with collision-free naming even across repeated conflicts', () => {
      const target = [
        makeFile({ id: 't-1', name: 'main.cpp', path: 'main.cpp', content: 'target v1' }),
        makeFile({
          id: 't-2',
          name: 'main (phone).cpp',
          path: 'main (phone).cpp',
          content: 'prior copy',
        }),
      ];
      const source = [
        makeFile({ id: 's-1', name: 'main.cpp', path: 'main.cpp', content: 'phone v1' }),
        makeFile({ id: 's-2', name: 'main.cpp', path: 'main.cpp', content: 'phone v2' }),
      ];

      const plan = planFileMerge(
        source,
        target,
        { 's-1': 'keep_both', 's-2': 'keep_both' },
        'Phone'
      );
      expect(plan.createdCount).toBe(2);
      expect(plan.updatedCount).toBe(0);
      expect(plan.entries[0].name).toBe('main (phone-2).cpp');
      expect(plan.entries[1].name).toBe('main (phone-3).cpp');
      expect(plan.entries[0].fileId).not.toBe(plan.entries[1].fileId);
      expect(plan.snapshotEntries.every((e) => e.action === 'created')).toBe(true);
      expect(plan.snapshotEntries.every((e) => e.previousContent === null)).toBe(true);
    });

    it('skips deleted source files and identical use_source files', () => {
      const target = [makeFile({ id: 't-1', name: 'same.cpp', path: 'same.cpp', content: 'abc' })];
      const source = [
        makeFile({ id: 's-1', name: 'same.cpp', path: 'same.cpp', content: 'abc' }),
        makeFile({
          id: 's-2',
          name: 'gone.cpp',
          path: 'gone.cpp',
          content: 'x',
          deleted: true,
        }),
      ];

      const plan = planFileMerge(
        source,
        target,
        { 's-1': 'use_source', 's-2': 'use_source' },
        'Phone'
      );
      expect(plan.createdCount).toBe(0);
      expect(plan.updatedCount).toBe(0);
      expect(plan.skippedCount).toBe(1);
      expect(plan.snapshotEntries).toEqual([]);
    });
  });

  describe('applyMergePlanToFiles & restoreFilesFromSnapshot', () => {
    it('applies merge plans immutably and rolls back losslessly with 2-arg restore', () => {
      const initialTarget = [
        makeFile({ id: 't-1', name: 'main.cpp', path: 'main.cpp', content: 'original main', updatedAt: 100 }),
        makeFile({ id: 't-2', name: 'helper.cpp', path: 'helper.cpp', content: 'untouched', updatedAt: 200 }),
      ];
      const incoming = [
        makeFile({ id: 's-1', name: 'main.cpp', path: 'main.cpp', content: 'merged main', updatedAt: 300 }),
        makeFile({ id: 's-2', name: 'helper.cpp', path: 'helper.cpp', content: 'copy helper', updatedAt: 300 }),
        makeFile({ id: 's-3', name: 'brand_new.cpp', path: 'brand_new.cpp', content: 'added', updatedAt: 300 }),
      ];

      const plan = planFileMerge(
        incoming,
        initialTarget,
        { 's-1': 'use_source', 's-2': 'keep_both', 's-3': 'use_source' },
        'Tablet'
      );
      const afterMerge = applyMergePlanToFiles(initialTarget, plan.entries, 'dev-tablet', 500);

      // Input array must remain untouched.
      expect(initialTarget.find((f) => f.id === 't-1')?.content).toBe('original main');
      expect(afterMerge.find((f) => f.id === 't-1')?.content).toBe('merged main');
      expect(afterMerge.find((f) => f.name === 'helper (tablet).cpp')?.content).toBe('copy helper');
      expect(afterMerge.find((f) => f.name === 'brand_new.cpp')?.content).toBe('added');

      // Add an unrelated file after the merge; rollback must preserve it.
      const postMergeWithExtra = [
        ...afterMerge,
        makeFile({ id: 'later-1', name: 'later.cpp', path: 'later.cpp', content: 'keep later' }),
      ];

      const snapshot: MergeSnapshot = {
        id: 'snap-1',
        createdAt: 499,
        label: 'Test merge',
        sourceDeviceId: 'dev-tablet',
        targetScope: 'shared',
        entries: plan.snapshotEntries,
      };

      const rolledBack = restoreFilesFromSnapshot(snapshot, postMergeWithExtra);
      expect(rolledBack.find((f) => f.id === 't-1')?.content).toBe('original main');
      expect(rolledBack.find((f) => f.id === 't-1')?.updatedAt).toBe(100);
      expect(rolledBack.find((f) => f.id === 't-2')?.content).toBe('untouched');
      expect(rolledBack.find((f) => f.name === 'helper (tablet).cpp')).toBeUndefined();
      expect(rolledBack.find((f) => f.name === 'brand_new.cpp')).toBeUndefined();
      expect(rolledBack.find((f) => f.id === 'later-1')?.content).toBe('keep later');
    });

    it('reconstructs overwritten files when restoreFilesFromSnapshot is called with 1 arg', () => {
      const snapshot: MergeSnapshot = {
        id: 'snap-solo',
        createdAt: 900,
        label: 'Solo restore',
        sourceDeviceId: 'dev-b',
        targetScope: 'shared',
        entries: [
          {
            fileId: 't-1',
            name: 'main.cpp',
            path: 'main.cpp',
            language: 'cpp',
            previousContent: 'v1',
            previousUpdatedAt: 123,
            previousOriginDeviceId: 'dev-a',
            previousOriginDeviceLabel: 'Desktop',
            action: 'updated',
            nextContent: 'v2',
          },
          {
            fileId: 'new-1',
            name: 'added.cpp',
            path: 'added.cpp',
            language: 'cpp',
            previousContent: null,
            previousUpdatedAt: null,
            action: 'created',
            nextContent: 'hello',
          },
        ],
      };

      const restored = restoreFilesFromSnapshot(snapshot);
      expect(restored).toHaveLength(1);
      expect(restored[0]).toMatchObject({
        id: 't-1',
        name: 'main.cpp',
        content: 'v1',
        updatedAt: 123,
        originDeviceId: 'dev-a',
        originDeviceLabel: 'Desktop',
        deleted: false,
      });
    });

    it('restores deleted files recorded in a pre-delete snapshot losslessly', () => {
      const preDeleteSnapshot: MergeSnapshot = {
        id: 'snap-del',
        createdAt: 1200,
        label: 'Pre-delete backup',
        sourceDeviceId: 'dev-win',
        targetScope: 'shared',
        entries: [
          {
            fileId: 'f-del',
            name: 'deleted.cpp',
            path: 'src/deleted.cpp',
            language: 'cpp',
            previousContent: 'int recovered() { return 7; }',
            previousUpdatedAt: 950,
            previousOriginDeviceId: 'dev-win',
            previousOriginDeviceLabel: 'Windows PC',
            action: 'deleted',
            nextContent: '',
          },
        ],
      };

      const remaining = [
        makeFile({ id: 'f-keep', name: 'keep.cpp', path: 'keep.cpp', content: 'still here' }),
      ];

      const restored = restoreFilesFromSnapshot(preDeleteSnapshot, remaining);
      expect(restored).toHaveLength(2);
      expect(restored.find((f) => f.id === 'f-keep')?.content).toBe('still here');
      expect(restored.find((f) => f.id === 'f-del')).toMatchObject({
        name: 'deleted.cpp',
        path: 'src/deleted.cpp',
        content: 'int recovered() { return 7; }',
        updatedAt: 950,
        originDeviceLabel: 'Windows PC',
        deleted: false,
      });
    });
  });

  describe('normalizeSyncFilePath & matchesSyncFileSelector', () => {
    it('normalizes slashes, leading prefixes, and casing consistently', () => {
      expect(normalizeSyncFilePath('  .\\src\\Utils/Main.cpp  ')).toBe('src/utils/main.cpp');
      expect(normalizeSyncFilePath('/main.cpp')).toBe('main.cpp');
    });

    it('matches by exact id, normalized path, or root basename without cross-directory collisions', () => {
      const fileA = makeFile({ id: 'disk:a/main.cpp', name: 'main.cpp', path: 'a/main.cpp' });
      const fileB = makeFile({ id: 'disk:b/main.cpp', name: 'main.cpp', path: 'b/main.cpp' });

      expect(matchesSyncFileSelector(fileA, ['disk:a/main.cpp'])).toBe(true);
      expect(matchesSyncFileSelector(fileB, ['disk:a/main.cpp'])).toBe(false);
      expect(matchesSyncFileSelector(fileA, ['A\\main.cpp'])).toBe(true);
      expect(matchesSyncFileSelector(fileB, ['A\\main.cpp'])).toBe(false);
      expect(matchesSyncFileSelector(fileA, ['main.cpp'])).toBe(true);
    });
  });

  describe('local persistence helpers', () => {
    it('persists mergePromptDismissed per uid and deviceId', () => {
      expect(getLocalMergePromptDismissed('u1', 'd1')).toBe(false);
      setLocalMergePromptDismissed('u1', 'd1', true);
      expect(getLocalMergePromptDismissed('u1', 'd1')).toBe(true);
      expect(getLocalMergePromptDismissed('u1', 'd2')).toBe(false);
      expect(getLocalMergePromptDismissed('u2', 'd1')).toBe(false);

      setLocalMergePromptDismissed('u1', 'd1', false);
      expect(getLocalMergePromptDismissed('u1', 'd1')).toBe(false);
    });

    it('persists cloudExcludedPaths per uid and deviceId and filters local workspace files', () => {
      expect(getCloudExcludedPaths('u1', 'd1')).toEqual([]);

      addCloudExcludedPaths('u1', 'd1', ['\\src\\Secret.cpp', 'notes.cpp']);
      expect(getCloudExcludedPaths('u1', 'd1')).toEqual(['notes.cpp', 'src/secret.cpp']);
      expect(getCloudExcludedPaths('u1', 'd2')).toEqual([]);
      expect(getCloudExcludedPaths('u2', 'd1')).toEqual([]);

      const excluded = getCloudExcludedPaths('u1', 'd1');
      expect(isFileExcludedFromCloud({ name: 'Secret.cpp', path: 'src/Secret.cpp' }, excluded)).toBe(
        true
      );
      expect(isFileExcludedFromCloud({ name: 'main.cpp', path: 'main.cpp' }, excluded)).toBe(false);

      const filtered = filterExcludedWorkspaceFiles(
        [
          { id: '1', name: 'main.cpp', path: 'main.cpp', content: '', language: 'cpp', updatedAt: 1, isDirty: false },
          { id: '2', name: 'Secret.cpp', path: 'src/Secret.cpp', content: '', language: 'cpp', updatedAt: 1, isDirty: false },
          { id: '3', name: 'notes.cpp', path: 'notes.cpp', content: '', language: 'cpp', updatedAt: 1, isDirty: false },
        ],
        excluded
      );
      expect(filtered.map((f) => f.path)).toEqual(['main.cpp']);

      removeCloudExcludedPaths('u1', 'd1', ['src/secret.cpp']);
      expect(getCloudExcludedPaths('u1', 'd1')).toEqual(['notes.cpp']);

      removeCloudExcludedPaths('u1', 'd1', ['notes.cpp']);
      expect(getCloudExcludedPaths('u1', 'd1')).toEqual([]);
    });

    it('creates and reuses a stable local device ID', () => {
      const first = getOrCreateLocalDeviceId();
      const second = getOrCreateLocalDeviceId();
      expect(first.length).toBeGreaterThan(4);
      expect(second).toBe(first);
    });
  });

  describe('unconfigured Firestore graceful no-ops', () => {
    it('never throws when Firebase env vars are absent', async () => {
      expect(isSyncConfigured()).toBe(false);
      expect(await registerOrLoadDevice('u1')).toBeNull();
      expect(await listDevices('u1')).toEqual([]);
      expect(await listSharedFiles('u1')).toEqual([]);
      expect(await pushWorkspaceFiles('u1', 'd1', 'merged', [])).toEqual({
        pushed: 0,
        deleted: 0,
        skipped: true,
      });
      const mergeRes = await mergeSelectedFiles('u1', {
        sourceDeviceId: 'dev-b',
        sourceDeviceLabel: 'Phone',
        targetScope: 'shared',
        sourceFiles: [makeFile({ id: 's-1', name: 'a.cpp', path: 'a.cpp' })],
        targetFiles: [],
        selections: { 's-1': 'use_source' },
        actingDeviceId: 'dev-a',
      });
      expect(mergeRes.snapshot).toBeNull();
      expect(await unmergeFromSnapshot('u1', 'snap-missing')).toEqual({
        snapshot: null,
        restoredFiles: [],
      });
      expect(
        await createSyncSnapshot('u1', {
          sourceDeviceId: 'dev-a',
          targetScope: 'shared',
          label: 'Backup',
          entries: [
            {
              fileId: 'f1',
              name: 'main.cpp',
              path: 'main.cpp',
              language: 'cpp',
              previousContent: 'a',
              previousUpdatedAt: 1,
              action: 'deleted',
              nextContent: '',
            },
          ],
        })
      ).toBeNull();
      expect(
        await softDeleteCloudFiles('u1', {
          targetScope: 'shared',
          filePathsOrIds: ['main.cpp'],
          actingDeviceId: 'dev-a',
        })
      ).toEqual({ snapshot: null, deletedFiles: [], remainingFiles: [] });
      expect(await mirrorLastSeenUpdateId('u1', 'd1', 'upd-1')).toBe(false);
    });
  });
});
