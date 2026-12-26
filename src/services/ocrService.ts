import type { LoggerMessage, Worker } from 'tesseract.js';

export interface OcrProgress {
  stage: string;
  percent?: number;
}

export interface OcrOptions {
  onProgress?: (progress: OcrProgress) => void;
  signal?: AbortSignal;
}

export interface OcrResult {
  text: string;
  confidence: number;
  invertedDarkMode: boolean;
}

let cachedWorker: Worker | null = null;
let initPromise: Promise<Worker> | null = null;
let activeProgressCallback: ((progress: OcrProgress) => void) | null = null;

function createAbortError(): Error {
  const err = new Error('OCR operation was cancelled.');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function clampByte(value: number): number {
  if (value < 0) return 0;
  if (value > 255) return 255;
  return Math.round(value);
}

async function loadDrawableImage(
  input: Blob | File | HTMLCanvasElement
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof HTMLCanvasElement !== 'undefined' && input instanceof HTMLCanvasElement) {
    return {
      source: input,
      width: input.width,
      height: input.height,
      cleanup: () => {},
    };
  }

  if (typeof createImageBitmap === 'function' && input instanceof Blob) {
    const bitmap = await createImageBitmap(input);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && input instanceof Blob) {
    const objectUrl = URL.createObjectURL(input);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image for OCR.'));
        el.src = objectUrl;
      });
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      };
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      throw err;
    }
  }

  throw new Error('Image preprocessing requires a browser canvas environment.');
}

/**
 * Preprocesses a screenshot on an offscreen canvas for better Tesseract accuracy:
 * - Upscales small screenshots and caps extreme dimensions
 * - Converts to grayscale with contrast boost
 * - Automatically inverts dark-mode screenshots when average luminance < 110
 */
export async function preprocessImageForOcr(
  input: Blob | File | HTMLCanvasElement
): Promise<{ canvas: HTMLCanvasElement; invertedDarkMode: boolean }> {
  const loaded = await loadDrawableImage(input);
  try {
    const maxDim = 2400;
    const minWidth = 900;
    let scale = 1;
    if (loaded.width > 0 && loaded.width < minWidth) {
      scale = Math.min(2, minWidth / loaded.width);
    }
    const longest = Math.max(loaded.width * scale, loaded.height * scale);
    if (longest > maxDim && longest > 0) {
      scale *= maxDim / longest;
    }

    const targetW = Math.max(1, Math.round(loaded.width * scale));
    const targetH = Math.max(1, Math.round(loaded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context for OCR preprocessing.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(loaded.source, 0, 0, targetW, targetH);

    const imageData = ctx.getImageData(0, 0, targetW, targetH);
    const data = imageData.data;
    const pixelCount = targetW * targetH;

    let luminanceSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      luminanceSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const avgLuminance = pixelCount > 0 ? luminanceSum / pixelCount : 255;
    const invertedDarkMode = avgLuminance < 110;
    const contrast = 1.45;

    for (let i = 0; i < data.length; i += 4) {
      let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (invertedDarkMode) {
        lum = 255 - lum;
      }
      const boosted = clampByte((lum - 128) * contrast + 128);
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
      data[i + 3] = 255;
    }

    ctx.putImageData(imageData, 0, 0);
    return { canvas, invertedDarkMode };
  } finally {
    loaded.cleanup();
  }
}

async function getOcrWorker(): Promise<Worker> {
  if (cachedWorker) return cachedWorker;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const tesseract = await import('tesseract.js');
    const createWorker =
      tesseract.createWorker ??
      (tesseract as unknown as { default?: { createWorker?: typeof tesseract.createWorker } })
        .default?.createWorker;

    if (typeof createWorker !== 'function') {
      throw new Error('Failed to load tesseract.js createWorker API.');
    }

    const worker = await createWorker('eng', 1, {
      logger: (msg: LoggerMessage) => {
        if (!activeProgressCallback) return;
        const pct =
          typeof msg.progress === 'number'
            ? Math.round(Math.max(0, Math.min(1, msg.progress)) * 100)
            : undefined;
        activeProgressCallback({
          stage: msg.status || 'Recognizing text...',
          percent: pct,
        });
      },
    });

    await worker.setParameters({
      preserve_interword_spaces: '1',
    });

    cachedWorker = worker;
    return worker;
  })().finally(() => {
    initPromise = null;
  });

  return initPromise;
}

/**
 * Runs lazy client-side OCR via Tesseract.js on an image or rendered PDF page canvas.
 */
export async function runOcrOnImage(
  input: Blob | File | HTMLCanvasElement,
  options?: OcrOptions
): Promise<OcrResult> {
  const signal = options?.signal;
  throwIfAborted(signal);

  options?.onProgress?.({ stage: 'Preparing image for OCR...', percent: 5 });

  let imageForOcr: Blob | File | HTMLCanvasElement = input;
  let invertedDarkMode = false;

  if (typeof document !== 'undefined') {
    try {
      const processed = await preprocessImageForOcr(input);
      imageForOcr = processed.canvas;
      invertedDarkMode = processed.invertedDarkMode;
    } catch {
      // Fallback to raw image input if preprocessing fails
    }
  }

  throwIfAborted(signal);
  options?.onProgress?.({ stage: 'Loading OCR engine...', percent: 15 });

  activeProgressCallback = options?.onProgress ?? null;
  let onAbort: (() => void) | null = null;

  try {
    const worker = await getOcrWorker();
    throwIfAborted(signal);

    const recognizePromise = worker.recognize(imageForOcr);

    const result = await new Promise<Awaited<typeof recognizePromise>>((resolve, reject) => {
      if (signal) {
        onAbort = () => reject(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
      }
      recognizePromise.then(resolve, reject);
    });

    return {
      text: result.data.text || '',
      confidence: typeof result.data.confidence === 'number' ? result.data.confidence : 0,
      invertedDarkMode,
    };
  } finally {
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
    activeProgressCallback = null;
  }
}

/**
 * Terminates the cached Tesseract worker to free WASM memory.
 */
export async function terminateOcrWorker(): Promise<void> {
  const worker = cachedWorker;
  cachedWorker = null;
  initPromise = null;
  activeProgressCallback = null;
  if (worker) {
    await worker.terminate().catch(() => {});
  }
}
