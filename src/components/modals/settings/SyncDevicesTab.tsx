import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  Cloud,
  GitMerge,
  HardDrive,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type { WorkspaceFile } from '@shared/types';
import type { UseCloudSyncResult } from '@/hooks/useCloudSync';
import type {
  DeviceRecord,
  DeviceSyncMode,
  MergeResolution,
  SyncFileRecord,
} from '@/services/syncService';
import {
  DevicePlatformTile,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSwitchRow,
  formatRelativeTime,
  formatShortDate,
  normalizeMatchPath,
  truncatePreview,
} from './SettingsPrimitives';

export interface SyncDevicesTabProps {
  cloudSync?: UseCloudSyncResult;
  authUserEmail?: string | null;
  localFiles: WorkspaceFile[];
}

interface EndpointOption {
  id: string; // 'this_device' | 'shared' | deviceId
  label: string;
  sublabel: string;
  targetScope: 'shared' | `device:${string}`;
}

export const SyncDevicesTab: React.FC<SyncDevicesTabProps> = ({
  cloudSync,
  authUserEmail,
}) => {
  const [deviceLabelInput, setDeviceLabelInput] = useState(cloudSync?.device?.label ?? '');
  const [deviceSavedFeedback, setDeviceSavedFeedback] = useState(false);

  // Explicit Directional Transfer State: FROM (sourceId) -> TO (destinationId)
  const [sourceId, setSourceId] = useState<string>('this_device');
  const [destId, setDestId] = useState<string>('shared');
  const [sourceFiles, setSourceFiles] = useState<SyncFileRecord[]>([]);
  const [destFiles, setDestFiles] = useState<SyncFileRecord[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [checkedFileIds, setCheckedFileIds] = useState<Record<string, boolean>>({});
  const [conflictActions, setConflictActions] = useState<Record<string, MergeResolution>>({});
  const [expandedPreviewIds, setExpandedPreviewIds] = useState<Record<string, boolean>>({});
  const [mergeStatusNote, setMergeStatusNote] = useState<string | null>(null);
  const [splitTargetDeviceId, setSplitTargetDeviceId] = useState<string>('');

  const deviceSavedTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (deviceSavedTimerRef.current !== null) {
        window.clearTimeout(deviceSavedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (cloudSync?.device?.label) {
      setDeviceLabelInput(cloudSync.device.label);
    }
  }, [cloudSync?.device?.label]);

  const activeDevice = cloudSync?.device ?? null;
  const otherDevices = cloudSync?.otherDevices ?? [];
  const syncConfigured = Boolean(cloudSync?.configured);
  const loadRemoteFiles = cloudSync?.loadSourceFiles;

  // Build clear endpoint options for both From and To pickers
  const endpoints = useMemo<EndpointOption[]>(() => {
    const list: EndpointOption[] = [];
    if (activeDevice) {
      list.push({
        id: 'this_device',
        label: `This Device (${activeDevice.label})`,
        sublabel: `${activeDevice.platform} · ${activeDevice.syncMode === 'merged' ? 'Merged' : 'Separate'}`,
        targetScope: activeDevice.syncMode === 'merged' ? 'shared' : `device:${activeDevice.id}`,
      });
    }
    list.push({
      id: 'shared',
      label: 'Shared Merged Workspace',
      sublabel: 'Cloud workspace shared across merged devices',
      targetScope: 'shared',
    });
    for (const dev of otherDevices) {
      list.push({
        id: dev.id,
        label: `${dev.label} (${dev.platform})`,
        sublabel: dev.syncMode === 'merged' ? 'Merged mode (syncs via Shared)' : 'Separate bucket',
        targetScope: dev.syncMode === 'merged' ? 'shared' : `device:${dev.id}`,
      });
    }
    return list;
  }, [activeDevice, otherDevices]);

  // Keep default destination smart: if another device exists, default to This Device -> First Other Device
  // so pushing Windows -> Android is 1 click!
  useEffect(() => {
    if (otherDevices.length > 0 && !splitTargetDeviceId) {
      setSplitTargetDeviceId(otherDevices[0].id);
    }
    if (endpoints.length < 2) return;
    const validIds = new Set(endpoints.map((e) => e.id));
    if (!validIds.has(sourceId)) {
      setSourceId('this_device');
    }
    if (!validIds.has(destId) || destId === sourceId) {
      const preferred =
        otherDevices.find((d) => d.id !== sourceId)?.id ??
        endpoints.find((e) => e.id !== sourceId)?.id ??
        'shared';
      setDestId(preferred);
    }
  }, [endpoints, otherDevices, sourceId, destId, splitTargetDeviceId]);

  const sourceOption = endpoints.find((e) => e.id === sourceId) ?? endpoints[0];
  const destOption = endpoints.find((e) => e.id === destId) ?? endpoints[1] ?? endpoints[0];

  const destByPath = useMemo(() => {
    const map = new Map<string, SyncFileRecord>();
    for (const df of destFiles) {
      map.set(normalizeMatchPath(df.path || df.name), df);
    }
    return map;
  }, [destFiles]);

  const loadComparison = useCallback(
    async (srcId: string, dstId: string) => {
      if (!syncConfigured || !activeDevice?.id || !loadRemoteFiles) return;
      setLoadingFiles(true);
      setMergeStatusNote(null);
      try {
        const [srcList, dstList] = await Promise.all([
          loadRemoteFiles(srcId),
          loadRemoteFiles(dstId),
        ]);
        if (!mountedRef.current) return;
        const activeSrc = srcList.filter((f) => !f.deleted);
        const activeDst = dstList.filter((f) => !f.deleted);
        setSourceFiles(activeSrc);
        setDestFiles(activeDst);

        const dstMap = new Map<string, SyncFileRecord>();
        for (const df of activeDst) {
          dstMap.set(normalizeMatchPath(df.path || df.name), df);
        }

        const nextChecked: Record<string, boolean> = {};
        const nextActions: Record<string, MergeResolution> = {};
        for (const sf of activeSrc) {
          const match = dstMap.get(normalizeMatchPath(sf.path || sf.name));
          const identical = Boolean(match && match.content === sf.content);
          nextChecked[sf.id] = !identical;
          nextActions[sf.id] = match ? 'use_source' : 'use_source';
        }
        setCheckedFileIds(nextChecked);
        setConflictActions(nextActions);
        setExpandedPreviewIds({});
      } finally {
        if (mountedRef.current) {
          setLoadingFiles(false);
        }
      }
    },
    [syncConfigured, activeDevice?.id, loadRemoteFiles]
  );

  useEffect(() => {
    if (!syncConfigured || !activeDevice?.id || !sourceId || !destId) return;
    void loadComparison(sourceId, destId);
  }, [syncConfigured, activeDevice?.id, sourceId, destId, loadComparison]);

  const isSignedInForSync = Boolean(cloudSync?.configured && (authUserEmail || cloudSync?.device));

  if (!isSignedInForSync) {
    return (
      <div className="space-y-4" data-testid="settings-sync-panel">
        <SettingsSection title="Cloud Sync & Devices">
          <div className="space-y-2.5 p-4 text-xs">
            <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <Cloud className="h-4 w-4 text-[var(--accent)]" />
              <span>
                {!cloudSync?.configured
                  ? 'Cloud sync is not configured in this environment'
                  : 'Sign in to sync workspace files across devices'}
              </span>
            </div>
            <p className="leading-5 text-[var(--text-secondary)]">
              {!cloudSync?.configured
                ? 'Firebase Auth / Firestore environment keys are not configured. Workspace files continue saving locally to Disk or Browser IndexedDB.'
                : 'Sign in from the Account tab or top bar to sync files automatically across Windows and Android, or transfer files directionally with automatic pre-merge backups.'}
            </p>
            <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
              <span>
                Security guarantee: encrypted Vault API keys never leave this device and are never
                uploaded to Firestore.
              </span>
            </div>
          </div>
        </SettingsSection>
      </div>
    );
  }

  const handleSaveDeviceLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudSync || !deviceLabelInput.trim()) return;
    await cloudSync.renameDevice(deviceLabelInput.trim());
    if (!mountedRef.current) return;
    setDeviceSavedFeedback(true);
    if (deviceSavedTimerRef.current !== null) {
      window.clearTimeout(deviceSavedTimerRef.current);
    }
    deviceSavedTimerRef.current = window.setTimeout(() => {
      deviceSavedTimerRef.current = null;
      if (mountedRef.current) setDeviceSavedFeedback(false);
    }, 1800);
  };

  const handleSwapDirection = () => {
    setSourceId(destId);
    setDestId(sourceId);
  };

  const handleChangeSource = (nextSource: string) => {
    if (nextSource === destId) {
      setDestId(sourceId);
    }
    setSourceId(nextSource);
  };

  const handleChangeDest = (nextDest: string) => {
    if (nextDest === sourceId) {
      setSourceId(destId);
    }
    setDestId(nextDest);
  };

  const selectedFiles = sourceFiles.filter((sf) => checkedFileIds[sf.id]);
  const selectedCount = selectedFiles.length;
  const sameUnderlyingBucket =
    sourceOption && destOption && sourceOption.id !== 'this_device' && destOption.id !== 'this_device'
      ? sourceOption.targetScope === destOption.targetScope
      : false;

  const handleMergeSelected = async () => {
    if (!cloudSync || !sourceOption || !destOption || selectedCount === 0) return;
    setMergeStatusNote(null);

    const selections: Record<string, MergeResolution> = {};
    for (const sf of selectedFiles) {
      const hasConflict = destByPath.has(normalizeMatchPath(sf.path || sf.name));
      selections[sf.id] = hasConflict
        ? conflictActions[sf.id] ?? 'use_source'
        : 'use_source';
    }

    const snap = await cloudSync.mergeFiles({
      sourceDeviceId: sourceOption.id,
      sourceDeviceLabel: sourceOption.label,
      targetScope: destOption.targetScope,
      targetLabel: destOption.label,
      sourceFiles,
      selections,
      label: `${sourceOption.label} -> ${destOption.label}`,
    });
    if (!mountedRef.current) return;

    if (snap) {
      const n = snap.entries.length;
      setMergeStatusNote(
        `Saved backup & transferred ${n} ${n === 1 ? 'file' : 'files'} to ${destOption.label}. ${
          destOption.id !== 'this_device'
            ? 'The target device will pull these files automatically via live sync.'
            : 'Your workspace has been updated.'
        }`
      );
      void loadComparison(sourceId, destId);
    } else if (!cloudSync.syncError) {
      setMergeStatusNote(
        `All ${selectedCount} selected ${selectedCount === 1 ? 'file' : 'files'} already match ${destOption.label} — nothing needed to overwrite.`
      );
    }
  };

  const handleUnmergeSnapshot = async (snapshotId: string) => {
    if (!cloudSync) return;
    setMergeStatusNote(null);
    const ok = await cloudSync.unmergeSnapshot(snapshotId);
    if (mountedRef.current && ok) {
      setMergeStatusNote('Restored workspace from pre-merge backup snapshot.');
      void loadComparison(sourceId, destId);
    }
  };

  const handleSplitSingleFile = async (file: SyncFileRecord) => {
    if (!cloudSync || !splitTargetDeviceId) return;
    const targetDev = cloudSync.otherDevices.find((d) => d.id === splitTargetDeviceId);
    const ok = await cloudSync.splitFile(file, splitTargetDeviceId);
    if (!mountedRef.current) return;
    if (ok) {
      setMergeStatusNote(`Moved ${file.name} to ${targetDev?.label ?? 'selected device'} bucket.`);
      void loadComparison(sourceId, destId);
    }
  };

  const toggleAllFiles = (checked: boolean) => {
    const next: Record<string, boolean> = {};
    for (const sf of sourceFiles) {
      next[sf.id] = checked;
    }
    setCheckedFileIds(next);
  };

  return (
    <div className="space-y-5" data-testid="settings-sync-panel">
      {/* Error / Status Banners */}
      {cloudSync?.syncError && (
        <div
          role="alert"
          data-testid="sync-error-banner"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-error)] px-3 py-2 text-xs text-[var(--status-error)]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, transparent)' }}
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{cloudSync.syncError}</span>
        </div>
      )}

      {mergeStatusNote && (
        <div
          data-testid="sync-status-note"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-success)] px-3 py-2 text-xs text-[var(--status-success)]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-success) 10%, transparent)' }}
        >
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{mergeStatusNote}</span>
        </div>
      )}

      {/* This Device & Live Two-Way Sync */}
      <SettingsSection
        title="This Device"
        action={
          <button
            type="button"
            disabled={cloudSync?.syncing}
            data-testid="sync-now-btn"
            onClick={() => void cloudSync?.syncNow()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[28px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${cloudSync?.syncing ? 'animate-spin' : ''}`} />
            <span>{cloudSync?.syncing ? 'Syncing...' : 'Two-Way Sync Now'}</span>
          </button>
        }
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <DevicePlatformTile platform={activeDevice?.platform ?? 'Web'} active />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-[var(--text-primary)]">
                {activeDevice?.label ?? 'This Device'}
              </div>
              <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {authUserEmail ? `${authUserEmail} · ` : ''}
                {activeDevice?.platform ?? 'Web'} &middot; Live sync active &middot; Last synced:{' '}
                {formatRelativeTime(cloudSync?.lastSyncedAt ?? null)}
              </div>
            </div>
          </div>

          <form onSubmit={(e) => void handleSaveDeviceLabel(e)} className="flex gap-2">
            <input
              type="text"
              aria-label="Device name"
              data-testid="sync-device-name-input"
              value={deviceLabelInput}
              onChange={(e) => setDeviceLabelInput(e.target.value)}
              placeholder="Device name (e.g. Windows PC)"
              className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[16px] text-[var(--text-primary)] md:min-h-[32px] md:text-xs"
            />
            <button
              type="submit"
              data-testid="sync-device-name-save-btn"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[32px]"
            >
              {deviceSavedFeedback && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />}
              <span>Save</span>
            </button>
          </form>
        </div>

        <SettingsRow
          label="Workspace Sync Mode"
          description={
            activeDevice?.syncMode === 'separate'
              ? 'Separate per-device cloud bucket (manual push/pull)'
              : 'Merged workspace — stays synced live across all merged devices'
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
          label="Sync AI Chat Threads"
          description="Mirror non-sensitive AI conversations across signed-in devices"
          checked={Boolean(cloudSync?.syncThreads)}
          testId="sync-threads-checkbox"
          onToggle={() => cloudSync?.setSyncThreads(!cloudSync?.syncThreads)}
        />
      </SettingsSection>

      {/* Directional Backup & Merge Workbench (Fixes Windows <-> Android confusion!) */}
      <SettingsSection
        title="Directional Backup & File Transfer"
        description="Choose exactly where files come FROM and where they are saved TO. Every merge saves a restore snapshot first."
        testId="directional-merge-workbench"
      >
        <div className="space-y-3 p-4">
          {/* From -> Swap -> To Direction Bar */}
          <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_auto_1fr]">
            <label className="block min-w-0 space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                From (Source Files)
              </span>
              <select
                aria-label="Merge source"
                data-testid="merge-source-select"
                value={sourceId}
                onChange={(e) => handleChangeSource(e.target.value)}
                className="min-h-[44px] w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] md:min-h-[34px]"
              >
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center justify-center gap-1.5 pb-0.5">
              <button
                type="button"
                data-testid="merge-swap-direction-btn"
                title="Swap From and To devices"
                onClick={handleSwapDirection}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[34px]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span className="sm:hidden">Swap Direction</span>
              </button>
              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => void loadComparison(sourceId, destId)}
                aria-label="Reload file comparison"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[34px] md:min-w-[34px]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <label className="block min-w-0 space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                To (Destination)
              </span>
              <select
                aria-label="Merge destination"
                data-testid="merge-dest-select"
                value={destId}
                onChange={(e) => handleChangeDest(e.target.value)}
                className="min-h-[44px] w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] md:min-h-[34px]"
              >
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Crystal-Clear Direction Summary Strip */}
          {sourceOption && destOption && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">{sourceOption.label}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span className="font-semibold text-[var(--text-primary)]">{destOption.label}</span>
              <span className="text-[var(--text-muted)]">
                &middot;{' '}
                {sameUnderlyingBucket
                  ? 'Both use the Shared Merged Workspace automatically.'
                  : destOption.id === 'this_device'
                    ? 'Pulls selected files onto this device.'
                    : 'Saves backup & pushes directly to destination (live-synced automatically).'}
              </span>
            </div>
          )}

          {/* File Checklist */}
          {loadingFiles ? (
            <div className="flex items-center gap-2 py-4 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Comparing files between source and destination...</span>
            </div>
          ) : sourceFiles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
              No files found in <span className="font-medium text-[var(--text-primary)]">{sourceOption?.label}</span>.
              Try clicking <span className="font-medium text-[var(--text-primary)]">Swap</span> to change transfer direction.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>
                  {selectedCount} of {sourceFiles.length} selected for transfer
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleAllFiles(true)}
                    className="text-[var(--accent)] hover:underline"
                  >
                    Select all
                  </button>
                  <span>&middot;</span>
                  <button
                    type="button"
                    onClick={() => toggleAllFiles(false)}
                    className="text-[var(--text-secondary)] hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/45">
                {sourceFiles.map((sf) => {
                  const destMatch = destByPath.get(normalizeMatchPath(sf.path || sf.name));
                  const hasConflict = Boolean(destMatch);
                  const identical = Boolean(destMatch && destMatch.content === sf.content);
                  const checked = Boolean(checkedFileIds[sf.id]);
                  const previewOpen = Boolean(expandedPreviewIds[sf.id]);

                  return (
                    <li key={sf.id} className="p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCheckedFileIds((prev) => ({
                                ...prev,
                                [sf.id]: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                          />
                          <span className="truncate font-mono font-medium text-[var(--text-primary)]">
                            {sf.path || sf.name}
                          </span>
                          {identical ? (
                            <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                              Identical
                            </span>
                          ) : hasConflict ? (
                            <span className="shrink-0 rounded border border-[var(--status-warning)] px-1.5 py-0.5 text-[10px] text-[var(--status-warning)]">
                              Changed
                            </span>
                          ) : (
                            <span className="shrink-0 rounded border border-[var(--accent)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                              New
                            </span>
                          )}
                        </label>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {hasConflict && !identical && checked && (
                            <select
                              aria-label={`Conflict action for ${sf.name}`}
                              value={conflictActions[sf.id] ?? 'use_source'}
                              onChange={(e) =>
                                setConflictActions((prev) => ({
                                  ...prev,
                                  [sf.id]: e.target.value as MergeResolution,
                                }))
                              }
                              className="min-h-[38px] rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] md:min-h-[26px]"
                            >
                              <option value="use_source">Overwrite Destination</option>
                              <option value="keep_both">Keep Both Copies</option>
                              <option value="use_target">Keep Destination</option>
                            </select>
                          )}

                          {sourceId === 'shared' && otherDevices.length > 0 && (
                            <button
                              type="button"
                              title="Split file to selected device bucket"
                              onClick={() => void handleSplitSingleFile(sf)}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] md:min-h-[26px]"
                            >
                              <HardDrive className="h-3 w-3" />
                              <span>Split</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPreviewIds((prev) => ({
                                ...prev,
                                [sf.id]: !prev[sf.id],
                              }))
                            }
                            className="inline-flex min-h-[38px] items-center rounded px-1.5 py-0.5 text-[11px] text-[var(--accent)] hover:underline md:min-h-[26px]"
                          >
                            {previewOpen ? 'Hide' : 'Preview'}
                          </button>
                        </div>
                      </div>

                      {previewOpen && (
                        <div
                          className={`mt-2 grid gap-2 ${
                            destMatch ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                          }`}
                        >
                          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                            <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                              From: {sourceOption?.label}
                            </div>
                            <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-[var(--text-secondary)]">
                              {truncatePreview(sf.content) || '(empty file)'}
                            </pre>
                          </div>
                          {destMatch && (
                            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                                Current in {destOption?.label}
                              </div>
                              <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-[var(--text-secondary)]">
                                {truncatePreview(destMatch.content) || '(empty file)'}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {sourceId === 'shared' && otherDevices.length > 1 && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                  <span>Split destination device:</span>
                  <select
                    aria-label="Split destination device"
                    value={splitTargetDeviceId}
                    onChange={(e) => setSplitTargetDeviceId(e.target.value)}
                    className="min-h-[38px] rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] md:min-h-[26px]"
                  >
                    {otherDevices.map((dev: DeviceRecord) => (
                      <option key={dev.id} value={dev.id}>
                        {dev.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[var(--text-muted)]">
                  Automatically creates a rollback snapshot before modifying files.
                </span>
                <button
                  type="button"
                  disabled={cloudSync?.syncing || selectedCount === 0}
                  data-testid="merge-selected-btn"
                  onClick={() => void handleMergeSelected()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--accent)] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[34px]"
                >
                  <GitMerge className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>
                    Save Backup &amp; Merge {selectedCount > 0 ? `${selectedCount} ` : ''}to{' '}
                    {destOption?.label ?? 'Destination'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </SettingsSection>

      {/* Other Devices Quick Overview */}
      <SettingsSection title={`Synced Devices (${otherDevices.length})`}>
        {otherDevices.length === 0 ? (
          <div className="p-4 text-xs text-[var(--text-muted)]">
            No other devices registered on this account yet.
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {otherDevices.map((dev) => (
              <li
                key={dev.id}
                data-testid={`other-device-row-${dev.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <DevicePlatformTile platform={dev.platform} />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--text-primary)]">{dev.label}</div>
                    <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      {dev.platform} &middot; Active {formatRelativeTime(dev.lastSeenAt)}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                    {dev.fileCount} {dev.fileCount === 1 ? 'file' : 'files'}
                  </span>
                  <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                    {dev.syncMode === 'merged' ? 'Merged' : 'Separate'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>

      {/* Pre-Merge Backup Snapshots & Unmerge */}
      <SettingsSection
        title="Pre-Merge Backups & Restore"
        description="Roll back any merge safely without losing unrelated files."
      >
        {!cloudSync || cloudSync.snapshots.length === 0 ? (
          <div className="flex items-center gap-2 p-4 text-xs text-[var(--text-muted)]">
            <History className="h-3.5 w-3.5 shrink-0" />
            <span>No merge snapshots saved yet.</span>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {cloudSync.snapshots.map((snap) => (
              <li
                key={snap.id}
                data-testid={`merge-snapshot-row-${snap.id}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--text-primary)]">{snap.label}</div>
                  <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    {formatShortDate(snap.createdAt)} &middot; {snap.entries.length}{' '}
                    {snap.entries.length === 1 ? 'file' : 'files'} &middot; Scope: {snap.targetScope}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cloudSync.syncing}
                  data-testid={`unmerge-snapshot-btn-${snap.id}`}
                  onClick={() => void handleUnmergeSnapshot(snap.id)}
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[28px]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Unmerge / Restore</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
    </div>
  );
};
