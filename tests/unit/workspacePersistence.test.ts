import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceFile } from '@shared/types';
import {
  DIRTY_DRAFTS_STORAGE_KEY,
  WorkspacePersistenceController,
  clearDirtyDraftSync,
  readAllDirtyDrafts,
  saveDirtyDraftSync,
} from '@/hooks/useWorkspace';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal('localStorage', mockStorage);
  return store;
}

function makeFile(overrides?: Partial<WorkspaceFile>): WorkspaceFile {
  return {
    id: 'disk:main.cpp',
    name: 'main.cpp',
    path: 'main.cpp',
    content: 'int main() { return 0; }',
    language: 'cpp',
    isDirty: false,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('WorkspacePersistenceController auto-save & draft recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installMemoryLocalStorage();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('auto-saves dirty edits in disk mode after 400ms debounce and clears localStorage draft', async () => {
    const writeDiskFile = vi.fn(async (path: string, content: string) =>
      makeFile({ path, content, isDirty: false, updatedAt: 2000 })
    );
    const saveIdbFile = vi.fn(async () => {});
    let latestFiles: WorkspaceFile[] = [makeFile()];

    const ctrl = new WorkspacePersistenceController('disk', true, {
      writeDiskFile,
      saveIdbFile,
      onFilesChanged: (files) => {
        latestFiles = files;
      },
    });
    ctrl.setFiles(latestFiles);

    ctrl.updateContent('disk:main.cpp', 'int main() { return 42; }');

    // Immediately dirty in memory AND backed up synchronously to localStorage
    expect(latestFiles[0].isDirty).toBe(true);
    expect(readAllDirtyDrafts()['disk:main.cpp']?.content).toBe('int main() { return 42; }');
    expect(writeDiskFile).not.toHaveBeenCalled();

    // Advance 399ms -> not yet saved
    await vi.advanceTimersByTimeAsync(399);
    expect(writeDiskFile).not.toHaveBeenCalled();

    // Advance 1ms more (400ms total) -> saved to disk and draft cleared
    await vi.advanceTimersByTimeAsync(1);
    expect(writeDiskFile).toHaveBeenCalledTimes(1);
    expect(writeDiskFile).toHaveBeenCalledWith('main.cpp', 'int main() { return 42; }', undefined);
    expect(latestFiles[0].isDirty).toBe(false);
    expect(readAllDirtyDrafts()).toEqual({});
    expect(localStorage.getItem(DIRTY_DRAFTS_STORAGE_KEY)).toBeNull();

    ctrl.dispose();
  });

  it('protects against stale-save race when newer edits arrive mid-request', async () => {
    let resolveFirstSave!: (file: WorkspaceFile) => void;
    const firstSavePromise = new Promise<WorkspaceFile>((resolve) => {
      resolveFirstSave = resolve;
    });

    const writeDiskFile = vi
      .fn()
      .mockImplementationOnce(() => firstSavePromise)
      .mockImplementationOnce(async (path: string, content: string) =>
        makeFile({ path, content, isDirty: false, updatedAt: 3000 })
      );

    let latestFiles: WorkspaceFile[] = [makeFile()];
    const ctrl = new WorkspacePersistenceController('disk', true, {
      writeDiskFile,
      saveIdbFile: async () => {},
      onFilesChanged: (files) => {
        latestFiles = files;
      },
    });
    ctrl.setFiles(latestFiles);

    // Edit v1 and trigger debounce
    ctrl.updateContent('disk:main.cpp', 'v1');
    await vi.advanceTimersByTimeAsync(400);
    expect(writeDiskFile).toHaveBeenCalledWith('main.cpp', 'v1', undefined);

    // While v1 save is in-flight, user types v2
    ctrl.updateContent('disk:main.cpp', 'v2');
    expect(latestFiles[0].isDirty).toBe(true);

    // Now v1 finishes — must NOT clear isDirty or overwrite v2 content!
    resolveFirstSave(makeFile({ content: 'v1', updatedAt: 2000 }));
    await Promise.resolve();
    await Promise.resolve();

    expect(latestFiles[0].content).toBe('v2');
    expect(latestFiles[0].isDirty).toBe(true);
    expect(readAllDirtyDrafts()['disk:main.cpp']?.content).toBe('v2');

    // Follow-up debounce saves v2 cleanly and clears dirty flag & draft
    await vi.advanceTimersByTimeAsync(400);
    expect(writeDiskFile).toHaveBeenCalledWith('main.cpp', 'v2', undefined);
    expect(latestFiles[0].content).toBe('v2');
    expect(latestFiles[0].isDirty).toBe(false);
    expect(readAllDirtyDrafts()).toEqual({});

    ctrl.dispose();
  });

  it('recovers unsaved localStorage drafts on workspace reload and keeps failed saves dirty', async () => {
    // Simulate a previous session crash before auto-save completed
    saveDirtyDraftSync('disk', 'main.cpp', 'int main() { /* recovered */ return 7; }', 5000);
    saveDirtyDraftSync('disk', 'clean.cpp', 'int x = 1;', 4000);

    const diskFiles: WorkspaceFile[] = [
      makeFile({ id: 'disk:main.cpp', path: 'main.cpp', content: 'int main() { return 0; }' }),
      makeFile({ id: 'disk:clean.cpp', name: 'clean.cpp', path: 'clean.cpp', content: 'int x = 1;' }),
    ];

    const ctrl = new WorkspacePersistenceController('disk', true, {
      writeDiskFile: vi.fn().mockRejectedValue(new Error('Disk temporarily busy')),
      saveIdbFile: async () => {},
      onFilesChanged: () => {},
    });

    const { merged, idsToFlush } = ctrl.mergeLoadedFilesWithDrafts(diskFiles, 'disk');
    ctrl.setFiles(merged);

    // main.cpp restored from draft and queued for flush; clean.cpp matches disk so draft cleared
    expect(merged[0].content).toBe('int main() { /* recovered */ return 7; }');
    expect(merged[0].isDirty).toBe(true);
    expect(merged[1].isDirty).toBe(false);
    expect(idsToFlush).toEqual(['disk:main.cpp']);
    expect(readAllDirtyDrafts()['disk:clean.cpp']).toBeUndefined();

    // Even if disk flush fails, dirty state & draft remain intact
    await ctrl.flushAllDirty();
    expect(ctrl.getFiles()[0].isDirty).toBe(true);
    expect(readAllDirtyDrafts()['disk:main.cpp']?.content).toBe(
      'int main() { /* recovered */ return 7; }'
    );

    clearDirtyDraftSync('disk', 'main.cpp');
    ctrl.dispose();
  });

  it('flushes with keepalive on pagehide/visibilitychange and guards beforeunload only when dirty', async () => {
    const writeDiskFile = vi.fn(async (path: string, content: string) =>
      makeFile({ path, content, isDirty: false })
    );
    const saveIdbFile = vi.fn(async () => {});

    // 1. Disk mode unload flush + beforeunload guard
    const diskCtrl = new WorkspacePersistenceController('disk', true, {
      writeDiskFile,
      saveIdbFile,
      onFilesChanged: () => {},
    });
    diskCtrl.setFiles([makeFile()]);
    diskCtrl.updateContent('disk:main.cpp', 'unsaved edit');

    const evtDirty = { preventDefault: vi.fn(), returnValue: undefined as unknown };
    expect(diskCtrl.handleBeforeUnload(evtDirty)).toBe(true);
    expect(evtDirty.preventDefault).toHaveBeenCalledTimes(1);
    expect(evtDirty.returnValue).toBe('');
    expect(writeDiskFile).toHaveBeenCalledWith('main.cpp', 'unsaved edit', { keepalive: true });

    await Promise.resolve();
    await Promise.resolve();

    // Once flush resolved, closing is frictionless
    const evtClean = { preventDefault: vi.fn(), returnValue: undefined as unknown };
    expect(diskCtrl.handleBeforeUnload(evtClean)).toBe(false);
    expect(evtClean.preventDefault).not.toHaveBeenCalled();

    // 2. IndexedDB mode flush on visibility hidden
    const idbCtrl = new WorkspacePersistenceController('indexeddb', false, {
      writeDiskFile,
      saveIdbFile,
      onFilesChanged: () => {},
    });
    idbCtrl.setFiles([makeFile({ id: 'sandbox:main.cpp' })]);
    idbCtrl.updateContent('sandbox:main.cpp', 'idb edit');
    idbCtrl.handleVisibilityHidden();

    await Promise.resolve();
    await Promise.resolve();
    expect(saveIdbFile).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'sandbox:main.cpp',
        content: 'idb edit',
        isDirty: false,
      })
    );

    diskCtrl.dispose();
    idbCtrl.dispose();
  });
});
