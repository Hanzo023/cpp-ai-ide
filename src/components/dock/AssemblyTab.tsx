import type React from 'react';
import { useMemo, useState } from 'react';
import { Cpu, EyeOff, RefreshCw } from 'lucide-react';
import type { AssemblyResult } from '@shared/types';

interface AssemblyTabProps {
  assembly: AssemblyResult | null;
  onFetchAssembly: (optimization?: 'O0' | 'O2') => Promise<void>;
  highlightedSourceLine: number | null;
  onHoverSourceLine: (line: number | null) => void;
  onJumpToSourceLine: (line: number) => void;
}

export const AssemblyTab: React.FC<AssemblyTabProps> = ({
  assembly,
  onFetchAssembly,
  highlightedSourceLine,
  onHoverSourceLine,
  onJumpToSourceLine,
}) => {
  const [optimization, setOptimization] = useState<'O0' | 'O2'>('O0');
  const [hideDirectives, setHideDirectives] = useState(true);
  const [loading, setLoading] = useState(false);

  const visibleLines = useMemo(() => {
    const lines = assembly?.asmLines ?? [];
    if (!hideDirectives) return lines;
    return lines.filter((l) => !l.isDirective);
  }, [assembly, hideDirectives]);

  const handleLoad = async (opt: 'O0' | 'O2') => {
    setOptimization(opt);
    setLoading(true);
    try {
      await onFetchAssembly(opt);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      data-testid="assembly-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-editor,var(--bg-canvas))] text-[var(--text-primary)]"
    >
      {/* Flat 1px Drafting Slate Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Segmented -O0 | -O2 Toggle */}
          <div className="inline-flex items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] p-0.5 text-[12px]">
            {(['O0', 'O2'] as const).map((opt) => {
              const active = optimization === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  data-testid={`asm-opt-${opt}`}
                  aria-pressed={active}
                  onClick={() => void handleLoad(opt)}
                  className={`min-h-[44px] rounded-[6px] border px-2.5 font-mono text-[12px] font-medium tabular-nums transition-colors md:h-[22px] md:min-h-0 md:px-2 ${
                    active
                      ? 'v3-active-pill text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  -{opt}
                </button>
              );
            })}
          </div>

          {/* Clean Hide Directives Pill Toggle */}
          <label
            className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors md:h-6 md:min-h-0 md:px-2 ${
              hideDirectives
                ? 'v3-active-pill text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <input
              type="checkbox"
              checked={hideDirectives}
              onChange={(e) => setHideDirectives(e.target.checked)}
              className="sr-only"
            />
            <EyeOff className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            <span>Hide directives</span>
          </label>
        </div>

        <button
          type="button"
          data-testid="asm-refresh-btn"
          disabled={loading}
          onClick={() => void handleLoad(optimization)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 md:h-6 md:min-h-0 md:px-2"
        >
          <RefreshCw
            className={`h-3 w-3 shrink-0 ${loading ? 'animate-spin text-[var(--accent)]' : ''}`}
            strokeWidth={1.75}
          />
          <span>{loading ? 'Generating...' : 'Compile Intel ASM'}</span>
        </button>
      </div>

      {/* Listing */}
      <div className="min-h-0 flex-1 overflow-y-auto font-mono text-xs leading-5">
        {!assembly && !loading && (
          <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2.5 p-4 text-center">
            <div className="flex items-center gap-2.5">
              <svg
                viewBox="0 0 28 28"
                width="28"
                height="28"
                fill="none"
                aria-hidden="true"
                className="vesper-term-emblem shrink-0 text-[var(--text-secondary)]"
              >
                <rect
                  x="7"
                  y="7"
                  width="14"
                  height="14"
                  rx="2.5"
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth="1.25"
                />
                <rect
                  x="11"
                  y="11"
                  width="6"
                  height="6"
                  rx="1"
                  stroke="var(--accent)"
                  strokeOpacity="0.78"
                  strokeWidth="1.25"
                />
                <path
                  d="M11 3.5v3M14 3.5v3M17 3.5v3M11 21.5v3M14 21.5v3M17 21.5v3M3.5 11h3M3.5 14h3M3.5 17h3M21.5 11h3M21.5 14h3M21.5 17h3"
                  stroke="currentColor"
                  strokeOpacity="0.4"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                />
              </svg>
              <span className="font-sans text-[13px] font-medium text-[var(--text-primary)]">
                Intel x86-64 Assembly
              </span>
            </div>

            <p className="max-w-md font-sans text-[12px] text-[var(--text-muted)]">
              Compile C/C++ to inspect optimized Intel x86-64 instructions.
            </p>

            <button
              type="button"
              onClick={() => void handleLoad(optimization)}
              className="v3-run-btn mt-0.5 inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-3.5 py-1.5 font-sans text-xs font-medium text-[var(--accent-fg)] md:h-8 md:min-h-0"
            >
              <Cpu className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Generate Intel Assembly</span>
            </button>
          </div>
        )}

        {!assembly && loading && (
          <div className="flex h-full min-h-[120px] items-center justify-center gap-2 p-4 font-sans text-xs text-[var(--accent)]">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
            <span>Generating Intel x86-64 assembly (-{optimization})...</span>
          </div>
        )}

        {assembly && !assembly.success && (
          <div className="m-3 whitespace-pre-wrap rounded-[6px] border border-[var(--border-subtle)] border-l-2 border-l-[var(--status-error)] bg-[var(--bg-surface)] p-3 text-xs text-[var(--status-error)]">
            {assembly.error || 'Failed to generate assembly output.'}
          </div>
        )}

        {assembly?.success && (
          <div className="min-h-full bg-[var(--bg-editor,var(--bg-canvas))] py-1">
            {visibleLines.map((line, idx) => {
              const sourceLine = line.sourceLine;
              const isSynced =
                highlightedSourceLine !== null && sourceLine === highlightedSourceLine;
              const altTint = sourceLine ? sourceLine % 2 === 0 : false;
              const rowClassName = `flex w-full items-baseline gap-3 px-3 py-0.5 text-left transition-colors ${
                sourceLine ? 'cursor-pointer' : ''
              } ${
                isSynced
                  ? 'bg-[var(--bg-active-row)] shadow-[inset_2px_0_0_var(--accent)]'
                  : altTint
                    ? 'bg-[color-mix(in_srgb,var(--bg-surface)_55%,transparent)]'
                    : 'bg-transparent'
              } ${sourceLine && !isSynced ? 'hover:bg-[var(--bg-hover)]' : ''}`;

              const rowContent = (
                <>
                  <span className="w-11 shrink-0 select-none text-right">
                    {sourceLine ? (
                      <span
                        className={`inline-flex items-center justify-center rounded-[3px] border px-1.5 py-0.5 text-[11px] leading-none tabular-nums ${
                          isSynced
                            ? 'border-[color-mix(in_srgb,var(--accent)_52%,transparent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                        }`}
                      >
                        L{String(sourceLine).padStart(2, '0')}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`min-w-0 flex-1 whitespace-pre ${
                      line.isDirective
                        ? 'text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {line.text}
                  </span>
                </>
              );

              if (sourceLine) {
                return (
                  <button
                    key={`${idx}-${sourceLine}`}
                    type="button"
                    onMouseEnter={() => onHoverSourceLine(sourceLine)}
                    onMouseLeave={() => onHoverSourceLine(null)}
                    onFocus={() => onHoverSourceLine(sourceLine)}
                    onBlur={() => onHoverSourceLine(null)}
                    onClick={() => onJumpToSourceLine(sourceLine)}
                    className={rowClassName}
                  >
                    {rowContent}
                  </button>
                );
              }

              return (
                <div key={`${idx}-x`} className={rowClassName}>
                  {rowContent}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
