import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw, Search, X } from 'lucide-react';
import {
  FORUM_CATEGORIES,
  FORUM_SORT_OPTIONS,
  type CreateForumReplyInput,
  type CreateForumThreadInput,
  type ForumCategory,
} from '@shared/forum';
import type { WorkspaceFile } from '@shared/types';
import { useForum } from '@/hooks/useForum';
import { ForumComposer, type ForumComposerDraft } from './ForumComposer';
import { ForumThreadDetail, type ForumSaveToLabNotePayload } from './ForumThreadDetail';
import { ForumThreadList } from './ForumThreadList';

export type { ForumComposerDraft, ForumSaveToLabNotePayload };

export interface ForumModalProps {
  open: boolean;
  onClose: () => void;
  activeFile: WorkspaceFile | null;
  displayName?: string | null;
  composerDraft?: ForumComposerDraft | null;
  onOpenSnippet: (fileName: string, language: string, code: string) => void;
  onSaveToLabNote?: (payload: ForumSaveToLabNotePayload) => void;
  onOpenAuth?: () => void;
  onToast?: (kind: 'success' | 'error', message: string) => void;
}

type SinglePaneView = 'list' | 'detail' | 'composer';

export const ForumModal: React.FC<ForumModalProps> = ({
  open,
  onClose,
  activeFile,
  displayName = null,
  composerDraft = null,
  onOpenSnippet,
  onSaveToLabNote,
  onOpenAuth,
  onToast,
}) => {
  const [isDesktopSplit, setIsDesktopSplit] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [composerOpen, setComposerOpen] = useState(false);
  const [activeDraft, setActiveDraft] = useState<ForumComposerDraft | null>(null);
  const [singlePaneView, setSinglePaneView] = useState<SinglePaneView>('list');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastAppliedDraftKeyRef = useRef<string | ForumComposerDraft | null>(null);

  useEffect(() => {
    const onResize = () => setIsDesktopSplit(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const forum = useForum({
    enabled: open,
    displayName,
    autoSelectFirst: isDesktopSplit,
  });

  // Reset single-pane view when modal closes; auto-open composer on fresh draft/nonce
  useEffect(() => {
    if (!open) {
      setComposerOpen(false);
      setActiveDraft(null);
      setSinglePaneView('list');
      return;
    }
    if (!composerDraft) return;
    const draftKey: string | ForumComposerDraft =
      composerDraft.nonce !== undefined ? `nonce:${composerDraft.nonce}` : composerDraft;
    if (lastAppliedDraftKeyRef.current === draftKey) return;
    lastAppliedDraftKeyRef.current = draftKey;
    setActiveDraft(composerDraft);
    setComposerOpen(true);
    setSinglePaneView('composer');
  }, [open, composerDraft, composerDraft?.nonce]);

  // Keyboard ergonomics: Esc, /, j/k
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        if (composerOpen) {
          setComposerOpen(false);
          setSinglePaneView(forum.selectedThreadId ? 'detail' : 'list');
        } else if (!isDesktopSplit && singlePaneView === 'detail') {
          setSinglePaneView('list');
        } else {
          onClose();
        }
        return;
      }

      if (isTyping) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if ((e.key === 'j' || e.key === 'k') && forum.threads.length > 0 && !composerOpen) {
        e.preventDefault();
        const currIdx = forum.threads.findIndex((t) => t.id === forum.selectedThreadId);
        const nextIdx =
          e.key === 'j'
            ? Math.min(forum.threads.length - 1, currIdx + 1)
            : Math.max(0, currIdx <= 0 ? 0 : currIdx - 1);
        const nextThread = forum.threads[nextIdx];
        if (nextThread) {
          forum.selectThread(nextThread.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [composerOpen, forum, isDesktopSplit, onClose, open, singlePaneView]);

  if (!open) return null;

  const totalAcrossCategories = Object.values(forum.categoryCounts).reduce((a, b) => a + b, 0);
  const hasActiveFilters =
    forum.category !== 'all' || forum.search.trim().length > 0 || forum.sort !== 'recent';

  const handleSelectThread = (threadId: string) => {
    forum.selectThread(threadId);
    setComposerOpen(false);
    setSinglePaneView('detail');
  };

  const handleOpenNewThread = () => {
    setActiveDraft(null);
    setComposerOpen(true);
    setSinglePaneView('composer');
  };

  const handleCreateThread = async (input: CreateForumThreadInput) => {
    const created = await forum.createThread(input);
    setComposerOpen(false);
    setActiveDraft(null);
    setSinglePaneView('detail');
    onToast?.('success', `Published "${created.title}"`);
  };

  const handleCreateReply = async (threadId: string, input: CreateForumReplyInput) => {
    await forum.createReply(threadId, input);
    onToast?.('success', 'Reply posted.');
  };

  const handleUpvoteThread = async (threadId: string) => {
    try {
      await forum.toggleThreadUpvote(threadId);
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'Sign in to upvote discussions.');
    }
  };

  const handleUpvoteReply = async (threadId: string, replyId: string) => {
    try {
      await forum.toggleReplyUpvote(threadId, replyId);
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'Sign in to upvote replies.');
    }
  };

  const handleToggleAccepted = async (threadId: string, replyId: string) => {
    try {
      await forum.toggleAcceptedReply(threadId, replyId);
      onToast?.('success', 'Updated accepted answer.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'Unable to update accepted answer.');
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    try {
      await forum.deleteThread(threadId);
      setSinglePaneView('list');
      onToast?.('success', 'Thread deleted.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'Unable to delete thread.');
    }
  };

  const handleDeleteReply = async (threadId: string, replyId: string) => {
    try {
      await forum.deleteReply(threadId, replyId);
      onToast?.('success', 'Reply deleted.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'Unable to delete reply.');
    }
  };

  const handleOpenSnippetAndClose = (fileName: string, language: string, code: string) => {
    onOpenSnippet(fileName, language, code);
    onClose();
  };

  const showListPane = isDesktopSplit || singlePaneView === 'list';
  const showRightPane = isDesktopSplit || singlePaneView !== 'list';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Community Forum"
      data-testid="forum-modal"
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-0 md:p-4"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close community forum"
        onClick={onClose}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
      />

      <div className="v3-glass-modal v3-panel-enter pt-safe pb-safe relative z-10 flex h-[100dvh] w-full flex-col overflow-hidden rounded-none border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] md:h-[min(88dvh,820px)] md:w-[min(880px,94vw)] md:rounded-[10px] lg:h-[min(86dvh,820px)] lg:w-[min(1200px,94vw)]">
        {/* Top Modal Header */}
        <header className="v3-glass-modal-header flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 md:flex-nowrap md:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 className="truncate font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
              Community Forum
            </h2>
            <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
              {forum.total}
            </span>
          </div>

          <div className="flex w-full min-w-0 items-center justify-end gap-2 md:w-auto">
            {/* Search Field */}
            <div className="relative flex min-w-0 flex-1 items-center md:w-[240px] md:flex-initial lg:w-[280px]">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                data-testid="forum-search-input"
                value={forum.search}
                onChange={(e) => forum.setSearch(e.target.value)}
                placeholder="Search threads... (/)"
                aria-label="Search forum threads"
                className="mobile-input-floor min-h-[44px] w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-8 pr-7 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none md:min-h-[32px] md:text-[13px]"
              />
              {forum.search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => forum.setSearch('')}
                  className="absolute right-1.5 inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>

            <button
              type="button"
              aria-label="Refresh discussions"
              title="Refresh discussions"
              onClick={() => void forum.refresh()}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[32px] md:min-w-[32px]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${forum.loadingList ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
            </button>

            <button
              type="button"
              data-testid="forum-new-thread-btn"
              onClick={handleOpenNewThread}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:min-h-[32px]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">New thread</span>
              <span className="sm:hidden">New</span>
            </button>

            <button
              type="button"
              aria-label="Close forum"
              data-testid="forum-close-btn"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[32px] md:min-w-[32px]"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* Filter & Sort Strip (Hidden on mobile when reading a thread or composing) */}
        {(isDesktopSplit || singlePaneView === 'list') && (
          <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 md:flex-row md:items-center md:justify-between md:px-4">
            {/* Horizontal Category Tabs */}
            <div
              role="tablist"
              aria-label="Forum categories"
              className="no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={forum.category === 'all'}
                onClick={() => forum.setCategory('all')}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs transition-colors duration-150 md:min-h-[28px] ${
                  forum.category === 'all'
                    ? 'border-[var(--accent)] bg-[var(--bg-active-row)] font-medium text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>All</span>
                <span className="font-mono text-[11px] tabular-nums opacity-75">
                  {totalAcrossCategories}
                </span>
              </button>

              {FORUM_CATEGORIES.map((cat) => {
                const active = forum.category === cat.id;
                const count = forum.categoryCounts[cat.id] ?? 0;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => forum.setCategory(cat.id as ForumCategory)}
                    className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs transition-colors duration-150 md:min-h-[28px] ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-active-row)] font-medium text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{cat.shortLabel}</span>
                    {count > 0 && (
                      <span className="font-mono text-[11px] tabular-nums opacity-75">{count}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Sort Segmented Bar */}
            <fieldset
              aria-label="Sort discussions"
              className="m-0 grid shrink-0 grid-cols-4 gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 md:inline-flex"
            >
              {FORUM_SORT_OPTIONS.map((opt) => {
                const active = forum.sort === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => forum.setSort(opt.id)}
                    className={`min-h-[40px] whitespace-nowrap rounded-[6px] border px-2.5 text-center font-sans text-[12px] font-medium transition-colors duration-150 md:min-h-[26px] ${
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </fieldset>
          </div>
        )}

        {/* Inline Error Banner */}
        {forum.error && (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--status-error)] bg-[var(--bg-elevated)] px-4 py-2 text-xs text-[var(--status-error)]"
          >
            <span className="min-w-0 truncate">{forum.error}</span>
            <button
              type="button"
              onClick={forum.clearError}
              className="shrink-0 font-mono text-[11px] underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main Master-Detail Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {showListPane && (
            <aside
              aria-label="Thread index"
              className="min-h-0 w-full shrink-0 overflow-y-auto bg-[var(--bg-canvas)] lg:w-[380px] lg:border-r lg:border-[var(--border-subtle)] xl:w-[420px]"
            >
              <ForumThreadList
                threads={forum.threads}
                selectedThreadId={forum.selectedThreadId}
                loading={forum.loadingList}
                hasActiveFilters={hasActiveFilters}
                canPost={forum.viewer?.canPost ?? false}
                onSelectThread={handleSelectThread}
                onUpvoteThread={(id) => void handleUpvoteThread(id)}
                onClearFilters={() => {
                  forum.setCategory('all');
                  forum.setSort('recent');
                  forum.setSearch('');
                }}
                onStartNewThread={handleOpenNewThread}
              />
            </aside>
          )}

          {showRightPane && (
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-surface)]">
              {composerOpen ? (
                <ForumComposer
                  initialCategory={forum.category === 'all' ? 'cpp-help' : forum.category}
                  composerDraft={activeDraft}
                  activeFile={activeFile}
                  viewer={forum.viewer}
                  submitting={forum.submitting}
                  showBackButton={!isDesktopSplit}
                  onCancel={() => {
                    setComposerOpen(false);
                    setActiveDraft(null);
                    setSinglePaneView(forum.selectedThreadId ? 'detail' : 'list');
                  }}
                  onSubmit={handleCreateThread}
                  onOpenAuth={
                    onOpenAuth
                      ? () => {
                          onClose();
                          onOpenAuth();
                        }
                      : undefined
                  }
                />
              ) : (
                <ForumThreadDetail
                  thread={forum.activeThread}
                  loading={forum.loadingDetail}
                  submitting={forum.submitting}
                  viewer={forum.viewer}
                  activeFile={activeFile}
                  showBackButton={!isDesktopSplit}
                  onBack={() => setSinglePaneView('list')}
                  onOpenSnippet={handleOpenSnippetAndClose}
                  onSaveToLabNote={onSaveToLabNote}
                  onUpvoteThread={(id) => void handleUpvoteThread(id)}
                  onUpvoteReply={(tid, rid) => void handleUpvoteReply(tid, rid)}
                  onToggleAcceptedReply={handleToggleAccepted}
                  onCreateReply={handleCreateReply}
                  onDeleteThread={handleDeleteThread}
                  onDeleteReply={handleDeleteReply}
                  onOpenAuth={
                    onOpenAuth
                      ? () => {
                          onClose();
                          onOpenAuth();
                        }
                      : undefined
                  }
                />
              )}
            </main>
          )}
        </div>

        {/* Retention notice — low-chrome single line */}
        <footer
          data-testid="forum-retention-notice"
          className="flex min-h-[28px] shrink-0 items-center border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-1 md:px-4"
        >
          <p
            className="min-w-0 truncate font-mono text-[11.5px] leading-[1.4] tabular-nums text-[var(--text-muted)]"
            title="Messages auto-clear weekly (7d) or when Backblaze B2 storage nears capacity."
          >
            <span className="hidden sm:inline">
              Messages auto-clear weekly (7d) or when Backblaze B2 storage nears capacity.
            </span>
            <span className="sm:hidden">Auto-clears weekly or when B2 storage is near full.</span>
          </p>
        </footer>
      </div>
    </div>
  );
};
