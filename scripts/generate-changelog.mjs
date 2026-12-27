// =============================================================================
// Automatic Git-Commit Changelog Generator (Pure Helper + CLI)
// =============================================================================
// Parses recent non-merge Conventional Commits into ChangelogEntry blocks
// grouped by ISO date (newest-first). Gracefully returns [] if .git is missing
// (e.g. inside .dockerignore'd Docker builds).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_COMMIT_LIMIT = 40;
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

/**
 * Loads recent non-merge commits from git and parses them into ChangelogEntry[].
 * Always returns [] cleanly when git or `.git` metadata is unavailable.
 */
export function loadGitChangelogEntries(options = {}) {
  const cwd = options.cwd ?? process.cwd();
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

const isMainModule = (() => {
  try {
    if (!process.argv[1]) return false;
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMainModule) {
  const entries = loadGitChangelogEntries();
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(entries));
  } else if (entries.length === 0) {
    process.stdout.write('No git changelog entries available.\n');
  } else {
    for (const entry of entries) {
      process.stdout.write(`${entry.date} [${entry.id}] ${entry.title} (${entry.items.length})\n`);
    }
  }
}
