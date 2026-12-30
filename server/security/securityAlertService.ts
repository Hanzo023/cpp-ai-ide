import crypto from 'node:crypto';
import type { SseClientResponse } from '../announcements/announcementService';

// =============================================================================
// Device Security Alert Tokens, Session Revocation Registry & Real-Time SSE Hub
// =============================================================================

export type SecurityActionType = 'revoke' | 'approve';

export interface SecurityActionPayload {
  v: 1;
  uid: string;
  deviceId: string;
  sessionId: string;
  alertId: string;
  deviceLabel: string;
  platform: string;
  action: SecurityActionType;
  nonce: string;
  iat: number;
  exp: number;
}

export interface SessionDecision {
  uid: string;
  deviceId: string;
  sessionId: string;
  alertId: string;
  action: SecurityActionType;
  decidedAt: number;
  decidedBy: 'email_action' | 'device_action';
}

export interface SecuritySseEvent {
  type: 'connected' | 'revoke' | 'approve';
  deviceId?: string;
  sessionId?: string;
  alertId?: string;
  decidedAt?: number;
}

const ACTION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DECISION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const ALERT_DEDUPE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ENTRIES_PER_UID = 100;
export const EMAIL_QUOTA_HOURLY_MAX = 3;
export const EMAIL_QUOTA_DAILY_MAX = 10;
export const MAX_SECURITY_SSE_CLIENTS_PER_UID = 12;
export const MAX_SECURITY_SSE_CLIENTS_GLOBAL = 500;

export function sanitizeSecurityHeaderField(
  raw: unknown,
  maxLen: number,
  fallback: string
): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function deriveActionSigningKey(secret: string): Buffer {
  const salt = Buffer.from('cpp-ai-studio-security-action-v1', 'utf8');
  const info = Buffer.from('device-login-alert-hmac', 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'utf8'), salt, info, 32));
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeBase64Url(segment: string): string | null {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (normalized.length % 4)) % 4;
  if (pad === 3) return null;
  try {
    return Buffer.from(normalized + '='.repeat(pad), 'base64').toString('utf8');
  } catch {
    return null;
  }
}

export function maskClientIp(rawIp: string | undefined): string | undefined {
  const trimmed = (rawIp ?? '').trim();
  if (!trimmed) return undefined;
  const clean = trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.x`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]}:${parts[1]}::x`;
    }
  }
  return undefined;
}

export function createSecurityActionToken(
  input: {
    uid: string;
    deviceId: string;
    sessionId: string;
    alertId: string;
    deviceLabel: string;
    platform: string;
    action: SecurityActionType;
  },
  secret: string,
  nowMs = Date.now(),
  ttlMs = ACTION_TOKEN_TTL_MS
): string {
  const payload: SecurityActionPayload = {
    v: 1,
    uid: sanitizeSecurityHeaderField(input.uid, 128, ''),
    deviceId: sanitizeSecurityHeaderField(input.deviceId, 128, ''),
    sessionId: sanitizeSecurityHeaderField(input.sessionId, 128, ''),
    alertId: sanitizeSecurityHeaderField(input.alertId, 128, ''),
    deviceLabel: sanitizeSecurityHeaderField(input.deviceLabel, 128, 'Device'),
    platform: sanitizeSecurityHeaderField(input.platform, 64, 'Web'),
    action: input.action,
    nonce: crypto.randomBytes(16).toString('hex'),
    iat: nowMs,
    exp: nowMs + ttlMs,
  };
  const encoded = encodeBase64Url(JSON.stringify(payload));
  const signingInput = `v1.${encoded}`;
  const sig = crypto
    .createHmac('sha256', deriveActionSigningKey(secret))
    .update(signingInput, 'utf8')
    .digest('hex');
  return `${signingInput}.${sig}`;
}

export type VerifyActionTokenResult =
  | { ok: true; payload: SecurityActionPayload }
  | { ok: false; reason: 'malformed' | 'invalid_signature' | 'expired' };

export function verifySecurityActionToken(
  token: string | undefined,
  secret: string,
  nowMs = Date.now()
): VerifyActionTokenResult {
  if (!token || typeof token !== 'string' || !secret || token.length > 4096) {
    return { ok: false, reason: 'malformed' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'malformed' };
  }
  const [version, encoded, providedSig] = parts;
  if (version !== 'v1' || !/^[0-9a-f]{64}$/i.test(providedSig)) {
    return { ok: false, reason: 'malformed' };
  }

  const signingInput = `${version}.${encoded}`;
  const expectedBuf = crypto
    .createHmac('sha256', deriveActionSigningKey(secret))
    .update(signingInput, 'utf8')
    .digest();
  const providedBuf = Buffer.from(providedSig, 'hex');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, reason: 'invalid_signature' };
  }

  const decoded = decodeBase64Url(encoded);
  if (!decoded) {
    return { ok: false, reason: 'malformed' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'malformed' };
  }

  const p = parsed as Partial<SecurityActionPayload>;
  if (
    p.v !== 1 ||
    typeof p.uid !== 'string' ||
    !p.uid ||
    typeof p.deviceId !== 'string' ||
    !p.deviceId ||
    typeof p.sessionId !== 'string' ||
    !p.sessionId ||
    typeof p.alertId !== 'string' ||
    !p.alertId ||
    typeof p.deviceLabel !== 'string' ||
    typeof p.platform !== 'string' ||
    (p.action !== 'revoke' && p.action !== 'approve') ||
    typeof p.nonce !== 'string' ||
    !p.nonce ||
    typeof p.iat !== 'number' ||
    typeof p.exp !== 'number'
  ) {
    return { ok: false, reason: 'malformed' };
  }

  if (p.exp <= nowMs || p.iat > nowMs + 60_000) {
    return { ok: false, reason: 'expired' };
  }

  return { ok: true, payload: p as SecurityActionPayload };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderActionConfirmHtml(params: {
  token: string;
  payload: SecurityActionPayload;
  appUrl: string;
}): string {
  const isRevoke = params.payload.action === 'revoke';
  const title = isRevoke ? 'Confirm Device Sign-Out' : 'Confirm Trusted Device';
  const heading = isRevoke
    ? `Log out ${params.payload.deviceLabel}?`
    : `Keep ${params.payload.deviceLabel} signed in?`;
  const copy = isRevoke
    ? 'This will immediately terminate the active session on that device and require signing in again.'
    : 'This will mark the device as trusted so you will not receive repeat alerts for this session.';
  const buttonText = isRevoke ? 'Yes, Log This Device Out' : 'Yes, Keep Signed In';
  const buttonBg = isRevoke ? '#dc2626' : '#0284c7';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — C++ AI Studio</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <main style="width:100%;max-width:440px;background:#111113;border:1px solid #27272a;border-radius:12px;padding:24px;box-sizing:border-box;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#38bdf8;font-family:monospace;">C++ AI STUDIO · SECURITY ACTION</div>
    <h1 style="margin:10px 0 8px;font-size:20px;line-height:1.3;">${escapeHtml(heading)}</h1>
    <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#a1a1aa;">${escapeHtml(copy)}</p>
    <div style="margin:0 0 20px;padding:12px 14px;background:#09090b;border:1px solid #27272a;border-radius:8px;font-size:13px;">
      <div style="font-weight:600;color:#f4f4f5;">${escapeHtml(params.payload.deviceLabel)}</div>
      <div style="margin-top:4px;font-size:12px;color:#a1a1aa;">Platform: ${escapeHtml(params.payload.platform)}</div>
    </div>
    <form method="POST" action="/api/security/action" style="margin:0;">
      <input type="hidden" name="token" value="${escapeHtml(params.token)}" />
      <button type="submit" style="width:100%;padding:12px 16px;border:0;border-radius:8px;background:${buttonBg};color:#ffffff;font-size:14px;font-weight:600;cursor:pointer;">${escapeHtml(buttonText)}</button>
    </form>
    <div style="margin-top:14px;text-align:center;">
      <a href="${escapeHtml(params.appUrl)}" style="font-size:12px;color:#a1a1aa;text-decoration:underline;">Return to C++ AI Studio</a>
    </div>
  </main>
</body>
</html>`;
}

export function renderActionResultHtml(params: {
  ok: boolean;
  title: string;
  message: string;
  appUrl: string;
}): string {
  const accent = params.ok ? '#22c55e' : '#ef4444';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(params.title)} — C++ AI Studio</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <main style="width:100%;max-width:440px;background:#111113;border:1px solid #27272a;border-radius:12px;padding:24px;box-sizing:border-box;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${accent};font-family:monospace;">C++ AI STUDIO · ACCOUNT SECURITY</div>
    <h1 style="margin:10px 0 8px;font-size:20px;line-height:1.3;">${escapeHtml(params.title)}</h1>
    <p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#a1a1aa;">${escapeHtml(params.message)}</p>
    <a href="${escapeHtml(params.appUrl)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#27272a;border:1px solid #3f3f46;color:#f4f4f5;text-decoration:none;font-size:13px;font-weight:600;">Open C++ AI Studio</a>
  </main>
</body>
</html>`;
}

interface SecuritySseClient {
  uid: string;
  deviceId: string;
  sessionId: string;
  res: SseClientResponse;
  cleanup: () => void;
}

export interface SecurityAlertRegistry {
  hasSentAlertForSession: (uid: string, deviceId: string, sessionId: string, nowMs?: number) => boolean;
  markAlertSentForSession: (uid: string, deviceId: string, sessionId: string, nowMs?: number) => void;
  checkEmailQuota: (
    uid: string,
    email: string,
    nowMs?: number
  ) => { allowed: boolean; retryAfterSeconds?: number };
  recordEmailSent: (uid: string, email: string, nowMs?: number) => void;
  isNonceConsumed: (nonce: string, nowMs?: number) => boolean;
  consumeNonce: (nonce: string, expiresAtMs: number, uid?: string) => void;
  recordDecision: (decision: SessionDecision) => boolean;
  isRevoked: (uid: string, deviceId: string, sessionId: string, nowMs?: number) => boolean;
  getDecision: (uid: string, deviceId: string, sessionId: string, nowMs?: number) => SessionDecision | null;
  listDecisionsForUid: (uid: string, nowMs?: number) => SessionDecision[];
  canAddSseClient: (uid: string) => boolean;
  addSseClient: (params: {
    uid: string;
    deviceId: string;
    sessionId: string;
    res: SseClientResponse;
  }) => boolean;
  broadcastKeepalive: () => void;
  dispose: () => void;
}

function encodeSecuritySse(event: SecuritySseEvent): string {
  return `event: security\ndata: ${JSON.stringify(event)}\n\n`;
}

export function createSecurityAlertRegistry(): SecurityAlertRegistry {
  const sentAlertsByUid = new Map<string, Map<string, number>>();
  const consumedNoncesByUid = new Map<string, Map<string, number>>();
  const nonceOwnerMap = new Map<string, string>();
  const decisionsByUid = new Map<string, Map<string, SessionDecision>>();
  const emailTimestampsByUid = new Map<string, number[]>();
  const emailTimestampsByRecipient = new Map<string, number[]>();
  const clients = new Set<SecuritySseClient>();
  const uidClientCounts = new Map<string, number>();

  function getOrCreateUidMap<V>(outer: Map<string, Map<string, V>>, uid: string): Map<string, V> {
    let inner = outer.get(uid);
    if (!inner) {
      inner = new Map<string, V>();
      outer.set(uid, inner);
    }
    return inner;
  }

  function pruneUidMap<V>(
    map: Map<string, V>,
    isExpired: (v: V) => boolean,
    onDelete?: (key: string) => void
  ): void {
    for (const [k, v] of map.entries()) {
      if (isExpired(v)) {
        map.delete(k);
        onDelete?.(k);
      }
    }
    while (map.size >= MAX_ENTRIES_PER_UID) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
      onDelete?.(oldest);
    }
  }

  function sessionKey(uid: string, deviceId: string, sessionId: string): string {
    return JSON.stringify([uid, deviceId, sessionId]);
  }

  function evaluateBucketQuota(
    timestamps: number[] | undefined,
    nowMs: number
  ): { allowed: boolean; retryAfterSeconds?: number; pruned: number[] } {
    const pruned = (timestamps ?? []).filter((ts) => nowMs - ts < DAY_MS);
    const inLastHour = pruned.filter((ts) => nowMs - ts < HOUR_MS);
    if (inLastHour.length >= EMAIL_QUOTA_HOURLY_MAX) {
      const oldestInHour = inLastHour[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestInHour + HOUR_MS - nowMs) / 1000));
      return { allowed: false, retryAfterSeconds, pruned };
    }
    if (pruned.length >= EMAIL_QUOTA_DAILY_MAX) {
      const oldestInDay = pruned[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestInDay + DAY_MS - nowMs) / 1000));
      return { allowed: false, retryAfterSeconds, pruned };
    }
    return { allowed: true, pruned };
  }

  function getActiveDecisionForKey(
    uid: string,
    deviceId: string,
    sessionId: string,
    nowMs: number
  ): SessionDecision | null {
    const uidMap = decisionsByUid.get(uid);
    if (!uidMap) return null;
    const key = sessionKey(uid, deviceId, sessionId);
    const found = uidMap.get(key);
    if (!found) return null;
    if (found.decidedAt + DECISION_RETENTION_MS <= nowMs) {
      uidMap.delete(key);
      if (uidMap.size === 0) decisionsByUid.delete(uid);
      return null;
    }
    return found;
  }

  function removeClient(client: SecuritySseClient): void {
    if (!clients.delete(client)) return;
    client.cleanup();
    const nextCount = (uidClientCounts.get(client.uid) ?? 1) - 1;
    if (nextCount <= 0) {
      uidClientCounts.delete(client.uid);
    } else {
      uidClientCounts.set(client.uid, nextCount);
    }
  }

  function broadcastToUid(uid: string, event: SecuritySseEvent): void {
    const chunk = encodeSecuritySse(event);
    for (const client of Array.from(clients)) {
      if (client.uid !== uid) continue;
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

  return {
    hasSentAlertForSession(uid, deviceId, sessionId, nowMs = Date.now()) {
      const uidMap = sentAlertsByUid.get(uid);
      if (!uidMap) return false;
      const key = sessionKey(uid, deviceId, sessionId);
      const expiresAt = uidMap.get(key);
      if (!expiresAt) return false;
      if (expiresAt <= nowMs) {
        uidMap.delete(key);
        if (uidMap.size === 0) sentAlertsByUid.delete(uid);
        return false;
      }
      return true;
    },

    markAlertSentForSession(uid, deviceId, sessionId, nowMs = Date.now()) {
      const uidMap = getOrCreateUidMap(sentAlertsByUid, uid);
      pruneUidMap(uidMap, (exp) => exp <= nowMs);
      uidMap.set(sessionKey(uid, deviceId, sessionId), nowMs + ALERT_DEDUPE_TTL_MS);
    },

    checkEmailQuota(uid, email, nowMs = Date.now()) {
      const normEmail = email.trim().toLowerCase();
      const uidEval = evaluateBucketQuota(emailTimestampsByUid.get(uid), nowMs);
      if (uidEval.pruned.length === 0) {
        emailTimestampsByUid.delete(uid);
      } else {
        emailTimestampsByUid.set(uid, uidEval.pruned);
      }

      const emailEval = evaluateBucketQuota(emailTimestampsByRecipient.get(normEmail), nowMs);
      if (emailEval.pruned.length === 0) {
        emailTimestampsByRecipient.delete(normEmail);
      } else {
        emailTimestampsByRecipient.set(normEmail, emailEval.pruned);
      }

      if (!uidEval.allowed || !emailEval.allowed) {
        const retryAfterSeconds = Math.max(
          uidEval.retryAfterSeconds ?? 0,
          emailEval.retryAfterSeconds ?? 0,
          1
        );
        return { allowed: false, retryAfterSeconds };
      }
      return { allowed: true };
    },

    recordEmailSent(uid, email, nowMs = Date.now()) {
      const normEmail = email.trim().toLowerCase();
      const uidList = (emailTimestampsByUid.get(uid) ?? []).filter((ts) => nowMs - ts < DAY_MS);
      uidList.push(nowMs);
      emailTimestampsByUid.set(uid, uidList);

      const emailList = (emailTimestampsByRecipient.get(normEmail) ?? []).filter(
        (ts) => nowMs - ts < DAY_MS
      );
      emailList.push(nowMs);
      emailTimestampsByRecipient.set(normEmail, emailList);
    },

    isNonceConsumed(nonce, nowMs = Date.now()) {
      const ownerUid = nonceOwnerMap.get(nonce);
      if (!ownerUid) return false;
      const uidMap = consumedNoncesByUid.get(ownerUid);
      const exp = uidMap?.get(nonce);
      if (!exp) {
        nonceOwnerMap.delete(nonce);
        return false;
      }
      if (exp <= nowMs) {
        uidMap?.delete(nonce);
        nonceOwnerMap.delete(nonce);
        if (uidMap && uidMap.size === 0) consumedNoncesByUid.delete(ownerUid);
        return false;
      }
      return true;
    },

    consumeNonce(nonce, expiresAtMs, uid = '__default__') {
      const nowMs = Date.now();
      const uidMap = getOrCreateUidMap(consumedNoncesByUid, uid);
      pruneUidMap(
        uidMap,
        (exp) => exp <= nowMs,
        (evictedNonce) => {
          if (nonceOwnerMap.get(evictedNonce) === uid) {
            nonceOwnerMap.delete(evictedNonce);
          }
        }
      );
      uidMap.set(nonce, Math.max(expiresAtMs, nowMs + 60_000));
      nonceOwnerMap.set(nonce, uid);
    },

    isRevoked(uid, deviceId, sessionId, nowMs = Date.now()) {
      const exact = getActiveDecisionForKey(uid, deviceId, sessionId, nowMs);
      if (exact?.action === 'revoke') return true;
      const wildcard = getActiveDecisionForKey(uid, deviceId, '*', nowMs);
      if (wildcard?.action === 'revoke') return true;
      if (sessionId === '*') {
        const uidMap = decisionsByUid.get(uid);
        if (uidMap) {
          for (const item of uidMap.values()) {
            if (
              item.deviceId === deviceId &&
              item.action === 'revoke' &&
              item.decidedAt + DECISION_RETENTION_MS > nowMs
            ) {
              return true;
            }
          }
        }
      }
      return false;
    },

    recordDecision(decision) {
      const nowMs = Date.now();
      // Never allow an 'approve' decision to override an active 'revoke' decision.
      if (decision.action === 'approve') {
        const exact = getActiveDecisionForKey(decision.uid, decision.deviceId, decision.sessionId, nowMs);
        const wildcard = getActiveDecisionForKey(decision.uid, decision.deviceId, '*', nowMs);
        if (exact?.action === 'revoke' || wildcard?.action === 'revoke') {
          return false;
        }
        if (decision.sessionId === '*') {
          const uidMap = decisionsByUid.get(decision.uid);
          if (uidMap) {
            for (const item of uidMap.values()) {
              if (
                item.deviceId === decision.deviceId &&
                item.action === 'revoke' &&
                item.decidedAt + DECISION_RETENTION_MS > nowMs
              ) {
                return false;
              }
            }
          }
        }
      }

      const uidMap = getOrCreateUidMap(decisionsByUid, decision.uid);
      pruneUidMap(uidMap, (d) => d.decidedAt + DECISION_RETENTION_MS <= nowMs);
      uidMap.set(sessionKey(decision.uid, decision.deviceId, decision.sessionId), decision);
      broadcastToUid(decision.uid, {
        type: decision.action,
        deviceId: decision.deviceId,
        sessionId: decision.sessionId,
        alertId: decision.alertId,
        decidedAt: decision.decidedAt,
      });
      return true;
    },

    getDecision(uid, deviceId, sessionId, nowMs = Date.now()) {
      return getActiveDecisionForKey(uid, deviceId, sessionId, nowMs);
    },

    listDecisionsForUid(uid, nowMs = Date.now()) {
      const uidMap = decisionsByUid.get(uid);
      if (!uidMap) return [];
      const result: SessionDecision[] = [];
      for (const [key, item] of uidMap.entries()) {
        if (item.decidedAt + DECISION_RETENTION_MS <= nowMs) {
          uidMap.delete(key);
          continue;
        }
        result.push(item);
      }
      if (uidMap.size === 0) {
        decisionsByUid.delete(uid);
      }
      return result;
    },

    canAddSseClient(uid) {
      if (clients.size >= MAX_SECURITY_SSE_CLIENTS_GLOBAL) return false;
      const uidCount = uidClientCounts.get(uid) ?? 0;
      return uidCount < MAX_SECURITY_SSE_CLIENTS_PER_UID;
    },

    addSseClient({ uid, deviceId, sessionId, res }) {
      if (clients.size >= MAX_SECURITY_SSE_CLIENTS_GLOBAL) return false;
      const uidCount = uidClientCounts.get(uid) ?? 0;
      if (uidCount >= MAX_SECURITY_SSE_CLIENTS_PER_UID) return false;

      const onDisconnect = () => removeClient(client);
      const client: SecuritySseClient = {
        uid,
        deviceId,
        sessionId,
        res,
        cleanup: () => {
          res.off?.('close', onDisconnect);
          res.off?.('error', onDisconnect);
        },
      };
      clients.add(client);
      uidClientCounts.set(uid, uidCount + 1);
      res.on('close', onDisconnect);
      res.on('error', onDisconnect);

      try {
        res.write(encodeSecuritySse({ type: 'connected', deviceId, sessionId }));
        // Immediately notify if this session or device (wildcard '*') was already revoked before SSE connected.
        const nowMs = Date.now();
        const exact = getActiveDecisionForKey(uid, deviceId, sessionId, nowMs);
        const wildcard = getActiveDecisionForKey(uid, deviceId, '*', nowMs);
        const existing =
          exact?.action === 'revoke'
            ? exact
            : wildcard?.action === 'revoke'
              ? wildcard
              : (exact ?? wildcard);
        if (existing) {
          res.write(
            encodeSecuritySse({
              type: existing.action,
              deviceId: existing.deviceId,
              sessionId: existing.sessionId,
              alertId: existing.alertId,
              decidedAt: existing.decidedAt,
            })
          );
        }
      } catch {
        removeClient(client);
      }
      return true;
    },

    broadcastKeepalive() {
      for (const client of Array.from(clients)) {
        if (client.res.writableEnded || client.res.destroyed) {
          removeClient(client);
          continue;
        }
        try {
          client.res.write(': keepalive\n\n');
        } catch {
          removeClient(client);
        }
      }
    },

    dispose() {
      for (const client of Array.from(clients)) {
        removeClient(client);
        if (!client.res.writableEnded && !client.res.destroyed) {
          try {
            client.res.end();
          } catch {
            // Ignore shutdown errors
          }
        }
      }
      sentAlertsByUid.clear();
      consumedNoncesByUid.clear();
      nonceOwnerMap.clear();
      decisionsByUid.clear();
      emailTimestampsByUid.clear();
      emailTimestampsByRecipient.clear();
    },
  };
}
