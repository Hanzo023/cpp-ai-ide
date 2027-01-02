import type React from 'react';
import { useState } from 'react';
import { Check, Copy, FileCode2, Play } from 'lucide-react';
import type { ForumSnippet } from '@shared/forum';

// =============================================================================
// Safe Markdown & Snippet Card Primitives (Zero dangerouslySetInnerHTML)
// =============================================================================

const RUNNABLE_EXT_BY_LANG: Record<string, { ext: string; normalized: string }> = {
  cpp: { ext: 'cpp', normalized: 'cpp' },
  'c++': { ext: 'cpp', normalized: 'cpp' },
  cc: { ext: 'cpp', normalized: 'cpp' },
  cxx: { ext: 'cpp', normalized: 'cpp' },
  c: { ext: 'c', normalized: 'c' },
  py: { ext: 'py', normalized: 'python' },
  python: { ext: 'py', normalized: 'python' },
  js: { ext: 'js', normalized: 'javascript' },
  javascript: { ext: 'js', normalized: 'javascript' },
  ts: { ext: 'ts', normalized: 'typescript' },
  typescript: { ext: 'ts', normalized: 'typescript' },
  sql: { ext: 'sql', normalized: 'sql' },
  html: { ext: 'html', normalized: 'html' },
  pseudocode: { ext: 'pseudo', normalized: 'pseudocode' },
  pseudo: { ext: 'pseudo', normalized: 'pseudocode' },
  java: { ext: 'java', normalized: 'java' },
  go: { ext: 'go', normalized: 'go' },
  rust: { ext: 'rs', normalized: 'rust' },
  rs: { ext: 'rs', normalized: 'rust' },
};

export function formatForumRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const date = new Date(timestampMs);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function getAuthorMonogram(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'M';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export interface ForumSnippetCardProps {
  snippet: ForumSnippet;
  onOpenSnippet?: (fileName: string, language: string, code: string) => void;
  compact?: boolean;
}

export const ForumSnippetCard: React.FC<ForumSnippetCardProps> = ({
  snippet,
  onOpenSnippet,
  compact = false,
}) => {
  const [copied, setCopied] = useState(false);
  const lineCount = snippet.code.split('\n').length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      data-testid="forum-snippet-card"
      className="my-3 overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
    >
      <div className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2
            className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
            {snippet.fileName}
          </span>
          <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] uppercase leading-none text-[var(--text-muted)]">
            {snippet.language}
          </span>
          <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)] sm:inline">
            {lineCount} {lineCount === 1 ? 'line' : 'lines'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:min-h-[26px]"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[var(--status-success)]" strokeWidth={1.75} />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" strokeWidth={1.75} />
                <span>Copy</span>
              </>
            )}
          </button>

          {onOpenSnippet && (
            <button
              type="button"
              data-testid="forum-open-snippet-btn"
              onClick={() => onOpenSnippet(snippet.fileName, snippet.language, snippet.code)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-2.5 text-[11.5px] font-semibold text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] md:min-h-[26px]"
            >
              <Play className="h-3 w-3" strokeWidth={1.75} />
              <span>Open in IDE</span>
            </button>
          )}
        </div>
      </div>

      <pre
        className={`code-scroll overflow-x-auto p-3 font-mono text-[13px] leading-[1.55] tabular-nums text-[var(--text-primary)] ${
          compact ? 'max-h-[180px]' : 'max-h-[280px]'
        }`}
      >
        <code>{snippet.code}</code>
      </pre>
    </div>
  );
};

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1$2')
    .trim();
}

function slugifyHeading(raw: string): string {
  const slug = stripInlineMarkdown(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'section';
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches `code`, **bold**, *italic*, _italic_ (word-bounded), or [label](url)
  const tokenRe =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|(?<!\w)_[^_\n]+_(?!\w)|\[[^\]\n]+\]\(([^)\s]+)\))/g;
  let lastIdx = 0;
  let partIdx = 0;

  for (const match of text.matchAll(tokenRe)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIdx) {
      nodes.push(text.slice(lastIdx, matchIndex));
    }
    const token = match[0];
    const key = `${keyPrefix}-${partIdx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[12.5px] text-[var(--text-primary)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent)] underline decoration-[var(--accent)] underline-offset-2 hover:opacity-85"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }
    lastIdx = matchIndex + token.length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

type MarkdownSegment =
  | { kind: 'text'; value: string }
  | { kind: 'code'; language: string; code: string };

function splitFencedCode(source: string): MarkdownSegment[] {
  const normalized = source.replace(/\r\n?/g, '\n');
  const segments: MarkdownSegment[] = [];
  const fenceRe = /```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  let lastIdx = 0;

  for (const match of normalized.matchAll(fenceRe)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIdx) {
      segments.push({ kind: 'text', value: normalized.slice(lastIdx, matchIndex) });
    }
    segments.push({
      kind: 'code',
      language: (match[1] || 'text').toLowerCase(),
      code: match[2].replace(/\n$/, ''),
    });
    lastIdx = matchIndex + match[0].length;
  }

  if (lastIdx < normalized.length) {
    segments.push({ kind: 'text', value: normalized.slice(lastIdx) });
  }
  return segments;
}

type TableAlign = 'left' | 'center' | 'right';

export interface MarkdownHeading {
  level: number;
  text: string;
  id: string;
}

interface UnorderedListItem {
  id: string;
  text: string;
  checked: boolean | null;
}

interface TableCellItem {
  id: string;
  text: string;
  alignment: TableAlign;
}

interface TableRowItem {
  id: string;
  cells: TableCellItem[];
}

interface TextLineItem {
  id: string;
  text: string;
}

type MarkdownBlock =
  | { kind: 'code'; id: string; language: string; code: string }
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; rawText: string; text: string; id: string }
  | { kind: 'hr'; id: string }
  | { kind: 'table'; id: string; headers: TableCellItem[]; rows: TableRowItem[] }
  | { kind: 'blockquote'; id: string; lines: TextLineItem[] }
  | { kind: 'ul'; id: string; items: UnorderedListItem[] }
  | { kind: 'ol'; id: string; items: TextLineItem[] }
  | { kind: 'paragraph'; id: string; text: string };

const HEADING_RE = /^(#{1,4})\s+(.+?)\s*#*$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BLOCKQUOTE_RE = /^\s*>\s?(.*)$/;
const UNORDERED_ITEM_RE = /^\s*[-*+]\s+(.*)$/;
const TASK_ITEM_RE = /^\[([ xX])\]\s+(.*)$/;
const ORDERED_ITEM_RE = /^\s*\d+\.\s+(.*)$/;

function parseTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  const cells = parseTableCells(trimmed);
  if (cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) {
      alignments.push('center');
    } else if (endsColon) {
      alignments.push('right');
    } else {
      alignments.push('left');
    }
  }
  return alignments;
}

function isTableStart(lines: string[], idx: number): { headers: string[]; alignments: TableAlign[] } | null {
  if (idx + 1 >= lines.length) return null;
  if (!lines[idx].includes('|')) return null;
  const alignments = parseTableSeparator(lines[idx + 1]);
  if (!alignments) return null;
  const headers = parseTableCells(lines[idx]);
  if (headers.length !== alignments.length) return null;
  return { headers, alignments };
}

function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const segments = splitFencedCode(source);
  const blocks: MarkdownBlock[] = [];
  let headingIdx = 0;
  let blockSeq = 0;

  for (const segment of segments) {
    if (segment.kind === 'code') {
      blocks.push({
        kind: 'code',
        id: `md-code-${blockSeq++}`,
        language: segment.language,
        code: segment.code,
      });
      continue;
    }

    const lines = segment.value.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }

      // GFM pipe table (header + separator + 0+ body rows)
      const tableStart = isTableStart(lines, i);
      if (tableStart) {
        const tableId = `md-table-${blockSeq++}`;
        const colCount = tableStart.headers.length;
        const headers: TableCellItem[] = tableStart.headers.map((headerText, colIdx) => ({
          id: `${tableId}-h-${colIdx}`,
          text: headerText,
          alignment: tableStart.alignments[colIdx] ?? 'left',
        }));
        const rows: TableRowItem[] = [];
        let rowSeq = 0;
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const parsedRow = parseTableCells(lines[i]);
          const rowId = `${tableId}-r-${rowSeq++}`;
          const cells: TableCellItem[] = Array.from({ length: colCount }, (_, colIdx) => ({
            id: `${rowId}-c-${colIdx}`,
            text: parsedRow[colIdx] ?? '',
            alignment: tableStart.alignments[colIdx] ?? 'left',
          }));
          rows.push({ id: rowId, cells });
          i += 1;
        }
        blocks.push({
          kind: 'table',
          id: tableId,
          headers,
          rows,
        });
        continue;
      }

      // Headings (# through ####)
      const headingMatch = HEADING_RE.exec(line.trim());
      if (headingMatch) {
        const level = headingMatch[1].length as 1 | 2 | 3 | 4;
        const rawText = headingMatch[2].trim();
        const plainText = stripInlineMarkdown(rawText);
        const id = `heading-${slugifyHeading(rawText)}-${headingIdx++}`;
        blocks.push({ kind: 'heading', level, rawText, text: plainText, id });
        i += 1;
        continue;
      }

      // Horizontal rule (---, ***, ___)
      if (HR_RE.test(line)) {
        blocks.push({ kind: 'hr', id: `md-hr-${blockSeq++}` });
        i += 1;
        continue;
      }

      // Blockquote
      if (BLOCKQUOTE_RE.test(line)) {
        const quoteId = `md-quote-${blockSeq++}`;
        const quoteLines: TextLineItem[] = [];
        let lineSeq = 0;
        while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
          const m = BLOCKQUOTE_RE.exec(lines[i]);
          quoteLines.push({ id: `${quoteId}-l-${lineSeq++}`, text: m ? m[1] : '' });
          i += 1;
        }
        blocks.push({ kind: 'blockquote', id: quoteId, lines: quoteLines });
        continue;
      }

      // Unordered / task list
      if (UNORDERED_ITEM_RE.test(line)) {
        const listId = `md-ul-${blockSeq++}`;
        const items: UnorderedListItem[] = [];
        let itemSeq = 0;
        while (i < lines.length && UNORDERED_ITEM_RE.test(lines[i])) {
          const m = UNORDERED_ITEM_RE.exec(lines[i]);
          const itemBody = m ? m[1] : '';
          const taskMatch = TASK_ITEM_RE.exec(itemBody);
          if (taskMatch) {
            items.push({
              id: `${listId}-i-${itemSeq++}`,
              checked: taskMatch[1].toLowerCase() === 'x',
              text: taskMatch[2],
            });
          } else {
            items.push({ id: `${listId}-i-${itemSeq++}`, checked: null, text: itemBody });
          }
          i += 1;
        }
        blocks.push({ kind: 'ul', id: listId, items });
        continue;
      }

      // Ordered list
      if (ORDERED_ITEM_RE.test(line)) {
        const listId = `md-ol-${blockSeq++}`;
        const items: TextLineItem[] = [];
        let itemSeq = 0;
        while (i < lines.length && ORDERED_ITEM_RE.test(lines[i])) {
          const m = ORDERED_ITEM_RE.exec(lines[i]);
          items.push({ id: `${listId}-i-${itemSeq++}`, text: m ? m[1] : '' });
          i += 1;
        }
        blocks.push({ kind: 'ol', id: listId, items });
        continue;
      }

      // Paragraph: collect contiguous prose lines until blank line or another block opener
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !HEADING_RE.test(lines[i].trim()) &&
        !HR_RE.test(lines[i]) &&
        !BLOCKQUOTE_RE.test(lines[i]) &&
        !UNORDERED_ITEM_RE.test(lines[i]) &&
        !ORDERED_ITEM_RE.test(lines[i]) &&
        !isTableStart(lines, i)
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      if (paraLines.length > 0) {
        blocks.push({ kind: 'paragraph', id: `md-p-${blockSeq++}`, text: paraLines.join('\n') });
      }
    }
  }

  return blocks;
}

/**
 * Extracts deterministic Markdown headings (# through ####) outside fenced code blocks,
 * with anchor IDs matching the rendered `<ForumMarkdown />` DOM elements.
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeading[] {
  return parseMarkdownBlocks(markdown)
    .filter((block): block is Extract<MarkdownBlock, { kind: 'heading' }> => block.kind === 'heading')
    .map(({ level, text, id }) => ({ level, text, id }));
}

const ALIGN_CLASS_MAP: Record<TableAlign, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

export interface ForumMarkdownProps {
  content: string;
  onOpenSnippet?: (fileName: string, language: string, code: string) => void;
  variant?: 'forum' | 'editorial';
  fontFamily?: 'sans' | 'serif';
}

export const ForumMarkdown: React.FC<ForumMarkdownProps> = ({
  content,
  onOpenSnippet,
  variant = 'forum',
  fontFamily = 'sans',
}) => {
  const blocks = parseMarkdownBlocks(content);
  const isEditorial = variant === 'editorial';
  const measureClass = isEditorial ? 'max-w-[65ch]' : 'max-w-[68ch]';
  const containerClass = isEditorial
    ? `min-w-0 max-w-[65ch] space-y-3.5 text-[15px] leading-[1.75] text-[var(--text-primary)] break-words ${
        fontFamily === 'serif' ? 'font-serif' : 'font-sans'
      }`
    : 'min-w-0 space-y-2.5 text-[14.5px] leading-[1.58] text-[var(--text-primary)] break-words';

  return (
    <div className={containerClass}>
      {blocks.map((block) => {
        const key = block.id;

        if (block.kind === 'code') {
          const runnable = RUNNABLE_EXT_BY_LANG[block.language];
          const snippet: ForumSnippet = {
            fileName: runnable ? `forum_snippet.${runnable.ext}` : `snippet.txt`,
            language: runnable ? runnable.normalized : block.language || 'text',
            code: block.code,
          };
          return (
            <ForumSnippetCard
              key={`${key}-${block.language}`}
              snippet={snippet}
              onOpenSnippet={runnable ? onOpenSnippet : undefined}
            />
          );
        }

        if (block.kind === 'heading') {
          const inline = renderInlineMarkdown(block.rawText, key);
          if (block.level === 1) {
            return (
              <h1
                key={key}
                id={block.id}
                className={`${measureClass} scroll-mt-4 font-semibold tracking-[-0.02em] text-[var(--text-primary)] ${
                  isEditorial
                    ? 'border-b border-[var(--border-subtle)] pb-1.5 text-[22px] leading-[1.3]'
                    : 'pt-1 text-[18px] leading-[1.35]'
                }`}
              >
                {inline}
              </h1>
            );
          }
          if (block.level === 2) {
            return (
              <h2
                key={key}
                id={block.id}
                className={`${measureClass} scroll-mt-4 font-semibold tracking-[-0.015em] text-[var(--text-primary)] ${
                  isEditorial ? 'pt-2 text-[18px] leading-[1.35]' : 'pt-1 text-[16px] leading-[1.35]'
                }`}
              >
                {inline}
              </h2>
            );
          }
          if (block.level === 3) {
            return (
              <h3
                key={key}
                id={block.id}
                className={`${measureClass} scroll-mt-4 pt-1 font-semibold tracking-[-0.01em] text-[var(--text-primary)] ${
                  isEditorial ? 'text-[15.5px] leading-[1.4]' : 'text-[15px]'
                }`}
              >
                {inline}
              </h3>
            );
          }
          return (
            <h4
              key={key}
              id={block.id}
              className={`${measureClass} scroll-mt-4 pt-0.5 text-[14px] font-semibold text-[var(--text-secondary)]`}
            >
              {inline}
            </h4>
          );
        }

        if (block.kind === 'hr') {
          return (
            <hr
              key={key}
              className={`${measureClass} my-4 border-0 border-t border-[var(--border-subtle)]`}
            />
          );
        }

        if (block.kind === 'table') {
          return (
            <div
              key={key}
              className="my-3 w-full min-w-0 overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            >
              <table className="w-full border-collapse text-[13px] leading-[1.5]">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {block.headers.map((header) => (
                      <th
                        key={header.id}
                        scope="col"
                        className={`px-3 py-2 font-sans text-[12px] font-semibold text-[var(--text-primary)] ${
                          ALIGN_CLASS_MAP[header.alignment]
                        }`}
                      >
                        {renderInlineMarkdown(header.text, header.id)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {block.rows.map((row) => (
                    <tr key={row.id} className="bg-[var(--bg-surface)]">
                      {row.cells.map((cell) => (
                        <td
                          key={cell.id}
                          className={`px-3 py-2 align-top text-[var(--text-primary)] ${
                            ALIGN_CLASS_MAP[cell.alignment]
                          }`}
                        >
                          {renderInlineMarkdown(cell.text, cell.id)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.kind === 'blockquote') {
          return (
            <blockquote
              key={key}
              className={`${measureClass} border-l-2 border-[var(--border-strong)] pl-3 text-[var(--text-secondary)]`}
            >
              {block.lines.map((line) => (
                <p key={line.id}>{renderInlineMarkdown(line.text, line.id)}</p>
              ))}
            </blockquote>
          );
        }

        if (block.kind === 'ul') {
          const hasTaskItems = block.items.some((item) => item.checked !== null);
          if (hasTaskItems) {
            return (
              <ul key={key} className={`${measureClass} list-none space-y-1.5 pl-0 text-[var(--text-primary)]`}>
                {block.items.map((item) => {
                  const itemKey = item.id;
                  if (item.checked === null) {
                    return (
                      <li key={itemKey} className="flex items-start gap-2.5 pl-0.5">
                        <span
                          aria-hidden="true"
                          className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--text-muted)]"
                        />
                        <span className="min-w-0 flex-1">{renderInlineMarkdown(item.text, itemKey)}</span>
                      </li>
                    );
                  }
                  return (
                    <li key={itemKey} className="flex items-start gap-2.5">
                      <span className="relative mt-[0.22em] inline-flex h-4 w-4 shrink-0 items-center justify-center">
                        <input
                          type="checkbox"
                          checked={item.checked}
                          readOnly
                          disabled
                          aria-label={item.checked ? 'Completed task' : 'Incomplete task'}
                          className={`h-4 w-4 appearance-none rounded-[4px] border ${
                            item.checked
                              ? 'border-[var(--accent)] bg-[var(--accent)]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                          }`}
                        />
                        {item.checked && (
                          <Check
                            className="pointer-events-none absolute h-3 w-3 text-[var(--accent-fg)]"
                            strokeWidth={2.25}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <span
                        className={`min-w-0 flex-1 ${
                          item.checked ? 'text-[var(--text-secondary)] line-through' : ''
                        }`}
                      >
                        {renderInlineMarkdown(item.text, itemKey)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            );
          }

          return (
            <ul key={key} className={`${measureClass} list-disc space-y-1 pl-5 text-[var(--text-primary)]`}>
              {block.items.map((item) => (
                <li key={item.id}>{renderInlineMarkdown(item.text, item.id)}</li>
              ))}
            </ul>
          );
        }

        if (block.kind === 'ol') {
          return (
            <ol key={key} className={`${measureClass} list-decimal space-y-1 pl-5 text-[var(--text-primary)]`}>
              {block.items.map((item) => (
                <li key={item.id}>{renderInlineMarkdown(item.text, item.id)}</li>
              ))}
            </ol>
          );
        }

        return (
          <p key={key} className={`${measureClass} whitespace-pre-wrap`}>
            {renderInlineMarkdown(block.text, key)}
          </p>
        );
      })}
    </div>
  );
};
