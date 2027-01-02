import type React from 'react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Code2,
  Columns2,
  FileCode2,
  FilePenLine,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  MessagesSquare,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FORUM_CATEGORIES, type ForumCategory, type ForumThreadSummary } from '@shared/forum';
import type { DocumentTextIndex, WorkspaceDocumentMeta, WorkspaceFile } from '@shared/types';
import {
  ForumMarkdown,
  formatForumRelativeTime,
} from '@/components/forum/ForumMarkdown';
import type { ReaderSelectionPayload } from '@/components/reader/DocumentReaderPane';
import {
  applyMarkdownFormat,
  type LabNoteFormatAction,
  LabNoteToolbar,
} from '@/components/reader/LabNoteToolbar';
import type {
  FolderAccent,
  FolderWithStats,
  LinkedLabOrigin,
  ResearchFolder,
} from '../../hooks/useResearchLab';
import { GlassFolderCard } from './GlassFolderCard';

const LazyDocumentReaderPane = lazy(() =>
  import('@/components/reader/DocumentReaderPane').then((mod) => ({
    default: mod.DocumentReaderPane,
  }))
);

export interface DiscussLabTarget {
  kind: 'folder' | 'note' | 'code' | 'selection';
  title: string;
  body: string;
  category?: ForumCategory;
  tags?: string[];
  snippet?: { fileName: string; language: string; code: string } | null;
}

export interface ResearchLabHomeProps {
  folders: FolderWithStats[];
  activeFolderStats: FolderWithStats | null;
  documents: WorkspaceDocumentMeta[];
  indexesById: Record<string, DocumentTextIndex>;
  loadDocumentBytes: (docId: string) => Promise<Uint8Array>;
  loadDocumentBlobUrl: (docId: string) => Promise<string>;
  workspaceFiles: WorkspaceFile[];
  recentForumThreads: ForumThreadSummary[];
  loadingForumThreads?: boolean;
  pinnedDocIds: string[];
  indexingDocIds: string[];
  summarizingDocId?: string | null;
  getLinkedFolderForFile?: (filePath: string) => LinkedLabOrigin | null;
  onSelectFolder: (folderId: string | null) => void;
  onCreateFolder: (
    name: string,
    options?: { description?: string; accent?: FolderAccent }
  ) => ResearchFolder;
  onRenameFolder: (folderId: string, newName: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onUploadDocument: (
    file: File,
    folderId?: string
  ) => Promise<WorkspaceDocumentMeta | undefined> | Promise<void> | void;
  onDeleteDocument: (docId: string) => Promise<void> | void;
  onCreateNote: (
    folderId?: string,
    initialTitle?: string
  ) => Promise<WorkspaceFile | undefined> | Promise<void> | void;
  onUpdateNoteContent: (fileId: string, content: string) => void;
  onExportNoteMarkdown?: (file: WorkspaceFile) => void;
  onOpenCodeInStudio: (
    fileId: string,
    folderOrigin?: { folderId: string; folderName: string }
  ) => void;
  onOpenDocInCodeSplit: (docId: string) => void;
  onImportSnippetToStudio: (
    fileName: string,
    language: string,
    code: string,
    folderOrigin?: { folderId: string; folderName: string }
  ) => void;
  onOpenForum: (options?: {
    threadId?: string;
    openComposer?: boolean;
    category?: ForumCategory;
  }) => void;
  onDiscussFolderOrNote: (target: DiscussLabTarget) => void;
  onAskAiSelection?: (action: 'explain' | 'check_code', payload: ReaderSelectionPayload) => void;
  onSummarizeDocument?: (docId: string) => void;
  onQuoteToNote?: (payload: ReaderSelectionPayload) => void;
  onRunPageOcr?: (
    docId: string,
    page: number,
    canvasOrBlob: HTMLCanvasElement | Blob
  ) => Promise<unknown>;
  onDocumentPageChange?: (docId: string, page: number) => void;
  onTogglePinDocument: (docId: string) => void;
  onOpenCommandPalette: () => void;
  onSwitchToCodeStudio: () => void;
}

type FolderFilterTab = 'all' | 'notes' | 'docs' | 'code';

interface ExtractedFenceSnippet {
  id: string;
  fileName: string;
  language: string;
  code: string;
  lineCount: number;
}

const ACCENT_CHOICES: Array<{ id: FolderAccent; label: string; dotVar: string }> = [
  { id: 'slate', label: 'Slate', dotVar: 'var(--border-strong)' },
  { id: 'blue', label: 'Petrol', dotVar: 'var(--accent)' },
  { id: 'emerald', label: 'Emerald', dotVar: 'var(--status-success)' },
  { id: 'amber', label: 'Amber', dotVar: 'var(--status-warning)' },
  { id: 'rose', label: 'Ochre', dotVar: 'var(--status-error)' },
];

const FENCE_LANG_EXT: Record<string, { ext: string; normalized: string }> = {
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

const UPLOAD_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.md,.txt';

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

function isMarkdownFile(file: WorkspaceFile): boolean {
  return file.language === 'markdown' || file.name.toLowerCase().endsWith('.md');
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function buildNotePreview(markdown: string): string {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, ' [code block] ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Empty study note — click to start writing.';
  return cleaned.length > 150 ? `${cleaned.slice(0, 149).trimEnd()}…` : cleaned;
}

function getCodePreview(content: string, maxLines = 5): string {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  let startIdx = 0;
  while (startIdx < lines.length && lines[startIdx].trim() === '') {
    startIdx += 1;
  }
  const slice = lines.slice(startIdx, startIdx + maxLines);
  return slice.length > 0 ? slice.join('\n') : '// Empty file';
}

function extractNoteCodeSnippets(markdown: string, noteName: string): ExtractedFenceSnippet[] {
  const baseSlug =
    noteName
      .replace(/\.md$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'note_snippet';

  const normalized = markdown.replace(/\r\n?/g, '\n');
  const fenceRe = /```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)```/g;
  const results: ExtractedFenceSnippet[] = [];
  let idx = 0;

  for (const match of normalized.matchAll(fenceRe)) {
    const rawLang = (match[1] || 'cpp').toLowerCase();
    const mapped = FENCE_LANG_EXT[rawLang];
    const code = match[2].replace(/\n$/, '');
    if (!code.trim() || !mapped) continue;
    idx += 1;
    results.push({
      id: `snippet-${idx}`,
      fileName: idx === 1 ? `${baseSlug}.${mapped.ext}` : `${baseSlug}_${idx}.${mapped.ext}`,
      language: mapped.normalized,
      code,
      lineCount: code.split('\n').length,
    });
  }
  return results;
}

function getCategoryLabel(category: ForumCategory): string {
  return FORUM_CATEGORIES.find((c) => c.id === category)?.shortLabel ?? category;
}

function triggerBrowserMarkdownDownload(file: WorkspaceFile): void {
  const blob = new Blob([file.content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name.endsWith('.md') ? file.name : `${file.name}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export const ResearchLabHome: React.FC<ResearchLabHomeProps> = ({
  folders,
  activeFolderStats,
  documents,
  indexesById,
  loadDocumentBytes,
  loadDocumentBlobUrl,
  workspaceFiles,
  recentForumThreads,
  loadingForumThreads = false,
  pinnedDocIds,
  indexingDocIds,
  summarizingDocId = null,
  getLinkedFolderForFile,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onUploadDocument,
  onDeleteDocument,
  onCreateNote,
  onUpdateNoteContent,
  onExportNoteMarkdown,
  onOpenCodeInStudio,
  onOpenDocInCodeSplit,
  onImportSnippetToStudio,
  onOpenForum,
  onDiscussFolderOrNote,
  onAskAiSelection,
  onSummarizeDocument,
  onQuoteToNote,
  onRunPageOcr,
  onDocumentPageChange,
  onTogglePinDocument,
  onOpenCommandPalette,
  onSwitchToCodeStudio,
}) => {
  const [headerCreateOpen, setHeaderCreateOpen] = useState(false);
  const [cardCreateOpen, setCardCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderAccent, setNewFolderAccent] = useState<FolderAccent>('blue');
  const [deskDropActive, setDeskDropActive] = useState(false);
  const [folderDropActive, setFolderDropActive] = useState(false);
  const [uploadBannerError, setUploadBannerError] = useState<string | null>(null);

  const [filterTab, setFilterTab] = useState<FolderFilterTab>('all');
  const [inlineDocId, setInlineDocId] = useState<string | null>(null);
  const [inlineNoteId, setInlineNoteId] = useState<string | null>(null);
  const [notePreviewMode, setNotePreviewMode] = useState<boolean>(true);
  const [rightPanelTab, setRightPanelTab] = useState<'discussions' | 'notes'>('discussions');

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetFolderRef = useRef<string | undefined>(undefined);
  const headerPopoverRef = useRef<HTMLDivElement | null>(null);
  const headerFolderInputRef = useRef<HTMLInputElement | null>(null);
  const cardFolderInputRef = useRef<HTMLInputElement | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevFolderIdRef = useRef<string | null>(activeFolderStats?.folder.id ?? null);
  const pendingNoteIdRef = useRef<string | null>(null);

  const defaultFolderId = folders[0]?.folder.id;

  // Reset inline preview state when switching between folders (unless jumping directly to a note)
  const activeFolderId = activeFolderStats?.folder.id ?? null;
  useEffect(() => {
    if (prevFolderIdRef.current === activeFolderId) return;
    prevFolderIdRef.current = activeFolderId;
    setFilterTab('all');
    setInlineDocId(null);
    if (pendingNoteIdRef.current && activeFolderId) {
      setInlineNoteId(pendingNoteIdRef.current);
      setNotePreviewMode(true);
      pendingNoteIdRef.current = null;
    } else {
      setInlineNoteId(null);
    }
    setUploadBannerError(null);
  }, [activeFolderId]);

  useEffect(() => {
    if (headerCreateOpen) {
      headerFolderInputRef.current?.focus();
    }
  }, [headerCreateOpen]);

  useEffect(() => {
    if (cardCreateOpen) {
      cardFolderInputRef.current?.focus();
    }
  }, [cardCreateOpen]);

  // Close header "+ New Folder" popover on outside click or Escape
  useEffect(() => {
    if (!headerCreateOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (headerPopoverRef.current && !headerPopoverRef.current.contains(e.target as Node)) {
        setHeaderCreateOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHeaderCreateOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [headerCreateOpen]);

  const pinnedSet = useMemo(() => new Set(pinnedDocIds), [pinnedDocIds]);
  const indexingSet = useMemo(() => new Set(indexingDocIds), [indexingDocIds]);

  const labTotals = useMemo(() => {
    const pdfCount = documents.filter((d) => d.ext.toLowerCase() === '.pdf').length;
    const noteCount = workspaceFiles.filter(isMarkdownFile).length;
    const codeCount = workspaceFiles.filter((f) => !isMarkdownFile(f)).length;
    return {
      folderCount: folders.length,
      pdfCount,
      noteCount,
      codeCount,
    };
  }, [documents, folders.length, workspaceFiles]);

  const recentCodeFiles = useMemo(() => {
    return workspaceFiles
      .filter((f) => !isMarkdownFile(f))
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 6);
  }, [workspaceFiles]);

  const recentNotes = useMemo(() => {
    return workspaceFiles
      .filter(isMarkdownFile)
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 6);
  }, [workspaceFiles]);

  const resolveLinkedFolder = useCallback(
    (filePath: string): LinkedLabOrigin | null => {
      if (getLinkedFolderForFile) {
        return getLinkedFolderForFile(filePath);
      }
      for (const entry of folders) {
        if (entry.folder.codePaths.includes(filePath) || entry.folder.notePaths.includes(filePath)) {
          return {
            folderId: entry.folder.id,
            folderName: entry.folder.name,
            filePath,
          };
        }
      }
      return null;
    },
    [folders, getLinkedFolderForFile]
  );

  const handleUploadFiles = useCallback(
    async (fileList: File[], folderId?: string) => {
      if (fileList.length === 0) return;
      setUploadBannerError(null);
      const targetId = folderId ?? defaultFolderId;
      for (const file of fileList) {
        try {
          await onUploadDocument(file, targetId);
        } catch (err) {
          setUploadBannerError(
            err instanceof Error ? err.message : `Could not upload ${file.name}.`
          );
        }
      }
    },
    [defaultFolderId, onUploadDocument]
  );

  const openFilePickerForFolder = useCallback((folderId?: string) => {
    uploadTargetFolderRef.current = folderId;
    if (uploadInputRef.current) {
      uploadInputRef.current.value = '';
      uploadInputRef.current.click();
    }
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    if (picked.length > 0) {
      void handleUploadFiles(picked, uploadTargetFolderRef.current);
    }
    e.target.value = '';
  };

  const handleQuickUploadToFolder = useCallback(
    (folderId: string, droppedFiles: File[]) => {
      void handleUploadFiles(droppedFiles, folderId);
    },
    [handleUploadFiles]
  );

  const handleSubmitNewFolder = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    onCreateFolder(trimmed, { accent: newFolderAccent });
    setNewFolderName('');
    setNewFolderAccent('blue');
    setHeaderCreateOpen(false);
    setCardCreateOpen(false);
  };

  const handleCreateNoteAction = useCallback(
    async (folderId?: string) => {
      const created = await onCreateNote(folderId ?? defaultFolderId);
      if (created && activeFolderStats) {
        setInlineDocId(null);
        setInlineNoteId(created.id);
        setNotePreviewMode(false);
      }
    },
    [activeFolderStats, defaultFolderId, onCreateNote]
  );

  // Active inline document / note inside Expanded Folder view
  const activeInlineDoc = useMemo(() => {
    if (!activeFolderStats || !inlineDocId) return null;
    return activeFolderStats.documents.find((d) => d.id === inlineDocId) ?? null;
  }, [activeFolderStats, inlineDocId]);

  const activeInlineNote = useMemo(() => {
    if (!activeFolderStats || !inlineNoteId) return null;
    return (
      activeFolderStats.notes.find((n) => n.id === inlineNoteId) ??
      workspaceFiles.find((f) => f.id === inlineNoteId) ??
      null
    );
  }, [activeFolderStats, inlineNoteId, workspaceFiles]);

  const activeNoteSnippets = useMemo(() => {
    if (!activeInlineNote) return [];
    return extractNoteCodeSnippets(activeInlineNote.content, activeInlineNote.name);
  }, [activeInlineNote]);

  const handleNoteFormatAction = (action: LabNoteFormatAction) => {
    if (!activeInlineNote) return;
    const textarea = noteTextareaRef.current;
    const selStart = textarea ? textarea.selectionStart : activeInlineNote.content.length;
    const selEnd = textarea ? textarea.selectionEnd : activeInlineNote.content.length;
    const result = applyMarkdownFormat(activeInlineNote.content, selStart, selEnd, action);
    onUpdateNoteContent(activeInlineNote.id, result.nextContent);
    window.requestAnimationFrame(() => {
      const el = noteTextareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(result.selectionStart, result.selectionEnd);
    });
  };

  const handleDiscussFolder = (stats: FolderWithStats) => {
    const docNames = stats.documents.slice(0, 5).map((d) => `- ${d.name}`).join('\n');
    const noteNames = stats.notes.slice(0, 5).map((n) => `- ${n.name}`).join('\n');
    const codeNames = stats.codeFiles.slice(0, 5).map((c) => `- ${c.name}`).join('\n');
    const sections = [
      `Sharing study materials from **${stats.folder.name}** (${stats.documents.length} docs, ${stats.notes.length} notes, ${stats.codeFiles.length} code files).`,
      docNames ? `### Reference Docs\n${docNames}` : '',
      noteNames ? `### Lab Notes\n${noteNames}` : '',
      codeNames ? `### Saved Code\n${codeNames}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const firstCode = stats.codeFiles[0];
    onDiscussFolderOrNote({
      kind: 'folder',
      title: `Study Notes: ${stats.folder.name}`,
      body: sections,
      category: 'study-notes',
      tags: ['study-notes', stats.folder.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20)],
      snippet: firstCode
        ? { fileName: firstCode.name, language: firstCode.language, code: firstCode.content }
        : null,
    });
  };

  const handleDiscussNote = (note: WorkspaceFile, folderName: string) => {
    const snippets = extractNoteCodeSnippets(note.content, note.name);
    const firstSnippet = snippets[0];
    onDiscussFolderOrNote({
      kind: 'note',
      title: `${note.name.replace(/\.md$/i, '')} (${folderName})`,
      body: note.content.trim() || `Discussion about ${note.name} from ${folderName}.`,
      category: 'study-notes',
      tags: ['study-notes', 'lab-note'],
      snippet: firstSnippet
        ? {
            fileName: firstSnippet.fileName,
            language: firstSnippet.language,
            code: firstSnippet.code,
          }
        : null,
    });
  };

  const handleDiscussCodeFile = (file: WorkspaceFile, folderName: string) => {
    onDiscussFolderOrNote({
      kind: 'code',
      title: `Code Review: ${file.name} (${folderName})`,
      body: `Sharing \`${file.name}\` from **${folderName}** for feedback and optimization ideas.`,
      category: file.language === 'cpp' || file.language === 'c' ? 'cpp-help' : 'algorithms',
      tags: [file.language, 'research-lab'],
      snippet: {
        fileName: file.name,
        language: file.language,
        code: file.content,
      },
    });
  };

  const handleDiscussReaderSelection = (payload: ReaderSelectionPayload) => {
    onDiscussFolderOrNote({
      kind: 'selection',
      title: `Question on ${payload.docTitle} (p.${payload.page})`,
      body: `> ${payload.text}\n\n*From ${payload.docTitle}, page ${payload.page}*\n\nCan someone help clarify this section?`,
      category: 'study-notes',
      tags: ['study-notes', 'pdf-excerpt'],
    });
  };

  // Shared hidden file input for "+ Upload PDF" actions
  const hiddenUploadInput = (
    <input
      ref={uploadInputRef}
      type="file"
      accept={UPLOAD_ACCEPT}
      multiple
      onChange={handleFileInputChange}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      data-testid="lab-upload-input"
    />
  );

  // ===========================================================================
  // VIEW B — EXPANDED FOLDER WORKSPACE
  // ===========================================================================
  if (activeFolderStats) {
    const { folder, documents: folderDocs, notes: folderNotes, codeFiles: folderCode } =
      activeFolderStats;
    const folderOrigin = { folderId: folder.id, folderName: folder.name };

    const showNotes = filterTab === 'all' || filterTab === 'notes';
    const showDocs = filterTab === 'all' || filterTab === 'docs';
    const showCode = filterTab === 'all' || filterTab === 'code';

    const visibleCount =
      (showNotes ? folderNotes.length : 0) +
      (showDocs ? folderDocs.length : 0) +
      (showCode ? folderCode.length : 0);

    return (
      <section
        aria-label={`Research Lab folder: ${folder.name}`}
        data-testid="research-lab-folder-view"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setFolderDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setFolderDropActive(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setFolderDropActive(false);
          const dropped = Array.from(e.dataTransfer.files);
          if (dropped.length > 0) {
            void handleUploadFiles(dropped, folder.id);
          }
        }}
        className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      >
        {hiddenUploadInput}

        {/* Drag-and-drop indicator bar inside expanded folder */}
        {folderDropActive && (
          <div
            data-testid="folder-drop-overlay"
            className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[10px] border-2 border-dashed border-[var(--accent)] bg-[var(--bg-surface)]/95"
          >
            <div className="flex items-center gap-2.5 rounded-md border border-[var(--accent)] bg-[var(--accent-subtle)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)]">
              <Upload className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
              <span>Drop PDF, DOCX, Markdown, or image into &ldquo;{folder.name}&rdquo;</span>
            </div>
          </div>
        )}

        {/* Slim Breadcrumb & Action Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 lg:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              data-testid="lab-back-to-folders-btn"
              onClick={() => {
                setInlineDocId(null);
                setInlineNoteId(null);
                onSelectFolder(null);
              }}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>All Folders</span>
            </button>

            <span aria-hidden="true" className="text-xs text-[var(--text-muted)]">
              /
            </span>

            <div className="flex min-w-0 items-baseline gap-2.5">
              <h1 className="truncate font-sans text-[15px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                {folder.name}
              </h1>
              <span className="hidden shrink-0 font-sans text-[12px] font-medium tabular-nums text-[var(--text-muted)] sm:inline">
                {folderDocs.length} {folderDocs.length === 1 ? 'doc' : 'docs'} · {folderNotes.length}{' '}
                {folderNotes.length === 1 ? 'note' : 'notes'} · {folderCode.length} code
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="folder-upload-pdf-btn"
              onClick={() => openFilePickerForFolder(folder.id)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
            >
              <Upload className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
              <span>Upload PDF</span>
            </button>

            <button
              type="button"
              data-testid="folder-new-note-btn"
              onClick={() => void handleCreateNoteAction(folder.id)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
            >
              <FilePlus2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
              <span>New Note</span>
            </button>

            <button
              type="button"
              data-testid="folder-discuss-btn"
              onClick={() => handleDiscussFolder(activeFolderStats)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
            >
              <MessagesSquare className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Discuss Folder</span>
            </button>
          </div>
        </header>

        {uploadBannerError && (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs text-[var(--status-error)]"
          >
            <span className="min-w-0 truncate">{uploadBannerError}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => setUploadBannerError(null)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {/* INLINE DOCUMENT READER VIEW */}
        {activeInlineDoc ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-1.5 lg:px-6">
              <button
                type="button"
                data-testid="folder-reader-back-btn"
                onClick={() => setInlineDocId(null)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Back to {folder.name}</span>
              </button>

              <button
                type="button"
                data-testid="folder-reader-open-split-btn"
                onClick={() => onOpenDocInCodeSplit(activeInlineDoc.id)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)] hover:text-[var(--accent)] md:h-7 md:min-h-0"
              >
                <Columns2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Open Split in Code Studio</span>
              </button>
            </div>

            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center gap-2 bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)]">
                    <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Loading document reader...</span>
                  </div>
                }
              >
                <LazyDocumentReaderPane
                  document={activeInlineDoc}
                  index={indexesById[activeInlineDoc.id] ?? null}
                  isIndexing={indexingSet.has(activeInlineDoc.id)}
                  loadBytes={loadDocumentBytes}
                  loadBlobUrl={loadDocumentBlobUrl}
                  isPinnedToAi={pinnedSet.has(activeInlineDoc.id)}
                  onTogglePinToAi={onTogglePinDocument}
                  viewMode="expanded"
                  onClose={() => setInlineDocId(null)}
                  onPageChange={onDocumentPageChange}
                  onRunPageOcr={onRunPageOcr}
                  onSummarizeWithAi={onSummarizeDocument}
                  summarizing={summarizingDocId === activeInlineDoc.id}
                  onAskAiSelection={onAskAiSelection}
                  onQuoteToNote={onQuoteToNote}
                  onDiscussSelection={handleDiscussReaderSelection}
                  onOpenSnippet={(fileName, language, code) =>
                    onImportSnippetToStudio(fileName, language, code, folderOrigin)
                  }
                />
              </Suspense>
            </div>
          </div>
        ) : activeInlineNote ? (
          /* INLINE NOTE EDITOR / READER VIEW */
          <div
            data-testid="folder-inline-note-pane"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]"
          >
            {/* Note Sub-header */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-1.5 lg:px-6">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  data-testid="folder-note-back-btn"
                  onClick={() => setInlineNoteId(null)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
                >
                  <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Back to {folder.name}</span>
                </button>
                <span className="truncate font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {activeInlineNote.name}
                </span>
                <span className="hidden shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)] sm:inline">
                  {countWords(activeInlineNote.content).toLocaleString()} words
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {activeNoteSnippets.length > 0 && (
                  <button
                    type="button"
                    data-testid="note-import-code-btn"
                    onClick={() => {
                      const first = activeNoteSnippets[0];
                      onImportSnippetToStudio(
                        first.fileName,
                        first.language,
                        first.code,
                        folderOrigin
                      );
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 md:h-7 md:min-h-0"
                  >
                    <Code2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Import Code</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="note-edit-in-studio-btn"
                  onClick={() => onOpenCodeInStudio(activeInlineNote.id, folderOrigin)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
                >
                  <ArrowUpRight className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Edit in Studio</span>
                </button>
              </div>
            </div>

            <LabNoteToolbar
              previewMode={notePreviewMode}
              onFormatAction={handleNoteFormatAction}
              onTogglePreview={() => setNotePreviewMode((prev) => !prev)}
              onDiscussNote={() => handleDiscussNote(activeInlineNote, folder.name)}
              onExportMarkdown={() => {
                if (onExportNoteMarkdown) {
                  onExportNoteMarkdown(activeInlineNote);
                } else {
                  triggerBrowserMarkdownDownload(activeInlineNote);
                }
              }}
            />

            {notePreviewMode ? (
              <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
                <div className="mx-auto w-full max-w-[65ch] space-y-5">
                  {activeNoteSnippets.length > 0 && (
                    <div
                      data-testid="note-code-blocks-strip"
                      className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                          Code blocks in note{' '}
                          <span className="font-mono text-[11.5px] font-normal tabular-nums text-[var(--text-muted)]">
                            {activeNoteSnippets.length}
                          </span>
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {activeNoteSnippets.map((snip) => (
                          <button
                            key={snip.id}
                            type="button"
                            onClick={() =>
                              onImportSnippetToStudio(
                                snip.fileName,
                                snip.language,
                                snip.code,
                                folderOrigin
                              )
                            }
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)] hover:text-[var(--accent)] md:h-7 md:min-h-0"
                          >
                            <span className="font-mono">{snip.fileName}</span>
                            <ArrowRight className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeInlineNote.content.trim() ? (
                    <ForumMarkdown
                      content={activeInlineNote.content}
                      variant="editorial"
                      fontFamily="sans"
                      onOpenSnippet={(fileName, language, code) =>
                        onImportSnippetToStudio(fileName, language, code, folderOrigin)
                      }
                    />
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
                      <p className="text-[13px] text-[var(--text-muted)]">
                        This note is empty. Start writing markdown or fenced C++ blocks.
                      </p>
                      <button
                        type="button"
                        onClick={() => setNotePreviewMode(false)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                      >
                        <FilePenLine className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Start writing</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col px-4 py-4 sm:px-8">
                <textarea
                  ref={noteTextareaRef}
                  data-testid="folder-note-textarea"
                  aria-label={`Edit ${activeInlineNote.name}`}
                  value={activeInlineNote.content}
                  onChange={(e) => onUpdateNoteContent(activeInlineNote.id, e.target.value)}
                  placeholder="# Study Notes\n\nWrite Markdown notes, formulas, or fenced ```cpp blocks..."
                  className="mx-auto min-h-0 w-full max-w-[74ch] flex-1 resize-none rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 font-mono text-[13px] leading-[1.6] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            )}
          </div>
        ) : (
          /* FOLDER ARTIFACTS BROWSER */
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4 lg:px-6 lg:py-5">
            <div className="mx-auto w-full max-w-[1120px] space-y-5">
              {/* Segmented Filter Control */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Filter folder contents"
                  data-testid="folder-filter-tabs"
                  className="no-scrollbar inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5"
                >
                  {(
                    [
                      { id: 'all', label: 'All', count: activeFolderStats.totalCount },
                      { id: 'notes', label: 'Notes (.md)', count: folderNotes.length },
                      { id: 'docs', label: 'PDFs & Docs', count: folderDocs.length },
                      { id: 'code', label: 'Saved Code', count: folderCode.length },
                    ] as Array<{ id: FolderFilterTab; label: string; count: number }>
                  ).map((tab) => {
                    const active = filterTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={`folder-filter-${tab.id}`}
                        onClick={() => setFilterTab(tab.id)}
                        className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-3 text-xs font-medium transition-colors duration-150 md:min-h-[28px] ${
                          active
                            ? 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {folder.description && (
                  <p className="text-xs text-[var(--text-secondary)]">{folder.description}</p>
                )}
              </div>

              {visibleCount === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
                  <p className="text-[13px] text-[var(--text-muted)]">
                    Drop a PDF or create a note to start this folder.
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openFilePickerForFolder(folder.id)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Upload className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                      <span>Upload PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCreateNoteAction(folder.id)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-xs font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>New note</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* PDFs & Docs Section */}
                  {showDocs && folderDocs.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <h2 className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                          PDFs &amp; Reference Docs
                        </h2>
                        <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                          {folderDocs.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {folderDocs.map((doc) => {
                          const isPinned = pinnedSet.has(doc.id);
                          const isIndexing = indexingSet.has(doc.id);
                          const docIndex = indexesById[doc.id];
                          const isImage =
                            doc.ext.toLowerCase() === '.png' ||
                            doc.ext.toLowerCase() === '.jpg' ||
                            doc.ext.toLowerCase() === '.jpeg' ||
                            doc.ext.toLowerCase() === '.webp';
                          const pageCount = doc.pageCount ?? docIndex?.pageCount;

                          return (
                            <article
                              key={doc.id}
                              data-testid={`folder-doc-card-${doc.id}`}
                              className="flex min-w-0 flex-col justify-between rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 transition-colors duration-150 hover:border-[var(--border-strong)]"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setInlineNoteId(null);
                                  setInlineDocId(doc.id);
                                }}
                                className="group flex min-w-0 flex-col items-start text-left"
                              >
                                <div className="flex w-full items-start justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    {isImage ? (
                                      <ImageIcon
                                        className="h-4 w-4 shrink-0 text-[var(--accent)]"
                                        strokeWidth={1.75}
                                      />
                                    ) : (
                                      <FileText
                                        className="h-4 w-4 shrink-0 text-[var(--accent)]"
                                        strokeWidth={1.75}
                                      />
                                    )}
                                    <span className="truncate text-[13px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                                      {doc.name}
                                    </span>
                                  </div>
                                  <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] uppercase leading-none text-[var(--text-muted)]">
                                    {doc.ext.replace('.', '')}
                                  </span>
                                </div>

                                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                                  <span>{formatFileSize(doc.size)}</span>
                                  {pageCount ? <span>· {pageCount} pp.</span> : null}
                                  {isIndexing && (
                                    <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.75} />
                                      <span>Indexing</span>
                                    </span>
                                  )}
                                  {docIndex?.cachedSummary && (
                                    <span className="text-[var(--status-success)]">· AI Summary</span>
                                  )}
                                </div>
                              </button>

                              <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                                <button
                                  type="button"
                                  data-testid={`folder-doc-split-${doc.id}`}
                                  onClick={() => onOpenDocInCodeSplit(doc.id)}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)] hover:text-[var(--accent)] md:h-7 md:min-h-0"
                                >
                                  <Columns2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                                  <span>Open Split</span>
                                </button>

                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    aria-pressed={isPinned}
                                    title={isPinned ? 'Unpin from AI context' : 'Pin to AI context'}
                                    onClick={() => onTogglePinDocument(doc.id)}
                                    className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] border px-2 text-[11.5px] font-medium transition-colors duration-150 md:h-7 md:min-h-0 md:min-w-0 ${
                                      isPinned
                                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {isPinned ? (
                                      <PinOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                                    ) : (
                                      <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    aria-label={`Delete ${doc.name}`}
                                    title={`Delete ${doc.name}`}
                                    onClick={() => void onDeleteDocument(doc.id)}
                                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--status-error)] hover:text-[var(--status-error)] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                                  </button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Lab Notes (.md) Section */}
                  {showNotes && folderNotes.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <h2 className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                          Lab Notes
                        </h2>
                        <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                          {folderNotes.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {folderNotes.map((note) => {
                          const snippets = extractNoteCodeSnippets(note.content, note.name);
                          const words = countWords(note.content);
                          return (
                            <article
                              key={note.id}
                              data-testid={`folder-note-card-${note.id}`}
                              className="flex min-w-0 flex-col justify-between rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 transition-colors duration-150 hover:border-[var(--border-strong)]"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setInlineDocId(null);
                                  setInlineNoteId(note.id);
                                  setNotePreviewMode(true);
                                }}
                                className="group flex min-w-0 flex-col items-start text-left"
                              >
                                <div className="flex w-full items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <BookOpen
                                      className="h-4 w-4 shrink-0 text-[var(--accent)]"
                                      strokeWidth={1.75}
                                    />
                                    <span className="truncate font-mono text-[13px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                                      {note.name}
                                    </span>
                                  </div>
                                  <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                                    {words}w
                                  </span>
                                </div>

                                <p className="mt-2 line-clamp-3 text-xs leading-[1.55] text-[var(--text-secondary)]">
                                  {buildNotePreview(note.content)}
                                </p>

                                {snippets.length > 0 && (
                                  <span className="mt-2 inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--accent)]">
                                    <Code2 className="h-3 w-3" strokeWidth={1.75} />
                                    <span>
                                      {snippets.length}{' '}
                                      {snippets.length === 1 ? 'code block' : 'code blocks'}
                                    </span>
                                  </span>
                                )}
                              </button>

                              <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInlineDocId(null);
                                    setInlineNoteId(note.id);
                                    setNotePreviewMode(false);
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] md:h-7 md:min-h-0"
                                >
                                  <FilePenLine className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                                  <span>Edit Note</span>
                                </button>

                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => onOpenCodeInStudio(note.id, folderOrigin)}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
                                  >
                                    <span>Studio</span>
                                    <ArrowUpRight className="h-3 w-3" strokeWidth={1.75} />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleDiscussNote(note, folder.name)}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
                                  >
                                    <MessageSquare className="h-3 w-3" strokeWidth={1.75} />
                                    <span>Discuss</span>
                                  </button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Saved Code (.cpp / code) Section */}
                  {showCode && folderCode.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <h2 className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                          Saved Code
                        </h2>
                        <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                          {folderCode.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {folderCode.map((file) => {
                          const lineCount = file.content.split('\n').length;
                          return (
                            <article
                              key={file.id}
                              data-testid={`folder-code-card-${file.id}`}
                              className="flex min-w-0 flex-col justify-between rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 transition-colors duration-150 hover:border-[var(--border-strong)]"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <FileCode2
                                      className="h-4 w-4 shrink-0 text-[var(--accent)]"
                                      strokeWidth={1.75}
                                    />
                                    <span className="truncate font-mono text-[13px] font-semibold text-[var(--text-primary)]">
                                      {file.name}
                                    </span>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] uppercase leading-none text-[var(--text-muted)]">
                                      {file.language}
                                    </span>
                                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                      {lineCount}L
                                    </span>
                                  </div>
                                </div>

                                <pre className="mt-2.5 max-h-[108px] overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11.5px] leading-[1.45] text-[var(--text-secondary)]">
                                  <code>{getCodePreview(file.content, 5)}</code>
                                </pre>
                              </div>

                              <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                                <button
                                  type="button"
                                  data-testid={`folder-code-load-${file.id}`}
                                  onClick={() => onOpenCodeInStudio(file.id, folderOrigin)}
                                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)] hover:text-[var(--accent)] md:h-7 md:min-h-0"
                                >
                                  <Code2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                                  <span>Open file</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDiscussCodeFile(file, folder.name)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
                                >
                                  <MessageSquare className="h-3 w-3" strokeWidth={1.75} />
                                  <span>Discuss</span>
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    );
  }

  // ===========================================================================
  // VIEW A — RESEARCH LAB OVERVIEW
  // ===========================================================================
  return (
    <section
      aria-label="Research Lab Home"
      data-testid="research-lab-home"
      className="relative z-10 min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {hiddenUploadInput}

      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 px-4 py-4 lg:px-6 lg:py-5">
        {/* Single Horizontal Header Row: Title + Inline Stats Left, 3 Quiet Actions Right */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h1 className="font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
              Research Lab
            </h1>
            <p
              data-testid="lab-summary-counts"
              className="font-sans text-[12px] font-medium leading-[1.35] tabular-nums text-[var(--text-muted)]"
            >
              {labTotals.folderCount} {labTotals.folderCount === 1 ? 'folder' : 'folders'} ·{' '}
              {labTotals.pdfCount} {labTotals.pdfCount === 1 ? 'PDF' : 'PDFs'} ·{' '}
              {labTotals.codeCount} {labTotals.codeCount === 1 ? 'code file' : 'code files'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Action 1: New Folder Popover Trigger */}
            <div ref={headerPopoverRef} className="relative">
              <button
                type="button"
                data-testid="lab-new-folder-btn"
                aria-expanded={headerCreateOpen}
                onClick={() => {
                  setCardCreateOpen(false);
                  setHeaderCreateOpen((prev) => !prev);
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] md:h-8 md:min-h-0"
              >
                <FolderPlus className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                <span>New Folder</span>
              </button>

              {headerCreateOpen && (
                <form
                  onSubmit={handleSubmitNewFolder}
                  data-testid="lab-new-folder-popover"
                  className="v3-glass-popover v3-panel-enter absolute left-0 top-full z-40 mt-1.5 w-[264px] max-w-[calc(100vw-24px)] rounded-[10px] border border-[var(--border-strong)] p-3 sm:left-auto sm:right-0"
                >
                  <label
                    htmlFor="lab-header-folder-name"
                    className="block text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]"
                  >
                    Create folder
                  </label>
                  <input
                    ref={headerFolderInputRef}
                    id="lab-header-folder-name"
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="e.g. CS201 Graphs, Exam Prep"
                    maxLength={60}
                    className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:text-xs"
                  />
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="text-[11.5px] font-medium text-[var(--text-muted)]">Accent</span>
                    <div className="flex items-center gap-1.5">
                      {ACCENT_CHOICES.map((choice) => (
                        <button
                          key={choice.id}
                          type="button"
                          aria-label={`Accent ${choice.label}`}
                          aria-pressed={newFolderAccent === choice.id}
                          onClick={() => setNewFolderAccent(choice.id)}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full border transition-colors duration-150 ${
                            newFolderAccent === choice.id
                              ? 'border-[var(--text-primary)]'
                              : 'border-transparent hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <span
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: choice.dotVar }}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHeaderCreateOpen(false)}
                      className="h-7 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!newFolderName.trim()}
                      className="h-7 rounded-[6px] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-45"
                    >
                      Create
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Action 2: Upload PDF */}
            <button
              type="button"
              data-testid="lab-upload-pdf-btn"
              onClick={() => openFilePickerForFolder(defaultFolderId)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] md:h-8 md:min-h-0"
            >
              <Upload className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
              <span>Upload PDF</span>
            </button>

            {/* Action 3: Search Ctrl+K */}
            <button
              type="button"
              data-testid="lab-search-btn"
              onClick={onOpenCommandPalette}
              title="Search folders, documents, and code (Ctrl+K)"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] md:h-8 md:min-h-0"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Search</span>
              <kbd className="hidden rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 font-mono text-[11px] text-[var(--text-muted)] sm:inline">
                Ctrl+K
              </kbd>
            </button>
          </div>
        </header>

        {uploadBannerError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--status-error)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--status-error)]"
          >
            <span className="min-w-0 truncate">{uploadBannerError}</span>
            <button
              type="button"
              aria-label="Dismiss upload error"
              onClick={() => setUploadBannerError(null)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {/* Matte Folder Grid (3-col desktop, fixed compact 156px height) */}
        <div
          data-testid="lab-folder-grid"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {folders.map((stats, index) => (
            <GlassFolderCard
              key={stats.folder.id}
              stats={stats}
              index={index}
              onOpen={onSelectFolder}
              onQuickUpload={handleQuickUploadToFolder}
              onRename={onRenameFolder}
              onDelete={onDeleteFolder}
            />
          ))}

          {/* Compact Matching-Height "+ New Folder / Drop PDF" Slot */}
          <section
            aria-label="Create folder or drop PDF"
            data-testid="lab-new-folder-drop-card"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setDeskDropActive(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDeskDropActive(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDeskDropActive(false);
              const dropped = Array.from(e.dataTransfer.files);
              if (dropped.length > 0) {
                void handleUploadFiles(dropped, defaultFolderId);
              }
            }}
            className={`flex h-[156px] flex-col justify-center rounded-[10px] border px-4 py-3 transition-colors duration-150 ${
              deskDropActive
                ? 'border-[var(--accent)] bg-[var(--accent-subtle)]'
                : 'border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
            }`}
          >
            {cardCreateOpen ? (
              <form onSubmit={handleSubmitNewFolder} className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                    New folder
                  </span>
                  <button
                    type="button"
                    aria-label="Cancel folder creation"
                    onClick={() => setCardCreateOpen(false)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
                <input
                  ref={cardFolderInputRef}
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setCardCreateOpen(false);
                  }}
                  placeholder="Folder title..."
                  maxLength={60}
                  className="w-full rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:text-xs"
                />
                <div className="flex items-center justify-between pt-0.5">
                  <div className="flex items-center gap-1.5">
                    {ACCENT_CHOICES.map((choice) => (
                      <button
                        key={choice.id}
                        type="button"
                        aria-label={`Select ${choice.label} accent`}
                        aria-pressed={newFolderAccent === choice.id}
                        onClick={() => setNewFolderAccent(choice.id)}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${
                          newFolderAccent === choice.id
                            ? 'border-[var(--text-primary)]'
                            : 'border-transparent'
                        }`}
                      >
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: choice.dotVar }}
                        />
                      </button>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={!newFolderName.trim()}
                    className="h-7 rounded-[6px] bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-45"
                  >
                    Create
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 text-center">
                <p className="text-[12.5px] text-[var(--text-muted)]">
                  {deskDropActive
                    ? 'Release to upload into default folder'
                    : 'Drop a PDF here or start a new folder'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setHeaderCreateOpen(false);
                    setCardCreateOpen(true);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Plus className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>New folder</span>
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Balanced 2-Column Lower Section (7 cols Recent Code Files / 5 cols Active Discussions & Quick Notes) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left 7 Cols: Recent Code Files */}
          <div
            data-testid="lab-recent-code-card"
            className="flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:col-span-7"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <h2 className="truncate font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                  Recent Code Files
                </h2>
                <span className="font-mono text-[11.5px] font-medium tabular-nums text-[var(--text-muted)]">
                  {recentCodeFiles.length}
                </span>
              </div>
            </div>

            {recentCodeFiles.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
                <p className="text-[13px] text-[var(--text-muted)]">
                  No code files yet. Create or edit a file in Code Studio.
                </p>
                <button
                  type="button"
                  onClick={onSwitchToCodeStudio}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                >
                  <span>Open Code Studio</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {recentCodeFiles.map((file) => {
                  const linked = resolveLinkedFolder(file.path);
                  return (
                    <li key={file.id}>
                      <button
                        type="button"
                        data-testid={`recent-code-open-${file.id}`}
                        onClick={() =>
                          onOpenCodeInStudio(
                            file.id,
                            linked
                              ? { folderId: linked.folderId, folderName: linked.folderName }
                              : undefined
                          )
                        }
                        className="group flex min-h-[44px] w-full items-center justify-between gap-3 px-3.5 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)] sm:h-9 sm:min-h-0"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="truncate font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
                            {file.name}
                          </span>
                          <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                            {file.language}
                          </span>
                          {linked && (
                            <span className="hidden max-w-[140px] shrink-0 items-center gap-1 truncate text-[11.5px] text-[var(--text-muted)] sm:inline-flex">
                              <Folder className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                              <span className="truncate">{linked.folderName}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {file.updatedAt ? (
                            <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                              {formatForumRelativeTime(file.updatedAt)}
                            </span>
                          ) : null}
                          <ArrowRight
                            className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:text-[var(--accent)] group-hover:opacity-100 group-focus-visible:opacity-100"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Right 5 Cols: Active Discussions / Quick Notes */}
          <div
            data-testid="lab-active-discussions-card"
            className="flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:col-span-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
              <div
                role="tablist"
                aria-label="Discussions and quick notes"
                className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--bg-shell)] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightPanelTab === 'discussions'}
                  onClick={() => setRightPanelTab('discussions')}
                  className={`inline-flex h-6 items-center gap-1.5 rounded-[4px] px-2 font-sans text-[12px] font-semibold transition-colors duration-150 ${
                    rightPanelTab === 'discussions'
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                  }`}
                >
                  <MessagesSquare className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                  <span>Active Discussions</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightPanelTab === 'notes'}
                  onClick={() => setRightPanelTab('notes')}
                  className={`inline-flex h-6 items-center gap-1.5 rounded-[4px] px-2 font-sans text-[12px] font-semibold transition-colors duration-150 ${
                    rightPanelTab === 'notes'
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                  }`}
                >
                  <BookOpen className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                  <span>Quick Notes</span>
                  <span className="font-mono text-[11px] font-normal tabular-nums text-[var(--text-muted)]">
                    {recentNotes.length}
                  </span>
                </button>
              </div>

              {rightPanelTab === 'discussions' ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-testid="lab-new-thread-btn"
                    onClick={() => onOpenForum({ openComposer: true, category: 'study-notes' })}
                    className="inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>New</span>
                  </button>
                  <button
                    type="button"
                    data-testid="lab-open-forum-btn"
                    onClick={() => onOpenForum()}
                    className="inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                  >
                    <span>Forum</span>
                    <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="lab-new-note-btn"
                  onClick={() => void handleCreateNoteAction(defaultFolderId)}
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Plus className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>New note</span>
                </button>
              )}
            </div>

            {rightPanelTab === 'discussions' ? (
              loadingForumThreads ? (
                <div className="flex items-center gap-2 px-3.5 py-3 text-xs text-[var(--text-muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Loading discussions...</span>
                </div>
              ) : recentForumThreads.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
                  <p className="text-[13px] text-[var(--text-muted)]">
                    No discussions yet. Share a study note or C++ question.
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenForum({ openComposer: true, category: 'study-notes' })}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Start a thread</span>
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {recentForumThreads.slice(0, 6).map((thread) => (
                    <li key={thread.id}>
                      <button
                        type="button"
                        onClick={() => onOpenForum({ threadId: thread.id })}
                        className="group flex min-h-[44px] w-full items-center justify-between gap-2.5 px-3.5 py-2 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {thread.solved && (
                              <CheckCircle2
                                className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]"
                                strokeWidth={1.75}
                                aria-label="Solved"
                              />
                            )}
                            <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                              {thread.title}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                            <span className="text-[var(--text-secondary)]">
                              {getCategoryLabel(thread.category)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{thread.authorName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {formatForumRelativeTime(thread.updatedAt || thread.createdAt)}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                            <MessageSquare className="h-3 w-3" strokeWidth={1.75} />
                            <span>{thread.replyCount}</span>
                          </span>
                          <ArrowRight
                            className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:text-[var(--accent)] group-hover:opacity-100 group-focus-visible:opacity-100"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : recentNotes.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
                <p className="text-[13px] text-[var(--text-muted)]">
                  No study notes yet. Create a Markdown note to annotate PDFs and snippets.
                </p>
                <button
                  type="button"
                  onClick={() => void handleCreateNoteAction(defaultFolderId)}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] px-2.5 text-xs font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                >
                  <FilePlus2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>New note</span>
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {recentNotes.map((note) => {
                  const linked = resolveLinkedFolder(note.path);
                  const targetFolderId = linked?.folderId ?? defaultFolderId;
                  return (
                    <li key={note.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (targetFolderId) {
                            pendingNoteIdRef.current = note.id;
                            onSelectFolder(targetFolderId);
                          } else {
                            onOpenCodeInStudio(note.id);
                          }
                        }}
                        className="group flex min-h-[44px] w-full items-center justify-between gap-2.5 px-3.5 text-left transition-colors duration-150 hover:bg-[var(--bg-hover)] sm:h-9 sm:min-h-0"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="truncate font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
                            {note.name}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                            {countWords(note.content)}w
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {note.updatedAt ? (
                            <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                              {formatForumRelativeTime(note.updatedAt)}
                            </span>
                          ) : null}
                          <ArrowRight
                            className="h-3.5 w-3.5 text-[var(--text-muted)] opacity-0 transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:text-[var(--accent)] group-hover:opacity-100 group-focus-visible:opacity-100"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
