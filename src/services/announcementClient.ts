import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  ANNOUNCEMENT_MAX_ACTIVE,
  isAnnouncementExpired,
  isValidAnnouncementPayload,
  type AnnouncementDraft,
  type AnnouncementPayload,
} from '@shared/announcements';
import {
  DEFAULT_MAINTENANCE_STATE,
  isValidMaintenanceState,
  type MaintenanceState,
} from '@shared/maintenance';
import { resolveTrustedAppApiUrl } from './apiClient';
import { isNativeCapacitor } from './authService';
import { getSyncFirestore, toFirestoreDocId } from './syncService';

const MAX_CONSECUTIVE_SSE_ERRORS = 5;

export function isAnnouncementsRuntimeEnabled(): boolean {
  return (
    typeof __ENABLE_ANNOUNCEMENTS__ !== 'undefined' &&
    Boolean(__ENABLE_ANNOUNCEMENTS__) &&
    !isNativeCapacitor()
  );
}

async function extractErrorMessage(response: Response): Promise<string> {
  const fallback = `Request failed (HTTP ${response.status}).`;
  try {
    const text = await response.text();
    if (!text) return fallback;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      return text.slice(0, 240);
    }
  } catch {
    // Keep fallback error text
  }
  return fallback;
}

function sanitizeAnnouncementArray(value: unknown): AnnouncementPayload[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: AnnouncementPayload[] = [];
  for (const item of value) {
    if (!isValidAnnouncementPayload(item)) continue;
    if (isAnnouncementExpired(item)) continue;
    result.push(item);
    if (result.length >= ANNOUNCEMENT_MAX_ACTIVE) break;
  }
  return result;
}

export function parseAnnouncementSseData(raw: string): {
  valid: boolean;
  announcements: AnnouncementPayload[];
} {
  try {
    const parsed: unknown = JSON.parse(raw);
    const list = sanitizeAnnouncementArray(parsed);
    if (list === null) {
      return { valid: false, announcements: [] };
    }
    return { valid: true, announcements: list };
  } catch {
    return { valid: false, announcements: [] };
  }
}

function parseAnnouncementEnvelope(raw: string): {
  valid: boolean;
  announcements: AnnouncementPayload[];
} {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, announcements: [] };
    }
    const list = sanitizeAnnouncementArray((parsed as { announcements?: unknown }).announcements);
    if (list === null) {
      return { valid: false, announcements: [] };
    }
    return { valid: true, announcements: list };
  } catch {
    return { valid: false, announcements: [] };
  }
}

export async function fetchActiveAnnouncements(
  signal?: AbortSignal
): Promise<AnnouncementPayload[]> {
  if (!isAnnouncementsRuntimeEnabled()) return [];
  try {
    const response = await fetch(resolveTrustedAppApiUrl('/api/announcements/active'), {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) return [];
    const text = await response.text();
    const parsed = parseAnnouncementEnvelope(text);
    return parsed.valid ? parsed.announcements : [];
  } catch {
    return [];
  }
}

export function parseMaintenanceSseData(raw: string): {
  valid: boolean;
  maintenance: MaintenanceState | null;
} {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidMaintenanceState(parsed)) {
      return { valid: false, maintenance: null };
    }
    return { valid: true, maintenance: parsed };
  } catch {
    return { valid: false, maintenance: null };
  }
}

export async function fetchMaintenanceStatus(
  signal?: AbortSignal
): Promise<MaintenanceState | null> {
  if (!isAnnouncementsRuntimeEnabled()) return null;
  try {
    const response = await fetch(resolveTrustedAppApiUrl('/api/maintenance/status'), {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { maintenance?: unknown };
    return isValidMaintenanceState(data.maintenance) ? data.maintenance : null;
  } catch {
    return null;
  }
}

export interface MaintenanceUpdateResponse {
  maintenance: MaintenanceState;
  persisted?: {
    disk: boolean;
    cloud: boolean;
    cloudConfigured: boolean;
  };
}

export async function updateMaintenanceMode(
  idToken: string,
  payload: { enabled: boolean; message?: string }
): Promise<MaintenanceUpdateResponse> {
  if (!isAnnouncementsRuntimeEnabled()) {
    throw new Error('Maintenance controls are disabled in this build.');
  }
  const response = await fetch(resolveTrustedAppApiUrl('/api/maintenance'), {
    method: 'PUT',
    credentials: 'include',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }
  const data = (await response.json()) as {
    maintenance?: unknown;
    persisted?: { disk?: unknown; cloud?: unknown; cloudConfigured?: unknown };
  };
  if (!isValidMaintenanceState(data.maintenance)) {
    throw new Error('Server returned an invalid maintenance state.');
  }
  return {
    maintenance: data.maintenance,
    persisted: data.persisted
      ? {
          disk: data.persisted.disk === true,
          cloud: data.persisted.cloud === true,
          cloudConfigured: data.persisted.cloudConfigured === true,
        }
      : undefined,
  };
}

export { DEFAULT_MAINTENANCE_STATE };

export function subscribeAnnouncements(
  onUpdate: (announcements: AnnouncementPayload[]) => void,
  onError?: () => void,
  onMaintenance?: (maintenance: MaintenanceState) => void
): () => void {
  if (!isAnnouncementsRuntimeEnabled() || typeof EventSource === 'undefined') {
    return () => {};
  }

  let closed = false;
  let errorCount = 0;
  let source: EventSource | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (source) {
      source.removeEventListener('announcement', handleAnnouncement as EventListener);
      source.removeEventListener('maintenance', handleMaintenance as EventListener);
      source.onopen = null;
      source.onerror = null;
      source.close();
      source = null;
    }
  };

  const handleAnnouncement = (event: MessageEvent<string>) => {
    if (closed) return;
    errorCount = 0;
    const parsed = parseAnnouncementSseData(event.data);
    if (!parsed.valid) return;
    onUpdate(parsed.announcements);
  };

  const handleMaintenance = (event: MessageEvent<string>) => {
    if (closed) return;
    errorCount = 0;
    const parsed = parseMaintenanceSseData(event.data);
    if (!parsed.valid || !parsed.maintenance) return;
    onMaintenance?.(parsed.maintenance);
  };

  try {
    source = new EventSource(resolveTrustedAppApiUrl('/api/announcements/stream'));
    source.onopen = () => {
      errorCount = 0;
    };
    source.addEventListener('announcement', handleAnnouncement as EventListener);
    source.addEventListener('maintenance', handleMaintenance as EventListener);
    source.onerror = () => {
      if (closed) return;
      errorCount += 1;
      onError?.();
      if (errorCount >= MAX_CONSECUTIVE_SSE_ERRORS) {
        cleanup();
      }
    };
  } catch {
    cleanup();
    onError?.();
  }

  return cleanup;
}

export type CanAnnounceCheckResult =
  | { status: 'ok'; canAnnounce: boolean }
  | { status: 'transient_error'; canAnnounce: false };

export async function checkCanAnnounceDetailed(
  idToken: string,
  signal?: AbortSignal
): Promise<CanAnnounceCheckResult> {
  if (!isAnnouncementsRuntimeEnabled() || !idToken.trim()) {
    return { status: 'ok', canAnnounce: false };
  }
  try {
    const response = await fetch(resolveTrustedAppApiUrl('/api/announcements/capabilities'), {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal,
    });
    if (response.status >= 500 || response.status === 429) {
      return { status: 'transient_error', canAnnounce: false };
    }
    if (!response.ok) {
      return { status: 'ok', canAnnounce: false };
    }
    const data = (await response.json()) as { canAnnounce?: unknown };
    return { status: 'ok', canAnnounce: data.canAnnounce === true };
  } catch {
    if (signal?.aborted) {
      return { status: 'ok', canAnnounce: false };
    }
    return { status: 'transient_error', canAnnounce: false };
  }
}

export async function checkCanAnnounce(
  idToken: string,
  signal?: AbortSignal
): Promise<boolean> {
  const result = await checkCanAnnounceDetailed(idToken, signal);
  return result.canAnnounce;
}

export async function publishAnnouncement(
  idToken: string,
  draft: AnnouncementDraft
): Promise<{ announcement: AnnouncementPayload; announcements: AnnouncementPayload[] }> {
  if (!isAnnouncementsRuntimeEnabled()) {
    throw new Error('Announcements are disabled in this build.');
  }
  const response = await fetch(resolveTrustedAppApiUrl('/api/announcements'), {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(draft),
  });
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }
  const data = (await response.json()) as { announcement?: unknown; announcements?: unknown };
  if (!isValidAnnouncementPayload(data.announcement)) {
    throw new Error('Server returned an invalid announcement payload.');
  }
  const list = sanitizeAnnouncementArray(data.announcements) ?? [data.announcement];
  return { announcement: data.announcement, announcements: list };
}

export async function restoreAnnouncements(
  idToken: string,
  announcements: AnnouncementPayload[],
  signal?: AbortSignal
): Promise<AnnouncementPayload[]> {
  if (!isAnnouncementsRuntimeEnabled()) {
    return [];
  }
  const unexpired = announcements
    .filter((item) => isValidAnnouncementPayload(item) && !isAnnouncementExpired(item))
    .slice(0, ANNOUNCEMENT_MAX_ACTIVE);
  if (unexpired.length === 0) {
    return [];
  }
  const response = await fetch(resolveTrustedAppApiUrl('/api/announcements/restore'), {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ announcements: unexpired }),
    signal,
  });
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }
  const data = (await response.json()) as { announcements?: unknown };
  return sanitizeAnnouncementArray(data.announcements) ?? [];
}

export async function deleteAnnouncementById(
  idToken: string,
  id: string
): Promise<AnnouncementPayload[]> {
  if (!isAnnouncementsRuntimeEnabled()) {
    throw new Error('Announcements are disabled in this build.');
  }
  const response = await fetch(
    resolveTrustedAppApiUrl(`/api/announcements/${encodeURIComponent(id)}`),
    {
      method: 'DELETE',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    }
  );
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }
  const data = (await response.json()) as { announcements?: unknown };
  return sanitizeAnnouncementArray(data.announcements) ?? [];
}

export async function clearAnnouncement(idToken: string): Promise<void> {
  if (!isAnnouncementsRuntimeEnabled()) {
    throw new Error('Announcements are disabled in this build.');
  }
  const response = await fetch(resolveTrustedAppApiUrl('/api/announcements'), {
    method: 'DELETE',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }
}

// -----------------------------------------------------------------------------
// Owner Private Firestore Backup (/users/{uid}/ownerAnnouncements/{id})
// Mirrors active owner announcements using existing Firebase Auth (no service account)
// so unexpired notices self-heal automatically after a Render rebuild.
// -----------------------------------------------------------------------------

function toOwnerAnnouncementDocPayload(item: AnnouncementPayload): AnnouncementPayload {
  return {
    id: item.id,
    message: item.message,
    severity: item.severity,
    dismissible: item.dismissible,
    createdAt: item.createdAt,
    expiresAt: item.expiresAt,
  };
}

export async function saveOwnerAnnouncementToFirestore(
  uid: string,
  announcement: AnnouncementPayload
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !isValidAnnouncementPayload(announcement)) return;
  const docId = toFirestoreDocId(announcement.id);
  await setDoc(
    doc(db, 'users', uid, 'ownerAnnouncements', docId),
    toOwnerAnnouncementDocPayload(announcement)
  );
}

export async function deleteOwnerAnnouncementFromFirestore(
  uid: string,
  announcementId: string
): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid || !announcementId.trim()) return;
  const docId = toFirestoreDocId(announcementId);
  await deleteDoc(doc(db, 'users', uid, 'ownerAnnouncements', docId));
}

export async function clearOwnerAnnouncementsInFirestore(uid: string): Promise<void> {
  const db = getSyncFirestore();
  if (!db || !uid) return;
  const snap = await getDocs(collection(db, 'users', uid, 'ownerAnnouncements'));
  const docRefs: Array<ReturnType<typeof doc>> = [];
  snap.forEach((docSnap) => {
    docRefs.push(doc(db, 'users', uid, 'ownerAnnouncements', docSnap.id));
  });
  if (docRefs.length === 0) return;
  const batch = writeBatch(db);
  for (const ref of docRefs) {
    batch.delete(ref);
  }
  await batch.commit();
}

export async function loadOwnerAnnouncementsFromFirestore(
  uid: string
): Promise<AnnouncementPayload[]> {
  const db = getSyncFirestore();
  if (!db || !uid) return [];
  const snap = await getDocs(collection(db, 'users', uid, 'ownerAnnouncements'));
  const active: AnnouncementPayload[] = [];
  const expiredDocIds: string[] = [];

  snap.forEach((docSnap) => {
    const data = docSnap.data();
    if (!isValidAnnouncementPayload(data)) return;
    if (isAnnouncementExpired(data)) {
      expiredDocIds.push(docSnap.id);
      return;
    }
    active.push(data);
  });

  if (expiredDocIds.length > 0) {
    // Best-effort prune of expired backup documents.
    void (async () => {
      try {
        const batch = writeBatch(db);
        for (const id of expiredDocIds) {
          batch.delete(doc(db, 'users', uid, 'ownerAnnouncements', id));
        }
        await batch.commit();
      } catch {
        // Non-fatal cleanup failure
      }
    })();
  }

  return active
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-ANNOUNCEMENT_MAX_ACTIVE);
}
