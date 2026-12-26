import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Database } from 'lucide-react';
import { toast } from 'sonner';
import type { SqlCellValue, SqlResultSet } from '@shared/types';

interface SqlResultsTabProps {
  results: SqlResultSet[];
  stderr: string;
}

function formatCsv(rs: SqlResultSet): string {
  const escape = (val: SqlCellValue) => {
    if (val === null) return 'NULL';
    const str = String(val);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const header = rs.columns.map(escape).join(',');
  const rows = rs.rows.map((r) => r.map(escape).join(','));
  return [header, ...rows].join('\n');
}

export const SqlResultsTab: React.FC<SqlResultsTabProps> = ({ results, stderr }) => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [copiedType, setCopiedType] = useState<'csv' | 'json' | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const safeIdx = Math.min(selectedIdx, Math.max(0, results.length - 1));
  const activeResult = results[safeIdx] ?? null;

  const handleCopy = async (mode: 'csv' | 'json') => {
    if (!activeResult) return;
    const payload =
      mode === 'csv'
        ? formatCsv(activeResult)
        : JSON.stringify(
            activeResult.rows.map((row) =>
              Object.fromEntries(activeResult.columns.map((col, idx) => [col, row[idx]]))
            ),
            null,
            2
          );
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(payload);
      setCopiedType(mode);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedType(null);
      }, 1500);
    } catch {
      toast.error(`Failed to copy ${mode.toUpperCase()} to clipboard.`);
    }
  };

  return (
    <div
      data-testid="sql-results-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {stderr.trim().length > 0 && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--status-error)]">
          {stderr}
        </div>
      )}

      {results.length === 0 ? (
        <div className="flex items-center gap-2 p-4 text-xs text-[var(--text-muted)]">
          <Database className="h-4 w-4 shrink-0" />
          <span>Execute SQL statements (Ctrl+Enter) to inspect result tables.</span>
        </div>
      ) : (
        <>
          {/* Statement Switcher & Copy Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {results.map((rs, idx) => (
                <button
                  key={`${rs.statementIndex}-${idx}`}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`min-h-[44px] md:min-h-0 rounded px-2 py-0.5 font-mono text-[11px] tabular-nums ${
                    idx === safeIdx
                      ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)] border border-[var(--border-strong)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  Result #{idx + 1} ({rs.rows.length} rows)
                </button>
              ))}
              {activeResult?.executionTimeMs !== undefined && (
                <span className="ml-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                  · {activeResult.executionTimeMs}ms
                </span>
              )}
            </div>

            {activeResult && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="sql-copy-csv-btn"
                  onClick={() => void handleCopy('csv')}
                  className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 md:px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copiedType === 'csv' ? <Check className="h-3 w-3 text-[var(--status-success)]" /> : <Copy className="h-3 w-3" />}
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  data-testid="sql-copy-json-btn"
                  onClick={() => void handleCopy('json')}
                  className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 md:px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copiedType === 'json' ? <Check className="h-3 w-3 text-[var(--status-success)]" /> : <Copy className="h-3 w-3" />}
                  <span>JSON</span>
                </button>
              </div>
            )}
          </div>

          {/* Data Table */}
          {activeResult && (
            <div className="min-h-0 flex-1 overflow-auto">
              {activeResult.columns.length === 0 ? (
                <div className="p-3 font-mono text-xs text-[var(--status-success)]">
                  Statement executed cleanly
                  {activeResult.rowsAffected !== undefined
                    ? ` (${activeResult.rowsAffected} row(s) affected).`
                    : '.'}
                </div>
              ) : (
                <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                  <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]">
                    <tr>
                      <th className="border-b border-r border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
                        #
                      </th>
                      {activeResult.columns.map((col) => (
                        <th
                          key={col}
                          className="border-b border-r border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {activeResult.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[var(--bg-hover)]">
                        <td className="border-r border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-muted)]">
                          {rIdx + 1}
                        </td>
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="border-r border-[var(--border-subtle)] px-2.5 py-1 whitespace-nowrap"
                          >
                            {cell === null ? (
                              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                NULL
                              </span>
                            ) : (
                              <span className="text-[var(--text-primary)]">{String(cell)}</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
