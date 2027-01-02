import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import {
  buildForumExcerpt,
  FORUM_CATEGORIES,
  FORUM_MAX_REPLIES_PER_THREAD,
  FORUM_MAX_THREADS,
  FORUM_MAX_WRITE_PAYLOAD_BYTES,
  FORUM_RETENTION_DAYS,
  FORUM_RETENTION_MS,
  FORUM_STORAGE_PRUNE_THRESHOLD_RATIO,
  FORUM_STORE_MAX_BYTES,
  isValidForumCategory,
  isValidForumId,
  isValidForumSort,
  sanitizeForumDisplayName,
  validateCreateReplyInput,
  validateCreateThreadInput,
  type ForumCategory,
  type ForumListResponse,
  type ForumReply,
  type ForumRetentionInfo,
  type ForumSnippet,
  type ForumSort,
  type ForumThreadDetail,
  type ForumThreadSummary,
  type ForumUpvoteResponse,
  type ForumViewerInfo,
} from '../../shared/forum';
import {
  isConfiguredOwner,
  type AnnouncementOwnerConfig,
  type FirebaseTokenVerifier,
} from '../announcements/announcementService';
import {
  createR2StorageService,
  loadR2StorageConfig,
  signR2Request,
  type R2StorageConfig,
} from '../storage/r2StorageService';

// =============================================================================
// Discussion Forum Service — Persistence (Local JSON + Backblaze B2/R2) & Router
// =============================================================================
// Security invariants:
// - Public read access; verified Firebase auth required for writes in cloud mode.
// - Never exposes raw emails or Firebase UIDs in forum responses (uses opaque
//   HMAC/SHA-256 derived `authorId` and sanitized display names).
// - Enforces strict validation, XSS rejection, payload caps, and per-IP rate limits.

export const FORUM_CLOUD_STORAGE_KEY = 'system/forum-data.json';
const FORUM_CLOUD_TIMEOUT_MS = 10_000;
const FORUM_CLOUD_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB ceiling for JSON store
const MAX_RATE_BUCKETS = 10_000;
const FORUM_RETENTION_SWEEP_INTERVAL_MS = 60 * 60 * 1000; // hourly
const FORUM_STORAGE_PROBE_TTL_MS = 5 * 60 * 1000; // avoid spamming ListObjects

export interface ForumStorageUsage {
  usedBytes: number;
  capBytes: number;
}

export type ForumStorageUsageProbe = () => Promise<ForumStorageUsage | null>;

export interface ForumStoredRetentionMeta {
  lastClearedAt: number | null;
  storagePressureCleared: boolean;
}

export interface ForumPruneSummary {
  expiredThreads: number;
  expiredReplies: number;
  sizeEvictedThreads: number;
  changed: boolean;
}

export interface ForumActor {
  authorId: string;
  displayName: string;
  isOwner: boolean;
}

export interface StoredForumReply {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorIsOwner: boolean;
  body: string;
  snippet: ForumSnippet | null;
  upvoterIds: string[];
  isAccepted: boolean;
  createdAt: number;
}

export interface StoredForumThread {
  id: string;
  title: string;
  category: ForumCategory;
  tags: string[];
  authorId: string;
  authorName: string;
  authorIsOwner: boolean;
  body: string;
  snippet: ForumSnippet | null;
  upvoterIds: string[];
  acceptedReplyId: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  replies: StoredForumReply[];
}

export interface ForumStoreDocument {
  version: 1;
  updatedAt: number;
  threads: StoredForumThread[];
  retention?: ForumStoredRetentionMeta;
}

export interface ForumListQuery {
  category?: string;
  search?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}

export type ForumServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; error: string };

export interface ForumCloudAdapter {
  readStore: () => Promise<ForumStoreDocument | null>;
  writeStore: (doc: ForumStoreDocument) => Promise<boolean>;
}

export interface ForumServiceOptions {
  dataFilePath?: string;
  seedIfEmpty?: boolean;
  now?: () => number;
  cloudAdapter?: ForumCloudAdapter | null;
  /** Reports total B2/R2 bucket usage vs. cap; when >= 85% user forum content is auto-cleared. */
  storageUsageProbe?: ForumStorageUsageProbe | null;
  storageProbeTtlMs?: number;
  /** Hourly sweep interval (0 disables the timer). */
  retentionSweepIntervalMs?: number;
  /** Forum JSON payload ceiling in bytes (default 2 MiB). */
  maxStoreBytes?: number;
}

export interface ForumService {
  listThreads: (
    query?: ForumListQuery,
    viewer?: ForumActor | null
  ) => {
    threads: ForumThreadSummary[];
    total: number;
    categoryCounts: Record<ForumCategory, number>;
  };
  getThread: (threadId: string, viewer?: ForumActor | null) => ForumThreadDetail | null;
  createThread: (input: unknown, actor: ForumActor) => ForumServiceResult<ForumThreadDetail>;
  createReply: (
    threadId: string,
    input: unknown,
    actor: ForumActor
  ) => ForumServiceResult<{ reply: ForumReply; thread: ForumThreadDetail }>;
  toggleThreadUpvote: (
    threadId: string,
    actor: ForumActor
  ) => ForumServiceResult<ForumUpvoteResponse>;
  toggleReplyUpvote: (
    threadId: string,
    replyId: string,
    actor: ForumActor
  ) => ForumServiceResult<ForumUpvoteResponse>;
  setAcceptedReply: (
    threadId: string,
    replyId: string | null,
    actor: ForumActor
  ) => ForumServiceResult<ForumThreadDetail>;
  deleteThread: (
    threadId: string,
    actor: ForumActor
  ) => ForumServiceResult<{ deleted: true; threadId: string }>;
  deleteReply: (
    threadId: string,
    replyId: string,
    actor: ForumActor
  ) => ForumServiceResult<{ deleted: true; thread: ForumThreadDetail }>;
  hydrateFromCloud: () => Promise<{ ok: boolean; hydrated: number }>;
  getStoreSnapshot: () => ForumStoreDocument;
  /** Removes expired (>7d) user threads/replies and evicts oldest content past the JSON ceiling. Starter threads are kept. */
  pruneExpiredAndOverQuota: () => ForumPruneSummary;
  /** Probes B2/R2 bucket usage (TTL-cached) and clears all user content when >= 85% of cap. Resolves true if a clear happened. */
  checkStoragePressure: (options?: { force?: boolean }) => Promise<boolean>;
  getRetentionInfo: () => ForumRetentionInfo;
  dispose: () => void;
}

export function deriveForumAuthorId(uid: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`cpp-ai-studio-forum:${uid.trim()}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
  return `u_${digest}`;
}

export function deriveForumDisplayNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? 'learner';
  const cleaned = local
    .replace(/[._-]+/g, ' ')
    .replace(/[^a-zA-Z0-9\u1780-\u17FF ]+/g, '')
    .trim();
  if (!cleaned) return 'Studio Member';
  return sanitizeForumDisplayName(
    cleaned
      .split(/\s+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ')
  ) || 'Studio Member';
}

export function createS3ForumCloudAdapter(options?: {
  config?: R2StorageConfig | null;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  objectKey?: string;
}): ForumCloudAdapter | null {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const now = options?.now ?? (() => new Date());
  const objectKey = options?.objectKey ?? FORUM_CLOUD_STORAGE_KEY;
  const getConfig = (): R2StorageConfig | null =>
    options?.config !== undefined ? options.config : loadR2StorageConfig();

  if (!getConfig()) {
    return null;
  }

  return {
    async readStore(): Promise<ForumStoreDocument | null> {
      const config = getConfig();
      if (!config) return null;
      const signed = signR2Request({
        config,
        method: 'GET',
        key: objectKey,
        date: now(),
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FORUM_CLOUD_TIMEOUT_MS);
      timer.unref?.();
      try {
        const res = await fetchImpl(signed.url, {
          method: 'GET',
          headers: signed.headers,
          redirect: 'error',
          signal: controller.signal,
        });
        if (res.status === 404 || !res.ok) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > FORUM_CLOUD_MAX_BYTES) return null;
        const parsed: unknown = JSON.parse(buf.toString('utf8'));
        return sanitizeStoreDocument(parsed);
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    },

    async writeStore(doc: ForumStoreDocument): Promise<boolean> {
      const config = getConfig();
      if (!config) return false;
      const body = Buffer.from(JSON.stringify(doc), 'utf8');
      if (body.byteLength > FORUM_CLOUD_MAX_BYTES) return false;
      const signed = signR2Request({
        config,
        method: 'PUT',
        key: objectKey,
        body,
        contentType: 'application/json',
        date: now(),
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FORUM_CLOUD_TIMEOUT_MS);
      timer.unref?.();
      try {
        const res = await fetchImpl(signed.url, {
          method: 'PUT',
          headers: signed.headers,
          body: new Uint8Array(body),
          redirect: 'error',
          signal: controller.signal,
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function createSeedThreads(baseTimeMs: number): StoredForumThread[] {
  const hour = 60 * 60 * 1000;

  const welcomeThreadId = 'thr_welcome_khmer_cpp';
  const getlineThreadId = 'thr_getline_after_cin';
  const getlineAcceptedReplyId = 'rep_getline_cin_ignore';
  const prefixSumThreadId = 'thr_prefix_sum_tle_cpp20';

  return [
    {
      id: welcomeThreadId,
      title: 'Welcome to C++ AI Studio Forum — សួស្តីអ្នកសិក្សា C++ & CS!',
      category: 'khmer-cs',
      tags: ['welcome', 'cpp20', 'khmer-cs'],
      authorId: 'u_studio_team',
      authorName: 'C++ AI Studio',
      authorIsOwner: true,
      body: [
        'សួស្តីអ្នកសិក្សាទាំងអស់! Welcome to the **C++ AI Studio Community Forum**.',
        '',
        'You can ask C++ debugging questions, share algorithm solutions, or post snippets directly from your active editor tab:',
        '- Click **Attach Active File** when posting so others can inspect your exact code.',
        '- Click **Open in IDE** on any snippet card to load and compile it immediately.',
        '- Write in **English or Khmer** — both are welcome here.',
        '',
        'Try opening the C++20 starter below and modifying the scores array!',
      ].join('\n'),
      snippet: {
        fileName: 'welcome_stats.cpp',
        language: 'cpp',
        code: [
          '#include <iostream>',
          '#include <numeric>',
          '#include <vector>',
          '',
          '// គណនាពិន្ទុមធ្យមដោយប្រើ C++20 / Compute average score in C++20',
          'int main() {',
          '    std::vector<int> scores = {88, 94, 79, 96, 91};',
          '    double sum = std::accumulate(scores.begin(), scores.end(), 0.0);',
          '    std::cout << "Count: " << scores.size() << "\\n";',
          '    std::cout << "Average: " << (sum / scores.size()) << "\\n";',
          '    return 0;',
          '}',
        ].join('\n'),
      },
      upvoterIds: ['u_seed_1', 'u_seed_2', 'u_seed_3'],
      acceptedReplyId: null,
      pinned: true,
      createdAt: baseTimeMs - 36 * hour,
      updatedAt: baseTimeMs - 12 * hour,
      replies: [
        {
          id: 'rep_welcome_tip',
          threadId: welcomeThreadId,
          authorId: 'u_seed_mentor',
          authorName: 'Dara Sok',
          authorIsOwner: false,
          body: 'Tip for beginners: when posting a compiler error, include both the **exact g++ error line** and attach your active `.cpp` file so people can reproduce it in one click.',
          snippet: null,
          upvoterIds: ['u_seed_1'],
          isAccepted: false,
          createdAt: baseTimeMs - 12 * hour,
        },
      ],
    },
    {
      id: getlineThreadId,
      title: 'Why does std::getline skip input right after std::cin >> n?',
      category: 'cpp-help',
      tags: ['iostream', 'getline', 'beginner'],
      authorId: 'u_seed_learner',
      authorName: 'Vannak Rith',
      authorIsOwner: false,
      body: [
        'When I read an integer with `std::cin >> n;` and then call `std::getline(std::cin, name);`, the `name` string is always empty.',
        '',
        'Is `std::getline` broken when mixed with `>>`, or am I missing a buffer step?',
      ].join('\n'),
      snippet: {
        fileName: 'getline_bug.cpp',
        language: 'cpp',
        code: [
          '#include <iostream>',
          '#include <string>',
          '',
          'int main() {',
          '    int age = 0;',
          '    std::string fullName;',
          '    std::cin >> age;',
          '    // Bug: leftover newline from >> is immediately consumed by getline',
          '    std::getline(std::cin, fullName);',
          '    std::cout << "Age=" << age << ", Name=[" << fullName << "]\\n";',
          '    return 0;',
          '}',
        ].join('\n'),
      },
      upvoterIds: ['u_seed_1', 'u_seed_2', 'u_seed_3', 'u_seed_4'],
      acceptedReplyId: getlineAcceptedReplyId,
      pinned: false,
      createdAt: baseTimeMs - 18 * hour,
      updatedAt: baseTimeMs - 5 * hour,
      replies: [
        {
          id: getlineAcceptedReplyId,
          threadId: getlineThreadId,
          authorId: 'u_seed_mentor',
          authorName: 'Dara Sok',
          authorIsOwner: false,
          body: [
            '`std::cin >> age` stops reading at the newline `\\n` and leaves that newline sitting in the input buffer. `std::getline` then sees `\\n` immediately and returns an empty line.',
            '',
            'Flush the rest of the line with `std::cin.ignore(std::numeric_limits<std::streamsize>::max(), \'\\n\')` (or `std::getline(std::cin >> std::ws, fullName)` if leading whitespace should be skipped).',
          ].join('\n'),
          snippet: {
            fileName: 'getline_fixed.cpp',
            language: 'cpp',
            code: [
              '#include <iostream>',
              '#include <limits>',
              '#include <string>',
              '',
              'int main() {',
              '    int age = 0;',
              '    std::string fullName;',
              '    if (std::cin >> age) {',
              '        std::cin.ignore(std::numeric_limits<std::streamsize>::max(), \'\\n\');',
              '        std::getline(std::cin, fullName);',
              '        std::cout << "Age=" << age << ", Name=[" << fullName << "]\\n";',
              '    }',
              '    return 0;',
              '}',
            ].join('\n'),
          },
          upvoterIds: ['u_seed_learner', 'u_seed_2', 'u_seed_3'],
          isAccepted: true,
          createdAt: baseTimeMs - 5 * hour,
        },
      ],
    },
    {
      id: prefixSumThreadId,
      title: 'Avoiding TLE on 10^5 range sum queries in C++20',
      category: 'algorithms',
      tags: ['prefix-sum', 'io', 'complexity'],
      authorId: 'u_seed_algo',
      authorName: 'Sovann Meas',
      authorIsOwner: false,
      body: [
        'I switched from an O(N*Q) loop to a 1-indexed prefix sum array using `long long`, which dropped complexity to **O(N + Q)**.',
        '',
        'Before submitting to a judge, are there any subtle overflow or fast I/O pitfalls left in this template?',
      ].join('\n'),
      snippet: {
        fileName: 'prefix_sum.cpp',
        language: 'cpp',
        code: [
          '#include <iostream>',
          '#include <vector>',
          '',
          'int main() {',
          '    std::ios::sync_with_stdio(false);',
          '    std::cin.tie(nullptr);',
          '',
          '    int n = 5;',
          '    std::vector<long long> a = {3, 1, 4, 1, 5};',
          '    std::vector<long long> pref(n + 1, 0);',
          '    for (int i = 0; i < n; ++i) {',
          '        pref[i + 1] = pref[i] + a[i];',
          '    }',
          '    // Query [1, 3] (0-indexed inclusive) -> 1 + 4 + 1 = 6',
          '    std::cout << (pref[4] - pref[1]) << "\\n";',
          '    return 0;',
          '}',
        ].join('\n'),
      },
      upvoterIds: ['u_seed_1', 'u_seed_2'],
      acceptedReplyId: null,
      pinned: false,
      createdAt: baseTimeMs - 3 * hour,
      updatedAt: baseTimeMs - 3 * hour,
      replies: [],
    },
  ];
}

function sanitizeStoredReply(raw: unknown, expectedThreadId: string): StoredForumReply | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    !isValidForumId(r.id) ||
    typeof r.authorId !== 'string' ||
    !r.authorId.trim() ||
    typeof r.authorName !== 'string' ||
    typeof r.body !== 'string' ||
    typeof r.createdAt !== 'number' ||
    !Number.isFinite(r.createdAt)
  ) {
    return null;
  }
  const snippet =
    r.snippet &&
    typeof r.snippet === 'object' &&
    !Array.isArray(r.snippet) &&
    typeof (r.snippet as Record<string, unknown>).fileName === 'string' &&
    typeof (r.snippet as Record<string, unknown>).language === 'string' &&
    typeof (r.snippet as Record<string, unknown>).code === 'string'
      ? {
          fileName: (r.snippet as ForumSnippet).fileName,
          language: (r.snippet as ForumSnippet).language,
          code: (r.snippet as ForumSnippet).code,
        }
      : null;

  const upvoterIds = Array.isArray(r.upvoterIds)
    ? Array.from(new Set(r.upvoterIds.filter((id): id is string => typeof id === 'string' && id.length > 0)))
    : [];

  return {
    id: r.id.trim(),
    threadId: expectedThreadId,
    authorId: r.authorId.trim(),
    authorName: sanitizeForumDisplayName(r.authorName) || 'Studio Member',
    authorIsOwner: r.authorIsOwner === true,
    body: r.body,
    snippet,
    upvoterIds,
    isAccepted: r.isAccepted === true,
    createdAt: r.createdAt,
  };
}

function sanitizeStoreDocument(raw: unknown): ForumStoreDocument | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.threads)) return null;

  const threads: StoredForumThread[] = [];
  const seenThreadIds = new Set<string>();

  for (const item of rec.threads) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const t = item as Record<string, unknown>;
    if (
      !isValidForumId(t.id) ||
      typeof t.title !== 'string' ||
      !isValidForumCategory(t.category) ||
      typeof t.authorId !== 'string' ||
      !t.authorId.trim() ||
      typeof t.authorName !== 'string' ||
      typeof t.body !== 'string' ||
      typeof t.createdAt !== 'number' ||
      !Number.isFinite(t.createdAt)
    ) {
      continue;
    }
    const id = t.id.trim();
    if (seenThreadIds.has(id)) continue;
    seenThreadIds.add(id);

    const snippet =
      t.snippet &&
      typeof t.snippet === 'object' &&
      !Array.isArray(t.snippet) &&
      typeof (t.snippet as Record<string, unknown>).fileName === 'string' &&
      typeof (t.snippet as Record<string, unknown>).language === 'string' &&
      typeof (t.snippet as Record<string, unknown>).code === 'string'
        ? {
            fileName: (t.snippet as ForumSnippet).fileName,
            language: (t.snippet as ForumSnippet).language,
            code: (t.snippet as ForumSnippet).code,
          }
        : null;

    const replies: StoredForumReply[] = [];
    const seenReplyIds = new Set<string>();
    if (Array.isArray(t.replies)) {
      for (const rawReply of t.replies) {
        const reply = sanitizeStoredReply(rawReply, id);
        if (!reply || seenReplyIds.has(reply.id)) continue;
        seenReplyIds.add(reply.id);
        replies.push(reply);
        if (replies.length >= FORUM_MAX_REPLIES_PER_THREAD) break;
      }
    }

    const acceptedReplyId =
      typeof t.acceptedReplyId === 'string' && replies.some((r) => r.id === t.acceptedReplyId)
        ? t.acceptedReplyId
        : null;
    for (const r of replies) {
      r.isAccepted = acceptedReplyId !== null && r.id === acceptedReplyId;
    }

    const upvoterIds = Array.isArray(t.upvoterIds)
      ? Array.from(new Set(t.upvoterIds.filter((uid): uid is string => typeof uid === 'string' && uid.length > 0)))
      : [];

    const tags = Array.isArray(t.tags)
      ? t.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).slice(0, 4)
      : [];

    threads.push({
      id,
      title: t.title,
      category: t.category,
      tags,
      authorId: t.authorId.trim(),
      authorName: sanitizeForumDisplayName(t.authorName) || 'Studio Member',
      authorIsOwner: t.authorIsOwner === true,
      body: t.body,
      snippet,
      upvoterIds,
      acceptedReplyId,
      pinned: t.pinned === true,
      createdAt: t.createdAt,
      updatedAt:
        typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) ? t.updatedAt : t.createdAt,
      replies,
    });

    if (threads.length >= FORUM_MAX_THREADS) break;
  }

  let retention: ForumStoredRetentionMeta | undefined;
  if (rec.retention && typeof rec.retention === 'object' && !Array.isArray(rec.retention)) {
    const rr = rec.retention as Record<string, unknown>;
    retention = {
      lastClearedAt:
        typeof rr.lastClearedAt === 'number' && Number.isFinite(rr.lastClearedAt)
          ? rr.lastClearedAt
          : null,
      storagePressureCleared: rr.storagePressureCleared === true,
    };
  }

  return {
    version: 1,
    updatedAt:
      typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now(),
    threads,
    ...(retention ? { retention } : {}),
  };
}

let cachedStarterIds: { threads: Set<string>; replies: Set<string> } | null = null;

/** IDs of the built-in starter threads/replies; exempt from retention sweeps so the forum is never empty. */
function getStarterIds(): { threads: Set<string>; replies: Set<string> } {
  if (!cachedStarterIds) {
    const seeds = createSeedThreads(0);
    cachedStarterIds = {
      threads: new Set(seeds.map((t) => t.id)),
      replies: new Set(seeds.flatMap((t) => t.replies.map((r) => r.id))),
    };
  }
  return cachedStarterIds;
}

function toPublicReply(reply: StoredForumReply, viewerAuthorId: string | null): ForumReply {
  return {
    id: reply.id,
    threadId: reply.threadId,
    authorId: reply.authorId,
    authorName: reply.authorName,
    authorIsOwner: reply.authorIsOwner,
    body: reply.body,
    snippet: reply.snippet ? { ...reply.snippet } : null,
    upvoteCount: reply.upvoterIds.length,
    viewerHasUpvoted: viewerAuthorId ? reply.upvoterIds.includes(viewerAuthorId) : false,
    isAccepted: reply.isAccepted,
    createdAt: reply.createdAt,
  };
}

function toPublicThreadSummary(
  thread: StoredForumThread,
  viewerAuthorId: string | null
): ForumThreadSummary {
  const firstReplySnippet = thread.replies.find((r) => r.snippet !== null)?.snippet ?? null;
  const primarySnippet = thread.snippet ?? firstReplySnippet;

  return {
    id: thread.id,
    title: thread.title,
    excerpt: buildForumExcerpt(thread.body),
    category: thread.category,
    tags: [...thread.tags],
    authorId: thread.authorId,
    authorName: thread.authorName,
    authorIsOwner: thread.authorIsOwner,
    hasSnippet: thread.snippet !== null || firstReplySnippet !== null,
    snippetLanguage: primarySnippet?.language ?? null,
    snippetFileName: primarySnippet?.fileName ?? null,
    upvoteCount: thread.upvoterIds.length,
    viewerHasUpvoted: viewerAuthorId ? thread.upvoterIds.includes(viewerAuthorId) : false,
    replyCount: thread.replies.length,
    solved: thread.acceptedReplyId !== null,
    acceptedReplyId: thread.acceptedReplyId,
    pinned: thread.pinned,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  };
}

function toPublicThreadDetail(
  thread: StoredForumThread,
  viewerAuthorId: string | null
): ForumThreadDetail {
  const summary = toPublicThreadSummary(thread, viewerAuthorId);
  return {
    ...summary,
    body: thread.body,
    snippet: thread.snippet ? { ...thread.snippet } : null,
    replies: thread.replies.map((r) => toPublicReply(r, viewerAuthorId)),
  };
}

export function createForumService(options?: ForumServiceOptions): ForumService {
  const now = options?.now ?? Date.now;
  const dataFilePath = options?.dataFilePath?.trim() || undefined;
  const seedIfEmpty = options?.seedIfEmpty === true;
  const cloudAdapter = options?.cloudAdapter ?? null;

  let store: ForumStoreDocument = {
    version: 1,
    updatedAt: now(),
    threads: [],
  };
  let cloudWriteQueue: Promise<void> = Promise.resolve();

  function persistToDisk(): void {
    if (!dataFilePath) return;
    try {
      const dir = path.dirname(dataFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${dataFilePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmpPath, dataFilePath);
    } catch {
      // Never crash forum operations if local disk write fails
    }
  }

  function scheduleCloudSync(): void {
    if (!cloudAdapter) return;
    const snapshot = structuredClone(store);
    cloudWriteQueue = cloudWriteQueue
      .then(async () => {
        await cloudAdapter.writeStore(snapshot);
      })
      .catch(() => {});
  }

  function persistAll(): void {
    store.updatedAt = now();
    persistToDisk();
    scheduleCloudSync();
  }

  function purgeStarterThreadsIfDisabled(): boolean {
    if (seedIfEmpty) return false;
    const starterThreadIds = getStarterIds().threads;
    const before = store.threads.length;
    if (before === 0) return false;
    store.threads = store.threads.filter((t) => !starterThreadIds.has(t.id));
    return store.threads.length !== before;
  }

  // Hydrate from local JSON file on boot if present
  let loadedFromDisk = false;
  if (dataFilePath) {
    try {
      if (fs.existsSync(dataFilePath)) {
        const raw = fs.readFileSync(dataFilePath, 'utf8');
        const parsed = sanitizeStoreDocument(JSON.parse(raw));
        if (parsed) {
          store = parsed;
          loadedFromDisk = true;
          if (purgeStarterThreadsIfDisabled()) {
            persistToDisk();
          }
        }
      }
    } catch {
      // Ignore corrupt disk file and seed fresh below
    }
  }

  if (!loadedFromDisk && store.threads.length === 0 && seedIfEmpty) {
    store = {
      version: 1,
      updatedAt: now(),
      threads: createSeedThreads(now()),
    };
    persistToDisk();
  }

  // ---------------------------------------------------------------------------
  // Retention: 7-day auto-clear, JSON ceiling, and B2/R2 storage-pressure eviction
  // ---------------------------------------------------------------------------
  const storageProbe = options?.storageUsageProbe ?? null;
  const storageProbeTtlMs = options?.storageProbeTtlMs ?? FORUM_STORAGE_PROBE_TTL_MS;
  const maxStoreBytes = options?.maxStoreBytes ?? FORUM_STORE_MAX_BYTES;
  let lastProbeAtMs = Number.NEGATIVE_INFINITY;
  let probeInFlight: Promise<boolean> | null = null;

  function recordClear(storagePressure: boolean): void {
    store.retention = { lastClearedAt: now(), storagePressureCleared: storagePressure };
  }

  function threadLastActivity(thread: StoredForumThread): number {
    return Math.max(thread.updatedAt, thread.createdAt);
  }

  /** Removes non-starter replies matching `shouldRemove`; repairs `acceptedReplyId`. */
  function stripReplies(
    thread: StoredForumThread,
    shouldRemove: (reply: StoredForumReply) => boolean
  ): number {
    const starterReplyIds = getStarterIds().replies;
    const before = thread.replies.length;
    thread.replies = thread.replies.filter((r) => starterReplyIds.has(r.id) || !shouldRemove(r));
    const removed = before - thread.replies.length;
    if (removed > 0 && thread.acceptedReplyId && !thread.replies.some((r) => r.id === thread.acceptedReplyId)) {
      thread.acceptedReplyId = null;
    }
    return removed;
  }

  function ensureStarterThreadsIfEmpty(): void {
    if (seedIfEmpty && store.threads.length === 0) {
      store.threads = createSeedThreads(now());
      persistToDisk();
    }
  }

  function pruneExpiredAndOverQuota(): ForumPruneSummary {
    const starterThreadIds = getStarterIds().threads;
    const cutoff = now() - FORUM_RETENTION_MS;
    let expiredThreads = 0;
    let expiredReplies = 0;
    let sizeEvictedThreads = 0;

    const kept: StoredForumThread[] = [];
    for (const thread of store.threads) {
      const isStarter = starterThreadIds.has(thread.id);
      if (!isStarter && threadLastActivity(thread) < cutoff) {
        expiredThreads += 1;
        continue;
      }
      expiredReplies += stripReplies(thread, (r) => r.createdAt < cutoff);
      kept.push(thread);
    }
    if (kept.length !== store.threads.length) {
      store.threads = kept;
    }

    let totalBytes = Buffer.byteLength(JSON.stringify(store), 'utf8');
    if (totalBytes > maxStoreBytes) {
      const evictable = store.threads
        .filter((t) => !starterThreadIds.has(t.id))
        .sort((a, b) => threadLastActivity(a) - threadLastActivity(b));
      const evictedIds = new Set<string>();
      for (const thread of evictable) {
        if (totalBytes <= maxStoreBytes) break;
        totalBytes -= Buffer.byteLength(JSON.stringify(thread), 'utf8') + 1;
        evictedIds.add(thread.id);
        sizeEvictedThreads += 1;
      }
      if (evictedIds.size > 0) {
        store.threads = store.threads.filter((t) => !evictedIds.has(t.id));
      }
    }

    const changed = expiredThreads > 0 || expiredReplies > 0 || sizeEvictedThreads > 0;
    if (changed) {
      recordClear(false);
      persistAll();
    }
    ensureStarterThreadsIfEmpty();
    return { expiredThreads, expiredReplies, sizeEvictedThreads, changed };
  }

  function clearAllUserContent(): boolean {
    const starterThreadIds = getStarterIds().threads;
    let removed = 0;
    const kept: StoredForumThread[] = [];
    for (const thread of store.threads) {
      if (!starterThreadIds.has(thread.id)) {
        removed += 1 + thread.replies.length;
        continue;
      }
      removed += stripReplies(thread, () => true);
      kept.push(thread);
    }
    store.threads = kept;
    if (removed === 0) return false;
    recordClear(true);
    persistAll();
    ensureStarterThreadsIfEmpty();
    return true;
  }

  async function checkStoragePressure(opts?: { force?: boolean }): Promise<boolean> {
    if (!storageProbe) return false;
    if (probeInFlight) return probeInFlight;
    const startedAtMs = now();
    if (!opts?.force && startedAtMs - lastProbeAtMs < storageProbeTtlMs) return false;
    lastProbeAtMs = startedAtMs;

    probeInFlight = (async () => {
      try {
        const usage = await storageProbe();
        if (!usage || !(usage.capBytes > 0) || !(usage.usedBytes >= 0)) return false;
        if (usage.usedBytes / usage.capBytes < FORUM_STORAGE_PRUNE_THRESHOLD_RATIO) return false;
        return clearAllUserContent();
      } catch {
        return false;
      } finally {
        probeInFlight = null;
      }
    })();
    return probeInFlight;
  }

  function getRetentionInfo(): ForumRetentionInfo {
    const meta = store.retention;
    return {
      maxAgeDays: FORUM_RETENTION_DAYS,
      storagePressureCleared: meta?.storagePressureCleared ?? false,
      lastClearedAt: meta?.lastClearedAt ? new Date(meta.lastClearedAt).toISOString() : null,
    };
  }

  const sweepIntervalMs = options?.retentionSweepIntervalMs ?? FORUM_RETENTION_SWEEP_INTERVAL_MS;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;
  if (sweepIntervalMs > 0) {
    sweepTimer = setInterval(() => {
      pruneExpiredAndOverQuota();
      void checkStoragePressure().catch(() => {});
    }, sweepIntervalMs);
    sweepTimer.unref?.();
  }

  function dispose(): void {
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
  }

  // Startup pass: clear anything that expired while the server was offline
  pruneExpiredAndOverQuota();

  function computeCategoryCounts(): Record<ForumCategory, number> {
    const counts: Record<ForumCategory, number> = {
      'cpp-help': 0,
      algorithms: 0,
      'study-notes': 0,
      'show-and-tell': 0,
      'bug-reports': 0,
      'khmer-cs': 0,
      general: 0,
    };
    for (const thread of store.threads) {
      counts[thread.category] += 1;
    }
    return counts;
  }

  function listThreads(
    query?: ForumListQuery,
    viewer?: ForumActor | null
  ): {
    threads: ForumThreadSummary[];
    total: number;
    categoryCounts: Record<ForumCategory, number>;
  } {
    const categoryFilter =
      query?.category && query.category !== 'all' && isValidForumCategory(query.category)
        ? query.category
        : null;
    const sortMode: ForumSort =
      query?.sort && isValidForumSort(query.sort) ? query.sort : 'recent';
    const rawSearch = typeof query?.search === 'string' ? query.search.trim().toLowerCase() : '';
    const limit =
      typeof query?.limit === 'number' && Number.isFinite(query.limit)
        ? Math.max(1, Math.min(100, Math.floor(query.limit)))
        : 50;
    const offset =
      typeof query?.offset === 'number' && Number.isFinite(query.offset)
        ? Math.max(0, Math.floor(query.offset))
        : 0;

    let filtered = store.threads.slice();

    if (categoryFilter) {
      filtered = filtered.filter((t) => t.category === categoryFilter);
    }

    if (sortMode === 'unsolved') {
      filtered = filtered.filter((t) => t.acceptedReplyId === null);
    } else if (sortMode === 'with_code') {
      filtered = filtered.filter(
        (t) => t.snippet !== null || t.replies.some((r) => r.snippet !== null)
      );
    }

    if (rawSearch) {
      filtered = filtered.filter((t) => {
        if (t.title.toLowerCase().includes(rawSearch)) return true;
        if (t.body.toLowerCase().includes(rawSearch)) return true;
        if (t.authorName.toLowerCase().includes(rawSearch)) return true;
        if (t.tags.some((tag) => tag.toLowerCase().includes(rawSearch))) return true;
        if (t.snippet?.fileName.toLowerCase().includes(rawSearch)) return true;
        if (t.snippet?.language.toLowerCase().includes(rawSearch)) return true;
        return t.replies.some((r) => r.body.toLowerCase().includes(rawSearch));
      });
    }

    filtered.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sortMode === 'top') {
        const voteDiff = b.upvoterIds.length - a.upvoterIds.length;
        if (voteDiff !== 0) return voteDiff;
      }
      return b.updatedAt - a.updatedAt;
    });

    const total = filtered.length;
    const viewerAuthorId = viewer?.authorId ?? null;
    const page = filtered.slice(offset, offset + limit).map((t) => toPublicThreadSummary(t, viewerAuthorId));

    return {
      threads: page,
      total,
      categoryCounts: computeCategoryCounts(),
    };
  }

  function getThread(threadId: string, viewer?: ForumActor | null): ForumThreadDetail | null {
    if (!isValidForumId(threadId)) return null;
    const found = store.threads.find((t) => t.id === threadId.trim());
    if (!found) return null;
    return toPublicThreadDetail(found, viewer?.authorId ?? null);
  }

  function createThread(input: unknown, actor: ForumActor): ForumServiceResult<ForumThreadDetail> {
    pruneExpiredAndOverQuota();
    const validated = validateCreateThreadInput(input);
    if (!validated.ok) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', error: validated.error };
    }

    if (store.threads.length >= FORUM_MAX_THREADS) {
      // Evict oldest non-pinned thread to stay bounded
      const nonPinnedIdx = [...store.threads]
        .reverse()
        .findIndex((t) => !t.pinned);
      if (nonPinnedIdx !== -1) {
        const actualIdx = store.threads.length - 1 - nonPinnedIdx;
        store.threads.splice(actualIdx, 1);
      } else {
        return {
          ok: false,
          status: 409,
          code: 'FORUM_CAPACITY_REACHED',
          error: 'Forum thread capacity reached.',
        };
      }
    }

    const ts = now();
    const id = `thr_${ts.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const displayName = validated.data.authorName || actor.displayName || 'Studio Member';

    const created: StoredForumThread = {
      id,
      title: validated.data.title,
      category: validated.data.category,
      tags: validated.data.tags ?? [],
      authorId: actor.authorId,
      authorName: displayName,
      authorIsOwner: actor.isOwner,
      body: validated.data.body,
      snippet: validated.data.snippet ?? null,
      upvoterIds: [actor.authorId],
      acceptedReplyId: null,
      pinned: false,
      createdAt: ts,
      updatedAt: ts,
      replies: [],
    };

    store.threads.unshift(created);
    persistAll();

    return { ok: true, data: toPublicThreadDetail(created, actor.authorId) };
  }

  function createReply(
    threadId: string,
    input: unknown,
    actor: ForumActor
  ): ForumServiceResult<{ reply: ForumReply; thread: ForumThreadDetail }> {
    pruneExpiredAndOverQuota();
    if (!isValidForumId(threadId)) {
      return { ok: false, status: 400, code: 'INVALID_THREAD_ID', error: 'Invalid thread identifier.' };
    }
    const thread = store.threads.find((t) => t.id === threadId.trim());
    if (!thread) {
      return { ok: false, status: 404, code: 'THREAD_NOT_FOUND', error: 'Thread not found.' };
    }
    if (thread.replies.length >= FORUM_MAX_REPLIES_PER_THREAD) {
      return {
        ok: false,
        status: 409,
        code: 'REPLY_LIMIT_REACHED',
        error: `This thread has reached the maximum of ${FORUM_MAX_REPLIES_PER_THREAD} replies.`,
      };
    }

    const validated = validateCreateReplyInput(input);
    if (!validated.ok) {
      return { ok: false, status: 400, code: 'VALIDATION_ERROR', error: validated.error };
    }

    const ts = now();
    const replyId = `rep_${ts.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const displayName = validated.data.authorName || actor.displayName || 'Studio Member';

    const reply: StoredForumReply = {
      id: replyId,
      threadId: thread.id,
      authorId: actor.authorId,
      authorName: displayName,
      authorIsOwner: actor.isOwner,
      body: validated.data.body,
      snippet: validated.data.snippet ?? null,
      upvoterIds: [],
      isAccepted: false,
      createdAt: ts,
    };

    thread.replies.push(reply);
    thread.updatedAt = ts;
    persistAll();

    return {
      ok: true,
      data: {
        reply: toPublicReply(reply, actor.authorId),
        thread: toPublicThreadDetail(thread, actor.authorId),
      },
    };
  }

  function toggleThreadUpvote(
    threadId: string,
    actor: ForumActor
  ): ForumServiceResult<ForumUpvoteResponse> {
    if (!isValidForumId(threadId)) {
      return { ok: false, status: 400, code: 'INVALID_THREAD_ID', error: 'Invalid thread identifier.' };
    }
    const thread = store.threads.find((t) => t.id === threadId.trim());
    if (!thread) {
      return { ok: false, status: 404, code: 'THREAD_NOT_FOUND', error: 'Thread not found.' };
    }

    const idx = thread.upvoterIds.indexOf(actor.authorId);
    let viewerHasUpvoted: boolean;
    if (idx === -1) {
      thread.upvoterIds.push(actor.authorId);
      viewerHasUpvoted = true;
    } else {
      thread.upvoterIds.splice(idx, 1);
      viewerHasUpvoted = false;
    }
    persistAll();

    return {
      ok: true,
      data: {
        threadId: thread.id,
        upvoteCount: thread.upvoterIds.length,
        viewerHasUpvoted,
      },
    };
  }

  function toggleReplyUpvote(
    threadId: string,
    replyId: string,
    actor: ForumActor
  ): ForumServiceResult<ForumUpvoteResponse> {
    if (!isValidForumId(threadId) || !isValidForumId(replyId)) {
      return { ok: false, status: 400, code: 'INVALID_ID', error: 'Invalid thread or reply identifier.' };
    }
    const thread = store.threads.find((t) => t.id === threadId.trim());
    if (!thread) {
      return { ok: false, status: 404, code: 'THREAD_NOT_FOUND', error: 'Thread not found.' };
    }
    const reply = thread.replies.find((r) => r.id === replyId.trim());
    if (!reply) {
      return { ok: false, status: 404, code: 'REPLY_NOT_FOUND', error: 'Reply not found.' };
    }

    const idx = reply.upvoterIds.indexOf(actor.authorId);
    let viewerHasUpvoted: boolean;
    if (idx === -1) {
      reply.upvoterIds.push(actor.authorId);
      viewerHasUpvoted = true;
    } else {
      reply.upvoterIds.splice(idx, 1);
      viewerHasUpvoted = false;
    }
    persistAll();

    return {
      ok: true,
      data: {
        threadId: thread.id,
        replyId: reply.id,
        upvoteCount: reply.upvoterIds.length,
        viewerHasUpvoted,
      },
    };
  }

  function setAcceptedReply(
    threadId: string,
    replyId: string | null,
    actor: ForumActor
  ): ForumServiceResult<ForumThreadDetail> {
    if (!isValidForumId(threadId)) {
      return { ok: false, status: 400, code: 'INVALID_THREAD_ID', error: 'Invalid thread identifier.' };
    }
    const thread = store.threads.find((t) => t.id === threadId.trim());
    if (!thread) {
      return { ok: false, status: 404, code: 'THREAD_NOT_FOUND', error: 'Thread not found.' };
    }
    if (thread.authorId !== actor.authorId && !actor.isOwner) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        error: 'Only the thread author or forum owner can mark an accepted answer.',
      };
    }

    if (replyId === null || replyId === '') {
      thread.acceptedReplyId = null;
      for (const r of thread.replies) {
        r.isAccepted = false;
      }
      thread.updatedAt = now();
      persistAll();
      return { ok: true, data: toPublicThreadDetail(thread, actor.authorId) };
    }

    if (!isValidForumId(replyId)) {
      return { ok: false, status: 400, code: 'INVALID_REPLY_ID', error: 'Invalid reply identifier.' };
    }
    const targetReply = thread.replies.find((r) => r.id === replyId.trim());
    if (!targetReply) {
      return { ok: false, status: 404, code: 'REPLY_NOT_FOUND', error: 'Reply not found in this thread.' };
    }

    // Toggle off if already accepted, otherwise mark as the sole accepted reply
    const nextAcceptedId = thread.acceptedReplyId === targetReply.id ? null : targetReply.id;
    thread.acceptedReplyId = nextAcceptedId;
    for (const r of thread.replies) {
      r.isAccepted = nextAcceptedId !== null && r.id === nextAcceptedId;
    }
    thread.updatedAt = now();
    persistAll();

    return { ok: true, data: toPublicThreadDetail(thread, actor.authorId) };
  }

  function deleteThread(
    threadId: string,
    actor: ForumActor
  ): ForumServiceResult<{ deleted: true; threadId: string }> {
    if (!isValidForumId(threadId)) {
      return { ok: false, status: 400, code: 'INVALID_THREAD_ID', error: 'Invalid thread identifier.' };
    }
    const idx = store.threads.findIndex((t) => t.id === threadId.trim());
    if (idx === -1) {
      return { ok: false, status: 404, code: 'THREAD_NOT_FOUND', error: 'Thread not found.' };
    }
    const thread = store.threads[idx];
    if (thread.authorId !== actor.authorId && !actor.isOwner) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        error: 'Only the thread author or forum owner can delete this thread.',
      };
    }

    store.threads.splice(idx, 1);
    persistAll();
    return { ok: true, data: { deleted: true, threadId: thread.id } };
  }

  function deleteReply(
    threadId: string,
    replyId: string,
    actor: ForumActor
  ): ForumServiceResult<{ deleted: true; thread: ForumThreadDetail }> {
    if (!isValidForumId(threadId) || !isValidForumId(replyId)) {
      return { ok: false, status: 400, code: 'INVALID_ID', error: 'Invalid thread or reply identifier.' };
    }
    const thread = store.threads.find((t) => t.id === threadId.trim());
    if (!thread) {
      return { ok: false, status: 404, code: 'THREAD_NOT_FOUND', error: 'Thread not found.' };
    }
    const replyIdx = thread.replies.findIndex((r) => r.id === replyId.trim());
    if (replyIdx === -1) {
      return { ok: false, status: 404, code: 'REPLY_NOT_FOUND', error: 'Reply not found.' };
    }
    const reply = thread.replies[replyIdx];
    if (reply.authorId !== actor.authorId && !actor.isOwner) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        error: 'Only the reply author or forum owner can delete this reply.',
      };
    }

    thread.replies.splice(replyIdx, 1);
    if (thread.acceptedReplyId === reply.id) {
      thread.acceptedReplyId = null;
    }
    thread.updatedAt = now();
    persistAll();

    return { ok: true, data: { deleted: true, thread: toPublicThreadDetail(thread, actor.authorId) } };
  }

  async function hydrateFromCloud(): Promise<{ ok: boolean; hydrated: number }> {
    if (!cloudAdapter) {
      return { ok: false, hydrated: 0 };
    }
    const remote = await cloudAdapter.readStore();
    if (!remote) {
      return { ok: false, hydrated: 0 };
    }
    if (remote.threads.length > 0 && (!loadedFromDisk || remote.updatedAt >= store.updatedAt)) {
      store = remote;
      const purgedStarters = purgeStarterThreadsIfDisabled();
      if (purgedStarters) {
        persistAll();
      } else {
        persistToDisk();
      }
      pruneExpiredAndOverQuota();
      return { ok: true, hydrated: store.threads.length };
    }
    return { ok: true, hydrated: 0 };
  }

  function getStoreSnapshot(): ForumStoreDocument {
    return structuredClone(store);
  }

  return {
    listThreads,
    getThread,
    createThread,
    createReply,
    toggleThreadUpvote,
    toggleReplyUpvote,
    setAcceptedReply,
    deleteThread,
    deleteReply,
    hydrateFromCloud,
    getStoreSnapshot,
    pruneExpiredAndOverQuota,
    checkStoragePressure,
    getRetentionInfo,
    dispose,
  };
}

// =============================================================================
// Express Router Factory (`app.use('/api/forum', forumRouter.router)`)
// =============================================================================

interface RateBucket {
  count: number;
  resetAt: number;
}

function createForumRateLimiter(maxRequests: number, windowMs = 60_000): {
  handler: express.RequestHandler;
  dispose: () => void;
} {
  const buckets = new Map<string, RateBucket>();
  const cleanupTimer = setInterval(() => {
    const nowMs = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= nowMs) buckets.delete(key);
    }
  }, 60_000);
  cleanupTimer.unref();

  const handler: express.RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const nowMs = Date.now();
    const existing = buckets.get(clientIp);
    if (!existing || existing.resetAt <= nowMs) {
      if (existing) {
        buckets.delete(clientIp);
      } else if (buckets.size >= MAX_RATE_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      buckets.set(clientIp, { count: 1, resetAt: nowMs + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Forum rate limit exceeded. Please wait before posting again.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };

  return {
    handler,
    dispose: () => {
      clearInterval(cleanupTimer);
      buckets.clear();
    },
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  return token.length > 0 && token.length <= 8192 ? token : null;
}

function paramStr(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export interface CreateForumRouterOptions {
  publicCloudMode: boolean;
  ownerConfig: AnnouncementOwnerConfig;
  firebaseTokenVerifier: FirebaseTokenVerifier;
  service?: ForumService;
  dataFilePath?: string;
  enableCloudPersistence?: boolean;
  /** Overrides the default B2/R2 bucket-usage probe (primarily for tests). */
  storageUsageProbe?: ForumStorageUsageProbe | null;
  writeLimitPerMinute?: number;
  voteLimitPerMinute?: number;
}

export interface ForumRouterBundle {
  router: Router;
  service: ForumService;
  dispose: () => void;
}

/**
 * Default B2/R2 bucket-usage probe reuses `createR2StorageService().getBucketUsage()`
 * (5-minute cached ListObjectsV2 total vs. the 9.5 GiB free-tier safety cap).
 */
function resolveStorageUsageProbe(
  options: CreateForumRouterOptions,
  hasCloudAdapter: boolean
): ForumStorageUsageProbe | null {
  if (options.storageUsageProbe !== undefined) return options.storageUsageProbe;
  if (!hasCloudAdapter) return null;
  const config = loadR2StorageConfig();
  if (!config) return null;
  const r2 = createR2StorageService(config);
  return () => r2.getBucketUsage();
}

export function createForumRouter(options: CreateForumRouterOptions): ForumRouterBundle {
  const cloudAdapter =
    options.enableCloudPersistence !== false && !process.env.VITEST
      ? createS3ForumCloudAdapter()
      : null;

  const defaultDiskPath =
    options.dataFilePath !== undefined
      ? options.dataFilePath
      : process.env.FORUM_DATA_FILE?.trim() ||
        (!process.env.VITEST ? path.join(process.cwd(), 'logs', 'forum-data.json') : undefined);

  const service =
    options.service ??
    createForumService({
      dataFilePath: defaultDiskPath,
      cloudAdapter,
      storageUsageProbe: resolveStorageUsageProbe(options, cloudAdapter !== null),
    });

  if (cloudAdapter && !process.env.VITEST) {
    void service
      .hydrateFromCloud()
      .catch(() => {})
      .finally(() => {
        service.pruneExpiredAndOverQuota();
        void service.checkStoragePressure().catch(() => {});
      });
  } else {
    void service.checkStoragePressure().catch(() => {});
  }

  const writeLimiter = createForumRateLimiter(options.writeLimitPerMinute ?? 12, 60_000);
  const voteLimiter = createForumRateLimiter(options.voteLimitPerMinute ?? 60, 60_000);
  const router = express.Router();

  async function resolveOptionalActor(
    req: Request
  ): Promise<{ actor: ForumActor | null; authError?: { status: number; code: string; error: string } }> {
    const token = extractBearerToken(req);
    const requestedDisplayName = sanitizeForumDisplayName(
      req.header('x-forum-display-name') ??
        (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).authorName : undefined)
    );

    if (token) {
      const verified = await options.firebaseTokenVerifier.verify(
        token,
        options.ownerConfig.firebaseProjectId,
        { requireGoogleProvider: false, requireVerifiedEmail: true }
      );
      if (!verified.ok) {
        if (verified.reason === 'email_not_verified') {
          return {
            actor: null,
            authError: {
              status: 403,
              code: 'EMAIL_NOT_VERIFIED',
              error: 'Verify your email address before posting in the forum.',
            },
          };
        }
        return {
          actor: null,
          authError: {
            status: 401,
            code: 'INVALID_TOKEN',
            error: 'Invalid or expired authentication token.',
          },
        };
      }

      return {
        actor: {
          authorId: deriveForumAuthorId(verified.uid),
          displayName: requestedDisplayName || deriveForumDisplayNameFromEmail(verified.email),
          isOwner: isConfiguredOwner(verified, options.ownerConfig),
        },
      };
    }

    if (!options.publicCloudMode) {
      return {
        actor: {
          authorId: 'local_dev',
          displayName: requestedDisplayName || 'Local Developer',
          isOwner: true,
        },
      };
    }

    return {
      actor: null,
      authError: {
        status: 401,
        code: 'AUTH_REQUIRED',
        error: 'Sign in with a verified account to participate in the forum.',
      },
    };
  }

  function toViewerInfo(actor: ForumActor | null): ForumViewerInfo {
    return {
      authenticated: actor !== null,
      canPost: actor !== null,
      authorId: actor?.authorId ?? null,
      displayName: actor?.displayName ?? null,
      isOwner: actor?.isOwner ?? false,
      publicCloudMode: options.publicCloudMode,
    };
  }

  function checkWritePayloadCap(req: Request, res: Response, next: NextFunction): void {
    const contentLength = Number.parseInt(req.header('content-length') ?? '0', 10);
    if (Number.isFinite(contentLength) && contentLength > FORUM_MAX_WRITE_PAYLOAD_BYTES) {
      res.status(413).json({
        error: `Forum payload exceeds maximum allowed size (${Math.floor(FORUM_MAX_WRITE_PAYLOAD_BYTES / 1024)} KB).`,
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (req.body !== undefined) {
      try {
        const bytes = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
        if (bytes > FORUM_MAX_WRITE_PAYLOAD_BYTES) {
          res.status(413).json({
            error: `Forum payload exceeds maximum allowed size (${Math.floor(FORUM_MAX_WRITE_PAYLOAD_BYTES / 1024)} KB).`,
            code: 'PAYLOAD_TOO_LARGE',
          });
          return;
        }
      } catch {
        res.status(400).json({ error: 'Invalid JSON request payload.', code: 'INVALID_PAYLOAD' });
        return;
      }
    }
    next();
  }

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Retention enforcement before reads/writes: cheap sync expiry sweep (throttled) plus a
  // TTL-cached, non-blocking B2/R2 storage-pressure probe.
  let lastRetentionSweepMs = 0;
  router.use((_req, _res, next) => {
    const nowMs = Date.now();
    if (nowMs - lastRetentionSweepMs >= 30_000) {
      lastRetentionSweepMs = nowMs;
      try {
        service.pruneExpiredAndOverQuota();
      } catch {
        // Retention must never break forum reads
      }
    }
    void service.checkStoragePressure().catch(() => {});
    next();
  });

  router.get('/me', async (req, res) => {
    const { actor } = await resolveOptionalActor(req);
    res.json({ viewer: toViewerInfo(actor), categories: FORUM_CATEGORIES });
  });

  router.get('/threads', async (req, res) => {
    const { actor } = await resolveOptionalActor(req);
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const sort = typeof req.query.sort === 'string' ? req.query.sort : undefined;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const offset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : undefined;

    const result = service.listThreads({ category, search, sort, limit, offset }, actor);
    const payload: ForumListResponse = {
      threads: result.threads,
      total: result.total,
      categoryCounts: result.categoryCounts,
      viewer: toViewerInfo(actor),
      retention: service.getRetentionInfo(),
    };
    res.json(payload);
  });

  router.get('/threads/:threadId', async (req, res) => {
    const { actor } = await resolveOptionalActor(req);
    const thread = service.getThread(paramStr(req.params.threadId), actor);
    if (!thread) {
      res.status(404).json({ error: 'Thread not found.', code: 'THREAD_NOT_FOUND' });
      return;
    }
    res.json({ thread, viewer: toViewerInfo(actor) });
  });

  router.post('/threads', writeLimiter.handler, checkWritePayloadCap, async (req, res) => {
    const { actor, authError } = await resolveOptionalActor(req);
    if (!actor) {
      res.status(authError?.status ?? 401).json({
        error: authError?.error ?? 'Authentication required.',
        code: authError?.code ?? 'AUTH_REQUIRED',
      });
      return;
    }
    const result = service.createThread(req.body, actor);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.status(201).json({ thread: result.data, viewer: toViewerInfo(actor) });
  });

  router.post(
    '/threads/:threadId/replies',
    writeLimiter.handler,
    checkWritePayloadCap,
    async (req, res) => {
      const { actor, authError } = await resolveOptionalActor(req);
      if (!actor) {
        res.status(authError?.status ?? 401).json({
          error: authError?.error ?? 'Authentication required.',
          code: authError?.code ?? 'AUTH_REQUIRED',
        });
        return;
      }
      const result = service.createReply(paramStr(req.params.threadId), req.body, actor);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(201).json({
        reply: result.data.reply,
        thread: result.data.thread,
        viewer: toViewerInfo(actor),
      });
    }
  );

  router.post('/threads/:threadId/upvote', voteLimiter.handler, async (req, res) => {
    const { actor, authError } = await resolveOptionalActor(req);
    if (!actor) {
      res.status(authError?.status ?? 401).json({
        error: authError?.error ?? 'Authentication required.',
        code: authError?.code ?? 'AUTH_REQUIRED',
      });
      return;
    }
    const result = service.toggleThreadUpvote(paramStr(req.params.threadId), actor);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json(result.data);
  });

  router.post('/threads/:threadId/replies/:replyId/upvote', voteLimiter.handler, async (req, res) => {
    const { actor, authError } = await resolveOptionalActor(req);
    if (!actor) {
      res.status(authError?.status ?? 401).json({
        error: authError?.error ?? 'Authentication required.',
        code: authError?.code ?? 'AUTH_REQUIRED',
      });
      return;
    }
    const result = service.toggleReplyUpvote(
      paramStr(req.params.threadId),
      paramStr(req.params.replyId),
      actor
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json(result.data);
  });

  router.post('/threads/:threadId/accept', writeLimiter.handler, async (req, res) => {
    const { actor, authError } = await resolveOptionalActor(req);
    if (!actor) {
      res.status(authError?.status ?? 401).json({
        error: authError?.error ?? 'Authentication required.',
        code: authError?.code ?? 'AUTH_REQUIRED',
      });
      return;
    }
    const rawReplyId =
      req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>).replyId : null;
    const replyId = rawReplyId === null || rawReplyId === undefined ? null : String(rawReplyId);
    const result = service.setAcceptedReply(paramStr(req.params.threadId), replyId, actor);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ thread: result.data, viewer: toViewerInfo(actor) });
  });

  router.delete('/threads/:threadId', writeLimiter.handler, async (req, res) => {
    const { actor, authError } = await resolveOptionalActor(req);
    if (!actor) {
      res.status(authError?.status ?? 401).json({
        error: authError?.error ?? 'Authentication required.',
        code: authError?.code ?? 'AUTH_REQUIRED',
      });
      return;
    }
    const result = service.deleteThread(paramStr(req.params.threadId), actor);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json(result.data);
  });

  router.delete('/threads/:threadId/replies/:replyId', writeLimiter.handler, async (req, res) => {
    const { actor, authError } = await resolveOptionalActor(req);
    if (!actor) {
      res.status(authError?.status ?? 401).json({
        error: authError?.error ?? 'Authentication required.',
        code: authError?.code ?? 'AUTH_REQUIRED',
      });
      return;
    }
    const result = service.deleteReply(
      paramStr(req.params.threadId),
      paramStr(req.params.replyId),
      actor
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json(result.data);
  });

  return {
    router,
    service,
    dispose: () => {
      writeLimiter.dispose();
      voteLimiter.dispose();
      service.dispose();
    },
  };
}
