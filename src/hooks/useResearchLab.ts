import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceDocumentMeta, WorkspaceFile } from '@shared/types';

// =============================================================================
// Research Lab Contracts
// =============================================================================

export type FolderAccent = 'slate' | 'blue' | 'emerald' | 'amber' | 'rose';

export interface ResearchFolder {
  id: string;
  name: string;
  description?: string;
  accent: FolderAccent;
  notePaths: string[]; // WorkspaceFile paths for .md Lab Notes in this folder
  codePaths: string[]; // WorkspaceFile paths for exported/linked code files in this folder
  createdAt: number;
  updatedAt: number;
}

export interface FolderPreviewItem {
  id: string;
  kind: 'pdf' | 'note' | 'code' | 'doc';
  title: string;
  meta: string;
  snippet?: string;
}

export interface FolderWithStats {
  folder: ResearchFolder;
  documents: WorkspaceDocumentMeta[];
  notes: WorkspaceFile[];
  codeFiles: WorkspaceFile[];
  totalCount: number;
  previews: FolderPreviewItem[]; // up to 3 real items for Glass Folder peeking sheets
}

export interface LinkedLabOrigin {
  folderId: string;
  folderName: string;
  filePath: string;
}

export interface CreateFolderOptions {
  description?: string;
  accent?: FolderAccent;
}

export interface UseResearchLabOptions {
  activeUid?: string | null;
  documents: WorkspaceDocumentMeta[];
  files: WorkspaceFile[];
  onUpdateDocumentFolder?: (docId: string, folderId: string | null) => unknown;
}

export interface UseResearchLabResult {
  folders: ResearchFolder[];
  foldersWithStats: FolderWithStats[];
  activeFolderId: string | null;
  setActiveFolderId: (id: string | null) => void;
  activeFolderStats: FolderWithStats | null;
  createFolder: (name: string, options?: CreateFolderOptions) => ResearchFolder;
  renameFolder: (id: string, name: string) => void;
  updateFolderAccent: (id: string, accent: FolderAccent) => void;
  deleteFolder: (id: string) => void;
  assignDocumentToFolder: (docId: string, folderId: string) => Promise<void>;
  assignNoteToFolder: (filePath: string, folderId: string) => void;
  assignCodeToFolder: (filePath: string, folderId: string) => void;
  unassignFileFromFolder: (filePath: string, folderId: string) => void;
  getLinkedFolderForFile: (filePath: string) => LinkedLabOrigin | null;
}

// =============================================================================
// Constants & Pure Helpers (exported for deterministic unit testing)
// =============================================================================

export const RESEARCH_LAB_STORAGE_PREFIX = 'cpp_studio_research_folders_v1:';
export const RESEARCH_LAB_ACTIVE_FOLDER_PREFIX = 'cpp_studio_research_active_folder_v1:';
export const DEFAULT_GENERAL_FOLDER_ID = 'lab-general';
export const DEFAULT_ALGORITHMS_FOLDER_ID = 'lab-algorithms';

const VALID_ACCENTS = new Set<FolderAccent>(['slate', 'blue', 'emerald', 'amber', 'rose']);

export function getResearchLabStorageKey(activeUid?: string | null): string {
  const normalizedUid = activeUid?.trim() || 'guest';
  return `${RESEARCH_LAB_STORAGE_PREFIX}${normalizedUid}`;
}

function getActiveFolderStorageKey(activeUid?: string | null): string {
  const normalizedUid = activeUid?.trim() || 'guest';
  return `${RESEARCH_LAB_ACTIVE_FOLDER_PREFIX}${normalizedUid}`;
}

function loadSavedActiveFolderId(activeUid: string | null | undefined, available: ResearchFolder[]): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getActiveFolderStorageKey(activeUid));
    if (raw && available.some((f) => f.id === raw)) return raw;
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function normalizeLabFilePath(rawPath: string): string {
  return (rawPath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .trim();
}

export function isMarkdownWorkspaceFile(file: Pick<WorkspaceFile, 'path' | 'name' | 'language'>): boolean {
  if (file.language === 'markdown') return true;
  const target = file.path || file.name || '';
  return /\.md$/i.test(target);
}

export function createDefaultResearchFolders(now = Date.now()): ResearchFolder[] {
  return [
    {
      id: DEFAULT_GENERAL_FOLDER_ID,
      name: 'General Lab',
      description: 'Lecture PDFs, study notes, and reference material',
      accent: 'slate',
      notePaths: [],
      codePaths: [],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: DEFAULT_ALGORITHMS_FOLDER_ID,
      name: 'C++ & Algorithms',
      description: 'Saved solutions, algorithm notes, and problem specs',
      accent: 'blue',
      notePaths: [],
      codePaths: [],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function sanitizeFolderAccent(value: unknown): FolderAccent {
  if (typeof value === 'string' && VALID_ACCENTS.has(value as FolderAccent)) {
    return value as FolderAccent;
  }
  return 'slate';
}

function sanitizePathList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const normalized = normalizeLabFilePath(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function sanitizeFolderRecord(raw: unknown, fallbackNow: number): ResearchFolder | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
  if (!id || !name) return null;

  const description =
    typeof candidate.description === 'string' && candidate.description.trim()
      ? candidate.description.trim()
      : undefined;

  const createdAt =
    typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
      ? candidate.createdAt
      : fallbackNow;

  const updatedAt =
    typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
      ? candidate.updatedAt
      : createdAt;

  return {
    id,
    name: name.slice(0, 80),
    ...(description ? { description: description.slice(0, 200) } : {}),
    accent: sanitizeFolderAccent(candidate.accent),
    notePaths: sanitizePathList(candidate.notePaths),
    codePaths: sanitizePathList(candidate.codePaths),
    createdAt,
    updatedAt,
  };
}

export function loadResearchFolders(activeUid?: string | null, now = Date.now()): ResearchFolder[] {
  const key = getResearchLabStorageKey(activeUid);
  try {
    if (typeof localStorage === 'undefined') {
      return createDefaultResearchFolders(now);
    }
    const raw = localStorage.getItem(key);
    if (!raw) {
      const defaults = createDefaultResearchFolders(now);
      saveResearchFolders(activeUid, defaults);
      return defaults;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const defaults = createDefaultResearchFolders(now);
      saveResearchFolders(activeUid, defaults);
      return defaults;
    }
    const seenIds = new Set<string>();
    const valid: ResearchFolder[] = [];
    for (const item of parsed) {
      const sanitized = sanitizeFolderRecord(item, now);
      if (!sanitized || seenIds.has(sanitized.id)) continue;
      seenIds.add(sanitized.id);
      valid.push(sanitized);
    }
    if (valid.length === 0) {
      const defaults = createDefaultResearchFolders(now);
      saveResearchFolders(activeUid, defaults);
      return defaults;
    }
    return valid;
  } catch {
    const defaults = createDefaultResearchFolders(now);
    saveResearchFolders(activeUid, defaults);
    return defaults;
  }
}

export function saveResearchFolders(activeUid: string | null | undefined, folders: ResearchFolder[]): void {
  const key = getResearchLabStorageKey(activeUid);
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(folders));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function generateFolderId(name: string, existingIds: Set<string>): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const prefix = slug ? `lab-${slug}` : 'lab-folder';
  if (!existingIds.has(prefix)) return prefix;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${prefix}-${suffix}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `lab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createFolderRecord(
  existing: ResearchFolder[],
  name: string,
  options?: CreateFolderOptions,
  now = Date.now()
): { folder: ResearchFolder; nextFolders: ResearchFolder[] } {
  const trimmedName = (name || '').trim().slice(0, 80) || 'Untitled Folder';
  const existingIds = new Set(existing.map((f) => f.id));
  const id = generateFolderId(trimmedName, existingIds);
  const description = options?.description?.trim().slice(0, 200);
  const folder: ResearchFolder = {
    id,
    name: trimmedName,
    ...(description ? { description } : {}),
    accent: sanitizeFolderAccent(options?.accent),
    notePaths: [],
    codePaths: [],
    createdAt: now,
    updatedAt: now,
  };
  return { folder, nextFolders: [...existing, folder] };
}

export function renameFolderInList(
  folders: ResearchFolder[],
  id: string,
  name: string,
  now = Date.now()
): ResearchFolder[] {
  const trimmed = (name || '').trim().slice(0, 80);
  if (!trimmed) return folders;
  return folders.map((folder) =>
    folder.id === id ? { ...folder, name: trimmed, updatedAt: now } : folder
  );
}

export function updateFolderAccentInList(
  folders: ResearchFolder[],
  id: string,
  accent: FolderAccent,
  now = Date.now()
): ResearchFolder[] {
  const nextAccent = sanitizeFolderAccent(accent);
  return folders.map((folder) =>
    folder.id === id ? { ...folder, accent: nextAccent, updatedAt: now } : folder
  );
}

export function deleteFolderFromList(
  folders: ResearchFolder[],
  id: string,
  documents: WorkspaceDocumentMeta[]
): { nextFolders: ResearchFolder[]; unassignedDocIds: string[] } {
  const target = folders.find((f) => f.id === id);
  if (!target) {
    return { nextFolders: folders, unassignedDocIds: [] };
  }
  const unassignedDocIds = documents
    .filter((doc) => {
      const ref = doc.folder?.trim();
      return ref === target.id || ref === target.name;
    })
    .map((doc) => doc.id);

  return {
    nextFolders: folders.filter((f) => f.id !== id),
    unassignedDocIds,
  };
}

export function assignNotePathToFolder(
  folders: ResearchFolder[],
  filePath: string,
  folderId: string,
  now = Date.now()
): ResearchFolder[] {
  const normalized = normalizeLabFilePath(filePath);
  if (!normalized || !folders.some((f) => f.id === folderId)) return folders;

  return folders.map((folder) => {
    const filteredNotes = folder.notePaths.filter((p) => normalizeLabFilePath(p) !== normalized);
    if (folder.id === folderId) {
      return {
        ...folder,
        notePaths: [...filteredNotes, normalized],
        updatedAt: now,
      };
    }
    if (filteredNotes.length !== folder.notePaths.length) {
      return {
        ...folder,
        notePaths: filteredNotes,
        updatedAt: now,
      };
    }
    return folder;
  });
}

export function assignCodePathToFolder(
  folders: ResearchFolder[],
  filePath: string,
  folderId: string,
  now = Date.now()
): ResearchFolder[] {
  const normalized = normalizeLabFilePath(filePath);
  if (!normalized || !folders.some((f) => f.id === folderId)) return folders;

  return folders.map((folder) => {
    const filteredCode = folder.codePaths.filter((p) => normalizeLabFilePath(p) !== normalized);
    if (folder.id === folderId) {
      return {
        ...folder,
        codePaths: [...filteredCode, normalized],
        updatedAt: now,
      };
    }
    if (filteredCode.length !== folder.codePaths.length) {
      return {
        ...folder,
        codePaths: filteredCode,
        updatedAt: now,
      };
    }
    return folder;
  });
}

export function unassignFilePathFromFolder(
  folders: ResearchFolder[],
  filePath: string,
  folderId: string,
  now = Date.now()
): ResearchFolder[] {
  const normalized = normalizeLabFilePath(filePath);
  if (!normalized) return folders;

  return folders.map((folder) => {
    if (folder.id !== folderId) return folder;
    const nextNotes = folder.notePaths.filter((p) => normalizeLabFilePath(p) !== normalized);
    const nextCode = folder.codePaths.filter((p) => normalizeLabFilePath(p) !== normalized);
    if (nextNotes.length === folder.notePaths.length && nextCode.length === folder.codePaths.length) {
      return folder;
    }
    return {
      ...folder,
      notePaths: nextNotes,
      codePaths: nextCode,
      updatedAt: now,
    };
  });
}

export function findLinkedFolderForFile(
  folders: ResearchFolder[],
  filePath: string
): LinkedLabOrigin | null {
  const normalized = normalizeLabFilePath(filePath);
  if (!normalized) return null;

  for (const folder of folders) {
    const inCode = folder.codePaths.some((p) => normalizeLabFilePath(p) === normalized);
    const inNotes = folder.notePaths.some((p) => normalizeLabFilePath(p) === normalized);
    if (inCode || inNotes) {
      return {
        folderId: folder.id,
        folderName: folder.name,
        filePath: normalized,
      };
    }
  }
  return null;
}

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extractNoteSnippet(content: string): string | undefined {
  const lines = (content || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const cleaned = rawLine
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*[-*+]\s+/, '')
      .replace(/^\s*>\s+/, '')
      .replace(/[`*_~]/g, '')
      .trim();
    if (cleaned) {
      return cleaned.length > 84 ? `${cleaned.slice(0, 81)}...` : cleaned;
    }
  }
  return undefined;
}

function extractCodeSnippet(content: string): string | undefined {
  const lines = (content || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    return trimmed.length > 84 ? `${trimmed.slice(0, 81)}...` : trimmed;
  }
  return undefined;
}

function buildFolderPreviews(
  documents: WorkspaceDocumentMeta[],
  notes: WorkspaceFile[],
  codeFiles: WorkspaceFile[]
): FolderPreviewItem[] {
  interface RankedPreview {
    sortKey: number;
    item: FolderPreviewItem;
  }

  const ranked: RankedPreview[] = [];

  for (const doc of documents) {
    const isPdf = doc.ext.toLowerCase() === '.pdf' || doc.mime === 'application/pdf';
    const extLabel = doc.ext.replace(/^\./, '').toUpperCase() || 'DOC';
    const meta =
      doc.pageCount && doc.pageCount > 0
        ? `${extLabel} · ${doc.pageCount}p`
        : `${extLabel} · ${formatCompactBytes(doc.size)}`;
    ranked.push({
      sortKey: doc.updatedAt || doc.createdAt || 0,
      item: {
        id: `doc:${doc.id}`,
        kind: isPdf ? 'pdf' : 'doc',
        title: doc.name,
        meta,
        snippet:
          doc.pageCount && doc.pageCount > 0
            ? `${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'} · ${formatCompactBytes(doc.size)}`
            : formatCompactBytes(doc.size),
      },
    });
  }

  for (const note of notes) {
    const lineCount = note.content ? note.content.split(/\r?\n/).length : 0;
    ranked.push({
      sortKey: note.updatedAt || 0,
      item: {
        id: `note:${note.id}`,
        kind: 'note',
        title: note.name,
        meta: lineCount > 0 ? `MD · ${lineCount}L` : 'MD',
        snippet: extractNoteSnippet(note.content),
      },
    });
  }

  for (const code of codeFiles) {
    const lineCount = code.content ? code.content.split(/\r?\n/).length : 0;
    const langLabel = code.language === 'cpp' ? 'C++' : code.language.toUpperCase();
    ranked.push({
      sortKey: code.updatedAt || 0,
      item: {
        id: `code:${code.id}`,
        kind: 'code',
        title: code.name,
        meta: lineCount > 0 ? `${langLabel} · ${lineCount}L` : langLabel,
        snippet: extractCodeSnippet(code.content),
      },
    });
  }

  ranked.sort((a, b) => b.sortKey - a.sortKey);
  return ranked.slice(0, 3).map((entry) => entry.item);
}

export function buildFoldersWithStats(
  folders: ResearchFolder[],
  documents: WorkspaceDocumentMeta[],
  files: WorkspaceFile[]
): FolderWithStats[] {
  if (folders.length === 0) return [];

  const fallbackFolder =
    folders.find((f) => f.id === DEFAULT_GENERAL_FOLDER_ID) ?? folders[0];
  const fallbackId = fallbackFolder.id;

  const folderById = new Map<string, ResearchFolder>();
  const folderByName = new Map<string, ResearchFolder>();
  const explicitlyAssignedPaths = new Set<string>();

  for (const folder of folders) {
    folderById.set(folder.id, folder);
    folderByName.set(folder.name, folder);
    for (const p of folder.notePaths) {
      const normalized = normalizeLabFilePath(p);
      if (normalized) explicitlyAssignedPaths.add(normalized);
    }
    for (const p of folder.codePaths) {
      const normalized = normalizeLabFilePath(p);
      if (normalized) explicitlyAssignedPaths.add(normalized);
    }
  }

  // Index workspace files by normalized path for O(1) lookup
  const fileByNormalizedPath = new Map<string, WorkspaceFile>();
  for (const file of files) {
    const normalized = normalizeLabFilePath(file.path || file.name);
    if (normalized && !fileByNormalizedPath.has(normalized)) {
      fileByNormalizedPath.set(normalized, file);
    }
  }

  // Bucket documents into folders; unfiled or orphaned documents surface in fallbackFolder
  const docsByFolderId = new Map<string, WorkspaceDocumentMeta[]>();
  for (const folder of folders) {
    docsByFolderId.set(folder.id, []);
  }
  for (const doc of documents) {
    const folderRef = doc.folder?.trim();
    const matched =
      (folderRef && folderById.get(folderRef)) ||
      (folderRef && folderByName.get(folderRef)) ||
      fallbackFolder;
    docsByFolderId.get(matched.id)?.push(doc);
  }

  // Unassigned markdown files auto-surface in fallbackFolder
  const unfiledMarkdownFiles = files.filter((file) => {
    if (!isMarkdownWorkspaceFile(file)) return false;
    const normalized = normalizeLabFilePath(file.path || file.name);
    return normalized.length > 0 && !explicitlyAssignedPaths.has(normalized);
  });

  return folders.map((folder) => {
    const folderDocs = docsByFolderId.get(folder.id) ?? [];

    const noteSet = new Set<string>();
    const folderNotes: WorkspaceFile[] = [];
    for (const rawPath of folder.notePaths) {
      const normalized = normalizeLabFilePath(rawPath);
      const file = fileByNormalizedPath.get(normalized);
      if (file && !noteSet.has(file.id)) {
        noteSet.add(file.id);
        folderNotes.push(file);
      }
    }
    if (folder.id === fallbackId) {
      for (const unfiledNote of unfiledMarkdownFiles) {
        if (!noteSet.has(unfiledNote.id)) {
          noteSet.add(unfiledNote.id);
          folderNotes.push(unfiledNote);
        }
      }
    }

    const codeSet = new Set<string>();
    const folderCodeFiles: WorkspaceFile[] = [];
    for (const rawPath of folder.codePaths) {
      const normalized = normalizeLabFilePath(rawPath);
      const file = fileByNormalizedPath.get(normalized);
      if (file && !codeSet.has(file.id)) {
        codeSet.add(file.id);
        folderCodeFiles.push(file);
      }
    }

    const totalCount = folderDocs.length + folderNotes.length + folderCodeFiles.length;
    const previews = buildFolderPreviews(folderDocs, folderNotes, folderCodeFiles);

    return {
      folder,
      documents: folderDocs,
      notes: folderNotes,
      codeFiles: folderCodeFiles,
      totalCount,
      previews,
    };
  });
}

// =============================================================================
// React Hook: useResearchLab
// =============================================================================

export function useResearchLab({
  activeUid,
  documents,
  files,
  onUpdateDocumentFolder,
}: UseResearchLabOptions): UseResearchLabResult {
  const [folders, setFolders] = useState<ResearchFolder[]>(() =>
    loadResearchFolders(activeUid)
  );
  const [activeFolderId, setActiveFolderId] = useState<string | null>(() =>
    loadSavedActiveFolderId(activeUid, loadResearchFolders(activeUid))
  );

  const activeUidRef = useRef<string | null | undefined>(activeUid);
  const documentsRef = useRef<WorkspaceDocumentMeta[]>(documents);
  documentsRef.current = documents;

  const foldersRef = useRef<ResearchFolder[]>(folders);
  foldersRef.current = folders;

  const onUpdateDocumentFolderRef = useRef(onUpdateDocumentFolder);
  onUpdateDocumentFolderRef.current = onUpdateDocumentFolder;

  // Persist active Research Lab folder (null = Home screen) per user across reloads
  useEffect(() => {
    try {
      if (typeof localStorage === 'undefined') return;
      const key = getActiveFolderStorageKey(activeUid);
      if (activeFolderId) {
        localStorage.setItem(key, activeFolderId);
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage write errors
    }
  }, [activeFolderId, activeUid]);

  // Reload per-UID folder catalog when activeUid changes without leaking prior UID state
  useEffect(() => {
    const prevKey = getResearchLabStorageKey(activeUidRef.current);
    const nextKey = getResearchLabStorageKey(activeUid);
    activeUidRef.current = activeUid;
    if (prevKey === nextKey) return;

    const reloaded = loadResearchFolders(activeUid);
    foldersRef.current = reloaded;
    setFolders(reloaded);
    setActiveFolderId(loadSavedActiveFolderId(activeUid, reloaded));
  }, [activeUid]);

  const commitFolders = useCallback((next: ResearchFolder[]) => {
    foldersRef.current = next;
    setFolders(next);
    saveResearchFolders(activeUidRef.current, next);
  }, []);

  const createFolder = useCallback(
    (name: string, options?: CreateFolderOptions): ResearchFolder => {
      const { folder, nextFolders } = createFolderRecord(foldersRef.current, name, options);
      commitFolders(nextFolders);
      return folder;
    },
    [commitFolders]
  );

  const renameFolder = useCallback(
    (id: string, name: string): void => {
      const next = renameFolderInList(foldersRef.current, id, name);
      if (next !== foldersRef.current) {
        commitFolders(next);
      }
    },
    [commitFolders]
  );

  const updateFolderAccent = useCallback(
    (id: string, accent: FolderAccent): void => {
      const next = updateFolderAccentInList(foldersRef.current, id, accent);
      if (next !== foldersRef.current) {
        commitFolders(next);
      }
    },
    [commitFolders]
  );

  const deleteFolder = useCallback(
    (id: string): void => {
      const { nextFolders, unassignedDocIds } = deleteFolderFromList(
        foldersRef.current,
        id,
        documentsRef.current
      );
      if (nextFolders === foldersRef.current) return;

      commitFolders(nextFolders);
      setActiveFolderId((curr) => (curr === id ? null : curr));

      // Safely unassign documents instead of deleting underlying vault files
      const updater = onUpdateDocumentFolderRef.current;
      if (updater && unassignedDocIds.length > 0) {
        for (const docId of unassignedDocIds) {
          void Promise.resolve(updater(docId, null)).catch(() => {
            // Non-fatal: unreferenced folder IDs still auto-surface in General Lab
          });
        }
      }
    },
    [commitFolders]
  );

  const assignDocumentToFolder = useCallback(
    async (docId: string, folderId: string): Promise<void> => {
      const updater = onUpdateDocumentFolderRef.current;
      if (updater) {
        await updater(docId, folderId);
      }
      const now = Date.now();
      const next = foldersRef.current.map((folder) =>
        folder.id === folderId ? { ...folder, updatedAt: now } : folder
      );
      commitFolders(next);
    },
    [commitFolders]
  );

  const assignNoteToFolder = useCallback(
    (filePath: string, folderId: string): void => {
      const next = assignNotePathToFolder(foldersRef.current, filePath, folderId);
      if (next !== foldersRef.current) {
        commitFolders(next);
      }
    },
    [commitFolders]
  );

  const assignCodeToFolder = useCallback(
    (filePath: string, folderId: string): void => {
      const next = assignCodePathToFolder(foldersRef.current, filePath, folderId);
      if (next !== foldersRef.current) {
        commitFolders(next);
      }
    },
    [commitFolders]
  );

  const unassignFileFromFolder = useCallback(
    (filePath: string, folderId: string): void => {
      const next = unassignFilePathFromFolder(foldersRef.current, filePath, folderId);
      if (next !== foldersRef.current) {
        commitFolders(next);
      }
    },
    [commitFolders]
  );

  const getLinkedFolderForFile = useCallback(
    (filePath: string): LinkedLabOrigin | null =>
      findLinkedFolderForFile(folders, filePath),
    [folders]
  );

  const foldersWithStats = useMemo(
    () => buildFoldersWithStats(folders, documents, files),
    [folders, documents, files]
  );

  const activeFolderStats = useMemo(
    () =>
      activeFolderId
        ? (foldersWithStats.find((entry) => entry.folder.id === activeFolderId) ?? null)
        : null,
    [activeFolderId, foldersWithStats]
  );

  return {
    folders,
    foldersWithStats,
    activeFolderId,
    setActiveFolderId,
    activeFolderStats,
    createFolder,
    renameFolder,
    updateFolderAccent,
    deleteFolder,
    assignDocumentToFolder,
    assignNoteToFolder,
    assignCodeToFolder,
    unassignFileFromFolder,
    getLinkedFolderForFile,
  };
}
