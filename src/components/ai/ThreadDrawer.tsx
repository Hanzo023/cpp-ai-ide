import React, { useEffect, useMemo, useState } from 'react';
import { Check, Eraser, MessageSquarePlus, Pencil, Search, Trash2, X } from 'lucide-react';
import type { ChatThread } from '@shared/types';

interface ThreadDrawerProps {
  threads: ChatThread[];
  activeThreadId: string | null;
  onSelectThread: (id: string) => void;
  onCreateThread: () => Promise<void>;
  onRenameThread: (id: string, title: string) => Promise<void>;
  onClearActiveThread?: () => Promise<void>;
  onDeleteThread: (id: string) => Promise<void>;
  onClose: () => void;
}

export const ThreadDrawer: React.FC<ThreadDrawerProps> = ({
  threads,
  activeThreadId,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onClearActiveThread,
  onDeleteThread,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId !== null) {
          setEditingId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [threads, search]);

  return (
    <div
      data-testid="thread-drawer"
      className="v3-panel-enter absolute inset-0 z-20 flex flex-col overflow-hidden rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)] lg:rounded-[10px]"
    >
      {/* Header */}
      <div className="flex min-h-[48px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 md:h-10 md:min-h-0">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
            Threads
          </span>
          <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11.5px] leading-none tabular-nums text-[var(--text-muted)]">
            {threads.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="new-thread-btn"
            onClick={() => {
              void onCreateThread().then(() => onClose());
            }}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:h-7 md:min-h-0 md:px-2"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>New</span>
          </button>
          <button
            type="button"
            aria-label="Close threads drawer"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:w-7 md:min-h-0 md:min-w-0"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Search */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
        <div className="flex items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-subtle)]">
          <Search
            className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="text"
            aria-label="Search threads"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search threads..."
            className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-[13px]"
          />
          {search.length > 0 && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch('')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-5 md:w-5 md:min-h-0 md:min-w-0"
            >
              <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Thread List */}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto bg-[var(--bg-surface)] p-2">
        {filtered.map((thread) => {
          const active = thread.id === activeThreadId;
          const isEditing = editingId === thread.id;

          return (
            <div
              key={thread.id}
              className={`group flex items-center justify-between gap-2 rounded-[6px] border border-l-2 px-2.5 py-1.5 text-[13px] transition-colors duration-150 ${
                active
                  ? 'border-[var(--border-subtle)] border-l-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                  : 'border-transparent border-l-transparent hover:border-[var(--border-subtle)] hover:border-l-transparent hover:bg-[var(--bg-hover)]'
              }`}
            >
              {isEditing ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (editTitle.trim()) {
                      void onRenameThread(thread.id, editTitle.trim());
                    }
                    setEditingId(null);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5"
                >
                  <input
                    type="text"
                    autoFocus
                    aria-label="Thread title"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="min-w-0 flex-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-[16px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none md:text-[13px]"
                  />
                  <button
                    type="submit"
                    aria-label="Save thread title"
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] bg-[var(--accent)] text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:h-7 md:w-7 md:min-h-0 md:min-w-0"
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      onSelectThread(thread.id);
                      onClose();
                    }}
                    className="min-h-[44px] min-w-0 flex-1 py-0.5 text-left md:min-h-0"
                  >
                    <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                      {thread.title}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                      {thread.messages.length} {thread.messages.length === 1 ? 'msg' : 'msgs'} ·{' '}
                      {new Date(thread.updatedAt).toLocaleDateString()}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 md:opacity-0 md:transition-opacity md:duration-150 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                    {active && thread.messages.length > 0 && onClearActiveThread && (
                      <button
                        type="button"
                        data-testid="thread-clear-active-btn"
                        title="Clear chat messages (/clear)"
                        aria-label="Clear chat messages"
                        onClick={() => {
                          void onClearActiveThread().then(() => onClose());
                        }}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:w-6 md:min-h-0 md:min-w-0"
                      >
                        <Eraser className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Rename thread"
                      onClick={() => {
                        setEditingId(thread.id);
                        setEditTitle(thread.title);
                      }}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:w-6 md:min-h-0 md:min-w-0"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete thread"
                      onClick={() => void onDeleteThread(thread.id)}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:h-6 md:w-6 md:min-h-0 md:min-w-0"
                    >
                      <Trash2 className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="px-4 py-8 text-center text-[13px] text-[var(--text-muted)]">
            {threads.length === 0
              ? 'No saved threads yet. Click New to start a conversation.'
              : 'No threads match your search.'}
          </div>
        )}
      </div>
    </div>
  );
};
