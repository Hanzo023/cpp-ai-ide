import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SUPPORTED_LANGUAGES,
  detectLanguageFromFilename,
  getLanguageDefinition,
} from '@shared/languages';
import type { StorageMode, SupportedLanguageId, WorkspaceFile, WorkspaceFileInput } from '@shared/types';
import * as apiClient from '@/services/apiClient';
import * as idbStore from '@/storage/idbStore';
import type { UseWorkspaceResult } from '@/types/workbench';

const STORAGE_MODE_KEY = 'cpp_studio_storage_mode';
const STORAGE_MODE_PINNED_KEY = 'cpp_studio_storage_mode_pinned';
const OPEN_TABS_KEY = 'cpp_studio_open_tabs';
const ACTIVE_FILE_KEY = 'cpp_studio_active_file';
export const DIRTY_DRAFTS_STORAGE_KEY = 'cpp_studio_dirty_drafts_v1';
export const LANGUAGE_OVERRIDES_STORAGE_KEY = 'cpp_studio_language_overrides_v1';
export const STORAGE_MODE_CHANGED_EVENT = 'cpp-ide:storage-mode-changed';

const VALID_LANGUAGE_IDS = new Set<string>(SUPPORTED_LANGUAGES.map((l) => l.id));

const DISK_AUTOSAVE_DEBOUNCE_MS = 400;
const IDB_AUTOSAVE_DEBOUNCE_MS = 300;

export interface DirtyDraftEntry {
  path: string;
  content: string;
  updatedAt: number;
  mode: StorageMode;
}

function readStoredList(key: string): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function readStoredString(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function draftKey(mode: StorageMode, filePath: string): string {
  return `${mode}:${filePath}`;
}

function normalizeOverridePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function readLanguageOverrides(): Record<string, SupportedLanguageId> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LANGUAGE_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, SupportedLanguageId> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && VALID_LANGUAGE_IDS.has(v)) {
        const normKey = normalizeOverridePath(k);
        if (normKey) result[normKey] = v as SupportedLanguageId;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeLanguageOverrides(map: Record<string, SupportedLanguageId>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(LANGUAGE_OVERRIDES_STORAGE_KEY);
    } else {
      localStorage.setItem(LANGUAGE_OVERRIDES_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or restricted-environment errors
  }
}

export function saveLanguageOverrideSync(filePath: string, language: SupportedLanguageId): void {
  const key = normalizeOverridePath(filePath);
  if (!key) return;
  const all = readLanguageOverrides();
  all[key] = language;
  writeLanguageOverrides(all);
}

export function clearLanguageOverrideSync(filePath: string): void {
  const key = normalizeOverridePath(filePath);
  if (!key) return;
  const all = readLanguageOverrides();
  if (key in all) {
    delete all[key];
    writeLanguageOverrides(all);
  }
}

export function readAllDirtyDrafts(): Record<string, DirtyDraftEntry> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(DIRTY_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, DirtyDraftEntry>;
  } catch {
    return {};
  }
}

function writeAllDirtyDrafts(map: Record<string, DirtyDraftEntry>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(DIRTY_DRAFTS_STORAGE_KEY);
    } else {
      localStorage.setItem(DIRTY_DRAFTS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or restricted-environment errors
  }
}

export function saveDirtyDraftSync(
  mode: StorageMode,
  filePath: string,
  content: string,
  updatedAt = Date.now()
): void {
  if (!filePath) return;
  const all = readAllDirtyDrafts();
  all[draftKey(mode, filePath)] = { path: filePath, content, updatedAt, mode };
  writeAllDirtyDrafts(all);
}

export function clearDirtyDraftSync(mode: StorageMode, filePath: string): void {
  if (!filePath) return;
  const all = readAllDirtyDrafts();
  const key = draftKey(mode, filePath);
  if (key in all) {
    delete all[key];
    writeAllDirtyDrafts(all);
  }
}

export function clearAllDirtyDraftsSync(): void {
  writeAllDirtyDrafts({});
}

export function getDirtyDraftsForMode(mode: StorageMode): Map<string, DirtyDraftEntry> {
  const all = readAllDirtyDrafts();
  const result = new Map<string, DirtyDraftEntry>();
  for (const entry of Object.values(all)) {
    if (entry && entry.mode === mode && typeof entry.path === 'string' && typeof entry.content === 'string') {
      result.set(entry.path, entry);
    }
  }
  return result;
}

// =============================================================================
// Framework-Agnostic Workspace Persistence & Auto-Save Controller
// =============================================================================

export interface WorkspacePersistenceAdapters {
  writeDiskFile: (
    path: string,
    content: string,
    options?: { keepalive?: boolean }
  ) => Promise<WorkspaceFile>;
  saveIdbFile: (file: WorkspaceFile) => Promise<void>;
  onFilesChanged: (files: WorkspaceFile[]) => void;
}

export interface SaveFileOptions {
  keepalive?: boolean;
}

export class WorkspacePersistenceController {
  private files: WorkspaceFile[] = [];
  private mode: StorageMode;
  private diskAvailable: boolean;
  private readonly adapters: WorkspacePersistenceAdapters;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    initialMode: StorageMode,
    diskAvailable: boolean,
    adapters: WorkspacePersistenceAdapters
  ) {
    this.mode = initialMode;
    this.diskAvailable = diskAvailable;
    this.adapters = adapters;
  }

  getFiles(): WorkspaceFile[] {
    return this.files;
  }

  setFiles(nextFiles: WorkspaceFile[]): void {
    this.files = nextFiles;
  }

  setEnvironment(mode: StorageMode, diskAvailable: boolean): void {
    this.mode = mode;
    this.diskAvailable = diskAvailable;
  }

  hasDirtyFiles(): boolean {
    return this.files.some((f) => f.isDirty);
  }

  cancelTimer(id: string): void {
    const existing = this.timers.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.timers.delete(id);
    }
  }

  cancelAllTimers(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  updateContent(id: string, content: string): WorkspaceFile[] {
    const now = Date.now();
    let updatedTarget: WorkspaceFile | null = null;

    this.files = this.files.map((f) => {
      if (f.id !== id) return f;
      updatedTarget = { ...f, content, isDirty: true, updatedAt: now };
      return updatedTarget;
    });

    this.adapters.onFilesChanged(this.files);

    if (updatedTarget) {
      const target: WorkspaceFile = updatedTarget;
      saveDirtyDraftSync(this.mode, target.path, content, now);
      this.scheduleAutoSave(target.id);
    }

    return this.files;
  }

  scheduleAutoSave(id: string): void {
    this.cancelTimer(id);
    const delayMs =
      this.mode === 'disk' ? DISK_AUTOSAVE_DEBOUNCE_MS : IDB_AUTOSAVE_DEBOUNCE_MS;
    const timer = setTimeout(() => {
      this.timers.delete(id);
      void this.saveFile(id).catch(() => {
        // Keep isDirty: true and localStorage draft intact on transient failures
      });
    }, delayMs);
    this.timers.set(id, timer);
  }

  async saveFile(id: string, options?: SaveFileOptions): Promise<void> {
    this.cancelTimer(id);
    const target = this.files.find((f) => f.id === id);
    if (!target) return;

    const contentToSave = target.content;
    const saveMode = this.mode;
    const targetPath = target.path;

    if (saveMode === 'disk' && this.diskAvailable) {
      const saved = await this.adapters.writeDiskFile(targetPath, contentToSave, options);

      const latest = this.files.find((f) => f.id === id);
      if (!latest) return;

      // Stale-save protection: only clear isDirty & draft if no newer edits arrived mid-request
      if (latest.content === contentToSave) {
        clearDirtyDraftSync('disk', targetPath);
        this.files = this.files.map((f) =>
          f.id === id
            ? {
                ...f,
                ...saved,
                content: contentToSave,
                language: f.language || saved.language,
                isDirty: false,
              }
            : f
        );
        this.adapters.onFilesChanged(this.files);
      } else {
        // Newer edits exist; keep dirty and ensure a fresh save runs
        this.scheduleAutoSave(id);
      }
      return;
    }

    if (saveMode === 'indexeddb') {
      const cleanSnapshot: WorkspaceFile = {
        ...target,
        isDirty: false,
        updatedAt: Date.now(),
      };
      await this.adapters.saveIdbFile(cleanSnapshot);

      const latest = this.files.find((f) => f.id === id);
      if (!latest) return;

      if (latest.content === contentToSave) {
        clearDirtyDraftSync('indexeddb', targetPath);
        this.files = this.files.map((f) => (f.id === id ? cleanSnapshot : f));
        this.adapters.onFilesChanged(this.files);
      } else {
        this.scheduleAutoSave(id);
      }
    }
  }

  persistAllDirtyDraftsSync(): void {
    for (const file of this.files) {
      if (file.isDirty) {
        saveDirtyDraftSync(this.mode, file.path, file.content, file.updatedAt);
      }
    }
  }

  async flushAllDirty(options?: SaveFileOptions): Promise<void> {
    this.cancelAllTimers();
    this.persistAllDirtyDraftsSync();
    const dirty = this.files.filter((f) => f.isDirty);
    if (dirty.length === 0) return;
    await Promise.allSettled(dirty.map((f) => this.saveFile(f.id, options)));
  }

  /**
   * Merges recovered `localStorage` dirty drafts (and any in-memory dirty files)
   * onto freshly loaded files from disk/IndexedDB, returning the merged files and
   * the list of file IDs that should be flushed immediately.
   */
  mergeLoadedFilesWithDrafts(
    loadedFiles: WorkspaceFile[],
    mode: StorageMode
  ): { merged: WorkspaceFile[]; idsToFlush: string[] } {
    const drafts = getDirtyDraftsForMode(mode);
    const inMemoryDirty = new Map(
      this.files.filter((f) => f.isDirty).map((f) => [f.path, f])
    );
    const idsToFlush: string[] = [];

    const merged = loadedFiles.map((file) => {
      const mem = inMemoryDirty.get(file.path);
      if (mem && mem.content !== file.content) {
        saveDirtyDraftSync(mode, file.path, mem.content, mem.updatedAt);
        idsToFlush.push(file.id);
        return {
          ...file,
          content: mem.content,
          updatedAt: mem.updatedAt,
          isDirty: true,
        };
      }

      const draft = drafts.get(file.path);
      if (!draft) {
        return file;
      }

      if (draft.content === file.content) {
        clearDirtyDraftSync(mode, file.path);
        return { ...file, isDirty: false };
      }

      idsToFlush.push(file.id);
      return {
        ...file,
        content: draft.content,
        updatedAt: draft.updatedAt,
        isDirty: true,
      };
    });

    return { merged, idsToFlush };
  }

  handleVisibilityHidden(): void {
    this.persistAllDirtyDraftsSync();
    void this.flushAllDirty({ keepalive: true });
  }

  handlePageHide(): void {
    this.persistAllDirtyDraftsSync();
    void this.flushAllDirty({ keepalive: true });
  }

  handleBeforeUnload(event?: { preventDefault: () => void; returnValue?: unknown }): boolean {
    this.persistAllDirtyDraftsSync();
    const dirty = this.hasDirtyFiles();
    if (dirty) {
      void this.flushAllDirty({ keepalive: true });
      if (event) {
        event.preventDefault();
        event.returnValue = '';
      }
      return true;
    }
    return false;
  }

  dispose(): void {
    this.cancelAllTimers();
  }
}

// =============================================================================
// React Hook
// =============================================================================

function buildDefaultSandboxFiles(): WorkspaceFile[] {
  const now = Date.now();
  return [
    {
      id: 'sandbox:main.cpp',
      name: 'main.cpp',
      path: 'main.cpp',
      content: '',
      language: 'cpp',
      isDirty: false,
      updatedAt: now,
    },
    {
      id: 'sandbox:algorithm.pseudo',
      name: 'algorithm.pseudo',
      path: 'algorithm.pseudo',
      content: '',
      language: 'pseudocode',
      isDirty: false,
      updatedAt: now,
    },
  ];
}

const appliedSyncedFilesByInput = new WeakMap<WorkspaceFile[], WorkspaceFile[]>();

export function getAppliedSyncedFilesFor(input: WorkspaceFile[]): WorkspaceFile[] | undefined {
  return appliedSyncedFilesByInput.get(input);
}

export function normalizeSyncedWorkspaceFiles(
  incomingFiles: WorkspaceFile[]
): WorkspaceFile[] {
  return incomingFiles
    .map((f) => {
      const cleanPath = (f.path || f.name).trim().replace(/^[/\\]+/, '');
      const cleanName = f.name.trim() || cleanPath.split('/').pop() || 'untitled.cpp';
      const resolvedPath = cleanPath || cleanName;
      return {
        ...f,
        name: cleanName,
        path: resolvedPath,
        language: f.language || detectLanguageFromFilename(cleanName),
        isDirty: false,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface ApplySyncedFilesAdapters {
  writeDiskFile: (path: string, content: string) => Promise<WorkspaceFile>;
  clearSandboxFiles: () => Promise<void>;
  saveSandboxFilesBulk: (files: WorkspaceFile[]) => Promise<void>;
  clearDirtyDraft: (mode: StorageMode, path: string) => void;
  saveLanguageOverride: (path: string, language: SupportedLanguageId) => void;
  clearLanguageOverride: (path: string) => void;
}

/**
 * Applies synced remote files strictly within the active storage mode:
 * - In `disk` mode (with disk available): persists incoming files to disk,
 *   never touches IndexedDB or IndexedDB drafts, and preserves untouched local
 *   disk files instead of deleting them automatically.
 * - In `indexeddb` mode: replaces IndexedDB sandbox files and clears only
 *   IndexedDB drafts without touching disk drafts.
 * Returns the exact post-normalized / post-persisted file list so callers
 * can compute an echo-free sync signature.
 */
export async function applySyncedFilesForMode(
  incomingFiles: WorkspaceFile[],
  prevFiles: WorkspaceFile[],
  storageMode: StorageMode,
  diskAvailable: boolean,
  adapters: ApplySyncedFilesAdapters
): Promise<WorkspaceFile[]> {
  const normalized = normalizeSyncedWorkspaceFiles(incomingFiles);
  const useDisk = storageMode === 'disk' && diskAvailable;

  if (useDisk) {
    const persisted: WorkspaceFile[] = [];
    for (const file of normalized) {
      const remote = await adapters.writeDiskFile(file.path, file.content);
      const remotePath = (remote.path || file.path).trim().replace(/^[/\\]+/, '') || file.path;
      const defaultLang = detectLanguageFromFilename(remotePath);
      if (file.language !== defaultLang) {
        adapters.saveLanguageOverride(remotePath, file.language);
      } else {
        adapters.clearLanguageOverride(remotePath);
      }
      adapters.clearDirtyDraft('disk', file.path);
      adapters.clearDirtyDraft('disk', remotePath);
      persisted.push({
        ...remote,
        path: remotePath,
        name: remote.name || file.name,
        language: file.language,
        isDirty: false,
      });
    }

    // Merge into existing disk files so untouched local disk files stay visible
    // and are never silently deleted or hidden from the workspace.
    const mergedByPath = new Map<string, WorkspaceFile>();
    for (const existing of prevFiles) {
      mergedByPath.set(normalizeOverridePath(existing.path || existing.name).toLowerCase(), existing);
    }
    for (const written of persisted) {
      mergedByPath.set(normalizeOverridePath(written.path || written.name).toLowerCase(), written);
    }
    return Array.from(mergedByPath.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  await adapters.clearSandboxFiles();
  if (normalized.length > 0) {
    await adapters.saveSandboxFilesBulk(normalized);
  }
  for (const file of normalized) {
    adapters.clearDirtyDraft('indexeddb', file.path);
  }
  for (const old of prevFiles) {
    adapters.clearDirtyDraft('indexeddb', old.path);
  }
  return normalized;
}

export function useWorkspace(
  diskAvailable: boolean,
  capabilitiesResolved = true,
  scopeUid: string | null = null,
  workspaceEnabled = true
): UseWorkspaceResult {
  const userPinnedRef = useRef<boolean>(readStoredString(STORAGE_MODE_PINNED_KEY) === 'true');
  const prevScopeUidRef = useRef<string | null | undefined>(undefined);

  const [storageMode, setStorageModeState] = useState<StorageMode>(() => {
    const saved = readStoredString(STORAGE_MODE_KEY);
    if (saved === 'indexeddb' || saved === 'disk') {
      if (saved === 'disk' && capabilitiesResolved && !diskAvailable) return 'indexeddb';
      return saved;
    }
    return diskAvailable ? 'disk' : 'indexeddb';
  });

  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [openTabIds, setOpenTabIds] = useState<string[]>(() => readStoredList(OPEN_TABS_KEY));
  const [activeFileId, setActiveFileId] = useState<string | null>(() =>
    readStoredString(ACTIVE_FILE_KEY)
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const openTabIdsRef = useRef<string[]>(openTabIds);
  openTabIdsRef.current = openTabIds;
  const activeFileIdRef = useRef<string | null>(activeFileId);
  activeFileIdRef.current = activeFileId;
  const refreshSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const controllerRef = useRef<WorkspacePersistenceController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new WorkspacePersistenceController(storageMode, diskAvailable, {
      writeDiskFile: (path, content, options) =>
        apiClient.writeWorkspaceFile(path, content, options),
      saveIdbFile: (file) => idbStore.saveSandboxFile(file),
      onFilesChanged: (nextFiles) => setFiles(nextFiles),
    });
  }
  controllerRef.current.setEnvironment(storageMode, diskAvailable);

  // Sync storage scope and reset in-memory workspace state on user change / sign-out
  useEffect(() => {
    idbStore.setStorageScopeUid(scopeUid);
    const prevScope = prevScopeUidRef.current;
    prevScopeUidRef.current = scopeUid;
    if (prevScope !== undefined && prevScope !== scopeUid) {
      refreshSeqRef.current += 1;
      const ctrl = controllerRef.current!;
      ctrl.cancelAllTimers();
      ctrl.setFiles([]);
      setFiles([]);
      setOpenTabIds([]);
      setActiveFileId(null);
      clearAllDirtyDraftsSync();
    }
  }, [scopeUid]);

  // Sync storage mode cleanly once capabilities probe completes
  useEffect(() => {
    if (!capabilitiesResolved) return;
    if (!diskAvailable && storageMode === 'disk') {
      setStorageModeState('indexeddb');
    } else if (diskAvailable && !userPinnedRef.current && storageMode !== 'disk') {
      setStorageModeState('disk');
    }
  }, [capabilitiesResolved, diskAvailable, storageMode]);

  useEffect(() => {
    if (!capabilitiesResolved) return;
    try {
      localStorage.setItem(STORAGE_MODE_KEY, storageMode);
    } catch {
      // Ignore
    }
  }, [capabilitiesResolved, storageMode]);

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(openTabIds));
    } catch {
      // Ignore
    }
  }, [openTabIds]);

  useEffect(() => {
    try {
      if (activeFileId) {
        localStorage.setItem(ACTIVE_FILE_KEY, activeFileId);
      } else {
        localStorage.removeItem(ACTIVE_FILE_KEY);
      }
    } catch {
      // Ignore
    }
  }, [activeFileId]);

  const reconcileTabsAndActive = useCallback((loadedFiles: WorkspaceFile[]) => {
    const validIds = new Set(loadedFiles.map((f) => f.id));

    setOpenTabIds((prevTabs) => {
      const kept = prevTabs.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      if (loadedFiles.length > 0) {
        const preferred =
          loadedFiles.find((f) => f.name === '1.cpp' || f.name === 'main.cpp') ?? loadedFiles[0];
        return [preferred.id];
      }
      return [];
    });

    setActiveFileId((prevActive) => {
      if (prevActive && validIds.has(prevActive)) return prevActive;
      const preferred =
        loadedFiles.find((f) => f.name === '1.cpp' || f.name === 'main.cpp') ?? loadedFiles[0];
      return preferred ? preferred.id : null;
    });
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const ctrl = controllerRef.current!;
    if (!workspaceEnabled) {
      ctrl.cancelAllTimers();
      ctrl.setFiles([]);
      setFiles([]);
      setIsLoading(false);
      return;
    }
    idbStore.setStorageScopeUid(scopeUid);
    setIsLoading(true);
    try {
      if (storageMode === 'disk' && diskAvailable) {
        const serverFiles = await apiClient.listWorkspaceFiles();
        if (!mountedRef.current || seq !== refreshSeqRef.current) return;

        const overrides = readLanguageOverrides();
        const normalized: WorkspaceFile[] = serverFiles.map((f) => {
          const inferred = f.language || detectLanguageFromFilename(f.name);
          const override = overrides[normalizeOverridePath(f.path || f.name)];
          return {
            ...f,
            language: override ?? inferred,
            isDirty: false,
          };
        });
        const { merged, idsToFlush } = ctrl.mergeLoadedFilesWithDrafts(normalized, 'disk');
        ctrl.setFiles(merged);
        setFiles(merged);
        reconcileTabsAndActive(merged);

        for (const id of idsToFlush) {
          void ctrl.saveFile(id).catch(() => {
            // Keep draft for next retry if disk save fails
          });
        }
      } else {
        let sandboxFiles = await idbStore.getAllSandboxFiles();
        if (!mountedRef.current || seq !== refreshSeqRef.current) return;

        if (sandboxFiles.length === 0) {
          try {
            const remoteTemplates = await apiClient.listWorkspaceFiles();
            if (!mountedRef.current || seq !== refreshSeqRef.current) return;
            if (remoteTemplates.length > 0) {
              sandboxFiles = remoteTemplates.map((f) => ({
                ...f,
                id: `sandbox:${f.path || f.name}`,
                isDirty: false,
                isReadOnly: false,
              }));
            }
          } catch {
            // Offline / browser-only mode: seed built-in templates
          }
          if (sandboxFiles.length === 0) {
            sandboxFiles = buildDefaultSandboxFiles();
          }
          await idbStore.saveSandboxFilesBulk(sandboxFiles);
        }

        const { merged, idsToFlush } = ctrl.mergeLoadedFilesWithDrafts(
          sandboxFiles,
          'indexeddb'
        );
        ctrl.setFiles(merged);
        setFiles(merged);
        reconcileTabsAndActive(merged);

        for (const id of idsToFlush) {
          void ctrl.saveFile(id).catch(() => {
            // Ignore transient IDB failure
          });
        }
      }
    } finally {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [diskAvailable, reconcileTabsAndActive, scopeUid, storageMode, workspaceEnabled]);

  useEffect(() => {
    if (!capabilitiesResolved || !workspaceEnabled) return;
    if (diskAvailable && !userPinnedRef.current && storageMode !== 'disk') {
      // Wait for the mode sync effect above to flip storageMode to 'disk' before loading
      return;
    }
    void refreshWorkspace();
  }, [capabilitiesResolved, diskAvailable, refreshWorkspace, scopeUid, storageMode, workspaceEnabled]);

  // Flush & guard on visibilitychange, pagehide, and beforeunload
  useEffect(() => {
    mountedRef.current = true;
    const ctrl = controllerRef.current!;

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        ctrl.handleVisibilityHidden();
      }
    };
    const onPageHide = () => {
      ctrl.handlePageHide();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      ctrl.handleBeforeUnload(e);
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('beforeunload', onBeforeUnload);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('beforeunload', onBeforeUnload);
      }
      ctrl.dispose();
      mountedRef.current = false;
    };
  }, []);

  const prevStorageModeRef = useRef<StorageMode>(storageMode);
  useEffect(() => {
    if (prevStorageModeRef.current === storageMode) return;
    prevStorageModeRef.current = storageMode;
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(
          new CustomEvent(STORAGE_MODE_CHANGED_EVENT, { detail: { mode: storageMode } })
        );
      } catch {
        // Ignore in restricted environments
      }
    }
  }, [storageMode]);

  const setStorageMode = useCallback(
    (mode: StorageMode) => {
      if (mode === 'disk' && !diskAvailable) return;
      userPinnedRef.current = true;
      try {
        localStorage.setItem(STORAGE_MODE_PINNED_KEY, 'true');
      } catch {
        // Ignore
      }
      if (mode !== prevStorageModeRef.current) {
        prevStorageModeRef.current = mode;
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try {
            window.dispatchEvent(
              new CustomEvent(STORAGE_MODE_CHANGED_EVENT, { detail: { mode } })
            );
          } catch {
            // Ignore in restricted environments
          }
        }
      }
      setStorageModeState(mode);
    },
    [diskAvailable]
  );

  const selectFile = useCallback((id: string) => {
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveFileId(id);
  }, []);

  const closeTab = useCallback((id: string) => {
    const prev = openTabIdsRef.current;
    const idx = prev.indexOf(id);
    if (idx === -1) return;
    const next = prev.filter((t) => t !== id);
    setOpenTabIds(next);
    if (activeFileIdRef.current === id) {
      setActiveFileId(next.length === 0 ? null : next[Math.min(idx, next.length - 1)]);
    }
  }, []);

  const createFile = useCallback(
    async (
      name: string,
      content?: string,
      language?: SupportedLanguageId
    ): Promise<WorkspaceFile> => {
      const cleanName = name.trim().replace(/^[/\\]+/, '');
      if (!cleanName) {
        throw new Error('File name cannot be empty.');
      }
      const resolvedLang = language ?? detectLanguageFromFilename(cleanName);
      const initialContent = content ?? '';

      let created: WorkspaceFile;
      if (storageMode === 'disk' && diskAvailable) {
        const remote = await apiClient.createWorkspaceFile(cleanName, initialContent);
        const resolvedRemoteLang = language ?? remote.language ?? resolvedLang;
        if (language && language !== detectLanguageFromFilename(cleanName)) {
          saveLanguageOverrideSync(remote.path || cleanName, language);
        } else {
          clearLanguageOverrideSync(remote.path || cleanName);
        }
        created = {
          ...remote,
          language: resolvedRemoteLang,
          isDirty: false,
        };
      } else {
        created = {
          id: `sandbox:${cleanName}`,
          name: cleanName.split('/').pop() || cleanName,
          path: cleanName,
          content: initialContent,
          language: resolvedLang,
          isDirty: false,
          updatedAt: Date.now(),
        };
        await idbStore.saveSandboxFile(created);
      }

      const ctrl = controllerRef.current!;
      const withoutDup = ctrl
        .getFiles()
        .filter((f) => f.id !== created.id && f.path !== created.path);
      const nextFiles = [...withoutDup, created].sort((a, b) => a.name.localeCompare(b.name));
      ctrl.setFiles(nextFiles);
      setFiles(nextFiles);
      setOpenTabIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setActiveFileId(created.id);
      return created;
    },
    [diskAvailable, storageMode]
  );

  const renameFile = useCallback(
    async (id: string, newName: string) => {
      const ctrl = controllerRef.current!;
      const existing = ctrl.getFiles().find((f) => f.id === id);
      if (!existing) return;
      const cleanNewName = newName.trim().replace(/^[/\\]+/, '');
      if (!cleanNewName || cleanNewName === existing.path) return;

      ctrl.cancelTimer(id);

      const nextLanguage = detectLanguageFromFilename(cleanNewName);
      let updated: WorkspaceFile;

      try {
        if (storageMode === 'disk' && diskAvailable) {
          const remote = await apiClient.renameWorkspaceFile(existing.path, cleanNewName);
          updated = {
            ...remote,
            content: existing.isDirty ? existing.content : remote.content,
            language: nextLanguage,
            isDirty: existing.isDirty,
          };
        } else {
          updated = {
            ...existing,
            id: `sandbox:${cleanNewName}`,
            name: cleanNewName.split('/').pop() || cleanNewName,
            path: cleanNewName,
            language: nextLanguage,
            updatedAt: Date.now(),
          };
          await idbStore.deleteSandboxFile(existing.id);
          await idbStore.saveSandboxFile(updated);
        }
      } catch (err) {
        if (existing.isDirty) {
          ctrl.scheduleAutoSave(id);
        }
        throw err;
      }

      clearDirtyDraftSync(storageMode, existing.path);
      if (storageMode === 'disk' && diskAvailable) {
        clearLanguageOverrideSync(existing.path);
        clearLanguageOverrideSync(updated.path);
      }
      if (updated.isDirty) {
        saveDirtyDraftSync(storageMode, updated.path, updated.content, updated.updatedAt);
      }

      const nextFiles = ctrl
        .getFiles()
        .map((f) => (f.id === id ? updated : f))
        .sort((a, b) => a.name.localeCompare(b.name));
      ctrl.setFiles(nextFiles);
      setFiles(nextFiles);
      setOpenTabIds((prev) => prev.map((tid) => (tid === id ? updated.id : tid)));
      setActiveFileId((curr) => (curr === id ? updated.id : curr));
    },
    [diskAvailable, storageMode]
  );

  const deleteFile = useCallback(
    async (id: string) => {
      const ctrl = controllerRef.current!;
      const existing = ctrl.getFiles().find((f) => f.id === id);
      if (!existing) return;

      ctrl.cancelTimer(id);

      try {
        if (storageMode === 'disk' && diskAvailable) {
          await apiClient.deleteWorkspaceFile(existing.path);
        } else {
          await idbStore.deleteSandboxFile(existing.id);
        }
      } catch (err) {
        if (existing.isDirty) {
          ctrl.scheduleAutoSave(id);
        }
        throw err;
      }

      clearDirtyDraftSync(storageMode, existing.path);
      if (storageMode === 'disk' && diskAvailable) {
        clearLanguageOverrideSync(existing.path);
      }

      const nextFiles = ctrl.getFiles().filter((f) => f.id !== id);
      ctrl.setFiles(nextFiles);
      setFiles(nextFiles);
      closeTab(id);
    },
    [closeTab, diskAvailable, storageMode]
  );

  const updateFileContent = useCallback((id: string, content: string) => {
    controllerRef.current!.updateContent(id, content);
  }, []);

  const updateFileLanguage = useCallback(
    (id: string, language: SupportedLanguageId) => {
      const ctrl = controllerRef.current!;
      const now = Date.now();
      const nextFiles = ctrl
        .getFiles()
        .map((f) => (f.id === id ? { ...f, language, updatedAt: now } : f));
      ctrl.setFiles(nextFiles);
      setFiles(nextFiles);

      const existing = nextFiles.find((f) => f.id === id);
      if (!existing) return;

      if (storageMode === 'indexeddb') {
        void idbStore.saveSandboxFile(existing);
      } else {
        const filePath = existing.path || existing.name;
        const defaultLang = detectLanguageFromFilename(filePath);
        if (language === defaultLang) {
          clearLanguageOverrideSync(filePath);
        } else {
          saveLanguageOverrideSync(filePath, language);
        }
      }
    },
    [storageMode]
  );

  const saveFile = useCallback(async (id: string) => {
    await controllerRef.current!.saveFile(id);
  }, []);

  const saveAllDirty = useCallback(async () => {
    await controllerRef.current!.flushAllDirty();
  }, []);

  const importFiles = useCallback(
    async (incoming: WorkspaceFileInput[]) => {
      if (incoming.length === 0) return;
      const imported: WorkspaceFile[] = [];

      for (const item of incoming) {
        const cleanName = item.name.trim().replace(/^[/\\]+/, '');
        if (!cleanName) continue;
        const lang = detectLanguageFromFilename(cleanName);
        if (storageMode === 'disk' && diskAvailable) {
          const remote = await apiClient.writeWorkspaceFile(cleanName, item.content);
          clearDirtyDraftSync('disk', cleanName);
          clearLanguageOverrideSync(cleanName);
          imported.push({ ...remote, language: lang, isDirty: false });
        } else {
          const localFile: WorkspaceFile = {
            id: `sandbox:${cleanName}`,
            name: cleanName.split('/').pop() || cleanName,
            path: cleanName,
            content: item.content,
            language: lang,
            isDirty: false,
            updatedAt: Date.now(),
          };
          await idbStore.saveSandboxFile(localFile);
          clearDirtyDraftSync('indexeddb', cleanName);
          imported.push(localFile);
        }
      }

      if (imported.length > 0) {
        const ctrl = controllerRef.current!;
        const map = new Map(ctrl.getFiles().map((f) => [f.id, f]));
        for (const imp of imported) {
          map.set(imp.id, imp);
        }
        const nextFiles = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
        ctrl.setFiles(nextFiles);
        setFiles(nextFiles);
        setOpenTabIds((prev) => {
          const next = new Set(prev);
          next.add(imported[0].id);
          return Array.from(next);
        });
        setActiveFileId(imported[0].id);
      }
    },
    [diskAvailable, storageMode]
  );

  const applySyncedFiles = useCallback(
    async (incomingFiles: WorkspaceFile[]): Promise<void> => {
      // Cancel any in-flight refreshWorkspace so stale reads cannot overwrite synced files.
      refreshSeqRef.current += 1;
      const ctrl = controllerRef.current!;
      const prevFiles = ctrl.getFiles();
      ctrl.cancelAllTimers();

      const prevById = new Map(prevFiles.map((f) => [f.id, f]));
      const nextFiles = await applySyncedFilesForMode(
        incomingFiles,
        prevFiles,
        storageMode,
        diskAvailable,
        {
          writeDiskFile: (path, content) => apiClient.writeWorkspaceFile(path, content),
          clearSandboxFiles: () => idbStore.clearSandboxFiles(),
          saveSandboxFilesBulk: (filesToSave) => idbStore.saveSandboxFilesBulk(filesToSave),
          clearDirtyDraft: (mode, path) => clearDirtyDraftSync(mode, path),
          saveLanguageOverride: (path, language) => saveLanguageOverrideSync(path, language),
          clearLanguageOverride: (path) => clearLanguageOverrideSync(path),
        }
      );

      // Record exact post-normalized / post-persisted result keyed by input reference
      // so useCloudSync can compute an echo-free signature without changing UseWorkspaceResult.
      appliedSyncedFilesByInput.set(incomingFiles, nextFiles);

      const byId = new Map(nextFiles.map((f) => [f.id, f]));
      const byNormPath = new Map(
        nextFiles.map((f) => [normalizeOverridePath(f.path || f.name).toLowerCase(), f])
      );

      const resolveIncomingId = (oldId: string): string | null => {
        if (byId.has(oldId)) return oldId;
        const oldFile = prevById.get(oldId);
        if (oldFile) {
          const match = byNormPath.get(
            normalizeOverridePath(oldFile.path || oldFile.name).toLowerCase()
          );
          if (match) return match.id;
        }
        return null;
      };

      ctrl.setFiles(nextFiles);
      setFiles(nextFiles);
      setIsLoading(false);

      setOpenTabIds((prevTabs) => {
        const remapped: string[] = [];
        const seen = new Set<string>();
        for (const tid of prevTabs) {
          const nextId = resolveIncomingId(tid);
          if (nextId && !seen.has(nextId)) {
            seen.add(nextId);
            remapped.push(nextId);
          }
        }
        if (remapped.length > 0) return remapped;
        return nextFiles[0] ? [nextFiles[0].id] : [];
      });

      setActiveFileId((prevActive) => {
        if (prevActive) {
          const nextId = resolveIncomingId(prevActive);
          if (nextId) return nextId;
        }
        return nextFiles[0]?.id ?? null;
      });
    },
    [diskAvailable, storageMode]
  );

  const activeFile = useMemo(
    () => files.find((f) => f.id === activeFileId) ?? null,
    [activeFileId, files]
  );

  void getLanguageDefinition;

  return {
    files,
    openTabIds,
    activeFileId,
    activeFile,
    storageMode,
    diskAvailable,
    isLoading,
    setStorageMode,
    selectFile,
    closeTab,
    createFile,
    renameFile,
    deleteFile,
    updateFileContent,
    updateFileLanguage,
    saveFile,
    saveAllDirty,
    importFiles,
    applySyncedFiles,
    refreshWorkspace,
  };
}
