import type React from 'react';
import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Info,
  Layers,
  Wrench,
} from 'lucide-react';
import { getLanguageDefinition } from '@shared/languages';
import type {
  CompilerDiagnostic,
  DiagnosticSource,
  ForeignSyntaxDiagnostic,
  SupportedLanguageId,
} from '@shared/types';

type SourceBadgeKey = DiagnosticSource | 'foreign';

interface SourceBadgeMeta {
  label: string;
  colorVar: string;
}

const SOURCE_BADGE_META: Record<SourceBadgeKey, SourceBadgeMeta> = {
  gcc: { label: 'gcc', colorVar: '--text-secondary' },
  sarif: { label: 'sarif', colorVar: '--text-secondary' },
  clangd: { label: 'clangd', colorVar: '--accent' },
  asan: { label: 'asan', colorVar: '--status-error' },
  ubsan: { label: 'ubsan', colorVar: '--status-error' },
  cppcheck: { label: 'cppcheck', colorVar: '--status-warning' },
  fanalyzer: { label: 'fanalyzer', colorVar: '--status-warning' },
  python: { label: 'python', colorVar: '--accent' },
  ruff: { label: 'ruff', colorVar: '--status-warning' },
  tsc: { label: 'tsc', colorVar: '--accent' },
  ts: { label: 'tsc', colorVar: '--accent' },
  biome: { label: 'biome', colorVar: '--status-success' },
  sql: { label: 'sql', colorVar: '--accent' },
  html: { label: 'html', colorVar: '--status-warning' },
  pseudocode: { label: 'pseudocode', colorVar: '--accent' },
  dotnet: { label: 'dotnet', colorVar: '--accent' },
  java: { label: 'java', colorVar: '--status-warning' },
  go: { label: 'go', colorVar: '--accent' },
  rust: { label: 'rust', colorVar: '--status-warning' },
  shellcheck: { label: 'shellcheck', colorVar: '--status-success' },
  runner: { label: 'runner', colorVar: '--text-secondary' },
  foreign: { label: 'foreign', colorVar: '--diag-foreign' },
};

function renderSourceBadge(source: DiagnosticSource) {
  const meta = SOURCE_BADGE_META[source] ?? { label: source, colorVar: '--text-secondary' };
  const color = `var(${meta.colorVar})`;
  return (
    <span
      data-testid={`problem-source-badge-${meta.label}`}
      style={{
        color,
        borderColor: `color-mix(in srgb, ${color} 42%, var(--border-subtle))`,
        backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
      }}
      className="inline-flex shrink-0 items-center rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none tracking-tight"
    >
      {meta.label}
    </span>
  );
}

interface ProblemsTabProps {
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics: ForeignSyntaxDiagnostic[];
  onJumpToLocation: (line: number, column: number, fileName?: string) => void;
  onSwitchLanguage: (targetLang: SupportedLanguageId) => void;
  onConvertWithAi: (fromLang: SupportedLanguageId, toLang: SupportedLanguageId) => void;
  onFixWithAi: (diagnostic: CompilerDiagnostic) => void;
}

type FilterMode = 'all' | 'errors' | 'warnings' | 'foreign';

export const ProblemsTab: React.FC<ProblemsTabProps> = ({
  diagnostics,
  foreignDiagnostics,
  onJumpToLocation,
  onSwitchLanguage,
  onConvertWithAi,
  onFixWithAi,
}) => {
  const [filter, setFilter] = useState<FilterMode>('all');

  const errorCount = useMemo(
    () => diagnostics.filter((d) => d.severity === 'error').length,
    [diagnostics]
  );
  const warningCount = useMemo(
    () =>
      diagnostics.filter(
        (d) => d.severity === 'warning' || d.severity === 'info' || d.severity === 'hint'
      ).length,
    [diagnostics]
  );

  const visibleCompilerDiags = useMemo(() => {
    if (filter === 'foreign') return [];
    if (filter === 'errors') return diagnostics.filter((d) => d.severity === 'error');
    if (filter === 'warnings') return diagnostics.filter((d) => d.severity !== 'error');
    return diagnostics;
  }, [diagnostics, filter]);

  const visibleForeignDiags = useMemo(() => {
    if (filter === 'errors' || filter === 'warnings') return [];
    return foreignDiagnostics;
  }, [foreignDiagnostics, filter]);

  const totalIssues = diagnostics.length + foreignDiagnostics.length;
  const totalVisible = visibleCompilerDiags.length + visibleForeignDiags.length;

  const filterItems: Array<{
    id: FilterMode;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }> = [
    { id: 'all', label: 'All', count: totalIssues, icon: Layers },
    { id: 'errors', label: 'Errors', count: errorCount, icon: AlertCircle },
    { id: 'warnings', label: 'Warnings', count: warningCount, icon: AlertTriangle },
    { id: 'foreign', label: 'Foreign Syntax', count: foreignDiagnostics.length, icon: ArrowRightLeft },
  ];

  return (
    <div
      data-testid="problems-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-editor,var(--bg-canvas))] text-[var(--text-primary)]"
    >
      {/* Recessed Drafting Slate Segmented Filter Strip */}
      <div className="flex shrink-0 flex-wrap items-center border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] p-0.5">
          {filterItems.map(({ id, label, count, icon: Icon }) => {
            const active = filter === id;
            const isForeignPill = id === 'foreign';
            const isErrorPill = id === 'errors';
            const isWarnPill = id === 'warnings';

            const iconTint =
              isErrorPill && count > 0
                ? 'text-[var(--status-error)]'
                : isWarnPill && count > 0
                  ? 'text-[var(--status-warning)]'
                  : isForeignPill && count > 0
                    ? 'text-[var(--diag-foreign)]'
                    : '';

            return (
              <button
                key={id}
                type="button"
                data-testid={`problems-filter-${id}`}
                aria-pressed={active}
                onClick={() => setFilter(id)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors md:h-6 md:min-h-0 md:px-2 ${
                  active
                    ? isForeignPill
                      ? 'border-[color-mix(in_srgb,var(--diag-foreign)_50%,transparent)] bg-[var(--diag-foreign-bg)] text-[var(--diag-foreign)]'
                      : 'v3-active-pill text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className={`h-3 w-3 shrink-0 ${iconTint}`} strokeWidth={1.75} />
                <span className="whitespace-nowrap">{label}</span>
                <span
                  className={`rounded-[3px] px-1 font-mono text-[11px] leading-4 tabular-nums ${
                    active
                      ? isForeignPill
                        ? 'bg-[color-mix(in_srgb,var(--diag-foreign)_18%,transparent)] text-[var(--diag-foreign)]'
                        : 'bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] text-[var(--text-primary)]'
                      : 'bg-[color-mix(in_srgb,var(--text-secondary)_10%,transparent)] text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Diagnostic Rows */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {totalVisible === 0 ? (
          <div className="flex h-full min-h-[112px] flex-col items-center justify-center gap-2 p-4 text-center">
            <svg
              viewBox="0 0 28 28"
              width="30"
              height="30"
              fill="none"
              aria-hidden="true"
              className={`vesper-term-emblem shrink-0 ${
                totalIssues === 0
                  ? 'text-[var(--status-success)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <path
                d="M14 2.5L4.5 6.3v6.9c0 5.9 4 10.6 9.5 12.3 5.5-1.7 9.5-6.4 9.5-12.3V6.3L14 2.5z"
                stroke="currentColor"
                strokeOpacity="0.45"
                strokeWidth="1.25"
                strokeLinejoin="round"
              />
              <path
                d="M10.2 14.1l2.6 2.6 5.2-5.4"
                stroke="currentColor"
                strokeOpacity={totalIssues === 0 ? '0.82' : '0.45'}
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div className="space-y-0.5">
              <div className="font-sans text-[13px] font-medium text-[var(--text-primary)]">
                {totalIssues === 0 ? 'Workspace clean' : 'No matching diagnostics'}
              </div>
              <p className="font-sans text-[12px] text-[var(--text-muted)]">
                {totalIssues === 0
                  ? 'Zero compiler diagnostics or cross-language mismatches.'
                  : 'No diagnostics match the active filter.'}
              </p>
            </div>
            {totalIssues > 0 && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="mt-1 inline-flex min-h-[44px] items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:min-h-0"
              >
                Show all ({totalIssues})
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {/* Foreign Syntax Rows */}
            {visibleForeignDiags.map((diag, idx) => {
              const targetLang = getLanguageDefinition(diag.detectedLanguage);
              return (
                <div
                  key={`foreign-${diag.line}-${diag.column}-${idx}`}
                  data-testid="problem-row-foreign"
                  className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-[var(--diag-foreign)] bg-[var(--diag-foreign-bg)] px-3 py-2 text-xs transition-colors hover:bg-[color-mix(in_srgb,var(--diag-foreign)_16%,transparent)]"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToLocation(diag.line, diag.column)}
                    className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 text-left md:min-h-0"
                  >
                    <span
                      data-testid="problem-source-badge-foreign"
                      className="mt-0.5 inline-flex shrink-0 items-center rounded-[3px] border border-[color-mix(in_srgb,var(--diag-foreign)_50%,transparent)] bg-[color-mix(in_srgb,var(--diag-foreign)_12%,transparent)] px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-[var(--diag-foreign)]"
                    >
                      foreign
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[var(--text-primary)]">{diag.message}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                        <span className="inline-flex items-center rounded-[3px] border border-[color-mix(in_srgb,var(--diag-foreign)_32%,var(--border-subtle))] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--text-primary)]">
                          {diag.line}:{diag.column}
                        </span>
                        <span>
                          Detected {targetLang.name} (`{diag.matchedConstruct}`)
                        </span>
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="problem-switch-language-btn"
                      onClick={() => onSwitchLanguage(diag.detectedLanguage)}
                      className="v3-run-btn inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--diag-foreign)] bg-[var(--diag-foreign)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)] md:h-6 md:min-h-0 md:px-2"
                    >
                      <ArrowRightLeft className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                      <span>Switch to {targetLang.name}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="problem-convert-ai-btn"
                      onClick={() =>
                        onConvertWithAi(diag.detectedLanguage, diag.selectedLanguage)
                      }
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] md:h-6 md:min-h-0 md:px-2"
                    >
                      <Wrench className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                      <span>Convert with AI</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Standard Compiler / SARIF Diagnostics */}
            {visibleCompilerDiags.map((diag, idx) => {
              const isError = diag.severity === 'error';
              const isWarning = diag.severity === 'warning';
              const leftBorderClass = isError
                ? 'border-l-[var(--status-error)]'
                : isWarning
                  ? 'border-l-[var(--status-warning)]'
                  : 'border-l-[var(--status-info)]';
              return (
                <div
                  key={`diag-${diag.fileName ?? 'active'}-${diag.line}-${diag.column}-${idx}`}
                  data-testid="problem-row-compiler"
                  className={`flex flex-wrap items-center justify-between gap-2 border-l-2 ${leftBorderClass} px-3 py-2 text-xs transition-colors hover:bg-[var(--bg-hover)]`}
                >
                  <button
                    type="button"
                    onClick={() => onJumpToLocation(diag.line, diag.column, diag.fileName)}
                    className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 text-left md:min-h-0"
                  >
                    {isError ? (
                      <AlertCircle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-error)]"
                        strokeWidth={1.75}
                      />
                    ) : isWarning ? (
                      <AlertTriangle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <Info
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-info)]"
                        strokeWidth={1.75}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-[var(--text-primary)]">{diag.message}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                        <span className="inline-flex items-center rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--text-secondary)]">
                          {diag.fileName ? `${diag.fileName}:` : ''}
                          {diag.line}:{diag.column}
                        </span>
                        {diag.ruleId && (
                          <span className="inline-flex items-center rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--text-secondary)]">
                            {diag.ruleId}
                          </span>
                        )}
                        {diag.source && renderSourceBadge(diag.source)}
                      </div>
                    </div>
                  </button>

                  {isError && (
                    <button
                      type="button"
                      data-testid="fix-with-ai-btn"
                      onClick={() => onFixWithAi(diag)}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] md:h-6 md:min-h-0 md:px-2"
                    >
                      <Wrench className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                      <span>Fix with AI</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
