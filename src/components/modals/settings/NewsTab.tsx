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
    className:
      'border-[color-mix(in_srgb,var(--accent)_45%,var(--glass-border))] text-[var(--accent)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' },
  },
  improved: {
    label: CHANGELOG_KIND_LABELS.improved,
    icon: ArrowUpRight,
    className: 'v3-glass-badge text-[var(--text-primary)]',
  },
  fix: {
    label: CHANGELOG_KIND_LABELS.fix,
    icon: Wrench,
    className:
      'border-[color-mix(in_srgb,var(--status-warning)_45%,var(--glass-border))] text-[var(--status-warning)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)' },
  },
  security: {
    label: CHANGELOG_KIND_LABELS.security,
    icon: ShieldCheck,
    className:
      'border-[color-mix(in_srgb,var(--status-success)_45%,var(--glass-border))] text-[var(--status-success)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)' },
  },
};

export const NewsTab: React.FC<NewsTabProps> = ({ onOpenWhatsNew }) => (
  <div className="space-y-6" data-testid="settings-news-panel">
    {APP_CHANGELOG.map((entry, idx) => (
      <section
        key={entry.id}
        data-testid={`changelog-release-${entry.version}`}
        className="space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="v3-active-pill rounded-full border px-2 py-0.5 font-mono text-[11.5px] font-medium tabular-nums text-[var(--text-primary)]">
              v{entry.version}
            </span>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {entry.title}
            </h3>
            <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
              {entry.date}
            </span>
          </div>
          {idx === 0 && onOpenWhatsNew && (
            <button
              type="button"
              data-testid="settings-show-whats-new-btn"
              onClick={onOpenWhatsNew}
              className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 md:min-h-[28px] md:text-[12px]"
            >
              <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>What&apos;s New</span>
            </button>
          )}
        </div>

        <ul className="v3-glass-card overflow-hidden rounded-xl px-4 divide-y divide-[var(--glass-modal-divider)] text-xs">
          {entry.items.map((item) => {
            const meta = CHANGELOG_KIND_META[item.kind];
            const Icon = meta.icon;
            return (
              <li
                key={`${entry.id}-${item.kind}-${item.text}`}
                className="flex items-start gap-2.5 py-3"
              >
                <span
                  style={meta.style}
                  className={`mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${meta.className}`}
                >
                  <Icon className="h-2.5 w-2.5 shrink-0" />
                  <span>{meta.label}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium leading-snug text-[var(--text-primary)]">
                    {item.text}
                  </div>
                  {item.detail && (
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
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
