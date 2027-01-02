import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronUp,
  FileCode2,
  LogIn,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  FORUM_CATEGORIES,
  FORUM_REPLY_MAX_LENGTH,
  FORUM_REPLY_MIN_LENGTH,
  type CreateForumReplyInput,
  type ForumCategory,
  type ForumSnippet,
  type ForumThreadDetail as ForumThreadDetailModel,
  type ForumViewerInfo,
} from '@shared/forum';
import type { WorkspaceFile } from '@shared/types';
import {
  ForumMarkdown,
  ForumSnippetCard,
  formatForumRelativeTime,
  getAuthorMonogram,
} from './ForumMarkdown';

const CATEGORY_LABEL_MAP: Record<ForumCategory, string> = FORUM_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<ForumCategory, string>
);

export interface ForumSaveToLabNotePayload {
  title: string;
  markdown: string;
  sourceLabel: string;
}

export function formatForumPostAsLabNote(params: {
  threadTitle: string;
  categoryLabel: string;
  authorName: string;
  body: string;
  snippet: ForumSnippet | null;
  isReply?: boolean;
  isAccepted?: boolean;
}): ForumSaveToLabNotePayload {
  const {
    threadTitle,
    categoryLabel,
    authorName,
    body,
    snippet,
    isReply = false,
    isAccepted = false,
  } = params;

  const heading = isReply ? `### Re: ${threadTitle}` : `## ${threadTitle}`;
  const attribution = isReply
    ? `*Saved from Community Forum reply by ${authorName}${isAccepted ? ' (Accepted Answer)' : ''}*`
    : `*Saved from Community Forum (${categoryLabel}) — by ${authorName}*`;

  const parts: string[] = [heading, attribution, body.trim()];
  if (snippet) {
    const lang = snippet.language || 'text';
    parts.push(`**File:** \`${snippet.fileName}\`\n\n\`\`\`${lang}\n${snippet.code}\n\`\`\``);
  }

  return {
    title: isReply ? `${threadTitle} — Reply by ${authorName}` : threadTitle,
    markdown: parts.join('\n\n'),
    sourceLabel: isReply ? `Forum reply · ${authorName}` : `Forum thread · ${authorName}`,
  };
}

export interface ForumThreadDetailProps {
  thread: ForumThreadDetailModel | null;
  loading: boolean;
  submitting: boolean;
  viewer: ForumViewerInfo | null;
  activeFile: WorkspaceFile | null;
  showBackButton: boolean;
  onBack: () => void;
  onOpenSnippet: (fileName: string, language: string, code: string) => void;
  onSaveToLabNote?: (payload: ForumSaveToLabNotePayload) => void;
  onUpvoteThread: (threadId: string) => void;
  onUpvoteReply: (threadId: string, replyId: string) => void;
  onToggleAcceptedReply: (threadId: string, replyId: string) => Promise<void>;
  onCreateReply: (threadId: string, input: CreateForumReplyInput) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
  onDeleteReply: (threadId: string, replyId: string) => Promise<void>;
  onOpenAuth?: () => void;
}

export const ForumThreadDetail: React.FC<ForumThreadDetailProps> = ({
  thread,
  loading,
  submitting,
  viewer,
  activeFile,
  showBackButton,
  onBack,
  onOpenSnippet,
  onSaveToLabNote,
  onUpvoteThread,
  onUpvoteReply,
  onToggleAcceptedReply,
  onCreateReply,
  onDeleteThread,
  onDeleteReply,
  onOpenAuth,
}) => {
  const [replyBody, setReplyBody] = useState('');
  const [replyPreview, setReplyPreview] = useState(false);
  const [replySnippet, setReplySnippet] = useState<ForumSnippet | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [confirmDeleteThread, setConfirmDeleteThread] = useState(false);
  const [confirmDeleteReplyId, setConfirmDeleteReplyId] = useState<string | null>(null);
  const [savedNoteKey, setSavedNoteKey] = useState<string | null>(null);
  const savedNoteTimerRef = useRef<number | null>(null);

  const prevThreadIdRef = useRef<string | undefined>(thread?.id);

  useEffect(() => {
    return () => {
      if (savedNoteTimerRef.current !== null) {
        window.clearTimeout(savedNoteTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const nextId = thread?.id;
    if (prevThreadIdRef.current === nextId) return;
    prevThreadIdRef.current = nextId;
    setReplyBody('');
    setReplyPreview(false);
    setReplySnippet(null);
    setReplyError(null);
    setConfirmDeleteThread(false);
    setConfirmDeleteReplyId(null);
    setSavedNoteKey(null);
  }, [thread?.id]);

  if (loading && !thread) {
    return (
      <div className="flex flex-1 flex-col gap-4 p-5" aria-busy="true">
        <div className="h-6 w-3/4 rounded-[4px] bg-[var(--bg-elevated)]" />
        <div className="h-4 w-1/2 rounded-[4px] bg-[var(--bg-elevated)] opacity-70" />
        <div className="h-32 w-full rounded-[10px] bg-[var(--bg-elevated)] opacity-60" />
      </div>
    );
  }

  if (!thread) {
    return (
      <div className="flex flex-1 flex-col items-start justify-center gap-2 p-8">
        <h3 className="font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
          Select a discussion
        </h3>
        <p className="max-w-[46ch] text-[13px] leading-[1.5] text-[var(--text-secondary)]">
          Choose a thread from the index to read answers, inspect attached C++ snippets, or open runnable code straight into your workspace.
        </p>
      </div>
    );
  }

  const canAcceptAnswers = Boolean(
    viewer?.canPost && (viewer.isOwner || viewer.authorId === thread.authorId)
  );
  const canDeleteCurrentThread = Boolean(
    viewer?.canPost && (viewer.isOwner || viewer.authorId === thread.authorId)
  );

  // Put accepted reply first when present, keeping remaining replies chronological
  const orderedReplies = thread.replies.slice().sort((a, b) => {
    if (a.isAccepted !== b.isAccepted) return a.isAccepted ? -1 : 1;
    return a.createdAt - b.createdAt;
  });

  const triggerSaveToLabNote = (targetKey: string, payload: ForumSaveToLabNotePayload) => {
    if (!onSaveToLabNote) return;
    onSaveToLabNote(payload);
    setSavedNoteKey(targetKey);
    if (savedNoteTimerRef.current !== null) {
      window.clearTimeout(savedNoteTimerRef.current);
    }
    savedNoteTimerRef.current = window.setTimeout(() => {
      setSavedNoteKey((curr) => (curr === targetKey ? null : curr));
      savedNoteTimerRef.current = null;
    }, 1600);
  };

  const handleAttachActiveFile = () => {
    if (!activeFile) return;
    setReplySnippet({
      fileName: activeFile.name,
      language: activeFile.language,
      code: activeFile.content,
    });
    setReplyError(null);
  };

  const handleSubmitReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = replyBody.trim();
    if (trimmed.length < FORUM_REPLY_MIN_LENGTH) {
      setReplyError(`Reply must be at least ${FORUM_REPLY_MIN_LENGTH} characters.`);
      return;
    }
    setReplyError(null);
    try {
      await onCreateReply(thread.id, {
        body: trimmed,
        snippet: replySnippet,
      });
      setReplyBody('');
      setReplySnippet(null);
      setReplyPreview(false);
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Unable to post reply.');
    }
  };

  return (
    <div
      data-testid="forum-thread-detail"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-surface)]"
    >
      {/* Mobile / Tablet Sticky Back Header */}
      {showBackButton && (
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-[6px] px-2 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>Threads</span>
          </button>
          <span className="truncate font-mono text-[11.5px] text-[var(--text-muted)]">
            {CATEGORY_LABEL_MAP[thread.category] ?? thread.category}
          </span>
        </div>
      )}

      {/* Scrollable Thread + Replies Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
        {/* Thread Header */}
        <header className="border-b border-[var(--border-subtle)] pb-4">
          <div className="flex flex-wrap items-center gap-2 pb-2">
            <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-secondary)]">
              {CATEGORY_LABEL_MAP[thread.category] ?? thread.category}
            </span>
            {thread.solved && (
              <span
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)',
                  borderColor: 'color-mix(in srgb, var(--status-success) 35%, transparent)',
                }}
                className="inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--status-success)]"
              >
                <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
                Solved
              </span>
            )}
            {thread.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]"
              >
                #{tag}
              </span>
            ))}
          </div>

          <h1 className="break-words font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)] md:text-[20px]">
            {thread.title}
          </h1>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {getAuthorMonogram(thread.authorName)}
              </span>
              <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                {thread.authorName}
              </span>
              {thread.authorIsOwner && (
                <span className="rounded-[4px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--accent)]">
                  Studio
                </span>
              )}
              <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                · {formatForumRelativeTime(thread.createdAt)}
              </span>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {onSaveToLabNote && (
                <button
                  type="button"
                  data-testid="forum-save-thread-note-btn"
                  onClick={() =>
                    triggerSaveToLabNote(
                      'op',
                      formatForumPostAsLabNote({
                        threadTitle: thread.title,
                        categoryLabel: CATEGORY_LABEL_MAP[thread.category] ?? thread.category,
                        authorName: thread.authorName,
                        body: thread.body,
                        snippet: thread.snippet,
                        isReply: false,
                      })
                    )
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[30px]"
                >
                  {savedNoteKey === 'op' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={1.75} />
                      <span>Saved</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Save to Note</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                aria-pressed={thread.viewerHasUpvoted}
                data-testid="forum-detail-upvote-btn"
                onClick={() => onUpvoteThread(thread.id)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-2.5 font-mono text-[12px] tabular-nums transition-colors duration-150 md:min-h-[30px] ${
                  thread.viewerHasUpvoted
                    ? 'border-[var(--accent)] bg-[var(--accent-subtle)] font-semibold text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{thread.upvoteCount}</span>
              </button>

              {canDeleteCurrentThread &&
                (confirmDeleteThread ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void onDeleteThread(thread.id)}
                      className="min-h-[44px] rounded-[6px] border border-[var(--status-error)] bg-[var(--bg-elevated)] px-2.5 text-xs font-semibold text-[var(--status-error)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:min-h-[30px]"
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteThread(false)}
                      className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label="Delete thread"
                    onClick={() => setConfirmDeleteThread(true)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:min-h-[30px] md:min-w-[30px]"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                ))}
            </div>
          </div>
        </header>

        {/* Thread Body & Attached Snippet */}
        <article className="border-b border-[var(--border-subtle)] py-5">
          <ForumMarkdown content={thread.body} onOpenSnippet={onOpenSnippet} />
          {thread.snippet && (
            <div className="mt-4">
              <ForumSnippetCard snippet={thread.snippet} onOpenSnippet={onOpenSnippet} />
            </div>
          )}
        </article>

        {/* Replies Section */}
        <section aria-label="Replies" className="pt-5">
          <div className="mb-2.5 flex items-center gap-2">
            <h2 className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
              {thread.replies.length === 1 ? 'Reply' : 'Replies'}
            </h2>
            <span className="font-mono text-[11.5px] font-medium tabular-nums text-[var(--text-muted)]">
              {thread.replies.length}
            </span>
          </div>

          {orderedReplies.length === 0 ? (
            <p className="border-y border-[var(--border-subtle)] py-4 text-[13px] text-[var(--text-muted)]">
              No replies yet. Share an explanation or attach a runnable fix below.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
              {orderedReplies.map((reply) => {
                const isOp = reply.authorId === thread.authorId;
                const canDeleteThisReply = Boolean(
                  viewer?.canPost && (viewer.isOwner || viewer.authorId === reply.authorId)
                );

                return (
                  <div
                    key={reply.id}
                    data-testid={`forum-reply-${reply.id}`}
                    style={
                      reply.isAccepted
                        ? {
                            backgroundColor:
                              'color-mix(in srgb, var(--status-success) 7%, transparent)',
                          }
                        : undefined
                    }
                    className={`py-4 ${
                      reply.isAccepted
                        ? 'border-l-2 border-l-[var(--status-success)] pl-3.5 pr-3'
                        : ''
                    }`}
                  >
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] font-mono text-[11px] font-medium text-[var(--text-secondary)]"
                        >
                          {getAuthorMonogram(reply.authorName)}
                        </span>
                        <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {reply.authorName}
                        </span>
                        {isOp && (
                          <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-secondary)]">
                            OP
                          </span>
                        )}
                        {reply.authorIsOwner && (
                          <span className="rounded-[4px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--accent)]">
                            Studio
                          </span>
                        )}
                        {reply.isAccepted && (
                          <span
                            style={{
                              backgroundColor:
                                'color-mix(in srgb, var(--status-success) 16%, transparent)',
                              borderColor:
                                'color-mix(in srgb, var(--status-success) 40%, transparent)',
                            }}
                            className="inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-[var(--status-success)]"
                          >
                            <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
                            Accepted Answer
                          </span>
                        )}
                        <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                          · {formatForumRelativeTime(reply.createdAt)}
                        </span>
                      </div>

                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {onSaveToLabNote && (
                          <button
                            type="button"
                            data-testid={`forum-save-reply-note-${reply.id}`}
                            onClick={() =>
                              triggerSaveToLabNote(
                                reply.id,
                                formatForumPostAsLabNote({
                                  threadTitle: thread.title,
                                  categoryLabel: CATEGORY_LABEL_MAP[thread.category] ?? thread.category,
                                  authorName: reply.authorName,
                                  body: reply.body,
                                  snippet: reply.snippet,
                                  isReply: true,
                                  isAccepted: reply.isAccepted,
                                })
                              )
                            }
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:min-h-[28px]"
                          >
                            {savedNoteKey === reply.id ? (
                              <>
                                <Check
                                  className="h-3 w-3 text-[var(--status-success)]"
                                  strokeWidth={1.75}
                                />
                                <span>Saved</span>
                              </>
                            ) : (
                              <>
                                <BookmarkPlus className="h-3 w-3" strokeWidth={1.75} />
                                <span>Save to Note</span>
                              </>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          aria-pressed={reply.viewerHasUpvoted}
                          onClick={() => onUpvoteReply(thread.id, reply.id)}
                          className={`inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border px-2 font-mono text-[11.5px] tabular-nums transition-colors duration-150 md:min-h-[28px] ${
                            reply.viewerHasUpvoted
                              ? 'border-[var(--accent)] bg-[var(--accent-subtle)] font-semibold text-[var(--accent)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>{reply.upvoteCount}</span>
                        </button>

                        {canAcceptAnswers && (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void onToggleAcceptedReply(thread.id, reply.id)}
                            className={`inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border px-2.5 text-[11.5px] font-medium transition-colors duration-150 md:min-h-[28px] ${
                              reply.isAccepted
                                ? 'border-[var(--status-success)] text-[var(--status-success)] hover:bg-[var(--bg-hover)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
                            <span>{reply.isAccepted ? 'Unmark' : 'Mark answer'}</span>
                          </button>
                        )}

                        {canDeleteThisReply &&
                          (confirmDeleteReplyId === reply.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => {
                                  setConfirmDeleteReplyId(null);
                                  void onDeleteReply(thread.id, reply.id);
                                }}
                                className="min-h-[44px] rounded-[6px] border border-[var(--status-error)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-semibold text-[var(--status-error)] md:min-h-[28px]"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReplyId(null)}
                                className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] text-[var(--text-primary)] hover:border-[var(--border-strong)] md:min-h-[28px]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label="Delete reply"
                              onClick={() => setConfirmDeleteReplyId(reply.id)}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:min-h-[28px] md:min-w-[28px]"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            </button>
                          ))}
                      </div>
                    </div>

                    <ForumMarkdown content={reply.body} onOpenSnippet={onOpenSnippet} />
                    {reply.snippet && (
                      <div className="mt-3">
                        <ForumSnippetCard snippet={reply.snippet} onOpenSnippet={onOpenSnippet} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Bottom Reply Composer */}
        <section aria-label="Write a reply" className="mt-6 pb-4">
          {viewer && !viewer.canPost ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3">
              <p className="text-[13px] text-[var(--text-secondary)]">
                Sign in with a verified account to post replies or upvote solutions.
              </p>
              {onOpenAuth && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:min-h-[30px]"
                >
                  <LogIn className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Sign in to reply</span>
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleSubmitReply(e)}
              className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="forum-reply-body"
                  className="text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
                >
                  Add a reply
                </label>
                <div className="inline-flex items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setReplyPreview(false)}
                    className={`min-h-[36px] rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors duration-150 md:min-h-[26px] ${
                      !replyPreview
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Write
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplyPreview(true)}
                    className={`min-h-[36px] rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors duration-150 md:min-h-[26px] ${
                      replyPreview
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Preview
                  </button>
                </div>
              </div>

              {replyPreview ? (
                <div className="min-h-[96px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  {replyBody.trim() ? (
                    <ForumMarkdown content={replyBody} />
                  ) : (
                    <p className="text-xs text-[var(--text-muted)]">Nothing to preview yet.</p>
                  )}
                </div>
              ) : (
                <textarea
                  id="forum-reply-body"
                  data-testid="forum-reply-textarea"
                  rows={4}
                  maxLength={FORUM_REPLY_MAX_LENGTH}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSubmitReply();
                    }
                  }}
                  placeholder="Write your answer or explanation (supports `inline code`, **bold**, and ```cpp blocks)..."
                  className="mobile-input-floor w-full resize-y rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[16px] leading-[1.5] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:border-[var(--accent)] focus:outline-none md:text-[13px]"
                />
              )}

              {replySnippet && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-3 py-1.5">
                  <div className="flex min-w-0 items-center gap-2 font-mono text-[12px] text-[var(--text-primary)]">
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="truncate">{replySnippet.fileName}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                      {replySnippet.code.split('\n').length} lines · {replySnippet.language}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove attached snippet"
                    onClick={() => setReplySnippet(null)}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[4px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] md:min-h-[24px] md:min-w-[24px]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              )}

              {replyError && (
                <p role="alert" className="mt-2 text-xs text-[var(--status-error)]">
                  {replyError}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {activeFile && (
                    <button
                      type="button"
                      data-testid="forum-reply-attach-btn"
                      onClick={handleAttachActiveFile}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:min-h-[30px]"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                      <span className="max-w-[180px] truncate">
                        Attach {activeFile.name}
                      </span>
                    </button>
                  )}
                  <span className="hidden items-center gap-1 text-[11.5px] text-[var(--text-muted)] sm:inline-flex">
                    <kbd className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                      Ctrl
                    </kbd>
                    <span>+</span>
                    <kbd className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                      ↵
                    </kbd>
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submitting || replyBody.trim().length < FORUM_REPLY_MIN_LENGTH}
                  data-testid="forum-reply-submit-btn"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[30px]"
                >
                  <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>{submitting ? 'Posting...' : 'Post reply'}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};
