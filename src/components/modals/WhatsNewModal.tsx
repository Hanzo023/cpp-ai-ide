import type React from 'react';
import { useEffect, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import {
  APP_CHANGELOG,
  CHANGELOG_KIND_LABELS,
  type ChangelogEntry,
  type ChangelogItem,
  type ChangelogItemKind,
} from '@shared/changelog';

export interface WhatsNewModalProps {
  open: boolean;
  entry?: ChangelogEntry;
  onDismiss: () => void;
  onViewAll: () => void;
}

const KIND_DOT_CLASS: Record<ChangelogItemKind, string> = {
  new: 'bg-[var(--accent)]',
  improved: 'bg-[var(--text-secondary)]',
  fix: 'bg-[var(--status-warning)]',
  security: 'bg-[var(--status-success)]',
};

const KIND_TEXT_CLASS: Record<ChangelogItemKind, string> = {
  new: 'text-[var(--accent)]',
  improved: 'text-[var(--text-muted)]',
  fix: 'text-[var(--status-warning)]',
  security: 'text-[var(--status-success)]',
};

function isTechnicalItem(item: ChangelogItem): boolean {
  if (item.technical !== undefined) return item.technical;
  return item.kind === 'security' || item.kind === 'fix';
}

function formatReleaseDate(isoDate: string): string {
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed)) return isoDate;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(parsed));
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  open,
  entry = APP_CHANGELOG[0],
  onDismiss,
  onViewAll,
}) => {
  const [techExpanded, setTechExpanded] = useState(false);

  // Reset accordion state only when modal opens/closes or entry changes —
  // never when parent re-renders with a new `onDismiss` callback reference.
  useEffect(() => {
    if (!open) {
      setTechExpanded(false);
    }
  }, [open]);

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

  const mainItems: ChangelogItem[] = [];
  const technicalItems: ChangelogItem[] = [];

  for (const item of entry.items) {
    if (isTechnicalItem(item)) technicalItems.push(item);
    else mainItems.push(item);
  }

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

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(600px,calc(100vw-16px))] flex-col overflow-hidden rounded-[14px] border border-[var(--border-raised)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="v3-glass-modal-header flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center rounded-[5px] border border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-2 py-0.5 font-mono text-[12px] font-semibold leading-none tabular-nums text-[var(--accent)]">
                v{entry.version}
              </span>
              <span className="text-[13px] font-medium text-[var(--text-muted)]">
                {formatReleaseDate(entry.date)}
              </span>
            </div>
            <h2 className="mt-2 font-sans text-[20px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)] sm:text-[22px]">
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
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <p className="text-[14px] leading-[1.6] text-[var(--text-secondary)]">{entry.summary}</p>

          {/* Unified Feature List (consistent surface color, crisp typography) */}
          {mainItems.length > 0 && (
            <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              {mainItems.map((item) => (
                <li
                  key={`${entry.id}-main-${item.text}`}
                  className="flex items-start gap-3 px-4 py-3.5"
                >
                  <span
                    aria-hidden="true"
                    className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${KIND_DOT_CLASS[item.kind]}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="font-sans text-[14.5px] font-semibold leading-snug text-[var(--text-primary)]">
                        {item.text}
                      </h3>
                      <span
                        className={`text-[11.5px] font-medium ${KIND_TEXT_CLASS[item.kind]}`}
                      >
                        {CHANGELOG_KIND_LABELS[item.kind]}
                      </span>
                    </div>
                    {item.detail && (
                      <p className="mt-1 text-[13.5px] leading-[1.55] text-[var(--text-secondary)]">
                        {item.detail}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Subtle Optional Technical Notes */}
          {technicalItems.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                aria-expanded={techExpanded}
                onClick={() => setTechExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-[6px] px-1 py-1 text-[13px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
              >
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
                    techExpanded ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.75}
                />
                <span>
                  More technical details ({technicalItems.length})
                </span>
              </button>

              {techExpanded && (
                <ul className="mt-2 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  {technicalItems.map((item) => (
                    <li
                      key={`${entry.id}-tech-${item.text}`}
                      className="flex items-start gap-3 px-4 py-3"
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${KIND_DOT_CLASS[item.kind]}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-[13.5px] font-semibold leading-snug text-[var(--text-primary)]">
                            {item.text}
                          </span>
                          <span
                            className={`text-[11.5px] font-medium ${KIND_TEXT_CLASS[item.kind]}`}
                          >
                            {CHANGELOG_KIND_LABELS[item.kind]}
                          </span>
                        </div>
                        {item.detail && (
                          <p className="mt-1 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
                            {item.detail}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="v3-glass-modal-header flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            data-testid="whats-new-view-all-btn"
            onClick={onViewAll}
            className="v3-glass-btn inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-3.5 text-[13px] font-medium text-[var(--text-primary)] md:min-h-[36px]"
          >
            View all updates
          </button>

          <button
            type="button"
            data-testid="whats-new-dismiss-btn"
            onClick={onDismiss}
            className="v3-glass-primary-btn inline-flex min-h-[44px] items-center justify-center rounded-[6px] px-5 text-[13px] font-semibold md:min-h-[36px]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
