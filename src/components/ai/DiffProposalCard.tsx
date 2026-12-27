import React from 'react';
import { AlertTriangle, Check, Eye, RefreshCw, X } from 'lucide-react';
import type { ProposedPatch } from '@shared/types';

interface DiffProposalCardProps {
  patch: ProposedPatch;
  currentFileHash?: string | null;
  onPreview: (patch: ProposedPatch) => void;
  onAccept: (patchId: string) => void;
  onReject: (patchId: string) => void;
  onRegenerate?: (patch: ProposedPatch) => void;
}

export const DiffProposalCard: React.FC<DiffProposalCardProps> = ({
  patch,
  currentFileHash,
  onPreview,
  onAccept,
  onReject,
  onRegenerate,
}) => {
  const hashMismatch =
    Boolean(currentFileHash) && Boolean(patch.baseHash) && currentFileHash !== patch.baseHash;
  const isStale = patch.status === 'stale' || (patch.status === 'pending' && hashMismatch);
  const isPending = patch.status === 'pending' && !isStale;

  const delLines = patch.searchBlock.split('\n');
  const addLines = patch.replaceBlock.split('\n');

  return (
    <div
      data-testid={`diff-proposal-card-${patch.id}`}
      className="v3-panel-enter my-2 overflow-hidden rounded-xl border border-[var(--glass-border-highlight)] bg-[rgba(222,230,240,0.66)] text-xs shadow-[var(--glass-specular)] dark:bg-[rgba(12,18,30,0.52)]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[rgba(214,222,234,0.62)] px-3 py-2 dark:bg-[rgba(16,23,34,0.48)]">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-[11px] font-semibold text-[var(--text-primary)]">
            {patch.fileName}
          </span>
          {patch.startLine !== undefined && (
            <span className="rounded border border-[var(--border-subtle)] bg-[rgba(224,231,241,0.56)] px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.45)]">
              L{patch.startLine}
              {patch.endLine ? `–${patch.endLine}` : ''}
            </span>
          )}
        </div>

        <span
          className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] capitalize ${
            patch.status === 'accepted'
              ? 'border-[color-mix(in_srgb,var(--status-success)_35%,transparent)] bg-[var(--diff-add-bg)] text-[var(--status-success)]'
              : patch.status === 'rejected'
                ? 'border-[color-mix(in_srgb,var(--status-error)_35%,transparent)] bg-[var(--diff-del-bg)] text-[var(--status-error)]'
                : isStale
                  ? 'border-[color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)] text-[var(--status-warning)]'
                  : 'border-[color-mix(in_srgb,var(--accent)_38%,transparent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
          }`}
        >
          {isStale ? 'stale' : patch.status}
        </span>
      </div>

      {patch.explanation && (
        <div className="border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
          {patch.explanation}
        </div>
      )}

      {/* Search / Replace Diff Lines (zero backdrop-filter behind code) */}
      <div className="max-h-56 overflow-auto bg-[rgba(227,232,240,0.84)] font-mono text-[11px] leading-5 dark:bg-[rgba(9,16,28,0.62)]">
        {delLines.map((line, i) => (
          <div
            key={`del-${i}`}
            className="flex gap-2 whitespace-pre bg-[var(--diff-del-bg)] px-3 text-[var(--text-primary)]"
          >
            <span className="w-3 shrink-0 select-none text-[var(--status-error)]">-</span>
            <span className="min-w-0 flex-1">{line}</span>
          </div>
        ))}
        {addLines.map((line, i) => (
          <div
            key={`add-${i}`}
            className="flex gap-2 whitespace-pre bg-[var(--diff-add-bg)] px-3 text-[var(--text-primary)]"
          >
            <span className="w-3 shrink-0 select-none text-[var(--status-success)]">+</span>
            <span className="min-w-0 flex-1">{line}</span>
          </div>
        ))}
      </div>

      {/* Stale Hash Warning */}
      {isStale && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-1.5 text-[11px] text-[var(--status-warning)]">
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>File changed since proposal (SHA-256 mismatch).</span>
          </span>
          {onRegenerate && (
            <button
              type="button"
              onClick={() => onRegenerate(patch)}
              className="v3-interactive inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded-md border bg-[rgba(224,231,241,0.66)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] dark:bg-[rgba(210,232,255,0.06)]"
            >
              <RefreshCw className="h-3 w-3" strokeWidth={1.75} />
              <span>Rebase / Regenerate</span>
            </button>
          )}
        </div>
      )}

      {/* Action Buttons */}
      {(isPending || patch.status === 'pending') && (
        <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] bg-[rgba(214,222,234,0.56)] px-3 py-2 dark:bg-[rgba(16,23,34,0.44)]">
          <button
            type="button"
            data-testid="diff-preview-btn"
            onClick={() => onPreview(patch)}
            className="v3-interactive inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded-md border bg-[rgba(224,231,241,0.66)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] dark:bg-[rgba(210,232,255,0.06)]"
          >
            <Eye className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
            <span>Preview</span>
          </button>
          <button
            type="button"
            data-testid="diff-reject-btn"
            onClick={() => onReject(patch.id)}
            className="v3-interactive inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded-md border bg-[rgba(220,228,239,0.56)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--status-error)] dark:bg-[rgba(210,232,255,0.04)]"
          >
            <X className="h-3 w-3" strokeWidth={1.75} />
            <span>Reject</span>
          </button>
          <button
            type="button"
            data-testid="diff-accept-btn"
            disabled={isStale}
            onClick={() => onAccept(patch.id)}
            className="v3-run-btn inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded-md border border-[color-mix(in_srgb,white_22%,var(--status-success))] bg-[var(--status-success)] px-3 md:px-2.5 text-[11px] font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Check className="h-3 w-3" strokeWidth={1.75} />
            <span>Accept</span>
          </button>
        </div>
      )}
    </div>
  );
};
