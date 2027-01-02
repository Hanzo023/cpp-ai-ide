import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GripHorizontal, Maximize2, Minus, PanelRight } from 'lucide-react';

export type AiPanelMode = 'docked' | 'floating' | 'minimized';

export interface FloatingAiPanelGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingAiPanelProps {
  mode: 'floating' | 'minimized';
  appMode?: 'lab' | 'code';
  geometry: FloatingAiPanelGeometry;
  onGeometryChange: (next: FloatingAiPanelGeometry) => void;
  onDockRight: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  isStreaming?: boolean;
  hasAlert?: boolean;
  children: React.ReactNode;
}

const MIN_WIDTH = 340;
const MAX_WIDTH = 560;
const MIN_HEIGHT = 360;
const VIEWPORT_MARGIN = 12;

export function clampFloatingGeometry(
  geo: FloatingAiPanelGeometry,
  viewportW: number,
  viewportH: number
): FloatingAiPanelGeometry {
  const maxW = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, viewportW - VIEWPORT_MARGIN * 2));
  const maxH = Math.max(MIN_HEIGHT, viewportH - 72);
  const width = Math.min(maxW, Math.max(MIN_WIDTH, geo.width));
  const height = Math.min(maxH, Math.max(MIN_HEIGHT, geo.height));
  const maxX = Math.max(VIEWPORT_MARGIN, viewportW - width - VIEWPORT_MARGIN);
  const maxY = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);
  return {
    width,
    height,
    x: Math.min(maxX, Math.max(VIEWPORT_MARGIN, geo.x)),
    y: Math.min(maxY, Math.max(VIEWPORT_MARGIN, geo.y)),
  };
}

/**
 * Draggable, resizable, dockable & minimizable AI assistant window.
 * Uses GPU translate3d during drag with pointer capture (zero layout thrash),
 * transient glass surface (with Solid Mode fallback), and a calm bottom-right trigger when minimized.
 */
export const FloatingAiPanel: React.FC<FloatingAiPanelProps> = ({
  mode,
  appMode = 'code',
  geometry,
  onGeometryChange,
  onDockRight,
  onMinimize,
  onRestore,
  isStreaming = false,
  hasAlert = false,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);
  const resizeStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startW: number;
    startH: number;
    startX: number;
    startY: number;
  } | null>(null);

  const [isDragging, setIsDragging] = useState(false);

  // Keep floating panel inside viewport whenever window resizes
  useEffect(() => {
    if (mode !== 'floating') return;
    const handleResize = () => {
      const clamped = clampFloatingGeometry(geometry, window.innerWidth, window.innerHeight);
      if (
        clamped.x !== geometry.x ||
        clamped.y !== geometry.y ||
        clamped.width !== geometry.width ||
        clamped.height !== geometry.height
      ) {
        onGeometryChange(clamped);
      }
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, [mode, geometry, onGeometryChange]);

  const handleDragPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('button')) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: geometry.x,
        startY: geometry.y,
        currentX: geometry.x,
        currentY: geometry.y,
      };
      setIsDragging(true);
    },
    [geometry.x, geometry.y]
  );

  const handleDragPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const st = dragStateRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      const clamped = clampFloatingGeometry(
        {
          ...geometry,
          x: st.startX + (e.clientX - st.startClientX),
          y: st.startY + (e.clientY - st.startClientY),
        },
        window.innerWidth,
        window.innerHeight
      );
      st.currentX = clamped.x;
      st.currentY = clamped.y;
      if (panelRef.current) {
        panelRef.current.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
      }
    },
    [geometry]
  );

  const handleDragPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const st = dragStateRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture already lost
      }
      dragStateRef.current = null;
      setIsDragging(false);
      onGeometryChange({
        ...geometry,
        x: st.currentX,
        y: st.currentY,
      });
    },
    [geometry, onGeometryChange]
  );

  // Top-left corner resize handle (natural when floating near bottom-right)
  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      resizeStateRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startW: geometry.width,
        startH: geometry.height,
        startX: geometry.x,
        startY: geometry.y,
      };
    },
    [geometry]
  );

  const computeAnchoredResize = useCallback(
    (st: NonNullable<typeof resizeStateRef.current>, clientX: number, clientY: number) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const maxW = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, vw - VIEWPORT_MARGIN * 2));
      const maxH = Math.max(MIN_HEIGHT, vh - 72);
      const dx = clientX - st.startClientX;
      const dy = clientY - st.startClientY;
      const nextW = Math.min(maxW, Math.max(MIN_WIDTH, st.startW - dx));
      const nextH = Math.min(maxH, Math.max(MIN_HEIGHT, st.startH - dy));
      return clampFloatingGeometry(
        {
          width: nextW,
          height: nextH,
          x: st.startX + (st.startW - nextW),
          y: st.startY + (st.startH - nextH),
        },
        vw,
        vh
      );
    },
    []
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const st = resizeStateRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      const next = computeAnchoredResize(st, e.clientX, e.clientY);
      if (panelRef.current) {
        panelRef.current.style.width = `${next.width}px`;
        panelRef.current.style.height = `${next.height}px`;
        panelRef.current.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
      }
    },
    [computeAnchoredResize]
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const st = resizeStateRef.current;
      if (!st || st.pointerId !== e.pointerId) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture already lost
      }
      resizeStateRef.current = null;
      onGeometryChange(computeAnchoredResize(st, e.clientX, e.clientY));
    },
    [computeAnchoredResize, onGeometryChange]
  );

  const effectiveAlert = appMode === 'code' && hasAlert;

  if (mode === 'minimized') {
    return (
      <button
        type="button"
        data-testid="ai-minimized-pill"
        onClick={onRestore}
        title="Restore AI Assistant (Ctrl+J)"
        className="studio-glass-surface studio-pill-enter fixed bottom-3 right-3 z-[45] inline-flex h-8 items-center gap-2 rounded-[8px] border border-[var(--border-strong)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-opacity duration-150 hover:opacity-95"
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${
            isStreaming
              ? 'bg-[var(--accent)]'
              : effectiveAlert
                ? 'bg-[var(--status-warning)]'
                : 'bg-[var(--status-success)]'
          }`}
        />
        <span>{appMode === 'lab' ? 'Research Assistant' : 'Assistant'}</span>
        <kbd className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-[var(--text-muted)]">
          Ctrl+J
        </kbd>
        <Maximize2 className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }

  return (
    <div
      ref={panelRef}
      data-testid="ai-floating-panel"
      style={{
        width: geometry.width,
        height: geometry.height,
        transform: `translate3d(${geometry.x}px, ${geometry.y}px, 0)`,
      }}
      className={`studio-glass-surface fixed left-0 top-0 z-[45] flex flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] ${
        isDragging ? 'select-none shadow-overlay' : 'transition-opacity duration-150'
      }`}
    >
      {/* Top-left corner resize grip */}
      <button
        type="button"
        aria-label="Resize floating AI window"
        title="Drag corner to resize"
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        className="group absolute left-0 top-0 z-20 flex h-4 w-4 cursor-nwse-resize items-center justify-center rounded-tl-[10px] bg-transparent"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)] opacity-50 transition-opacity duration-150 group-hover:opacity-100" />
      </button>

      {/* Drag handle bar (double-click to re-dock right) */}
      <div
        role="toolbar"
        aria-label="Floating AI Assistant controls"
        data-testid="ai-floating-drag-handle"
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerUp}
        onPointerCancel={handleDragPointerUp}
        onDoubleClick={onDockRight}
        title="Drag to move · Double-click to dock right"
        className={`flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2 pl-2">
          <GripHorizontal
            className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
            {appMode === 'lab' ? 'Research Assistant' : 'Code Assistant'}
          </span>
          {isStreaming && (
            <span className="font-mono text-[11px] text-[var(--accent)]">streaming</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="ai-dock-right-btn"
            title="Dock to right rail"
            aria-label="Dock AI panel to right rail"
            onClick={onDockRight}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <PanelRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="ai-minimize-floating-btn"
            title="Minimize panel (Ctrl+J)"
            aria-label="Minimize AI panel"
            onClick={onMinimize}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Minus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
};
