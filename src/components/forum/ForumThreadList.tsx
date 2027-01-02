import type React from 'react';
import {
  CheckCircle2,
  ChevronUp,
  Code2,
  MessageSquare,
  Pin,
} from 'lucide-react';
import { FORUM_CATEGORIES, type ForumCategory, type ForumThreadSummary } from '@shared/forum';
import { formatForumRelativeTime } from './ForumMarkdown';

const CATEGORY_LABEL_MAP: Record<ForumCategory, string> = FORUM_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.id] = item.shortLabel;
    return acc;
  },
  {} as Record<ForumCategory, string>
);

export interface ForumThreadListProps {
  threads: ForumThreadSummary[];
  selectedThreadId: string | null;
  loading: boolean;
  hasActiveFilters: boolean;
  canPost: boolean;
  onSelectThread: (threadId: string) => void;
  onUpvoteThread: (threadId: string) => void;
  onClearFilters: () => void;
  onStartNewThread: () => void;
}

export const ForumThreadList: React.FC<ForumThreadListProps> = ({
  threads,
  selectedThreadId,
  loading,
  hasActiveFilters,
  canPost,
  onSelectThread,
  onUpvoteThread,
  onClearFilters,
  onStartNewThread,
}) => {
  if (loading && threads.length === 0) {
    return (
      <div className="divide-y divide-[var(--border-subtle)]" aria-busy="true">
        {['sk-1', 'sk-2', 'sk-3', 'sk-4', 'sk-5'].map((skKey) => (
          <div key={skKey} className="flex items-start gap-3 px-3.5 py-3">
            <div className="h-10 w-[38px] shrink-0 rounded-[6px] bg-[var(--bg-elevated)]" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-4/5 rounded-[4px] bg-[var(--bg-elevated)]" />
              <div className="h-3 w-3/5 rounded-[4px] bg-[var(--bg-elevated)] opacity-70" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (threads.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2.5 px-5 py-8">
        <h3 className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
          No matching discussions
        </h3>
        <p className="max-w-[38ch] text-[13px] leading-[1.45] text-[var(--text-muted)]">
          {hasActiveFilters
            ? 'Clear category or search filters, or start a new thread.'
            : 'Start a discussion or share a runnable C++ snippet.'}
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
            >
              Clear filters
            </button>
          )}
          <button
            type="button"
            onClick={onStartNewThread}
            className="min-h-[44px] rounded-[6px] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:min-h-[30px]"
          >
            {canPost ? 'New thread' : 'Sign in to post'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <ul
      aria-label="Forum discussions"
      data-testid="forum-thread-list"
      className="divide-y divide-[var(--border-subtle)]"
    >
      {threads.map((thread) => {
        const isSelected = thread.id === selectedThreadId;
        const categoryLabel = CATEGORY_LABEL_MAP[thread.category] ?? thread.category;

        return (
          <li
            key={thread.id}
            data-testid={`forum-thread-row-${thread.id}`}
            className={`group flex items-start gap-3 px-3.5 py-2.5 transition-colors duration-150 ${
              isSelected
                ? 'bg-[var(--bg-active-row)] shadow-[inset_2px_0_0_var(--accent)]'
                : 'hover:bg-[var(--bg-hover)]'
            }`}
          >
            {/* Subtle 1px Upvote Box */}
            <button
              type="button"
              aria-pressed={thread.viewerHasUpvoted}
              aria-label={`Upvote thread (${thread.upvoteCount})`}
              data-testid={`forum-row-upvote-${thread.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onUpvoteThread(thread.id);
              }}
              className={`flex min-h-[44px] min-w-[44px] shrink-0 flex-col items-center justify-center rounded-[6px] border px-1 py-1 transition-colors duration-150 md:min-h-[40px] md:min-w-[38px] ${
                thread.viewerHasUpvoted
                  ? 'border-[var(--accent)] bg-[var(--accent-subtle)] font-semibold text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ChevronUp className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="font-mono text-[12px] leading-none tabular-nums">
                {thread.upvoteCount}
              </span>
            </button>

            {/* Row Content Button */}
            <button
              type="button"
              onClick={() => onSelectThread(thread.id)}
              className="flex min-w-0 flex-1 flex-col items-start gap-1.5 text-left focus:outline-none"
            >
              <div className="flex w-full min-w-0 items-start justify-between gap-2">
                <span
                  className={`line-clamp-2 min-w-0 break-words font-sans text-[13.5px] leading-[1.35] text-[var(--text-primary)] ${
                    isSelected ? 'font-semibold' : 'font-medium'
                  }`}
                >
                  {thread.title}
                </span>
              </div>

              {/* Inline Micro-Badges */}
              {(thread.pinned || thread.solved || thread.hasSnippet) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {thread.pinned && (
                    <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-secondary)]">
                      <Pin className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
                      Pinned
                    </span>
                  )}
                  {thread.solved && (
                    <span
                      style={{
                        backgroundColor:
                          'color-mix(in srgb, var(--status-success) 12%, transparent)',
                        borderColor:
                          'color-mix(in srgb, var(--status-success) 35%, transparent)',
                      }}
                      className="inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--status-success)]"
                    >
                      <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                      Solved
                    </span>
                  )}
                  {thread.hasSnippet && (
                    <span className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-secondary)]">
                      <Code2 className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                      {thread.snippetLanguage ? thread.snippetLanguage.toUpperCase() : 'Code'}
                    </span>
                  )}
                </div>
              )}

              {/* Dense Metadata Line */}
              <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                <span className="text-[var(--text-secondary)]">{categoryLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="max-w-[130px] truncate">{thread.authorName}</span>
                <span aria-hidden="true">·</span>
                <span>{formatForumRelativeTime(thread.updatedAt)}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  {thread.replyCount}
                </span>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
};
