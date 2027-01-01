// =============================================================================
// Zero-Backend Shareable Permalink Codec (#s=z:<b64url> | #s=r:<b64url>)
// Pure Web/Node 24 standard APIs — no external dependencies, strict CSP safe.
// =============================================================================

import { SUPPORTED_LANGUAGES, getLanguageDefinition } from './languages';
import type { SupportedLanguageId } from './types';

export const SHARE_HASH_PREFIX = '#s=';
export const SHARE_SCHEMA_VERSION = 1 as const;
export const MAX_SHARE_DECODED_BYTES = 64 * 1024; // 64 KiB hard cap on decoded JSON payload
export const MAX_SHARE_ENCODED_CHARS = 128 * 1024; // Guard against pathological URL hashes
export const MAX_SHARE_FILENAME_LENGTH = 128;
export const MAX_SHARE_STDIN_BYTES = 16 * 1024;

export type ShareEncodingKind = 'deflate-raw' | 'raw';

export interface ShareSnapshotPayload {
  v: 1;
  name: string;
  language: SupportedLanguageId;
  code: string;
  stdin?: string;
}

export interface ShareEncodeOptions {
  /**
   * Controls compression strategy:
   * - `'auto'` (default): use `deflate-raw` when available and smaller than raw, else `raw`.
   * - `'deflate-raw'`: force `deflate-raw` (falls back to `raw` only if CompressionStream unavailable).
   * - `'raw'`: always emit uncompressed UTF-8 base64url (`r:...`).
   */
  compression?: 'auto' | 'deflate-raw' | 'raw';
}

export interface ShareEncodeResult {
  token: string;
  hash: string;
  encoding: ShareEncodingKind;
  rawBytes: number;
  encodedBytes: number;
  payload: ShareSnapshotPayload;
}

export interface ShareUrlResult extends ShareEncodeResult {
  url: string;
  urlLength: number;
}

export type ShareCodecErrorCode =
  | 'invalid_format'
  | 'invalid_encoding'
  | 'unsupported_version'
  | 'invalid_language'
  | 'invalid_payload'
  | 'payload_too_large'
  | 'decompression_unsupported'
  | 'decompression_failed';

export type ShareDecodeResult =
  | {
      ok: true;
      payload: ShareSnapshotPayload;
      encoding: ShareEncodingKind;
      rawBytes: number;
    }
  | {
      ok: false;
      code: ShareCodecErrorCode;
      error: string;
    };

const VALID_LANGUAGE_SET = new Set<string>(SUPPORTED_LANGUAGES.map((l) => l.id));
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export function isValidSupportedLanguageId(value: unknown): value is SupportedLanguageId {
  return typeof value === 'string' && VALID_LANGUAGE_SET.has(value);
}

/**
 * Sanitizes a shared filename into a safe single-segment workspace file name.
 * Strips directory traversal, path separators, control chars, and invalid FS chars.
 */
export function sanitizeShareFileName(
  rawName: unknown,
  language: SupportedLanguageId
): string {
  const fallback = getLanguageDefinition(language).defaultFileName;
  if (typeof rawName !== 'string') return fallback;

  // Keep only the final path segment if a caller passed a relative path
  const normalized = rawName.replace(/\\/g, '/');
  const segments = normalized.split('/').filter((s) => s.length > 0 && s !== '.' && s !== '..');
  const leaf = segments[segments.length - 1] ?? '';

  const cleaned = leaf
    .replace(/[\x00-\x1f\x7f:*?"<>|]/g, '')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }

  if (cleaned.length <= MAX_SHARE_FILENAME_LENGTH) {
    return cleaned;
  }

  const dotIdx = cleaned.lastIndexOf('.');
  if (dotIdx > 0 && cleaned.length - dotIdx <= 16) {
    const ext = cleaned.slice(dotIdx);
    const stem = cleaned.slice(0, MAX_SHARE_FILENAME_LENGTH - ext.length);
    return `${stem}${ext}`;
  }
  return cleaned.slice(0, MAX_SHARE_FILENAME_LENGTH);
}

export function supportsDeflateRaw(): boolean {
  return (
    typeof CompressionStream === 'function' &&
    typeof DecompressionStream === 'function'
  );
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !BASE64URL_RE.test(input)) {
    return null;
  }
  const padLen = (4 - (input.length % 4)) % 4;
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(data)).then(() => writer.close());
  const reader = cs.readable.getReader();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function decompressDeflateRawBounded(
  compressed: Uint8Array,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; code: 'payload_too_large' | 'decompression_failed'; error: string }> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(new Uint8Array(compressed))
    .then(() => writer.close())
    .catch(() => {
      // Errors surface on the readable side or are handled below
    });

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          code: 'payload_too_large',
          error: `Shared snippet exceeds maximum decoded size of ${Math.round(maxBytes / 1024)} KB.`,
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      code: 'decompression_failed',
      error: 'Shared link is corrupted or could not be decompressed.',
    };
  } finally {
    reader.releaseLock();
  }

  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

function validateAndNormalizePayload(raw: unknown): ShareDecodeResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      code: 'invalid_payload',
      error: 'Shared snippet payload must be a JSON object.',
    };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.v !== SHARE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'unsupported_version',
      error: `Unsupported share link version (${String(obj.v)}).`,
    };
  }

  if (!isValidSupportedLanguageId(obj.language)) {
    return {
      ok: false,
      code: 'invalid_language',
      error: `Unsupported or invalid language in shared link: "${String(obj.language ?? '')}".`,
    };
  }

  if (typeof obj.code !== 'string') {
    return {
      ok: false,
      code: 'invalid_payload',
      error: 'Shared snippet is missing valid source code.',
    };
  }

  if (obj.stdin !== undefined && typeof obj.stdin !== 'string') {
    return {
      ok: false,
      code: 'invalid_payload',
      error: 'Shared snippet stdin must be a string.',
    };
  }

  const stdinStr =
    typeof obj.stdin === 'string' && obj.stdin.length > 0 ? obj.stdin : undefined;
  if (stdinStr !== undefined && textEncoder.encode(stdinStr).byteLength > MAX_SHARE_STDIN_BYTES) {
    return {
      ok: false,
      code: 'payload_too_large',
      error: `Shared snippet stdin exceeds ${Math.round(MAX_SHARE_STDIN_BYTES / 1024)} KB limit.`,
    };
  }

  const safeName = sanitizeShareFileName(obj.name, obj.language);
  const payload: ShareSnapshotPayload = {
    v: SHARE_SCHEMA_VERSION,
    name: safeName,
    language: obj.language,
    code: obj.code,
    ...(stdinStr !== undefined ? { stdin: stdinStr } : {}),
  };

  return {
    ok: true,
    payload,
    encoding: 'raw',
    rawBytes: 0,
  };
}

/**
 * Encodes a single-file runnable snapshot into a compact URL-safe token (`z:...` or `r:...`).
 * Throws if validation fails or payload exceeds `MAX_SHARE_DECODED_BYTES` (64 KB).
 */
export async function encodeShareSnapshot(
  input: Omit<ShareSnapshotPayload, 'v'> & { v?: 1 },
  options: ShareEncodeOptions = {}
): Promise<ShareEncodeResult> {
  if (!isValidSupportedLanguageId(input.language)) {
    throw new Error(`Unsupported language for sharing: "${String(input.language)}"`);
  }
  if (typeof input.code !== 'string') {
    throw new Error('Code must be a string.');
  }
  if (input.stdin !== undefined && typeof input.stdin !== 'string') {
    throw new Error('stdin must be a string.');
  }

  const stdinValue = input.stdin && input.stdin.length > 0 ? input.stdin : undefined;
  if (stdinValue && textEncoder.encode(stdinValue).byteLength > MAX_SHARE_STDIN_BYTES) {
    throw new Error(
      `Standard input exceeds maximum share size (${Math.round(MAX_SHARE_STDIN_BYTES / 1024)} KB).`
    );
  }

  const payload: ShareSnapshotPayload = {
    v: SHARE_SCHEMA_VERSION,
    name: sanitizeShareFileName(input.name, input.language),
    language: input.language,
    code: input.code,
    ...(stdinValue !== undefined ? { stdin: stdinValue } : {}),
  };

  const jsonBytes = textEncoder.encode(JSON.stringify(payload));
  if (jsonBytes.byteLength > MAX_SHARE_DECODED_BYTES) {
    throw new Error(
      `Snippet is too large to encode in a shareable URL (${(jsonBytes.byteLength / 1024).toFixed(1)} KB > ${Math.round(MAX_SHARE_DECODED_BYTES / 1024)} KB limit).`
    );
  }

  const mode = options.compression ?? 'auto';
  let encoding: ShareEncodingKind = 'raw';
  let encodedPayloadBytes: Uint8Array = jsonBytes;

  if (mode !== 'raw' && supportsDeflateRaw()) {
    try {
      const deflated = await compressDeflateRaw(jsonBytes);
      if (mode === 'deflate-raw' || deflated.byteLength < jsonBytes.byteLength) {
        encoding = 'deflate-raw';
        encodedPayloadBytes = deflated;
      }
    } catch {
      // Gracefully fall back to uncompressed UTF-8 base64url
      encoding = 'raw';
      encodedPayloadBytes = jsonBytes;
    }
  }

  const prefix = encoding === 'deflate-raw' ? 'z:' : 'r:';
  const token = `${prefix}${bytesToBase64Url(encodedPayloadBytes)}`;
  const hash = `${SHARE_HASH_PREFIX}${token}`;

  return {
    token,
    hash,
    encoding,
    rawBytes: jsonBytes.byteLength,
    encodedBytes: encodedPayloadBytes.byteLength,
    payload,
  };
}

/**
 * Decodes a share token (`z:<b64url>` or `r:<b64url>`).
 * Never throws; returns a discriminated union with specific error codes.
 */
export async function decodeShareToken(rawToken: string): Promise<ShareDecodeResult> {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    return {
      ok: false,
      code: 'invalid_format',
      error: 'Share link is empty.',
    };
  }

  const trimmed = rawToken.trim();
  if (trimmed.length > MAX_SHARE_ENCODED_CHARS) {
    return {
      ok: false,
      code: 'payload_too_large',
      error: 'Shared URL payload exceeds maximum allowed length.',
    };
  }

  const sepIdx = trimmed.indexOf(':');
  if (sepIdx !== 1) {
    return {
      ok: false,
      code: 'invalid_format',
      error: 'Malformed share link prefix. Expected z: or r:.',
    };
  }

  const kind = trimmed[0];
  const body = trimmed.slice(2);
  if (kind !== 'z' && kind !== 'r') {
    return {
      ok: false,
      code: 'invalid_encoding',
      error: `Unknown share link encoding "${kind}".`,
    };
  }

  const rawBytes = base64UrlToBytes(body);
  if (!rawBytes || rawBytes.byteLength === 0) {
    return {
      ok: false,
      code: 'invalid_format',
      error: 'Shared link contains invalid base64url data.',
    };
  }

  let jsonBytes: Uint8Array;
  const encoding: ShareEncodingKind = kind === 'z' ? 'deflate-raw' : 'raw';

  if (kind === 'r') {
    if (rawBytes.byteLength > MAX_SHARE_DECODED_BYTES) {
      return {
        ok: false,
        code: 'payload_too_large',
        error: `Shared snippet exceeds maximum decoded size of ${Math.round(MAX_SHARE_DECODED_BYTES / 1024)} KB.`,
      };
    }
    jsonBytes = rawBytes;
  } else {
    if (!supportsDeflateRaw()) {
      return {
        ok: false,
        code: 'decompression_unsupported',
        error: 'This browser does not support deflate-raw decompression for compressed share links.',
      };
    }
    const decompressed = await decompressDeflateRawBounded(rawBytes, MAX_SHARE_DECODED_BYTES);
    if (!decompressed.ok) {
      return {
        ok: false,
        code: decompressed.code,
        error: decompressed.error,
      };
    }
    jsonBytes = decompressed.bytes;
  }

  let jsonText: string;
  try {
    jsonText = textDecoder.decode(jsonBytes);
  } catch {
    return {
      ok: false,
      code: 'invalid_payload',
      error: 'Shared snippet is not valid UTF-8 text.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      code: 'invalid_payload',
      error: 'Shared snippet JSON could not be parsed.',
    };
  }

  const validated = validateAndNormalizePayload(parsed);
  if (!validated.ok) {
    return validated;
  }

  return {
    ok: true,
    payload: validated.payload,
    encoding,
    rawBytes: jsonBytes.byteLength,
  };
}

export function hasShareHash(hash: string): boolean {
  return typeof hash === 'string' && hash.startsWith(SHARE_HASH_PREFIX);
}

/**
 * Parses a URL hash (e.g. `window.location.hash`).
 * Returns `null` if the hash is not a share permalink (`#s=...`).
 */
export async function parseShareHash(hash: string): Promise<ShareDecodeResult | null> {
  if (!hasShareHash(hash)) {
    return null;
  }
  const token = hash.slice(SHARE_HASH_PREFIX.length);
  return decodeShareToken(token);
}

/**
 * Builds a complete shareable permalink from a base URL and snapshot payload.
 */
export async function buildShareUrl(
  baseUrl: string,
  payload: Omit<ShareSnapshotPayload, 'v'> & { v?: 1 },
  options?: ShareEncodeOptions
): Promise<ShareUrlResult> {
  const encoded = await encodeShareSnapshot(payload, options);
  const hashFreeBase = baseUrl.split('#')[0] || '/';
  const url = `${hashFreeBase}${encoded.hash}`;
  return {
    ...encoded,
    url,
    urlLength: url.length,
  };
}
