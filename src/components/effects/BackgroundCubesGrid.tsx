import React, { useEffect, useRef } from 'react';

interface BackgroundCubesGridProps {
  className?: string;
  backgroundColor?: string;
  cubeSpacing?: number;
  cubeScale?: number;
}

const PALETTE_STEPS = 32;
const TOP_PALETTE = new Array<string>(PALETTE_STEPS);
const LEFT_PALETTE = new Array<string>(PALETTE_STEPS);
const RIGHT_PALETTE = new Array<string>(PALETTE_STEPS);
const STROKE_PALETTE = new Array<string>(PALETTE_STEPS);

for (let i = 0; i < PALETTE_STEPS; i++) {
  const t = i / (PALETTE_STEPS - 1);
  // Top Face: Blend from obsidian stone #161822 to glowing cyan #38bdf8
  const tr = Math.round(22 + (56 - 22) * t);
  const tg = Math.round(24 + (189 - 24) * t);
  const tb = Math.round(34 + (248 - 34) * t);
  TOP_PALETTE[i] = `rgb(${tr},${tg},${tb})`;

  // Left Face: Darker indigo/slate
  const lr = Math.round(15 + 24 * t);
  const lg = Math.round(16 + 45 * t);
  const lb = Math.round(24 + 75 * t);
  LEFT_PALETTE[i] = `rgb(${lr},${lg},${lb})`;

  // Right Face: Deep carbon
  const rr = Math.round(12 + 18 * t);
  const rg = Math.round(13 + 32 * t);
  const rb = Math.round(18 + 55 * t);
  RIGHT_PALETTE[i] = `rgb(${rr},${rg},${rb})`;

  // Specular rim stroke on lifted crests
  const strokeAlpha = (0.08 + 0.52 * t).toFixed(3);
  STROKE_PALETTE[i] = `rgba(56,189,248,${strokeAlpha})`;
}

export const BackgroundCubesGrid: React.FC<BackgroundCubesGridProps> = ({
  className = '',
  backgroundColor = '#050811',
  cubeSpacing = 42,
  cubeScale = 0.88,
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

      // Precompute vignette
      const cx = w / 2;
      const cy = h / 2;
      const maxRadius = Math.hypot(cx, cy) * 1.05;
      cullRadiusSq = Math.pow(maxRadius * 0.95, 2);

      vignetteGradient = ctx.createRadialGradient(cx, cy, maxRadius * 0.25, cx, cy, maxRadius);
      vignetteGradient.addColorStop(0, 'rgba(5, 8, 17, 0)');
      vignetteGradient.addColorStop(0.65, 'rgba(5, 8, 17, 0.45)');
      vignetteGradient.addColorStop(1, 'rgba(5, 8, 17, 0.96)');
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
      const radius = 2;

      for (let dc = -radius; dc <= radius; dc++) {
        for (let dr = -radius; dr <= radius; dr++) {
          const gc = c + dc;
          const gr = r + dr;
          if (gc >= 1 && gc < cols - 1 && gr >= 1 && gr < rows - 1) {
            const d = Math.hypot(dc, dr);
            if (d <= radius) {
              const factor = 1 - d / (radius + 0.4);
              const idx = gc * rows + gr;
              hMap[idx] += strength * factor;
              vMap[idx] += strength * 0.4 * factor;
            }
          }
        }
      }
    };

    const addShockwave = (screenX: number, screenY: number) => {
      if (!hMap || !vMap) return;
      const coords = screenToGrid(screenX, screenY);
      if (!coords) return;
      const { c, r } = coords;
      const radius = 3;

      for (let dc = -radius; dc <= radius; dc++) {
        for (let dr = -radius; dr <= radius; dr++) {
          const gc = c + dc;
          const gr = r + dr;
          if (gc >= 1 && gc < cols - 1 && gr >= 1 && gr < rows - 1) {
            const d = Math.hypot(dc, dr);
            if (d <= radius) {
              const factor = Math.cos((d / radius) * (Math.PI / 2));
              const idx = gc * rows + gr;
              hMap[idx] += 26 * factor;
              vMap[idx] += 12 * factor;
            }
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      lastPointerTime = performance.now();
      const x = e.clientX;
      const y = e.clientY;
      const dx = x - lastPointerX;
      const dy = y - lastPointerY;
      if (dx * dx + dy * dy > 300) {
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

      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, width, height);

      const S = cubeSpacing;
      const isoX = S * 0.8660254;
      const isoY = S * 0.5;

      const s = S * cubeScale;
      const dx = s * 0.8660254;
      const dy = s * 0.5;
      const cubeH = s * 0.95;

      const cx = width / 2;
      const cy = height / 2;

      ctx.lineWidth = 1;

      for (let sum = 0; sum <= cols + rows - 2; sum++) {
        const minC = Math.max(0, sum - (rows - 1));
        const maxC = Math.min(cols - 1, sum);

        for (let c = minC; c <= maxC; c++) {
          const r = sum - c;
          const u = c - cols / 2;
          const v = r - rows / 2;

          const bx = cx + (u - v) * isoX;
          const by = cy + (u + v) * isoY;

          if (bx < -60 || bx > width + 60 || by < -60 || by > height + 80) continue;
          const distSq = (bx - cx) * (bx - cx) + (by - cy) * (by - cy);
          if (distSq > cullRadiusSq) continue;

          const waveH = hMap[c * rows + r] || 0;
          const lift = Math.max(-4, waveH);
          const yTop = by - lift;

          const intensity = Math.min(1, Math.max(0, waveH / 20));
          const palIdx = Math.min(PALETTE_STEPS - 1, (intensity * (PALETTE_STEPS - 1)) | 0);

          // Left Face
          ctx.fillStyle = LEFT_PALETTE[palIdx];
          ctx.beginPath();
          ctx.moveTo(bx - dx, yTop);
          ctx.lineTo(bx, yTop + dy);
          ctx.lineTo(bx, by + dy + cubeH);
          ctx.lineTo(bx - dx, by + cubeH);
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

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });

    animId = requestAnimationFrame(render);

    return () => {
      isRunning = false;
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      hMap = null;
      vMap = null;
    };
  }, [backgroundColor, cubeSpacing, cubeScale]);

  return (
    <canvas
      ref={canvasRef}
      className={`absolute inset-0 w-full h-full pointer-events-auto ${className}`}
      style={{ display: 'block' }}
    />
  );
};