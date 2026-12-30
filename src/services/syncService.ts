import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { SupportedLanguageId, WorkspaceFile } from '@shared/types';
import { getFirebaseAuth } from '@/services/authService';

// =============================================================================
// Cross-Device Firestore Sync Service
// =============================================================================
// Security invariant: this service NEVER imports cryptoVault.ts and NEVER
// reads, writes, or syncs any API keys or secrets to Firestore.

export type DeviceSyncMode = 'merged' | 'separate';
export type DeviceSessionStatus = 'active' | 'revoked';
export type MergeResolution = 'use_source' | 'use_target' | 'keep_both';

export interface DeviceRecord {
  id: string;
  label: string;
  platform: string;
  syncMode: DeviceSyncMode;
  mergePromptDismissed: boolean;
  lastSeenAt: number;
  fileCount: number;
  lastSeenUpdateId?: string;
  // Optional security & session fields
  sessionId?: string;
  status?: DeviceSessionStatus;
  trusted?: boolean;
  revokedAt?: number;
  revokedBy?: string;
  userAgentSummary?: string;
  createdAt?: number;
}

export interface SyncFileRecord {
  id: string;
  name: string;
  path: string;
  content: string;
  language: SupportedLanguageId;
  updatedAt: number;
  updatedByDeviceId: string;
  originDeviceId?: string;
  originDeviceLabel?: string;
  deleted?: boolean;
}

export interface SnapshotEntry {
  fileId: string;
  name: string;
  path: string;
  language: SupportedLanguageId;
  previousContent: string | null;
  previousUpdatedAt: number | null;
  previousOriginDeviceId?: string;
  previousOriginDeviceLabel?: string;
  action: 'created' | 'updated' | 'deleted';
  nextContent: string;
}

export interface MergeSnapshot {
  id: string;
  createdAt: number;
  label: string;
  sourceDeviceId: string;
  targetScope: string; // 'shared' | `device:${deviceId}`
  entries: SnapshotEntry[];
}

export interface PlannedMergeEntry {
  fileId: string;
  name: string;
  path: string;
  content: string;
  language: SupportedLanguageId;
  resolution: MergeResolution;
  action: 'create' | 'update' | 'skip';
  originalSourceFileId: string;
  originDeviceId?: string;
  originDeviceLabel?: string;
  previousTarget: SyncFileRecord | null;
}

export interface MergePlan {
  entries: PlannedMergeEntry[];
  snapshotEntries: SnapshotEntry[];
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
}

export interface MergeOperationResult {
  snapshot: MergeSnapshot | null;
  plan: MergePlan;
  appliedFiles: SyncFileRecord[];
}

export interface PushWorkspaceResult {
  pushed: number;
  deleted: number;
  skipped: boolean;
}

export const MAX_SYNC_CONTENT_CHARS = 900_000;
export const MAX_SYNC_CONTENT_BYTES = 900_000;

const LOCAL_DEVICE_ID_KEY = 'cpp-ide:sync:device-id';
const LOCAL_SYNC_THREADS_PREFIX = 'cpp-ide:sync:threads:';
const LOCAL_MERGE_DISMISSED_PREFIX = 'cpp-ide:sync:merge-dismissed:';
const LOCAL_CLOUD_EXCLUDED_PREFIX = 'cpp-ide:sync:cloud-excluded:';
const FIRESTORE_BATCH_LIMIT = 400; // Keep headroom below Firestore's 500-write ceiling.

let cachedDb: Firestore | null = null;
const memoryFallbackDeviceIds = new Map<string, string>();

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const store = (globalThis as { localStorage?: Storage }).localStorage;
      if (store && typeof store.getItem === 'function') {
        return store;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function generateId(prefix = 'id'): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall back to timestamp + pseudo-random suffix
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function deterministicHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Produces a deterministic, collision-free Firestore document ID (<= 512 chars).
 * Clean IDs that need no sanitization or truncation remain human-readable as-is;
 * whenever characters are replaced, reserved patterns match, or truncation occurs,
 * a deterministic hash suffix of the original ID is appended so distinct inputs
 * like `a/b.cpp` and `a_b.cpp` never collide.
 */
export function toFirestoreDocId(rawId: string): string {
  const trimmed = rawId.trim();
  if (!trimmed) return generateId('doc');

  const cleaned = trimmed.replace(/[/\\#?[\]\u0000-\u001f]+/g, '_');
  const isReservedDot = cleaned === '.' || cleaned === '..';
  const isReservedDunder = /^__.*__$/.test(cleaned);
  const maxReadableLen = 240;
  const wasSanitized = cleaned !== trimmed || isReservedDot || isReservedDunder;
  const wasTruncated = cleaned.length > maxReadableLen;

  if (!wasSanitized && !wasTruncated) {
    return cleaned;
  }

  const hash = deterministicHashHex(trimmed).slice(0, 12);
  let base: string;
  if (isReservedDot) {
    base = 'doc';
  } else if (isReservedDunder) {
    base = `doc_${cleaned.slice(0, maxReadableLen - 4)}`;
  } else {
    base = cleaned.slice(0, maxReadableLen);
  }

  return `${base}__${hash}`;
}

function slugifyDeviceLabel(label: string): string {
  const slug = label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'device';
}

function splitFileName(name: string): { dir: string; base: string; ext: string } {
  const normalized = name.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  const dir = slashIdx >= 0 ? normalized.slice(0, slashIdx + 1) : '';
  const leaf = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  const dotIdx = leaf.lastIndexOf('.');
  if (dotIdx > 0) {
    return { dir, base: leaf.slice(0, dotIdx), ext: leaf.slice(dotIdx) };
  }
  return { dir, base: leaf, ext: '' };
}

function replacePathLeaf(filePath: string, newLeafName: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  if (slashIdx >= 0) {
    return `${normalized.slice(0, slashIdx + 1)}${newLeafName}`;
  }
  return newLeafName;
}

function mergeDismissedKey(uid: string, deviceId: string): string {
  return `${LOCAL_MERGE_DISMISSED_PREFIX}${uid}:${deviceId}`;
}

function cloudExcludedKey(uid: string, deviceId: string): string {
  return `${LOCAL_CLOUD_EXCLUDED_PREFIX}${uid}:${deviceId}`;
}

/**
 * Normalizes a workspace or cloud file path/name for case-insensitive,
 * separator-agnostic matching across Windows, macOS, Linux, and web sandboxes.
 */
export function normalizeSyncFilePath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .toLowerCase();
}

/**
 * Returns true if a file path represents a dot-env or private key/certificate
 * file that must never be automatically uploaded to Firestore cloud sync.
 */
export function isSensitiveSecretFilePath(rawPath: string): boolean {
  const norm = normalizeSyncFilePath(rawPath);
  if (!norm) return false;
  const segments = norm.split('/').filter(Boolean);
  const leaf = segments[segments.length - 1] ?? '';
  if (!leaf) return false;

  if (leaf === '.env' || leaf.startsWith('.env.')) {
    return true;
  }
  if (
    leaf.endsWith('.pem') ||
    leaf.endsWith('.key') ||
    leaf.endsWith('.p12') ||
    leaf.endsWith('.pfx')
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if a local or cloud file matches any selector in `selectors`
 * (by exact ID, normalized path, or basename when the selector has no directory).
 */
export function matchesSyncFileSelector(
  file: Pick<SyncFileRecord, 'id' | 'name' | 'path'>,
  selectors: readonly string[]
): boolean {
  if (selectors.length === 0) return false;
  const normPath = normalizeSyncFilePath(file.path || file.name);
  const normName = normalizeSyncFilePath(file.name);
  for (const raw of selectors) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (file.id === trimmed) return true;
    const normSel = normalizeSyncFilePath(trimmed);
    if (!normSel) continue;
    if (normPath === normSel) return true;
    if (!normSel.includes('/') && normName === normSel) return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// Lazy Firestore Initialization (Shares Auth App, Never Throws)
// -----------------------------------------------------------------------------

export function getSyncFirestore(): Firestore | null {
  if (cachedDb) return cachedDb;
  try {
    const auth = getFirebaseAuth();
    if (!auth) return null;
    cachedDb = getFirestore(auth.app);
    return cachedDb;
  } catch {
    return null;
  }
}

export function isSyncConfigured(): boolean {
  return getSyncFirestore() !== null;
}

// -----------------------------------------------------------------------------
// Local Device Identity & Preference Helpers
// -----------------------------------------------------------------------------

export function getOrCreateLocalDeviceId(uid?: string | null): string {
  const normalizedUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const storageKey = normalizedUid ? `${LOCAL_DEVICE_ID_KEY}:${normalizedUid}` : LOCAL_DEVICE_ID_KEY;
  const storage = safeLocalStorage();
  if (storage) {
    try {
      const existing = storage.getItem(storageKey)?.trim();
      if (existing) return existing;
      const created = generateId('dev');
      storage.setItem(storageKey, created);
      return created;
    } catch {
      // Storage blocked — fall back to per-session memory ID
    }
  }
  const fallbackKey = normalizedUid ?? '__default__';
  const existingMem = memoryFallbackDeviceIds.get(fallbackKey);
  if (existingMem) {
    return existingMem;
  }
  const created = generateId('dev');
  memoryFallbackDeviceIds.set(fallbackKey, created);
  return created;
}

export function detectDevicePlatform(): string {
  if (typeof navigator === 'undefined') return 'Unknown';
  const ua = (navigator.userAgent || '').toLowerCase();
  if (ua.includes('android')) return 'Android';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('iphone')) return 'iPhone';
  if (ua.includes('win')) return 'Windows';
  if (ua.includes('mac')) return 'macOS';
  if (ua.includes('linux')) return 'Linux';
  return 'Web';
}

export function getDefaultDeviceLabel(): string {
  const platform = detectDevicePlatform();
  switch (platform) {
    case 'Android':
      return 'Android Device';
    case 'iPhone':
      return 'iPhone (Web)';
    case 'iPad':
      return 'iPad (Web)';
    case 'Windows':
      return 'Windows PC';
    case 'macOS':
      return 'Mac';
    case 'Linux':
      return 'Linux PC';
    default:
      return 'Browser Device';
  }
}

export function getUserAgentSummary(): string {
  const platform = detectDevicePlatform();
  if (typeof navigator === 'undefined') return platform;
  const ua = navigator.userAgent || '';
  const lower = ua.toLowerCase();
  let client = 'Browser';
  if (lower.includes('wv)') || lower.includes('capacitor')) {
    client = 'Android App';
  } else if (lower.includes('edg/')) {
    client = 'Edge';
  } else if (lower.includes('opr/') || lower.includes('opera')) {
    client = 'Opera';
  } else if (lower.includes('firefox/')) {
    client = 'Firefox';
  } else if (lower.includes('chrome/') || lower.includes('crios/')) {
    client = 'Chrome';
  } else if (lower.includes('safari/')) {
    client = 'Safari';
  }
  return `${client} · ${platform}`.slice(0, 256);
}

export function resolveDeviceFileScope(
  device: Pick<DeviceRecord, 'id' | 'syncMode'>
): 'shared' | `device:${string}` {
  return device.syncMode === 'merged' ? 'shared' : `device:${device.id}`;
}

export function getLocalMergePromptDismissed(uid: string, deviceId: string): boolean {
  if (!uid || !deviceId) return false;
  const storage = safeLocalStorage();
  if (!storage) return false;
  try {
    return storage.getItem(mergeDismissedKey(uid, deviceId)) === '1';
  } catch {
    return false;
  }
}

export function setLocalMergePromptDismissed(
  uid: string,
  deviceId: string,
  dismissed: boolean
): void {
  if (!uid || !deviceId) return;
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    const key = mergeDismissedKey(uid, deviceId);
    if (dismissed) {
      storage.setItem(key, '1');
    } else {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage quota/restriction errors
  }
}

export function getLocalSyncThreadsEnabled(uid: string): boolean {
  if (!uid) return false;
  const storage = safeLocalStorage();
  if (!storage) return false;
  try {
    return storage.getItem(`${LOCAL_SYNC_THREADS_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function setLocalSyncThreadsEnabled(uid: string, enabled: boolean): void {
  if (!uid) return;
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    const key = `${LOCAL_SYNC_THREADS_PREFIX}${uid}`;
    if (enabled) {
      storage.setItem(key, '1');
    } else {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getCloudExcludedPaths(uid: string, deviceId: string): string[] {
  if (!uid || !deviceId) return [];
  const storage = safeLocalStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(cloudExcludedKey(uid, deviceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string') {
        const norm = normalizeSyncFilePath(item);
        if (norm) unique.add(norm);
      }
    }
    return Array.from(unique).sort();
  } catch {
    return [];
  }
}

export function setCloudExcludedPaths(
  uid: string,
  deviceId: string,
  paths: Iterable<string>
): string[] {
  const unique = new Set<string>();
  for (const p of paths) {
    const norm = normalizeSyncFilePath(p);
    if (norm) unique.add(norm);
  }
  const sorted = Array.from(unique).sort();
  if (!uid || !deviceId) return sorted;
  const storage = safeLocalStorage();
  if (!storage) return sorted;
  try {
    const key = cloudExcludedKey(uid, deviceId);
    if (sorted.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(sorted));
    }
  } catch {
    // Ignore storage errors
  }
  return sorted;
}

export function addCloudExcludedPaths(
  uid: string,
  deviceId: string,
  paths: Iterable<string>
): string[] {
  const existing = getCloudExcludedPaths(uid, deviceId);
  return setCloudExcludedPaths(uid, deviceId, [...existing, ...paths]);
}

export function removeCloudExcludedPaths(
  uid: string,
  deviceId: string,
  paths: Iterable<string>
): string[] {
  const toRemove = new Set<string>();
  for (const p of paths) {
    const norm = normalizeSyncFilePath(p);
    if (norm) toRemove.add(norm);
  }
  const remaining = getCloudExcludedPaths(uid, deviceId).filter((p) => !toRemove.has(p));
  return setCloudExcludedPaths(uid, deviceId, remaining);
}

export function isFileExcludedFromCloud(
  file: Pick<WorkspaceFile, 'name' | 'path'>,
  excludedPaths: Iterable<string>
): boolean {
  const excludedSet = new Set<string>();
  for (const p of excludedPaths) {
    const norm = normalizeSyncFilePath(p);
    if (norm) excludedSet.add(norm);
  }
  if (excludedSet.size === 0) return false;
  const normPath = normalizeSyncFilePath(file.path || file.name);
  if (normPath && excludedSet.has(normPath)) return true;
  const normName = normalizeSyncFilePath(file.name);
  return Boolean(normName && !normPath.includes('/') && excludedSet.has(normName));
}

export function filterExcludedWorkspaceFiles(
  files: WorkspaceFile[],
  excludedPaths: Iterable<string>
): WorkspaceFile[] {
  const excludedSet = new Set<string>();
  for (const p of excludedPaths) {
    const norm = normalizeSyncFilePath(p);
    if (norm) excludedSet.add(norm);
  }
  if (excludedSet.size === 0) return files;
  return files.filter((file) => !isFileExcludedFromCloud(file, excludedSet));
}

// -----------------------------------------------------------------------------
// Pure Merge, Conflict-Naming & Snapshot Rollback Helpers (No Firestore Needed)
// -----------------------------------------------------------------------------

/**
 * Generates a collision-free filename tagged with the source device slug.
 * Always produces a device-tagged copy name (e.g. `main (pixel-8).cpp`),
 * incrementing a numeric suffix (`-2`, `-3`, ...) if that name is already taken.
 */
export function buildConflictSafeName(
  name: string,
  deviceLabel: string,
  existingNames: Iterable<string>
): string {
  const occupied = new Set<string>();
  for (const existing of existingNames) {
    occupied.add(existing.trim().toLowerCase());
  }

  const slug = slugifyDeviceLabel(deviceLabel);
  const { dir, base, ext } = splitFileName(name);

  let attempt = 1;
  while (true) {
    const suffix = attempt === 1 ? slug : `${slug}-${attempt}`;
    const candidate = `${dir}${base} (${suffix})${ext}`;
    if (!occupied.has(candidate.toLowerCase())) {
      return candidate;
    }
    attempt += 1;
  }
}

function fileMatchKey(file: Pick<SyncFileRecord, 'name' | 'path'>): string {
  return normalizeSyncFilePath(file.path || file.name);
}

export function workspaceFileToSyncRecord(
  file: WorkspaceFile,
  deviceId: string,
  deviceLabel?: string
): SyncFileRecord {
  return {
    id: file.id,
    name: file.name,
    path: file.path || file.name,
    content: file.content,
    language: file.language,
    updatedAt: file.updatedAt,
    updatedByDeviceId: deviceId,
    originDeviceId: deviceId,
    originDeviceLabel: deviceLabel,
    deleted: false,
  };
}

export function syncRecordToWorkspaceFile(record: SyncFileRecord): WorkspaceFile {
  return {
    id: record.id,
    name: record.name,
    path: record.path || record.name,
    content: record.content,
    language: record.language,
    updatedAt: record.updatedAt,
    isDirty: false,
  };
}

/**
 * Pure planner that computes exact file creates, overwrites, skips, and a
 * reversible pre-merge SnapshotEntry list before any mutation happens.
 */
export function planFileMerge(
  sourceFiles: SyncFileRecord[],
  targetFiles: SyncFileRecord[],
  selections: Record<string, MergeResolution>,
  sourceDeviceLabel: string
): MergePlan {
  const activeTargets = targetFiles.filter((file) => !file.deleted);
  const targetByKey = new Map<string, SyncFileRecord>();
  const occupiedNames = new Set<string>();
  const occupiedIds = new Set<string>();

  for (const target of activeTargets) {
    targetByKey.set(fileMatchKey(target), target);
    occupiedNames.add(target.name.toLowerCase());
    occupiedIds.add(target.id);
  }

  const sourceSlug = slugifyDeviceLabel(sourceDeviceLabel);
  const entries: PlannedMergeEntry[] = [];
  const snapshotEntries: SnapshotEntry[] = [];
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const source of sourceFiles) {
    if (source.deleted) continue;
    const resolution = selections[source.id];
    if (!resolution) {
      skippedCount += 1;
      entries.push({
        fileId: source.id,
        name: source.name,
        path: source.path || source.name,
        content: source.content,
        language: source.language,
        resolution: 'use_target',
        action: 'skip',
        originalSourceFileId: source.id,
        originDeviceId: source.originDeviceId ?? source.updatedByDeviceId,
        originDeviceLabel: source.originDeviceLabel ?? sourceDeviceLabel,
        previousTarget: null,
      });
      continue;
    }

    const match = targetByKey.get(fileMatchKey(source)) ?? null;

    if (!match) {
      if (resolution === 'use_target') {
        skippedCount += 1;
        entries.push({
          fileId: source.id,
          name: source.name,
          path: source.path || source.name,
          content: source.content,
          language: source.language,
          resolution,
          action: 'skip',
          originalSourceFileId: source.id,
          originDeviceId: source.originDeviceId ?? source.updatedByDeviceId,
          originDeviceLabel: source.originDeviceLabel ?? sourceDeviceLabel,
          previousTarget: null,
        });
        continue;
      }

      let targetId = source.id;
      let suffix = 2;
      while (occupiedIds.has(targetId)) {
        targetId = `${source.id}-${sourceSlug}-${suffix}`;
        suffix += 1;
      }
      occupiedIds.add(targetId);
      occupiedNames.add(source.name.toLowerCase());
      targetByKey.set(fileMatchKey(source), {
        ...source,
        id: targetId,
      });

      createdCount += 1;
      entries.push({
        fileId: targetId,
        name: source.name,
        path: source.path || source.name,
        content: source.content,
        language: source.language,
        resolution,
        action: 'create',
        originalSourceFileId: source.id,
        originDeviceId: source.originDeviceId ?? source.updatedByDeviceId,
        originDeviceLabel: source.originDeviceLabel ?? sourceDeviceLabel,
        previousTarget: null,
      });
      snapshotEntries.push({
        fileId: targetId,
        name: source.name,
        path: source.path || source.name,
        language: source.language,
        previousContent: null,
        previousUpdatedAt: null,
        action: 'created',
        nextContent: source.content,
      });
      continue;
    }

    // Conflict exists against an active target file.
    if (resolution === 'use_target') {
      skippedCount += 1;
      entries.push({
        fileId: match.id,
        name: match.name,
        path: match.path || match.name,
        content: match.content,
        language: match.language,
        resolution,
        action: 'skip',
        originalSourceFileId: source.id,
        originDeviceId: match.originDeviceId,
        originDeviceLabel: match.originDeviceLabel,
        previousTarget: match,
      });
      continue;
    }

    if (resolution === 'use_source') {
      if (match.content === source.content && match.language === source.language) {
        skippedCount += 1;
        entries.push({
          fileId: match.id,
          name: match.name,
          path: match.path || match.name,
          content: match.content,
          language: match.language,
          resolution,
          action: 'skip',
          originalSourceFileId: source.id,
          originDeviceId: match.originDeviceId,
          originDeviceLabel: match.originDeviceLabel,
          previousTarget: match,
        });
        continue;
      }

      updatedCount += 1;
      entries.push({
        fileId: match.id,
        name: match.name,
        path: match.path || match.name,
        content: source.content,
        language: source.language,
        resolution,
        action: 'update',
        originalSourceFileId: source.id,
        originDeviceId: source.originDeviceId ?? source.updatedByDeviceId,
        originDeviceLabel: source.originDeviceLabel ?? sourceDeviceLabel,
        previousTarget: match,
      });
      snapshotEntries.push({
        fileId: match.id,
        name: match.name,
        path: match.path || match.name,
        language: match.language,
        previousContent: match.content,
        previousUpdatedAt: match.updatedAt,
        previousOriginDeviceId: match.originDeviceId,
        previousOriginDeviceLabel: match.originDeviceLabel,
        action: 'updated',
        nextContent: source.content,
      });
      continue;
    }

    // resolution === 'keep_both'
    const safeName = buildConflictSafeName(source.name, sourceDeviceLabel, occupiedNames);
    occupiedNames.add(safeName.toLowerCase());
    const safePath = replacePathLeaf(source.path || source.name, safeName);

    let copyId = `${source.id}__${sourceSlug}`;
    let counter = 2;
    while (occupiedIds.has(copyId)) {
      copyId = `${source.id}__${sourceSlug}_${counter}`;
      counter += 1;
    }
    occupiedIds.add(copyId);

    createdCount += 1;
    entries.push({
      fileId: copyId,
      name: safeName,
      path: safePath,
      content: source.content,
      language: source.language,
      resolution,
      action: 'create',
      originalSourceFileId: source.id,
      originDeviceId: source.originDeviceId ?? source.updatedByDeviceId,
      originDeviceLabel: source.originDeviceLabel ?? sourceDeviceLabel,
      previousTarget: null,
    });
    snapshotEntries.push({
      fileId: copyId,
      name: safeName,
      path: safePath,
      language: source.language,
      previousContent: null,
      previousUpdatedAt: null,
      action: 'created',
      nextContent: source.content,
    });
  }

  return {
    entries,
    snapshotEntries,
    createdCount,
    updatedCount,
    skippedCount,
  };
}

/**
 * Purely applies a MergePlan's entries to a target file array without mutating inputs.
 */
export function applyMergePlanToFiles(
  targetFiles: SyncFileRecord[],
  plannedEntries: PlannedMergeEntry[],
  actingDeviceId = 'local',
  now = Date.now()
): SyncFileRecord[] {
  const byId = new Map<string, SyncFileRecord>();
  for (const file of targetFiles) {
    if (!file.deleted) {
      byId.set(file.id, { ...file });
    }
  }

  for (const entry of plannedEntries) {
    if (entry.action === 'skip') continue;
    byId.set(entry.fileId, {
      id: entry.fileId,
      name: entry.name,
      path: entry.path,
      content: entry.content,
      language: entry.language,
      updatedAt: now,
      updatedByDeviceId: actingDeviceId,
      originDeviceId: entry.originDeviceId,
      originDeviceLabel: entry.originDeviceLabel,
      deleted: false,
    });
  }

  return Array.from(byId.values());
}

/**
 * Losslessly restores files recorded in a pre-merge snapshot.
 * - When `currentFiles` is supplied, removes files created by the merge,
 *   reverts overwritten files to their exact previous state, and preserves
 *   unrelated files added after the merge.
 * - When `currentFiles` is omitted, reconstructs the reverted records solely
 *   from the snapshot's `updated` entries.
 */
export function restoreFilesFromSnapshot(
  snapshot: MergeSnapshot,
  currentFiles?: SyncFileRecord[]
): SyncFileRecord[] {
  const createdIds = new Set<string>();
  const updatedById = new Map<string, SnapshotEntry>();

  for (const entry of snapshot.entries) {
    if (entry.action === 'created' || entry.previousContent === null) {
      createdIds.add(entry.fileId);
    } else {
      updatedById.set(entry.fileId, entry);
    }
  }

  const toRestoredRecord = (entry: SnapshotEntry): SyncFileRecord => ({
    id: entry.fileId,
    name: entry.name,
    path: entry.path,
    content: entry.previousContent ?? '',
    language: entry.language,
    updatedAt: entry.previousUpdatedAt ?? snapshot.createdAt,
    updatedByDeviceId: entry.previousOriginDeviceId ?? 'snapshot-restore',
    originDeviceId: entry.previousOriginDeviceId,
    originDeviceLabel: entry.previousOriginDeviceLabel,
    deleted: false,
  });

  if (!currentFiles) {
    return Array.from(updatedById.values()).map(toRestoredRecord);
  }

  const result: SyncFileRecord[] = [];
  const handledIds = new Set<string>();

  for (const file of currentFiles) {
    if (createdIds.has(file.id)) {
      continue;
    }
    const prev = updatedById.get(file.id);
    if (prev) {
      result.push(toRestoredRecord(prev));
      handledIds.add(file.id);
    } else if (!file.deleted) {
      result.push({ ...file });
    }
  }

  // Re-insert any overwritten file that was later removed so rollback stays lossless.
  for (const [fileId, entry] of updatedById.entries()) {
    if (!handledIds.has(fileId)) {
      result.push(toRestoredRecord(entry));
    }
  }

  return result;
}

// -----------------------------------------------------------------------------
// Firestore Collection References
// -----------------------------------------------------------------------------

function deviceDocRef(db: Firestore, uid: string, deviceId: string) {
  return doc(db, 'users', uid, 'devices', toFirestoreDocId(deviceId));
}

function devicesColRef(db: Firestore, uid: string) {
  return collection(db, 'users', uid, 'devices');
}

function sharedFilesColRef(db: Firestore, uid: string) {
  return collection(db, 'users', uid, 'sharedFiles');
}

function deviceFilesColRef(db: Firestore, uid: string, deviceId: string) {
  return collection(db, 'users', uid, 'deviceFiles', toFirestoreDocId(deviceId), 'files');
}

function snapshotsColRef(db: Firestore, uid: string) {
  return collection(db, 'users', uid, 'snapshots');
}

function fileDocRefForScope(db: Firestore, uid: string, targetScope: string, fileId: string) {
  const safeId = toFirestoreDocId(fileId);
  if (targetScope === 'shared') {
    return doc(db, 'users', uid, 'sharedFiles', safeId);
  }
  const deviceId = targetScope.startsWith('device:') ? targetScope.slice('device:'.length) : targetScope;
  return doc(db, 'users', uid, 'deviceFiles', toFirestoreDocId(deviceId), 'files', safeId);
}

function sanitizeSyncFilePayload(record: SyncFileRecord): SyncFileRecord {
  const id = record.id.trim().slice(0, 256);
  const name = (record.name.trim() || 'untitled.cpp').slice(0, 255);
  const path = (record.path || record.name || 'untitled.cpp').trim().slice(0, 1024);
  const payload: SyncFileRecord = {
    id,
    name,
    path,
    content: record.content,
    language: record.language,
    updatedAt: record.updatedAt,
    updatedByDeviceId: record.updatedByDeviceId.trim().slice(0, 128),
    deleted: Boolean(record.deleted),
  };
  const originId = record.originDeviceId?.trim().slice(0, 128);
  const originLabel = record.originDeviceLabel?.trim().slice(0, 128);
  if (originId) payload.originDeviceId = originId;
  if (originLabel) payload.originDeviceLabel = originLabel;
  return payload;
}

function clampFileCount(count: number): number {
  return Math.max(0, Math.min(100000, Math.trunc(Number.isFinite(count) ? count : 0)));
}

/**
 * Returns the UTF-8 byte length of a string (matches Firestore's 1 MiB limit).
 */
export function getUtf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Mirrors firestore.rules `isSafeRelativePath`: non-empty, <= 1024 chars, and
 * rejects `..` path traversal segments while allowing names like `a..b.cpp`.
 */
export function isSafeSyncRelativePath(rawPath: string): boolean {
  if (typeof rawPath !== 'string' || rawPath.length < 1 || rawPath.length > 1024) {
    return false;
  }
  return !/(?:^|[/\\])\.\.(?:[/\\]|$)/.test(rawPath);
}

/**
 * Validates a sanitized SyncFileRecord against Firestore rules before commit.
 * Returns a human-readable error message when invalid, or null when valid.
 */
export function validateSyncFilePayload(record: SyncFileRecord): string | null {
  const label = record.name || record.path || record.id || 'file';
  if (!isSafeSyncRelativePath(record.path)) {
    return `Cannot sync "${label}": unsafe relative path.`;
  }
  if (record.content.length > MAX_SYNC_CONTENT_CHARS) {
    return `Cannot sync "${label}": content exceeds the 900,000-character limit.`;
  }
  if (getUtf8ByteLength(record.content) > MAX_SYNC_CONTENT_BYTES) {
    return `Cannot sync "${label}": content exceeds the 900 KiB UTF-8 size limit.`;
  }
  return null;
}

function assertValidSyncFilePayload(record: SyncFileRecord): void {
  const validationError = validateSyncFilePayload(record);
  if (validationError) {
    throw new Error(validationError);
  }
}

async function commitChunkedWrites(
  db: Firestore,
  operations: Array<{
    ref: ReturnType<typeof doc>;
    data: Record<string, unknown>;
    merge?: boolean;
  }>
): Promise<void> {
  for (let i = 0; i < operations.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = operations.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.merge) {
        batch.set(op.ref, op.data, { merge: true });
      } else {
        batch.set(op.ref, op.data);
      }
    }
    await batch.commit();
  }
}

// -----------------------------------------------------------------------------
// Firestore Operations (Graceful No-Op When Unconfigured)
// -----------------------------------------------------------------------------

function normalizeDeviceRecord(
  raw: Partial<DeviceRecord>,
  fallbackId: string
): DeviceRecord {
  const rec: DeviceRecord = {
    id: raw.id || fallbackId,
    label: raw.label || 'Device',
    platform: raw.platform || 'Web',
    syncMode: raw.syncMode === 'merged' ? 'merged' : 'separate',
    mergePromptDismissed: Boolean(raw.mergePromptDismissed),
    lastSeenAt: typeof raw.lastSeenAt === 'number' ? raw.lastSeenAt : 0,
    fileCount: typeof raw.fileCount === 'number' ? raw.fileCount : 0,
  };
  if (raw.lastSeenUpdateId) rec.lastSeenUpdateId = raw.lastSeenUpdateId;
  if (raw.sessionId) rec.sessionId = raw.sessionId;
  if (raw.status === 'active' || raw.status === 'revoked') rec.status = raw.status;
  if (typeof raw.trusted === 'boolean') rec.trusted = raw.trusted;
  if (typeof raw.revokedAt === 'number') rec.revokedAt = raw.revokedAt;
  if (raw.revokedBy) rec.revokedBy = raw.revokedBy;
  if (raw.userAgentSummary) rec.userAgentSummary = raw.userAgentSummary;
  if (typeof raw.createdAt === 'number') rec.createdAt = raw.createdAt;
  return rec;
}

export async function registerOrLoadDevice(
  uid: string,
  options?: {
    deviceId?: string;
    label?: string;
    platform?: string;
    fileCount?: number;
    sessionId?: string;
    userAgentSummary?: string;
  }
): Promise<DeviceRecord | null> {
  const db = getSyncFirestore();
  if (!db || !uid) return null;

  const deviceId = options?.deviceId ?? getOrCreateLocalDeviceId(uid);
  const ref = deviceDocRef(db, uid, deviceId);
  const now = Date.now();
  const snapshot = await getDoc(ref);
  const uaSummary = (options?.userAgentSummary || getUserAgentSummary()).trim().slice(0, 256);

  if (snapshot.exists()) {
    const existing = snapshot.data() as Partial<DeviceRecord>;
    const sameSession = Boolean(options?.sessionId && existing.sessionId === options.sessionId);
    const keepRevoked = existing.status === 'revoked' && sameSession;
    const nextStatus: DeviceSessionStatus = keepRevoked ? 'revoked' : 'active';

    const merged: DeviceRecord = normalizeDeviceRecord(
      {
        ...existing,
        id: existing.id || deviceId,
        label: existing.label || options?.label || getDefaultDeviceLabel(),
        platform: existing.platform || options?.platform || detectDevicePlatform(),
        syncMode: existing.syncMode === 'merged' ? 'merged' : 'separate',
        mergePromptDismissed: Boolean(existing.mergePromptDismissed),
        lastSeenAt: now,
        fileCount: clampFileCount(options?.fileCount ?? existing.fileCount ?? 0),
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
        status: nextStatus,
        userAgentSummary: uaSummary,
      },
      deviceId
    );
    const updatePatch: Record<string, unknown> = {
      lastSeenAt: now,
      fileCount: merged.fileCount,
      userAgentSummary: uaSummary,
      status: nextStatus,
    };
    if (options?.sessionId) {
      updatePatch.sessionId = options.sessionId;
    }
    await setDoc(ref, updatePatch, { merge: true });
    return merged;
  }

  const created: DeviceRecord = {
    id: deviceId,
    label: (options?.label || getDefaultDeviceLabel()).trim().slice(0, 128),
    platform: (options?.platform || detectDevicePlatform()).trim().slice(0, 64),
    syncMode: 'separate',
    mergePromptDismissed: getLocalMergePromptDismissed(uid, deviceId),
    lastSeenAt: now,
    fileCount: clampFileCount(options?.fileCount ?? 0),
    createdAt: now,
    status: 'active',
    trusted: false,
    userAgentSummary: uaSummary,
    ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
  };
  await setDoc(ref, created);
  return created;
}

export async function updateDeviceLabel(
  uid: string,
  deviceId: string,
  label: string
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId) return;
  const trimmed = label.trim().slice(0, 64);
  if (!trimmed) return;
  await setDoc(deviceDocRef(db, uid, deviceId), { label: trimmed, lastSeenAt: Date.now() }, { merge: true });
}

export async function setDeviceSyncMode(
  uid: string,
  deviceId: string,
  syncMode: DeviceSyncMode
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId) return;
  await setDoc(deviceDocRef(db, uid, deviceId), { syncMode, lastSeenAt: Date.now() }, { merge: true });
}

export async function dismissMergePrompt(
  uid: string,
  deviceId: string,
  dismissed = true
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId) {
    if (uid && deviceId) {
      setLocalMergePromptDismissed(uid, deviceId, dismissed);
    }
    return;
  }
  await setDoc(
    deviceDocRef(db, uid, deviceId),
    { mergePromptDismissed: dismissed, lastSeenAt: Date.now() },
    { merge: true }
  );
  // Only persist local dismissal after Firestore confirms the write.
  setLocalMergePromptDismissed(uid, deviceId, dismissed);
}

export async function listDevices(uid: string): Promise<DeviceRecord[]> {
  const db = getSyncFirestore();
  if (!db || !uid) return [];
  const snap = await getDocs(devicesColRef(db, uid));
  const devices: DeviceRecord[] = [];
  snap.forEach((docSnap) => {
    devices.push(normalizeDeviceRecord(docSnap.data() as Partial<DeviceRecord>, docSnap.id));
  });
  return devices.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

export function subscribeDeviceRecord(
  uid: string,
  deviceId: string,
  onChange: (device: DeviceRecord | null) => void,
  onError?: (err: Error) => void
): () => void {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId) return () => {};
  return onSnapshot(
    deviceDocRef(db, uid, deviceId),
    (snap) => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      onChange(normalizeDeviceRecord(snap.data() as Partial<DeviceRecord>, snap.id));
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function subscribeDevicesList(
  uid: string,
  onChange: (devices: DeviceRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const db = getSyncFirestore();
  if (!db || !uid) return () => {};
  return onSnapshot(
    devicesColRef(db, uid),
    (snap) => {
      const list: DeviceRecord[] = [];
      snap.forEach((docSnap) => {
        list.push(normalizeDeviceRecord(docSnap.data() as Partial<DeviceRecord>, docSnap.id));
      });
      onChange(list.sort((a, b) => b.lastSeenAt - a.lastSeenAt));
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export function subscribeScopeFiles(
  uid: string,
  targetScope: 'shared' | `device:${string}`,
  onChange: (files: SyncFileRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const db = getSyncFirestore();
  if (!db || !uid) return () => {};
  const colRef =
    targetScope === 'shared'
      ? sharedFilesColRef(db, uid)
      : deviceFilesColRef(db, uid, targetScope.slice('device:'.length));
  return onSnapshot(
    colRef,
    (snap) => {
      const active: SyncFileRecord[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as SyncFileRecord;
        if (!data.deleted) {
          active.push(data);
        }
      });
      onChange(active);
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export async function listSharedFiles(
  uid: string,
  includeDeleted = false
): Promise<SyncFileRecord[]> {
  const db = getSyncFirestore();
  if (!db || !uid) return [];
  const snap = await getDocs(sharedFilesColRef(db, uid));
  const files: SyncFileRecord[] = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data() as SyncFileRecord;
    if (!includeDeleted && data.deleted) return;
    files.push(data);
  });
  return files;
}

export async function listDeviceFiles(
  uid: string,
  deviceId: string,
  includeDeleted = false
): Promise<SyncFileRecord[]> {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId) return [];
  const snap = await getDocs(deviceFilesColRef(db, uid, deviceId));
  const files: SyncFileRecord[] = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data() as SyncFileRecord;
    if (!includeDeleted && data.deleted) return;
    files.push(data);
  });
  return files;
}

export async function pushWorkspaceFiles(
  uid: string,
  deviceId: string,
  syncMode: DeviceSyncMode,
  files: WorkspaceFile[],
  options?: { deviceLabel?: string; allowDeletes?: boolean; excludedPaths?: Iterable<string> }
): Promise<PushWorkspaceResult> {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId) {
    return { pushed: 0, deleted: 0, skipped: true };
  }

  const allowDeletes = options?.allowDeletes !== false;
  const nonSecretFiles = files.filter(
    (file) =>
      !isSensitiveSecretFilePath(file.path || file.name) &&
      !isSensitiveSecretFilePath(file.name)
  );
  const filesToPush = options?.excludedPaths
    ? filterExcludedWorkspaceFiles(nonSecretFiles, options.excludedPaths)
    : nonSecretFiles;
  const targetScope = syncMode === 'merged' ? 'shared' : `device:${deviceId}`;
  const operations: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown>; merge?: boolean }> = [];

  // Validate all payloads upfront so a single bad/oversized file cannot abort a 400-write batch.
  for (const file of filesToPush) {
    const payload = sanitizeSyncFilePayload(
      workspaceFileToSyncRecord(file, deviceId, options?.deviceLabel)
    );
    assertValidSyncFilePayload(payload);
    operations.push({
      ref: fileDocRefForScope(db, uid, targetScope, file.id),
      data: payload as unknown as Record<string, unknown>,
    });
  }

  let deleted = 0;
  if (allowDeletes) {
    const existing =
      syncMode === 'merged'
        ? await listSharedFiles(uid, false)
        : await listDeviceFiles(uid, deviceId, false);
    const activeIds = new Set(filesToPush.map((f) => f.id));
    const activePaths = new Set(filesToPush.map((f) => normalizeSyncFilePath(f.path || f.name)));
    const now = Date.now();
    for (const remote of existing) {
      const remoteNormPath = normalizeSyncFilePath(remote.path || remote.name);
      if (!activeIds.has(remote.id) && !activePaths.has(remoteNormPath)) {
        deleted += 1;
        operations.push({
          ref: fileDocRefForScope(db, uid, targetScope, remote.id),
          data: { deleted: true, updatedAt: now, updatedByDeviceId: deviceId },
          merge: true,
        });
      }
    }
  }

  const now = Date.now();
  await commitChunkedWrites(db, operations);
  await setDoc(
    deviceDocRef(db, uid, deviceId),
    { fileCount: clampFileCount(filesToPush.length), lastSeenAt: now },
    { merge: true }
  );

  return { pushed: filesToPush.length, deleted, skipped: false };
}

export async function listSnapshots(uid: string, maxCount = 25): Promise<MergeSnapshot[]> {
  const db = getSyncFirestore();
  if (!db || !uid) return [];
  const q = query(snapshotsColRef(db, uid), orderBy('createdAt', 'desc'), limit(maxCount));
  const snap = await getDocs(q);
  const snapshots: MergeSnapshot[] = [];
  snap.forEach((docSnap) => {
    snapshots.push(docSnap.data() as MergeSnapshot);
  });
  return snapshots;
}

export interface MergeSelectedFilesParams {
  sourceDeviceId: string;
  sourceDeviceLabel: string;
  targetScope: 'shared' | `device:${string}`;
  sourceFiles: SyncFileRecord[];
  targetFiles: SyncFileRecord[];
  selections: Record<string, MergeResolution>;
  actingDeviceId: string;
  label?: string;
}

/**
 * Merges selected files into `targetScope`.
 * Invariant: ALWAYS writes and awaits the pre-merge backup snapshot document
 * BEFORE applying any mutations to target file documents.
 */
export async function mergeSelectedFiles(
  uid: string,
  params: MergeSelectedFilesParams
): Promise<MergeOperationResult> {
  const plan = planFileMerge(
    params.sourceFiles,
    params.targetFiles,
    params.selections,
    params.sourceDeviceLabel
  );
  const db = getSyncFirestore();
  if (!db || !uid || plan.snapshotEntries.length === 0) {
    return { snapshot: null, plan, appliedFiles: params.targetFiles };
  }

  const now = Date.now();
  const operations: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
  for (const entry of plan.entries) {
    if (entry.action === 'skip') continue;
    const record = sanitizeSyncFilePayload({
      id: entry.fileId,
      name: entry.name,
      path: entry.path,
      content: entry.content,
      language: entry.language,
      updatedAt: now,
      updatedByDeviceId: params.actingDeviceId,
      originDeviceId: entry.originDeviceId,
      originDeviceLabel: entry.originDeviceLabel,
      deleted: false,
    });
    assertValidSyncFilePayload(record);
    operations.push({
      ref: fileDocRefForScope(db, uid, params.targetScope, entry.fileId),
      data: record as unknown as Record<string, unknown>,
    });
  }

  const snapshot: MergeSnapshot = {
    id: generateId('snap'),
    createdAt: now,
    label: (params.label || `Merge from ${params.sourceDeviceLabel}`).trim().slice(0, 200),
    sourceDeviceId: params.sourceDeviceId.trim().slice(0, 128),
    targetScope: params.targetScope.trim().slice(0, 128),
    entries: plan.snapshotEntries.slice(0, 1000),
  };

  // 1. Write pre-merge snapshot FIRST so rollback is always guaranteed.
  await setDoc(doc(db, 'users', uid, 'snapshots', snapshot.id), snapshot);

  // 2. Apply planned creates and updates to target scope.
  const appliedFiles = applyMergePlanToFiles(
    params.targetFiles,
    plan.entries,
    params.actingDeviceId,
    now
  );

  await commitChunkedWrites(db, operations);

  // If pushing directly into another device's separate bucket, update its fileCount metadata too.
  if (params.targetScope.startsWith('device:')) {
    const targetDeviceId = params.targetScope.slice('device:'.length);
    if (targetDeviceId) {
      await setDoc(
        deviceDocRef(db, uid, targetDeviceId),
        { fileCount: clampFileCount(appliedFiles.length), lastSeenAt: now },
        { merge: true }
      ).catch(() => {
        // Non-fatal metadata update
      });
    }
  }

  return { snapshot, plan, appliedFiles };
}

export async function unmergeFromSnapshot(
  uid: string,
  snapshotId: string
): Promise<{ snapshot: MergeSnapshot | null; restoredFiles: SyncFileRecord[] }> {
  const db = getSyncFirestore();
  if (!db || !uid || !snapshotId) {
    return { snapshot: null, restoredFiles: [] };
  }

  const snapDoc = await getDoc(doc(db, 'users', uid, 'snapshots', snapshotId));
  if (!snapDoc.exists()) {
    return { snapshot: null, restoredFiles: [] };
  }

  const snapshot = snapDoc.data() as MergeSnapshot;
  const allCurrentFiles =
    snapshot.targetScope === 'shared'
      ? await listSharedFiles(uid, true)
      : await listDeviceFiles(
          uid,
          snapshot.targetScope.startsWith('device:')
            ? snapshot.targetScope.slice('device:'.length)
            : snapshot.targetScope,
          true
        );
  const existingById = new Map(allCurrentFiles.map((f) => [f.id, f]));
  const currentFiles = allCurrentFiles.filter((f) => !f.deleted);

  const now = Date.now();
  const operations: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown>; merge?: boolean }> = [];

  for (const entry of snapshot.entries) {
    const targetRef = fileDocRefForScope(db, uid, snapshot.targetScope, entry.fileId);
    if (entry.action === 'created' || entry.previousContent === null) {
      // Skip writing orphan tombstones for docs that don't exist remotely (create rules require full fields).
      const existing = existingById.get(entry.fileId);
      if (!existing || existing.deleted) continue;
      operations.push({
        ref: targetRef,
        data: { deleted: true, updatedAt: now, updatedByDeviceId: 'snapshot-restore' },
        merge: true,
      });
    } else {
      const restored = sanitizeSyncFilePayload({
        id: entry.fileId,
        name: entry.name,
        path: entry.path,
        content: entry.previousContent,
        language: entry.language,
        updatedAt: entry.previousUpdatedAt ?? snapshot.createdAt,
        updatedByDeviceId: entry.previousOriginDeviceId ?? 'snapshot-restore',
        originDeviceId: entry.previousOriginDeviceId,
        originDeviceLabel: entry.previousOriginDeviceLabel,
        deleted: false,
      });
      assertValidSyncFilePayload(restored);
      operations.push({
        ref: targetRef,
        data: restored as unknown as Record<string, unknown>,
      });
    }
  }

  await commitChunkedWrites(db, operations);
  const restoredFiles = restoreFilesFromSnapshot(snapshot, currentFiles);
  return { snapshot, restoredFiles };
}

export async function splitFileToDevice(
  uid: string,
  file: SyncFileRecord,
  targetDeviceId: string
): Promise<boolean> {
  const db = getSyncFirestore();
  if (!db || !uid || !targetDeviceId) return false;

  const now = Date.now();
  const deviceCopy = sanitizeSyncFilePayload({
    ...file,
    updatedAt: now,
    updatedByDeviceId: targetDeviceId,
    deleted: false,
  });
  assertValidSyncFilePayload(deviceCopy);

  const sharedRef = fileDocRefForScope(db, uid, 'shared', file.id);
  const sharedSnap = await getDoc(sharedRef);
  const operations: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown>; merge?: boolean }> = [
    {
      ref: fileDocRefForScope(db, uid, `device:${targetDeviceId}`, file.id),
      data: deviceCopy as unknown as Record<string, unknown>,
    },
  ];
  // Only tombstone the shared doc if it exists remotely (avoid failing Firestore create rules).
  if (sharedSnap.exists() && !sharedSnap.data()?.deleted) {
    operations.push({
      ref: sharedRef,
      data: { deleted: true, updatedAt: now, updatedByDeviceId: targetDeviceId },
      merge: true,
    });
  }

  await commitChunkedWrites(db, operations);

  return true;
}

export interface CreateSyncSnapshotParams {
  sourceDeviceId: string;
  targetScope: 'shared' | `device:${string}`;
  label: string;
  entries: SnapshotEntry[];
  now?: number;
}

/**
 * Persists a standalone pre-operation backup snapshot in `/users/{uid}/snapshots/{id}`.
 * Strictly adheres to firestore.rules `isValidSnapshot`.
 */
export async function createSyncSnapshot(
  uid: string,
  params: CreateSyncSnapshotParams
): Promise<MergeSnapshot | null> {
  const db = getSyncFirestore();
  if (!db || !uid || params.entries.length === 0) return null;

  const now = params.now ?? Date.now();
  const snapshot: MergeSnapshot = {
    id: generateId('snap'),
    createdAt: now,
    label: (params.label || 'Workspace backup').trim().slice(0, 200),
    sourceDeviceId: (params.sourceDeviceId || 'local').trim().slice(0, 128),
    targetScope: (params.targetScope || 'shared').trim().slice(0, 128),
    entries: params.entries.slice(0, 1000),
  };

  await setDoc(doc(db, 'users', uid, 'snapshots', snapshot.id), snapshot);
  return snapshot;
}

export interface SoftDeleteCloudFilesParams {
  targetScope: 'shared' | `device:${string}`;
  filePathsOrIds: string[];
  actingDeviceId: string;
  label?: string;
  extraSnapshotLocalFiles?: WorkspaceFile[];
}

export interface SoftDeleteCloudFilesResult {
  snapshot: MergeSnapshot | null;
  deletedFiles: SyncFileRecord[];
  remainingFiles: SyncFileRecord[];
}

/**
 * Soft-deletes (`deleted: true`) ONLY the selected existing files in `targetScope`.
 * Invariant: ALWAYS writes and awaits a pre-delete backup snapshot BEFORE committing
 * any tombstone writes.
 */
export async function softDeleteCloudFiles(
  uid: string,
  params: SoftDeleteCloudFilesParams
): Promise<SoftDeleteCloudFilesResult> {
  const db = getSyncFirestore();
  if (!db || !uid || params.filePathsOrIds.length === 0) {
    return { snapshot: null, deletedFiles: [], remainingFiles: [] };
  }

  const targetDeviceId = params.targetScope.startsWith('device:')
    ? params.targetScope.slice('device:'.length)
    : null;
  const existing =
    params.targetScope === 'shared'
      ? await listSharedFiles(uid, false)
      : await listDeviceFiles(uid, targetDeviceId ?? params.targetScope, false);

  const matchedCloud: SyncFileRecord[] = [];
  const remainingFiles: SyncFileRecord[] = [];
  for (const remote of existing) {
    if (matchesSyncFileSelector(remote, params.filePathsOrIds)) {
      matchedCloud.push(remote);
    } else {
      remainingFiles.push(remote);
    }
  }

  const coveredPaths = new Set<string>();
  const snapshotEntries: SnapshotEntry[] = [];
  for (const rf of matchedCloud) {
    coveredPaths.add(normalizeSyncFilePath(rf.path || rf.name));
    snapshotEntries.push({
      fileId: rf.id,
      name: rf.name,
      path: rf.path || rf.name,
      language: rf.language,
      previousContent: rf.content,
      previousUpdatedAt: rf.updatedAt,
      previousOriginDeviceId: rf.originDeviceId ?? rf.updatedByDeviceId,
      previousOriginDeviceLabel: rf.originDeviceLabel,
      action: 'deleted',
      nextContent: '',
    });
  }

  for (const lf of params.extraSnapshotLocalFiles ?? []) {
    const norm = normalizeSyncFilePath(lf.path || lf.name);
    if (coveredPaths.has(norm)) continue;
    coveredPaths.add(norm);
    snapshotEntries.push({
      fileId: lf.id,
      name: lf.name,
      path: lf.path || lf.name,
      language: lf.language,
      previousContent: lf.content,
      previousUpdatedAt: lf.updatedAt,
      previousOriginDeviceId: params.actingDeviceId,
      action: 'deleted',
      nextContent: '',
    });
  }

  if (snapshotEntries.length === 0) {
    return { snapshot: null, deletedFiles: [], remainingFiles };
  }

  const now = Date.now();
  const safeActor = (params.actingDeviceId || 'local').trim().slice(0, 128);
  const defaultLabel = `Pre-delete backup (${snapshotEntries.length} file${snapshotEntries.length === 1 ? '' : 's'})`;

  // 1. Write pre-delete snapshot FIRST so deletion is always recoverable.
  const snapshot = await createSyncSnapshot(uid, {
    sourceDeviceId: safeActor,
    targetScope: params.targetScope,
    label: params.label || defaultLabel,
    entries: snapshotEntries,
    now,
  });

  // 2. Soft-delete ONLY matched existing cloud docs (safe merge update per firestore.rules).
  if (matchedCloud.length > 0) {
    const operations = matchedCloud.map((rf) => ({
      ref: fileDocRefForScope(db, uid, params.targetScope, rf.id),
      data: {
        deleted: true,
        updatedAt: now,
        updatedByDeviceId: safeActor,
      },
      merge: true,
    }));
    await commitChunkedWrites(db, operations);

    if (targetDeviceId) {
      await setDoc(
        deviceDocRef(db, uid, targetDeviceId),
        { fileCount: clampFileCount(remainingFiles.length), lastSeenAt: now },
        { merge: true }
      ).catch(() => {
        // Non-fatal metadata update
      });
    }
  }

  return { snapshot, deletedFiles: matchedCloud, remainingFiles };
}

export async function mirrorLastSeenUpdateId(
  uid: string,
  deviceId: string,
  updateId: string
): Promise<boolean> {
  const db = getSyncFirestore();
  if (!db || !uid || !deviceId || !updateId) return false;
  const now = Date.now();
  await setDoc(
    deviceDocRef(db, uid, deviceId),
    { lastSeenUpdateId: updateId.trim().slice(0, 128), lastSeenAt: now },
    { merge: true }
  );
  return true;
}
