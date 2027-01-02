import type React from 'react';
import { Check, LogOut, Settings, ShieldAlert } from 'lucide-react';
import type { LoginAlertRecord } from '@/services/securityService';

export interface SecurityAlertBannerProps {
  alerts: LoginAlertRecord[];
  busy?: boolean;
  onRevoke: (alert: LoginAlertRecord) => void | Promise<void>;
  onApprove: (alert: LoginAlertRecord) => void | Promise<void>;
  onOpenAccountSettings: () => void;
}

export const SecurityAlertBanner: React.FC<SecurityAlertBannerProps> = ({
  alerts,
  busy = false,
  onRevoke,
  onApprove,
  onOpenAccountSettings,
}) => {
  if (alerts.length === 0) return null;

  const latestAlert = alerts.reduce(
    (latest, current) => (current.createdAt > latest.createdAt ? current : latest),
    alerts[0]
  );
  const extraCount = alerts.length - 1;

  const metaParts = [
    latestAlert.platform,
    latestAlert.userAgentSummary,
    latestAlert.ipMasked ? `IP ${latestAlert.ipMasked}` : null,
  ].filter((part): part is string => Boolean(part?.trim()));

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="security-alert-banner"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--status-warning) 8%, var(--bg-surface))',
        borderColor: 'color-mix(in srgb, var(--status-warning) 36%, var(--border-subtle))',
        borderLeftWidth: '2px',
        borderLeftColor: 'var(--status-warning)',
      }}
      className="relative z-30 flex w-full shrink-0 flex-col gap-2 border border-r-0 border-t-0 px-3 py-2 text-xs text-[var(--text-primary)] lg:rounded-[10px] lg:border lg:px-3.5 md:flex-row md:items-center md:justify-between md:gap-3 md:py-1.5"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          style={{
            color: 'var(--status-warning)',
            backgroundColor: 'color-mix(in srgb, var(--status-warning) 14%, var(--bg-surface))',
            borderColor: 'color-mix(in srgb, var(--status-warning) 44%, var(--border-subtle))',
          }}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border px-1.5 py-0.5 text-[11.5px] font-medium leading-none"
        >
          <ShieldAlert className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>New sign-in</span>
          {extraCount > 0 && (
            <span className="font-mono tabular-nums">+{extraCount}</span>
          )}
        </span>

        <div className="min-w-0 flex-1 break-words leading-[1.45]">
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
            {latestAlert.deviceLabel}
          </span>
          {metaParts.length > 0 && (
            <span className="ml-1.5 text-[12px] text-[var(--text-secondary)]">
              {metaParts.join(' · ')}
            </span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="security-banner-revoke-btn"
          disabled={busy}
          onClick={() => void onRevoke(latestAlert)}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--status-error)] bg-[var(--status-error)] px-2.5 py-1 text-[12px] font-semibold text-[var(--accent-fg)] transition-opacity duration-150 hover:opacity-90 focus:outline-none focus:ring-1 focus:ring-[var(--status-error)] disabled:cursor-not-allowed disabled:opacity-55 md:h-7 md:min-h-0"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>Log Device Out</span>
        </button>

        <button
          type="button"
          data-testid="security-banner-approve-btn"
          disabled={busy}
          onClick={() => void onApprove(latestAlert)}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 md:h-7 md:min-h-0"
        >
          <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>Keep Signed In</span>
        </button>

        <button
          type="button"
          data-testid="security-banner-settings-btn"
          onClick={onOpenAccountSettings}
          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[6px] border border-transparent px-2 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] md:h-7 md:min-h-0"
        >
          <Settings className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>Account Settings</span>
        </button>
      </div>
    </div>
  );
};
