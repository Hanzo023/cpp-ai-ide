import type React from 'react';
import { useState } from 'react';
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
import {
  getStepDebugAvailability,
  isTransientStepDebugState,
} from '@/hooks/useDebugger';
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
    Boolean(activeLanguage) &&
    !availability.available &&
    !isTransientStepDebugState(availability.state);
  const isRetryableUnavailable =
    Boolean(activeLanguage) &&
    !availability.available &&
    availability.state !== 'loading' &&
    isTransientStepDebugState(availability.state);
  const startBtnTitle = availability.available
    ? 'Start Step Debugger'
    : isRetryableUnavailable
      ? `${availability.reason ?? 'Step debugging unavailable'} — Click to re-check backend and retry`
      : availability.reason;
  const startBtnLabel = isRetryableUnavailable ? 'Retry Step Debugger' : 'Start Step Debugger';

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
        className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1 font-mono text-[12px] tabular-nums transition-colors duration-150 ${
          isChanged
            ? 'border-[color-mix(in_srgb,var(--accent)_52%,transparent)] bg-[var(--bg-active-row)] text-[var(--text-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]'
            : 'border-[var(--border-subtle)] bg-[rgba(244,248,252,0.52)] text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.44)]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="font-semibold text-[var(--text-primary)]">{v.name}</span>
          <span className="text-[11px] text-[var(--text-muted)]">{v.type}</span>
          {v.address && <span className="text-[11px] text-[var(--text-muted)]">@{v.address}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          {isChanged && v.previousValue !== undefined && (
            <span className="text-[11px] text-[var(--text-muted)] line-through">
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
            <span className="rounded border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] px-1 text-[11px] text-[var(--accent)]">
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
        className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2.5 bg-transparent p-4 text-center"
      >
        <div className="flex items-center gap-2.5">
          <svg
            viewBox="0 0 28 24"
            width="28"
            height="24"
            fill="none"
            aria-hidden="true"
            className="vesper-term-emblem shrink-0 text-[var(--text-secondary)]"
          >
            <rect
              x="2"
              y="2.5"
              width="24"
              height="5"
              rx="1.5"
              stroke="currentColor"
              strokeOpacity="0.45"
              strokeWidth="1.25"
            />
            <rect
              x="5"
              y="9.5"
              width="19"
              height="5"
              rx="1.5"
              stroke="var(--accent)"
              strokeOpacity="0.78"
              strokeWidth="1.35"
            />
            <rect
              x="8"
              y="16.5"
              width="14"
              height="5"
              rx="1.5"
              stroke="currentColor"
              strokeOpacity="0.4"
              strokeWidth="1.25"
            />
            <path
              d="M2.5 12h1.5"
              stroke="var(--accent)"
              strokeOpacity="0.85"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <span className="font-sans text-xs font-medium text-[var(--text-primary)]">
            Interactive Step Debugger
          </span>
        </div>

        <p className="max-w-md font-sans text-[12px] text-[var(--text-muted)]">
          Trace stack frames, pointers, and line-by-line state.
        </p>

        <div className="hidden items-center justify-center gap-1 font-sans text-[12px] text-[var(--text-muted)] md:flex">
          <kbd className="vesper-kbd">Ctrl</kbd>
          <span>+</span>
          <kbd className="vesper-kbd">Shift</kbd>
          <span>+</span>
          <kbd className="vesper-kbd">D</kbd>
          <span className="ml-1">Start</span>
        </div>

        {!availability.available && availability.reason && (
          <div
            data-testid="step-memory-unavailable-banner"
            className={`max-w-lg rounded-lg border px-3 py-1.5 text-xs ${
              availability.state === 'loading'
                ? 'border-[var(--border-subtle)] bg-[rgba(244,248,252,0.6)] text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.48)]'
                : 'border-[color-mix(in_srgb,var(--status-warning)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] text-[var(--status-warning)]'
            }`}
          >
            {availability.reason}
          </div>
        )}

        <button
          type="button"
          data-testid="step-memory-start-btn"
          disabled={startBlocked}
          title={startBtnTitle}
          onClick={onStartDebug}
          className="v3-run-btn mt-0.5 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3.5 py-1.5 font-sans text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:cursor-not-allowed disabled:opacity-45 md:h-8 md:min-h-0"
        >
          <StepForward className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>{startBtnLabel}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="step-memory-tab-panel"
      className="flex h-full min-h-0 flex-col bg-transparent text-[var(--text-primary)]"
    >
      {/* Recessed Hairline VCR Timeline Scrubber & Live GDB Deck */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.55)] px-2.5 py-1.5 dark:bg-[rgba(16,23,34,0.45)]">
        {/* VCR Playback Controls */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            title="Reset Debugger"
            data-testid="vcr-reset-btn"
            onClick={resetDebug}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center md:h-6 md:min-h-0 md:w-6 md:min-w-0"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="First Step"
            data-testid="vcr-first-btn"
            disabled={totalSteps === 0 || currentStepIndex <= 0}
            onClick={() => jumpToStep(0)}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center disabled:opacity-35 md:h-6 md:min-h-0 md:w-6 md:min-w-0"
          >
            <SkipBack className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Previous Step"
            data-testid="vcr-prev-btn"
            disabled={totalSteps === 0 || currentStepIndex <= 0}
            onClick={() => jumpToStep(Math.max(0, currentStepIndex - 1))}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center disabled:opacity-35 md:h-6 md:min-h-0 md:w-6 md:min-w-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title={isPlaying ? 'Pause Replay' : 'Play Replay'}
            data-testid="vcr-play-btn"
            disabled={totalSteps <= 1}
            onClick={togglePlay}
            className="v3-run-btn inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[color-mix(in_srgb,white_24%,var(--accent))] bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:opacity-40 md:h-6 md:min-h-0 md:px-2"
          >
            {isPlaying ? (
              <Pause className="h-3 w-3" strokeWidth={1.75} />
            ) : (
              <Play className="h-3 w-3" strokeWidth={1.75} />
            )}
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
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center disabled:opacity-35 md:h-6 md:min-h-0 md:w-6 md:min-w-0"
          >
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Last Step"
            data-testid="vcr-last-btn"
            disabled={totalSteps === 0 || currentStepIndex >= totalSteps - 1}
            onClick={() => jumpToStep(Math.max(0, totalSteps - 1))}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center disabled:opacity-35 md:h-6 md:min-h-0 md:w-6 md:min-w-0"
          >
            <SkipForward className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>

          {totalSteps > 1 && (
            <div className="ml-1 flex items-center rounded-full border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.5)] px-2 py-1 dark:bg-[rgba(9,16,28,0.45)]">
              <input
                type="range"
                aria-label="Debug Step Timeline"
                data-testid="vcr-slider"
                min={0}
                max={totalSteps - 1}
                value={Math.max(0, currentStepIndex)}
                onChange={(e) => jumpToStep(Number(e.target.value))}
                className="h-1 w-24 cursor-pointer appearance-none rounded-full bg-[rgba(15,23,42,0.16)] accent-[var(--accent)] dark:bg-[rgba(210,232,255,0.20)] sm:w-36"
              />
            </div>
          )}

          <span className="ml-1 inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.62)] px-2 py-0.5 font-mono text-[12px] tabular-nums text-[var(--text-secondary)] dark:bg-[rgba(9,16,28,0.48)]">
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
              className="v3-interactive inline-flex min-h-[44px] items-center gap-1 rounded-md border bg-[rgba(244,248,252,0.62)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] disabled:opacity-40 dark:bg-[rgba(210,232,255,0.06)] md:h-6 md:min-h-0 md:px-2"
            >
              <span>Step Over</span>
            </button>
            <button
              type="button"
              data-testid="gdb-step-into-btn"
              disabled={status !== 'paused'}
              onClick={() => void stepInto()}
              className="v3-interactive inline-flex min-h-[44px] items-center gap-1 rounded-md border bg-[rgba(244,248,252,0.45)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40 dark:bg-[rgba(210,232,255,0.04)] md:h-6 md:min-h-0 md:px-2"
            >
              <span>Into</span>
            </button>
            <button
              type="button"
              data-testid="gdb-step-out-btn"
              disabled={status !== 'paused'}
              onClick={() => void stepOut()}
              className="v3-interactive inline-flex min-h-[44px] items-center gap-1 rounded-md border bg-[rgba(244,248,252,0.45)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40 dark:bg-[rgba(210,232,255,0.04)] md:h-6 md:min-h-0 md:px-2"
            >
              <span>Out</span>
            </button>
            <button
              type="button"
              data-testid="gdb-continue-btn"
              disabled={status !== 'paused'}
              onClick={() => void continueExec()}
              className="v3-interactive inline-flex min-h-[44px] items-center gap-1 rounded-md border bg-[rgba(244,248,252,0.45)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)] disabled:opacity-40 dark:bg-[rgba(210,232,255,0.04)] md:h-6 md:min-h-0 md:px-2"
            >
              <FastForward className="h-3 w-3" strokeWidth={1.75} />
              <span>Continue</span>
            </button>
            <button
              type="button"
              data-testid="gdb-stop-btn"
              onClick={() => void stopDebug()}
              className="vesper-icon-ghost inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[color-mix(in_srgb,white_22%,var(--status-error))] bg-[var(--status-error)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:bg-[var(--status-error)] hover:text-[var(--accent-fg)] hover:brightness-110 md:h-6 md:min-h-0 md:px-2"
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
              title={startBtnTitle}
              onClick={onStartDebug}
              className="v3-run-btn inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[color-mix(in_srgb,white_24%,var(--accent))] bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:cursor-not-allowed disabled:opacity-45 md:h-6 md:min-h-0 md:px-2"
            >
              <StepForward className="h-3 w-3" strokeWidth={1.75} />
              <span>{startBtnLabel}</span>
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
          className="vesper-stdin-bar flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-1.5 text-xs"
        >
          <span className="font-mono text-[12px] text-[var(--status-warning)]">
            {waitingPrompt ? waitingPrompt : 'Program waiting for stdin:'}
          </span>
          <input
            type="text"
            autoFocus
            value={stdinText}
            onChange={(e) => setStdinText(e.target.value)}
            placeholder="Enter debug input..."
            className="min-w-0 flex-1 bg-transparent font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-xs"
          />
          <button
            type="submit"
            className="v3-run-btn inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[color-mix(in_srgb,white_24%,var(--accent))] bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)] md:h-6 md:min-h-0 md:px-2"
          >
            <span>Send</span>
            <CornerDownLeft className="h-3 w-3" strokeWidth={1.75} />
          </button>
        </form>
      )}

      {error && (
        <div
          data-testid="step-memory-error-banner"
          className="shrink-0 border-b border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--status-error)_8%,transparent)] px-3 py-2 text-xs text-[var(--status-error)]"
        >
          <div className="whitespace-pre-wrap break-words">{error}</div>
          {diagnostics.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-[var(--border-subtle)] pt-2">
              {diagnostics.slice(0, 12).map((d, idx) => (
                <button
                  key={`${d.fileName ?? 'diag'}-${d.line}-${d.column}-${idx}`}
                  type="button"
                  onClick={() => onJumpToLine?.(d.line, d.fileName)}
                  className="flex w-full items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.72)] px-2 py-1 text-left font-mono text-[12px] transition-colors hover:bg-[var(--glass-hover-bg)] dark:bg-[rgba(9,16,28,0.55)]"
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
          className="shrink-0 border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.48)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.42)]"
        >
          {exitMessage}
        </div>
      )}

      {/* Call Stack + Heap Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {currentSnapshot?.explanation && (
          <div className="mb-3 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.56)] px-3 py-2 text-xs text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.42)]">
            {currentSnapshot.explanation}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Call Stack Frames */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.50)] p-2.5 dark:bg-[rgba(16,23,34,0.40)]">
            <h3 className="mb-2 flex items-center justify-between text-[12px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <span>Call Stack Frames</span>
              <span className="rounded border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.55)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.45)]">
                {currentSnapshot?.callStack.length ?? 0}
              </span>
            </h3>
            {!currentSnapshot || currentSnapshot.callStack.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)]">No active stack frames.</div>
            ) : (
              <div className="space-y-2">
                {currentSnapshot.callStack.map((frame) => (
                  <div
                    key={`${frame.level}-${frame.functionName}`}
                    className="rounded-md border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] p-2 dark:bg-[rgba(9,16,28,0.48)]"
                  >
                    <button
                      type="button"
                      onClick={() => onJumpToLine?.(frame.line, frame.fileName)}
                      className="mb-1.5 flex min-h-[44px] w-full items-center justify-between rounded px-1 text-left font-mono text-xs transition-colors hover:bg-[var(--glass-hover-bg)] md:min-h-0"
                    >
                      <span className="font-semibold text-[var(--text-primary)]">
                        #{frame.level} {frame.functionName}()
                      </span>
                      <span className="rounded border border-[color-mix(in_srgb,var(--accent)_32%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-[var(--accent)]">
                        {frame.fileName ? `${frame.fileName}:` : 'L'}
                        {frame.line}
                      </span>
                    </button>
                    <div className="space-y-1">
                      {frame.arguments.map(renderVariableChip)}
                      {frame.locals.map(renderVariableChip)}
                      {frame.arguments.length === 0 && frame.locals.length === 0 && (
                        <div className="text-[12px] text-[var(--text-muted)]">No locals in frame.</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Heap Allocations & Output Snapshot */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.50)] p-2.5 dark:bg-[rgba(16,23,34,0.40)]">
            <h3 className="mb-2 flex items-center justify-between text-[12px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <span>Heap &amp; Step Stdout</span>
              <span className="rounded border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.55)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.45)]">
                {currentSnapshot?.heap.length ?? 0} blocks
              </span>
            </h3>

            {currentSnapshot && currentSnapshot.heap.length > 0 ? (
              <div className="mb-3 space-y-1.5">
                {currentSnapshot.heap.map((block) => {
                  const leakWarning = status === 'ended' && !block.freed;
                  return (
                    <div
                      key={block.address}
                      className={`rounded-md border p-2 font-mono text-[12px] tabular-nums transition-colors ${
                        leakWarning
                          ? 'border-[color-mix(in_srgb,var(--status-error)_55%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)]'
                          : 'border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(9,16,28,0.48)]'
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
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {isScrubbingHistory ? `Stdout at Step ${currentStepIndex + 1}` : 'Output (stdout)'}
                </div>
                <pre
                  data-testid="step-debug-stdout"
                  className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.72)] p-2.5 font-mono text-xs leading-5 text-[var(--text-primary)] dark:bg-[rgba(9,16,28,0.55)]"
                >
                  {displayedStdout}
                </pre>
              </div>
            )}

            {stderr && (
              <div>
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--status-error)]">
                  Debug Stderr
                </div>
                <pre
                  data-testid="step-debug-stderr"
                  className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-[color-mix(in_srgb,var(--status-error)_30%,var(--border-subtle))] bg-[rgba(244,248,252,0.72)] p-2.5 font-mono text-xs leading-5 text-[var(--status-error)] dark:bg-[rgba(9,16,28,0.55)]"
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
