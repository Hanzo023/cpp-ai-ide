import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_CHANGELOG,
  APP_VERSION,
  CHANGELOG_KIND_LABELS,
  CURATED_CHANGELOG,
  LATEST_UPDATE_ID,
  buildMergedChangelog,
  type ChangelogEntry,
  type ChangelogItemKind,
} from '@shared/changelog';
import {
  computeCommitVersions,
  fetchGitHubChangelogEntries,
  loadGitChangelogEntries,
  parseGitCommitsToChangelogEntries,
  parseGitHubCommitsToChangelogEntries,
} from '../../scripts/generate-changelog.mjs';

const VALID_KINDS = new Set<ChangelogItemKind>(['new', 'improved', 'fix', 'security']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function makeGitRecord(shortSha: string, authorIso: string, subject: string): string {
  return `${shortSha}\x1f${authorIso}\x1f${subject}\x1e`;
}

describe('shared/changelog', () => {
  it('points LATEST_UPDATE_ID directly to the newest entry', () => {
    expect(APP_CHANGELOG.length).toBeGreaterThan(0);
    expect(LATEST_UPDATE_ID).toBe(APP_CHANGELOG[0].id);
  });

  it('uses clear human-readable labels for all changelog item kinds', () => {
    expect(CHANGELOG_KIND_LABELS).toEqual({
      new: 'Big Update',
      improved: 'Improvement',
      fix: 'Bug Fix',
      security: 'Security',
    });
  });

  it('uses unique, non-empty IDs and strictly descending ISO dates', () => {
    const seenIds = new Set<string>();

    for (let i = 0; i < APP_CHANGELOG.length; i += 1) {
      const entry = APP_CHANGELOG[i];
      expect(entry.id.trim().length).toBeGreaterThan(0);
      expect(seenIds.has(entry.id)).toBe(false);
      seenIds.add(entry.id);

      expect(entry.date).toMatch(ISO_DATE_RE);
      expect(Number.isNaN(Date.parse(`${entry.date}T00:00:00Z`))).toBe(false);

      if (i > 0) {
        const prevDate = APP_CHANGELOG[i - 1].date;
        expect(entry.date <= prevDate).toBe(true);
      }
    }
  });

  it('contains well-formed, non-empty metadata and items on every release', () => {
    for (const entry of APP_CHANGELOG) {
      expect(entry.version.trim().length).toBeGreaterThan(0);
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.summary.trim().length).toBeGreaterThan(0);
      expect(entry.items.length).toBeGreaterThan(0);

      for (const item of entry.items) {
        expect(VALID_KINDS.has(item.kind)).toBe(true);
        expect(item.text.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('documents the latest curated security, sync, auth, OCR, Gemini 4, Android, and GDB updates', () => {
    const curatedLatest = CURATED_CHANGELOG.find(
      (entry) => entry.id === '2026-12-26-sync-security-release'
    );
    expect(curatedLatest).toBeDefined();

    const combined = (curatedLatest?.items ?? [])
      .map((item) => `${item.text} ${item.detail ?? ''}`)
      .join(' ')
      .toLowerCase();

    expect(combined).toContain('rotating api key');
    expect(combined).toContain('firestore sync');
    expect(combined).toContain('update notice');
    expect(combined).toContain('firebase auth');
    expect(combined).toContain('file upload card');
    expect(combined).toContain('ocr');
    expect(combined).toContain('gemini 4');
    expect(combined).toContain('carbon');
    expect(combined).toContain('neon');
    expect(combined).toContain('android');
    expect(combined).toContain('stopwaiter');
  });

  it('merges git and curated entries newest-first, prefers curated releases per version, and orders same-date versions by semver', () => {
    const curated: ChangelogEntry[] = [
      {
        id: 'curated-2026-12-26',
        version: '2.1.0',
        date: '2026-12-26',
        title: 'Curated Release',
        summary: 'Curated summary',
        items: [{ kind: 'new', text: 'Curated feature' }],
      },
      {
        id: 'curated-2026-12-20',
        version: '2.0.11',
        date: '2026-12-20',
        title: 'Older Curated',
        summary: 'Older summary',
        items: [{ kind: 'fix', text: 'Older fix' }],
      },
    ];

    const gitEntries: ChangelogEntry[] = [
      {
        id: 'git-abc1234',
        version: '2.1.0',
        date: '2026-12-26',
        title: 'Duplicate Raw Git Card For Curated Version',
        summary: 'Auto-posted summary',
        items: [{ kind: 'fix', text: 'Fix reload loop' }],
      },
      {
        id: 'curated-2026-12-20',
        version: '2.0.11',
        date: '2026-12-20',
        title: 'Duplicate ID Should Dedupe',
        summary: 'Duplicate summary',
        items: [{ kind: 'improved', text: 'Should only appear once' }],
      },
      {
        id: 'git-9999999',
        version: '2.1.1',
        date: '2026-12-28',
        title: 'Newest Push',
        summary: 'Newest git summary',
        items: [{ kind: 'new', text: 'Brand new push' }],
      },
      {
        id: 'git-8888888',
        version: '2.1.2',
        date: '2026-12-28',
        title: 'Same Day Higher Semver',
        summary: 'Higher semver summary',
        items: [{ kind: 'fix', text: 'Hotfix' }],
      },
      // Malformed entry with empty items should be dropped
      {
        id: 'git-bad0000',
        version: '2.2.0',
        date: '2026-12-29',
        title: 'Empty',
        summary: 'No items',
        items: [],
      },
    ];

    const merged = buildMergedChangelog(gitEntries, curated);
    expect(merged.map((entry) => entry.id)).toEqual([
      'git-8888888',
      'git-9999999',
      'curated-2026-12-26',
      'curated-2026-12-20',
    ]);
    expect(merged.find((entry) => entry.id === 'curated-2026-12-20')?.title).toBe(
      'Older Curated'
    );
  });
});

describe('scripts/generate-changelog', () => {
  it('categorizes feat, fix, perf, refactor, style, security, and sec commits accurately', () => {
    const rawLog = [
      makeGitRecord('a1b2c3d', '2026-12-26T12:00:00Z', 'feat(sync): add live device badge'),
      makeGitRecord('b2c3d4e', '2026-12-26T11:30:00Z', 'fix(ui): stop modal overlap'),
      makeGitRecord('c3d4e5f', '2026-12-26T11:00:00Z', 'perf(editor): cache syntax tokens'),
      makeGitRecord('d4e5f6g', '2026-12-26T10:30:00Z', 'refactor: simplify changelog merge'),
      makeGitRecord('e5f6g7h', '2026-12-26T10:00:00Z', 'style(modal): align badge padding'),
      makeGitRecord('f6g7h8i', '2026-12-26T09:30:00Z', 'security(keys): block cloud key writes'),
      makeGitRecord('g7h8i9j', '2026-12-26T09:00:00Z', 'sec(auth): tighten session expiry'),
    ].join('');

    const entries = parseGitCommitsToChangelogEntries(rawLog, { version: '2.1.0' });
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('git-a1b2c3d');
    expect(entries[0].version).toBe('2.1.0');
    expect(entries[0].date).toBe('2026-12-26');

    const byKind = entries[0].items.map((item) => item.kind);
    expect(byKind).toEqual([
      'new',
      'fix',
      'improved',
      'improved',
      'improved',
      'security',
      'security',
    ]);
    expect(entries[0].items[0].detail).toContain('Scope: sync');
    expect(entries[0].items[0].detail).toContain('Commit a1b2c3d');
  });

  it('skips chore, docs, ci, and test commits unless marked with ! or [release]', () => {
    const rawLog = [
      makeGitRecord('1111111', '2026-12-26T15:00:00Z', 'chore(ui): replace icon'),
      makeGitRecord('2222222', '2026-12-26T14:00:00Z', 'docs: update README'),
      makeGitRecord('3333333', '2026-12-26T13:00:00Z', 'ci(apk): adjust cache key'),
      makeGitRecord('4444444', '2026-12-26T12:00:00Z', 'test(debug): fix flaky assertion'),
      makeGitRecord('5555555', '2026-12-26T11:00:00Z', 'wip random commit'),
      makeGitRecord('6666666', '2026-12-26T10:00:00Z', 'chore!: require Node 22 runtime'),
      makeGitRecord('7777777', '2026-12-26T09:00:00Z', 'docs: announce public beta [release]'),
      makeGitRecord('8888888', '2026-12-26T08:00:00Z', 'Major desktop refresh [release]'),
    ].join('');

    const entries = parseGitCommitsToChangelogEntries(rawLog, { version: '2.2.0' });
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('git-6666666');
    expect(entries[0].items).toHaveLength(3);
    expect(entries[0].items[0]).toMatchObject({
      kind: 'improved',
      text: 'Require Node 22 runtime',
    });
    expect(entries[0].items[0].detail).toContain('Breaking change');
    expect(entries[0].items[1]).toMatchObject({
      kind: 'improved',
      text: 'Announce public beta',
    });
    expect(entries[0].items[2]).toMatchObject({
      kind: 'new',
      text: 'Major desktop refresh',
    });
  });

  it('groups commits by ISO date descending and changes id deterministically on a new commit SHA', () => {
    const firstLog = [
      makeGitRecord('older01', '2026-12-24T10:00:00Z', 'fix: fix older bug'),
      makeGitRecord('day2new', '2026-12-26T18:00:00Z', 'feat: add feature B'),
      makeGitRecord('day2old', '2026-12-26T08:00:00Z', 'fix: fix bug A'),
    ].join('');

    const firstEntries = parseGitCommitsToChangelogEntries(firstLog, { version: '2.1.0' });
    expect(firstEntries.map((entry) => entry.date)).toEqual(['2026-12-26', '2026-12-24']);
    expect(firstEntries[0].id).toBe('git-day2new');
    expect(firstEntries[1].id).toBe('git-older01');

    const secondLog =
      makeGitRecord('day2top', '2026-12-26T19:00:00Z', 'fix: hotfix C') + firstLog;
    const secondEntries = parseGitCommitsToChangelogEntries(secondLog, { version: '2.1.0' });
    expect(secondEntries[0].id).toBe('git-day2top');
    expect(secondEntries[0].id).not.toBe(firstEntries[0].id);
  });

  it('returns an empty array gracefully when git is unavailable or fails', () => {
    const fromThrowingExec = loadGitChangelogEntries({
      execGit: () => {
        throw new Error('git not found');
      },
    });
    expect(fromThrowingExec).toEqual([]);

    const fromMissingDir = loadGitChangelogEntries({
      cwd: 'Z:/definitely-missing-nonexistent-repo-path-12345',
    });
    expect(fromMissingDir).toEqual([]);

    expect(parseGitCommitsToChangelogEntries('')).toEqual([]);
  });

  it('reads pre-generated JSON from GIT_CHANGELOG_FILE when provided', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-file-test-'));
    const tempFile = path.join(tempDir, 'git-changelog.json');
    const sampleEntries: ChangelogEntry[] = [
      {
        id: 'git-deadbee',
        version: '2.1.0',
        date: '2026-12-27',
        title: 'Docker fallback entry',
        summary: 'Auto-posted from 1 commit on 2026-12-27 (latest deadbee).',
        items: [{ kind: 'fix', text: 'Include changelog in Render builds' }],
      },
    ];

    try {
      fs.writeFileSync(tempFile, JSON.stringify(sampleEntries), 'utf8');
      const loaded = loadGitChangelogEntries({
        cwd: 'Z:/definitely-missing-nonexistent-repo-path-12345',
        changelogFile: tempFile,
      });
      expect(loaded).toEqual(sampleEntries);

      // Corrupt JSON falls back cleanly to []
      fs.writeFileSync(tempFile, '{invalid json', 'utf8');
      expect(
        loadGitChangelogEntries({
          cwd: 'Z:/definitely-missing-nonexistent-repo-path-12345',
          changelogFile: tempFile,
        })
      ).toEqual([]);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('parses GitHub commits while skipping merges and handles offline/rate-limit gracefully', async () => {
    const entries = parseGitHubCommitsToChangelogEntries(
      [
        {
          sha: 'abcdef1234567890abcdef1234567890abcdef12',
          parents: [{ sha: '1' }, { sha: '2' }],
          commit: {
            message: 'feat: merge commit should be skipped',
            author: { date: '2026-12-27T12:00:00Z' },
          },
        },
        {
          sha: '1234567890abcdef1234567890abcdef12345678',
          parents: [{ sha: '0' }],
          commit: {
            message: 'feat(deploy): populate changelog on Render\n\nExtra body line',
            author: { date: '2026-12-27T11:00:00Z' },
          },
        },
        {
          sha: 'fedcba9876543210fedcba9876543210fedcba98',
          parents: [{ sha: '0' }],
          commit: {
            message: 'chore: skip noisy commit',
            author: { date: '2026-12-27T10:00:00Z' },
          },
        },
      ],
      { version: '2.1.0' }
    );

    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe('git-1234567');
    expect(entries[0].items).toEqual([
      {
        kind: 'new',
        text: 'Populate changelog on Render',
        detail: 'Scope: deploy · Commit 1234567',
      },
    ]);

    const rateLimited = await fetchGitHubChangelogEntries({
      repo: 'Hanzo023/cpp-ai-ide',
      fetchImpl: async () => new Response('rate limit', { status: 403 }),
    });
    expect(rateLimited).toEqual([]);

    const offline = await fetchGitHubChangelogEntries({
      repo: 'Hanzo023/cpp-ai-ide',
      fetchImpl: async () => {
        throw new Error('network unreachable');
      },
    });
    expect(offline).toEqual([]);
  });

  it('bumps minor (+0.1.0) per normal commit and patch (+0.0.1) per hotfix from anchor e7e5c3b', () => {
    const commits = [
      { shortSha: 'ccc3333', subject: 'feat(sync): next regular feature' },
      { shortSha: 'bbb2222', subject: 'hotfix(ui): patch mobile button clip' },
      { shortSha: 'aaa1111', subject: 'chore(release): normal commit bumps minor' },
      { shortSha: 'e7e5c3b', subject: 'chore(release): align v2.1.0 docs, version, and E2E fixtures' },
      { shortSha: '0000000', subject: 'feat: pre-anchor commit' },
    ];

    const versions = computeCommitVersions(commits);
    expect(versions).not.toBeNull();
    expect(versions?.get('0000000')).toBe('2.1.0');
    expect(versions?.get('e7e5c3b')).toBe('2.1.0');
    expect(versions?.get('aaa1111')).toBe('2.2.0');
    expect(versions?.get('bbb2222')).toBe('2.2.1');
    expect(versions?.get('ccc3333')).toBe('2.3.0');

    // Missing anchor falls back cleanly to null (parser uses 2.1.0)
    expect(computeCommitVersions([{ shortSha: 'deadbee', subject: 'feat: standalone' }])).toBeNull();

    // End-to-end parser check matching the real anchor e7e5c3b + 2 commits after it
    const rawLog = [
      makeGitRecord('f739893', '2026-12-27T12:10:00Z', 'fix(ai): add /clear command'),
      makeGitRecord('0305a58', '2026-12-27T12:08:00Z', 'fix(deploy): fetch git changelog updates'),
      makeGitRecord('e7e5c3b', '2026-12-27T11:55:00Z', 'chore(release): align v2.1.0'),
      makeGitRecord('d5c0472', '2026-12-26T20:00:00Z', 'feat(news): auto-populate News & Updates'),
    ].join('');
    const parsed = parseGitCommitsToChangelogEntries(rawLog);
    expect(parsed.map((entry) => `${entry.date}::${entry.version}`)).toEqual([
      '2026-12-27::2.3.0',
      '2026-12-27::2.2.0',
      '2026-12-26::2.1.0',
    ]);

    // GitHub payload produces the exact same version when anchor e7e5c3b is present
    const ghParsed = parseGitHubCommitsToChangelogEntries([
      {
        sha: 'f739893abcdef1234567890abcdef12345678901',
        parents: [{ sha: '0' }],
        commit: { message: 'fix(ai): add /clear command', author: { date: '2026-12-27T12:10:00Z' } },
      },
      {
        sha: '0305a58abcdef1234567890abcdef12345678901',
        parents: [{ sha: '0' }],
        commit: { message: 'fix(deploy): fetch git changelog updates', author: { date: '2026-12-27T12:08:00Z' } },
      },
      {
        sha: 'e7e5c3babcdef1234567890abcdef12345678901',
        parents: [{ sha: '0' }],
        commit: { message: 'chore(release): align v2.1.0', author: { date: '2026-12-27T11:55:00Z' } },
      },
    ]);
    expect(ghParsed[0].version).toBe('2.3.0');

    // Fallback to 2.1.0 when anchor isn't found
    const fallbackParsed = parseGitCommitsToChangelogEntries(
      makeGitRecord('999aaaa', '2026-12-27T12:00:00Z', 'feat: without anchor')
    );
    expect(fallbackParsed[0].version).toBe('2.1.0');

    // APP_VERSION tracks APP_CHANGELOG[0].version
    expect(APP_VERSION).toBe(APP_CHANGELOG[0]?.version ?? '2.1.0');
  });

  it('resets version on explicit [vX.Y.Z] marker and continues minor/hotfix bumps', () => {
    const commitsWithAnchor = [
      { shortSha: 'ddd4444', subject: 'hotfix(ui): patch tooltip clipping' },
      { shortSha: 'ccc3333', subject: 'feat(editor): add minimap toggle' },
      { shortSha: 'bbb2222', subject: 'feat(release): ship V3 workbench [v3.0.0]' },
      { shortSha: 'aaa1111', subject: 'fix(deploy): clean npm warnings' },
      { shortSha: 'e7e5c3b', subject: 'chore(release): align v2.1.0 docs, version, and E2E fixtures' },
    ];

    const versions = computeCommitVersions(commitsWithAnchor);
    expect(versions).not.toBeNull();
    expect(versions?.get('e7e5c3b')).toBe('2.1.0');
    expect(versions?.get('aaa1111')).toBe('2.2.0');
    expect(versions?.get('bbb2222')).toBe('3.0.0');
    expect(versions?.get('ccc3333')).toBe('3.1.0');
    expect(versions?.get('ddd4444')).toBe('3.1.1');

    // Works even when historical anchor e7e5c3b has rolled out of a shallow log
    const shallowCommits = commitsWithAnchor.slice(0, 3);
    const shallowVersions = computeCommitVersions(shallowCommits);
    expect(shallowVersions).not.toBeNull();
    expect(shallowVersions?.get('bbb2222')).toBe('3.0.0');
    expect(shallowVersions?.get('ccc3333')).toBe('3.1.0');
    expect(shallowVersions?.get('ddd4444')).toBe('3.1.1');
  });

  it('resolves historical v1.0.0, v2.0.0, and v2.0.11 commits instead of flat-stamping v2.1.0, and splits same-day entries by version', () => {
    const rawLog = [
      makeGitRecord('b2161f4', '2026-12-27T13:23:34+07:00', 'feat(v3): ship Soft Glass UI [v3.0.0]'),
      makeGitRecord('2427473', '2026-12-27T12:43:12+07:00', 'hotfix(deploy): upgrade base image to node:24-bookworm-slim'),
      makeGitRecord('7e2f6c3', '2026-12-27T12:39:44+07:00', 'feat(version): auto-bump +0.1 per commit and +0.0.1 for hotfix'),
      makeGitRecord('e7e5c3b', '2026-12-27T11:59:01+07:00', 'chore(release): align v2.1.0 docs, version, and E2E fixtures'),
      makeGitRecord('5e00470', '2026-12-25T15:56:57+07:00', 'feat(editor): scroll tab bar horizontally'),
      makeGitRecord('c288a49', '2026-12-22T08:41:40+07:00', 'chore: bump version to v2.0.11'),
      makeGitRecord('266821c', '2026-12-20T21:21:22+07:00', 'fix(debug): harden GDB probing'),
      makeGitRecord('c6977cb', '2026-12-04T15:12:32+07:00', 'feat(ide): ship C++ AI Studio v2.0.0 with sandboxed toolchain'),
      makeGitRecord('63ec94e', '2026-11-20T14:56:53+07:00', 'feat(ai): optimize assistant for gemini-3.8-flash'),
    ].join('');

    const entries = parseGitCommitsToChangelogEntries(rawLog);
    expect(entries.map((entry) => `${entry.date}::${entry.version}`)).toEqual([
      '2026-12-27::3.0.0',
      '2026-12-27::2.2.1',
      '2026-12-27::2.2.0',
      '2026-12-25::2.0.11',
      '2026-12-20::2.0.2',
      '2026-12-04::2.0.0',
      '2026-11-20::1.0.26',
    ]);

    // Bracketed [vX.Y.Z] marker is stripped from displayed text, and hotfix: is included as a Bug Fix
    expect(entries[0].items[0].text).toBe('Ship Soft Glass UI');
    expect(entries[1].items[0]).toMatchObject({
      kind: 'fix',
      text: 'Upgrade base image to node:24-bookworm-slim',
    });
    // Mentioning "hotfix" inside a feat subject must not trigger a patch-only bump
    expect(entries[2].version).toBe('2.2.0');
    expect(entries[1].version).toBe('2.2.1');
  });

  it('assigns unique monotonically ordered versions across all 1.0.x, 2.0.x, 2.0.11, 2.1, and 3.x eras with full git/GitHub parity', () => {
    const fixtureCommits = [
      { sha: 'a78f746000000000000000000000000000000001', date: '2026-12-27T13:38:29+07:00', subject: 'fix(changelog): resolve historical versions' },
      { sha: 'b2161f4000000000000000000000000000000002', date: '2026-12-27T13:23:34+07:00', subject: 'feat(v3): ship V3.0.0 Soft Glass UI [v3.0.0]' },
      { sha: '2427473000000000000000000000000000000003', date: '2026-12-27T12:43:12+07:00', subject: 'hotfix(deploy): upgrade base image to node:24-bookworm-slim' },
      { sha: '7e2f6c3000000000000000000000000000000004', date: '2026-12-27T12:39:44+07:00', subject: 'feat(version): auto-bump +0.1 per commit' },
      { sha: 'f739893000000000000000000000000000000005', date: '2026-12-27T12:09:59+07:00', subject: 'fix(ai): add /clear command' },
      { sha: '0305a58000000000000000000000000000000006', date: '2026-12-27T12:09:59+07:00', subject: 'fix(deploy): fetch git changelog updates' },
      { sha: 'e7e5c3b000000000000000000000000000000007', date: '2026-12-27T11:59:01+07:00', subject: 'chore(release): align v2.1.0 docs' },
      { sha: '5b06b90000000000000000000000000000000008', date: '2026-12-26T09:54:49+07:00', subject: 'chore(ios): remove standalone iOS app' },
      { sha: '00fad1b000000000000000000000000000000009', date: '2026-12-26T02:22:30Z', subject: 'fix(ui): touch-friendly stdin' },
      { sha: 'c288a49000000000000000000000000000000010', date: '2026-12-22T08:41:40+07:00', subject: 'chore: bump version to v2.0.11' },
      { sha: 'fd1b8a2000000000000000000000000000000011', date: '2026-12-21T19:03:42+07:00', subject: 'fix(mobile): preserve Monaco inputarea sizing' },
      { sha: '266821c000000000000000000000000000000012', date: '2026-12-20T21:21:22+07:00', subject: 'fix(debug): harden GDB probing' },
      { sha: '031040c000000000000000000000000000000013', date: '2026-12-20T18:48:14+07:00', subject: 'fix(debug): harden step-debug capability checks' },
      { sha: '79bdd6e000000000000000000000000000000014', date: '2026-12-17T21:10:40+07:00', subject: 'perf(render): fix fork starvation and add PCH warm-up' },
      { sha: 'c6977cb000000000000000000000000000000015', date: '2026-12-04T15:12:32+07:00', subject: 'feat(ide): ship C++ AI Studio v2.0.0' },
      { sha: '0cdd19d000000000000000000000000000000016', date: '2026-11-20T15:01:57+07:00', subject: 'chore(config): add .env.example' },
      { sha: '63ec94e000000000000000000000000000000017', date: '2026-11-20T14:56:53+07:00', subject: 'feat(ai): optimize assistant for gemini-3.8-flash' },
      { sha: 'ceb0947000000000000000000000000000000018', date: '2026-11-13T21:29:31+07:00', subject: 'fix(monitor): update default TARGET_URL' },
      { sha: '65789ea000000000000000000000000000000019', date: '2026-11-11T10:15:35+07:00', subject: 'fix(mobile): resolve top bar overflow' },
      { sha: 'cab8822000000000000000000000000000000020', date: '2026-11-10T12:08:41+07:00', subject: 'fix(editor): fix expanding line highlight' },
      { sha: '6ccad70000000000000000000000000000000021', date: '2026-11-09T21:21:08+07:00', subject: 'feat(export): add Export As PDF and Word' },
      // Non-monotonic timestamp: 2026-11-07 commit sits between 2026-11-09 commits
      { sha: '25bd921000000000000000000000000000000022', date: '2026-11-07T10:20:33+07:00', subject: 'fix(settings): prevent Save & Encrypt mini-game' },
      { sha: 'ec65e7f000000000000000000000000000000023', date: '2026-11-09T21:04:41+07:00', subject: 'feat(editor): add 1-click Save button' },
      { sha: '2005abb000000000000000000000000000000024', date: '2026-11-07T10:11:23+07:00', subject: 'fix(agent-panel): fix microphone instant drop' },
      { sha: '1de4bb1000000000000000000000000000000025', date: '2026-11-06T21:56:33+07:00', subject: 'fix: resolve workspace reload resurrection' },
      { sha: 'db91c80000000000000000000000000000000026', date: '2026-11-03T12:15:42+07:00', subject: 'feat(ide): initial release [release]' },
    ];

    const rawLog = fixtureCommits
      .map((c) => makeGitRecord(c.sha.slice(0, 7), c.date, c.subject))
      .join('');
    const ghPayload = fixtureCommits.map((c) => ({
      sha: c.sha,
      parents: [{ sha: '0' }],
      commit: { message: c.subject, author: { date: c.date } },
    }));

    const gitEntries = parseGitCommitsToChangelogEntries(rawLog);
    const ghEntries = parseGitHubCommitsToChangelogEntries(ghPayload);
    expect(ghEntries).toEqual(gitEntries);

    const mergedGit = buildMergedChangelog(gitEntries, CURATED_CHANGELOG);
    const mergedGh = buildMergedChangelog(ghEntries, CURATED_CHANGELOG);
    expect(mergedGh).toEqual(mergedGit);

    // Every single card has a strictly unique version and strictly descending order
    expect(mergedGit.map((entry) => `${entry.date}::${entry.version}::${entry.id}`)).toEqual([
      '2027-01-01::3.4.0::2027-01-01-v3-4-0-forum-tests-updates-board',
      '2027-01-01::3.3.8::2026-12-30-v3-3-8-web-security-hardening',
      '2026-12-29::3.3.7::2026-12-29-v3-3-7-security-settings-update',
      '2026-12-29::3.3.3::2026-12-29-v3-3-3-hotfix-announcements',
      '2026-12-27::3.1.0::git-a78f746',
      '2026-12-27::3.0.0::2026-12-27-v3-0-0-release',
      '2026-12-27::2.4.1::git-2427473',
      '2026-12-27::2.4.0::git-7e2f6c3',
      '2026-12-27::2.3.0::git-f739893',
      '2026-12-27::2.2.0::git-0305a58',
      '2026-12-26::2.1.0::2026-12-26-sync-security-release',
      '2026-12-26::2.0.11::2026-12-20-workbench-hardening',
      '2026-12-21::2.0.3::git-fd1b8a2',
      '2026-12-20::2.0.2::git-266821c',
      '2026-12-17::2.0.1::git-79bdd6e',
      '2026-12-04::2.0.0::git-c6977cb',
      '2026-11-20::1.0.26::git-63ec94e',
      '2026-11-13::1.0.25::git-ceb0947',
      '2026-11-11::1.0.12::git-65789ea',
      '2026-11-10::1.0.11::git-cab8822',
      '2026-11-09::1.0.9::git-6ccad70',
      '2026-11-07::1.0.2::git-25bd921',
      '2026-11-06::1.0.1::git-1de4bb1',
      '2026-11-03::1.0.0::git-db91c80',
    ]);

    const seenVersions = new Set<string>();
    for (const entry of mergedGit) {
      expect(seenVersions.has(entry.version)).toBe(false);
      seenVersions.add(entry.version);
      expect(entry.title).not.toMatch(/\[v\d+\.\d+\.\d+\]/i);
    }

    // Window rolloff safety: dropping c6977cb keeps 2.0.1..2.0.3 pinned instead of resetting to 1.0.0
    const rolledOff = parseGitCommitsToChangelogEntries(
      fixtureCommits
        .slice(0, 14)
        .map((c) => makeGitRecord(c.sha.slice(0, 7), c.date, c.subject))
        .join('')
    );
    expect(rolledOff.filter((e) => e.date >= '2026-12-17' && e.date <= '2026-12-21').map((e) => e.version)).toEqual([
      '2.0.3',
      '2.0.2',
      '2.0.1',
    ]);
  });

  it('auto-bumps patch (+0.0.1) per distinct unanchored historical date in the 2.0.x era', () => {
    const rawLog = [
      makeGitRecord('e7e5c3b', '2026-12-27T11:59:01+07:00', 'chore(release): align v2.1.0'),
      makeGitRecord('f222222', '2026-12-19T12:00:00Z', 'fix: unanchored patch day 2'),
      makeGitRecord('f111111', '2026-12-18T12:00:00Z', 'fix: unanchored patch day 1'),
      makeGitRecord('c6977cb', '2026-12-04T15:12:32+07:00', 'feat(ide): ship C++ AI Studio v2.0.0'),
    ].join('');

    const entries = parseGitCommitsToChangelogEntries(rawLog);
    expect(entries.map((entry) => `${entry.date}::${entry.version}`)).toEqual([
      '2026-12-19::2.0.2',
      '2026-12-18::2.0.1',
      '2026-12-04::2.0.0',
    ]);
  });

  it('keeps versions strictly unique across APP_CHANGELOG and live git-merged releases when .git is present', () => {
    const curatedVersions = new Set<string>();
    for (const entry of APP_CHANGELOG) {
      expect(curatedVersions.has(entry.version)).toBe(false);
      curatedVersions.add(entry.version);
    }

    const liveGit = loadGitChangelogEntries({ limit: 100 });
    if (liveGit.length > 0) {
      const merged = buildMergedChangelog(liveGit, CURATED_CHANGELOG);
      const seenVersions = new Set<string>();
      for (const entry of merged) {
        expect(seenVersions.has(entry.version)).toBe(false);
        seenVersions.add(entry.version);
        expect(entry.title).not.toMatch(/\[v\d+\.\d+\.\d+\]/i);
        expect(entry.summary).not.toMatch(/\[v\d+\.\d+\.\d+\]/i);
      }
    }
  });
});
