import React, { useRef, useState } from 'react';

interface ResizableSplitterProps {
  direction: 'vertical' | 'horizontal';
  onResize: (delta: number) => void;
  onReset?: () => void;
  title?: string;
  className?: string;
  themeColor?: 'cyan' | 'purple';
}

export const ResizableSplitter: React.FC<ResizableSplitterProps> = ({
  direction,
  onResize,
  onReset,
  title = 'Drag to resize panel (Double-tap to reset)',
  className = '',
  themeColor = 'cyan',
}) => {
  const isDraggingRef = useRef(false);
  const startPosRef = useRef<number>(0);
  const lastTapRef = useRef<number>(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isActive, setIsActive] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();

    // Check double-tap / double-click
    const now = Date.now();
    if (now - lastTapRef.current < 350) {
      if (onReset) onReset();
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;

    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;
    setIsActive(true);
    startPosRef.current = direction === 'vertical' ? e.clientX : e.clientY;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    e.preventDefault();

    const currentPos = direction === 'vertical' ? e.clientX : e.clientY;
    const delta = currentPos - startPosRef.current;
    if (delta !== 0) {
      onResize(delta);
      startPosRef.current = currentPos;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    isDraggingRef.current = false;
    setIsActive(false);
  };

  const activeColor =
    themeColor === 'purple'
      ? 'group-hover:bg-purple-400 group-active:bg-purple-300'
      : 'group-hover:bg-cyan-400 group-active:bg-cyan-300';

  if (direction === 'vertical') {
    return (
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`w-6 -mx-2.5 h-full cursor-col-resize z-20 flex items-center justify-center relative touch-none select-none group shrink-0 ${className}`}
        title={title}
        role="separator"
        aria-orientation="vertical"
      >
        {/* Visual 2px divider line */}
        <div
          className={`h-10 w-1 rounded-full bg-white/20 transition-all duration-150 ${activeColor} ${
            isActive ? 'h-24 w-1.5 shadow-[0_0_12px_rgba(56,189,248,0.7)]' : isHovered ? 'h-16 w-1' : ''
          }`}
        />
      </div>
    );
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={`h-6 -my-2.5 w-full cursor-row-resize z-20 flex items-center justify-center relative touch-none select-none group shrink-0 ${className}`}
      title={title}
      role="separator"
      aria-orientation="horizontal"
    >
      {/* Visual divider line */}
      <div
        className={`w-16 h-1 rounded-full bg-white/20 transition-all duration-150 ${activeColor} ${
          isActive ? 'w-36 h-1.5 shadow-[0_0_12px_rgba(56,189,248,0.7)]' : isHovered ? 'w-28 h-1' : ''
        }`}
      />
    </div>
  );
};
