import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateForumReplyInput,
  CreateForumThreadInput,
  ForumCategory,
  ForumSort,
  ForumThreadDetail,
  ForumThreadSummary,
  ForumViewerInfo,
} from '@shared/forum';
import * as forumClient from '@/services/forumClient';

const EMPTY_CATEGORY_COUNTS: Record<ForumCategory, number> = {
  'cpp-help': 0,
  algorithms: 0,
  'study-notes': 0,
  'show-and-tell': 0,
  'bug-reports': 0,
  'khmer-cs': 0,
  general: 0,
};

export interface UseForumOptions {
  enabled: boolean;
  displayName?: string | null;
  autoSelectFirst?: boolean;
}

export interface UseForumResult {
  threads: ForumThreadSummary[];
  total: number;
  categoryCounts: Record<ForumCategory, number>;
  viewer: ForumViewerInfo | null;
  category: ForumCategory | 'all';
  setCategory: (category: ForumCategory | 'all') => void;
  sort: ForumSort;
  setSort: (sort: ForumSort) => void;
  search: string;
  setSearch: (q: string) => void;
  selectedThreadId: string | null;
  selectThread: (threadId: string | null) => void;
  activeThread: ForumThreadDetail | null;
  loadingList: boolean;
  loadingDetail: boolean;
  submitting: boolean;
  error: string | null;
  clearError: () => void;
  refresh: () => Promise<void>;
  createThread: (input: CreateForumThreadInput) => Promise<ForumThreadDetail>;
  createReply: (threadId: string, input: CreateForumReplyInput) => Promise<ForumThreadDetail>;
  toggleThreadUpvote: (threadId: string) => Promise<void>;
  toggleReplyUpvote: (threadId: string, replyId: string) => Promise<void>;
  toggleAcceptedReply: (threadId: string, replyId: string | null) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  deleteReply: (threadId: string, replyId: string) => Promise<void>;
}

export function useForum(options: UseForumOptions): UseForumResult {
  const { enabled, displayName = null, autoSelectFirst = false } = options;

  const [threads, setThreads] = useState<ForumThreadSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [categoryCounts, setCategoryCounts] =
    useState<Record<ForumCategory, number>>(EMPTY_CATEGORY_COUNTS);
  const [viewer, setViewer] = useState<ForumViewerInfo | null>(null);

  const [category, setCategory] = useState<ForumCategory | 'all'>('all');
  const [sort, setSort] = useState<ForumSort>('recent');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ForumThreadDetail | null>(null);

  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadList = useCallback(async () => {
    if (!enabled) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    setLoadingList(true);
    setError(null);
    try {
      const res = await forumClient.fetchForumThreads({
        category,
        sort,
        search: debouncedSearch,
        displayName,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setThreads(res.threads);
      setTotal(res.total);
      setCategoryCounts(res.categoryCounts);
      setViewer(res.viewer);
      setSelectedThreadId((prev) => {
        if (prev && res.threads.some((t) => t.id === prev)) {
          return prev;
        }
        return autoSelectFirst ? (res.threads[0]?.id ?? null) : prev;
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to load forum discussions.');
    } finally {
      if (!controller.signal.aborted) {
        setLoadingList(false);
      }
    }
  }, [autoSelectFirst, category, debouncedSearch, displayName, enabled, sort]);

  useEffect(() => {
    if (!enabled) return;
    void loadList();
    return () => {
      listAbortRef.current?.abort();
    };
  }, [enabled, loadList]);

  const loadDetail = useCallback(
    async (threadId: string | null) => {
      detailAbortRef.current?.abort();
      if (!enabled || !threadId) {
        setActiveThread(null);
        setLoadingDetail(false);
        return;
      }

      const controller = new AbortController();
      detailAbortRef.current = controller;
      setLoadingDetail(true);
      try {
        const res = await forumClient.fetchForumThread(threadId, {
          displayName,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setActiveThread(res.thread);
        setViewer(res.viewer);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load thread details.');
      } finally {
        if (!controller.signal.aborted) {
          setLoadingDetail(false);
        }
      }
    },
    [displayName, enabled]
  );

  useEffect(() => {
    void loadDetail(selectedThreadId);
    return () => {
      detailAbortRef.current?.abort();
    };
  }, [loadDetail, selectedThreadId]);

  const syncThreadIntoList = useCallback((updated: ForumThreadDetail) => {
    setThreads((prev) => {
      const idx = prev.findIndex((t) => t.id === updated.id);
      const summary: ForumThreadSummary = {
        id: updated.id,
        title: updated.title,
        excerpt: updated.excerpt,
        category: updated.category,
        tags: updated.tags,
        authorId: updated.authorId,
        authorName: updated.authorName,
        authorIsOwner: updated.authorIsOwner,
        hasSnippet: updated.hasSnippet,
        snippetLanguage: updated.snippetLanguage,
        snippetFileName: updated.snippetFileName,
        upvoteCount: updated.upvoteCount,
        viewerHasUpvoted: updated.viewerHasUpvoted,
        replyCount: updated.replyCount,
        solved: updated.solved,
        acceptedReplyId: updated.acceptedReplyId,
        pinned: updated.pinned,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      };
      if (idx === -1) return [summary, ...prev];
      const next = prev.slice();
      next[idx] = summary;
      return next;
    });
  }, []);

  const createThread = useCallback(
    async (input: CreateForumThreadInput): Promise<ForumThreadDetail> => {
      setSubmitting(true);
      setError(null);
      try {
        const res = await forumClient.createForumThread(input, { displayName });
        setViewer(res.viewer);
        setActiveThread(res.thread);
        setSelectedThreadId(res.thread.id);
        await loadList();
        return res.thread;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to publish thread.';
        setError(msg);
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [displayName, loadList]
  );

  const createReply = useCallback(
    async (threadId: string, input: CreateForumReplyInput): Promise<ForumThreadDetail> => {
      setSubmitting(true);
      setError(null);
      try {
        const res = await forumClient.createForumReply(threadId, input, { displayName });
        setViewer(res.viewer);
        setActiveThread(res.thread);
        syncThreadIntoList(res.thread);
        return res.thread;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to post reply.';
        setError(msg);
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [displayName, syncThreadIntoList]
  );

  const toggleThreadUpvote = useCallback(
    async (threadId: string): Promise<void> => {
      let prevList: ForumThreadSummary[] | null = null;
      let prevDetail: ForumThreadDetail | null = null;

      setThreads((curr) => {
        prevList = curr;
        return curr.map((t) => {
          if (t.id !== threadId) return t;
          const nextVoted = !t.viewerHasUpvoted;
          return {
            ...t,
            viewerHasUpvoted: nextVoted,
            upvoteCount: Math.max(0, t.upvoteCount + (nextVoted ? 1 : -1)),
          };
        });
      });

      setActiveThread((curr) => {
        prevDetail = curr;
        if (!curr || curr.id !== threadId) return curr;
        const nextVoted = !curr.viewerHasUpvoted;
        return {
          ...curr,
          viewerHasUpvoted: nextVoted,
          upvoteCount: Math.max(0, curr.upvoteCount + (nextVoted ? 1 : -1)),
        };
      });

      try {
        const res = await forumClient.toggleForumThreadUpvote(threadId, { displayName });
        setThreads((curr) =>
          curr.map((t) =>
            t.id === threadId
              ? { ...t, upvoteCount: res.upvoteCount, viewerHasUpvoted: res.viewerHasUpvoted }
              : t
          )
        );
        setActiveThread((curr) =>
          curr && curr.id === threadId
            ? { ...curr, upvoteCount: res.upvoteCount, viewerHasUpvoted: res.viewerHasUpvoted }
            : curr
        );
      } catch (err) {
        if (prevList) setThreads(prevList);
        if (prevDetail !== null) setActiveThread(prevDetail);
        setError(err instanceof Error ? err.message : 'Unable to update vote.');
        throw err;
      }
    },
    [displayName]
  );

  const toggleReplyUpvote = useCallback(
    async (threadId: string, replyId: string): Promise<void> => {
      let prevDetail: ForumThreadDetail | null = null;

      setActiveThread((curr) => {
        prevDetail = curr;
        if (!curr || curr.id !== threadId) return curr;
        return {
          ...curr,
          replies: curr.replies.map((r) => {
            if (r.id !== replyId) return r;
            const nextVoted = !r.viewerHasUpvoted;
            return {
              ...r,
              viewerHasUpvoted: nextVoted,
              upvoteCount: Math.max(0, r.upvoteCount + (nextVoted ? 1 : -1)),
            };
          }),
        };
      });

      try {
        const res = await forumClient.toggleForumReplyUpvote(threadId, replyId, { displayName });
        setActiveThread((curr) => {
          if (!curr || curr.id !== threadId) return curr;
          return {
            ...curr,
            replies: curr.replies.map((r) =>
              r.id === replyId
                ? { ...r, upvoteCount: res.upvoteCount, viewerHasUpvoted: res.viewerHasUpvoted }
                : r
            ),
          };
        });
      } catch (err) {
        if (prevDetail !== null) setActiveThread(prevDetail);
        setError(err instanceof Error ? err.message : 'Unable to update reply vote.');
        throw err;
      }
    },
    [displayName]
  );

  const toggleAcceptedReply = useCallback(
    async (threadId: string, replyId: string | null): Promise<void> => {
      setSubmitting(true);
      setError(null);
      try {
        const res = await forumClient.setForumAcceptedReply(threadId, replyId, { displayName });
        setViewer(res.viewer);
        setActiveThread(res.thread);
        syncThreadIntoList(res.thread);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to update accepted answer.');
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [displayName, syncThreadIntoList]
  );

  const deleteThread = useCallback(
    async (threadId: string): Promise<void> => {
      setSubmitting(true);
      setError(null);
      try {
        await forumClient.deleteForumThread(threadId, { displayName });
        setThreads((prev) => prev.filter((t) => t.id !== threadId));
        setSelectedThreadId((prev) => (prev === threadId ? null : prev));
        setActiveThread((prev) => (prev?.id === threadId ? null : prev));
        await loadList();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to delete thread.');
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [displayName, loadList]
  );

  const deleteReply = useCallback(
    async (threadId: string, replyId: string): Promise<void> => {
      setSubmitting(true);
      setError(null);
      try {
        const res = await forumClient.deleteForumReply(threadId, replyId, { displayName });
        setActiveThread(res.thread);
        syncThreadIntoList(res.thread);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to delete reply.');
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [displayName, syncThreadIntoList]
  );

  const refresh = useCallback(async () => {
    await loadList();
    if (selectedThreadId) {
      await loadDetail(selectedThreadId);
    }
  }, [loadDetail, loadList, selectedThreadId]);

  return {
    threads,
    total,
    categoryCounts,
    viewer,
    category,
    setCategory,
    sort,
    setSort,
    search,
    setSearch,
    selectedThreadId,
    selectThread: setSelectedThreadId,
    activeThread,
    loadingList,
    loadingDetail,
    submitting,
    error,
    clearError: () => setError(null),
    refresh,
    createThread,
    createReply,
    toggleThreadUpvote,
    toggleReplyUpvote,
    toggleAcceptedReply,
    deleteThread,
    deleteReply,
  };
}
