import React from 'react';

export const BackgroundBeams: React.FC<{ className?: string }> = ({ className = '' }) => {
  return (
    <div
      className={`absolute inset-0 w-full h-full overflow-hidden pointer-events-none z-0 ${className}`}
      style={{ contain: 'strict' }}
    >
      {/* Subtle Dot Grid Pattern */}
      <div
        className="absolute inset-0 w-full h-full opacity-30 dark:opacity-20 pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
          backgroundSize: '24px 24px',
          color: 'var(--border, #334155)',
          maskImage: 'radial-gradient(ellipse at center, rgba(0,0,0,1) 25%, rgba(0,0,0,0) 75%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, rgba(0,0,0,1) 25%, rgba(0,0,0,0) 75%)',
        }}
      />

      {/* Soft Ambient Center Glow (Zero diagonal streak paths) */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[360px] rounded-full bg-cyan-500/5 dark:bg-cyan-500/10 blur-[110px] pointer-events-none" />
    </div>
  );
};
