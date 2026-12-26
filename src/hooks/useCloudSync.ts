import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceFile } from '@shared/types';
import {
  dismissMergePrompt,
  getLocalMergePromptDismissed,
  getLocalSyncThreadsEnabled,
  getOrCreateLocalDeviceId,
  isSyncConfigured,
  listDeviceFiles,
  listDevices,
  listSharedFiles,
  listSnapshots,
  mergeSelectedFiles,
  mirrorLastSeenUpdateId,
  pushWorkspaceFiles,
  registerOrLoadDevice,
  setDeviceSyncMode,
  setLocalMergePromptDismissed,
  setLocalSyncThreadsEnabled,
  splitFileToDevice,
  syncRecordToWorkspaceFile,
  unmergeFromSnapshot,
  updateDeviceLabel,
  type DeviceRecord,
  type DeviceSyncMode,
  type MergeResolution,
  type MergeSnapshot,
  type SyncFileRecord,
} from '@/services/syncService';

export interface UseCloudSyncOptions {
  uid: string | null;
  files: WorkspaceFile[];
  onApplyRemoteFiles?: (files: WorkspaceFile[]) => Promise<void>;
  enabled?: boolean;
}

export interface MergeFilesInput {
  sourceDeviceId: string | 'shared';
  sourceDeviceLabel: string;
  sourceFiles: SyncFileRecord[];
  selections: Record<string, MergeResolution>;
  label?: string;
}

export interface UseCloudSyncResult {
  configured: boolean;
  device: DeviceRecord | null;
  otherDevices: DeviceRecord[];
  shouldPromptMerge: boolean;
  syncing: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;
  snapshots: MergeSnapshot[];
  syncThreads: boolean;
  setSyncThreads: (enabled: boolean) => void;
  answerMergePrompt: (choice: 'merge' | 'separate') => Promise<void>;
  renameDevice: (label: string) => Promise<void>;
  setSyncMode: (mode: DeviceSyncMode) => Promise<void>;
  syncNow: () => Promise<void>;
  loadSourceFiles: (sourceDeviceId: string | 'shared') => Promise<SyncFileRecord[]>;
  mergeFiles: (params: MergeFilesInput) => Promise<MergeSnapshot | null>;
  unmergeSnapshot: (snapshotId: string) => Promise<boolean>;
  splitFile: (file: SyncFileRecord, targetDeviceId: string) => Promise<boolean>;
  mirrorSeenUpdateId: (updateId: string) => Promise<void>;
}

const PUSH_DEBOUNCE_MS = 1500;

function computeFilesSignature(files: WorkspaceFile[]): string {
  const parts = files
    .map((f) => `${f.id}|${f.path}|${f.name}|${f.language}|${f.content.length}|${hashQuick(f.content)}`)
    .sort();
  return parts.join(';;');
}

function hashQuick(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  return 'Cloud sync failed. Check your connection and try again.';
}

export function useCloudSync({
  uid,
  files,
  onApplyRemoteFiles,
  enabled = true,
}: UseCloudSyncOptions): UseCloudSyncResult {
  const configured = isSyncConfigured();
  const localDeviceId = useMemo(() => getOrCreateLocalDeviceId(), []);

  const [device, setDevice] = useState<DeviceRecord | null>(null);
  const [allDevices, setAllDevices] = useState<DeviceRecord[]>([]);
  const [shouldPromptMerge, setShouldPromptMerge] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<MergeSnapshot[]>([]);
  const [syncThreads, setSyncThreadsState] = useState<boolean>(() =>
    uid ? getLocalSyncThreadsEnabled(uid) : false
  );

  const filesRef = useRef<WorkspaceFile[]>(files);
  filesRef.current = files;

  const deviceRef = useRef<DeviceRecord | null>(device);
  deviceRef.current = device;

  const onApplyRemoteFilesRef = useRef(onApplyRemoteFiles);
  onApplyRemoteFilesRef.current = onApplyRemoteFiles;

  // Guard against push -> pull -> push echo loops.
  const applyingRemoteRef = useRef(false);
  const lastSyncedSignatureRef = useRef<string | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const filesSignature = useMemo(() => computeFilesSignature(files), [files]);

  const otherDevices = useMemo(
    () => allDevices.filter((d) => d.id !== localDeviceId),
    [allDevices, localDeviceId]
  );

  const setSyncThreads = useCallback(
    (next: boolean) => {
      setSyncThreadsState(next);
      if (uid) {
        setLocalSyncThreadsEnabled(uid, next);
      }
    },
    [uid]
  );

  const applyRemoteSafely = useCallback(async (records: SyncFileRecord[]) => {
    const callback = onApplyRemoteFilesRef.current;
    if (!callback) return;
    const mapped = records.filter((r) => !r.deleted).map(syncRecordToWorkspaceFile);
    applyingRemoteRef.current = true;
    lastSyncedSignatureRef.current = computeFilesSignature(mapped);
    try {
      await callback(mapped);
    } finally {
      applyingRemoteRef.current = false;
    }
  }, []);

  // Load thread sync preference when account changes
  useEffect(() => {
    setSyncThreadsState(uid ? getLocalSyncThreadsEnabled(uid) : false);
  }, [uid]);

  // Register device, detect other devices, and evaluate ask-once merge prompt
  useEffect(() => {
    if (!uid || !enabled || !configured) {
      setDevice(null);
      setAllDevices([]);
      setSnapshots([]);
      setShouldPromptMerge(false);
      setSyncError(null);
      lastSyncedSignatureRef.current = null;
      return;
    }

    let cancelled = false;
    setSyncError(null);

    const bootstrap = async () => {
      try {
        const registered = await registerOrLoadDevice(uid, {
          deviceId: localDeviceId,
          fileCount: filesRef.current.length,
        });
        if (cancelled || !registered) return;

        const [devices, loadedSnapshots] = await Promise.all([
          listDevices(uid),
          listSnapshots(uid),
        ]);
        if (cancelled) return;

        const others = devices.filter((d) => d.id !== localDeviceId);
        const othersWithFiles = others.filter((d) => d.fileCount > 0);
        const dismissedLocally = getLocalMergePromptDismissed(uid, localDeviceId);
        const alreadyDismissed = dismissedLocally || registered.mergePromptDismissed;

        let effectiveDevice = registered;

        if (othersWithFiles.length === 0) {
          // First-ever device (or no other device has files): auto-initialize silently as merged.
          if (!alreadyDismissed || registered.syncMode !== 'merged') {
            await Promise.all([
              setDeviceSyncMode(uid, localDeviceId, 'merged'),
              dismissMergePrompt(uid, localDeviceId, true),
            ]);
            effectiveDevice = {
              ...registered,
              syncMode: 'merged',
              mergePromptDismissed: true,
            };
          }
          if (!cancelled) {
            setShouldPromptMerge(false);
          }
        } else if (alreadyDismissed) {
          // Mirror remote dismissal into localStorage so future offline loads never re-prompt.
          if (!dismissedLocally) {
            setLocalMergePromptDismissed(uid, localDeviceId, true);
          }
          if (!cancelled) {
            setShouldPromptMerge(false);
          }
        } else if (!cancelled) {
          setShouldPromptMerge(true);
        }

        if (!cancelled) {
          setDevice(effectiveDevice);
          setAllDevices(devices.map((d) => (d.id === localDeviceId ? effectiveDevice : d)));
          setSnapshots(loadedSnapshots);
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError(toErrorMessage(err));
        }
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [uid, enabled, configured, localDeviceId]);

  const syncNow = useCallback(async () => {
    const activeDevice = deviceRef.current;
    if (!uid || !enabled || !configured || !activeDevice) return;
    if (applyingRemoteRef.current) return;

    setSyncing(true);
    setSyncError(null);
    try {
      const currentFiles = filesRef.current;
      await pushWorkspaceFiles(uid, activeDevice.id, activeDevice.syncMode, currentFiles, {
        deviceLabel: activeDevice.label,
      });
      lastSyncedSignatureRef.current = computeFilesSignature(currentFiles);
      const now = Date.now();
      setLastSyncedAt(now);
      setDevice((prev) =>
        prev ? { ...prev, fileCount: currentFiles.length, lastSeenAt: now } : prev
      );
      const refreshedDevices = await listDevices(uid);
      setAllDevices(refreshedDevices);
    } catch (err) {
      setSyncError(toErrorMessage(err));
    } finally {
      setSyncing(false);
    }
  }, [uid, enabled, configured]);

  // Debounced local workspace push (1.5s) with echo-loop guard
  useEffect(() => {
    if (!uid || !enabled || !configured || !device || shouldPromptMerge) return;
    if (applyingRemoteRef.current) return;
    if (lastSyncedSignatureRef.current === filesSignature) return;

    if (pushTimerRef.current) {
      clearTimeout(pushTimerRef.current);
    }
    pushTimerRef.current = setTimeout(() => {
      pushTimerRef.current = null;
      if (!applyingRemoteRef.current) {
        void syncNow();
      }
    }, PUSH_DEBOUNCE_MS);

    return () => {
      if (pushTimerRef.current) {
        clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
    };
  }, [uid, enabled, configured, device, shouldPromptMerge, filesSignature, syncNow]);

  const answerMergePrompt = useCallback(
    async (choice: 'merge' | 'separate') => {
      if (!uid || !configured) return;
      const nextMode: DeviceSyncMode = choice === 'merge' ? 'merged' : 'separate';
      setLocalMergePromptDismissed(uid, localDeviceId, true);
      setShouldPromptMerge(false);
      setSyncing(true);
      setSyncError(null);

      try {
        await Promise.all([
          setDeviceSyncMode(uid, localDeviceId, nextMode),
          dismissMergePrompt(uid, localDeviceId, true),
        ]);

        const updatedDevice: DeviceRecord = {
          ...(deviceRef.current ?? {
            id: localDeviceId,
            label: 'This Device',
            platform: 'Web',
            lastSeenAt: Date.now(),
            fileCount: filesRef.current.length,
          }),
          syncMode: nextMode,
          mergePromptDismissed: true,
        };
        setDevice(updatedDevice);
        deviceRef.current = updatedDevice;

        if (nextMode === 'merged') {
          const shared = await listSharedFiles(uid, false);
          if (shared.length > 0 && filesRef.current.length === 0) {
            await applyRemoteSafely(shared);
          } else {
            await pushWorkspaceFiles(uid, localDeviceId, 'merged', filesRef.current, {
              deviceLabel: updatedDevice.label,
            });
            lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
          }
        } else {
          await pushWorkspaceFiles(uid, localDeviceId, 'separate', filesRef.current, {
            deviceLabel: updatedDevice.label,
          });
          lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
        }

        const refreshed = await listDevices(uid);
        setAllDevices(refreshed);
        setLastSyncedAt(Date.now());
      } catch (err) {
        setSyncError(toErrorMessage(err));
      } finally {
        setSyncing(false);
      }
    },
    [uid, configured, localDeviceId, applyRemoteSafely]
  );

  const renameDevice = useCallback(
    async (label: string) => {
      const trimmed = label.trim().slice(0, 64);
      if (!uid || !configured || !trimmed) return;
      setSyncError(null);
      try {
        await updateDeviceLabel(uid, localDeviceId, trimmed);
        setDevice((prev) => (prev ? { ...prev, label: trimmed } : prev));
        setAllDevices((prev) =>
          prev.map((d) => (d.id === localDeviceId ? { ...d, label: trimmed } : d))
        );
      } catch (err) {
        setSyncError(toErrorMessage(err));
      }
    },
    [uid, configured, localDeviceId]
  );

  const setSyncMode = useCallback(
    async (mode: DeviceSyncMode) => {
      if (!uid || !configured) return;
      setSyncing(true);
      setSyncError(null);
      try {
        await setDeviceSyncMode(uid, localDeviceId, mode);
        setDevice((prev) => (prev ? { ...prev, syncMode: mode } : prev));
        setAllDevices((prev) =>
          prev.map((d) => (d.id === localDeviceId ? { ...d, syncMode: mode } : d))
        );
        await pushWorkspaceFiles(uid, localDeviceId, mode, filesRef.current, {
          deviceLabel: deviceRef.current?.label,
        });
        lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
        setLastSyncedAt(Date.now());
      } catch (err) {
        setSyncError(toErrorMessage(err));
      } finally {
        setSyncing(false);
      }
    },
    [uid, configured, localDeviceId]
  );

  const loadSourceFiles = useCallback(
    async (sourceDeviceId: string | 'shared'): Promise<SyncFileRecord[]> => {
      if (!uid || !configured) return [];
      setSyncError((prev) => (prev === null ? prev : null));
      try {
        if (sourceDeviceId === 'shared') {
          return await listSharedFiles(uid, false);
        }
        return await listDeviceFiles(uid, sourceDeviceId, false);
      } catch (err) {
        setSyncError(toErrorMessage(err));
        return [];
      }
    },
    [uid, configured]
  );

  const mergeFiles = useCallback(
    async (params: MergeFilesInput): Promise<MergeSnapshot | null> => {
      const activeDevice = deviceRef.current;
      if (!uid || !configured || !activeDevice) return null;

      setSyncing(true);
      setSyncError(null);
      try {
        const targetScope: 'shared' | `device:${string}` =
          activeDevice.syncMode === 'merged' ? 'shared' : `device:${activeDevice.id}`;
        const targetFiles =
          targetScope === 'shared'
            ? await listSharedFiles(uid, false)
            : await listDeviceFiles(uid, activeDevice.id, false);

        const result = await mergeSelectedFiles(uid, {
          sourceDeviceId: params.sourceDeviceId,
          sourceDeviceLabel: params.sourceDeviceLabel,
          targetScope,
          sourceFiles: params.sourceFiles,
          targetFiles,
          selections: params.selections,
          actingDeviceId: activeDevice.id,
          label: params.label,
        });

        if (result.snapshot) {
          setSnapshots((prev) => [result.snapshot!, ...prev]);
          await applyRemoteSafely(result.appliedFiles);
          setLastSyncedAt(Date.now());
        }
        return result.snapshot;
      } catch (err) {
        setSyncError(toErrorMessage(err));
        return null;
      } finally {
        setSyncing(false);
      }
    },
    [uid, configured, applyRemoteSafely]
  );

  const unmergeSnapshot = useCallback(
    async (snapshotId: string): Promise<boolean> => {
      const activeDevice = deviceRef.current;
      if (!uid || !configured || !snapshotId) return false;

      setSyncing(true);
      setSyncError(null);
      try {
        const { snapshot, restoredFiles } = await unmergeFromSnapshot(uid, snapshotId);
        if (!snapshot) return false;

        const currentScope =
          activeDevice?.syncMode === 'merged'
            ? 'shared'
            : activeDevice
              ? `device:${activeDevice.id}`
              : null;

        if (currentScope && snapshot.targetScope === currentScope) {
          await applyRemoteSafely(restoredFiles);
        }
        setLastSyncedAt(Date.now());
        const refreshedSnapshots = await listSnapshots(uid);
        setSnapshots(refreshedSnapshots);
        return true;
      } catch (err) {
        setSyncError(toErrorMessage(err));
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [uid, configured, applyRemoteSafely]
  );

  const splitFile = useCallback(
    async (file: SyncFileRecord, targetDeviceId: string): Promise<boolean> => {
      if (!uid || !configured) return false;
      setSyncing(true);
      setSyncError(null);
      try {
        const ok = await splitFileToDevice(uid, file, targetDeviceId);
        if (ok && deviceRef.current?.syncMode === 'merged') {
          const remaining = await listSharedFiles(uid, false);
          await applyRemoteSafely(remaining);
        }
        return ok;
      } catch (err) {
        setSyncError(toErrorMessage(err));
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [uid, configured, applyRemoteSafely]
  );

  const mirrorSeenUpdateId = useCallback(
    async (updateId: string) => {
      if (!uid || !configured || !updateId) return;
      try {
        const ok = await mirrorLastSeenUpdateId(uid, localDeviceId, updateId);
        if (ok) {
          setDevice((prev) => (prev ? { ...prev, lastSeenUpdateId: updateId } : prev));
        }
      } catch {
        // Non-critical metadata mirror; ignore transient network errors.
      }
    },
    [uid, configured, localDeviceId]
  );

  return useMemo(
    () => ({
      configured,
      device,
      otherDevices,
      shouldPromptMerge,
      syncing,
      lastSyncedAt,
      syncError,
      snapshots,
      syncThreads,
      setSyncThreads,
      answerMergePrompt,
      renameDevice,
      setSyncMode,
      syncNow,
      loadSourceFiles,
      mergeFiles,
      unmergeSnapshot,
      splitFile,
      mirrorSeenUpdateId,
    }),
    [
      configured,
      device,
      otherDevices,
      shouldPromptMerge,
      syncing,
      lastSyncedAt,
      syncError,
      snapshots,
      syncThreads,
      setSyncThreads,
      answerMergePrompt,
      renameDevice,
      setSyncMode,
      syncNow,
      loadSourceFiles,
      mergeFiles,
      unmergeSnapshot,
      splitFile,
      mirrorSeenUpdateId,
    ]
  );
}
