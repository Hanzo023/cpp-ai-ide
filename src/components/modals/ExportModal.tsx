import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileCode,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  Terminal,
  X,
} from 'lucide-react';
import type { ExportFormat, WorkspaceFile } from '@shared/types';
import { SettingsCheckbox } from '@/components/modals/settings/SettingsPrimitives';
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

const FORMAT_ITEMS: Array<{
  id: ExportFormat;
  title: string;
  shortTitle: string;
  ext: string;
  desc: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  {
    id: 'pdf',
    title: 'PDF Document',
    shortTitle: 'PDF',
    ext: '.pdf',
    desc: 'Print-ready A4 document with formatted source code and optional compiler output.',
    icon: FileText,
  },
  {
    id: 'docx',
    title: 'Word Document',
    shortTitle: 'DOCX',
    ext: '.docx',
    desc: 'Editable OOXML document that opens cleanly in Microsoft Word and Google Docs.',
    icon: FileSpreadsheet,
  },
  {
    id: 'zip',
    title: 'Workspace ZIP',
    shortTitle: 'ZIP',
    ext: '.zip',
    desc: 'Compressed archive preserving all selected files and folder paths.',
    icon: Archive,
  },
  {
    id: 'raw',
    title: 'Raw Source File',
    shortTitle: 'Source',
    ext: 'src',
    desc: 'Direct plain-text download of your C++ source file(s) without formatting wrappers.',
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getByteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

function estimateOutputBytes(
  format: ExportFormat,
  rawBytes: number,
  fileCount: number,
  includeOutputBytes: number
): number {
  if (fileCount === 0) return 0;
  const contentBytes = rawBytes + includeOutputBytes;
  switch (format) {
    case 'pdf':
      return Math.max(3200, Math.round(contentBytes * 2.1 + 2400 * fileCount));
    case 'docx':
      return Math.max(4800, Math.round(contentBytes * 1.45 + 3600));
    case 'zip':
      return Math.max(256, Math.round(rawBytes * 0.58 + 140 * fileCount));
    case 'raw':
      return rawBytes;
  }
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

interface SwitchRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

const SwitchRow: React.FC<SwitchRowProps> = ({ label, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-3 py-2.5">
    <div className="min-w-0">
      <div className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">{label}</div>
      {description && (
        <div className="mt-0.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
          {description}
        </div>
      )}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="v3-glass-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-150 before:absolute before:-inset-2.5 before:content-[''] md:before:hidden"
    >
      <span
        className={`pointer-events-none inline-block h-[18px] w-[18px] rounded-full shadow-sm transition-transform duration-150 ease-out ${
          checked
            ? 'translate-x-5 bg-[var(--accent-fg)]'
            : 'translate-x-0 bg-[var(--text-secondary)]'
        }`}
      />
    </button>
  </div>
);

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

  const fileByteSizes = useMemo(() => {
    const map = new Map<string, number>();
    for (const file of availableFiles) {
      map.set(file.path, getByteSize(file.content));
    }
    return map;
  }, [availableFiles]);

  const metrics = useMemo(() => {
    let rawBytes = 0;
    let totalLines = 0;
    for (const file of selectedFiles) {
      rawBytes += fileByteSizes.get(file.path) ?? 0;
      totalLines += file.content ? file.content.split(/\r?\n/).length : 0;
    }
    const outputBytes =
      includeCompilerOutput && (compilerOutput.stdout || compilerOutput.stderr)
        ? getByteSize(compilerOutput.stdout) + getByteSize(compilerOutput.stderr)
        : 0;
    const estimatedBytes = estimateOutputBytes(
      format,
      rawBytes,
      selectedFiles.length,
      outputBytes
    );
    return { rawBytes, totalLines, estimatedBytes };
  }, [selectedFiles, fileByteSizes, includeCompilerOutput, compilerOutput, format]);

  if (!open) return null;

  const activeFormatMeta =
    FORMAT_ITEMS.find((item) => item.id === format) ?? FORMAT_ITEMS[0];
  const hasCompilerOutput = Boolean(compilerOutput.stdout || compilerOutput.stderr);
  const previewFile = selectedFiles[0] ?? null;
  const previewLines = previewFile
    ? previewFile.content.replace(/\r\n/g, '\n').split('\n').slice(0, 7)
    : [];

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
  const resolvedOutputName =
    format === 'raw'
      ? selectedFiles.length > 1
        ? `${selectedFiles.length} source files`
        : fileName.trim() || 'source.cpp'
      : `${fileName.trim() || 'export'}.${format}`;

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
        className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(820px,calc(100vw-16px))] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] text-[var(--text-primary)] shadow-overlay md:flex-row"
      >
        {/* Left Pane: Format Rail + Live Output Preview */}
        <aside className="flex shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] md:w-[272px] md:border-b-0 md:border-r">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
                <Download className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                  Export Studio
                </h2>
                <p className="truncate text-[12px] text-[var(--text-secondary)]">
                  Local downloads &amp; Docs
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close export dialog"
              onClick={onClose}
              className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] md:hidden"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Format Navigation Rail */}
          <div className="grid grid-cols-2 gap-1.5 p-3 md:flex md:flex-col md:gap-1">
            {FORMAT_ITEMS.map((item) => {
              const Icon = item.icon;
              const selected = format === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`export-format-${item.id}`}
                  onClick={() => handleFormatChange(item.id)}
                  className={`relative flex min-h-[44px] items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-left transition-colors duration-150 md:min-h-[34px] ${
                    selected
                      ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                      : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-full bg-[var(--accent)]"
                    />
                  )}
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        selected ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="truncate text-[12px] font-medium">
                      {item.title}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                    {item.ext}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Live Output Preview (desktop rail footer) */}
          <div className="mt-auto hidden flex-col gap-2 border-t border-[var(--border-subtle)] p-3 md:flex">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                Live preview
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {selectedFiles.length === 0
                  ? '0 B'
                  : `${format === 'raw' ? '' : '~'}${formatBytes(metrics.estimatedBytes)}`}
              </span>
            </div>

            {format === 'zip' ? (
              <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px]">
                <div className="mb-1.5 flex items-center gap-1.5 text-[var(--accent)]">
                  <FolderArchive className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="truncate font-medium">{resolvedOutputName}</span>
                </div>
                <div className="space-y-1 border-l border-[var(--border-subtle)] pl-2.5">
                  {selectedFiles.length === 0 ? (
                    <div className="text-[var(--text-muted)]">No files selected</div>
                  ) : (
                    <>
                      {selectedFiles.slice(0, 5).map((file) => (
                        <div
                          key={file.path}
                          className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                        >
                          <span className="truncate">{file.path}</span>
                          <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                            {formatBytes(fileByteSizes.get(file.path) ?? 0)}
                          </span>
                        </div>
                      ))}
                      {selectedFiles.length > 5 && (
                        <div className="text-[var(--text-muted)]">
                          +{selectedFiles.length - 5} more files
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div
                className={`overflow-hidden rounded-[8px] border p-2.5 font-mono text-[11.5px] leading-[1.45] transition-colors duration-150 ${
                  (format === 'pdf' || format === 'docx') && forceLightTheme
                    ? 'border-[#D1D7E0] bg-[#FFFFFF] text-[#14181F]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                <div
                  className={`mb-1.5 flex items-center justify-between border-b pb-1 text-[11.5px] font-semibold ${
                    (format === 'pdf' || format === 'docx') && forceLightTheme
                      ? 'border-[#E4E8EE] text-[#0E5A64]'
                      : 'border-[var(--border-subtle)] text-[var(--accent)]'
                  }`}
                >
                  <span className="truncate">
                    {previewFile ? previewFile.path : 'No file selected'}
                  </span>
                  {selectedFiles.length > 1 && (
                    <span className="ml-1.5 shrink-0 font-normal tabular-nums opacity-70">
                      +{selectedFiles.length - 1}
                    </span>
                  )}
                </div>
                <div className="space-y-0.5 overflow-hidden">
                  {previewLines.length === 0 ? (
                    <div className="opacity-50">{'// Empty or unselected'}</div>
                  ) : (
                    previewLines.map((line, idx) => {
                      const lineNumber = idx + 1;
                      return (
                        <div
                          key={`${previewFile?.path ?? 'preview'}-L${lineNumber}`}
                          className="flex gap-1.5 truncate"
                        >
                          {(format === 'pdf' || format === 'docx') && includeLineNumbers && (
                            <span className="w-3 shrink-0 select-none text-right tabular-nums opacity-45">
                              {lineNumber}
                            </span>
                          )}
                          <span className="truncate opacity-85">{line || ' '}</span>
                        </div>
                      );
                    })
                  )}
                </div>
                {(format === 'pdf' || format === 'docx') && includeCompilerOutput && (
                  <div
                    className={`mt-2 flex items-center gap-1 rounded-[4px] border px-1.5 py-1 text-[11px] ${
                      forceLightTheme
                        ? 'border-[#D1D7E0] bg-[#F7F8FA] text-[#4A5463]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Terminal className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">
                      {hasCompilerOutput
                        ? (compilerOutput.stdout || compilerOutput.stderr).split('\n')[0]
                        : 'Compiler output attached when present'}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
              <span>
                {selectedFiles.length} file{selectedFiles.length === 1 ? '' : 's'}
              </span>
              <span>{metrics.totalLines} lines</span>
            </div>
          </div>
        </aside>

        {/* Right Pane: Configuration + Actions */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-surface)]">
          {/* Header */}
          <div className="v3-glass-modal-header flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
                  {activeFormatMeta.title}
                </h3>
                <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                  {selectedFiles.length} file{selectedFiles.length === 1 ? '' : 's'} ·{' '}
                  {format === 'raw' ? '' : '~'}
                  {formatBytes(metrics.estimatedBytes)}
                </span>
              </div>
              <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                {activeFormatMeta.desc}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close export dialog"
              data-testid="export-close-btn"
              onClick={onClose}
              className="vesper-icon-ghost hidden h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] md:inline-flex"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[var(--bg-surface)] px-5 py-4 text-xs">
            {/* Output File Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="export-filename-input"
                className="block text-[12px] font-medium text-[var(--text-secondary)]"
              >
                Output file name
              </label>
              <div
                className={`flex items-center overflow-hidden rounded-[8px] border bg-[var(--bg-canvas)] transition-colors duration-150 focus-within:border-[var(--accent)] ${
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
                <span className="shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 font-mono text-[12px] font-medium text-[var(--text-secondary)] md:py-1.5">
                  {extensionBadge}
                </span>
              </div>
              {filenameError && (
                <p role="alert" className="text-[12px] text-[var(--status-error)]">
                  {filenameError}
                </p>
              )}
            </div>

            {/* Workspace Files */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                    Files to include
                  </span>
                  <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                    {selectedFiles.length} / {availableFiles.length}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="export-select-all-btn"
                    disabled={availableFiles.length === 0}
                    onClick={handleSelectAll}
                    className="v3-glass-btn min-h-[44px] rounded-[6px] px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 md:min-h-[26px] md:px-2"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    data-testid="export-select-active-btn"
                    disabled={!activeFile}
                    onClick={handleSelectActiveOnly}
                    className="v3-glass-btn min-h-[44px] rounded-[6px] px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 md:min-h-[26px] md:px-2"
                  >
                    Active only
                  </button>
                </div>
              </div>

              <div className="max-h-40 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                {availableFiles.length === 0 ? (
                  <div className="px-3 py-2.5 text-[12px] text-[var(--text-muted)]">
                    No workspace files available.
                  </div>
                ) : (
                  availableFiles.map((file, index) => {
                    const isChecked = selectedPaths.includes(file.path);
                    const isActive = activeFile?.path === file.path;
                    const bytes = fileByteSizes.get(file.path) ?? 0;
                    return (
                      <label
                        key={file.path}
                        className={`flex min-h-[40px] cursor-pointer items-center gap-2.5 px-3 py-1.5 transition-colors duration-150 hover:bg-[var(--bg-hover)] md:min-h-[34px] ${
                          isChecked ? 'bg-[var(--bg-active-row)]' : ''
                        }`}
                      >
                        <SettingsCheckbox
                          testId={`export-file-checkbox-${index}`}
                          ariaLabel={`Select ${file.path}`}
                          checked={isChecked}
                          onChange={() => handleToggleFile(file.path)}
                        />
                        <span
                          className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--text-primary)]"
                          title={file.path}
                        >
                          {file.path}
                        </span>
                        {isActive && (
                          <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--accent)]">
                            active
                          </span>
                        )}
                        <span className="shrink-0 font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                          {formatBytes(bytes)}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Document Formatting Switches */}
            {(format === 'pdf' || format === 'docx') && (
              <div className="divide-y divide-[var(--border-subtle)] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5">
                <SwitchRow
                  label="Include line numbers"
                  description="Adds a monospace gutter beside each source line."
                  checked={includeLineNumbers}
                  onChange={setIncludeLineNumbers}
                />
                <SwitchRow
                  label="Include compiler stdout / stderr"
                  description={
                    hasCompilerOutput
                      ? 'Appends the latest run output below your source code.'
                      : 'No console output yet — will attach automatically after a run.'
                  }
                  checked={includeCompilerOutput}
                  onChange={setIncludeCompilerOutput}
                />
                <SwitchRow
                  label="Force light print-safe theme"
                  description="Uses crisp black-on-white pages for printing and submission."
                  checked={forceLightTheme}
                  onChange={setForceLightTheme}
                />
              </div>
            )}

            {/* Instant Google Docs Strip (Zero OAuth Verification) */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-[var(--text-primary)]">
                  Send to Google Docs
                </div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  Copies formatted code &amp; output — paste straight into a Doc with Ctrl+V.
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  data-testid="export-copy-gdocs-btn"
                  disabled={selectedFiles.length === 0}
                  onClick={() => void handleCopyForGoogleDocs()}
                  className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-45 md:min-h-[30px]"
                >
                  {copiedForDocs ? (
                    <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={1.75} />
                  ) : (
                    <ClipboardCopy className="h-3.5 w-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedForDocs ? 'Copied' : 'Copy for Docs'}</span>
                </button>
                <a
                  href="https://docs.new"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] font-medium text-[var(--accent)] md:min-h-[30px]"
                >
                  <span>docs.new</span>
                  <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                </a>
              </div>
            </div>

            {statusMessage && (
              <div
                data-testid="export-status-success"
                className="flex items-center gap-2 rounded-[6px] border border-[color-mix(in_srgb,var(--status-success)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-success)_12%,transparent)] px-3 py-2 text-[12px] text-[var(--status-success)]"
              >
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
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

          {/* Footer */}
          <div className="v3-glass-modal-header flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
            <span className="hidden min-w-0 truncate font-mono text-[12px] text-[var(--text-muted)] sm:inline">
              {selectedFiles.length === 0 ? 'Select at least one file' : resolvedOutputName}
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="v3-glass-btn min-h-[44px] rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] md:min-h-[34px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="export-download-btn"
                disabled={exporting || selectedFiles.length === 0}
                className="v3-glass-primary-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-4 py-1.5 text-[13px] font-medium disabled:opacity-45 md:min-h-[34px]"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>
                  {exporting ? 'Generating…' : `Download ${activeFormatMeta.shortTitle}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
