import type React from 'react';
import { useEffect } from 'react';
import { ArrowUpRight, ShieldCheck, Tag, Wrench, X } from 'lucide-react';
import {
  APP_CHANGELOG,
  CHANGELOG_KIND_LABELS,
  type ChangelogEntry,
  type ChangelogItemKind,
} from '@shared/changelog';

export interface WhatsNewModalProps {
  open: boolean;
  entry?: ChangelogEntry;
  onDismiss: () => void;
  onViewAll: () => void;
}

const KIND_META: Record<
  ChangelogItemKind,
  {
    label: string;
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
    className: string;
    style?: React.CSSProperties;
  }
> = {
  new: {
    label: CHANGELOG_KIND_LABELS.new,
    icon: Tag,
    className: 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] text-[var(--accent)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' },
  },
  improved: {
    label: CHANGELOG_KIND_LABELS.improved,
    icon: ArrowUpRight,
    className:
      'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]',
  },
  fix: {
    label: CHANGELOG_KIND_LABELS.fix,
    icon: Wrench,
    className: 'border-[color-mix(in_srgb,var(--status-warning)_45%,var(--border-subtle))] text-[var(--status-warning)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)' },
  },
  security: {
    label: CHANGELOG_KIND_LABELS.security,
    icon: ShieldCheck,
    className: 'border-[color-mix(in_srgb,var(--status-success)_45%,var(--border-subtle))] text-[var(--status-success)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)' },
  },
};

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  open,
  entry = APP_CHANGELOG[0],
  onDismiss,
  onViewAll,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onDismiss]);

  if (!open || !entry) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`What's new in version ${entry.version}`}
      data-testid="whats-new-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Dismiss update notice"
        tabIndex={-1}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onDismiss}
      />

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(520px,calc(100vw-16px))] flex-col overflow-hidden rounded-[14px] border border-[var(--border-raised)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="v3-glass-modal-header flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="v3-active-pill inline-flex items-center rounded-[3px] border px-1.5 py-0.5 font-mono text-[12px] font-medium leading-none tabular-nums text-[var(--text-primary)]">
                v{entry.version}
              </span>
              <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                {entry.date}
              </span>
            </div>
            <h2 className="mt-1.5 font-serif text-[20px] font-medium leading-snug tracking-[-0.015em] text-[var(--text-primary)] md:text-[22px]">
              {entry.title}
            </h2>
          </div>

          <button
            type="button"
            aria-label="Dismiss update notice"
            data-testid="whats-new-close-btn"
            onClick={onDismiss}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-transparent md:h-8 md:min-h-0 md:w-8 md:min-w-0 md:border-[var(--border-subtle)] md:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4 text-xs">
          <p className="leading-5 text-[var(--text-secondary)]">{entry.summary}</p>

          <ul className="divide-y divide-[var(--border-subtle)] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            {entry.items.map((item) => {
              const meta = KIND_META[item.kind];
              const Icon = meta.icon;
              return (
                <li
                  key={`${entry.id}-${item.kind}-${item.text}`}
                  className="flex items-start gap-2.5 px-3.5 py-3"
                >
                  <span
                    style={meta.style}
                    className={`mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[3px] border px-1.5 py-0.5 text-[11px] font-medium leading-none ${meta.className}`}
                  >
                    <Icon className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                    <span>{meta.label}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium leading-snug text-[var(--text-primary)]">
                      {item.text}
                    </div>
                    {item.detail && (
                      <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                        {item.detail}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Footer */}
        <div className="v3-glass-modal-header flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            data-testid="whats-new-view-all-btn"
            onClick={onViewAll}
            className="v3-glass-btn inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-3 text-xs font-medium text-[var(--text-primary)] md:min-h-[34px]"
          >
            View all updates
          </button>

          <button
            type="button"
            data-testid="whats-new-dismiss-btn"
            onClick={onDismiss}
            className="v3-glass-primary-btn inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-4 text-xs font-medium md:min-h-[34px]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
