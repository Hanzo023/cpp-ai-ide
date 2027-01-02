import type React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Database,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { StorageMode } from '@shared/types';
import { resolveTrustedAppApiUrl } from '@/services/apiClient';
import { clearAllLocalBrowserData } from '@/storage/idbStore';
import { SettingsRow, SettingsSection } from './SettingsPrimitives';

interface SharedPoolUsageResponse {
  configured: boolean;
  provider: 'backblaze-b2' | 'cloudflare-r2';
  usedBytes: number;
  totalCapacityBytes: number;
  freeTierSafeCapBytes: number;
  remainingBytes: number;
  remainingBeforeCapBytes: number;
  freeTierProtected: boolean;
  checkedAt: number;
}

export interface StorageTabProps {
  documentTotalBytes: number;
  documentMaxBytes: number;
  documentCount: number;
  documentStorageMode: StorageMode;
  onRefreshDocuments?: () => Promise<void>;
  onClearLocalBrowserData?: () => Promise<void>;
}

const TEN_GIB = 10 * 1024 * 1024 * 1024;
const FIVE_GIB = 5 * 1024 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = idx === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

function barColorClass(ratio: number): string {
  if (ratio >= 0.9) return 'bg-[var(--status-error)]';
  if (ratio >= 0.75) return 'bg-[var(--status-warning)]';
  return 'bg-[var(--accent)]';
}

export const StorageTab: React.FC<StorageTabProps> = ({
  documentTotalBytes,
  documentMaxBytes,
  documentCount,
  documentStorageMode,
  onRefreshDocuments,
  onClearLocalBrowserData,
}) => {
  const [poolUsage, setPoolUsage] = useState<SharedPoolUsageResponse | null>(null);
  const [poolLoading, setPoolLoading] = useState<boolean>(true);
  const [poolError, setPoolError] = useState<string | null>(null);

  const [browserEstimate, setBrowserEstimate] = useState<{
    usage: number | null;
    quota: number | null;
  }>({ usage: null, quota: null });
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [persistRequesting, setPersistRequesting] = useState<boolean>(false);
  const [persistFeedback, setPersistFeedback] = useState<string | null>(null);

  const [confirmClearOpen, setConfirmClearOpen] = useState<boolean>(false);
  const [clearingLocal, setClearingLocal] = useState<boolean>(false);
  const [clearStatus, setClearStatus] = useState<string | null>(null);

  const fetchPoolUsage = useCallback(async (forceRefresh = false) => {
    setPoolLoading(true);
    setPoolError(null);
    try {
      const path = forceRefresh
        ? '/api/storage/r2/pool-usage?refresh=1'
        : '/api/storage/r2/pool-usage';
      const res = await fetch(resolveTrustedAppApiUrl(path), {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as SharedPoolUsageResponse;
      setPoolUsage(data);
    } catch (err) {
      setPoolError(
        err instanceof Error
          ? `Unable to load live cloud storage usage (${err.message}).`
          : 'Unable to load live cloud storage usage.'
      );
    } finally {
      setPoolLoading(false);
    }
  }, []);

  const refreshBrowserStorageInfo = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage) {
        const [est, isPersisted] = await Promise.all([
          navigator.storage.estimate ? navigator.storage.estimate() : Promise.resolve(null),
          navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(null),
        ]);
        setBrowserEstimate({
          usage: typeof est?.usage === 'number' ? est.usage : null,
          quota: typeof est?.quota === 'number' ? est.quota : null,
        });
        setPersisted(typeof isPersisted === 'boolean' ? isPersisted : null);
      }
    } catch {
      // Ignore unsupported browser storage APIs
    }
  }, []);

  useEffect(() => {
    void fetchPoolUsage(false);
    void refreshBrowserStorageInfo();
  }, [fetchPoolUsage, refreshBrowserStorageInfo]);

  const handleRequestPersistence = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
      setPersistFeedback('This browser does not expose the Persistent Storage API.');
      return;
    }
    setPersistRequesting(true);
    setPersistFeedback(null);
    try {
      const granted = await navigator.storage.persist();
      setPersisted(granted);
      setPersistFeedback(
        granted
          ? 'Persistent storage enabled. Your browser will not auto-evict local IndexedDB files.'
          : 'Browser kept Best-Effort mode. Bookmarking or installing this app usually unlocks Persistent Storage.'
      );
    } catch {
      setPersistFeedback('Could not request persistent storage in this browser.');
    } finally {
      setPersistRequesting(false);
    }
  }, []);

  const handleConfirmClearLocal = useCallback(async () => {
    setClearingLocal(true);
    setClearStatus(null);
    try {
      if (onClearLocalBrowserData) {
        await onClearLocalBrowserData();
      } else {
        await clearAllLocalBrowserData();
        await onRefreshDocuments?.();
      }
      await refreshBrowserStorageInfo();
      setConfirmClearOpen(false);
      setClearStatus('Local browser data cleared. Cloud backups were not affected.');
    } catch (err) {
      setClearStatus(
        err instanceof Error ? `Failed to clear local data: ${err.message}` : 'Failed to clear local data.'
      );
    } finally {
      setClearingLocal(false);
    }
  }, [onClearLocalBrowserData, onRefreshDocuments, refreshBrowserStorageInfo]);

  const cloudTotal = poolUsage?.totalCapacityBytes ?? TEN_GIB;
  const cloudUsed = poolUsage?.usedBytes ?? 0;
  const cloudRemaining = poolUsage?.remainingBytes ?? Math.max(0, cloudTotal - cloudUsed);
  const cloudRatio = cloudTotal > 0 ? Math.min(1, Math.max(0, cloudUsed / cloudTotal)) : 0;
  const cloudPercent = (cloudRatio * 100).toFixed(cloudRatio < 0.01 && cloudUsed > 0 ? 2 : 1);
  const providerLabel =
    poolUsage?.provider === 'cloudflare-r2' ? 'Cloudflare R2' : 'Backblaze B2';

  const localCap = documentMaxBytes > 0 ? documentMaxBytes : FIVE_GIB;
  const localUsed = Math.max(0, documentTotalBytes);
  const localRemaining = Math.max(0, localCap - localUsed);
  const localRatio = localCap > 0 ? Math.min(1, localUsed / localCap) : 0;
  const localPercent = (localRatio * 100).toFixed(localRatio < 0.01 && localUsed > 0 ? 2 : 1);

  return (
    <div className="space-y-6" data-testid="settings-storage-tab">
      {/* 1. Shared Cloud Storage (Backblaze B2 10 GB Free Tier) */}
      <SettingsSection
        title="Shared Cloud Workspace (10 GB Free Tier)"
        description={`Live aggregate capacity on ${providerLabel}. Only total workspace usage is displayed — individual user usage is kept private.`}
        action={
          <button
            type="button"
            disabled={poolLoading}
            onClick={() => void fetchPoolUsage(true)}
            data-testid="storage-refresh-pool-btn"
            className="v3-glass-btn inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${poolLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
            <span>Refresh</span>
          </button>
        }
        testId="settings-storage-cloud-section"
      >
        <div className="py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
              <Cloud className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              <span>{providerLabel} Shared Free Pool</span>
              {poolUsage && !poolUsage.configured && (
                <span className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                  Not Configured
                </span>
              )}
            </div>
            <div className="font-mono text-[12.5px] tabular-nums text-[var(--text-secondary)]">
              {poolLoading && !poolUsage ? (
                <span>Checking live usage…</span>
              ) : (
                <>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {formatBytes(cloudUsed)}
                  </span>{' '}
                  / {formatBytes(cloudTotal)} ({cloudPercent}%)
                </>
              )}
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Shared cloud workspace storage usage"
            aria-valuenow={Math.round(cloudRatio * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
          >
            <div
              className={`h-full rounded-full ${barColorClass(cloudRatio)}`}
              style={{ width: `${Math.max(cloudUsed > 0 ? 1.5 : 0, cloudRatio * 100)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
            <span className="font-mono tabular-nums">
              {formatBytes(cloudRemaining)} remaining of {formatBytes(cloudTotal)} free tier
            </span>
            {poolUsage?.configured && (
              <span className="tabular-nums text-[var(--text-muted)]">
                Auto-stops at {formatBytes(poolUsage.freeTierSafeCapBytes)} to stay 100% free
              </span>
            )}
          </div>

          {poolError && (
            <div className="rounded-[8px] border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-3 py-2 text-[12px] text-[var(--text-primary)]">
              {poolError}
            </div>
          )}

          <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
            Privacy guarantee: this meter only aggregates total bucket bytes across cloud workspace
            backups. Individual accounts, file lists, and per-user usage are never exposed.
          </p>
        </div>
      </SettingsSection>

      {/* 2. Local Browser Storage (IndexedDB · 5 GB Cap) */}
      <SettingsSection
        title="Local Browser Storage (5 GB Cap · Separate from Cloud)"
        description="Stored privately in this browser's IndexedDB on your device. This space is NOT counted toward the 10 GB shared cloud storage."
        testId="settings-storage-local-section"
      >
        <div className="py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
              {documentStorageMode === 'disk' ? (
                <HardDrive className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              ) : (
                <Database className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              )}
              <span>
                {documentStorageMode === 'disk'
                  ? 'Local Disk Document Vault'
                  : 'Local IndexedDB Vault'}
              </span>
              <span className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                This Device Only
              </span>
            </div>
            <div className="font-mono text-[12.5px] tabular-nums text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">
                {formatBytes(localUsed)}
              </span>{' '}
              / {formatBytes(localCap)} ({localPercent}%)
            </div>
          </div>

          <div
            role="progressbar"
            aria-label="Local browser storage usage"
            aria-valuenow={Math.round(localRatio * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
          >
            <div
              className={`h-full rounded-full ${barColorClass(localRatio)}`}
              style={{ width: `${Math.max(localUsed > 0 ? 1.5 : 0, localRatio * 100)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
            <span className="font-mono tabular-nums">
              {formatBytes(localRemaining)} remaining · {documentCount}{' '}
              {documentCount === 1 ? 'document' : 'documents'}
            </span>
            {browserEstimate.usage !== null && browserEstimate.quota !== null && (
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                Browser origin total: {formatBytes(browserEstimate.usage)} /{' '}
                {formatBytes(browserEstimate.quota)}
              </span>
            )}
          </div>
        </div>

        <SettingsRow
          label="Automatic Eviction Protection"
          description={
            persisted
              ? 'Persistent Storage is active. Your browser will not auto-clear IndexedDB under disk pressure or inactivity.'
              : 'Request browser Persistent Storage so local documents and files resist automatic browser cleanup. Note: manually clearing site data in browser settings will still erase local storage.'
          }
          control={
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-[6px] border px-2.5 py-1 text-[11.5px] font-medium ${
                  persisted
                    ? 'border-[var(--status-success)]/35 bg-[var(--status-success)]/12 text-[var(--status-success)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                {persisted === true
                  ? 'Protected'
                  : persisted === false
                    ? 'Best-Effort'
                    : 'Standard'}
              </span>
              {persisted !== true && (
                <button
                  type="button"
                  disabled={persistRequesting}
                  onClick={() => void handleRequestPersistence()}
                  data-testid="storage-request-persist-btn"
                  className="v3-glass-btn inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 disabled:opacity-50"
                >
                  <span>{persistRequesting ? 'Requesting…' : 'Protect Storage'}</span>
                </button>
              )}
            </div>
          }
        />

        {persistFeedback && (
          <div className="py-2.5 text-[12px] text-[var(--text-secondary)]">{persistFeedback}</div>
        )}

        <SettingsRow
          label="Clear Local Browser Data"
          description="Removes locally cached documents, search indexes, chat threads, and sandbox files from this browser's IndexedDB. Cloud Sync backups remain safe."
          control={
            !confirmClearOpen ? (
              <button
                type="button"
                onClick={() => {
                  setClearStatus(null);
                  setConfirmClearOpen(true);
                }}
                data-testid="storage-clear-local-btn"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3 py-1.5 text-[12.5px] font-medium text-[var(--status-error)] transition-colors duration-150 hover:bg-[var(--status-error)]/18"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Clear Local Browser Data</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={clearingLocal}
                  onClick={() => setConfirmClearOpen(false)}
                  className="v3-glass-btn inline-flex min-h-[34px] items-center rounded-[6px] px-2.5 py-1 text-[12px] font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={clearingLocal}
                  onClick={() => void handleConfirmClearLocal()}
                  data-testid="storage-confirm-clear-local-btn"
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] bg-[var(--status-error)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--accent-fg)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
                >
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>{clearingLocal ? 'Clearing…' : 'Confirm Wipe Local Data'}</span>
                </button>
              </div>
            )
          }
        />

        {clearStatus && (
          <div className="py-2.5 text-[12px] text-[var(--text-secondary)]" role="status">
            {clearStatus}
          </div>
        )}
      </SettingsSection>
    </div>
  );
};
