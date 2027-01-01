import type React from 'react';
import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  APP_CHANGELOG,
  CHANGELOG_KIND_LABELS,
  type ChangelogEntry,
  type ChangelogItem,
  type ChangelogItemKind,
} from '@shared/changelog';

export interface NewsTabProps {
  onOpenWhatsNew?: () => void;
}

type FilterTab = 'all' | 'highlights' | 'improved' | 'technical';

const FILTER_OPTIONS: { id: FilterTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'highlights', label: 'Highlights' },
  { id: 'improved', label: 'Improvements' },
  { id: 'technical', label: 'Under the Hood' },
];

const KIND_META: Record<
  ChangelogItemKind,
  {
    label: string;
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
    pillClass: string;
    pillStyle?: React.CSSProperties;
    iconWrapClass: string;
  }
> = {
  new: {
    label: CHANGELOG_KIND_LABELS.new,
    icon: Sparkles,
    pillClass:
      'border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] text-[var(--accent)]',
    pillStyle: { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' },
    iconWrapClass:
      'border-[color-mix(in_srgb,var(--accent)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]',
  },
  improved: {
    label: CHANGELOG_KIND_LABELS.improved,
    icon: ArrowUpRight,
    pillClass: 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]',
    iconWrapClass:
      'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]',
  },
  fix: {
    label: CHANGELOG_KIND_LABELS.fix,
    icon: Wrench,
    pillClass:
      'border-[color-mix(in_srgb,var(--status-warning)_40%,var(--border-subtle))] text-[var(--status-warning)]',
    pillStyle: { backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)' },
    iconWrapClass:
      'border-[color-mix(in_srgb,var(--status-warning)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)] text-[var(--status-warning)]',
  },
  security: {
    label: CHANGELOG_KIND_LABELS.security,
    icon: ShieldCheck,
    pillClass:
      'border-[color-mix(in_srgb,var(--status-success)_40%,var(--border-subtle))] text-[var(--status-success)]',
    pillStyle: { backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)' },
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

function matchesSearch(item: ChangelogItem, query: string): boolean {
  if (!query) return true;
  const hay = `${item.text} ${item.detail ?? ''} ${CHANGELOG_KIND_LABELS[item.kind]}`.toLowerCase();
  return hay.includes(query);
}

function partitionItems(entry: ChangelogEntry, filter: FilterTab, normalizedQuery: string) {
  const entryMetaMatches =
    !normalizedQuery ||
    `${entry.version} ${entry.title} ${entry.summary} ${entry.date}`
      .toLowerCase()
      .includes(normalizedQuery);

  const visibleItems = entry.items.filter((item) => {
    const queryOk = entryMetaMatches || matchesSearch(item, normalizedQuery);
    if (!queryOk) return false;
    if (filter === 'highlights') return isHighlightItem(item);
    if (filter === 'improved') return !isHighlightItem(item) && !isTechnicalItem(item);
    if (filter === 'technical') return isTechnicalItem(item);
    return true;
  });

  const highlights: ChangelogItem[] = [];
  const improvements: ChangelogItem[] = [];
  const technical: ChangelogItem[] = [];

  for (const item of visibleItems) {
    if (isHighlightItem(item)) {
      highlights.push(item);
    } else if (isTechnicalItem(item)) {
      technical.push(item);
    } else {
      improvements.push(item);
    }
  }

  const technicalHasSearchHit =
    Boolean(normalizedQuery) && technical.some((item) => matchesSearch(item, normalizedQuery));

  return {
    total: visibleItems.length,
    highlights,
    improvements,
    technical,
    technicalHasSearchHit,
  };
}

export const NewsTab: React.FC<NewsTabProps> = ({ onOpenWhatsNew }) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTech, setExpandedTech] = useState<Record<string, boolean>>({});

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const counts = useMemo(() => {
    let all = 0;
    let highlights = 0;
    let improved = 0;
    let technical = 0;
    for (const entry of APP_CHANGELOG) {
      for (const item of entry.items) {
        all += 1;
        if (isHighlightItem(item)) highlights += 1;
        else if (isTechnicalItem(item)) technical += 1;
        else improved += 1;
      }
    }
    return { all, highlights, improved, technical };
  }, []);

  const filteredReleases = useMemo(() => {
    return APP_CHANGELOG.map((entry, originalIndex) => ({
      entry,
      originalIndex,
      parts: partitionItems(entry, filter, normalizedQuery),
    })).filter(({ parts }) => parts.total > 0);
  }, [filter, normalizedQuery]);

  const jumpVersions = useMemo(() => filteredReleases.slice(0, 6), [filteredReleases]);

  const toggleTechnical = (entryId: string) => {
    setExpandedTech((prev) => ({ ...prev, [entryId]: !prev[entryId] }));
  };

  const scrollToRelease = (version: string) => {
    const el = document.querySelector(`[data-testid="changelog-release-${version}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="space-y-5" data-testid="settings-news-panel">
      {/* Top Controls Bar: Segmented Filters + Search + What's New Trigger */}
      <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          {/* Segmented Filter Pills */}
          <div
            role="tablist"
            aria-label="Filter updates by category"
            className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1"
          >
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(opt.id)}
                  className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm ring-1 ring-[var(--border-strong)]/40'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                    {counts[opt.id]}
                  </span>
                </button>
              );
            })}
          </div>

          {onOpenWhatsNew && (
            <button
              type="button"
              data-testid="settings-show-whats-new-btn"
              onClick={onOpenWhatsNew}
              className="v3-glass-btn inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-[12px] font-medium transition-colors duration-150 md:min-h-[32px]"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <span>What&apos;s New</span>
            </button>
          )}
        </div>

        {/* Search + Quick Version Jump Row */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-[280px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search updates, features, fixes…"
              aria-label="Search updates"
              className="h-8 w-full rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-7 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" strokeWidth={1.75} />
              </button>
            )}
          </div>

          {jumpVersions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)]">Jump:</span>
              {jumpVersions.map(({ entry }) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => scrollToRelease(entry.version)}
                  className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  v{entry.version}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Empty Search / Filter State */}
      {filteredReleases.length === 0 ? (
        <div className="rounded-[12px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-6 py-10 text-center">
          <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
            No updates match your current filter
          </p>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            Try clearing your search or switching back to All updates.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setSearchQuery('');
            }}
            className="v3-glass-btn mt-3 inline-flex h-8 items-center rounded-[6px] px-3 text-[12px] font-medium"
          >
            Reset filters
          </button>
        </div>
      ) : (
        /* Two-Column Timeline Feed */
        <div className="space-y-8">
          {filteredReleases.map(({ entry, originalIndex, parts }, renderIdx) => {
            const isLatest = originalIndex === 0;
            const isLast = renderIdx === filteredReleases.length - 1;
            const techOpen =
              filter === 'technical' ||
              parts.technicalHasSearchHit ||
              Boolean(expandedTech[entry.id]);

            return (
              <section
                key={entry.id}
                data-testid={`changelog-release-${entry.version}`}
                className="relative grid grid-cols-1 gap-3 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-6 scroll-mt-4"
              >
                {/* Left Column: Sticky Version & Date Rail */}
                <div className="relative flex flex-row items-center gap-2.5 sm:flex-col sm:items-start sm:gap-1.5 sm:pt-0.5">
                  {/* Subtle vertical timeline line on desktop */}
                  {!isLast && (
                    <div
                      aria-hidden="true"
                      className="hidden sm:block absolute left-[11px] top-8 bottom-[-32px] w-px bg-[var(--border-subtle)]"
                    />
                  )}
                  <div className="relative z-10 flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-[5px] border px-2 py-0.5 font-mono text-[11.5px] font-semibold tabular-nums ${
                        isLatest
                          ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_14%,var(--bg-surface))] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      }`}
                    >
                      v{entry.version}
                    </span>
                    {isLatest && (
                      <span className="rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--accent)] sm:hidden">
                        Latest
                      </span>
                    )}
                  </div>
                  <time
                    dateTime={entry.date}
                    className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]"
                  >
                    {formatReleaseDate(entry.date)}
                  </time>
                  {isLatest && (
                    <span className="hidden sm:inline-flex mt-0.5 rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--accent)]">
                      Latest release
                    </span>
                  )}
                </div>

                {/* Right Column: Editorial Release Content */}
                <div className="min-w-0 space-y-3.5">
                  <header className="space-y-1">
                    <h3 className="font-serif text-[18px] font-medium leading-snug tracking-[-0.015em] text-[var(--text-primary)] sm:text-[20px]">
                      {entry.title}
                    </h3>
                    <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                      {entry.summary}
                    </p>
                  </header>

                  {/* 1. Spotlight Highlights Grid */}
                  {parts.highlights.length > 0 && (
                    <div
                      className={`grid gap-2.5 ${
                        parts.highlights.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      {parts.highlights.map((item) => {
                        const meta = KIND_META[item.kind];
                        const Icon = meta.icon;
                        return (
                          <article
                            key={`${entry.id}-hl-${item.text}`}
                            className="group relative flex flex-col justify-between rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 transition-colors duration-150 hover:border-[var(--border-strong)]"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded-[6px] border ${meta.iconWrapClass}`}
                                >
                                  <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                                </span>
                                <span
                                  style={meta.pillStyle}
                                  className={`inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[10.5px] font-medium leading-none ${meta.pillClass}`}
                                >
                                  {meta.label}
                                </span>
                              </div>
                              <h4 className="mt-2.5 text-[13.5px] font-semibold leading-snug text-[var(--text-primary)]">
                                {item.text}
                              </h4>
                              {item.detail && (
                                <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                                  {item.detail}
                                </p>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {/* 2. Standard User-Facing Improvements */}
                  {parts.improvements.length > 0 && (
                    <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                      {parts.improvements.map((item) => {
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
                              <div className="text-[12.5px] font-medium leading-snug text-[var(--text-primary)]">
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

                  {/* 3. Collapsible "Under the Hood & Security" Drawer */}
                  {parts.technical.length > 0 && (
                    <div className="overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                      <button
                        type="button"
                        aria-expanded={techOpen}
                        onClick={() => toggleTechnical(entry.id)}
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
                            {parts.technical.length}{' '}
                            {parts.technical.length === 1 ? 'change' : 'changes'}
                          </span>
                        </div>
                        <ChevronDown
                          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                            techOpen ? 'rotate-180' : ''
                          }`}
                          strokeWidth={1.75}
                        />
                      </button>

                      {techOpen && (
                        <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                          {parts.technical.map((item) => {
                            const meta = KIND_META[item.kind];
                            const Icon = meta.icon;
                            return (
                              <li
                                key={`${entry.id}-tech-${item.text}`}
                                className="flex items-start gap-2.5 px-3.5 py-2.5"
                              >
                                <span
                                  style={meta.pillStyle}
                                  className={`mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border px-1.5 py-0.5 text-[10.5px] font-medium leading-none ${meta.pillClass}`}
                                >
                                  <Icon className="h-2.5 w-2.5 shrink-0" strokeWidth={1.75} />
                                  <span>{meta.label}</span>
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[12px] font-medium leading-snug text-[var(--text-primary)]">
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
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
