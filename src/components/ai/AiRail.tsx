import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  FlaskConical,
  GraduationCap,
  History,
  Loader2,
  MessageSquare,
  Paperclip,
  PictureInPicture2,
  Pin,
  Plus,
  Send,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { parseDocumentCitationToken } from '@shared/aiPrompts';
import { GEMINI_MODELS } from '@shared/geminiModels';
import type {
  AIAttachment,
  AgentMode,
  CapabilitiesResponse,
  EditorSelectionRange,
  ExplanationLanguage,
  ProposedPatch,
  WorkspaceDocumentMeta,
  WorkspaceFile,
} from '@shared/types';
import {
  MAX_PINNED_DOCS_PER_THREAD,
  isClearSlashCommand,
  matchSlashCommands,
  parseSlashCommand,
  type AiSlashCommand,
  type UseAiAssistantDocumentControls,
} from '@/hooks/useAiAssistant';
import { parseGeneratedTestCases, type TestCase } from '@/storage/testCasesStore';
import type { UseAiAssistantResult } from '@/types/workbench';
import { AgentTraceTimeline } from './AgentTraceTimeline';
import { DiffProposalCard } from './DiffProposalCard';
import { ThreadDrawer } from './ThreadDrawer';

export interface AiRailActiveDocument {
  docId: string;
  title: string;
  currentPage: number;
}

export interface AiRailProps {
  ai: UseAiAssistantResult & Partial<UseAiAssistantDocumentControls>;
  appMode?: 'lab' | 'code';
  activeFile: WorkspaceFile | null;
  activeFileHash: string | null;
  selection?: EditorSelectionRange;
  diagnosticCount: number;
  terminalOutput: string;
  capabilities?: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  onOpenAiSettings?: () => void;
  onJumpToLine: (line: number) => void;
  onInsertSnippet: (code: string) => void;
  onImportTestCases?: (cases: TestCase[]) => void;
  onPreviewPatch: (messageId: string, patch: ProposedPatch) => void;
  onCollapseRail: () => void;
  isMobile?: boolean;
  availableDocuments?: WorkspaceDocumentMeta[];
  activeDocument?: AiRailActiveDocument | null;
  onJumpToDocumentPage?: (docIdOrTitle: string | null, page: number) => void;
  panelMode?: 'docked' | 'floating';
  onFloatPanel?: () => void;
  onMinimizePanel?: () => void;
}

export const MAX_AI_ATTACHMENTS = 5;
export const MAX_AI_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }
  return Buffer.from(bytes).toString('base64');
}

const GEMINI_MODEL_CHOICES = GEMINI_MODELS.map(({ value, label }) => ({ value, label }));

const LAB_ALLOWED_SLASH_COMMANDS = new Set([
  '/clear',
  '/summarize',
  '/explain',
  '/check-spec',
  '/implement',
]);

function formatCompactTokenCount(tokens: number): string {
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return `${k >= 10 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return String(Math.max(0, Math.round(tokens)));
}

// Single-pass safe inline Markdown matcher returning pure React nodes.
// Order ensures inline `code` is matched verbatim before emphasis/links/citations.
const INLINE_MARKDOWN_SOURCE = [
  '`[^`\\n]+`',
  '\\*\\*\\*(?!\\s)(?:(?!\\*\\*\\*).)+?(?<!\\s)\\*\\*\\*',
  '(?<![A-Za-z0-9_])___(?!\\s)(?:(?!___).)+?(?<!\\s)___(?![A-Za-z0-9_])',
  '\\*\\*(?!\\s)(?:(?!\\*\\*).)+?(?<!\\s)\\*\\*',
  '(?<![A-Za-z0-9_])__(?!\\s)(?:(?!__).)+?(?<!\\s)__(?![A-Za-z0-9_])',
  '\\*(?!\\s)[^*\\n]+?(?<!\\s)\\*',
  '(?<![A-Za-z0-9_])_(?!\\s)[^_\\n]+?(?<!\\s)_(?![A-Za-z0-9_])',
  '~~(?!\\s)[^~\\n]+?(?<!\\s)~~',
  '\\[[^\\]\\n]+\\]\\(https?:\\/\\/[^)\\s]+\\)',
  '\\[Line\\s+\\d+\\]',
  '\\bL\\d+\\b',
  '\\[(?:[^\\[\\]\\n]+?[,\\s]+)?(?:pp|PP|Pp|p|P)\\.\\s*\\d+(?:\\s*[-–]\\s*\\d+)?\\]',
].join('|');

function renderInlineMarkdown(
  text: string,
  onJumpToLine: (line: number) => void,
  onJumpToDocumentPage?: (docIdOrTitle: string | null, page: number) => void,
  depth = 0
): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const regex = new RegExp(INLINE_MARKDOWN_SOURCE, 'g');
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let matchIdx = 0;

  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    const start = match.index;
    const token = match[0];

    if (start > lastIndex) {
      nodes.push(
        <React.Fragment key={`txt-${depth}-${matchIdx}-${lastIndex}`}>
          {text.slice(lastIndex, start)}
        </React.Fragment>
      );
    }

    const key = `tok-${depth}-${matchIdx}-${start}`;
    matchIdx += 1;
    lastIndex = start + token.length;

    // 1. Inline code
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      nodes.push(
        <code
          key={key}
          className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[12px] text-[var(--text-primary)]"
        >
          {token.slice(1, -1)}
        </code>
      );
      continue;
    }

    // 2. Bold + Italic (***text*** or ___text___)
    if (
      (token.startsWith('***') && token.endsWith('***') && token.length > 6) ||
      (token.startsWith('___') && token.endsWith('___') && token.length > 6)
    ) {
      nodes.push(
        <strong key={key} className="font-semibold italic text-[var(--text-primary)]">
          <em>
            {renderInlineMarkdown(
              token.slice(3, -3),
              onJumpToLine,
              onJumpToDocumentPage,
              depth + 1
            )}
          </em>
        </strong>
      );
      continue;
    }

    // 3. Bold (**text** or __text__)
    if (
      (token.startsWith('**') && token.endsWith('**') && token.length > 4) ||
      (token.startsWith('__') && token.endsWith('__') && token.length > 4)
    ) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--text-primary)]">
          {renderInlineMarkdown(
            token.slice(2, -2),
            onJumpToLine,
            onJumpToDocumentPage,
            depth + 1
          )}
        </strong>
      );
      continue;
    }

    // 4. Italic (*text* or _text_)
    if (
      (token.startsWith('*') && token.endsWith('*') && token.length > 2) ||
      (token.startsWith('_') && token.endsWith('_') && token.length > 2)
    ) {
      nodes.push(
        <em key={key} className="italic text-[var(--text-primary)]">
          {renderInlineMarkdown(
            token.slice(1, -1),
            onJumpToLine,
            onJumpToDocumentPage,
            depth + 1
          )}
        </em>
      );
      continue;
    }

    // 5. Strikethrough (~~text~~)
    if (token.startsWith('~~') && token.endsWith('~~') && token.length > 4) {
      nodes.push(
        <del key={key} className="line-through text-[var(--text-muted)]">
          {renderInlineMarkdown(
            token.slice(2, -2),
            onJumpToLine,
            onJumpToDocumentPage,
            depth + 1
          )}
        </del>
      );
      continue;
    }

    // 6. Safe HTTP(S) Markdown link
    const linkMatch = token.match(/^\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      nodes.push(
        <a
          key={key}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--accent)] underline-offset-2 hover:underline"
        >
          {renderInlineMarkdown(linkMatch[1], onJumpToLine, onJumpToDocumentPage, depth + 1)}
        </a>
      );
      continue;
    }

    // 7. Clickable [Line X] / L12 anchor
    const lineMatch = token.match(/^(?:\[Line\s+(\d+)\]|L(\d+))$/);
    if (lineMatch) {
      const lineNum = Number(lineMatch[1] || lineMatch[2]);
      nodes.push(
        <button
          key={key}
          type="button"
          onClick={() => onJumpToLine(lineNum)}
          className="mx-0.5 inline-flex items-center rounded-[4px] bg-[var(--bg-active-row)] px-1 py-0.5 font-mono text-[12px] leading-none tabular-nums text-[var(--accent)] transition-colors duration-150 hover:underline"
        >
          {token}
        </button>
      );
      continue;
    }

    // 8. Clickable [p.X] / [doc.pdf p.X] citation
    if (token.startsWith('[') && token.endsWith(']')) {
      const docCitation = parseDocumentCitationToken(token);
      if (docCitation) {
        nodes.push(
          <button
            key={key}
            type="button"
            data-testid="ai-doc-citation-chip"
            onClick={() => onJumpToDocumentPage?.(docCitation.docTitle, docCitation.page)}
            disabled={!onJumpToDocumentPage}
            title={
              docCitation.docTitle
                ? `Jump to ${docCitation.docTitle} page ${docCitation.page}`
                : `Jump to document page ${docCitation.page}`
            }
            className="mx-0.5 inline-flex items-center rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-active-row)] px-1.5 py-0.5 font-mono text-[11.5px] leading-none tabular-nums text-[var(--accent)] transition-colors duration-150 hover:underline disabled:cursor-default disabled:no-underline"
          >
            {token}
          </button>
        );
        continue;
      }
    }

    nodes.push(<React.Fragment key={key}>{token}</React.Fragment>);
  }

  if (lastIndex < text.length) {
    nodes.push(
      <React.Fragment key={`tail-${depth}-${lastIndex}`}>{text.slice(lastIndex)}</React.Fragment>
    );
  }

  return nodes;
}

type TableAlign = 'left' | 'center' | 'right';

type MarkdownBlock =
  | { type: 'code'; lang: string; body: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; start: number; items: string[] }
  | { type: 'table'; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: 'paragraph'; text: string };

const TABLE_SEP_CELL_REGEX = /^:?-{2,}:?$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((cell) => cell.trim());
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes('|') && !line.includes('-')) return null;
  const cells = splitTableRow(line);
  if (cells.length < 2) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEP_CELL_REGEX.test(cell)) return null;
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) alignments.push('center');
    else if (endsColon) alignments.push('right');
    else alignments.push('left');
  }
  return alignments;
}

function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Fenced code block (```lang ... ``` or unclosed while streaming)
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i += 1;
      }
      blocks.push({ type: 'code', lang, body: codeLines.join('\n') });
      continue;
    }

    // 2. Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // 3. Heading (# through ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // 4. GFM Table (header row + separator row + body rows)
    if (i + 1 < lines.length && line.includes('|')) {
      const alignments = parseTableSeparator(lines[i + 1]);
      if (alignments) {
        const headers = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length) {
          const rowLine = lines[i].trim();
          if (!rowLine || !rowLine.includes('|')) break;
          rows.push(splitTableRow(rowLine));
          i += 1;
        }
        blocks.push({ type: 'table', headers, alignments, rows });
        continue;
      }
    }

    // 5. Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // 6. Unordered list (- , * , + )
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const curTrim = lines[i].trim();
        const ulMatch = curTrim.match(/^[-*+]\s+(.+)$/);
        if (!ulMatch) break;
        items.push(ulMatch[1]);
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // 7. Ordered list (1. , 2. , etc.)
    const olFirst = trimmed.match(/^(\d+)[.)]\s+(.+)$/);
    if (olFirst) {
      const start = Number.parseInt(olFirst[1], 10) || 1;
      const items: string[] = [olFirst[2]];
      i += 1;
      while (i < lines.length) {
        const olNext = lines[i].trim().match(/^\d+[.)]\s+(.+)$/);
        if (!olNext) break;
        items.push(olNext[1]);
        i += 1;
      }
      blocks.push({ type: 'ol', start, items });
      continue;
    }

    // 8. Paragraph (gather consecutive plain lines until next block boundary)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const nextTrim = lines[i].trim();
      if (
        !nextTrim ||
        /^```/.test(nextTrim) ||
        /^(#{1,6})\s+/.test(nextTrim) ||
        /^(?:---+|\*\*\*+|___+)\s*$/.test(nextTrim) ||
        /^>\s?/.test(nextTrim) ||
        /^[-*+]\s+/.test(nextTrim) ||
        /^\d+[.)]\s+/.test(nextTrim) ||
        (i + 1 < lines.length && lines[i].includes('|') && parseTableSeparator(lines[i + 1]) !== null)
      ) {
        break;
      }
      paraLines.push(nextTrim);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

const MarkdownMessageBody: React.FC<{
  content: string;
  onJumpToLine: (line: number) => void;
  onJumpToDocumentPage?: (docIdOrTitle: string | null, page: number) => void;
  onInsertSnippet?: (code: string) => void;
}> = ({ content, onJumpToLine, onJumpToDocumentPage, onInsertSnippet }) => {
  const [copiedBlockIdx, setCopiedBlockIdx] = useState<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  // Strip out raw SEARCH/REPLACE marker blocks so DiffProposalCard owns rendering them cleanly
  const cleaned = content
    .replace(/```[\s\S]*?<<<<<<< SEARCH[\s\S]*?>>>>>>> REPLACE[\s\S]*?```/g, '')
    .replace(/<<<<<<< SEARCH[\s\S]*?>>>>>>> REPLACE/g, '')
    .trim();

  if (!cleaned) return null;

  const blocks = parseMarkdownBlocks(cleaned);

  return (
    <div className="max-w-[62ch] space-y-2 text-[13.5px] leading-[1.58] text-[var(--text-primary)]">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'code':
            return (
              <div
                key={idx}
                className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
              >
                <div className="flex h-7 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-mono text-[11.5px] text-[var(--text-muted)]">
                  <span className="truncate">{block.lang}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(block.body);
                        setCopiedBlockIdx(idx);
                        if (copiedTimerRef.current !== null) {
                          window.clearTimeout(copiedTimerRef.current);
                        }
                        copiedTimerRef.current = window.setTimeout(() => {
                          copiedTimerRef.current = null;
                          setCopiedBlockIdx(null);
                        }, 1200);
                      }}
                      className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {copiedBlockIdx === idx ? (
                        <Check
                          className="h-3 w-3 text-[var(--status-success)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                      )}
                      <span>{copiedBlockIdx === idx ? 'Copied' : 'Copy'}</span>
                    </button>
                    {onInsertSnippet && (
                      <button
                        type="button"
                        onClick={() => onInsertSnippet(block.body)}
                        className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                      >
                        Insert
                      </button>
                    )}
                  </div>
                </div>
                <pre className="overflow-x-auto p-2.5 font-mono text-[12px] leading-[1.5] text-[var(--text-primary)]">
                  <code>{block.body}</code>
                </pre>
              </div>
            );

          case 'heading': {
            const headingContent = renderInlineMarkdown(
              block.text,
              onJumpToLine,
              onJumpToDocumentPage
            );
            if (block.level === 1) {
              return (
                <h2
                  key={idx}
                  className="pt-1.5 text-[15px] font-semibold leading-[1.35] tracking-[-0.015em] text-[var(--text-primary)]"
                >
                  {headingContent}
                </h2>
              );
            }
            if (block.level === 2) {
              return (
                <h3
                  key={idx}
                  className="pt-1 text-[14px] font-semibold leading-[1.4] tracking-[-0.01em] text-[var(--text-primary)]"
                >
                  {headingContent}
                </h3>
              );
            }
            return (
              <h4
                key={idx}
                className="pt-0.5 text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
              >
                {headingContent}
              </h4>
            );
          }

          case 'hr':
            return <hr key={idx} className="my-2 border-t border-[var(--border-subtle)]" />;

          case 'blockquote':
            return (
              <blockquote
                key={idx}
                className="space-y-1 border-l-2 border-[var(--border-strong)] pl-3 text-[var(--text-secondary)]"
              >
                {block.lines.map((qLine, qIdx) => (
                  <p key={qIdx} className="break-words">
                    {renderInlineMarkdown(qLine, onJumpToLine, onJumpToDocumentPage)}
                  </p>
                ))}
              </blockquote>
            );

          case 'ul':
            return (
              <ul
                key={idx}
                className="list-disc space-y-1 pl-4 marker:text-[var(--text-muted)]"
              >
                {block.items.map((item, iIdx) => (
                  <li key={iIdx} className="break-words pl-0.5">
                    {renderInlineMarkdown(item, onJumpToLine, onJumpToDocumentPage)}
                  </li>
                ))}
              </ul>
            );

          case 'ol':
            return (
              <ol
                key={idx}
                start={block.start}
                className="list-decimal space-y-1 pl-5 marker:font-mono marker:text-[12px] marker:tabular-nums marker:text-[var(--text-muted)]"
              >
                {block.items.map((item, iIdx) => (
                  <li key={iIdx} className="break-words pl-0.5">
                    {renderInlineMarkdown(item, onJumpToLine, onJumpToDocumentPage)}
                  </li>
                ))}
              </ol>
            );

          case 'table': {
            const alignClass = (a?: TableAlign) =>
              a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left';
            return (
              <div
                key={idx}
                className="table-scroll my-1.5 overflow-x-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
              >
                <table className="w-full border-collapse text-[12.5px] leading-[1.45]">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                      {block.headers.map((hdr, hIdx) => (
                        <th
                          key={hIdx}
                          className={`px-2.5 py-1.5 font-semibold text-[var(--text-primary)] ${alignClass(
                            block.alignments[hIdx]
                          )}`}
                        >
                          {renderInlineMarkdown(hdr, onJumpToLine, onJumpToDocumentPage)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[var(--bg-hover)]">
                        {block.headers.map((_, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-2.5 py-1.5 align-top tabular-nums text-[var(--text-secondary)] ${alignClass(
                              block.alignments[cIdx]
                            )}`}
                          >
                            {renderInlineMarkdown(
                              row[cIdx] ?? '',
                              onJumpToLine,
                              onJumpToDocumentPage
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          case 'paragraph':
            return (
              <p key={idx} className="break-words">
                {renderInlineMarkdown(block.text, onJumpToLine, onJumpToDocumentPage)}
              </p>
            );
        }
      })}
    </div>
  );
};

export const AiRail: React.FC<AiRailProps> = ({
  ai,
  appMode = 'code',
  activeFile,
  activeFileHash,
  selection,
  diagnosticCount,
  terminalOutput,
  capabilities = null,
  onRefreshCapabilities,
  onOpenAiSettings,
  onJumpToLine,
  onInsertSnippet,
  onImportTestCases,
  onPreviewPatch,
  onCollapseRail,
  isMobile = false,
  availableDocuments = [],
  activeDocument = null,
  onJumpToDocumentPage,
  panelMode = 'docked',
  onFloatPanel,
  onMinimizePanel: _onMinimizePanel,
}) => {
  const isLabMode = appMode === 'lab';

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [docPickerOpen, setDocPickerOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [includeFile, setIncludeFile] = useState(true);
  const [includeSelection, setIncludeSelection] = useState(false);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [includeTerminal, setIncludeTerminal] = useState(false);
  const [attachments, setAttachments] = useState<AIAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [watchdogExpanded, setWatchdogExpanded] = useState(false);
  const [clearNotice, setClearNotice] = useState<string | null>(null);
  const [agentConfigOpen, setAgentConfigOpen] = useState(false);
  const [agentStdin, setAgentStdin] = useState('');
  const [agentExpectedOutput, setAgentExpectedOutput] = useState('');
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashDismissedPrompt, setSlashDismissedPrompt] = useState<string | null>(null);
  const [importedTestMsgIds, setImportedTestMsgIds] = useState<Record<string, number>>({});
  const clearNoticeTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const docPickerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const rawAgentMode: AgentMode = ai.settings.agentMode ?? 'chat';
  const agentMode: AgentMode =
    isLabMode && rawAgentMode === 'agent_repair' ? 'chat' : rawAgentMode;
  const explanationLanguage: ExplanationLanguage = ai.settings.explanationLanguage ?? 'en';

  // Auto-fallback from C++ Auto-Fix to Chat immediately upon entering Research Lab
  useEffect(() => {
    if (isLabMode && rawAgentMode === 'agent_repair') {
      ai.updateSettings({ agentMode: 'chat' });
    }
  }, [ai, isLabMode, rawAgentMode]);

  // Close transient popovers when switching between Research Lab and Code Studio
  useEffect(() => {
    setDocPickerOpen(false);
    setModelMenuOpen(false);
    setWatchdogExpanded(false);
  }, [isLabMode]);

  useEffect(() => {
    if (!docPickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (docPickerRef.current && !docPickerRef.current.contains(e.target as Node)) {
        setDocPickerOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDocPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [docPickerOpen]);

  const effectiveIncludeFile = isLabMode ? false : (ai.includeActiveCode ?? includeFile);
  const effectiveIncludeActiveDoc = ai.includeActiveDocument ?? true;
  const pinnedDocIds = ai.pinnedDocIds ?? [];
  const docContextTokens = ai.docContextTokens ?? 0;
  const docContextBudget = ai.docContextBudget ?? 12_000;
  const docContextPagesLabel = ai.docContextPagesLabel ?? '';
  const hasDocumentContextActive = Boolean(
    ai.hasActiveDocuments ||
      (activeDocument && effectiveIncludeActiveDoc) ||
      pinnedDocIds.length > 0
  );
  // Strict mode isolation: Research Lab always shows document grounding; Code Studio only shows docs when open/pinned
  const showDocumentGrounding = isLabMode
    ? true
    : Boolean(activeDocument || pinnedDocIds.length > 0);

  const toggleIncludeCode = useCallback(() => {
    if (isLabMode) return;
    const next = !effectiveIncludeFile;
    setIncludeFile(next);
    ai.setIncludeActiveCode?.(next);
  }, [ai, effectiveIncludeFile, isLabMode]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (clearNoticeTimerRef.current !== null) {
        window.clearTimeout(clearNoticeTimerRef.current);
        clearNoticeTimerRef.current = null;
      }
    };
  }, []);

  const showClearNotice = useCallback((message = 'Chat cleared') => {
    setClearNotice(message);
    if (clearNoticeTimerRef.current !== null) {
      window.clearTimeout(clearNoticeTimerRef.current);
    }
    clearNoticeTimerRef.current = window.setTimeout(() => {
      clearNoticeTimerRef.current = null;
      if (mountedRef.current) {
        setClearNotice(null);
      }
    }, 2500);
  }, []);

  const messages = ai.activeThread?.messages ?? [];

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, ai.isStreaming]);

  useEffect(() => {
    if (!isLabMode && selection) {
      setIncludeSelection(true);
    }
  }, [isLabMode, selection]);

  const handleAttachFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList) return;
    setAttachmentError(null);

    const remainingSlots = Math.max(0, MAX_AI_ATTACHMENTS - attachments.length);
    const warnings: string[] = [];
    const loaded: AIAttachment[] = [];

    if (remainingSlots === 0) {
      setAttachmentError(`Maximum ${MAX_AI_ATTACHMENTS} attachments allowed per message.`);
      e.target.value = '';
      return;
    }

    for (const file of Array.from(fileList)) {
      if (loaded.length >= remainingSlots) {
        warnings.push(`Maximum ${MAX_AI_ATTACHMENTS} attachments allowed per message.`);
        break;
      }
      if (file.size > MAX_AI_ATTACHMENT_BYTES) {
        warnings.push(
          `"${file.name}" exceeds the ${Math.round(MAX_AI_ATTACHMENT_BYTES / (1024 * 1024))} MB attachment limit.`
        );
        continue;
      }
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength > MAX_AI_ATTACHMENT_BYTES) {
        warnings.push(
          `"${file.name}" exceeds the ${Math.round(MAX_AI_ATTACHMENT_BYTES / (1024 * 1024))} MB attachment limit.`
        );
        continue;
      }
      const dataBase64 = uint8ArrayToBase64(bytes);
      const isText =
        file.type.startsWith('text/') ||
        /\.(cpp|cc|h|hpp|c|py|js|ts|sql|html|md|json|txt|pseudo)$/i.test(file.name);
      loaded.push({
        name: file.name,
        mimeType: file.type || 'text/plain',
        dataBase64,
        textPreview: isText ? new TextDecoder('utf-8').decode(bytes) : undefined,
      });
    }

    e.target.value = '';
    if (warnings.length > 0) {
      setAttachmentError(warnings[0]);
    }
    if (loaded.length > 0) {
      setAttachments((prev) => [...prev, ...loaded].slice(0, MAX_AI_ATTACHMENTS));
    }
  };

  const handleClearChat = useCallback(async () => {
    setPrompt('');
    setAttachments([]);
    setAttachmentError(null);
    setExpandedThoughts({});
    if (ai.isStreaming) {
      ai.stopStream();
    }
    await ai.sendMessage('/clear');
    if (mountedRef.current) {
      showClearNotice('Chat cleared');
    }
  }, [ai, showClearNotice]);

  const isCppOrCFile =
    !isLabMode &&
    activeFile !== null &&
    (activeFile.language === 'cpp' || activeFile.language === 'c');

  const rawSlashSuggestions = matchSlashCommands(prompt).filter((cmd) =>
    isLabMode ? LAB_ALLOWED_SLASH_COMMANDS.has(cmd.command) : true
  );
  const slashSuggestions =
    slashDismissedPrompt !== null && slashDismissedPrompt === prompt
      ? []
      : rawSlashSuggestions;

  useEffect(() => {
    setSlashActiveIndex((prev) =>
      slashSuggestions.length === 0 ? 0 : Math.min(prev, slashSuggestions.length - 1)
    );
  }, [slashSuggestions.length]);

  const executePromptText = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      // Allow /clear even while an AI response is streaming
      if (trimmed && isClearSlashCommand(trimmed)) {
        await handleClearChat();
        return;
      }
      if (ai.isStreaming) return;

      const parsedSlash = parseSlashCommand(trimmed);
      if (parsedSlash) {
        setPrompt('');
        setSlashDismissedPrompt(null);
        await ai.sendMessage(trimmed, {
          includeFile: isLabMode ? false : effectiveIncludeFile,
          selection: !isLabMode && includeSelection ? selection : undefined,
          includeDiagnostics: !isLabMode && diagnosticCount > 0 && includeDiagnostics,
          terminalOutput: !isLabMode && includeTerminal ? terminalOutput : undefined,
        });
        return;
      }

      if (!isLabMode && agentMode === 'agent_repair') {
        if (!isCppOrCFile) return;
        setPrompt('');
        await ai.runAgentRepair({
          userGoal: trimmed || undefined,
          stdin: agentStdin.length > 0 ? agentStdin : undefined,
          expectedOutput: agentExpectedOutput.length > 0 ? agentExpectedOutput : undefined,
        });
        return;
      }

      if (!trimmed) return;
      const currentAttachments = attachments;
      setPrompt('');
      setAttachments([]);
      setAttachmentError(null);
      await ai.sendMessage(trimmed, {
        includeFile: isLabMode ? false : effectiveIncludeFile,
        selection: !isLabMode && includeSelection ? selection : undefined,
        includeDiagnostics: !isLabMode && diagnosticCount > 0 && includeDiagnostics,
        attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
        terminalOutput: !isLabMode && includeTerminal ? terminalOutput : undefined,
      });
    },
    [
      agentExpectedOutput,
      agentMode,
      agentStdin,
      ai,
      attachments,
      diagnosticCount,
      effectiveIncludeFile,
      handleClearChat,
      includeDiagnostics,
      includeSelection,
      includeTerminal,
      isCppOrCFile,
      isLabMode,
      selection,
      terminalOutput,
    ]
  );

  const handleSend = async () => {
    await executePromptText(prompt);
  };

  const handleSelectSlashSuggestion = useCallback(
    (cmd: AiSlashCommand, mode: 'complete' | 'activate') => {
      if (cmd.command === '/clear') {
        if (mode === 'complete') {
          setPrompt('/clear');
          composerInputRef.current?.focus();
          return;
        }
        void handleClearChat();
        return;
      }

      if (cmd.takesArgs) {
        const alreadyExact = prompt.trim().toLowerCase() === cmd.command;
        if (mode === 'complete' || !alreadyExact) {
          setPrompt(`${cmd.command} `);
          setSlashDismissedPrompt(null);
          composerInputRef.current?.focus();
          return;
        }
      }

      if (mode === 'complete') {
        setPrompt(cmd.command);
        composerInputRef.current?.focus();
        return;
      }

      void executePromptText(cmd.command);
    },
    [executePromptText, handleClearChat, prompt]
  );

  const modelChoices = GEMINI_MODEL_CHOICES.some((m) => m.value === ai.settings.model)
    ? GEMINI_MODEL_CHOICES
    : [{ value: ai.settings.model, label: ai.settings.model }, ...GEMINI_MODEL_CHOICES];
  const serverKeyConfigured = Boolean(capabilities?.aiServerKeysConfigured?.gemini);

  const formatCountdown = (seconds: number): string => {
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.ceil(seconds / 60);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
  };

  const activeModelFullLabel =
    modelChoices.find((m) => m.value === ai.settings.model)?.label ?? ai.settings.model;
  const activeModelShortLabel = activeModelFullLabel.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const activeModeShortLabel =
    agentMode === 'agent_repair' ? 'Auto-Fix' : agentMode === 'socratic_tutor' ? 'Tutor' : 'Chat';

  const modeTabs = isLabMode
    ? ([
        { id: 'chat', label: 'Chat', title: 'Document Q&A Chat', Icon: MessageSquare },
        { id: 'socratic_tutor', label: 'Tutor', title: 'Socratic Study Tutor', Icon: GraduationCap },
      ] as const)
    : ([
        { id: 'chat', label: 'Chat', title: 'Code Chat', Icon: MessageSquare },
        { id: 'agent_repair', label: 'Auto-Fix', title: 'Auto-Fix Agent', Icon: Wrench },
        { id: 'socratic_tutor', label: 'Tutor', title: 'Socratic Tutor', Icon: GraduationCap },
      ] as const);

  const emptyPromptHints = isLabMode
    ? agentMode === 'socratic_tutor'
      ? [
          'Quiz me on the main definitions in this document',
          'Walk me through the proof on this page step by step',
          'Ask 3 comprehension questions from my pinned notes',
        ]
      : [
          'Summarize the key findings with page citations',
          'Extract formulas, definitions, and constraints from this PDF',
          'Compare the approaches discussed across attached notes',
        ]
    : agentMode === 'agent_repair'
      ? [
          'Fix compiler errors and verify execution',
          'Check for out-of-bounds memory access',
        ]
      : agentMode === 'socratic_tutor'
        ? [
            'Give me a hint on why this loop fails',
            'Walk me through pointer ownership here',
          ]
        : [
            'Explain diagnostics in the active file',
            'Check for undefined behavior or memory leaks',
            'Propose a C++23 refactor diff',
          ];

  const showWatchdogAlert =
    !isLabMode && ai.watchdogStatus === 'alert' && Boolean(ai.watchdogAlert);

  return (
    <aside
      aria-label={isLabMode ? 'Research Assistant' : 'Code Assistant'}
      data-testid="ai-rail"
      data-app-mode={appMode}
      className={
        panelMode === 'floating'
          ? 'relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent text-[var(--text-primary)]'
          : 'relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)] lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)]'
      }
    >
      {/* Calm Matte Header + Compact Mode/Model Control Strip */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        {isMobile ? (
          <div className="flex items-center gap-1.5 px-2 py-1.5">
            <button
              type="button"
              data-testid="ai-threads-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label={`Threads (${ai.threads.length})`}
              className="inline-flex h-[44px] min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
            >
              <History
                className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="tabular-nums">{ai.threads.length}</span>
            </button>

            <button
              type="button"
              data-testid="ai-clear-chat-btn"
              title="Clear active chat (/clear)"
              aria-label="Clear active chat"
              disabled={messages.length === 0 && !ai.isStreaming}
              onClick={() => void handleClearChat()}
              className="inline-flex h-[44px] min-h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="ai-mobile-controls-toggle"
              aria-expanded={mobileControlsOpen}
              onClick={() => setMobileControlsOpen((prev) => !prev)}
              className={`inline-flex h-[44px] min-h-[44px] min-w-0 flex-1 items-center justify-between gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] font-medium transition-colors duration-150 hover:bg-[var(--bg-hover)] ${
                mobileControlsOpen ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <SlidersHorizontal
                  className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="truncate">
                  {activeModelShortLabel.replace(/^Gemini\s+/i, '')} · {activeModeShortLabel}
                </span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                  mobileControlsOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              data-testid="ai-key-source-pill"
              onClick={() => {
                if (showWatchdogAlert && ai.watchdogAlert) {
                  onJumpToLine(ai.watchdogAlert.line);
                  setWatchdogExpanded((prev) => !prev);
                } else if (onRefreshCapabilities) {
                  onRefreshCapabilities();
                } else {
                  onOpenAiSettings?.();
                }
              }}
              aria-label="Gemini API status"
              className="inline-flex h-[44px] min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
            >
              {showWatchdogAlert ? (
                <AlertTriangle
                  className="h-3.5 w-3.5 text-[var(--status-warning)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    serverKeyConfigured
                      ? 'bg-[var(--status-success)]'
                      : 'bg-[var(--text-muted)]'
                  }`}
                />
              )}
            </button>
          </div>
        ) : (
          /* Single Calm Desktop Header Row: Threads (N) on left; quiet Free dot + text, Clear, Float, Collapse on right */
          <div className="flex h-10 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="ai-threads-btn"
                onClick={() => setDrawerOpen(true)}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
              >
                <History
                  className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>Threads</span>
                <span className="font-sans text-[12px] tabular-nums text-[var(--text-muted)]">
                  ({ai.threads.length})
                </span>
              </button>

              {showWatchdogAlert && ai.watchdogAlert && (
                <div
                  data-testid="watchdog-strip"
                  className="flex min-w-0 items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)] px-2 py-0.5 text-[11.5px] text-[var(--status-warning)]"
                >
                  <AlertTriangle
                    className="h-3 w-3 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToLine(ai.watchdogAlert!.line);
                      setWatchdogExpanded((prev) => !prev);
                    }}
                    title={`${ai.watchdogAlert.title} (Line ${ai.watchdogAlert.line})`}
                    className="truncate font-mono text-[11.5px] font-medium tabular-nums hover:underline"
                  >
                    L{ai.watchdogAlert.line}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWatchdogExpanded(false);
                      ai.dismissWatchdog();
                    }}
                    aria-label="Dismiss watchdog alert"
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                  >
                    <X className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                data-testid="ai-key-source-pill"
                onClick={() => {
                  if (onRefreshCapabilities) {
                    onRefreshCapabilities();
                  } else {
                    onOpenAiSettings?.();
                  }
                }}
                title={
                  serverKeyConfigured
                    ? 'Free Gemini key active (click to refresh)'
                    : 'Server Gemini key offline'
                }
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 font-sans text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    serverKeyConfigured
                      ? 'bg-[var(--status-success)]'
                      : 'bg-[var(--text-muted)]'
                  }`}
                />
                <span
                  className={
                    serverKeyConfigured
                      ? 'text-[var(--text-secondary)]'
                      : 'text-[var(--text-muted)]'
                  }
                >
                  {serverKeyConfigured ? 'Free' : 'Offline'}
                </span>
              </button>

              <button
                type="button"
                data-testid="ai-clear-chat-btn"
                title="Clear active chat (/clear)"
                aria-label="Clear active chat"
                disabled={messages.length === 0 && !ai.isStreaming}
                onClick={() => void handleClearChat()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              </button>

              {panelMode !== 'floating' && onFloatPanel && (
                <button
                  type="button"
                  data-testid="ai-float-btn"
                  title="Pop out as draggable floating panel"
                  aria-label="Float AI panel"
                  onClick={onFloatPanel}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <PictureInPicture2
                    className="h-3.5 w-3.5 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              )}

              {panelMode !== 'floating' && (
                <button
                  type="button"
                  title="Collapse AI Rail (Ctrl+Shift+A)"
                  aria-label="Collapse AI Rail"
                  onClick={onCollapseRail}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Watchdog Alert Details Strip (Actionable Code Studio alerts only) */}
        {!isLabMode && watchdogExpanded && ai.watchdogAlert && (
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--status-warning)_10%,var(--bg-surface))] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 font-medium text-[var(--text-primary)]">
                {ai.watchdogAlert.title} (Line {ai.watchdogAlert.line})
              </div>
              <p className="text-[12px] leading-[1.45]">{ai.watchdogAlert.explanation}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setWatchdogExpanded(false);
                ai.dismissWatchdog();
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:min-h-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Compact Control Strip (Always visible on desktop; toggled on mobile) */}
        {(!isMobile || mobileControlsOpen) && (
          <div
            data-testid="ai-controls-panel"
            className={`space-y-1.5 bg-[var(--bg-surface)] px-3 py-2 ${
              isMobile
                ? 'max-h-[45dvh] overflow-y-auto border-t border-[var(--border-subtle)]'
                : ''
            }`}
          >
            {/* Mode Selector (Recessed --bg-shell Segmented Control; Auto-Fix hidden in Research Lab) */}
            <div className="space-y-1.5">
              <fieldset
                aria-label="AI Assistant Mode"
                data-testid="ai-mode-selector"
                className={`m-0 grid w-full gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[12px] ${
                  isLabMode ? 'grid-cols-2' : 'grid-cols-3'
                }`}
              >
                {modeTabs.map(({ id, label, title, Icon }) => {
                  const active = agentMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={title}
                      data-testid={`agent-mode-${id}`}
                      aria-pressed={active}
                      onClick={() => ai.updateSettings({ agentMode: id })}
                      className={`inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-[6px] border px-2 font-medium transition-colors duration-150 md:h-[26px] md:min-h-0 ${
                        active
                          ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--inset-highlight)]'
                          : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </fieldset>

              {agentMode === 'socratic_tutor' && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[12px] font-medium text-[var(--text-muted)]">
                    Tutor language
                  </span>
                  <fieldset
                    aria-label="Tutor Explanation Language"
                    data-testid="socratic-language-toggle"
                    className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[12px]"
                  >
                    {(
                      [
                        { id: 'en', label: 'EN' },
                        { id: 'km', label: 'ខ្មែរ' },
                      ] as const
                    ).map(({ id, label }) => {
                      const active = explanationLanguage === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          data-testid={`socratic-lang-${id}`}
                          aria-pressed={active}
                          onClick={() => ai.updateSettings({ explanationLanguage: id })}
                          className={`min-h-[44px] rounded-[6px] border px-2.5 font-medium transition-colors duration-150 md:h-6 md:min-h-0 ${
                            active
                              ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--inset-highlight)]'
                              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </fieldset>
                </div>
              )}
            </div>

            {/* Model Selector Dropdown (Transient Glass Popover) */}
            <div className="flex items-center gap-1.5">
              <div ref={modelMenuRef} className="relative min-w-0 flex-1">
                <button
                  type="button"
                  aria-label="AI Model"
                  aria-haspopup="listbox"
                  aria-expanded={modelMenuOpen}
                  data-testid="ai-model-trigger"
                  onClick={() => setModelMenuOpen((prev) => !prev)}
                  className="inline-flex min-h-[44px] w-full min-w-0 items-center justify-between gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
                >
                  <span className="truncate leading-none">{activeModelShortLabel}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                      modelMenuOpen ? 'rotate-180' : ''
                    }`}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
                {/* Synchronized sr-only native select preserves Playwright selectOption() */}
                <select
                  aria-label="AI Model"
                  data-testid="ai-model-select"
                  tabIndex={-1}
                  value={ai.settings.model}
                  onChange={(e) => ai.updateSettings({ model: e.target.value, modelCustomized: true })}
                  className="sr-only"
                >
                  {modelChoices.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {modelMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="AI Model options"
                    data-testid="ai-model-popover"
                    className="studio-glass-surface v3-panel-enter absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 min-w-[210px] overflow-y-auto rounded-[10px] border border-[var(--border-strong)] p-1"
                  >
                    {modelChoices.map((m) => {
                      const selected = m.value === ai.settings.model;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          data-testid={`ai-model-option-${m.value}`}
                          onClick={() => {
                            ai.updateSettings({ model: m.value, modelCustomized: true });
                            setModelMenuOpen(false);
                          }}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[12px] transition-colors duration-150 md:min-h-[30px] ${
                            selected
                              ? 'border-[var(--border-subtle)] bg-[var(--bg-active-row)] font-medium text-[var(--text-primary)]'
                              : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span className="truncate">{m.label}</span>
                          {selected && (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Matte Streaming Chat Stream */}
      <div
        data-testid="ai-message-stream"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-[var(--bg-surface)] px-3 py-3 md:space-y-3.5 md:px-3.5"
      >
        {messages.length === 0 && (
          <div className="px-1 py-4 text-[var(--text-secondary)] md:py-5">
            <div className="mb-1.5 flex items-center gap-2">
              {isLabMode ? (
                <BookOpen
                  className="h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              ) : (
                <Terminal
                  className="h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}
              <span className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                {isLabMode ? 'Research Assistant' : 'Code Assistant'}
              </span>
            </div>
            <p className="max-w-[40ch] text-[13px] leading-[1.5] text-[var(--text-secondary)]">
              {isLabMode
                ? 'Summarize PDFs, extract formulas, or study with page-cited answers grounded in your documents.'
                : 'Inspect C++23 semantics, trace compiler diagnostics, or generate hash-verified diff patches.'}
            </p>

            {/* Quiet Prompt-Starter Hints */}
            <div className="mt-4 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {emptyPromptHints.map((hint) => (
                <button
                  key={hint}
                  type="button"
                  onClick={() => {
                    setPrompt(hint);
                    composerInputRef.current?.focus();
                  }}
                  className="flex w-full items-center justify-between gap-2 py-2 text-left text-[12.5px] text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--text-primary)]"
                >
                  <span className="truncate">{hint}</span>
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 opacity-60"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const thoughtOpen = expandedThoughts[msg.id] ?? Boolean(msg.isStreaming && msg.thought);

          return (
            <div
              key={msg.id}
              data-testid={`ai-msg-${msg.role}`}
              className={
                isUser
                  ? 'v3-msg-enter rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5'
                  : `v3-msg-enter border-l-2 py-1 pl-3 pr-0.5 ${
                      msg.isStreaming
                        ? 'border-l-[var(--accent)]'
                        : 'border-l-[var(--border-subtle)]'
                    }`
              }
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)]">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {isUser ? 'You' : 'Assistant'}
                  </span>
                  {!isUser && msg.isStreaming && (
                    <span className="inline-flex items-center gap-1 font-sans text-[11.5px] text-[var(--accent)]">
                      <Loader2
                        className="h-3 w-3 animate-spin"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span>Streaming</span>
                    </span>
                  )}
                </div>
                {msg.contextLabels && msg.contextLabels.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1">
                    {msg.contextLabels.map((lbl) => (
                      <span
                        key={lbl}
                        className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-secondary)]"
                      >
                        {lbl}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Quiet Hairline Thinking Accordion */}
              {!isUser && msg.thought && (
                <div className="mb-2 border-l-2 border-l-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] pl-2.5">
                  <button
                    type="button"
                    data-testid="ai-thinking-toggle"
                    aria-expanded={thoughtOpen}
                    onClick={() =>
                      setExpandedThoughts((prev) => ({
                        ...prev,
                        [msg.id]: !thoughtOpen,
                      }))
                    }
                    className="flex w-full items-center gap-1.5 py-1 text-left font-sans text-[12px] text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)]"
                  >
                    {thoughtOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>{msg.isStreaming ? 'Thinking...' : 'Reasoning'}</span>
                  </button>
                  {thoughtOpen && (
                    <pre className="mt-1 max-h-40 overflow-y-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 font-mono text-[11.5px] leading-[1.5] text-[var(--text-muted)] whitespace-pre-wrap">
                      {msg.thought}
                    </pre>
                  )}
                </div>
              )}

              {/* Collapsible Agent Repair Trace Timeline */}
              {!isUser && msg.agentTrace && msg.agentTrace.length > 0 && (
                <AgentTraceTimeline
                  steps={msg.agentTrace}
                  verifiedRepair={msg.verifiedRepair}
                  isStreaming={msg.isStreaming}
                />
              )}

              <MarkdownMessageBody
                content={msg.content}
                onJumpToLine={onJumpToLine}
                onJumpToDocumentPage={onJumpToDocumentPage}
                onInsertSnippet={isLabMode ? undefined : onInsertSnippet}
              />

              {/* 1-Click Import Banner when /tests emits structured JSON test cases */}
              {!isLabMode &&
                !isUser &&
                !msg.isStreaming &&
                onImportTestCases &&
                (() => {
                  const detectedCases = parseGeneratedTestCases(msg.content);
                  if (detectedCases.length === 0) return null;
                  const importedCount = importedTestMsgIds[msg.id];
                  return (
                    <div
                      data-testid="ai-generated-tests-card"
                      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                        <FlaskConical
                          className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="font-mono tabular-nums text-[var(--text-primary)]">
                          {detectedCases.length}
                        </span>
                        <span className="truncate">
                          test {detectedCases.length === 1 ? 'case' : 'cases'} ready to import
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid="ai-add-test-cases-btn"
                        onClick={() => {
                          onImportTestCases(detectedCases);
                          setImportedTestMsgIds((prev) => ({
                            ...prev,
                            [msg.id]: detectedCases.length,
                          }));
                        }}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:h-7 md:min-h-0"
                      >
                        {importedCount ? (
                          <>
                            <Check className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                            <span>Added to Test Cases</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                            <span>Add to Test Cases</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })()}

              {msg.isStreaming &&
                !msg.content &&
                !msg.thought &&
                !(msg.agentTrace && msg.agentTrace.length > 0) && (
                  <div className="flex items-center gap-1.5 py-1 font-mono text-[12px] text-[var(--text-muted)]">
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin text-[var(--accent)]"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span>Streaming response...</span>
                  </div>
                )}

              {msg.error && (
                <div className="mt-2 rounded-[6px] border border-[color-mix(in_srgb,var(--status-error)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)] px-2.5 py-1.5 text-[12px] text-[var(--status-error)]">
                  {msg.error}
                </div>
              )}

              {/* Diff Review Cards */}
              {msg.patches && msg.patches.length > 0 && (
                <div className="mt-2">
                  {msg.patches.map((patch) => (
                    <DiffProposalCard
                      key={patch.id}
                      patch={patch}
                      currentFileHash={
                        activeFile && patch.fileName === activeFile.name ? activeFileHash : null
                      }
                      onPreview={(p) => onPreviewPatch(msg.id, p)}
                      onAccept={(patchId) => void ai.acceptPatch(msg.id, patchId)}
                      onReject={(patchId) => ai.rejectPatch(msg.id, patchId)}
                      onRegenerate={() =>
                        void ai.sendMessage(
                          `Regenerate the edit for ${patch.fileName} against the latest file contents.`,
                          { includeFile: true, includeDiagnostics: true }
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {ai.rateLimitRetrySeconds !== null && (
          <div
            data-testid="rate-limit-banner"
            className="flex items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--status-warning)]"
          >
            <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="tabular-nums">
              Rate limited — retry in {formatCountdown(ai.rateLimitRetrySeconds)}
            </span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Pinned Matte Composer Dock */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 md:px-3 md:py-2.5">
        {/* Document Grounding Chips Row (Always shown in Research Lab; shown in Code Studio only when doc open/pinned) */}
        {showDocumentGrounding && (
          <div
            data-testid="ai-doc-grounding-row"
            className="mb-2 flex flex-wrap items-center gap-1.5"
          >
            {activeDocument && (
              <div
                className={`inline-flex min-h-[44px] max-w-full shrink-0 items-center gap-1 rounded-[6px] border px-2 font-sans text-[12px] font-medium transition-colors duration-150 md:h-[26px] md:min-h-0 ${
                  effectiveIncludeActiveDoc
                    ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <button
                  type="button"
                  data-testid="ctx-pill-active-doc"
                  aria-pressed={effectiveIncludeActiveDoc}
                  onClick={() => ai.setIncludeActiveDocument?.(!effectiveIncludeActiveDoc)}
                  title={`Toggle active reader document (${activeDocument.title}, page ${activeDocument.currentPage})`}
                  className="inline-flex min-w-0 items-center gap-1.5"
                >
                  <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="max-w-[140px] truncate">{activeDocument.title}</span>
                  <span className="shrink-0 font-mono text-[11.5px] tabular-nums opacity-85">
                    · p.{activeDocument.currentPage}
                  </span>
                </button>
                {pinnedDocIds.includes(activeDocument.docId) && ai.unpinDocument && (
                  <button
                    type="button"
                    data-testid={`ctx-unpin-doc-${activeDocument.docId}`}
                    aria-label={`Unpin ${activeDocument.title}`}
                    onClick={() => void ai.unpinDocument?.(activeDocument.docId)}
                    className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                  >
                    <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {pinnedDocIds
              .filter((docId) => docId !== activeDocument?.docId)
              .map((docId) => {
                const docMeta = availableDocuments.find((d) => d.id === docId);
                const label = docMeta?.name ?? docId;
                return (
                  <span
                    key={docId}
                    data-testid={`ctx-pinned-doc-${docId}`}
                    className="inline-flex min-h-[44px] max-w-[175px] shrink-0 items-center gap-1 rounded-[6px] border border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] bg-[var(--accent-subtle)] px-2 font-sans text-[12px] font-medium text-[var(--accent)] md:h-[26px] md:min-h-0"
                  >
                    <Pin className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate">{label}</span>
                    {ai.unpinDocument && (
                      <button
                        type="button"
                        data-testid={`ctx-unpin-doc-${docId}`}
                        aria-label={`Unpin ${label}`}
                        onClick={() => void ai.unpinDocument?.(docId)}
                        className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                      >
                        <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                  </span>
                );
              })}

            {availableDocuments.length > 0 && ai.togglePinDocument ? (
              <div ref={docPickerRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="ctx-add-doc-btn"
                  aria-haspopup="listbox"
                  aria-expanded={docPickerOpen}
                  onClick={() => setDocPickerOpen((prev) => !prev)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-sans text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-[26px] md:min-h-0"
                >
                  <Plus className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Doc</span>
                </button>

                {docPickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Pin documents to chat"
                    data-testid="ctx-doc-picker-popover"
                    className="studio-glass-surface v3-panel-enter absolute bottom-full left-0 z-50 mb-1.5 max-h-64 w-64 overflow-y-auto rounded-[10px] border border-[var(--border-strong)] p-1"
                  >
                    <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)]">
                      <span>Pin workspace documents</span>
                      <span className="font-mono tabular-nums">
                        {pinnedDocIds.length}/{MAX_PINNED_DOCS_PER_THREAD}
                      </span>
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {availableDocuments.map((doc) => {
                        const isPinned = pinnedDocIds.includes(doc.id);
                        const atLimit =
                          !isPinned && pinnedDocIds.length >= MAX_PINNED_DOCS_PER_THREAD;
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            role="option"
                            aria-selected={isPinned}
                            disabled={atLimit}
                            data-testid={`ctx-doc-option-${doc.id}`}
                            onClick={() => void ai.togglePinDocument?.(doc.id)}
                            className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-[6px] border px-2 py-1 text-left text-[12px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 md:min-h-[28px] ${
                              isPinned
                                ? 'border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] bg-[var(--accent-subtle)] font-medium text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <FileText
                                className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span className="truncate">{doc.name}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {doc.pageCount ? (
                                <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                  {doc.pageCount}p
                                </span>
                              ) : null}
                              {isPinned && (
                                <Check
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                                  strokeWidth={1.75}
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              isLabMode &&
              !activeDocument &&
              pinnedDocIds.length === 0 && (
                <span className="inline-flex h-[26px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-[11.5px] text-[var(--text-muted)]">
                  <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>Upload a PDF or open a note to ground chats</span>
                </span>
              )
            )}

            {hasDocumentContextActive && (
              <span
                data-testid="ctx-doc-token-meter"
                title={
                  docContextPagesLabel
                    ? `Document grounding coverage: ${docContextPagesLabel}`
                    : 'Estimated document context tokens'
                }
                className="ml-auto inline-flex h-[24px] shrink-0 items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]"
              >
                ~{formatCompactTokenCount(docContextTokens)} /{' '}
                {formatCompactTokenCount(docContextBudget)} tok
              </span>
            )}
          </div>
        )}

        {/* Code Studio Context Chips ONLY (NEVER rendered in Research Lab; + Errors ONLY when diagnosticCount > 0) */}
        {!isLabMode && (activeFile || selection || diagnosticCount > 0 || terminalOutput.trim().length > 0) && (
          <div
            data-testid="ai-code-context-row"
            className="mb-2 flex flex-nowrap items-center gap-1.5 overflow-x-auto md:flex-wrap"
          >
            {activeFile && (
              <button
                type="button"
                data-testid="ctx-pill-file"
                aria-pressed={effectiveIncludeFile}
                onClick={toggleIncludeCode}
                className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-mono text-[12px] font-medium transition-colors duration-150 md:h-[26px] md:min-h-0 md:px-2 ${
                  effectiveIncludeFile
                    ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                @{activeFile.name}
              </button>
            )}
            {selection && (
              <button
                type="button"
                data-testid="ctx-pill-selection"
                aria-pressed={includeSelection}
                onClick={() => setIncludeSelection((p) => !p)}
                className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium tabular-nums transition-colors duration-150 md:h-[26px] md:min-h-0 md:px-2 ${
                  includeSelection
                    ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                + Selection (L{selection.startLine}–{selection.endLine})
              </button>
            )}
            {diagnosticCount > 0 && (
              <button
                type="button"
                data-testid="ctx-pill-errors"
                aria-pressed={includeDiagnostics}
                onClick={() => setIncludeDiagnostics((p) => !p)}
                className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium tabular-nums transition-colors duration-150 md:h-[26px] md:min-h-0 md:px-2 ${
                  includeDiagnostics
                    ? 'border-[color-mix(in_srgb,var(--status-error)_45%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-error)_12%,transparent)] text-[var(--status-error)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                + Errors ({diagnosticCount})
              </button>
            )}
            {terminalOutput.trim().length > 0 && (
              <button
                type="button"
                data-testid="ctx-pill-terminal"
                aria-pressed={includeTerminal}
                onClick={() => setIncludeTerminal((p) => !p)}
                className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors duration-150 md:h-[26px] md:min-h-0 md:px-2 ${
                  includeTerminal
                    ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                + Terminal
              </button>
            )}
          </div>
        )}

        {/* Pending Attachment Chips */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1">
            {attachments.map((att, idx) => (
              <span
                key={`${att.name}-${idx}`}
                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-sans text-[11.5px] text-[var(--text-secondary)]"
              >
                <span className="max-w-[120px] truncate">{att.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center transition-colors duration-150 hover:text-[var(--text-primary)] md:min-h-0 md:min-w-0"
                  onClick={() => {
                    setAttachments((prev) => prev.filter((_, i) => i !== idx));
                    if (attachmentError) setAttachmentError(null);
                  }}
                >
                  <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {attachmentError && (
          <div
            role="alert"
            data-testid="ai-attachment-error"
            className="mb-2 flex items-center justify-between gap-2 rounded-[6px] border border-[color-mix(in_srgb,var(--status-error)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)] px-2.5 py-1 text-[12px] text-[var(--status-error)]"
          >
            <span className="min-w-0 flex-1 break-words">{attachmentError}</span>
            <button
              type="button"
              aria-label="Dismiss attachment warning"
              onClick={() => setAttachmentError(null)}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center opacity-80 transition-opacity duration-150 hover:opacity-100 md:h-5 md:w-5 md:min-h-0 md:min-w-0"
            >
              <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Clear confirmation status */}
        {clearNotice && (
          <div
            role="status"
            aria-live="polite"
            data-testid="ai-clear-notice"
            className="mb-2 flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]"
          >
            <Check
              className="h-3 w-3 shrink-0 text-[var(--status-success)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>{clearNotice}</span>
          </div>
        )}

        {/* Auto-Fix Agent Optional Test Stdin / Expected Output Row (Code Studio only) */}
        {!isLabMode && agentMode === 'agent_repair' && (
          <div className="mb-2">
            {isCppOrCFile ? (
              <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <button
                  type="button"
                  data-testid="agent-io-toggle"
                  aria-expanded={agentConfigOpen}
                  onClick={() => setAgentConfigOpen((prev) => !prev)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)] md:min-h-0"
                >
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px]">
                    <SlidersHorizontal
                      className="h-3 w-3 shrink-0"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span>Test Stdin / Expected Output (optional)</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(agentStdin.length > 0 || agentExpectedOutput.length > 0) && (
                      <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--accent)]">
                        Configured
                      </span>
                    )}
                    {agentConfigOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </div>
                </button>
                {agentConfigOpen && (
                  <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[11.5px] text-[var(--text-muted)]">
                        Test Stdin
                      </span>
                      <textarea
                        rows={2}
                        data-testid="agent-stdin-input"
                        value={agentStdin}
                        onChange={(e) => setAgentStdin(e.target.value)}
                        placeholder="Optional stdin..."
                        className="w-full resize-none rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[11.5px] text-[var(--text-muted)]">
                        Expected Output
                      </span>
                      <textarea
                        rows={2}
                        data-testid="agent-expected-output-input"
                        value={agentExpectedOutput}
                        onChange={(e) => setAgentExpectedOutput(e.target.value)}
                        placeholder="Optional expected stdout..."
                        className="w-full resize-none rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                  </div>
                )}
              </div>
            ) : (
              <div
                data-testid="agent-cpp-only-notice"
                className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]"
              >
                Auto-Fix requires an active C or C++ file (.cpp / .c).
              </div>
            )}
          </div>
        )}

        {/* Composer Input Box: crisp 1px --border-strong frame, 8px radius, subtle --accent focus ring */}
        <div
          className={`relative rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-subtle)] ${
            isMobile ? 'flex flex-col gap-1 p-1.5' : 'flex flex-col gap-1.5 p-2.5'
          }`}
        >
          {slashSuggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Slash commands"
              data-testid="ai-slash-menu"
              className="studio-glass-surface v3-panel-enter mb-1 flex flex-col gap-0.5 rounded-[10px] border border-[var(--border-strong)] p-1"
            >
              {slashSuggestions.map((cmd, idx) => {
                const selected = idx === slashActiveIndex;
                return (
                  <button
                    key={cmd.command}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-testid={`ai-slash-option-${cmd.command.slice(1)}`}
                    onMouseEnter={() => setSlashActiveIndex(idx)}
                    onClick={() => handleSelectSlashSuggestion(cmd, 'activate')}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[12px] transition-colors duration-150 md:min-h-0 ${
                      selected
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-active-row)]'
                        : 'border-transparent hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span className="shrink-0 font-mono font-medium text-[var(--accent)]">
                      {cmd.usage ?? cmd.command}
                    </span>
                    <span className="truncate text-[var(--text-muted)]">{cmd.description}</span>
                  </button>
                );
              })}
              <div className="hidden items-center justify-between border-t border-[var(--border-subtle)] px-2 pt-1 font-mono text-[11px] text-[var(--text-muted)] md:flex">
                <span>Tab complete · Enter run</span>
                <span>Esc dismiss</span>
              </div>
            </div>
          )}

          <div className={isMobile ? 'flex items-end gap-1.5' : 'flex flex-col gap-1.5'}>
            {isMobile && (
              <div className="flex shrink-0 items-center">
                <button
                  type="button"
                  title="Attach image, PDF, or source file"
                  aria-label="Attach file"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Paperclip className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            )}

            <textarea
              ref={composerInputRef}
              rows={isMobile ? 1 : 2}
              data-testid="ai-composer-input"
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setSlashDismissedPrompt(null);
              }}
              onKeyDown={(e) => {
                if (slashSuggestions.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashActiveIndex((prev) => (prev + 1) % slashSuggestions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashActiveIndex(
                      (prev) => (prev - 1 + slashSuggestions.length) % slashSuggestions.length
                    );
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setSlashDismissedPrompt(prompt);
                    return;
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const chosen = slashSuggestions[slashActiveIndex] ?? slashSuggestions[0];
                    if (chosen) handleSelectSlashSuggestion(chosen, 'complete');
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const chosen = slashSuggestions[slashActiveIndex] ?? slashSuggestions[0];
                    if (chosen) handleSelectSlashSuggestion(chosen, 'activate');
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                isLabMode
                  ? agentMode === 'socratic_tutor'
                    ? explanationLanguage === 'km'
                      ? 'សួរសំណួរអំពីឯកសាររបស់អ្នក...'
                      : isMobile
                        ? 'Ask for a study hint or /summarize...'
                        : 'Ask for a study hint or type /summarize...'
                    : isMobile
                      ? 'Ask about documents or /summarize...'
                      : 'Ask about your PDFs or notes, or type /summarize...'
                  : agentMode === 'agent_repair'
                    ? isMobile
                      ? 'Repair goal or /commands...'
                      : 'Optional repair goal, or press Enter to run Auto-Fix...'
                    : agentMode === 'socratic_tutor'
                      ? explanationLanguage === 'km'
                        ? 'សួរសំណួរអំពីកូដរបស់អ្នក...'
                        : isMobile
                          ? 'Ask for a hint or /...'
                          : 'Ask for a hint or type / for commands (/explain, /tests, /complexity)...'
                      : isMobile
                        ? 'Ask about code or /commands...'
                        : 'Ask about code, describe an edit, or type / for commands...'
              }
              className={`w-full resize-none bg-transparent font-sans text-[16px] leading-[1.45] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-[13px] md:leading-[1.5] ${
                isMobile ? 'max-h-28 min-h-[44px] min-w-0 flex-1 py-2.5' : 'max-h-32'
              }`}
            />

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.md,.cpp,.cc,.h,.hpp,.c,.py,.js,.ts,.sql,.html"
              className="hidden"
              onChange={handleAttachFiles}
            />

            <div
              className={
                isMobile ? 'flex shrink-0 items-center' : 'flex items-center justify-between pt-0.5'
              }
            >
              {!isMobile && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Attach image, PDF, or source file"
                    aria-label="Attach file"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Paperclip className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2">
                {!isMobile && !ai.isStreaming && (
                  <kbd className="hidden select-none rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)] sm:inline">
                    Enter
                  </kbd>
                )}

                {ai.isStreaming ? (
                  <button
                    type="button"
                    data-testid="ai-stop-btn"
                    onClick={ai.stopStream}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--status-error)] bg-[var(--status-error)] text-[12.5px] font-medium text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 ${
                      isMobile ? 'h-[44px] min-w-[44px] px-3' : 'h-7 px-3'
                    }`}
                  >
                    <Square className="h-3 w-3 fill-current" strokeWidth={1.75} aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="ai-send-btn"
                    disabled={
                      !isLabMode && agentMode === 'agent_repair' ? !isCppOrCFile : !prompt.trim()
                    }
                    onClick={() => void handleSend()}
                    aria-label={!isLabMode && agentMode === 'agent_repair' ? 'Auto-Fix' : 'Send'}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 ${
                      isMobile ? 'h-[44px] min-w-[44px] px-3' : 'h-7 px-3'
                    }`}
                  >
                    {!isLabMode && agentMode === 'agent_repair' ? (
                      <Wrench className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span
                      className={
                        isMobile && (isLabMode || agentMode !== 'agent_repair') ? 'sr-only' : ''
                      }
                    >
                      {!isLabMode && agentMode === 'agent_repair' ? 'Auto-Fix' : 'Send'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Thread Drawer Slide-Over (Matte Surface) */}
      {drawerOpen && (
        <ThreadDrawer
          threads={ai.threads}
          activeThreadId={ai.activeThreadId}
          onSelectThread={ai.selectThread}
          onCreateThread={async () => {
            await ai.createThread();
          }}
          onRenameThread={ai.renameThread}
          onClearActiveThread={handleClearChat}
          onDeleteThread={ai.deleteThread}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </aside>
  );
};
