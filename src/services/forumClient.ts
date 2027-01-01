import type {
  CreateForumReplyInput,
  CreateForumThreadInput,
  ForumCategory,
  ForumListResponse,
  ForumReply,
  ForumSort,
  ForumThreadDetail,
  ForumThreadDetailResponse,
  ForumUpvoteResponse,
  ForumViewerInfo,
} from '@shared/forum';
import { resolveTrustedAppApiUrl } from './apiClient';
import { getFirebaseIdToken } from './authService';

export class ForumApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'ForumApiError';
    this.status = status;
    this.code = options?.code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

async function buildForumHeaders(options?: {
  json?: boolean;
  displayName?: string | null;
}): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options?.json) {
    headers['Content-Type'] = 'application/json';
  }
  const token = await getFirebaseIdToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const cleanName = options?.displayName?.trim();
  if (cleanName) {
    headers['X-Forum-Display-Name'] = cleanName.slice(0, 40);
  }
  return headers;
}

async function parseForumResponse<T>(res: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const message =
      typeof rec?.error === 'string' && rec.error.trim()
        ? rec.error
        : `Forum request failed (HTTP ${res.status}).`;
    const code = typeof rec?.code === 'string' ? rec.code : undefined;
    const retryAfterSeconds =
      typeof rec?.retryAfterSeconds === 'number' ? rec.retryAfterSeconds : undefined;
    throw new ForumApiError(message, res.status, { code, retryAfterSeconds });
  }

  return body as T;
}

export async function fetchForumThreads(params?: {
  category?: ForumCategory | 'all';
  search?: string;
  sort?: ForumSort;
  limit?: number;
  offset?: number;
  displayName?: string | null;
  signal?: AbortSignal;
}): Promise<ForumListResponse> {
  const query = new URLSearchParams();
  if (params?.category && params.category !== 'all') {
    query.set('category', params.category);
  }
  if (params?.search?.trim()) {
    query.set('q', params.search.trim());
  }
  if (params?.sort) {
    query.set('sort', params.sort);
  }
  if (typeof params?.limit === 'number') {
    query.set('limit', String(params.limit));
  }
  if (typeof params?.offset === 'number') {
    query.set('offset', String(params.offset));
  }
  const qs = query.toString();
  const url = resolveTrustedAppApiUrl(`/api/forum/threads${qs ? `?${qs}` : ''}`);
  const headers = await buildForumHeaders({ displayName: params?.displayName });
  const res = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include',
    signal: params?.signal,
  });
  return parseForumResponse<ForumListResponse>(res);
}

export async function fetchForumThread(
  threadId: string,
  options?: { displayName?: string | null; signal?: AbortSignal }
): Promise<ForumThreadDetailResponse> {
  const url = resolveTrustedAppApiUrl(`/api/forum/threads/${encodeURIComponent(threadId)}`);
  const headers = await buildForumHeaders({ displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include',
    signal: options?.signal,
  });
  return parseForumResponse<ForumThreadDetailResponse>(res);
}

export async function createForumThread(
  input: CreateForumThreadInput,
  options?: { displayName?: string | null }
): Promise<{ thread: ForumThreadDetail; viewer: ForumViewerInfo }> {
  const url = resolveTrustedAppApiUrl('/api/forum/threads');
  const headers = await buildForumHeaders({ json: true, displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(input),
  });
  return parseForumResponse<{ thread: ForumThreadDetail; viewer: ForumViewerInfo }>(res);
}

export async function createForumReply(
  threadId: string,
  input: CreateForumReplyInput,
  options?: { displayName?: string | null }
): Promise<{ reply: ForumReply; thread: ForumThreadDetail; viewer: ForumViewerInfo }> {
  const url = resolveTrustedAppApiUrl(
    `/api/forum/threads/${encodeURIComponent(threadId)}/replies`
  );
  const headers = await buildForumHeaders({ json: true, displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(input),
  });
  return parseForumResponse<{
    reply: ForumReply;
    thread: ForumThreadDetail;
    viewer: ForumViewerInfo;
  }>(res);
}

export async function toggleForumThreadUpvote(
  threadId: string,
  options?: { displayName?: string | null }
): Promise<ForumUpvoteResponse> {
  const url = resolveTrustedAppApiUrl(
    `/api/forum/threads/${encodeURIComponent(threadId)}/upvote`
  );
  const headers = await buildForumHeaders({ json: true, displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: '{}',
  });
  return parseForumResponse<ForumUpvoteResponse>(res);
}

export async function toggleForumReplyUpvote(
  threadId: string,
  replyId: string,
  options?: { displayName?: string | null }
): Promise<ForumUpvoteResponse> {
  const url = resolveTrustedAppApiUrl(
    `/api/forum/threads/${encodeURIComponent(threadId)}/replies/${encodeURIComponent(replyId)}/upvote`
  );
  const headers = await buildForumHeaders({ json: true, displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: '{}',
  });
  return parseForumResponse<ForumUpvoteResponse>(res);
}

export async function setForumAcceptedReply(
  threadId: string,
  replyId: string | null,
  options?: { displayName?: string | null }
): Promise<{ thread: ForumThreadDetail; viewer: ForumViewerInfo }> {
  const url = resolveTrustedAppApiUrl(
    `/api/forum/threads/${encodeURIComponent(threadId)}/accept`
  );
  const headers = await buildForumHeaders({ json: true, displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ replyId }),
  });
  return parseForumResponse<{ thread: ForumThreadDetail; viewer: ForumViewerInfo }>(res);
}

export async function deleteForumThread(
  threadId: string,
  options?: { displayName?: string | null }
): Promise<{ deleted: true; threadId: string }> {
  const url = resolveTrustedAppApiUrl(`/api/forum/threads/${encodeURIComponent(threadId)}`);
  const headers = await buildForumHeaders({ displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'DELETE',
    headers,
    credentials: 'include',
  });
  return parseForumResponse<{ deleted: true; threadId: string }>(res);
}

export async function deleteForumReply(
  threadId: string,
  replyId: string,
  options?: { displayName?: string | null }
): Promise<{ deleted: true; thread: ForumThreadDetail }> {
  const url = resolveTrustedAppApiUrl(
    `/api/forum/threads/${encodeURIComponent(threadId)}/replies/${encodeURIComponent(replyId)}`
  );
  const headers = await buildForumHeaders({ displayName: options?.displayName });
  const res = await fetch(url, {
    method: 'DELETE',
    headers,
    credentials: 'include',
  });
  return parseForumResponse<{ deleted: true; thread: ForumThreadDetail }>(res);
}
