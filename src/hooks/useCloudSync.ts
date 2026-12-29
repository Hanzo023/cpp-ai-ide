import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceFile } from '@shared/types';
import {
  STORAGE_MODE_CHANGED_EVENT,
  getAppliedSyncedFilesFor,
  normalizeSyncedWorkspaceFiles,
} from '@/hooks/useWorkspace';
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
  resolveDeviceFileScope,
  setDeviceSyncMode,
  setLocalMergePromptDismissed,
  setLocalSyncThreadsEnabled,
  splitFileToDevice,
  subscribeDevicesList,
  subscribeScopeFiles,
  syncRecordToWorkspaceFile,
  unmergeFromSnapshot,
  updateDeviceLabel,
  workspaceFileToSyncRecord,
  type DeviceRecord,
  type DeviceSyncMode,
  type MergeResolution,
  type MergeSnapshot,
  type SyncFileRecord,
} from '@/services/syncService';

export interface UseCloudSyncOptions {
  uid: string | null;
  files: WorkspaceFile[];
  onApplyRemoteFiles?: (files: WorkspaceFile[]) => Promise<void | WorkspaceFile[]>;
  enabled?: boolean;
  sessionId?: string | null;
}

export interface MergeFilesInput {
  sourceDeviceId: string | 'shared' | 'this_device';
  sourceDeviceLabel: string;
  targetScope?: 'shared' | `device:${string}`;
  targetLabel?: string;
  sourceFiles: SyncFileRecord[];
  selections: Record<string, MergeResolution>;
  label?: string;
}

export interface RemoteSyncNotice {
  count: number;
  fromLabel: string;
  at: number;
}

export interface UseCloudSyncResult {
  configured: boolean;
  localDeviceId: string;
  device: DeviceRecord | null;
  allDevices: DeviceRecord[];
  otherDevices: DeviceRecord[];
  shouldPromptMerge: boolean;
  syncing: boolean;
  lastSyncedAt: number | null;
  lastRemoteSyncNotice: RemoteSyncNotice | null;
  syncError: string | null;
  snapshots: MergeSnapshot[];
  syncThreads: boolean;
  setSyncThreads: (enabled: boolean) => void;
  answerMergePrompt: (choice: 'merge' | 'separate') => Promise<void>;
  renameDevice: (label: string) => Promise<void>;
  setSyncMode: (mode: DeviceSyncMode) => Promise<void>;
  syncNow: () => Promise<void>;
  loadSourceFiles: (sourceDeviceId: string | 'shared' | 'this_device') => Promise<SyncFileRecord[]>;
  mergeFiles: (params: MergeFilesInput) => Promise<MergeSnapshot | null>;
  unmergeSnapshot: (snapshotId: string) => Promise<boolean>;
  splitFile: (file: SyncFileRecord, targetDeviceId: string) => Promise<boolean>;
  mirrorSeenUpdateId: (updateId: string) => Promise<void>;
}

const PUSH_DEBOUNCE_MS = 1500;

export function computeFilesSignature(files: WorkspaceFile[]): string {
  const parts = files
    .map((f) => `${f.id}|${f.path}|${f.name}|${f.language}|${f.content.length}|${hashQuick(f.content)}`)
    .sort();
  return parts.join(';;');
}

export interface MergedBootstrapDecision {
  action: 'apply_remote' | 'baseline_synced' | 'baseline_empty_remote' | 'diverged_no_delete';
  signature: string | null;
  hasBaseline: boolean;
}

/**
 * Pure bootstrap reconciliation helper that prevents blind remote soft-deletes
 * or overwrites when a device boots with stale/empty/diverged local state.
 */
export function reconcileMergedBootstrap(
  remoteFiles: SyncFileRecord[],
  localFiles: WorkspaceFile[]
): MergedBootstrapDecision {
  const activeRemote = remoteFiles.filter((r) => !r.deleted);
  if (activeRemote.length === 0) {
    return { action: 'baseline_empty_remote', signature: null, hasBaseline: true };
  }
  if (localFiles.length === 0) {
    return { action: 'apply_remote', signature: null, hasBaseline: true };
  }
  const normalizedRemote = normalizeSyncedWorkspaceFiles(
    activeRemote.map(syncRecordToWorkspaceFile)
  );
  const normalizedLocal = normalizeSyncedWorkspaceFiles(localFiles);
  const remoteSig = computeFilesSignature(normalizedRemote);
  const localSig = computeFilesSignature(localFiles);
  const normalizedLocalSig = computeFilesSignature(normalizedLocal);
  if (remoteSig === localSig || remoteSig === normalizedLocalSig) {
    return { action: 'baseline_synced', signature: localSig, hasBaseline: true };
  }
  return { action: 'diverged_no_delete', signature: localSig, hasBaseline: false };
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
  sessionId,
}: UseCloudSyncOptions): UseCloudSyncResult {
  const configured = isSyncConfigured();
  const localDeviceId = useMemo(() => getOrCreateLocalDeviceId(), []);

  const [device, setDevice] = useState<DeviceRecord | null>(null);
  const [allDevices, setAllDevices] = useState<DeviceRecord[]>([]);
  const [shouldPromptMerge, setShouldPromptMerge] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastRemoteSyncNotice, setLastRemoteSyncNotice] = useState<RemoteSyncNotice | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<MergeSnapshot[]>([]);
  const [syncThreads, setSyncThreadsState] = useState<boolean>(() =>
    uid ? getLocalSyncThreadsEnabled(uid) : false
  );

  const filesRef = useRef<WorkspaceFile[]>(files);
  filesRef.current = files;

  const deviceRef = useRef<DeviceRecord | null>(device);
  deviceRef.current = device;

  const allDevicesRef = useRef<DeviceRecord[]>(allDevices);
  allDevicesRef.current = allDevices;

  const sessionIdRef = useRef<string | null | undefined>(sessionId);
  sessionIdRef.current = sessionId;

  const onApplyRemoteFilesRef = useRef(onApplyRemoteFiles);
  onApplyRemoteFilesRef.current = onApplyRemoteFiles;

  // Guard against push -> pull -> push echo loops, blind tombstones, and cross-account races.
  const applyingRemoteRef = useRef(false);
  const hasBaselineRef = useRef(false);
  const awaitingModeSwitchFilesRef = useRef(false);
  const lastSyncedSignatureRef = useRef<string | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const prevContextRef = useRef<{ uid: string | null; enabled: boolean; configured: boolean }>({
    uid,
    enabled,
    configured,
  });
  const uidGenRef = useRef(0);
  if (
    prevContextRef.current.uid !== uid ||
    prevContextRef.current.enabled !== enabled ||
    prevContextRef.current.configured !== configured
  ) {
    prevContextRef.current = { uid, enabled, configured };
    uidGenRef.current += 1;
    hasBaselineRef.current = false;
    awaitingModeSwitchFilesRef.current = false;
    lastSyncedSignatureRef.current = null;
    if (pushTimerRef.current) {
      clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
  }
  const activeUidRef = useRef<string | null>(uid);
  activeUidRef.current = uid;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uidGenRef.current += 1;
      if (pushTimerRef.current) {
        clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
    };
  }, []);

  const isContextStale = useCallback((gen: number, expectedUid: string): boolean => {
    return !mountedRef.current || uidGenRef.current !== gen || activeUidRef.current !== expectedUid;
  }, []);

  // Switching disk <-> indexeddb swaps out the entire file list; clear the baseline
  // immediately so the mode switch never triggers destructive remote tombstones.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const handleStorageModeChanged = () => {
      hasBaselineRef.current = false;
      awaitingModeSwitchFilesRef.current = true;
      lastSyncedSignatureRef.current = null;
      if (pushTimerRef.current) {
        clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
    };
    window.addEventListener(STORAGE_MODE_CHANGED_EVENT, handleStorageModeChanged);
    return () => {
      window.removeEventListener(STORAGE_MODE_CHANGED_EVENT, handleStorageModeChanged);
    };
  }, []);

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

  const applyRemoteSafely = useCallback(
    async (
      records: SyncFileRecord[],
      gen: number,
      expectedUid: string,
      establishBaseline = false
    ) => {
      const callback = onApplyRemoteFilesRef.current;
      if (!callback || isContextStale(gen, expectedUid)) return;
      const mapped = records.filter((r) => !r.deleted).map(syncRecordToWorkspaceFile);
      const normalized = normalizeSyncedWorkspaceFiles(mapped);
      const prevSignature = lastSyncedSignatureRef.current;
      const prevBaseline = hasBaselineRef.current;

      applyingRemoteRef.current = true;
      try {
        const applied = await callback(normalized);
        if (isContextStale(gen, expectedUid)) return;
        const effective = Array.isArray(applied)
          ? applied
          : (getAppliedSyncedFilesFor(normalized) ?? normalized);
        lastSyncedSignatureRef.current = computeFilesSignature(effective);
        if (establishBaseline) {
          hasBaselineRef.current = true;
        }
        awaitingModeSwitchFilesRef.current = false;
      } catch (err) {
        if (!isContextStale(gen, expectedUid)) {
          lastSyncedSignatureRef.current = prevSignature;
          hasBaselineRef.current = prevBaseline;
        }
        throw err;
      } finally {
        applyingRemoteRef.current = false;
      }
    },
    [isContextStale]
  );

  // Load thread sync preference when account changes
  useEffect(() => {
    setSyncThreadsState(uid ? getLocalSyncThreadsEnabled(uid) : false);
  }, [uid]);

  // Register device, detect other devices, evaluate ask-once merge prompt,
  // and pull/reconcile the active scope before allowing any auto-deletes.
  useEffect(() => {
    if (!uid || !enabled || !configured) {
      setDevice(null);
      setAllDevices([]);
      setSnapshots([]);
      setShouldPromptMerge(false);
      setSyncing(false);
      setSyncError(null);
      hasBaselineRef.current = false;
      awaitingModeSwitchFilesRef.current = false;
      lastSyncedSignatureRef.current = null;
      return;
    }

    const capturedUid = uid;
    const gen = uidGenRef.current;
    let cancelled = false;
    const stale = () => cancelled || isContextStale(gen, capturedUid);

    setDevice(null);
    setAllDevices([]);
    setSnapshots([]);
    setShouldPromptMerge(false);
    setSyncing(false);
    setSyncError(null);
    hasBaselineRef.current = false;
    awaitingModeSwitchFilesRef.current = false;
    lastSyncedSignatureRef.current = null;

    const bootstrap = async () => {
      try {
        const registered = await registerOrLoadDevice(capturedUid, {
          deviceId: localDeviceId,
          fileCount: filesRef.current.length,
          ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}),
        });
        if (stale() || !registered) return;

        const [devices, loadedSnapshots] = await Promise.all([
          listDevices(capturedUid),
          listSnapshots(capturedUid),
        ]);
        if (stale()) return;

        const others = devices.filter((d) => d.id !== localDeviceId);
        const othersWithFiles = others.filter((d) => d.fileCount > 0);
        const dismissedLocally = getLocalMergePromptDismissed(capturedUid, localDeviceId);
        const alreadyDismissed = dismissedLocally || registered.mergePromptDismissed;

        let effectiveDevice = registered;
        let promptMerge = false;

        if (othersWithFiles.length === 0) {
          // First-ever device (or no other device has files): auto-initialize silently as merged.
          if (!alreadyDismissed || registered.syncMode !== 'merged') {
            await setDeviceSyncMode(capturedUid, localDeviceId, 'merged');
            if (stale()) return;
            await dismissMergePrompt(capturedUid, localDeviceId, true);
            if (stale()) return;
            effectiveDevice = {
              ...registered,
              syncMode: 'merged',
              mergePromptDismissed: true,
            };
          }
          promptMerge = false;
        } else if (alreadyDismissed) {
          // Mirror remote dismissal into localStorage so future offline loads never re-prompt.
          if (!dismissedLocally) {
            setLocalMergePromptDismissed(capturedUid, localDeviceId, true);
          }
          promptMerge = false;
        } else {
          promptMerge = true;
        }

        // Pull and reconcile before publishing `device` so the debounced push effect
        // can never soft-delete remote files absent locally on returning boot.
        if (!promptMerge) {
          const remoteFiles =
            effectiveDevice.syncMode === 'merged'
              ? await listSharedFiles(capturedUid, false)
              : await listDeviceFiles(capturedUid, localDeviceId, false);
          if (stale()) return;

          const decision = reconcileMergedBootstrap(remoteFiles, filesRef.current);
          if (decision.action === 'apply_remote' && effectiveDevice.syncMode === 'merged') {
            await applyRemoteSafely(remoteFiles, gen, capturedUid, true);
            if (stale()) return;
          } else if (decision.action === 'apply_remote') {
            // In separate mode with empty local files, lock empty signature without deleting remote backups.
            lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
            hasBaselineRef.current = false;
          } else {
            lastSyncedSignatureRef.current = decision.signature;
            hasBaselineRef.current = decision.hasBaseline;
          }
        }

        if (!stale()) {
          setShouldPromptMerge(promptMerge);
          setDevice(effectiveDevice);
          deviceRef.current = effectiveDevice;
          setAllDevices(devices.map((d) => (d.id === localDeviceId ? effectiveDevice : d)));
          setSnapshots(loadedSnapshots);
        }
      } catch (err) {
        if (!stale()) {
          setSyncError(toErrorMessage(err));
        }
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [uid, enabled, configured, localDeviceId, isContextStale, applyRemoteSafely]);

  // Subscribe in real time to devices list so active devices, revocations, and counts stay fresh
  useEffect(() => {
    if (!uid || !enabled || !configured) return;
    const capturedUid = uid;
    const gen = uidGenRef.current;
    return subscribeDevicesList(capturedUid, (devices) => {
      if (isContextStale(gen, capturedUid)) return;
      setAllDevices(devices);
      const mine = devices.find((d) => d.id === localDeviceId);
      if (mine) {
        setDevice((prev) => (prev ? { ...prev, ...mine } : mine));
      }
    });
  }, [uid, enabled, configured, localDeviceId, isContextStale]);

  // Real-time Firestore listener on this device's active file scope so files pushed
  // from another device (e.g. Windows -> Android) appear automatically without manual pull.
  const activeScopeForListener = device ? resolveDeviceFileScope(device) : null;

  useEffect(() => {
    if (!uid || !enabled || !configured || !activeScopeForListener || shouldPromptMerge) return;
    const capturedUid = uid;
    const gen = uidGenRef.current;

    return subscribeScopeFiles(capturedUid, activeScopeForListener, (remoteFiles) => {
      if (isContextStale(gen, capturedUid) || applyingRemoteRef.current) return;
      const activeRemote = remoteFiles.filter((r) => !r.deleted);
      if (activeRemote.length === 0) return;

      const localList = filesRef.current;
      const localByPath = new Map<string, WorkspaceFile>();
      for (const lf of localList) {
        localByPath.set((lf.path || lf.name).trim().replace(/\\/g, '/').toLowerCase(), lf);
      }

      // Only pull automatically when another device wrote new/newer content.
      let changedFromRemote = 0;
      let latestOriginLabel = 'another device';
      const mergedByPath = new Map<string, WorkspaceFile>(localByPath);

      for (const rf of activeRemote) {
        if (rf.updatedByDeviceId === localDeviceId) continue;
        const key = (rf.path || rf.name).trim().replace(/\\/g, '/').toLowerCase();
        const existing = localByPath.get(key);
        if (!existing || (rf.content !== existing.content && rf.updatedAt > existing.updatedAt)) {
          mergedByPath.set(key, syncRecordToWorkspaceFile(rf));
          changedFromRemote += 1;
          if (rf.originDeviceLabel) latestOriginLabel = rf.originDeviceLabel;
        }
      }

      if (changedFromRemote === 0) return;

      const nextRecords = Array.from(mergedByPath.values()).map((wf) =>
        workspaceFileToSyncRecord(wf, localDeviceId, deviceRef.current?.label)
      );
      void applyRemoteSafely(nextRecords, gen, capturedUid, true).then(() => {
        if (isContextStale(gen, capturedUid)) return;
        const now = Date.now();
        setLastSyncedAt(now);
        setLastRemoteSyncNotice({
          count: changedFromRemote,
          fromLabel: latestOriginLabel,
          at: now,
        });
      });
    });
  }, [
    uid,
    enabled,
    configured,
    activeScopeForListener,
    shouldPromptMerge,
    localDeviceId,
    isContextStale,
    applyRemoteSafely,
  ]);

  const syncNow = useCallback(async () => {
    const activeDevice = deviceRef.current;
    if (!uid || !enabled || !configured || !activeDevice) return;
    if (applyingRemoteRef.current) return;

    const capturedUid = uid;
    const gen = uidGenRef.current;
    setSyncing(true);
    setSyncError(null);
    try {
      // Smart two-way sync: pull any newer files pushed by another device before pushing local files
      const remoteFiles =
        activeDevice.syncMode === 'merged'
          ? await listSharedFiles(capturedUid, false)
          : await listDeviceFiles(capturedUid, activeDevice.id, false);
      if (isContextStale(gen, capturedUid)) return;

      let effectiveFiles = filesRef.current;
      const localByPath = new Map<string, WorkspaceFile>();
      for (const lf of effectiveFiles) {
        localByPath.set((lf.path || lf.name).trim().replace(/\\/g, '/').toLowerCase(), lf);
      }

      let pulledCount = 0;
      const mergedByPath = new Map<string, WorkspaceFile>(localByPath);
      for (const rf of remoteFiles) {
        if (rf.deleted || rf.updatedByDeviceId === activeDevice.id) continue;
        const key = (rf.path || rf.name).trim().replace(/\\/g, '/').toLowerCase();
        const existing = localByPath.get(key);
        if (!existing || (rf.content !== existing.content && rf.updatedAt > existing.updatedAt)) {
          mergedByPath.set(key, syncRecordToWorkspaceFile(rf));
          pulledCount += 1;
        }
      }

      if (pulledCount > 0) {
        const mergedList = Array.from(mergedByPath.values());
        await applyRemoteSafely(
          mergedList.map((wf) => workspaceFileToSyncRecord(wf, activeDevice.id, activeDevice.label)),
          gen,
          capturedUid,
          true
        );
        if (isContextStale(gen, capturedUid)) return;
        effectiveFiles = mergedList;
      }

      await pushWorkspaceFiles(capturedUid, activeDevice.id, activeDevice.syncMode, effectiveFiles, {
        deviceLabel: activeDevice.label,
        allowDeletes: hasBaselineRef.current,
      });
      if (isContextStale(gen, capturedUid)) return;
      lastSyncedSignatureRef.current = computeFilesSignature(effectiveFiles);
      const now = Date.now();
      setLastSyncedAt(now);
      setDevice((prev) =>
        prev ? { ...prev, fileCount: effectiveFiles.length, lastSeenAt: now } : prev
      );
      const refreshedDevices = await listDevices(capturedUid);
      if (isContextStale(gen, capturedUid)) return;
      setAllDevices(refreshedDevices);
    } catch (err) {
      if (!isContextStale(gen, capturedUid)) {
        setSyncError(toErrorMessage(err));
      }
    } finally {
      if (!isContextStale(gen, capturedUid)) {
        setSyncing(false);
      }
    }
  }, [uid, enabled, configured, isContextStale, applyRemoteSafely]);

  // Debounced local workspace push (1.5s) with echo-loop and mode-switch guards
  useEffect(() => {
    if (!uid || !enabled || !configured || !device || shouldPromptMerge) return;
    if (applyingRemoteRef.current) return;
    if (awaitingModeSwitchFilesRef.current) {
      // Absorb the file-list swap caused by switching disk <-> indexeddb without pushing.
      awaitingModeSwitchFilesRef.current = false;
      lastSyncedSignatureRef.current = filesSignature;
      return;
    }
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
      const capturedUid = uid;
      const gen = uidGenRef.current;
      const nextMode: DeviceSyncMode = choice === 'merge' ? 'merged' : 'separate';
      setSyncing(true);
      setSyncError(null);

      try {
        // Persist mode and dismissal in Firestore BEFORE updating localStorage or closing the prompt.
        await setDeviceSyncMode(capturedUid, localDeviceId, nextMode);
        if (isContextStale(gen, capturedUid)) return;
        await dismissMergePrompt(capturedUid, localDeviceId, true);
        if (isContextStale(gen, capturedUid)) return;

        setLocalMergePromptDismissed(capturedUid, localDeviceId, true);
        setShouldPromptMerge(false);
        hasBaselineRef.current = false;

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

        const remoteFiles =
          nextMode === 'merged'
            ? await listSharedFiles(capturedUid, false)
            : await listDeviceFiles(capturedUid, localDeviceId, false);
        if (isContextStale(gen, capturedUid)) return;

        const decision = reconcileMergedBootstrap(remoteFiles, filesRef.current);
        if (nextMode === 'merged' && decision.action === 'apply_remote') {
          await applyRemoteSafely(remoteFiles, gen, capturedUid, true);
        } else if (decision.action === 'baseline_synced') {
          lastSyncedSignatureRef.current = decision.signature;
          hasBaselineRef.current = true;
        } else {
          // Never soft-delete existing remote files when choosing merge/separate with local files.
          await pushWorkspaceFiles(capturedUid, localDeviceId, nextMode, filesRef.current, {
            deviceLabel: updatedDevice.label,
            allowDeletes: false,
          });
          if (isContextStale(gen, capturedUid)) return;
          lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
          hasBaselineRef.current = decision.action === 'baseline_empty_remote';
        }
        if (isContextStale(gen, capturedUid)) return;

        const refreshed = await listDevices(capturedUid);
        if (isContextStale(gen, capturedUid)) return;
        setAllDevices(refreshed);
        setLastSyncedAt(Date.now());
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, configured, localDeviceId, isContextStale, applyRemoteSafely]
  );

  const renameDevice = useCallback(
    async (label: string) => {
      const trimmed = label.trim().slice(0, 64);
      if (!uid || !configured || !trimmed) return;
      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncError(null);
      try {
        await updateDeviceLabel(capturedUid, localDeviceId, trimmed);
        if (isContextStale(gen, capturedUid)) return;
        setDevice((prev) => (prev ? { ...prev, label: trimmed } : prev));
        setAllDevices((prev) =>
          prev.map((d) => (d.id === localDeviceId ? { ...d, label: trimmed } : d))
        );
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
      }
    },
    [uid, configured, localDeviceId, isContextStale]
  );

  const setSyncMode = useCallback(
    async (mode: DeviceSyncMode) => {
      if (!uid || !configured) return;
      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        // Pull the target scope BEFORE switching mode or pushing so remote files are never tombstoned blindly.
        const remoteFiles =
          mode === 'merged'
            ? await listSharedFiles(capturedUid, false)
            : await listDeviceFiles(capturedUid, localDeviceId, false);
        if (isContextStale(gen, capturedUid)) return;

        await setDeviceSyncMode(capturedUid, localDeviceId, mode);
        if (isContextStale(gen, capturedUid)) return;

        hasBaselineRef.current = false;
        const nextDevice: DeviceRecord = {
          ...(deviceRef.current ?? {
            id: localDeviceId,
            label: 'This Device',
            platform: 'Web',
            lastSeenAt: Date.now(),
            fileCount: filesRef.current.length,
            mergePromptDismissed: true,
          }),
          syncMode: mode,
        };
        deviceRef.current = nextDevice;
        setDevice((prev) => (prev ? { ...prev, syncMode: mode } : nextDevice));
        setAllDevices((prev) =>
          prev.map((d) => (d.id === localDeviceId ? { ...d, syncMode: mode } : d))
        );

        const decision = reconcileMergedBootstrap(remoteFiles, filesRef.current);
        if (mode === 'merged' && decision.action === 'apply_remote') {
          await applyRemoteSafely(remoteFiles, gen, capturedUid, true);
        } else if (decision.action === 'baseline_synced') {
          lastSyncedSignatureRef.current = decision.signature;
          hasBaselineRef.current = true;
        } else {
          await pushWorkspaceFiles(capturedUid, localDeviceId, mode, filesRef.current, {
            deviceLabel: nextDevice.label,
            allowDeletes: false,
          });
          if (isContextStale(gen, capturedUid)) return;
          lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
          hasBaselineRef.current = decision.action === 'baseline_empty_remote';
        }
        if (isContextStale(gen, capturedUid)) return;
        setLastSyncedAt(Date.now());
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, configured, localDeviceId, isContextStale, applyRemoteSafely]
  );

  const loadSourceFiles = useCallback(
    async (sourceDeviceId: string | 'shared' | 'this_device'): Promise<SyncFileRecord[]> => {
      if (sourceDeviceId === 'this_device') {
        const label = deviceRef.current?.label ?? 'This Device';
        return filesRef.current.map((f) => workspaceFileToSyncRecord(f, localDeviceId, label));
      }
      if (!uid || !configured) return [];
      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncError((prev) => (prev === null ? prev : null));
      try {
        if (sourceDeviceId === 'shared') {
          return await listSharedFiles(capturedUid, false);
        }
        // Resolve the selected device's actual bucket (merged devices store files in sharedFiles!)
        const matched = allDevicesRef.current.find((d) => d.id === sourceDeviceId);
        if (matched?.syncMode === 'merged') {
          const [shared, separate] = await Promise.all([
            listSharedFiles(capturedUid, false),
            listDeviceFiles(capturedUid, sourceDeviceId, false),
          ]);
          return shared.length > 0 ? shared : separate;
        }
        return await listDeviceFiles(capturedUid, sourceDeviceId, false);
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
        return [];
      }
    },
    [uid, configured, localDeviceId, isContextStale]
  );

  const mergeFiles = useCallback(
    async (params: MergeFilesInput): Promise<MergeSnapshot | null> => {
      const activeDevice = deviceRef.current;
      if (!uid || !configured || !activeDevice) return null;

      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const ownScope: 'shared' | `device:${string}` =
          activeDevice.syncMode === 'merged' ? 'shared' : `device:${activeDevice.id}`;
        const targetScope: 'shared' | `device:${string}` = params.targetScope ?? ownScope;
        const targetFiles =
          targetScope === 'shared'
            ? await listSharedFiles(capturedUid, false)
            : await listDeviceFiles(
                capturedUid,
                targetScope.startsWith('device:')
                  ? targetScope.slice('device:'.length)
                  : targetScope,
                false
              );
        if (isContextStale(gen, capturedUid)) return null;

        const effectiveSourceId =
          params.sourceDeviceId === 'this_device' ? activeDevice.id : params.sourceDeviceId;

        const result = await mergeSelectedFiles(capturedUid, {
          sourceDeviceId: effectiveSourceId,
          sourceDeviceLabel: params.sourceDeviceLabel,
          targetScope,
          sourceFiles: params.sourceFiles,
          targetFiles,
          selections: params.selections,
          actingDeviceId: activeDevice.id,
          label:
            params.label ??
            `${params.sourceDeviceLabel} -> ${params.targetLabel ?? (targetScope === 'shared' ? 'Shared Workspace' : activeDevice.label)}`,
        });
        if (isContextStale(gen, capturedUid)) return null;

        if (result.snapshot) {
          setSnapshots((prev) => [result.snapshot!, ...prev]);
          if (targetScope === ownScope) {
            await applyRemoteSafely(result.appliedFiles, gen, capturedUid, true);
            if (isContextStale(gen, capturedUid)) return null;
          }
          const refreshedDevices = await listDevices(capturedUid);
          if (!isContextStale(gen, capturedUid)) {
            setAllDevices(refreshedDevices);
          }
          setLastSyncedAt(Date.now());
        }
        return result.snapshot;
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
        return null;
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, configured, isContextStale, applyRemoteSafely]
  );

  const unmergeSnapshot = useCallback(
    async (snapshotId: string): Promise<boolean> => {
      const activeDevice = deviceRef.current;
      if (!uid || !configured || !snapshotId) return false;

      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const { snapshot, restoredFiles } = await unmergeFromSnapshot(capturedUid, snapshotId);
        if (isContextStale(gen, capturedUid) || !snapshot) return false;

        const currentDevice = deviceRef.current ?? activeDevice;
        const currentScope =
          currentDevice?.syncMode === 'merged'
            ? 'shared'
            : currentDevice
              ? `device:${currentDevice.id}`
              : null;

        if (currentScope && snapshot.targetScope === currentScope) {
          await applyRemoteSafely(restoredFiles, gen, capturedUid, true);
          if (isContextStale(gen, capturedUid)) return false;
        }
        setLastSyncedAt(Date.now());
        const refreshedSnapshots = await listSnapshots(capturedUid);
        if (isContextStale(gen, capturedUid)) return false;
        setSnapshots(refreshedSnapshots);
        return true;
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
        return false;
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, configured, isContextStale, applyRemoteSafely]
  );

  const splitFile = useCallback(
    async (file: SyncFileRecord, targetDeviceId: string): Promise<boolean> => {
      if (!uid || !configured) return false;
      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const ok = await splitFileToDevice(capturedUid, file, targetDeviceId);
        if (isContextStale(gen, capturedUid)) return false;
        if (ok && deviceRef.current?.syncMode === 'merged') {
          const remaining = await listSharedFiles(capturedUid, false);
          if (isContextStale(gen, capturedUid)) return false;
          await applyRemoteSafely(remaining, gen, capturedUid, true);
          if (isContextStale(gen, capturedUid)) return false;
        }
        return ok;
      } catch (err) {
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(toErrorMessage(err));
        }
        return false;
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, configured, isContextStale, applyRemoteSafely]
  );

  const mirrorSeenUpdateId = useCallback(
    async (updateId: string) => {
      if (!uid || !configured || !updateId) return;
      const capturedUid = uid;
      const gen = uidGenRef.current;
      try {
        const ok = await mirrorLastSeenUpdateId(capturedUid, localDeviceId, updateId);
        if (ok && !isContextStale(gen, capturedUid)) {
          setDevice((prev) => (prev ? { ...prev, lastSeenUpdateId: updateId } : prev));
        }
      } catch {
        // Non-critical metadata mirror; ignore transient network errors.
      }
    },
    [uid, configured, localDeviceId, isContextStale]
  );

  return useMemo(
    () => ({
      configured,
      localDeviceId,
      device,
      allDevices,
      otherDevices,
      shouldPromptMerge,
      syncing,
      lastSyncedAt,
      lastRemoteSyncNotice,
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
      localDeviceId,
      device,
      allDevices,
      otherDevices,
      shouldPromptMerge,
      syncing,
      lastSyncedAt,
      lastRemoteSyncNotice,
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
