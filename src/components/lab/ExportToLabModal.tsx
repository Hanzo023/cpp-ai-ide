import type React from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  FolderInput,
  FolderPlus,
  Loader2,
  NotebookPen,
  Terminal,
  X,
} from 'lucide-react';
import type { FolderAccent, FolderWithStats, ResearchFolder } from '@/hooks/useResearchLab';

export interface ExportToLabModalProps {
  open: boolean;
  onClose: () => void;
  fileName: string;
  language: string;
  code: string;
  compilerOutput?: string;
  folders: FolderWithStats[];
  defaultFolderId?: string | null;
  onCreateFolder: (name: string) => ResearchFolder;
  onConfirmExport: (payload: {
    folderId: string;
    exportFileName: string;
    includeOutputNote: boolean;
    noteText: string;
  }) => Promise<void> | void;
}

const ACCENT_DOT_CLASS: Record<FolderAccent, string> = {
  slate: 'bg-[var(--border-strong)]',
  blue: 'bg-[var(--accent)]',
  emerald: 'bg-[var(--status-success)]',
  amber: 'bg-[var(--status-warning)]',
  rose: 'bg-[var(--status-error)]',
};

function resolveInitialFolderId(
  folders: FolderWithStats[],
  defaultFolderId?: string | null
): string {
  if (defaultFolderId && folders.some((f) => f.folder.id === defaultFolderId)) {
    return defaultFolderId;
  }
  const algoFolder = folders.find((f) => f.folder.id === 'lab-algorithms');
  if (algoFolder) return algoFolder.folder.id;
  return folders[0]?.folder.id ?? '';
}

export const ExportToLabModal: React.FC<ExportToLabModalProps> = ({
  open,
  onClose,
  fileName,
  language,
  code,
  compilerOutput,
  folders,
  defaultFolderId,
  onCreateFolder,
  onConfirmExport,
}) => {
  const [exportFileName, setExportFileName] = useState(fileName);
  const [selectedFolderId, setSelectedFolderId] = useState<string>(() =>
    resolveInitialFolderId(folders, defaultFolderId)
  );
  const [includeOutputNote, setIncludeOutputNote] = useState<boolean>(() =>
    Boolean(compilerOutput?.trim())
  );
  const [noteText, setNoteText] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const titleId = useId();
  const fileNameInputId = useId();
  const newFolderInputId = useId();
  const noteInputId = useId();
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  const lineCount = useMemo(() => {
    if (!code) return 0;
    return code.split(/\r?\n/).length;
  }, [code]);

  const hasCompilerOutput = Boolean(compilerOutput?.trim());

  // Re-initialize form whenever modal opens
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setExportFileName(fileName || 'solution.cpp');
      setSelectedFolderId(resolveInitialFolderId(folders, defaultFolderId));
      setIncludeOutputNote(Boolean(compilerOutput?.trim()));
      setNoteText('');
      setCreatingFolder(false);
      setNewFolderName('');
      setSubmitting(false);
      setErrorMsg(null);
    }
    wasOpenRef.current = open;
  }, [open, fileName, folders, defaultFolderId, compilerOutput]);

  // Keep selected folder valid if list updates while open
  useEffect(() => {
    if (!open) return;
    if (selectedFolderId && folders.some((f) => f.folder.id === selectedFolderId)) {
      return;
    }
    const fallback = resolveInitialFolderId(folders, defaultFolderId);
    if (fallback) {
      setSelectedFolderId(fallback);
    }
  }, [open, folders, selectedFolderId, defaultFolderId]);

  useEffect(() => {
    if (creatingFolder) {
      newFolderInputRef.current?.focus();
    }
  }, [creatingFolder]);

  // Escape key closes modal when idle
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (creatingFolder) {
        event.stopPropagation();
        setCreatingFolder(false);
        setNewFolderName('');
        return;
      }
      if (!submitting) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, creatingFolder, submitting, onClose]);

  if (!open) return null;

  const handleCreateInlineFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setErrorMsg('Enter a folder name before creating.');
      return;
    }
    setErrorMsg(null);
    const created = onCreateFolder(trimmed);
    setSelectedFolderId(created.id);
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanedFileName = exportFileName.trim();
    if (!cleanedFileName) {
      setErrorMsg('Export filename is required.');
      return;
    }
    if (!selectedFolderId) {
      setErrorMsg('Select or create a destination folder.');
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onConfirmExport({
        folderId: selectedFolderId,
        exportFileName: cleanedFileName,
        includeOutputNote,
        noteText: noteText.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export to Research Lab.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="v3-modal-backdrop fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-2 sm:p-4"
      data-testid="export-to-lab-modal-backdrop"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Dismiss export modal"
        onClick={() => {
          if (!submitting) onClose();
        }}
        className="absolute inset-0 cursor-default bg-transparent"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(540px,calc(100vw-16px))] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] shadow-overlay"
        data-testid="export-to-lab-modal"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent)]">
              <FolderInput className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id={titleId}
                className="truncate font-sans text-[15px] font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--text-primary)]"
              >
                Export to Research Lab
              </h2>
              <p className="mt-0.5 truncate font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                {language.toUpperCase()} · {lineCount} {lineCount === 1 ? 'line' : 'lines'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close export modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-transparent text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <X className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Form Body + Footer */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col bg-[var(--bg-surface)]">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {/* Source snapshot bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <Code2
                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="truncate font-mono text-[12.5px] text-[var(--text-primary)]">
                  {fileName || 'Untitled'}
                </span>
              </div>
              {hasCompilerOutput && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--status-success)]">
                  <Terminal className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Output ready</span>
                </span>
              )}
            </div>

            {/* Export Filename */}
            <div className="space-y-1.5">
              <label
                htmlFor={fileNameInputId}
                className="block text-[13px] font-medium leading-[1.4] text-[var(--text-secondary)]"
              >
                Export filename
              </label>
              <input
                id={fileNameInputId}
                type="text"
                value={exportFileName}
                onChange={(event) => setExportFileName(event.target.value)}
                placeholder="solution.cpp"
                disabled={submitting}
                className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 font-mono text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {/* Destination Folder Picker */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium leading-[1.4] text-[var(--text-secondary)]">
                  Destination folder
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingFolder((prev) => !prev);
                    setErrorMsg(null);
                  }}
                  disabled={submitting}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                >
                  <FolderPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>New Folder</span>
                </button>
              </div>

              {creatingFolder && (
                <div className="flex items-center gap-2 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2">
                  <label htmlFor={newFolderInputId} className="sr-only">
                    New folder name
                  </label>
                  <input
                    ref={newFolderInputRef}
                    id={newFolderInputId}
                    type="text"
                    value={newFolderName}
                    maxLength={80}
                    onChange={(event) => setNewFolderName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        handleCreateInlineFolder();
                      }
                    }}
                    placeholder="e.g. Week 4 - Dynamic Programming"
                    className="min-w-0 flex-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCreateInlineFolder}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-fg)] transition-opacity duration-150 hover:opacity-90"
                  >
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>Create</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolder(false);
                      setNewFolderName('');
                    }}
                    aria-label="Cancel new folder"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              )}

              <fieldset
                aria-label="Destination folder"
                className="flex flex-wrap gap-2 border-0 p-0"
              >
                {folders.map((entry) => {
                  const selected = entry.folder.id === selectedFolderId;
                  return (
                    <button
                      key={entry.folder.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedFolderId(entry.folder.id)}
                      disabled={submitting}
                      className={`inline-flex max-w-full items-center gap-2 rounded-[6px] border px-2.5 py-1.5 text-xs transition-colors duration-150 ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--bg-active-row)] font-medium text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${ACCENT_DOT_CLASS[entry.folder.accent]}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{entry.folder.name}</span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                        {entry.totalCount}
                      </span>
                    </button>
                  );
                })}
              </fieldset>
            </div>

            {/* Companion Markdown Lab Note Toggle */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 transition-colors duration-150 hover:border-[var(--border-strong)]">
              <input
                type="checkbox"
                checked={includeOutputNote}
                onChange={(event) => setIncludeOutputNote(event.target.checked)}
                disabled={submitting}
                className="mt-0.5 h-4 w-4 shrink-0 rounded-[4px] accent-[var(--accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]">
                  <NotebookPen
                    className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>Also save companion Markdown Lab Note (code + compiler output)</span>
                </div>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  {hasCompilerOutput
                    ? 'Generates a linked .md note embedding the code snapshot and latest terminal output.'
                    : 'Generates a linked .md note embedding the code snapshot for study annotations.'}
                </p>
              </div>
            </label>

            {/* Optional Study Note */}
            <div className="space-y-1.5">
              <label
                htmlFor={noteInputId}
                className="block text-[13px] font-medium leading-[1.4] text-[var(--text-secondary)]"
              >
                Study note (optional)
              </label>
              <textarea
                id={noteInputId}
                rows={3}
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                disabled={submitting}
                placeholder="Key complexity bounds, invariants, edge cases, or lecture page references..."
                className="w-full resize-y rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[13px] leading-[1.45] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[6px] border border-[var(--status-error)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--status-error)]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex h-8 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedFolderId || !exportFileName.trim()}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                  <span>Exporting...</span>
                </>
              ) : (
                <>
                  <FolderInput className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Export to Lab</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
