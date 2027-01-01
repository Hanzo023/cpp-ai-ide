import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, CornerDownLeft, Wrench } from 'lucide-react';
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
      className="flex h-full min-h-0 flex-col bg-[var(--bg-editor,var(--bg-canvas))] text-[var(--text-primary)]"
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
              className="flex min-h-[44px] md:min-h-0 items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Pre-filled batch stdin (sent on run)</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeBatchStdin('')}
              className="min-h-[44px] md:min-h-0 rounded-[6px] px-2 text-[12px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
            className="w-full resize-y rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-editor,var(--bg-canvas))] p-2 font-mono text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
      )}

      {!showBatchDrawer && batchStdin.length > 0 && (
        <button
          type="button"
          onClick={onToggleBatchDrawer}
          className="flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-left text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          <span>Batch stdin configured ({batchStdin.split('\n').length} line(s))</span>
        </button>
      )}

      {/* Main Console Output Stream */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-xs leading-5">
        {!hasOutput && status === 'idle' && (
          <div className="flex h-full min-h-[96px] flex-col items-center justify-center gap-2.5 py-2 text-center">
            <div className="flex items-center gap-2.5 text-[var(--text-secondary)]">
              <svg
                viewBox="0 0 28 24"
                width="28"
                height="24"
                fill="none"
                aria-hidden="true"
                className="vesper-term-emblem shrink-0 text-[var(--text-secondary)]"
              >
                <rect
                  x="1.5"
                  y="2"
                  width="25"
                  height="20"
                  rx="4"
                  stroke="currentColor"
                  strokeOpacity="0.4"
                  strokeWidth="1.25"
                />
                <path
                  d="M7 9l4 3-4 3"
                  stroke="var(--accent)"
                  strokeOpacity="0.85"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M14 15h6"
                  stroke="currentColor"
                  strokeOpacity="0.4"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              <div className="flex items-baseline gap-2">
                <span className="font-sans text-[13px] font-medium text-[var(--text-primary)]">
                  Ready to compile &amp; run
                </span>
                <span className="hidden sm:inline font-mono text-[11px] text-[var(--text-muted)]">
                  $ run
                </span>
              </div>
            </div>

            <div className="hidden flex-wrap items-center justify-center gap-x-4 gap-y-1.5 font-sans text-[12px] text-[var(--text-muted)] md:flex">
              <span className="inline-flex items-center gap-1">
                <kbd className="vesper-kbd">Ctrl</kbd>
                <span>+</span>
                <kbd className="vesper-kbd">Enter</kbd>
                <span className="ml-1">Run</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="vesper-kbd">Ctrl</kbd>
                <span>+</span>
                <kbd className="vesper-kbd">B</kbd>
                <span className="ml-1">Files</span>
              </span>
            </div>
            <span className="font-sans text-[12px] text-[var(--text-muted)] md:hidden">
              Tap Run to compile &amp; execute.
            </span>

            {!showBatchDrawer && batchStdin.length === 0 && (
              <button
                type="button"
                data-testid="idle-batch-stdin-btn"
                onClick={onToggleBatchDrawer}
                className="inline-flex min-h-[44px] md:min-h-0 md:h-7 items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 md:px-2.5 font-sans text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                Input (stdin)
              </button>
            )}
          </div>
        )}

        {status === 'compiling' && !hasOutput && (
          <div className="flex items-center gap-2 text-[var(--accent)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            <span>Compiling workspace...</span>
          </div>
        )}

        {stdout.length > 0 && (
          <div className="whitespace-pre-wrap break-words text-[var(--text-primary)]" data-testid="console-stdout">
            {completedLines}
            {trailingPrompt && <span>{trailingPrompt}</span>}
          </div>
        )}

        {stderr.length > 0 && (
          <div
            data-testid="console-stderr"
            className="mt-2 rounded-[6px] border border-[var(--border-subtle)] border-l-2 border-l-[var(--status-error)] bg-[color-mix(in_srgb,var(--status-error)_7%,var(--bg-surface))] p-2.5 text-[var(--status-error)] whitespace-pre-wrap break-words"
          >
            {stderr}
          </div>
        )}

        {exitCode !== null && (
          <div
            data-testid="console-exit-summary"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2 text-[12px]"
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
                className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 md:px-2 font-sans text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
              >
                <Wrench className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Ask AI to Explain</span>
              </button>
            )}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Docked Interactive Stdin Prompt Bar */}
      {isRunning && (
        <form
          onSubmit={handleSubmitStdin}
          data-testid="console-stdin-bar"
          className="vesper-stdin-bar flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] px-3 py-1.5 transition-colors focus-within:border-t-[var(--accent)]"
        >
          <span
            aria-hidden="true"
            className="shrink-0 font-mono text-sm font-semibold text-[var(--accent)]"
          >
            &gt;
          </span>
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
            placeholder={waitingForStdin ? 'Type input and press Enter...' : 'Send stdin...'}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:min-h-[28px] lg:text-xs"
          />
          <kbd className="vesper-kbd hidden shrink-0 md:inline-flex">Enter ↵</kbd>
          <button
            type="submit"
            data-testid="interactive-stdin-send-btn"
            className="v3-run-btn inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] bg-[var(--accent)] px-3 font-sans text-[12px] font-medium text-[var(--accent-fg)] md:h-7 md:min-h-0 md:px-2.5"
          >
            <span>Send</span>
            <CornerDownLeft className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          </button>
        </form>
      )}
    </div>
  );
};
