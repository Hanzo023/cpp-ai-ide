import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { resolveTrustedAppApiUrl } from '@/services/apiClient';
import { getFirebaseIdToken } from '@/services/authService';
import {
  detectDevicePlatform,
  getDefaultDeviceLabel,
  getSyncFirestore,
  getUserAgentSummary,
  type DeviceRecord,
} from '@/services/syncService';

// =============================================================================
// Account Security Service — Sessions, Login Alerts, Remote Revocation & Email
// =============================================================================

export interface SecurityPreferences {
  emailLoginAlerts: boolean;
  inAppLoginAlerts: boolean;
  updatedAt: number;
}

export type LoginAlertStatus = 'pending' | 'approved' | 'revoked';

export interface LoginAlertRecord {
  id: string;
  deviceId: string;
  sessionId: string;
  deviceLabel: string;
  platform: string;
  userAgentSummary: string;
  ipMasked?: string;
  createdAt: number;
  status: LoginAlertStatus;
  resolvedAt?: number;
  resolvedBy?: string;
  emailSent: boolean;
}

export interface ServerSecurityStatus {
  emailConfigured: boolean;
  emailProvider: 'smtp' | 'resend' | 'none';
  firebaseProjectConfigured: boolean;
}

export interface ServerSecurityDecision {
  uid: string;
  deviceId: string;
  sessionId: string;
  alertId: string;
  action: 'revoke' | 'approve';
  decidedAt: number;
  decidedBy: 'email_action' | 'device_action';
}

const SESSION_ID_PREFIX = 'cpp-ide:security:session:';
const ALERT_SENT_PREFIX = 'cpp-ide:security:alerted:';
const REVOKED_NOTICE_KEY = 'cpp-ide:security:revoked-notice';

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function generateRandomId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateLocalSessionId(uid: string): string {
  const storage = safeStorage();
  const key = `${SESSION_ID_PREFIX}${uid}`;
  if (storage) {
    try {
      const existing = storage.getItem(key)?.trim();
      if (existing) return existing;
      const created = generateRandomId('sess');
      storage.setItem(key, created);
      return created;
    } catch {
      // Ignore storage errors
    }
  }
  return generateRandomId('sess');
}

export function clearLocalSessionId(uid: string): void {
  const storage = safeStorage();
  if (!storage || !uid) return;
  try {
    storage.removeItem(`${SESSION_ID_PREFIX}${uid}`);
    storage.removeItem(`${ALERT_SENT_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export function getLastAlertedSessionId(uid: string): string | null {
  const storage = safeStorage();
  if (!storage || !uid) return null;
  try {
    return storage.getItem(`${ALERT_SENT_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

export function markSessionAlertedLocally(uid: string, sessionId: string): void {
  const storage = safeStorage();
  if (!storage || !uid || !sessionId) return;
  try {
    storage.setItem(`${ALERT_SENT_PREFIX}${uid}`, sessionId);
  } catch {
    // Ignore storage errors
  }
}

export function storeRevokedNotice(message: string): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(REVOKED_NOTICE_KEY, message);
  } catch {
    // Ignore
  }
}

export function consumeRevokedNotice(): string | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const val = storage.getItem(REVOKED_NOTICE_KEY);
    if (val) storage.removeItem(REVOKED_NOTICE_KEY);
    return val;
  } catch {
    return null;
  }
}

function toSafeDocId(rawId: string): string {
  const cleaned = rawId.trim().replace(/[/\\#?[\]]+/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') return generateRandomId('doc');
  return cleaned.slice(0, 128);
}

// -----------------------------------------------------------------------------
// Firestore Security Preferences & Login Alerts
// -----------------------------------------------------------------------------

export const DEFAULT_SECURITY_PREFERENCES: SecurityPreferences = {
  emailLoginAlerts: true,
  inAppLoginAlerts: true,
  updatedAt: 0,
};

export async function loadSecurityPreferences(uid: string): Promise<SecurityPreferences> {
  const db = getSyncFirestore();
  if (!db || !uid) return { ...DEFAULT_SECURITY_PREFERENCES };
  try {
    const ref = doc(db, 'users', uid, 'securitySettings', 'preferences');
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return { ...DEFAULT_SECURITY_PREFERENCES };
    }
    const data = snap.data() as Partial<SecurityPreferences>;
    return {
      emailLoginAlerts: data.emailLoginAlerts !== false,
      inAppLoginAlerts: data.inAppLoginAlerts !== false,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    };
  } catch {
    return { ...DEFAULT_SECURITY_PREFERENCES };
  }
}

export async function saveSecurityPreferences(
  uid: string,
  prefs: Pick<SecurityPreferences, 'emailLoginAlerts' | 'inAppLoginAlerts'>
): Promise<SecurityPreferences> {
  const payload: SecurityPreferences = {
    emailLoginAlerts: Boolean(prefs.emailLoginAlerts),
    inAppLoginAlerts: Boolean(prefs.inAppLoginAlerts),
    updatedAt: Date.now(),
  };
  const db = getSyncFirestore();
  if (!db || !uid) return payload;
  const ref = doc(db, 'users', uid, 'securitySettings', 'preferences');
  await setDoc(ref, payload);
  return payload;
}

export async function createFirestoreLoginAlert(
  uid: string,
  input: {
    alertId?: string;
    deviceId: string;
    sessionId: string;
    deviceLabel: string;
    platform: string;
    userAgentSummary: string;
    ipMasked?: string;
    emailSent: boolean;
  }
): Promise<LoginAlertRecord | null> {
  const db = getSyncFirestore();
  if (!db || !uid) return null;
  const id = toSafeDocId(input.alertId || generateRandomId('alert'));
  const record: LoginAlertRecord = {
    id,
    deviceId: input.deviceId.trim().slice(0, 128),
    sessionId: input.sessionId.trim().slice(0, 128),
    deviceLabel: (input.deviceLabel || getDefaultDeviceLabel()).trim().slice(0, 128),
    platform: (input.platform || detectDevicePlatform()).trim().slice(0, 64),
    userAgentSummary: (input.userAgentSummary || getUserAgentSummary()).trim().slice(0, 256),
    createdAt: Date.now(),
    status: 'pending',
    emailSent: Boolean(input.emailSent),
    ...(input.ipMasked ? { ipMasked: input.ipMasked.trim().slice(0, 64) } : {}),
  };
  await setDoc(doc(db, 'users', uid, 'loginAlerts', id), record);
  return record;
}

export function subscribeLoginAlerts(
  uid: string,
  onAlerts: (alerts: LoginAlertRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const db = getSyncFirestore();
  if (!db || !uid) return () => {};
  const q = query(
    collection(db, 'users', uid, 'loginAlerts'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: LoginAlertRecord[] = [];
      snap.forEach((docSnap) => {
        list.push(docSnap.data() as LoginAlertRecord);
      });
      onAlerts(list);
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );
}

export async function resolveLoginAlertInFirestore(
  uid: string,
  alertId: string,
  status: 'approved' | 'revoked',
  resolvedBy: string
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !alertId) return;
  const ref = doc(db, 'users', uid, 'loginAlerts', toSafeDocId(alertId));
  await setDoc(
    ref,
    {
      status,
      resolvedAt: Date.now(),
      resolvedBy: resolvedBy.trim().slice(0, 128),
    },
    { merge: true }
  );
}

export async function revokeDeviceInFirestore(
  uid: string,
  targetDeviceId: string,
  revokedBy: string
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !targetDeviceId) return;
  const ref = doc(db, 'users', uid, 'devices', toSafeDocId(targetDeviceId));
  await setDoc(
    ref,
    {
      status: 'revoked',
      trusted: false,
      revokedAt: Date.now(),
      revokedBy: revokedBy.trim().slice(0, 128),
      lastSeenAt: Date.now(),
    },
    { merge: true }
  );
}

export async function trustDeviceInFirestore(
  uid: string,
  targetDeviceId: string
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !targetDeviceId) return;
  const ref = doc(db, 'users', uid, 'devices', toSafeDocId(targetDeviceId));
  await setDoc(
    ref,
    {
      status: 'active',
      trusted: true,
      lastSeenAt: Date.now(),
    },
    { merge: true }
  );
}

export async function revokeAllOtherDevicesInFirestore(
  uid: string,
  currentDeviceId: string,
  otherDevices: DeviceRecord[]
): Promise<number> {
  let count = 0;
  for (const dev of otherDevices) {
    if (dev.id === currentDeviceId || dev.status === 'revoked') continue;
    await revokeDeviceInFirestore(uid, dev.id, `device:${currentDeviceId}`);
    void notifyServerRevokeDevice(dev.id, dev.sessionId ?? '*');
    count += 1;
  }
  return count;
}

// -----------------------------------------------------------------------------
// Backend Security Alert & SSE Revocation API Clients
// -----------------------------------------------------------------------------

export async function fetchServerSecurityStatus(
  signal?: AbortSignal
): Promise<ServerSecurityStatus> {
  try {
    const res = await fetch(resolveTrustedAppApiUrl('/api/security/status'), {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    if (!res.ok) {
      return { emailConfigured: false, emailProvider: 'none', firebaseProjectConfigured: false };
    }
    const data = (await res.json()) as Partial<ServerSecurityStatus>;
    return {
      emailConfigured: Boolean(data.emailConfigured),
      emailProvider:
        data.emailProvider === 'smtp' || data.emailProvider === 'resend'
          ? data.emailProvider
          : 'none',
      firebaseProjectConfigured: Boolean(data.firebaseProjectConfigured),
    };
  } catch {
    return { emailConfigured: false, emailProvider: 'none', firebaseProjectConfigured: false };
  }
}

export async function triggerServerLoginAlert(params: {
  deviceId: string;
  sessionId: string;
  alertId: string;
  deviceLabel: string;
  platform: string;
  userAgentSummary: string;
}): Promise<{ emailSent: boolean; ipMasked?: string; reason?: string }> {
  try {
    const token = await getFirebaseIdToken();
    if (!token) return { emailSent: false, reason: 'missing_token' };
    const res = await fetch(resolveTrustedAppApiUrl('/api/security/login-alert'), {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      return { emailSent: false, reason: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      emailSent?: boolean;
      ipMasked?: string;
      reason?: string;
    };
    return {
      emailSent: Boolean(data.emailSent),
      ipMasked: typeof data.ipMasked === 'string' ? data.ipMasked : undefined,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
    };
  } catch {
    return { emailSent: false, reason: 'network_error' };
  }
}

export async function notifyServerRevokeDevice(
  deviceId: string,
  sessionId = '*',
  alertId = ''
): Promise<void> {
  try {
    const token = await getFirebaseIdToken();
    if (!token) return;
    await fetch(resolveTrustedAppApiUrl('/api/security/revoke-device'), {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ deviceId, sessionId, alertId }),
    });
  } catch {
    // Non-fatal: Firestore revocation remains authoritative
  }
}

export async function notifyServerApproveDevice(
  deviceId: string,
  sessionId = '*',
  alertId = ''
): Promise<void> {
  try {
    const token = await getFirebaseIdToken();
    if (!token) return;
    await fetch(resolveTrustedAppApiUrl('/api/security/approve-device'), {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ deviceId, sessionId, alertId }),
    });
  } catch {
    // Non-fatal
  }
}

export async function fetchServerSessionStatus(
  deviceId: string,
  sessionId: string
): Promise<{ decision: ServerSecurityDecision | null; allDecisions: ServerSecurityDecision[] }> {
  try {
    const token = await getFirebaseIdToken();
    if (!token) return { decision: null, allDecisions: [] };
    const url = resolveTrustedAppApiUrl(
      `/api/security/session-status?deviceId=${encodeURIComponent(deviceId)}&sessionId=${encodeURIComponent(sessionId)}`
    );
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return { decision: null, allDecisions: [] };
    const data = (await res.json()) as {
      decision?: ServerSecurityDecision | null;
      allDecisions?: ServerSecurityDecision[];
    };
    return {
      decision: data.decision ?? null,
      allDecisions: Array.isArray(data.allDecisions) ? data.allDecisions : [],
    };
  } catch {
    return { decision: null, allDecisions: [] };
  }
}

/**
 * Authenticated fetch-based SSE stream (passes Bearer ID token in headers, never URL query)
 * that receives instant `revoke` / `approve` events triggered by Gmail action links.
 */
export function subscribeServerSecurityEvents(
  deviceId: string,
  sessionId: string,
  onEvent: (event: {
    type: 'connected' | 'revoke' | 'approve';
    deviceId?: string;
    sessionId?: string;
    alertId?: string;
    decidedAt?: number;
  }) => void
): () => void {
  if (typeof fetch !== 'function' || !deviceId || !sessionId) {
    return () => {};
  }

  let disposed = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveErrors = 0;

  const connect = async () => {
    if (disposed) return;
    const token = await getFirebaseIdToken();
    if (disposed || !token) return;

    controller = new AbortController();
    const url = resolveTrustedAppApiUrl(
      `/api/security/events?deviceId=${encodeURIComponent(deviceId)}&sessionId=${encodeURIComponent(sessionId)}`
    );

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${token}`,
        },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status}`);
      }
      consecutiveErrors = 0;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!disposed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          const jsonText = dataLine.slice(5).trim();
          if (!jsonText) continue;
          try {
            const parsed = JSON.parse(jsonText) as {
              type?: string;
              deviceId?: string;
              sessionId?: string;
              alertId?: string;
              decidedAt?: number;
            };
            if (
              parsed.type === 'connected' ||
              parsed.type === 'revoke' ||
              parsed.type === 'approve'
            ) {
              onEvent({
                type: parsed.type,
                deviceId: parsed.deviceId,
                sessionId: parsed.sessionId,
                alertId: parsed.alertId,
                decidedAt: parsed.decidedAt,
              });
            }
          } catch {
            // Ignore malformed keepalive or partial frames
          }
        }
      }
    } catch {
      if (disposed) return;
      consecutiveErrors += 1;
      if (consecutiveErrors <= 4) {
        const backoffMs = Math.min(30_000, 3_000 * consecutiveErrors);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void connect();
        }, backoffMs);
      }
    }
  };

  void connect();

  return () => {
    disposed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    controller?.abort();
    controller = null;
  };
}
