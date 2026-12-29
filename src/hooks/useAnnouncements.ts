import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isAnnouncementExpired,
  type AnnouncementDraft,
  type AnnouncementPayload,
} from '@shared/announcements';
import {
  checkCanAnnounce,
  clearAnnouncement,
  fetchActiveAnnouncement,
  isAnnouncementsRuntimeEnabled,
  publishAnnouncement,
  subscribeAnnouncements,
} from '@/services/announcementClient';
import { getFirebaseIdToken, type AuthUser } from '@/services/authService';
import { playUiSound } from '@/services/uiAudio';

export const DISMISSED_ANNOUNCEMENT_STORAGE_KEY = 'cpp_studio_dismissed_announcement_id';
const MAX_TIMEOUT_MS = 2_147_483_647;

export function readDismissedAnnouncementId(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY);
    return raw?.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeDismissedAnnouncementId(id: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (id.trim()) {
      localStorage.setItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY, id.trim());
    } else {
      localStorage.removeItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function isEligibleOwnerCandidate(authUser: AuthUser | null): boolean {
  return Boolean(
    authUser?.emailVerified &&
      Array.isArray(authUser.providerIds) &&
      authUser.providerIds.includes('google.com')
  );
}

export interface UseAnnouncementsOptions {
  audioEnabled?: boolean;
}

export interface UseAnnouncementsResult {
  enabled: boolean;
  announcement: AnnouncementPayload | null;
  visibleAnnouncement: AnnouncementPayload | null;
  canAnnounce: boolean;
  busy: boolean;
  error: string | null;
  dismissAnnouncement: () => void;
  sendAnnouncement: (draft: AnnouncementDraft) => Promise<AnnouncementPayload>;
  removeAnnouncement: () => Promise<void>;
  clearError: () => void;
}

export function useAnnouncements(
  authUser: AuthUser | null,
  options?: UseAnnouncementsOptions
): UseAnnouncementsResult {
  const enabled = useMemo(() => isAnnouncementsRuntimeEnabled(), []);
  const audioEnabled = Boolean(options?.audioEnabled);

  const [announcement, setAnnouncement] = useState<AnnouncementPayload | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(() =>
    enabled ? readDismissedAnnouncementId() : null
  );
  const [canAnnounce, setCanAnnounce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialLoadDoneRef = useRef(false);
  const lastSeenIdRef = useRef<string | null>(null);
  const dismissedIdRef = useRef<string | null>(dismissedId);
  const audioEnabledRef = useRef(audioEnabled);
  const capabilityReqIdRef = useRef(0);

  useEffect(() => {
    dismissedIdRef.current = dismissedId;
  }, [dismissedId]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  // Initial fetch + SSE live subscription (completely no-op when runtime-disabled)
  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    let active = true;

    const applyIncoming = (next: AnnouncementPayload | null, fromInitialFetch: boolean) => {
      if (!active) return;
      const sanitized = next && !isAnnouncementExpired(next) ? next : null;
      const prevId = lastSeenIdRef.current;
      lastSeenIdRef.current = sanitized?.id ?? null;

      setAnnouncement(sanitized);

      if (fromInitialFetch) {
        initialLoadDoneRef.current = true;
        return;
      }

      if (
        initialLoadDoneRef.current &&
        sanitized &&
        sanitized.id !== prevId &&
        (!sanitized.dismissible || sanitized.id !== dismissedIdRef.current)
      ) {
        playUiSound('sync', audioEnabledRef.current);
      }
      initialLoadDoneRef.current = true;
    };

    void fetchActiveAnnouncement(controller.signal).then((initial) => {
      if (controller.signal.aborted || !active) return;
      // Do not overwrite a newer SSE announcement that arrived before GET resolved
      if (initialLoadDoneRef.current) return;
      applyIncoming(initial, true);
    });

    const unsubscribe = subscribeAnnouncements((incoming) => {
      applyIncoming(incoming, false);
    });

    return () => {
      active = false;
      controller.abort();
      unsubscribe();
    };
  }, [enabled]);

  // Client-side expiry timer so banners vanish promptly without waiting for a push
  useEffect(() => {
    if (!enabled || !announcement || announcement.expiresAt === null) return;
    const remainingMs = announcement.expiresAt - Date.now();
    if (remainingMs <= 0) {
      setAnnouncement(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setAnnouncement((curr) =>
        curr && curr.id === announcement.id && isAnnouncementExpired(curr) ? null : curr
      );
    }, Math.min(remainingMs + 50, MAX_TIMEOUT_MS));
    return () => window.clearTimeout(timer);
  }, [enabled, announcement]);

  // Server-authoritative capability check (race-guarded against sign-out / account switch)
  const authUid = authUser?.uid ?? null;
  const authEmailVerified = Boolean(authUser?.emailVerified);
  const authHasGoogle = Boolean(authUser?.providerIds?.includes('google.com'));

  useEffect(() => {
    const reqId = capabilityReqIdRef.current + 1;
    capabilityReqIdRef.current = reqId;
    setCanAnnounce(false);

    if (!enabled || !authUid || !authEmailVerified || !authHasGoogle) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    void (async () => {
      const idToken = await getFirebaseIdToken(false);
      if (cancelled || capabilityReqIdRef.current !== reqId || !idToken) {
        return;
      }
      const allowed = await checkCanAnnounce(idToken, controller.signal);
      if (cancelled || capabilityReqIdRef.current !== reqId) {
        return;
      }
      setCanAnnounce(allowed);
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, authUid, authEmailVerified, authHasGoogle]);

  const dismissAnnouncement = useCallback(() => {
    if (!announcement?.dismissible) return;
    writeDismissedAnnouncementId(announcement.id);
    setDismissedId(announcement.id);
  }, [announcement]);

  const sendAnnouncement = useCallback(
    async (draft: AnnouncementDraft): Promise<AnnouncementPayload> => {
      setError(null);
      setBusy(true);
      try {
        const idToken = await getFirebaseIdToken(false);
        if (!idToken) {
          throw new Error('Sign in with your verified Google owner account to send announcements.');
        }
        const created = await publishAnnouncement(idToken, draft);
        lastSeenIdRef.current = created.id;
        setAnnouncement(created);
        return created;
      } catch (err) {
        const msg = err instanceof Error && err.message.trim() ? err.message.trim() : 'Failed to send announcement.';
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const removeAnnouncement = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      const idToken = await getFirebaseIdToken(false);
      if (!idToken) {
        throw new Error('Sign in with your verified Google owner account to clear announcements.');
      }
      await clearAnnouncement(idToken);
      lastSeenIdRef.current = null;
      setAnnouncement(null);
    } catch (err) {
      const msg = err instanceof Error && err.message.trim() ? err.message.trim() : 'Failed to clear announcement.';
      setError(msg);
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      setBusy(false);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const visibleAnnouncement = useMemo(() => {
    if (!enabled || !announcement) return null;
    if (isAnnouncementExpired(announcement)) return null;
    if (announcement.dismissible && dismissedId === announcement.id) return null;
    return announcement;
  }, [enabled, announcement, dismissedId]);

  return {
    enabled,
    announcement,
    visibleAnnouncement,
    canAnnounce: enabled && canAnnounce,
    busy,
    error,
    dismissAnnouncement,
    sendAnnouncement,
    removeAnnouncement,
    clearError,
  };
}
