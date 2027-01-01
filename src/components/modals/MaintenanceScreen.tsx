import type React from 'react';
import { Loader2, LogOut, RefreshCw, Shield, Wrench } from 'lucide-react';
import type { MaintenanceState } from '@shared/maintenance';

export interface MaintenanceScreenProps {
  maintenance: MaintenanceState;
  checkingOwner: boolean;
  isSignedIn: boolean;
  userEmail?: string | null;
  onRetry: () => Promise<void> | void;
  onOwnerSignIn?: () => void;
  onSignOut?: () => void;
}

export const MaintenanceScreen: React.FC<MaintenanceScreenProps> = ({
  maintenance,
  checkingOwner,
  isSignedIn,
  userEmail,
  onRetry,
  onOwnerSignIn,
  onSignOut,
}) => {
  const updatedLabel =
    maintenance.updatedAt > 0
      ? new Date(maintenance.updatedAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : null;

  return (
    <div
      role="application"
      data-testid="maintenance-lock-screen"
      className="v3-ambient-shell relative flex h-dvh-screen w-full items-center justify-center overflow-y-auto p-4 text-[var(--text-primary)]"
    >
      <div className="v3-glass-modal v3-panel-enter w-full max-w-[min(460px,calc(100vw-16px))] rounded-[14px] border border-[var(--border-raised)] bg-[var(--bg-surface)] p-6 shadow-overlay">
        <div className="flex flex-col items-center text-center">
          <div
            className="mb-4 flex h-11 w-11 items-center justify-center rounded-[6px] border"
            style={{
              borderColor: 'color-mix(in srgb, var(--status-warning) 35%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)',
              color: 'var(--status-warning)',
            }}
          >
            {checkingOwner ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.8} />
            ) : (
              <Wrench className="h-5 w-5" strokeWidth={1.8} />
            )}
          </div>

          <span
            className="mb-3 inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-0.5 font-mono text-[12px] font-medium uppercase tracking-wide"
            style={{
              borderColor: 'color-mix(in srgb, var(--status-warning) 30%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)',
              color: 'var(--status-warning)',
            }}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
            />
            {checkingOwner ? 'CHECKING' : 'MAINTENANCE'}
          </span>

          <h1 className="font-sans text-[24px] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)]">
            {checkingOwner ? 'Verifying owner access' : 'Site under maintenance'}
          </h1>

          <p className="mt-2 max-w-[40ch] text-[14.5px] leading-[1.55] text-[var(--text-secondary)]">
            {checkingOwner
              ? 'One moment while we confirm your workspace permissions.'
              : maintenance.message}
          </p>

          {updatedLabel && !checkingOwner && (
            <p className="mt-3 font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
              Updated {updatedLabel}
            </p>
          )}
        </div>

        {!checkingOwner && (
          <div className="mt-6 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              data-testid="maintenance-retry-btn"
              onClick={() => void onRetry()}
              className="v3-glass-primary-btn inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[6px] px-4 py-2 text-[13px] font-medium transition-colors duration-150 sm:min-h-[36px]"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Check status</span>
            </button>

            {isSignedIn ? (
              <div className="flex flex-col items-center gap-2 pt-1">
                {userEmail && (
                  <p className="max-w-full truncate text-[12px] text-[var(--text-muted)]">
                    Signed in as {userEmail}
                  </p>
                )}
                {onSignOut && (
                  <button
                    type="button"
                    data-testid="maintenance-signout-btn"
                    onClick={onSignOut}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[36px]"
                  >
                    <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Sign out or switch account</span>
                  </button>
                )}
              </div>
            ) : (
              onOwnerSignIn && (
                <button
                  type="button"
                  data-testid="maintenance-owner-signin-btn"
                  onClick={onOwnerSignIn}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[36px]"
                >
                  <Shield className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Owner Sign In</span>
                </button>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
};
