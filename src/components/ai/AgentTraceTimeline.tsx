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
      return <Cpu className={cls} strokeWidth={1.75} />;
    case 'run':
      return <Play className={cls} strokeWidth={1.75} />;
    case 'diagnose':
      return <Search className={cls} strokeWidth={1.75} />;
    case 'patch':
      return <FileDiff className={cls} strokeWidth={1.75} />;
    case 'verify':
      return <ShieldCheck className={cls} strokeWidth={1.75} />;
  }
}

function StatusIndicator({ status }: { status: AgentTraceStep['status'] }) {
  if (status === 'running') {
    return (
      <Loader2
        aria-label="Running"
        className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]"
        strokeWidth={2}
      />
    );
  }
  if (status === 'passed') {
    return (
      <span
        aria-label="Passed"
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_srgb,var(--status-success)_40%,transparent)] bg-[var(--diff-add-bg)] text-[var(--status-success)]"
      >
        <Check className="h-2.5 w-2.5" strokeWidth={2.25} />
      </span>
    );
  }
  return (
    <span
      aria-label="Failed"
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[color-mix(in_srgb,var(--status-error)_40%,transparent)] bg-[var(--diff-del-bg)] text-[var(--status-error)]"
    >
      <X className="h-2.5 w-2.5" strokeWidth={2.25} />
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
      className="mb-2.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[rgba(220,228,239,0.52)] dark:bg-[#121215]"
    >
      {/* Collapsible Header */}
      <button
        type="button"
        data-testid="agent-trace-toggle"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[rgba(212,221,233,0.58)] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--glass-hover-bg)] dark:bg-[#18181b]"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {collapsed ? (
            <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
          )}
          <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
            Agent Trace
          </span>
          <span className="rounded border border-[var(--border-subtle)] bg-[rgba(224,231,241,0.65)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)] dark:bg-[#09090b]">
            {steps.length} {steps.length === 1 ? 'step' : 'steps'} · {maxIter}{' '}
            {maxIter === 1 ? 'iter' : 'iters'}
          </span>
          {hasRunning && (
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-[var(--accent)]"
              strokeWidth={2}
            />
          )}
        </div>

        {isVerified && (
          <span
            data-testid="verified-gcc-sandbox-badge"
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[color-mix(in_srgb,var(--status-success)_40%,transparent)] bg-[var(--diff-add-bg)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-none text-[var(--status-success)]"
          >
            <ShieldCheck className="h-3 w-3 shrink-0" strokeWidth={2} />
            <span>Verified by GCC + Sandbox</span>
          </span>
        )}
      </button>

      {/* Step Rows */}
      {!collapsed && (
        <div className="divide-y divide-[var(--border-subtle)]">
          {steps.map((step) => {
            const hasDetails = Boolean(step.details && step.details.trim().length > 0);
            const detailsOpen = Boolean(expandedSteps[step.id]);
            const durationLabel = formatDuration(step.durationMs);

            return (
              <div
                key={step.id}
                data-testid={`agent-trace-step-${step.type}`}
                data-status={step.status}
                className="bg-transparent"
              >
                <div
                  className={`flex items-start gap-2 px-2.5 py-1.5 text-[12px] ${
                    hasDetails
                      ? 'cursor-pointer transition-colors hover:bg-[var(--glass-hover-bg)]'
                      : ''
                  }`}
                  onClick={hasDetails ? () => toggleStepDetails(step.id) : undefined}
                >
                  <div className="mt-0.5 flex shrink-0 items-center">
                    <StatusIndicator status={step.status} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                        <StepTypeIcon type={step.type} />
                        <span>{STEP_LABELS[step.type] ?? step.type}</span>
                      </span>

                      <span className="rounded border border-[var(--border-subtle)] bg-[rgba(224,231,241,0.60)] px-1 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)] dark:bg-[#09090b]">
                        Iter {step.iteration}
                      </span>

                      {durationLabel && (
                        <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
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
                          className="ml-auto inline-flex items-center gap-0.5 font-mono text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          {detailsOpen ? (
                            <ChevronDown className="h-3 w-3" strokeWidth={1.75} />
                          ) : (
                            <ChevronRight className="h-3 w-3" strokeWidth={1.75} />
                          )}
                          <span>Details</span>
                        </button>
                      )}
                    </div>

                    <p className="mt-0.5 break-words text-[12px] leading-4 text-[var(--text-secondary)]">
                      {step.summary}
                    </p>
                  </div>
                </div>

                {hasDetails && detailsOpen && (
                  <pre
                    data-testid={`agent-trace-details-${step.id}`}
                    className="max-h-44 overflow-auto border-t border-[var(--border-subtle)] bg-[rgba(227,232,240,0.82)] px-2.5 py-2 font-mono text-[11px] leading-4 text-[var(--text-muted)] whitespace-pre-wrap dark:bg-[#09090b]"
                  >
                    {step.details}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
