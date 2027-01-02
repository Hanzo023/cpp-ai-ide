import React from 'react';
import { AlertTriangle, Check, Eye, FileDiff, RefreshCw, X } from 'lucide-react';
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
      className="v3-panel-enter my-2.5 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12px]"
    >
      {/* Surgical File Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileDiff
            className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="truncate font-mono text-[12px] font-semibold text-[var(--text-primary)]">
            {patch.fileName}
          </span>
          {patch.startLine !== undefined && (
            <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11.5px] leading-none tabular-nums text-[var(--text-muted)]">
              L{patch.startLine}
              {patch.endLine ? `–${patch.endLine}` : ''}
            </span>
          )}
          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11.5px] leading-none tabular-nums">
            <span className="text-[var(--status-error)]">-{delLines.length}</span>
            <span className="text-[var(--status-success)]">+{addLines.length}</span>
          </span>
        </div>

        <span
          className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[11.5px] leading-none capitalize ${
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
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] leading-[1.45] text-[var(--text-secondary)]">
          {patch.explanation}
        </div>
      )}

      {/* Search / Replace Diff Lines with Dedicated +/- Gutter Column */}
      <div className="max-h-56 overflow-auto bg-[var(--bg-canvas)] font-mono text-[12px] leading-[1.5]">
        {delLines.map((line, i) => (
          <div
            key={`del-${i}`}
            className="flex bg-[var(--diff-del-bg)] text-[var(--text-primary)]"
          >
            <span
              aria-hidden="true"
              className="w-6 shrink-0 select-none border-r border-[color-mix(in_srgb,var(--status-error)_22%,var(--border-subtle))] text-center font-semibold text-[var(--status-error)]"
            >
              -
            </span>
            <span className="min-w-0 flex-1 whitespace-pre px-2.5">{line}</span>
          </div>
        ))}
        {addLines.map((line, i) => (
          <div
            key={`add-${i}`}
            className="flex bg-[var(--diff-add-bg)] text-[var(--text-primary)]"
          >
            <span
              aria-hidden="true"
              className="w-6 shrink-0 select-none border-r border-[color-mix(in_srgb,var(--status-success)_22%,var(--border-subtle))] text-center font-semibold text-[var(--status-success)]"
            >
              +
            </span>
            <span className="min-w-0 flex-1 whitespace-pre px-2.5">{line}</span>
          </div>
        ))}
      </div>

      {/* Stale Hash Warning */}
      {isStale && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--status-warning)]">
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">File changed since proposal (SHA-256 mismatch).</span>
          </span>
          {onRegenerate && (
            <button
              type="button"
              onClick={() => onRegenerate(patch)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0 md:px-2"
            >
              <RefreshCw className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>Rebase / Regenerate</span>
            </button>
          )}
        </div>
      )}

      {/* Balanced Action Footer */}
      {(isPending || patch.status === 'pending') && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
          <button
            type="button"
            data-testid="diff-preview-btn"
            onClick={() => onPreview(patch)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-transparent px-2 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
          >
            <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
            <span>Preview</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="diff-reject-btn"
              onClick={() => onReject(patch.id)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:h-7 md:min-h-0"
            >
              <X className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>Reject</span>
            </button>
            <button
              type="button"
              data-testid="diff-accept-btn"
              disabled={isStale}
              onClick={() => onAccept(patch.id)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--status-success)] bg-[var(--status-success)] px-3 text-[12px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 md:h-7 md:min-h-0 md:px-2.5"
            >
              <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>Accept</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
