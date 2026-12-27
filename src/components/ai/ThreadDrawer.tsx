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
      className="v3-glass-dock v3-panel-enter absolute inset-0 z-20 flex flex-col rounded-none text-[var(--text-primary)] lg:rounded-xl"
    >
      <div className="flex min-h-[44px] md:min-h-0 md:h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[rgba(214,222,234,0.56)] px-3 dark:bg-[rgba(16,23,34,0.42)]">
        <span className="text-xs font-semibold">Chat Threads ({threads.length})</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="new-thread-btn"
            onClick={() => {
              void onCreateThread().then(() => onClose());
            }}
            className="v3-run-btn inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded-md border border-[color-mix(in_srgb,white_24%,var(--accent))] bg-[var(--accent)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]"
          >
            <MessageSquarePlus className="h-3 w-3" strokeWidth={1.75} />
            <span>New</span>
          </button>
          <button
            type="button"
            aria-label="Close threads drawer"
            onClick={onClose}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="border-b border-[var(--border-subtle)] p-2.5">
        <div className="v3-composer-box flex items-center gap-1.5 rounded-lg border border-[var(--vesper-field-border)] bg-[var(--vesper-field-bg)] px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search threads..."
            className="w-full bg-transparent text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {filtered.map((thread) => {
          const active = thread.id === activeThreadId;
          const isEditing = editingId === thread.id;

          return (
            <div
              key={thread.id}
              className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition-all ${
                active
                  ? 'v3-active-pill text-[var(--text-primary)]'
                  : 'border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--glass-hover-bg)]'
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
                  className="flex flex-1 items-center gap-1.5"
                >
                  <input
                    type="text"
                    autoFocus
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="v3-vesper-field min-w-0 flex-1 rounded-md border px-2 py-1 text-[16px] md:text-xs text-[var(--text-primary)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Save thread title"
                    className="v3-run-btn inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-fg)]"
                  >
                    <Check className="h-3 w-3" strokeWidth={1.75} />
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
                        className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center"
                      >
                        <Eraser className="h-3 w-3" strokeWidth={1.75} />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Rename thread"
                      onClick={() => {
                        setEditingId(thread.id);
                        setEditTitle(thread.title);
                      }}
                      className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete thread"
                      onClick={() => void onDeleteThread(thread.id)}
                      className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center hover:text-[var(--status-error)]"
                    >
                      <Trash2 className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="p-6 text-center text-xs text-[var(--text-muted)]">
            {threads.length === 0
              ? 'No saved threads yet.'
              : 'No threads match your search.'}
          </div>
        )}
      </div>
    </div>
  );
};
