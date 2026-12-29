import type React from 'react';
import { ArrowUpRight, ShieldCheck, Tag, Wrench } from 'lucide-react';
import {
  APP_CHANGELOG,
  CHANGELOG_KIND_LABELS,
  type ChangelogItemKind,
} from '@shared/changelog';

export interface NewsTabProps {
  onOpenWhatsNew?: () => void;
}

const CHANGELOG_KIND_META: Record<
  ChangelogItemKind,
  {
    label: string;
    icon: React.FC<{ className?: string }>;
    className: string;
    style?: React.CSSProperties;
  }
> = {
  new: {
    label: CHANGELOG_KIND_LABELS.new,
    icon: Tag,
    className: 'border-[var(--accent)] text-[var(--accent)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' },
  },
  improved: {
    label: CHANGELOG_KIND_LABELS.improved,
    icon: ArrowUpRight,
    className: 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]',
  },
  fix: {
    label: CHANGELOG_KIND_LABELS.fix,
    icon: Wrench,
    className: 'border-[var(--status-warning)] text-[var(--status-warning)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)' },
  },
  security: {
    label: CHANGELOG_KIND_LABELS.security,
    icon: ShieldCheck,
    className: 'border-[var(--status-success)] text-[var(--status-success)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)' },
  },
};

export const NewsTab: React.FC<NewsTabProps> = ({ onOpenWhatsNew }) => (
  <div className="space-y-4" data-testid="settings-news-panel">
    {onOpenWhatsNew && (
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 px-4 py-3">
        <div className="min-w-0 text-xs text-[var(--text-secondary)]">
          Latest updates from git commits and curated releases.
        </div>
        <button
          type="button"
          data-testid="settings-show-whats-new-btn"
          onClick={onOpenWhatsNew}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[32px]"
        >
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>Show What&apos;s New</span>
        </button>
      </div>
    )}

    {APP_CHANGELOG.map((entry) => (
      <section
        key={entry.id}
        data-testid={`changelog-release-${entry.version}`}
        className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--text-secondary)]">
              v{entry.version}
            </span>
            <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">{entry.title}</h3>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            {entry.date}
          </span>
        </div>

        <p className="text-xs leading-5 text-[var(--text-secondary)]">{entry.summary}</p>

        <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/45 text-xs">
          {entry.items.map((item) => {
            const meta = CHANGELOG_KIND_META[item.kind];
            const Icon = meta.icon;
            return (
              <li
                key={`${entry.id}-${item.kind}-${item.text}`}
                className="flex items-start gap-2.5 px-3 py-2.5"
              >
                <span
                  style={meta.style}
                  className={`mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none ${meta.className}`}
                >
                  <Icon className="h-2.5 w-2.5 shrink-0" />
                  <span>{meta.label}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium leading-4 text-[var(--text-primary)]">
                    {item.text}
                  </div>
                  {item.detail && (
                    <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
                      {item.detail}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    ))}
  </div>
);
