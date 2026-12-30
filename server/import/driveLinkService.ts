import { redactSecrets } from '../config';

export const ALLOWED_DRIVE_HOSTS = new Set([
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);

export const MAX_DRIVE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const DRIVE_FETCH_TIMEOUT_MS = 10_000; // 10 seconds
export const MAX_DRIVE_REDIRECTS = 3;

const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{10,80}$/;

export class DriveLinkError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(redactSecrets(message));
    this.name = 'DriveLinkError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface DriveFetchedFile {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  contentBase64: string;
  sizeBytes: number;
}

export interface FetchDriveOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

function isAllowedDriveHost(hostname: string): boolean {
  return ALLOWED_DRIVE_HOSTS.has(hostname.toLowerCase());
}

/**
 * Extracts and validates a Google Drive file ID from supported share URLs:
 * - https://drive.google.com/file/d/<ID>/view...
 * - https://drive.google.com/open?id=<ID>
 * - https://drive.google.com/uc?id=<ID>&export=download
 */
export function parseGoogleDriveFileId(rawUrl: string): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== '443' && parsed.port !== '80') {
    return null;
  }
  if (!isAllowedDriveHost(parsed.hostname)) {
    return null;
  }

  let candidate: string | null = null;

  // Match /file/d/<ID> (including optional /u/<index> prefix)
  const filePathMatch = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)(?:\/|$)/);
  if (filePathMatch) {
    candidate = filePathMatch[1];
  }

  // Match /open?id=<ID> or /uc?id=<ID>
  if (!candidate && (/(?:^|\/)open\/?$/.test(parsed.pathname) || /(?:^|\/)uc\/?$/.test(parsed.pathname))) {
    candidate = parsed.searchParams.get('id');
  }

  // Match drive.usercontent.google.com/download?id=<ID>
  if (!candidate && parsed.hostname.toLowerCase() === 'drive.usercontent.google.com') {
    if (/(?:^|\/)download\/?$/.test(parsed.pathname)) {
      candidate = parsed.searchParams.get('id');
    }
  }

  if (!candidate || !DRIVE_FILE_ID_REGEX.test(candidate)) {
    return null;
  }

  return candidate;
}

function validateRedirectTarget(location: string, baseUrl: string): string {
  let resolved: URL;
  try {
    resolved = new URL(location, baseUrl);
  } catch {
    throw new DriveLinkError(403, 'DISALLOWED_REDIRECT_HOST', 'Google Drive returned an invalid redirect URL.');
  }

  if (resolved.protocol !== 'https:') {
    throw new DriveLinkError(
      403,
      'DISALLOWED_REDIRECT_PROTOCOL',
      'Blocked non-HTTPS redirect from Google Drive link.'
    );
  }
  if (resolved.username || resolved.password) {
    throw new DriveLinkError(
      403,
      'DISALLOWED_REDIRECT_HOST',
      'Blocked redirect URL containing embedded credentials.'
    );
  }
  if (resolved.port && resolved.port !== '443') {
    throw new DriveLinkError(
      403,
      'DISALLOWED_REDIRECT_HOST',
      'Blocked redirect to a non-standard port.'
    );
  }
  if (!isAllowedDriveHost(resolved.hostname)) {
    throw new DriveLinkError(
      403,
      'DISALLOWED_REDIRECT_HOST',
      `Blocked redirect to disallowed host: ${resolved.hostname}`
    );
  }

  return resolved.toString();
}

function sanitizeFilename(raw: string, fallback: string): string {
  const base = raw
    .replace(/[\r\n\0]/g, '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/[<>:"|?*]/g, '_')
    .trim();
  if (!base || base === '.' || base === '..') {
    return fallback;
  }
  return base.slice(0, 180);
}

function extensionForMime(mimeType: string): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  switch (normalized) {
    case 'application/pdf':
      return '.pdf';
    case 'application/zip':
    case 'application/x-zip-compressed':
      return '.zip';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return '.docx';
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'text/plain':
      return '.txt';
    case 'text/markdown':
      return '.md';
    case 'text/x-c++src':
      return '.cpp';
    case 'text/x-csrc':
      return '.c';
    case 'text/x-python':
      return '.py';
    default:
      return '';
  }
}

function extractFilenameFromHeaders(
  contentDisposition: string | null,
  fileId: string,
  mimeType: string
): string {
  const fallback = `drive-${fileId.slice(0, 12)}${extensionForMime(mimeType)}`;
  if (!contentDisposition) {
    return fallback;
  }

  const utf8Match = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8Match[1].trim()), fallback);
    } catch {
      return sanitizeFilename(utf8Match[1].trim(), fallback);
    }
  }

  const quotedMatch = contentDisposition.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch) {
    return sanitizeFilename(quotedMatch[1], fallback);
  }

  const bareMatch = contentDisposition.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (bareMatch) {
    return sanitizeFilename(bareMatch[1].trim(), fallback);
  }

  return fallback;
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new DriveLinkError(
        413,
        'FILE_TOO_LARGE',
        `Google Drive file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new DriveLinkError(
            413,
            'FILE_TOO_LARGE',
            `Google Drive file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
          );
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore release error after cancel
      }
    }

    return Buffer.concat(chunks, totalBytes);
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new DriveLinkError(
      413,
      'FILE_TOO_LARGE',
      `Google Drive file exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
    );
  }
  return Buffer.from(arrayBuffer);
}

function isLikelyHtmlSignIn(htmlText: string): boolean {
  return /accounts\.google\.com|ServiceLogin|Request access|You need access|Sign in to continue/i.test(
    htmlText
  );
}

function looksLikeHtmlDocument(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  return sample.startsWith('<!doctype html') || sample.startsWith('<html');
}

function throwHtmlDriveError(htmlSample: string): never {
  if (isLikelyHtmlSignIn(htmlSample)) {
    throw new DriveLinkError(
      403,
      'DRIVE_ACCESS_DENIED',
      'This Google Drive file is private or requires sign-in. Change sharing to "Anyone with the link" or download the file locally and import it.'
    );
  }
  throw new DriveLinkError(
    422,
    'DRIVE_HTML_RESPONSE',
    'Google Drive returned an HTML page instead of the file. Ensure the file is shared as "Anyone with the link" (not a Google Doc/folder) or download it locally and import it.'
  );
}

/**
 * Fetches a publicly shared Google Drive file with strict SSRF controls:
 * - Only allows drive.google.com / drive.usercontent.google.com / docs.google.com
 * - Manual redirect validation (max 3 hops)
 * - 10 MB max body size and 10s timeout
 * - Rejects HTML sign-in / interstitial pages cleanly
 */
export async function fetchPublicDriveFile(
  rawUrl: string,
  options?: FetchDriveOptions
): Promise<DriveFetchedFile> {
  const fileId = parseGoogleDriveFileId(rawUrl);
  if (!fileId) {
    throw new DriveLinkError(
      400,
      'INVALID_DRIVE_URL',
      'Unsupported Google Drive URL. Use a share link like https://drive.google.com/file/d/<ID>/view, open?id=<ID>, or uc?id=<ID>.'
    );
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DRIVE_FETCH_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? MAX_DRIVE_FILE_BYTES;
  const maxRedirects = options?.maxRedirects ?? MAX_DRIVE_REDIRECTS;

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  timeoutHandle.unref?.();

  let currentUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;

  try {
    let response: Response | null = null;

    for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: '*/*',
        },
      });

      const isRedirect =
        response.status >= 300 && response.status < 400 && response.status !== 304;
      if (!isRedirect) {
        break;
      }

      await response.body?.cancel().catch(() => {});

      if (redirectCount >= maxRedirects) {
        throw new DriveLinkError(
          502,
          'TOO_MANY_REDIRECTS',
          'Google Drive link redirected too many times. Download the file locally and import it instead.'
        );
      }

      const location = response.headers.get('location');
      if (!location) {
        throw new DriveLinkError(
          502,
          'INVALID_REDIRECT',
          'Google Drive returned a redirect without a Location header.'
        );
      }

      currentUrl = validateRedirectTarget(location, currentUrl);
      response = null;
    }

    if (!response) {
      throw new DriveLinkError(
        502,
        'TOO_MANY_REDIRECTS',
        'Google Drive link exceeded the maximum number of redirects.'
      );
    }

    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {});
      throw new DriveLinkError(
        403,
        'DRIVE_ACCESS_DENIED',
        'This Google Drive file is private or requires sign-in. Change sharing to "Anyone with the link" or download the file locally and import it.'
      );
    }

    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      throw new DriveLinkError(
        404,
        'DRIVE_FILE_NOT_FOUND',
        'Google Drive file not found. Verify the link and make sure the file still exists.'
      );
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new DriveLinkError(
        502,
        'DRIVE_UPSTREAM_ERROR',
        `Google Drive returned HTTP ${response.status}. Try downloading the file locally and importing it.`
      );
    }

    const rawMime = (response.headers.get('content-type') ?? 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();

    if (rawMime === 'text/html' || rawMime === 'application/xhtml+xml') {
      const htmlBuf = await readBodyWithLimit(response, Math.min(maxBytes, 256 * 1024));
      throwHtmlDriveError(htmlBuf.toString('utf8'));
    }

    const buffer = await readBodyWithLimit(response, maxBytes);

    if (
      (rawMime === 'application/octet-stream' || !rawMime) &&
      looksLikeHtmlDocument(buffer)
    ) {
      throwHtmlDriveError(buffer.subarray(0, 64 * 1024).toString('utf8'));
    }

    const filename = extractFilenameFromHeaders(
      response.headers.get('content-disposition'),
      fileId,
      rawMime
    );

    return {
      filename,
      mimeType: rawMime || 'application/octet-stream',
      buffer,
      contentBase64: buffer.toString('base64'),
      sizeBytes: buffer.byteLength,
    };
  } catch (err) {
    if (err instanceof DriveLinkError) {
      throw err;
    }
    if (
      err instanceof Error &&
      (err.name === 'AbortError' || err.name === 'TimeoutError')
    ) {
      throw new DriveLinkError(
        504,
        'DRIVE_TIMEOUT',
        'Timed out while fetching the Google Drive link. Download the file locally and import it instead.'
      );
    }
    throw new DriveLinkError(
      502,
      'DRIVE_FETCH_FAILED',
      err instanceof Error ? err.message : 'Failed to fetch Google Drive file.'
    );
  } finally {
    clearTimeout(timeoutHandle);
  }
}
