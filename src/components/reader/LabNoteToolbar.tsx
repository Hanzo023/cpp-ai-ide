import type React from 'react';
import {
  Bold,
  Code,
  Download,
  Eye,
  Heading2,
  Italic,
  List,
  MessageSquare,
  Pencil,
  Quote,
} from 'lucide-react';

export type LabNoteFormatAction = 'bold' | 'italic' | 'h2' | 'quote' | 'code' | 'list';

export interface LabNoteToolbarProps {
  previewMode: boolean;
  onFormatAction: (action: LabNoteFormatAction) => void;
  onTogglePreview: () => void;
  onDiscussNote?: () => void;
  onExportMarkdown?: () => void;
}

export interface MarkdownFormatResult {
  nextContent: string;
  selectionStart: number;
  selectionEnd: number;
}

/**
 * Applies a lean Markdown formatting edit around the current selection bounds
 * so App.tsx can wire Monaco or plain-text note buffers without boilerplate.
 */
export function applyMarkdownFormat(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  action: LabNoteFormatAction
): MarkdownFormatResult {
  const start = Math.max(0, Math.min(selectionStart, content.length));
  const end = Math.max(start, Math.min(selectionEnd, content.length));
  const before = content.slice(0, start);
  const selected = content.slice(start, end);
  const after = content.slice(end);

  if (action === 'bold') {
    const inner = selected || 'bold text';
    const inserted = `**${inner}**`;
    return {
      nextContent: `${before}${inserted}${after}`,
      selectionStart: start + 2,
      selectionEnd: start + 2 + inner.length,
    };
  }

  if (action === 'italic') {
    const inner = selected || 'italic text';
    const inserted = `*${inner}*`;
    return {
      nextContent: `${before}${inserted}${after}`,
      selectionStart: start + 1,
      selectionEnd: start + 1 + inner.length,
    };
  }

  const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
  const lead = needsLeadingNewline ? '\n' : '';

  if (action === 'h2') {
    const inner = selected || 'Section Heading';
    const inserted = `${lead}## ${inner}`;
    const offset = start + lead.length + 3;
    return {
      nextContent: `${before}${inserted}${after}`,
      selectionStart: offset,
      selectionEnd: offset + inner.length,
    };
  }

  if (action === 'quote') {
    const inner = selected || 'Quoted excerpt';
    const quoted = inner
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    const inserted = `${lead}${quoted}`;
    const offset = start + lead.length + 2;
    return {
      nextContent: `${before}${inserted}${after}`,
      selectionStart: offset,
      selectionEnd: start + inserted.length,
    };
  }

  if (action === 'list') {
    const inner = selected || 'List item';
    const bulleted = inner
      .split('\n')
      .map((line) => `- ${line}`)
      .join('\n');
    const inserted = `${lead}${bulleted}`;
    const offset = start + lead.length + 2;
    return {
      nextContent: `${before}${inserted}${after}`,
      selectionStart: offset,
      selectionEnd: start + inserted.length,
    };
  }

  // Fenced code block
  const inner = selected || '// C++ snippet';
  const inserted = `${lead}\`\`\`cpp\n${inner}\n\`\`\``;
  const offset = start + lead.length + 7;
  return {
    nextContent: `${before}${inserted}${after}`,
    selectionStart: offset,
    selectionEnd: offset + inner.length,
  };
}

const FORMAT_BUTTONS: Array<{
  action: LabNoteFormatAction;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { action: 'bold', label: 'Bold', shortLabel: 'B', icon: Bold },
  { action: 'italic', label: 'Italic', shortLabel: 'I', icon: Italic },
  { action: 'h2', label: 'Heading 2', shortLabel: 'H2', icon: Heading2 },
  { action: 'quote', label: 'Blockquote', shortLabel: 'Quote', icon: Quote },
  { action: 'code', label: 'Code Block', shortLabel: 'Code', icon: Code },
  { action: 'list', label: 'Bullet List', shortLabel: 'List', icon: List },
];

export const LabNoteToolbar: React.FC<LabNoteToolbarProps> = ({
  previewMode,
  onFormatAction,
  onTogglePreview,
  onDiscussNote,
  onExportMarkdown,
}) => {
  return (
    <div
      role="toolbar"
      aria-label="Lab Note Markdown formatting"
      data-testid="lab-note-toolbar"
      className="flex min-h-[36px] w-full min-w-0 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--text-secondary)] md:h-8 md:min-h-0"
    >
      {/* Left: Markdown Formatting Actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        {FORMAT_BUTTONS.map(({ action, label, icon: Icon }) => (
          <button
            key={action}
            type="button"
            data-testid={`lab-note-fmt-${action}`}
            aria-label={label}
            title={label}
            disabled={previewMode}
            onClick={() => onFormatAction(action)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] px-1.5 font-sans text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 md:h-6 md:min-h-0 md:min-w-[26px]"
          >
            <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        ))}
      </div>

      {/* Right: Preview Toggle, Discuss Note, Export .md */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="lab-note-preview-toggle"
          aria-pressed={previewMode}
          onClick={onTogglePreview}
          className={`inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border px-2 font-sans text-[11.5px] font-medium transition-colors duration-150 md:h-6 md:min-h-0 ${
            previewMode
              ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          {previewMode ? (
            <>
              <Pencil className="h-3 w-3" strokeWidth={1.75} />
              <span>Edit</span>
            </>
          ) : (
            <>
              <Eye className="h-3 w-3" strokeWidth={1.75} />
              <span>Preview</span>
            </>
          )}
        </button>

        {onDiscussNote && (
          <button
            type="button"
            data-testid="lab-note-discuss-btn"
            onClick={onDiscussNote}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-sans text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:min-h-0"
          >
            <MessageSquare className="h-3 w-3" strokeWidth={1.75} />
            <span>Discuss Note</span>
          </button>
        )}

        {onExportMarkdown && (
          <button
            type="button"
            data-testid="lab-note-export-btn"
            onClick={onExportMarkdown}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-sans text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:min-h-0"
          >
            <Download className="h-3 w-3" strokeWidth={1.75} />
            <span>Export .md</span>
          </button>
        )}
      </div>
    </div>
  );
};
