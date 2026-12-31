import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AnnouncementDraft, AnnouncementPayload } from '../../shared/announcements';
import {
  ANNOUNCEMENT_MAX_ACTIVE,
  ANNOUNCEMENT_MAX_LENGTH,
  isAnnouncementExpired,
  isValidAnnouncementPayload,
  sanitizeAnnouncementMessage,
} from '../../shared/announcements';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  DEFAULT_MAINTENANCE_STATE,
  isValidMaintenanceState,
  sanitizeMaintenanceMessage,
  type MaintenanceState,
} from '../../shared/maintenance';

// =============================================================================
// Render-Only Live Announcements — Token Verification, Persistence & SSE Hub
// =============================================================================
// Uses only Node built-in `node:crypto`, `node:fs`, and global `fetch` (zero new npm deps).
// Never logs or returns tokens, emails, UIDs, or certificate internals.

export const GOOGLE_FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const MAX_ID_TOKEN_LENGTH = 8192;
const MIN_CERT_CACHE_TTL_MS = 60_000;
const MAX_CERT_CACHE_TTL_MS = 21_600_000;
const DEFAULT_CERT_CACHE_TTL_MS = 3_600_000;
export const MAX_STALE_CERT_GRACE_MS = 24 * 60 * 60 * 1000; // 24 hours max stale fallback
const CERT_FORCE_REFRESH_COOLDOWN_MS = 30_000;
const CLOCK_SKEW_SECONDS = 30;
const MAX_TIMEOUT_MS = 2_147_483_647;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const KID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ANNOUNCEMENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FIRESTORE_SYNC_TIMEOUT_MS = 5_000;

export const MAX_SSE_CLIENTS_PER_IP = 10;
export const MAX_SSE_CLIENTS_GLOBAL = 500;

export interface AnnouncementOwnerConfig {
  ownerGoogleEmail: string;
  ownerFirebaseUid: string;
  firebaseProjectId: string;
}

export type TokenVerificationResult =
  | { ok: true; uid: string; email: string }
  | { ok: false; reason: string };

export interface FirebaseTokenVerifierOptions {
  fetchImpl?: typeof fetch;
  certsUrl?: string;
  now?: () => number;
}

export interface FirebaseTokenVerifyOptions {
  requireGoogleProvider?: boolean;
  requireVerifiedEmail?: boolean;
}

export interface FirebaseTokenVerifier {
  verify: (
    token: string,
    firebaseProjectId: string,
    options?: FirebaseTokenVerifyOptions
  ) => Promise<TokenVerificationResult>;
  clearCache: () => void;
}

function decodeBase64Url(segment: string): Buffer | null {
  if (!segment || !BASE64URL_RE.test(segment)) {
    return null;
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  if (padLength === 3) {
    return null;
  }
  const padded = normalized + '='.repeat(padLength);
  try {
    return Buffer.from(padded, 'base64');
  } catch {
    return null;
  }
}

function parseJsonObject(buf: Buffer): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(buf.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseCertCacheTtlMs(cacheControl: string | null): number {
  if (!cacheControl) return DEFAULT_CERT_CACHE_TTL_MS;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return DEFAULT_CERT_CACHE_TTL_MS;
  const seconds = Number.parseInt(match[1], 10);
  if (!Number.isFinite(seconds)) return DEFAULT_CERT_CACHE_TTL_MS;
  const ms = seconds * 1000;
  return Math.min(MAX_CERT_CACHE_TTL_MS, Math.max(MIN_CERT_CACHE_TTL_MS, ms));
}

function sanitizeCertMap(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && typeof value === 'string' && value.includes('BEGIN CERTIFICATE')) {
      map[key] = value;
    }
  }
  return Object.keys(map).length > 0 ? map : null;
}

export function createFirebaseTokenVerifier(
  options?: FirebaseTokenVerifierOptions
): FirebaseTokenVerifier {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const certsUrl = options?.certsUrl ?? GOOGLE_FIREBASE_CERTS_URL;
  const now = options?.now ?? Date.now;

  let cachedCerts: Record<string, string> | null = null;
  let cacheExpiresAt = 0;
  let lastForcedRefreshAt = 0;
  let inFlightFetch: Promise<Record<string, string> | null> | null = null;

  async function fetchCerts(): Promise<Record<string, string> | null> {
    if (inFlightFetch) {
      return inFlightFetch;
    }
    inFlightFetch = (async () => {
      try {
        const response = await fetchImpl(certsUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) {
          return null;
        }
        const raw: unknown = await response.json();
        const certs = sanitizeCertMap(raw);
        if (!certs) {
          return null;
        }
        const ttlMs = parseCertCacheTtlMs(response.headers.get('cache-control'));
        cachedCerts = certs;
        cacheExpiresAt = now() + ttlMs;
        return certs;
      } catch {
        return null;
      } finally {
        inFlightFetch = null;
      }
    })();
    return inFlightFetch;
  }

  async function getCertForKid(kid: string): Promise<string | null> {
    const currentMs = now();
    if (!cachedCerts || currentMs >= cacheExpiresAt) {
      const refreshed = await fetchCerts();
      if (!refreshed) {
        if (cachedCerts && currentMs < cacheExpiresAt + MAX_STALE_CERT_GRACE_MS) {
          return Object.hasOwn(cachedCerts, kid) ? cachedCerts[kid] : null;
        }
        cachedCerts = null;
        return null;
      }
    }

    if (cachedCerts && Object.hasOwn(cachedCerts, kid)) {
      return cachedCerts[kid];
    }

    // Allow a single forced refresh on unknown `kid` with a cooldown to prevent DoS cert spam.
    const refreshCheckMs = now();
    if (refreshCheckMs - lastForcedRefreshAt >= CERT_FORCE_REFRESH_COOLDOWN_MS) {
      lastForcedRefreshAt = refreshCheckMs;
      await fetchCerts();
      if (cachedCerts && Object.hasOwn(cachedCerts, kid)) {
        return cachedCerts[kid];
      }
    }

    return null;
  }

  async function verify(
    token: string,
    firebaseProjectId: string,
    options?: FirebaseTokenVerifyOptions
  ): Promise<TokenVerificationResult> {
    const requireGoogleProvider = options?.requireGoogleProvider !== false;
    const requireVerifiedEmail = options?.requireVerifiedEmail !== false;
    const projectId = (firebaseProjectId ?? '').trim();
    if (!projectId) {
      return { ok: false, reason: 'auth_not_configured' };
    }

    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_ID_TOKEN_LENGTH) {
      return { ok: false, reason: 'invalid_token' };
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      return { ok: false, reason: 'invalid_token' };
    }

    const [headerSeg, payloadSeg, signatureSeg] = parts;
    const headerBuf = decodeBase64Url(headerSeg);
    const payloadBuf = decodeBase64Url(payloadSeg);
    const sigBuf = decodeBase64Url(signatureSeg);
    if (!headerBuf || !payloadBuf || !sigBuf || sigBuf.length === 0) {
      return { ok: false, reason: 'invalid_token' };
    }

    const header = parseJsonObject(headerBuf);
    const payload = parseJsonObject(payloadBuf);
    if (!header || !payload) {
      return { ok: false, reason: 'invalid_token' };
    }

    if (header.alg !== 'RS256') {
      return { ok: false, reason: 'invalid_algorithm' };
    }

    const kid = typeof header.kid === 'string' ? header.kid : '';
    if (!KID_RE.test(kid)) {
      return { ok: false, reason: 'invalid_key_id' };
    }

    const certPem = await getCertForKid(kid);
    if (!certPem) {
      return { ok: false, reason: 'unknown_key' };
    }

    let signatureValid = false;
    try {
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${headerSeg}.${payloadSeg}`, 'utf8');
      verifier.end();
      signatureValid = verifier.verify(certPem, sigBuf);
    } catch {
      return { ok: false, reason: 'invalid_signature' };
    }

    if (!signatureValid) {
      return { ok: false, reason: 'invalid_signature' };
    }

    const expectedIssuer = `https://securetoken.google.com/${projectId}`;
    if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
      return { ok: false, reason: 'invalid_claims' };
    }

    const nowSec = Math.floor(now() / 1000);
    const exp = payload.exp;
    const iat = payload.iat;
    const authTime = payload.auth_time;

    if (
      typeof exp !== 'number' ||
      !Number.isFinite(exp) ||
      typeof iat !== 'number' ||
      !Number.isFinite(iat) ||
      typeof authTime !== 'number' ||
      !Number.isFinite(authTime)
    ) {
      return { ok: false, reason: 'invalid_claims' };
    }

    if (exp <= nowSec || iat > nowSec + CLOCK_SKEW_SECONDS || authTime > nowSec + CLOCK_SKEW_SECONDS) {
      return { ok: false, reason: 'token_expired_or_premature' };
    }

    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    if (!sub || sub.length > 128) {
      return { ok: false, reason: 'invalid_subject' };
    }

    const firebaseClaim =
      payload.firebase && typeof payload.firebase === 'object' && !Array.isArray(payload.firebase)
        ? (payload.firebase as Record<string, unknown>)
        : null;
    if (requireGoogleProvider && firebaseClaim?.sign_in_provider !== 'google.com') {
      return { ok: false, reason: 'invalid_provider' };
    }

    if (requireVerifiedEmail && payload.email_verified !== true) {
      return { ok: false, reason: 'email_not_verified' };
    }

    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!email) {
      return { ok: false, reason: 'email_missing' };
    }

    return { ok: true, uid: sub, email };
  }

  return {
    verify,
    clearCache: () => {
      cachedCerts = null;
      cacheExpiresAt = 0;
      lastForcedRefreshAt = 0;
    },
  };
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Checks whether a verified Google identity matches the configured owner.
 * Fails closed (`false`) if neither `ownerGoogleEmail` nor `ownerFirebaseUid`
 * is set. When both are set, requires BOTH to match (defense in depth).
 */
export function isConfiguredOwner(
  identity: { uid: string; email: string },
  ownerConfig: Pick<AnnouncementOwnerConfig, 'ownerGoogleEmail' | 'ownerFirebaseUid'>
): boolean {
  const expectedEmail = (ownerConfig.ownerGoogleEmail ?? '').trim().toLowerCase();
  const expectedUid = (ownerConfig.ownerFirebaseUid ?? '').trim();

  if (!expectedEmail && !expectedUid) {
    return false;
  }

  if (expectedUid) {
    const candidateUid = typeof identity.uid === 'string' ? identity.uid.trim() : '';
    if (!candidateUid || !timingSafeEqualStrings(candidateUid, expectedUid)) {
      return false;
    }
  }

  if (expectedEmail) {
    const candidateEmail =
      typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
    if (!candidateEmail || !timingSafeEqualStrings(candidateEmail, expectedEmail)) {
      return false;
    }
  }

  return true;
}

export interface SseClientResponse {
  write: (chunk: string) => unknown;
  end: () => unknown;
  on: (event: string, listener: () => void) => unknown;
  off?: (event: string, listener: () => void) => unknown;
  writableEnded?: boolean;
  destroyed?: boolean;
}

export type PublishAnnouncementResult =
  | { ok: true; announcement: AnnouncementPayload; announcements: AnnouncementPayload[] }
  | { ok: false; error: string };

export interface AnnouncementHubOptions {
  maxClientsPerIp?: number;
  maxClientsGlobal?: number;
  maxActive?: number;
  now?: () => number;
  dataFilePath?: string;
  maintenanceFilePath?: string;
  fetchImpl?: typeof fetch;
}

export interface RestoreAnnouncementsResult {
  restored: number;
  announcements: AnnouncementPayload[];
}

export interface HydrateFromFirestoreResult {
  ok: boolean;
  hydrated: number;
}

export interface AnnouncementHub {
  getActive: (nowMs?: number) => AnnouncementPayload[];
  publish: (draft: AnnouncementDraft, nowMs?: number) => PublishAnnouncementResult;
  restore: (items: unknown[], nowMs?: number) => RestoreAnnouncementsResult;
  hydrateFromFirestore: (
    firebaseProjectId: string,
    options?: { fetchImpl?: typeof fetch }
  ) => Promise<HydrateFromFirestoreResult>;
  getMaintenance: () => MaintenanceState;
  setMaintenance: (next: {
    enabled: boolean;
    message?: string;
    updatedAt?: number;
  }) => { state: MaintenanceState; persistedToDisk: boolean };
  remove: (id: string) => boolean;
  clear: () => void;
  addClient: (ip: string, res: SseClientResponse) => boolean;
  broadcastKeepalive: () => void;
  getClientCount: () => number;
  getClientCountForIp: (ip: string) => number;
  dispose: () => void;
}

interface ConnectedClient {
  ip: string;
  res: SseClientResponse;
  cleanup: () => void;
}

interface FirestoreFieldValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string | number;
  doubleValue?: number;
  nullValue?: null;
}

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreFieldValue>;
}

function buildFirestoreCollectionUrl(firebaseProjectId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseProjectId)}/databases/(default)/documents/announcements`;
}

function parseFirestoreNumber(val: FirestoreFieldValue | undefined): number | null {
  if (!val) return null;
  if (val.integerValue !== undefined) {
    const n = Number(val.integerValue);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof val.doubleValue === 'number' && Number.isFinite(val.doubleValue)) {
    return val.doubleValue;
  }
  return null;
}

function parseFirestoreAnnouncementDoc(doc: FirestoreDocument): AnnouncementPayload | null {
  if (!doc || !doc.fields || typeof doc.fields !== 'object') return null;
  const f = doc.fields;
  const docIdFromName =
    typeof doc.name === 'string' ? doc.name.split('/').filter(Boolean).at(-1) : undefined;
  const id = (typeof f.id?.stringValue === 'string' ? f.id.stringValue : docIdFromName ?? '').trim();
  const message = typeof f.message?.stringValue === 'string' ? f.message.stringValue : '';
  const severity = typeof f.severity?.stringValue === 'string' ? f.severity.stringValue : '';
  const dismissible = typeof f.dismissible?.booleanValue === 'boolean' ? f.dismissible.booleanValue : true;
  const createdAt = parseFirestoreNumber(f.createdAt);
  const expiresAt =
    !f.expiresAt || 'nullValue' in f.expiresAt ? null : parseFirestoreNumber(f.expiresAt);

  if (createdAt === null) return null;
  if (f.expiresAt && !('nullValue' in f.expiresAt) && expiresAt === null) return null;

  const candidate: unknown = {
    id,
    message,
    severity,
    dismissible,
    createdAt,
    expiresAt,
  };
  return isValidAnnouncementPayload(candidate) ? candidate : null;
}

function toFirestoreAnnouncementFields(
  announcement: AnnouncementPayload
): Record<string, FirestoreFieldValue> {
  return {
    id: { stringValue: announcement.id },
    message: { stringValue: announcement.message },
    severity: { stringValue: announcement.severity },
    dismissible: { booleanValue: announcement.dismissible },
    createdAt: { integerValue: String(Math.trunc(announcement.createdAt)) },
    expiresAt:
      announcement.expiresAt === null
        ? { nullValue: null }
        : { integerValue: String(Math.trunc(announcement.expiresAt)) },
  };
}

export async function syncAnnouncementToFirestore(
  firebaseProjectId: string,
  idToken: string,
  announcement: AnnouncementPayload,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<boolean> {
  const projectId = firebaseProjectId.trim();
  if (!projectId || !idToken || !ANNOUNCEMENT_ID_RE.test(announcement.id)) return false;
  try {
    const url = `${buildFirestoreCollectionUrl(projectId)}/${encodeURIComponent(announcement.id)}`;
    const response = await fetchImpl(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields: toFirestoreAnnouncementFields(announcement) }),
      signal: AbortSignal.timeout(FIRESTORE_SYNC_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function deleteAnnouncementFromFirestore(
  firebaseProjectId: string,
  idToken: string,
  id: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<boolean> {
  const projectId = firebaseProjectId.trim();
  if (!projectId || !idToken || !ANNOUNCEMENT_ID_RE.test(id)) return false;
  try {
    const url = `${buildFirestoreCollectionUrl(projectId)}/${encodeURIComponent(id)}`;
    const response = await fetchImpl(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(FIRESTORE_SYNC_TIMEOUT_MS),
    });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}

export async function clearAnnouncementsInFirestore(
  firebaseProjectId: string,
  idToken: string,
  knownIds: string[],
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<void> {
  const projectId = firebaseProjectId.trim();
  if (!projectId || !idToken) return;
  const ids = new Set<string>(knownIds.filter((id) => ANNOUNCEMENT_ID_RE.test(id)));
  try {
    const listRes = await fetchImpl(buildFirestoreCollectionUrl(projectId), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FIRESTORE_SYNC_TIMEOUT_MS),
    });
    if (listRes.ok) {
      const data = (await listRes.json()) as { documents?: FirestoreDocument[] };
      for (const doc of data.documents ?? []) {
        const parsed = parseFirestoreAnnouncementDoc(doc);
        if (parsed && ANNOUNCEMENT_ID_RE.test(parsed.id)) {
          ids.add(parsed.id);
        }
      }
    }
  } catch {
    // Best-effort listing; still delete knownIds below
  }

  await Promise.allSettled(
    Array.from(ids).map((id) => deleteAnnouncementFromFirestore(projectId, idToken, id, fetchImpl))
  );
}

function encodeAnnouncementEvent(payload: AnnouncementPayload[]): string {
  return `event: announcement\ndata: ${JSON.stringify(payload)}\n\n`;
}

function encodeMaintenanceEvent(state: MaintenanceState): string {
  return `event: maintenance\ndata: ${JSON.stringify(state)}\n\n`;
}

function sanitizeRestorablePayloads(
  items: unknown[],
  nowMs: number,
  maxActive: number
): AnnouncementPayload[] {
  const deduped = new Map<string, AnnouncementPayload>();
  for (const raw of items) {
    if (!isValidAnnouncementPayload(raw)) continue;
    const id = raw.id.trim();
    if (!ANNOUNCEMENT_ID_RE.test(id)) continue;
    const sanitizedMessage = sanitizeAnnouncementMessage(raw.message);
    if (!sanitizedMessage || sanitizedMessage.length > ANNOUNCEMENT_MAX_LENGTH) continue;
    const normalized: AnnouncementPayload = {
      id,
      message: sanitizedMessage,
      severity: raw.severity,
      dismissible: raw.dismissible,
      createdAt: raw.createdAt,
      expiresAt: raw.expiresAt,
    };
    if (isAnnouncementExpired(normalized, nowMs)) continue;
    if (!deduped.has(id)) {
      deduped.set(id, normalized);
    }
  }
  return Array.from(deduped.values())
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, maxActive);
}

export function createAnnouncementHub(options?: AnnouncementHubOptions): AnnouncementHub {
  const maxClientsPerIp = options?.maxClientsPerIp ?? MAX_SSE_CLIENTS_PER_IP;
  const maxClientsGlobal = options?.maxClientsGlobal ?? MAX_SSE_CLIENTS_GLOBAL;
  const maxActive = options?.maxActive ?? ANNOUNCEMENT_MAX_ACTIVE;
  const now = options?.now ?? Date.now;
  const dataFilePath = options?.dataFilePath?.trim() || undefined;
  const maintenanceFilePath = options?.maintenanceFilePath?.trim() || undefined;
  const defaultFetchImpl = options?.fetchImpl ?? globalThis.fetch;

  // Ordered oldest-first, capped at `maxActive`.
  let activeList: AnnouncementPayload[] = [];
  let maintenanceState: MaintenanceState = { ...DEFAULT_MAINTENANCE_STATE };
  const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const clients = new Set<ConnectedClient>();
  const ipCounts = new Map<string, number>();

  function persistToDisk(): void {
    if (!dataFilePath) return;
    try {
      const dir = path.dirname(dataFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${dataFilePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(activeList, null, 2), 'utf8');
      fs.renameSync(tmpPath, dataFilePath);
    } catch {
      // Never break live announcements if disk persistence fails
    }
  }

  function persistMaintenanceToDisk(): boolean {
    if (!maintenanceFilePath) return false;
    try {
      const dir = path.dirname(maintenanceFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${maintenanceFilePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(maintenanceState, null, 2), 'utf8');
      fs.renameSync(tmpPath, maintenanceFilePath);
      return true;
    } catch {
      return false;
    }
  }

  function clearExpiryTimer(id: string): void {
    const timer = expiryTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      expiryTimers.delete(id);
    }
  }

  function clearAllExpiryTimers(): void {
    for (const timer of expiryTimers.values()) {
      clearTimeout(timer);
    }
    expiryTimers.clear();
  }

  function removeClient(client: ConnectedClient): void {
    if (!clients.delete(client)) {
      return;
    }
    client.cleanup();
    const count = (ipCounts.get(client.ip) ?? 1) - 1;
    if (count <= 0) {
      ipCounts.delete(client.ip);
    } else {
      ipCounts.set(client.ip, count);
    }
  }

  function broadcastRaw(chunk: string): void {
    for (const client of Array.from(clients)) {
      if (client.res.writableEnded || client.res.destroyed) {
        removeClient(client);
        continue;
      }
      try {
        client.res.write(chunk);
      } catch {
        removeClient(client);
      }
    }
  }

  function snapshot(): AnnouncementPayload[] {
    return activeList.map((item) => ({ ...item }));
  }

  function broadcastActive(): void {
    broadcastRaw(encodeAnnouncementEvent(snapshot()));
  }

  function pruneExpired(nowMs: number): boolean {
    let removed = false;
    const kept: AnnouncementPayload[] = [];
    for (const item of activeList) {
      if (isAnnouncementExpired(item, nowMs)) {
        clearExpiryTimer(item.id);
        removed = true;
      } else {
        kept.push(item);
      }
    }
    if (removed) {
      activeList = kept;
      persistToDisk();
    }
    return removed;
  }

  function clearInternal(): void {
    clearAllExpiryTimers();
    activeList = [];
    persistToDisk();
    broadcastActive();
  }

  function scheduleExpiry(id: string, expiresAt: number, currentMs: number): void {
    clearExpiryTimer(id);
    const delayMs = Math.max(0, expiresAt - currentMs);
    const timer = setTimeout(() => {
      expiryTimers.delete(id);
      const currentNow = now();
      if (pruneExpired(currentNow)) {
        broadcastActive();
        return;
      }
      const stillActive = activeList.find((item) => item.id === id);
      if (stillActive && stillActive.expiresAt !== null) {
        scheduleExpiry(id, stillActive.expiresAt, currentNow);
      }
    }, Math.min(delayMs, MAX_TIMEOUT_MS));
    timer.unref?.();
    expiryTimers.set(id, timer);
  }

  function restore(items: unknown[], nowMs: number = now()): RestoreAnnouncementsResult {
    if (pruneExpired(nowMs)) {
      broadcastActive();
    }
    if (activeList.length > 0) {
      return { restored: 0, announcements: snapshot() };
    }
    const valid = sanitizeRestorablePayloads(items, nowMs, maxActive);
    if (valid.length === 0) {
      return { restored: 0, announcements: [] };
    }
    activeList = valid;
    for (const item of activeList) {
      if (item.expiresAt !== null) {
        scheduleExpiry(item.id, item.expiresAt, nowMs);
      }
    }
    persistToDisk();
    const currentSnapshot = snapshot();
    broadcastRaw(encodeAnnouncementEvent(currentSnapshot));
    return { restored: valid.length, announcements: currentSnapshot };
  }

  async function hydrateFromFirestore(
    firebaseProjectId: string,
    hydrateOptions?: { fetchImpl?: typeof fetch }
  ): Promise<HydrateFromFirestoreResult> {
    const projectId = (firebaseProjectId ?? '').trim();
    if (!projectId) {
      return { ok: false, hydrated: 0 };
    }
    const fetchFn = hydrateOptions?.fetchImpl ?? defaultFetchImpl;
    try {
      const response = await fetchFn(buildFirestoreCollectionUrl(projectId), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(FIRESTORE_SYNC_TIMEOUT_MS),
      });
      if (!response.ok) {
        return { ok: false, hydrated: 0 };
      }
      const raw = (await response.json()) as { documents?: FirestoreDocument[] };
      const parsed: AnnouncementPayload[] = [];
      for (const doc of raw.documents ?? []) {
        const item = parseFirestoreAnnouncementDoc(doc);
        if (item) parsed.push(item);
      }
      const result = restore(parsed, now());
      return { ok: true, hydrated: result.restored };
    } catch {
      return { ok: false, hydrated: 0 };
    }
  }

  // Load any persisted unexpired announcements from disk on startup
  if (dataFilePath) {
    try {
      if (fs.existsSync(dataFilePath)) {
        const rawText = fs.readFileSync(dataFilePath, 'utf8');
        const parsed: unknown = JSON.parse(rawText);
        if (Array.isArray(parsed)) {
          const initialNow = now();
          const valid = sanitizeRestorablePayloads(parsed, initialNow, maxActive);
          activeList = valid;
          for (const item of activeList) {
            if (item.expiresAt !== null) {
              scheduleExpiry(item.id, item.expiresAt, initialNow);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt/unreadable persistence file on startup
    }
  }

  // Load any persisted maintenance mode state from disk on startup
  if (maintenanceFilePath) {
    try {
      if (fs.existsSync(maintenanceFilePath)) {
        const rawText = fs.readFileSync(maintenanceFilePath, 'utf8');
        const parsed: unknown = JSON.parse(rawText);
        if (isValidMaintenanceState(parsed)) {
          maintenanceState = { ...parsed };
        }
      }
    } catch {
      // Ignore corrupt/unreadable maintenance file on startup
    }
  }

  function getMaintenance(): MaintenanceState {
    return { ...maintenanceState };
  }

  function setMaintenance(next: {
    enabled: boolean;
    message?: string;
    updatedAt?: number;
  }): { state: MaintenanceState; persistedToDisk: boolean } {
    const cleaned =
      typeof next.message === 'string' ? sanitizeMaintenanceMessage(next.message) : '';
    const updatedAt =
      typeof next.updatedAt === 'number' && Number.isFinite(next.updatedAt) && next.updatedAt >= 0
        ? next.updatedAt
        : now();
    maintenanceState = {
      enabled: Boolean(next.enabled),
      message: cleaned.length > 0 ? cleaned : DEFAULT_MAINTENANCE_MESSAGE,
      updatedAt,
    };
    const persistedToDisk = persistMaintenanceToDisk();
    broadcastRaw(encodeMaintenanceEvent(maintenanceState));
    return { state: { ...maintenanceState }, persistedToDisk };
  }

  function getActive(nowMs: number = now()): AnnouncementPayload[] {
    if (pruneExpired(nowMs)) {
      broadcastActive();
    }
    return snapshot();
  }

  function publish(draft: AnnouncementDraft, nowMs: number = now()): PublishAnnouncementResult {
    if (pruneExpired(nowMs)) {
      broadcastActive();
    }
    if (activeList.length >= maxActive) {
      return {
        ok: false,
        error: `Maximum of ${maxActive} active announcements. Remove one first.`,
      };
    }

    const expiresAt = draft.ttlMinutes === null ? null : nowMs + draft.ttlMinutes * 60_000;
    const payload: AnnouncementPayload = {
      id: crypto.randomUUID(),
      message: draft.message,
      severity: draft.severity,
      dismissible: draft.dismissible,
      createdAt: nowMs,
      expiresAt,
    };

    activeList = [...activeList, payload];
    if (expiresAt !== null) {
      scheduleExpiry(payload.id, expiresAt, nowMs);
    }

    persistToDisk();
    const currentSnapshot = snapshot();
    broadcastRaw(encodeAnnouncementEvent(currentSnapshot));
    return {
      ok: true,
      announcement: { ...payload },
      announcements: currentSnapshot,
    };
  }

  function remove(id: string): boolean {
    const index = activeList.findIndex((item) => item.id === id);
    if (index === -1) {
      return false;
    }
    clearExpiryTimer(id);
    activeList = activeList.filter((item) => item.id !== id);
    persistToDisk();
    broadcastActive();
    return true;
  }

  function addClient(ip: string, res: SseClientResponse): boolean {
    const normalizedIp = ip || 'unknown';
    if (clients.size >= maxClientsGlobal) {
      return false;
    }
    const currentIpCount = ipCounts.get(normalizedIp) ?? 0;
    if (currentIpCount >= maxClientsPerIp) {
      return false;
    }

    const onDisconnect = () => {
      removeClient(client);
    };

    const client: ConnectedClient = {
      ip: normalizedIp,
      res,
      cleanup: () => {
        res.off?.('close', onDisconnect);
        res.off?.('error', onDisconnect);
      },
    };

    clients.add(client);
    ipCounts.set(normalizedIp, currentIpCount + 1);
    res.on('close', onDisconnect);
    res.on('error', onDisconnect);

    try {
      res.write(encodeAnnouncementEvent(getActive()));
      if (maintenanceState.enabled) {
        res.write(encodeMaintenanceEvent(getMaintenance()));
      }
    } catch {
      removeClient(client);
    }

    return true;
  }

  function broadcastKeepalive(): void {
    broadcastRaw(': keepalive\n\n');
  }

  function dispose(): void {
    clearAllExpiryTimers();
    activeList = [];
    for (const client of Array.from(clients)) {
      removeClient(client);
      if (!client.res.writableEnded && !client.res.destroyed) {
        try {
          client.res.end();
        } catch {
          // Ignore shutdown stream close errors
        }
      }
    }
  }

  return {
    getActive,
    publish,
    restore,
    hydrateFromFirestore,
    getMaintenance,
    setMaintenance,
    remove,
    clear: clearInternal,
    addClient,
    broadcastKeepalive,
    getClientCount: () => clients.size,
    getClientCountForIp: (ip: string) => ipCounts.get(ip || 'unknown') ?? 0,
    dispose,
  };
}
