import {
  isAnnouncementExpired,
  isValidAnnouncementPayload,
  type AnnouncementDraft,
  type AnnouncementPayload,
} from '@shared/announcements';
import { resolveApiUrl } from './apiClient';
import { isNativeCapacitor } from './authService';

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

export function parseAnnouncementSseData(raw: string): {
  valid: boolean;
  announcement: AnnouncementPayload | null;
} {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) {
      return { valid: true, announcement: null };
    }
    if (!isValidAnnouncementPayload(parsed)) {
      return { valid: false, announcement: null };
    }
    if (isAnnouncementExpired(parsed)) {
      return { valid: true, announcement: null };
    }
    return { valid: true, announcement: parsed };
  } catch {
    return { valid: false, announcement: null };
  }
}

function parseAnnouncementEnvelope(raw: string): {
  valid: boolean;
  announcement: AnnouncementPayload | null;
} {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, announcement: null };
    }
    const value = (parsed as { announcement?: unknown }).announcement;
    if (value === null || value === undefined) {
      return { valid: true, announcement: null };
    }
    if (!isValidAnnouncementPayload(value)) {
      return { valid: false, announcement: null };
    }
    if (isAnnouncementExpired(value)) {
      return { valid: true, announcement: null };
    }
    return { valid: true, announcement: value };
  } catch {
    return { valid: false, announcement: null };
  }
}

export async function fetchActiveAnnouncement(
  signal?: AbortSignal
): Promise<AnnouncementPayload | null> {
  if (!isAnnouncementsRuntimeEnabled()) return null;
  try {
    const response = await fetch(resolveApiUrl('/api/announcements/active'), {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) return null;
    const text = await response.text();
    const parsed = parseAnnouncementEnvelope(text);
    return parsed.valid ? parsed.announcement : null;
  } catch {
    return null;
  }
}

export function subscribeAnnouncements(
  onUpdate: (announcement: AnnouncementPayload | null) => void,
  onError?: () => void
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
    onUpdate(parsed.announcement);
  };

  try {
    source = new EventSource(resolveApiUrl('/api/announcements/stream'));
    source.onopen = () => {
      errorCount = 0;
    };
    source.addEventListener('announcement', handleAnnouncement as EventListener);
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

export async function checkCanAnnounce(
  idToken: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (!isAnnouncementsRuntimeEnabled() || !idToken.trim()) return false;
  try {
    const response = await fetch(resolveApiUrl('/api/announcements/capabilities'), {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal,
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { canAnnounce?: unknown };
    return data.canAnnounce === true;
  } catch {
    return false;
  }
}

export async function publishAnnouncement(
  idToken: string,
  draft: AnnouncementDraft
): Promise<AnnouncementPayload> {
  if (!isAnnouncementsRuntimeEnabled()) {
    throw new Error('Announcements are disabled in this build.');
  }
  const response = await fetch(resolveApiUrl('/api/announcements'), {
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
  const data = (await response.json()) as { announcement?: unknown };
  if (!isValidAnnouncementPayload(data.announcement)) {
    throw new Error('Server returned an invalid announcement payload.');
  }
  return data.announcement;
}

export async function clearAnnouncement(idToken: string): Promise<void> {
  if (!isAnnouncementsRuntimeEnabled()) {
    throw new Error('Announcements are disabled in this build.');
  }
  const response = await fetch(resolveApiUrl('/api/announcements'), {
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
