import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearLocalSessionId,
  consumeRevokedNotice,
  createFirestoreLoginAlert,
  DEFAULT_SECURITY_PREFERENCES,
  fetchServerSecurityStatus,
  fetchServerSessionStatus,
  getLastAlertedSessionId,
  getOrCreateLocalSessionId,
  loadSecurityPreferences,
  markSessionAlertedLocally,
  notifyServerApproveDevice,
  notifyServerRevokeDevice,
  resolveLoginAlertInFirestore,
  revokeAllOtherDevicesInFirestore,
  revokeDeviceInFirestore,
  saveSecurityPreferences,
  storeRevokedNotice,
  subscribeLoginAlerts,
  subscribeServerSecurityEvents,
  triggerServerLoginAlert,
  trustDeviceInFirestore,
  type LoginAlertRecord,
  type SecurityPreferences,
  type ServerSecurityStatus,
} from '@/services/securityService';
import {
  detectDevicePlatform,
  getDefaultDeviceLabel,
  getOrCreateLocalDeviceId,
  getUserAgentSummary,
  subscribeDeviceRecord,
  type DeviceRecord,
} from '@/services/syncService';
import { clearProviderKeys } from '@/storage/cryptoVault';

export interface UseDeviceSecurityOptions {
  uid: string | null;
  email: string | null;
  enabled: boolean;
  currentDevice: DeviceRecord | null;
  otherDevices: DeviceRecord[];
  onForceSignOut: () => Promise<void>;
}

export interface UseDeviceSecurityResult {
  localDeviceId: string;
  sessionId: string | null;
  preferences: SecurityPreferences;
  serverStatus: ServerSecurityStatus;
  loginAlerts: LoginAlertRecord[];
  pendingAlerts: LoginAlertRecord[];
  revokedNotice: string | null;
  busy: boolean;
  clearRevokedNotice: () => void;
  updatePreferences: (partial: Partial<Pick<SecurityPreferences, 'emailLoginAlerts' | 'inAppLoginAlerts'>>) => Promise<void>;
  revokeDevice: (deviceId: string, sessionId?: string, alertId?: string) => Promise<void>;
  approveDevice: (deviceId: string, sessionId?: string, alertId?: string) => Promise<void>;
  revokeAllOtherDevices: () => Promise<number>;
}

export function useDeviceSecurity({
  uid,
  email,
  enabled,
  currentDevice,
  otherDevices,
  onForceSignOut,
}: UseDeviceSecurityOptions): UseDeviceSecurityResult {
  const localDeviceId = useMemo(() => getOrCreateLocalDeviceId(uid), [uid]);
  const sessionId = useMemo(() => (uid ? getOrCreateLocalSessionId(uid) : null), [uid]);

  const [preferences, setPreferences] = useState<SecurityPreferences>(DEFAULT_SECURITY_PREFERENCES);
  const [serverStatus, setServerStatus] = useState<ServerSecurityStatus>({
    emailConfigured: false,
    emailProvider: 'none',
    firebaseProjectConfigured: false,
  });
  const [loginAlerts, setLoginAlerts] = useState<LoginAlertRecord[]>([]);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(() => consumeRevokedNotice());
  const [busy, setBusy] = useState(false);

  const onForceSignOutRef = useRef(onForceSignOut);
  onForceSignOutRef.current = onForceSignOut;
  const revokingLocalRef = useRef(false);
  const alertedSessionKeyRef = useRef<string | null>(null);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const preferencesLoadedRef = useRef(false);

  const clearRevokedNotice = useCallback(() => {
    setRevokedNotice(null);
  }, []);

  const triggerLocalForcedSignOut = useCallback(
    async (reason = 'This device was signed out remotely from your account security controls.') => {
      if (revokingLocalRef.current) return;
      revokingLocalRef.current = true;
      try {
        if (uid) {
          clearLocalSessionId(uid);
        }
        await clearProviderKeys().catch(() => {
          // Best-effort local vault wipe on forced remote revocation
        });
        storeRevokedNotice(reason);
        setRevokedNotice(reason);
        await onForceSignOutRef.current();
      } finally {
        revokingLocalRef.current = false;
      }
    },
    [uid]
  );

  // Fetch backend email-alert capability status
  useEffect(() => {
    const controller = new AbortController();
    void fetchServerSecurityStatus(controller.signal).then((st) => {
      if (!controller.signal.aborted) setServerStatus(st);
    });
    return () => controller.abort();
  }, []);

  // Load Firestore security preferences & subscribe to loginAlerts + current device revocation
  useEffect(() => {
    if (!uid || !enabled || !sessionId) {
      setLoginAlerts([]);
      preferencesLoadedRef.current = false;
      return;
    }

    let cancelled = false;
    preferencesLoadedRef.current = false;

    void loadSecurityPreferences(uid).then((loaded) => {
      if (!cancelled) {
        setPreferences(loaded);
        preferencesRef.current = loaded;
        preferencesLoadedRef.current = true;
      }
    });

    const unsubAlerts = subscribeLoginAlerts(uid, (alerts) => {
      if (!cancelled) setLoginAlerts(alerts);
    });

    const unsubOwnDevice = subscribeDeviceRecord(uid, localDeviceId, (rec) => {
      if (cancelled || !rec) return;
      if (rec.status === 'revoked' && (!rec.sessionId || rec.sessionId === sessionId)) {
        void triggerLocalForcedSignOut(
          'This device was logged out remotely from your account security settings or email alert.'
        );
      }
    });

    // Check server revocation status on boot + listen to real-time SSE for email-triggered actions
    void fetchServerSessionStatus(localDeviceId, sessionId).then(({ decision, allDecisions }) => {
      if (cancelled) return;
      if (decision && decision.action === 'revoke') {
        void revokeDeviceInFirestore(uid, localDeviceId, 'email_action').catch(() => {});
        if (decision.alertId) {
          void resolveLoginAlertInFirestore(uid, decision.alertId, 'revoked', 'email_action').catch(() => {});
        }
        void triggerLocalForcedSignOut(
          'This device was logged out remotely via your Gmail security alert.'
        );
        return;
      }
      // Mirror any server email decisions for OTHER devices into Firestore so they persist permanently
      for (const item of allDecisions) {
        if (item.deviceId === localDeviceId) continue;
        if (item.action === 'revoke') {
          void revokeDeviceInFirestore(uid, item.deviceId, 'email_action').catch(() => {});
          if (item.alertId) {
            void resolveLoginAlertInFirestore(uid, item.alertId, 'revoked', 'email_action').catch(() => {});
          }
        } else if (item.action === 'approve') {
          void trustDeviceInFirestore(uid, item.deviceId).catch(() => {});
          if (item.alertId) {
            void resolveLoginAlertInFirestore(uid, item.alertId, 'approved', 'email_action').catch(() => {});
          }
        }
      }
    });

    const unsubSse = subscribeServerSecurityEvents(localDeviceId, sessionId, (evt) => {
      if (cancelled) return;
      if (evt.type === 'revoke') {
        const matchesThisDevice =
          evt.deviceId === localDeviceId &&
          (!evt.sessionId || evt.sessionId === '*' || evt.sessionId === sessionId);
        if (matchesThisDevice) {
          void revokeDeviceInFirestore(uid, localDeviceId, 'email_action').catch(() => {});
          if (evt.alertId) {
            void resolveLoginAlertInFirestore(uid, evt.alertId, 'revoked', 'email_action').catch(() => {});
          }
          void triggerLocalForcedSignOut(
            'This device was logged out remotely via your Gmail security alert.'
          );
        } else if (evt.deviceId) {
          // Another signed-in device relays the email revocation into Firestore for persistence
          void revokeDeviceInFirestore(uid, evt.deviceId, 'email_action').catch(() => {});
          if (evt.alertId) {
            void resolveLoginAlertInFirestore(uid, evt.alertId, 'revoked', 'email_action').catch(() => {});
          }
        }
      } else if (evt.type === 'approve' && evt.deviceId) {
        void trustDeviceInFirestore(uid, evt.deviceId).catch(() => {});
        if (evt.alertId) {
          void resolveLoginAlertInFirestore(uid, evt.alertId, 'approved', 'email_action').catch(() => {});
        }
      }
    });

    return () => {
      cancelled = true;
      unsubAlerts();
      unsubOwnDevice();
      unsubSse();
    };
  }, [uid, enabled, localDeviceId, sessionId, triggerLocalForcedSignOut]);

  // Trigger new-device login alert (in-app + Gmail) when another active device exists
  // and this device session has not yet been alerted or trusted.
  useEffect(() => {
    if (!uid || !enabled || !sessionId || !currentDevice) return;
    if (currentDevice.status === 'revoked') return;
    if (currentDevice.trusted) return;

    const activeOthers = otherDevices.filter((d) => d.status !== 'revoked');
    if (activeOthers.length === 0) return;

    const sessionKey = `${uid}:${localDeviceId}:${sessionId}`;
    if (
      alertedSessionKeyRef.current === sessionKey ||
      getLastAlertedSessionId(uid) === sessionId
    ) {
      return;
    }

    alertedSessionKeyRef.current = sessionKey;
    markSessionAlertedLocally(uid, sessionId);

    const runAlert = async () => {
      const prefs = preferencesLoadedRef.current
        ? preferencesRef.current
        : await loadSecurityPreferences(uid);
      const alertId = `alert-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const deviceLabel = currentDevice.label || getDefaultDeviceLabel();
      const platform = currentDevice.platform || detectDevicePlatform();
      const userAgentSummary = currentDevice.userAgentSummary || getUserAgentSummary();

      let emailSent = false;
      let ipMasked: string | undefined;

      if (prefs.emailLoginAlerts && email) {
        const res = await triggerServerLoginAlert({
          deviceId: localDeviceId,
          sessionId,
          alertId,
          deviceLabel,
          platform,
          userAgentSummary,
        });
        emailSent = res.emailSent;
        ipMasked = res.ipMasked;
      }

      if (prefs.inAppLoginAlerts || prefs.emailLoginAlerts) {
        await createFirestoreLoginAlert(uid, {
          alertId,
          deviceId: localDeviceId,
          sessionId,
          deviceLabel,
          platform,
          userAgentSummary,
          ipMasked,
          emailSent,
        }).catch(() => {
          // Non-fatal if Firestore write fails offline
        });
      }
    };

    void runAlert();
  }, [uid, email, enabled, sessionId, currentDevice, otherDevices, localDeviceId]);

  const updatePreferences = useCallback(
    async (partial: Partial<Pick<SecurityPreferences, 'emailLoginAlerts' | 'inAppLoginAlerts'>>) => {
      if (!uid) return;
      const next = {
        emailLoginAlerts: partial.emailLoginAlerts ?? preferencesRef.current.emailLoginAlerts,
        inAppLoginAlerts: partial.inAppLoginAlerts ?? preferencesRef.current.inAppLoginAlerts,
      };
      setPreferences({ ...next, updatedAt: Date.now() });
      const saved = await saveSecurityPreferences(uid, next);
      setPreferences(saved);
    },
    [uid]
  );

  const revokeDevice = useCallback(
    async (targetDeviceId: string, targetSessionId = '*', alertId?: string) => {
      if (!uid || !targetDeviceId) return;
      setBusy(true);
      try {
        await revokeDeviceInFirestore(uid, targetDeviceId, `device:${localDeviceId}`);
        if (alertId) {
          await resolveLoginAlertInFirestore(uid, alertId, 'revoked', `device:${localDeviceId}`);
        } else {
          // Resolve any pending alerts associated with this device
          for (const a of loginAlerts) {
            if (a.deviceId === targetDeviceId && a.status === 'pending') {
              void resolveLoginAlertInFirestore(uid, a.id, 'revoked', `device:${localDeviceId}`).catch(() => {});
            }
          }
        }
        await notifyServerRevokeDevice(targetDeviceId, targetSessionId, alertId ?? '');
      } finally {
        setBusy(false);
      }
    },
    [uid, localDeviceId, loginAlerts]
  );

  const approveDevice = useCallback(
    async (targetDeviceId: string, targetSessionId = '*', alertId?: string) => {
      if (!uid || !targetDeviceId) return;
      setBusy(true);
      try {
        await trustDeviceInFirestore(uid, targetDeviceId);
        if (alertId) {
          await resolveLoginAlertInFirestore(uid, alertId, 'approved', `device:${localDeviceId}`);
        } else {
          for (const a of loginAlerts) {
            if (a.deviceId === targetDeviceId && a.status === 'pending') {
              void resolveLoginAlertInFirestore(uid, a.id, 'approved', `device:${localDeviceId}`).catch(() => {});
            }
          }
        }
        await notifyServerApproveDevice(targetDeviceId, targetSessionId, alertId ?? '');
      } finally {
        setBusy(false);
      }
    },
    [uid, localDeviceId, loginAlerts]
  );

  const revokeAllOtherDevices = useCallback(async (): Promise<number> => {
    if (!uid) return 0;
    setBusy(true);
    try {
      const count = await revokeAllOtherDevicesInFirestore(uid, localDeviceId, otherDevices);
      for (const a of loginAlerts) {
        if (a.deviceId !== localDeviceId && a.status === 'pending') {
          void resolveLoginAlertInFirestore(uid, a.id, 'revoked', `device:${localDeviceId}`).catch(() => {});
        }
      }
      return count;
    } finally {
      setBusy(false);
    }
  }, [uid, localDeviceId, otherDevices, loginAlerts]);

  // Only show pending alerts for OTHER devices on this device (so Device A sees Device B's login!)
  const pendingAlerts = useMemo(
    () =>
      loginAlerts.filter(
        (a) => a.status === 'pending' && a.deviceId !== localDeviceId
      ),
    [loginAlerts, localDeviceId]
  );

  return useMemo(
    () => ({
      localDeviceId,
      sessionId,
      preferences,
      serverStatus,
      loginAlerts,
      pendingAlerts,
      revokedNotice,
      busy,
      clearRevokedNotice,
      updatePreferences,
      revokeDevice,
      approveDevice,
      revokeAllOtherDevices,
    }),
    [
      localDeviceId,
      sessionId,
      preferences,
      serverStatus,
      loginAlerts,
      pendingAlerts,
      revokedNotice,
      busy,
      clearRevokedNotice,
      updatePreferences,
      revokeDevice,
      approveDevice,
      revokeAllOtherDevices,
    ]
  );
}
