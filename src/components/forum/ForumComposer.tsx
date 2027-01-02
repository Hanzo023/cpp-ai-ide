import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileCode2, LogIn, Send, X } from 'lucide-react';
import {
  FORUM_BODY_MAX_LENGTH,
  FORUM_BODY_MIN_LENGTH,
  FORUM_CATEGORIES,
  FORUM_TITLE_MAX_LENGTH,
  FORUM_TITLE_MIN_LENGTH,
  type CreateForumThreadInput,
  type ForumCategory,
  type ForumSnippet,
  type ForumViewerInfo,
} from '@shared/forum';
import type { WorkspaceFile } from '@shared/types';
import { SettingsSelect } from '@/components/modals/settings/SettingsPrimitives';
import { ForumMarkdown, ForumSnippetCard } from './ForumMarkdown';

export interface ForumComposerDraft {
  title?: string;
  body?: string;
  category?: ForumCategory;
  tags?: string[];
  snippet?: ForumSnippet | null;
  nonce?: number;
}

export interface ForumComposerProps {
  initialCategory?: ForumCategory;
  composerDraft?: ForumComposerDraft | null;
  activeFile: WorkspaceFile | null;
  viewer: ForumViewerInfo | null;
  submitting: boolean;
  showBackButton: boolean;
  onCancel: () => void;
  onSubmit: (input: CreateForumThreadInput) => Promise<void>;
  onOpenAuth?: () => void;
}

export const ForumComposer: React.FC<ForumComposerProps> = ({
  initialCategory = 'cpp-help',
  composerDraft = null,
  activeFile,
  viewer,
  submitting,
  showBackButton,
  onCancel,
  onSubmit,
  onOpenAuth,
}) => {
  const [title, setTitle] = useState(() => composerDraft?.title ?? '');
  const [category, setCategory] = useState<ForumCategory>(
    () => composerDraft?.category ?? initialCategory
  );
  const [tagsRaw, setTagsRaw] = useState(() =>
    composerDraft?.tags ? composerDraft.tags.join(', ') : ''
  );
  const [body, setBody] = useState(() => composerDraft?.body ?? '');
  const [preview, setPreview] = useState(false);
  const [snippet, setSnippet] = useState<ForumSnippet | null>(() => composerDraft?.snippet ?? null);
  const [localError, setLocalError] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const prevDraftRef = useRef<ForumComposerDraft | null>(composerDraft);

  useEffect(() => {
    titleInputRef.current?.focus();
  }, []);

  useEffect(() => {
    const prev = prevDraftRef.current;
    const draftChanged =
      prev !== composerDraft ||
      (composerDraft?.nonce !== undefined && prev?.nonce !== composerDraft.nonce);
    if (!draftChanged) return;
    prevDraftRef.current = composerDraft;

    setTitle(composerDraft?.title ?? '');
    setCategory(composerDraft?.category ?? initialCategory);
    setTagsRaw(composerDraft?.tags ? composerDraft.tags.join(', ') : '');
    setBody(composerDraft?.body ?? '');
    setSnippet(composerDraft?.snippet ?? null);
    setPreview(false);
    setLocalError(null);
    titleInputRef.current?.focus();
  }, [composerDraft, composerDraft?.nonce, initialCategory]);

  const handleAttachActiveFile = () => {
    if (!activeFile) return;
    setSnippet({
      fileName: activeFile.name,
      language: activeFile.language,
      code: activeFile.content,
    });
    setLocalError(null);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (trimmedTitle.length < FORUM_TITLE_MIN_LENGTH) {
      setLocalError(`Title must be at least ${FORUM_TITLE_MIN_LENGTH} characters.`);
      return;
    }
    if (trimmedBody.length < FORUM_BODY_MIN_LENGTH) {
      setLocalError(`Body must be at least ${FORUM_BODY_MIN_LENGTH} characters.`);
      return;
    }
    setLocalError(null);

    const tags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 4);

    try {
      await onSubmit({
        title: trimmedTitle,
        category,
        body: trimmedBody,
        tags,
        snippet,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to create thread.');
    }
  };

  if (viewer && !viewer.canPost) {
    return (
      <div className="flex h-full flex-col bg-[var(--bg-surface)]">
        {showBackButton && (
          <div className="flex h-12 shrink-0 items-center border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-[6px] px-2 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
              <span>Threads</span>
            </button>
          </div>
        )}
        <div className="flex flex-1 flex-col items-start justify-center gap-2.5 p-6 md:p-8">
          <h2 className="font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
            Sign in to start a discussion
          </h2>
          <p className="max-w-[46ch] text-[13px] leading-[1.5] text-[var(--text-secondary)]">
            Anyone can browse and open snippets into the IDE. Creating new threads requires a verified account.
          </p>
          <div className="flex items-center gap-2 pt-1">
            {onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:min-h-[32px]"
              >
                <LogIn className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Sign in</span>
              </button>
            )}
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[32px]"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form
      data-testid="forum-composer"
      onSubmit={(e) => void handleSubmit(e)}
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--bg-surface)]"
    >
      {/* Composer Top Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4">
        <div className="flex min-w-0 items-center gap-2">
          {showBackButton && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Back to threads"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[32px] md:min-w-[32px]"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
          <h2 className="truncate font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
            New discussion
          </h2>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
        >
          Cancel
        </button>
      </div>

      {/* Form Fields */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 md:px-6">
        <div className="space-y-1.5">
          <label
            htmlFor="forum-composer-title"
            className="block text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
          >
            Title
          </label>
          <input
            ref={titleInputRef}
            id="forum-composer-title"
            data-testid="forum-composer-title"
            type="text"
            maxLength={FORUM_TITLE_MAX_LENGTH}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Why does std::vector::emplace_back invalidate my reference?"
            className="mobile-input-floor w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none md:text-[13px]"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="forum-composer-category"
              className="block text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
            >
              Category
            </label>
            <SettingsSelect<ForumCategory>
              id="forum-composer-category"
              testId="forum-composer-category"
              ariaLabel="Category"
              fullWidth
              value={category}
              onChange={setCategory}
              options={FORUM_CATEGORIES.map((cat) => ({
                value: cat.id,
                label: cat.label,
              }))}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="forum-composer-tags"
              className="block text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
            >
              Tags <span className="font-normal text-[var(--text-muted)]">(optional, comma-separated)</span>
            </label>
            <input
              id="forum-composer-tags"
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="stl, pointers, cpp20"
              className="mobile-input-floor w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none md:text-[12.5px]"
            />
          </div>
        </div>

        {/* Body Write / Preview */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="forum-composer-body"
              className="text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
            >
              Details
            </label>
            <div className="inline-flex items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5">
              <button
                type="button"
                onClick={() => setPreview(false)}
                className={`min-h-[36px] rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors duration-150 md:min-h-[26px] ${
                  !preview
                    ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                Write
              </button>
              <button
                type="button"
                onClick={() => setPreview(true)}
                className={`min-h-[36px] rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors duration-150 md:min-h-[26px] ${
                  preview
                    ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                Preview
              </button>
            </div>
          </div>

          {preview ? (
            <div className="min-h-[160px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
              {body.trim() ? (
                <ForumMarkdown content={body} />
              ) : (
                <p className="text-xs text-[var(--text-muted)]">Nothing to preview yet.</p>
              )}
            </div>
          ) : (
            <textarea
              id="forum-composer-body"
              data-testid="forum-composer-body"
              rows={7}
              maxLength={FORUM_BODY_MAX_LENGTH}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder="Describe what you expected vs. what happened. Supports `inline code`, **bold**, quotes, and ```cpp fenced blocks."
              className="mobile-input-floor w-full resize-y rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[16px] leading-[1.5] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none md:text-[13px]"
            />
          )}
        </div>

        {/* 1-Click Attach Active File */}
        <div className="space-y-2.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                Runnable code attachment
              </p>
              <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                Readers can open attached files directly in Code Studio with one click.
              </p>
            </div>
            {activeFile && (
              <button
                type="button"
                data-testid="forum-attach-active-file-btn"
                onClick={handleAttachActiveFile}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[32px]"
              >
                <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                <span className="max-w-[200px] truncate">
                  Attach active file ({activeFile.name})
                </span>
              </button>
            )}
          </div>

          {snippet && (
            <div className="relative">
              <div className="mb-1 flex items-center justify-between font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                <span>
                  Attached: <strong className="text-[var(--text-primary)]">{snippet.fileName}</strong> (
                  {snippet.code.split('\n').length} lines · {snippet.language})
                </span>
                <button
                  type="button"
                  onClick={() => setSnippet(null)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-[4px] px-1.5 text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--status-error)] md:min-h-[24px]"
                >
                  <X className="h-3 w-3" strokeWidth={1.75} />
                  Remove
                </button>
              </div>
              <ForumSnippetCard snippet={snippet} compact />
            </div>
          )}
        </div>

        {localError && (
          <p
            role="alert"
            className="rounded-[6px] border border-[var(--status-error)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--status-error)]"
          >
            {localError}
          </p>
        )}
      </div>

      {/* Composer Footer */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 md:px-6">
        <span className="hidden items-center gap-1.5 text-[12px] text-[var(--text-muted)] sm:inline-flex">
          <kbd className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
            Ctrl
          </kbd>
          <span>+</span>
          <kbd className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
            ↵
          </kbd>
          <span>to publish</span>
        </span>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[32px]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            data-testid="forum-publish-thread-btn"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[32px]"
          >
            <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{submitting ? 'Publishing...' : 'Publish thread'}</span>
          </button>
        </div>
      </div>
    </form>
  );
};
