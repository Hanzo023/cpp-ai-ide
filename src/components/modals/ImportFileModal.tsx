import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  CloudUpload,
  Copy,
  FilePlus2,
  Link2,
  Loader2,
  ScanText,
  Trash2,
  X,
} from 'lucide-react';
import type { SupportedLanguageId, WorkspaceFileInput } from '@shared/types';
import {
  extractCppWithUserByok,
  importFromDriveUrl,
  importLocalFile,
  type ImportConfidence,
  type ImportedCodeItem,
  type ImportProgress,
} from '@/services/fileImportService';
import { getActiveApiKey } from '@/storage/cryptoVault';

export interface SyntaxCheckPreviewResult {
  ok: boolean;
  diagnostics: Array<{ line: number; message: string; severity: string }>;
}

export interface ImportFileModalProps {
  open: boolean;
  initialFiles?: File[];
  initialImageBlob?: Blob | null;
  initialDriveUrl?: string;
  onClose: () => void;
  onInsertFiles: (files: WorkspaceFileInput[]) => Promise<void>;
  onCheckSyntax?: (
    code: string,
    language: SupportedLanguageId
  ) => Promise<SyntaxCheckPreviewResult>;
}

interface ReviewItem extends ImportedCodeItem {
  id: string;
  sizeBytes: number;
  thumbnailUrl?: string;
  sourceBlob?: Blob;
  sourceMimeType?: string;
  added?: boolean;
  checkingSyntax?: boolean;
  syntaxResult?: SyntaxCheckPreviewResult;
}

interface QueueRow {
  id: string;
  filename: string;
  sizeBytes: number;
  status: 'parsing' | 'error';
  stage?: string;
  percent?: number;
  error?: string;
}

const ACCEPTED_FILES =
  '.cpp,.cc,.cxx,.c,.h,.hpp,.py,.js,.ts,.sql,.html,.css,.txt,.md,.zip,.docx,.pdf,.png,.jpg,.jpeg,.webp';

const CONFIDENCE_META: Record<
  ImportConfidence,
  { label: string; className: string }
> = {
  exact: {
    label: 'Exact',
    className:
      'border-[color-mix(in_srgb,var(--status-success)_45%,var(--border-subtle))] text-[var(--status-success)] bg-[color-mix(in_srgb,var(--status-success)_10%,transparent)]',
  },
  heuristic: {
    label: 'Heuristic',
    className:
      'border-[color-mix(in_srgb,var(--status-warning)_45%,var(--border-subtle))] text-[var(--status-warning)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)]',
  },
  ocr: {
    label: 'OCR',
    className:
      'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]',
  },
  ai_byok: {
    label: 'AI BYOK',
    className:
      'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-active-row)]',
  },
};

function makeItemId(prefix = 'imp'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isImageFile(file: File | Blob): boolean {
  if (file.type.startsWith('image/')) return true;
  if ('name' in file && typeof file.name === 'string') {
    return /\.(png|jpe?g|webp)$/i.test(file.name);
  }
  return false;
}

function blobToFile(blob: Blob, fallbackName = 'pasted-screenshot.png'): File {
  const ext = blob.type.includes('jpeg')
    ? 'jpg'
    : blob.type.includes('webp')
      ? 'webp'
      : 'png';
  const name = fallbackName.includes('.') ? fallbackName : `pasted-screenshot.${ext}`;
  return new File([blob], name, { type: blob.type || `image/${ext}` });
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizeImportFilename(rawFilename: string, fallback = 'imported.cpp'): string {
  const normalized = (rawFilename ?? '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:+/, '')
    .replace(/^\/+/, '');

  const segments = normalized
    .split('/')
    .map((seg) => seg.replace(/^[A-Za-z]:+/, '').replace(/[:*?"<>|]/g, '').trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');

  const leaf = segments.pop();
  if (!leaf || leaf === '.' || leaf === '..') {
    return fallback;
  }
  return leaf;
}

function getFileTypeBadge(filename: string): string {
  const base = sanitizeImportFilename(filename, 'file');
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return 'FILE';
  return base.slice(dot + 1, dot + 5).toUpperCase();
}

function estimateUtf8Bytes(text: string): number {
  try {
    return new Blob([text]).size;
  } catch {
    return text.length;
  }
}

export const ImportFileModal: React.FC<ImportFileModalProps> = ({
  open,
  initialFiles,
  initialImageBlob,
  initialDriveUrl,
  onClose,
  onInsertFiles,
  onCheckSyntax,
}) => {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [queueRows, setQueueRows] = useState<QueueRow[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [driveUrl, setDriveUrl] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [insertingAll, setInsertingAll] = useState(false);

  // Optional user-BYOK Gemini vision re-scan
  const [byokOpen, setByokOpen] = useState(false);
  const [vaultKeyAvailable, setVaultKeyAvailable] = useState(false);
  const [inlineApiKey, setInlineApiKey] = useState('');
  const [byokBusy, setByokBusy] = useState(false);
  const [byokError, setByokError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlsRef = useRef<Set<string>>(new Set());
  const copyTimerRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);

  const revokeAllUrls = useCallback(() => {
    for (const url of urlsRef.current) {
      URL.revokeObjectURL(url);
    }
    urlsRef.current.clear();
  }, []);

  const createTrackedUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    urlsRef.current.add(url);
    return url;
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  // Check if user has saved their own Gemini key in IndexedDB Vault
  useEffect(() => {
    if (!open) return;
    let active = true;
    void getActiveApiKey('gemini')
      .then((key) => {
        if (active) setVaultKeyAvailable(Boolean(key && key.trim()));
      })
      .catch(() => {
        if (active) setVaultKeyAvailable(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const appendImportedItems = useCallback(
    (
      imported: ImportedCodeItem[],
      options?: { sourceBlob?: Blob; sourceMimeType?: string; fallbackSizeBytes?: number }
    ) => {
      if (imported.length === 0) return;
      const thumbnailUrl =
        options?.sourceBlob && isImageFile(options.sourceBlob)
          ? createTrackedUrl(options.sourceBlob)
          : undefined;
      const mapped: ReviewItem[] = imported.map((entry) => ({
        ...entry,
        id: makeItemId('imp'),
        sizeBytes:
          options?.sourceBlob && imported.length === 1
            ? options.sourceBlob.size
            : imported.length === 1 && options?.fallbackSizeBytes
              ? options.fallbackSizeBytes
              : estimateUtf8Bytes(entry.content),
        thumbnailUrl,
        sourceBlob: options?.sourceBlob,
        sourceMimeType: options?.sourceMimeType,
      }));
      setItems((prev) => [...prev, ...mapped]);
      setExpandedId((curr) => curr ?? mapped[0].id);
    },
    [createTrackedUrl]
  );

  const processFiles = useCallback(
    async (fileList: File[]) => {
      if (fileList.length === 0) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setBusy(true);
      setErrorMsg(null);
      setByokError(null);

      try {
        for (const file of fileList) {
          if (controller.signal.aborted) break;
          const rowId = makeItemId('row');
          setQueueRows((prev) => [
            ...prev,
            {
              id: rowId,
              filename: file.name,
              sizeBytes: file.size,
              status: 'parsing',
              stage: 'Parsing…',
            },
          ]);

          try {
            const imported = await importLocalFile(file, {
              signal: controller.signal,
              onProgress: (p: ImportProgress) => {
                setQueueRows((prev) =>
                  prev.map((row) =>
                    row.id === rowId
                      ? { ...row, stage: p.stage, percent: p.percent }
                      : row
                  )
                );
              },
            });
            setQueueRows((prev) => prev.filter((row) => row.id !== rowId));
            if (!controller.signal.aborted) {
              appendImportedItems(imported, {
                sourceBlob: isImageFile(file) ? file : undefined,
                sourceMimeType: file.type || (isImageFile(file) ? 'image/png' : undefined),
                fallbackSizeBytes: file.size,
              });
            }
          } catch (err) {
            if (controller.signal.aborted) {
              setQueueRows((prev) => prev.filter((row) => row.id !== rowId));
              break;
            }
            const message = err instanceof Error ? err.message : 'Failed to parse file.';
            setQueueRows((prev) =>
              prev.map((row) =>
                row.id === rowId
                  ? { ...row, status: 'error', error: message, stage: undefined, percent: undefined }
                  : row
              )
            );
          }
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setBusy(false);
      }
    },
    [appendImportedItems]
  );

  const handleFetchDrive = useCallback(
    async (rawUrl?: string) => {
      const targetUrl = (rawUrl ?? driveUrl).trim();
      if (!targetUrl) {
        setErrorMsg('Paste a public Google Drive share link first.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const rowId = makeItemId('drv');
      setBusy(true);
      setErrorMsg(null);
      setByokError(null);
      setQueueRows((prev) => [
        ...prev,
        {
          id: rowId,
          filename: 'Google Drive link',
          sizeBytes: 0,
          status: 'parsing',
          stage: 'Fetching from Google Drive…',
        },
      ]);

      try {
        const imported = await importFromDriveUrl(targetUrl, {
          signal: controller.signal,
          onProgress: (p: ImportProgress) => {
            setQueueRows((prev) =>
              prev.map((row) =>
                row.id === rowId
                  ? { ...row, stage: p.stage, percent: p.percent }
                  : row
              )
            );
          },
        });
        setQueueRows((prev) => prev.filter((row) => row.id !== rowId));
        if (!controller.signal.aborted) {
          appendImportedItems(imported);
        }
      } catch (err) {
        if (controller.signal.aborted) {
          setQueueRows((prev) => prev.filter((row) => row.id !== rowId));
          return;
        }
        const message = err instanceof Error ? err.message : 'Could not fetch Google Drive link.';
        setQueueRows((prev) =>
          prev.map((row) =>
            row.id === rowId
              ? { ...row, status: 'error', error: message, stage: undefined, percent: undefined }
              : row
          )
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setBusy(false);
      }
    },
    [appendImportedItems, driveUrl]
  );

  // Trigger initial props when modal transitions open
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setErrorMsg(null);
      setByokError(null);
      setDriveUrl(initialDriveUrl ?? '');
      if (initialFiles && initialFiles.length > 0) {
        void processFiles(initialFiles);
      } else if (initialImageBlob) {
        void processFiles([blobToFile(initialImageBlob)]);
      } else if (initialDriveUrl && initialDriveUrl.trim()) {
        void handleFetchDrive(initialDriveUrl.trim());
      }
    }
    if (!open && wasOpenRef.current) {
      abortRef.current?.abort();
      abortRef.current = null;
      setBusy(false);
      setDragActive(false);
      setItems([]);
      setQueueRows([]);
      setExpandedId(null);
      setInlineApiKey('');
      setByokOpen(false);
      setByokError(null);
      revokeAllUrls();
    }
    wasOpenRef.current = open;
  }, [open, initialFiles, initialImageBlob, initialDriveUrl, processFiles, handleFetchDrive, revokeAllUrls]);

  // Listen for Ctrl+V / Cmd+V screenshot paste & Escape while modal is open
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const clipItems = e.clipboardData?.items;
      if (!clipItems) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(clipItems)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            imageFiles.push(blobToFile(blob));
          }
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void processFiles(imageFiles);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, processFiles]);

  if (!open) return null;

  const handlePasteButtonClick = async () => {
    setErrorMsg(null);
    if (!navigator.clipboard?.read) {
      setErrorMsg('Press Ctrl+V (or Cmd+V) directly to paste a screenshot from your clipboard.');
      return;
    }
    try {
      const clipItems = await navigator.clipboard.read();
      const imageFiles: File[] = [];
      for (const item of clipItems) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          imageFiles.push(blobToFile(blob));
        }
      }
      if (imageFiles.length === 0) {
        setErrorMsg('No image found in clipboard. Copy a screenshot and try again.');
        return;
      }
      void processFiles(imageFiles);
    } catch {
      setErrorMsg('Clipboard access denied. Press Ctrl+V (or Cmd+V) to paste your screenshot.');
    }
  };

  const handleRemoveQueueRow = (row: QueueRow) => {
    if (row.status === 'parsing') {
      abortRef.current?.abort();
    }
    setQueueRows((prev) => prev.filter((r) => r.id !== row.id));
  };

  const handleRemoveItem = (item: ReviewItem) => {
    setItems((prev) => {
      const remaining = prev.filter((it) => it.id !== item.id);
      if (
        item.thumbnailUrl &&
        !remaining.some((it) => it.thumbnailUrl === item.thumbnailUrl)
      ) {
        URL.revokeObjectURL(item.thumbnailUrl);
        urlsRef.current.delete(item.thumbnailUrl);
      }
      if (expandedId === item.id) {
        setExpandedId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
  };

  const handleCopyItem = async (item: ReviewItem) => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(item.content);
      setCopiedId(item.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedId(null);
      }, 1500);
    } catch {
      setErrorMsg('Failed to copy code to clipboard.');
    }
  };

  const handleCheckItemSyntax = async (item: ReviewItem) => {
    if (!onCheckSyntax) return;
    setItems((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, checkingSyntax: true } : it))
    );
    try {
      const result = await onCheckSyntax(item.content, item.language);
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id ? { ...it, checkingSyntax: false, syntaxResult: result } : it
        )
      );
    } catch (err) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                checkingSyntax: false,
                syntaxResult: {
                  ok: false,
                  diagnostics: [
                    {
                      line: 1,
                      severity: 'error',
                      message: err instanceof Error ? err.message : 'Syntax check failed.',
                    },
                  ],
                },
              }
            : it
        )
      );
    }
  };

  const handleAddItem = async (item: ReviewItem) => {
    const safeName = sanitizeImportFilename(item.filename, 'imported.cpp');
    await onInsertFiles([
      {
        name: safeName,
        content: item.content,
      },
    ]);
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, added: true } : it)));
  };

  const handleAddAll = async () => {
    const pending = items.filter((it) => !it.added);
    if (pending.length === 0) return;
    setInsertingAll(true);
    try {
      await onInsertFiles(
        pending.map((item) => ({
          name: sanitizeImportFilename(item.filename, 'imported.cpp'),
          content: item.content,
        }))
      );
      setItems((prev) => prev.map((it) => ({ ...it, added: true })));
    } finally {
      setInsertingAll(false);
    }
  };

  const handleByokScan = async (targetItem: ReviewItem) => {
    setByokError(null);
    if (!targetItem.sourceBlob) {
      setByokError('Upload or paste a screenshot first to run a Gemini Vision scan.');
      return;
    }

    let apiKey = inlineApiKey.trim();
    if (!apiKey && vaultKeyAvailable) {
      apiKey = (await getActiveApiKey('gemini'))?.trim() ?? '';
    }
    if (!apiKey) {
      setByokError('Enter your own Gemini API key (or save one in Settings → AI & Vault).');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setByokBusy(true);
    try {
      const code = await extractCppWithUserByok(targetItem.sourceBlob, {
        mimeType: targetItem.sourceMimeType || targetItem.sourceBlob.type || 'image/png',
        apiKey,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setItems((prev) =>
        prev.map((it) =>
          it.id === targetItem.id
            ? {
                ...it,
                content: code,
                confidence: 'ai_byok',
                warnings: [
                  'Extracted via your personal Gemini API key (direct browser request). Verify logic before running.',
                ],
                syntaxResult: undefined,
                added: false,
              }
            : it
        )
      );
      setExpandedId(targetItem.id);
    } catch (err) {
      if (!controller.signal.aborted) {
        setByokError(
          err instanceof Error ? err.message : 'Gemini Vision extraction failed.'
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setByokBusy(false);
    }
  };

  const pendingCount = items.filter((it) => !it.added).length;
  const expandedItem = items.find((it) => it.id === expandedId) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Upload files"
      data-testid="import-file-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close upload dialog"
        tabIndex={-1}
        className="absolute inset-0 cursor-default border-0 bg-[rgba(15,23,42,0.25)] p-0 backdrop-blur-[4px] dark:bg-[rgba(4,8,16,0.58)] [html.solid-mode_&]:bg-[rgba(15,23,42,0.45)] [html.solid-mode_&]:backdrop-blur-none dark:[html.solid-mode_&]:bg-[rgba(4,8,16,0.75)]"
        onClick={onClose}
      />

      <div className="v3-glass-chrome v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(640px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[var(--glass-border)] text-[var(--text-primary)] shadow-overlay">
        {/* 1. Card Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.55)] px-4 py-3.5 dark:bg-[rgba(16,23,34,0.45)]">
          <div className="flex min-w-0 items-center gap-3">
            <div className="vesper-icon-well flex h-9 w-9 shrink-0 items-center justify-center text-[var(--accent)]">
              <CloudUpload className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                Upload files
              </h2>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                Drop code, PDF, DOCX, ZIP, screenshots, or paste a Drive link
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close upload dialog"
            data-testid="import-close-btn"
            onClick={onClose}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Scrollable Card Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
          {/* 2. Dashed Dropzone Centerpiece */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const dropped = Array.from(e.dataTransfer.files ?? []);
              if (dropped.length > 0) {
                void processFiles(dropped);
              }
            }}
            data-testid="import-dropzone"
            className={`rounded-xl border border-dashed px-4 py-6 text-center transition-colors ${
              dragActive
                ? 'border-[var(--accent)] bg-[var(--bg-active-row)]'
                : 'border-[var(--border-strong)] bg-[rgba(244,248,252,0.52)] hover:border-[var(--accent)] dark:bg-[rgba(9,16,28,0.44)]'
            }`}
          >
            <div className="vesper-icon-well mx-auto mb-2.5 flex h-10 w-10 items-center justify-center text-[var(--text-secondary)]">
              <CloudUpload className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <div className="text-[13px] font-semibold text-[var(--text-primary)]">
              Choose a file or drag &amp; drop it here.
            </div>
            <p className="mx-auto mt-1 max-w-[460px] text-[11px] leading-4 text-[var(--text-secondary)]">
              .cpp, .c, .h, .py, .js, .ts, .txt, .md, .zip, .docx, .pdf, .png, .jpg, .webp — max 10 MB Drive / 20 MB ZIP
            </p>

            <div className="mt-4 flex flex-col items-center gap-2">
              <button
                type="button"
                data-testid="import-pick-file-btn"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="v3-interactive inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border bg-[rgba(244,248,252,0.68)] px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] disabled:opacity-50 dark:bg-[rgba(210,232,255,0.08)] md:min-h-[34px]"
              >
                <span>Browse File</span>
              </button>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-0.5 text-[11px]">
                <button
                  type="button"
                  data-testid="import-paste-btn"
                  disabled={busy}
                  onClick={() => void handlePasteButtonClick()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50 md:min-h-0"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Paste Screenshot</span>
                  <kbd className="vesper-kbd hidden sm:inline-flex">Ctrl+V</kbd>
                </button>
                <button
                  type="button"
                  data-testid="import-camera-btn"
                  disabled={busy}
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex min-h-[36px] items-center gap-1 text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50 md:hidden"
                >
                  <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Camera / Photo</span>
                </button>
              </div>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_FILES}
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (picked.length > 0) void processFiles(picked);
              }}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (picked.length > 0) void processFiles(picked);
              }}
            />
          </div>

          {/* 3. Compact Google Drive Link Row */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleFetchDrive();
            }}
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="relative flex min-w-0 flex-1 items-center">
              <Link2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                type="url"
                data-testid="import-drive-url-input"
                value={driveUrl}
                onChange={(e) => setDriveUrl(e.target.value)}
                disabled={busy}
                placeholder="Paste public Google Drive link…"
                className="min-h-[44px] w-full rounded-lg border border-[var(--border-strong)] bg-[rgba(255,255,255,0.68)] pl-8 pr-2.5 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 dark:bg-[rgba(9,16,28,0.58)] md:min-h-[34px] md:text-xs"
              />
            </div>
            <button
              type="submit"
              data-testid="import-drive-fetch-btn"
              disabled={busy || !driveUrl.trim()}
              className="v3-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border bg-[rgba(244,248,252,0.65)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] disabled:opacity-50 dark:bg-[rgba(210,232,255,0.08)] md:min-h-[34px]"
            >
              <span>Fetch</span>
            </button>
          </form>

          {/* Error Banner */}
          {errorMsg && (
            <div
              role="alert"
              data-testid="import-error-banner"
              className="flex items-start gap-2 rounded-md border border-[var(--status-error)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-3 py-2 text-[var(--status-error)]"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}

          {/* 4. Queued & Processed File List */}
          {(queueRows.length > 0 || items.length > 0) && (
            <div className="space-y-2" data-testid="import-file-list">
              {/* Active / Errored Queue Rows */}
              {queueRows.map((row) => {
                const badgeText = getFileTypeBadge(row.filename);
                const isErr = row.status === 'error';
                return (
                  <div
                    key={row.id}
                    data-testid={isErr ? 'import-row-error' : 'import-progress'}
                    className={`overflow-hidden rounded-md border bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] ${
                      isErr ? 'border-[var(--status-error)]' : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 px-3 py-2.5">
                      <div className="flex h-9 w-11 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.65)] dark:bg-[rgba(210,232,255,0.08)] font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
                        {badgeText}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--text-primary)]">
                          {row.filename}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums">
                          {row.sizeBytes > 0 && (
                            <>
                              <span className="text-[var(--text-muted)]">
                                {formatFileSize(row.sizeBytes)}
                              </span>
                              <span className="text-[var(--text-muted)]">•</span>
                            </>
                          )}
                          {isErr ? (
                            <span className="break-words text-[var(--status-error)]">
                              {row.error || 'Failed'}
                            </span>
                          ) : (
                            <span className="text-[var(--text-secondary)]">
                              {row.stage || 'Parsing…'}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {isErr ? (
                          <AlertTriangle className="h-4 w-4 text-[var(--status-error)]" />
                        ) : (
                          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${row.filename}`}
                          onClick={() => handleRemoveQueueRow(row)}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:h-7 md:w-7 md:min-h-0 md:min-w-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {!isErr && typeof row.percent === 'number' && (
                      <div className="h-0.5 w-full bg-[rgba(236,242,250,0.65)] dark:bg-[rgba(210,232,255,0.08)]">
                        <div
                          className="h-full bg-[var(--accent)] transition-all"
                          style={{ width: `${Math.min(100, Math.max(0, row.percent))}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Completed Extracted Rows */}
              {items.map((item) => {
                const badgeText = getFileTypeBadge(item.filename);
                const selected = item.id === expandedId;
                return (
                  <div
                    key={item.id}
                    data-testid="import-result-row"
                    className={`flex items-center gap-3 rounded-lg border bg-[rgba(244,248,252,0.58)] px-3 py-2.5 transition-all dark:bg-[rgba(9,16,28,0.46)] ${
                      selected
                        ? 'v3-active-pill border-[color-mix(in_srgb,var(--accent)_52%,var(--glass-pill-border))]'
                        : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(selected ? null : item.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="flex h-9 w-11 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.65)] dark:bg-[rgba(210,232,255,0.08)] font-mono text-[10px] font-semibold text-[var(--text-primary)]">
                        {badgeText}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--text-primary)]">
                          {item.filename}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums">
                          <span className="text-[var(--text-muted)]">
                            {formatFileSize(item.sizeBytes)}
                          </span>
                          <span className="text-[var(--text-muted)]">•</span>
                          <span className="font-medium text-[var(--status-success)]">
                            {item.added ? 'Added to workspace' : 'Completed'}
                          </span>
                          {item.warnings.length > 0 && (
                            <>
                              <span className="text-[var(--text-muted)]">•</span>
                              <span className="text-[var(--status-warning)]">
                                {item.warnings.length} warning{item.warnings.length > 1 ? 's' : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <CheckCircle2 className="h-4 w-4 text-[var(--status-success)]" />
                      <button
                        type="button"
                        aria-label={`Remove ${item.filename}`}
                        data-testid="import-remove-item-btn"
                        onClick={() => handleRemoveItem(item)}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:h-7 md:w-7 md:min-h-0 md:min-w-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Expanded Copyable Chat-Style Code Preview Card */}
          {expandedItem && (
            <div
              data-testid="import-result-card"
              className="overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)]"
            >
              {/* Preview Card Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.6)] px-3 py-2 dark:bg-[rgba(16,23,34,0.5)]">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="text"
                    aria-label="Imported file name"
                    value={expandedItem.filename}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === expandedItem.id
                            ? { ...it, filename: nextName, added: false }
                            : it
                        )
                      );
                    }}
                    className="min-h-[36px] min-w-0 max-w-[190px] flex-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-2 font-mono text-[16px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:min-h-[28px] md:text-xs"
                  />
                  <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                    {expandedItem.language}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${CONFIDENCE_META[expandedItem.confidence].className}`}
                  >
                    {CONFIDENCE_META[expandedItem.confidence].label}
                  </span>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="import-copy-btn"
                    onClick={() => void handleCopyItem(expandedItem)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
                  >
                    {copiedId === expandedItem.id ? (
                      <>
                        <Check className="h-3 w-3 text-[var(--status-success)]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  {onCheckSyntax && (
                    <button
                      type="button"
                      data-testid="import-check-syntax-btn"
                      disabled={expandedItem.checkingSyntax}
                      onClick={() => void handleCheckItemSyntax(expandedItem)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[28px]"
                    >
                      {expandedItem.checkingSyntax && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      <span>Check Syntax</span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="import-add-item-btn"
                    onClick={() => void handleAddItem(expandedItem)}
                    className="v3-run-btn inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-2.5 text-[11px] font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] md:min-h-[28px]"
                  >
                    {expandedItem.added ? (
                      <>
                        <Check className="h-3 w-3" />
                        <span>Added</span>
                      </>
                    ) : (
                      <>
                        <FilePlus2 className="h-3 w-3" />
                        <span>Add to Workspace</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Warnings */}
              {expandedItem.warnings.length > 0 && (
                <div className="space-y-0.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] text-[var(--status-warning)]">
                  {expandedItem.warnings.map((w, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Preview Content */}
              <div
                className={
                  expandedItem.thumbnailUrl
                    ? 'grid grid-cols-1 gap-3 p-3 sm:grid-cols-[180px_1fr]'
                    : 'p-3'
                }
              >
                {expandedItem.thumbnailUrl && (
                  <div className="overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <img
                      src={expandedItem.thumbnailUrl}
                      alt={`Preview of ${expandedItem.filename}`}
                      className="max-h-52 w-full object-contain"
                    />
                  </div>
                )}

                <div className="min-w-0 space-y-2">
                  <textarea
                    aria-label={`Code content for ${expandedItem.filename}`}
                    data-testid="import-code-textarea"
                    value={expandedItem.content}
                    onChange={(e) => {
                      const nextContent = e.target.value;
                      setItems((prev) =>
                        prev.map((it) =>
                          it.id === expandedItem.id
                            ? {
                                ...it,
                                content: nextContent,
                                sizeBytes: estimateUtf8Bytes(nextContent),
                                syntaxResult: undefined,
                                added: false,
                              }
                            : it
                        )
                      );
                    }}
                    rows={8}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    className="w-full resize-y rounded-lg border border-[var(--border-strong)] bg-[rgba(255,255,255,0.72)] p-2.5 font-mono text-[16px] leading-5 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none dark:bg-[rgba(9,16,28,0.58)] md:text-xs"
                  />

                  {expandedItem.syntaxResult && (
                    <div
                      data-testid="import-syntax-result"
                      className={`rounded border px-2.5 py-2 text-[11px] ${
                        expandedItem.syntaxResult.ok
                          ? 'border-[var(--status-success)] bg-[var(--bg-surface)] text-[var(--status-success)]'
                          : 'border-[var(--status-error)] bg-[var(--bg-surface)] text-[var(--status-error)]'
                      }`}
                    >
                      {expandedItem.syntaxResult.ok ? (
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Syntax check passed with no errors.</span>
                        </div>
                      ) : (
                        <ul className="space-y-0.5 font-mono tabular-nums">
                          {expandedItem.syntaxResult.diagnostics.slice(0, 6).map((d, i) => (
                            <li key={i}>
                              L{d.line} [{d.severity}]: {d.message}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Optional BYOK Gemini Vision Scan (only for screenshot/image items) */}
              {expandedItem.sourceBlob && (
                <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <button
                    type="button"
                    data-testid="import-byok-toggle"
                    onClick={() => setByokOpen((prev) => !prev)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[34px]"
                  >
                    <span className="flex items-center gap-1.5">
                      <ScanText className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>Tough photo? Use your own free Gemini key</span>
                    </span>
                    {byokOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    )}
                  </button>
                  {byokOpen && (
                    <div className="space-y-2 border-t border-[var(--border-subtle)] p-3">
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Direct browser request to Gemini using <strong>your own key</strong> (never uses any server key).
                        {vaultKeyAvailable && ' Leave blank to use your saved Vault key.'}
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="password"
                          data-testid="import-byok-key-input"
                          value={inlineApiKey}
                          onChange={(e) => setInlineApiKey(e.target.value)}
                          autoComplete="off"
                          placeholder={
                            vaultKeyAvailable
                              ? 'Using saved Vault key (or paste another key)'
                              : 'Paste your Gemini API key (AIza...)'
                          }
                          className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-2.5 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:min-h-[34px] md:text-xs"
                        />
                        <button
                          type="button"
                          data-testid="import-byok-scan-btn"
                          disabled={byokBusy}
                          onClick={() => void handleByokScan(expandedItem)}
                          className="v3-run-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:opacity-50 md:min-h-[34px]"
                        >
                          {byokBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Rescan</span>
                        </button>
                      </div>
                      {byokError && (
                        <div role="alert" className="text-[11px] text-[var(--status-error)]">
                          {byokError}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[rgba(236,242,250,0.50)] px-4 py-3 dark:bg-[rgba(16,23,34,0.42)]">
          <div className="text-[11px] text-[var(--text-secondary)]">
            {items.length > 0
              ? `${items.length} file${items.length > 1 ? 's' : ''} ready • ${pendingCount} not yet added`
              : busy
                ? 'Processing upload…'
                : 'No files added yet'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="v3-interactive min-h-[44px] rounded-lg border bg-[rgba(244,248,252,0.62)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] dark:bg-[rgba(210,232,255,0.06)] md:min-h-[34px]"
            >
              Close
            </button>
            {items.length > 1 && pendingCount > 0 && (
              <button
                type="button"
                data-testid="import-add-all-btn"
                disabled={insertingAll}
                onClick={() => void handleAddAll()}
                className="v3-run-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:opacity-50 md:min-h-[34px]"
              >
                <FilePlus2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Add All to Workspace ({pendingCount})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
