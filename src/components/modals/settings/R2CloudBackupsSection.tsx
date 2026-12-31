import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { WorkspaceFile } from '@shared/types';
import {
  createR2WorkspaceBackup,
  deleteR2Backup,
  fetchR2BackupPayload,
  fetchR2Backups,
  formatStorageBytes,
  type R2BackupSummaryDto,
  type R2StorageStatusDto,
} from '@/services/r2StorageClient';
import { SettingsSection, formatShortDate } from './SettingsPrimitives';

export interface R2CloudBackupsSectionProps {
  localFiles: WorkspaceFile[];
  onRestoreWorkspaceFiles?: (files: WorkspaceFile[]) => Promise<void>;
}

export const R2CloudBackupsSection: React.FC<R2CloudBackupsSectionProps> = ({
  localFiles,
  onRestoreWorkspaceFiles,
}) => {
  const [status, setStatus] = useState<R2StorageStatusDto | null>(null);
  const [backups, setBackups] = useState<R2BackupSummaryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const mountedRef = useRef(true);

  const loadBackups = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await fetchR2Backups(signal);
      if (!mountedRef.current || signal?.aborted) return;
      setStatus(res.status);
      setBackups(res.backups);
      setFeedback((prev) => (prev?.kind === 'error' ? null : prev));
    } catch (err) {
      if (!mountedRef.current || signal?.aborted) return;
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to reach cloud backup storage.',
      });
    } finally {
      if (mountedRef.current && !signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    void loadBackups(controller.signal);
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [loadBackups]);

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (localFiles.length === 0 || busyAction) return;
    setBusyAction('create');
    setFeedback(null);
    try {
      const res = await createR2WorkspaceBackup(localFiles, labelInput);
      if (!mountedRef.current) return;
      setStatus(res.status);
      setBackups((prev) => [res.backup, ...prev.filter((b) => b.id !== res.backup.id)]);
      setLabelInput('');
      const skippedNote =
        res.skippedSensitiveCount > 0
          ? ` (${res.skippedSensitiveCount} sensitive file${res.skippedSensitiveCount === 1 ? '' : 's'} excluded)`
          : '';
      const providerName = status?.provider === 'cloudflare-r2' ? 'Cloudflare R2' : 'Backblaze B2';
      setFeedback({
        kind: 'success',
        text: `Backed up ${res.backup.fileCount} file${res.backup.fileCount === 1 ? '' : 's'} (${formatStorageBytes(res.backup.compressedBytes)} gzipped) to ${providerName}${skippedNote}.`,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Cloud backup failed.',
      });
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleRestore = async (backup: R2BackupSummaryDto) => {
    if (!onRestoreWorkspaceFiles || busyAction) return;
    setBusyAction(`restore:${backup.id}`);
    setFeedback(null);
    try {
      const payload = await fetchR2BackupPayload(backup.id);
      if (!mountedRef.current) return;
      const now = Date.now();
      const restored: WorkspaceFile[] = payload.files.map((f) => ({
        id: f.id,
        name: f.name,
        path: f.path,
        content: f.content,
        language: f.language,
        isDirty: false,
        storage: 'sandbox',
        updatedAt: typeof f.updatedAt === 'number' ? f.updatedAt : now,
      }));
      await onRestoreWorkspaceFiles(restored);
      if (!mountedRef.current) return;
      const providerName = status?.provider === 'cloudflare-r2' ? 'Cloudflare R2' : 'Backblaze B2';
      setFeedback({
        kind: 'success',
        text: `Restored "${payload.label}" (${restored.length} file${restored.length === 1 ? '' : 's'}) from ${providerName}.`,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to restore backup from cloud storage.',
      });
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleDelete = async (backup: R2BackupSummaryDto) => {
    if (busyAction) return;
    setBusyAction(`delete:${backup.id}`);
    setFeedback(null);
    try {
      const res = await deleteR2Backup(backup.id);
      if (!mountedRef.current) return;
      setStatus(res.status);
      setBackups((prev) => prev.filter((item) => item.id !== backup.id));
      setFeedback({
        kind: 'success',
        text: `Deleted cloud backup "${backup.label}".`,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete cloud backup.',
      });
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const usedPct =
    status && status.userQuotaBytes > 0
      ? Math.min(100, Math.round((status.usedBytes / status.userQuotaBytes) * 1000) / 10)
      : 0;

  const providerName = status?.provider === 'cloudflare-r2' ? 'Cloudflare R2' : 'Backblaze B2';

  return (
    <SettingsSection
      title={`${providerName} Storage (10 GB Free Tier)`}
      description="Gzipped lossless workspace backups that bypass Firestore's 1 MiB document ceiling with a hard 9.5 GB free-tier safety cap (no card required for private B2 buckets)."
      testId="r2-storage-section"
      action={
        <button
          type="button"
          onClick={() => void loadBackups()}
          disabled={loading || Boolean(busyAction)}
          data-testid="r2-refresh-btn"
          className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 disabled:opacity-50 md:min-h-[28px]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="space-y-3 py-3 text-xs">
        {loading && !status ? (
          <div className="flex items-center gap-2 text-[var(--text-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Checking cloud backup storage status…</span>
          </div>
        ) : !status?.configured ? (
          <div className="v3-glass-subpanel space-y-2 rounded-xl p-3">
            <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <Database className="h-4 w-4 text-[var(--accent)]" />
              <span>Backblaze B2 free 10 GB tier is ready to connect (no card required)</span>
            </div>
            <p className="leading-4 text-[var(--text-secondary)]">
              Add <code className="font-mono text-[12px]">B2_ENDPOINT</code>,{' '}
              <code className="font-mono text-[12px]">B2_ACCESS_KEY_ID</code>,{' '}
              <code className="font-mono text-[12px]">B2_SECRET_ACCESS_KEY</code>, and{' '}
              <code className="font-mono text-[12px]">B2_BUCKET_NAME</code> in Render Environment to
              enable private-bucket workspace backups (hard-capped at 9.5 GB to stay free).
            </p>
          </div>
        ) : (
          <>
            <div className="v3-glass-subpanel space-y-1.5 rounded-xl p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>
                    {formatStorageBytes(status.usedBytes)} / {formatStorageBytes(status.userQuotaBytes)} used
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--status-success)]">
                  <ShieldCheck className="h-3 w-3" />
                  Always-Free 10 GB · 9.5 GB Cap
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all"
                  style={{ width: `${usedPct}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-[var(--text-muted)]">
                <span>
                  {status.backupCount} / {status.maxBackupsPerUser} backups saved
                </span>
                <span>{formatStorageBytes(status.remainingBytes)} remaining</span>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleCreateBackup(e)}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                maxLength={120}
                placeholder="Optional backup label (e.g., Before Friday refactor)"
                data-testid="r2-backup-label-input"
                className="v3-glass-field min-h-[44px] min-w-[200px] flex-1 rounded-lg px-3 py-1 text-[16px] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 md:min-h-[32px] md:text-xs"
              />
              <button
                type="submit"
                disabled={localFiles.length === 0 || Boolean(busyAction)}
                data-testid="r2-create-backup-btn"
                className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 disabled:opacity-50 md:min-h-[32px]"
              >
                {busyAction === 'create' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                <span>
                  {busyAction === 'create'
                    ? 'Backing up…'
                    : `Back Up Workspace (${localFiles.length})`}
                </span>
              </button>
            </form>

            {backups.length === 0 ? (
              <div className="py-1 text-[12px] text-[var(--text-muted)]">
                No cloud backups saved yet. Backups are gzipped, per-account isolated, and exclude
                sensitive secret files (.env, .pem, .key).
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {backups.map((bk) => {
                  const restoring = busyAction === `restore:${bk.id}`;
                  const deleting = busyAction === `delete:${bk.id}`;
                  return (
                    <div
                      key={bk.id}
                      data-testid={`r2-backup-row-${bk.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--text-primary)]">
                          {bk.label}
                        </div>
                        <div className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                          {formatShortDate(bk.createdAt)} &middot; {bk.fileCount}{' '}
                          {bk.fileCount === 1 ? 'file' : 'files'} &middot;{' '}
                          {formatStorageBytes(bk.compressedBytes)} gzip
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {onRestoreWorkspaceFiles && (
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            data-testid={`r2-restore-btn-${bk.id}`}
                            onClick={() => void handleRestore(bk)}
                            className="v3-glass-btn inline-flex min-h-[36px] items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium disabled:opacity-50 md:min-h-[28px]"
                          >
                            {restoring ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3 w-3 text-[var(--accent)]" />
                            )}
                            <span>{restoring ? 'Restoring…' : 'Restore'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          data-testid={`r2-delete-btn-${bk.id}`}
                          onClick={() => void handleDelete(bk)}
                          aria-label={`Delete backup ${bk.label}`}
                          className="v3-glass-btn inline-flex min-h-[36px] items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-[var(--status-error)] disabled:opacity-50 md:min-h-[28px]"
                        >
                          {deleting ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {feedback && (
          <div
            role="status"
            className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-[12px] ${
              feedback.kind === 'error'
                ? 'border-[var(--status-error)]/30 bg-[var(--status-error)]/10 text-[var(--status-error)]'
                : 'border-[var(--status-success)]/30 bg-[var(--status-success)]/10 text-[var(--status-success)]'
            }`}
          >
            {feedback.kind === 'error' ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>
    </SettingsSection>
  );
};
