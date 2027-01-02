import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import type { WorkspaceFile } from '@shared/types';
import type {
  DeleteSyncScope,
  SyncActionSummary,
  SyncFileOverviewItem,
  SyncFileStatus,
  UseCloudSyncResult,
} from '@/hooks/useCloudSync';
import {
  DevicePlatformTile,
  SettingsCheckbox,
  formatRelativeTime,
  truncatePreview,
} from './SettingsPrimitives';

export interface SyncFileBrowserProps {
  cloudSync?: UseCloudSyncResult;
  localFiles: WorkspaceFile[];
  compact?: boolean;
  onActionFeedback?: (summary: SyncActionSummary) => void;
  onSavedToCloud?: (count: number) => void;
}

type StatusFilter = 'all' | 'local-only' | 'modified' | 'cloud-only';

interface PendingDeleteRequest {
  scope: DeleteSyncScope;
  items: SyncFileOverviewItem[];
}

const FILTER_OPTIONS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'local-only', label: 'Local' },
  { id: 'modified', label: 'Modified' },
  { id: 'cloud-only', label: 'Cloud' },
];

const STATUS_META: Record<SyncFileStatus, { label: string; className: string; dotClass: string }> = {
  synced: {
    label: 'Synced',
    className: 'text-[var(--text-muted)]',
    dotClass: 'bg-[var(--status-success)]',
  },
  modified: {
    label: 'Modified',
    className: 'text-[var(--status-warning)]',
    dotClass: 'bg-[var(--status-warning)]',
  },
  'local-only': {
    label: 'Local only',
    className: 'text-[var(--accent)]',
    dotClass: 'bg-[var(--accent)]',
  },
  'cloud-only': {
    label: 'Cloud only',
    className: 'text-[var(--text-secondary)]',
    dotClass: 'bg-[var(--text-secondary)]',
  },
};

function getOverviewItemKey(item: SyncFileOverviewItem): string {
  return item.path || item.id;
}

function buildFallbackOverview(localFiles: WorkspaceFile[]): SyncFileOverviewItem[] {
  return [...localFiles]
    .sort((a, b) => (a.path || a.name).localeCompare(b.path || b.name))
    .map((f) => ({
      id: f.id,
      name: f.name,
      path: f.path || f.name,
      language: f.language,
      status: 'local-only' as const,
      localFile: f,
      cloudFile: null,
      localSize: f.content.length,
      cloudSize: 0,
      cloudUpdatedAt: null,
      cloudUpdatedBy: null,
    }));
}

interface SyncDeleteConfirmModalProps {
  request: PendingDeleteRequest | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

const SyncDeleteConfirmModal: React.FC<SyncDeleteConfirmModalProps> = ({
  request,
  busy,
  onCancel,
  onConfirm,
}) => {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!request) return;
    const raf = window.requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [request, busy, onCancel]);

  if (!request || typeof document === 'undefined') return null;

  const isEverywhere = request.scope === 'local-and-cloud';
  const count = request.items.length;
  const title = isEverywhere ? 'Delete Local & Cloud' : 'Remove from Cloud';
  const ctaLabel = isEverywhere ? 'Delete Everywhere' : 'Remove Cloud Copy';

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sync-delete-confirm-title"
      aria-describedby="sync-delete-confirm-desc"
      data-testid="sync-delete-confirm-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Cancel deletion"
        onClick={() => {
          if (!busy) onCancel();
        }}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
      />

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(440px,calc(100vw-16px))] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] text-[var(--text-primary)] shadow-overlay">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                isEverywhere ? 'text-[var(--status-error)]' : 'text-[var(--status-warning)]'
              }`}
              strokeWidth={1.75}
            />
            <div className="min-w-0 flex-1 space-y-1">
              <h3
                id="sync-delete-confirm-title"
                className="font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] tabular-nums text-[var(--text-primary)]"
              >
                {title} ({count} {count === 1 ? 'file' : 'files'})
              </h3>
              <p
                id="sync-delete-confirm-desc"
                className="text-xs leading-5 text-[var(--text-secondary)]"
              >
                {isEverywhere
                  ? 'Removes these files from both this device and cloud storage.'
                  : 'Deletes cloud copies so other devices stop seeing them. Local files on this device stay safe and will not auto-upload until you Save to Cloud.'}
              </p>
            </div>
          </div>

          <ul className="max-h-36 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[12px]">
            {request.items.map((item) => (
              <li
                key={item.path || item.id}
                className="flex items-center justify-between gap-2 px-3 py-1.5"
              >
                <span className="truncate text-[var(--text-primary)]">{item.path || item.name}</span>
                <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                  {STATUS_META[item.status].label}
                </span>
              </li>
            ))}
          </ul>

          <p className="text-[12px] leading-4 text-[var(--text-muted)]">
            A restore snapshot is saved first. This cannot be undone directly.
          </p>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
          <button
            ref={cancelBtnRef}
            type="button"
            disabled={busy}
            data-testid="sync-delete-cancel-btn"
            onClick={onCancel}
            className="v3-glass-btn inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-3.5 py-1.5 text-xs font-medium disabled:opacity-50 md:min-h-[32px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            data-testid="sync-delete-confirm-btn"
            onClick={onConfirm}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--status-error)] bg-[var(--status-error)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:opacity-95 disabled:opacity-50 md:min-h-[32px]"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{ctaLabel}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const SyncFileBrowser: React.FC<SyncFileBrowserProps> = ({
  cloudSync,
  localFiles,
  compact = false,
  onActionFeedback,
  onSavedToCloud,
}) => {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const [deleteMenuOpen, setDeleteMenuOpen] = useState(false);
  const [rowDeleteKey, setRowDeleteKey] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteRequest | null>(null);
  const [busyAction, setBusyAction] = useState<'save' | 'send' | 'pull' | 'delete' | null>(null);
  const [savedMorph, setSavedMorph] = useState(false);

  const sendMenuRef = useRef<HTMLDivElement>(null);
  const deleteMenuRef = useRef<HTMLDivElement>(null);
  const savedMorphTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (savedMorphTimerRef.current !== null) {
        window.clearTimeout(savedMorphTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (sendMenuRef.current && !sendMenuRef.current.contains(target)) {
        setSendMenuOpen(false);
      }
      if (deleteMenuRef.current && !deleteMenuRef.current.contains(target)) {
        setDeleteMenuOpen(false);
      }
      if (rowDeleteKey) {
        const el = e.target as HTMLElement | null;
        if (!el?.closest('[data-sync-row-delete-menu="true"]')) {
          setRowDeleteKey(null);
        }
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [rowDeleteKey]);

  const overviewItems = useMemo<SyncFileOverviewItem[]>(() => {
    if (cloudSync?.fileOverview && cloudSync.fileOverview.length > 0) {
      return cloudSync.fileOverview;
    }
    return buildFallbackOverview(localFiles);
  }, [cloudSync?.fileOverview, localFiles]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overviewItems.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (q && !(item.path || item.name).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [overviewItems, filter, search]);

  const selectedItems = useMemo(
    () => overviewItems.filter((item) => Boolean(selectedKeys[getOverviewItemKey(item)])),
    [overviewItems, selectedKeys]
  );

  const selectedPaths = useMemo(() => selectedItems.map(getOverviewItemKey), [selectedItems]);
  const selectedLocalPaths = useMemo(
    () => selectedItems.filter((i) => i.localFile !== null).map(getOverviewItemKey),
    [selectedItems]
  );
  const selectedCloudPaths = useMemo(
    () => selectedItems.filter((i) => i.cloudFile !== null).map(getOverviewItemKey),
    [selectedItems]
  );

  const counts = useMemo(() => {
    let local = 0;
    let modified = 0;
    let cloud = 0;
    for (const item of overviewItems) {
      if (item.status === 'local-only') local += 1;
      else if (item.status === 'modified') modified += 1;
      else if (item.status === 'cloud-only') cloud += 1;
    }
    return { all: overviewItems.length, local, modified, cloud };
  }, [overviewItems]);

  const otherDevices = cloudSync?.otherDevices ?? [];
  const cloudReady = Boolean(cloudSync?.configured && cloudSync?.device);
  const isBusy = busyAction !== null || Boolean(cloudSync?.syncing);

  const handleSelectAllFiltered = () => {
    const next: Record<string, boolean> = { ...selectedKeys };
    for (const item of filteredItems) {
      next[getOverviewItemKey(item)] = true;
    }
    setSelectedKeys(next);
  };

  const handleClearSelection = () => {
    setSelectedKeys({});
  };

  const emitFeedback = (summary: SyncActionSummary) => {
    onActionFeedback?.(summary);
  };

  const handleSaveToCloud = async () => {
    if (!cloudSync) return;
    const targets =
      selectedLocalPaths.length > 0
        ? selectedLocalPaths
        : overviewItems
            .filter((i) => i.status === 'local-only' || i.status === 'modified')
            .map(getOverviewItemKey);
    if (targets.length === 0) return;

    setBusyAction('save');
    try {
      const res = await cloudSync.saveFilesToCloud(targets);
      if (!mountedRef.current) return;
      emitFeedback(res);
      if (res.ok) {
        onSavedToCloud?.(res.count || targets.length);
        setSavedMorph(true);
        if (savedMorphTimerRef.current !== null) {
          window.clearTimeout(savedMorphTimerRef.current);
        }
        savedMorphTimerRef.current = window.setTimeout(() => {
          savedMorphTimerRef.current = null;
          if (mountedRef.current) setSavedMorph(false);
        }, 2600);
      }
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleSendToDevice = async (targetDeviceId: string) => {
    setSendMenuOpen(false);
    if (!cloudSync) return;
    const targets =
      selectedLocalPaths.length > 0
        ? selectedLocalPaths
        : overviewItems.filter((i) => i.localFile !== null).map(getOverviewItemKey);
    if (targets.length === 0) return;

    setBusyAction('send');
    try {
      const res = await cloudSync.sendFilesToDevice(targetDeviceId, targets);
      if (!mountedRef.current) return;
      emitFeedback(res);
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handlePullFromCloud = async () => {
    if (!cloudSync) return;
    const targets =
      selectedCloudPaths.length > 0
        ? selectedCloudPaths
        : overviewItems
            .filter((i) => i.status === 'cloud-only' || i.status === 'modified')
            .map(getOverviewItemKey);
    if (targets.length === 0) return;

    setBusyAction('pull');
    try {
      const res = await cloudSync.pullFilesFromCloud(targets, 'shared');
      if (!mountedRef.current) return;
      emitFeedback(res);
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const openDeleteConfirm = (scope: DeleteSyncScope, items: SyncFileOverviewItem[]) => {
    setDeleteMenuOpen(false);
    setRowDeleteKey(null);
    if (items.length === 0) return;
    setPendingDelete({ scope, items });
  };

  const handleConfirmDelete = async () => {
    if (!cloudSync || !pendingDelete) return;
    const keys = pendingDelete.items.map(getOverviewItemKey);
    setBusyAction('delete');
    try {
      const res = await cloudSync.deleteSyncedFiles(keys, pendingDelete.scope, 'shared');
      if (!mountedRef.current) return;
      emitFeedback(res);
      if (res.ok) {
        setSelectedKeys((prev) => {
          const next = { ...prev };
          for (const k of keys) delete next[k];
          return next;
        });
      }
      setPendingDelete(null);
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const defaultSaveCount =
    selectedLocalPaths.length > 0
      ? selectedLocalPaths.length
      : counts.local + counts.modified;

  const defaultPullCount =
    selectedCloudPaths.length > 0
      ? selectedCloudPaths.length
      : counts.cloud + counts.modified;

  return (
    <div
      data-testid={compact ? 'sync-panel-file-browser' : 'sync-settings-file-browser'}
      className={compact ? 'flex min-h-0 flex-1 flex-col' : 'flex flex-col space-y-3'}
    >
      {/* Search + Filter Strip */}
      <div className={compact ? 'shrink-0 space-y-2 border-b border-[var(--border-subtle)] px-4 py-2.5' : 'space-y-2'}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter files..."
              aria-label="Filter sync files"
              className="v3-glass-field min-h-[44px] w-full rounded-[8px] pl-8 pr-2.5 font-sans text-[16px] placeholder:text-[var(--text-muted)] md:min-h-[34px] md:text-[13px]"
            />
          </div>

          <div className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-1 text-[12.5px]">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id;
              const badge =
                opt.id === 'all'
                  ? counts.all
                  : opt.id === 'local-only'
                    ? counts.local
                    : opt.id === 'modified'
                      ? counts.modified
                      : counts.cloud;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`sync-filter-${opt.id}`}
                  onClick={() => setFilter(opt.id)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-2.5 py-0.5 font-sans font-medium transition-colors duration-150 md:min-h-[26px] ${
                    active
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{opt.label}</span>
                  {badge > 0 && (
                    <span className="font-sans text-[11.5px] tabular-nums opacity-75">{badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between font-sans text-[12.5px] text-[var(--text-secondary)]">
          <span className="tabular-nums">
            {selectedItems.length > 0
              ? `${selectedItems.length} of ${overviewItems.length} selected`
              : `${filteredItems.length} ${filteredItems.length === 1 ? 'file' : 'files'}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="sync-select-all-btn"
              onClick={handleSelectAllFiltered}
              className="inline-flex min-h-[44px] items-center text-[var(--accent)] hover:underline md:min-h-0"
            >
              Select all
            </button>
            <span>&middot;</span>
            <button
              type="button"
              data-testid="sync-clear-selection-btn"
              onClick={handleClearSelection}
              className="inline-flex min-h-[44px] items-center text-[var(--text-secondary)] hover:underline md:min-h-0"
            >
              Clear
            </button>
          </div>
        </div>
      </div>

      {/* Selective File Checklist */}
      <div
        className={
          compact
            ? 'v3-scroll-contain min-h-0 flex-1 overflow-y-auto'
            : 'max-h-[340px] overflow-y-auto border-y border-[var(--border-subtle)]'
        }
      >
        {filteredItems.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
            No matching files in this view.
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {filteredItems.map((item) => {
              const key = getOverviewItemKey(item);
              const checked = Boolean(selectedKeys[key]);
              const statusMeta = STATUS_META[item.status];
              const isPreviewOpen = previewKey === key;
              const isRowMenuOpen = rowDeleteKey === key;

              return (
                <li
                  key={key}
                  data-testid={`sync-file-row-${item.name}`}
                  className={compact ? 'px-4 py-2' : 'py-2'}
                >
                  <div className="flex items-center gap-2.5">
                    <label className="flex min-h-[38px] min-w-0 flex-1 cursor-pointer items-center gap-2.5 md:min-h-[30px]">
                      <SettingsCheckbox
                        checked={checked}
                        testId={`sync-file-checkbox-${item.name}`}
                        ariaLabel={`Select ${item.path || item.name}`}
                        onChange={(nextChecked) =>
                          setSelectedKeys((prev) => ({
                            ...prev,
                            [key]: nextChecked,
                          }))
                        }
                      />
                      <FileCode2
                        className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                        strokeWidth={1.75}
                      />
                      <span
                        title={item.path || item.name}
                        className="min-w-0 flex-1 truncate font-sans text-[13px] font-medium text-[var(--text-primary)]"
                      >
                        {item.path || item.name}
                      </span>
                    </label>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 font-sans text-[12px] font-medium ${statusMeta.className}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                      />
                      <span>{statusMeta.label}</span>
                    </span>

                    <button
                      type="button"
                      aria-label={isPreviewOpen ? `Hide preview for ${item.name}` : `Preview ${item.name}`}
                      onClick={() => setPreviewKey((prev) => (prev === key ? null : key))}
                      className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
                    >
                      {isPreviewOpen ? (
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                      ) : (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                      )}
                    </button>

                    <div className="relative shrink-0" data-sync-row-delete-menu="true">
                      <button
                        type="button"
                        aria-label={`Delete options for ${item.name}`}
                        data-testid={`sync-row-delete-btn-${item.name}`}
                        disabled={!cloudReady || isBusy}
                        onClick={() => setRowDeleteKey((prev) => (prev === key ? null : key))}
                        className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--status-error)] disabled:opacity-40 md:h-7 md:min-h-0 md:w-7 md:min-w-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>

                      {isRowMenuOpen && (
                        <div className="v3-glass-popover v3-panel-enter absolute right-0 top-full z-40 mt-1 w-48 rounded-[10px] p-1 text-xs">
                          <button
                            type="button"
                            disabled={!item.cloudFile}
                            onClick={() => openDeleteConfirm('cloud-only', [item])}
                            className="flex min-h-[44px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 md:min-h-[30px]"
                          >
                            <CloudOff className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" strokeWidth={1.75} />
                            <span>Remove from Cloud only</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeleteConfirm('local-and-cloud', [item])}
                            className="flex min-h-[44px] w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[var(--status-error)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                            <span>Delete Local &amp; Cloud</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {isPreviewOpen && (
                    <div
                      className={`mt-2 grid gap-2 ${
                        item.localFile && item.cloudFile && !compact
                          ? 'grid-cols-1 sm:grid-cols-2'
                          : 'grid-cols-1'
                      }`}
                    >
                      {item.localFile && (
                        <div className="v3-glass-subpanel rounded-[8px] p-2">
                          <div className="mb-1 flex items-center justify-between text-[11.5px] font-medium text-[var(--text-muted)]">
                            <span>This device</span>
                            <span className="font-mono tabular-nums">{item.localSize} B</span>
                          </div>
                          <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-[12px] leading-4 text-[var(--text-secondary)]">
                            {truncatePreview(item.localFile.content, 6, 320) || '(empty)'}
                          </pre>
                        </div>
                      )}
                      {item.cloudFile && (
                        <div className="v3-glass-subpanel rounded-[8px] p-2">
                          <div className="mb-1 flex items-center justify-between text-[11.5px] font-medium text-[var(--text-muted)]">
                            <span>
                              Cloud
                              {item.cloudUpdatedBy ? ` · ${item.cloudUpdatedBy}` : ''}
                            </span>
                            <span className="font-mono tabular-nums">
                              {item.cloudUpdatedAt ? formatRelativeTime(item.cloudUpdatedAt) : `${item.cloudSize} B`}
                            </span>
                          </div>
                          <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-[12px] leading-4 text-[var(--text-secondary)]">
                            {truncatePreview(item.cloudFile.content, 6, 320) || '(empty)'}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Anchored Action Bar */}
      <div
        className={
          compact
            ? 'v3-glass-modal-header shrink-0 space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3'
            : 'flex flex-wrap items-center gap-2 pt-1'
        }
      >
        <button
          type="button"
          disabled={!cloudReady || isBusy || defaultSaveCount === 0}
          data-testid="sync-save-to-cloud-btn"
          onClick={() => void handleSaveToCloud()}
          className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] px-3.5 py-1.5 text-xs font-semibold tabular-nums transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[34px] ${
            compact ? 'w-full' : ''
          } ${savedMorph ? 'v3-glass-success-btn' : 'v3-run-btn v3-glass-primary-btn'}`}
        >
          {busyAction === 'save' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              <span>Saving to Cloud...</span>
            </>
          ) : savedMorph ? (
            <>
              <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Saved to Cloud</span>
            </>
          ) : (
            <>
              <CloudUpload className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                Save to Cloud{defaultSaveCount > 0 ? ` (${defaultSaveCount})` : ''}
              </span>
            </>
          )}
        </button>

        <div className={compact ? 'grid grid-cols-3 gap-1.5' : 'flex flex-wrap items-center gap-2'}>
          {/* Send to Device Popover */}
          <div ref={sendMenuRef} className="relative">
            <button
              type="button"
              disabled={!cloudReady || isBusy || overviewItems.every((i) => !i.localFile)}
              data-testid="sync-send-to-device-btn"
              aria-expanded={sendMenuOpen}
              onClick={() => {
                setDeleteMenuOpen(false);
                setSendMenuOpen((v) => !v);
              }}
              className={`v3-glass-btn inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[6px] px-2.5 py-1.5 text-xs font-medium disabled:opacity-45 md:min-h-[34px] ${
                compact ? 'w-full' : ''
              }`}
            >
              {busyAction === 'send' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Send className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              )}
              <span className="truncate">Send</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
            </button>

            {sendMenuOpen && (
              <div
                data-testid="sync-send-device-menu"
                className="v3-glass-popover v3-panel-enter absolute bottom-full left-0 z-50 mb-1.5 w-60 max-w-[calc(100vw-32px)] rounded-[10px] p-1.5 text-xs"
              >
                <div className="px-2 py-1 text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                  Send {selectedLocalPaths.length > 0 ? `${selectedLocalPaths.length} selected` : 'workspace'} to
                </div>
                <button
                  type="button"
                  data-testid="sync-send-target-shared"
                  onClick={() => void handleSendToDevice('shared')}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
                >
                  <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span className="truncate font-medium">Shared Cloud Workspace</span>
                </button>
                {otherDevices.map((dev) => (
                  <button
                    key={dev.id}
                    type="button"
                    data-testid={`sync-send-target-${dev.id}`}
                    onClick={() => void handleSendToDevice(dev.id)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <DevicePlatformTile platform={dev.platform} />
                      <span className="truncate font-medium">{dev.label}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                      {dev.platform}
                    </span>
                  </button>
                ))}
                {otherDevices.length === 0 && (
                  <div className="px-2 py-1.5 text-[12px] text-[var(--text-muted)]">
                    Sign in on another device to target it directly.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Pull from Cloud */}
          <button
            type="button"
            disabled={!cloudReady || isBusy || defaultPullCount === 0}
            data-testid="sync-pull-from-cloud-btn"
            onClick={() => void handlePullFromCloud()}
            className={`v3-glass-btn inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[6px] px-2.5 py-1.5 text-xs font-medium tabular-nums disabled:opacity-45 md:min-h-[34px] ${
              compact ? 'w-full' : ''
            }`}
          >
            {busyAction === 'pull' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
            ) : (
              <CloudDownload className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            )}
            <span className="truncate">
              Pull{defaultPullCount > 0 ? ` (${defaultPullCount})` : ''}
            </span>
          </button>

          {/* Delete Two-Scope Menu */}
          <div ref={deleteMenuRef} className="relative">
            <button
              type="button"
              disabled={!cloudReady || isBusy || selectedPaths.length === 0}
              data-testid="sync-delete-menu-btn"
              aria-expanded={deleteMenuOpen}
              onClick={() => {
                setSendMenuOpen(false);
                setDeleteMenuOpen((v) => !v);
              }}
              className={`v3-glass-btn inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[6px] px-2.5 py-1.5 text-xs font-medium text-[var(--status-error)] hover:border-[var(--status-error)]/50 disabled:opacity-40 md:min-h-[34px] ${
                compact ? 'w-full' : ''
              }`}
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">Delete</span>
              <ChevronDown className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            </button>

            {deleteMenuOpen && (
              <div
                data-testid="sync-delete-scope-menu"
                className="v3-glass-popover v3-panel-enter absolute bottom-full right-0 z-50 mb-1.5 w-56 max-w-[calc(100vw-32px)] rounded-[10px] p-1.5 text-xs"
              >
                <div className="px-2 py-1 text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                  Delete {selectedItems.length} selected
                </div>
                <button
                  type="button"
                  data-testid="sync-delete-scope-cloud-only"
                  disabled={selectedCloudPaths.length === 0}
                  onClick={() =>
                    openDeleteConfirm(
                      'cloud-only',
                      selectedItems.filter((i) => i.cloudFile !== null)
                    )
                  }
                  className="flex min-h-[44px] w-full items-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 md:min-h-[32px]"
                >
                  <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" strokeWidth={1.75} />
                  <div className="min-w-0">
                    <div className="font-medium">Remove from Cloud only</div>
                    <div className="text-[11.5px] text-[var(--text-muted)]">
                      Keep local copy on this device
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="sync-delete-scope-local-and-cloud"
                  onClick={() => openDeleteConfirm('local-and-cloud', selectedItems)}
                  className="flex min-h-[44px] w-full items-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-[var(--status-error)] hover:bg-[var(--bg-hover)] md:min-h-[32px]"
                >
                  <Trash2 className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <div className="min-w-0">
                    <div className="font-medium">Delete Local &amp; Cloud</div>
                    <div className="text-[11.5px] opacity-80">
                      Remove from this device and server
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Blocking Vercel Geist Two-Scope Delete Confirmation Modal */}
      <SyncDeleteConfirmModal
        request={pendingDelete}
        busy={busyAction === 'delete'}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
};
