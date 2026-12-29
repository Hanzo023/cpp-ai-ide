import type React from 'react';
import { useEffect, useState } from 'react';
import { AlertTriangle, Info, Loader2, Megaphone, Trash2, Wrench, X } from 'lucide-react';
import {
  ANNOUNCEMENT_DEFAULT_TTL_MINUTES,
  ANNOUNCEMENT_MAX_ACTIVE,
  ANNOUNCEMENT_MAX_LENGTH,
  type AnnouncementDraft,
  type AnnouncementPayload,
  type AnnouncementSeverity,
} from '@shared/announcements';
import { formatRemainingTime } from '@/components/layout/AnnouncementBanner';

export interface AnnouncementComposerModalProps {
  open: boolean;
  onClose: () => void;
  activeAnnouncements: AnnouncementPayload[];
  busy: boolean;
  error: string | null;
  onClearError: () => void;
  onSend: (draft: AnnouncementDraft) => Promise<void>;
  onRemoveActive: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

const SEVERITY_OPTIONS: Array<{
  id: AnnouncementSeverity;
  label: string;
  tokenVar: string;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'update', label: 'Update Notice', tokenVar: 'var(--accent)', icon: Megaphone },
  { id: 'maintenance', label: 'Maintenance', tokenVar: 'var(--status-warning)', icon: Wrench },
  { id: 'info', label: 'Info', tokenVar: 'var(--accent)', icon: Info },
  { id: 'urgent', label: 'Urgent', tokenVar: 'var(--status-error)', icon: AlertTriangle },
];

const TTL_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: '15 min', value: 15 },
  { label: '1 hour', value: 60 },
  { label: '4 hours', value: 240 },
  { label: '24 hours', value: 1440 },
  { label: 'Until cleared', value: null },
];

export const AnnouncementComposerModal: React.FC<AnnouncementComposerModalProps> = ({
  open,
  onClose,
  activeAnnouncements,
  busy,
  error,
  onClearError,
  onSend,
  onRemoveActive,
  onClearAll,
}) => {
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState<AnnouncementSeverity>('update');
  const [ttlMinutes, setTtlMinutes] = useState<number | null>(ANNOUNCEMENT_DEFAULT_TTL_MINUTES);
  const [dismissible, setDismissible] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    onClearError();
  }, [open, onClearError]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const trimmed = message.trim();
  const isFull = activeAnnouncements.length >= ANNOUNCEMENT_MAX_ACTIVE;
  const displayError = localError ?? error;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (isFull) {
      setLocalError(
        `Maximum of ${ANNOUNCEMENT_MAX_ACTIVE} active announcements. Remove one first.`
      );
      return;
    }
    if (!trimmed) {
      setLocalError('Enter an announcement message before sending.');
      return;
    }
    if (trimmed.length > ANNOUNCEMENT_MAX_LENGTH) {
      setLocalError(`Message must be ${ANNOUNCEMENT_MAX_LENGTH} characters or fewer.`);
      return;
    }
    try {
      await onSend({
        message: trimmed,
        severity,
        dismissible,
        ttlMinutes,
      });
      setMessage('');
      onClose();
    } catch {
      // Error surfaced via parent error prop
    }
  };

  const handleRemoveOne = async (id: string) => {
    setLocalError(null);
    try {
      await onRemoveActive(id);
    } catch {
      // Error surfaced via parent error prop
    }
  };

  const handleClearAll = async () => {
    setLocalError(null);
    try {
      await onClearAll();
    } catch {
      // Error surfaced via parent error prop
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Send Live Announcement"
      data-testid="announcement-composer-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close announcement composer"
        tabIndex={-1}
        disabled={busy}
        className="absolute inset-0 cursor-default border-0 p-0 backdrop-blur-[4px] [html.solid-mode_&]:backdrop-blur-none"
        style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 62%, transparent)' }}
        onClick={onClose}
      />

      <div className="v3-glass-chrome v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(520px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg border border-[var(--glass-border)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div
          className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3"
          style={{ backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 65%, transparent)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Megaphone className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <h2 className="text-sm font-semibold leading-5 text-[var(--text-primary)]">
                Broadcast Announcement
              </h2>
            </div>
            <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
              Broadcasts live to hosted web users only (excluded from Android APK).
            </p>
          </div>

          <button
            type="button"
            aria-label="Close announcement composer"
            data-testid="announcement-composer-close-btn"
            disabled={busy}
            onClick={onClose}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center disabled:opacity-50 md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-xs">
            {activeAnnouncements.length > 0 && (
              <div
                data-testid="active-announcement-list"
                className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider tabular-nums text-[var(--text-secondary)]">
                    Active ({activeAnnouncements.length}/{ANNOUNCEMENT_MAX_ACTIVE})
                  </span>
                  {activeAnnouncements.length > 1 && (
                    <button
                      type="button"
                      data-testid="announcement-clear-active-btn"
                      disabled={busy}
                      onClick={() => void handleClearAll()}
                      className="v3-interactive inline-flex min-h-[44px] items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[28px]"
                    >
                      <Trash2 className="h-3 w-3" strokeWidth={1.75} />
                      <span>Clear all</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {activeAnnouncements
                    .slice()
                    .reverse()
                    .map((item) => {
                      const meta =
                        SEVERITY_OPTIONS.find((opt) => opt.id === item.severity) ??
                        SEVERITY_OPTIONS[2];
                      const remaining = formatRemainingTime(item.expiresAt);
                      return (
                        <div
                          key={item.id}
                          data-testid="active-announcement-preview"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${meta.tokenVar} 8%, var(--bg-surface))`,
                            borderColor: `color-mix(in srgb, ${meta.tokenVar} 42%, var(--border-subtle))`,
                          }}
                          className="space-y-1.5 rounded-lg border p-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                style={{ color: meta.tokenVar }}
                                className="text-[10px] font-semibold uppercase tracking-wider"
                              >
                                {meta.label}
                              </span>
                              {remaining && (
                                <span className="font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                                  {remaining}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              data-testid="announcement-remove-one-btn"
                              disabled={busy}
                              onClick={() => void handleRemoveOne(item.id)}
                              className="v3-interactive inline-flex min-h-[44px] items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[26px]"
                            >
                              <Trash2 className="h-3 w-3" strokeWidth={1.75} />
                              <span>Remove</span>
                            </button>
                          </div>
                          <p className="break-words whitespace-pre-wrap text-xs leading-4 text-[var(--text-primary)]">
                            {item.message}
                          </p>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {isFull && (
              <div
                data-testid="announcement-full-hint"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, var(--bg-surface))',
                  borderColor: 'color-mix(in srgb, var(--status-warning) 45%, var(--border-subtle))',
                }}
                className="rounded-lg border px-3 py-2 text-[11px] text-[var(--text-primary)]"
              >
                Maximum of {ANNOUNCEMENT_MAX_ACTIVE} active announcements reached. Remove one above
                before sending another.
              </div>
            )}

            {/* Message */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="announcement-message-input"
                  className="text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  Message
                </label>
                <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                  {message.length}/{ANNOUNCEMENT_MAX_LENGTH}
                </span>
              </div>
              <textarea
                id="announcement-message-input"
                data-testid="announcement-message-input"
                rows={3}
                maxLength={ANNOUNCEMENT_MAX_LENGTH}
                disabled={busy}
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                  if (localError) setLocalError(null);
                }}
                placeholder="e.g. Deploying v3.3.3 hotfix in 5 minutes. Save your work."
                className="v3-vesper-field w-full resize-y rounded-lg border px-3 py-2 text-[16px] leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-55 md:text-xs"
              />
            </div>

            {/* Severity */}
            <fieldset className="space-y-1.5 border-0 p-0">
              <legend className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Severity
              </legend>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {SEVERITY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = severity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`announcement-severity-${opt.id}`}
                      disabled={busy}
                      onClick={() => setSeverity(opt.id)}
                      style={
                        selected
                          ? {
                              backgroundColor: `color-mix(in srgb, ${opt.tokenVar} 14%, var(--bg-surface))`,
                              borderColor: `color-mix(in srgb, ${opt.tokenVar} 55%, var(--border-subtle))`,
                              color: opt.tokenVar,
                            }
                          : undefined
                      }
                      className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition-colors disabled:opacity-50 md:min-h-[32px] ${
                        selected
                          ? ''
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Expiry / Auto-clear */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Auto-clear after
              </span>
              <div className="flex flex-wrap gap-1.5">
                {TTL_OPTIONS.map((opt) => {
                  const selected = ttlMinutes === opt.value;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      data-testid={`announcement-ttl-${opt.value ?? 'none'}`}
                      disabled={busy}
                      onClick={() => setTtlMinutes(opt.value)}
                      className={`inline-flex min-h-[44px] items-center rounded-lg border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-50 md:min-h-[30px] ${
                        selected
                          ? 'v3-active-pill border-[var(--border-strong)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dismissible */}
            <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 md:min-h-0">
              <input
                type="checkbox"
                data-testid="announcement-dismissible-toggle"
                checked={dismissible}
                disabled={busy}
                onChange={(e) => setDismissible(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-[var(--text-primary)]">
                  Allow viewers to dismiss
                </span>
                <span className="mt-0.5 block text-[11px] text-[var(--text-secondary)]">
                  Unchecking pins the banner for everyone until cleared or expired.
                </span>
              </span>
            </label>

            {displayError && (
              <div
                role="alert"
                data-testid="announcement-composer-error"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, var(--bg-surface))',
                  borderColor: 'color-mix(in srgb, var(--status-error) 45%, var(--border-subtle))',
                }}
                className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] text-[var(--status-error)]"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 break-words">{displayError}</span>
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-subtle)] px-4 py-3 sm:flex-row sm:items-center sm:justify-end"
            style={{ backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 60%, transparent)' }}
          >
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="v3-interactive inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[34px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="announcement-send-btn"
              disabled={busy || isFull || trimmed.length === 0}
              className="v3-run-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-fg)] disabled:cursor-not-allowed disabled:opacity-45 md:min-h-[34px]"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Megaphone className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>Send Announcement</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
