import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  FileText,
  Hand,
  Image as ImageIcon,
  ListTree,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  MousePointer2,
  Pin,
  PinOff,
  Quote,
  ScanText,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DocumentTextIndex, WorkspaceDocumentMeta } from '@shared/types';
import {
  extractMarkdownHeadings,
  ForumMarkdown,
  type MarkdownHeading,
} from '@/components/forum/ForumMarkdown';
import { PdfCanvasViewer, type PdfTextSelection } from './PdfCanvasViewer';

export interface ReaderSelectionPayload {
  docId: string;
  docTitle: string;
  page: number;
  text: string;
}

export interface DocumentReaderPaneProps {
  document: WorkspaceDocumentMeta;
  index?: DocumentTextIndex | null;
  isIndexing?: boolean;
  loadBytes: (docId: string) => Promise<Uint8Array>;
  loadBlobUrl: (docId: string) => Promise<string>;
  isPinnedToAi?: boolean;
  onTogglePinToAi?: (docId: string) => void;
  viewMode?: 'split' | 'expanded';
  onToggleViewMode?: () => void;
  onClose: () => void;
  jumpToPage?: { page: number; nonce: number } | null;
  onPageChange?: (docId: string, page: number) => void;
  onRunPageOcr?: (
    docId: string,
    page: number,
    canvasOrBlob: HTMLCanvasElement | Blob
  ) => Promise<unknown>;
  onSummarizeWithAi?: (docId: string) => void;
  summarizing?: boolean;
  onAskAiSelection?: (action: 'explain' | 'check_code', payload: ReaderSelectionPayload) => void;
  onQuoteToNote?: (payload: ReaderSelectionPayload) => void;
  onDiscussSelection?: (payload: ReaderSelectionPayload) => void;
  onOpenSnippet?: (fileName: string, language: string, code: string) => void;
}

type DocumentKind = 'pdf' | 'markdown' | 'text' | 'docx' | 'image';
type ImageZoomMode = 'fit' | number;

function classifyDocumentKind(ext: string): DocumentKind {
  const lower = ext.toLowerCase();
  if (lower === '.pdf') return 'pdf';
  if (lower === '.md') return 'markdown';
  if (lower === '.docx') return 'docx';
  if (lower === '.png' || lower === '.jpg' || lower === '.jpeg' || lower === '.webp') {
    return 'image';
  }
  return 'text';
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function formatSummaryTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const DocumentReaderPane: React.FC<DocumentReaderPaneProps> = ({
  document: doc,
  index,
  isIndexing = false,
  loadBytes,
  loadBlobUrl,
  isPinnedToAi = false,
  onTogglePinToAi,
  viewMode = 'split',
  onToggleViewMode,
  onClose,
  jumpToPage,
  onPageChange,
  onRunPageOcr,
  onSummarizeWithAi,
  summarizing = false,
  onAskAiSelection,
  onQuoteToNote,
  onDiscussSelection,
  onOpenSnippet,
}) => {
  const docKind = classifyDocumentKind(doc.ext);

  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [textContent, setTextContent] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loadingContent, setLoadingContent] = useState<boolean>(true);
  const [contentError, setContentError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState<number>(index?.lastPage ?? 1);
  const [totalPages, setTotalPages] = useState<number>(doc.pageCount ?? index?.pageCount ?? 1);
  const [internalJump, setInternalJump] = useState<{ page: number; nonce: number } | null>(null);

  const [guideOpen, setGuideOpen] = useState<boolean>(false);
  const [outlineOpen, setOutlineOpen] = useState<boolean>(false);
  const [editorialFont, setEditorialFont] = useState<'sans' | 'serif'>('sans');
  const [imageZoom, setImageZoom] = useState<ImageZoomMode>('fit');
  const [imageToolMode, setImageToolMode] = useState<'select' | 'pan'>('select');
  const [isImagePanning, setIsImagePanning] = useState<boolean>(false);
  const [ocrRunningPage, setOcrRunningPage] = useState<number | null>(null);
  const [activeSelection, setActiveSelection] = useState<PdfTextSelection | null>(null);
  const [copiedActionFeedback, setCopiedActionFeedback] = useState<string | null>(null);

  const editorialContainerRef = useRef<HTMLDivElement | null>(null);
  const imageScrollRef = useRef<HTMLDivElement | null>(null);
  const imagePanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const jumpCounterRef = useRef<number>(1);
  const feedbackTimerRef = useRef<number | null>(null);
  const loadBytesRef = useRef(loadBytes);
  loadBytesRef.current = loadBytes;
  const loadBlobUrlRef = useRef(loadBlobUrl);
  loadBlobUrlRef.current = loadBlobUrl;
  const indexRef = useRef(index);
  indexRef.current = index;
  const docMetaRef = useRef(doc);
  docMetaRef.current = doc;

  // Sync external jumpToPage prop into viewer jump target
  const effectiveJumpTarget = useMemo(() => {
    if (jumpToPage && internalJump) {
      return jumpToPage.nonce >= internalJump.nonce ? jumpToPage : internalJump;
    }
    return jumpToPage ?? internalJump;
  }, [internalJump, jumpToPage]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // Load document content when active document changes
  useEffect(() => {
    let cancelled = false;
    const latestIndex = indexRef.current;
    const latestDoc = docMetaRef.current;
    setLoadingContent(true);
    setContentError(null);
    setActiveSelection(null);
    setCurrentPage(latestIndex?.lastPage ?? 1);
    setTotalPages(latestDoc.pageCount ?? latestIndex?.pageCount ?? 1);

    void (async () => {
      try {
        if (docKind === 'pdf') {
          const bytes = await loadBytesRef.current(doc.id);
          if (!cancelled) {
            setPdfBytes(bytes);
            setImageUrl(null);
            setTextContent('');
          }
        } else if (docKind === 'image') {
          const url = await loadBlobUrlRef.current(doc.id);
          if (!cancelled) {
            setImageUrl(url);
            setPdfBytes(null);
            setTextContent('');
          }
        } else if (docKind === 'markdown' || docKind === 'text') {
          const bytes = await loadBytesRef.current(doc.id);
          const decoded = new TextDecoder('utf-8').decode(bytes);
          if (!cancelled) {
            setTextContent(decoded);
            setPdfBytes(null);
            setImageUrl(null);
          }
        } else if (docKind === 'docx') {
          // Prefer indexed pages text; fallback to decoding DOCX bytes lazily if index not yet ready
          const currentIndex = indexRef.current;
          if (currentIndex && currentIndex.pages.length > 0) {
            if (!cancelled) {
              setTextContent(currentIndex.pages.map((p) => p.text).join('\n\n'));
              setPdfBytes(null);
              setImageUrl(null);
            }
          } else {
            const bytes = await loadBytesRef.current(doc.id);
            const { indexDocxDocument } = await import('@/services/documentIndexService');
            const extracted = await indexDocxDocument({
              docId: doc.id,
              title: docMetaRef.current.name,
              data: bytes,
              sha256: doc.sha256,
            });
            if (!cancelled) {
              setTextContent(extracted.pages.map((p) => p.text).join('\n\n'));
              setPdfBytes(null);
              setImageUrl(null);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setContentError(
            err instanceof Error ? err.message : 'Failed to load document content.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingContent(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [doc.id, doc.sha256, docKind]);

  // Keep DOCX text updated if index finishes populating after mount
  useEffect(() => {
    if (docKind === 'docx' && !textContent && index && index.pages.length > 0) {
      setTextContent(index.pages.map((p) => p.text).join('\n\n'));
    }
  }, [docKind, index, textContent]);

  const markdownHeadings = useMemo<MarkdownHeading[]>(() => {
    if (docKind !== 'markdown' || !textContent) return [];
    return extractMarkdownHeadings(textContent);
  }, [docKind, textContent]);

  const wordCount = useMemo(() => {
    if (docKind === 'markdown' || docKind === 'text' || docKind === 'docx') {
      return countWords(textContent);
    }
    if (index && index.pages.length > 0) {
      return countWords(index.pages.map((p) => p.text).join(' '));
    }
    return 0;
  }, [docKind, index, textContent]);

  const pageTextCharsByPage = useMemo<Record<number, number>>(() => {
    const map: Record<number, number> = {};
    if (index?.pages) {
      for (const p of index.pages) {
        map[p.page] = p.charCount;
      }
    }
    return map;
  }, [index]);

  const handlePdfPageChange = useCallback(
    (page: number, total: number) => {
      setCurrentPage(page);
      setTotalPages(total);
      onPageChange?.(doc.id, page);
    },
    [doc.id, onPageChange]
  );

  const handlePdfOcr = useCallback(
    async (page: number, canvas: HTMLCanvasElement) => {
      if (!onRunPageOcr) return;
      setOcrRunningPage(page);
      try {
        await onRunPageOcr(doc.id, page, canvas);
      } finally {
        setOcrRunningPage((curr) => (curr === page ? null : curr));
      }
    },
    [doc.id, onRunPageOcr]
  );

  const handleImageOcr = useCallback(async () => {
    if (!onRunPageOcr) return;
    setOcrRunningPage(1);
    try {
      const bytes = await loadBytes(doc.id);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], { type: doc.mime || 'image/png' });
      await onRunPageOcr(doc.id, 1, blob);
    } finally {
      setOcrRunningPage((curr) => (curr === 1 ? null : curr));
    }
  }, [doc.id, doc.mime, loadBytes, onRunPageOcr]);

  const handleEditorialSelection = useCallback(() => {
    const container = editorialContainerRef.current;
    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setActiveSelection(null);
      return;
    }
    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (!text) {
      setActiveSelection(null);
      return;
    }
    const anchorNode = selection.anchorNode;
    const anchorEl =
      anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement ?? null;
    if (!anchorEl || !container.contains(anchorEl)) {
      return;
    }
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setActiveSelection(null);
      return;
    }
    setActiveSelection({ page: 1, text, rect });
  }, []);

  useEffect(() => {
    if (docKind === 'pdf' || loadingContent) return;
    const container = editorialContainerRef.current;
    if (!container) return;
    const handleMouseOrTouchEnd = () => {
      handleEditorialSelection();
    };
    container.addEventListener('mouseup', handleMouseOrTouchEnd);
    container.addEventListener('touchend', handleMouseOrTouchEnd);
    document.addEventListener('selectionchange', handleMouseOrTouchEnd);
    return () => {
      container.removeEventListener('mouseup', handleMouseOrTouchEnd);
      container.removeEventListener('touchend', handleMouseOrTouchEnd);
      document.removeEventListener('selectionchange', handleMouseOrTouchEnd);
    };
  }, [docKind, handleEditorialSelection, loadingContent]);

  // Dismiss Selection Pill on Escape
  useEffect(() => {
    if (!activeSelection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveSelection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSelection]);

  const clearSelection = () => {
    setActiveSelection(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clear errors
    }
  };

  const showTransientFeedback = useCallback((label: string) => {
    setCopiedActionFeedback(label);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      feedbackTimerRef.current = null;
      setCopiedActionFeedback(null);
    }, 1100);
  }, []);

  const triggerPillAction = (action: 'copy' | 'explain' | 'check_code' | 'quote' | 'discuss') => {
    if (!activeSelection) return;
    if (action === 'copy') {
      void navigator.clipboard?.writeText(activeSelection.text).catch(() => {});
      showTransientFeedback('Copied text');
      clearSelection();
      return;
    }
    const payload: ReaderSelectionPayload = {
      docId: doc.id,
      docTitle: doc.name,
      page: activeSelection.page,
      text: activeSelection.text,
    };
    if (action === 'explain') {
      onAskAiSelection?.('explain', payload);
    } else if (action === 'check_code') {
      onAskAiSelection?.('check_code', payload);
    } else if (action === 'quote') {
      onQuoteToNote?.(payload);
    } else {
      onDiscussSelection?.(payload);
    }

    showTransientFeedback('Sent to workspace');
    clearSelection();
  };

  // Free Ctrl/Meta + mouse wheel zoom on image viewer
  useEffect(() => {
    if (docKind !== 'image' || loadingContent) return;
    const container = imageScrollRef.current;
    if (!container) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0022);
      setImageZoom((curr) => {
        const base = curr === 'fit' ? 1 : curr;
        return Math.round(Math.min(4, Math.max(0.25, base * factor)) * 100) / 100;
      });
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [docKind, loadingContent]);

  const handleCopyImage = useCallback(async () => {
    if (!imageUrl) return;
    try {
      const res = await fetch(imageUrl);
      const blob = await res.blob();
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
        showTransientFeedback('Copied image');
        return;
      }
    } catch {
      // Fallback: copy filename if clipboard image write is unsupported
    }
    void navigator.clipboard?.writeText(doc.name).catch(() => {});
    showTransientFeedback('Copied filename');
  }, [doc.name, imageUrl, showTransientFeedback]);

  const jumpToPdfPage = (page: number) => {
    jumpCounterRef.current += 1;
    setInternalJump({ page, nonce: Date.now() + jumpCounterRef.current });
  };

  const jumpToHeadingId = (headingId: string) => {
    const target = window.document.getElementById(headingId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Compute viewport-clamped position for the floating Selection Pill
  const pillStyle = useMemo<React.CSSProperties | null>(() => {
    if (!activeSelection || typeof window === 'undefined') return null;
    const estimatedWidth = Math.min(360, window.innerWidth - 16);
    const pillHeight = 40;
    const centerX = activeSelection.rect.left + activeSelection.rect.width / 2;
    const left = Math.max(
      8,
      Math.min(centerX - estimatedWidth / 2, window.innerWidth - estimatedWidth - 8)
    );
    const preferredTop = activeSelection.rect.top - pillHeight - 10;
    const top =
      preferredTop >= 8
        ? preferredTop
        : Math.min(window.innerHeight - pillHeight - 8, activeSelection.rect.bottom + 10);

    return {
      position: 'fixed',
      left: `${Math.round(left)}px`,
      top: `${Math.round(Math.max(8, top))}px`,
      zIndex: 45,
    };
  }, [activeSelection]);

  const pdfOutline = index?.outline ?? [];
  const hasOutline = docKind === 'pdf' ? pdfOutline.length > 0 : markdownHeadings.length > 0;
  const imageOcrText = docKind === 'image' ? (index?.pages?.[0]?.text ?? '').trim() : '';

  return (
    <section
      aria-label={`Document reader: ${doc.name}`}
      data-testid="document-reader-pane"
      className="relative flex h-full min-h-0 min-w-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Compact Reader Header (Matte Surface, crisp 1px bottom border) */}
      <header className="flex min-h-[44px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 md:min-h-[40px]">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {docKind === 'image' ? (
            <ImageIcon
              className="h-4 w-4 shrink-0 text-[var(--accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          ) : (
            <FileText
              className="h-4 w-4 shrink-0 text-[var(--accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          )}
          <span
            title={doc.name}
            className="min-w-0 truncate font-sans text-[13px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
          >
            {doc.name}
          </span>
          <span className="hidden shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums text-[var(--text-muted)] sm:inline-block">
            {docKind === 'pdf'
              ? `${currentPage}/${totalPages} pp.`
              : docKind === 'image'
                ? doc.ext.replace('.', '').toUpperCase()
                : `${wordCount.toLocaleString()} words`}
          </span>
          {isIndexing && (
            <span
              data-testid="reader-indexing-badge"
              className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent)]"
            >
              <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.75} />
              <span className="hidden sm:inline">Indexing</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="reader-source-guide-toggle"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((prev) => !prev)}
            title="Source Guide & AI Summary"
            className={`inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border px-2 text-[11.5px] font-medium transition-colors duration-150 md:h-7 md:min-h-0 ${
              guideOpen
                ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="hidden sm:inline">Guide</span>
          </button>

          {onTogglePinToAi && (
            <button
              type="button"
              data-testid="reader-pin-ai-btn"
              aria-pressed={isPinnedToAi}
              onClick={() => onTogglePinToAi(doc.id)}
              title={isPinnedToAi ? 'Unpin document from AI context' : 'Pin document to AI context'}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border px-2 text-[11.5px] font-medium transition-colors duration-150 md:h-7 md:min-h-0 ${
                isPinnedToAi
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isPinnedToAi ? (
                <PinOff className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Pin className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span className="hidden md:inline">{isPinnedToAi ? 'Pinned' : 'Pin to AI'}</span>
            </button>
          )}

          {onToggleViewMode && (
            <button
              type="button"
              data-testid="reader-viewmode-btn"
              onClick={onToggleViewMode}
              aria-label={viewMode === 'expanded' ? 'Split reader view' : 'Expand reader view'}
              title={viewMode === 'expanded' ? 'Switch to Split View' : 'Expand Reader'}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
            >
              {viewMode === 'expanded' ? (
                <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="reader-close-btn"
            onClick={onClose}
            aria-label="Close document reader"
            title="Close Reader"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Collapsible Source Guide Drawer (AI Summary + TOC Outline) */}
      {guideOpen && (
        <div
          data-testid="reader-source-guide-drawer"
          className="max-h-[42%] shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-3 text-xs"
        >
          <div className="space-y-3">
            {/* Cached AI Summary Section */}
            <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span className="font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                    Source Summary
                  </span>
                  {index?.cachedSummary && (
                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      {index.cachedSummary.coveredPages}
                    </span>
                  )}
                </div>

                {onSummarizeWithAi && (
                  <button
                    type="button"
                    data-testid="reader-summarize-ai-btn"
                    disabled={summarizing}
                    onClick={() => onSummarizeWithAi(doc.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[11.5px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:opacity-50 md:h-7 md:min-h-0"
                  >
                    {summarizing ? (
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Sparkles className="h-3 w-3" strokeWidth={1.75} />
                    )}
                    <span>
                      {summarizing
                        ? 'Summarizing...'
                        : index?.cachedSummary
                          ? 'Refresh Summary'
                          : 'Summarize with AI'}
                    </span>
                  </button>
                )}
              </div>

              {index?.cachedSummary ? (
                <div className="mt-2 space-y-1.5">
                  <p className="whitespace-pre-wrap text-[13px] leading-[1.55] text-[var(--text-primary)]">
                    {index.cachedSummary.text}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    <span>{index.cachedSummary.model}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSummaryTimestamp(index.cachedSummary.generatedAt)}</span>
                  </div>
                </div>
              ) : (
                <p className="mt-1.5 text-[12.5px] text-[var(--text-secondary)]">
                  Summarize key points and page references for this document.
                </p>
              )}
            </div>

            {/* Table of Contents / Outline Jumps */}
            {hasOutline && (
              <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                  <ListTree className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Outline</span>
                </div>
                <ul className="max-h-40 space-y-0.5 overflow-y-auto">
                  {docKind === 'pdf'
                    ? pdfOutline.map((item) => (
                        <li key={`${item.page}-${item.title}`}>
                          <button
                            type="button"
                            onClick={() => {
                              jumpToPdfPage(item.page);
                              setGuideOpen(false);
                            }}
                            className="flex min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1 text-left text-[12px] text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:min-h-[26px]"
                          >
                            <span className="min-w-0 truncate">{item.title}</span>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                              p.{item.page}
                            </span>
                          </button>
                        </li>
                      ))
                    : markdownHeadings.map((heading) => (
                        <li key={heading.id}>
                          <button
                            type="button"
                            onClick={() => {
                              jumpToHeadingId(heading.id);
                              setGuideOpen(false);
                            }}
                            style={{ paddingLeft: `${Math.max(0, heading.level - 1) * 10 + 8}px` }}
                            className="flex min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] py-1 pr-2 text-left text-[12px] text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:min-h-[26px]"
                          >
                            <span className="min-w-0 truncate">{heading.text}</span>
                          </button>
                        </li>
                      ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Document Body (Matte --bg-canvas, Zero backdrop-filter) */}
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {loadingContent && (
          <div className="flex h-full items-center justify-center gap-2 bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
            <span>Opening {doc.name}...</span>
          </div>
        )}

        {!loadingContent && contentError && (
          <div
            role="alert"
            className="m-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-xs text-[var(--status-error)]"
          >
            {contentError}
          </div>
        )}

        {!loadingContent && !contentError && docKind === 'pdf' && (
          <PdfCanvasViewer
            data={pdfBytes}
            docId={doc.id}
            docTitle={doc.name}
            initialPage={index?.lastPage ?? 1}
            jumpToPage={effectiveJumpTarget}
            pageTextCharsByPage={pageTextCharsByPage}
            ocrRunningPage={ocrRunningPage}
            onPageChange={handlePdfPageChange}
            onRunPageOcr={onRunPageOcr ? handlePdfOcr : undefined}
            onSelectionChange={setActiveSelection}
          />
        )}

        {!loadingContent &&
          !contentError &&
          (docKind === 'markdown' || docKind === 'text' || docKind === 'docx') && (
            <div className="flex h-full min-h-0 min-w-0 flex-col bg-[var(--bg-canvas)]">
              {/* Editorial Sub-toolbar (Sans/Serif + Collapsible Sticky Outline) */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs">
                <div className="flex items-center gap-1.5">
                  {docKind === 'markdown' && markdownHeadings.length > 0 && (
                    <button
                      type="button"
                      data-testid="reader-outline-toggle"
                      aria-expanded={outlineOpen}
                      onClick={() => setOutlineOpen((prev) => !prev)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
                    >
                      {outlineOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                      )}
                      <span className="tabular-nums">Outline ({markdownHeadings.length})</span>
                    </button>
                  )}
                  <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
                    {wordCount.toLocaleString()} words
                  </span>
                </div>

                <fieldset
                  aria-label="Reading typeface"
                  className="m-0 flex items-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    data-testid="reader-font-sans"
                    onClick={() => setEditorialFont('sans')}
                    className={`h-7 rounded-[6px] px-2 font-sans font-medium transition-colors duration-150 md:h-6 ${
                      editorialFont === 'sans'
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Sans
                  </button>
                  <button
                    type="button"
                    data-testid="reader-font-serif"
                    onClick={() => setEditorialFont('serif')}
                    className={`h-7 rounded-[6px] px-2 font-sans font-medium transition-colors duration-150 md:h-6 ${
                      editorialFont === 'serif'
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Serif
                  </button>
                </fieldset>
              </div>

              <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                {/* Sticky Collapsible Markdown Outline Sidebar */}
                {docKind === 'markdown' && outlineOpen && markdownHeadings.length > 0 && (
                  <nav
                    aria-label="Document outline"
                    className="w-48 shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs sm:w-52"
                  >
                    <div className="mb-1.5 px-1.5 font-sans text-[12px] font-semibold text-[var(--text-muted)]">
                      Contents
                    </div>
                    <ul className="space-y-0.5">
                      {markdownHeadings.map((heading) => (
                        <li key={heading.id}>
                          <button
                            type="button"
                            onClick={() => jumpToHeadingId(heading.id)}
                            style={{ paddingLeft: `${Math.max(0, heading.level - 1) * 10 + 6}px` }}
                            className="block min-h-[36px] w-full truncate rounded-[6px] py-1 pr-1.5 text-left text-[12px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:min-h-[26px]"
                          >
                            {heading.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}

                {/* Matte Editorial Reading Canvas */}
                <div
                  ref={editorialContainerRef}
                  className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[var(--bg-canvas)] px-4 py-5 sm:px-7"
                >
                  <div className="mx-auto w-full max-w-[65ch]">
                    {textContent.trim() ? (
                      <ForumMarkdown
                        content={textContent}
                        variant="editorial"
                        fontFamily={editorialFont}
                        onOpenSnippet={onOpenSnippet}
                      />
                    ) : (
                      <p className="text-[13px] text-[var(--text-muted)]">This document is empty.</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

        {!loadingContent && !contentError && docKind === 'image' && (
          <div className="flex h-full min-h-0 min-w-0 flex-col bg-[var(--bg-canvas)]">
            {/* Image Toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <fieldset
                  aria-label="Image interaction tool"
                  className="m-0 flex items-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5"
                >
                  <button
                    type="button"
                    aria-label="Select and copy mode"
                    aria-pressed={imageToolMode === 'select'}
                    title="Pointer mode — copy or right-click image"
                    onClick={() => setImageToolMode('select')}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors duration-150 md:h-6 md:w-6 ${
                      imageToolMode === 'select'
                        ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <MousePointer2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    aria-label="Hand tool to drag and pan"
                    aria-pressed={imageToolMode === 'pan'}
                    title="Hand tool — hold left click to drag around"
                    onClick={() => setImageToolMode('pan')}
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors duration-150 md:h-6 md:w-6 ${
                      imageToolMode === 'pan'
                        ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Hand className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </fieldset>

                <div
                  title="Hold Ctrl + Mouse Wheel to zoom freely"
                  className="flex items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11.5px]"
                >
                  <button
                    type="button"
                    aria-label="Zoom out image"
                    onClick={() =>
                      setImageZoom((curr) => {
                        const base = curr === 'fit' ? 1 : curr;
                        return Math.round(Math.max(0.25, base - 0.25) * 100) / 100;
                      })
                    }
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:w-6"
                  >
                    <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageZoom('fit')}
                    className={`h-7 rounded-[6px] px-2 font-mono font-medium tabular-nums transition-colors duration-150 md:h-6 ${
                      imageZoom === 'fit'
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {imageZoom === 'fit' ? 'Fit' : `${Math.round(imageZoom * 100)}%`}
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in image"
                    onClick={() =>
                      setImageZoom((curr) => {
                        const base = curr === 'fit' ? 1 : curr;
                        return Math.round(Math.min(4, base + 0.25) * 100) / 100;
                      })
                    }
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:w-6"
                  >
                    <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyImage()}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
                >
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Copy Image</span>
                </button>

                {onRunPageOcr && (
                  <button
                    type="button"
                    data-testid="reader-ocr-image-btn"
                    disabled={ocrRunningPage === 1}
                    onClick={() => void handleImageOcr()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-50 md:h-7 md:min-h-0"
                  >
                    {ocrRunningPage === 1 ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <ScanText className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                    <span>{ocrRunningPage === 1 ? 'Running OCR...' : 'OCR Image'}</span>
                  </button>
                )}
              </div>
            </div>

            <div
              ref={imageScrollRef}
              onPointerDown={(e) => {
                const el = imageScrollRef.current;
                if (!el) return;
                if (!(e.button === 1 || (e.button === 0 && imageToolMode === 'pan'))) return;
                e.preventDefault();
                try {
                  el.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore
                }
                imagePanRef.current = {
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  startScrollLeft: el.scrollLeft,
                  startScrollTop: el.scrollTop,
                };
                setIsImagePanning(true);
              }}
              onPointerMove={(e) => {
                const pan = imagePanRef.current;
                const el = imageScrollRef.current;
                if (!pan || !el || pan.pointerId !== e.pointerId) return;
                el.scrollLeft = pan.startScrollLeft - (e.clientX - pan.startX);
                el.scrollTop = pan.startScrollTop - (e.clientY - pan.startY);
              }}
              onPointerUp={(e) => {
                const pan = imagePanRef.current;
                const el = imageScrollRef.current;
                if (!pan || pan.pointerId !== e.pointerId) return;
                try {
                  el?.releasePointerCapture(e.pointerId);
                } catch {
                  // Ignore
                }
                imagePanRef.current = null;
                setIsImagePanning(false);
              }}
              onPointerCancel={() => {
                imagePanRef.current = null;
                setIsImagePanning(false);
              }}
              className={`min-h-0 min-w-0 flex-1 overflow-auto bg-[var(--bg-canvas)] p-4 ${
                imageToolMode === 'pan'
                  ? `select-none ${isImagePanning ? 'cursor-grabbing' : 'cursor-grab'}`
                  : ''
              }`}
            >
              {imageUrl && (
                <div className="inline-flex min-h-[200px] min-w-full items-center justify-center">
                  <img
                    src={imageUrl}
                    alt={doc.name}
                    draggable={imageToolMode !== 'pan'}
                    style={
                      imageZoom === 'fit'
                        ? undefined
                        : { width: `${Math.round(imageZoom * 100)}%`, maxWidth: 'none' }
                    }
                    className={`rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
                      imageZoom === 'fit' ? 'max-h-[75vh] max-w-full object-contain' : 'h-auto'
                    }`}
                  />
                </div>
              )}

              {imageOcrText && (
                <div
                  ref={editorialContainerRef}
                  className="mx-auto mt-4 max-w-[65ch] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
                >
                  <div className="mb-1.5 font-sans text-[13px] font-semibold leading-[1.4] text-[var(--text-primary)]">
                    Extracted OCR text
                  </div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.55] text-[var(--text-primary)]">
                    {imageOcrText}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Viewport-Clamped Floating Selection Popover */}
      {activeSelection && pillStyle && (
        <div
          ref={pillRef}
          role="toolbar"
          aria-label="Selection actions"
          data-testid="reader-selection-pill"
          style={pillStyle}
          className="v3-glass-popover flex max-w-[calc(100vw-16px)] items-center gap-0.5 overflow-x-auto rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 text-[11.5px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
        >
          <button
            type="button"
            data-testid="selection-pill-copy"
            onClick={() => triggerPillAction('copy')}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[6px] px-2 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
          >
            <Copy className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.75} />
            <span>Copy</span>
          </button>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          <button
            type="button"
            data-testid="selection-pill-explain"
            onClick={() => triggerPillAction('explain')}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[6px] px-2 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
            <span>Explain</span>
          </button>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          <button
            type="button"
            data-testid="selection-pill-check-code"
            onClick={() => triggerPillAction('check_code')}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[6px] px-2 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
          >
            <Code2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
            <span>Check Code</span>
          </button>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          <button
            type="button"
            data-testid="selection-pill-quote"
            onClick={() => triggerPillAction('quote')}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[6px] px-2 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
          >
            <Quote className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.75} />
            <span>Quote to Note</span>
          </button>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          <button
            type="button"
            data-testid="selection-pill-discuss"
            onClick={() => triggerPillAction('discuss')}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[6px] px-2 text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
          >
            <MessageSquare className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.75} />
            <span>Discuss</span>
          </button>
        </div>
      )}

      {/* Subtle transient feedback indicator */}
      {copiedActionFeedback && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute bottom-3 right-3 z-20 inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
        >
          <Check className="h-3.5 w-3.5 text-[var(--status-success)]" strokeWidth={1.75} />
          <span>{copiedActionFeedback}</span>
        </div>
      )}
    </section>
  );
};

export default DocumentReaderPane;
