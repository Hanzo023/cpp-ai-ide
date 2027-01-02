import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceFile } from '@shared/types';
import {
  STORAGE_MODE_CHANGED_EVENT,
  getAppliedSyncedFilesFor,
  normalizeSyncedWorkspaceFiles,
} from '@/hooks/useWorkspace';
import {
  addCloudExcludedPaths,
  createSyncSnapshot,
  dismissMergePrompt,
  getCloudExcludedPaths,
  getDefaultDeviceLabel,
  getLocalMergePromptDismissed,
  getLocalSyncThreadsEnabled,
  getOrCreateLocalDeviceId,
  getUtf8ByteLength,
  isSyncConfigured,
  listDeviceFiles,
  listDevices,
  listSharedFiles,
  listSnapshots,
  matchesSyncFileSelector,
  mergeSelectedFiles,
  mirrorLastSeenUpdateId,
  normalizeSyncFilePath,
  planFileMerge,
  pushWorkspaceFiles,
  registerOrLoadDevice,
  removeCloudExcludedPaths,
  resolveDeviceFileScope,
  setDeviceSyncMode,
  setLocalMergePromptDismissed,
  setLocalSyncThreadsEnabled,
  softDeleteCloudFiles,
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

export type SyncFileStatus = 'synced' | 'modified' | 'local-only' | 'cloud-only';

export interface SyncFileOverviewItem {
  id: string;
  name: string;
  path: string;
  language: string;
  status: SyncFileStatus;
  localFile: WorkspaceFile | null;
  cloudFile: SyncFileRecord | null;
  localSize: number;
  cloudSize: number;
  cloudUpdatedAt: number | null;
  cloudUpdatedBy: string | null;
}

export type DeleteSyncScope = 'cloud-only' | 'local-and-cloud';

export interface SyncActionSummary {
  ok: boolean;
  count: number;
  snapshotId?: string | null;
  message: string;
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
  autoSync: boolean;
  setAutoSync: (enabled: boolean) => void;
  syncThreads: boolean;
  setSyncThreads: (enabled: boolean) => void;
  answerMergePrompt: (choice: 'merge' | 'separate') => Promise<void>;
  renameDevice: (label: string) => Promise<void>;
  setSyncMode: (mode: DeviceSyncMode) => Promise<void>;
  syncNow: (options?: { force?: boolean }) => Promise<void>;
  loadSourceFiles: (sourceDeviceId: string | 'shared' | 'this_device') => Promise<SyncFileRecord[]>;
  mergeFiles: (params: MergeFilesInput) => Promise<MergeSnapshot | null>;
  unmergeSnapshot: (snapshotId: string) => Promise<boolean>;
  splitFile: (file: SyncFileRecord, targetDeviceId: string) => Promise<boolean>;
  mirrorSeenUpdateId: (updateId: string) => Promise<void>;
  cloudFiles: SyncFileRecord[];
  fileOverview: SyncFileOverviewItem[];
  refreshCloudFiles: (options?: { force?: boolean }) => Promise<void>;
  saveFilesToCloud: (filePathsOrIds: string[]) => Promise<SyncActionSummary>;
  sendFilesToDevice: (targetDeviceId: string, filePathsOrIds: string[]) => Promise<SyncActionSummary>;
  pullFilesFromCloud: (
    filePathsOrIds: string[],
    sourceDeviceId?: string | 'shared'
  ) => Promise<SyncActionSummary>;
  deleteSyncedFiles: (
    filePathsOrIds: string[],
    scope: DeleteSyncScope,
    targetDeviceId?: string | 'shared'
  ) => Promise<SyncActionSummary>;
}

const PUSH_DEBOUNCE_MS = 1500;
const REFRESH_MIN_INTERVAL_MS = 3000;
const AUTO_SYNC_STORAGE_PREFIX = 'cpp_studio_auto_sync_v1:';

function getLocalAutoSyncEnabled(uid: string | null): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(`${AUTO_SYNC_STORAGE_PREFIX}${uid?.trim() || 'guest'}`);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function setLocalAutoSyncEnabled(uid: string | null, enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${AUTO_SYNC_STORAGE_PREFIX}${uid?.trim() || 'guest'}`, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage write errors
  }
}
export const SYNC_LOOP_WINDOW_MS = 10_000;
export const SYNC_LOOP_MAX_CALLS = 6;
export const SYNC_CIRCUIT_COOLDOWN_MS = 30_000;

export interface SyncLoopGuardState {
  timestamps: number[];
  trippedUntil: number;
}

export interface SyncLoopGuardDecision {
  allowed: boolean;
  tripped: boolean;
  retryAfterMs: number;
  nextState: SyncLoopGuardState;
}

/**
 * Pure sliding-window circuit breaker that stops runaway auto-sync / auto-refresh
 * loops from hammering Firestore or flickering UI state. Manual (`force: true`) calls
 * reset the breaker immediately.
 */
export function evaluateSyncLoopGuard(
  state: SyncLoopGuardState,
  now: number,
  options?: {
    force?: boolean;
    windowMs?: number;
    maxCalls?: number;
    cooldownMs?: number;
  }
): SyncLoopGuardDecision {
  const windowMs = options?.windowMs ?? SYNC_LOOP_WINDOW_MS;
  const maxCalls = options?.maxCalls ?? SYNC_LOOP_MAX_CALLS;
  const cooldownMs = options?.cooldownMs ?? SYNC_CIRCUIT_COOLDOWN_MS;

  if (options?.force) {
    return {
      allowed: true,
      tripped: false,
      retryAfterMs: 0,
      nextState: { timestamps: [now], trippedUntil: 0 },
    };
  }

  if (state.trippedUntil > now) {
    return {
      allowed: false,
      tripped: true,
      retryAfterMs: state.trippedUntil - now,
      nextState: state,
    };
  }

  const recent = state.timestamps.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxCalls) {
    const trippedUntil = now + cooldownMs;
    return {
      allowed: false,
      tripped: true,
      retryAfterMs: cooldownMs,
      nextState: { timestamps: recent, trippedUntil },
    };
  }

  return {
    allowed: true,
    tripped: false,
    retryAfterMs: 0,
    nextState: { timestamps: [...recent, now], trippedUntil: 0 },
  };
}

function mergeDeviceIfChanged(prev: DeviceRecord | null, next: DeviceRecord): DeviceRecord {
  if (!prev) return next;
  const merged: DeviceRecord = { ...prev, ...next };
  if (
    prev.id === merged.id &&
    prev.label === merged.label &&
    prev.platform === merged.platform &&
    prev.syncMode === merged.syncMode &&
    prev.mergePromptDismissed === merged.mergePromptDismissed &&
    prev.fileCount === merged.fileCount &&
    prev.lastSeenAt === merged.lastSeenAt &&
    prev.lastSeenUpdateId === merged.lastSeenUpdateId &&
    prev.revokedAt === merged.revokedAt
  ) {
    return prev;
  }
  return merged;
}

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

export interface IncomingRemoteMergeResult {
  mergedFiles: WorkspaceFile[];
  changedCount: number;
  skippedDirtyPaths: string[];
  latestOriginLabel: string;
}

/**
 * Purely merges incoming remote sync records into local workspace files while
 * strictly preserving any locally `isDirty` files so unsaved edits are never
 * silently overwritten by background listeners or sync cycles.
 */
export function mergeIncomingRemoteFiles(
  localFiles: WorkspaceFile[],
  remoteFiles: SyncFileRecord[],
  localDeviceId: string
): IncomingRemoteMergeResult {
  const localByPath = new Map<string, WorkspaceFile>();
  for (const lf of localFiles) {
    localByPath.set(normalizeSyncFilePath(lf.path || lf.name), lf);
  }

  let changedCount = 0;
  let latestOriginLabel = 'another device';
  const skippedDirtyPaths: string[] = [];
  const mergedByPath = new Map<string, WorkspaceFile>(localByPath);

  for (const rf of remoteFiles) {
    if (rf.deleted || rf.updatedByDeviceId === localDeviceId) continue;
    const key = normalizeSyncFilePath(rf.path || rf.name);
    const existing = localByPath.get(key);
    if (existing?.isDirty) {
      if (rf.content !== existing.content && rf.updatedAt > existing.updatedAt) {
        skippedDirtyPaths.push(existing.path || existing.name);
      }
      continue;
    }
    if (!existing || (rf.content !== existing.content && rf.updatedAt > existing.updatedAt)) {
      mergedByPath.set(key, syncRecordToWorkspaceFile(rf));
      changedCount += 1;
      if (rf.originDeviceLabel) latestOriginLabel = rf.originDeviceLabel;
    }
  }

  return {
    mergedFiles: Array.from(mergedByPath.values()),
    changedCount,
    skippedDirtyPaths,
    latestOriginLabel,
  };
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

/**
 * Pure helper that compares local workspace files against active `'shared'` cloud files,
 * matching by normalized `path`, exact `id`, or unique root `name`, and returns a
 * deterministically sorted overview list.
 */
export function buildSyncFileOverview(
  localFiles: WorkspaceFile[],
  cloudFiles: SyncFileRecord[]
): SyncFileOverviewItem[] {
  const activeCloud = cloudFiles.filter((cf) => !cf.deleted);
  const cloudByPath = new Map<string, SyncFileRecord>();
  const cloudById = new Map<string, SyncFileRecord>();
  const cloudByName = new Map<string, SyncFileRecord[]>();

  for (const cf of activeCloud) {
    const normPath = normalizeSyncFilePath(cf.path || cf.name);
    if (normPath && !cloudByPath.has(normPath)) {
      cloudByPath.set(normPath, cf);
    }
    if (cf.id && !cloudById.has(cf.id)) {
      cloudById.set(cf.id, cf);
    }
    const normName = normalizeSyncFilePath(cf.name);
    if (normName) {
      const bucket = cloudByName.get(normName);
      if (bucket) {
        bucket.push(cf);
      } else {
        cloudByName.set(normName, [cf]);
      }
    }
  }

  const matchedCloudIds = new Set<string>();
  const pairedLocal = new Map<WorkspaceFile, SyncFileRecord | null>();

  // Pass 1: exact normalized path or exact ID match
  for (const lf of localFiles) {
    const normPath = normalizeSyncFilePath(lf.path || lf.name);
    const byPath = normPath ? cloudByPath.get(normPath) : undefined;
    if (byPath && !matchedCloudIds.has(byPath.id)) {
      matchedCloudIds.add(byPath.id);
      pairedLocal.set(lf, byPath);
      continue;
    }
    const byId = lf.id ? cloudById.get(lf.id) : undefined;
    if (byId && !matchedCloudIds.has(byId.id)) {
      matchedCloudIds.add(byId.id);
      pairedLocal.set(lf, byId);
      continue;
    }
    pairedLocal.set(lf, null);
  }

  // Pass 2: fallback unique name match when neither file lives in conflicting subdirectories
  for (const lf of localFiles) {
    if (pairedLocal.get(lf)) continue;
    const localNormPath = normalizeSyncFilePath(lf.path || lf.name);
    const normName = normalizeSyncFilePath(lf.name);
    if (!normName) continue;
    const candidates = (cloudByName.get(normName) ?? []).filter(
      (cf) => !matchedCloudIds.has(cf.id)
    );
    if (candidates.length !== 1) continue;
    const candidate = candidates[0];
    const cloudNormPath = normalizeSyncFilePath(candidate.path || candidate.name);
    if (!localNormPath.includes('/') || !cloudNormPath.includes('/')) {
      matchedCloudIds.add(candidate.id);
      pairedLocal.set(lf, candidate);
    }
  }

  const items: SyncFileOverviewItem[] = [];

  for (const lf of localFiles) {
    const cf = pairedLocal.get(lf) ?? null;
    let status: SyncFileStatus;
    if (!cf) {
      status = 'local-only';
    } else if (lf.content === cf.content && lf.language === cf.language) {
      status = 'synced';
    } else {
      status = 'modified';
    }
    items.push({
      id: lf.id,
      name: lf.name,
      path: lf.path || lf.name,
      language: lf.language,
      status,
      localFile: lf,
      cloudFile: cf,
      localSize: getUtf8ByteLength(lf.content),
      cloudSize: cf ? getUtf8ByteLength(cf.content) : 0,
      cloudUpdatedAt: cf ? cf.updatedAt : null,
      cloudUpdatedBy: cf ? (cf.originDeviceLabel || cf.updatedByDeviceId || null) : null,
    });
  }

  for (const cf of activeCloud) {
    if (matchedCloudIds.has(cf.id)) continue;
    items.push({
      id: cf.id,
      name: cf.name,
      path: cf.path || cf.name,
      language: cf.language,
      status: 'cloud-only',
      localFile: null,
      cloudFile: cf,
      localSize: 0,
      cloudSize: getUtf8ByteLength(cf.content),
      cloudUpdatedAt: cf.updatedAt,
      cloudUpdatedBy: cf.originDeviceLabel || cf.updatedByDeviceId || null,
    });
  }

  return items.sort(
    (a, b) =>
      normalizeSyncFilePath(a.path).localeCompare(normalizeSyncFilePath(b.path)) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id)
  );
}

function resolveTargetScope(targetDeviceId?: string | 'shared'): 'shared' | `device:${string}` {
  if (!targetDeviceId || targetDeviceId === 'shared') return 'shared';
  return targetDeviceId.startsWith('device:')
    ? (targetDeviceId as `device:${string}`)
    : (`device:${targetDeviceId}` as `device:${string}`);
}

export interface SaveFilesToCloudContext {
  uid: string | null;
  enabled: boolean;
  configured: boolean;
  localDeviceId: string;
  deviceLabel?: string;
  localFiles: WorkspaceFile[];
}

export interface SaveFilesToCloudExecution {
  summary: SyncActionSummary;
  snapshot: MergeSnapshot | null;
  nextSharedFiles: SyncFileRecord[] | null;
}

export async function executeSaveFilesToCloud(
  ctx: SaveFilesToCloudContext,
  filePathsOrIds: string[]
): Promise<SaveFilesToCloudExecution> {
  if (!ctx.uid || !ctx.enabled || !ctx.configured) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Sign in and enable Cloud Sync to save files to the cloud.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }
  if (!filePathsOrIds || filePathsOrIds.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Select at least one file to save to the cloud.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }

  const matchedLocal = ctx.localFiles.filter((lf) =>
    matchesSyncFileSelector(lf, filePathsOrIds)
  );
  if (matchedLocal.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'None of the selected files exist in the local workspace.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }

  const senderLabel = ctx.deviceLabel || getDefaultDeviceLabel();
  const currentShared = await listSharedFiles(ctx.uid, false);
  const sourceRecords = matchedLocal.map((lf) =>
    workspaceFileToSyncRecord(lf, ctx.localDeviceId, senderLabel)
  );
  const selections: Record<string, MergeResolution> = {};
  for (const rec of sourceRecords) {
    selections[rec.id] = 'use_source';
  }

  const result = await mergeSelectedFiles(ctx.uid, {
    sourceDeviceId: ctx.localDeviceId,
    sourceDeviceLabel: senderLabel,
    targetScope: 'shared',
    sourceFiles: sourceRecords,
    targetFiles: currentShared,
    selections,
    actingDeviceId: ctx.localDeviceId,
    label: `Save ${matchedLocal.length} file${matchedLocal.length === 1 ? '' : 's'} to Cloud (${senderLabel})`,
  });

  // Clear local cloud-exclusion guard so these files participate in cloud sync again.
  removeCloudExcludedPaths(
    ctx.uid,
    ctx.localDeviceId,
    matchedLocal.map((lf) => lf.path || lf.name)
  );

  const uploadedCount = result.plan.createdCount + result.plan.updatedCount;
  return {
    summary: {
      ok: true,
      count: uploadedCount,
      snapshotId: result.snapshot?.id ?? null,
      message:
        uploadedCount > 0
          ? `Saved ${uploadedCount} file${uploadedCount === 1 ? '' : 's'} to Cloud.`
          : 'Selected files are already up to date in the cloud.',
    },
    snapshot: result.snapshot,
    nextSharedFiles: result.appliedFiles.filter((f) => !f.deleted),
  };
}

export interface SendFilesToDeviceContext extends SaveFilesToCloudContext {
  allDevices: DeviceRecord[];
}

export interface SendFilesToDeviceExecution {
  summary: SyncActionSummary;
  snapshot: MergeSnapshot | null;
  nextSharedFiles: SyncFileRecord[] | null;
}

export async function executeSendFilesToDevice(
  ctx: SendFilesToDeviceContext,
  targetDeviceId: string,
  filePathsOrIds: string[]
): Promise<SendFilesToDeviceExecution> {
  if (!ctx.uid || !ctx.enabled || !ctx.configured) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Sign in and enable Cloud Sync to send files to another device.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }
  const trimmedTarget = targetDeviceId?.trim();
  if (!trimmedTarget) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Select a target device first.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }
  if (!filePathsOrIds || filePathsOrIds.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Select at least one file to send.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }

  const matchedLocal = ctx.localFiles.filter((lf) =>
    matchesSyncFileSelector(lf, filePathsOrIds)
  );
  if (matchedLocal.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'None of the selected files exist in the local workspace.',
      },
      snapshot: null,
      nextSharedFiles: null,
    };
  }

  const targetScope = resolveTargetScope(trimmedTarget);
  const rawTargetDeviceId = targetScope.startsWith('device:')
    ? targetScope.slice('device:'.length)
    : null;
  const senderLabel = ctx.deviceLabel || getDefaultDeviceLabel();
  const targetDevice = rawTargetDeviceId
    ? ctx.allDevices.find((d) => d.id === rawTargetDeviceId)
    : null;
  const targetLabel =
    targetScope === 'shared'
      ? 'Shared Cloud'
      : (targetDevice?.label ?? rawTargetDeviceId ?? 'Device');

  const targetFiles =
    targetScope === 'shared'
      ? await listSharedFiles(ctx.uid, false)
      : await listDeviceFiles(ctx.uid, rawTargetDeviceId!, false);

  const sourceRecords = matchedLocal.map((lf) =>
    workspaceFileToSyncRecord(lf, ctx.localDeviceId, senderLabel)
  );
  const selections: Record<string, MergeResolution> = {};
  for (const rec of sourceRecords) {
    selections[rec.id] = 'use_source';
  }

  const result = await mergeSelectedFiles(ctx.uid, {
    sourceDeviceId: ctx.localDeviceId,
    sourceDeviceLabel: senderLabel,
    targetScope,
    sourceFiles: sourceRecords,
    targetFiles,
    selections,
    actingDeviceId: ctx.localDeviceId,
    label: `Send ${matchedLocal.length} file${matchedLocal.length === 1 ? '' : 's'} from ${senderLabel} to ${targetLabel}`,
  });

  let nextSharedFiles: SyncFileRecord[] | null = null;
  if (targetScope === 'shared') {
    removeCloudExcludedPaths(
      ctx.uid,
      ctx.localDeviceId,
      matchedLocal.map((lf) => lf.path || lf.name)
    );
    nextSharedFiles = result.appliedFiles.filter((f) => !f.deleted);
  }

  const sentCount = result.plan.createdCount + result.plan.updatedCount;
  return {
    summary: {
      ok: true,
      count: sentCount,
      snapshotId: result.snapshot?.id ?? null,
      message:
        sentCount > 0
          ? `Sent ${sentCount} file${sentCount === 1 ? '' : 's'} to ${targetLabel}.`
          : `Selected files are already up to date on ${targetLabel}.`,
    },
    snapshot: result.snapshot,
    nextSharedFiles,
  };
}

export interface PullFilesFromCloudContext extends SendFilesToDeviceContext {
  device: DeviceRecord | null;
  applyRecords: (records: SyncFileRecord[]) => Promise<void>;
}

export interface PullFilesFromCloudExecution {
  summary: SyncActionSummary;
  snapshot: MergeSnapshot | null;
}

export async function executePullFilesFromCloud(
  ctx: PullFilesFromCloudContext,
  filePathsOrIds: string[],
  sourceDeviceId: string | 'shared' = 'shared'
): Promise<PullFilesFromCloudExecution> {
  if (!ctx.uid || !ctx.enabled || !ctx.configured) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Sign in and enable Cloud Sync to pull files from the cloud.',
      },
      snapshot: null,
    };
  }
  if (!filePathsOrIds || filePathsOrIds.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Select at least one file to pull.',
      },
      snapshot: null,
    };
  }

  const resolvedScope = resolveTargetScope(sourceDeviceId);
  const rawSourceDeviceId = resolvedScope.startsWith('device:')
    ? resolvedScope.slice('device:'.length)
    : null;
  const sourceDevice = rawSourceDeviceId
    ? ctx.allDevices.find((d) => d.id === rawSourceDeviceId)
    : null;
  const sourceLabel =
    resolvedScope === 'shared'
      ? 'Shared Cloud'
      : (sourceDevice?.label ?? rawSourceDeviceId ?? 'Remote Device');

  let remoteCandidates: SyncFileRecord[];
  if (resolvedScope === 'shared') {
    remoteCandidates = await listSharedFiles(ctx.uid, false);
  } else {
    remoteCandidates = await listDeviceFiles(ctx.uid, rawSourceDeviceId!, false);
    if (
      sourceDevice?.syncMode === 'merged' &&
      !remoteCandidates.some((rf) => matchesSyncFileSelector(rf, filePathsOrIds))
    ) {
      remoteCandidates = await listSharedFiles(ctx.uid, false);
    }
  }

  const matchedRemote = remoteCandidates.filter(
    (rf) => !rf.deleted && matchesSyncFileSelector(rf, filePathsOrIds)
  );
  if (matchedRemote.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: `Selected files were not found in ${sourceLabel}.`,
      },
      snapshot: null,
    };
  }

  const localLabel = ctx.deviceLabel || ctx.device?.label || getDefaultDeviceLabel();
  const localAsSync = ctx.localFiles.map((lf) =>
    workspaceFileToSyncRecord(lf, ctx.localDeviceId, localLabel)
  );
  const selections: Record<string, MergeResolution> = {};
  for (const rf of matchedRemote) {
    selections[rf.id] = 'use_source';
  }

  const plan = planFileMerge(matchedRemote, localAsSync, selections, sourceLabel);
  const ownScope: 'shared' | `device:${string}` = ctx.device
    ? resolveDeviceFileScope(ctx.device)
    : `device:${ctx.localDeviceId}`;

  // 1. Write pre-merge snapshot FIRST before modifying local files.
  let snapshot: MergeSnapshot | null = null;
  if (plan.snapshotEntries.length > 0) {
    snapshot = await createSyncSnapshot(ctx.uid, {
      sourceDeviceId: rawSourceDeviceId ?? 'shared',
      targetScope: ownScope,
      label: `Pull ${matchedRemote.length} file${matchedRemote.length === 1 ? '' : 's'} from ${sourceLabel}`,
      entries: plan.snapshotEntries,
    });
  }

  // 2. Apply ONLY selected remote files while preserving all other local files untouched.
  const mergedByPath = new Map<string, SyncFileRecord>();
  for (const localRec of localAsSync) {
    mergedByPath.set(normalizeSyncFilePath(localRec.path || localRec.name), localRec);
  }
  const now = Date.now();
  let appliedCount = 0;
  for (const entry of plan.entries) {
    if (entry.action === 'skip') continue;
    const key = normalizeSyncFilePath(entry.path || entry.name);
    mergedByPath.set(key, {
      id: entry.fileId,
      name: entry.name,
      path: entry.path,
      content: entry.content,
      language: entry.language,
      updatedAt: now,
      updatedByDeviceId: rawSourceDeviceId ?? 'shared',
      originDeviceId: entry.originDeviceId,
      originDeviceLabel: entry.originDeviceLabel ?? sourceLabel,
      deleted: false,
    });
    appliedCount += 1;
  }

  if (appliedCount > 0) {
    await ctx.applyRecords(Array.from(mergedByPath.values()));
  }

  if (resolvedScope === 'shared') {
    removeCloudExcludedPaths(
      ctx.uid,
      ctx.localDeviceId,
      matchedRemote.map((rf) => rf.path || rf.name)
    );
  }

  return {
    summary: {
      ok: true,
      count: appliedCount,
      snapshotId: snapshot?.id ?? null,
      message:
        appliedCount > 0
          ? `Pulled ${appliedCount} file${appliedCount === 1 ? '' : 's'} from ${sourceLabel}.`
          : 'Selected files already match your local workspace.',
    },
    snapshot,
  };
}

export interface DeleteSyncedFilesContext extends SaveFilesToCloudContext {
  getLatestLocalFiles?: () => WorkspaceFile[];
  applyRecords: (records: SyncFileRecord[]) => Promise<void>;
}

export interface DeleteSyncedFilesExecution {
  summary: SyncActionSummary;
  snapshot: MergeSnapshot | null;
  nextSharedFiles: SyncFileRecord[] | null;
  clearedLastLocalFile: boolean;
}

export async function executeDeleteSyncedFiles(
  ctx: DeleteSyncedFilesContext,
  filePathsOrIds: string[],
  scope: DeleteSyncScope,
  targetDeviceId: string | 'shared' = 'shared'
): Promise<DeleteSyncedFilesExecution> {
  if (!ctx.uid || !ctx.enabled || !ctx.configured) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Sign in and enable Cloud Sync to delete synced files.',
      },
      snapshot: null,
      nextSharedFiles: null,
      clearedLastLocalFile: false,
    };
  }
  if (!filePathsOrIds || filePathsOrIds.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'Select at least one file to delete.',
      },
      snapshot: null,
      nextSharedFiles: null,
      clearedLastLocalFile: false,
    };
  }

  const targetScope = resolveTargetScope(targetDeviceId);
  const matchedLocal = ctx.localFiles.filter((lf) =>
    matchesSyncFileSelector(lf, filePathsOrIds)
  );

  const deleteResult = await softDeleteCloudFiles(ctx.uid, {
    targetScope,
    filePathsOrIds,
    actingDeviceId: ctx.localDeviceId,
    label:
      scope === 'cloud-only'
        ? `Remove ${filePathsOrIds.length} file${filePathsOrIds.length === 1 ? '' : 's'} from Cloud`
        : `Delete ${filePathsOrIds.length} file${filePathsOrIds.length === 1 ? '' : 's'} (Local & Cloud)`,
    extraSnapshotLocalFiles: scope === 'local-and-cloud' ? matchedLocal : undefined,
  });

  if (scope === 'cloud-only') {
    if (deleteResult.deletedFiles.length === 0) {
      return {
        summary: {
          ok: false,
          count: 0,
          snapshotId: null,
          message: 'Selected files were not found in cloud storage.',
        },
        snapshot: null,
        nextSharedFiles: null,
        clearedLastLocalFile: false,
      };
    }

    // Record paths in per-user/per-device localStorage so Merged auto-sync will NOT re-upload them.
    addCloudExcludedPaths(ctx.uid, ctx.localDeviceId, [
      ...deleteResult.deletedFiles.map((rf) => rf.path || rf.name),
      ...matchedLocal.map((lf) => lf.path || lf.name),
    ]);

    return {
      summary: {
        ok: true,
        count: deleteResult.deletedFiles.length,
        snapshotId: deleteResult.snapshot?.id ?? null,
        message: `Removed ${deleteResult.deletedFiles.length} file${deleteResult.deletedFiles.length === 1 ? '' : 's'} from Cloud. Local copies were kept safe.`,
      },
      snapshot: deleteResult.snapshot,
      nextSharedFiles:
        targetScope === 'shared'
          ? deleteResult.remainingFiles.filter((f) => !f.deleted)
          : null,
      clearedLastLocalFile: false,
    };
  }

  // scope === 'local-and-cloud'
  if (deleteResult.deletedFiles.length === 0 && matchedLocal.length === 0) {
    return {
      summary: {
        ok: false,
        count: 0,
        snapshotId: null,
        message: 'No matching local or cloud files were found to delete.',
      },
      snapshot: null,
      nextSharedFiles: null,
      clearedLastLocalFile: false,
    };
  }

  let clearedLastLocalFile = false;
  if (matchedLocal.length > 0) {
    const removedLocalIds = new Set(matchedLocal.map((lf) => lf.id));
    const latestLocal = ctx.getLatestLocalFiles ? ctx.getLatestLocalFiles() : ctx.localFiles;
    const remainingLocal = latestLocal.filter((lf) => !removedLocalIds.has(lf.id));
    const localLabel = ctx.deviceLabel || getDefaultDeviceLabel();
    const remainingRecords = remainingLocal.map((lf) =>
      workspaceFileToSyncRecord(lf, ctx.localDeviceId, localLabel)
    );
    await ctx.applyRecords(remainingRecords);
    clearedLastLocalFile = remainingLocal.length === 0;
  }

  removeCloudExcludedPaths(ctx.uid, ctx.localDeviceId, [
    ...deleteResult.deletedFiles.map((rf) => rf.path || rf.name),
    ...matchedLocal.map((lf) => lf.path || lf.name),
  ]);

  const uniquePaths = new Set<string>([
    ...deleteResult.deletedFiles.map((rf) => normalizeSyncFilePath(rf.path || rf.name)),
    ...matchedLocal.map((lf) => normalizeSyncFilePath(lf.path || lf.name)),
  ]);
  const deletedCount = uniquePaths.size;

  return {
    summary: {
      ok: true,
      count: deletedCount,
      snapshotId: deleteResult.snapshot?.id ?? null,
      message: `Deleted ${deletedCount} file${deletedCount === 1 ? '' : 's'} from this device and Cloud.`,
    },
    snapshot: deleteResult.snapshot,
    nextSharedFiles:
      targetScope === 'shared'
        ? deleteResult.remainingFiles.filter((f) => !f.deleted)
        : null,
    clearedLastLocalFile,
  };
}

export function useCloudSync({
  uid,
  files,
  onApplyRemoteFiles,
  enabled = true,
  sessionId,
}: UseCloudSyncOptions): UseCloudSyncResult {
  const configured = isSyncConfigured();
  const localDeviceId = useMemo(() => getOrCreateLocalDeviceId(uid), [uid]);

  const [device, setDevice] = useState<DeviceRecord | null>(null);
  const [allDevices, setAllDevices] = useState<DeviceRecord[]>([]);
  const [cloudFiles, setCloudFiles] = useState<SyncFileRecord[]>([]);
  const [shouldPromptMerge, setShouldPromptMerge] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastRemoteSyncNotice, setLastRemoteSyncNotice] = useState<RemoteSyncNotice | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<MergeSnapshot[]>([]);
  const [autoSync, setAutoSyncState] = useState<boolean>(() => getLocalAutoSyncEnabled(uid));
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

  // Guard against push -> pull -> push echo loops, blind tombstones, rapid re-entry, and cross-account races.
  const applyingRemoteRef = useRef(false);
  const hasBaselineRef = useRef(false);
  const awaitingModeSwitchFilesRef = useRef(false);
  const lastSyncedSignatureRef = useRef<string | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSyncOpsRef = useRef(0);
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const lastRefreshCompletedAtRef = useRef(0);
  const loopGuardRef = useRef<SyncLoopGuardState>({ timestamps: [], trippedUntil: 0 });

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
    activeSyncOpsRef.current = 0;
    syncInFlightRef.current = null;
    refreshInFlightRef.current = null;
    lastRefreshCompletedAtRef.current = 0;
    loopGuardRef.current = { timestamps: [], trippedUntil: 0 };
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

  const beginSyncOp = useCallback(() => {
    activeSyncOpsRef.current += 1;
    setSyncing(true);
  }, []);

  const endSyncOp = useCallback(
    (gen: number, expectedUid: string) => {
      activeSyncOpsRef.current = Math.max(0, activeSyncOpsRef.current - 1);
      if (!isContextStale(gen, expectedUid) && activeSyncOpsRef.current === 0) {
        setSyncing(false);
      }
    },
    [isContextStale]
  );

  const checkLoopGuard = useCallback((force = false): boolean => {
    const decision = evaluateSyncLoopGuard(loopGuardRef.current, Date.now(), { force });
    loopGuardRef.current = decision.nextState;
    if (!decision.allowed) {
      if (pushTimerRef.current) {
        clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      setSyncError(
        'Auto-sync paused briefly to prevent a sync loop. Click Refresh or Sync Now to resume.'
      );
      return false;
    }
    return true;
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

  const fileOverview = useMemo(
    () => buildSyncFileOverview(files, cloudFiles),
    [files, cloudFiles]
  );

  const setAutoSync = useCallback(
    (next: boolean) => {
      setAutoSyncState(next);
      setLocalAutoSyncEnabled(uid, next);
    },
    [uid]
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

  // Load auto-sync and thread sync preferences when account changes
  useEffect(() => {
    setAutoSyncState(getLocalAutoSyncEnabled(uid));
    setSyncThreadsState(uid ? getLocalSyncThreadsEnabled(uid) : false);
  }, [uid]);

  // Register device, detect other devices, evaluate ask-once merge prompt,
  // and pull/reconcile the active scope before allowing any auto-deletes.
  useEffect(() => {
    if (!uid || !enabled || !configured) {
      setDevice(null);
      setAllDevices([]);
      setCloudFiles([]);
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
    setCloudFiles([]);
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

        const [devices, loadedSnapshots, initialSharedFiles] = await Promise.all([
          listDevices(capturedUid),
          listSnapshots(capturedUid),
          listSharedFiles(capturedUid, false),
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
              ? initialSharedFiles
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
          setCloudFiles(initialSharedFiles.filter((f) => !f.deleted));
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

  // Keep shared cloudFiles live across both Merged and Separate sync modes
  useEffect(() => {
    if (!uid || !enabled || !configured) return;
    const capturedUid = uid;
    const gen = uidGenRef.current;
    return subscribeScopeFiles(capturedUid, 'shared', (shared) => {
      if (isContextStale(gen, capturedUid)) return;
      setCloudFiles(shared.filter((f) => !f.deleted));
    });
  }, [uid, enabled, configured, isContextStale]);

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
        setDevice((prev) => mergeDeviceIfChanged(prev, mine));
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

    const handleIncomingScopeFiles = (remoteFiles: SyncFileRecord[]) => {
      if (isContextStale(gen, capturedUid) || applyingRemoteRef.current) return;
      const activeRemote = remoteFiles.filter((r) => !r.deleted);
      if (activeRemote.length === 0) return;

      const { mergedFiles, changedCount, latestOriginLabel } = mergeIncomingRemoteFiles(
        filesRef.current,
        activeRemote,
        localDeviceId
      );

      if (changedCount === 0) return;

      const nextRecords = mergedFiles.map((wf) =>
        workspaceFileToSyncRecord(wf, localDeviceId, deviceRef.current?.label)
      );
      void applyRemoteSafely(nextRecords, gen, capturedUid, true).then(() => {
        if (isContextStale(gen, capturedUid)) return;
        const now = Date.now();
        setLastSyncedAt(now);
        setLastRemoteSyncNotice({
          count: changedCount,
          fromLabel: latestOriginLabel,
          at: now,
        });
      });
    };

    const unsubActive = subscribeScopeFiles(
      capturedUid,
      activeScopeForListener,
      handleIncomingScopeFiles
    );

    // When in merged mode, also watch this device's direct inbox (`device:${localDeviceId}`)
    // so direct `sendFilesToDevice` pushes from another device arrive immediately.
    const unsubDirectInbox =
      activeScopeForListener === 'shared'
        ? subscribeScopeFiles(
            capturedUid,
            `device:${localDeviceId}`,
            handleIncomingScopeFiles
          )
        : null;

    return () => {
      unsubActive();
      unsubDirectInbox?.();
    };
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

  const syncNow = useCallback(
    async (options?: { force?: boolean }) => {
      const activeDevice = deviceRef.current;
      if (!uid || !enabled || !configured || !activeDevice) return;
      if (applyingRemoteRef.current) return;
      if (syncInFlightRef.current) return syncInFlightRef.current;
      if (!checkLoopGuard(Boolean(options?.force))) return;

      const capturedUid = uid;
      const gen = uidGenRef.current;

      let task!: Promise<void>;
      task = (async () => {
        beginSyncOp();
        setSyncError(null);
        try {
          // Smart two-way sync: pull any newer files pushed by another device before pushing local files
          const remoteFiles =
            activeDevice.syncMode === 'merged'
              ? await listSharedFiles(capturedUid, false)
              : await listDeviceFiles(capturedUid, activeDevice.id, false);
          if (isContextStale(gen, capturedUid)) return;

          let effectiveFiles = filesRef.current;
          const { mergedFiles, changedCount } = mergeIncomingRemoteFiles(
            effectiveFiles,
            remoteFiles,
            activeDevice.id
          );

          if (changedCount > 0) {
            await applyRemoteSafely(
              mergedFiles.map((wf) =>
                workspaceFileToSyncRecord(wf, activeDevice.id, activeDevice.label)
              ),
              gen,
              capturedUid,
              true
            );
            if (isContextStale(gen, capturedUid)) return;
            effectiveFiles = mergedFiles;
          }

          await pushWorkspaceFiles(capturedUid, activeDevice.id, activeDevice.syncMode, effectiveFiles, {
            deviceLabel: activeDevice.label,
            allowDeletes: hasBaselineRef.current,
            ...(activeDevice.syncMode === 'merged'
              ? { excludedPaths: getCloudExcludedPaths(capturedUid, activeDevice.id) }
              : {}),
          });
          if (isContextStale(gen, capturedUid)) return;
          lastSyncedSignatureRef.current = computeFilesSignature(effectiveFiles);
          const now = Date.now();
          setLastSyncedAt(now);
          setDevice((prev) =>
            prev ? { ...prev, fileCount: effectiveFiles.length, lastSeenAt: now } : prev
          );
          const [refreshedDevices, refreshedShared] = await Promise.all([
            listDevices(capturedUid),
            activeDevice.syncMode === 'merged'
              ? listSharedFiles(capturedUid, false)
              : Promise.resolve(null),
          ]);
          if (isContextStale(gen, capturedUid)) return;
          setAllDevices(refreshedDevices);
          if (refreshedShared !== null) {
            setCloudFiles(refreshedShared.filter((f) => !f.deleted));
          }
        } catch (err) {
          if (!isContextStale(gen, capturedUid)) {
            setSyncError(toErrorMessage(err));
          }
        } finally {
          if (syncInFlightRef.current === task) {
            syncInFlightRef.current = null;
          }
          endSyncOp(gen, capturedUid);
        }
      })();

      syncInFlightRef.current = task;
      return task;
    },
    [uid, enabled, configured, isContextStale, applyRemoteSafely, beginSyncOp, endSyncOp, checkLoopGuard]
  );

  const deviceIdForPush = device?.id ?? null;
  const deviceSyncModeForPush = device?.syncMode ?? null;

  // Debounced local workspace push (1.5s) with auto-sync toggle, echo-loop, circuit-breaker, and mode-switch guards
  useEffect(() => {
    if (!uid || !enabled || !configured || !autoSync || !deviceIdForPush || shouldPromptMerge) return;
    if (applyingRemoteRef.current) return;
    if (loopGuardRef.current.trippedUntil > Date.now()) return;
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
  }, [
    uid,
    enabled,
    configured,
    autoSync,
    deviceIdForPush,
    deviceSyncModeForPush,
    shouldPromptMerge,
    filesSignature,
    syncNow,
  ]);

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
            ...(nextMode === 'merged'
              ? { excludedPaths: getCloudExcludedPaths(capturedUid, localDeviceId) }
              : {}),
          });
          if (isContextStale(gen, capturedUid)) return;
          lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
          hasBaselineRef.current = decision.action === 'baseline_empty_remote';
        }
        if (isContextStale(gen, capturedUid)) return;

        const [refreshed, refreshedShared] = await Promise.all([
          listDevices(capturedUid),
          listSharedFiles(capturedUid, false),
        ]);
        if (isContextStale(gen, capturedUid)) return;
        setAllDevices(refreshed);
        setCloudFiles(refreshedShared.filter((f) => !f.deleted));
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
            ...(mode === 'merged'
              ? { excludedPaths: getCloudExcludedPaths(capturedUid, localDeviceId) }
              : {}),
          });
          if (isContextStale(gen, capturedUid)) return;
          lastSyncedSignatureRef.current = computeFilesSignature(filesRef.current);
          hasBaselineRef.current = decision.action === 'baseline_empty_remote';
        }
        if (isContextStale(gen, capturedUid)) return;
        if (mode === 'merged') {
          const refreshedShared = await listSharedFiles(capturedUid, false);
          if (!isContextStale(gen, capturedUid)) {
            setCloudFiles(refreshedShared.filter((f) => !f.deleted));
          }
        }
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
          if (targetScope === 'shared') {
            setCloudFiles(result.appliedFiles.filter((f) => !f.deleted));
          }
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

        if (snapshot.targetScope === 'shared') {
          setCloudFiles(restoredFiles.filter((f) => !f.deleted));
          const restoredPaths = snapshot.entries.map((e) => e.path || e.name);
          removeCloudExcludedPaths(capturedUid, localDeviceId, restoredPaths);
        }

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
    [uid, configured, localDeviceId, isContextStale, applyRemoteSafely]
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
        if (ok) {
          const remaining = await listSharedFiles(capturedUid, false);
          if (isContextStale(gen, capturedUid)) return false;
          setCloudFiles(remaining.filter((f) => !f.deleted));
          if (deviceRef.current?.syncMode === 'merged') {
            await applyRemoteSafely(remaining, gen, capturedUid, true);
            if (isContextStale(gen, capturedUid)) return false;
          }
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

  const refreshCloudFiles = useCallback(
    async (options?: { force?: boolean }) => {
      if (!uid || !enabled || !configured) return;
      if (refreshInFlightRef.current) return refreshInFlightRef.current;

      const force = Boolean(options?.force);
      const now = Date.now();
      if (!force && now - lastRefreshCompletedAtRef.current < REFRESH_MIN_INTERVAL_MS) {
        return;
      }
      if (!checkLoopGuard(force)) return;

      const capturedUid = uid;
      const gen = uidGenRef.current;

      let task!: Promise<void>;
      task = (async () => {
        beginSyncOp();
        setSyncError(null);
        try {
          const [shared, devices, loadedSnapshots] = await Promise.all([
            listSharedFiles(capturedUid, false),
            listDevices(capturedUid),
            listSnapshots(capturedUid),
          ]);
          if (isContextStale(gen, capturedUid)) return;
          setCloudFiles(shared.filter((f) => !f.deleted));
          setAllDevices(devices);
          setSnapshots(loadedSnapshots);
          const mine = devices.find((d) => d.id === localDeviceId);
          if (mine) {
            setDevice((prev) => mergeDeviceIfChanged(prev, mine));
          }
          lastRefreshCompletedAtRef.current = Date.now();
        } catch (err) {
          if (!isContextStale(gen, capturedUid)) {
            setSyncError(toErrorMessage(err));
          }
        } finally {
          if (refreshInFlightRef.current === task) {
            refreshInFlightRef.current = null;
          }
          endSyncOp(gen, capturedUid);
        }
      })();

      refreshInFlightRef.current = task;
      return task;
    },
    [uid, enabled, configured, localDeviceId, isContextStale, beginSyncOp, endSyncOp, checkLoopGuard]
  );

  const saveFilesToCloud = useCallback(
    async (filePathsOrIds: string[]): Promise<SyncActionSummary> => {
      if (!uid || !enabled || !configured) {
        return (
          await executeSaveFilesToCloud(
            {
              uid,
              enabled,
              configured,
              localDeviceId,
              deviceLabel: deviceRef.current?.label,
              localFiles: filesRef.current,
            },
            filePathsOrIds
          )
        ).summary;
      }

      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const res = await executeSaveFilesToCloud(
          {
            uid: capturedUid,
            enabled,
            configured,
            localDeviceId,
            deviceLabel: deviceRef.current?.label,
            localFiles: filesRef.current,
          },
          filePathsOrIds
        );
        if (isContextStale(gen, capturedUid)) {
          return { ok: false, count: 0, snapshotId: null, message: 'Sync session changed.' };
        }
        if (res.snapshot) {
          setSnapshots((prev) => [res.snapshot!, ...prev]);
        }
        if (res.nextSharedFiles) {
          setCloudFiles(res.nextSharedFiles);
        }
        if (res.summary.ok) {
          setLastSyncedAt(Date.now());
          const refreshedDevices = await listDevices(capturedUid);
          if (!isContextStale(gen, capturedUid)) {
            setAllDevices(refreshedDevices);
          }
        }
        return res.summary;
      } catch (err) {
        const message = toErrorMessage(err);
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(message);
        }
        return { ok: false, count: 0, snapshotId: null, message };
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, enabled, configured, localDeviceId, isContextStale]
  );

  const sendFilesToDevice = useCallback(
    async (targetDeviceId: string, filePathsOrIds: string[]): Promise<SyncActionSummary> => {
      if (!uid || !enabled || !configured) {
        return (
          await executeSendFilesToDevice(
            {
              uid,
              enabled,
              configured,
              localDeviceId,
              deviceLabel: deviceRef.current?.label,
              allDevices: allDevicesRef.current,
              localFiles: filesRef.current,
            },
            targetDeviceId,
            filePathsOrIds
          )
        ).summary;
      }

      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const res = await executeSendFilesToDevice(
          {
            uid: capturedUid,
            enabled,
            configured,
            localDeviceId,
            deviceLabel: deviceRef.current?.label,
            allDevices: allDevicesRef.current,
            localFiles: filesRef.current,
          },
          targetDeviceId,
          filePathsOrIds
        );
        if (isContextStale(gen, capturedUid)) {
          return { ok: false, count: 0, snapshotId: null, message: 'Sync session changed.' };
        }
        if (res.nextSharedFiles) {
          setCloudFiles(res.nextSharedFiles);
        }
        if (res.snapshot) {
          setSnapshots((prev) => [res.snapshot!, ...prev]);
        }
        if (res.summary.ok) {
          setLastSyncedAt(Date.now());
          const refreshedDevices = await listDevices(capturedUid);
          if (!isContextStale(gen, capturedUid)) {
            setAllDevices(refreshedDevices);
          }
        }
        return res.summary;
      } catch (err) {
        const message = toErrorMessage(err);
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(message);
        }
        return { ok: false, count: 0, snapshotId: null, message };
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, enabled, configured, localDeviceId, isContextStale]
  );

  const pullFilesFromCloud = useCallback(
    async (
      filePathsOrIds: string[],
      sourceDeviceId: string | 'shared' = 'shared'
    ): Promise<SyncActionSummary> => {
      if (!uid || !enabled || !configured) {
        return (
          await executePullFilesFromCloud(
            {
              uid,
              enabled,
              configured,
              localDeviceId,
              device: deviceRef.current,
              deviceLabel: deviceRef.current?.label,
              allDevices: allDevicesRef.current,
              localFiles: filesRef.current,
              applyRecords: async () => {},
            },
            filePathsOrIds,
            sourceDeviceId
          )
        ).summary;
      }

      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const res = await executePullFilesFromCloud(
          {
            uid: capturedUid,
            enabled,
            configured,
            localDeviceId,
            device: deviceRef.current,
            deviceLabel: deviceRef.current?.label,
            allDevices: allDevicesRef.current,
            localFiles: filesRef.current,
            applyRecords: (records) => applyRemoteSafely(records, gen, capturedUid, false),
          },
          filePathsOrIds,
          sourceDeviceId
        );
        if (isContextStale(gen, capturedUid)) {
          return { ok: false, count: 0, snapshotId: null, message: 'Sync session changed.' };
        }
        if (res.snapshot) {
          setSnapshots((prev) => [res.snapshot!, ...prev]);
        }
        if (res.summary.ok) {
          setLastSyncedAt(Date.now());
        }
        return res.summary;
      } catch (err) {
        const message = toErrorMessage(err);
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(message);
        }
        return { ok: false, count: 0, snapshotId: null, message };
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, enabled, configured, localDeviceId, isContextStale, applyRemoteSafely]
  );

  const deleteSyncedFiles = useCallback(
    async (
      filePathsOrIds: string[],
      scope: DeleteSyncScope,
      targetDeviceId: string | 'shared' = 'shared'
    ): Promise<SyncActionSummary> => {
      if (!uid || !enabled || !configured) {
        return (
          await executeDeleteSyncedFiles(
            {
              uid,
              enabled,
              configured,
              localDeviceId,
              deviceLabel: deviceRef.current?.label,
              localFiles: filesRef.current,
              applyRecords: async () => {},
            },
            filePathsOrIds,
            scope,
            targetDeviceId
          )
        ).summary;
      }

      const capturedUid = uid;
      const gen = uidGenRef.current;
      setSyncing(true);
      setSyncError(null);
      try {
        const res = await executeDeleteSyncedFiles(
          {
            uid: capturedUid,
            enabled,
            configured,
            localDeviceId,
            deviceLabel: deviceRef.current?.label,
            localFiles: filesRef.current,
            getLatestLocalFiles: () => filesRef.current,
            applyRecords: (records) => applyRemoteSafely(records, gen, capturedUid, false),
          },
          filePathsOrIds,
          scope,
          targetDeviceId
        );
        if (isContextStale(gen, capturedUid)) {
          return { ok: false, count: 0, snapshotId: null, message: 'Sync session changed.' };
        }
        if (res.clearedLastLocalFile) {
          hasBaselineRef.current = false;
        }
        if (res.nextSharedFiles) {
          setCloudFiles(res.nextSharedFiles);
        }
        if (res.snapshot) {
          setSnapshots((prev) => [res.snapshot!, ...prev]);
        }
        if (res.summary.ok) {
          setLastSyncedAt(Date.now());
        }
        return res.summary;
      } catch (err) {
        const message = toErrorMessage(err);
        if (!isContextStale(gen, capturedUid)) {
          setSyncError(message);
        }
        return { ok: false, count: 0, snapshotId: null, message };
      } finally {
        if (!isContextStale(gen, capturedUid)) {
          setSyncing(false);
        }
      }
    },
    [uid, enabled, configured, localDeviceId, isContextStale, applyRemoteSafely]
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
      autoSync,
      setAutoSync,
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
      cloudFiles,
      fileOverview,
      refreshCloudFiles,
      saveFilesToCloud,
      sendFilesToDevice,
      pullFilesFromCloud,
      deleteSyncedFiles,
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
      autoSync,
      setAutoSync,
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
      cloudFiles,
      fileOverview,
      refreshCloudFiles,
      saveFilesToCloud,
      sendFilesToDevice,
      pullFilesFromCloud,
      deleteSyncedFiles,
    ]
  );
}
