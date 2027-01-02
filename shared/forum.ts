// =============================================================================
// Discussion Forum — Shared Domain Contracts, Validation & XSS Sanitization
// =============================================================================
// Zero external dependencies. Used by server, React client, and unit tests.
// Never exposes raw email addresses or Firebase UIDs in public forum payloads.

export type ForumCategory =
  | 'cpp-help'
  | 'algorithms'
  | 'study-notes'
  | 'show-and-tell'
  | 'bug-reports'
  | 'khmer-cs'
  | 'general';

export type ForumSort = 'recent' | 'top' | 'unsolved' | 'with_code';

export interface ForumCategoryMeta {
  id: ForumCategory;
  label: string;
  shortLabel: string;
  description: string;
}

export const FORUM_CATEGORIES: readonly ForumCategoryMeta[] = [
  {
    id: 'cpp-help',
    label: 'C++ Help',
    shortLabel: 'C++ Help',
    description: 'Compiler errors, pointers, STL containers, and language questions.',
  },
  {
    id: 'algorithms',
    label: 'Algorithms',
    shortLabel: 'Algorithms',
    description: 'Data structures, Big-O analysis, dynamic programming, and contest problems.',
  },
  {
    id: 'study-notes',
    label: 'Study Notes',
    shortLabel: 'Notes',
    description:
      'Share Markdown study notes, PDF takeaways, algorithm summaries, and course questions alongside runnable C++.',
  },
  {
    id: 'show-and-tell',
    label: 'Show & Tell',
    shortLabel: 'Show & Tell',
    description: 'Share runnable snippets, demos, and mini-projects built in the studio.',
  },
  {
    id: 'bug-reports',
    label: 'Bug Reports',
    shortLabel: 'Bugs',
    description: 'Report reproducible compiler, debugger, or IDE issues.',
  },
  {
    id: 'khmer-cs',
    label: 'Khmer CS',
    shortLabel: 'Khmer CS',
    description: 'Cambodian CS learners — discuss C++, algorithms, and coursework in Khmer or English.',
  },
  {
    id: 'general',
    label: 'General',
    shortLabel: 'General',
    description: 'Study tips, toolchain discussion, and community announcements.',
  },
] as const;

export const FORUM_SORT_OPTIONS: readonly { id: ForumSort; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'top', label: 'Top' },
  { id: 'unsolved', label: 'Unsolved' },
  { id: 'with_code', label: 'With Code' },
] as const;

const CATEGORY_SET: ReadonlySet<string> = new Set(FORUM_CATEGORIES.map((c) => c.id));
const SORT_SET: ReadonlySet<string> = new Set(FORUM_SORT_OPTIONS.map((s) => s.id));

// Validation & anti-abuse bounds
export const FORUM_TITLE_MIN_LENGTH = 4;
export const FORUM_TITLE_MAX_LENGTH = 140;
export const FORUM_BODY_MIN_LENGTH = 10;
export const FORUM_BODY_MAX_LENGTH = 8_000;
export const FORUM_REPLY_MIN_LENGTH = 2;
export const FORUM_REPLY_MAX_LENGTH = 4_000;
export const FORUM_AUTHOR_NAME_MAX_LENGTH = 40;
export const FORUM_SNIPPET_MAX_CODE_LENGTH = 16_000;
export const FORUM_SNIPPET_MAX_FILENAME_LENGTH = 80;
export const FORUM_SNIPPET_MAX_LANGUAGE_LENGTH = 32;
export const FORUM_MAX_TAGS = 4;
export const FORUM_TAG_MAX_LENGTH = 24;
export const FORUM_MAX_THREADS = 500;
export const FORUM_MAX_REPLIES_PER_THREAD = 150;
export const FORUM_MAX_WRITE_PAYLOAD_BYTES = 48 * 1024; // 48 KB

// Retention & storage-pressure policy: user messages auto-clear weekly, and are
// evicted early whenever the Backblaze B2 / R2 bucket nears its free-tier safety cap
// (workspace backups always take priority over forum chatter).
export const FORUM_RETENTION_DAYS = 7;
export const FORUM_RETENTION_MS = FORUM_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const FORUM_STORAGE_PRUNE_THRESHOLD_RATIO = 0.85;
export const FORUM_STORE_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB forum JSON ceiling

export interface ForumSnippet {
  fileName: string;
  language: string;
  code: string;
}

export interface ForumViewerInfo {
  authenticated: boolean;
  canPost: boolean;
  authorId: string | null;
  displayName: string | null;
  isOwner: boolean;
  publicCloudMode: boolean;
}

export interface ForumReply {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorIsOwner: boolean;
  body: string;
  snippet: ForumSnippet | null;
  upvoteCount: number;
  viewerHasUpvoted: boolean;
  isAccepted: boolean;
  createdAt: number;
}

export interface ForumThreadSummary {
  id: string;
  title: string;
  excerpt: string;
  category: ForumCategory;
  tags: string[];
  authorId: string;
  authorName: string;
  authorIsOwner: boolean;
  hasSnippet: boolean;
  snippetLanguage: string | null;
  snippetFileName: string | null;
  upvoteCount: number;
  viewerHasUpvoted: boolean;
  replyCount: number;
  solved: boolean;
  acceptedReplyId: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ForumThreadDetail extends ForumThreadSummary {
  body: string;
  snippet: ForumSnippet | null;
  replies: ForumReply[];
}

export interface ForumRetentionInfo {
  maxAgeDays: number;
  /** True when the most recent automatic clear was triggered by storage pressure. */
  storagePressureCleared: boolean;
  /** ISO timestamp of the most recent automatic clear, or null if none has occurred. */
  lastClearedAt: string | null;
}

export interface ForumListResponse {
  threads: ForumThreadSummary[];
  total: number;
  categoryCounts: Record<ForumCategory, number>;
  viewer: ForumViewerInfo;
  retention?: ForumRetentionInfo;
}

export interface ForumThreadDetailResponse {
  thread: ForumThreadDetail;
  viewer: ForumViewerInfo;
}

export interface CreateForumThreadInput {
  title: string;
  body: string;
  category: ForumCategory;
  tags?: string[];
  snippet?: ForumSnippet | null;
  authorName?: string;
}

export interface CreateForumReplyInput {
  body: string;
  snippet?: ForumSnippet | null;
  authorName?: string;
}

export interface ForumUpvoteResponse {
  threadId: string;
  replyId?: string;
  upvoteCount: number;
  viewerHasUpvoted: boolean;
}

export type ForumValidationResult<T> = { ok: true; data: T } | { ok: false; error: string };

const ID_RE = /^[A-Za-z0-9_-]{3,80}$/;
const LANGUAGE_RE = /^[a-z0-9][a-z0-9_+-]{0,31}$/i;
const SENSITIVE_FILENAME_RE = /^(?:\.env(?:\..+)?|.*\.(?:pem|key|p12|pfx|jks|keystore))$/i;

// Dangerous HTML / XSS patterns outside fenced code blocks.
// Carefully scoped so legitimate C++ syntax (`#include <iostream>`, `std::vector<int>`,
// `template<typename T>`, `a < b && c > d`) is never falsely flagged.
const DANGEROUS_HTML_TAG_RE =
  /<\s*\/?\s*(?:script|iframe|object|embed|applet|form|input|button|textarea|select|style|link|meta|base|svg|math|frame|frameset|video|audio|source|marquee)\b/i;
const DANGEROUS_HTML_ATTR_RE =
  /<\s*[a-z][a-z0-9-]*\b[^>]*\b(?:on[a-z]{2,20}|srcdoc|formaction)\s*=/i;
const DANGEROUS_IMG_OR_ANCHOR_RE =
  /<\s*(?:img|a)\b[^>]*\b(?:src|href)\s*=\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)/i;
const DANGEROUS_URI_SCHEME_RE =
  /(?:^|[\s([<'"])(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i;

export function isValidForumCategory(value: unknown): value is ForumCategory {
  return typeof value === 'string' && CATEGORY_SET.has(value);
}

export function isValidForumSort(value: unknown): value is ForumSort {
  return typeof value === 'string' && SORT_SET.has(value);
}

export function isValidForumId(value: unknown): value is string {
  return typeof value === 'string' && ID_RE.test(value.trim());
}

/**
 * Strips control characters (preserving `\n` and `\t` when multiline) and normalizes line endings.
 */
export function sanitizeForumText(raw: string, options?: { multiline?: boolean }): string {
  const multiline = options?.multiline ?? true;
  const normalized = raw.replace(/\r\n?/g, '\n');
  if (multiline) {
    return normalized
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim();
  }
  return normalized
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeForumDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = sanitizeForumText(raw, { multiline: false })
    .replace(/[<>]/g, '')
    .slice(0, FORUM_AUTHOR_NAME_MAX_LENGTH)
    .trim();
  return cleaned;
}

/**
 * Strips triple-backtick fenced code blocks so prose XSS checks do not reject
 * code examples (e.g., HTML examples inside ```html ... ``` blocks, which are
 * rendered strictly as escaped text nodes).
 */
function stripFencedCodeBlocks(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '\n[code]\n');
}

/**
 * Returns true if the input contains raw HTML/script/XSS injection vectors.
 * Safe for C++ angle brackets (`#include <iostream>`, `vector<int>`).
 */
export function containsUnsafeHtmlOrXss(
  text: string,
  options?: { allowFencedCode?: boolean }
): boolean {
  const inspectable = options?.allowFencedCode ? stripFencedCodeBlocks(text) : text;
  if (DANGEROUS_HTML_TAG_RE.test(inspectable)) return true;
  if (DANGEROUS_HTML_ATTR_RE.test(inspectable)) return true;
  if (DANGEROUS_IMG_OR_ANCHOR_RE.test(inspectable)) return true;
  if (DANGEROUS_URI_SCHEME_RE.test(inspectable)) return true;
  return false;
}

export function buildForumExcerpt(body: string, maxLength = 180): string {
  const stripped = body
    .replace(/```[\s\S]*?```/g, ' [code snippet] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[>\-*+]\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*(?:---+|\*\*\*+|___+)\s*$/gm, ' ')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length <= maxLength) {
    return stripped;
  }
  return `${stripped.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function sanitizeForumTags(raw: unknown): ForumValidationResult<string[]> {
  if (raw === undefined || raw === null) {
    return { ok: true, data: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Tags must be an array of strings.' };
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'Each tag must be a string.' };
    }
    const cleaned = sanitizeForumText(item, { multiline: false })
      .toLowerCase()
      .replace(/[^a-z0-9#+._-]/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, FORUM_TAG_MAX_LENGTH);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    unique.push(cleaned);
    if (unique.length >= FORUM_MAX_TAGS) break;
  }
  return { ok: true, data: unique };
}

export function validateForumSnippet(raw: unknown): ForumValidationResult<ForumSnippet | null> {
  if (raw === undefined || raw === null) {
    return { ok: true, data: null };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Snippet must be an object with fileName, language, and code.' };
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.fileName !== 'string' || typeof rec.language !== 'string' || typeof rec.code !== 'string') {
    return { ok: false, error: 'Snippet requires string fileName, language, and code fields.' };
  }

  const fileName = sanitizeForumText(rec.fileName, { multiline: false });
  if (
    !fileName ||
    fileName.length > FORUM_SNIPPET_MAX_FILENAME_LENGTH ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('<') ||
    fileName.includes('>')
  ) {
    return { ok: false, error: 'Invalid snippet file name.' };
  }
  if (SENSITIVE_FILENAME_RE.test(fileName)) {
    return { ok: false, error: 'Sensitive files (.env, keys, certificates) cannot be attached.' };
  }

  const language = sanitizeForumText(rec.language, { multiline: false }).toLowerCase();
  if (!LANGUAGE_RE.test(language) || language.length > FORUM_SNIPPET_MAX_LANGUAGE_LENGTH) {
    return { ok: false, error: 'Invalid snippet language identifier.' };
  }

  const code = rec.code
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (code.trim().length === 0) {
    return { ok: false, error: 'Attached code snippet cannot be empty.' };
  }
  if (code.length > FORUM_SNIPPET_MAX_CODE_LENGTH) {
    return {
      ok: false,
      error: `Attached code snippet must be ${FORUM_SNIPPET_MAX_CODE_LENGTH.toLocaleString()} characters or fewer.`,
    };
  }

  return {
    ok: true,
    data: {
      fileName,
      language,
      code,
    },
  };
}

export function validateCreateThreadInput(raw: unknown): ForumValidationResult<CreateForumThreadInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Thread payload must be a JSON object.' };
  }
  const rec = raw as Record<string, unknown>;

  if (typeof rec.title !== 'string') {
    return { ok: false, error: 'Thread title is required.' };
  }
  const title = sanitizeForumText(rec.title, { multiline: false });
  if (title.length < FORUM_TITLE_MIN_LENGTH) {
    return { ok: false, error: `Title must be at least ${FORUM_TITLE_MIN_LENGTH} characters.` };
  }
  if (title.length > FORUM_TITLE_MAX_LENGTH) {
    return { ok: false, error: `Title must be ${FORUM_TITLE_MAX_LENGTH} characters or fewer.` };
  }
  if (containsUnsafeHtmlOrXss(title, { allowFencedCode: false })) {
    return { ok: false, error: 'Raw HTML, scripts, or unsafe links are not allowed in thread titles.' };
  }

  if (typeof rec.body !== 'string') {
    return { ok: false, error: 'Thread body is required.' };
  }
  const body = sanitizeForumText(rec.body, { multiline: true });
  if (body.length < FORUM_BODY_MIN_LENGTH) {
    return { ok: false, error: `Body must be at least ${FORUM_BODY_MIN_LENGTH} characters.` };
  }
  if (body.length > FORUM_BODY_MAX_LENGTH) {
    return { ok: false, error: `Body must be ${FORUM_BODY_MAX_LENGTH.toLocaleString()} characters or fewer.` };
  }
  if (containsUnsafeHtmlOrXss(body, { allowFencedCode: true })) {
    return { ok: false, error: 'Raw HTML, scripts, or unsafe links are not allowed in thread content.' };
  }

  if (!isValidForumCategory(rec.category)) {
    return { ok: false, error: 'Invalid forum category.' };
  }

  const tagsResult = sanitizeForumTags(rec.tags);
  if (!tagsResult.ok) return tagsResult;

  const snippetResult = validateForumSnippet(rec.snippet);
  if (!snippetResult.ok) return snippetResult;

  const authorName = sanitizeForumDisplayName(rec.authorName);

  return {
    ok: true,
    data: {
      title,
      body,
      category: rec.category,
      tags: tagsResult.data,
      snippet: snippetResult.data,
      ...(authorName ? { authorName } : {}),
    },
  };
}

export function validateCreateReplyInput(raw: unknown): ForumValidationResult<CreateForumReplyInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Reply payload must be a JSON object.' };
  }
  const rec = raw as Record<string, unknown>;

  if (typeof rec.body !== 'string') {
    return { ok: false, error: 'Reply body is required.' };
  }
  const body = sanitizeForumText(rec.body, { multiline: true });
  if (body.length < FORUM_REPLY_MIN_LENGTH) {
    return { ok: false, error: `Reply must be at least ${FORUM_REPLY_MIN_LENGTH} characters.` };
  }
  if (body.length > FORUM_REPLY_MAX_LENGTH) {
    return { ok: false, error: `Reply must be ${FORUM_REPLY_MAX_LENGTH.toLocaleString()} characters or fewer.` };
  }
  if (containsUnsafeHtmlOrXss(body, { allowFencedCode: true })) {
    return { ok: false, error: 'Raw HTML, scripts, or unsafe links are not allowed in replies.' };
  }

  const snippetResult = validateForumSnippet(rec.snippet);
  if (!snippetResult.ok) return snippetResult;

  const authorName = sanitizeForumDisplayName(rec.authorName);

  return {
    ok: true,
    data: {
      body,
      snippet: snippetResult.data,
      ...(authorName ? { authorName } : {}),
    },
  };
}
