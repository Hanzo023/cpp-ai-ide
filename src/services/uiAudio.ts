export type UiAudioCue = 'run' | 'pass' | 'error' | 'panel' | 'login' | 'sync' | 'tap';

interface WindowWithWebkitAudio extends Window {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

const LOWPASS_CUTOFF_HZ = 6200;
const MAX_NOISE_SECONDS = 0.2;

let sharedCtx: AudioContext | null = null;
let masterLowpass: BiquadFilterNode | null = null;
let cachedNoiseBuffer: AudioBuffer | null = null;
let userGestureSeen = false;
let gestureListenersInstalled = false;

function markUserGesture(): void {
  userGestureSeen = true;
  if (sharedCtx && sharedCtx.state === 'suspended') {
    try {
      void sharedCtx.resume().catch(() => {
        // Ignore browser autoplay rejection
      });
    } catch {
      // Ignore audio resume errors
    }
  }
}

function ensureGestureListeners(): void {
  if (gestureListenersInstalled || typeof window === 'undefined') return;
  gestureListenersInstalled = true;
  const opts: AddEventListenerOptions = { passive: true, capture: true };
  try {
    window.addEventListener('pointerdown', markUserGesture, opts);
    window.addEventListener('keydown', markUserGesture, opts);
    window.addEventListener('touchstart', markUserGesture, opts);
  } catch {
    // Ignore non-DOM environments
  }
}

// Install listeners lazily once in browser environments so first click unlocks Web Audio.
if (typeof window !== 'undefined') {
  ensureGestureListeners();
}

function getAudioContextAndBus(): { ctx: AudioContext; bus: AudioNode } | null {
  if (typeof window === 'undefined') return null;
  ensureGestureListeners();
  if (!userGestureSeen) return null;

  try {
    let ctx = sharedCtx;
    if (!ctx) {
      const win = window as WindowWithWebkitAudio;
      const AudioCtor = win.AudioContext ?? win.webkitAudioContext;
      if (!AudioCtor) return null;
      ctx = new AudioCtor();
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = LOWPASS_CUTOFF_HZ;
      filter.Q.value = 0.7;
      filter.connect(ctx.destination);
      sharedCtx = ctx;
      masterLowpass = filter;
    }

    if (ctx.state === 'closed') {
      sharedCtx = null;
      masterLowpass = null;
      return null;
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore browser autoplay rejection
      });
    }

    if (!masterLowpass) return null;
    return { ctx, bus: masterLowpass };
  } catch {
    return null;
  }
}

function scheduleTone(
  ctx: AudioContext,
  bus: AudioNode,
  opts: {
    type?: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    peakGain: number;
    attack?: number;
  }
): void {
  const startAt = ctx.currentTime + opts.startOffset;
  const endAt = startAt + opts.duration;
  const attack = Math.min(opts.attack ?? 0.005, opts.duration * 0.35);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.startFreq, startAt);
  if (opts.endFreq !== undefined && opts.endFreq !== opts.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), endAt);
  }

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(opts.peakGain, startAt + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

  osc.connect(gain);
  gain.connect(bus);
  osc.start(startAt);
  osc.stop(endAt + 0.01);
}

function scheduleFilteredNoise(
  ctx: AudioContext,
  bus: AudioNode,
  opts: {
    duration: number;
    centerFreq: number;
    q: number;
    peakGain: number;
  }
): void {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * MAX_NOISE_SECONDS));
  if (!cachedNoiseBuffer || cachedNoiseBuffer.sampleRate !== ctx.sampleRate) {
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    cachedNoiseBuffer = buffer;
  }

  const startAt = ctx.currentTime;
  const endAt = startAt + opts.duration;

  const source = ctx.createBufferSource();
  source.buffer = cachedNoiseBuffer;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.setValueAtTime(opts.centerFreq, startAt);
  bandpass.frequency.exponentialRampToValueAtTime(opts.centerFreq * 0.72, endAt);
  bandpass.Q.value = opts.q;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(opts.peakGain, startAt + opts.duration * 0.25);
  gain.gain.exponentialRampToValueAtTime(0.0001, endAt);

  source.connect(bandpass);
  bandpass.connect(gain);
  gain.connect(bus);
  source.start(startAt);
  source.stop(endAt + 0.01);
}

export function playUiSound(cue: UiAudioCue, enabled: boolean): void {
  if (!enabled) return;
  try {
    // Allow explicit button clicks that invoke playUiSound before window capture fires
    // only when an active user event is in flight (never auto-play on mount/SSR).
    if (typeof window === 'undefined') return;
    const ready = getAudioContextAndBus();
    if (!ready) return;
    const { ctx, bus } = ready;

    switch (cue) {
      case 'tap':
        // Ultra-quiet 20ms soft ping
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 680,
          endFreq: 560,
          startOffset: 0,
          duration: 0.02,
          peakGain: 0.032,
          attack: 0.003,
        });
        break;
      case 'run':
        // Crisp 35ms low mechanical tap
        scheduleTone(ctx, bus, {
          type: 'triangle',
          startFreq: 215,
          endFreq: 120,
          startOffset: 0,
          duration: 0.035,
          peakGain: 0.055,
          attack: 0.002,
        });
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 420,
          endFreq: 260,
          startOffset: 0,
          duration: 0.024,
          peakGain: 0.022,
          attack: 0.002,
        });
        break;
      case 'pass':
        // Warm ascending two-note harmonic chime (170ms)
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 523.25,
          startOffset: 0,
          duration: 0.095,
          peakGain: 0.05,
          attack: 0.006,
        });
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 659.25,
          startOffset: 0.06,
          duration: 0.11,
          peakGain: 0.06,
          attack: 0.006,
        });
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 1318.5,
          startOffset: 0.06,
          duration: 0.09,
          peakGain: 0.014,
          attack: 0.006,
        });
        break;
      case 'error':
        // Muted staccato descending pulse (240ms, low volume)
        scheduleTone(ctx, bus, {
          type: 'triangle',
          startFreq: 277.18,
          endFreq: 246.94,
          startOffset: 0,
          duration: 0.085,
          peakGain: 0.04,
          attack: 0.004,
        });
        scheduleTone(ctx, bus, {
          type: 'triangle',
          startFreq: 220,
          endFreq: 185,
          startOffset: 0.115,
          duration: 0.125,
          peakGain: 0.036,
          attack: 0.004,
        });
        break;
      case 'panel':
        // Subtle airy filtered noise swish (95ms)
        scheduleFilteredNoise(ctx, bus, {
          duration: 0.095,
          centerFreq: 1450,
          q: 1.25,
          peakGain: 0.028,
        });
        break;
      case 'login':
        // Clean ascending harmonic chime (190ms)
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 587.33,
          startOffset: 0,
          duration: 0.1,
          peakGain: 0.048,
          attack: 0.007,
        });
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 880,
          startOffset: 0.07,
          duration: 0.12,
          peakGain: 0.055,
          attack: 0.007,
        });
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 1760,
          startOffset: 0.07,
          duration: 0.095,
          peakGain: 0.012,
          attack: 0.007,
        });
        break;
      case 'sync':
        // Tiny soft click (30ms)
        scheduleTone(ctx, bus, {
          type: 'sine',
          startFreq: 900,
          endFreq: 580,
          startOffset: 0,
          duration: 0.03,
          peakGain: 0.03,
          attack: 0.002,
        });
        break;
    }
  } catch {
    // Gracefully ignore audio errors in restricted/headless environments
  }
}
