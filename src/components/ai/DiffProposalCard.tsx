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
      className="my-2 overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-[11px] font-semibold text-[var(--text-primary)]">
            {patch.fileName}
          </span>
          {patch.startLine !== undefined && (
            <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              L{patch.startLine}
              {patch.endLine ? `–${patch.endLine}` : ''}
            </span>
          )}
        </div>

        <span
          className={`rounded px-1.5 py-0.5 font-mono text-[10px] capitalize ${
            patch.status === 'accepted'
              ? 'bg-[var(--diff-add-bg)] text-[var(--status-success)]'
              : patch.status === 'rejected'
                ? 'bg-[var(--diff-del-bg)] text-[var(--status-error)]'
                : isStale
                  ? 'bg-[var(--bg-elevated)] text-[var(--status-warning)]'
                  : 'bg-[var(--bg-active-row)] text-[var(--accent)]'
          }`}
        >
          {isStale ? 'stale' : patch.status}
        </span>
      </div>

      {patch.explanation && (
        <div className="border-b border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
          {patch.explanation}
        </div>
      )}

      {/* Search / Replace Diff Lines */}
      <div className="max-h-56 overflow-auto font-mono text-[11px] leading-5">
        {delLines.map((line, i) => (
          <div
            key={`del-${i}`}
            className="flex gap-2 bg-[var(--diff-del-bg)] px-2.5 text-[var(--text-primary)] whitespace-pre"
          >
            <span className="w-3 shrink-0 select-none text-[var(--status-error)]">-</span>
            <span className="min-w-0 flex-1">{line}</span>
          </div>
        ))}
        {addLines.map((line, i) => (
          <div
            key={`add-${i}`}
            className="flex gap-2 bg-[var(--diff-add-bg)] px-2.5 text-[var(--text-primary)] whitespace-pre"
          >
            <span className="w-3 shrink-0 select-none text-[var(--status-success)]">+</span>
            <span className="min-w-0 flex-1">{line}</span>
          </div>
        ))}
      </div>

      {/* Stale Hash Warning */}
      {isStale && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--status-warning)]">
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>File changed since proposal (SHA-256 mismatch).</span>
          </span>
          {onRegenerate && (
            <button
              type="button"
              onClick={() => onRegenerate(patch)}
              className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Rebase / Regenerate</span>
            </button>
          )}
        </div>
      )}

      {/* Action Buttons */}
      {(isPending || patch.status === 'pending') && (
        <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
          <button
            type="button"
            data-testid="diff-preview-btn"
            onClick={() => onPreview(patch)}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Eye className="h-3 w-3 text-[var(--accent)]" />
            <span>Preview</span>
          </button>
          <button
            type="button"
            data-testid="diff-reject-btn"
            onClick={() => onReject(patch.id)}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
          >
            <X className="h-3 w-3" />
            <span>Reject</span>
          </button>
          <button
            type="button"
            data-testid="diff-accept-btn"
            disabled={isStale}
            onClick={() => onAccept(patch.id)}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--status-success)] px-2.5 text-[11px] font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Check className="h-3 w-3" />
            <span>Accept</span>
          </button>
        </div>
      )}
    </div>
  );
};
