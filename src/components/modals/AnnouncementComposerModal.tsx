import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Clock,
  Info,
  Loader2,
  Megaphone,
  Pin,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  ANNOUNCEMENT_DEFAULT_TTL_MINUTES,
  ANNOUNCEMENT_MAX_ACTIVE,
  ANNOUNCEMENT_MAX_LENGTH,
  type AnnouncementDraft,
  type AnnouncementPayload,
  type AnnouncementSeverity,
} from '@shared/announcements';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  MAINTENANCE_MAX_MESSAGE_LENGTH,
  type MaintenanceState,
} from '@shared/maintenance';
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
  maintenance?: MaintenanceState;
  maintenanceBusy?: boolean;
  maintenancePersistedCloud?: boolean | null;
  onToggleMaintenance?: (enabled: boolean, message: string) => Promise<void>;
}

interface SeverityOption {
  id: AnnouncementSeverity;
  label: string;
  hint: string;
  tokenVar: string;
  tintPercent: number;
  icon: React.FC<{ className?: string; strokeWidth?: number }>;
}

const SEVERITY_OPTIONS: SeverityOption[] = [
  {
    id: 'update',
    label: 'Update Notice',
    hint: 'Release note',
    tokenVar: 'var(--accent)',
    tintPercent: 14,
    icon: Megaphone,
  },
  {
    id: 'maintenance',
    label: 'Maintenance',
    hint: 'Service window',
    tokenVar: 'var(--status-warning)',
    tintPercent: 14,
    icon: Wrench,
  },
  {
    id: 'info',
    label: 'Info',
    hint: 'General update',
    tokenVar: 'var(--accent)',
    tintPercent: 9,
    icon: Info,
  },
  {
    id: 'urgent',
    label: 'Urgent',
    hint: 'Critical alert',
    tokenVar: 'var(--status-error)',
    tintPercent: 14,
    icon: AlertTriangle,
  },
];

const TTL_OPTIONS: Array<{ label: string; shortLabel: string; value: number | null }> = [
  { label: '15 min', shortLabel: '15m left', value: 15 },
  { label: '1 hour', shortLabel: '1h left', value: 60 },
  { label: '4 hours', shortLabel: '4h left', value: 240 },
  { label: '24 hours', shortLabel: '24h left', value: 1440 },
  { label: 'Until cleared', shortLabel: 'Persistent', value: null },
];

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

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
  maintenance,
  maintenanceBusy = false,
  maintenancePersistedCloud = null,
  onToggleMaintenance,
}) => {
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState<AnnouncementSeverity>('update');
  const [ttlMinutes, setTtlMinutes] = useState<number | null>(ANNOUNCEMENT_DEFAULT_TTL_MINUTES);
  const [dismissible, setDismissible] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const [maintenanceDraftMsg, setMaintenanceDraftMsg] = useState(
    maintenance?.message || DEFAULT_MAINTENANCE_MESSAGE
  );

  useEffect(() => {
    if (open && maintenance?.message) {
      setMaintenanceDraftMsg(maintenance.message);
    }
  }, [open, maintenance?.message]);

  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isAnyBusy = busy || maintenanceBusy;
  const busyRef = useRef(isAnyBusy);
  const onCloseRef = useRef(onClose);

  busyRef.current = isAnyBusy;
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    onClearError();
  }, [open, onClearError]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      messageInputRef.current?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        onCloseRef.current();
        return;
      }

      if (e.key !== 'Tab') return;
      const panel = dialogPanelRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !panel.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !panel.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const trimmed = message.trim();
  const isFull = activeAnnouncements.length >= ANNOUNCEMENT_MAX_ACTIVE;
  const remainingSlots = Math.max(0, ANNOUNCEMENT_MAX_ACTIVE - activeAnnouncements.length);
  const displayError = localError ?? error;
  const selectedSeverity =
    SEVERITY_OPTIONS.find((opt) => opt.id === severity) ?? SEVERITY_OPTIONS[0];
  const SelectedIcon = selectedSeverity.icon;
  const selectedTtl = TTL_OPTIONS.find((opt) => opt.value === ttlMinutes) ?? TTL_OPTIONS[1];
  const previewCountdown = selectedTtl.value !== null ? selectedTtl.shortLabel : null;
  const nearLimit = message.length >= Math.floor(ANNOUNCEMENT_MAX_LENGTH * 0.85);
  const atLimit = message.length >= ANNOUNCEMENT_MAX_LENGTH;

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
      aria-labelledby="announcement-composer-title"
      aria-describedby="announcement-composer-desc"
      data-testid="announcement-composer-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close announcement composer"
        tabIndex={-1}
        disabled={isAnyBusy}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onClose}
      />

      <div
        ref={dialogPanelRef}
        className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[min(92dvh,calc(100dvh-16px))] w-full max-w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-2xl text-[var(--text-primary)]"
      >
        {/* Header */}
        <div className="v3-glass-modal-header flex shrink-0 items-start justify-between gap-3 border-b border-[var(--glass-modal-divider)] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-start gap-3">
            <div
              aria-hidden="true"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent) 12%, var(--glass-modal-card-bg))',
                borderColor: 'color-mix(in srgb, var(--accent) 32%, var(--glass-border))',
              }}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-[var(--accent)]"
            >
              <Megaphone className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h2
                id="announcement-composer-title"
                className="text-base font-semibold leading-5 tracking-tight text-[var(--text-primary)]"
              >
                Broadcast Announcement
              </h2>
              <p
                id="announcement-composer-desc"
                className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]"
              >
                Broadcasts live to hosted web users only (excluded from Android APK).
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close announcement composer"
            data-testid="announcement-composer-close-btn"
            disabled={isAnyBusy}
            onClick={onClose}
            className="v3-glass-btn inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50 md:h-8 md:min-h-0 md:w-8 md:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="v3-scroll-contain min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            {/* Persistent Site Maintenance Mode Control */}
            {maintenance && onToggleMaintenance && (
              <section
                aria-label="Site maintenance mode"
                data-testid="maintenance-control-card"
                style={
                  maintenance.enabled
                    ? {
                        borderColor:
                          'color-mix(in srgb, var(--status-warning) 45%, var(--glass-border))',
                        backgroundColor:
                          'color-mix(in srgb, var(--status-warning) 8%, var(--glass-modal-card-bg))',
                      }
                    : undefined
                }
                className="v3-glass-card space-y-3 rounded-xl border p-3.5 transition-colors duration-150"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div
                      aria-hidden="true"
                      style={
                        maintenance.enabled
                          ? {
                              borderColor:
                                'color-mix(in srgb, var(--status-warning) 40%, transparent)',
                              backgroundColor:
                                'color-mix(in srgb, var(--status-warning) 15%, transparent)',
                              color: 'var(--status-warning)',
                            }
                          : undefined
                      }
                      className="v3-glass-subpanel flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-[var(--text-secondary)]"
                    >
                      <Wrench className="h-4 w-4" strokeWidth={1.75} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[var(--text-primary)]">
                          Maintenance Mode
                        </span>
                        <span
                          className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider"
                          style={
                            maintenance.enabled
                              ? {
                                  borderColor:
                                    'color-mix(in srgb, var(--status-warning) 40%, transparent)',
                                  backgroundColor:
                                    'color-mix(in srgb, var(--status-warning) 14%, transparent)',
                                  color: 'var(--status-warning)',
                                }
                              : {
                                  borderColor: 'var(--border-subtle)',
                                  backgroundColor: 'var(--glass-hover-bg)',
                                  color: 'var(--text-muted)',
                                }
                          }
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${
                              maintenance.enabled
                                ? 'bg-[var(--status-warning)]'
                                : 'bg-[var(--text-muted)]'
                            }`}
                          />
                          {maintenance.enabled ? 'Active · Locked' : 'Off'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {maintenance.enabled
                          ? 'Visitors are blocked from the site and APIs until you turn this off. Only your owner account can enter.'
                          : 'Lock the site so visitors see a maintenance screen while you fix issues. Persists across Render reloads.'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={maintenance.enabled}
                    aria-label="Toggle site maintenance mode"
                    data-testid="maintenance-mode-toggle"
                    disabled={isAnyBusy}
                    onClick={() => {
                      void onToggleMaintenance(!maintenance.enabled, maintenanceDraftMsg).catch(
                        () => {}
                      );
                    }}
                    style={
                      maintenance.enabled
                        ? {
                            backgroundColor: 'var(--status-warning)',
                            borderColor: 'var(--status-warning)',
                          }
                        : undefined
                    }
                    className="v3-glass-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-warning)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-[18px] w-[18px] rounded-full shadow-sm transition-transform duration-150 ease-out ${
                        maintenance.enabled
                          ? 'translate-x-5 bg-[var(--accent-fg)]'
                          : 'translate-x-0 bg-[var(--text-secondary)]'
                      }`}
                    />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="maintenance-message-input"
                      className="text-[12px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
                    >
                      Lock Screen Message
                    </label>
                    <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                      {maintenanceDraftMsg.length}/{MAINTENANCE_MAX_MESSAGE_LENGTH}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="maintenance-message-input"
                      type="text"
                      data-testid="maintenance-message-input"
                      maxLength={MAINTENANCE_MAX_MESSAGE_LENGTH}
                      disabled={busy || maintenanceBusy}
                      value={maintenanceDraftMsg}
                      onChange={(e) => setMaintenanceDraftMsg(e.target.value)}
                      placeholder={DEFAULT_MAINTENANCE_MESSAGE}
                      className="v3-glass-field min-h-[40px] flex-1 rounded-lg px-3 py-1.5 text-[16px] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-warning)] disabled:opacity-50 md:min-h-[34px] md:text-xs"
                    />
                    {maintenance.enabled && (
                      <button
                        type="button"
                        data-testid="maintenance-save-msg-btn"
                        disabled={
                          isAnyBusy ||
                          maintenanceDraftMsg.trim() === maintenance.message.trim()
                        }
                        onClick={() => {
                          void onToggleMaintenance(true, maintenanceDraftMsg).catch(() => {});
                        }}
                        className="v3-glass-btn inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-[34px]"
                      >
                        {maintenanceBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>Update Message</span>
                      </button>
                    )}
                  </div>
                  {maintenancePersistedCloud === false && (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Saved locally — cloud persistence (Backblaze B2) wasn&apos;t reachable on this
                      server yet.
                    </p>
                  )}
                  {maintenancePersistedCloud === true && (
                    <p className="text-[12px] text-[var(--status-success)]">
                      Persisted to Backblaze B2 — stays active across Render rebuilds.
                    </p>
                  )}
                </div>
              </section>
            )}

            {/* Active Announcements */}
            {activeAnnouncements.length > 0 && (
              <section
                aria-label="Active announcements"
                data-testid="active-announcement-list"
                className="space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Active
                    </span>
                    <span className="v3-glass-badge inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                      <span className="flex items-center gap-0.5" aria-hidden="true">
                        {Array.from({ length: ANNOUNCEMENT_MAX_ACTIVE }, (_, i) => i + 1).map(
                          (slotNumber) => (
                            <span
                              key={`slot-${slotNumber}`}
                              className={`h-1.5 w-1.5 rounded-full ${
                                slotNumber <= activeAnnouncements.length
                                  ? 'bg-[var(--accent)]'
                                  : 'bg-[var(--border-strong)]'
                              }`}
                            />
                          )
                        )}
                      </span>
                      {activeAnnouncements.length}/{ANNOUNCEMENT_MAX_ACTIVE}
                    </span>
                  </div>
                  {activeAnnouncements.length > 1 && (
                    <button
                      type="button"
                      data-testid="announcement-clear-active-btn"
                      disabled={busy}
                      onClick={() => void handleClearAll()}
                      className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--status-error)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-error)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[28px]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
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
                      const MetaIcon = meta.icon;
                      const remaining = formatRemainingTime(item.expiresAt);
                      return (
                        <div
                          key={item.id}
                          data-testid="active-announcement-preview"
                          style={{
                            backgroundColor: `color-mix(in srgb, ${meta.tokenVar} 7%, var(--glass-modal-card-bg))`,
                            borderColor: `color-mix(in srgb, ${meta.tokenVar} 34%, var(--glass-border))`,
                          }}
                          className="flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                style={{
                                  color: meta.tokenVar,
                                  backgroundColor: `color-mix(in srgb, ${meta.tokenVar} 12%, var(--bg-surface))`,
                                  borderColor: `color-mix(in srgb, ${meta.tokenVar} 38%, var(--border-subtle))`,
                                }}
                                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider leading-none"
                              >
                                <span
                                  aria-hidden="true"
                                  style={{ backgroundColor: meta.tokenVar }}
                                  className="h-1.5 w-1.5 rounded-full"
                                />
                                <MetaIcon className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>{meta.label}</span>
                              </span>
                              {remaining && (
                                <span className="inline-flex items-center gap-1 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                                  <Clock className="h-3 w-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                                  {remaining}
                                </span>
                              )}
                              {!item.dismissible && (
                                <span className="v3-glass-badge inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                                  <Pin className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                  Pinned
                                </span>
                              )}
                            </div>
                            <p className="break-words whitespace-pre-wrap text-xs font-medium leading-relaxed text-[var(--text-primary)]">
                              {item.message}
                            </p>
                          </div>

                          <button
                            type="button"
                            data-testid="announcement-remove-one-btn"
                            disabled={busy}
                            onClick={() => void handleRemoveOne(item.id)}
                            className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg px-2.5 text-xs font-medium text-[var(--status-error)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-error)] disabled:cursor-not-allowed disabled:opacity-50 sm:self-center md:min-h-[30px]"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Remove</span>
                          </button>
                        </div>
                      );
                    })}
                </div>
              </section>
            )}

            {isFull && (
              <div
                data-testid="announcement-full-hint"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, var(--glass-modal-card-bg))',
                  borderColor: 'color-mix(in srgb, var(--status-warning) 42%, var(--glass-border))',
                }}
                className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-relaxed text-[var(--text-primary)]"
              >
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  Maximum of {ANNOUNCEMENT_MAX_ACTIVE} active announcements reached. Remove one above
                  before sending another.
                </span>
              </div>
            )}

            {/* Live Banner Preview */}
            <section
              aria-label="Live banner preview"
              data-testid="announcement-live-preview"
              className="v3-glass-subpanel space-y-2.5 rounded-xl border border-dashed border-[var(--border-strong)] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Live Preview
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="v3-glass-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {selectedTtl.shortLabel}
                  </span>
                  <span className="v3-glass-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    {dismissible ? 'Dismissible' : 'Pinned'}
                  </span>
                </div>
              </div>

              <div
                style={{
                  backgroundColor: `color-mix(in srgb, ${selectedSeverity.tokenVar} 8%, var(--bg-surface))`,
                  borderColor: `color-mix(in srgb, ${selectedSeverity.tokenVar} 42%, var(--border-subtle))`,
                }}
                className="flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-xs text-[var(--text-primary)] md:items-center md:py-1.5"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span
                    style={{
                      color: selectedSeverity.tokenVar,
                      backgroundColor: `color-mix(in srgb, ${selectedSeverity.tokenVar} 12%, var(--bg-surface))`,
                      borderColor: `color-mix(in srgb, ${selectedSeverity.tokenVar} 45%, var(--border-subtle))`,
                    }}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider leading-none"
                  >
                    <SelectedIcon className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>{selectedSeverity.label}</span>
                  </span>

                  <span
                    className={`min-w-0 flex-1 break-words whitespace-pre-wrap text-xs font-medium leading-4 ${
                      trimmed ? 'text-[var(--text-primary)]' : 'italic text-[var(--text-muted)]'
                    }`}
                  >
                    {trimmed || 'Your live banner message will appear here…'}
                  </span>

                  {previewCountdown && (
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                      {previewCountdown}
                    </span>
                  )}
                </div>

                {dismissible && (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-secondary)]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </span>
                )}
              </div>
            </section>

            {/* Message */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="announcement-message-input"
                  className="text-sm font-medium text-[var(--text-primary)]"
                >
                  Message
                </label>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    atLimit
                      ? 'text-[var(--status-error)]'
                      : nearLimit
                        ? 'text-[var(--status-warning)]'
                        : 'text-[var(--text-muted)]'
                  }`}
                >
                  {message.length}/{ANNOUNCEMENT_MAX_LENGTH}
                </span>
              </div>
              <textarea
                ref={messageInputRef}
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
                placeholder="e.g. Deploying v3.3.8 hotfix in 5 minutes. Save your work."
                className="v3-glass-field w-full resize-y rounded-lg px-3 py-2.5 text-[16px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-55 md:text-xs"
              />
            </div>

            {/* Severity Selector Cards */}
            <fieldset className="space-y-2 border-0 p-0">
              <legend className="block text-[12px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Severity
              </legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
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
                              backgroundColor: `color-mix(in srgb, ${opt.tokenVar} ${opt.tintPercent}%, var(--bg-surface))`,
                              borderColor: `color-mix(in srgb, ${opt.tokenVar} 58%, var(--glass-border))`,
                              boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${opt.tokenVar} 34%, transparent)`,
                            }
                          : undefined
                      }
                      className={`flex min-h-[44px] flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
                        selected
                          ? 'text-[var(--text-primary)]'
                          : 'v3-glass-card text-[var(--text-secondary)] hover:border-[var(--glass-border-highlight)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span
                          aria-hidden="true"
                          style={
                            opt.id === 'info'
                              ? {
                                  borderColor: opt.tokenVar,
                                  backgroundColor: selected ? opt.tokenVar : 'transparent',
                                }
                              : {
                                  backgroundColor: opt.tokenVar,
                                  borderColor: opt.tokenVar,
                                }
                          }
                          className="h-2 w-2 shrink-0 rounded-full border"
                        />
                        <Icon
                          className="h-3.5 w-3.5 shrink-0"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      </div>
                      <div className="min-w-0">
                        <span
                          style={selected ? { color: opt.tokenVar } : undefined}
                          className="block truncate text-xs font-medium leading-4"
                        >
                          {opt.label}
                        </span>
                        <span className="block truncate text-[11px] leading-tight text-[var(--text-muted)]">
                          {opt.hint}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Segmented Duration Control */}
            <fieldset className="space-y-2 border-0 p-0">
              <legend className="block text-[12px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Auto-clear after
              </legend>
              <div className="v3-glass-segmented grid w-full grid-cols-3 gap-1 rounded-lg p-1 sm:grid-cols-5">
                {TTL_OPTIONS.map((opt) => {
                  const selected = ttlMinutes === opt.value;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`announcement-ttl-${opt.value ?? 'none'}`}
                      disabled={busy}
                      onClick={() => setTtlMinutes(opt.value)}
                      className={`inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-md border px-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 sm:px-2 md:min-h-[30px] ${
                        opt.value === null ? 'col-span-2 sm:col-span-1' : ''
                      } ${
                        selected
                          ? 'v3-glass-segmented-active text-[var(--text-primary)]'
                          : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Tactile Pill Toggle Switch Card */}
            <div className="v3-glass-card flex items-center justify-between gap-3 rounded-xl p-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div
                  aria-hidden="true"
                  style={
                    dismissible
                      ? undefined
                      : {
                          backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, var(--bg-surface))',
                          borderColor: 'color-mix(in srgb, var(--status-warning) 36%, var(--glass-border))',
                        }
                  }
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 ${
                    dismissible
                      ? 'border-[var(--glass-border)] bg-[var(--glass-modal-subpanel-bg)] text-[var(--text-secondary)]'
                      : 'text-[var(--status-warning)]'
                  }`}
                >
                  {dismissible ? (
                    <Bell className="h-4 w-4" strokeWidth={1.75} />
                  ) : (
                    <Pin className="h-4 w-4" strokeWidth={1.75} />
                  )}
                </div>

                <label
                  htmlFor="announcement-dismissible-switch"
                  className="min-w-0 flex-1 cursor-pointer select-none"
                >
                  <span className="block text-sm font-medium leading-snug text-[var(--text-primary)]">
                    Allow viewers to dismiss
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-secondary)]">
                    Unchecking pins the banner for everyone until cleared or expired.
                  </span>
                </label>
              </div>

              <button
                id="announcement-dismissible-switch"
                type="button"
                role="switch"
                aria-checked={dismissible}
                aria-label="Allow viewers to dismiss"
                data-testid="announcement-dismissible-toggle"
                disabled={busy}
                onClick={() => setDismissible((prev) => !prev)}
                className="v3-glass-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ${
                    dismissible
                      ? 'translate-x-5 bg-[var(--accent-fg)]'
                      : 'translate-x-1 bg-[var(--text-secondary)]'
                  }`}
                />
              </button>
            </div>

            {displayError && (
              <div
                role="alert"
                data-testid="announcement-composer-error"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, var(--glass-modal-card-bg))',
                  borderColor: 'color-mix(in srgb, var(--status-error) 44%, var(--glass-border))',
                }}
                className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs leading-relaxed text-[var(--status-error)]"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 break-words">{displayError}</span>
              </div>
            )}
          </div>

          {/* Action Footer */}
          <div className="v3-glass-modal-header flex shrink-0 flex-col gap-3 border-t border-[var(--glass-modal-divider)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="min-w-0 text-xs text-[var(--text-secondary)]">
              {isFull ? (
                <span className="font-medium text-[var(--status-warning)]">
                  Queue full · remove an active banner
                </span>
              ) : (
                <span className="font-mono text-[12px] tabular-nums">
                  {remainingSlots} of {ANNOUNCEMENT_MAX_ACTIVE} slots open
                </span>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="v3-glass-btn inline-flex min-h-[44px] items-center justify-center rounded-lg px-3.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50 md:min-h-[36px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="announcement-send-btn"
                disabled={busy || isFull || trimmed.length === 0}
                className="v3-glass-primary-btn v3-run-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 md:min-h-[36px]"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Megaphone className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>Send Announcement</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
