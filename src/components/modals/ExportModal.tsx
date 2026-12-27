import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Check, Download, FileCode, FileText, X } from 'lucide-react';
import type { ExportFormat, WorkspaceFile } from '@shared/types';
import { exportService } from '@/services/exportService';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  activeFile: WorkspaceFile | null;
  allFiles: WorkspaceFile[];
  compilerOutput: {
    stdout: string;
    stderr: string;
    exitCode: number | null;
  };
}

const FORMAT_CARDS: Array<{
  id: ExportFormat;
  title: string;
  ext: string;
  desc: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  {
    id: 'pdf',
    title: 'PDF Document',
    ext: '.pdf',
    desc: 'A4 print-safe source & output',
    icon: FileText,
  },
  {
    id: 'docx',
    title: 'Word Document',
    ext: '.docx',
    desc: 'Structured OOXML code table',
    icon: FileText,
  },
  {
    id: 'zip',
    title: 'Workspace ZIP',
    ext: '.zip',
    desc: 'Selected files in archive',
    icon: Archive,
  },
  {
    id: 'raw',
    title: 'Raw Source File',
    ext: 'src',
    desc: 'Direct plain-text download',
    icon: FileCode,
  },
];

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function getDefaultExportFileName(
  format: ExportFormat,
  selectedFiles: WorkspaceFile[]
): string {
  if (selectedFiles.length === 1) {
    const single = selectedFiles[0];
    return format === 'raw' ? single.name : stripExtension(single.name);
  }
  return format === 'zip' ? 'cpp-ai-studio-workspace' : 'cpp-ai-studio-batch';
}

function getExtensionBadge(
  format: ExportFormat,
  selectedFiles: WorkspaceFile[]
): string {
  if (format === 'raw') {
    if (selectedFiles.length > 1) {
      return `${selectedFiles.length} files`;
    }
    return 'raw';
  }
  return `.${format}`;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  activeFile,
  allFiles,
  compilerOutput,
}) => {
  const availableFiles = useMemo(
    () => (allFiles.length > 0 ? allFiles : activeFile ? [activeFile] : []),
    [allFiles, activeFile]
  );

  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string>('');
  const [hasCustomName, setHasCustomName] = useState<boolean>(false);
  const [includeLineNumbers, setIncludeLineNumbers] = useState(true);
  const [includeCompilerOutput, setIncludeCompilerOutput] = useState(true);
  const [forceLightTheme, setForceLightTheme] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [filenameError, setFilenameError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filenameInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef<boolean>(false);

  // Reset default selection, filename, and focus whenever the modal opens
  useEffect(() => {
    let rafId: number | null = null;
    if (open && !wasOpenRef.current) {
      const initialPaths = activeFile
        ? [activeFile.path]
        : availableFiles.map((file) => file.path);
      const initialSelected = availableFiles.filter((file) =>
        initialPaths.includes(file.path)
      );

      setSelectedPaths(initialPaths);
      setHasCustomName(false);
      setFileName(getDefaultExportFileName(format, initialSelected));
      setStatusMessage(null);
      setFilenameError(null);
      setErrorMsg(null);

      rafId = requestAnimationFrame(() => {
        filenameInputRef.current?.focus();
        filenameInputRef.current?.select();
      });
    }
    wasOpenRef.current = open;
    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [open, activeFile, availableFiles, format]);

  // Close modal on Escape
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const selectedFiles = useMemo(() => {
    const selectedSet = new Set(selectedPaths);
    return availableFiles.filter((file) => selectedSet.has(file.path));
  }, [availableFiles, selectedPaths]);

  if (!open) return null;

  const updateSelection = (nextPaths: string[]) => {
    setSelectedPaths(nextPaths);
    setErrorMsg(null);
    if (!hasCustomName) {
      const nextSet = new Set(nextPaths);
      const nextSelected = availableFiles.filter((file) => nextSet.has(file.path));
      setFileName(getDefaultExportFileName(format, nextSelected));
    }
  };

  const handleFormatChange = (nextFormat: ExportFormat) => {
    setFormat(nextFormat);
    setErrorMsg(null);
    if (!hasCustomName) {
      setFileName(getDefaultExportFileName(nextFormat, selectedFiles));
    }
  };

  const handleToggleFile = (filePath: string) => {
    const exists = selectedPaths.includes(filePath);
    const nextPaths = exists
      ? selectedPaths.filter((path) => path !== filePath)
      : [...selectedPaths, filePath];
    updateSelection(nextPaths);
  };

  const handleSelectAll = () => {
    updateSelection(availableFiles.map((file) => file.path));
  };

  const handleSelectActiveOnly = () => {
    if (!activeFile) return;
    updateSelection([activeFile.path]);
  };

  const handleFileNameChange = (value: string) => {
    setFileName(value);
    setHasCustomName(true);
    if (filenameError && value.trim().length > 0) {
      setFilenameError(null);
    }
  };

  const handleExport = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setErrorMsg(null);
    setStatusMessage(null);

    const trimmedName = fileName.trim();
    if (!trimmedName) {
      setFilenameError('Please enter an export file name.');
      filenameInputRef.current?.focus();
      return;
    }

    if (selectedFiles.length === 0) {
      setErrorMsg('Select at least one file to export.');
      return;
    }

    setFilenameError(null);
    setExporting(true);
    try {
      await exportService.exportBatch(
        {
          format,
          fileName: trimmedName,
          includeLineNumbers,
          includeCompilerOutput,
          forceLightTheme,
        },
        selectedFiles,
        compilerOutput
      );

      if (format === 'zip') {
        const archiveLabel = trimmedName.toLowerCase().endsWith('.zip')
          ? trimmedName
          : `${trimmedName}.zip`;
        setStatusMessage(
          `Downloaded archive (${selectedFiles.length} file(s)) as ${archiveLabel}.`
        );
      } else if (selectedFiles.length === 1) {
        setStatusMessage(
          `Exported ${selectedFiles[0].name} as ${format.toUpperCase()}.`
        );
      } else {
        setStatusMessage(
          `Exported ${selectedFiles.length} files as ${format.toUpperCase()}.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const extensionBadge = getExtensionBadge(format, selectedFiles);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Code and Workspace"
      data-testid="export-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close export dialog"
        tabIndex={-1}
        className="absolute inset-0 cursor-default border-0 bg-[rgba(15,23,42,0.25)] p-0 backdrop-blur-[4px] dark:bg-[rgba(4,8,16,0.58)] [html.solid-mode_&]:bg-[rgba(15,23,42,0.45)] [html.solid-mode_&]:backdrop-blur-none dark:[html.solid-mode_&]:bg-[rgba(4,8,16,0.75)]"
        onClick={onClose}
      />

      <form
        onSubmit={(e) => void handleExport(e)}
        className="v3-glass-chrome v3-panel-enter relative z-10 flex max-h-[calc(100dvh-16px)] w-full max-w-[min(460px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[var(--glass-border)] text-[var(--text-primary)] shadow-overlay"
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.55)] px-4 dark:bg-[rgba(16,23,34,0.45)]">
          <h2 className="text-sm font-semibold">Export Document &amp; Archive</h2>
          <button
            type="button"
            aria-label="Close export dialog"
            data-testid="export-close-btn"
            onClick={onClose}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
          {/* Output File Name Prompt */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-filename-input"
              className="block font-medium text-[var(--text-primary)]"
            >
              Export File Name
            </label>
            <div
              className={`flex items-center overflow-hidden rounded-lg border bg-[rgba(255,255,255,0.68)] transition-colors focus-within:border-[var(--accent)] dark:bg-[rgba(9,16,28,0.58)] ${
                filenameError
                  ? 'border-[var(--status-error)]'
                  : 'border-[var(--border-strong)]'
              }`}
            >
              <input
                ref={filenameInputRef}
                id="export-filename-input"
                type="text"
                autoFocus
                data-testid="export-filename-input"
                value={fileName}
                onChange={(e) => handleFileNameChange(e.target.value)}
                placeholder="Enter output file name"
                aria-invalid={filenameError ? 'true' : 'false'}
                className="min-w-0 flex-1 bg-transparent px-2.5 py-2 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:py-1.5 md:text-xs"
              />
              <span className="shrink-0 border-l border-[var(--border-subtle)] bg-[rgba(236,242,250,0.65)] px-2.5 py-2 font-mono text-[11px] font-medium text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.55)] md:py-1.5">
                {extensionBadge}
              </span>
            </div>
            {filenameError && (
              <p role="alert" className="text-[11px] text-[var(--status-error)]">
                {filenameError}
              </p>
            )}
          </div>

          {/* Batch Workspace File Checklist */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--text-primary)]">Files</span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                  {selectedFiles.length} of {availableFiles.length} files selected
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="export-select-all-btn"
                  disabled={availableFiles.length === 0}
                  onClick={handleSelectAll}
                  className="v3-interactive min-h-[44px] rounded-md border bg-[rgba(244,248,252,0.62)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-45 dark:bg-[rgba(210,232,255,0.06)] md:min-h-[26px]"
                >
                  Select All
                </button>
                <button
                  type="button"
                  data-testid="export-select-active-btn"
                  disabled={!activeFile}
                  onClick={handleSelectActiveOnly}
                  className="v3-interactive min-h-[44px] rounded-md border bg-[rgba(244,248,252,0.62)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-45 dark:bg-[rgba(210,232,255,0.06)] md:min-h-[26px]"
                >
                  Active Only
                </button>
              </div>
            </div>

            <div className="max-h-32 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)]">
              {availableFiles.length === 0 ? (
                <div className="px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
                  No workspace files available.
                </div>
              ) : (
                availableFiles.map((file, index) => {
                  const isChecked = selectedPaths.includes(file.path);
                  const isActive = activeFile?.path === file.path;
                  return (
                    <label
                      key={file.path}
                      className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 px-2.5 py-1.5 transition-colors hover:bg-[var(--glass-hover-bg)] md:min-h-[32px] ${
                        isChecked ? 'bg-[var(--bg-active-row)]' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        data-testid={`export-file-checkbox-${index}`}
                        checked={isChecked}
                        onChange={() => handleToggleFile(file.path)}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-primary)]"
                        title={file.path}
                      >
                        {file.path}
                      </span>
                      {isActive && (
                        <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.65)] px-1.5 py-0.5 text-[10px] leading-none text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.55)]">
                          active
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Format Cards */}
          <div className="grid grid-cols-2 gap-2">
            {FORMAT_CARDS.map((card) => {
              const Icon = card.icon;
              const selected = format === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  data-testid={`export-format-${card.id}`}
                  onClick={() => handleFormatChange(card.id)}
                  className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-all ${
                    selected
                      ? 'v3-active-pill border-[color-mix(in_srgb,var(--accent)_52%,var(--glass-pill-border))]'
                      : 'border-[var(--border-subtle)] bg-[rgba(244,248,252,0.50)] hover:border-[var(--border-strong)] hover:bg-[var(--glass-hover-bg)] dark:bg-[rgba(9,16,28,0.42)]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <Icon className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      {card.ext}
                    </span>
                  </div>
                  <div className="font-medium text-[var(--text-primary)]">{card.title}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{card.desc}</div>
                </button>
              );
            })}
          </div>

          {/* Document Options */}
          {(format === 'pdf' || format === 'docx') && (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] p-3 dark:bg-[rgba(9,16,28,0.46)]">
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span>Include line numbers</span>
                <input
                  type="checkbox"
                  checked={includeLineNumbers}
                  onChange={(e) => setIncludeLineNumbers(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span>Include compiler stdout/stderr</span>
                <input
                  type="checkbox"
                  checked={includeCompilerOutput}
                  onChange={(e) => setIncludeCompilerOutput(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span>Force Light Print-Safe theme</span>
                <input
                  type="checkbox"
                  checked={forceLightTheme}
                  onChange={(e) => setForceLightTheme(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            </div>
          )}

          {statusMessage && (
            <div
              data-testid="export-status-success"
              className="flex items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--status-success)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-success)_10%,transparent)] px-2.5 py-2 text-[var(--status-success)]"
            >
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-[color-mix(in_srgb,var(--status-error)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)] px-2.5 py-2 text-[var(--status-error)]"
            >
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-subtle)] bg-[rgba(236,242,250,0.50)] px-4 py-3 dark:bg-[rgba(16,23,34,0.42)]">
          <button
            type="button"
            onClick={onClose}
            className="v3-interactive min-h-[44px] rounded-lg border bg-[rgba(244,248,252,0.62)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] dark:bg-[rgba(210,232,255,0.06)] md:min-h-[34px]"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="export-download-btn"
            disabled={exporting || selectedFiles.length === 0}
            className="v3-run-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:opacity-45 md:min-h-[34px]"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{exporting ? 'Generating...' : `Download ${format.toUpperCase()}`}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
