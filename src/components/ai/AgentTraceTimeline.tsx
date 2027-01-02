import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileDiff,
  Loader2,
  Play,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AgentStepType, AgentTraceStep } from '@shared/types';

export interface VerifiedRepairMeta {
  iterationsUsed: number;
  compilePassed: boolean;
  runtimePassed: boolean;
}

interface AgentTraceTimelineProps {
  steps: AgentTraceStep[];
  verifiedRepair?: VerifiedRepairMeta;
  isStreaming?: boolean;
}

const STEP_LABELS: Record<AgentStepType, string> = {
  compile: 'Compile',
  run: 'Run',
  diagnose: 'Diagnose',
  patch: 'Patch',
  verify: 'Verify',
};

function formatDuration(ms?: number): string | null {
  if (ms === undefined || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function StepTypeIcon({ type }: { type: AgentStepType }) {
  const cls = 'h-3 w-3 shrink-0 text-[var(--text-muted)]';
  switch (type) {
    case 'compile':
      return <Cpu className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'run':
      return <Play className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'diagnose':
      return <Search className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'patch':
      return <FileDiff className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'verify':
      return <ShieldCheck className={cls} strokeWidth={1.75} aria-hidden="true" />;
  }
}

function StatusNode({ status }: { status: AgentTraceStep['status'] }) {
  if (status === 'running') {
    return (
      <span
        role="img"
        aria-label="Running"
        className="relative z-10 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)]"
      >
        <Loader2 className="h-2.5 w-2.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
      </span>
    );
  }
  if (status === 'passed') {
    return (
      <span
        role="img"
        aria-label="Passed"
        className="relative z-10 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_srgb,var(--status-success)_45%,transparent)] bg-[var(--diff-add-bg)] text-[var(--status-success)]"
      >
        <Check className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label="Failed"
      className="relative z-10 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_srgb,var(--status-error)_45%,transparent)] bg-[var(--diff-del-bg)] text-[var(--status-error)]"
    >
      <X className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}

export const AgentTraceTimeline: React.FC<AgentTraceTimelineProps> = ({
  steps,
  verifiedRepair,
  isStreaming = false,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});

  // Keep expanded while actively streaming so the user sees live progress
  useEffect(() => {
    if (isStreaming) {
      setCollapsed(false);
    }
  }, [isStreaming]);

  if (!steps || steps.length === 0) return null;

  const isVerified = Boolean(
    verifiedRepair?.compilePassed && verifiedRepair?.runtimePassed
  );
  const hasRunning = steps.some((s) => s.status === 'running');
  const maxIter = steps.reduce((acc, s) => Math.max(acc, s.iteration), 1);

  const toggleStepDetails = (id: string) => {
    setExpandedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div
      data-testid="agent-trace-timeline"
      className="mb-2.5 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* Collapsible Header */}
      <button
        type="button"
        data-testid="agent-trace-toggle"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 bg-[var(--bg-elevated)] px-2.5 py-2 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)] ${
          collapsed ? '' : 'border-b border-[var(--border-subtle)]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {collapsed ? (
            <ChevronRight
              className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          ) : (
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          )}
          <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
            Agent Trace
          </span>
          <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11.5px] leading-none tabular-nums text-[var(--text-muted)]">
            {steps.length} {steps.length === 1 ? 'step' : 'steps'} · {maxIter}{' '}
            {maxIter === 1 ? 'iter' : 'iters'}
          </span>
          {hasRunning && (
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-[var(--accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          )}
        </div>

        {isVerified && (
          <span
            data-testid="verified-gcc-sandbox-badge"
            className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[color-mix(in_srgb,var(--status-success)_40%,transparent)] bg-[var(--diff-add-bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-medium leading-none text-[var(--status-success)]"
          >
            <ShieldCheck className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>Verified by GCC + Sandbox</span>
          </span>
        )}
      </button>

      {/* Architectural Vertical Timeline Rail */}
      {!collapsed && (
        <div className="px-2.5 py-2">
          {steps.map((step, idx) => {
            const hasDetails = Boolean(step.details && step.details.trim().length > 0);
            const detailsOpen = Boolean(expandedSteps[step.id]);
            const durationLabel = formatDuration(step.durationMs);
            const isFirst = idx === 0;
            const isLast = idx === steps.length - 1;

            return (
              <div
                key={step.id}
                data-testid={`agent-trace-step-${step.type}`}
                data-status={step.status}
                className="flex items-stretch gap-2.5"
              >
                {/* Left 1px Vertical Architectural Rail + 16px Status Node */}
                <div className="relative flex w-4 shrink-0 flex-col items-center">
                  <div
                    aria-hidden="true"
                    className={`w-px ${isFirst ? 'h-1.5 bg-transparent' : 'h-1.5 bg-[var(--border-subtle)]'}`}
                  />
                  <StatusNode status={step.status} />
                  {!isLast && (
                    <div
                      aria-hidden="true"
                      className="w-px flex-1 bg-[var(--border-subtle)]"
                    />
                  )}
                </div>

                {/* Right Step Content */}
                <div className={`min-w-0 flex-1 ${isLast ? 'pb-0.5' : 'pb-3'}`}>
                  <div
                    className={`rounded-[6px] px-1.5 py-1 text-[12px] ${
                      hasDetails
                        ? 'cursor-pointer transition-colors duration-150 hover:bg-[var(--bg-hover)]'
                        : ''
                    }`}
                    onClick={hasDetails ? () => toggleStepDetails(step.id) : undefined}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                        <StepTypeIcon type={step.type} />
                        <span>{STEP_LABELS[step.type] ?? step.type}</span>
                      </span>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11.5px] leading-none tabular-nums text-[var(--text-muted)]">
                          Iter {step.iteration}
                        </span>

                        {durationLabel && (
                          <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                            {durationLabel}
                          </span>
                        )}

                        {hasDetails && (
                          <button
                            type="button"
                            aria-label={detailsOpen ? 'Hide step details' : 'Show step details'}
                            aria-expanded={detailsOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleStepDetails(step.id);
                            }}
                            className="inline-flex items-center gap-0.5 rounded-[4px] px-1 py-0.5 font-mono text-[11.5px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                          >
                            {detailsOpen ? (
                              <ChevronDown className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                            )}
                            <span>Details</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="mt-0.5 break-words text-[12px] leading-[1.45] text-[var(--text-secondary)]">
                      {step.summary}
                    </p>
                  </div>

                  {hasDetails && detailsOpen && (
                    <pre
                      data-testid={`agent-trace-details-${step.id}`}
                      className="mt-1.5 max-h-44 overflow-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono text-[11.5px] leading-[1.5] text-[var(--text-muted)] whitespace-pre-wrap"
                    >
                      {step.details}
                    </pre>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
