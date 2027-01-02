import type React from 'react';
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { UseCloudSyncResult } from '@/hooks/useCloudSync';
import type { UseDeviceSecurityResult } from '@/hooks/useDeviceSecurity';
import {
  mapAuthError,
  reauthenticateWithPasswordOrGoogle,
  type AuthUser,
} from '@/services/authService';
import {
  DevicePlatformTile,
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
  formatRelativeTime,
} from './SettingsPrimitives';

export interface AccountTabProps {
  authUser: AuthUser | null;
  authConfigured: boolean;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  onUpdateDisplayName?: (displayName: string) => Promise<boolean>;
  onResetPassword?: (email: string) => Promise<boolean>;
  onReauthenticate?: (password?: string) => Promise<boolean>;
  cloudSync?: UseCloudSyncResult;
  deviceSecurity?: UseDeviceSecurityResult;
  onNavigateToSync: () => void;
}

type PendingAlertDisableKey = 'emailLoginAlerts' | 'inAppLoginAlerts';

export const AccountTab: React.FC<AccountTabProps> = ({
  authUser,
  authConfigured,
  onOpenAuth,
  onSignOut,
  onUpdateDisplayName,
  onResetPassword,
  onReauthenticate,
  cloudSync,
  deviceSecurity,
  onNavigateToSync,
}) => {
  const [nameInput, setNameInput] = useState(authUser?.displayName ?? '');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [pendingDisableAlert, setPendingDisableAlert] = useState<PendingAlertDisableKey | null>(
    null
  );
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  useEffect(() => {
    setNameInput(authUser?.displayName ?? '');
  }, [authUser?.displayName]);

  if (!authUser) {
    return (
      <div className="space-y-6" data-testid="settings-account-panel">
        <SettingsSection title="Account & Security">
          <div className="space-y-2.5 py-3 text-xs">
            <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
              <span>
                {authConfigured
                  ? 'Not signed in on this device'
                  : 'Firebase Authentication is not configured'}
              </span>
            </div>
            <p className="leading-4 text-[var(--text-secondary)]">
              {authConfigured
                ? 'Sign in with Google or Email & Password to sync files, enable login alerts, and manage sessions.'
                : 'Configure VITE_FIREBASE_* environment variables to enable accounts and session alerts.'}
            </p>
            {authConfigured && onOpenAuth && (
              <button
                type="button"
                data-testid="account-signin-btn"
                onClick={onOpenAuth}
                className="v3-run-btn v3-glass-primary-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold md:min-h-[32px]"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </SettingsSection>
      </div>
    );
  }

  const initials = (authUser.displayName || authUser.email || 'U')
    .trim()
    .slice(0, 2)
    .toUpperCase();
  const hasGoogleProvider = authUser.providerIds.includes('google.com');
  const hasPasswordProvider = authUser.providerIds.includes('password');
  const allDevices = cloudSync?.allDevices ?? (cloudSync?.device ? [cloudSync.device] : []);
  const localDeviceId = cloudSync?.localDeviceId ?? deviceSecurity?.localDeviceId ?? '';
  const activeOtherDevices = allDevices.filter(
    (d) => d.id !== localDeviceId && d.status !== 'revoked'
  );
  const pendingAlerts = deviceSecurity?.pendingAlerts ?? [];

  const handleSaveDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateDisplayName || savingName) return;
    setSavingName(true);
    try {
      const ok = await onUpdateDisplayName(nameInput);
      if (ok) {
        setNameSaved(true);
        window.setTimeout(() => setNameSaved(false), 1800);
      }
    } finally {
      setSavingName(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!onResetPassword || !authUser.email) return;
    const ok = await onResetPassword(authUser.email);
    if (ok) {
      setResetSent(true);
      setActionMessage(`Password reset email sent to ${authUser.email}.`);
    }
  };

  const handleRevokeOne = async (deviceId: string, label: string, sessionId?: string, alertId?: string) => {
    if (!deviceSecurity) return;
    await deviceSecurity.revokeDevice(deviceId, sessionId ?? '*', alertId);
    setActionMessage(`Signed out "${label}" remotely.`);
  };

  const handleApproveOne = async (deviceId: string, label: string, sessionId?: string, alertId?: string) => {
    if (!deviceSecurity) return;
    await deviceSecurity.approveDevice(deviceId, sessionId ?? '*', alertId);
    setActionMessage(`Marked "${label}" as a trusted device.`);
  };

  const handleRevokeAllOthers = async () => {
    if (!deviceSecurity) return;
    const count = await deviceSecurity.revokeAllOtherDevices();
    setActionMessage(
      count > 0
        ? `Signed out ${count} other ${count === 1 ? 'device' : 'devices'}.`
        : 'No other active devices to sign out.'
    );
  };

  const handleToggleAlertPreference = (key: PendingAlertDisableKey) => {
    const currentlyEnabled =
      key === 'emailLoginAlerts'
        ? (deviceSecurity?.preferences.emailLoginAlerts ?? true)
        : (deviceSecurity?.preferences.inAppLoginAlerts ?? true);

    if (!currentlyEnabled) {
      // Enabling security alerts requires no friction.
      setPendingDisableAlert(null);
      setReauthPassword('');
      setReauthError(null);
      void deviceSecurity?.updatePreferences({ [key]: true });
      return;
    }

    // Disabling security alerts requires explicit confirmation + recent re-authentication.
    setPendingDisableAlert(key);
    setReauthPassword('');
    setReauthError(null);
  };

  const handleConfirmDisableAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingDisableAlert || reauthBusy) return;
    setReauthError(null);

    if (hasPasswordProvider && !hasGoogleProvider && !reauthPassword.trim()) {
      setReauthError('Enter your C++ AI Studio password to confirm disabling this alert.');
      return;
    }

    setReauthBusy(true);
    try {
      let verified = false;
      if (onReauthenticate) {
        verified = await onReauthenticate(reauthPassword || undefined);
        if (!verified) {
          setReauthError('Re-authentication failed. Verify your credentials and try again.');
          return;
        }
      } else {
        await reauthenticateWithPasswordOrGoogle(reauthPassword || undefined);
        verified = true;
      }

      if (verified) {
        const targetKey = pendingDisableAlert;
        await deviceSecurity?.updatePreferences({ [targetKey]: false });
        setPendingDisableAlert(null);
        setReauthPassword('');
        setActionMessage(
          targetKey === 'emailLoginAlerts'
            ? 'Email sign-in alerts disabled after identity verification.'
            : 'In-app security banner alerts disabled after identity verification.'
        );
      }
    } catch (err) {
      setReauthError(mapAuthError(err));
    } finally {
      setReauthBusy(false);
    }
  };

  const providerSummary = [
    hasGoogleProvider ? 'Google' : null,
    hasPasswordProvider ? 'Password' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="space-y-6" data-testid="settings-account-panel">
      {actionMessage && (
        <div
          data-testid="account-action-feedback"
          className="flex items-center justify-between gap-2 rounded-md border border-[var(--status-success)] px-3 py-2 text-xs text-[var(--status-success)]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-success) 10%, transparent)' }}
        >
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span>{actionMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            className="text-[12px] underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pending New-Device Login Alerts */}
      {pendingAlerts.length > 0 && (
        <section
          data-testid="account-pending-alerts"
          className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[10px] border border-[color-mix(in_srgb,var(--status-warning)_50%,var(--border-subtle))]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-warning) 9%, transparent)' }}
        >
          <div className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold tabular-nums text-[var(--status-warning)]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>
              {pendingAlerts.length} New Device Sign-In {pendingAlerts.length === 1 ? 'Alert' : 'Alerts'}
            </span>
          </div>
          {pendingAlerts.map((alert) => (
            <div
              key={alert.id}
              data-testid={`pending-alert-card-${alert.id}`}
              className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <DevicePlatformTile platform={alert.platform} />
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--text-primary)]">
                    {alert.deviceLabel} ({alert.platform})
                  </div>
                  <div className="truncate text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {alert.userAgentSummary}
                    {alert.ipMasked ? ` · ${alert.ipMasked}` : ''} &middot;{' '}
                    {formatRelativeTime(alert.createdAt)}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={deviceSecurity?.busy}
                  data-testid={`alert-revoke-btn-${alert.id}`}
                  onClick={() =>
                    void handleRevokeOne(alert.deviceId, alert.deviceLabel, alert.sessionId, alert.id)
                  }
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--status-error)] bg-[var(--status-error)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-fg)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-50 md:min-h-[28px]"
                >
                  <LogOut className="h-3 w-3" strokeWidth={1.75} />
                  <span>Log Device Out</span>
                </button>
                <button
                  type="button"
                  disabled={deviceSecurity?.busy}
                  data-testid={`alert-approve-btn-${alert.id}`}
                  onClick={() =>
                    void handleApproveOne(alert.deviceId, alert.deviceLabel, alert.sessionId, alert.id)
                  }
                  className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium disabled:opacity-50 md:min-h-[28px]"
                >
                  <UserCheck className="h-3 w-3 text-[var(--status-success)]" strokeWidth={1.75} />
                  <span>Keep Signed In</span>
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Profile Identity */}
      <SettingsSection title="Profile">
        <div className="flex flex-wrap items-center justify-between gap-2.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {authUser.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={authUser.displayName || authUser.email || 'Account avatar'}
                referrerPolicy="no-referrer"
                className="h-9 w-9 shrink-0 rounded-full border border-[var(--border-strong)] object-cover"
              />
            ) : (
              <span className="v3-glass-badge inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold text-[var(--accent)]">
                {initials}
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {authUser.displayName || authUser.email?.split('@')[0] || 'Signed-In User'}
                </span>
                <span
                  data-testid="account-email-verified-badge"
                  className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                    authUser.emailVerified
                      ? 'border-[var(--status-success)]/40 text-[var(--status-success)]'
                      : 'border-[var(--status-warning)]/40 text-[var(--status-warning)]'
                  }`}
                  style={{
                    backgroundColor: authUser.emailVerified
                      ? 'color-mix(in srgb, var(--status-success) 10%, transparent)'
                      : 'color-mix(in srgb, var(--status-warning) 10%, transparent)',
                  }}
                >
                  {authUser.emailVerified ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                  ) : (
                    <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                  )}
                  <span>{authUser.emailVerified ? 'Verified Email' : 'Unverified Email'}</span>
                </span>
              </div>
              <div className="truncate font-mono text-[12px] text-[var(--text-secondary)]">
                {authUser.email || authUser.uid}
                {providerSummary ? ` · ${providerSummary}` : ''}
              </div>
            </div>
          </div>

          {onSignOut && (
            <button
              type="button"
              data-testid="account-signout-btn"
              onClick={onSignOut}
              className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium hover:border-[var(--status-error)] hover:text-[var(--status-error)] md:min-h-[30px]"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Sign Out</span>
            </button>
          )}
        </div>

        {onUpdateDisplayName && (
          <div className="py-3">
            <form onSubmit={(e) => void handleSaveDisplayName(e)} className="flex flex-wrap items-center gap-2">
              <label htmlFor="account-display-name" className="w-full text-xs font-medium text-[var(--text-secondary)] sm:w-auto sm:min-w-[96px]">
                Display Name
              </label>
              <input
                id="account-display-name"
                type="text"
                data-testid="account-display-name-input"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Your display name"
                className="v3-glass-field min-h-[44px] min-w-0 flex-1 rounded-[8px] px-2.5 py-1 text-[16px] placeholder:text-[var(--text-muted)] md:min-h-[30px] md:text-xs"
              />
              <button
                type="submit"
                disabled={savingName}
                data-testid="account-display-name-save-btn"
                className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] px-3 py-1 text-xs font-medium disabled:opacity-50 md:min-h-[30px]"
              >
                {nameSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={1.75} />}
                <span>{savingName ? 'Saving...' : 'Save'}</span>
              </button>
            </form>
          </div>
        )}
      </SettingsSection>

      {/* Sign-In Alerts */}
      <SettingsSection title="Sign-In Alerts">
        <SettingsSwitchRow
          label="Email Alert on New Device"
          description={`Send login alerts with remote logout to ${authUser.email ?? 'your email'}`}
          checked={deviceSecurity?.preferences.emailLoginAlerts ?? true}
          testId="account-email-alerts-toggle"
          onToggle={() => handleToggleAlertPreference('emailLoginAlerts')}
        />
        <SettingsSwitchRow
          label="In-App Security Banner"
          description="Notify active sessions immediately on new sign-in"
          checked={deviceSecurity?.preferences.inAppLoginAlerts ?? true}
          testId="account-inapp-alerts-toggle"
          onToggle={() => handleToggleAlertPreference('inAppLoginAlerts')}
        />

        {pendingDisableAlert && (
          <form
            onSubmit={(e) => void handleConfirmDisableAlert(e)}
            data-testid="account-disable-alert-confirm"
            className="my-2.5 space-y-2.5 rounded-[8px] border border-[var(--status-warning)]/60 p-3 text-xs"
            style={{ backgroundColor: 'color-mix(in srgb, var(--status-warning) 9%, transparent)' }}
          >
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" strokeWidth={1.75} />
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  Re-authenticate to disable{' '}
                  {pendingDisableAlert === 'emailLoginAlerts'
                    ? 'email login alerts'
                    : 'in-app security banners'}
                </div>
                <p className="text-[12px] leading-4 text-[var(--text-secondary)]">
                  Turning off sign-in alerts reduces visibility into unauthorized logins. Confirm
                  your identity to apply this change.
                </p>
              </div>
            </div>

            {hasPasswordProvider && (
              <div className="relative flex items-center">
                <Lock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                <input
                  type="password"
                  autoComplete="current-password"
                  data-testid="account-reauth-password-input"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  disabled={reauthBusy}
                  placeholder={
                    hasGoogleProvider
                      ? 'Current password (or leave blank to verify with Google)'
                      : 'Enter your C++ AI Studio password'
                  }
                  className="v3-glass-field min-h-[40px] w-full rounded-[8px] pl-8 pr-2.5 py-1 text-[16px] placeholder:text-[var(--text-muted)] md:min-h-[30px] md:text-xs"
                />
              </div>
            )}

            {reauthError && (
              <div
                role="alert"
                data-testid="account-reauth-error"
                className="text-[12px] text-[var(--status-error)]"
              >
                {reauthError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={reauthBusy}
                onClick={() => {
                  setPendingDisableAlert(null);
                  setReauthPassword('');
                  setReauthError(null);
                }}
                className="v3-glass-btn min-h-[44px] rounded-[6px] px-2.5 py-1 text-xs font-medium disabled:opacity-50 md:min-h-[28px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reauthBusy}
                data-testid="account-confirm-disable-alert-btn"
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--status-warning)] bg-[var(--status-warning)]/20 px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--status-warning)]/30 disabled:opacity-50 md:min-h-[28px]"
              >
                <span>
                  {reauthBusy
                    ? 'Verifying...'
                    : hasGoogleProvider && !reauthPassword.trim()
                      ? 'Verify with Google & Disable'
                      : 'Verify & Disable'}
                </span>
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
          <span className="text-[var(--text-secondary)]">Mail Transport</span>
          {deviceSecurity?.serverStatus.emailConfigured ? (
            <span
              data-testid="account-mail-status-ready"
              className="inline-flex items-center gap-1.5 font-mono text-[11.5px] font-medium text-[var(--status-success)]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
              <span>
                {deviceSecurity.serverStatus.emailProvider === 'smtp' ? 'Gmail SMTP' : 'Resend API'}
              </span>
            </span>
          ) : (
            <span
              data-testid="account-mail-status-unconfigured"
              className="inline-flex items-center gap-1 font-mono text-[11.5px] text-[var(--status-warning)]"
              title="Set SMTP_USER + SMTP_PASS (Google App Password) or RESEND_API_KEY in server .env / Render"
            >
              <AlertTriangle className="h-3 w-3" strokeWidth={1.75} />
              <span>In-App only · SMTP_USER/PASS not set</span>
            </span>
          )}
        </div>
      </SettingsSection>

      {/* Active Devices & Sessions */}
      <SettingsSection
        title={`Active Sessions (${allDevices.length})`}
        action={
          activeOtherDevices.length > 0 ? (
            <button
              type="button"
              disabled={deviceSecurity?.busy}
              data-testid="account-revoke-all-btn"
              onClick={() => void handleRevokeAllOthers()}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--status-error)]/50 px-2.5 py-1 text-[12px] font-medium text-[var(--status-error)] transition-colors duration-150 hover:bg-[var(--status-error)]/10 disabled:opacity-50 md:min-h-[26px]"
            >
              <LogOut className="h-3 w-3" strokeWidth={1.75} />
              <span>Sign Out Others</span>
            </button>
          ) : undefined
        }
      >
        {allDevices.length === 0 ? (
          <div className="py-3 text-xs text-[var(--text-muted)]">
            No registered device sessions yet.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {allDevices.map((dev) => {
              const isCurrent = dev.id === localDeviceId;
              const isRevoked = dev.status === 'revoked';
              return (
                <div
                  key={dev.id}
                  data-testid={`session-device-row-${dev.id}`}
                  className={`flex flex-wrap items-center justify-between gap-2.5 py-3 transition-colors duration-150 ${
                    isCurrent ? 'bg-[var(--bg-active-row)] -mx-2 px-2 rounded-[6px]' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <DevicePlatformTile platform={dev.platform} active={isCurrent} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                          {dev.label}
                        </span>
                        {isCurrent && (
                          <span className="font-mono text-[11px] font-semibold text-[var(--accent)]">
                            This device
                          </span>
                        )}
                        {isRevoked ? (
                          <span className="font-mono text-[11px] font-medium text-[var(--status-error)]">
                            Signed out
                          </span>
                        ) : dev.trusted ? (
                          <span className="font-mono text-[11px] text-[var(--status-success)]">
                            Trusted
                          </span>
                        ) : !isCurrent ? (
                          <span className="font-mono text-[11px] text-[var(--status-warning)]">
                            Unverified
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] tabular-nums text-[var(--text-muted)]">
                        <span>{dev.userAgentSummary || dev.platform}</span>
                        <span>&middot;</span>
                        <span className="font-mono tabular-nums">
                          {dev.fileCount} {dev.fileCount === 1 ? 'file' : 'files'} ({dev.syncMode})
                        </span>
                        <span>&middot;</span>
                        <span>{formatRelativeTime(dev.lastSeenAt)}</span>
                      </div>
                    </div>
                  </div>

                  {!isCurrent && !isRevoked && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!dev.trusted && (
                        <button
                          type="button"
                          disabled={deviceSecurity?.busy}
                          data-testid={`session-trust-btn-${dev.id}`}
                          onClick={() => void handleApproveOne(dev.id, dev.label, dev.sessionId)}
                          className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-50 md:min-h-[26px] md:px-2"
                        >
                          <UserCheck className="h-3 w-3 text-[var(--status-success)]" strokeWidth={1.75} />
                          <span>Trust</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={deviceSecurity?.busy}
                        data-testid={`session-revoke-btn-${dev.id}`}
                        onClick={() => void handleRevokeOne(dev.id, dev.label, dev.sessionId)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--status-error)]/50 px-2.5 py-1 text-[12px] font-medium text-[var(--status-error)] transition-colors duration-150 hover:bg-[var(--status-error)]/10 disabled:opacity-50 md:min-h-[26px] md:px-2"
                      >
                        <LogOut className="h-3 w-3" strokeWidth={1.75} />
                        <span>Revoke</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>

      {/* Account Management */}
      <SettingsSection title="Management">
        <SettingsRow
          label="Sync & File Transfer"
          description="Manage workspace sync mode and cross-device backups"
          control={
            <button
              type="button"
              onClick={onNavigateToSync}
              className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium md:min-h-[28px]"
            >
              <span>Sync &amp; Devices</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          }
        />
        {hasPasswordProvider && authUser.email && onResetPassword && (
          <SettingsRow
            label="Password Reset"
            description="Send a reset link to your account email"
            control={
              <button
                type="button"
                disabled={resetSent}
                onClick={() => void handleSendPasswordReset()}
                className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] px-2.5 py-1 text-xs font-medium disabled:opacity-50 md:min-h-[28px]"
              >
                <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{resetSent ? 'Sent' : 'Reset Link'}</span>
              </button>
            }
          />
        )}
      </SettingsSection>
    </div>
  );
};
