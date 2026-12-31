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
      <div className="v3-glass-modal w-full max-w-[min(460px,calc(100vw-24px))] rounded-2xl border border-[var(--border-subtle)] p-6 sm:p-7">
        <div className="flex flex-col items-center text-center">
          <div
            className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border"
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
            className="mb-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wider"
            style={{
              borderColor: 'color-mix(in srgb, var(--status-warning) 30%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, transparent)',
              color: 'var(--status-warning)',
            }}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
            />
            {checkingOwner ? 'Checking Access' : 'Maintenance Active'}
          </span>

          <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            {checkingOwner ? 'Verifying owner access' : 'Site Under Maintenance'}
          </h1>

          <p className="mt-2 max-w-[38ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            {checkingOwner
              ? 'One moment while we confirm your workspace permissions.'
              : maintenance.message}
          </p>

          {updatedLabel && !checkingOwner && (
            <p className="mt-3 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
              Updated {updatedLabel}
            </p>
          )}
        </div>

        {!checkingOwner && (
          <div className="mt-6 flex flex-col gap-2.5 border-t border-[var(--border-subtle)] pt-5">
            <button
              type="button"
              data-testid="maintenance-retry-btn"
              onClick={() => void onRetry()}
              className="v3-glass-btn inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 sm:min-h-[38px]"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>Check Again</span>
            </button>

            {isSignedIn ? (
              <div className="flex flex-col items-center gap-2 pt-1">
                {userEmail && (
                  <p className="max-w-full truncate text-[11px] text-[var(--text-muted)]">
                    Signed in as {userEmail}
                  </p>
                )}
                {onSignOut && (
                  <button
                    type="button"
                    data-testid="maintenance-signout-btn"
                    onClick={onSignOut}
                    className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]"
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
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]"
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
