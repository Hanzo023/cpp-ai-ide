import crypto from 'node:crypto';
import type { AnnouncementDraft, AnnouncementPayload } from '../../shared/announcements';
import { isAnnouncementExpired } from '../../shared/announcements';

// =============================================================================
// Render-Only Live Announcements — Token Verification & SSE Hub
// =============================================================================
// Uses only Node built-in `node:crypto` and global `fetch` (zero new npm deps).
// Never logs or returns tokens, emails, UIDs, or certificate internals.

export const GOOGLE_FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const MAX_ID_TOKEN_LENGTH = 8192;
const MIN_CERT_CACHE_TTL_MS = 60_000;
const MAX_CERT_CACHE_TTL_MS = 21_600_000;
const DEFAULT_CERT_CACHE_TTL_MS = 3_600_000;
const CERT_FORCE_REFRESH_COOLDOWN_MS = 30_000;
const CLOCK_SKEW_SECONDS = 30;
const MAX_TIMEOUT_MS = 2_147_483_647;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const KID_RE = /^[A-Za-z0-9._-]{1,128}$/;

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

export interface FirebaseTokenVerifier {
  verify: (token: string, firebaseProjectId: string) => Promise<TokenVerificationResult>;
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
        return cachedCerts?.[kid] ?? null;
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
    firebaseProjectId: string
  ): Promise<TokenVerificationResult> {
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
    if (firebaseClaim?.sign_in_provider !== 'google.com') {
      return { ok: false, reason: 'invalid_provider' };
    }

    if (payload.email_verified !== true) {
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

export interface AnnouncementHubOptions {
  maxClientsPerIp?: number;
  maxClientsGlobal?: number;
  now?: () => number;
}

export interface AnnouncementHub {
  getActive: (nowMs?: number) => AnnouncementPayload | null;
  publish: (draft: AnnouncementDraft, nowMs?: number) => AnnouncementPayload;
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

function encodeAnnouncementEvent(payload: AnnouncementPayload | null): string {
  return `event: announcement\ndata: ${JSON.stringify(payload)}\n\n`;
}

export function createAnnouncementHub(options?: AnnouncementHubOptions): AnnouncementHub {
  const maxClientsPerIp = options?.maxClientsPerIp ?? MAX_SSE_CLIENTS_PER_IP;
  const maxClientsGlobal = options?.maxClientsGlobal ?? MAX_SSE_CLIENTS_GLOBAL;
  const now = options?.now ?? Date.now;

  let active: AnnouncementPayload | null = null;
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;

  const clients = new Set<ConnectedClient>();
  const ipCounts = new Map<string, number>();

  function clearExpiryTimer(): void {
    if (expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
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

  function clearInternal(): void {
    clearExpiryTimer();
    active = null;
    broadcastRaw(encodeAnnouncementEvent(null));
  }

  function scheduleExpiry(expiresAt: number, currentMs: number): void {
    clearExpiryTimer();
    const delayMs = Math.max(0, expiresAt - currentMs);
    expiryTimer = setTimeout(() => {
      expiryTimer = null;
      if (active && isAnnouncementExpired(active, now())) {
        clearInternal();
      } else if (active && active.expiresAt !== null) {
        scheduleExpiry(active.expiresAt, now());
      }
    }, Math.min(delayMs, MAX_TIMEOUT_MS));
    expiryTimer.unref?.();
  }

  function getActive(nowMs: number = now()): AnnouncementPayload | null {
    if (!active) {
      return null;
    }
    if (isAnnouncementExpired(active, nowMs)) {
      clearInternal();
      return null;
    }
    return { ...active };
  }

  function publish(draft: AnnouncementDraft, nowMs: number = now()): AnnouncementPayload {
    const expiresAt = draft.ttlMinutes === null ? null : nowMs + draft.ttlMinutes * 60_000;
    const payload: AnnouncementPayload = {
      id: crypto.randomUUID(),
      message: draft.message,
      severity: draft.severity,
      dismissible: draft.dismissible,
      createdAt: nowMs,
      expiresAt,
    };

    active = payload;
    if (expiresAt !== null) {
      scheduleExpiry(expiresAt, nowMs);
    } else {
      clearExpiryTimer();
    }

    broadcastRaw(encodeAnnouncementEvent(payload));
    return { ...payload };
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
    } catch {
      removeClient(client);
    }

    return true;
  }

  function broadcastKeepalive(): void {
    broadcastRaw(': keepalive\n\n');
  }

  function dispose(): void {
    clearExpiryTimer();
    active = null;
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
    clear: clearInternal,
    addClient,
    broadcastKeepalive,
    getClientCount: () => clients.size,
    getClientCountForIp: (ip: string) => ipCounts.get(ip || 'unknown') ?? 0,
    dispose,
  };
}
