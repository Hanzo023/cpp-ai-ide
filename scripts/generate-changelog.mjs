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

const DEFAULT_COMMIT_LIMIT = 100;
const BASE_VERSION = '2.1.0';
const VERSION_ANCHOR_SHA = 'e7e5c3b';
// Deterministic commit-SHA milestone anchors (7-char prefix for `git log %h` and
// GitHub REST API `sha.slice(0, 7)` parity). Never query local `git tag` so
// Docker/Render `--fetch-github` builds match local builds identically and stay
// stable as older commits roll past GitHub's `per_page=100` cap.
const HISTORICAL_MILESTONE_ANCHORS = new Map([
  // 1.0.x era (pre-c6977cb)
  ['db91c80', { major: 1, minor: 0, patch: 0 }], // 2026-11-03 initial commit
  ['1de4bb1', { major: 1, minor: 0, patch: 1 }], // 2026-11-06 pre-tag patch
  ['25bd921', { major: 1, minor: 0, patch: 2 }], // 2026-11-07 pre-tag patch
  ['6ccad70', { major: 1, minor: 0, patch: 9 }], // 2026-11-09 tag v1.0.9-apk
  ['cab8822', { major: 1, minor: 0, patch: 11 }], // 2026-11-10 tag v1.0.11-apk
  ['65789ea', { major: 1, minor: 0, patch: 12 }], // 2026-11-11 untagged mobile fix
  ['ceb0947', { major: 1, minor: 0, patch: 25 }], // 2026-11-13 tag v1.0.25-apk
  ['63ec94e', { major: 1, minor: 0, patch: 26 }], // 2026-11-20 tag v1.0.26-apk
  // 2.0.x era (c6977cb..fd1b8a2, pre-2.0.11)
  ['c6977cb', { major: 2, minor: 0, patch: 0 }], // 2026-12-04 package.json 2.0.0
  ['79bdd6e', { major: 2, minor: 0, patch: 1 }], // 2026-12-17 Render/GCC 12/PCH
  ['266821c', { major: 2, minor: 0, patch: 2 }], // 2026-12-20 GDB probing/lifecycle
  ['fd1b8a2', { major: 2, minor: 0, patch: 3 }], // 2026-12-21 mobile Monaco keyboard
]);
// Release eras >= 2.0.11 hold their curated release version instead of bumping per date.
const HOLD_RELEASE_ANCHORS = new Map([
  ['c288a49', { major: 2, minor: 0, patch: 11 }], // 2026-12-22 package.json 2.0.11
  ['5b06b90', { major: 2, minor: 1, patch: 0 }], // 2026-12-26 start of 2.1.0 era
]);
// Explicit post-anchor version pins; later commits continue counting from the pinned version.
const POST_ANCHOR_VERSION_PINS = new Map([
  ['8cf1dd1', { major: 3, minor: 2, patch: 1 }], // fix(debug): cloud WebSocket handshake retry
  ['b3f79c6', { major: 3, minor: 2, patch: 2 }], // fix(apk): hosted backend default
  ['ceb15f6', { major: 3, minor: 3, patch: 1 }], // feat(v3.3.1): closed-loop GCC repair agent & evals
  ['5a34d95', { major: 3, minor: 3, patch: 2 }], // hotfix(mobile): compact mobile AI panel & collapsible key guide
  ['a118c0d', { major: 3, minor: 3, patch: 4 }], // fix(announcements): allow stacking up to 3 active notices
  ['3672d49', { major: 3, minor: 3, patch: 7 }], // fix(debug,ui): harden g++ toolchain probe recovery & Softglass Settings UI
  // Pin the v3.4.0 feature swarm commits to 3.4.0 so they collapse cleanly into the curated v3.4.0 release card
  ['1bf1b5c', { major: 3, minor: 4, patch: 0 }], // feat(compiler): optimization, ASan/UBSan sanitizer controls
  ['07bfdec', { major: 3, minor: 4, patch: 0 }], // feat(tests,ai): multi-case test runner & AI slash commands
  ['4ee6044', { major: 3, minor: 4, patch: 0 }], // feat(share,pwa,perf): permalinks, templates, offline SW, lazy modals
  ['41bfdd2', { major: 3, minor: 4, patch: 0 }], // feat(forum): Drafting Slate discussion forum with runnable snippets
  ['0af1254', { major: 3, minor: 4, patch: 0 }], // chore(integration): wire compiler flags & boilerplate
  ['28757fa', { major: 3, minor: 4, patch: 0 }], // feat(forum): 7-day auto-clear & Backblaze B2 capacity pruning
]);
const HOLD_RELEASE_FLOOR = { major: 2, minor: 0, patch: 11 };
const HOTFIX_RE = /^(?:hotfix(?:\([^)]*\))?!?:|fix(?:\([^)]*\))?!?:\s*hotfix\b)|\[hotfix\]/i;
const VERSION_MARKER_RE = /\[v(\d+)\.(\d+)\.(\d+)\]/i;
const VERSION_MARKER_STRIP_RE = /\s*\[v\d+\.\d+\.\d+\]\s*/gi;
const RELEASE_SUBJECT_RE = /\b(?:ship|release|align|bump(?:\s+version)?\s+to)\b.*?\bv(\d+)\.(\d+)\.(\d+)\b/i;
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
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
  ['hotfix', 'fix'],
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
  const withoutTag = rawText
    .replace(RELEASE_TAG_STRIP_RE, ' ')
    .replace(VERSION_MARKER_STRIP_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

function parseSemverBase(rawVersion) {
  if (typeof rawVersion !== 'string') return { major: 2, minor: 1, patch: 0 };
  const match = SEMVER_RE.exec(rawVersion.trim());
  if (!match) return { major: 2, minor: 1, patch: 0 };
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function formatSemver(ver) {
  return `${ver.major}.${ver.minor}.${ver.patch}`;
}

function extractReleaseMarker(subject) {
  const bracketMatch = VERSION_MARKER_RE.exec(subject);
  if (bracketMatch) {
    return {
      major: Number(bracketMatch[1]),
      minor: Number(bracketMatch[2]),
      patch: Number(bracketMatch[3]),
    };
  }
  const subjectMatch = RELEASE_SUBJECT_RE.exec(subject);
  if (subjectMatch) {
    return {
      major: Number(subjectMatch[1]),
      minor: Number(subjectMatch[2]),
      patch: Number(subjectMatch[3]),
    };
  }
  return null;
}

function compareSemverDesc(aStr, bStr) {
  const aMatch = SEMVER_RE.exec(String(aStr ?? '').trim());
  const bMatch = SEMVER_RE.exec(String(bStr ?? '').trim());
  if (!aMatch && !bMatch) return 0;
  if (!aMatch) return 1;
  if (!bMatch) return -1;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(bMatch[i]) - Number(aMatch[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

function bumpSemver(ver, subject) {
  const markerMatch = VERSION_MARKER_RE.exec(subject);
  if (markerMatch) {
    return {
      major: Number(markerMatch[1]),
      minor: Number(markerMatch[2]),
      patch: Number(markerMatch[3]),
    };
  }
  if (HOTFIX_RE.test(subject)) {
    return { major: ver.major, minor: ver.minor, patch: ver.patch + 1 };
  }
  return { major: ver.major, minor: ver.minor + 1, patch: 0 };
}

function matchesAnchorSha(shortSha, anchorSha) {
  if (!shortSha || !anchorSha) return false;
  const a = shortSha.trim().toLowerCase();
  const b = anchorSha.trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

function compareSemverObjects(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

function lookupShaAnchor(shortSha, anchorMap) {
  if (!shortSha) return null;
  for (const [prefix, ver] of anchorMap) {
    if (matchesAnchorSha(shortSha, prefix)) return ver;
  }
  return null;
}

function isHoldReleaseVersion(ver) {
  return compareSemverObjects(ver, HOLD_RELEASE_FLOOR) >= 0;
}

function assignHistoricalVersions(commits, anchorIndex, versionsBySha, baseVersion) {
  const histStart = commits.length - 1;
  const histEnd = anchorIndex + 1;
  if (histStart < histEnd) return;

  let hasAnyHistoricalSeed = false;
  let oldestSeed = null;
  let firstHoldIndex = -1;

  for (let i = histStart; i >= histEnd; i -= 1) {
    const commit = commits[i];
    const sha = commit?.shortSha;
    const subject = commit?.subject ?? '';
    const holdAnchor = lookupShaAnchor(sha, HOLD_RELEASE_ANCHORS);
    const milestoneAnchor = lookupShaAnchor(sha, HISTORICAL_MILESTONE_ANCHORS);
    const subjectMarker = extractReleaseMarker(subject);

    const holdVer =
      holdAnchor ?? (subjectMarker && isHoldReleaseVersion(subjectMarker) ? subjectMarker : null);
    if (holdVer && firstHoldIndex === -1) {
      firstHoldIndex = i;
    }

    const seed = holdVer ?? milestoneAnchor ?? subjectMarker;
    if (seed) {
      hasAnyHistoricalSeed = true;
      if (!oldestSeed) oldestSeed = seed;
    }
  }

  if (!hasAnyHistoricalSeed || !oldestSeed) {
    const baseLabel = formatSemver(baseVersion);
    for (let i = histStart; i >= histEnd; i -= 1) {
      const sha = commits[i]?.shortSha;
      if (sha) versionsBySha.set(sha, baseLabel);
    }
    return;
  }

  // Pre-scan milestone anchors per ISO date before the first hold era so
  // same-day commits stay merged on one card even when author timestamps are
  // non-monotonic (e.g. 25bd921 on 2026-11-07 sits between 2026-11-09 commits).
  const preHoldEnd = firstHoldIndex === -1 ? histEnd : firstHoldIndex + 1;
  const dateMilestoneMap = new Map();
  for (let i = histStart; i >= preHoldEnd; i -= 1) {
    const commit = commits[i];
    const date = typeof commit?.date === 'string' && commit.date.length > 0 ? commit.date : null;
    if (!date) continue;
    const sha = commit?.shortSha;
    const milestoneAnchor = lookupShaAnchor(sha, HISTORICAL_MILESTONE_ANCHORS);
    const subjectMarker = extractReleaseMarker(commit?.subject ?? '');
    const ver =
      milestoneAnchor ??
      (subjectMarker && !isHoldReleaseVersion(subjectMarker) ? subjectMarker : null);
    if (!ver) continue;
    const existing = dateMilestoneMap.get(date);
    if (!existing || compareSemverObjects(ver, existing) > 0) {
      dateMilestoneMap.set(date, ver);
    }
  }

  const assignedDateVersions = new Map();
  let histCurrent = oldestSeed.major >= 2 ? { major: 1, minor: 0, patch: 0 } : { ...oldestSeed };
  let hasAssignedFirstPreHold = false;

  for (let i = histStart; i >= preHoldEnd; i -= 1) {
    const commit = commits[i];
    const sha = commit?.shortSha;
    const date = typeof commit?.date === 'string' && commit.date.length > 0 ? commit.date : null;
    let resolved;

    if (date && dateMilestoneMap.has(date)) {
      resolved = dateMilestoneMap.get(date);
      if (compareSemverObjects(resolved, histCurrent) > 0) {
        histCurrent = { ...resolved };
      }
      assignedDateVersions.set(date, resolved);
      hasAssignedFirstPreHold = true;
    } else if (date && assignedDateVersions.has(date)) {
      resolved = assignedDateVersions.get(date);
    } else {
      const directAnchor =
        lookupShaAnchor(sha, HISTORICAL_MILESTONE_ANCHORS) ??
        extractReleaseMarker(commit?.subject ?? '');
      if (directAnchor && !isHoldReleaseVersion(directAnchor)) {
        resolved = directAnchor;
        if (compareSemverObjects(resolved, histCurrent) > 0) {
          histCurrent = { ...resolved };
        }
        hasAssignedFirstPreHold = true;
      } else if (date) {
        if (hasAssignedFirstPreHold) {
          histCurrent = {
            major: histCurrent.major,
            minor: histCurrent.minor,
            patch: histCurrent.patch + 1,
          };
        }
        resolved = { ...histCurrent };
        assignedDateVersions.set(date, resolved);
        hasAssignedFirstPreHold = true;
      } else {
        resolved = { ...histCurrent };
      }
    }

    if (sha) versionsBySha.set(sha, formatSemver(resolved));
  }

  if (firstHoldIndex !== -1) {
    let holdCurrent = histCurrent;
    for (let i = firstHoldIndex; i >= histEnd; i -= 1) {
      const commit = commits[i];
      const sha = commit?.shortSha;
      const holdAnchor = lookupShaAnchor(sha, HOLD_RELEASE_ANCHORS);
      const subjectMarker = extractReleaseMarker(commit?.subject ?? '');
      if (holdAnchor) {
        holdCurrent = holdAnchor;
      } else if (subjectMarker && isHoldReleaseVersion(subjectMarker)) {
        holdCurrent = subjectMarker;
      }
      if (sha) versionsBySha.set(sha, formatSemver(holdCurrent));
    }
  }
}

/**
 * Pure version calculator walking newest-first non-merge commits from an anchor
 * commit (`e7e5c3b` = `2.1.0`) or the oldest explicit release marker.
 *
 * Pre-anchor `1.0.x` and `2.0.x` history resolves uniquely per ISO date using
 * deterministic SHA milestone anchors (falling back to `+0.0.1` per distinct
 * unanchored date), while curated release eras (`>= 2.0.11`) hold their
 * release version. Post-anchor commits bump minor (`+0.1.0`, patch -> 0),
 * bump patch (`+0.0.1`) on `hotfix` subjects, and reset on `[vX.Y.Z]` markers.
 * Returns `null` when neither anchor nor release marker is present.
 */
export function computeCommitVersions(commits, options = {}) {
  const baseVersion =
    typeof options.baseVersion === 'string' && SEMVER_RE.test(options.baseVersion.trim())
      ? options.baseVersion.trim()
      : BASE_VERSION;
  const anchorSha =
    typeof options.anchorSha === 'string' && options.anchorSha.trim().length > 0
      ? options.anchorSha.trim()
      : VERSION_ANCHOR_SHA;

  if (!Array.isArray(commits) || commits.length === 0) return null;

  const anchorIndex = commits.findIndex((c) => matchesAnchorSha(c?.shortSha, anchorSha));
  const versionsBySha = new Map();
  let startIndex = anchorIndex;
  let current = parseSemverBase(baseVersion);

  if (anchorIndex !== -1) {
    assignHistoricalVersions(commits, anchorIndex, versionsBySha, current);
    const anchorShaValue = commits[anchorIndex]?.shortSha;
    if (anchorShaValue) versionsBySha.set(anchorShaValue, formatSemver(current));
  } else {
    // Fallback when anchor rolled off a shallow history: seed from oldest explicit [vX.Y.Z] marker
    // (or release-subject marker if no bracket marker exists).
    let oldestMarkerIndex = -1;
    let oldestMarker = null;
    for (let i = commits.length - 1; i >= 0; i -= 1) {
      const subject = commits[i]?.subject ?? '';
      if (VERSION_MARKER_RE.test(subject)) {
        oldestMarkerIndex = i;
        oldestMarker = extractReleaseMarker(subject);
        break;
      }
    }
    if (oldestMarkerIndex === -1) {
      for (let i = commits.length - 1; i >= 0; i -= 1) {
        const marker = extractReleaseMarker(commits[i]?.subject ?? '');
        if (marker) {
          oldestMarkerIndex = i;
          oldestMarker = marker;
          break;
        }
      }
    }
    if (oldestMarkerIndex === -1 || !oldestMarker) return null;
    startIndex = oldestMarkerIndex;
    current = oldestMarker;
    const markerLabel = formatSemver(current);
    for (let i = oldestMarkerIndex; i < commits.length; i += 1) {
      const sha = commits[i]?.shortSha;
      if (sha) versionsBySha.set(sha, markerLabel);
    }
  }

  // Walk chronologically forward (startIndex - 1 -> 0) in log order so rebases
  // with non-monotonic author timestamps still compute identical versions.
  for (let i = startIndex - 1; i >= 0; i -= 1) {
    const commit = commits[i];
    const pin = lookupShaAnchor(commit?.shortSha, POST_ANCHOR_VERSION_PINS);
    current = pin ? { ...pin } : bumpSemver(current, commit?.subject ?? '');
    if (commit?.shortSha) {
      versionsBySha.set(commit.shortSha, formatSemver(current));
    }
  }

  return versionsBySha;
}

/**
 * Pure parser converting formatted `git log --format=%h%x1f%aI%x1f%s%x1e`
 * output into newest-first `ChangelogEntry` blocks grouped by ISO date.
 */
export function parseGitCommitsToChangelogEntries(rawLog, options = {}) {
  if (typeof rawLog !== 'string' || rawLog.trim().length === 0) return [];

  const fallbackVersion =
    typeof options.version === 'string' && options.version.trim().length > 0
      ? options.version.trim()
      : BASE_VERSION;

  const allCommits = [];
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

    const parsedTime = Date.parse(authorIso);
    const timestamp = Number.isNaN(parsedTime) ? 0 : parsedTime;

    allCommits.push({ shortSha, date, timestamp, subject });
  }

  if (allCommits.length === 0) return [];

  // Compute versions over ALL non-merge commits (including chore/docs/ci/test)
  // before filtering display items so every commit counts toward the version.
  const versionsBySha = computeCommitVersions(allCommits, {
    baseVersion: options.baseVersion ?? BASE_VERSION,
    anchorSha: options.anchorSha ?? VERSION_ANCHOR_SHA,
  });

  // Group by (date, version) so no card ever mixes commits from different releases.
  const groups = new Map();
  for (let orderIndex = 0; orderIndex < allCommits.length; orderIndex += 1) {
    const commit = allCommits[orderIndex];
    const classified = classifyCommit(commit.subject);
    if (!classified) continue;

    const commitVersion = versionsBySha?.get(commit.shortSha) ?? fallbackVersion;
    const groupKey = `${commit.date}::${commitVersion}`;

    let group = groups.get(groupKey);
    if (!group) {
      group = {
        date: commit.date,
        version: commitVersion,
        firstOrderIndex: orderIndex,
        commits: [],
      };
      groups.set(groupKey, group);
    }

    group.commits.push({
      shortSha: commit.shortSha,
      orderIndex,
      ...classified,
    });
  }

  const sortedGroups = Array.from(groups.values()).sort((a, b) => {
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    const versionDiff = compareSemverDesc(a.version, b.version);
    if (versionDiff !== 0) return versionDiff;
    return a.firstOrderIndex - b.firstOrderIndex;
  });

  const entries = [];

  for (const group of sortedGroups) {
    const { date, version: entryVersion, commits } = group;
    // Keep newest commit first in git log order so `id` is deterministic even across rebases.
    commits.sort((a, b) => a.orderIndex - b.orderIndex);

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
      version: entryVersion,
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
      : BASE_VERSION;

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
      : BASE_VERSION;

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
