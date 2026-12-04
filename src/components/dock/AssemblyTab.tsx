import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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
      className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Controls */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
            {(['O0', 'O2'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                data-testid={`asm-opt-${opt}`}
                onClick={() => void handleLoad(opt)}
                className={`min-h-[44px] md:min-h-0 rounded px-2.5 md:px-2 py-0.5 font-mono font-medium transition-colors ${
                  optimization === opt
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                -{opt}
              </button>
            ))}
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={hideDirectives}
              onChange={(e) => setHideDirectives(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <span>Hide directives</span>
          </label>
        </div>

        <button
          type="button"
          data-testid="asm-refresh-btn"
          disabled={loading}
          onClick={() => void handleLoad(optimization)}
          className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Generating...' : 'Compile Intel ASM'}</span>
        </button>
      </div>

      {/* Listing */}
      <div className="min-h-0 flex-1 overflow-y-auto font-mono text-xs leading-5">
        {!assembly && !loading && (
          <div className="flex flex-col items-start gap-2 p-4 text-xs text-[var(--text-muted)]">
            <span>Compile C/C++ to inspect Intel x86-64 assembly.</span>
            <button
              type="button"
              onClick={() => void handleLoad(optimization)}
              className="min-h-[44px] md:min-h-0 rounded bg-[var(--accent)] px-3 py-1.5 font-sans text-xs font-medium text-[var(--accent-fg)]"
            >
              Generate Intel Assembly
            </button>
          </div>
        )}

        {assembly && !assembly.success && (
          <div className="p-3 text-xs text-[var(--status-error)] whitespace-pre-wrap">
            {assembly.error || 'Failed to generate assembly output.'}
          </div>
        )}

        {assembly?.success && (
          <div className="divide-y divide-[var(--border-subtle)]/40">
            {visibleLines.map((line, idx) => {
              const isSynced =
                highlightedSourceLine !== null && line.sourceLine === highlightedSourceLine;
              const altTint = line.sourceLine ? line.sourceLine % 2 === 0 : false;
              return (
                <div
                  key={`${idx}-${line.sourceLine ?? 'x'}`}
                  onMouseEnter={() => onHoverSourceLine(line.sourceLine ?? null)}
                  onMouseLeave={() => onHoverSourceLine(null)}
                  onClick={() => line.sourceLine && onJumpToSourceLine(line.sourceLine)}
                  className={`flex items-baseline gap-3 px-3 py-0.5 transition-colors ${
                    line.sourceLine ? 'cursor-pointer' : ''
                  } ${
                    isSynced
                      ? 'bg-[var(--bg-active-row)]'
                      : altTint
                        ? 'bg-[var(--bg-surface)]'
                        : 'bg-[var(--bg-canvas)]'
                  }`}
                >
                  <span className="w-10 shrink-0 select-none text-right text-[10px] tabular-nums text-[var(--text-muted)]">
                    {line.sourceLine ? `L${String(line.sourceLine).padStart(2, '0')}` : ''}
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
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
