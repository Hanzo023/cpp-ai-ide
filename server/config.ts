import crypto from 'node:crypto';
import dotenv from 'dotenv';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  DEFAULT_GEMINI_FAST_MODEL,
  normalizeGeminiModel,
} from '../shared/geminiModels';
import type { HostingMode } from '../shared/types';
import type { ServerConfig } from '../shared/serverContracts';

export interface AnnouncementOwnerConfig {
  ownerGoogleEmail: string;
  ownerFirebaseUid: string;
  firebaseProjectId: string;
  securityActionSecret: string;
  publicAppUrl: string;
}

export type FullServerConfig = ServerConfig & AnnouncementOwnerConfig;

if (!process.env.VITEST && process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

export const ADMIN_UNLOCK_COOKIE_NAME = 'cpp_ai_admin_unlock';
export const ADMIN_UNLOCK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const ROTATION_EPOCH_MS = 12 * 60 * 60 * 1000; // 12 hours
const DEFAULT_EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
let revocationGeneration = 1;
let geminiKeyPoolCursor = 0;

let lastEnvPath: string | null = null;
let lastEnvMtimeMs: number | null = null;
const syncedEnvKeys = new Set<string>();

/**
 * Re-reads `.env` from disk whenever its mtime changes so edits to API keys or
 * model settings take effect immediately without restarting the dev server.
 * Skipped under Vitest unless `force: true` so unit tests mutating `process.env`
 * remain isolated.
 */
export function syncDotEnvFromDisk(options?: { force?: boolean; envPath?: string }): boolean {
  if (!options?.force) {
    if (process.env.VITEST) {
      return false;
    }
    if (
      (process.env.NODE_ENV || '').trim() === 'production' ||
      parseBooleanEnv(process.env.PUBLIC_CLOUD_MODE, false)
    ) {
      return false;
    }
  }

  const resolvedPath = options?.envPath
    ? path.resolve(options.envPath)
    : path.resolve(process.cwd(), '.env');

  try {
    const stat = fs.statSync(resolvedPath);
    if (
      !options?.force &&
      lastEnvPath === resolvedPath &&
      lastEnvMtimeMs === stat.mtimeMs
    ) {
      return false;
    }

    const parsed = dotenv.parse(fs.readFileSync(resolvedPath, 'utf8'));
    for (const prevKey of syncedEnvKeys) {
      if (!(prevKey in parsed)) {
        delete process.env[prevKey];
      }
    }
    syncedEnvKeys.clear();

    for (const [key, value] of Object.entries(parsed)) {
      process.env[key] = value;
      syncedEnvKeys.add(key);
    }

    lastEnvPath = resolvedPath;
    lastEnvMtimeMs = stat.mtimeMs;
    return true;
  } catch {
    if (lastEnvPath === resolvedPath && lastEnvMtimeMs !== null) {
      for (const prevKey of syncedEnvKeys) {
        delete process.env[prevKey];
      }
      syncedEnvKeys.clear();
      lastEnvMtimeMs = null;
      return true;
    }
    return false;
  }
}

export interface ServerApiKeys {
  gemini?: string;
  anthropic?: string;
  openai?: string;
  ollamaBaseUrl: string;
}

export interface EndpointValidationOptions {
  allowLoopback?: boolean;
}

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
];

const METADATA_HOSTNAMES = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  '169.254.169.254',
  'fd00:ec2::254',
]);

function parseBooleanEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
}

function parseBoundedIntEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!value || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

function normalizeAllowedOriginEntry(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;

  // Allow explicit wildcard subdomain patterns such as https://*.onrender.com
  const wildcardMatch = /^(https?):\/\/\*\.([a-zA-Z0-9.-]+)$/.exec(trimmed);
  if (wildcardMatch) {
    return `${wildcardMatch[1].toLowerCase()}://*.${wildcardMatch[2].toLowerCase()}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    if (
      (parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:') &&
      parsed.hostname.toLowerCase() === 'localhost'
    ) {
      return `${parsed.protocol}//${parsed.hostname.toLowerCase()}`;
    }
  } catch {
    // Ignore malformed origin strings rather than failing boot
  }
  return null;
}

export function parseAllowedOrigins(
  raw: string | undefined,
  port: number,
  publicCloudMode = false
): string[] {
  const entries = (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const renderExternalUrl = process.env.RENDER_EXTERNAL_URL?.trim();
  const publicAppUrl = process.env.PUBLIC_APP_URL?.trim();
  const cloudExtraUrls = [
    ...(renderExternalUrl ? [renderExternalUrl] : []),
    ...(publicAppUrl ? [publicAppUrl] : []),
  ];

  const combined = publicCloudMode
    ? [
        ...entries,
        ...cloudExtraUrls,
        'https://localhost',
        'capacitor://localhost',
      ]
    : entries.length > 0
      ? [
          ...entries,
          ...cloudExtraUrls,
          'http://localhost',
          'https://localhost',
          'capacitor://localhost',
          'ionic://localhost',
        ]
      : [
          ...DEFAULT_DEV_ORIGINS,
          `http://localhost:${port}`,
          `http://127.0.0.1:${port}`,
          ...cloudExtraUrls,
        ];

  const normalized = new Set<string>();
  for (const entry of combined) {
    const norm = normalizeAllowedOriginEntry(entry);
    if (norm) {
      normalized.add(norm);
    }
  }
  return Array.from(normalized);
}

export function hasDockerEnvFile(): boolean {
  try {
    return fs.existsSync('/.dockerenv');
  } catch {
    return false;
  }
}

function detectDockerEnvironment(): boolean {
  if (process.env.HOSTING_MODE === 'docker') return true;
  if (process.env.RENDER === 'true' || Boolean(process.env.FLY_APP_NAME) || Boolean(process.env.KOYEB_APP_NAME)) {
    return true;
  }
  return hasDockerEnvFile();
}

export function loadServerConfig(overrides?: Partial<FullServerConfig>): FullServerConfig {
  syncDotEnvFromDisk();
  const nodeEnv =
    (overrides?.nodeEnv ?? (process.env.NODE_ENV || 'development')).trim() || 'development';
  const port = overrides?.port ?? parseBoundedIntEnv(process.env.PORT, 3001, 1, 65535);
  const isDocker = detectDockerEnvironment();
  const defaultHost = nodeEnv === 'production' || isDocker ? '0.0.0.0' : '127.0.0.1';
  const host = (overrides?.host ?? (process.env.HOST || defaultHost)).trim() || defaultHost;
  const isLoopbackHost =
    host === '127.0.0.1' || host === '::1' || host.toLowerCase() === 'localhost';
  const defaultPublicCloudMode = nodeEnv === 'production' && !isLoopbackHost;
  const publicCloudMode =
    overrides?.publicCloudMode ??
    parseBooleanEnv(process.env.PUBLIC_CLOUD_MODE, defaultPublicCloudMode);
  const hostingMode: HostingMode =
    overrides?.hostingMode ?? (publicCloudMode || isDocker ? 'docker' : 'local');

  const rawOrigins =
    process.env.ALLOWED_ORIGINS ||
    process.env.ALLOWED_ORIGIN ||
    process.env.CORS_ORIGINS ||
    process.env.CORS_ORIGIN;
  const allowedOrigins = parseAllowedOrigins(rawOrigins, port, publicCloudMode);
  const allowLocalEndpoints =
    !publicCloudMode && parseBooleanEnv(process.env.ALLOW_LOCAL_ENDPOINTS, true);
  const maxConcurrentCompiles = parseBoundedIntEnv(
    process.env.MAX_CONCURRENT_COMPILES,
    2,
    1,
    16
  );
  const workspaceRoot = path.resolve(
    process.env.WORKSPACE_ROOT?.trim() || path.join(process.cwd(), 'workspace')
  );

  const adminUnlockPassword = process.env.ADMIN_UNLOCK_PASSWORD?.trim() || undefined;
  const adminSessionSecret =
    process.env.ADMIN_SESSION_SECRET?.trim() || DEFAULT_EPHEMERAL_SESSION_SECRET;
  const publicFreeGeminiKey =
    overrides?.publicFreeGeminiKey ??
    parseBooleanEnv(process.env.PUBLIC_FREE_GEMINI_KEY, true);

  // Read strictly from runtime process.env; never logged or returned to clients.
  const ownerGoogleEmail = (process.env.OWNER_GOOGLE_EMAIL ?? '').trim().toLowerCase();
  const ownerFirebaseUid = (process.env.OWNER_FIREBASE_UID ?? '').trim();
  const firebaseProjectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    ''
  ).trim();
  const securityActionSecret =
    process.env.SECURITY_ACTION_SECRET?.trim() || adminSessionSecret;
  const publicAppUrl = (
    process.env.PUBLIC_APP_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  return {
    port,
    host,
    nodeEnv,
    publicCloudMode,
    hostingMode,
    allowedOrigins,
    allowLocalEndpoints,
    maxConcurrentCompiles,
    workspaceRoot,
    defaultGeminiModel: process.env.GEMINI_MODEL?.trim()
      ? normalizeGeminiModel(process.env.GEMINI_MODEL)
      : DEFAULT_GEMINI_CHAT_MODEL,
    watchdogGeminiModel: process.env.GEMINI_WATCHDOG_MODEL?.trim()
      ? normalizeGeminiModel(process.env.GEMINI_WATCHDOG_MODEL)
      : DEFAULT_GEMINI_FAST_MODEL,
    adminUnlockPassword,
    adminSessionSecret,
    publicFreeGeminiKey,
    ownerGoogleEmail,
    ownerFirebaseUid,
    firebaseProjectId,
    securityActionSecret,
    publicAppUrl,
    ...overrides,
  };
}

export function isAdminKeyLockRequired(_config: Pick<ServerConfig, 'adminUnlockPassword' | 'publicCloudMode'>): boolean {
  return false;
}

export function verifyAdminPassword(candidate: string, expectedPassword: string | undefined): boolean {
  if (!expectedPassword || typeof candidate !== 'string' || !candidate) {
    return false;
  }
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expectedPassword, 'utf8').digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function getAdminSessionGeneration(): number {
  return revocationGeneration;
}

export function rotateAdminSessionGeneration(): number {
  revocationGeneration += 1;
  return revocationGeneration;
}

function deriveEpochSigningKey(sessionSecret: string, epoch: number): Buffer {
  const salt = Buffer.from('cpp-ai-studio-admin-unlock-v2', 'utf8');
  const info = Buffer.from(`epoch:${epoch}`, 'utf8');
  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(sessionSecret, 'utf8'), salt, info, 32)
  );
}

export function createAdminUnlockToken(
  sessionSecret: string,
  nowMs = Date.now(),
  generation = getAdminSessionGeneration()
): { token: string; expiresAt: number; epoch: number; generation: number } {
  const expiresAt = nowMs + ADMIN_UNLOCK_TTL_MS;
  const epoch = Math.floor(nowMs / ROTATION_EPOCH_MS);
  const payload = `v2.${epoch}.${generation}.${expiresAt}`;
  const signingKey = deriveEpochSigningKey(sessionSecret, epoch);
  const sig = crypto.createHmac('sha256', signingKey).update(payload).digest('hex');
  return {
    token: `${payload}.${sig}`,
    expiresAt,
    epoch,
    generation,
  };
}

export function verifyAdminUnlockToken(
  token: string | undefined,
  sessionSecret: string,
  nowMs = Date.now(),
  expectedGeneration = getAdminSessionGeneration()
): { valid: boolean; expiresAt?: number; epoch?: number; generation?: number } {
  if (!token || typeof token !== 'string' || !sessionSecret) {
    return { valid: false };
  }
  const parts = token.split('.');
  if (parts.length !== 5) {
    return { valid: false };
  }
  const [version, epochStr, genStr, expiresStr, providedSig] = parts;
  if (
    version !== 'v2' ||
    !/^\d+$/.test(epochStr) ||
    !/^\d+$/.test(genStr) ||
    !/^\d+$/.test(expiresStr) ||
    !/^[0-9a-f]{64}$/i.test(providedSig)
  ) {
    return { valid: false };
  }

  const epoch = Number(epochStr);
  const generation = Number(genStr);
  const expiresAt = Number(expiresStr);
  if (
    !Number.isSafeInteger(epoch) ||
    !Number.isSafeInteger(generation) ||
    !Number.isSafeInteger(expiresAt)
  ) {
    return { valid: false };
  }

  // Instant revocation check: generation must match active server generation
  if (generation !== expectedGeneration) {
    return { valid: false };
  }

  if (expiresAt <= nowMs || expiresAt > nowMs + ADMIN_UNLOCK_TTL_MS + 60_000) {
    return { valid: false };
  }

  // Accept only the active epoch or immediately preceding epoch for seamless rollover
  const currentEpoch = Math.floor(nowMs / ROTATION_EPOCH_MS);
  if (epoch !== currentEpoch && epoch !== currentEpoch - 1) {
    return { valid: false };
  }

  const payload = `v2.${epochStr}.${genStr}.${expiresStr}`;
  const signingKey = deriveEpochSigningKey(sessionSecret, epoch);
  const expectedSig = crypto.createHmac('sha256', signingKey).update(payload).digest();
  const providedBuf = Buffer.from(providedSig, 'hex');
  if (expectedSig.length !== providedBuf.length || !crypto.timingSafeEqual(expectedSig, providedBuf)) {
    return { valid: false };
  }

  return { valid: true, expiresAt, epoch, generation };
}

function splitCommaKeys(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function collectRawGeminiKeys(): string[] {
  const deduped = new Set<string>();
  const single = process.env.GEMINI_API_KEY?.trim();
  if (single) deduped.add(single);
  for (const key of splitCommaKeys(process.env.GEMINI_API_KEYS)) {
    deduped.add(key);
  }
  return Array.from(deduped);
}

export function getGeminiKeyPool(): string[] {
  syncDotEnvFromDisk();
  const keys = collectRawGeminiKeys();
  if (keys.length <= 1) return keys;
  const offset = ((geminiKeyPoolCursor % keys.length) + keys.length) % keys.length;
  return [...keys.slice(offset), ...keys.slice(0, offset)];
}

export function advanceGeminiKeyPool(): void {
  const len = collectRawGeminiKeys().length;
  if (len > 1) {
    geminiKeyPoolCursor = (geminiKeyPoolCursor + 1) % len;
  }
}

export function getServerApiKeys(): ServerApiKeys {
  syncDotEnvFromDisk();
  const cleanKey = (val: string | undefined): string | undefined => {
    const trimmed = val?.trim();
    return trimmed ? trimmed : undefined;
  };
  return {
    gemini: getGeminiKeyPool()[0],
    anthropic: cleanKey(process.env.ANTHROPIC_API_KEY),
    openai: cleanKey(process.env.OPENAI_API_KEY),
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434/v1').replace(/\/+$/, ''),
  };
}

function matchesWildcardOrigin(originUrl: URL, pattern: string): boolean {
  const match = /^(https?):\/\/\*\.([a-zA-Z0-9.-]+)$/.exec(pattern);
  if (!match) return false;
  const [, proto, domain] = match;
  if (originUrl.protocol !== `${proto}:`) return false;
  const hostname = originUrl.hostname.toLowerCase();
  return hostname.endsWith(`.${domain}`) && hostname.length > domain.length + 1;
}

export function isAllowedOrigin(
  origin: string | undefined,
  allowedOrigins?: string[]
): boolean {
  if (!origin || typeof origin !== 'string') return false;
  const list = allowedOrigins ?? loadServerConfig().allowedOrigins;
  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:') &&
      parsed.hostname.toLowerCase() === 'localhost'
    ) {
      return list.includes(`${parsed.protocol}//localhost`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (list.includes(parsed.origin)) {
      return true;
    }
    return list.some((entry) => matchesWildcardOrigin(parsed, entry));
  } catch {
    return false;
  }
}

export function getTrustProxyHops(
  config: Pick<ServerConfig, 'publicCloudMode' | 'nodeEnv'>
): number {
  const raw = process.env.TRUST_PROXY?.trim();
  if (raw !== undefined && raw !== '') {
    const lower = raw.toLowerCase();
    if (lower === 'false' || lower === '0' || lower === 'no') return 0;
    if (lower === 'true' || lower === 'yes') return 1;
    const parsed = Number.parseInt(lower, 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10) {
      return parsed;
    }
  }
  return config.publicCloudMode || config.nodeEnv === 'production' || process.env.RENDER === 'true'
    ? 1
    : 0;
}

export function shouldTrustProxy(
  config: Pick<ServerConfig, 'publicCloudMode' | 'nodeEnv'>
): boolean {
  return getTrustProxyHops(config) > 0;
}

function normalizeCandidateHost(raw: string | undefined): string | null {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed) return null;
  // Reject malformed host values (paths, whitespace, wildcards, slashes, control chars)
  if (/[\s/@\\*?#]/.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function isRequestOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
  allowedOrigins?: string[],
  forwardedHost?: string | string[],
  options?: { trustProxy?: boolean; isSecure?: boolean }
): boolean {
  if (!origin || typeof origin !== 'string') return false;
  if (isAllowedOrigin(origin, allowedOrigins)) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (options?.isSecure === true && parsed.protocol !== 'https:') {
      return false;
    }
    if (options?.isSecure === false && parsed.protocol !== 'http:') {
      return false;
    }
    const originHost = parsed.host.toLowerCase();
    const candidates: string[] = [];
    const normalizedHost = normalizeCandidateHost(hostHeader);
    if (normalizedHost) {
      candidates.push(normalizedHost);
    }
    if (options?.trustProxy) {
      const rawForwarded = Array.isArray(forwardedHost)
        ? forwardedHost.join(',')
        : forwardedHost;
      const rightmostHop = rawForwarded
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .at(-1);
      const rightmostForwarded = normalizeCandidateHost(rightmostHop);
      if (rightmostForwarded) {
        candidates.push(rightmostForwarded);
      }
    }

    return candidates.includes(originHost);
  } catch {
    return false;
  }
}

/**
 * Extracts raw authority host before URL normalization so obfuscated
 * integer, octal, hex, or shorthand IPv4 forms are rejected explicitly.
 */
function extractRawAuthorityHost(urlString: string): string | null {
  const match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]+)/.exec(urlString.trim());
  if (!match) return null;
  let authority = match[1];
  const atIdx = authority.lastIndexOf('@');
  if (atIdx !== -1) {
    authority = authority.slice(atIdx + 1);
  }
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    return closeIdx === -1 ? null : authority.slice(1, closeIdx);
  }
  const colonIdx = authority.lastIndexOf(':');
  return colonIdx === -1 ? authority : authority.slice(0, colonIdx);
}

function hasObfuscatedNumericHost(rawHost: string): boolean {
  const lower = rawHost.toLowerCase();
  // Pure decimal integer IP (e.g. 2130706433) or hex integer IP (0x7f000001)
  if (/^\d+$/.test(lower) || /^0x[0-9a-f]+$/.test(lower)) {
    return true;
  }
  // Shorthand dotted IPv4 (fewer than 4 segments when all segments are numeric)
  // or octal/hex dotted segments like 0177.0.0.1 or 0x7f.0.0.1
  const parts = lower.split('.');
  const allNumericLike = parts.every((p) => /^(?:0x[0-9a-f]+|\d+)$/.test(p));
  if (allNumericLike) {
    if (parts.length !== 4) return true;
    for (const part of parts) {
      if (part.startsWith('0x')) return true;
      if (part.length > 1 && part.startsWith('0')) return true;
    }
  }
  return false;
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    result = ((result << 8) | num) >>> 0;
  }
  return result;
}

function isPrivateOrReservedIpv4(ip: string, allowLoopback: boolean): boolean {
  const addr = ipv4ToUint32(ip);
  if (addr === null) return true;

  const first = (addr >>> 24) & 0xff;
  const second = (addr >>> 16) & 0xff;

  // 0.0.0.0/8 ("this network")
  if (first === 0) return true;
  // 127.0.0.0/8 (loopback)
  if (first === 127) return !allowLoopback;
  // 10.0.0.0/8 (RFC1918)
  if (first === 10) return true;
  // 172.16.0.0/12 (RFC1918)
  if (first === 172 && second >= 16 && second <= 31) return true;
  // 192.168.0.0/16 (RFC1918)
  if (first === 192 && second === 168) return true;
  // 169.254.0.0/16 (link-local & cloud metadata)
  if (first === 169 && second === 254) return true;
  // 100.64.0.0/10 (CGNAT)
  if (first === 100 && second >= 64 && second <= 127) return true;
  // 192.0.0.0/24, 192.0.2.0/24, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24
  if (first === 192 && second === 0 && (((addr >>> 8) & 0xff) === 0 || ((addr >>> 8) & 0xff) === 2)) {
    return true;
  }
  if (first === 198 && (second === 18 || second === 19)) return true;
  if (first === 198 && second === 51 && ((addr >>> 8) & 0xff) === 100) return true;
  if (first === 203 && second === 0 && ((addr >>> 8) & 0xff) === 113) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  if (first >= 224) return true;

  return false;
}

function expandIpv6ToWords(ip: string): number[] | null {
  const zoneIdx = ip.indexOf('%');
  const clean = zoneIdx === -1 ? ip : ip.slice(0, zoneIdx);
  const parts = clean.split('::');
  if (parts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = ipv4ToUint32(token);
        if (ipv4 === null) return null;
        words.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
        words.push(Number.parseInt(token, 16));
      }
    }
    return words;
  };

  if (parts.length === 1) {
    const words = parseSegment(parts[0]);
    return words && words.length === 8 ? words : null;
  }

  const head = parseSegment(parts[0]);
  const tail = parseSegment(parts[1]);
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isPrivateOrReservedIpv6(ip: string, allowLoopback: boolean): boolean {
  const words = expandIpv6ToWords(ip);
  if (!words) return true;

  const isAllZeroPrefix =
    words[0] === 0 &&
    words[1] === 0 &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0;

  // :: (unspecified)
  if (isAllZeroPrefix && words[6] === 0 && words[7] === 0) return true;
  // ::1 (loopback)
  if (isAllZeroPrefix && words[6] === 0 && words[7] === 1) return !allowLoopback;

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
  if (
    words[0] === 0 &&
    words[1] === 0 &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    (words[5] === 0xffff || words[5] === 0)
  ) {
    const embeddedIpv4 = [
      (words[6] >>> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >>> 8) & 0xff,
      words[7] & 0xff,
    ].join('.');
    return isPrivateOrReservedIpv4(embeddedIpv4, allowLoopback);
  }

  // fc00::/7 (ULA private, includes fd00::/8)
  if ((words[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local)
  if ((words[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (deprecated site-local)
  if ((words[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (multicast)
  if ((words[0] & 0xff00) === 0xff00) return true;
  // 64:ff9b::/96 (RFC 6052 well-known NAT64 prefix)
  if (
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0
  ) {
    return true;
  }
  // 64:ff9b:1::/48 (RFC 8215 local-use NAT64 prefix)
  if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0x0001) {
    return true;
  }
  // 2001::/32 (Teredo tunneling)
  if (words[0] === 0x2001 && words[1] === 0x0000) return true;
  // 2001:db8::/32 (RFC 3849 documentation prefix)
  if (words[0] === 0x2001 && words[1] === 0x0db8) return true;
  // 2002::/16 (6to4 tunneling embedding IPv4)
  if (words[0] === 0x2002) {
    const embedded = [
      (words[1] >>> 8) & 0xff,
      words[1] & 0xff,
      (words[2] >>> 8) & 0xff,
      words[2] & 0xff,
    ].join('.');
    if (isPrivateOrReservedIpv4(embedded, allowLoopback)) return true;
  }

  return false;
}

export function isIpBlocked(ip: string, allowLoopback: boolean): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrReservedIpv4(ip, allowLoopback);
  if (family === 6) return isPrivateOrReservedIpv6(ip, allowLoopback);
  return true;
}

export function isSafeEndpoint(
  urlString: string,
  options?: EndpointValidationOptions
): boolean {
  if (!urlString || typeof urlString !== 'string') return false;

  const config = loadServerConfig();
  const productionLike = config.publicCloudMode || config.nodeEnv === 'production';
  const allowLoopback =
    Boolean(options?.allowLoopback) && !productionLike && config.allowLocalEndpoints;

  const rawHost = extractRawAuthorityHost(urlString);
  if (!rawHost || hasObfuscatedNumericHost(rawHost)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return false;

  if (METADATA_HOSTNAMES.has(host)) return false;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    if (host === 'localhost' && allowLoopback) {
      return true;
    }
    return false;
  }

  const ipFamily = net.isIP(host);
  if (ipFamily !== 0) {
    return !isIpBlocked(host, allowLoopback);
  }

  return true;
}

/**
 * Validates both static URL safety and resolved DNS addresses against SSRF/DNS rebinding.
 */
export async function assertSafeEndpoint(
  urlString: string,
  options?: EndpointValidationOptions
): Promise<void> {
  if (!isSafeEndpoint(urlString, options)) {
    throw new Error('Blocked unsafe or private endpoint URL');
  }

  const config = loadServerConfig();
  const productionLike = config.publicCloudMode || config.nodeEnv === 'production';
  const allowLoopback =
    Boolean(options?.allowLoopback) && !productionLike && config.allowLocalEndpoints;

  const parsed = new URL(urlString);
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host) !== 0) return;
  if (host === 'localhost' && allowLoopback) return;

  try {
    const records = await dns.lookup(host, { all: true });
    for (const record of records) {
      if (isIpBlocked(record.address, allowLoopback)) {
        throw new Error('Endpoint resolved to a blocked private or reserved IP address');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('blocked')) {
      throw err;
    }
    throw new Error('Failed to verify endpoint DNS resolution safely');
  }
}

export function redactSecrets(text: string, extraSecrets?: Array<string | undefined>): string {
  if (!text) return text;
  let redacted = text;

  const envSecrets = [
    process.env.GEMINI_API_KEY,
    ...splitCommaKeys(process.env.GEMINI_API_KEYS),
    process.env.ANTHROPIC_API_KEY,
    process.env.OPENAI_API_KEY,
    process.env.RENDER_API_KEY,
    process.env.ADMIN_UNLOCK_PASSWORD,
    process.env.ADMIN_SESSION_SECRET,
    process.env.SMTP_PASS,
    process.env.GMAIL_SMTP_APP_PASSWORD,
    process.env.RESEND_API_KEY,
    process.env.SECURITY_ACTION_SECRET,
    process.env.B2_ACCESS_KEY_ID,
    process.env.B2_SECRET_ACCESS_KEY,
    process.env.R2_ACCESS_KEY_ID,
    process.env.R2_SECRET_ACCESS_KEY,
    ...(extraSecrets ?? []),
  ];
  for (const secret of envSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      redacted = redacted.split(trimmed).join('[REDACTED]');
    }
  }

  redacted = redacted
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/AQ\.[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/sk-ant-[0-9A-Za-z_-]{12,}/g, '[REDACTED_ANTHROPIC_KEY]')
    .replace(/sk-(?:proj-|live-|svcacct-)?[0-9A-Za-z_-]{16,}/g, '[REDACTED_OPENAI_KEY]')
    .replace(/(?<![A-Za-z0-9_])re_[0-9A-Za-z_]{16,}/g, '[REDACTED_RESEND_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(
      /((?:x-goog-api-key|x-provider-api-key|x-gemini-api-key|x-anthropic-api-key|x-openai-api-key|x-api-key|authorization)\s*[:=]\s*["']?)[^\s,;'"}\]]+/gi,
      '$1[REDACTED]'
    )
    .replace(/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s'"]+/gi, '$1[REDACTED]');

  return redacted;
}

export class AsyncSemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new Error('AsyncSemaphore maxConcurrency must be at least 1');
    }
  }

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.waiters.length;
  }

  async acquire(): Promise<() => void> {
    if (this.active < this.maxConcurrency) {
      this.active += 1;
      return this.createReleaser();
    }

    return new Promise<() => void>((resolve) => {
      this.waiters.push(() => {
        this.active += 1;
        resolve(this.createReleaser());
      });
    });
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    const release = await this.acquire();
    try {
      return await task();
    } finally {
      release();
    }
  }

  private createReleaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
      const next = this.waiters.shift();
      if (next) {
        next();
      }
    };
  }
}

export function createSemaphore(maxConcurrency: number): AsyncSemaphore {
  return new AsyncSemaphore(maxConcurrency);
}

export const serverConfig: FullServerConfig = loadServerConfig();
export const compileSemaphore = new AsyncSemaphore(serverConfig.maxConcurrentCompiles);
