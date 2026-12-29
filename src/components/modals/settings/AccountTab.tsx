import type React from 'react';
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  KeyRound,
  LogIn,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type { UseCloudSyncResult } from '@/hooks/useCloudSync';
import type { UseDeviceSecurityResult } from '@/hooks/useDeviceSecurity';
import type { AuthUser } from '@/services/authService';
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
  cloudSync?: UseCloudSyncResult;
  deviceSecurity?: UseDeviceSecurityResult;
  onNavigateToSync: () => void;
}

export const AccountTab: React.FC<AccountTabProps> = ({
  authUser,
  authConfigured,
  onOpenAuth,
  onSignOut,
  onUpdateDisplayName,
  onResetPassword,
  cloudSync,
  deviceSecurity,
  onNavigateToSync,
}) => {
  const [nameInput, setNameInput] = useState(authUser?.displayName ?? '');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    setNameInput(authUser?.displayName ?? '');
  }, [authUser?.displayName]);

  if (!authUser) {
    return (
      <div className="space-y-4" data-testid="settings-account-panel">
        <SettingsSection
          title="Account & Security"
          description="Sign in to sync files across devices, receive Gmail login alerts, and remotely sign out other sessions."
        >
          <div className="space-y-3 p-4 text-xs">
            <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
              <span>
                {authConfigured
                  ? 'You are not signed in on this device'
                  : 'Firebase Authentication is not configured in this environment'}
              </span>
            </div>
            <p className="leading-5 text-[var(--text-secondary)]">
              {authConfigured
                ? 'Sign in with Google or Email & Password to manage your active devices, get alerted when another device logs in, and sync your workspace.'
                : 'Configure VITE_FIREBASE_* environment variables to enable Google/Email accounts, active session management, and Gmail login alerts.'}
            </p>
            {authConfigured && onOpenAuth && (
              <button
                type="button"
                data-testid="account-signin-btn"
                onClick={onOpenAuth}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--accent)] bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] md:min-h-[34px]"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign In to Your Account</span>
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

  return (
    <div className="space-y-5" data-testid="settings-account-panel">
      {actionMessage && (
        <div
          data-testid="account-action-feedback"
          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--status-success)] px-3 py-2 text-xs text-[var(--status-success)]"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-success) 10%, transparent)' }}
        >
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span>{actionMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            className="text-[11px] underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pending New-Device Login Alerts */}
      {pendingAlerts.length > 0 && (
        <section
          data-testid="account-pending-alerts"
          className="space-y-2.5 rounded-xl border border-[var(--status-warning)] p-3.5"
          style={{ backgroundColor: 'color-mix(in srgb, var(--status-warning) 9%, transparent)' }}
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--status-warning)]">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              {pendingAlerts.length} New Device Sign-In {pendingAlerts.length === 1 ? 'Alert' : 'Alerts'}
            </span>
          </div>
          <div className="space-y-2">
            {pendingAlerts.map((alert) => (
              <div
                key={alert.id}
                data-testid={`pending-alert-card-${alert.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <DevicePlatformTile platform={alert.platform} />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--text-primary)]">
                      {alert.deviceLabel} ({alert.platform})
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-secondary)]">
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
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[var(--status-error)] bg-[var(--status-error)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 md:min-h-[30px]"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>Log Device Out</span>
                  </button>
                  <button
                    type="button"
                    disabled={deviceSecurity?.busy}
                    data-testid={`alert-approve-btn-${alert.id}`}
                    onClick={() =>
                      void handleApproveOne(alert.deviceId, alert.deviceLabel, alert.sessionId, alert.id)
                    }
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[30px]"
                  >
                    <UserCheck className="h-3 w-3 text-[var(--status-success)]" />
                    <span>Keep Signed In</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Profile Identity */}
      <SettingsSection title="Profile & Identity">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex min-w-0 items-center gap-3">
            {authUser.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={authUser.displayName || authUser.email || 'Account avatar'}
                referrerPolicy="no-referrer"
                className="h-11 w-11 shrink-0 rounded-full border border-[var(--border-strong)] object-cover"
              />
            ) : (
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] font-mono text-sm font-semibold text-[var(--accent)]">
                {initials}
              </span>
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {authUser.displayName || authUser.email?.split('@')[0] || 'Signed-In User'}
              </div>
              <div className="truncate font-mono text-xs text-[var(--text-secondary)]">
                {authUser.email || authUser.uid}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {hasGoogleProvider && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-primary)]">
                    <Mail className="h-2.5 w-2.5 text-[var(--accent)]" />
                    <span>Google Account</span>
                  </span>
                )}
                {hasPasswordProvider && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                    <KeyRound className="h-2.5 w-2.5" />
                    <span>Email &amp; Password</span>
                  </span>
                )}
                {authUser.emailVerified && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--status-success)]/40 px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-success)]">
                    <ShieldCheck className="h-2.5 w-2.5" />
                    <span>Verified</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {onSignOut && (
            <button
              type="button"
              data-testid="account-signout-btn"
              onClick={onSignOut}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--status-error)] hover:text-[var(--status-error)] md:min-h-[32px]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>

        {onUpdateDisplayName && (
          <div className="px-4 py-3">
            <form onSubmit={(e) => void handleSaveDisplayName(e)} className="flex flex-wrap items-center gap-2">
              <label htmlFor="account-display-name" className="w-full text-xs font-medium text-[var(--text-secondary)] sm:w-auto sm:min-w-[110px]">
                Display Name
              </label>
              <input
                id="account-display-name"
                type="text"
                data-testid="account-display-name-input"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Your display name"
                className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[16px] text-[var(--text-primary)] md:min-h-[32px] md:text-xs"
              />
              <button
                type="submit"
                disabled={savingName}
                data-testid="account-display-name-save-btn"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[32px]"
              >
                {nameSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />}
                <span>{savingName ? 'Saving...' : 'Save'}</span>
              </button>
            </form>
          </div>
        )}
      </SettingsSection>

      {/* Gmail Login Alert & Notification Controls */}
      <SettingsSection
        title="Sign-In Alerts & Gmail Protection"
        description="Get alerted whenever another device signs into your account, with 1-click remote logout."
      >
        <SettingsSwitchRow
          label="Gmail Alert on New Device Sign-In"
          description={`Emails ${authUser.email ?? 'your account'} with Log Out and Keep Signed In links when a new device logs in`}
          checked={deviceSecurity?.preferences.emailLoginAlerts ?? true}
          testId="account-email-alerts-toggle"
          onToggle={() =>
            void deviceSecurity?.updatePreferences({
              emailLoginAlerts: !(deviceSecurity?.preferences.emailLoginAlerts ?? true),
            })
          }
        />
        <SettingsSwitchRow
          label="In-App Real-Time Security Banner"
          description="Immediately notifies already signed-in devices when a second device accesses your account"
          checked={deviceSecurity?.preferences.inAppLoginAlerts ?? true}
          testId="account-inapp-alerts-toggle"
          onToggle={() =>
            void deviceSecurity?.updatePreferences({
              inAppLoginAlerts: !(deviceSecurity?.preferences.inAppLoginAlerts ?? true),
            })
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[11px]">
          <span className="text-[var(--text-secondary)]">Server Outbound Mail Transport</span>
          {deviceSecurity?.serverStatus.emailConfigured ? (
            <span
              data-testid="account-mail-status-ready"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--status-success)]/40 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--status-success)]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-success)]" />
              <span>
                Active ({deviceSecurity.serverStatus.emailProvider === 'smtp' ? 'Gmail SMTP' : 'Resend API'})
              </span>
            </span>
          ) : (
            <span
              data-testid="account-mail-status-unconfigured"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--status-warning)]/50 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--status-warning)]"
              title="Set SMTP_USER + SMTP_PASS (Google App Password) or RESEND_API_KEY in server .env / Render"
            >
              <AlertTriangle className="h-3 w-3" />
              <span>In-App Active · Add SMTP_USER/SMTP_PASS for Gmail</span>
            </span>
          )}
        </div>
      </SettingsSection>

      {/* Active Devices & Sessions (21st.dev @f0rextasy/session-list inspired) */}
      <SettingsSection
        title={`Active Devices & Sessions (${allDevices.length})`}
        description="Remotely sign out any unrecognized phone, tablet, or computer."
        action={
          activeOtherDevices.length > 0 ? (
            <button
              type="button"
              disabled={deviceSecurity?.busy}
              data-testid="account-revoke-all-btn"
              onClick={() => void handleRevokeAllOthers()}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-[var(--status-error)]/50 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-50 md:min-h-[26px]"
            >
              <LogOut className="h-3 w-3" />
              <span>Sign Out All Others</span>
            </button>
          ) : undefined
        }
      >
        {allDevices.length === 0 ? (
          <div className="p-4 text-xs text-[var(--text-muted)]">
            No registered device sessions found yet.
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
                  className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${
                    isCurrent ? 'bg-[var(--bg-active-row)]/50' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <DevicePlatformTile platform={dev.platform} active={isCurrent} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {dev.label}
                        </span>
                        {isCurrent && (
                          <span className="rounded border border-[var(--accent)]/50 bg-[var(--bg-active-row)] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                            This Device
                          </span>
                        )}
                        {isRevoked ? (
                          <span className="rounded border border-[var(--status-error)]/50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--status-error)]">
                            Signed Out
                          </span>
                        ) : dev.trusted ? (
                          <span className="rounded border border-[var(--status-success)]/40 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--status-success)]">
                            Trusted
                          </span>
                        ) : !isCurrent ? (
                          <span className="rounded border border-[var(--status-warning)]/40 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--status-warning)]">
                            Unverified
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-muted)]">
                        <span>{dev.userAgentSummary || dev.platform}</span>
                        <span>&middot;</span>
                        <span className="font-mono tabular-nums">
                          {dev.fileCount} {dev.fileCount === 1 ? 'file' : 'files'} ({dev.syncMode})
                        </span>
                        <span>&middot;</span>
                        <span>Active {formatRelativeTime(dev.lastSeenAt)}</span>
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
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[28px]"
                        >
                          <UserCheck className="h-3 w-3 text-[var(--status-success)]" />
                          <span>Trust</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={deviceSecurity?.busy}
                        data-testid={`session-revoke-btn-${dev.id}`}
                        onClick={() => void handleRevokeOne(dev.id, dev.label, dev.sessionId)}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-dashed border-[var(--status-error)]/60 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-[var(--status-error)] hover:bg-[var(--status-error)]/10 disabled:opacity-50 md:min-h-[28px]"
                      >
                        <LogOut className="h-3 w-3" />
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

      {/* Account Management & Workspace Links */}
      <SettingsSection title="Account Management">
        <SettingsRow
          label="Cross-Device Sync & Backup"
          description="Transfer files cleanly between Windows, Android, and your Shared Workspace"
          control={
            <button
              type="button"
              onClick={onNavigateToSync}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
            >
              <span>Open Sync &amp; Devices</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          }
        />
        {hasPasswordProvider && authUser.email && onResetPassword && (
          <SettingsRow
            label="Account Password"
            description="Send a Firebase password reset link to your email address"
            control={
              <button
                type="button"
                disabled={resetSent}
                onClick={() => void handleSendPasswordReset()}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[30px]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{resetSent ? 'Reset Email Sent' : 'Send Reset Link'}</span>
              </button>
            }
          />
        )}
      </SettingsSection>
    </div>
  );
};
