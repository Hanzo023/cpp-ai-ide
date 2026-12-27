import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, Lock, Mail, X } from 'lucide-react';

export type AuthModalMode = 'signin' | 'signup' | 'forgot';

export interface AuthModalProps {
  open: boolean;
  gateMode?: boolean;
  onClose?: () => void;
  configured: boolean;
  isNative: boolean;
  loading?: boolean;
  error: string | null;
  onSignIn: (email: string, password: string) => Promise<boolean>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onSignInGoogle: () => Promise<boolean>;
  onResetPassword: (email: string) => Promise<boolean>;
  onClearError: () => void;
}

const GoogleGlyph: React.FC = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
    <path
      fill="currentColor"
      d="M21.35 11.1h-9.18v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
    />
  </svg>
);

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  gateMode = false,
  onClose,
  configured,
  isNative,
  loading = false,
  error,
  onSignIn,
  onSignUp,
  onSignInGoogle,
  onResetPassword,
  onClearError,
}) => {
  const [mode, setMode] = useState<AuthModalMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setResetSent(false);
    onClearError();
  }, [open, onClearError]);

  useEffect(() => {
    if (!open || gateMode || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, gateMode, onClose]);

  if (!open) return null;

  const busy = submitting || loading;

  const switchMode = (next: AuthModalMode) => {
    if (busy) return;
    setMode(next);
    setLocalError(null);
    setResetSent(false);
    onClearError();
  };

  const handleGoogleClick = async () => {
    setLocalError(null);
    setResetSent(false);
    setSubmitting(true);
    try {
      const ok = await onSignInGoogle();
      if (ok && !gateMode) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetSent(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Enter a valid email address.');
      return;
    }

    if (mode === 'forgot') {
      setSubmitting(true);
      try {
        const ok = await onResetPassword(trimmedEmail);
        if (ok) {
          setResetSent(true);
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'signin') {
      if (!password) {
        setLocalError('Enter your password.');
        return;
      }
    } else if (password.length < 8) {
      setLocalError('Password must be at least 8 characters long.');
      return;
    }

    if (mode === 'signup' && password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const ok =
        mode === 'signin'
          ? await onSignIn(trimmedEmail, password)
          : await onSignUp(trimmedEmail, password);
      if (ok && !gateMode) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError ?? error;

  const heading =
    mode === 'signin'
      ? 'Sign in to C++ AI Studio'
      : mode === 'signup'
        ? 'Create your account'
        : 'Reset your password';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      data-testid="auth-modal"
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 ${
        gateMode ? 'bg-[var(--bg-canvas)]' : ''
      }`}
    >
      {!gateMode && (
        <div
          className="absolute inset-0"
          style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 72%, transparent)' }}
          onClick={onClose}
        />
      )}

      <div className="relative z-10 flex max-h-[90dvh] w-full max-w-[min(420px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[10px] font-bold text-[var(--accent)]">
              C++
            </span>
            <h2 className="truncate text-sm font-semibold">{heading}</h2>
          </div>
          {!gateMode && onClose && (
            <button
              type="button"
              aria-label="Close sign-in dialog"
              data-testid="auth-close-btn"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:w-7 md:min-h-0 md:min-w-0"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Mode Tabs */}
        {mode !== 'forgot' && (
          <div className="grid shrink-0 grid-cols-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            {(
              [
                { id: 'signin', label: 'Sign In' },
                { id: 'signup', label: 'Create Account' },
              ] as Array<{ id: AuthModalMode; label: string }>
            ).map((tab) => {
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`auth-tab-${tab.id}`}
                  disabled={busy}
                  onClick={() => switchMode(tab.id)}
                  className={`relative min-h-[44px] px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[38px] ${
                    active
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {!configured && (
            <div
              data-testid="auth-unconfigured-notice"
              className="flex items-start gap-2 rounded border border-[var(--status-warning)] bg-[var(--bg-canvas)] p-2.5 text-[var(--text-secondary)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
              <div className="min-w-0">
                <div className="font-medium text-[var(--text-primary)]">
                  Firebase Auth is not configured
                </div>
                <div className="mt-0.5 text-[11px]">
                  Add <code className="font-mono">VITE_FIREBASE_API_KEY</code>,{' '}
                  <code className="font-mono">VITE_FIREBASE_AUTH_DOMAIN</code>, and{' '}
                  <code className="font-mono">VITE_FIREBASE_PROJECT_ID</code> to enable sign-in.
                </div>
              </div>
            </div>
          )}

          {mode !== 'forgot' && (
            <>
              <div className="space-y-1.5">
                <button
                  type="button"
                  data-testid="auth-google-btn"
                  disabled={!configured || busy || isNative}
                  onClick={() => void handleGoogleClick()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <GoogleGlyph />
                  <span>Continue with Google</span>
                </button>
                {isNative && (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Google popup sign-in is disabled inside the Android APK WebView. Use Email &amp;
                    Password below, or open the web app in your mobile browser.
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                <span>or use email</span>
                <span className="h-px flex-1 bg-[var(--border-subtle)]" />
              </div>
            </>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
            <div className="space-y-1">
              <label htmlFor="auth-email-input" className="block font-medium text-[var(--text-primary)]">
                Email
              </label>
              <div className="relative flex items-center">
                <Mail className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  id="auth-email-input"
                  data-testid="auth-email-input"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={!configured || busy}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="min-h-[44px] w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 md:min-h-[36px] md:text-xs"
                />
              </div>
            </div>

            {mode !== 'forgot' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="auth-password-input"
                    className="block font-medium text-[var(--text-primary)]"
                  >
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      data-testid="auth-forgot-link"
                      disabled={busy}
                      onClick={() => switchMode('forgot')}
                      className="min-h-[32px] text-[11px] font-medium text-[var(--accent)] hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline md:min-h-0"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative flex items-center">
                  <Lock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <input
                    id="auth-password-input"
                    data-testid="auth-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    disabled={!configured || busy}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signin' ? 'Enter your password' : 'At least 8 characters'}
                    className="min-h-[44px] w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] pl-8 pr-10 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 md:min-h-[36px] md:text-xs"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] md:min-h-[36px] md:min-w-[36px]"
                  >
                    {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'signup' && (
              <div className="space-y-1">
                <label
                  htmlFor="auth-confirm-password-input"
                  className="block font-medium text-[var(--text-primary)]"
                >
                  Confirm Password
                </label>
                <div className="relative flex items-center">
                  <Lock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <input
                    id="auth-confirm-password-input"
                    data-testid="auth-confirm-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    disabled={!configured || busy}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="min-h-[44px] w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] pl-8 pr-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 md:min-h-[36px] md:text-xs"
                  />
                </div>
              </div>
            )}

            {displayedError && (
              <div
                role="alert"
                data-testid="auth-error-banner"
                className="flex items-start gap-2 rounded border border-[var(--status-error)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px] text-[var(--status-error)]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{displayedError}</span>
              </div>
            )}

            {resetSent && (
              <div
                data-testid="auth-reset-success"
                className="flex items-start gap-2 rounded border border-[var(--status-success)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px] text-[var(--status-success)]"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Password reset email sent. Check your inbox (and spam folder).</span>
              </div>
            )}

            <button
              type="submit"
              data-testid="auth-submit-btn"
              disabled={!configured || busy}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded bg-[var(--accent)] px-3 py-2 text-xs font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {mode === 'signin'
                  ? 'Sign In'
                  : mode === 'signup'
                    ? 'Create Account'
                    : 'Send Reset Link'}
              </span>
            </button>

            {mode === 'forgot' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => switchMode('signin')}
                className="min-h-[44px] w-full rounded border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[34px]"
              >
                Back to Sign In
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
