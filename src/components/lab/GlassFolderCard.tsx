import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  Code2,
  FileText,
  MoreVertical,
  NotebookPen,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { FolderPreviewItem, FolderWithStats } from '@/hooks/useResearchLab';
import './glass-folder.css';

export interface GlassFolderCardProps {
  stats: FolderWithStats;
  index: number;
  onOpen: (folderId: string) => void;
  onQuickUpload?: (folderId: string, files: File[]) => void;
  onDropFiles?: (folderId: string, files: File[]) => void;
  onRename?: (folderId: string, newName: string) => void;
  onDelete?: (folderId: string) => void;
}

const ACCEPTED_QUICK_UPLOAD = '.pdf,.docx,.png,.jpg,.jpeg,.webp,.md,.txt';

const DROPPABLE_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.md',
  '.txt',
]);

function isDroppableLabFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx > 0 && DROPPABLE_EXTENSIONS.has(lower.slice(dotIdx))) {
    return true;
  }
  return (
    file.type === 'application/pdf' ||
    file.type.startsWith('image/') ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}

function formatArtifactSummary(stats: FolderWithStats): string {
  if (stats.totalCount === 0) return 'Empty folder';

  const parts: string[] = [];
  const pdfCount = stats.documents.filter(
    (doc) => doc.ext.toLowerCase() === '.pdf' || doc.mime === 'application/pdf'
  ).length;
  const otherDocCount = stats.documents.length - pdfCount;

  if (pdfCount > 0) {
    parts.push(`${pdfCount} ${pdfCount === 1 ? 'PDF' : 'PDFs'}`);
  }
  if (otherDocCount > 0) {
    parts.push(`${otherDocCount} ${otherDocCount === 1 ? 'doc' : 'docs'}`);
  }
  if (stats.notes.length > 0) {
    parts.push(`${stats.notes.length} ${stats.notes.length === 1 ? 'note' : 'notes'}`);
  }
  if (stats.codeFiles.length > 0) {
    const allCpp = stats.codeFiles.every(
      (f) => f.language === 'cpp' || /\.(cpp|cc|cxx|hpp|h)$/i.test(f.name)
    );
    if (allCpp) {
      parts.push(`${stats.codeFiles.length} .cpp`);
    } else {
      parts.push(`${stats.codeFiles.length} ${stats.codeFiles.length === 1 ? 'file' : 'files'}`);
    }
  }

  return parts.join(' · ');
}

function getPreviewBadgeLabel(kind: FolderPreviewItem['kind']): string {
  switch (kind) {
    case 'pdf':
      return 'PDF';
    case 'note':
      return 'MD';
    case 'code':
      return 'CODE';
    default:
      return 'DOC';
  }
}

function PreviewKindIcon({ kind }: { kind: FolderPreviewItem['kind'] }) {
  switch (kind) {
    case 'code':
      return <Code2 className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />;
    case 'note':
      return (
        <NotebookPen
          className="h-3 w-3 shrink-0 text-[var(--status-info)]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'pdf':
      return (
        <FileText
          className="h-3 w-3 shrink-0 text-[var(--status-error)]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    default:
      return (
        <FileText
          className="h-3 w-3 shrink-0 text-[var(--text-secondary)]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
  }
}

interface SheetDescriptor {
  key: string;
  slot: 'back' | 'middle' | 'front';
  item: FolderPreviewItem | null;
}

function buildSheetDescriptors(previews: FolderPreviewItem[]): SheetDescriptor[] {
  if (previews.length === 0) {
    return [
      { key: 'blank-back', slot: 'back', item: null },
      { key: 'blank-front', slot: 'front', item: null },
    ];
  }
  if (previews.length === 1) {
    return [
      { key: 'blank-back', slot: 'back', item: null },
      { key: previews[0].id, slot: 'middle', item: previews[0] },
    ];
  }
  if (previews.length === 2) {
    return [
      { key: previews[1].id, slot: 'back', item: previews[1] },
      { key: previews[0].id, slot: 'front', item: previews[0] },
    ];
  }
  return [
    { key: previews[2].id, slot: 'back', item: previews[2] },
    { key: previews[1].id, slot: 'middle', item: previews[1] },
    { key: previews[0].id, slot: 'front', item: previews[0] },
  ];
}

export const GlassFolderCard: React.FC<GlassFolderCardProps> = ({
  stats,
  index,
  onOpen,
  onQuickUpload,
  onDropFiles,
  onRename,
  onDelete,
}) => {
  const { folder, previews } = stats;
  const [dragOver, setDragOver] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(folder.name);

  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const menuId = useId();

  const uploadHandler = onDropFiles ?? onQuickUpload;
  const hasMenuActions = Boolean(onRename || onDelete);
  const folderNumber = String(index + 1).padStart(2, '0');
  const summaryText = formatArtifactSummary(stats);
  const sheets = buildSheetDescriptors(previews);

  useEffect(() => {
    if (!isRenaming) {
      setDraftName(folder.name);
    }
  }, [folder.name, isRenaming]);

  useEffect(() => {
    if (isRenaming) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [isRenaming]);

  // Close popover menu on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const commitRename = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== folder.name) {
      onRename?.(folder.id, trimmed);
    } else {
      setDraftName(folder.name);
    }
    setIsRenaming(false);
  };

  const cancelRename = () => {
    setDraftName(folder.name);
    setIsRenaming(false);
  };

  const handleDragEnter = (event: React.DragEvent<HTMLElement>) => {
    if (!uploadHandler) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    if (!uploadHandler) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: React.DragEvent<HTMLElement>) => {
    if (!uploadHandler) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragOver(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!uploadHandler) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDragOver(false);

    const dropped = Array.from(event.dataTransfer.files ?? []);
    if (dropped.length === 0) return;
    const matched = dropped.filter(isDroppableLabFile);
    uploadHandler(folder.id, matched.length > 0 ? matched : dropped);
  };

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (selected.length > 0 && onQuickUpload) {
      onQuickUpload(folder.id, selected);
    }
  };

  return (
    <article
      className="glass-folder-card select-none"
      data-accent={folder.accent}
      data-drag-over={dragOver ? 'true' : 'false'}
      data-testid={`glass-folder-card-${folder.id}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Layer 1: Stepped SVG Folder Backplate + Top-Left Tab */}
      <div className="glass-folder-backplate" aria-hidden="true">
        <svg
          className="glass-folder-silhouette"
          viewBox="0 0 320 214"
          preserveAspectRatio="none"
          focusable="false"
          aria-hidden="true"
        >
          <path
            d="M 10 1 L 106 1 C 113 1 117 4 121 10 L 130 22 C 133 26 137 28 143 28 L 310 28 C 315 28 319 32 319 37 L 319 204 C 319 209 315 213 310 213 L 10 213 C 5 213 1 209 1 204 L 1 10 C 1 5 5 1 10 1 Z"
            fill="var(--lab-folder-back-bg)"
            stroke="var(--border-subtle)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="glass-folder-tab-label">
          <span className="font-mono text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
            {folderNumber}
          </span>
          <span className="glass-folder-accent-bar" />
        </div>
      </div>

      {/* Layer 2: 2–3 Opaque Peeking Inner Sheets */}
      <div className="glass-folder-sheets" aria-hidden="true">
        {sheets.map((sheet) => (
          <div key={sheet.key} className="glass-folder-sheet" data-slot={sheet.slot}>
            {sheet.item ? (
              <>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <PreviewKindIcon kind={sheet.item.kind} />
                    <span className="truncate text-[11px] font-medium text-[var(--text-primary)]">
                      {sheet.item.title}
                    </span>
                  </div>
                  <span className="shrink-0 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                    {getPreviewBadgeLabel(sheet.item.kind)}
                  </span>
                </div>
                {sheet.item.snippet ? (
                  <p className="truncate font-mono text-[11px] leading-snug text-[var(--text-secondary)]">
                    {sheet.item.snippet}
                  </p>
                ) : (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="glass-folder-sheet-rule w-4/5" />
                    <div className="glass-folder-sheet-rule w-3/5" />
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-2 pt-1">
                <div className="glass-folder-sheet-rule w-2/5" />
                <div className="glass-folder-sheet-rule w-5/6" />
                <div className="glass-folder-sheet-rule w-3/5" />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Layer 3: Translucent Glass Front Pocket */}
      <div className="glass-folder-pocket" aria-hidden="true">
        {dragOver && (
          <div className="absolute right-3 top-2.5 inline-flex items-center gap-1 rounded-[4px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)]">
            <Upload className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            <span>Drop to add</span>
          </div>
        )}
      </div>

      {/* Primary Keyboard/Click Open Trigger (native <button>, non-nested) */}
      {!isRenaming && (
        <button
          type="button"
          className="glass-folder-open-trigger"
          onClick={() => onOpen(folder.id)}
          aria-label={`Open folder ${folder.name}, ${summaryText}`}
        />
      )}

      {/* Layer 4: Front Pocket Footer (Name + Summary + Quick Actions) */}
      <div className="glass-folder-footer">
        <div className="flex items-end justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <div className="glass-folder-actions flex items-center gap-1">
                <input
                  ref={renameInputRef}
                  type="text"
                  value={draftName}
                  maxLength={80}
                  aria-label="Rename folder"
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitRename();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      cancelRename();
                    }
                  }}
                  onBlur={commitRename}
                  className="v3-glass-field h-7 min-w-0 flex-1 rounded-[6px] px-2 text-xs font-medium text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={commitRename}
                  aria-label="Save folder name"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--status-success)] hover:bg-[var(--bg-hover)]"
                >
                  <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={cancelRename}
                  aria-label="Cancel rename"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                </button>
              </div>
            ) : (
              <h3
                className="truncate font-sans text-sm font-semibold leading-tight text-[var(--text-primary)]"
                title={folder.name}
              >
                {folder.name}
              </h3>
            )}

            <p className="mt-1 truncate font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
              {summaryText}
            </p>
          </div>

          <div className="glass-folder-actions flex shrink-0 items-center gap-1">
            {onQuickUpload && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={ACCEPTED_QUICK_UPLOAD}
                  onChange={handleFileInputChange}
                  className="hidden"
                  tabIndex={-1}
                />
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                  aria-label={`Upload files to ${folder.name}`}
                  title="Quick upload files"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </>
            )}

            {hasMenuActions && (
              <div ref={menuContainerRef} className="relative">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenuOpen((prev) => !prev);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  aria-label={`Folder options for ${folder.name}`}
                  title="Folder options"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <MoreVertical
                    className="h-3.5 w-3.5 shrink-0"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>

                {menuOpen && (
                  <div
                    id={menuId}
                    role="menu"
                    aria-label={`${folder.name} actions`}
                    className="absolute bottom-9 right-0 z-[var(--z-popover)] w-36 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-ds-sm"
                  >
                    {onRename && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={(event) => {
                          event.stopPropagation();
                          setMenuOpen(false);
                          setDraftName(folder.name);
                          setIsRenaming(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-xs text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                      >
                        <Pencil
                          className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span>Rename</span>
                      </button>
                    )}

                    {onDelete && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={(event) => {
                          event.stopPropagation();
                          setMenuOpen(false);
                          onDelete(folder.id);
                        }}
                        className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-xs text-[var(--status-error)] transition-colors hover:bg-[var(--bg-hover)]"
                      >
                        <Trash2
                          className="h-3.5 w-3.5 shrink-0"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};
