import type React from 'react';
import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronDown, ShieldCheck, Sparkles, Wrench, X } from 'lucide-react';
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

const KIND_META: Record<
  ChangelogItemKind,
  {
    label: string;
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
    className: string;
    style?: React.CSSProperties;
    iconWrapClass: string;
  }
> = {
  new: {
    label: CHANGELOG_KIND_LABELS.new,
    icon: Sparkles,
    className:
      'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] text-[var(--accent)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' },
    iconWrapClass:
      'border-[color-mix(in_srgb,var(--accent)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]',
  },
  improved: {
    label: CHANGELOG_KIND_LABELS.improved,
    icon: ArrowUpRight,
    className: 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]',
    iconWrapClass:
      'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]',
  },
  fix: {
    label: CHANGELOG_KIND_LABELS.fix,
    icon: Wrench,
    className:
      'border-[color-mix(in_srgb,var(--status-warning)_45%,var(--border-subtle))] text-[var(--status-warning)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)' },
    iconWrapClass:
      'border-[color-mix(in_srgb,var(--status-warning)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)] text-[var(--status-warning)]',
  },
  security: {
    label: CHANGELOG_KIND_LABELS.security,
    icon: ShieldCheck,
    className:
      'border-[color-mix(in_srgb,var(--status-success)_45%,var(--border-subtle))] text-[var(--status-success)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)' },
    iconWrapClass:
      'border-[color-mix(in_srgb,var(--status-success)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-success)_12%,transparent)] text-[var(--status-success)]',
  },
};

function isHighlightItem(item: ChangelogItem): boolean {
  if (item.highlight !== undefined) return item.highlight;
  return item.kind === 'new';
}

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

  useEffect(() => {
    if (!open) return;
    setTechExpanded(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onDismiss]);

  if (!open || !entry) return null;

  const highlights: ChangelogItem[] = [];
  const improvements: ChangelogItem[] = [];
  const technical: ChangelogItem[] = [];

  for (const item of entry.items) {
    if (isHighlightItem(item)) highlights.push(item);
    else if (isTechnicalItem(item)) technical.push(item);
    else improvements.push(item);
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

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-[14px] border border-[var(--border-raised)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="v3-glass-modal-header flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-[4px] border border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold leading-none tabular-nums text-[var(--accent)]">
                v{entry.version}
              </span>
              <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                {formatReleaseDate(entry.date)}
              </span>
            </div>
            <h2 className="mt-2 font-serif text-[20px] font-medium leading-snug tracking-[-0.015em] text-[var(--text-primary)] md:text-[22px]">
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
          <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            {entry.summary}
          </p>

          {/* Spotlight Highlights */}
          {highlights.length > 0 && (
            <div className="space-y-2">
              {highlights.map((item) => {
                const meta = KIND_META[item.kind];
                const Icon = meta.icon;
                return (
                  <div
                    key={`${entry.id}-hl-${item.text}`}
                    className="flex items-start gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5"
                  >
                    <span
                      className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border ${meta.iconWrapClass}`}
                    >
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold leading-snug text-[var(--text-primary)]">
                          {item.text}
                        </span>
                      </div>
                      {item.detail && (
                        <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                          {item.detail}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Standard Improvements */}
          {improvements.length > 0 && (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              {improvements.map((item) => {
                const meta = KIND_META[item.kind];
                const Icon = meta.icon;
                return (
                  <li
                    key={`${entry.id}-imp-${item.text}`}
                    className="flex items-start gap-2.5 px-3.5 py-2.5"
                  >
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                      <Icon className="h-3 w-3" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium leading-snug text-[var(--text-primary)]">
                        {item.text}
                      </div>
                      {item.detail && (
                        <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                          {item.detail}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Collapsible Under the Hood & Security */}
          {technical.length > 0 && (
            <div className="overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <button
                type="button"
                aria-expanded={techExpanded}
                onClick={() => setTechExpanded((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <ShieldCheck
                    className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                    strokeWidth={1.75}
                  />
                  <span className="truncate text-[12px] font-medium text-[var(--text-secondary)]">
                    Under the hood &amp; security
                  </span>
                  <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                    {technical.length} {technical.length === 1 ? 'change' : 'changes'}
                  </span>
                </div>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                    techExpanded ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.75}
                />
              </button>

              {techExpanded && (
                <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                  {technical.map((item) => {
                    const meta = KIND_META[item.kind];
                    const Icon = meta.icon;
                    return (
                      <li
                        key={`${entry.id}-tech-${item.text}`}
                        className="flex items-start gap-2.5 px-3.5 py-2.5"
                      >
                        <span
                          style={meta.style}
                          className={`mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[3px] border px-1.5 py-0.5 text-[10.5px] font-medium leading-none ${meta.className}`}
                        >
                          <Icon className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                          <span>{meta.label}</span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium leading-snug text-[var(--text-primary)]">
                            {item.text}
                          </div>
                          {item.detail && (
                            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                              {item.detail}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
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
