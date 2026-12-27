// =============================================================================
// Automatic Git-Commit Changelog Generator (Pure Helper + CLI)
// =============================================================================
// Parses recent non-merge Conventional Commits into ChangelogEntry blocks
// grouped by ISO date (newest-first). Uses local `git log` when `.git` exists,
// supports pre-generated JSON via `GIT_CHANGELOG_FILE`, and offers a
// `--fetch-github` CLI mode for git-less Docker/Render builds. Gracefully
// returns [] when offline, rate-limited, or metadata is missing.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_COMMIT_LIMIT = 40;
const DEFAULT_GITHUB_REPO = 'Hanzo023/cpp-ai-ide';
const GITHUB_FETCH_TIMEOUT_MS = 5000;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GIT_LOG_FORMAT = '%h%x1f%aI%x1f%s%x1e';
const CONVENTIONAL_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;
const RELEASE_TAG_RE = /\[release\]/i;
const RELEASE_TAG_STRIP_RE = /\s*\[release\]\s*/gi;
const ISO_DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})/;

const SKIPPED_TYPES = new Set(['chore', 'docs', 'ci', 'test', 'build', 'revert']);

const TYPE_TO_KIND = new Map([
  ['feat', 'new'],
  ['fix', 'fix'],
  ['perf', 'improved'],
  ['refactor', 'improved'],
  ['style', 'improved'],
  ['security', 'security'],
  ['sec', 'security'],
]);

const KIND_DISPLAY_ORDER = ['security', 'new', 'improved', 'fix'];

const KIND_PLURAL = {
  new: ['Big Update', 'Big Updates'],
  improved: ['Improvement', 'Improvements'],
  fix: ['Bug Fix', 'Bug Fixes'],
  security: ['Security Fix', 'Security Fixes'],
};

function cleanSubjectText(rawText) {
  const withoutTag = rawText.replace(RELEASE_TAG_STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!withoutTag) return '';
  return withoutTag.charAt(0).toUpperCase() + withoutTag.slice(1);
}

function classifyCommit(subject) {
  const trimmed = subject.trim();
  if (!trimmed) return null;

  const hasReleaseTag = RELEASE_TAG_RE.test(trimmed);
  const match = CONVENTIONAL_RE.exec(trimmed);

  if (!match) {
    if (!hasReleaseTag) return null;
    const text = cleanSubjectText(trimmed);
    if (!text) return null;
    return { kind: 'new', text, scope: null, breaking: false };
  }

  const rawType = match[1].toLowerCase();
  const scope = match[2] ? match[2].trim() : null;
  const breaking = Boolean(match[3]);
  const body = cleanSubjectText(match[4]);
  if (!body) return null;

  const mappedKind = TYPE_TO_KIND.get(rawType);
  if (mappedKind) {
    return { kind: mappedKind, text: body, scope, breaking };
  }

  if (SKIPPED_TYPES.has(rawType)) {
    if (!breaking && !hasReleaseTag) return null;
    return { kind: 'improved', text: body, scope, breaking };
  }

  // Unknown non-standard type: include only when explicitly marked breaking or [release]
  if (!breaking && !hasReleaseTag) return null;
  return { kind: 'improved', text: body, scope, breaking };
}

function buildGroupTitle(items) {
  if (items.length === 1) {
    const single = items[0].text;
    return single.length > 76 ? `${single.slice(0, 73).trimEnd()}...` : single;
  }

  const counts = new Map();
  for (const item of items) {
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  }

  const parts = [];
  for (const kind of KIND_DISPLAY_ORDER) {
    const count = counts.get(kind) ?? 0;
    if (count === 0) continue;
    const [singular, plural] = KIND_PLURAL[kind];
    parts.push(`${count} ${count === 1 ? singular : plural}`);
  }

  return parts.join(' · ') || 'Recent Updates';
}

function readPackageVersion(cwd) {
  try {
    const pkgPath = path.join(cwd, 'package.json');
    if (!fs.existsSync(pkgPath)) return 'git';
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (parsed && typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Ignore missing or unreadable package.json
  }
  return 'git';
}

/**
 * Pure parser converting formatted `git log --format=%h%x1f%aI%x1f%s%x1e`
 * output into newest-first `ChangelogEntry` blocks grouped by ISO date.
 */
export function parseGitCommitsToChangelogEntries(rawLog, options = {}) {
  if (typeof rawLog !== 'string' || rawLog.trim().length === 0) return [];

  const version =
    typeof options.version === 'string' && options.version.trim().length > 0
      ? options.version.trim()
      : 'git';

  const groups = new Map();
  const records = rawLog.split('\x1e');

  for (const record of records) {
    const cleaned = record.trim();
    if (!cleaned) continue;

    const fields = cleaned.split('\x1f');
    if (fields.length < 3) continue;

    const shortSha = fields[0].trim();
    const authorIso = fields[1].trim();
    const subject = fields.slice(2).join('\x1f').trim();

    if (!shortSha || !authorIso || !subject) continue;

    const dateMatch = ISO_DATE_PREFIX_RE.exec(authorIso);
    if (!dateMatch) continue;
    const date = dateMatch[1];

    const classified = classifyCommit(subject);
    if (!classified) continue;

    const parsedTime = Date.parse(authorIso);
    const timestamp = Number.isNaN(parsedTime) ? 0 : parsedTime;

    let group = groups.get(date);
    if (!group) {
      group = [];
      groups.set(date, group);
    }

    group.push({
      shortSha,
      timestamp,
      ...classified,
    });
  }

  const sortedDates = Array.from(groups.keys()).sort((a, b) => b.localeCompare(a));
  const entries = [];

  for (const date of sortedDates) {
    const commits = groups.get(date);
    // Keep newest commit first within each date so `id` is deterministic
    commits.sort((a, b) => b.timestamp - a.timestamp);

    const seenKeys = new Set();
    const items = [];
    for (const commit of commits) {
      const dedupeKey = `${commit.kind}::${commit.text.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const detailParts = [];
      if (commit.breaking) detailParts.push('Breaking change');
      if (commit.scope) detailParts.push(`Scope: ${commit.scope}`);
      detailParts.push(`Commit ${commit.shortSha}`);

      items.push({
        kind: commit.kind,
        text: commit.text,
        detail: detailParts.join(' · '),
      });
    }

    if (items.length === 0) continue;

    const latestShortSha = commits[0].shortSha;
    const commitWord = items.length === 1 ? 'commit' : 'commits';

    entries.push({
      id: `git-${latestShortSha}`,
      version,
      date,
      title: buildGroupTitle(items),
      summary: `Auto-posted from ${items.length} ${commitWord} on ${date} (latest ${latestShortSha}).`,
      items,
    });
  }

  return entries;
}

function sanitizeRawField(value) {
  return typeof value === 'string' ? value.replace(/[\x1f\x1e]+/g, ' ').trim() : '';
}

function readChangelogFile(filePath) {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) return null;
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Pure parser converting GitHub REST API `/repos/:owner/:repo/commits` JSON
 * items into `ChangelogEntry[]` using the exact same pipeline as `git log`.
 */
export function parseGitHubCommitsToChangelogEntries(commits, options = {}) {
  if (!Array.isArray(commits) || commits.length === 0) return [];

  const records = [];
  for (const commit of commits) {
    if (!commit || typeof commit !== 'object') continue;
    // Skip merge commits to match `git log --no-merges`
    if (Array.isArray(commit.parents) && commit.parents.length > 1) continue;

    const fullSha = typeof commit.sha === 'string' ? commit.sha.trim() : '';
    const shortSha = sanitizeRawField(fullSha.slice(0, 7));
    const authorIso = sanitizeRawField(
      commit.commit?.author?.date ?? commit.commit?.committer?.date ?? ''
    );
    const rawMessage = typeof commit.commit?.message === 'string' ? commit.commit.message : '';
    const subject = sanitizeRawField(rawMessage.split(/\r?\n/, 1)[0] ?? '');

    if (!shortSha || !authorIso || !subject) continue;
    records.push(`${shortSha}\x1f${authorIso}\x1f${subject}\x1e`);
  }

  if (records.length === 0) return [];
  return parseGitCommitsToChangelogEntries(records.join(''), options);
}

/**
 * Fetches recent non-merge commits from the GitHub REST API and parses them
 * into `ChangelogEntry[]`. Never throws; returns [] on offline/rate-limit/errors.
 */
export async function fetchGitHubChangelogEntries(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const repo = (options.repo ?? process.env.GIT_CHANGELOG_REPO ?? DEFAULT_GITHUB_REPO).trim();
  if (!GITHUB_REPO_RE.test(repo)) return [];

  const rawLimit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : DEFAULT_COMMIT_LIMIT;
  const limit = Math.min(100, Math.max(1, rawLimit));

  const version =
    typeof options.version === 'string' && options.version.trim().length > 0
      ? options.version.trim()
      : readPackageVersion(cwd);

  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') return [];

  const token = (options.token ?? process.env.GIT_CHANGELOG_TOKEN ?? '').trim();
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'cpp-ai-ide-changelog-generator',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    // Only sent in request headers when explicitly supplied; never logged or persisted.
    headers.Authorization = `Bearer ${token}`;
  }

  const url = `https://api.github.com/repos/${repo}/commits?per_page=${limit}`;
  try {
    const response = await fetchImpl(url, {
      headers,
      signal: AbortSignal.timeout(
        typeof options.timeoutMs === 'number' && options.timeoutMs > 0
          ? options.timeoutMs
          : GITHUB_FETCH_TIMEOUT_MS
      ),
    });
    if (!response || !response.ok) return [];
    const payload = await response.json();
    if (!Array.isArray(payload)) return [];
    return parseGitHubCommitsToChangelogEntries(payload, { version });
  } catch {
    return [];
  }
}

/**
 * Loads recent non-merge commits from `GIT_CHANGELOG_FILE` (when set and valid)
 * or local `git log` (primary source when `.git` exists).
 * Always returns [] cleanly when git or pre-generated JSON is unavailable.
 */
export function loadGitChangelogEntries(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const explicitFile =
    options.changelogFile !== undefined
      ? options.changelogFile
      : process.env.GIT_CHANGELOG_FILE;

  if (typeof explicitFile === 'string' && explicitFile.trim().length > 0) {
    const fromFile = readChangelogFile(explicitFile.trim());
    if (fromFile !== null) return fromFile;
    if (!fs.existsSync(path.join(cwd, '.git'))) return [];
  }

  const limit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : DEFAULT_COMMIT_LIMIT;
  const version =
    typeof options.version === 'string' && options.version.trim().length > 0
      ? options.version.trim()
      : readPackageVersion(cwd);

  const runGit =
    typeof options.execGit === 'function'
      ? options.execGit
      : () =>
          execFileSync(
            'git',
            ['log', '-n', String(limit), '--no-merges', `--format=${GIT_LOG_FORMAT}`],
            {
              cwd,
              encoding: 'utf8',
              timeout: 5000,
              stdio: ['ignore', 'pipe', 'ignore'],
            }
          );

  try {
    const rawLog = runGit();
    return parseGitCommitsToChangelogEntries(rawLog, { version });
  } catch {
    return [];
  }
}

function getCliFlagValue(args, flagName) {
  const eqPrefix = `${flagName}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === flagName && i + 1 < args.length) return args[i + 1];
    if (arg.startsWith(eqPrefix)) return arg.slice(eqPrefix.length);
  }
  return undefined;
}

const isMainModule = (() => {
  try {
    if (!process.argv[1]) return false;
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMainModule) {
  const args = process.argv.slice(2);
  const fetchGithub = args.includes('--fetch-github');
  const outPath = getCliFlagValue(args, '--out');
  const repoArg = getCliFlagValue(args, '--repo');

  if (fetchGithub) {
    fetchGitHubChangelogEntries({ repo: repoArg })
      .then((entries) => {
        const json = JSON.stringify(entries);
        if (outPath) {
          fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
          fs.writeFileSync(outPath, json, 'utf8');
        } else {
          process.stdout.write(json);
        }
      })
      .catch(() => {
        if (outPath) {
          try {
            fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
            fs.writeFileSync(outPath, '[]', 'utf8');
          } catch {
            // Exit 0 gracefully so Docker/Render builds never fail on changelog fetch issues
          }
        } else {
          process.stdout.write('[]');
        }
      });
  } else {
    const entries = loadGitChangelogEntries();
    if (outPath) {
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(entries), 'utf8');
    } else if (args.includes('--json')) {
      process.stdout.write(JSON.stringify(entries));
    } else if (entries.length === 0) {
      process.stdout.write('No git changelog entries available.\n');
    } else {
      for (const entry of entries) {
        process.stdout.write(`${entry.date} [${entry.id}] ${entry.title} (${entry.items.length})\n`);
      }
    }
  }
}
