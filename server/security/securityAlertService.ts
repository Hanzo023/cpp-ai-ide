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
const MAX_MAP_ENTRIES = 5_000;
const MAX_SSE_CLIENTS_PER_UID = 12;
const MAX_SSE_CLIENTS_GLOBAL = 500;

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
    uid: input.uid.trim().slice(0, 128),
    deviceId: input.deviceId.trim().slice(0, 128),
    sessionId: input.sessionId.trim().slice(0, 128),
    alertId: input.alertId.trim().slice(0, 128),
    deviceLabel: input.deviceLabel.trim().slice(0, 128) || 'Device',
    platform: input.platform.trim().slice(0, 64) || 'Web',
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
  isNonceConsumed: (nonce: string, nowMs?: number) => boolean;
  consumeNonce: (nonce: string, expiresAtMs: number) => void;
  recordDecision: (decision: SessionDecision) => void;
  getDecision: (uid: string, deviceId: string, sessionId: string, nowMs?: number) => SessionDecision | null;
  listDecisionsForUid: (uid: string, nowMs?: number) => SessionDecision[];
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
  const sentAlerts = new Map<string, number>();
  const consumedNonces = new Map<string, number>();
  const decisions = new Map<string, SessionDecision>();
  const clients = new Set<SecuritySseClient>();
  const uidClientCounts = new Map<string, number>();

  function pruneMap<V>(map: Map<string, V>, isExpired: (v: V) => boolean): void {
    for (const [k, v] of map.entries()) {
      if (isExpired(v)) map.delete(k);
    }
    while (map.size >= MAX_MAP_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  function sessionKey(uid: string, deviceId: string, sessionId: string): string {
    return `${uid}:${deviceId}:${sessionId}`;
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
      const key = sessionKey(uid, deviceId, sessionId);
      const expiresAt = sentAlerts.get(key);
      if (!expiresAt) return false;
      if (expiresAt <= nowMs) {
        sentAlerts.delete(key);
        return false;
      }
      return true;
    },

    markAlertSentForSession(uid, deviceId, sessionId, nowMs = Date.now()) {
      pruneMap(sentAlerts, (exp) => exp <= nowMs);
      sentAlerts.set(sessionKey(uid, deviceId, sessionId), nowMs + ALERT_DEDUPE_TTL_MS);
    },

    isNonceConsumed(nonce, nowMs = Date.now()) {
      const exp = consumedNonces.get(nonce);
      if (!exp) return false;
      if (exp <= nowMs) {
        consumedNonces.delete(nonce);
        return false;
      }
      return true;
    },

    consumeNonce(nonce, expiresAtMs) {
      const nowMs = Date.now();
      pruneMap(consumedNonces, (exp) => exp <= nowMs);
      consumedNonces.set(nonce, Math.max(expiresAtMs, nowMs + 60_000));
    },

    recordDecision(decision) {
      const nowMs = Date.now();
      pruneMap(decisions, (d) => d.decidedAt + DECISION_RETENTION_MS <= nowMs);
      decisions.set(sessionKey(decision.uid, decision.deviceId, decision.sessionId), decision);
      broadcastToUid(decision.uid, {
        type: decision.action,
        deviceId: decision.deviceId,
        sessionId: decision.sessionId,
        alertId: decision.alertId,
        decidedAt: decision.decidedAt,
      });
    },

    getDecision(uid, deviceId, sessionId, nowMs = Date.now()) {
      const key = sessionKey(uid, deviceId, sessionId);
      const found = decisions.get(key);
      if (!found) return null;
      if (found.decidedAt + DECISION_RETENTION_MS <= nowMs) {
        decisions.delete(key);
        return null;
      }
      return found;
    },

    listDecisionsForUid(uid, nowMs = Date.now()) {
      const result: SessionDecision[] = [];
      for (const [key, item] of decisions.entries()) {
        if (item.decidedAt + DECISION_RETENTION_MS <= nowMs) {
          decisions.delete(key);
          continue;
        }
        if (item.uid === uid) {
          result.push(item);
        }
      }
      return result;
    },

    addSseClient({ uid, deviceId, sessionId, res }) {
      if (clients.size >= MAX_SSE_CLIENTS_GLOBAL) return false;
      const uidCount = uidClientCounts.get(uid) ?? 0;
      if (uidCount >= MAX_SSE_CLIENTS_PER_UID) return false;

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
        // Immediately notify if this session was already revoked before SSE connected.
        const existing = decisions.get(sessionKey(uid, deviceId, sessionId));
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
      sentAlerts.clear();
      consumedNonces.clear();
      decisions.clear();
    },
  };
}
