import React, { useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  FileCode2,
  FilePlus,
  HardDrive,
  Pencil,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { StorageMode, WorkspaceFile, WorkspaceFileInput } from '@shared/types';

interface FileRailProps {
  files: WorkspaceFile[];
  activeFileId: string | null;
  storageMode: StorageMode;
  diskAvailable: boolean;
  onChangeStorageMode: (mode: StorageMode) => void;
  onSelectFile: (id: string) => void;
  onCreateFile: (name: string) => Promise<void>;
  onRenameFile: (id: string, newName: string) => Promise<void>;
  onDeleteFile: (id: string) => Promise<void>;
  onImportFiles: (files: WorkspaceFileInput[]) => Promise<void>;
  onOpenImport?: () => void;
  onOpenExport: () => void;
  onCloseMobile?: () => void;
}

function fileBadgeText(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx === -1) return 'TXT';
  return name.slice(idx + 1, idx + 5).toUpperCase();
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
  onOpenImport,
  onOpenExport,
  onCloseMobile,
}) => {
  const [creating, setCreating] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    setErrorMsg(null);
    try {
      await onCreateFile(trimmed);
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
      className="v3-glass-chrome v3-panel-enter flex h-full w-full flex-col rounded-none text-[var(--text-primary)] select-none lg:rounded-xl lg:border lg:border-[var(--glass-border)]"
    >
      {/* Header */}
      <div className="flex min-h-[44px] md:min-h-0 md:h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="font-serif text-[18px] font-medium leading-none tracking-[-0.015em] text-[var(--text-primary)]">
            Files
          </span>
          <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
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
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 items-center justify-center"
          >
            <FilePlus className="h-[17px] w-[17px]" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-testid="upload-file-btn"
            title="Upload / Drag & Drop / Scan Code"
            aria-label="Upload / Drag & Drop / Scan Code"
            onClick={() => (onOpenImport ? onOpenImport() : uploadInputRef.current?.click())}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 items-center justify-center"
          >
            <Upload className="h-[17px] w-[17px]" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-testid="rail-export-btn"
            title="Export File / Workspace..."
            aria-label="Export Workspace"
            onClick={onOpenExport}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 items-center justify-center"
          >
            <Download className="h-[17px] w-[17px]" strokeWidth={1.7} />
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
      <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px] leading-none">
          {storageMode === 'disk' ? (
            <HardDrive className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.7} />
          ) : (
            <Database className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.7} />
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
            className="grid w-full grid-cols-2 gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[12.5px]"
          >
            {(['disk', 'indexeddb'] as StorageMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`storage-mode-${mode}`}
                onClick={() => onChangeStorageMode(mode)}
                className={`min-h-[44px] md:min-h-[30px] rounded-[4px] px-2 py-1 font-medium transition-colors ${
                  storageMode === mode
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]/60'
                    : 'border border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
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
          className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1.5"
        >
          <input
            type="text"
            autoFocus
            data-testid="new-file-input"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            placeholder="e.g. sort.cpp"
            className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[16px] md:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            data-testid="confirm-new-file-btn"
            aria-label="Create file"
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded bg-[var(--accent)] text-[var(--accent-fg)]"
          >
            <Check className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Cancel new file"
            onClick={() => {
              setCreating(false);
              setNewFileName('');
            }}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}

      {errorMsg && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--status-error)]">
          <span className="truncate">{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* File List */}
      <div className="flex-1 space-y-0.5 overflow-y-auto p-2" data-testid="file-list">
        {files.map((file) => {
          const isActive = file.id === activeFileId;
          const isRenaming = renamingId === file.id;
          const isDeleting = confirmDeleteId === file.id;

          if (isRenaming) {
            return (
              <form
                key={file.id}
                onSubmit={(e) => handleRenameSubmit(e, file.id)}
                className="flex items-center gap-1 px-2 py-1"
              >
                <input
                  type="text"
                  autoFocus
                  data-testid={`rename-input-${file.name}`}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-sans text-[16px] md:text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Save rename"
                  className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded bg-[var(--accent)] text-[var(--accent-fg)]"
                >
                  <Check className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label="Cancel rename"
                  onClick={() => setRenamingId(null)}
                  className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </form>
            );
          }

          return (
            <div
              key={file.id}
              data-testid={`file-row-${file.name}`}
              className={`group relative flex min-h-[44px] md:min-h-[34px] items-center justify-between gap-2 rounded-[6px] px-2.5 py-1 transition-colors duration-100 ${
                isActive
                  ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1.5 left-0 w-[2.5px] rounded-full bg-[var(--accent)]"
                />
              )}
              <button
                type="button"
                onClick={() => {
                  onSelectFile(file.id);
                  onCloseMobile?.();
                }}
                className="flex min-h-[44px] md:min-h-0 min-w-0 flex-1 items-center gap-2.5 py-1 text-left"
              >
                <FileCode2
                  className={`h-[17px] w-[17px] shrink-0 ${
                    isActive
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]'
                  }`}
                  strokeWidth={1.7}
                />
                <span
                  className={`truncate font-sans text-[13.5px] leading-snug tracking-[-0.005em] ${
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
                    className="min-h-[44px] md:min-h-0 rounded bg-[var(--status-error)] px-2 md:px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--accent-fg)]"
                  >
                    Del
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="min-h-[44px] md:min-h-0 rounded px-2 md:px-1 py-0.5 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                  >
                    No
                  </button>
                </div>
              ) : (
                <div className="flex shrink-0 items-center gap-0.5">
                  <span className="mr-0.5 font-mono text-[11px] text-[var(--text-muted)] md:group-hover:hidden">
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
                        className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${file.name}`}
                        onClick={() => setConfirmDeleteId(file.id)}
                        className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--status-error)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {files.length === 0 && (
          <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
            No files in workspace. Create or upload one above.
          </div>
        )}
      </div>
    </aside>
  );
};
