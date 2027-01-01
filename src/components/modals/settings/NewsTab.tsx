import type React from 'react';
import { useMemo, useState } from 'react';
import { ArrowUpRight, ChevronDown, Search, X } from 'lucide-react';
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
  { id: 'technical', label: 'Technical' },
];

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

  const main: ChangelogItem[] = [];
  const technical: ChangelogItem[] = [];

  for (const item of visibleItems) {
    if (isTechnicalItem(item)) {
      technical.push(item);
    } else {
      main.push(item);
    }
  }

  const technicalHasSearchHit =
    Boolean(normalizedQuery) && technical.some((item) => matchesSearch(item, normalizedQuery));

  return {
    total: visibleItems.length,
    main,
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
    <div className="space-y-6" data-testid="settings-news-panel">
      {/* Top Controls Bar */}
      <div className="space-y-3 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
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
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors duration-150 ${
                    active
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]/40'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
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
              className="v3-glass-btn inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-3.5 text-[13px] font-medium transition-colors duration-150"
            >
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>What&apos;s New</span>
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-[300px]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search updates..."
              aria-label="Search updates"
              className="h-9 w-full rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-9 pr-8 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            )}
          </div>

          {jumpVersions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-[var(--text-muted)]">Jump:</span>
              {jumpVersions.map(({ entry }) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => scrollToRelease(entry.version)}
                  className="rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[12px] tabular-nums text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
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
        <div className="rounded-[12px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-6 py-10 text-center">
          <p className="text-[15px] font-semibold text-[var(--text-primary)]">
            No updates match your current filter
          </p>
          <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
            Try clearing your search or switching back to All updates.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setSearchQuery('');
            }}
            className="v3-glass-btn mt-3.5 inline-flex h-9 items-center rounded-[6px] px-3.5 text-[13px] font-medium"
          >
            Reset filters
          </button>
        </div>
      ) : (
        /* Two-Column Timeline Feed */
        <div className="space-y-9">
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
                className="relative grid grid-cols-1 gap-3 sm:grid-cols-[124px_minmax(0,1fr)] sm:gap-6 scroll-mt-4"
              >
                {/* Left Column: Version & Date Rail */}
                <div className="relative flex flex-row items-center gap-2.5 sm:flex-col sm:items-start sm:gap-1.5 sm:pt-1">
                  {!isLast && (
                    <div
                      aria-hidden="true"
                      className="hidden sm:block absolute left-[12px] top-9 bottom-[-36px] w-px bg-[var(--border-subtle)]"
                    />
                  )}
                  <div className="relative z-10 flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-[5px] border px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums ${
                        isLatest
                          ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_14%,var(--bg-surface))] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      }`}
                    >
                      v{entry.version}
                    </span>
                    {isLatest && (
                      <span className="rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] sm:hidden">
                        Latest
                      </span>
                    )}
                  </div>
                  <time
                    dateTime={entry.date}
                    className="text-[12.5px] font-medium text-[var(--text-muted)]"
                  >
                    {formatReleaseDate(entry.date)}
                  </time>
                  {isLatest && (
                    <span className="hidden sm:inline-flex mt-0.5 rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                      Latest
                    </span>
                  )}
                </div>

                {/* Right Column: Release Content */}
                <div className="min-w-0 space-y-3.5">
                  <header className="space-y-1.5">
                    <h3 className="font-sans text-[19px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)] sm:text-[21px]">
                      {entry.title}
                    </h3>
                    <p className="text-[14px] leading-[1.6] text-[var(--text-secondary)]">
                      {entry.summary}
                    </p>
                  </header>

                  {/* Unified Release Items Card */}
                  {parts.main.length > 0 && (
                    <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                      {parts.main.map((item) => (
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
                              <h4 className="font-sans text-[14.5px] font-semibold leading-snug text-[var(--text-primary)]">
                                {item.text}
                              </h4>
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
                  {parts.technical.length > 0 && (
                    <div>
                      <button
                        type="button"
                        aria-expanded={techOpen}
                        onClick={() => toggleTechnical(entry.id)}
                        className="inline-flex items-center gap-1.5 rounded-[6px] px-1 py-1 text-[13px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                      >
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
                            techOpen ? 'rotate-180' : ''
                          }`}
                          strokeWidth={1.75}
                        />
                        <span>More technical details ({parts.technical.length})</span>
                      </button>

                      {techOpen && (
                        <ul className="mt-2 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                          {parts.technical.map((item) => (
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
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
