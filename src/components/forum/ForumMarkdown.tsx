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
      className="my-3 overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-editor)]"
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
          <span className="shrink-0 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] uppercase leading-none text-[var(--text-muted)]">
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
            className="inline-flex min-h-[36px] md:min-h-[26px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[var(--status-success)]" strokeWidth={2} />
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
              className="inline-flex min-h-[36px] md:min-h-[26px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-2.5 text-[11.5px] font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]"
            >
              <Play className="h-3 w-3" strokeWidth={2} />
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

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches `code`, **bold**, *italic*, or [label](url)
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(([^)\s]+)\))/g;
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
          className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[12.5px] text-[var(--text-primary)]"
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
    } else if (token.startsWith('*') && token.endsWith('*')) {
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
            className="underline decoration-[var(--accent)] underline-offset-2 text-[var(--accent)] hover:opacity-85"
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
  const segments: MarkdownSegment[] = [];
  const fenceRe = /```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  let lastIdx = 0;

  for (const match of source.matchAll(fenceRe)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIdx) {
      segments.push({ kind: 'text', value: source.slice(lastIdx, matchIndex) });
    }
    segments.push({
      kind: 'code',
      language: (match[1] || 'text').toLowerCase(),
      code: match[2].replace(/\n$/, ''),
    });
    lastIdx = matchIndex + match[0].length;
  }

  if (lastIdx < source.length) {
    segments.push({ kind: 'text', value: source.slice(lastIdx) });
  }
  return segments;
}

export interface ForumMarkdownProps {
  content: string;
  onOpenSnippet?: (fileName: string, language: string, code: string) => void;
}

export const ForumMarkdown: React.FC<ForumMarkdownProps> = ({ content, onOpenSnippet }) => {
  const segments = splitFencedCode(content);
  let segmentOffset = 0;

  return (
    <div className="min-w-0 space-y-2.5 text-[14.5px] leading-[1.58] text-[var(--text-primary)] break-words">
      {segments.map((segment) => {
        const segKey = segmentOffset;
        segmentOffset += segment.kind === 'code' ? segment.code.length + 6 : segment.value.length;
        if (segment.kind === 'code') {
          const runnable = RUNNABLE_EXT_BY_LANG[segment.language];
          const snippet: ForumSnippet = {
            fileName: runnable ? `forum_snippet.${runnable.ext}` : `snippet.txt`,
            language: runnable ? runnable.normalized : segment.language || 'text',
            code: segment.code,
          };
          return (
            <ForumSnippetCard
              key={`code-${segKey}-${segment.language}`}
              snippet={snippet}
              onOpenSnippet={runnable ? onOpenSnippet : undefined}
            />
          );
        }

        const blocks = segment.value
          .split(/\n{2,}/)
          .map((b) => b.trim())
          .filter(Boolean);

        let blockOffset = 0;
        return blocks.map((block) => {
          const key = `txt-${segKey}-${blockOffset}`;
          blockOffset += block.length + 2;
          const lines = block.split('\n');

          // Heading (### or ##)
          if (lines.length === 1 && /^#{2,3}\s+/.test(lines[0])) {
            const headingText = lines[0].replace(/^#{2,3}\s+/, '');
            return (
              <h3
                key={key}
                className="max-w-[68ch] pt-1 text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
              >
                {renderInlineMarkdown(headingText, key)}
              </h3>
            );
          }

          // Blockquote
          if (lines.every((l) => l.trim().startsWith('>'))) {
            let lineOffset = 0;
            return (
              <blockquote
                key={key}
                className="max-w-[68ch] border-l-2 border-[var(--border-strong)] pl-3 text-[var(--text-secondary)]"
              >
                {lines.map((line) => {
                  const lineKey = `${key}-q-${lineOffset}`;
                  lineOffset += line.length + 1;
                  return (
                    <p key={lineKey}>{renderInlineMarkdown(line.replace(/^\s*>\s?/, ''), lineKey)}</p>
                  );
                })}
              </blockquote>
            );
          }

          // Unordered list
          if (lines.every((l) => /^\s*[-*+]\s+/.test(l))) {
            let lineOffset = 0;
            return (
              <ul key={key} className="max-w-[68ch] list-disc space-y-1 pl-5 text-[var(--text-primary)]">
                {lines.map((line) => {
                  const lineKey = `${key}-li-${lineOffset}`;
                  lineOffset += line.length + 1;
                  return (
                    <li key={lineKey}>
                      {renderInlineMarkdown(line.replace(/^\s*[-*+]\s+/, ''), lineKey)}
                    </li>
                  );
                })}
              </ul>
            );
          }

          // Ordered list
          if (lines.every((l) => /^\s*\d+\.\s+/.test(l))) {
            let lineOffset = 0;
            return (
              <ol key={key} className="max-w-[68ch] list-decimal space-y-1 pl-5 text-[var(--text-primary)]">
                {lines.map((line) => {
                  const lineKey = `${key}-ol-${lineOffset}`;
                  lineOffset += line.length + 1;
                  return (
                    <li key={lineKey}>
                      {renderInlineMarkdown(line.replace(/^\s*\d+\.\s+/, ''), lineKey)}
                    </li>
                  );
                })}
              </ol>
            );
          }

          return (
            <p key={key} className="max-w-[68ch] whitespace-pre-wrap">
              {renderInlineMarkdown(block, key)}
            </p>
          );
        });
      })}
    </div>
  );
};
