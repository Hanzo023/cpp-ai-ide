import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileCode,
  FileText,
  X,
} from 'lucide-react';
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
    title: 'Word / Google Docs',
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildGoogleDocsRichPayload(
  title: string,
  files: WorkspaceFile[],
  includeLineNumbers: boolean,
  includeCompilerOutput: boolean,
  compilerOutput: { stdout: string; stderr: string; exitCode: number | null }
): { html: string; plain: string } {
  const htmlParts: string[] = [
    `<div style="font-family: Arial, sans-serif; color: #14181F; line-height: 1.5;">`,
    `<h1 style="font-size: 18pt; margin: 0 0 12pt 0; color: #14181F;">${escapeHtml(title)}</h1>`,
  ];
  const plainParts: string[] = [title, '='.repeat(Math.min(title.length, 60)), ''];

  for (const file of files) {
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    const padWidth = String(lines.length).length;
    const formattedLines = includeLineNumbers
      ? lines.map((line, i) => `${String(i + 1).padStart(padWidth, ' ')} | ${line}`).join('\n')
      : lines.join('\n');

    htmlParts.push(
      `<h2 style="font-size: 12pt; margin: 14pt 0 6pt 0; color: #0E5A64; font-family: 'Courier New', monospace;">${escapeHtml(file.path)}</h2>`,
      `<pre style="background-color: #F7F8FA; border: 1px solid #D1D7E0; padding: 10pt; font-family: 'Courier New', monospace; font-size: 9.5pt; white-space: pre-wrap; margin: 0 0 12pt 0; color: #14181F;">${escapeHtml(formattedLines)}</pre>`
    );

    plainParts.push(`--- ${file.path} ---`, formattedLines, '');
  }

  if (includeCompilerOutput && (compilerOutput.stdout || compilerOutput.stderr)) {
    const outText = [
      compilerOutput.stdout ? `stdout:\n${compilerOutput.stdout}` : '',
      compilerOutput.stderr ? `stderr:\n${compilerOutput.stderr}` : '',
      compilerOutput.exitCode !== null ? `Exit code: ${compilerOutput.exitCode}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    htmlParts.push(
      `<h2 style="font-size: 12pt; margin: 14pt 0 6pt 0; color: #14181F;">Compiler Output</h2>`,
      `<pre style="background-color: #EEF1F4; border: 1px solid #D1D7E0; padding: 10pt; font-family: 'Courier New', monospace; font-size: 9.5pt; white-space: pre-wrap; margin: 0; color: #14181F;">${escapeHtml(outText)}</pre>`
    );
    plainParts.push('--- Compiler Output ---', outText, '');
  }

  htmlParts.push('</div>');
  return { html: htmlParts.join(''), plain: plainParts.join('\n') };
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
  const [copiedForDocs, setCopiedForDocs] = useState(false);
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
      setCopiedForDocs(false);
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

  const handleCopyForGoogleDocs = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    if (selectedFiles.length === 0) {
      setErrorMsg('Select at least one file to copy.');
      return;
    }

    const docTitle = fileName.trim() || 'C++ AI Studio Export';
    const { html, plain } = buildGoogleDocsRichPayload(
      docTitle,
      selectedFiles,
      includeLineNumbers,
      includeCompilerOutput,
      compilerOutput
    );

    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plain);
      } else {
        throw new Error('Clipboard access is unavailable in this browser.');
      }

      setCopiedForDocs(true);
      setStatusMessage(
        `Copied formatted document (${selectedFiles.length} file${selectedFiles.length === 1 ? '' : 's'}) — open docs.new and press Ctrl+V.`
      );
      window.setTimeout(() => setCopiedForDocs(false), 2500);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to copy formatted document to clipboard.'
      );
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
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onClose}
      />

      <form
        onSubmit={(e) => void handleExport(e)}
        className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-[14px] border border-[var(--border-raised)] text-[var(--text-primary)] shadow-overlay"
      >
        {/* 1. Card Header (matches ImportFileModal rhythm) */}
        <div className="v3-glass-modal-header flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--accent)]">
              <Download className="h-4 w-4" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                Export Document &amp; Archive
              </h2>
              <p className="truncate text-[12px] text-[var(--text-secondary)]">
                Download locally or copy formatted for Google Docs (zero OAuth required)
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close export dialog"
            data-testid="export-close-btn"
            onClick={onClose}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {/* 2. Output File Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-filename-input"
              className="block text-[12px] font-medium text-[var(--text-secondary)]"
            >
              Export file name
            </label>
            <div
              className={`flex items-center overflow-hidden rounded-[6px] border bg-[var(--bg-canvas)] transition-colors focus-within:border-[var(--accent)] ${
                filenameError
                  ? 'border-[var(--status-error)]'
                  : 'border-[var(--border-strong)]'
              }`}
            >
              <input
                ref={filenameInputRef}
                id="export-filename-input"
                type="text"
                data-testid="export-filename-input"
                value={fileName}
                onChange={(e) => handleFileNameChange(e.target.value)}
                placeholder="Enter output file name"
                aria-invalid={filenameError ? 'true' : 'false'}
                className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:py-1.5 md:text-[13px]"
              />
              <span className="shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 font-mono text-[11px] font-medium text-[var(--text-secondary)] md:py-1.5">
                {extensionBadge}
              </span>
            </div>
            {filenameError && (
              <p role="alert" className="text-[11px] text-[var(--status-error)]">
                {filenameError}
              </p>
            )}
          </div>

          {/* 3. Format Selector */}
          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
              Format
            </span>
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
                    className={`flex flex-col items-start gap-1 rounded-[10px] border p-3 text-left transition-colors duration-150 ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-subtle)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <Icon
                        className={`h-4 w-4 ${selected ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`}
                        strokeWidth={1.75}
                      />
                      <span className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)]">
                        {card.ext}
                      </span>
                    </div>
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      {card.title}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{card.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Instant Google Docs Row (Zero OAuth Verification) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-[var(--text-primary)]">
                Send straight to Google Docs
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Copies styled code blocks &amp; output — paste into a new Doc with Ctrl+V.
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="export-copy-gdocs-btn"
                disabled={selectedFiles.length === 0}
                onClick={() => void handleCopyForGoogleDocs()}
                className="v3-glass-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-45 md:min-h-[30px]"
              >
                {copiedForDocs ? (
                  <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={2} />
                ) : (
                  <ClipboardCopy className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>{copiedForDocs ? 'Copied' : 'Copy for Docs'}</span>
              </button>
              <a
                href="https://docs.new"
                target="_blank"
                rel="noopener noreferrer"
                className="v3-glass-btn inline-flex min-h-[36px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] font-medium text-[var(--accent)] md:min-h-[30px]"
              >
                <span>docs.new</span>
                <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
              </a>
            </div>
          </div>

          {/* 5. Workspace File Checklist */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-[var(--text-secondary)]">Files</span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  {selectedFiles.length} of {availableFiles.length} selected
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="export-select-all-btn"
                  disabled={availableFiles.length === 0}
                  onClick={handleSelectAll}
                  className="v3-glass-btn min-h-[36px] rounded-[6px] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 md:min-h-[26px]"
                >
                  Select all
                </button>
                <button
                  type="button"
                  data-testid="export-select-active-btn"
                  disabled={!activeFile}
                  onClick={handleSelectActiveOnly}
                  className="v3-glass-btn min-h-[36px] rounded-[6px] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 md:min-h-[26px]"
                >
                  Active only
                </button>
              </div>
            </div>

            <div className="max-h-36 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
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
                      className={`flex min-h-[40px] cursor-pointer items-center gap-2.5 px-3 py-1.5 transition-colors hover:bg-[var(--bg-hover)] md:min-h-[32px] ${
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
                        className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--text-primary)]"
                        title={file.path}
                      >
                        {file.path}
                      </span>
                      {isActive && (
                        <span className="shrink-0 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-secondary)]">
                          active
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* 6. Document Options */}
          {(format === 'pdf' || format === 'docx') && (
            <div className="divide-y divide-[var(--border-subtle)] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3">
              <label className="flex min-h-[38px] cursor-pointer items-center justify-between gap-2 py-2 text-[12px]">
                <span>Include line numbers</span>
                <input
                  type="checkbox"
                  checked={includeLineNumbers}
                  onChange={(e) => setIncludeLineNumbers(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex min-h-[38px] cursor-pointer items-center justify-between gap-2 py-2 text-[12px]">
                <span>Include compiler stdout/stderr</span>
                <input
                  type="checkbox"
                  checked={includeCompilerOutput}
                  onChange={(e) => setIncludeCompilerOutput(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <label className="flex min-h-[38px] cursor-pointer items-center justify-between gap-2 py-2 text-[12px]">
                <span>Force light print-safe theme</span>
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
              className="flex items-center gap-2 rounded-[6px] border border-[color-mix(in_srgb,var(--status-success)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-success)_12%,transparent)] px-3 py-2 text-[12px] text-[var(--status-success)]"
            >
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
              <span>{statusMessage}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-[6px] border border-[color-mix(in_srgb,var(--status-error)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-error)_12%,transparent)] px-3 py-2 text-[12px] text-[var(--status-error)]"
            >
              {errorMsg}
            </div>
          )}
        </div>

        {/* 7. Footer */}
        <div className="v3-glass-modal-header flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="v3-glass-btn min-h-[40px] rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] md:min-h-[34px]"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="export-download-btn"
            disabled={exporting || selectedFiles.length === 0}
            className="v3-glass-primary-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] px-3.5 py-1.5 text-[13px] font-medium disabled:opacity-45 md:min-h-[34px]"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span>{exporting ? 'Generating…' : `Download ${format.toUpperCase()}`}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
