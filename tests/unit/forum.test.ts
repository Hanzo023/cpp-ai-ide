import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildForumExcerpt,
  containsUnsafeHtmlOrXss,
  FORUM_BODY_MAX_LENGTH,
  FORUM_RETENTION_DAYS,
  FORUM_RETENTION_MS,
  FORUM_SNIPPET_MAX_CODE_LENGTH,
  FORUM_TITLE_MAX_LENGTH,
  validateCreateReplyInput,
  validateCreateThreadInput,
  validateForumSnippet,
} from '@shared/forum';
import type { FirebaseTokenVerifier } from '../../server/announcements/announcementService';
import {
  createForumRouter,
  createForumService,
  deriveForumAuthorId,
  deriveForumDisplayNameFromEmail,
  type ForumActor,
  type ForumCloudAdapter,
  type ForumStoreDocument,
} from '../../server/forum/forumService';

const ALICE: ForumActor = { authorId: 'u_alice_1111', displayName: 'Alice', isOwner: false };
const BOB: ForumActor = { authorId: 'u_bob_2222', displayName: 'Bob', isOwner: false };
const OWNER: ForumActor = { authorId: 'u_owner_9999', displayName: 'Studio Owner', isOwner: true };

const tempDirs: string[] = [];

function createTempForumFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp-studio-forum-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'forum-data.json');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
  }
});

describe('shared/forum validation & XSS sanitization', () => {
  it('allows legitimate C++ angle brackets and templates in titles and prose', () => {
    const cppTitle = 'Why does std::vector<int> fail with #include <iostream>?';
    const cppBody = [
      'When I write `template<typename T>` and `#include <algorithm>`,',
      'comparing `a < b && c > d` works fine.',
      '```cpp',
      '#include <iostream>',
      'int main() { std::cout << "hi"; }',
      '```',
    ].join('\n');

    expect(containsUnsafeHtmlOrXss(cppTitle, { allowFencedCode: false })).toBe(false);
    expect(containsUnsafeHtmlOrXss(cppBody, { allowFencedCode: true })).toBe(false);

    const validated = validateCreateThreadInput({
      title: cppTitle,
      body: cppBody,
      category: 'cpp-help',
      tags: ['STL', 'C++20', 'stl'],
    });
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.data.tags).toEqual(['stl', 'c++20']);
    }
  });

  it('rejects raw HTML tags, event handlers, and javascript: URIs in titles, bodies, and replies', () => {
    const xssPayloads = [
      '<script>alert(1)</script> help please',
      'Look at this <img src=x onerror=alert(1)> image',
      'Try <iframe src="https://evil.test"></iframe> here',
      'Click [here](javascript:alert(1)) for fix',
      'Payload with <svg onload=alert(1)> vector',
      'Link data:text/html,<script>alert(1)</script>',
    ];

    for (const payload of xssPayloads) {
      const threadRes = validateCreateThreadInput({
        title: 'Valid title for test',
        body: payload,
        category: 'general',
      });
      expect(threadRes.ok).toBe(false);

      const replyRes = validateCreateReplyInput({ body: payload });
      expect(replyRes.ok).toBe(false);
    }

    const titleXss = validateCreateThreadInput({
      title: '<script>alert(1)</script>',
      body: 'This body is long enough and safe.',
      category: 'general',
    });
    expect(titleXss.ok).toBe(false);
  });

  it('enforces title, body, and snippet size bounds and rejects sensitive or traversal filenames', () => {
    expect(
      validateCreateThreadInput({
        title: 'Hi',
        body: 'Long enough body text here.',
        category: 'cpp-help',
      }).ok
    ).toBe(false);

    expect(
      validateCreateThreadInput({
        title: 'a'.repeat(FORUM_TITLE_MAX_LENGTH + 1),
        body: 'Long enough body text here.',
        category: 'cpp-help',
      }).ok
    ).toBe(false);

    expect(
      validateCreateThreadInput({
        title: 'Valid title',
        body: 'x'.repeat(FORUM_BODY_MAX_LENGTH + 1),
        category: 'cpp-help',
      }).ok
    ).toBe(false);

    expect(
      validateForumSnippet({
        fileName: '../secrets.cpp',
        language: 'cpp',
        code: 'int main() {}',
      }).ok
    ).toBe(false);

    expect(
      validateForumSnippet({
        fileName: '.env.local',
        language: 'bash',
        code: 'SECRET=123',
      }).ok
    ).toBe(false);

    expect(
      validateForumSnippet({
        fileName: 'huge.cpp',
        language: 'cpp',
        code: 'a'.repeat(FORUM_SNIPPET_MAX_CODE_LENGTH + 1),
      }).ok
    ).toBe(false);

    const okSnippet = validateForumSnippet({
      fileName: 'main.cpp',
      language: 'cpp',
      code: '#include <iostream>\r\nint main() { return 0; }',
    });
    expect(okSnippet.ok).toBe(true);
    if (okSnippet.ok) {
      expect(okSnippet.data?.code).toBe('#include <iostream>\nint main() { return 0; }');
    }
  });

  it('builds clean plain-text excerpts from markdown', () => {
    const excerpt = buildForumExcerpt('**Hello** `std::vector`\n```cpp\nint x = 1;\n```\nMore details here.');
    expect(excerpt).toContain('Hello std::vector');
    expect(excerpt).toContain('[code snippet]');
    expect(excerpt).not.toContain('```');
  });
});

describe('server/forum/forumService core operations', () => {
  it('seeds helpful starter threads when empty and supports filtering, searching, and sorting', () => {
    const svc = createForumService({ seedIfEmpty: true });
    const all = svc.listThreads({}, ALICE);
    expect(all.total).toBeGreaterThanOrEqual(3);
    expect(all.threads[0].pinned).toBe(true);
    expect(all.categoryCounts['khmer-cs']).toBeGreaterThanOrEqual(1);

    const khmerOnly = svc.listThreads({ category: 'khmer-cs' });
    expect(khmerOnly.threads.every((t) => t.category === 'khmer-cs')).toBe(true);

    const unsolved = svc.listThreads({ sort: 'unsolved' });
    expect(unsolved.threads.every((t) => !t.solved)).toBe(true);

    const withCode = svc.listThreads({ sort: 'with_code' });
    expect(withCode.threads.every((t) => t.hasSnippet)).toBe(true);

    const searched = svc.listThreads({ search: 'getline' });
    expect(searched.threads.length).toBe(1);
    expect(searched.threads[0].title.toLowerCase()).toContain('getline');
  });

  it('handles full CRUD, upvote idempotency, and accepted-answer authorization', () => {
    let clock = 1_700_000_000_000;
    const svc = createForumService({ seedIfEmpty: false, now: () => (clock += 1000) });

    // Create thread by Alice (auto-upvoted by author)
    const created = svc.createThread(
      {
        title: 'Pointer lifetime with std::string_view',
        body: 'Does returning a `std::string_view` to a local `std::string` cause UB?',
        category: 'cpp-help',
        tags: ['ub', 'string-view'],
        snippet: {
          fileName: 'sv.cpp',
          language: 'cpp',
          code: '#include <string_view>\nstd::string_view bad() { std::string s = "hi"; return s; }',
        },
      },
      ALICE
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const threadId = created.data.id;
    expect(created.data.upvoteCount).toBe(1);
    expect(created.data.viewerHasUpvoted).toBe(true);

    // Bob toggles upvote on -> 2, off -> 1, on -> 2 (idempotent per user)
    const up1 = svc.toggleThreadUpvote(threadId, BOB);
    expect(up1.ok && up1.data.upvoteCount === 2 && up1.data.viewerHasUpvoted).toBe(true);
    const up2 = svc.toggleThreadUpvote(threadId, BOB);
    expect(up2.ok && up2.data.upvoteCount === 1 && !up2.data.viewerHasUpvoted).toBe(true);
    const up3 = svc.toggleThreadUpvote(threadId, BOB);
    expect(up3.ok && up3.data.upvoteCount === 2 && up3.data.viewerHasUpvoted).toBe(true);

    // Bob posts a reply
    const replyRes = svc.createReply(
      threadId,
      { body: 'Yes — `s` is destroyed on return so the `string_view` dangles. Return `std::string` instead.' },
      BOB
    );
    expect(replyRes.ok).toBe(true);
    if (!replyRes.ok) return;
    const replyId = replyRes.data.reply.id;

    // Reply upvote toggle
    const repUp1 = svc.toggleReplyUpvote(threadId, replyId, ALICE);
    expect(repUp1.ok && repUp1.data.upvoteCount === 1 && repUp1.data.viewerHasUpvoted).toBe(true);
    const repUp2 = svc.toggleReplyUpvote(threadId, replyId, ALICE);
    expect(repUp2.ok && repUp2.data.upvoteCount === 0 && !repUp2.data.viewerHasUpvoted).toBe(true);

    // Bob CANNOT mark his own reply accepted on Alice's thread
    const bobAccept = svc.setAcceptedReply(threadId, replyId, BOB);
    expect(bobAccept.ok).toBe(false);
    if (!bobAccept.ok) expect(bobAccept.status).toBe(403);

    // Alice (thread author) CAN mark accepted
    const aliceAccept = svc.setAcceptedReply(threadId, replyId, ALICE);
    expect(aliceAccept.ok).toBe(true);
    if (aliceAccept.ok) {
      expect(aliceAccept.data.solved).toBe(true);
      expect(aliceAccept.data.acceptedReplyId).toBe(replyId);
      expect(aliceAccept.data.replies[0].isAccepted).toBe(true);
    }

    // Owner CAN toggle accepted off
    const ownerUnaccept = svc.setAcceptedReply(threadId, replyId, OWNER);
    expect(ownerUnaccept.ok && !ownerUnaccept.data.solved).toBe(true);

    // Re-accept and then delete reply -> solved resets to false
    expect(svc.setAcceptedReply(threadId, replyId, ALICE).ok).toBe(true);

    // Alice CANNOT delete Bob's reply
    const aliceDelBobReply = svc.deleteReply(threadId, replyId, ALICE);
    expect(aliceDelBobReply.ok).toBe(false);
    if (!aliceDelBobReply.ok) expect(aliceDelBobReply.status).toBe(403);

    // Bob CAN delete his own reply -> clears accepted state
    const bobDelReply = svc.deleteReply(threadId, replyId, BOB);
    expect(bobDelReply.ok).toBe(true);
    if (bobDelReply.ok) {
      expect(bobDelReply.data.thread.solved).toBe(false);
      expect(bobDelReply.data.thread.replies).toHaveLength(0);
    }

    // Bob CANNOT delete Alice's thread
    const bobDelThread = svc.deleteThread(threadId, BOB);
    expect(bobDelThread.ok).toBe(false);
    if (!bobDelThread.ok) expect(bobDelThread.status).toBe(403);

    // Owner CAN moderate/delete Alice's thread
    const ownerDelThread = svc.deleteThread(threadId, OWNER);
    expect(ownerDelThread.ok).toBe(true);
    expect(svc.getThread(threadId)).toBeNull();
  });

  it('persists to local JSON disk and hydrates cleanly across restarts and cloud storage', async () => {
    const filePath = createTempForumFile();
    const remoteBox: { doc: ForumStoreDocument | null } = { doc: null };
    const cloudAdapter: ForumCloudAdapter = {
      readStore: vi.fn(async () => remoteBox.doc),
      writeStore: vi.fn(async (doc) => {
        remoteBox.doc = doc;
        return true;
      }),
    };

    const svc1 = createForumService({
      dataFilePath: filePath,
      seedIfEmpty: false,
      cloudAdapter,
    });
    const created = svc1.createThread(
      {
        title: 'Persisted thread across restart',
        body: 'Verifying atomic JSON disk write and cloud sync.',
        category: 'general',
      },
      ALICE
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Wait a tick for async cloud write queue
    await new Promise((r) => setTimeout(r, 20));
    expect(fs.existsSync(filePath)).toBe(true);
    expect(remoteBox.doc?.threads).toHaveLength(1);

    // Reload from local disk
    const svc2 = createForumService({ dataFilePath: filePath, seedIfEmpty: false });
    const restored = svc2.getThread(created.data.id, ALICE);
    expect(restored?.title).toBe('Persisted thread across restart');
    expect(restored?.viewerHasUpvoted).toBe(true);

    // Hydrate fresh in-memory instance from cloud adapter
    const svc3 = createForumService({ seedIfEmpty: false, cloudAdapter });
    const hydrated = await svc3.hydrateFromCloud();
    expect(hydrated.ok).toBe(true);
    expect(hydrated.hydrated).toBe(1);
    expect(svc3.getThread(created.data.id)?.title).toBe('Persisted thread across restart');
  });

  it('never leaks raw email or Firebase UID via derived author helpers', () => {
    const uid = 'firebase-secret-uid-12345';
    const email = 'sophal.dev@gmail.com';
    const authorId = deriveForumAuthorId(uid);
    const displayName = deriveForumDisplayNameFromEmail(email);

    expect(authorId).toMatch(/^u_[a-f0-9]{16}$/);
    expect(authorId).not.toContain(uid);
    expect(displayName).toBe('Sophal Dev');
    expect(displayName).not.toContain('@');
  });
});

describe('createForumRouter HTTP endpoints, auth, rate-limit & payload caps', () => {
  async function startTestServer(options: {
    publicCloudMode: boolean;
    writeLimitPerMinute?: number;
  }) {
    const mockVerifier: FirebaseTokenVerifier = {
      verify: vi.fn(async (token: string) => {
        if (token === 'valid-alice-token') {
          return { ok: true as const, uid: 'uid-alice', email: 'alice@example.test' };
        }
        if (token === 'valid-owner-token') {
          return { ok: true as const, uid: 'uid-owner', email: 'owner@example.test' };
        }
        return { ok: false as const, reason: 'invalid_token' };
      }),
      clearCache: () => {},
    };

    const bundle = createForumRouter({
      publicCloudMode: options.publicCloudMode,
      ownerConfig: {
        ownerGoogleEmail: 'owner@example.test',
        ownerFirebaseUid: 'uid-owner',
        firebaseProjectId: 'test-proj',
      },
      firebaseTokenVerifier: mockVerifier,
      dataFilePath: '',
      enableCloudPersistence: false,
      writeLimitPerMinute: options.writeLimitPerMinute ?? 20,
    });

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/forum', bundle.router);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    return {
      baseUrl: `http://127.0.0.1:${port}/api/forum`,
      close: async () => {
        bundle.dispose();
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        );
      },
    };
  }

  it('enforces public read vs verified write in cloud mode and hides PII', async () => {
    const srv = await startTestServer({ publicCloudMode: true });
    try {
      // Anonymous read succeeds
      const listRes = await fetch(`${srv.baseUrl}/threads`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { threads: unknown[]; viewer: { canPost: boolean } };
      expect(Array.isArray(listJson.threads)).toBe(true);
      expect(listJson.threads).toHaveLength(0);
      expect(listJson.viewer.canPost).toBe(false);

      // Anonymous write rejected with 401
      const anonPost = await fetch(`${srv.baseUrl}/threads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Anonymous post attempt',
          body: 'Should be rejected in cloud mode.',
          category: 'general',
        }),
      });
      expect(anonPost.status).toBe(401);

      // Verified user write succeeds and does not leak raw email/UID
      const authPost = await fetch(`${srv.baseUrl}/threads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-alice-token',
        },
        body: JSON.stringify({
          title: 'Cloud authenticated thread',
          body: 'Testing verified Firebase token posting with `std::span<int>`.',
          category: 'cpp-help',
        }),
      });
      expect(authPost.status).toBe(201);
      const rawText = await authPost.text();
      expect(rawText).not.toContain('alice@example.test');
      expect(rawText).not.toContain('uid-alice');
    } finally {
      await srv.close();
    }
  });

  it('exposes retention metadata (7-day policy) on GET /threads', async () => {
    const srv = await startTestServer({ publicCloudMode: false });
    try {
      const res = await fetch(`${srv.baseUrl}/threads`);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        retention: { maxAgeDays: number; storagePressureCleared: boolean; lastClearedAt: string | null };
      };
      expect(json.retention).toEqual({
        maxAgeDays: FORUM_RETENTION_DAYS,
        storagePressureCleared: false,
        lastClearedAt: null,
      });
      expect(json.retention.maxAgeDays).toBe(7);
    } finally {
      await srv.close();
    }
  });

  it('allows local dev posting when publicCloudMode=false and enforces rate limit & payload cap', async () => {
    const srv = await startTestServer({ publicCloudMode: false, writeLimitPerMinute: 2 });
    try {
      // Oversized payload rejected with 413
      const huge = await fetch(`${srv.baseUrl}/threads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Too huge',
          body: 'a'.repeat(60_000),
          category: 'general',
        }),
      });
      expect(huge.status).toBe(413);

      // Second request succeeds (wait: huge counted as 1 against writeLimiter, so 1 more succeeds, 3rd gets 429)
      const okPost = await fetch(`${srv.baseUrl}/threads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Local dev mode post',
          body: 'Posting locally without needing Firebase sign-in.',
          category: 'general',
        }),
      });
      expect(okPost.status).toBe(201);

      // 3rd write hits rate limit (429 + Retry-After)
      const limited = await fetch(`${srv.baseUrl}/threads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Rate limited post',
          body: 'This should receive HTTP 429.',
          category: 'general',
        }),
      });
      expect(limited.status).toBe(429);
      expect(limited.headers.get('retry-after')).toBeTruthy();
    } finally {
      await srv.close();
    }
  });
});

describe('server/forum retention: 7-day auto-clear & B2 capacity pruning', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const STARTER_THREAD_IDS = ['thr_welcome_khmer_cpp', 'thr_getline_after_cin', 'thr_prefix_sum_tle_cpp20'];
  const B2_SAFE_CAP_BYTES = Math.floor(9.5 * 1024 * 1024 * 1024);

  it('defines a 7-day retention window', () => {
    expect(FORUM_RETENTION_DAYS).toBe(7);
    expect(FORUM_RETENTION_MS).toBe(7 * DAY_MS);
  });

  it('clears threads and replies older than 7 days while keeping starter threads and fresh content', () => {
    const t0 = 1_800_000_000_000;
    let clock = t0;
    const svc = createForumService({
      seedIfEmpty: true,
      now: () => clock,
      retentionSweepIntervalMs: 0,
    });

    const oldThread = svc.createThread(
      { title: 'Old thread that expires', body: 'This thread goes stale after a week.', category: 'general' },
      ALICE
    );
    const activeThread = svc.createThread(
      { title: 'Active thread stays alive', body: 'This thread keeps receiving replies.', category: 'cpp-help' },
      BOB
    );
    expect(oldThread.ok && activeThread.ok).toBe(true);
    if (!oldThread.ok || !activeThread.ok) return;

    const staleReply = svc.createReply(activeThread.data.id, { body: 'Stale reply from day zero.' }, ALICE);
    const staleStarterReply = svc.createReply(
      'thr_getline_after_cin',
      { body: 'User reply on a starter thread from day zero.' },
      BOB
    );
    expect(staleReply.ok && staleStarterReply.ok).toBe(true);
    if (!staleReply.ok || !staleStarterReply.ok) return;

    // Day 6: still inside the retention window, so a fresh reply keeps the active thread alive.
    clock = t0 + 6 * DAY_MS;
    const freshReply = svc.createReply(activeThread.data.id, { body: 'Fresh reply on day six.' }, ALICE);
    expect(freshReply.ok).toBe(true);
    if (!freshReply.ok) return;
    expect(svc.getThread(oldThread.data.id)).not.toBeNull();

    // Day 8: a new write triggers the prune pass first.
    clock = t0 + 8 * DAY_MS;
    const freshThread = svc.createThread(
      { title: 'Brand new thread today', body: 'Created well inside the window.', category: 'algorithms' },
      BOB
    );
    expect(freshThread.ok).toBe(true);

    expect(svc.getThread(oldThread.data.id)).toBeNull();
    expect(svc.getThread(activeThread.data.id)).not.toBeNull();
    const active = svc.getThread(activeThread.data.id);
    expect(active?.replies.map((r) => r.id)).toEqual([freshReply.data.reply.id]);

    const listedIds = svc.listThreads({ limit: 100 }).threads.map((t) => t.id);
    for (const starterId of STARTER_THREAD_IDS) {
      expect(listedIds).toContain(starterId);
    }
    if (freshThread.ok) expect(listedIds).toContain(freshThread.data.id);

    // Starter reply + accepted answer survive, but the stale user reply on a starter thread is cleared.
    const getline = svc.getThread('thr_getline_after_cin');
    expect(getline?.replies.some((r) => r.id === 'rep_getline_cin_ignore')).toBe(true);
    expect(getline?.acceptedReplyId).toBe('rep_getline_cin_ignore');
    expect(getline?.replies.some((r) => r.id === staleStarterReply.data.reply.id)).toBe(false);
    expect(svc.getThread('thr_welcome_khmer_cpp')?.replies.some((r) => r.id === 'rep_welcome_tip')).toBe(true);

    const retention = svc.getRetentionInfo();
    expect(retention.maxAgeDays).toBe(7);
    expect(retention.storagePressureCleared).toBe(false);
    expect(retention.lastClearedAt).toBe(new Date(t0 + 8 * DAY_MS).toISOString());
    svc.dispose();
  });

  it('never empties the forum: weeks later only starter threads remain', () => {
    const t0 = 1_800_000_000_000;
    let clock = t0;
    const svc = createForumService({ seedIfEmpty: true, now: () => clock, retentionSweepIntervalMs: 0 });
    svc.createThread({ title: 'Will expire soon', body: 'Temporary discussion content.', category: 'general' }, ALICE);

    clock = t0 + 30 * DAY_MS;
    const summary = svc.pruneExpiredAndOverQuota();
    expect(summary.expiredThreads).toBe(1);

    const ids = svc.listThreads({ limit: 100 }).threads.map((t) => t.id).sort();
    expect(ids).toEqual([...STARTER_THREAD_IDS].sort());
    svc.dispose();
  });

  it('applies the sweep on startup when loading an expired on-disk store', () => {
    const filePath = createTempForumFile();
    const t0 = 1_800_000_000_000;
    const first = createForumService({
      dataFilePath: filePath,
      seedIfEmpty: true,
      now: () => t0,
      retentionSweepIntervalMs: 0,
    });
    first.createThread({ title: 'Persisted then expired', body: 'Stored before the server went offline.', category: 'general' }, ALICE);
    first.dispose();

    const restarted = createForumService({
      dataFilePath: filePath,
      seedIfEmpty: true,
      now: () => t0 + 9 * DAY_MS,
      retentionSweepIntervalMs: 0,
    });
    const titles = restarted.listThreads({ limit: 100 }).threads.map((t) => t.title);
    expect(titles).not.toContain('Persisted then expired');
    expect(titles).toHaveLength(STARTER_THREAD_IDS.length);
    restarted.dispose();
  });

  it('auto-clears user content and re-persists trimmed JSON when B2 usage reaches 85% of the cap', async () => {
    const filePath = createTempForumFile();
    const remoteBox: { doc: ForumStoreDocument | null } = { doc: null };
    const cloudAdapter: ForumCloudAdapter = {
      readStore: vi.fn(async () => remoteBox.doc),
      writeStore: vi.fn(async (doc) => {
        remoteBox.doc = doc;
        return true;
      }),
    };
    const probe = vi.fn(async () => ({ usedBytes: Math.ceil(B2_SAFE_CAP_BYTES * 0.9), capBytes: B2_SAFE_CAP_BYTES }));

    const svc = createForumService({
      dataFilePath: filePath,
      seedIfEmpty: true,
      cloudAdapter,
      storageUsageProbe: probe,
      retentionSweepIntervalMs: 0,
    });
    const created = svc.createThread(
      { title: 'User thread before storage pressure', body: 'Should be evicted when B2 is nearly full.', category: 'general' },
      ALICE
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    svc.createReply('thr_getline_after_cin', { body: 'User reply on starter thread.' }, BOB);

    const cleared = await svc.checkStoragePressure({ force: true });
    expect(cleared).toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);

    expect(svc.getThread(created.data.id)).toBeNull();
    const ids = svc.listThreads({ limit: 100 }).threads.map((t) => t.id).sort();
    expect(ids).toEqual([...STARTER_THREAD_IDS].sort());
    expect(svc.getThread('thr_getline_after_cin')?.replies.map((r) => r.id)).toEqual(['rep_getline_cin_ignore']);

    const retention = svc.getRetentionInfo();
    expect(retention.storagePressureCleared).toBe(true);
    expect(retention.lastClearedAt).not.toBeNull();

    // Trimmed JSON is persisted locally and pushed to the cloud adapter
    await new Promise((r) => setTimeout(r, 20));
    const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ForumStoreDocument;
    expect(onDisk.threads.map((t) => t.id).sort()).toEqual([...STARTER_THREAD_IDS].sort());
    expect(onDisk.retention?.storagePressureCleared).toBe(true);
    expect(remoteBox.doc?.threads).toHaveLength(STARTER_THREAD_IDS.length);
    svc.dispose();
  });

  it('keeps forum content below the threshold and caches the storage probe within its TTL', async () => {
    const clock = 1_800_000_000_000;
    const probe = vi.fn(async () => ({ usedBytes: Math.floor(B2_SAFE_CAP_BYTES * 0.5), capBytes: B2_SAFE_CAP_BYTES }));
    const svc = createForumService({
      seedIfEmpty: true,
      now: () => clock,
      storageUsageProbe: probe,
      retentionSweepIntervalMs: 0,
    });
    const created = svc.createThread(
      { title: 'Healthy storage thread', body: 'Stays because the bucket is only half full.', category: 'general' },
      ALICE
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await svc.checkStoragePressure()).toBe(false);
    expect(await svc.checkStoragePressure()).toBe(false); // served from TTL cache; no second ListObjects
    expect(probe).toHaveBeenCalledTimes(1);
    expect(svc.getThread(created.data.id)).not.toBeNull();
    expect(svc.getRetentionInfo().storagePressureCleared).toBe(false);
    svc.dispose();
  });

  it('evicts oldest user threads first when the forum JSON exceeds its size ceiling', () => {
    let clock = 1_800_000_000_000;
    const baseline = createForumService({ seedIfEmpty: true, now: () => clock, retentionSweepIntervalMs: 0 });
    const seedBytes = Buffer.byteLength(JSON.stringify(baseline.getStoreSnapshot()), 'utf8');
    baseline.dispose();

    const svc = createForumService({
      seedIfEmpty: true,
      now: () => clock,
      maxStoreBytes: seedBytes + 2_500,
      retentionSweepIntervalMs: 0,
    });
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      clock += 1000;
      const res = svc.createThread(
        { title: `Bulky thread number ${i}`, body: `${'a'.repeat(900)} ${i}`, category: 'general' },
        ALICE
      );
      expect(res.ok).toBe(true);
      if (res.ok) ids.push(res.data.id);
    }

    const summary = svc.pruneExpiredAndOverQuota();
    expect(summary.sizeEvictedThreads).toBeGreaterThan(0);
    expect(svc.getThread(ids[0])).toBeNull();
    expect(svc.getThread(ids[4])).not.toBeNull();
    expect(Buffer.byteLength(JSON.stringify(svc.getStoreSnapshot()), 'utf8')).toBeLessThanOrEqual(seedBytes + 2_500);
    for (const starterId of STARTER_THREAD_IDS) {
      expect(svc.getThread(starterId)).not.toBeNull();
    }
    svc.dispose();
  });
});
