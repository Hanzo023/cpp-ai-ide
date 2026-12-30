import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  validateAccountPassword,
  validateLoginEmail,
  type AuthUser,
} from '@/services/authService';

export type AuthModalMode = 'signin' | 'signup' | 'forgot';

const VERIFICATION_RESEND_COOLDOWN_SEC = 30;

export interface AuthModalProps {
  open: boolean;
  gateMode?: boolean;
  onClose?: () => void;
  configured: boolean;
  isNative: boolean;
  loading?: boolean;
  error: string | null;
  user?: AuthUser | null;
  rememberMe?: boolean;
  onChangeRememberMe?: (next: boolean) => void;
  onSignIn: (email: string, password: string) => Promise<boolean>;
  onSignUp: (email: string, password: string) => Promise<boolean>;
  onSignInGoogle: () => Promise<boolean>;
  onResetPassword: (email: string) => Promise<boolean>;
  onResendVerification?: () => Promise<boolean>;
  onRefreshVerification?: () => Promise<boolean>;
  onSignOut?: () => Promise<void> | void;
  onClearError: () => void;
  announcementBanner?: React.ReactNode;
  notice?: string | null;
  onDismissNotice?: () => void;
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
  user = null,
  rememberMe: controlledRememberMe,
  onChangeRememberMe,
  onSignIn,
  onSignUp,
  onSignInGoogle,
  onResetPassword,
  onResendVerification,
  onRefreshVerification,
  onSignOut,
  onClearError,
  announcementBanner,
  notice,
  onDismissNotice,
}) => {
  const [mode, setMode] = useState<AuthModalMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localRememberMe, setLocalRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [verificationStatusMessage, setVerificationStatusMessage] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const tiltRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);

  const verificationPending = Boolean(user && !user.emailVerified);
  const effectiveGateMode = gateMode || verificationPending;
  const effectiveRememberMe =
    typeof controlledRememberMe === 'boolean' ? controlledRememberMe : localRememberMe;

  const handleToggleRememberMe = (next: boolean) => {
    setLocalRememberMe(next);
    onChangeRememberMe?.(next);
  };

  const resetTilt = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingPointerRef.current = null;
    const node = tiltRef.current;
    if (!node) return;
    node.dataset.tilting = 'false';
    node.style.setProperty('--tilt-rx', '0deg');
    node.style.setProperty('--tilt-ry', '0deg');
    node.style.setProperty('--glare-opacity', '0');
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const isTiltDisabled = useCallback((): boolean => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return true;
    if (
      document.documentElement.classList.contains('solid-mode') ||
      document.documentElement.classList.contains('reduced-motion')
    ) {
      return true;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const handleCardPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'mouse' || isTiltDisabled()) return;
      const node = tiltRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
      pendingPointerRef.current = { x: nx, y: ny };
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const pt = pendingPointerRef.current;
        const target = tiltRef.current;
        if (!pt || !target) return;
        const rx = (-pt.y * 5.5).toFixed(2);
        const ry = (pt.x * 5.5).toFixed(2);
        const gx = ((pt.x + 1) * 50).toFixed(1);
        const gy = ((pt.y + 1) * 50).toFixed(1);
        target.dataset.tilting = 'true';
        target.style.setProperty('--tilt-rx', `${rx}deg`);
        target.style.setProperty('--tilt-ry', `${ry}deg`);
        target.style.setProperty('--glare-x', `${gx}%`);
        target.style.setProperty('--glare-y', `${gy}%`);
        target.style.setProperty('--glare-opacity', '1');
      });
    },
    [isTiltDisabled]
  );

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setResetSent(false);
    setVerificationStatusMessage(null);
    onClearError();
  }, [open, onClearError]);

  useEffect(() => {
    if (!open || effectiveGateMode || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, effectiveGateMode, onClose]);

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
      if (ok && !effectiveGateMode) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerification = async () => {
    if (!onRefreshVerification || busy) return;
    setLocalError(null);
    setVerificationStatusMessage(null);
    setSubmitting(true);
    try {
      const verified = await onRefreshVerification();
      if (!verified) {
        setVerificationStatusMessage(
          'Your email is still pending verification. Click the link in your inbox (or spam folder), then press Continue again.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!onResendVerification || busy || resendCooldown > 0) return;
    setLocalError(null);
    setVerificationStatusMessage(null);
    setSubmitting(true);
    try {
      const ok = await onResendVerification();
      if (ok) {
        setResendCooldown(VERIFICATION_RESEND_COOLDOWN_SEC);
        setVerificationStatusMessage(
          `Verification link sent to ${user?.email ?? 'your email'}. Check your inbox and spam folder.`
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerificationSignOut = async () => {
    if (!onSignOut || busy) return;
    setLocalError(null);
    setVerificationStatusMessage(null);
    setSubmitting(true);
    try {
      await onSignOut();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetSent(false);

    const trimmedEmail = email.trim();
    const emailValidation = validateLoginEmail(trimmedEmail);
    if (!emailValidation.valid) {
      setLocalError(emailValidation.reason ?? 'Enter a valid email address.');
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

    const passwordValidation = validateAccountPassword(trimmedEmail, password);
    if (!passwordValidation.valid) {
      setLocalError(passwordValidation.reason ?? 'Enter a valid password.');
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
      if (ok && mode === 'signup') {
        setResendCooldown(VERIFICATION_RESEND_COOLDOWN_SEC);
      }
      if (ok && !effectiveGateMode) {
        onClose?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError ?? error;

  const headingText = verificationPending
    ? 'Verify your email'
    : mode === 'signin'
      ? 'Welcome back'
      : mode === 'signup'
        ? 'Create your account'
        : 'Reset your password';

  const subtitle = verificationPending
    ? 'Confirm your email address before entering the workspace.'
    : mode === 'signin'
      ? 'Sign in to your workspace.'
      : mode === 'signup'
        ? 'Sync your C++ projects across devices.'
        : 'Enter your email for a secure reset link.';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={headingText}
      data-testid="auth-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
    >
      {/* Liquid silk/ribbon backdrop (unmounts completely when closed) */}
      {effectiveGateMode ? (
        <div
          aria-hidden="true"
          data-testid="auth-aurora-bg"
          className="v3-vesper-bg absolute inset-0"
        />
      ) : (
        <>
          <div
            aria-hidden="true"
            data-testid="auth-aurora-bg"
            className="v3-vesper-bg absolute inset-0 opacity-95"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close sign-in backdrop"
            className="absolute inset-0 cursor-default border-0 bg-transparent p-0"
            onClick={onClose}
          />
        </>
      )}

      {/* 3D Tilt Stage */}
      <div className="v3-vesper-stage relative z-10 flex w-full max-w-[min(448px,calc(100vw-24px))] flex-col gap-2.5">
        {announcementBanner && <div className="w-full">{announcementBanner}</div>}
        <div
          ref={tiltRef}
          data-tilting="false"
          onPointerMove={handleCardPointerMove}
          onPointerLeave={resetTilt}
          className="v3-vesper-tilt v3-panel-enter w-full"
        >
          {/* Outer machined chamfered bezel */}
          <div className="v3-vesper-card">
            {/* Inner frosted ice-glass pane */}
            <div className="v3-vesper-card-inner flex max-h-[90dvh] flex-col text-[var(--text-primary)]">
              <div aria-hidden="true" className="v3-vesper-glare" />

              {/* Double-bezel interior padding */}
              <div className="relative z-10 min-h-0 flex-1 overflow-y-auto p-2.5 sm:p-3">
                <div className="v3-vesper-frame space-y-4 p-4 sm:p-5">
                  {/* Brand Row + Optional Close (never rendered in gate or verification state) */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] font-mono text-[10px] font-bold text-[var(--accent)]">
                        C++
                      </span>
                      <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--text-secondary)]">
                        C++ AI Studio
                      </span>
                    </div>
                    {!effectiveGateMode && onClose && (
                      <button
                        type="button"
                        aria-label="Close sign-in dialog"
                        data-testid="auth-close-btn"
                        onClick={onClose}
                        className="v3-interactive inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:w-7 md:min-h-0 md:min-w-0"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {/* Editorial Serif/Sans Heading */}
                  <div className="space-y-1">
                    <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                      {verificationPending ? (
                        <>
                          Verify your{' '}
                          <em
                            className="font-serif font-normal italic"
                            style={{ color: 'var(--vesper-serif-tint)' }}
                          >
                            email
                          </em>
                        </>
                      ) : mode === 'signin' ? (
                        <>
                          Welcome{' '}
                          <em
                            className="font-serif font-normal italic"
                            style={{ color: 'var(--vesper-serif-tint)' }}
                          >
                            back
                          </em>
                        </>
                      ) : mode === 'signup' ? (
                        <>
                          Create your{' '}
                          <em
                            className="font-serif font-normal italic"
                            style={{ color: 'var(--vesper-serif-tint)' }}
                          >
                            account
                          </em>
                        </>
                      ) : (
                        <>
                          Reset your{' '}
                          <em
                            className="font-serif font-normal italic"
                            style={{ color: 'var(--vesper-serif-tint)' }}
                          >
                            password
                          </em>
                        </>
                      )}
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">{subtitle}</p>
                  </div>

                  {verificationPending ? (
                    /* Dedicated Non-Bypassable Email Verification Gate */
                    <div className="space-y-3.5 text-xs" data-testid="auth-verification-gate">
                      <div className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)]/80 p-3.5 space-y-2">
                        <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                          <MailCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                          <span>Verification Required</span>
                        </div>
                        <p className="text-[11.5px] leading-5 text-[var(--text-secondary)]">
                          We sent a verification link to{' '}
                          <strong
                            data-testid="auth-verification-email"
                            className="font-mono text-[var(--text-primary)]"
                          >
                            {user?.email ?? 'your email address'}
                          </strong>
                          . Open your inbox (and spam folder) and click the verification link before
                          using the IDE.
                        </p>
                      </div>

                      {displayedError && (
                        <div
                          role="alert"
                          data-testid="auth-error-banner"
                          className="flex items-start gap-2 rounded-md border border-[var(--status-error)] bg-[var(--bg-canvas)]/80 px-2.5 py-2 text-[11px] text-[var(--status-error)]"
                        >
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{displayedError}</span>
                        </div>
                      )}

                      {verificationStatusMessage && (
                        <div
                          role="status"
                          aria-live="polite"
                          data-testid="auth-verification-status"
                          className="flex items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 px-2.5 py-2 text-[11px] text-[var(--text-primary)]"
                        >
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          <span>{verificationStatusMessage}</span>
                        </div>
                      )}

                      <div className="space-y-2">
                        <button
                          type="button"
                          data-testid="auth-verify-continue-btn"
                          disabled={busy || !onRefreshVerification}
                          onClick={() => void handleCheckVerification()}
                          className="v3-vesper-cta inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[38px]"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>I&apos;ve Verified — Continue</span>
                        </button>

                        <button
                          type="button"
                          data-testid="auth-resend-verification-btn"
                          disabled={busy || resendCooldown > 0 || !onResendVerification}
                          onClick={() => void handleResendVerification()}
                          className="v3-interactive inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[36px]"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          <span>
                            {resendCooldown > 0
                              ? `Resend Verification Email (${resendCooldown}s)`
                              : 'Resend Verification Email'}
                          </span>
                        </button>

                        <button
                          type="button"
                          data-testid="auth-verify-signout-btn"
                          disabled={busy || !onSignOut}
                          onClick={() => void handleVerificationSignOut()}
                          className="v3-interactive inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--status-error)] hover:text-[var(--status-error)] disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[34px]"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Sign Out</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Understated Mode Switcher Tabs (preserves data-testid contract) */}
                      {mode !== 'forgot' && (
                        <div className="grid grid-cols-2 gap-1 rounded-md border border-[var(--border-subtle)] p-0.5">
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
                                className={`min-h-[44px] rounded px-3 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[32px] ${
                                  active
                                    ? 'border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                                    : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {tab.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Body */}
                      <div className="space-y-3.5 text-xs">
                        {!configured && (
                          <div
                            data-testid="auth-unconfigured-notice"
                            className="flex items-start gap-2 rounded-md border border-[var(--status-warning)] bg-[var(--bg-canvas)]/80 p-2.5 text-[var(--text-secondary)]"
                          >
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--text-primary)]">
                                Firebase Auth is not configured
                              </div>
                              <div className="mt-0.5 text-[11px]">
                                Add <code className="font-mono">VITE_FIREBASE_API_KEY</code>,{' '}
                                <code className="font-mono">VITE_FIREBASE_AUTH_DOMAIN</code>, and{' '}
                                <code className="font-mono">VITE_FIREBASE_PROJECT_ID</code> to
                                enable sign-in.
                              </div>
                            </div>
                          </div>
                        )}

                        {notice && (
                          <div
                            role="status"
                            aria-live="polite"
                            data-testid="auth-revoked-notice"
                            style={{
                              backgroundColor:
                                'color-mix(in srgb, var(--status-warning) 10%, var(--bg-canvas))',
                              borderColor:
                                'color-mix(in srgb, var(--status-warning) 52%, var(--border-subtle))',
                            }}
                            className="flex items-start gap-2 rounded-md border p-2.5 text-[var(--text-primary)]"
                          >
                            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[var(--text-primary)]">
                                Session ended remotely
                              </div>
                              <div className="mt-0.5 text-[11px] leading-4 text-[var(--text-secondary)]">
                                {notice}
                              </div>
                            </div>
                            {onDismissNotice && (
                              <button
                                type="button"
                                aria-label="Dismiss security notice"
                                data-testid="auth-revoked-notice-dismiss-btn"
                                onClick={onDismissNotice}
                                className="-mr-1.5 -mt-1.5 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:min-h-0 md:w-6 md:min-w-0"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {mode !== 'forgot' && (
                          <div
                            data-testid="auth-security-notice"
                            style={{
                              backgroundColor:
                                'color-mix(in srgb, var(--status-warning) 9%, var(--bg-canvas))',
                              borderColor:
                                'color-mix(in srgb, var(--status-warning) 48%, var(--border-subtle))',
                            }}
                            className="flex items-start gap-2 rounded-md border p-2.5 text-[11px] leading-4 text-[var(--text-secondary)]"
                          >
                            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
                            <div className="min-w-0 space-y-1">
                              <p className="font-medium text-[var(--text-primary)]">
                                Never enter your real email or Google account password here — use a
                                unique password created only for C++ AI Studio, or sign in with
                                Google.
                              </p>
                              <p>
                                Only verified, real email addresses (no temporary/disposable emails)
                                can access the workspace.
                              </p>
                            </div>
                          </div>
                        )}

                        <form
                          onSubmit={(e) => void handleSubmit(e)}
                          className="space-y-3"
                          noValidate
                        >
                          <div className="space-y-1.5">
                            <label
                              htmlFor="auth-email-input"
                              className="block text-[11px] font-medium text-[var(--text-secondary)]"
                            >
                              Email
                            </label>
                            <div className="relative flex items-center">
                              <Mail className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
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
                                className="v3-vesper-field min-h-[44px] w-full rounded-md border pl-9 pr-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-55 md:min-h-[38px] md:text-xs"
                              />
                            </div>
                          </div>

                          {mode !== 'forgot' && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label
                                  htmlFor="auth-password-input"
                                  className="block text-[11px] font-medium text-[var(--text-secondary)]"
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
                                <Lock className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
                                <input
                                  id="auth-password-input"
                                  data-testid="auth-password-input"
                                  type={showPassword ? 'text' : 'password'}
                                  autoComplete={
                                    mode === 'signin' ? 'current-password' : 'new-password'
                                  }
                                  disabled={!configured || busy}
                                  value={password}
                                  onChange={(e) => setPassword(e.target.value)}
                                  placeholder={
                                    mode === 'signin'
                                      ? 'Your unique C++ AI Studio password'
                                      : 'Unique password (8–128 characters)'
                                  }
                                  className="v3-vesper-field min-h-[44px] w-full rounded-md border pl-9 pr-11 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-55 md:min-h-[38px] md:text-xs"
                                />
                                <button
                                  type="button"
                                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                                  onClick={() => setShowPassword((prev) => !prev)}
                                  className="absolute right-0 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] md:min-h-[38px] md:min-w-[38px]"
                                >
                                  {showPassword ? (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          )}

                          {mode === 'signup' && (
                            <div className="space-y-1.5">
                              <label
                                htmlFor="auth-confirm-password-input"
                                className="block text-[11px] font-medium text-[var(--text-secondary)]"
                              >
                                Confirm Password
                              </label>
                              <div className="relative flex items-center">
                                <Lock className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--text-muted)]" />
                                <input
                                  id="auth-confirm-password-input"
                                  data-testid="auth-confirm-password-input"
                                  type={showPassword ? 'text' : 'password'}
                                  autoComplete="new-password"
                                  disabled={!configured || busy}
                                  value={confirmPassword}
                                  onChange={(e) => setConfirmPassword(e.target.value)}
                                  placeholder="Re-enter password"
                                  className="v3-vesper-field min-h-[44px] w-full rounded-md border pl-9 pr-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-55 md:min-h-[38px] md:text-xs"
                                />
                              </div>
                            </div>
                          )}

                          {mode !== 'forgot' && (
                            <label
                              htmlFor="auth-remember-me-toggle"
                              className="flex cursor-pointer items-start gap-2 rounded-md px-0.5 py-0.5 text-[11px] text-[var(--text-secondary)] select-none"
                            >
                              <input
                                id="auth-remember-me-toggle"
                                data-testid="auth-remember-me-toggle"
                                type="checkbox"
                                disabled={!configured || busy}
                                checked={effectiveRememberMe}
                                onChange={(e) => handleToggleRememberMe(e.target.checked)}
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border border-[var(--border-strong)] accent-[var(--accent)]"
                              />
                              <span className="leading-4">
                                <span className="font-medium text-[var(--text-primary)]">
                                  Keep me signed in on this device
                                </span>{' '}
                                <span className="text-[var(--text-muted)]">
                                  (uncheck on shared or lab computers)
                                </span>
                              </span>
                            </label>
                          )}

                          {displayedError && (
                            <div
                              role="alert"
                              data-testid="auth-error-banner"
                              className="flex items-start gap-2 rounded-md border border-[var(--status-error)] bg-[var(--bg-canvas)]/80 px-2.5 py-2 text-[11px] text-[var(--status-error)]"
                            >
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{displayedError}</span>
                            </div>
                          )}

                          {resetSent && (
                            <div
                              data-testid="auth-reset-success"
                              className="flex items-start gap-2 rounded-md border border-[var(--status-success)] bg-[var(--bg-canvas)]/80 px-2.5 py-2 text-[11px] text-[var(--status-success)]"
                            >
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                Password reset email sent. Check your inbox (and spam folder).
                              </span>
                            </div>
                          )}

                          <button
                            type="submit"
                            data-testid="auth-submit-btn"
                            disabled={!configured || busy}
                            className="v3-vesper-cta inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[38px]"
                          >
                            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            <span>
                              {mode === 'signin'
                                ? 'Sign in'
                                : mode === 'signup'
                                  ? 'Create account'
                                  : 'Send reset link'}
                            </span>
                            {!busy && <ArrowRight className="h-3.5 w-3.5" />}
                          </button>

                          {mode === 'forgot' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => switchMode('signin')}
                              className="v3-interactive min-h-[44px] w-full rounded-md border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[34px]"
                            >
                              Back to Sign In
                            </button>
                          )}
                        </form>

                        {mode !== 'forgot' && (
                          <>
                            <div className="flex items-center gap-2.5 pt-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-muted)]">
                              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                              <span>OR CONTINUE WITH</span>
                              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
                            </div>

                            <div className="space-y-1.5">
                              <button
                                type="button"
                                data-testid="auth-google-btn"
                                disabled={!configured || busy || isNative}
                                onClick={() => void handleGoogleClick()}
                                className="v3-interactive inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-55 md:min-h-[38px]"
                              >
                                <GoogleGlyph />
                                <span>Continue with Google</span>
                              </button>
                              {isNative && (
                                <p className="text-[11px] text-[var(--text-muted)]">
                                  Google popup sign-in is disabled inside the Android APK WebView.
                                  Use Email &amp; Password above, or open the web app in your mobile
                                  browser.
                                </p>
                              )}
                            </div>

                            <div className="border-t border-[var(--border-subtle)] pt-3 text-center text-[11px] text-[var(--text-secondary)]">
                              {mode === 'signin' ? (
                                <>
                                  New to C++ AI Studio?{' '}
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => switchMode('signup')}
                                    className="font-semibold text-[var(--text-primary)] underline underline-offset-2 hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    Sign up
                                  </button>
                                </>
                              ) : (
                                <>
                                  Already have an account?{' '}
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => switchMode('signin')}
                                    className="font-semibold text-[var(--text-primary)] underline underline-offset-2 hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    Sign in
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
