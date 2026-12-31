import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ANNOUNCEMENT_MAX_ACTIVE,
  isAnnouncementExpired,
  type AnnouncementDraft,
  type AnnouncementPayload,
} from '@shared/announcements';
import {
  DEFAULT_MAINTENANCE_STATE,
  type MaintenanceState,
} from '@shared/maintenance';
import {
  checkCanAnnounceDetailed,
  clearAnnouncement,
  clearOwnerAnnouncementsInFirestore,
  deleteAnnouncementById,
  deleteOwnerAnnouncementFromFirestore,
  fetchActiveAnnouncements,
  fetchMaintenanceStatus,
  isAnnouncementsRuntimeEnabled,
  loadOwnerAnnouncementsFromFirestore,
  publishAnnouncement,
  restoreAnnouncements,
  saveOwnerAnnouncementToFirestore,
  subscribeAnnouncements,
  updateMaintenanceMode,
  type MaintenanceUpdateResponse,
} from '@/services/announcementClient';
import { getFirebaseIdToken, type AuthUser } from '@/services/authService';
import { playUiSound } from '@/services/uiAudio';

export const DISMISSED_ANNOUNCEMENT_STORAGE_KEY = 'cpp_studio_dismissed_announcement_ids';
const MAX_DISMISSED_IDS = 20;
const MAX_TIMEOUT_MS = 2_147_483_647;

export function readDismissedAnnouncementIds(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(-MAX_DISMISSED_IDS);
  } catch {
    return [];
  }
}

export function writeDismissedAnnouncementIds(ids: string[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const unique = Array.from(
      new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0))
    ).slice(-MAX_DISMISSED_IDS);
    if (unique.length > 0) {
      localStorage.setItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY, JSON.stringify(unique));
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
  announcements: AnnouncementPayload[];
  visibleAnnouncements: AnnouncementPayload[];
  count: number;
  isFull: boolean;
  canAnnounce: boolean;
  capabilityResolved: boolean;
  maintenance: MaintenanceState;
  maintenanceBusy: boolean;
  maintenancePersistedCloud: boolean | null;
  busy: boolean;
  error: string | null;
  dismissAnnouncement: (id: string) => void;
  sendAnnouncement: (draft: AnnouncementDraft) => Promise<AnnouncementPayload>;
  removeAnnouncement: (id: string) => Promise<void>;
  clearAllAnnouncements: () => Promise<void>;
  setMaintenanceMode: (
    enabled: boolean,
    message?: string
  ) => Promise<MaintenanceUpdateResponse>;
  refreshMaintenanceStatus: () => Promise<void>;
  clearError: () => void;
}

export function useAnnouncements(
  authUser: AuthUser | null,
  options?: UseAnnouncementsOptions
): UseAnnouncementsResult {
  const enabled = useMemo(() => isAnnouncementsRuntimeEnabled(), []);
  const audioEnabled = Boolean(options?.audioEnabled);

  const [announcements, setAnnouncements] = useState<AnnouncementPayload[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>(() =>
    enabled ? readDismissedAnnouncementIds() : []
  );
  const [canAnnounce, setCanAnnounce] = useState(false);
  const [capabilityResolved, setCapabilityResolved] = useState(false);
  const [maintenance, setMaintenance] = useState<MaintenanceState>(DEFAULT_MAINTENANCE_STATE);
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [maintenancePersistedCloud, setMaintenancePersistedCloud] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialLoadDoneRef = useRef(false);
  const maintenanceSseSeenRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const dismissedIdsRef = useRef<string[]>(dismissedIds);
  const audioEnabledRef = useRef(audioEnabled);
  const capabilityReqIdRef = useRef(0);
  const autoRestoredForUidRef = useRef<string | null>(null);

  useEffect(() => {
    dismissedIdsRef.current = dismissedIds;
  }, [dismissedIds]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
  }, [audioEnabled]);

  // Initial fetch + SSE live subscription (completely no-op when runtime-disabled)
  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    let active = true;

    const applyIncoming = (nextList: AnnouncementPayload[], fromInitialFetch: boolean) => {
      if (!active) return;
      const sanitized = nextList.filter((item) => !isAnnouncementExpired(item)).slice(0, ANNOUNCEMENT_MAX_ACTIVE);
      const prevSeen = seenIdsRef.current;
      const dismissedSet = new Set(dismissedIdsRef.current);

      const hasBrandNew =
        !fromInitialFetch &&
        initialLoadDoneRef.current &&
        sanitized.some(
          (item) => !prevSeen.has(item.id) && (!item.dismissible || !dismissedSet.has(item.id))
        );

      seenIdsRef.current = new Set(sanitized.map((item) => item.id));
      setAnnouncements(sanitized);

      if (hasBrandNew) {
        playUiSound('sync', audioEnabledRef.current);
      }
      initialLoadDoneRef.current = true;
    };

    void fetchActiveAnnouncements(controller.signal).then((initial) => {
      if (controller.signal.aborted || !active) return;
      // Do not overwrite a newer SSE snapshot that arrived before GET resolved
      if (initialLoadDoneRef.current) return;
      applyIncoming(initial, true);
    });

    void fetchMaintenanceStatus(controller.signal).then((initialMaint) => {
      if (controller.signal.aborted || !active || !initialMaint) return;
      if (maintenanceSseSeenRef.current) return;
      setMaintenance(initialMaint);
    });

    const unsubscribe = subscribeAnnouncements(
      (incoming) => {
        applyIncoming(incoming, false);
      },
      undefined,
      (incomingMaint) => {
        if (!active) return;
        maintenanceSseSeenRef.current = true;
        setMaintenance(incomingMaint);
      }
    );

    return () => {
      active = false;
      controller.abort();
      unsubscribe();
    };
  }, [enabled]);

  // Per-item client-side expiry timers so expired rows disappear promptly
  useEffect(() => {
    if (!enabled || announcements.length === 0) return;
    const timers: number[] = [];
    const now = Date.now();
    for (const item of announcements) {
      if (item.expiresAt === null) continue;
      const remainingMs = item.expiresAt - now;
      if (remainingMs <= 0) {
        setAnnouncements((curr) => curr.filter((a) => !isAnnouncementExpired(a)));
        continue;
      }
      const timer = window.setTimeout(() => {
        setAnnouncements((curr) => curr.filter((a) => a.id !== item.id || !isAnnouncementExpired(a)));
      }, Math.min(remainingMs + 50, MAX_TIMEOUT_MS));
      timers.push(timer);
    }
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [enabled, announcements]);

  // Server-authoritative capability check (race-guarded against sign-out / account switch)
  const authUid = authUser?.uid ?? null;
  const authEmailVerified = Boolean(authUser?.emailVerified);
  const authHasGoogle = Boolean(authUser?.providerIds?.includes('google.com'));

  useEffect(() => {
    const reqId = capabilityReqIdRef.current + 1;
    capabilityReqIdRef.current = reqId;
    setCanAnnounce(false);

    if (!enabled || !authUid || !authEmailVerified || !authHasGoogle) {
      autoRestoredForUidRef.current = null;
      setCapabilityResolved(true);
      return;
    }

    setCapabilityResolved(false);
    let cancelled = false;
    let resolvedAllowed = false;
    let retryTimer: number | null = null;
    const controller = new AbortController();
    const retryDelaysMs = [2000, 4000, 8000, 15000, 15000];
    let retryAttempt = 0;

    const clearRetry = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const probe = async () => {
      if (cancelled || capabilityReqIdRef.current !== reqId) return;
      const idToken = await getFirebaseIdToken(false);
      if (cancelled || capabilityReqIdRef.current !== reqId) {
        return;
      }
      if (!idToken) {
        setCapabilityResolved(true);
        return;
      }
      const result = await checkCanAnnounceDetailed(idToken, controller.signal);
      if (cancelled || capabilityReqIdRef.current !== reqId) {
        return;
      }
      if (result.status === 'transient_error' && retryAttempt < retryDelaysMs.length) {
        const delay = retryDelaysMs[retryAttempt];
        retryAttempt += 1;
        setCapabilityResolved(true);
        clearRetry();
        retryTimer = window.setTimeout(() => {
          void probe();
        }, delay);
        return;
      }
      resolvedAllowed = result.canAnnounce;
      setCanAnnounce(result.canAnnounce);
      setCapabilityResolved(true);
    };

    const onReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (cancelled || capabilityReqIdRef.current !== reqId) return;
      if (!resolvedAllowed && retryAttempt > 0) {
        retryAttempt = 0;
        clearRetry();
        void probe();
      }
    };

    void probe();
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      cancelled = true;
      clearRetry();
      controller.abort();
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [enabled, authUid, authEmailVerified, authHasGoogle]);

  // Owner self-healing auto-restore: when the owner logs in and the server has 0 active
  // announcements (e.g., right after a Render rebuild), read unexpired notices from the
  // owner's private Firestore subcollection and restore them via POST /api/announcements/restore.
  useEffect(() => {
    if (!enabled || !canAnnounce || !authUid) return;
    if (autoRestoredForUidRef.current === authUid) return;

    let cancelled = false;
    const controller = new AbortController();

    void (async () => {
      try {
        const currentServer = await fetchActiveAnnouncements(controller.signal);
        if (cancelled || controller.signal.aborted) return;
        autoRestoredForUidRef.current = authUid;
        if (currentServer.length > 0) return;

        const backedUp = await loadOwnerAnnouncementsFromFirestore(authUid);
        if (cancelled || backedUp.length === 0) return;

        const idToken = await getFirebaseIdToken(false);
        if (cancelled || !idToken) return;

        const restored = await restoreAnnouncements(idToken, backedUp, controller.signal);
        if (cancelled || restored.length === 0) return;

        seenIdsRef.current = new Set(restored.map((item) => item.id));
        setAnnouncements(restored);
      } catch {
        // Non-fatal: owner can still publish fresh announcements normally.
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, canAnnounce, authUid]);

  const dismissAnnouncement = useCallback(
    (id: string) => {
      const target = announcements.find((item) => item.id === id);
      if (!target?.dismissible) return;
      setDismissedIds((prev) => {
        const next = prev.includes(id) ? prev : [...prev, id].slice(-MAX_DISMISSED_IDS);
        writeDismissedAnnouncementIds(next);
        return next;
      });
    },
    [announcements]
  );

  const sendAnnouncement = useCallback(
    async (draft: AnnouncementDraft): Promise<AnnouncementPayload> => {
      setError(null);
      setBusy(true);
      try {
        const idToken = await getFirebaseIdToken(false);
        if (!idToken) {
          throw new Error('Sign in with your verified Google owner account to send announcements.');
        }
        const { announcement: created, announcements: updated } = await publishAnnouncement(
          idToken,
          draft
        );
        seenIdsRef.current = new Set(updated.map((item) => item.id));
        setAnnouncements(updated);
        if (canAnnounce && authUid) {
          void saveOwnerAnnouncementToFirestore(authUid, created).catch(() => {
            // Non-fatal Firestore backup mirror failure
          });
        }
        return created;
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'Failed to send announcement.';
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [authUid, canAnnounce]
  );

  const removeAnnouncement = useCallback(
    async (id: string): Promise<void> => {
      setError(null);
      setBusy(true);
      try {
        const idToken = await getFirebaseIdToken(false);
        if (!idToken) {
          throw new Error('Sign in with your verified Google owner account to remove announcements.');
        }
        const updated = await deleteAnnouncementById(idToken, id);
        seenIdsRef.current = new Set(updated.map((item) => item.id));
        setAnnouncements(updated);
        if (canAnnounce && authUid) {
          void deleteOwnerAnnouncementFromFirestore(authUid, id).catch(() => {
            // Non-fatal Firestore backup mirror failure
          });
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'Failed to remove announcement.';
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [authUid, canAnnounce]
  );

  const clearAllAnnouncements = useCallback(async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      const idToken = await getFirebaseIdToken(false);
      if (!idToken) {
        throw new Error('Sign in with your verified Google owner account to clear announcements.');
      }
      await clearAnnouncement(idToken);
      seenIdsRef.current = new Set();
      setAnnouncements([]);
      if (canAnnounce && authUid) {
        void clearOwnerAnnouncementsInFirestore(authUid).catch(() => {
          // Non-fatal Firestore backup mirror failure
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Failed to clear announcements.';
      setError(msg);
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      setBusy(false);
    }
  }, [authUid, canAnnounce]);

  const setMaintenanceMode = useCallback(
    async (nextEnabled: boolean, message?: string): Promise<MaintenanceUpdateResponse> => {
      setError(null);
      setMaintenanceBusy(true);
      try {
        const idToken = await getFirebaseIdToken(false);
        if (!idToken) {
          throw new Error('Sign in with your verified Google owner account to toggle maintenance.');
        }
        const res = await updateMaintenanceMode(idToken, { enabled: nextEnabled, message });
        maintenanceSseSeenRef.current = true;
        setMaintenance(res.maintenance);
        setMaintenancePersistedCloud(res.persisted ? res.persisted.cloud : null);
        return res;
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'Failed to update maintenance mode.';
        setError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        setMaintenanceBusy(false);
      }
    },
    []
  );

  const refreshMaintenanceStatus = useCallback(async () => {
    const latest = await fetchMaintenanceStatus();
    if (latest) {
      maintenanceSseSeenRef.current = true;
      setMaintenance(latest);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  // Newest first for display; non-dismissible items can never be hidden.
  const visibleAnnouncements = useMemo(() => {
    if (!enabled || announcements.length === 0) return [];
    const dismissedSet = new Set(dismissedIds);
    return announcements
      .filter(
        (item) =>
          !isAnnouncementExpired(item) && (!item.dismissible || !dismissedSet.has(item.id))
      )
      .slice()
      .reverse();
  }, [enabled, announcements, dismissedIds]);

  return {
    enabled,
    announcements,
    visibleAnnouncements,
    count: announcements.length,
    isFull: announcements.length >= ANNOUNCEMENT_MAX_ACTIVE,
    canAnnounce: enabled && canAnnounce,
    capabilityResolved,
    maintenance,
    maintenanceBusy,
    maintenancePersistedCloud,
    busy,
    error,
    dismissAnnouncement,
    sendAnnouncement,
    removeAnnouncement,
    clearAllAnnouncements,
    setMaintenanceMode,
    refreshMaintenanceStatus,
    clearError,
  };
}
