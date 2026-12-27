import React, { useMemo, useState } from 'react';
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
      className="absolute inset-0 z-20 flex flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      <div className="flex min-h-[44px] md:min-h-0 md:h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-2.5">
        <span className="text-xs font-semibold">Chat Threads ({threads.length})</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="new-thread-btn"
            onClick={() => {
              void onCreateThread().then(() => onClose());
            }}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--accent)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--accent-fg)]"
          >
            <MessageSquarePlus className="h-3 w-3" />
            <span>New</span>
          </button>
          <button
            type="button"
            aria-label="Close threads drawer"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="border-b border-[var(--border-subtle)] p-2">
        <div className="flex items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search threads..."
            className="w-full bg-transparent text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
        {filtered.map((thread) => {
          const active = thread.id === activeThreadId;
          const isEditing = editingId === thread.id;

          return (
            <div
              key={thread.id}
              className={`group flex items-center justify-between gap-2 px-2.5 py-2 text-xs ${
                active ? 'bg-[var(--bg-active-row)]' : 'hover:bg-[var(--bg-hover)]'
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
                  className="flex flex-1 items-center gap-1"
                >
                  <input
                    type="text"
                    autoFocus
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[16px] md:text-xs text-[var(--text-primary)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded bg-[var(--accent)] text-[var(--accent-fg)]"
                  >
                    <Check className="h-3 w-3" />
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectThread(thread.id);
                      onClose();
                    }}
                    className="min-h-[44px] md:min-h-0 min-w-0 flex-1 text-left"
                  >
                    <div className="truncate font-medium text-[var(--text-primary)]">
                      {thread.title}
                    </div>
                    <div className="truncate text-[10px] text-[var(--text-muted)]">
                      {thread.messages.length} message(s) ·{' '}
                      {new Date(thread.updatedAt).toLocaleDateString()}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                    {active && thread.messages.length > 0 && onClearActiveThread && (
                      <button
                        type="button"
                        data-testid="thread-clear-active-btn"
                        title="Clear chat messages (/clear)"
                        aria-label="Clear chat messages"
                        onClick={() => {
                          void onClearActiveThread().then(() => onClose());
                        }}
                        className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <Eraser className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Rename thread"
                      onClick={() => {
                        setEditingId(thread.id);
                        setEditTitle(thread.title);
                      }}
                      className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete thread"
                      onClick={() => void onDeleteThread(thread.id)}
                      className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--status-error)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="p-4 text-center text-xs text-[var(--text-muted)]">
            {threads.length === 0
              ? 'No saved threads yet.'
              : 'No threads match your search.'}
          </div>
        )}
      </div>
    </div>
  );
};
