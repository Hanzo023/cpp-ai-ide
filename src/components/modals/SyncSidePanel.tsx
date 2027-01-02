import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Check, Cloud, RefreshCw, Settings2, X, Zap } from 'lucide-react';
import type { WorkspaceFile } from '@shared/types';
import type { SyncActionSummary, UseCloudSyncResult } from '@/hooks/useCloudSync';
import { formatRelativeTime } from './settings/SettingsPrimitives';
import { SyncFileBrowser } from './settings/SyncFileBrowser';

export interface SyncSidePanelProps {
  open: boolean;
  onClose: () => void;
  cloudSync?: UseCloudSyncResult;
  localFiles: WorkspaceFile[];
  authUserEmail?: string | null;
  onOpenFullSettings: () => void;
}

export const SyncSidePanel: React.FC<SyncSidePanelProps> = ({
  open,
  onClose,
  cloudSync,
  localFiles,
  authUserEmail,
  onOpenFullSettings,
}) => {
  const [feedback, setFeedback] = useState<SyncActionSummary | null>(null);
  const [readyPillText, setReadyPillText] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const feedbackTimerRef = useRef<number | null>(null);
  const readyPillTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const cloudSyncRef = useRef(cloudSync);
  cloudSyncRef.current = cloudSync;
  const hasRefreshedForOpenRef = useRef(false);

  const cloudConfigured = Boolean(cloudSync?.configured);
  const deviceId = cloudSync?.device?.id ?? null;

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      if (readyPillTimerRef.current !== null) window.clearTimeout(readyPillTimerRef.current);
    };
  }, []);

  // Escape handler depends strictly on `open` so sync state updates never rebind listeners.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-testid="sync-delete-confirm-modal"]')) return;
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Refresh cloud files strictly ONCE per panel open (never re-trigger on `syncing`/`cloudFiles` updates).
  useEffect(() => {
    if (!open) {
      hasRefreshedForOpenRef.current = false;
      return;
    }
    if (!cloudConfigured || !deviceId || hasRefreshedForOpenRef.current) return;
    hasRefreshedForOpenRef.current = true;
    void cloudSyncRef.current?.refreshCloudFiles();
  }, [open, cloudConfigured, deviceId]);

  if (!open || typeof document === 'undefined') return null;

  const syncedCount = (cloudSync?.fileOverview ?? []).filter((f) => f.status === 'synced').length;
  const totalCount =
    cloudSync?.fileOverview && cloudSync.fileOverview.length > 0
      ? cloudSync.fileOverview.length
      : localFiles.length;
  const deviceLabel = cloudSync?.device?.label ?? 'This Device';
  const isSignedIn = Boolean(cloudSync?.configured && (authUserEmail || cloudSync?.device));

  const handleRefresh = async () => {
    if (!cloudSync || refreshing) return;
    setRefreshing(true);
    try {
      await cloudSync.refreshCloudFiles({ force: true });
    } finally {
      setRefreshing(false);
    }
  };

  const handleActionFeedback = (summary: SyncActionSummary) => {
    setFeedback(summary);
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setFeedback(null);
    }, 4000);
  };

  const handleSavedToCloud = (count: number) => {
    setReadyPillText(
      `Ready to pull on other devices (${count} ${count === 1 ? 'file' : 'files'})`
    );
    if (readyPillTimerRef.current !== null) window.clearTimeout(readyPillTimerRef.current);
    readyPillTimerRef.current = window.setTimeout(() => {
      readyPillTimerRef.current = null;
      setReadyPillText(null);
    }, 4500);
  };

  const statusPillLabel = readyPillText
    ? readyPillText
    : cloudSync?.syncError
      ? 'Sync needs attention'
      : cloudSync?.syncing || refreshing
        ? 'Syncing workspace...'
        : isSignedIn
          ? 'Everything is up to date'
          : 'Local workspace only';

  const statusDotClass = cloudSync?.syncError
    ? 'bg-[var(--status-error)]'
    : cloudSync?.syncing || refreshing
      ? 'bg-[var(--accent)]'
      : isSignedIn
        ? 'bg-[var(--status-success)]'
        : 'bg-[var(--text-muted)]';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cloud Sync Side Panel"
      data-testid="sync-side-panel"
      className="fixed inset-0 z-50"
    >
      {/* Subtle Workspace Scrim */}
      <button
        type="button"
        aria-label="Close Cloud Sync panel"
        tabIndex={-1}
        onClick={onClose}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
      />

      {/* Floating Status Badge anchored beside the right side panel on desktop */}
      <div
        data-testid="sync-floating-status-pill"
        className="v3-sync-status-pill v3-panel-enter pointer-events-none fixed right-[452px] top-6 z-50 hidden items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] shadow-ds-sm lg:inline-flex"
      >
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
        <span className="font-medium">{statusPillLabel}</span>
        {!readyPillText && !cloudSync?.syncing && !cloudSync?.syncError && cloudSync?.lastSyncedAt && (
          <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
            &middot; {formatRelativeTime(cloudSync.lastSyncedAt)}
          </span>
        )}
      </div>

      {/* Floating Inset Right-Side Studio Panel (10px outer radius, transient glass shell) */}
      <aside className="v3-floating-side-panel v3-sync-side-panel fixed bottom-3 right-3 top-3 z-50 flex max-h-[calc(100dvh-24px)] w-[min(420px,calc(100vw-16px))] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] text-[var(--text-primary)] shadow-overlay sm:bottom-4 sm:right-4 sm:top-4 sm:max-h-[calc(100dvh-32px)]">
        {/* Zone 1: Header */}
        <header className="v3-glass-modal-header shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Zap className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <h2 className="truncate font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
                Cloud Sync
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {isSignedIn && (
                <button
                  type="button"
                  title="Refresh cloud files"
                  aria-label="Refresh cloud files"
                  data-testid="sync-panel-refresh-btn"
                  disabled={refreshing || cloudSync?.syncing}
                  onClick={() => void handleRefresh()}
                  className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] disabled:opacity-45 md:h-8 md:min-h-0 md:w-8 md:min-w-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing || cloudSync?.syncing ? 'animate-spin' : ''}`}
                    strokeWidth={1.75}
                  />
                </button>
              )}
              <button
                type="button"
                title="Open Sync & Devices Settings"
                aria-label="Open Sync & Devices Settings"
                data-testid="sync-panel-settings-btn"
                onClick={onOpenFullSettings}
                className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] md:h-8 md:min-h-0 md:w-8 md:min-w-0"
              >
                <Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Close Cloud Sync panel"
                data-testid="sync-panel-close-btn"
                onClick={onClose}
                className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border border-transparent md:h-8 md:min-h-0 md:w-8 md:min-w-0 md:border-[var(--border-subtle)] md:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="inline-flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
              <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <span className="truncate font-medium text-[var(--text-primary)]">{deviceLabel}</span>
              <span className="shrink-0 font-mono tabular-nums text-[var(--text-muted)]">
                &middot; {syncedCount}/{totalCount} synced
              </span>
            </div>

            {isSignedIn && cloudSync && (
              <button
                type="button"
                role="switch"
                aria-checked={cloudSync.autoSync}
                data-testid="sync-panel-auto-sync-toggle"
                onClick={() => cloudSync.setAutoSync(!cloudSync.autoSync)}
                title={
                  cloudSync.autoSync
                    ? 'Auto-Sync is ON — edits save to cloud automatically. Click to switch to manual save.'
                    : 'Auto-Sync is OFF — save files to cloud manually below.'
                }
                className="inline-flex min-h-[30px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    cloudSync.autoSync ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                  }`}
                />
                <span>{cloudSync.autoSync ? 'Auto-Sync: On' : 'Manual Save'}</span>
              </button>
            )}

            <div className="inline-flex items-center gap-1.5 lg:hidden">
              <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
              <span className="truncate text-[12px] text-[var(--text-secondary)]">
                {statusPillLabel}
              </span>
            </div>
          </div>
        </header>

        {/* Inline Action Feedback / Sync Error */}
        {(feedback || cloudSync?.syncError) && (
          <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs">
            {cloudSync?.syncError ? (
              <div
                role="alert"
                className="flex items-start gap-2 text-[var(--status-error)]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{cloudSync.syncError}</span>
              </div>
            ) : feedback ? (
              <div
                data-testid="sync-panel-feedback"
                className={`flex items-start gap-2 ${
                  feedback.ok ? 'text-[var(--status-success)]' : 'text-[var(--status-error)]'
                }`}
              >
                {feedback.ok ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                )}
                <span>{feedback.message}</span>
              </div>
            ) : null}
          </div>
        )}

        {/* Zones 2 & 3: Selective File Checklist + Anchored Action Bar */}
        <SyncFileBrowser
          cloudSync={cloudSync}
          localFiles={localFiles}
          compact
          onActionFeedback={handleActionFeedback}
          onSavedToCloud={handleSavedToCloud}
        />
      </aside>
    </div>,
    document.body
  );
};
