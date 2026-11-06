import React, { useEffect, useRef } from 'react';

interface BackgroundCubesGridProps {
  className?: string;
  backgroundColor?: string;
  cubeSpacing?: number;
  cubeScale?: number;
  theme?: 'dark' | 'light';
}

const PALETTE_STEPS = 32;

// Dark Palette (Obsidian Stone -> Cyan glow)
const DARK_TOP_PALETTE = new Array<string>(PALETTE_STEPS);
const DARK_LEFT_PALETTE = new Array<string>(PALETTE_STEPS);
const DARK_RIGHT_PALETTE = new Array<string>(PALETTE_STEPS);
const DARK_STROKE_PALETTE = new Array<string>(PALETTE_STEPS);

// Light Palette (Architectural Silver/Slate -> Sky Blue)
const LIGHT_TOP_PALETTE = new Array<string>(PALETTE_STEPS);
const LIGHT_LEFT_PALETTE = new Array<string>(PALETTE_STEPS);
const LIGHT_RIGHT_PALETTE = new Array<string>(PALETTE_STEPS);
const LIGHT_STROKE_PALETTE = new Array<string>(PALETTE_STEPS);

for (let i = 0; i < PALETTE_STEPS; i++) {
  const t = i / (PALETTE_STEPS - 1);

  // Dark Top Face
  const tr = Math.round(22 + (56 - 22) * t);
  const tg = Math.round(24 + (189 - 24) * t);
  const tb = Math.round(34 + (248 - 34) * t);
  DARK_TOP_PALETTE[i] = `rgb(${tr},${tg},${tb})`;

  // Dark Left Face
  const lr = Math.round(15 + 24 * t);
  const lg = Math.round(16 + 45 * t);
  const lb = Math.round(24 + 75 * t);
  DARK_LEFT_PALETTE[i] = `rgb(${lr},${lg},${lb})`;

  // Dark Right Face
  const rr = Math.round(12 + 18 * t);
  const rg = Math.round(13 + 32 * t);
  const rb = Math.round(18 + 55 * t);
  DARK_RIGHT_PALETTE[i] = `rgb(${rr},${rg},${rb})`;

  const strokeAlpha = (0.08 + 0.52 * t).toFixed(3);
  DARK_STROKE_PALETTE[i] = `rgba(56,189,248,${strokeAlpha})`;

  // Light Top Face: Architectural silver #e2e8f0 -> Sky-Blue #38bdf8
  const ltr = Math.round(226 + (56 - 226) * t);
  const ltg = Math.round(232 + (189 - 232) * t);
  const ltb = Math.round(240 + (248 - 240) * t);
  LIGHT_TOP_PALETTE[i] = `rgb(${ltr},${ltg},${ltb})`;

  // Light Left Face: Slate #cbd5e1 -> #93c5fd
  const llr = Math.round(203 + (147 - 203) * t);
  const llg = Math.round(213 + (197 - 213) * t);
  const llb = Math.round(225 + (253 - 225) * t);
  LIGHT_LEFT_PALETTE[i] = `rgb(${llr},${llg},${llb})`;

  // Light Right Face: Slate #94a3b8 -> #60a5fa
  const lrr = Math.round(148 + (96 - 148) * t);
  const lrg = Math.round(163 + (165 - 163) * t);
  const lrb = Math.round(184 + (250 - 184) * t);
  LIGHT_RIGHT_PALETTE[i] = `rgb(${lrr},${lrg},${lrb})`;

  const lStrokeAlpha = (0.15 + 0.65 * t).toFixed(3);
  LIGHT_STROKE_PALETTE[i] = `rgba(14,165,233,${lStrokeAlpha})`;
}

export const BackgroundCubesGrid: React.FC<BackgroundCubesGridProps> = ({
  className = '',
  backgroundColor,
  cubeSpacing = 42,
  cubeScale = 0.88,
  theme,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) return;

    let cols = 0;
    let rows = 0;
    let hMap: Float32Array | null = null;
    let vMap: Float32Array | null = null;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let animId = 0;
    let isRunning = true;
    let vignetteGradient: CanvasGradient | null = null;
    let cullRadiusSq = 0;
    let lastPointerTime = performance.now();
    let lastIdlePulse = performance.now();
    let lastPointerX = -9999;
    let lastPointerY = -9999;

    const damping = 0.93;
    const waveSpeed = 0.38;

    const getIsDark = () => {
      if (theme === 'dark') return true;
      if (theme === 'light') return false;
      return typeof document !== 'undefined'
        ? document.documentElement.classList.contains('dark') ||
            document.documentElement.getAttribute('data-theme') === 'dark'
        : true;
    };

    let isDark = getIsDark();

    const resize = () => {
      const parent = canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : canvas.getBoundingClientRect();
      const w = Math.max(320, rect.width || window.innerWidth);
      const h = Math.max(320, rect.height || window.innerHeight);

      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      width = w;
      height = h;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);

      const S = cubeSpacing;
      const isoX = S * 0.8660254; // cos(30)
      const isoY = S * 0.5;       // sin(30)

      const neededCols = Math.ceil((w / isoX + h / isoY) * 0.72) + 8;
      const neededRows = Math.ceil((w / isoX + h / isoY) * 0.72) + 8;

      cols = Math.min(36, Math.max(16, neededCols));
      rows = Math.min(36, Math.max(16, neededRows));

      const totalCells = cols * rows;
      hMap = new Float32Array(totalCells);
      vMap = new Float32Array(totalCells);

      // Initial welcoming ripple in center
      const midC = Math.floor(cols / 2);
      const midR = Math.floor(rows / 2);
      hMap[midC * rows + midR] = 22;

      // Soft vignette for outer corners
      isDark = getIsDark();
      vignetteGradient = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.28,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.72
      );
      if (isDark) {
        vignetteGradient.addColorStop(0, 'rgba(5, 8, 17, 0)');
        vignetteGradient.addColorStop(1, 'rgba(5, 8, 17, 0.75)');
      } else {
        vignetteGradient.addColorStop(0, 'rgba(248, 250, 252, 0)');
        vignetteGradient.addColorStop(1, 'rgba(241, 245, 249, 0.75)');
      }

      cullRadiusSq = Math.pow(Math.max(w, h) * 0.75, 2);
    };

    const screenToGrid = (screenX: number, screenY: number) => {
      const rect = canvas.getBoundingClientRect();
      const localX = screenX - rect.left;
      const localY = screenY - rect.top;

      const S = cubeSpacing;
      const isoX = S * 0.8660254;
      const isoY = S * 0.5;

      const cx = width / 2;
      const cy = height / 2;
      const dx = localX - cx;
      const dy = localY - cy;

      const u = 0.5 * (dx / isoX + dy / isoY);
      const v = 0.5 * (dy / isoY - dx / isoX);

      const c = Math.round(u + cols / 2);
      const r = Math.round(v + rows / 2);

      if (c >= 0 && c < cols && r >= 0 && r < rows) {
        return { c, r };
      }
      return null;
    };

    const addRipple = (screenX: number, screenY: number, strength = 14) => {
      if (!hMap || !vMap) return;
      const coords = screenToGrid(screenX, screenY);
      if (!coords) return;
      const { c, r } = coords;

      for (let dc = -1; dc <= 1; dc++) {
        for (let dr = -1; dr <= 1; dr++) {
          const nc = c + dc;
          const nr = r + dr;
          if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) {
            const dist = Math.hypot(dc, dr);
            const factor = Math.max(0, 1 - dist / 1.5);
            hMap[nc * rows + nr] += strength * factor;
          }
        }
      }
    };

    const addShockwave = (screenX: number, screenY: number) => {
      if (!hMap || !vMap) return;
      const coords = screenToGrid(screenX, screenY);
      if (!coords) return;
      const { c, r } = coords;

      for (let dc = -3; dc <= 3; dc++) {
        for (let dr = -3; dr <= 3; dr++) {
          const nc = c + dc;
          const nr = r + dr;
          if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) {
            const dist = Math.hypot(dc, dr);
            if (dist <= 3) {
              const impulse = Math.cos((dist / 3) * Math.PI * 0.5) * 28;
              vMap[nc * rows + nr] += impulse;
            }
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      const x = e.clientX;
      const y = e.clientY;
      const dist = Math.hypot(x - lastPointerX, y - lastPointerY);

      if (dist > 18 || now - lastPointerTime > 60) {
        lastPointerTime = now;
        lastPointerX = x;
        lastPointerY = y;
        addRipple(x, y, 14);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      lastPointerTime = performance.now();
      addShockwave(e.clientX, e.clientY);
    };

    const checkIdle = (now: number) => {
      if (!hMap || !vMap) return;
      if (now - lastPointerTime > 1800 && now - lastIdlePulse > 2600) {
        lastIdlePulse = now;
        const c = Math.floor(cols * 0.3 + Math.random() * cols * 0.4);
        const r = Math.floor(rows * 0.3 + Math.random() * rows * 0.4);
        const idx = c * rows + r;
        if (idx >= 0 && idx < cols * rows) {
          hMap[idx] += 16 + Math.random() * 6;
          vMap[idx] += 6;
        }
      }
    };

    const stepWavePhysics = () => {
      if (!hMap || !vMap) return;
      for (let c = 1; c < cols - 1; c++) {
        const colIdx = c * rows;
        for (let r = 1; r < rows - 1; r++) {
          const idx = colIdx + r;
          const avg = 0.25 * (hMap[idx - rows] + hMap[idx + rows] + hMap[idx - 1] + hMap[idx + 1]);
          const force = (avg - hMap[idx]) * waveSpeed;
          vMap[idx] = (vMap[idx] + force) * damping;
        }
      }
      for (let i = 0; i < cols * rows; i++) {
        hMap[i] += vMap[i];
      }
    };

    const draw = () => {
      if (!hMap) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      isDark = getIsDark();
      const effBg = backgroundColor || (isDark ? '#050811' : '#f8fafc');
      ctx.fillStyle = effBg;
      ctx.fillRect(0, 0, width, height);

      const TOP_PALETTE = isDark ? DARK_TOP_PALETTE : LIGHT_TOP_PALETTE;
      const LEFT_PALETTE = isDark ? DARK_LEFT_PALETTE : LIGHT_LEFT_PALETTE;
      const RIGHT_PALETTE = isDark ? DARK_RIGHT_PALETTE : LIGHT_RIGHT_PALETTE;
      const STROKE_PALETTE = isDark ? DARK_STROKE_PALETTE : LIGHT_STROKE_PALETTE;

      const S = cubeSpacing;
      const isoX = S * 0.8660254;
      const isoY = S * 0.5;
      const cx = width / 2;
      const cy = height / 2;

      const halfS = S * 0.5 * cubeScale;
      const dx = halfS * 0.8660254;
      const dy = halfS * 0.5;
      const cubeH = S * 0.52 * cubeScale;

      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const idx = c * rows + r;
          const hVal = hMap[idx];

          const bx = cx + (c - cols / 2 - (r - rows / 2)) * isoX;
          const by = cy + (c - cols / 2 + (r - rows / 2)) * isoY;

          const distSq = (bx - cx) * (bx - cx) + (by - cy) * (by - cy);
          if (distSq > cullRadiusSq) continue;

          const lift = Math.max(-12, Math.min(36, hVal * 1.35));
          const yTop = by - lift;

          const normH = Math.max(0, Math.min(1, (lift + 4) / 36));
          const palIdx = Math.min(PALETTE_STEPS - 1, Math.floor(normH * (PALETTE_STEPS - 1)));

          // Left Face
          ctx.fillStyle = LEFT_PALETTE[palIdx];
          ctx.beginPath();
          ctx.moveTo(bx, yTop + dy);
          ctx.lineTo(bx - dx, yTop);
          ctx.lineTo(bx - dx, by + cubeH);
          ctx.lineTo(bx, by + dy + cubeH);
          ctx.closePath();
          ctx.fill();

          // Right Face
          ctx.fillStyle = RIGHT_PALETTE[palIdx];
          ctx.beginPath();
          ctx.moveTo(bx, yTop + dy);
          ctx.lineTo(bx + dx, yTop);
          ctx.lineTo(bx + dx, by + cubeH);
          ctx.lineTo(bx, by + dy + cubeH);
          ctx.closePath();
          ctx.fill();

          // Top Face (Rhombus)
          ctx.fillStyle = TOP_PALETTE[palIdx];
          ctx.beginPath();
          ctx.moveTo(bx, yTop - dy);
          ctx.lineTo(bx + dx, yTop);
          ctx.lineTo(bx, yTop + dy);
          ctx.lineTo(bx - dx, yTop);
          ctx.closePath();
          ctx.fill();

          if (palIdx > 0) {
            ctx.strokeStyle = STROKE_PALETTE[palIdx];
            ctx.stroke();
          }
        }
      }

      if (vignetteGradient) {
        ctx.fillStyle = vignetteGradient;
        ctx.fillRect(0, 0, width, height);
      }

      ctx.restore();
    };

    const render = (now: number) => {
      if (!isRunning) return;
      checkIdle(now);
      stepWavePhysics();
      draw();
      animId = requestAnimationFrame(render);
    };

    const handleThemeChange = () => {
      resize();
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('cpp_studio_theme_changed', handleThemeChange);

    animId = requestAnimationFrame(render);

    return () => {
      isRunning = false;
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('cpp_studio_theme_changed', handleThemeChange);
      hMap = null;
      vMap = null;
    };
  }, [backgroundColor, cubeSpacing, cubeScale, theme]);

  return (
    <canvas
      ref={canvasRef}
      className={`absolute inset-0 w-full h-full pointer-events-auto ${className}`}
      style={{ display: 'block' }}
    />
  );
};
