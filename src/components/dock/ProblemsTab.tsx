import React, { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowRightLeft, CheckCircle2, Info, Sparkles } from 'lucide-react';
import { getLanguageDefinition } from '@shared/languages';
import type {
  CompilerDiagnostic,
  ForeignSyntaxDiagnostic,
  SupportedLanguageId,
} from '@shared/types';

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
    () => diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'info' || d.severity === 'hint').length,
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

  const totalVisible = visibleCompilerDiags.length + visibleForeignDiags.length;

  return (
    <div
      data-testid="problems-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        {(
          [
            { id: 'all', label: `All (${diagnostics.length + foreignDiagnostics.length})` },
            { id: 'errors', label: `Errors (${errorCount})` },
            { id: 'warnings', label: `Warnings (${warningCount})` },
            { id: 'foreign', label: `Foreign Syntax (${foreignDiagnostics.length})` },
          ] as Array<{ id: FilterMode; label: string }>
        ).map((item) => {
          const active = filter === item.id;
          const isForeignPill = item.id === 'foreign';
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`problems-filter-${item.id}`}
              onClick={() => setFilter(item.id)}
              className={`inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center rounded px-2 font-mono text-[11px] tabular-nums transition-colors ${
                active
                  ? isForeignPill
                    ? 'bg-[var(--diag-foreign-bg)] text-[var(--diag-foreign)] border border-[var(--diag-foreign)]'
                    : 'bg-[var(--bg-active-row)] text-[var(--text-primary)] border border-[var(--border-strong)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Diagnostic Rows */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {totalVisible === 0 ? (
          <div className="flex items-center gap-2 p-4 text-xs text-[var(--text-muted)]">
            <CheckCircle2 className="h-4 w-4 text-[var(--status-success)]" />
            <span>No compiler diagnostics or language mismatches.</span>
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
                  className="flex flex-wrap items-center justify-between gap-2 bg-[var(--diag-foreign-bg)] px-3 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToLocation(diag.line, diag.column)}
                    className="flex min-h-[44px] md:min-h-0 min-w-0 flex-1 items-start gap-2 text-left"
                  >
                    <span className="mt-0.5 shrink-0 rounded border border-[var(--diag-foreign)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--diag-foreign)]">
                      Foreign Syntax
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[var(--text-primary)]">{diag.message}</div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                        Line {diag.line}:{diag.column} · Detected {targetLang.name} (`{diag.matchedConstruct}`)
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="problem-switch-language-btn"
                      onClick={() => onSwitchLanguage(diag.detectedLanguage)}
                      className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--diag-foreign)] px-2 text-[11px] font-medium text-[var(--accent-fg)] hover:opacity-90"
                    >
                      <ArrowRightLeft className="h-3 w-3" />
                      <span>Switch to {targetLang.name}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="problem-convert-ai-btn"
                      onClick={() =>
                        onConvertWithAi(diag.detectedLanguage, diag.selectedLanguage)
                      }
                      className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--accent)]" />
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
              return (
                <div
                  key={`diag-${diag.fileName ?? 'active'}-${diag.line}-${diag.column}-${idx}`}
                  data-testid="problem-row-compiler"
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-[var(--bg-hover)]"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToLocation(diag.line, diag.column, diag.fileName)}
                    className="flex min-h-[44px] md:min-h-0 min-w-0 flex-1 items-start gap-2 text-left"
                  >
                    {isError ? (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
                    ) : isWarning ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
                    ) : (
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-[var(--text-primary)]">{diag.message}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                        <span>
                          {diag.fileName ? `${diag.fileName}:` : ''}
                          {diag.line}:{diag.column}
                        </span>
                        {diag.ruleId && (
                          <span className="rounded bg-[var(--bg-elevated)] px-1 text-[10px] text-[var(--text-secondary)]">
                            {diag.ruleId}
                          </span>
                        )}
                        {diag.source && <span>[{diag.source}]</span>}
                      </div>
                    </div>
                  </button>

                  {isError && (
                    <button
                      type="button"
                      data-testid="fix-with-ai-btn"
                      onClick={() => onFixWithAi(diag)}
                      className="inline-flex min-h-[44px] md:min-h-0 md:h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--accent)]" />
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
