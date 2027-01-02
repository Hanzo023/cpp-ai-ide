import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  CloudDownload,
  History,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { WorkspaceFile } from '@shared/types';
import type { SyncActionSummary, UseCloudSyncResult } from '@/hooks/useCloudSync';
import type { DeviceSyncMode } from '@/services/syncService';
import {
  DevicePlatformTile,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSwitchRow,
  formatRelativeTime,
  formatShortDate,
} from './SettingsPrimitives';
import { SyncFileBrowser } from './SyncFileBrowser';
import { R2CloudBackupsSection } from './R2CloudBackupsSection';

export interface SyncDevicesTabProps {
  cloudSync?: UseCloudSyncResult;
  authUserEmail?: string | null;
  localFiles: WorkspaceFile[];
  onRestoreWorkspaceFiles?: (files: WorkspaceFile[]) => Promise<void>;
  onOpenSyncPanel?: () => void;
}

export const SyncDevicesTab: React.FC<SyncDevicesTabProps> = ({
  cloudSync,
  authUserEmail,
  localFiles,
  onRestoreWorkspaceFiles,
  onOpenSyncPanel,
}) => {
  const [deviceLabelInput, setDeviceLabelInput] = useState(cloudSync?.device?.label ?? '');
  const [deviceSavedFeedback, setDeviceSavedFeedback] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<SyncActionSummary | null>(null);
  const [deviceBusyId, setDeviceBusyId] = useState<string | null>(null);

  const deviceSavedTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (deviceSavedTimerRef.current !== null) window.clearTimeout(deviceSavedTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (cloudSync?.device?.label) {
      setDeviceLabelInput(cloudSync.device.label);
    }
  }, [cloudSync?.device?.label]);

  const showFeedback = (summary: SyncActionSummary) => {
    setStatusFeedback(summary);
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      if (mountedRef.current) setStatusFeedback(null);
    }, 4500);
  };

  const isSignedInForSync = Boolean(cloudSync?.configured && (authUserEmail || cloudSync?.device));

  if (!isSignedInForSync) {
    return (
      <div className="space-y-6" data-testid="settings-sync-panel">
        <SettingsSection title="Cloud Sync">
          <div className="space-y-2.5 py-3.5 font-sans">
            <div className="flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
              <Cloud className="h-4 w-4 text-[var(--accent)]" />
              <span>
                {!cloudSync?.configured
                  ? 'Cloud sync is not configured'
                  : 'Sign in to sync workspace files across devices'}
              </span>
            </div>
            <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {!cloudSync?.configured
                ? 'Firebase Auth / Firestore environment keys are absent. Files remain saved locally.'
                : 'Sign in from Account to save selected files to cloud, push directly to another device, or restore snapshots.'}
            </p>
            <div className="flex items-start gap-2 text-[12.5px] text-[var(--text-muted)]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
              <span>Encrypted Vault API keys stay local and are never uploaded to Firestore.</span>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection title="Local Workspace Files">
          <div className="py-3">
            <SyncFileBrowser
              cloudSync={cloudSync}
              localFiles={localFiles}
              onActionFeedback={showFeedback}
            />
          </div>
        </SettingsSection>
      </div>
    );
  }

  const activeDevice = cloudSync?.device ?? null;
  const otherDevices = cloudSync?.otherDevices ?? [];
  const isMergedMode = (activeDevice?.syncMode ?? 'merged') === 'merged';

  const handleSaveDeviceLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudSync || !deviceLabelInput.trim()) return;
    await cloudSync.renameDevice(deviceLabelInput.trim());
    if (!mountedRef.current) return;
    setDeviceSavedFeedback(true);
    if (deviceSavedTimerRef.current !== null) window.clearTimeout(deviceSavedTimerRef.current);
    deviceSavedTimerRef.current = window.setTimeout(() => {
      deviceSavedTimerRef.current = null;
      if (mountedRef.current) setDeviceSavedFeedback(false);
    }, 1800);
  };

  const handlePullFromDevice = async (deviceId: string, label: string) => {
    if (!cloudSync) return;
    setDeviceBusyId(`pull:${deviceId}`);
    try {
      const remoteFiles = await cloudSync.loadSourceFiles(deviceId);
      const activePaths = remoteFiles.filter((f) => !f.deleted).map((f) => f.path || f.name);
      if (activePaths.length === 0) {
        showFeedback({ ok: false, count: 0, message: `No files available in ${label}.` });
        return;
      }
      const res = await cloudSync.pullFilesFromCloud(activePaths, deviceId);
      if (mountedRef.current) showFeedback(res);
    } finally {
      if (mountedRef.current) setDeviceBusyId(null);
    }
  };

  const handleSendWorkspaceToDevice = async (deviceId: string) => {
    if (!cloudSync) return;
    const paths = localFiles.map((f) => f.path || f.name);
    if (paths.length === 0) return;
    setDeviceBusyId(`send:${deviceId}`);
    try {
      const res = await cloudSync.sendFilesToDevice(deviceId, paths);
      if (mountedRef.current) showFeedback(res);
    } finally {
      if (mountedRef.current) setDeviceBusyId(null);
    }
  };

  const handleUnmergeSnapshot = async (snapshotId: string) => {
    if (!cloudSync) return;
    const ok = await cloudSync.unmergeSnapshot(snapshotId);
    if (mountedRef.current && ok) {
      showFeedback({
        ok: true,
        count: 1,
        snapshotId,
        message: 'Restored workspace from snapshot.',
      });
    }
  };

  return (
    <div className="space-y-6" data-testid="settings-sync-panel">
      {/* Status / Error Feedback */}
      {cloudSync?.syncError && (
        <div
          role="alert"
          data-testid="sync-error-banner"
          className="flex items-start gap-2 rounded-md border border-[var(--status-error)] px-3 py-2 text-xs text-[var(--status-error)]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, transparent)' }}
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{cloudSync.syncError}</span>
        </div>
      )}

      {statusFeedback && (
        <div
          data-testid="sync-status-note"
          className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
            statusFeedback.ok
              ? 'border-[var(--status-success)] text-[var(--status-success)]'
              : 'border-[var(--status-error)] text-[var(--status-error)]'
          }`}
          style={{
            backgroundColor: statusFeedback.ok
              ? 'color-mix(in srgb, var(--status-success) 10%, transparent)'
              : 'color-mix(in srgb, var(--status-error) 10%, transparent)',
          }}
        >
          {statusFeedback.ok ? (
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{statusFeedback.message}</span>
        </div>
      )}

      {/* 1. This Device */}
      <SettingsSection
        title="This Device"
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenSyncPanel && (
              <button
                type="button"
                data-testid="sync-open-panel-btn"
                onClick={onOpenSyncPanel}
                className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium md:min-h-[28px]"
              >
                <PanelRightOpen className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Open Sync Panel</span>
              </button>
            )}
            <button
              type="button"
              disabled={cloudSync?.syncing}
              data-testid="sync-now-btn"
              onClick={() => void cloudSync?.syncNow({ force: true })}
              className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium disabled:opacity-50 md:min-h-[28px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${cloudSync?.syncing ? 'animate-spin' : ''}`} strokeWidth={1.75} />
              <span>{cloudSync?.syncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <DevicePlatformTile platform={activeDevice?.platform ?? 'Web'} active />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                {activeDevice?.label ?? 'This Device'}
              </div>
              <div className="truncate font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                {activeDevice?.platform ?? 'Web'}
                {authUserEmail ? ` · ${authUserEmail}` : ''} &middot; Last synced{' '}
                {formatRelativeTime(cloudSync?.lastSyncedAt ?? null)}
              </div>
            </div>
          </div>

          <form onSubmit={(e) => void handleSaveDeviceLabel(e)} className="flex w-full gap-1.5 sm:w-auto sm:min-w-[260px]">
            <input
              type="text"
              aria-label="Device name"
              data-testid="sync-device-name-input"
              value={deviceLabelInput}
              onChange={(e) => setDeviceLabelInput(e.target.value)}
              placeholder="Device name"
              className="v3-glass-field min-h-[44px] min-w-0 flex-1 rounded-[8px] px-2.5 py-1 text-[16px] placeholder:text-[var(--text-muted)] md:min-h-[30px] md:text-xs"
            />
            <button
              type="submit"
              data-testid="sync-device-name-save-btn"
              className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium md:min-h-[30px]"
            >
              {deviceSavedFeedback && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={1.75} />}
              <span>Save</span>
            </button>
          </form>
        </div>

        <SettingsRow
          label="Workspace Sync Mode"
          description={
            isMergedMode
              ? 'Live shared workspace across merged devices'
              : 'Separate per-device bucket (push or pull manually)'
          }
          control={
            <SettingsSegmented<DeviceSyncMode>
              value={activeDevice?.syncMode ?? 'merged'}
              disabled={cloudSync?.syncing}
              onChange={(mode) => void cloudSync?.setSyncMode(mode)}
              options={[
                { id: 'merged', label: 'Merged', testId: 'sync-mode-merged' },
                { id: 'separate', label: 'Separate', testId: 'sync-mode-separate' },
              ]}
            />
          }
        />

        <SettingsSwitchRow
          label="Auto-Sync to Cloud"
          description="Automatically save workspace edits to Cloud. Turn off to open Cloud Sync and save manually."
          checked={cloudSync?.autoSync ?? true}
          testId="sync-auto-save-checkbox"
          onToggle={() => cloudSync?.setAutoSync(!(cloudSync?.autoSync ?? true))}
        />

        <SettingsSwitchRow
          label="Sync AI Chat Threads"
          description="Mirror non-sensitive AI conversations across signed-in devices"
          checked={Boolean(cloudSync?.syncThreads)}
          testId="sync-threads-checkbox"
          onToggle={() => cloudSync?.setSyncThreads(!cloudSync?.syncThreads)}
        />
      </SettingsSection>

      {/* 2. Connected Devices */}
      <SettingsSection title={`Connected Devices (${otherDevices.length})`}>
        {otherDevices.length === 0 ? (
          <div className="py-3 text-xs text-[var(--text-muted)]">
            No other devices registered on this account yet.
          </div>
        ) : (
          otherDevices.map((dev) => {
            const pulling = deviceBusyId === `pull:${dev.id}`;
            const sending = deviceBusyId === `send:${dev.id}`;
            return (
              <div
                key={dev.id}
                data-testid={`other-device-row-${dev.id}`}
                className="flex flex-wrap items-center justify-between gap-2.5 py-3 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <DevicePlatformTile platform={dev.platform} />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">{dev.label}</div>
                    <div className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                      {dev.platform} &middot; {dev.fileCount}{' '}
                      {dev.fileCount === 1 ? 'file' : 'files'} &middot;{' '}
                      {dev.syncMode === 'merged' ? 'Merged' : 'Separate'} &middot;{' '}
                      {formatRelativeTime(dev.lastSeenAt)}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={cloudSync?.syncing || Boolean(deviceBusyId)}
                    data-testid={`pull-device-btn-${dev.id}`}
                    onClick={() => void handlePullFromDevice(dev.id, dev.label)}
                    className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-45 md:min-h-[28px]"
                  >
                    <CloudDownload className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>{pulling ? 'Pulling...' : `Pull from ${dev.label}`}</span>
                  </button>
                  <button
                    type="button"
                    disabled={cloudSync?.syncing || Boolean(deviceBusyId) || localFiles.length === 0}
                    data-testid={`send-device-btn-${dev.id}`}
                    onClick={() => void handleSendWorkspaceToDevice(dev.id)}
                    className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-45 md:min-h-[28px]"
                  >
                    <Send className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>{sending ? 'Sending...' : 'Send files'}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </SettingsSection>

      {/* 3. Selective Cloud Files (Shared component with TopBar Floating SyncSidePanel) */}
      <SettingsSection
        title="Selective Cloud Files"
        description="Stage selected files to Cloud before pulling on your phone, send directly to a device, or delete with two-scope control."
        testId="selective-cloud-files-section"
      >
        <div className="py-3">
          <SyncFileBrowser
            cloudSync={cloudSync}
            localFiles={localFiles}
            onActionFeedback={showFeedback}
          />
        </div>
      </SettingsSection>

      {/* 4. Restore Snapshots */}
      <SettingsSection title="Restore Snapshots">
        {!cloudSync || cloudSync.snapshots.length === 0 ? (
          <div className="flex items-center gap-2 py-3 text-xs text-[var(--text-muted)]">
            <History className="h-3.5 w-3.5 shrink-0" />
            <span>No pre-merge or pre-delete snapshots saved yet.</span>
          </div>
        ) : (
          cloudSync.snapshots.map((snap) => (
            <div
              key={snap.id}
              data-testid={`merge-snapshot-row-${snap.id}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-[var(--text-primary)]">{snap.label}</div>
                <div className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                  {formatShortDate(snap.createdAt)} &middot; {snap.entries.length}{' '}
                  {snap.entries.length === 1 ? 'file' : 'files'} &middot; {snap.targetScope}
                </div>
              </div>
              <button
                type="button"
                disabled={cloudSync.syncing}
                data-testid={`unmerge-snapshot-btn-${snap.id}`}
                onClick={() => void handleUnmergeSnapshot(snap.id)}
                className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium disabled:opacity-50 md:min-h-[28px]"
              >
                <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                <span>Restore</span>
              </button>
            </div>
          ))
        )}
      </SettingsSection>
      {/* 5. Backblaze B2 (10 GB Free Tier, No Card Required) Cloud Workspace Backups */}
      <R2CloudBackupsSection
        localFiles={localFiles}
        onRestoreWorkspaceFiles={onRestoreWorkspaceFiles}
      />
    </div>
  );
};
