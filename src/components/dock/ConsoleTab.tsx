import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CornerDownLeft, Sparkles, Terminal } from 'lucide-react';
import type { CompilerStatus } from '@/types/workbench';

interface ConsoleTabProps {
  status: CompilerStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  executionTimeMs: number | null;
  waitingForStdin: boolean;
  batchStdin: string;
  onChangeBatchStdin: (stdin: string) => void;
  onSendInteractiveStdin: (data: string) => void;
  onAskAiExplain: (stderrText: string) => void;
  showBatchDrawer: boolean;
  onToggleBatchDrawer: () => void;
}

export const ConsoleTab: React.FC<ConsoleTabProps> = ({
  status,
  stdout,
  stderr,
  exitCode,
  executionTimeMs,
  waitingForStdin,
  batchStdin,
  onChangeBatchStdin,
  onSendInteractiveStdin,
  onAskAiExplain,
  showBatchDrawer,
  onToggleBatchDrawer,
}) => {
  const [inlineInput, setInlineInput] = useState('');
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  const isRunning = status === 'running' || status === 'waiting_stdin';
  const hasOutput = stdout.length > 0 || stderr.length > 0 || exitCode !== null;

  useEffect(() => {
    if (waitingForStdin || status === 'waiting_stdin') {
      inlineInputRef.current?.focus();
    }
  }, [waitingForStdin, status, stdout]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ block: 'end' });
  }, [stdout, stderr, exitCode, status]);

  const handleSubmitStdin = (e: React.FormEvent) => {
    e.preventDefault();
    onSendInteractiveStdin(`${inlineInput}\n`);
    setInlineInput('');
  };

  // Split stdout so an un-newlined prompt (e.g. `cout << "Enter x: ";`) sits inline right before the input box
  const lastNewlineIdx = stdout.lastIndexOf('\n');
  const completedLines = lastNewlineIdx >= 0 ? stdout.slice(0, lastNewlineIdx + 1) : '';
  const trailingPrompt = lastNewlineIdx >= 0 ? stdout.slice(lastNewlineIdx + 1) : stdout;

  return (
    <div
      data-testid="console-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Collapsible Batch stdin Drawer */}
      {showBatchDrawer && (
        <div
          data-testid="batch-stdin-drawer"
          className="max-h-[40%] shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <button
              type="button"
              onClick={onToggleBatchDrawer}
              className="flex min-h-[44px] md:min-h-0 items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Pre-filled Batch Stdin (Sent on Run)</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeBatchStdin('')}
              className="min-h-[44px] md:min-h-0 px-2 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Clear stdin
            </button>
          </div>
          <textarea
            data-testid="batch-stdin-textarea"
            rows={3}
            value={batchStdin}
            onChange={(e) => onChangeBatchStdin(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Enter lines fed to stdin when program starts..."
            className="w-full resize-y rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2 font-mono text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
      )}

      {!showBatchDrawer && batchStdin.length > 0 && (
        <button
          type="button"
          onClick={onToggleBatchDrawer}
          className="flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-left text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
        >
          <ChevronRight className="h-3 w-3" />
          <span>Batch stdin configured ({batchStdin.split('\n').length} line(s))</span>
        </button>
      )}

      {/* Main Console Output Stream */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-xs leading-5">
        {!hasOutput && status === 'idle' && (
          <div className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
            <Terminal className="h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="md:hidden">Ready. Tap Run to compile &amp; run.</span>
              <span className="hidden md:inline">Ready. Press Ctrl+Enter to compile &amp; run.</span>
            </span>
            {!showBatchDrawer && batchStdin.length === 0 && (
              <button
                type="button"
                data-testid="idle-batch-stdin-btn"
                onClick={onToggleBatchDrawer}
                className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 md:px-2 font-sans text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                Input (stdin)
              </button>
            )}
          </div>
        )}

        {status === 'compiling' && !hasOutput && (
          <div className="text-[var(--accent)]">Compiling workspace...</div>
        )}

        {(stdout.length > 0 || isRunning) && (
          <div className="whitespace-pre-wrap break-words text-[var(--text-primary)]" data-testid="console-stdout">
            {completedLines}
            {trailingPrompt && <span>{trailingPrompt}</span>}
            {isRunning && (
              <form
                onSubmit={handleSubmitStdin}
                className="mt-1.5 flex w-full max-w-full items-center gap-1.5 md:mt-1 md:inline-flex md:w-auto md:align-baseline"
              >
                <input
                  ref={inlineInputRef}
                  type="text"
                  data-testid="interactive-stdin-input"
                  aria-label="Standard input"
                  value={inlineInput}
                  onChange={(e) => setInlineInput(e.target.value)}
                  onFocus={() => scrollEndRef.current?.scrollIntoView({ block: 'end' })}
                  enterKeyHint="send"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={waitingForStdin ? 'Type input and press Enter...' : 'stdin...'}
                  className="min-h-[44px] min-w-0 max-w-full flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:min-h-0 md:min-w-[160px] md:flex-none md:px-2 md:py-0.5 lg:text-xs"
                />
                <button
                  type="submit"
                  data-testid="interactive-stdin-send-btn"
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded bg-[var(--accent)] px-3 font-sans text-[11px] font-medium text-[var(--accent-fg)] hover:opacity-90 md:h-6 md:min-h-0 md:px-2"
                >
                  <span>Send</span>
                  <CornerDownLeft className="h-3 w-3" />
                </button>
              </form>
            )}
          </div>
        )}

        {stderr.length > 0 && (
          <div
            data-testid="console-stderr"
            className="mt-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-[var(--status-error)] whitespace-pre-wrap break-words"
          >
            {stderr}
          </div>
        )}

        {exitCode !== null && (
          <div
            data-testid="console-exit-summary"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2 text-[11px]"
          >
            <div className="flex items-center gap-2 font-mono tabular-nums">
              <span
                className={
                  exitCode === 0
                    ? 'text-[var(--status-success)]'
                    : 'text-[var(--status-error)]'
                }
              >
                Process exited with code {exitCode}
              </span>
              {executionTimeMs !== null && (
                <span className="text-[var(--text-muted)]">· {executionTimeMs}ms</span>
              )}
            </div>

            {(exitCode !== 0 || stderr.trim().length > 0) && (
              <button
                type="button"
                data-testid="ask-ai-explain-btn"
                onClick={() => onAskAiExplain(stderr || `Program exited with code ${exitCode}`)}
                className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 font-sans text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
              >
                <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                <span>Ask AI to Explain</span>
              </button>
            )}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>
    </div>
  );
};
