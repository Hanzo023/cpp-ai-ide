import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  StepForward,
} from 'lucide-react';
import type {
  CapabilitiesResponse,
  DebugVariable,
  SupportedLanguageId,
} from '@shared/types';
import { getStepDebugAvailability } from '@/hooks/useDebugger';
import type { UseDebuggerResult } from '@/types/workbench';

interface StepMemoryTabProps {
  dbg: UseDebuggerResult;
  onStartDebug: () => void;
  onJumpToLine?: (line: number, fileName?: string) => void;
  activeLanguage?: SupportedLanguageId;
  capabilities?: CapabilitiesResponse | null;
  capabilitiesResolved?: boolean;
}

export const StepMemoryTab: React.FC<StepMemoryTabProps> = ({
  dbg,
  onStartDebug,
  onJumpToLine,
  activeLanguage,
  capabilities = null,
  capabilitiesResolved = true,
}) => {
  const [stdinText, setStdinText] = useState('');
  const {
    status,
    snapshots,
    currentStepIndex,
    currentSnapshot,
    isPlaying,
    error,
    diagnostics,
    exitMessage,
    stdout,
    stderr,
    stepOver,
    stepInto,
    stepOut,
    continueExec,
    jumpToStep,
    togglePlay,
    sendDebugStdin,
    stopDebug,
    resetDebug,
  } = dbg;

  const availability = getStepDebugAvailability(
    activeLanguage,
    capabilities,
    capabilitiesResolved
  );
  const startBlocked =
    Boolean(activeLanguage) && !availability.available && availability.state !== 'loading';

  const isLiveSession =
    status === 'starting' ||
    status === 'paused' ||
    status === 'running' ||
    status === 'waiting_stdin';

  const totalSteps = snapshots.length;
  const canStepLiveNext =
    isLiveSession && status === 'paused' && currentStepIndex >= totalSteps - 1;
  const isScrubbingHistory =
    status === 'paused' && totalSteps > 0 && currentStepIndex < totalSteps - 1;
  const displayedStdout = isScrubbingHistory
    ? (currentSnapshot?.stdoutSoFar ?? stdout)
    : stdout || currentSnapshot?.stdoutSoFar || '';
  const trailingNewlineIdx = displayedStdout.lastIndexOf('\n');
  const waitingPrompt =
    trailingNewlineIdx >= 0 ? displayedStdout.slice(trailingNewlineIdx + 1) : displayedStdout;
  const changedSet = new Set(currentSnapshot?.changedVariables ?? []);

  const renderVariableChip = (v: DebugVariable) => {
    const isChanged = v.changed || changedSet.has(v.name);
    return (
      <div
        key={`${v.name}-${v.address ?? ''}`}
        data-testid={`debug-var-${v.name}`}
        className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
          isChanged
            ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="font-semibold text-[var(--text-primary)]">{v.name}</span>
          <span className="text-[10px] text-[var(--text-muted)]">{v.type}</span>
          {v.address && <span className="text-[10px] text-[var(--text-muted)]">@{v.address}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          {isChanged && v.previousValue !== undefined && (
            <span className="text-[10px] text-[var(--text-muted)] line-through">
              {v.previousValue}
            </span>
          )}
          <span
            className={
              isChanged
                ? 'font-semibold text-[var(--accent)]'
                : 'text-[var(--text-primary)]'
            }
          >
            {v.value}
          </span>
          {v.isPointer && v.pointsTo && (
            <span className="rounded bg-[var(--bg-surface)] px-1 text-[10px] text-[var(--accent)]">
              → {v.pointsTo}
            </span>
          )}
        </div>
      </div>
    );
  };

  if (totalSteps === 0 && !isLiveSession && !error && !exitMessage && !stdout && !stderr) {
    return (
      <div
        data-testid="step-memory-tab-panel"
        className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] p-4 text-center"
      >
        <p className="max-w-md text-xs text-[var(--text-secondary)]">
          Run Step Debug (Ctrl+Shift+D) to trace stack frames, pointers, and line-by-line state.
        </p>
        {!availability.available && availability.reason && (
          <div
            data-testid="step-memory-unavailable-banner"
            className={`max-w-lg rounded border px-3 py-2 text-xs ${
              availability.state === 'loading'
                ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--status-warning)]'
            }`}
          >
            {availability.reason}
          </div>
        )}
        <button
          type="button"
          data-testid="step-memory-start-btn"
          disabled={startBlocked}
          title={availability.available ? 'Start Step Debugger' : availability.reason}
          onClick={onStartDebug}
          className="inline-flex min-h-[44px] md:min-h-0 md:h-8 items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <StepForward className="h-3.5 w-3.5" />
          <span>Start Step Debugger</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="step-memory-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* VCR Timeline Scrubber & Live GDB Deck */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        {/* VCR Playback Controls */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            title="Reset Debugger"
            data-testid="vcr-reset-btn"
            onClick={resetDebug}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            title="First Step"
            data-testid="vcr-first-btn"
            disabled={totalSteps === 0 || currentStepIndex <= 0}
            onClick={() => jumpToStep(0)}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <SkipBack className="h-3 w-3" />
          </button>
          <button
            type="button"
            title="Previous Step"
            data-testid="vcr-prev-btn"
            disabled={totalSteps === 0 || currentStepIndex <= 0}
            onClick={() => jumpToStep(Math.max(0, currentStepIndex - 1))}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={isPlaying ? 'Pause Replay' : 'Play Replay'}
            data-testid="vcr-play-btn"
            disabled={totalSteps <= 1}
            onClick={togglePlay}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--accent)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--accent-fg)] disabled:opacity-40"
          >
            {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            title={canStepLiveNext ? 'Step Next Line (GDB)' : 'Next Recorded Step'}
            data-testid="vcr-next-btn"
            disabled={!canStepLiveNext && (totalSteps === 0 || currentStepIndex >= totalSteps - 1)}
            onClick={() => {
              if (canStepLiveNext) {
                void stepOver();
              } else {
                jumpToStep(Math.min(totalSteps - 1, currentStepIndex + 1));
              }
            }}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Last Step"
            data-testid="vcr-last-btn"
            disabled={totalSteps === 0 || currentStepIndex >= totalSteps - 1}
            onClick={() => jumpToStep(Math.max(0, totalSteps - 1))}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <SkipForward className="h-3 w-3" />
          </button>

          {totalSteps > 1 && (
            <input
              type="range"
              aria-label="Debug Step Timeline"
              data-testid="vcr-slider"
              min={0}
              max={totalSteps - 1}
              value={Math.max(0, currentStepIndex)}
              onChange={(e) => jumpToStep(Number(e.target.value))}
              className="ml-1 w-24 sm:w-36 accent-[var(--accent)]"
            />
          )}

          <span className="ml-1 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
            Step {totalSteps > 0 ? currentStepIndex + 1 : 0} / {totalSteps}
            {currentSnapshot ? ` · L${currentSnapshot.line}` : ''}
          </span>
        </div>

        {/* Live GDB Controls when active; Start/Restart when stopped with 0 steps */}
        {isLiveSession ? (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              data-testid="gdb-step-over-btn"
              disabled={status !== 'paused'}
              onClick={() => void stepOver()}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <span>Step Over</span>
            </button>
            <button
              type="button"
              data-testid="gdb-step-into-btn"
              disabled={status !== 'paused'}
              onClick={() => void stepInto()}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <span>Into</span>
            </button>
            <button
              type="button"
              data-testid="gdb-step-out-btn"
              disabled={status !== 'paused'}
              onClick={() => void stepOut()}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <span>Out</span>
            </button>
            <button
              type="button"
              data-testid="gdb-continue-btn"
              disabled={status !== 'paused'}
              onClick={() => void continueExec()}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <FastForward className="h-3 w-3" />
              <span>Continue</span>
            </button>
            <button
              type="button"
              data-testid="gdb-stop-btn"
              onClick={() => void stopDebug()}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--status-error)] px-2 text-[11px] font-medium text-[var(--accent-fg)]"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        ) : (
          totalSteps === 0 && (
            <button
              type="button"
              data-testid="step-memory-start-btn"
              disabled={startBlocked}
              title={availability.available ? 'Start Step Debugger' : availability.reason}
              onClick={onStartDebug}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--accent)] px-2 text-[11px] font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <StepForward className="h-3 w-3" />
              <span>Start Step Debugger</span>
            </button>
          )
        )}
      </div>

      {/* Inline Debug Stdin Prompt */}
      {status === 'waiting_stdin' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendDebugStdin(`${stdinText}\n`);
            setStdinText('');
          }}
          className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs"
        >
          <span className="font-mono text-[11px] text-[var(--status-warning)]">
            {waitingPrompt ? waitingPrompt : 'Program waiting for stdin:'}
          </span>
          <input
            type="text"
            autoFocus
            value={stdinText}
            onChange={(e) => setStdinText(e.target.value)}
            placeholder="Enter debug input..."
            className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--accent)] px-2 text-[11px] font-medium text-[var(--accent-fg)]"
          >
            <span>Send</span>
            <CornerDownLeft className="h-3 w-3" />
          </button>
        </form>
      )}

      {error && (
        <div
          data-testid="step-memory-error-banner"
          className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--status-error)]"
        >
          <div className="whitespace-pre-wrap break-words">{error}</div>
          {diagnostics.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-[var(--border-subtle)] pt-2">
              {diagnostics.slice(0, 12).map((d, idx) => (
                <button
                  key={`${d.fileName ?? 'diag'}-${d.line}-${d.column}-${idx}`}
                  type="button"
                  onClick={() => onJumpToLine?.(d.line, d.fileName)}
                  className="flex w-full items-start gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-left font-mono text-[11px] hover:bg-[var(--bg-hover)]"
                >
                  <span
                    className={
                      d.severity === 'error'
                        ? 'shrink-0 text-[var(--status-error)]'
                        : 'shrink-0 text-[var(--status-warning)]'
                    }
                  >
                    {d.fileName ? `${d.fileName}:` : 'L'}
                    {d.line}:{d.column}
                  </span>
                  <span className="min-w-0 break-words text-[var(--text-primary)]">{d.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {exitMessage && !error && (
        <div
          data-testid="step-memory-exit-banner"
          className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
        >
          {exitMessage}
        </div>
      )}

      {/* Call Stack + Heap Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {currentSnapshot?.explanation && (
          <div className="mb-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
            {currentSnapshot.explanation}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Call Stack Frames */}
          <section className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Call Stack Frames ({currentSnapshot?.callStack.length ?? 0})
            </h3>
            {!currentSnapshot || currentSnapshot.callStack.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)]">No active stack frames.</div>
            ) : (
              <div className="space-y-2">
                {currentSnapshot.callStack.map((frame) => (
                  <div
                    key={`${frame.level}-${frame.functionName}`}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2"
                  >
                    <button
                      type="button"
                      onClick={() => onJumpToLine?.(frame.line, frame.fileName)}
                      className="mb-1.5 flex min-h-[44px] md:min-h-0 w-full items-center justify-between text-left font-mono text-xs"
                    >
                      <span className="font-semibold text-[var(--text-primary)]">
                        #{frame.level} {frame.functionName}()
                      </span>
                      <span className="text-[11px] tabular-nums text-[var(--accent)]">
                        {frame.fileName ? `${frame.fileName}:` : 'L'}
                        {frame.line}
                      </span>
                    </button>
                    <div className="space-y-1">
                      {frame.arguments.map(renderVariableChip)}
                      {frame.locals.map(renderVariableChip)}
                      {frame.arguments.length === 0 && frame.locals.length === 0 && (
                        <div className="text-[11px] text-[var(--text-muted)]">No locals in frame.</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Heap Allocations & Output Snapshot */}
          <section className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Heap &amp; Step Stdout ({currentSnapshot?.heap.length ?? 0} blocks)
            </h3>

            {currentSnapshot && currentSnapshot.heap.length > 0 ? (
              <div className="mb-3 space-y-1.5">
                {currentSnapshot.heap.map((block) => {
                  const leakWarning = status === 'ended' && !block.freed;
                  return (
                    <div
                      key={block.address}
                      className={`rounded border p-2 font-mono text-[11px] tabular-nums ${
                        leakWarning
                          ? 'border-[var(--status-error)] bg-[var(--bg-elevated)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {block.address} ({block.type}, {block.size}B)
                        </span>
                        <span
                          className={
                            block.freed
                              ? 'text-[var(--text-muted)] line-through'
                              : leakWarning
                                ? 'text-[var(--status-error)]'
                                : 'text-[var(--status-success)]'
                          }
                        >
                          {block.freed ? 'Freed' : leakWarning ? 'Unfreed Leak' : 'Allocated'}
                        </span>
                      </div>
                      <div className="mt-1 text-[var(--text-secondary)]">
                        Value: {block.value} · L{block.allocatedAtLine}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mb-3 text-xs text-[var(--text-muted)]">
                No heap allocations tracked at this step.
              </div>
            )}

            {displayedStdout && (
              <div className="mb-3 last:mb-0">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {isScrubbingHistory ? `Stdout at Step ${currentStepIndex + 1}` : 'Output (stdout)'}
                </div>
                <pre
                  data-testid="step-debug-stdout"
                  className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-xs leading-5 text-[var(--text-primary)]"
                >
                  {displayedStdout}
                </pre>
              </div>
            )}

            {stderr && (
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--status-error)]">
                  Debug Stderr
                </div>
                <pre
                  data-testid="step-debug-stderr"
                  className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-xs leading-5 text-[var(--status-error)]"
                >
                  {stderr}
                </pre>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
