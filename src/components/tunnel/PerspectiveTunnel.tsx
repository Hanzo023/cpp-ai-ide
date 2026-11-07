import React, { useEffect, useRef, useState, useCallback } from 'react';
import { FastForward, Gauge, Sparkles, Zap, ChevronRight } from 'lucide-react';

interface PerspectiveTunnelProps {
  onComplete: () => void;
  onSkip: () => void;
}

interface TunnelGate {
  id: number;
  z: number;
  label: string;
  sublabel: string;
  color: string;
  passed: boolean;
}

export const PerspectiveTunnel: React.FC<PerspectiveTunnelProps> = ({ onComplete, onSkip }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [warpProgress, setWarpProgress] = useState(0);
  const [velocity, setVelocity] = useState(0);
  const [currentGateLabel, setCurrentGateLabel] = useState('Entering Compiler Gateway');

  // Animation state refs (to avoid stale closures in RAF loop)
  const zPos = useRef(0);
  const targetVelocity = useRef(0);
  const currentVelocity = useRef(0);
  const isSpacePressed = useRef(false);
  const isCompleted = useRef(false);

  const maxZ = 6000;

  // Curated C++ and Compiler Gates
  const gatesRef = useRef<TunnelGate[]>([
    { id: 1, z: 800, label: '#include <iostream>', sublabel: 'C++ Preprocessor & Header Expansion', color: '#38bdf8', passed: false },
    { id: 2, z: 1800, label: 'Lexer: Token Stream (0x7fff)', sublabel: 'Lexical Analysis & Syntax Scanning', color: '#818cf8', passed: false },
    { id: 3, z: 2900, label: 'AST Node: FunctionDecl(main)', sublabel: 'Recursive-Descent Abstract Syntax Tree', color: '#a855f7', passed: false },
    { id: 4, z: 4100, label: 'Virtual Machine: Stack & Heap', sublabel: 'Dynamic Pointer Resolution & Memory Trace', color: '#ec4899', passed: false },
    { id: 5, z: 5300, label: 'Gemini AI Doctor & Live Copilot', sublabel: 'Introspective Real-time Code Doctor Engine', color: '#10b981', passed: false },
  ]);

  const starsRef = useRef<{ x: number; y: number; z: number; size: number; char: string; color: string }[]>([]);

  // Initialize stars and code fragments
  useEffect(() => {
    const chars = ['{', '}', ';', '->', '*', '&', '::', 'auto', 'nullptr', 'std::cout', '0x7F', 'new', 'delete'];
    const colors = ['#38bdf8', '#818cf8', '#a855f7', '#34d399', '#f43f5e', '#fbbf24'];
    const stars = [];

    for (let i = 0; i < 240; i++) {
      stars.push({
        x: (Math.random() - 0.5) * 2000,
        y: (Math.random() - 0.5) * 2000,
        z: Math.random() * maxZ,
        size: Math.random() * 12 + 10,
        char: chars[Math.floor(Math.random() * chars.length)],
        color: colors[Math.floor(Math.random() * colors.length)],
      });
    }
    starsRef.current = stars;
  }, []);

  // Main Canvas Render Loop
  useEffect(() => {
    let animId: number;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', handleResize);

    // Event listeners for scroll and spacebar
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = Math.abs(e.deltaY) > 0 ? (e.deltaY > 0 ? 1 : -1) : 1;
      targetVelocity.current += delta * 12;
      targetVelocity.current = Math.max(0, Math.min(targetVelocity.current, 90));
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        isSpacePressed.current = true;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        isSpacePressed.current = false;
      }
    };

    let touchStartY = 0;
    const handleTouchStart = (e: TouchEvent) => {
      touchStartY = e.touches[0].clientY;
    };

    const handleTouchMove = (e: TouchEvent) => {
      const delta = touchStartY - e.touches[0].clientY;
      targetVelocity.current += delta * 0.15;
      targetVelocity.current = Math.max(0, Math.min(targetVelocity.current, 90));
      touchStartY = e.touches[0].clientY;
    };

    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('touchstart', handleTouchStart);
    window.addEventListener('touchmove', handleTouchMove);

    // Frame Renderer
    const render = () => {
      // Accelerate if Spacebar is held
      if (isSpacePressed.current) {
        targetVelocity.current = Math.min(targetVelocity.current + 2.5, 75);
      } else {
        targetVelocity.current *= 0.94; // Natural friction
      }

      // Smooth velocity interpolation
      currentVelocity.current += (targetVelocity.current - currentVelocity.current) * 0.12;

      // Ensure minimum cruise speed so it doesn't freeze completely
      const activeSpeed = Math.max(currentVelocity.current, 1.5);
      zPos.current += activeSpeed;

      // Calculate progress percentage
      const progress = Math.min(100, Math.round((zPos.current / maxZ) * 100));
      setWarpProgress(progress);
      setVelocity(Math.round(activeSpeed * 10));

      if (progress >= 100 && !isCompleted.current) {
        isCompleted.current = true;
        setTimeout(() => {
          onComplete();
        }, 300);
      }

      // Clear Canvas with motion trail fade
      ctx.fillStyle = 'rgba(6, 9, 17, 0.35)';
      ctx.fillRect(0, 0, width, height);

      const fov = 400;
      const cx = width / 2;
      const cy = height / 2;

      // Draw Floating C++ Syntax Particles
      for (const star of starsRef.current) {
        let relativeZ = star.z - zPos.current;
        while (relativeZ < 0) relativeZ += maxZ;
        while (relativeZ > maxZ) relativeZ -= maxZ;

        if (relativeZ <= 5) continue;

        const scale = fov / (fov + relativeZ);
        const sx = cx + star.x * scale;
        const sy = cy + star.y * scale;

        if (sx < 0 || sx > width || sy < 0 || sy > height) continue;

        const alpha = Math.min(1, Math.max(0.1, 1 - relativeZ / maxZ));
        ctx.font = `${Math.max(10, star.size * scale)}px "Fira Code", monospace`;
        ctx.fillStyle = star.color;
        ctx.globalAlpha = alpha;
        ctx.fillText(star.char, sx, sy);
      }

      // Draw Perspective Tunnel Rings & Gates
      for (const gate of gatesRef.current) {
        const relativeZ = gate.z - zPos.current;

        if (relativeZ < 0 && !gate.passed) {
          gate.passed = true;
          setCurrentGateLabel(gate.label);
        }

        if (relativeZ <= 10 || relativeZ > maxZ) continue;

        const scale = fov / (fov + relativeZ);
        const radius = Math.min(width, height) * 0.45 * scale;
        const alpha = Math.min(1, Math.max(0.05, 1 - relativeZ / (maxZ * 0.8)));

        // Outer Octagonal Ring
        ctx.save();
        ctx.translate(cx, cy);
        ctx.strokeStyle = gate.color;
        ctx.lineWidth = Math.max(1.5, 4 * scale);
        ctx.globalAlpha = alpha;
        ctx.shadowColor = gate.color;
        ctx.shadowBlur = 15 * scale;

        ctx.beginPath();
        const sides = 8;
        for (let i = 0; i <= sides; i++) {
          const angle = (i * 2 * Math.PI) / sides - Math.PI / 8;
          const px = Math.cos(angle) * radius;
          const py = Math.sin(angle) * radius;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();

        // Gate HUD Text
        if (scale > 0.15 && relativeZ < 1500) {
          ctx.font = `600 ${Math.max(12, 22 * scale)}px "Inter", sans-serif`;
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(gate.label, 0, -radius - 12 * scale);

          ctx.font = `400 ${Math.max(10, 14 * scale)}px "Inter", sans-serif`;
          ctx.fillStyle = gate.color;
          ctx.fillText(gate.sublabel, 0, -radius + 14 * scale);
        }
        ctx.restore();
      }

      ctx.globalAlpha = 1.0;
      ctx.shadowBlur = 0;

      if (!isCompleted.current) {
        animId = requestAnimationFrame(render);
      }
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
    };
  }, [onComplete]);

  return (
    <div className="fixed inset-0 z-40 bg-[#060911] overflow-hidden select-none">
      {/* 3D Hardware Accelerated Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 block w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Top Bar HUD Controls */}
      <div className="absolute top-6 left-6 right-6 flex items-center justify-between pointer-events-none z-10">
        <div className="flex items-center gap-3 liquid-glass px-4 py-2 rounded-2xl pointer-events-auto">
          <div className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
          <span className="text-xs font-semibold text-white tracking-wide">
            C++ Introspective Tunnel
          </span>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.08] text-cyan-300">
            {currentGateLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            onClick={onSkip}
            className="flex items-center gap-1.5 liquid-glass hover:bg-white/[0.1] px-3.5 py-1.5 rounded-xl text-xs text-white/90 hover:text-white transition cursor-pointer border border-white/10 shadow-lg"
          >
            <span>Skip Once</span>
            <FastForward size={13} className="text-cyan-400" />
          </button>
          <button
            onClick={() => {
              try {
                localStorage.setItem('cpp_ide_auto_skip_minigame', 'true');
                localStorage.setItem('cpp_ide_auto_skip_intro', 'true');
                window.dispatchEvent(
                  new CustomEvent('cpp_ide_auto_skip_minigame_changed', { detail: true })
                );
                window.dispatchEvent(
                  new CustomEvent('cpp_ide_auto_skip_intro_changed', { detail: true })
                );
              } catch {}
              onSkip();
            }}
            className="flex items-center gap-1.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer shadow-lg shadow-purple-900/40"
          >
            <Zap size={13} className="text-amber-300" />
            <span>Always Auto-Skip</span>
          </button>
        </div>
      </div>

      {/* Center Bottom HUD Speedometer & Instructions */}
      <div className="absolute bottom-6 sm:bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 sm:gap-3 z-10 pointer-events-none w-[calc(100vw-32px)] max-w-md">
        {/* Speedometer card */}
        <div className="liquid-glass border border-white/[0.15] px-4 sm:px-6 py-3 sm:py-4 rounded-3xl shadow-2xl flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-start gap-3 sm:gap-6 pointer-events-auto w-full">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400 shrink-0">
              <Gauge size={20} />
            </div>
            <div>
              <div className="text-[10px] uppercase font-mono tracking-wider text-[#94a3b8]">
                Warp Velocity
              </div>
              <div className="text-lg font-bold font-mono text-white flex items-baseline gap-1">
                {velocity} <span className="text-xs font-normal text-cyan-300">km/s</span>
              </div>
            </div>
          </div>

          <div className="hidden sm:block h-8 w-px bg-white/10" />

          {/* Progress bar */}
          <div className="flex flex-col gap-1.5 flex-1 min-w-[120px] sm:w-48">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[10px] uppercase font-mono text-[#94a3b8]">Warp Depth</span>
              <span className="font-mono font-bold text-white">{warpProgress}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/[0.08] overflow-hidden p-0.5 border border-white/[0.08]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-500 to-purple-500 transition-all duration-100 shadow-[0_0_12px_rgba(56,189,248,0.5)]"
                style={{ width: `${warpProgress}%` }}
              />
            </div>
          </div>
        </div>

        {/* Input instructions */}
        <div className="text-[11px] text-[#94a3b8] flex items-center gap-2 text-center">
          <span className="flex items-center gap-1 flex-wrap justify-center">
            <kbd className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.1] text-[10px] text-white font-mono">
              Swipe / Tap
            </kbd>
            or
            <kbd className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.1] text-[10px] text-white font-mono">
              Scroll / Space
            </kbd>
            to accelerate
          </span>
        </div>
      </div>
    </div>
  );
};
