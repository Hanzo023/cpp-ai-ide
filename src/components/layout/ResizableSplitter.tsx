import React, { useRef, useState } from 'react';

interface ResizableSplitterProps {
  direction: 'horizontal' | 'vertical';
  onResizeDelta: (deltaPx: number) => void;
  onResizeEnd?: () => void;
  onReset?: () => void;
  ariaLabel: string;
  ariaValueNow?: number;
  ariaValueMin?: number;
  ariaValueMax?: number;
  testId?: string;
  className?: string;
}

export const ResizableSplitter: React.FC<ResizableSplitterProps> = ({
  direction,
  onResizeDelta,
  onResizeEnd,
  onReset,
  ariaLabel,
  ariaValueNow,
  ariaValueMin,
  ariaValueMax,
  testId,
  className = '',
}) => {
  const [dragging, setDragging] = useState(false);
  const lastPosRef = useRef<number>(0);

  const isHorizontal = direction === 'horizontal';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    lastPosRef.current = isHorizontal ? e.clientX : e.clientY;
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const currentPos = isHorizontal ? e.clientX : e.clientY;
    const delta = currentPos - lastPosRef.current;
    if (delta !== 0) {
      lastPosRef.current = currentPos;
      onResizeDelta(delta);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
    onResizeEnd?.();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 16;
    if (isHorizontal) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onResizeDelta(-step);
        onResizeEnd?.();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onResizeDelta(step);
        onResizeEnd?.();
      }
    } else {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        onResizeDelta(-step);
        onResizeEnd?.();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onResizeDelta(step);
        onResizeEnd?.();
      }
    }
    if (e.key === 'Home' || e.key === 'Enter') {
      e.preventDefault();
      onReset?.();
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
      aria-valuenow={ariaValueNow}
      aria-valuemin={ariaValueMin}
      aria-valuemax={ariaValueMax}
      data-testid={testId}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={() => onReset?.()}
      onKeyDown={handleKeyDown}
      style={{ touchAction: 'none' }}
      className={`group relative z-20 shrink-0 select-none outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] ${
        isHorizontal ? 'w-[1px] lg:w-[2px] cursor-col-resize' : 'h-[1px] lg:h-[2px] cursor-row-resize'
      } ${dragging ? 'bg-[var(--accent)]' : 'bg-[var(--border-subtle)] hover:bg-[var(--accent)] lg:hover:bg-transparent'} ${className}`}
    >
      {/* Invisible centered hit zone for pointer and touch grabbing */}
      <div
        className={`absolute ${
          isHorizontal ? '-inset-x-1.5 inset-y-0' : '-inset-y-1.5 inset-x-0'
        }`}
        style={
          dragging
            ? { backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)' }
            : undefined
        }
      />
      {/* Tactile centered pill grip (24x2 / 2x24) illuminating cleanly on hover/drag */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-150 ${
          isHorizontal ? 'h-6 w-[2px]' : 'h-[2px] w-6'
        } ${
          dragging
            ? 'bg-[var(--accent)] opacity-100'
            : 'bg-[var(--border-strong)] opacity-40 group-hover:bg-[var(--accent)] group-hover:opacity-100 group-focus-visible:bg-[var(--accent)] group-focus-visible:opacity-100'
        }`}
      />
    </div>
  );
};
