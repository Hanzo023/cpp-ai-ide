import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Hand,
  Loader2,
  Moon,
  MousePointer2,
  ScanText,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';

type PdfJsModule = typeof import('pdfjs-dist');

export type PdfZoomMode = 'fit' | number;
export type PdfContrastMode = 'paper' | 'dimmed';
export type PdfInteractionTool = 'select' | 'pan';

export interface PdfTextSelection {
  page: number;
  text: string;
  rect: DOMRect;
}

export interface PdfCanvasViewerProps {
  data: Uint8Array | ArrayBuffer | null;
  docId: string;
  docTitle: string;
  initialPage?: number;
  jumpToPage?: { page: number; nonce: number } | null;
  pageTextCharsByPage?: Record<number, number>;
  ocrRunningPage?: number | null;
  onPageChange?: (page: number, totalPages: number) => void;
  onRunPageOcr?: (page: number, canvas: HTMLCanvasElement) => Promise<void>;
  onSelectionChange?: (selection: PdfTextSelection | null) => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4.0;
const FIT_MIN_SCALE = 0.2;
const FIT_MAX_SCALE = 3.0;

const ZOOM_PRESETS: Array<{ value: string; label: string; numeric?: number }> = [
  { value: 'fit', label: 'Fit Width' },
  { value: '0.5', label: '50%', numeric: 0.5 },
  { value: '0.75', label: '75%', numeric: 0.75 },
  { value: '1', label: '100%', numeric: 1 },
  { value: '1.25', label: '125%', numeric: 1.25 },
  { value: '1.5', label: '150%', numeric: 1.5 },
  { value: '2', label: '200%', numeric: 2 },
  { value: '3', label: '300%', numeric: 3 },
];

const STEP_ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];

function clampZoom(value: number): number {
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 100) / 100;
}

function getMaxCanvasDimension(): number {
  if (typeof window === 'undefined') return 2048;
  // Keep Android / small touch devices under 2048px for WebView memory safety,
  // while allowing crisp high-zoom rendering on desktop screens.
  const isTouchCompact =
    window.innerWidth < 1024 && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  return isTouchCompact ? 2048 : 4096;
}

/**
 * Scoped pdf.js v6 TextLayer alignment styles.
 * The text layer wrapper uses pointer-events: none while individual text spans
 * accept pointer events in Select mode — this lets users select/copy text freely
 * AND right-click directly on embedded images/graphics on the underlying canvas.
 * In Pan (hand) mode, .cpp-pdf-pan-mode disables all text-layer pointer events.
 */
const PDF_TEXT_LAYER_CSS = `
.cpp-pdf-text-layer {
  position: absolute;
  inset: 0;
  overflow: clip;
  opacity: 1;
  line-height: 1;
  letter-spacing: normal;
  word-spacing: normal;
  text-align: initial;
  -webkit-text-size-adjust: none;
  text-size-adjust: none;
  forced-color-adjust: none;
  transform-origin: 0 0;
  z-index: 2;
  pointer-events: none;
  --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor, 1) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size));
}
.cpp-pdf-text-layer :is(span, br) {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: text;
  pointer-events: auto;
  transform-origin: 0% 0%;
  -webkit-user-select: text;
  user-select: text;
}
.cpp-pdf-pan-mode .cpp-pdf-text-layer,
.cpp-pdf-pan-mode .cpp-pdf-text-layer :is(span, br) {
  pointer-events: none !important;
  -webkit-user-select: none !important;
  user-select: none !important;
  cursor: inherit !important;
}
.cpp-pdf-text-layer > :not(.markedContent),
.cpp-pdf-text-layer .markedContent span:not(.markedContent) {
  z-index: 1;
  --font-height: 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height));
  --scale-x: 1;
  --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
}
.cpp-pdf-text-layer .markedContent {
  display: contents;
}
.cpp-pdf-text-layer ::selection {
  background: color-mix(in srgb, var(--accent) 32%, transparent);
  color: transparent;
}
.cpp-pdf-text-layer br::selection {
  background: transparent;
}
.cpp-pdf-text-layer .endOfContent {
  display: block;
  position: absolute;
  inset: 100% 0 0;
  z-index: 0;
  cursor: default;
  pointer-events: none;
  user-select: none;
}
`;

interface PageDimensions {
  width: number;
  height: number;
}

interface PdfPageSlotProps {
  pageNumber: number;
  pdfjs: PdfJsModule;
  pdfDoc: PDFDocumentProxy;
  shouldRender: boolean;
  displayScale: number;
  renderScale: number;
  contrastMode: PdfContrastMode;
  intrinsicSize: PageDimensions;
  registerSlotRef: (pageNumber: number, el: HTMLDivElement | null) => void;
  registerCanvasRef: (pageNumber: number, canvas: HTMLCanvasElement | null) => void;
  onIntrinsicPageSize: (pageNumber: number, size: PageDimensions) => void;
  onPageTextCharCount: (pageNumber: number, chars: number) => void;
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = ({
  pageNumber,
  pdfjs,
  pdfDoc,
  shouldRender,
  displayScale,
  renderScale,
  contrastMode,
  intrinsicSize,
  registerSlotRef,
  registerCanvasRef,
  onIntrinsicPageSize,
  onPageTextCharCount,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const displayWidth = Math.max(1, Math.round(intrinsicSize.width * displayScale));
  const displayHeight = Math.max(1, Math.round(intrinsicSize.height * displayScale));

  useEffect(() => {
    const canvas = canvasRef.current;
    const textLayerContainer = textLayerRef.current;

    if (!shouldRender) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (textLayerContainer) {
        textLayerContainer.replaceChildren();
      }
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayerInstance: InstanceType<PdfJsModule['TextLayer']> | null = null;
    let pageProxy: PDFPageProxy | null = null;

    setRendering(true);
    setRenderError(null);

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }
        pageProxy = page;

        const baseVp = page.getViewport({ scale: 1 });
        if (!cancelled && baseVp.width > 0 && baseVp.height > 0) {
          onIntrinsicPageSize(pageNumber, { width: baseVp.width, height: baseVp.height });
        }

        const cssViewport = page.getViewport({ scale: renderScale });
        const cssWidth = Math.max(1, Math.round(cssViewport.width));
        const cssHeight = Math.max(1, Math.round(cssViewport.height));

        const currentCanvas = canvasRef.current;
        if (!currentCanvas || cancelled) return;

        const maxCanvasDim = getMaxCanvasDimension();
        const baseDpr =
          typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const maxScaledDim = Math.max(
          cssViewport.width * baseDpr,
          cssViewport.height * baseDpr,
          1
        );
        const boundedDpr =
          maxScaledDim > maxCanvasDim ? (baseDpr * maxCanvasDim) / maxScaledDim : baseDpr;

        currentCanvas.width = Math.min(
          maxCanvasDim,
          Math.max(1, Math.floor(cssViewport.width * boundedDpr))
        );
        currentCanvas.height = Math.min(
          maxCanvasDim,
          Math.max(1, Math.floor(cssViewport.height * boundedDpr))
        );

        const transform =
          boundedDpr !== 1 ? [boundedDpr, 0, 0, boundedDpr, 0, 0] : undefined;

        renderTask = page.render({
          canvas: currentCanvas,
          viewport: cssViewport,
          transform,
        });
        await renderTask.promise;
        if (cancelled) return;

        // Render selectable TextLayer aligned to the CSS viewport
        const layerEl = textLayerRef.current;
        if (layerEl && !cancelled) {
          layerEl.replaceChildren();
          layerEl.style.setProperty('--total-scale-factor', String(cssViewport.scale));
          layerEl.style.width = `${cssWidth}px`;
          layerEl.style.height = `${cssHeight}px`;
          pdfjs.setLayerDimensions(layerEl, cssViewport);

          const textContent = await page.getTextContent();
          if (cancelled) return;

          let charCount = 0;
          for (const item of textContent.items) {
            if ('str' in item && typeof item.str === 'string') {
              charCount += item.str.trim().length;
            }
          }
          onPageTextCharCount(pageNumber, charCount);

          textLayerInstance = new pdfjs.TextLayer({
            textContentSource: textContent,
            container: layerEl,
            viewport: cssViewport,
          });
          await textLayerInstance.render();
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'RenderingCancelledException' || name === 'AbortException') {
          return;
        }
        setRenderError(err instanceof Error ? err.message : 'Failed to render page.');
      } finally {
        if (!cancelled) {
          setRendering(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancellation errors
      }
      try {
        textLayerInstance?.cancel();
      } catch {
        // Ignore cancellation errors
      }
      try {
        pageProxy?.cleanup();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [
    onIntrinsicPageSize,
    onPageTextCharCount,
    pageNumber,
    pdfDoc,
    pdfjs,
    renderScale,
    shouldRender,
  ]);

  // Keep live CSS ratio smooth while renderScale catches up during resize/zoom
  const textLayerScaleRatio = renderScale > 0 ? displayScale / renderScale : 1;

  return (
    <div
      ref={(el) => registerSlotRef(pageNumber, el)}
      data-pdf-page={pageNumber}
      data-testid={`pdf-page-${pageNumber}`}
      style={{ width: displayWidth, height: displayHeight }}
      className="relative shrink-0 overflow-hidden rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]"
    >
      {shouldRender ? (
        <>
          <canvas
            ref={(el) => {
              canvasRef.current = el;
              registerCanvasRef(pageNumber, el);
            }}
            className="block h-full w-full"
            style={{
              filter:
                contrastMode === 'dimmed'
                  ? 'brightness(0.84) sepia(0.08) contrast(0.96)'
                  : undefined,
            }}
          />
          <div
            ref={textLayerRef}
            data-pdf-text-layer={pageNumber}
            className="cpp-pdf-text-layer"
            style={
              Math.abs(textLayerScaleRatio - 1) > 0.005
                ? { transform: `scale(${textLayerScaleRatio})` }
                : undefined
            }
          />
          {rendering && (
            <div className="pointer-events-none absolute right-2 top-2 z-10 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
            </div>
          )}
          {renderError && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--bg-surface)] p-4 text-center text-xs text-[var(--status-error)]">
              {renderError}
            </div>
          )}
        </>
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[var(--bg-elevated)] font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
          Page {pageNumber}
        </div>
      )}
    </div>
  );
};

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  data,
  docId,
  docTitle,
  initialPage = 1,
  jumpToPage,
  pageTextCharsByPage,
  ocrRunningPage,
  onPageChange,
  onRunPageOcr,
  onSelectionChange,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const ratiosRef = useRef<Map<number, number>>(new Map());
  const lastJumpNonceRef = useRef<number | null>(null);
  const selectionDebounceRef = useRef<number | null>(null);
  const initialPageRef = useRef<number>(initialPage);
  initialPageRef.current = initialPage;
  const onPageChangeRef = useRef<PdfCanvasViewerProps['onPageChange']>(onPageChange);
  onPageChangeRef.current = onPageChange;

  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);

  const [pdfjsMod, setPdfjsMod] = useState<PdfJsModule | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [activePage, setActivePage] = useState<number>(Math.max(1, initialPage));
  const [zoomMode, setZoomMode] = useState<PdfZoomMode>('fit');
  const [toolMode, setToolMode] = useState<PdfInteractionTool>('select');
  const [spacePanActive, setSpacePanActive] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [contrastMode, setContrastMode] = useState<PdfContrastMode>('paper');
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [basePageSize, setBasePageSize] = useState<PageDimensions>({ width: 612, height: 792 });
  const [intrinsicSizes, setIntrinsicSizes] = useState<Record<number, PageDimensions>>({});
  const [renderedTextChars, setRenderedTextChars] = useState<Record<number, number>>({});
  const [loadingDoc, setLoadingDoc] = useState<boolean>(false);
  const [docError, setDocError] = useState<string | null>(null);

  const effectivePanMode = toolMode === 'pan' || spacePanActive;

  const registerSlotRef = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      slotRefs.current.set(pageNumber, el);
    } else {
      slotRefs.current.delete(pageNumber);
    }
  }, []);

  const registerCanvasRef = useCallback((pageNumber: number, canvas: HTMLCanvasElement | null) => {
    if (canvas) {
      canvasRefs.current.set(pageNumber, canvas);
    } else {
      canvasRefs.current.delete(pageNumber);
    }
  }, []);

  const handleIntrinsicPageSize = useCallback((pageNumber: number, size: PageDimensions) => {
    setIntrinsicSizes((prev) => {
      const existing = prev[pageNumber];
      if (
        existing &&
        Math.abs(existing.width - size.width) < 0.5 &&
        Math.abs(existing.height - size.height) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [pageNumber]: size };
    });
  }, []);

  const handlePageTextCharCount = useCallback((pageNumber: number, chars: number) => {
    setRenderedTextChars((prev) =>
      prev[pageNumber] === chars ? prev : { ...prev, [pageNumber]: chars }
    );
  }, []);

  // Measure scroll viewport width for live Fit Width auto-resizing
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const width = el.clientWidth;
      if (width > 0) {
        setContainerWidth(width);
      }
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF document via lazy-imported pdfjs-dist
  useEffect(() => {
    if (!data || !docId) {
      setPdfDoc(null);
      setNumPages(0);
      return;
    }

    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let loadedProxy: PDFDocumentProxy | null = null;

    setLoadingDoc(true);
    setDocError(null);
    setIntrinsicSizes({});
    setRenderedTextChars({});
    ratiosRef.current.clear();

    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
        }

        const sourceView = data instanceof Uint8Array ? data : new Uint8Array(data);
        if (sourceView.byteLength === 0) {
          if (!cancelled) {
            setDocError(
              'PDF data buffer arrived empty (0 bytes). Reopen or re-upload this document.'
            );
            setPdfDoc(null);
            setNumPages(0);
          }
          return;
        }
        const workerCopy = sourceView.slice();

        loadingTask = pdfjs.getDocument({
          data: workerCopy,
          isEvalSupported: false,
          useSystemFonts: true,
        } as Parameters<typeof pdfjs.getDocument>[0]);

        const proxy = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy().catch(() => {});
          return;
        }
        loadedProxy = proxy;

        try {
          const firstPage = await proxy.getPage(1);
          const vp1 = firstPage.getViewport({ scale: 1 });
          if (!cancelled && vp1.width > 0 && vp1.height > 0) {
            setBasePageSize({ width: vp1.width, height: vp1.height });
            setIntrinsicSizes({ 1: { width: vp1.width, height: vp1.height } });
          }
          firstPage.cleanup();
        } catch {
          // Retain Letter fallback dimensions
        }

        if (cancelled) return;
        const clampedStart = Math.min(
          Math.max(1, initialPageRef.current),
          Math.max(1, proxy.numPages)
        );
        setPdfjsMod(pdfjs);
        setPdfDoc(proxy);
        setNumPages(proxy.numPages);
        setActivePage(clampedStart);
        onPageChangeRef.current?.(clampedStart, proxy.numPages);
      } catch (err) {
        if (cancelled) return;
        setDocError(err instanceof Error ? err.message : 'Unable to open PDF document.');
        setPdfDoc(null);
        setNumPages(0);
      } finally {
        if (!cancelled) {
          setLoadingDoc(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadedProxy) {
        void loadedProxy.cleanup().catch(() => {});
      }
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [data, docId]);

  // Compute exact display scale (auto-fits smoothly even on very narrow panes)
  const effectiveScale = useMemo(() => {
    if (zoomMode === 'fit') {
      const horizontalPadding = containerWidth < 400 ? 20 : 32;
      const available = Math.max(100, containerWidth - horizontalPadding);
      const raw = available / Math.max(1, basePageSize.width);
      return Math.max(FIT_MIN_SCALE, Math.min(FIT_MAX_SCALE, raw));
    }
    return clampZoom(zoomMode);
  }, [basePageSize.width, containerWidth, zoomMode]);

  const effectiveScaleRef = useRef<number>(effectiveScale);
  effectiveScaleRef.current = effectiveScale;

  // Debounce heavy pdf.js canvas re-renders during rapid splitter resize or wheel zoom
  const [renderScale, setRenderScale] = useState<number>(effectiveScale);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRenderScale(effectiveScale);
    }, 75);
    return () => window.clearTimeout(timer);
  }, [effectiveScale]);

  // Free mouse wheel zoom (Ctrl/Meta + scroll or trackpad pinch) anchored to cursor
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      const oldScale = effectiveScaleRef.current;
      const factor = Math.exp(-e.deltaY * 0.0022);
      const nextScale = clampZoom(oldScale * factor);
      if (Math.abs(nextScale - oldScale) < 0.005) return;

      const rect = container.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const docX = (container.scrollLeft + pointerX) / oldScale;
      const docY = (container.scrollTop + pointerY) / oldScale;

      setZoomMode(nextScale);

      window.requestAnimationFrame(() => {
        container.scrollLeft = Math.max(0, docX * nextScale - pointerX);
        container.scrollTop = Math.max(0, docY * nextScale - pointerY);
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, []);

  // Optional Spacebar temporary hand-pan while in Select mode (when not typing in inputs)
  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isEditable(e.target)) {
        const container = scrollContainerRef.current;
        if (container && (container.matches(':hover') || container.contains(document.activeElement))) {
          e.preventDefault();
          setSpacePanActive(true);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Left-click drag panning in Hand mode (or middle-mouse drag in any mode)
  const handleContainerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const isMiddleButton = e.button === 1;
      const isLeftPan = e.button === 0 && effectivePanMode;
      if (!isLeftPan && !isMiddleButton) return;

      e.preventDefault();
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      panStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startScrollLeft: container.scrollLeft,
        startScrollTop: container.scrollTop,
      };
      setIsPanning(true);
    },
    [effectivePanMode]
  );

  const handleContainerPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const pan = panStateRef.current;
    const container = scrollContainerRef.current;
    if (!pan || !container || pan.pointerId !== e.pointerId) return;

    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    container.scrollLeft = pan.startScrollLeft - dx;
    container.scrollTop = pan.startScrollTop - dy;
  }, []);

  const handleContainerPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const pan = panStateRef.current;
    const container = scrollContainerRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;

    try {
      container?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
    panStateRef.current = null;
    setIsPanning(false);
  }, []);

  // IntersectionObserver to drive activePage and windowed [activePage - 1, activePage + 1] rendering
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || numPages <= 0 || typeof IntersectionObserver === 'undefined') return;

    ratiosRef.current.clear();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = entry.target.getAttribute('data-pdf-page');
          const pageNum = pageAttr ? Number.parseInt(pageAttr, 10) : Number.NaN;
          if (!Number.isInteger(pageNum)) continue;
          if (entry.isIntersecting) {
            ratiosRef.current.set(pageNum, entry.intersectionRatio);
          } else {
            ratiosRef.current.delete(pageNum);
          }
        }

        let bestPage: number | null = null;
        let bestRatio = -1;
        for (const [pageNum, ratio] of ratiosRef.current.entries()) {
          if (
            ratio > bestRatio ||
            (ratio === bestRatio && bestPage !== null && pageNum < bestPage)
          ) {
            bestRatio = ratio;
            bestPage = pageNum;
          }
        }
        if (bestPage !== null) {
          setActivePage((prev) => {
            if (prev !== bestPage) {
              onPageChangeRef.current?.(bestPage, numPages);
            }
            return bestPage;
          });
        }
      },
      {
        root,
        rootMargin: '80px 0px',
        threshold: [0.05, 0.25, 0.5, 0.75],
      }
    );

    for (const el of slotRefs.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
    };
  }, [numPages]);

  const scrollToPage = useCallback(
    (targetPage: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(Math.max(1, Math.floor(targetPage)), numPages);
      setActivePage(clamped);
      onPageChangeRef.current?.(clamped, numPages);
      const slot = slotRefs.current.get(clamped);
      if (slot) {
        slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages]
  );

  // Scroll to initialPage once pages mount
  useEffect(() => {
    if (numPages > 0 && initialPage > 1) {
      const target = Math.min(initialPage, numPages);
      const slot = slotRefs.current.get(target);
      if (slot) {
        slot.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    }
  }, [initialPage, numPages]);

  // Imperative jumpToPage trigger from TOC / AI citation links
  useEffect(() => {
    if (!jumpToPage || numPages <= 0) return;
    if (lastJumpNonceRef.current === jumpToPage.nonce) return;
    lastJumpNonceRef.current = jumpToPage.nonce;
    scrollToPage(jumpToPage.page);
  }, [jumpToPage, numPages, scrollToPage]);

  // Track mouse/touch text selection inside any rendered PDF TextLayer (Select mode only)
  const emitSelectionSnapshot = useCallback(() => {
    if (!onSelectionChange) return;
    if (effectivePanMode) {
      onSelectionChange(null);
      return;
    }
    const container = scrollContainerRef.current;
    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      onSelectionChange(null);
      return;
    }

    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (!text) {
      onSelectionChange(null);
      return;
    }

    const anchorNode = selection.anchorNode;
    const anchorEl =
      anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement ?? null;
    if (!anchorEl || !container.contains(anchorEl)) {
      return;
    }

    const layerEl = anchorEl.closest('[data-pdf-text-layer]');
    if (!layerEl) {
      onSelectionChange(null);
      return;
    }

    const pageAttr = layerEl.getAttribute('data-pdf-text-layer');
    const pageNum = pageAttr ? Number.parseInt(pageAttr, 10) : activePage;
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      onSelectionChange(null);
      return;
    }

    onSelectionChange({
      page: Number.isInteger(pageNum) ? pageNum : activePage,
      text,
      rect,
    });
  }, [activePage, effectivePanMode, onSelectionChange]);

  useEffect(() => {
    if (!onSelectionChange) return;
    const container = scrollContainerRef.current;
    const handleSelectionChange = () => {
      if (selectionDebounceRef.current !== null) {
        window.clearTimeout(selectionDebounceRef.current);
      }
      selectionDebounceRef.current = window.setTimeout(() => {
        selectionDebounceRef.current = null;
        emitSelectionSnapshot();
      }, 90);
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    container?.addEventListener('mouseup', emitSelectionSnapshot);
    container?.addEventListener('touchend', emitSelectionSnapshot);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      container?.removeEventListener('mouseup', emitSelectionSnapshot);
      container?.removeEventListener('touchend', emitSelectionSnapshot);
      if (selectionDebounceRef.current !== null) {
        window.clearTimeout(selectionDebounceRef.current);
      }
    };
  }, [emitSelectionSnapshot, onSelectionChange]);

  // Clear active text selection when switching to Hand/Pan mode
  const handleSelectTool = (nextTool: PdfInteractionTool) => {
    setToolMode(nextTool);
    if (nextTool === 'pan') {
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // Ignore
      }
      onSelectionChange?.(null);
    }
  };

  const stepZoom = (direction: -1 | 1) => {
    const current = effectiveScale;
    if (direction > 0) {
      const next = STEP_ZOOMS.find((z) => z > current + 0.04) ?? MAX_ZOOM;
      setZoomMode(next);
    } else {
      const prev = [...STEP_ZOOMS].reverse().find((z) => z < current - 0.04) ?? MIN_ZOOM;
      setZoomMode(prev);
    }
  };

  const selectValue = useMemo(() => {
    if (zoomMode === 'fit') return 'fit';
    const matching = ZOOM_PRESETS.find(
      (opt) => typeof opt.numeric === 'number' && Math.abs(opt.numeric - zoomMode) < 0.01
    );
    return matching ? matching.value : '__custom__';
  }, [zoomMode]);

  const activePageIndexChars = pageTextCharsByPage?.[activePage];
  const activePageRenderedChars = renderedTextChars[activePage];
  const effectiveCharsForActivePage =
    typeof activePageIndexChars === 'number'
      ? activePageIndexChars
      : typeof activePageRenderedChars === 'number'
        ? activePageRenderedChars
        : null;
  const showOcrButton =
    Boolean(onRunPageOcr) &&
    numPages > 0 &&
    effectiveCharsForActivePage !== null &&
    effectiveCharsForActivePage < 25;

  const handleOcrActivePage = () => {
    if (!onRunPageOcr) return;
    const canvas = canvasRefs.current.get(activePage);
    if (!canvas || canvas.width === 0 || canvas.height === 0) return;
    void onRunPageOcr(activePage, canvas);
  };

  const pageNumbers = useMemo(
    () => Array.from({ length: numPages }, (_, idx) => idx + 1),
    [numPages]
  );

  return (
    <div
      data-testid="pdf-canvas-viewer"
      className="flex h-full min-h-0 min-w-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      <style>{PDF_TEXT_LAYER_CSS}</style>

      {/* Compact PDF Control Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs">
        {/* Page Navigation */}
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            data-testid="pdf-prev-page-btn"
            disabled={activePage <= 1 || numPages <= 0}
            onClick={() => scrollToPage(activePage - 1)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
          <span
            data-testid="pdf-page-indicator"
            className="px-1 font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]"
          >
            <strong className="font-semibold text-[var(--text-primary)]">
              {numPages > 0 ? activePage : 0}
            </strong>
            /{numPages}
          </span>
          <button
            type="button"
            aria-label="Next page"
            data-testid="pdf-next-page-btn"
            disabled={activePage >= numPages || numPages <= 0}
            onClick={() => scrollToPage(activePage + 1)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>

        {/* Tool Mode (Pointer Select/Copy vs Hand Pan) + Zoom + Contrast + OCR */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* Pointer (Select/Copy) vs Hand (Pan/Drag) Toggle */}
          <fieldset
            aria-label="PDF interaction tool"
            className="m-0 flex items-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5"
          >
            <button
              type="button"
              data-testid="pdf-tool-select"
              aria-label="Select and copy text or image"
              aria-pressed={toolMode === 'select'}
              title="Select & copy text or right-click image"
              onClick={() => handleSelectTool('select')}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors duration-150 md:h-6 md:w-6 ${
                toolMode === 'select'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <MousePointer2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              data-testid="pdf-tool-pan"
              aria-label="Hand tool to drag and pan"
              aria-pressed={toolMode === 'pan'}
              title="Hand tool — hold left click to drag around"
              onClick={() => handleSelectTool('pan')}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors duration-150 md:h-6 md:w-6 ${
                toolMode === 'pan'
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Hand className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </fieldset>

          {/* Zoom Controls (Ctrl + Scroll for free zoom) */}
          <div
            title="Hold Ctrl + Mouse Wheel to zoom freely"
            className="flex items-center gap-0.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
          >
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => stepZoom(-1)}
              disabled={effectiveScale <= MIN_ZOOM + 0.005}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 md:h-6 md:w-6"
            >
              <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <select
              aria-label="PDF zoom level"
              data-testid="pdf-zoom-select"
              value={selectValue}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === 'fit') {
                  setZoomMode('fit');
                } else {
                  const parsed = Number(raw);
                  if (Number.isFinite(parsed) && parsed >= MIN_ZOOM && parsed <= MAX_ZOOM) {
                    setZoomMode(clampZoom(parsed));
                  }
                }
              }}
              className="h-7 cursor-pointer rounded-[6px] bg-transparent px-1 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] focus:outline-none md:h-6"
            >
              {selectValue === '__custom__' && (
                <option
                  value="__custom__"
                  className="bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  {Math.round(effectiveScale * 100)}%
                </option>
              )}
              {ZOOM_PRESETS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  className="bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => stepZoom(1)}
              disabled={effectiveScale >= MAX_ZOOM - 0.005}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40 md:h-6 md:w-6"
            >
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>

          <fieldset
            aria-label="PDF contrast mode"
            className="m-0 flex items-center rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[11.5px]"
          >
            <button
              type="button"
              data-testid="pdf-contrast-paper"
              onClick={() => setContrastMode('paper')}
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 font-medium transition-colors duration-150 md:h-6 ${
                contrastMode === 'paper'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sun className="h-3 w-3" strokeWidth={1.75} />
              <span>Paper</span>
            </button>
            <button
              type="button"
              data-testid="pdf-contrast-dimmed"
              onClick={() => setContrastMode('dimmed')}
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 font-medium transition-colors duration-150 md:h-6 ${
                contrastMode === 'dimmed'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Moon className="h-3 w-3" strokeWidth={1.75} />
              <span>Dimmed</span>
            </button>
          </fieldset>

          {showOcrButton && (
            <button
              type="button"
              data-testid="pdf-ocr-page-btn"
              disabled={ocrRunningPage === activePage}
              onClick={handleOcrActivePage}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] disabled:opacity-50 md:h-7 md:min-h-0"
            >
              {ocrRunningPage === activePage ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <ScanText className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>{ocrRunningPage === activePage ? 'Running OCR...' : 'OCR Page'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Matte Windowed PDF Canvas Surface (Zero backdrop-filter) */}
      <section
        ref={scrollContainerRef}
        aria-label={`PDF viewer for ${docTitle}`}
        onPointerDown={handleContainerPointerDown}
        onPointerMove={handleContainerPointerMove}
        onPointerUp={handleContainerPointerUp}
        onPointerCancel={handleContainerPointerUp}
        className={`min-h-0 min-w-0 flex-1 overflow-auto bg-[var(--bg-canvas)] p-2.5 sm:p-4 ${
          effectivePanMode
            ? `cpp-pdf-pan-mode select-none ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`
            : ''
        }`}
      >
        {loadingDoc && (
          <div className="flex h-48 items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
            <span>Loading PDF document...</span>
          </div>
        )}

        {!loadingDoc && docError && (
          <div
            role="alert"
            className="mx-auto my-8 max-w-md rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-xs text-[var(--status-error)]"
          >
            {docError}
          </div>
        )}

        {!loadingDoc && !docError && pdfDoc && pdfjsMod && (
          <div className="inline-flex min-w-full flex-col items-center gap-3 pb-8">
            {pageNumbers.map((pageNumber) => (
              <PdfPageSlot
                key={`${docId}-p${pageNumber}`}
                pageNumber={pageNumber}
                pdfjs={pdfjsMod}
                pdfDoc={pdfDoc}
                shouldRender={Math.abs(pageNumber - activePage) <= 1}
                displayScale={effectiveScale}
                renderScale={renderScale}
                contrastMode={contrastMode}
                intrinsicSize={intrinsicSizes[pageNumber] ?? basePageSize}
                registerSlotRef={registerSlotRef}
                registerCanvasRef={registerCanvasRef}
                onIntrinsicPageSize={handleIntrinsicPageSize}
                onPageTextCharCount={handlePageTextCharCount}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
