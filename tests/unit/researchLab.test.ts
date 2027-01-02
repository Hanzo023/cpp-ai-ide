import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDocumentMeta, WorkspaceFile } from '@shared/types';
import {
  DEFAULT_ALGORITHMS_FOLDER_ID,
  DEFAULT_GENERAL_FOLDER_ID,
  RESEARCH_LAB_STORAGE_PREFIX,
  type UseResearchLabResult,
  assignCodePathToFolder,
  assignNotePathToFolder,
  buildFoldersWithStats,
  createFolderRecord,
  deleteFolderFromList,
  findLinkedFolderForFile,
  getResearchLabStorageKey,
  loadResearchFolders,
  renameFolderInList,
  saveResearchFolders,
  unassignFilePathFromFolder,
  updateFolderAccentInList,
  useResearchLab,
} from '@/hooks/useResearchLab';
import { ExportToLabModal } from '@/components/lab/ExportToLabModal';
import { GlassFolderCard } from '@/components/lab/GlassFolderCard';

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

function makeDoc(overrides: Partial<WorkspaceDocumentMeta> & { id: string; name: string }): WorkspaceDocumentMeta {
  return {
    mime: 'application/pdf',
    ext: '.pdf',
    size: 120_000,
    sha256: `sha_${overrides.id}`,
    createdAt: 1000,
    updatedAt: 1000,
    storage: 'indexeddb',
    ...overrides,
  };
}

function makeFile(
  overrides: Partial<WorkspaceFile> & { id: string; name: string; path: string }
): WorkspaceFile {
  return {
    content: '',
    language: 'cpp',
    updatedAt: 1000,
    ...overrides,
  };
}

function ResearchLabSsrProbe({
  docs,
  files,
  onCapture,
}: {
  docs: WorkspaceDocumentMeta[];
  files: WorkspaceFile[];
  onCapture: (result: UseResearchLabResult) => void;
}) {
  const lab = useResearchLab({
    activeUid: 'ssr_user',
    documents: docs,
    files,
    onUpdateDocumentFolder: async () => {},
  });
  onCapture(lab);
  return React.createElement(
    'div',
    null,
    lab.foldersWithStats.map((stats, idx) =>
      React.createElement(GlassFolderCard, {
        key: stats.folder.id,
        stats,
        index: idx,
        onOpen: () => {},
        onQuickUpload: () => {},
        onRename: () => {},
        onDelete: () => {},
      })
    ),
    React.createElement(ExportToLabModal, {
      open: true,
      onClose: () => {},
      fileName: 'main.cpp',
      language: 'cpp',
      code: 'int main() { return 0; }',
      compilerOutput: 'Hello Lab\n',
      folders: lab.foldersWithStats,
      defaultFolderId: DEFAULT_ALGORITHMS_FOLDER_ID,
      onCreateFolder: lab.createFolder,
      onConfirmExport: async () => {},
    })
  );
}

describe('Research Lab state & storage (useResearchLab)', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('seeds 2 default folders on first visit and isolates storage per UID', () => {
    const guestKey = getResearchLabStorageKey(null);
    expect(guestKey).toBe(`${RESEARCH_LAB_STORAGE_PREFIX}guest`);

    const guestFolders = loadResearchFolders(null, 5000);
    expect(guestFolders).toHaveLength(2);
    expect(guestFolders[0]).toMatchObject({
      id: DEFAULT_GENERAL_FOLDER_ID,
      name: 'General Lab',
      accent: 'slate',
      notePaths: [],
      codePaths: [],
    });
    expect(guestFolders[1]).toMatchObject({
      id: DEFAULT_ALGORITHMS_FOLDER_ID,
      name: 'C++ & Algorithms',
      accent: 'blue',
      notePaths: [],
      codePaths: [],
    });

    // Persisted immediately under guest key
    expect(localStorage.getItem(guestKey)).not.toBeNull();

    // Mutate guest and verify authenticated UID starts clean with its own isolated key
    const { nextFolders: updatedGuest } = createFolderRecord(guestFolders, 'Systems Design', {
      accent: 'emerald',
    });
    saveResearchFolders(null, updatedGuest);

    const uidKey = getResearchLabStorageKey('user_abc');
    expect(uidKey).toBe(`${RESEARCH_LAB_STORAGE_PREFIX}user_abc`);
    const userFolders = loadResearchFolders('user_abc', 6000);
    expect(userFolders).toHaveLength(2);
    expect(userFolders.some((f) => f.name === 'Systems Design')).toBe(false);

    // Corrupted JSON recovers cleanly to default seed
    localStorage.setItem(getResearchLabStorageKey('corrupt_uid'), '{bad-json');
    const recovered = loadResearchFolders('corrupt_uid', 7000);
    expect(recovered).toHaveLength(2);
    expect(recovered[0].id).toBe(DEFAULT_GENERAL_FOLDER_ID);
  });

  it('handles folder CRUD (create, rename, updateAccent, delete) cleanly', () => {
    let folders = loadResearchFolders('uid-crud', 1000);

    // Create with custom description & accent
    const created1 = createFolderRecord(
      folders,
      'Graph Theory',
      { description: 'Shortest paths & flows', accent: 'emerald' },
      2000
    );
    expect(created1.folder).toMatchObject({
      id: 'lab-graph-theory',
      name: 'Graph Theory',
      description: 'Shortest paths & flows',
      accent: 'emerald',
      notePaths: [],
      codePaths: [],
      createdAt: 2000,
      updatedAt: 2000,
    });
    folders = created1.nextFolders;

    // Duplicate name generates unique slug
    const created2 = createFolderRecord(folders, 'Graph Theory', { accent: 'amber' }, 2100);
    expect(created2.folder.id).toBe('lab-graph-theory-2');
    folders = created2.nextFolders;

    // Rename ignores blank name and updates valid name
    expect(renameFolderInList(folders, created1.folder.id, '   ', 3000)).toBe(folders);
    folders = renameFolderInList(folders, created1.folder.id, 'Graphs & Flows', 3000);
    expect(folders.find((f) => f.id === created1.folder.id)?.name).toBe('Graphs & Flows');
    expect(folders.find((f) => f.id === created1.folder.id)?.updatedAt).toBe(3000);

    // Accent update
    folders = updateFolderAccentInList(folders, created1.folder.id, 'rose', 3500);
    expect(folders.find((f) => f.id === created1.folder.id)?.accent).toBe('rose');

    // Delete removes folder without touching others
    const { nextFolders, unassignedDocIds } = deleteFolderFromList(
      folders,
      created2.folder.id,
      []
    );
    expect(nextFolders.some((f) => f.id === created2.folder.id)).toBe(false);
    expect(nextFolders).toHaveLength(3);
    expect(unassignedDocIds).toEqual([]);
  });

  it('auto-surfaces unfiled documents and unassigned .md notes in General Lab without duplicating filed items', () => {
    let folders = loadResearchFolders('uid-surface', 1000);
    folders = assignNotePathToFolder(folders, 'algo-notes.md', DEFAULT_ALGORITHMS_FOLDER_ID, 2000);
    folders = assignCodePathToFolder(folders, 'dijkstra.cpp', DEFAULT_ALGORITHMS_FOLDER_ID, 2100);

    const docs: WorkspaceDocumentMeta[] = [
      makeDoc({ id: 'doc1', name: 'Lecture01.pdf', pageCount: 24, updatedAt: 4000 }),
      makeDoc({
        id: 'doc2',
        name: 'GraphSpec.pdf',
        folder: DEFAULT_ALGORITHMS_FOLDER_ID,
        pageCount: 6,
        updatedAt: 5000,
      }),
      makeDoc({
        id: 'doc3',
        name: 'OrphanedHandout.docx',
        ext: '.docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        folder: 'deleted-folder-id',
        updatedAt: 3000,
      }),
    ];

    const files: WorkspaceFile[] = [
      makeFile({
        id: 'f1',
        name: 'unfiled-study.md',
        path: 'unfiled-study.md',
        language: 'markdown',
        content: '# Week 1 Summary\nPointer basics and stack frames.',
        updatedAt: 4500,
      }),
      makeFile({
        id: 'f2',
        name: 'algo-notes.md',
        path: 'algo-notes.md',
        language: 'markdown',
        content: '## Dijkstra\nUse min-heap priority queue.',
        updatedAt: 5500,
      }),
      makeFile({
        id: 'f3',
        name: 'dijkstra.cpp',
        path: 'dijkstra.cpp',
        language: 'cpp',
        content: '#include <queue>\nint main() { return 0; }',
        updatedAt: 6000,
      }),
      makeFile({
        id: 'f4',
        name: 'scratch.cpp',
        path: 'scratch.cpp',
        language: 'cpp',
        content: 'int main() {}',
        updatedAt: 7000,
      }),
    ];

    const stats = buildFoldersWithStats(folders, docs, files);
    const general = stats.find((s) => s.folder.id === DEFAULT_GENERAL_FOLDER_ID)!;
    const algos = stats.find((s) => s.folder.id === DEFAULT_ALGORITHMS_FOLDER_ID)!;

    // General Lab catches unfiled doc1, orphaned doc3, and unfiled-study.md (NOT scratch.cpp or filed items)
    expect(general.documents.map((d) => d.id)).toEqual(['doc1', 'doc3']);
    expect(general.notes.map((n) => n.path)).toEqual(['unfiled-study.md']);
    expect(general.codeFiles).toEqual([]);
    expect(general.totalCount).toBe(3);

    // Algorithms folder gets doc2, algo-notes.md, and dijkstra.cpp
    expect(algos.documents.map((d) => d.id)).toEqual(['doc2']);
    expect(algos.notes.map((n) => n.path)).toEqual(['algo-notes.md']);
    expect(algos.codeFiles.map((c) => c.path)).toEqual(['dijkstra.cpp']);
    expect(algos.totalCount).toBe(3);

    // Previews are capped at 3, ordered by updatedAt desc, with clean kinds & snippets
    expect(algos.previews).toHaveLength(3);
    expect(algos.previews[0]).toMatchObject({
      kind: 'code',
      title: 'dijkstra.cpp',
      snippet: '#include <queue>',
    });
    expect(algos.previews[1]).toMatchObject({
      kind: 'note',
      title: 'algo-notes.md',
      snippet: 'Dijkstra',
    });
    expect(algos.previews[2]).toMatchObject({
      kind: 'pdf',
      title: 'GraphSpec.pdf',
    });
  });

  it('caps FolderWithStats previews at 3 most recently updated items', () => {
    const folders = loadResearchFolders('uid-cap', 1000);
    const docs: WorkspaceDocumentMeta[] = [
      makeDoc({ id: 'd1', name: 'Old.pdf', updatedAt: 100 }),
      makeDoc({ id: 'd2', name: 'Mid.pdf', updatedAt: 200 }),
      makeDoc({ id: 'd3', name: 'New.pdf', updatedAt: 300 }),
      makeDoc({ id: 'd4', name: 'Newest.pdf', updatedAt: 400 }),
    ];

    const stats = buildFoldersWithStats(folders, docs, []);
    const general = stats.find((s) => s.folder.id === DEFAULT_GENERAL_FOLDER_ID)!;

    expect(general.totalCount).toBe(4);
    expect(general.previews).toHaveLength(3);
    expect(general.previews.map((p) => p.title)).toEqual(['Newest.pdf', 'New.pdf', 'Mid.pdf']);
  });

  it('tracks linked folder origins, normalizes paths, and safely unassigns on file removal or folder delete', () => {
    let folders = loadResearchFolders('uid-links', 1000);

    // Assign code file with Windows-style path
    folders = assignCodePathToFolder(folders, '.\\solutions\\dp.cpp', DEFAULT_ALGORITHMS_FOLDER_ID, 2000);
    folders = assignNotePathToFolder(folders, 'dp-notes.md', DEFAULT_ALGORITHMS_FOLDER_ID, 2100);

    expect(findLinkedFolderForFile(folders, 'solutions/dp.cpp')).toEqual({
      folderId: DEFAULT_ALGORITHMS_FOLDER_ID,
      folderName: 'C++ & Algorithms',
      filePath: 'solutions/dp.cpp',
    });
    expect(findLinkedFolderForFile(folders, 'dp-notes.md')).toEqual({
      folderId: DEFAULT_ALGORITHMS_FOLDER_ID,
      folderName: 'C++ & Algorithms',
      filePath: 'dp-notes.md',
    });
    expect(findLinkedFolderForFile(folders, 'unrelated.cpp')).toBeNull();

    // Reassigning a note moves it cleanly without duplicating it across folders
    folders = assignNotePathToFolder(folders, 'dp-notes.md', DEFAULT_GENERAL_FOLDER_ID, 2200);
    expect(folders.find((f) => f.id === DEFAULT_ALGORITHMS_FOLDER_ID)?.notePaths).toEqual([]);
    expect(folders.find((f) => f.id === DEFAULT_GENERAL_FOLDER_ID)?.notePaths).toEqual(['dp-notes.md']);

    // Unassigning removes the link cleanly
    folders = unassignFilePathFromFolder(folders, 'solutions/dp.cpp', DEFAULT_ALGORITHMS_FOLDER_ID, 2300);
    expect(findLinkedFolderForFile(folders, 'solutions/dp.cpp')).toBeNull();

    // Safe folder delete collects assigned documents for unassignment without deleting underlying files
    const docs: WorkspaceDocumentMeta[] = [
      makeDoc({ id: 'doc_a', name: 'DP-Slides.pdf', folder: DEFAULT_ALGORITHMS_FOLDER_ID }),
      makeDoc({ id: 'doc_b', name: 'DP-Sheet.pdf', folder: 'C++ & Algorithms' }),
      makeDoc({ id: 'doc_c', name: 'General.pdf', folder: DEFAULT_GENERAL_FOLDER_ID }),
    ];
    const underlyingFiles: WorkspaceFile[] = [
      makeFile({
        id: 'file_code',
        name: 'knapsack.cpp',
        path: 'knapsack.cpp',
        language: 'cpp',
        content: 'int main() { return 0; }',
      }),
    ];
    folders = assignCodePathToFolder(folders, 'knapsack.cpp', DEFAULT_ALGORITHMS_FOLDER_ID, 2400);

    const { nextFolders, unassignedDocIds } = deleteFolderFromList(
      folders,
      DEFAULT_ALGORITHMS_FOLDER_ID,
      docs
    );
    expect(unassignedDocIds).toEqual(['doc_a', 'doc_b']);
    expect(findLinkedFolderForFile(nextFolders, 'knapsack.cpp')).toBeNull();
    // Underlying file array is untouched
    expect(underlyingFiles).toHaveLength(1);

    // After unassigning doc.folder, both documents safely auto-surface in General Lab
    const unassignedDocs = docs.map((d) =>
      unassignedDocIds.includes(d.id) ? { ...d, folder: undefined } : d
    );
    const statsAfterDelete = buildFoldersWithStats(nextFolders, unassignedDocs, underlyingFiles);
    expect(statsAfterDelete).toHaveLength(1);
    expect(statsAfterDelete[0].folder.id).toBe(DEFAULT_GENERAL_FOLDER_ID);
    expect(statsAfterDelete[0].documents.map((d) => d.id)).toEqual(['doc_a', 'doc_b', 'doc_c']);
  });

  it('mounts useResearchLab, GlassFolderCard, and ExportToLabModal cleanly via SSR', () => {
    let captured: UseResearchLabResult | null = null;
    const docs = [makeDoc({ id: 'doc_ssr', name: 'Syllabus.pdf', pageCount: 8, updatedAt: 3000 })];
    const files = [
      makeFile({
        id: 'note_ssr',
        name: 'lecture1.md',
        path: 'lecture1.md',
        language: 'markdown',
        content: '# Lecture 1\nComplexity analysis',
        updatedAt: 3500,
      }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(ResearchLabSsrProbe, {
        docs,
        files,
        onCapture: (result) => {
          captured = result;
        },
      })
    );
    expect(captured).not.toBeNull();
    expect(captured!.folders).toHaveLength(2);
    expect(captured!.foldersWithStats[0].totalCount).toBe(2);
    expect(html).toContain('General Lab');
    expect(html).toContain('C++ &amp; Algorithms');
    expect(html).toContain('Syllabus.pdf');
    expect(html).toContain('Export to Research Lab');
    expect(html).toContain('Also save companion Markdown Lab Note');
  });
});
