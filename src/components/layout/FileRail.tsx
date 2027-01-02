import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Database,
  Download,
  FileCode2,
  FilePlus,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Pin,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getDefaultNewFileBoilerplate } from '@shared/starterTemplates';
import type {
  StorageMode,
  WorkspaceDocumentMeta,
  WorkspaceFile,
  WorkspaceFileInput,
} from '@shared/types';
import { SettingsCheckbox } from '@/components/modals/settings/SettingsPrimitives';

export const NEW_FILE_BOILERPLATE_STORAGE_KEY = 'cpp_studio_new_file_boilerplate_v1';

export function readNewFileBoilerplateEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(NEW_FILE_BOILERPLATE_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export type FileRailFilter = 'all' | 'code' | 'pdfs' | 'notes';

const DOCUMENT_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.md,.txt';
const DEFAULT_VAULT_MAX_BYTES = 5 * 1024 * 1024 * 1024;

export interface FileRailProps {
  files: WorkspaceFile[];
  activeFileId: string | null;
  storageMode: StorageMode;
  diskAvailable: boolean;
  onChangeStorageMode: (mode: StorageMode) => void;
  onSelectFile: (id: string) => void;
  onCreateFile: (name: string, content?: string) => Promise<void>;
  onRenameFile: (id: string, newName: string) => Promise<void>;
  onDeleteFile: (id: string) => Promise<void>;
  onImportFiles: (files: WorkspaceFileInput[]) => Promise<void>;
  onOpenTemplates?: () => void;
  onOpenImport?: () => void;
  onOpenExport: () => void;
  onCloseMobile?: () => void;
  // Optional Native Document Vault integration (backward-compatible)
  documents?: WorkspaceDocumentMeta[];
  activeDocumentId?: string | null;
  pinnedDocIds?: string[];
  indexingDocIds?: string[];
  documentTotalBytes?: number;
  documentMaxBytes?: number;
  onOpenDocument?: (docId: string, options?: { split?: boolean }) => void;
  onUploadDocument?: (file: File) => Promise<void>;
  onDeleteDocument?: (docId: string) => Promise<void>;
  onTogglePinDocument?: (docId: string) => void;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    const gb = mb / 1024;
    return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
  }
  if (mb < 0.1) return '<0.1 MB';
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function isImageExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === '.png' || lower === '.jpg' || lower === '.jpeg' || lower === '.webp';
}

function isNoteDocExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === '.md' || lower === '.txt' || lower === '.docx';
}

function fileBadgeText(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx === -1) return 'TXT';
  return name.slice(idx + 1, idx + 5).toUpperCase();
}

function fileIconToneClass(name: string, isActive: boolean): string {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (isActive) {
    if (ext === 'py' || ext === 'sql') return 'text-[var(--status-info)]';
    if (ext === 'js' || ext === 'jsx' || ext === 'ts' || ext === 'tsx') {
      return 'text-[var(--status-warning)]';
    }
    if (ext === 'html' || ext === 'css') return 'text-[var(--diag-foreign)]';
    return 'text-[var(--accent)]';
  }
  if (ext === 'cpp' || ext === 'cc' || ext === 'cxx' || ext === 'hpp' || ext === 'h' || ext === 'c') {
    return 'text-[var(--accent)] opacity-70 group-hover:opacity-100';
  }
  return 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]';
}

export const FileRail: React.FC<FileRailProps> = ({
  files,
  activeFileId,
  storageMode,
  diskAvailable,
  onChangeStorageMode,
  onSelectFile,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onImportFiles,
  onOpenTemplates,
  onOpenImport,
  onOpenExport,
  onCloseMobile,
  documents,
  activeDocumentId,
  pinnedDocIds,
  indexingDocIds,
  documentTotalBytes,
  documentMaxBytes,
  onOpenDocument,
  onUploadDocument,
  onDeleteDocument,
  onTogglePinDocument,
}) => {
  const [creating, setCreating] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [useBoilerplate, setUseBoilerplate] = useState<boolean>(readNewFileBoilerplateEnabled);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FileRailFilter>('all');
  const [docsCollapsed, setDocsCollapsed] = useState<boolean>(false);
  const [docDragActive, setDocDragActive] = useState<boolean>(false);
  const [docUploading, setDocUploading] = useState<boolean>(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const docUploadInputRef = useRef<HTMLInputElement>(null);
  const newFileInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef<number>(0);

  useEffect(() => {
    if (creating) {
      newFileInputRef.current?.focus();
    }
  }, [creating]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
    }
  }, [renamingId]);

  const safeDocuments = documents ?? [];
  const hasDocumentSection = Boolean(onUploadDocument || safeDocuments.length > 0);
  const showFilterChips = safeDocuments.length > 0;

  const pinnedSet = useMemo(() => new Set(pinnedDocIds ?? []), [pinnedDocIds]);
  const indexingSet = useMemo(() => new Set(indexingDocIds ?? []), [indexingDocIds]);

  const effectiveDocTotalBytes = useMemo(() => {
    if (typeof documentTotalBytes === 'number' && Number.isFinite(documentTotalBytes)) {
      return documentTotalBytes;
    }
    return safeDocuments.reduce((sum, doc) => sum + (doc.size || 0), 0);
  }, [documentTotalBytes, safeDocuments]);

  const effectiveDocMaxBytes =
    typeof documentMaxBytes === 'number' && documentMaxBytes > 0
      ? documentMaxBytes
      : DEFAULT_VAULT_MAX_BYTES;

  const filteredFiles = useMemo(() => {
    if (!showFilterChips || activeFilter === 'all') return files;
    if (activeFilter === 'pdfs') return [];
    if (activeFilter === 'notes') {
      return files.filter((f) => f.name.toLowerCase().endsWith('.md'));
    }
    return files.filter((f) => !f.name.toLowerCase().endsWith('.md'));
  }, [activeFilter, files, showFilterChips]);

  const filteredDocuments = useMemo(() => {
    if (!showFilterChips || activeFilter === 'all') return safeDocuments;
    if (activeFilter === 'code') return [];
    if (activeFilter === 'pdfs') {
      return safeDocuments.filter((d) => d.ext.toLowerCase() === '.pdf');
    }
    return safeDocuments.filter((d) => isNoteDocExtension(d.ext));
  }, [activeFilter, safeDocuments, showFilterChips]);

  const showWorkspaceFilesList = !showFilterChips || activeFilter !== 'pdfs';
  const showDocumentsBlock = hasDocumentSection && (!showFilterChips || activeFilter !== 'code');

  const handleUploadDocumentsBatch = async (picked: File[]) => {
    if (!onUploadDocument || picked.length === 0) return;
    setErrorMsg(null);
    setDocUploading(true);
    try {
      for (const file of picked) {
        await onUploadDocument(file);
      }
      setDocsCollapsed(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setDocUploading(false);
    }
  };

  const handleDocDragEnter = (e: React.DragEvent) => {
    if (!onUploadDocument) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (dragDepthRef.current === 1) {
      setDocDragActive(true);
    }
  };

  const handleDocDragOver = (e: React.DragEvent) => {
    if (!onUploadDocument) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDocDragLeave = (e: React.DragEvent) => {
    if (!onUploadDocument) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDocDragActive(false);
    }
  };

  const handleDocDrop = (e: React.DragEvent) => {
    if (!onUploadDocument) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDocDragActive(false);
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      void handleUploadDocumentsBatch(dropped);
    }
  };

  const handleToggleBoilerplate = (checked: boolean) => {
    setUseBoilerplate(checked);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(NEW_FILE_BOILERPLATE_STORAGE_KEY, String(checked));
      }
    } catch {
      // Ignore storage quota or restricted-environment errors
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    setErrorMsg(null);
    try {
      const initialContent = useBoilerplate ? getDefaultNewFileBoilerplate(trimmed) : '';
      await onCreateFile(trimmed, initialContent);
      setNewFileName('');
      setCreating(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create file.');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    setErrorMsg(null);
    try {
      await onRenameFile(id, trimmed);
      setRenamingId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to rename file.');
    }
  };

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const imported: WorkspaceFileInput[] = [];
    for (const file of Array.from(fileList)) {
      const content = await file.text();
      imported.push({ name: file.name, content });
    }
    e.target.value = '';
    try {
      await onImportFiles(imported);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed.');
    }
  };

  return (
    <aside
      aria-label="Workspace Files"
      data-testid="file-rail"
      className="flex h-full w-full flex-col rounded-none border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] select-none lg:rounded-[10px] lg:border"
    >
      {/* Header */}
      <div className="flex min-h-[44px] md:min-h-0 md:h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
            Files
          </span>
          <span className="rounded-[4px] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)]">
            {files.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            data-testid="new-file-btn"
            title="New File"
            aria-label="New File"
            onClick={() => {
              setCreating((prev) => !prev);
              setErrorMsg(null);
            }}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FilePlus className="h-4 w-4 md:h-[15px] md:w-[15px]" strokeWidth={1.75} />
          </button>
          {onOpenTemplates && (
            <button
              type="button"
              data-testid="open-templates-btn"
              title="Starter Templates"
              aria-label="Open Starter Templates"
              onClick={onOpenTemplates}
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <BookOpen className="h-4 w-4 md:h-[15px] md:w-[15px]" strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            data-testid="upload-file-btn"
            title="Upload / Drag & Drop / Scan Code"
            aria-label="Upload / Drag & Drop / Scan Code"
            onClick={() => (onOpenImport ? onOpenImport() : uploadInputRef.current?.click())}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Upload className="h-4 w-4 md:h-[15px] md:w-[15px]" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            data-testid="rail-export-btn"
            title="Export File / Workspace..."
            aria-label="Export Workspace"
            onClick={onOpenExport}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Download className="h-4 w-4 md:h-[15px] md:w-[15px]" strokeWidth={1.75} />
          </button>
        </div>
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleUploadChange}
        />
      </div>

      {/* Storage Mode Switcher */}
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--border-subtle)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] leading-none">
          {storageMode === 'disk' ? (
            <HardDrive className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
          ) : (
            <Database className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
          )}
          <span className="min-w-0 truncate text-[var(--text-secondary)]">
            {storageMode === 'disk' ? (
              <>
                <span className="font-sans font-medium text-[var(--text-secondary)]">Folder</span>{' '}
                <span className="font-mono font-medium text-[var(--text-primary)]">workspace/</span>
              </>
            ) : (
              <>
                <span className="font-sans font-medium text-[var(--text-secondary)]">Browser</span>{' '}
                <span className="font-mono font-medium text-[var(--text-primary)]">IndexedDB</span>
              </>
            )}
          </span>
        </div>
        {diskAvailable && (
          <div
            data-testid="storage-mode-toggle"
            className="grid w-full grid-cols-2 gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[12px]"
          >
            {(['disk', 'indexeddb'] as StorageMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`storage-mode-${mode}`}
                onClick={() => onChangeStorageMode(mode)}
                className={`min-h-[44px] md:min-h-[26px] rounded-[4px] border px-2 py-0.5 font-medium ${
                  storageMode === mode
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--inset-highlight)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {mode === 'disk' ? 'Local Disk' : 'Sandbox'}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Inline New File Form */}
      {creating && (
        <form
          onSubmit={handleCreateSubmit}
          className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1.5"
        >
          <div className="flex items-center gap-1">
            <input
              ref={newFileInputRef}
              type="text"
              data-testid="new-file-input"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              placeholder="e.g. sort.cpp"
              className="min-w-0 flex-1 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[16px] md:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              data-testid="confirm-new-file-btn"
              aria-label="Create file"
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)]"
            >
              <Check className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-label="Cancel new file"
              onClick={() => {
                setCreating(false);
                setNewFileName('');
              }}
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
          <div className="flex min-h-[32px] md:min-h-[24px] items-center gap-2 px-0.5 font-sans text-[12px] text-[var(--text-secondary)] select-none">
            <SettingsCheckbox
              testId="new-file-boilerplate-toggle"
              ariaLabel="Starter boilerplate"
              checked={useBoilerplate}
              onChange={handleToggleBoilerplate}
            />
            <span>Starter boilerplate</span>
          </div>
        </form>
      )}

      {errorMsg && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--status-error)]">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setErrorMsg(null)}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 shrink-0 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Compact Filter Chips when Documents exist */}
      {showFilterChips && (
        <div
          role="tablist"
          aria-label="Filter workspace items"
          data-testid="file-rail-filter-chips"
          className="flex min-w-0 shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] px-2.5 py-1.5"
        >
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'code', label: 'Code' },
              { id: 'pdfs', label: 'PDFs' },
              { id: 'notes', label: 'Notes' },
            ] as const
          ).map((chip) => {
            const selected = activeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`file-rail-filter-${chip.id}`}
                onClick={() => setActiveFilter(chip.id)}
                className={`min-h-[36px] shrink-0 rounded-[6px] border px-2 font-sans text-[11.5px] font-medium md:h-6 md:min-h-0 ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      )}

      {/* File List & Documents Section */}
      <div className="min-w-0 flex-1 overflow-y-auto p-1.5" data-testid="file-list">
        {showWorkspaceFilesList && (
          <div className="space-y-0.5">
            {filteredFiles.map((file) => {
              const isActive = file.id === activeFileId;
              const isRenaming = renamingId === file.id;
              const isDeleting = confirmDeleteId === file.id;

              if (isRenaming) {
                return (
                  <form
                    key={file.id}
                    onSubmit={(e) => handleRenameSubmit(e, file.id)}
                    className="flex min-h-[44px] md:min-h-[36px] items-center gap-1 px-2 py-1"
                  >
                    <input
                      ref={renameInputRef}
                      type="text"
                      data-testid={`rename-input-${file.name}`}
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      className="min-w-0 flex-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-sans text-[16px] md:text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Save rename"
                      className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)]"
                    >
                      <Check className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel rename"
                      onClick={() => setRenamingId(null)}
                      className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      <X className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </form>
                );
              }

              return (
                <div
                  key={file.id}
                  data-testid={`file-row-${file.name}`}
                  className={`group relative flex min-h-[44px] md:h-9 md:min-h-[36px] items-center justify-between gap-2 rounded-[6px] px-2.5 ${
                    isActive
                      ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-[var(--accent)]"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFile(file.id);
                      onCloseMobile?.();
                    }}
                    className="flex min-h-[44px] md:min-h-0 min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <FileCode2
                      className={`h-4 w-4 md:h-[15px] md:w-[15px] shrink-0 transition-opacity duration-150 ${fileIconToneClass(
                        file.name,
                        isActive
                      )}`}
                      strokeWidth={1.75}
                    />
                    <span
                      className={`truncate font-sans text-[13px] leading-[1.45] ${
                        isActive ? 'font-medium text-[var(--text-primary)]' : 'font-normal'
                      }`}
                    >
                      {file.name}
                    </span>
                    {file.isDirty && (
                      <span
                        title="Unsaved changes"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warning)]"
                      />
                    )}
                  </button>

                  {isDeleting ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        data-testid={`confirm-delete-${file.name}`}
                        onClick={async () => {
                          setConfirmDeleteId(null);
                          await onDeleteFile(file.id);
                        }}
                        className="min-h-[44px] md:min-h-0 rounded-[4px] bg-[var(--status-error)] px-2 md:px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--accent-fg)]"
                      >
                        Del
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] md:min-h-0 rounded-[4px] px-2 md:px-1 py-0.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <span className="mr-0.5 font-mono text-[11px] text-[var(--text-muted)] opacity-65 transition-opacity duration-150 group-hover:opacity-100 md:group-hover:hidden">
                        {fileBadgeText(file.name)}
                      </span>
                      {!file.isReadOnly && (
                        <div className="flex items-center gap-0.5 md:hidden md:group-hover:flex md:group-focus-within:flex">
                          <button
                            type="button"
                            aria-label={`Rename ${file.name}`}
                            onClick={() => {
                              setRenamingId(file.id);
                              setRenameValue(file.name);
                            }}
                            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                          >
                            <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${file.name}`}
                            onClick={() => setConfirmDeleteId(file.id)}
                            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--status-error)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {filteredFiles.length === 0 && (
              <div className="px-3 py-3 text-center text-[12px] text-[var(--text-muted)]">
                {files.length === 0
                  ? 'No files in workspace. Create or upload one above.'
                  : 'No matching workspace files.'}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Documents Section */}
        {showDocumentsBlock && (
          <section
            aria-label="Documents vault"
            data-testid="file-rail-documents-section"
            onDragEnter={handleDocDragEnter}
            onDragOver={handleDocDragOver}
            onDragLeave={handleDocDragLeave}
            onDrop={handleDocDrop}
            className={`mt-2 min-w-0 rounded-[8px] border ${
              docDragActive
                ? 'border-[var(--accent)] bg-[var(--bg-active-row)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
            }`}
          >
            {/* Section Header */}
            <div className="flex min-h-[40px] items-center justify-between gap-1 border-b border-[var(--border-subtle)] px-2 py-1 md:min-h-[36px]">
              <button
                type="button"
                data-testid="documents-collapse-btn"
                aria-expanded={!docsCollapsed}
                onClick={() => setDocsCollapsed((prev) => !prev)}
                className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left md:min-h-0"
              >
                {docsCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
                )}
                <span className="truncate font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                  Documents
                </span>
                <span className="shrink-0 rounded-[4px] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)]">
                  {filteredDocuments.length}
                </span>
              </button>

              {onUploadDocument && (
                <>
                  <button
                    type="button"
                    data-testid="documents-upload-btn"
                    title="Upload PDF, DOCX, Markdown, or Image"
                    aria-label="Upload document"
                    disabled={docUploading}
                    onClick={() => docUploadInputRef.current?.click()}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 md:h-6 md:min-h-0 md:w-6 md:min-w-0"
                  >
                    {docUploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
                    ) : (
                      <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                  <input
                    ref={docUploadInputRef}
                    type="file"
                    multiple
                    accept={DOCUMENT_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      if (picked.length > 0) {
                        void handleUploadDocumentsBatch(picked);
                      }
                    }}
                  />
                </>
              )}
            </div>

            {!docsCollapsed && (
              <div className="space-y-0.5 p-1.5">
                {/* Compact Vault Storage Meter */}
                <div
                  data-testid="documents-storage-meter"
                  className="space-y-1 px-1 pb-1.5"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    <span>Vault</span>
                    <span>
                      {formatMegabytes(effectiveDocTotalBytes)} /{' '}
                      {formatMegabytes(effectiveDocMaxBytes)}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className={`h-full w-full origin-left transition-transform duration-150 ${
                        effectiveDocTotalBytes / effectiveDocMaxBytes > 0.9
                          ? 'bg-[var(--status-error)]'
                          : effectiveDocTotalBytes / effectiveDocMaxBytes > 0.8
                            ? 'bg-[var(--status-warning)]'
                            : 'bg-[var(--accent)]'
                      }`}
                      style={{
                        transform: `scaleX(${Math.min(
                          1,
                          Math.max(
                            effectiveDocTotalBytes > 0 ? 0.02 : 0,
                            effectiveDocTotalBytes / Math.max(1, effectiveDocMaxBytes)
                          )
                        )})`,
                      }}
                    />
                  </div>
                </div>

                {/* Dense Single-Line Document Rows */}
                {filteredDocuments.map((doc) => {
                  const isActiveDoc = doc.id === activeDocumentId;
                  const isPinned = pinnedSet.has(doc.id);
                  const isIndexing = indexingSet.has(doc.id);
                  const isConfirmingDelete = confirmDeleteDocId === doc.id;
                  const isImage = isImageExtension(doc.ext);

                  return (
                    <div
                      key={doc.id}
                      data-testid={`doc-row-${doc.id}`}
                      className={`group relative flex min-h-[44px] md:h-9 md:min-h-[36px] min-w-0 items-center justify-between gap-1 rounded-[6px] px-2 ${
                        isActiveDoc
                          ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {isActiveDoc && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-[var(--accent)]"
                        />
                      )}

                      <button
                        type="button"
                        title={`${doc.name} (Click or Alt+click to open in Split Reader)`}
                        onClick={(e) => {
                          onOpenDocument?.(doc.id, { split: e.altKey ? true : !e.shiftKey });
                          onCloseMobile?.();
                        }}
                        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left md:min-h-0"
                      >
                        {isImage ? (
                          <ImageIcon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActiveDoc ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                            }`}
                            strokeWidth={1.75}
                          />
                        ) : (
                          <FileText
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActiveDoc ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                            }`}
                            strokeWidth={1.75}
                          />
                        )}
                        <span
                          className={`min-w-0 flex-1 truncate font-sans text-[13px] leading-[1.45] ${
                            isActiveDoc ? 'font-medium text-[var(--text-primary)]' : 'font-normal'
                          }`}
                        >
                          {doc.name}
                        </span>
                        {isIndexing && (
                          <Loader2
                            aria-label="Indexing document"
                            className="h-3 w-3 shrink-0 animate-spin text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        )}
                      </button>

                      {isConfirmingDelete ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            data-testid={`confirm-delete-doc-${doc.id}`}
                            onClick={async () => {
                              setConfirmDeleteDocId(null);
                              await onDeleteDocument?.(doc.id);
                            }}
                            className="min-h-[44px] rounded-[4px] bg-[var(--status-error)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--accent-fg)] md:min-h-0 md:px-1.5"
                          >
                            Del
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteDocId(null)}
                            className="min-h-[44px] rounded-[4px] px-2 py-0.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] md:min-h-0 md:px-1"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <div className="flex shrink-0 items-center gap-0.5">
                          {onOpenDocument && (
                            <button
                              type="button"
                              aria-label={`Open ${doc.name} in Split Reader`}
                              title="Open in Split Reader"
                              onClick={() => {
                                onOpenDocument(doc.id, { split: true });
                                onCloseMobile?.();
                              }}
                              className="hidden h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] md:group-hover:inline-flex md:group-focus-within:inline-flex"
                            >
                              <Columns2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          )}

                          {onTogglePinDocument && (
                            <button
                              type="button"
                              aria-label={
                                isPinned
                                  ? `Unpin ${doc.name} from AI`
                                  : `Pin ${doc.name} to AI`
                              }
                              aria-pressed={isPinned}
                              title={isPinned ? 'Pinned to AI context' : 'Pin to AI context'}
                              onClick={() => onTogglePinDocument(doc.id)}
                              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] md:h-6 md:min-h-0 md:w-6 md:min-w-0 ${
                                isPinned
                                  ? 'text-[var(--accent)] hover:bg-[var(--bg-elevated)]'
                                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          )}

                          {onDeleteDocument && (
                            <button
                              type="button"
                              aria-label={`Delete ${doc.name}`}
                              title="Delete document"
                              onClick={() => setConfirmDeleteDocId(doc.id)}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--status-error)] md:hidden md:h-6 md:min-h-0 md:w-6 md:min-w-0 md:group-hover:inline-flex md:group-focus-within:inline-flex"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {filteredDocuments.length === 0 && (
                  <div className="px-2 py-2.5 text-center text-[12px] text-[var(--text-muted)]">
                    {docDragActive
                      ? 'Drop PDF, DOCX, Markdown, or image here'
                      : 'Drop PDFs or notes here to index for AI'}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </aside>
  );
};
