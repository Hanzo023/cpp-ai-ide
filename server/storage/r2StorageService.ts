import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { AnnouncementPayload } from '../../shared/announcements';
import { ANNOUNCEMENT_MAX_ACTIVE, isAnnouncementExpired, isValidAnnouncementPayload } from '../../shared/announcements';
import { isValidMaintenanceState, type MaintenanceState } from '../../shared/maintenance';
import type { SupportedLanguageId } from '../../shared/types';

// =============================================================================
// Backblaze B2 (Primary, No Card Required) & Cloudflare R2 S3-Compatible Storage
// =============================================================================
// Zero external npm dependencies: uses Node built-in `node:crypto`, `node:zlib`,
// and global `fetch` with AWS Signature Version 4 (`AWS4-HMAC-SHA256`).
//
// Security invariants:
// - Storage credentials live strictly server-side (never exposed to browser bundles).
// - Backblaze B2 endpoints are strictly allowlisted to `https://s3.<region>.backblazeb2.com`.
// - Every user backup key is forcibly scoped under `users/<verifiedUid>/backups/`.
// - Secret filenames (.env, *.pem, *.key, *.p12, *.pfx) and traversal paths are
//   rejected before compression/upload.
// - Per-user quota & single-object size caps protect the 10 GB free tier.

export type StorageProviderId = 'backblaze-b2' | 'cloudflare-r2';

export const R2_FREE_TIER_CAPACITY_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB (Free tier)
export const R2_FREE_TIER_SAFE_CAP_BYTES = Math.floor(9.5 * 1024 * 1024 * 1024); // 9.5 GiB hard safety stop to prevent paid overage
export const R2_DEFAULT_USER_QUOTA_BYTES = 512 * 1024 * 1024; // 512 MiB default per-user quota
export const R2_MAX_USER_QUOTA_BYTES = R2_FREE_TIER_SAFE_CAP_BYTES;
export const R2_MAX_BACKUP_FILES = 200;
export const R2_MAX_BACKUP_RAW_BYTES = 20 * 1024 * 1024; // 20 MiB uncompressed workspace JSON
export const R2_MAX_BACKUP_COMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MiB gzipped object ceiling
export const R2_MAX_BACKUPS_PER_USER = 100;
export const R2_REQUEST_TIMEOUT_MS = 15_000;
export const R2_SYSTEM_ANNOUNCEMENTS_KEY = 'system/announcements.json';
export const R2_SYSTEM_MAINTENANCE_KEY = 'system/maintenance.json';

const ACCOUNT_ID_RE = /^[a-f0-9]{16,64}$/i;
const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const B2_ENDPOINT_HOST_RE = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i;
const REGION_RE = /^[a-z0-9-]{2,32}$/i;
const UID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const BACKUP_ID_RE = /^[A-Za-z0-9_-]{8,96}$/;
const SENSITIVE_FILE_RE = /(?:^|\/)(?:\.env(?:\.[^/]+)?|[^/]+\.(?:pem|key|p12|pfx))$/i;

export interface R2StorageConfig {
  provider?: StorageProviderId;
  endpointOrigin?: string;
  region?: string;
  useVirtualHostedStyle?: boolean;
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  userQuotaBytes: number;
  totalCapacityBytes: number;
  freeTierSafeCapBytes: number;
}

export interface R2BackupFileItem {
  id: string;
  name: string;
  path: string;
  content: string;
  language: SupportedLanguageId | string;
  updatedAt?: number;
}

export interface R2BackupSummary {
  id: string;
  label: string;
  createdAt: number;
  fileCount: number;
  rawBytes: number;
  compressedBytes: number;
}

export interface R2BackupPayload extends R2BackupSummary {
  version: 1;
  files: R2BackupFileItem[];
}

export interface R2StorageStatus {
  configured: boolean;
  provider: StorageProviderId;
  freeTierProtected: boolean;
  totalCapacityBytes: number;
  freeTierSafeCapBytes: number;
  userQuotaBytes: number;
  usedBytes: number;
  remainingBytes: number;
  backupCount: number;
  maxBackupsPerUser: number;
  maxBackupCompressedBytes: number;
}

export interface R2SharedPoolUsage {
  configured: boolean;
  provider: StorageProviderId;
  usedBytes: number;
  totalCapacityBytes: number;
  freeTierSafeCapBytes: number;
  remainingBytes: number;
  remainingBeforeCapBytes: number;
  freeTierProtected: boolean;
  checkedAt: number;
}

export interface R2ListObjectItem {
  key: string;
  size: number;
  lastModified: string;
}

export interface R2ClientOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  endpointOriginOverride?: string;
}

export class R2StorageError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 500,
    public readonly code: string = 'R2_STORAGE_ERROR'
  ) {
    super(message);
    this.name = 'R2StorageError';
  }
}

function resolveQuotaBytes(rawQuotaEnv: string | undefined): number {
  const rawQuotaMb = Number.parseInt((rawQuotaEnv ?? '').trim(), 10);
  return Number.isFinite(rawQuotaMb) && rawQuotaMb >= 16
    ? Math.min(R2_MAX_USER_QUOTA_BYTES, rawQuotaMb * 1024 * 1024)
    : R2_DEFAULT_USER_QUOTA_BYTES;
}

function getProviderLabel(config: R2StorageConfig | null | undefined): string {
  if (!config) return 'Cloud backup';
  return config.provider === 'cloudflare-r2' ? 'Cloudflare R2' : 'Backblaze B2';
}

function normalizeB2Endpoint(rawEndpoint: string): { origin: string; region: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint.trim());
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search ||
    parsed.hash
  ) {
    return null;
  }
  const match = B2_ENDPOINT_HOST_RE.exec(parsed.hostname);
  if (!match) {
    return null;
  }
  return {
    origin: `https://${parsed.hostname.toLowerCase()}`,
    region: match[1].toLowerCase(),
  };
}

export function loadR2StorageConfig(env: NodeJS.ProcessEnv = process.env): R2StorageConfig | null {
  // Prefer Backblaze B2 (10 GB free tier, no credit card required for private buckets)
  const b2EndpointRaw = (env.B2_ENDPOINT ?? '').trim();
  const b2AccessKeyId = (env.B2_ACCESS_KEY_ID ?? '').trim();
  const b2SecretAccessKey = (env.B2_SECRET_ACCESS_KEY ?? '').trim();
  const b2BucketName = (env.B2_BUCKET_NAME ?? '').trim().toLowerCase();

  if (b2EndpointRaw || b2AccessKeyId || b2SecretAccessKey || b2BucketName) {
    if (!b2EndpointRaw || !b2AccessKeyId || !b2SecretAccessKey || !b2BucketName) {
      return null;
    }
    const endpoint = normalizeB2Endpoint(b2EndpointRaw);
    if (!endpoint || !BUCKET_NAME_RE.test(b2BucketName)) {
      return null;
    }
    const rawRegion = (env.B2_REGION ?? '').trim().toLowerCase();
    const region = rawRegion && REGION_RE.test(rawRegion) ? rawRegion : endpoint.region;
    return {
      provider: 'backblaze-b2',
      endpointOrigin: endpoint.origin,
      region,
      useVirtualHostedStyle: true,
      accountId: '',
      accessKeyId: b2AccessKeyId,
      secretAccessKey: b2SecretAccessKey,
      bucketName: b2BucketName,
      userQuotaBytes: resolveQuotaBytes(env.B2_USER_QUOTA_MB ?? env.R2_USER_QUOTA_MB),
      totalCapacityBytes: R2_FREE_TIER_CAPACITY_BYTES,
      freeTierSafeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
    };
  }

  // Legacy fallback: Cloudflare R2
  const accountId = (env.R2_ACCOUNT_ID ?? '').trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID ?? '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY ?? '').trim();
  const bucketName = (env.R2_BUCKET_NAME ?? '').trim().toLowerCase();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }
  if (!ACCOUNT_ID_RE.test(accountId) || !BUCKET_NAME_RE.test(bucketName)) {
    return null;
  }

  return {
    provider: 'cloudflare-r2',
    endpointOrigin: `https://${accountId}.r2.cloudflarestorage.com`,
    region: 'auto',
    useVirtualHostedStyle: false,
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    userQuotaBytes: resolveQuotaBytes(env.R2_USER_QUOTA_MB),
    totalCapacityBytes: R2_FREE_TIER_CAPACITY_BYTES,
    freeTierSafeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
  };
}

function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeObjectPath(bucketName: string, key: string, virtualHosted = false): string {
  const segments = key
    .split('/')
    .filter((seg) => seg.length > 0)
    .map((seg) => rfc3986Encode(seg));
  if (virtualHosted) {
    return segments.length > 0 ? `/${segments.join('/')}` : '/';
  }
  return `/${rfc3986Encode(bucketName)}${segments.length > 0 ? `/${segments.join('/')}` : ''}`;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

export function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[-:]/g, '');
  // Example: 20261231T041500.000Z -> amzDate = 20261231T041500Z, dateStamp = 20261231
  const amzDate = `${iso.slice(0, 15)}Z`;
  const dateStamp = iso.slice(0, 8);
  return { amzDate, dateStamp };
}

export function signR2Request(params: {
  config: R2StorageConfig;
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  key?: string;
  query?: Record<string, string>;
  body?: Buffer;
  contentType?: string;
  date?: Date;
  endpointOriginOverride?: string;
}): { url: string; headers: Record<string, string> } {
  const { config, method, key = '', query = {}, body = Buffer.alloc(0), contentType } = params;
  const date = params.date ?? new Date();
  const { amzDate, dateStamp } = formatAmzDate(date);
  const baseOrigin =
    params.endpointOriginOverride ??
    config.endpointOrigin ??
    `https://${config.accountId}.r2.cloudflarestorage.com`;
  const parsedOrigin = new URL(baseOrigin);
  const useVirtualHosted = Boolean(config.useVirtualHostedStyle && !params.endpointOriginOverride);
  const host = useVirtualHosted ? `${config.bucketName}.${parsedOrigin.host}` : parsedOrigin.host;
  const originWithHost = useVirtualHosted ? `${parsedOrigin.protocol}//${host}` : parsedOrigin.origin;
  const canonicalUri = encodeObjectPath(config.bucketName, key, useVirtualHosted);
  const signingRegion = (config.region ?? 'auto').trim().toLowerCase() || 'auto';

  const queryPairs = Object.entries(query)
    .sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey)
    )
    .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`);
  const canonicalQueryString = queryPairs.join('&');

  const payloadHash = sha256Hex(body);
  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) {
    headersToSign['content-type'] = contentType;
  }

  const sortedHeaderNames = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${headersToSign[name].trim()}\n`)
    .join('');
  const signedHeaders = sortedHeaderNames.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${signingRegion}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, signingRegion);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (contentType) {
    requestHeaders['Content-Type'] = contentType;
  }

  const url = `${originWithHost}${canonicalUri}${canonicalQueryString ? `?${canonicalQueryString}` : ''}`;
  return { url, headers: requestHeaders };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function parseListObjectsV2Xml(xml: string): {
  items: R2ListObjectItem[];
  isTruncated: boolean;
  nextContinuationToken: string | null;
} {
  const items: R2ListObjectItem[] = [];
  const contentsRe = /<Contents>([\s\S]*?)<\/Contents>/g;
  for (const match of xml.matchAll(contentsRe)) {
    const block = match[1];
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
    const modifiedMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block);
    if (!keyMatch) continue;
    items.push({
      key: decodeXmlEntities(keyMatch[1].trim()),
      size: sizeMatch ? Number.parseInt(sizeMatch[1], 10) : 0,
      lastModified: modifiedMatch ? modifiedMatch[1].trim() : '',
    });
  }
  const truncatedMatch = /<IsTruncated>(true|false)<\/IsTruncated>/i.exec(xml);
  const nextTokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
  return {
    items,
    isTruncated: truncatedMatch ? truncatedMatch[1].toLowerCase() === 'true' : false,
    nextContinuationToken: nextTokenMatch ? decodeXmlEntities(nextTokenMatch[1].trim()) : null,
  };
}

export function assertValidUid(uid: string): string {
  const trimmed = uid.trim();
  if (!UID_RE.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new R2StorageError('Invalid user identifier.', 400, 'INVALID_UID');
  }
  return trimmed;
}

export function assertValidBackupId(backupId: string): string {
  const trimmed = backupId.trim();
  if (!BACKUP_ID_RE.test(trimmed)) {
    throw new R2StorageError('Invalid backup identifier.', 400, 'INVALID_BACKUP_ID');
  }
  return trimmed;
}

export function sanitizeBackupLabel(raw: unknown): string {
  const cleaned =
    typeof raw === 'string'
      ? raw.replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120)
      : '';
  return cleaned || `Workspace Backup ${new Date().toISOString().slice(0, 10)}`;
}

export function isSensitiveWorkspacePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').trim();
  return SENSITIVE_FILE_RE.test(normalized);
}

export function sanitizeBackupFiles(rawFiles: unknown): {
  files: R2BackupFileItem[];
  skippedSensitiveCount: number;
} {
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    throw new R2StorageError('Provide at least one workspace file to back up.', 400, 'EMPTY_BACKUP');
  }
  if (rawFiles.length > R2_MAX_BACKUP_FILES) {
    throw new R2StorageError(
      `Backup exceeds the maximum of ${R2_MAX_BACKUP_FILES} files.`,
      413,
      'TOO_MANY_FILES'
    );
  }

  const files: R2BackupFileItem[] = [];
  let skippedSensitiveCount = 0;

  for (const item of rawFiles) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new R2StorageError('Invalid file entry in backup payload.', 400, 'INVALID_FILE_ENTRY');
    }
    const candidate = item as Record<string, unknown>;
    const rawPath = typeof candidate.path === 'string' ? candidate.path.trim() : '';
    const rawName = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const rawContent = typeof candidate.content === 'string' ? candidate.content : null;
    const rawLanguage = typeof candidate.language === 'string' ? candidate.language.trim() : 'cpp';
    const rawId = typeof candidate.id === 'string' && candidate.id.trim() ? candidate.id.trim() : rawPath || rawName;

    const normalizedPath = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (
      !normalizedPath ||
      normalizedPath.length > 512 ||
      normalizedPath.startsWith('/') ||
      /^[A-Za-z]:/.test(normalizedPath) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(normalizedPath) ||
      /[\u0000-\u001f\u007f]/.test(normalizedPath)
    ) {
      throw new R2StorageError('Unsafe or invalid file path in backup payload.', 400, 'UNSAFE_PATH');
    }
    if (rawContent === null) {
      throw new R2StorageError('File content must be a string.', 400, 'INVALID_CONTENT');
    }

    if (isSensitiveWorkspacePath(normalizedPath) || isSensitiveWorkspacePath(rawName)) {
      skippedSensitiveCount += 1;
      continue;
    }

    const safeName = (rawName || normalizedPath.split('/').pop() || 'file.txt')
      .replace(/[\r\n\u0000-\u001f\u007f/\\]/g, '_')
      .slice(0, 255);

    files.push({
      id: rawId.slice(0, 256),
      name: safeName,
      path: normalizedPath,
      content: rawContent,
      language: rawLanguage.slice(0, 64) || 'cpp',
      updatedAt:
        typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
          ? Math.floor(candidate.updatedAt)
          : Date.now(),
    });
  }

  if (files.length === 0) {
    throw new R2StorageError(
      'No eligible non-sensitive files remain to back up.',
      400,
      'NO_ELIGIBLE_FILES'
    );
  }

  return { files, skippedSensitiveCount };
}

export function userBackupPrefix(uid: string): string {
  return `users/${assertValidUid(uid)}/backups/`;
}

export function userBackupObjectKey(uid: string, backupId: string): string {
  return `${userBackupPrefix(uid)}${assertValidBackupId(backupId)}.json.gz`;
}

export function userBackupIndexKey(uid: string): string {
  return `${userBackupPrefix(uid)}index.json`;
}

export interface R2StorageService {
  isConfigured: () => boolean;
  getConfig: () => R2StorageConfig | null;
  getUserStatus: (uid: string) => Promise<R2StorageStatus>;
  /** Cached (5 min TTL) total bucket usage vs. the 9.5 GiB free-tier safety cap; null when unconfigured. */
  getBucketUsage: () => Promise<{ usedBytes: number; capBytes: number } | null>;
  /** Privacy-safe aggregate bucket usage across the shared 10 GB free tier (zero per-user breakdown). */
  getSharedPoolUsage: (forceRefresh?: boolean) => Promise<R2SharedPoolUsage>;
  listUserBackups: (uid: string) => Promise<{ status: R2StorageStatus; backups: R2BackupSummary[] }>;
  createUserBackup: (
    uid: string,
    input: { label?: unknown; files: unknown }
  ) => Promise<{ backup: R2BackupSummary; status: R2StorageStatus; skippedSensitiveCount: number }>;
  getUserBackup: (uid: string, backupId: string) => Promise<R2BackupPayload>;
  deleteUserBackup: (uid: string, backupId: string) => Promise<{ deleted: boolean; status: R2StorageStatus }>;
  readSystemAnnouncements: () => Promise<AnnouncementPayload[] | null>;
  writeSystemAnnouncements: (items: AnnouncementPayload[]) => Promise<boolean>;
  readSystemMaintenance: () => Promise<MaintenanceState | null>;
  writeSystemMaintenance: (state: MaintenanceState) => Promise<boolean>;
}

export function createR2StorageService(
  configInput?: R2StorageConfig | null,
  options?: R2ClientOptions
): R2StorageService {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const now = options?.now ?? (() => new Date());
  const endpointOriginOverride = options?.endpointOriginOverride;

  const getActiveConfig = (): R2StorageConfig | null =>
    configInput !== undefined ? configInput : loadR2StorageConfig();

  async function readBoundedBuffer(res: Response, maxBytes: number): Promise<Buffer> {
    if (!res.body) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        throw new R2StorageError('Remote object exceeds maximum allowed size.', 413, 'OBJECT_TOO_LARGE');
      }
      return Buffer.from(ab);
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          throw new R2StorageError('Remote object exceeds maximum allowed size.', 413, 'OBJECT_TOO_LARGE');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c)));
  }

  async function r2Fetch(params: {
    config: R2StorageConfig;
    method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
    key?: string;
    query?: Record<string, string>;
    body?: Buffer;
    contentType?: string;
  }): Promise<Response> {
    const signed = signR2Request({
      ...params,
      date: now(),
      endpointOriginOverride,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), R2_REQUEST_TIMEOUT_MS);
    timer.unref?.();
    try {
      return await fetchImpl(signed.url, {
        method: params.method,
        headers: signed.headers,
        body: params.method === 'PUT' && params.body ? new Uint8Array(params.body) : undefined,
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      throw new R2StorageError(`${getProviderLabel(params.config)} storage request failed.`, 502, 'R2_TRANSPORT_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  async function listObjectsByPrefix(
    config: R2StorageConfig,
    prefix: string
  ): Promise<R2ListObjectItem[]> {
    const all: R2ListObjectItem[] = [];
    let continuationToken: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query: Record<string, string> = {
        'list-type': '2',
        prefix,
        'max-keys': '250',
      };
      if (continuationToken) {
        query['continuation-token'] = continuationToken;
      }
      const res = await r2Fetch({ config, method: 'GET', key: '', query });
      if (!res.ok) {
        throw new R2StorageError(
          `${getProviderLabel(config)} list failed (HTTP ${res.status}).`,
          502,
          'R2_LIST_FAILED'
        );
      }
      const xmlBuf = await readBoundedBuffer(res, 2 * 1024 * 1024);
      const parsed = parseListObjectsV2Xml(xmlBuf.toString('utf8'));
      all.push(...parsed.items);
      if (!parsed.isTruncated || !parsed.nextContinuationToken) {
        break;
      }
      continuationToken = parsed.nextContinuationToken;
    }
    return all;
  }

  async function getObjectBytes(
    config: R2StorageConfig,
    key: string,
    maxBytes: number
  ): Promise<Buffer | null> {
    const res = await r2Fetch({ config, method: 'GET', key });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new R2StorageError(
        `${getProviderLabel(config)} read failed (HTTP ${res.status}).`,
        502,
        'R2_READ_FAILED'
      );
    }
    return readBoundedBuffer(res, maxBytes);
  }

  async function putObjectBytes(
    config: R2StorageConfig,
    key: string,
    body: Buffer,
    contentType: string
  ): Promise<void> {
    const res = await r2Fetch({ config, method: 'PUT', key, body, contentType });
    if (!res.ok) {
      throw new R2StorageError(
        `${getProviderLabel(config)} write failed (HTTP ${res.status}).`,
        502,
        'R2_WRITE_FAILED'
      );
    }
  }

  async function deleteObjectKey(config: R2StorageConfig, key: string): Promise<void> {
    const res = await r2Fetch({ config, method: 'DELETE', key });
    if (res.status !== 204 && res.status !== 200 && res.status !== 404) {
      throw new R2StorageError(
        `${getProviderLabel(config)} delete failed (HTTP ${res.status}).`,
        502,
        'R2_DELETE_FAILED'
      );
    }
  }

  let cachedBucketBytes: { bytes: number; checkedAtMs: number } | null = null;
  const BUCKET_USAGE_CACHE_TTL_MS = 5 * 60_000;

  async function getBucketUsedBytes(config: R2StorageConfig, forceRefresh = false): Promise<number> {
    const nowMs = now().getTime();
    if (!forceRefresh && cachedBucketBytes && nowMs - cachedBucketBytes.checkedAtMs < BUCKET_USAGE_CACHE_TTL_MS) {
      return cachedBucketBytes.bytes;
    }
    const allObjects = await listObjectsByPrefix(config, '');
    const totalBytes = allObjects.reduce((sum, obj) => sum + Math.max(0, obj.size), 0);
    cachedBucketBytes = { bytes: totalBytes, checkedAtMs: nowMs };
    return totalBytes;
  }

  function buildStatusFromNumbers(
    config: R2StorageConfig | null,
    usedBytes: number,
    backupCount: number
  ): R2StorageStatus {
    if (!config) {
      return {
        configured: false,
        provider: 'backblaze-b2',
        freeTierProtected: true,
        totalCapacityBytes: R2_FREE_TIER_CAPACITY_BYTES,
        freeTierSafeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
        userQuotaBytes: R2_DEFAULT_USER_QUOTA_BYTES,
        usedBytes: 0,
        remainingBytes: R2_DEFAULT_USER_QUOTA_BYTES,
        backupCount: 0,
        maxBackupsPerUser: R2_MAX_BACKUPS_PER_USER,
        maxBackupCompressedBytes: R2_MAX_BACKUP_COMPRESSED_BYTES,
      };
    }
    return {
      configured: true,
      provider: config.provider ?? 'cloudflare-r2',
      freeTierProtected: true,
      totalCapacityBytes: config.totalCapacityBytes,
      freeTierSafeCapBytes: config.freeTierSafeCapBytes,
      userQuotaBytes: config.userQuotaBytes,
      usedBytes,
      remainingBytes: Math.max(0, config.userQuotaBytes - usedBytes),
      backupCount,
      maxBackupsPerUser: R2_MAX_BACKUPS_PER_USER,
      maxBackupCompressedBytes: R2_MAX_BACKUP_COMPRESSED_BYTES,
    };
  }

  function buildStatus(
    config: R2StorageConfig | null,
    objects: R2ListObjectItem[]
  ): R2StorageStatus {
    const backupObjects = objects.filter((obj) => obj.key.endsWith('.json.gz'));
    const usedBytes = objects.reduce((sum, obj) => sum + Math.max(0, obj.size), 0);
    return buildStatusFromNumbers(config, usedBytes, backupObjects.length);
  }

  async function readIndexMap(
    config: R2StorageConfig,
    uid: string
  ): Promise<{ found: boolean; map: Map<string, R2BackupSummary> }> {
    const map = new Map<string, R2BackupSummary>();
    try {
      const raw = await getObjectBytes(config, userBackupIndexKey(uid), 512 * 1024);
      if (!raw) return { found: false, map };
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      if (!Array.isArray(parsed)) return { found: false, map };
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Partial<R2BackupSummary>;
        if (
          typeof rec.id === 'string' &&
          BACKUP_ID_RE.test(rec.id) &&
          typeof rec.label === 'string' &&
          typeof rec.createdAt === 'number'
        ) {
          map.set(rec.id, {
            id: rec.id,
            label: rec.label.slice(0, 120),
            createdAt: rec.createdAt,
            fileCount: typeof rec.fileCount === 'number' ? rec.fileCount : 0,
            rawBytes: typeof rec.rawBytes === 'number' ? rec.rawBytes : 0,
            compressedBytes: typeof rec.compressedBytes === 'number' ? rec.compressedBytes : 0,
          });
        }
      }
      return { found: true, map };
    } catch {
      // Ignore corrupt index and rebuild from ListObjectsV2
      return { found: false, map };
    }
  }

  async function writeIndexList(
    config: R2StorageConfig,
    uid: string,
    summaries: R2BackupSummary[]
  ): Promise<void> {
    const trimmed = summaries
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, R2_MAX_BACKUPS_PER_USER);
    const body = Buffer.from(JSON.stringify(trimmed), 'utf8');
    await putObjectBytes(config, userBackupIndexKey(uid), body, 'application/json');
  }

  async function getUserStatus(uid: string): Promise<R2StorageStatus> {
    const config = getActiveConfig();
    if (!config) {
      return buildStatusFromNumbers(null, 0, 0);
    }
    // Prefer Class B GetObject (10M/month Always-Free) via index.json to preserve Class A quota
    const indexed = await readIndexMap(config, uid);
    if (indexed.found) {
      const summaries = Array.from(indexed.map.values());
      const usedBytes = summaries.reduce((sum, item) => sum + Math.max(0, item.compressedBytes), 0);
      return buildStatusFromNumbers(config, usedBytes, summaries.length);
    }
    const objects = await listObjectsByPrefix(config, userBackupPrefix(uid));
    return buildStatus(config, objects);
  }

  async function listUserBackups(
    uid: string
  ): Promise<{ status: R2StorageStatus; backups: R2BackupSummary[] }> {
    const config = getActiveConfig();
    if (!config) {
      return { status: buildStatusFromNumbers(null, 0, 0), backups: [] };
    }
    // Prefer Class B GetObject (10M/month Always-Free) via index.json to preserve Class A quota
    const indexed = await readIndexMap(config, uid);
    if (indexed.found) {
      const backups = Array.from(indexed.map.values()).sort((a, b) => b.createdAt - a.createdAt);
      const usedBytes = backups.reduce((sum, item) => sum + Math.max(0, item.compressedBytes), 0);
      return {
        status: buildStatusFromNumbers(config, usedBytes, backups.length),
        backups,
      };
    }

    const prefix = userBackupPrefix(uid);
    const objects = await listObjectsByPrefix(config, prefix);
    const backups: R2BackupSummary[] = [];
    for (const obj of objects) {
      if (!obj.key.startsWith(prefix) || !obj.key.endsWith('.json.gz')) continue;
      const id = obj.key.slice(prefix.length, -'.json.gz'.length);
      if (!BACKUP_ID_RE.test(id)) continue;
      const parsedTime = obj.lastModified ? Date.parse(obj.lastModified) : Date.now();
      backups.push({
        id,
        label: `Backup ${id.slice(0, 8)}`,
        createdAt: Number.isFinite(parsedTime) ? parsedTime : Date.now(),
        fileCount: 0,
        rawBytes: obj.size,
        compressedBytes: obj.size,
      });
    }

    backups.sort((a, b) => b.createdAt - a.createdAt);
    return { status: buildStatus(config, objects), backups };
  }

  async function createUserBackup(
    uid: string,
    input: { label?: unknown; files: unknown }
  ): Promise<{ backup: R2BackupSummary; status: R2StorageStatus; skippedSensitiveCount: number }> {
    const config = getActiveConfig();
    if (!config) {
      throw new R2StorageError('Cloud backup storage is not configured.', 503, 'R2_NOT_CONFIGURED');
    }

    const safeUid = assertValidUid(uid);
    const { files, skippedSensitiveCount } = sanitizeBackupFiles(input.files);
    const label = sanitizeBackupLabel(input.label);
    const createdAt = now().getTime();
    const id = `bk_${createdAt.toString(36)}_${crypto.randomBytes(6).toString('hex')}`;

    const payload: R2BackupPayload = {
      version: 1,
      id,
      label,
      createdAt,
      fileCount: files.length,
      rawBytes: 0,
      compressedBytes: 0,
      files,
    };

    const rawJson = Buffer.from(JSON.stringify(payload), 'utf8');
    if (rawJson.byteLength > R2_MAX_BACKUP_RAW_BYTES) {
      throw new R2StorageError(
        'Backup exceeds the 20 MB uncompressed workspace limit.',
        413,
        'BACKUP_TOO_LARGE'
      );
    }
    payload.rawBytes = rawJson.byteLength;
    const finalJson = Buffer.from(JSON.stringify(payload), 'utf8');
    const compressed = zlib.gzipSync(finalJson, { level: 6 });
    if (compressed.byteLength > R2_MAX_BACKUP_COMPRESSED_BYTES) {
      throw new R2StorageError(
        'Compressed backup exceeds the 10 MB per-backup limit.',
        413,
        'BACKUP_TOO_LARGE'
      );
    }

    const existingObjects = await listObjectsByPrefix(config, userBackupPrefix(safeUid));
    const currentStatus = buildStatus(config, existingObjects);
    if (currentStatus.backupCount >= R2_MAX_BACKUPS_PER_USER) {
      throw new R2StorageError(
        `Maximum of ${R2_MAX_BACKUPS_PER_USER} cloud backups reached. Delete an older backup first.`,
        409,
        'BACKUP_LIMIT_REACHED'
      );
    }
    if (currentStatus.usedBytes + compressed.byteLength > config.userQuotaBytes) {
      throw new R2StorageError(
        `${getProviderLabel(config)} per-user storage quota exceeded. Delete older backups to free space.`,
        413,
        'QUOTA_EXCEEDED'
      );
    }

    // Hard Free Tier Guardrail: never allow total bucket usage past 9.5 GiB (below 10 GB free tier)
    const totalBucketBytes = await getBucketUsedBytes(config);
    if (totalBucketBytes + compressed.byteLength > config.freeTierSafeCapBytes) {
      throw new R2StorageError(
        `${getProviderLabel(config)} 10 GB free-tier safety cap (9.5 GB) reached. Delete older backups to stay free.`,
        413,
        'FREE_TIER_CAP_REACHED'
      );
    }

    const summary: R2BackupSummary = {
      id,
      label,
      createdAt,
      fileCount: files.length,
      rawBytes: finalJson.byteLength,
      compressedBytes: compressed.byteLength,
    };

    const objectKey = userBackupObjectKey(safeUid, id);
    await putObjectBytes(config, objectKey, compressed, 'application/gzip');
    if (cachedBucketBytes) {
      cachedBucketBytes = {
        bytes: cachedBucketBytes.bytes + compressed.byteLength,
        checkedAtMs: cachedBucketBytes.checkedAtMs,
      };
    }

    const indexed = await readIndexMap(config, safeUid);
    if (!indexed.found) {
      const prefix = userBackupPrefix(safeUid);
      for (const obj of existingObjects) {
        if (!obj.key.startsWith(prefix) || !obj.key.endsWith('.json.gz')) continue;
        const existingId = obj.key.slice(prefix.length, -'.json.gz'.length);
        if (!BACKUP_ID_RE.test(existingId)) continue;
        const parsedTime = obj.lastModified ? Date.parse(obj.lastModified) : createdAt;
        indexed.map.set(existingId, {
          id: existingId,
          label: `Backup ${existingId.slice(0, 8)}`,
          createdAt: Number.isFinite(parsedTime) ? parsedTime : createdAt,
          fileCount: 0,
          rawBytes: obj.size,
          compressedBytes: obj.size,
        });
      }
    }
    indexed.map.set(id, summary);
    await writeIndexList(config, safeUid, Array.from(indexed.map.values()));

    const updatedStatus = buildStatus(config, [
      ...existingObjects,
      { key: objectKey, size: compressed.byteLength, lastModified: new Date(createdAt).toISOString() },
    ]);

    return { backup: summary, status: updatedStatus, skippedSensitiveCount };
  }

  async function getUserBackup(uid: string, backupId: string): Promise<R2BackupPayload> {
    const config = getActiveConfig();
    if (!config) {
      throw new R2StorageError('Cloud backup storage is not configured.', 503, 'R2_NOT_CONFIGURED');
    }

    const safeUid = assertValidUid(uid);
    const safeId = assertValidBackupId(backupId);
    const compressed = await getObjectBytes(
      config,
      userBackupObjectKey(safeUid, safeId),
      R2_MAX_BACKUP_COMPRESSED_BYTES
    );
    if (!compressed) {
      throw new R2StorageError('Backup not found.', 404, 'BACKUP_NOT_FOUND');
    }

    let rawBuf: Buffer;
    try {
      rawBuf = zlib.gunzipSync(compressed, { maxOutputLength: R2_MAX_BACKUP_RAW_BYTES + 65_536 });
    } catch {
      throw new R2StorageError('Backup archive is corrupted or exceeds size bounds.', 502, 'BACKUP_CORRUPT');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      throw new R2StorageError('Backup JSON is invalid.', 502, 'BACKUP_CORRUPT');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new R2StorageError('Backup payload is malformed.', 502, 'BACKUP_CORRUPT');
    }
    const rec = parsed as Partial<R2BackupPayload>;
    const { files } = sanitizeBackupFiles(rec.files);

    return {
      version: 1,
      id: safeId,
      label: sanitizeBackupLabel(rec.label),
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
      fileCount: files.length,
      rawBytes: rawBuf.byteLength,
      compressedBytes: compressed.byteLength,
      files,
    };
  }

  async function deleteUserBackup(
    uid: string,
    backupId: string
  ): Promise<{ deleted: boolean; status: R2StorageStatus }> {
    const config = getActiveConfig();
    if (!config) {
      throw new R2StorageError('Cloud backup storage is not configured.', 503, 'R2_NOT_CONFIGURED');
    }

    const safeUid = assertValidUid(uid);
    const safeId = assertValidBackupId(backupId);
    const objectKey = userBackupObjectKey(safeUid, safeId);
    await deleteObjectKey(config, objectKey);

    const indexed = await readIndexMap(config, safeUid);
    const hadIndex = indexed.map.delete(safeId);
    if (hadIndex) {
      await writeIndexList(config, safeUid, Array.from(indexed.map.values()));
    }
    cachedBucketBytes = null;

    const remaining = Array.from(indexed.map.values());
    if (indexed.found) {
      const usedBytes = remaining.reduce((sum, item) => sum + Math.max(0, item.compressedBytes), 0);
      return { deleted: true, status: buildStatusFromNumbers(config, usedBytes, remaining.length) };
    }
    const objects = await listObjectsByPrefix(config, userBackupPrefix(safeUid));
    return { deleted: true, status: buildStatus(config, objects) };
  }

  async function readSystemAnnouncements(): Promise<AnnouncementPayload[] | null> {
    const config = getActiveConfig();
    if (!config) return null;
    try {
      const raw = await getObjectBytes(config, R2_SYSTEM_ANNOUNCEMENTS_KEY, 64 * 1024);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      if (!Array.isArray(parsed)) return [];
      const nowMs = now().getTime();
      const valid: AnnouncementPayload[] = [];
      for (const item of parsed) {
        if (!isValidAnnouncementPayload(item)) continue;
        if (isAnnouncementExpired(item, nowMs)) continue;
        valid.push(item);
        if (valid.length >= ANNOUNCEMENT_MAX_ACTIVE) break;
      }
      return valid;
    } catch {
      return null;
    }
  }

  async function writeSystemAnnouncements(items: AnnouncementPayload[]): Promise<boolean> {
    const config = getActiveConfig();
    if (!config) return false;
    try {
      const sanitized = items
        .filter((item) => isValidAnnouncementPayload(item))
        .slice(0, ANNOUNCEMENT_MAX_ACTIVE);
      await putObjectBytes(
        config,
        R2_SYSTEM_ANNOUNCEMENTS_KEY,
        Buffer.from(JSON.stringify(sanitized), 'utf8'),
        'application/json'
      );
      return true;
    } catch {
      return false;
    }
  }

  async function readSystemMaintenance(): Promise<MaintenanceState | null> {
    const config = getActiveConfig();
    if (!config) return null;
    try {
      const raw = await getObjectBytes(config, R2_SYSTEM_MAINTENANCE_KEY, 16 * 1024);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw.toString('utf8'));
      return isValidMaintenanceState(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  async function writeSystemMaintenance(state: MaintenanceState): Promise<boolean> {
    const config = getActiveConfig();
    if (!config || !isValidMaintenanceState(state)) return false;
    try {
      await putObjectBytes(
        config,
        R2_SYSTEM_MAINTENANCE_KEY,
        Buffer.from(JSON.stringify(state), 'utf8'),
        'application/json'
      );
      return true;
    } catch {
      return false;
    }
  }

  async function getBucketUsage(): Promise<{ usedBytes: number; capBytes: number } | null> {
    const config = getActiveConfig();
    if (!config) return null;
    const usedBytes = await getBucketUsedBytes(config);
    return { usedBytes, capBytes: config.freeTierSafeCapBytes };
  }

  const POOL_FORCE_REFRESH_COOLDOWN_MS = 30_000;

  async function getSharedPoolUsage(forceRefresh = false): Promise<R2SharedPoolUsage> {
    const config = getActiveConfig();
    const nowMs = now().getTime();
    if (!config) {
      return {
        configured: false,
        provider: 'backblaze-b2',
        usedBytes: 0,
        totalCapacityBytes: R2_FREE_TIER_CAPACITY_BYTES,
        freeTierSafeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
        remainingBytes: R2_FREE_TIER_CAPACITY_BYTES,
        remainingBeforeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
        freeTierProtected: true,
        checkedAt: nowMs,
      };
    }
    const canForceRefresh =
      forceRefresh &&
      (!cachedBucketBytes || nowMs - cachedBucketBytes.checkedAtMs >= POOL_FORCE_REFRESH_COOLDOWN_MS);
    const usedBytes = await getBucketUsedBytes(config, canForceRefresh);
    return {
      configured: true,
      provider: config.provider ?? 'backblaze-b2',
      usedBytes,
      totalCapacityBytes: config.totalCapacityBytes,
      freeTierSafeCapBytes: config.freeTierSafeCapBytes,
      remainingBytes: Math.max(0, config.totalCapacityBytes - usedBytes),
      remainingBeforeCapBytes: Math.max(0, config.freeTierSafeCapBytes - usedBytes),
      freeTierProtected: true,
      checkedAt: cachedBucketBytes?.checkedAtMs ?? nowMs,
    };
  }

  return {
    isConfigured: () => getActiveConfig() !== null,
    getConfig: getActiveConfig,
    getUserStatus,
    getBucketUsage,
    getSharedPoolUsage,
    listUserBackups,
    createUserBackup,
    getUserBackup,
    deleteUserBackup,
    readSystemAnnouncements,
    writeSystemAnnouncements,
    readSystemMaintenance,
    writeSystemMaintenance,
  };
}
