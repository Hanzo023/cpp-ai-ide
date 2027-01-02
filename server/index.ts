import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { encodeSseEvent } from '../shared/sseParser';
import { validateAnnouncementDraft } from '../shared/announcements';
import { resolveCppRunFlags } from '../shared/compilerFlags';
import { validateMaintenanceUpdate } from '../shared/maintenance';
import type {
  AdminUnlockStatusResponse,
  AgentRepairEvent,
  AgentRepairRequest,
  AIStreamRequest,
  AssemblyResult,
  CompilerDiagnostic,
  CppStandard,
  CStandard,
  DebugWsClientMessage,
  DebugWsServerMessage,
  ExecWsClientMessage,
  ExecWsServerMessage,
  InlinePredictRequest,
  LLMProvider,
  RunRequest,
  SupportedLanguageId,
  WatchdogRequest,
  WorkspaceFileInput,
} from '../shared/types';
import type {
  GdbSessionHandle,
  InteractiveProcessHandle,
  ServerConfig,
} from '../shared/serverContracts';
import {
  checkWatchdog,
  clearInlinePredictCache,
  clearWatchdogCache,
  predictInlineCompletion,
  streamAiResponse,
  type AiRequestAuthHeaders,
} from './ai/aiService';
import { runCompilerVerifiedRepairAgent } from './ai/repairAgent';
import {
  clearAnnouncementsInFirestore,
  createAnnouncementHub,
  createFirebaseTokenVerifier,
  deleteAnnouncementFromFirestore,
  isConfiguredOwner,
  MAX_SSE_CLIENTS_GLOBAL,
  MAX_SSE_CLIENTS_PER_IP,
  syncAnnouncementToFirestore,
} from './announcements/announcementService';
import {
  getEmailTransportStatus,
  sendNewDeviceAlertEmail,
} from './security/emailTransport';
import {
  createR2StorageService,
  R2StorageError,
} from './storage/r2StorageService';
import { createForumRouter } from './forum/forumService';
import {
  createSecurityActionToken,
  createSecurityAlertRegistry,
  maskClientIp,
  renderActionConfirmHtml,
  renderActionResultHtml,
  sanitizeSecurityHeaderField,
  verifySecurityActionToken,
} from './security/securityAlertService';
import {
  ADMIN_UNLOCK_COOKIE_NAME,
  ADMIN_UNLOCK_TTL_MS,
  compileSemaphore,
  createAdminUnlockToken,
  getTrustProxyHops,
  hasDockerEnvFile,
  isAdminKeyLockRequired,
  isAllowedOrigin,
  isRequestOriginAllowed,
  loadServerConfig,
  redactSecrets,
  rotateAdminSessionGeneration,
  shouldTrustProxy,
  verifyAdminPassword,
  verifyAdminUnlockToken,
  type FullServerConfig,
} from './config';
import { cppEngine, clearCompileCache, warmCppToolchain } from './cpp/index';
import { DriveLinkError, fetchPublicDriveFile } from './import/driveLinkService';
import { killAllActiveProcesses } from './runners/processHelpers';
import {
  checkLanguageSyntax,
  probeCapabilities,
  runLanguageBatch,
  startInteractiveScriptExec,
} from './runners/registry';
import {
  createDocumentVaultService,
  DocumentVaultError,
} from './workspace/documentVaultService';
import {
  createWorkspaceService,
  WorkspaceError,
  WorkspacePathError,
  type WorkspaceService,
} from './workspace/workspaceService';

const DEBUG_IDLE_TTL_MS = 60_000;
const EXEC_IDLE_TTL_MS = 60_000;
const DEBUG_MAX_WALL_TTL_MS = 10 * 60_000; // 10 minutes hard wall-clock TTL
const MAX_RATE_BUCKETS = 10_000;
const SSE_KEEPALIVE_MS = 15_000;
const WS_HEARTBEAT_MS = 30_000;
const MAX_FILES_PER_REQUEST = 64;
const MAX_WS_CLIENTS_PER_IP = 4;
const MAX_WS_CLIENTS_GLOBAL = 40;
const WS_MSG_RATE_WINDOW_MS = 10_000;
const WS_MSG_RATE_MAX = 60;
const MAX_CONCURRENT_DRIVE_IMPORTS = 3;
const MAX_CONCURRENT_REPAIR_AGENTS = 3;

const SECURITY_ACTION_HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none';";

type AsyncRequestHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

function asyncHandler(fn: AsyncRequestHandler): express.RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      if (res.headersSent) {
        if (!res.writableEnded) {
          try {
            res.end();
          } catch {
            // Ignore stream termination errors
          }
        }
        return;
      }
      next(err);
    });
  };
}

let unhandledRejectionHandlerInstalled = false;

export function installSafeUnhandledRejectionHandler(): void {
  if (unhandledRejectionHandlerInstalled) return;
  unhandledRejectionHandlerInstalled = true;
  process.on('unhandledRejection', (reason) => {
    const message = redactSecrets(
      reason instanceof Error ? reason.message : String(reason ?? 'Unknown unhandled rejection')
    );
    console.error(`[C++ AI Studio] Unhandled promise rejection (caught safely): ${message}`);
  });
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(config: ServerConfig): {
  handler: express.RequestHandler;
  dispose: () => void;
} {
  const buckets = new Map<string, RateBucket>();
  const windowMs = 60_000;

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, 60_000);
  cleanupTimer.unref();

  const handler: express.RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/health' ||
      req.path === '/api/health' ||
      req.path === '/announcements/stream' ||
      req.path === '/api/announcements/stream' ||
      req.path === '/security/events' ||
      req.path === '/api/security/events'
    ) {
      next();
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const isAi = req.path.startsWith('/ai') || req.path.startsWith('/api/ai');
    const isExec =
      req.path === '/compile' ||
      req.path === '/run' ||
      req.path === '/assembly' ||
      req.path === '/api/compile' ||
      req.path === '/api/run' ||
      req.path === '/api/assembly';

    const maxRequests = config.publicCloudMode
      ? isAi
        ? 30
        : isExec
          ? 40
          : 120
      : 1000;

    const bucketKey = `${clientIp}:${isAi ? 'ai' : isExec ? 'exec' : 'gen'}`;
    const now = Date.now();
    const existing = buckets.get(bucketKey);

    if (!existing || existing.resetAt <= now) {
      if (existing) {
        buckets.delete(bucketKey);
      } else if (buckets.size >= MAX_RATE_BUCKETS) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAt <= now) buckets.delete(k);
        }
        if (buckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) buckets.delete(oldestKey);
        }
      }
      buckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };

  return {
    handler,
    dispose: () => {
      clearInterval(cleanupTimer);
      buckets.clear();
    },
  };
}

function createUnlockRateLimiter(): {
  handler: express.RequestHandler;
  dispose: () => void;
} {
  const buckets = new Map<string, RateBucket>();
  const windowMs = 15 * 60_000; // 15 minutes
  const maxAttempts = 10;

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, 60_000);
  cleanupTimer.unref();

  const handler: express.RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = buckets.get(clientIp);

    if (!existing || existing.resetAt <= now) {
      if (existing) {
        buckets.delete(clientIp);
      } else if (buckets.size >= MAX_RATE_BUCKETS) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAt <= now) buckets.delete(k);
        }
        if (buckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) buckets.delete(oldestKey);
        }
      }
      buckets.set(clientIp, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        ok: false,
        unlocked: false,
        required: true,
        error: `Too many unlock attempts. Please retry in ${retryAfterSec}s.`,
      } satisfies AdminUnlockStatusResponse);
      return;
    }

    next();
  };

  return {
    handler,
    dispose: () => {
      clearInterval(cleanupTimer);
      buckets.clear();
    },
  };
}

function createSimpleRateLimiter(maxRequests: number, windowMs = 60_000): {
  handler: express.RequestHandler;
  dispose: () => void;
} {
  const buckets = new Map<string, RateBucket>();
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, 60_000);
  cleanupTimer.unref();

  const handler: express.RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = buckets.get(clientIp);

    if (!existing || existing.resetAt <= now) {
      if (existing) {
        buckets.delete(clientIp);
      } else if (buckets.size >= MAX_RATE_BUCKETS) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAt <= now) buckets.delete(k);
        }
        if (buckets.size >= MAX_RATE_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) buckets.delete(oldestKey);
        }
      }
      buckets.set(clientIp, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };

  return {
    handler,
    dispose: () => {
      clearInterval(cleanupTimer);
      buckets.clear();
    },
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  return token.length > 0 && token.length <= 8192 ? token : null;
}

function checkAnnouncementOrigin(req: Request, res: Response, config: FullServerConfig): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!origin) return true;
  const trustProxy = shouldTrustProxy(config);
  if (
    isRequestOriginAllowed(
      origin,
      req.headers.host,
      config.allowedOrigins,
      trustProxy ? req.headers['x-forwarded-host'] : undefined,
      { trustProxy, isSecure: isSecureRequest(req, trustProxy) }
    )
  ) {
    return true;
  }
  res.status(403).json({ error: 'Origin not allowed by CORS policy', code: 'CORS_DENIED' });
  return false;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function isSecureRequest(
  req: Pick<http.IncomingMessage, 'headers' | 'socket'> & { secure?: boolean },
  trustProxy: boolean
): boolean {
  if (req.secure === true) return true;
  const encrypted = (req.socket as { encrypted?: boolean } | undefined)?.encrypted;
  if (encrypted === true) return true;
  if (!trustProxy) return false;
  const rawProto = req.headers['x-forwarded-proto'];
  const joined = Array.isArray(rawProto) ? rawProto.join(',') : rawProto;
  const rightmostProto = joined
    ?.split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .at(-1);
  return rightmostProto === 'https';
}

function buildDefaultCsp(
  publicCloudMode: boolean,
  publicAppUrl?: string,
  allowedOrigins?: string[]
): string {
  const extraOrigins = new Set<string>();
  const addOrigin = (raw: string | undefined) => {
    if (!raw || raw.includes('*')) return;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:') {
        extraOrigins.add(parsed.origin);
        extraOrigins.add(`wss://${parsed.host}`);
      } else if (parsed.protocol === 'http:' && !publicCloudMode) {
        extraOrigins.add(parsed.origin);
        extraOrigins.add(`ws://${parsed.host}`);
      }
    } catch {
      // ignore invalid origin
    }
  };
  addOrigin(publicAppUrl);
  for (const origin of allowedOrigins ?? []) {
    addOrigin(origin);
  }

  const connectSources = [
    "'self'",
    ...Array.from(extraOrigins),
    'https://*.googleapis.com',
    'https://*.firebaseio.com',
    'wss://*.firebaseio.com',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://firestore.googleapis.com',
    'https://generativelanguage.googleapis.com',
    'https://api.anthropic.com',
    'https://api.openai.com',
    ...(publicCloudMode
      ? []
      : [
          'http://127.0.0.1:*',
          'http://localhost:*',
          'ws://127.0.0.1:*',
          'ws://localhost:*',
        ]),
  ].join(' ');

  return (
    [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval' blob: https://apis.google.com",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https://lh3.googleusercontent.com https://www.google.com",
      "worker-src 'self' blob:",
      "frame-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com",
      `connect-src ${connectSources}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ') + ';'
  );
}

function sendSecurityActionHtml(res: Response, statusCode: number, html: string): void {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', SECURITY_ACTION_HTML_CSP);
  res.status(statusCode).type('html').send(html);
}

function buildAdminUnlockCookie(token: string, maxAgeSec: number, secure: boolean): string {
  const parts = [
    `${ADMIN_UNLOCK_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
  ];
  if (maxAgeSec <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function isAdminUnlockedForRequest(req: Request, config: ServerConfig): boolean {
  if (!isAdminKeyLockRequired(config)) return true;
  if (!config.adminSessionSecret) return false;
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[ADMIN_UNLOCK_COOKIE_NAME];
  return verifyAdminUnlockToken(token, config.adminSessionSecret).valid;
}

const OWNER_BYPASS_COOKIE_NAME = 'cpp_owner_bypass';
const OWNER_BYPASS_TTL_SEC = 3600;

function signOwnerBypassToken(secret: string, nowSec: number = Math.floor(Date.now() / 1000)): string {
  const exp = nowSec + OWNER_BYPASS_TTL_SEC;
  const payload = `owner.${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
  return `${payload}.${sig}`;
}

function verifyOwnerBypassToken(token: string | undefined, secret: string): boolean {
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'owner') return false;
  const exp = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(parts[2], 'base64url');
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function buildOwnerBypassCookie(token: string, maxAgeSec: number, secure: boolean): string {
  const parts = [
    `${OWNER_BYPASS_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
  ];
  if (maxAgeSec <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function isOwnerBypassCookieValid(
  req: http.IncomingMessage,
  config: { securityActionSecret: string }
): boolean {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[OWNER_BYPASS_COOKIE_NAME];
  return verifyOwnerBypassToken(token, config.securityActionSecret);
}

function extractAiAuthHeaders(req: Request): AiRequestAuthHeaders {
  return {
    providerApiKey: req.header('x-provider-api-key'),
    geminiApiKey: req.header('x-gemini-api-key'),
    anthropicApiKey: req.header('x-anthropic-api-key'),
    openaiApiKey: req.header('x-openai-api-key'),
  };
}

function extractWildcardFilePath(req: Request): string {
  const queryPath = typeof req.query.path === 'string' ? req.query.path : undefined;
  if (queryPath) return queryPath;
  const bodyPath =
    typeof req.body?.path === 'string'
      ? req.body.path
      : typeof req.body?.name === 'string'
        ? req.body.name
        : undefined;
  if (bodyPath) return bodyPath;

  const prefix = '/api/workspace/files/';
  try {
    if (req.path.startsWith(prefix)) {
      const rawTail = req.path.slice(prefix.length);
      return decodeURIComponent(rawTail);
    }
    const paramZero = (req.params as Record<string, string | undefined>)['0'];
    return paramZero ? decodeURIComponent(paramZero) : '';
  } catch {
    throw new WorkspacePathError('Invalid encoded file path');
  }
}

function isValidFilesArray(files: unknown): files is WorkspaceFileInput[] {
  if (!Array.isArray(files) || files.length > MAX_FILES_PER_REQUEST) {
    return false;
  }
  for (const item of files) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof (item as { name?: unknown }).name !== 'string' ||
      typeof (item as { content?: unknown }).content !== 'string'
    ) {
      return false;
    }
  }
  return true;
}

function isValidBreakpointsArray(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length > 256) return false;
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1 || item > 1_000_000) {
      return false;
    }
  }
  return true;
}

function validateRunCompilerFlags(request: RunRequest): string | null {
  if (
    request.extraFlags === undefined &&
    request.optimization === undefined &&
    request.sanitizer === undefined &&
    request.warningsAsErrors === undefined
  ) {
    return null;
  }
  if (request.extraFlags !== undefined && !Array.isArray(request.extraFlags)) {
    return 'Invalid extraFlags: string array expected.';
  }
  try {
    resolveCppRunFlags(request);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Invalid compiler flags.';
  }
}

function isValidRunPayload(body: unknown): body is RunRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const candidate = body as Partial<RunRequest>;
  return (
    typeof candidate.language === 'string' &&
    isValidFilesArray(candidate.files) &&
    typeof candidate.entryFile === 'string' &&
    candidate.entryFile.length > 0 &&
    (candidate.stdin === undefined || typeof candidate.stdin === 'string')
  );
}

function sendWsJson(ws: WebSocket, payload: ExecWsServerMessage | DebugWsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isWebSocketOriginAllowed(req: http.IncomingMessage, config: ServerConfig): boolean {
  const origin = req.headers.origin;
  if (origin !== undefined) {
    const trustProxy = shouldTrustProxy(config);
    return isRequestOriginAllowed(
      origin,
      req.headers.host,
      config.allowedOrigins,
      trustProxy ? req.headers['x-forwarded-host'] : undefined,
      { trustProxy, isSecure: isSecureRequest(req, trustProxy) }
    );
  }

  // Non-browser clients (e.g. Node `ws` integration tests) omit Origin;
  // permit only when local dev or loopback socket.
  return !config.publicCloudMode || isLoopbackAddress(req.socket.remoteAddress);
}

export interface CreateAppResult {
  app: Express;
  config: ServerConfig;
  workspaceService: WorkspaceService;
}

const appCleanupRegistry = new WeakMap<Express, () => void>();
const appMaintenanceRegistry = new WeakMap<Express, () => boolean>();

export function createApp(overrides?: Partial<FullServerConfig>): Express {
  const config = loadServerConfig(overrides);
  const workspaceService = createWorkspaceService({
    workspaceRoot: config.workspaceRoot,
    publicCloudMode: config.publicCloudMode,
  });
  const documentVaultService = createDocumentVaultService({
    workspaceRoot: config.workspaceRoot,
    publicCloudMode: config.publicCloudMode,
  });

  const app = express();
  app.disable('x-powered-by');
  const trustProxyHops = getTrustProxyHops(config);
  const trustProxy = trustProxyHops > 0;
  if (trustProxy) {
    app.set('trust proxy', trustProxyHops);
  }

  // ---------------------------------------------------------------------------
  // HTTP Security Headers Middleware (BEFORE CORS, rate-limiting, and routes)
  // ---------------------------------------------------------------------------
  const defaultCsp = buildDefaultCsp(
    config.publicCloudMode,
    config.publicAppUrl,
    config.allowedOrigins
  );
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', defaultCsp);
    if (isSecureRequest(req, trustProxy)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(
    cors((req, callback) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const baseOptions = {
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: [
          'Content-Type',
          'Authorization',
          'x-provider-api-key',
          'x-gemini-api-key',
          'x-anthropic-api-key',
          'x-openai-api-key',
          'x-document-name',
          'x-document-folder',
        ],
      };
      if (!origin) {
        callback(null, { ...baseOptions, origin: true });
        return;
      }
      if (
        isRequestOriginAllowed(
          origin,
          req.headers.host,
          config.allowedOrigins,
          trustProxy ? req.headers['x-forwarded-host'] : undefined,
          { trustProxy, isSecure: isSecureRequest(req, trustProxy) }
        )
      ) {
        callback(null, { ...baseOptions, origin: true });
        return;
      }
      callback(new Error('CORS_ORIGIN_DENIED'));
    })
  );

  const defaultJsonParser = express.json({ limit: '2mb' });
  const r2BackupJsonParser = express.json({ limit: '21mb' });
  const documentRawParser = express.raw({
    type: [
      'application/pdf',
      'application/octet-stream',
      'image/*',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/*',
    ],
    limit: '26mb',
  });
  app.use((req, res, next) => {
    if (
      (req.method === 'POST' && req.path === '/api/storage/r2/backups') ||
      (req.method === 'POST' && req.path === '/api/workspace/documents')
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  const rateLimiter = createRateLimiter(config);
  const unlockRateLimiter = createUnlockRateLimiter();
  const announcementStreamLimiter = createSimpleRateLimiter(60, 60_000);
  const announcementWriteLimiter = createSimpleRateLimiter(20, 60_000);
  const securityAlertLimiter = createSimpleRateLimiter(15, 60_000);
  const securityActionLimiter = createSimpleRateLimiter(30, 60_000);
  const driveImportLimiter = createSimpleRateLimiter(10, 60_000);
  const repairAgentLimiter = createSimpleRateLimiter(10, 60_000);
  const r2ReadLimiter = createSimpleRateLimiter(30, 60_000);
  const r2WriteLimiter = createSimpleRateLimiter(10, 60_000);
  const r2Storage = createR2StorageService();
  const announcementHub = createAnnouncementHub({
    dataFilePath: process.env.ANNOUNCEMENTS_DATA_FILE?.trim() || undefined,
    maintenanceFilePath:
      process.env.MAINTENANCE_DATA_FILE?.trim() ||
      (!process.env.VITEST ? path.join(process.cwd(), '.runtime', 'maintenance.json') : undefined),
  });
  if (!process.env.VITEST) {
    if (r2Storage.isConfigured()) {
      void r2Storage
        .readSystemAnnouncements()
        .then((items) => {
          if (items && items.length > 0) {
            announcementHub.restore(items);
          }
        })
        .catch(() => {});
      void r2Storage
        .readSystemMaintenance()
        .then((persistedState) => {
          if (!persistedState) return;
          const current = announcementHub.getMaintenance();
          // Cloud state (Backblaze B2) wins across container rebuilds unless local disk is strictly newer
          if (persistedState.updatedAt >= current.updatedAt) {
            announcementHub.setMaintenance(persistedState);
          }
        })
        .catch(() => {});
    }
    if (config.firebaseProjectId) {
      void announcementHub.hydrateFromFirestore(config.firebaseProjectId).catch(() => {});
    }
  }
  const securityRegistry = createSecurityAlertRegistry();
  const firebaseTokenVerifier = createFirebaseTokenVerifier();
  const forumBundle = createForumRouter({
    publicCloudMode: config.publicCloudMode,
    ownerConfig: config,
    firebaseTokenVerifier,
  });
  const announcementKeepaliveTimer = setInterval(() => {
    announcementHub.broadcastKeepalive();
    securityRegistry.broadcastKeepalive();
  }, SSE_KEEPALIVE_MS);
  announcementKeepaliveTimer.unref();

  let activeDriveImports = 0;
  let activeRepairAgents = 0;
  let activeR2Transfers = 0;

  app.use('/api', rateLimiter.handler);
  app.use('/api/forum', forumBundle.router);
  appMaintenanceRegistry.set(app, () => announcementHub.getMaintenance().enabled);
  appCleanupRegistry.set(app, () => {
    clearInterval(announcementKeepaliveTimer);
    rateLimiter.dispose();
    unlockRateLimiter.dispose();
    announcementStreamLimiter.dispose();
    announcementWriteLimiter.dispose();
    securityAlertLimiter.dispose();
    securityActionLimiter.dispose();
    driveImportLimiter.dispose();
    repairAgentLimiter.dispose();
    r2ReadLimiter.dispose();
    r2WriteLimiter.dispose();
    announcementHub.dispose();
    securityRegistry.dispose();
    forumBundle.dispose();
  });

  // ---------------------------------------------------------------------------
  // Health & Capabilities
  // ---------------------------------------------------------------------------

  const handleHealth = (_req: Request, res: Response) => {
    res.json({
      ok: true,
      status: 'ok',
      hostingMode: config.hostingMode,
      publicCloudMode: config.publicCloudMode,
      uptimeSec: Math.floor(process.uptime()),
      timestamp: Date.now(),
    });
  };

  app.get('/api/health', handleHealth);
  app.get('/health', handleHealth);

  // ---------------------------------------------------------------------------
  // Render-Only Live Announcements (Server-Verified RS256 Google ID Token)
  // ---------------------------------------------------------------------------

  const requireOwnerGoogleAuth = async (req: Request, res: Response): Promise<string | null> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId);
    if (!verified.ok) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return null;
    }
    if (!isConfiguredOwner(verified, config)) {
      res.status(403).json({ error: 'Not authorized to manage announcements.' });
      return null;
    }
    return token;
  };

  app.get('/api/announcements/active', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAnnouncementOrigin(req, res, config)) return;
    res.json({ announcements: announcementHub.getActive() });
  });

  app.get('/api/announcements/stream', announcementStreamLimiter.handler, (req, res) => {
    if (!checkAnnouncementOrigin(req, res, config)) return;
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (
      announcementHub.getClientCount() >= MAX_SSE_CLIENTS_GLOBAL ||
      announcementHub.getClientCountForIp(clientIp) >= MAX_SSE_CLIENTS_PER_IP
    ) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(429).json({ error: 'Too many active announcement streams.' });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const accepted = announcementHub.addClient(clientIp, res);
    if (!accepted && !res.writableEnded) {
      res.end();
    }
  });

  app.get(
    '/api/announcements/capabilities',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const secureCookie = isSecureRequest(req, trustProxy);
      const token = extractBearerToken(req);
      if (!token) {
        res.setHeader('Set-Cookie', buildOwnerBypassCookie('', 0, secureCookie));
        res.json({ canAnnounce: false });
        return;
      }
      const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId);
      const canAnnounce = verified.ok && isConfiguredOwner(verified, config);
      if (canAnnounce) {
        res.setHeader(
          'Set-Cookie',
          buildOwnerBypassCookie(
            signOwnerBypassToken(config.securityActionSecret),
            OWNER_BYPASS_TTL_SEC,
            secureCookie
          )
        );
      } else {
        res.setHeader('Set-Cookie', buildOwnerBypassCookie('', 0, secureCookie));
        // Operator-only diagnostic (server logs): generic reason, never the token, email, or UID.
        const ownerConfigured = Boolean(config.ownerGoogleEmail || config.ownerFirebaseUid);
        console.warn(
          `[announcements] capabilities denied: ${
            verified.ok ? 'signed-in identity is not the configured owner' : `token rejected (${verified.reason})`
          }; ownerConfigured=${ownerConfigured}; projectIdConfigured=${Boolean(config.firebaseProjectId)}`
        );
      }
      res.json({ canAnnounce });
    })
  );

  app.post(
    '/api/announcements',
    announcementWriteLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const idToken = await requireOwnerGoogleAuth(req, res);
      if (!idToken) return;
      const validated = validateAnnouncementDraft(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const result = announcementHub.publish(validated.draft);
      if (!result.ok) {
        res.status(409).json({ error: result.error });
        return;
      }
      if (!process.env.VITEST) {
        if (r2Storage.isConfigured()) {
          void r2Storage.writeSystemAnnouncements(result.announcements).catch(() => {});
        }
        if (config.firebaseProjectId) {
          void syncAnnouncementToFirestore(
            config.firebaseProjectId,
            idToken,
            result.announcement
          ).catch(() => {});
        }
      }
      res.status(200).json({
        announcement: result.announcement,
        announcements: result.announcements,
      });
    })
  );

  app.post(
    '/api/announcements/restore',
    announcementWriteLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const idToken = await requireOwnerGoogleAuth(req, res);
      if (!idToken) return;
      const rawItems = Array.isArray(req.body)
        ? req.body
        : Array.isArray(req.body?.announcements)
          ? req.body.announcements
          : null;
      if (!rawItems) {
        res.status(400).json({ error: 'Expected an announcements array.' });
        return;
      }
      const result = announcementHub.restore(rawItems);
      if (result.restored > 0 && !process.env.VITEST) {
        if (r2Storage.isConfigured()) {
          void r2Storage.writeSystemAnnouncements(result.announcements).catch(() => {});
        }
        if (config.firebaseProjectId) {
          for (const item of result.announcements) {
            void syncAnnouncementToFirestore(config.firebaseProjectId, idToken, item).catch(() => {});
          }
        }
      }
      res.status(200).json({
        ok: true,
        restored: result.restored,
        announcements: result.announcements,
      });
    })
  );

  app.delete(
    '/api/announcements/:id',
    announcementWriteLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const idToken = await requireOwnerGoogleAuth(req, res);
      if (!idToken) return;
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
        res.status(400).json({ error: 'Invalid announcement id.' });
        return;
      }
      const removed = announcementHub.remove(id);
      if (!removed) {
        res.status(404).json({ error: 'Announcement not found.' });
        return;
      }
      const nextActive = announcementHub.getActive();
      if (!process.env.VITEST) {
        if (r2Storage.isConfigured()) {
          void r2Storage.writeSystemAnnouncements(nextActive).catch(() => {});
        }
        if (config.firebaseProjectId) {
          void deleteAnnouncementFromFirestore(config.firebaseProjectId, idToken, id).catch(() => {});
        }
      }
      res.status(200).json({ ok: true, announcements: nextActive });
    })
  );

  app.delete(
    '/api/announcements',
    announcementWriteLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const idToken = await requireOwnerGoogleAuth(req, res);
      if (!idToken) return;
      const prevIds = announcementHub.getActive().map((a) => a.id);
      announcementHub.clear();
      if (!process.env.VITEST) {
        if (r2Storage.isConfigured()) {
          void r2Storage.writeSystemAnnouncements([]).catch(() => {});
        }
        if (config.firebaseProjectId) {
          void clearAnnouncementsInFirestore(config.firebaseProjectId, idToken, prevIds).catch(
            () => {}
          );
        }
      }
      res.status(200).json({ ok: true, announcements: [] });
    })
  );

  // ---------------------------------------------------------------------------
  // Persistent Site Maintenance Mode (Owner-Only Toggle, B2 + Disk Persistence)
  // ---------------------------------------------------------------------------

  app.get('/api/maintenance/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAnnouncementOrigin(req, res, config)) return;
    res.json({ maintenance: announcementHub.getMaintenance() });
  });

  app.put(
    '/api/maintenance',
    announcementWriteLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const idToken = await requireOwnerGoogleAuth(req, res);
      if (!idToken) return;
      const validated = validateMaintenanceUpdate(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const { state, persistedToDisk } = announcementHub.setMaintenance({
        enabled: validated.draft.enabled,
        message: validated.draft.message,
      });
      let persistedToCloud = false;
      if (!process.env.VITEST && r2Storage.isConfigured()) {
        persistedToCloud = await r2Storage.writeSystemMaintenance(state);
      }
      res.setHeader(
        'Set-Cookie',
        buildOwnerBypassCookie(
          signOwnerBypassToken(config.securityActionSecret),
          OWNER_BYPASS_TTL_SEC,
          isSecureRequest(req, trustProxy)
        )
      );
      res.status(200).json({
        maintenance: state,
        persisted: {
          disk: persistedToDisk,
          cloud: persistedToCloud,
          cloudConfigured: r2Storage.isConfigured(),
        },
      });
    })
  );

  // Enforce site maintenance mode across compute/AI/workspace/storage APIs for non-owners.
  // Health, capabilities, announcements, maintenance, and security endpoints remain open
  // so Render health checks pass and the owner can always sign in and turn maintenance off.
  app.use('/api', async (req, res, next) => {
    const maintenance = announcementHub.getMaintenance();
    if (!maintenance.enabled) {
      next();
      return;
    }
    const subPath = req.path || '';
    if (
      subPath === '/health' ||
      subPath === '/capabilities' ||
      subPath.startsWith('/announcements') ||
      subPath.startsWith('/maintenance') ||
      subPath.startsWith('/security')
    ) {
      next();
      return;
    }
    if (isOwnerBypassCookieValid(req, config)) {
      next();
      return;
    }
    const token = extractBearerToken(req);
    if (token) {
      try {
        const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId);
        if (verified.ok && isConfiguredOwner(verified, config)) {
          next();
          return;
        }
      } catch {
        // Fall through to 503 maintenance response
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({
      error: maintenance.message,
      code: 'SITE_UNDER_MAINTENANCE',
      maintenance,
    });
  });

  // ---------------------------------------------------------------------------
  // Device Security Alerts (Gmail Login Alerts & Remote Session Revocation)
  // ---------------------------------------------------------------------------

  const requireVerifiedFirebaseUser = async (
    req: Request,
    res: Response
  ): Promise<{ uid: string; email: string } | null> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId, {
      requireGoogleProvider: false,
      requireVerifiedEmail: true,
    });
    if (!verified.ok) {
      if (verified.reason === 'email_not_verified') {
        res.status(403).json({
          error: 'Email verification is required to access this service.',
          code: 'EMAIL_NOT_VERIFIED',
        });
        return null;
      }
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return null;
    }
    return { uid: verified.uid, email: verified.email };
  };

  const resolvePublicBaseUrl = (req: Request): string => {
    if (config.publicAppUrl) return config.publicAppUrl;
    const proto = isSecureRequest(req, trustProxy) ? 'https' : 'http';
    const rawForwarded = Array.isArray(req.headers['x-forwarded-host'])
      ? req.headers['x-forwarded-host'].join(',')
      : req.headers['x-forwarded-host'];
    const rightmostForwarded = trustProxy
      ? rawForwarded
          ?.split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .at(-1)
      : undefined;
    const candidateHost =
      rightmostForwarded || (typeof req.headers.host === 'string' ? req.headers.host.trim() : '');
    if (candidateHost && !/[\s/@\\*?#\u0000-\u001f\u007f]/.test(candidateHost)) {
      const candidateUrl = `${proto}://${candidateHost}`.replace(/\/+$/, '');
      if (isAllowedOrigin(candidateUrl, config.allowedOrigins)) {
        return candidateUrl;
      }
    }
    const safeAllowed = config.allowedOrigins.find(
      (origin) =>
        (origin.startsWith('https://') || origin.startsWith('http://')) && !origin.includes('*')
    );
    return (safeAllowed || `http://127.0.0.1:${config.port}`).replace(/\/+$/, '');
  };

  app.get(
    '/api/security/status',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const mail = getEmailTransportStatus();
      const token = extractBearerToken(req);
      let isAuthenticated = false;
      if (token && config.firebaseProjectId) {
        const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId, {
          requireGoogleProvider: false,
          requireVerifiedEmail: true,
        });
        isAuthenticated = verified.ok;
      }
      res.json({
        emailConfigured: mail.configured,
        ...(isAuthenticated ? { emailProvider: mail.provider } : {}),
        firebaseProjectConfigured: Boolean(config.firebaseProjectId),
      });
    })
  );

  app.post(
    '/api/security/login-alert',
    securityAlertLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;

      const deviceId = sanitizeSecurityHeaderField(req.body?.deviceId, 128, '');
      const sessionId = sanitizeSecurityHeaderField(req.body?.sessionId, 128, '');
      const alertId = sanitizeSecurityHeaderField(req.body?.alertId, 128, crypto.randomUUID());
      const deviceLabel = sanitizeSecurityHeaderField(req.body?.deviceLabel, 128, 'New Device');
      const platform = sanitizeSecurityHeaderField(req.body?.platform, 64, 'Web');
      const userAgentSummary = sanitizeSecurityHeaderField(
        req.body?.userAgentSummary,
        256,
        platform
      );

      if (!deviceId || !sessionId) {
        res.status(400).json({ error: 'deviceId and sessionId are required.' });
        return;
      }

      const ipMasked = maskClientIp(req.ip || req.socket.remoteAddress);

      if (securityRegistry.hasSentAlertForSession(user.uid, deviceId, sessionId)) {
        res.json({
          ok: true,
          emailSent: false,
          deduplicated: true,
          provider: getEmailTransportStatus().provider,
          ipMasked,
        });
        return;
      }

      const quota = securityRegistry.checkEmailQuota(user.uid, user.email);
      if (!quota.allowed) {
        const retryAfter = quota.retryAfterSeconds ?? 60;
        res.setHeader('Retry-After', String(retryAfter));
        res.status(429).json({
          ok: false,
          error: 'Security alert email quota exceeded. Please try again later.',
          code: 'EMAIL_QUOTA_EXCEEDED',
          retryAfterSeconds: retryAfter,
        });
        return;
      }

      const baseUrl = resolvePublicBaseUrl(req);
      const revokeToken = createSecurityActionToken(
        {
          uid: user.uid,
          deviceId,
          sessionId,
          alertId,
          deviceLabel,
          platform,
          action: 'revoke',
        },
        config.securityActionSecret
      );
      const approveToken = createSecurityActionToken(
        {
          uid: user.uid,
          deviceId,
          sessionId,
          alertId,
          deviceLabel,
          platform,
          action: 'approve',
        },
        config.securityActionSecret
      );

      const revokeUrl = `${baseUrl}/api/security/action?token=${encodeURIComponent(revokeToken)}`;
      const approveUrl = `${baseUrl}/api/security/action?token=${encodeURIComponent(approveToken)}`;
      const accountUrl = `${baseUrl}/?openSettings=account`;

      const mailResult = await sendNewDeviceAlertEmail({
        toEmail: user.email,
        deviceLabel,
        platform,
        userAgentSummary,
        ipMasked,
        signedInAtMs: Date.now(),
        revokeUrl,
        approveUrl,
        accountUrl,
      });

      securityRegistry.recordEmailSent(user.uid, user.email);
      if (mailResult.sent) {
        securityRegistry.markAlertSentForSession(user.uid, deviceId, sessionId);
      }

      res.json({
        ok: true,
        emailSent: mailResult.sent,
        provider: mailResult.provider,
        ...(mailResult.reason ? { reason: redactSecrets(mailResult.reason) } : {}),
        ipMasked,
      });
    })
  );

  app.get('/api/security/action', securityActionLimiter.handler, (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const appUrl = resolvePublicBaseUrl(req);
    const verified = verifySecurityActionToken(token, config.securityActionSecret);
    if (!verified.ok) {
      const msg =
        verified.reason === 'expired'
          ? 'This security link has expired (links are valid for 24 hours). Open Settings -> Account to manage your active devices.'
          : 'This security link is invalid or malformed. Open Settings -> Account to manage your active devices.';
      sendSecurityActionHtml(
        res,
        400,
        renderActionResultHtml({ ok: false, title: 'Link Unavailable', message: msg, appUrl })
      );
      return;
    }

    if (securityRegistry.isNonceConsumed(verified.payload.nonce)) {
      sendSecurityActionHtml(
        res,
        200,
        renderActionResultHtml({
          ok: true,
          title: 'Action Already Completed',
          message: 'This security action has already been processed.',
          appUrl,
        })
      );
      return;
    }

    sendSecurityActionHtml(
      res,
      200,
      renderActionConfirmHtml({ token, payload: verified.payload, appUrl })
    );
  });

  app.post('/api/security/action', securityActionLimiter.handler, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const appUrl = resolvePublicBaseUrl(req);
    const wantsJson = Boolean(req.headers.accept?.includes('application/json'));
    const verified = verifySecurityActionToken(token, config.securityActionSecret);
    if (!verified.ok) {
      const msg =
        verified.reason === 'expired'
          ? 'This security link has expired.'
          : 'This security link is invalid.';
      if (wantsJson) {
        res.status(400).json({ ok: false, error: msg });
        return;
      }
      sendSecurityActionHtml(
        res,
        400,
        renderActionResultHtml({ ok: false, title: 'Link Unavailable', message: msg, appUrl })
      );
      return;
    }

    const { payload } = verified;
    if (securityRegistry.isNonceConsumed(payload.nonce)) {
      const msg = 'This security action has already been completed.';
      if (wantsJson) {
        res.status(200).json({ ok: true, alreadyCompleted: true, action: payload.action });
        return;
      }
      sendSecurityActionHtml(
        res,
        200,
        renderActionResultHtml({ ok: true, title: 'Already Completed', message: msg, appUrl })
      );
      return;
    }

    securityRegistry.consumeNonce(payload.nonce, payload.exp, payload.uid);
    const recorded = securityRegistry.recordDecision({
      uid: payload.uid,
      deviceId: payload.deviceId,
      sessionId: payload.sessionId,
      alertId: payload.alertId,
      action: payload.action,
      decidedAt: Date.now(),
      decidedBy: 'email_action',
    });

    if (!recorded && payload.action === 'approve') {
      const msg = 'This device or session has already been revoked and cannot be re-approved.';
      if (wantsJson) {
        res.status(409).json({ ok: false, error: msg, code: 'SESSION_ALREADY_REVOKED' });
        return;
      }
      sendSecurityActionHtml(
        res,
        409,
        renderActionResultHtml({ ok: false, title: 'Session Already Revoked', message: msg, appUrl })
      );
      return;
    }

    const isRevoke = payload.action === 'revoke';
    const title = isRevoke ? 'Device Logged Out' : 'Device Kept Signed In';
    const message = isRevoke
      ? `${payload.deviceLabel} (${payload.platform}) has been revoked and signed out immediately.`
      : `${payload.deviceLabel} (${payload.platform}) has been marked as trusted and will stay signed in.`;

    if (wantsJson) {
      res.status(200).json({ ok: true, action: payload.action, deviceId: payload.deviceId });
      return;
    }
    sendSecurityActionHtml(res, 200, renderActionResultHtml({ ok: true, title, message, appUrl }));
  });

  app.post(
    '/api/security/revoke-device',
    securityActionLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      const deviceId = sanitizeSecurityHeaderField(req.body?.deviceId, 128, '');
      const sessionId = sanitizeSecurityHeaderField(req.body?.sessionId, 128, '');
      const alertId = sanitizeSecurityHeaderField(req.body?.alertId, 128, '');
      if (!deviceId) {
        res.status(400).json({ error: 'deviceId is required.' });
        return;
      }
      securityRegistry.recordDecision({
        uid: user.uid,
        deviceId,
        sessionId: sessionId || '*',
        alertId,
        action: 'revoke',
        decidedAt: Date.now(),
        decidedBy: 'device_action',
      });
      res.json({ ok: true, deviceId });
    })
  );

  app.post(
    '/api/security/approve-device',
    securityActionLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      const deviceId = sanitizeSecurityHeaderField(req.body?.deviceId, 128, '');
      const sessionId = sanitizeSecurityHeaderField(req.body?.sessionId, 128, '');
      const alertId = sanitizeSecurityHeaderField(req.body?.alertId, 128, '');
      if (!deviceId) {
        res.status(400).json({ error: 'deviceId is required.' });
        return;
      }
      const targetSessionId = sessionId || '*';
      if (securityRegistry.isRevoked(user.uid, deviceId, targetSessionId)) {
        res.status(409).json({
          ok: false,
          error: 'Cannot approve a device or session that has already been revoked.',
          code: 'SESSION_ALREADY_REVOKED',
        });
        return;
      }
      const recorded = securityRegistry.recordDecision({
        uid: user.uid,
        deviceId,
        sessionId: targetSessionId,
        alertId,
        action: 'approve',
        decidedAt: Date.now(),
        decidedBy: 'device_action',
      });
      if (!recorded) {
        res.status(409).json({
          ok: false,
          error: 'Cannot approve a device or session that has already been revoked.',
          code: 'SESSION_ALREADY_REVOKED',
        });
        return;
      }
      res.json({ ok: true, deviceId });
    })
  );

  app.get(
    '/api/security/session-status',
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim().slice(0, 128) : '';
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim().slice(0, 128) : '';
      const exact = deviceId && sessionId ? securityRegistry.getDecision(user.uid, deviceId, sessionId) : null;
      const wildcard = deviceId ? securityRegistry.getDecision(user.uid, deviceId, '*') : null;
      const allDecisions = securityRegistry.listDecisionsForUid(user.uid);
      res.json({
        decision: exact?.action === 'revoke' ? exact : wildcard?.action === 'revoke' ? wildcard : (exact ?? wildcard),
        allDecisions,
      });
    })
  );

  app.get(
    '/api/security/events',
    announcementStreamLimiter.handler,
    asyncHandler(async (req, res) => {
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim().slice(0, 128) : '';
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim().slice(0, 128) : '';
      if (!deviceId || !sessionId) {
        res.status(400).json({ error: 'deviceId and sessionId query params are required.' });
        return;
      }
      if (!securityRegistry.canAddSseClient(user.uid)) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(429).json({ error: 'Too many active security event streams.' });
        return;
      }

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const accepted = securityRegistry.addSseClient({
        uid: user.uid,
        deviceId,
        sessionId,
        res,
      });
      if (!accepted && !res.writableEnded) {
        res.end();
      }
    })
  );

  // ---------------------------------------------------------------------------
  // Backblaze B2 (Primary, No Card Required) / S3-Compatible Cloud Backups
  // ---------------------------------------------------------------------------
  const handleR2Error = (res: Response, err: unknown) => {
    if (err instanceof R2StorageError) {
      res.status(err.statusCode).json({
        error: redactSecrets(err.message),
        code: err.code,
      });
      return;
    }
    res.status(502).json({
      error: 'Cloud backup storage operation failed.',
      code: 'R2_STORAGE_ERROR',
    });
  };

  app.get(
    '/api/storage/r2/pool-usage',
    r2ReadLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      try {
        const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
        const usage = await r2Storage.getSharedPoolUsage(forceRefresh);
        res.json(usage);
      } catch (err) {
        handleR2Error(res, err);
      }
    })
  );

  app.get(
    '/api/storage/r2/status',
    r2ReadLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      try {
        const status = await r2Storage.getUserStatus(user.uid);
        res.json(status);
      } catch (err) {
        handleR2Error(res, err);
      }
    })
  );

  app.get(
    '/api/storage/r2/backups',
    r2ReadLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      try {
        const result = await r2Storage.listUserBackups(user.uid);
        res.json(result);
      } catch (err) {
        handleR2Error(res, err);
      }
    })
  );

  app.post(
    '/api/storage/r2/backups',
    r2WriteLimiter.handler,
    r2BackupJsonParser,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      if (activeR2Transfers >= 4) {
        res.status(429).json({
          error: 'Too many concurrent cloud storage transfers. Retry in a moment.',
          code: 'R2_BUSY',
        });
        return;
      }
      activeR2Transfers += 1;
      try {
        const body = (req.body ?? {}) as { label?: unknown; files?: unknown };
        const result = await r2Storage.createUserBackup(user.uid, {
          label: body.label,
          files: body.files,
        });
        res.status(201).json(result);
      } catch (err) {
        handleR2Error(res, err);
      } finally {
        activeR2Transfers = Math.max(0, activeR2Transfers - 1);
      }
    })
  );

  app.get(
    '/api/storage/r2/backups/:id',
    r2ReadLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      if (activeR2Transfers >= 4) {
        res.status(429).json({
          error: 'Too many concurrent cloud storage transfers. Retry in a moment.',
          code: 'R2_BUSY',
        });
        return;
      }
      activeR2Transfers += 1;
      try {
        const backupId = typeof req.params.id === 'string' ? req.params.id : '';
        const backup = await r2Storage.getUserBackup(user.uid, backupId);
        res.json({ backup });
      } catch (err) {
        handleR2Error(res, err);
      } finally {
        activeR2Transfers = Math.max(0, activeR2Transfers - 1);
      }
    })
  );

  app.delete(
    '/api/storage/r2/backups/:id',
    r2WriteLimiter.handler,
    asyncHandler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!checkAnnouncementOrigin(req, res, config)) return;
      const user = await requireVerifiedFirebaseUser(req, res);
      if (!user) return;
      try {
        const backupId = typeof req.params.id === 'string' ? req.params.id : '';
        const result = await r2Storage.deleteUserBackup(user.uid, backupId);
        res.json(result);
      } catch (err) {
        handleR2Error(res, err);
      }
    })
  );

  app.get(
    '/api/capabilities',
    asyncHandler(async (req, res) => {
      const requestedRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
      const forceRefresh = requestedRefresh && !config.publicCloudMode;
      const capabilities = await probeCapabilities(forceRefresh);
      res.json({
        ...capabilities,
        documentVault: documentVaultService.getCapabilities(),
        adminKeyLock: {
          required: false,
          unlocked: true,
          publicFreeGemini: true,
        },
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Workspace File API
  // ---------------------------------------------------------------------------

  app.get(
    '/api/workspace/files',
    asyncHandler(async (_req, res) => {
      const files = await workspaceService.listFiles();
      res.json({ files, readOnly: config.publicCloudMode });
    })
  );

  app.get(
    '/api/workspace/file',
    asyncHandler(async (req, res) => {
      const targetPath = typeof req.query.path === 'string' ? req.query.path : '';
      const file = await workspaceService.readFile(targetPath);
      res.json({ file });
    })
  );

  app.get(
    '/api/workspace/files/*',
    asyncHandler(async (req, res) => {
      const targetPath = extractWildcardFilePath(req);
      const file = await workspaceService.readFile(targetPath);
      res.json({ file });
    })
  );

  app.post(
    '/api/workspace/files',
    asyncHandler(async (req, res) => {
      const targetPath = extractWildcardFilePath(req);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const file = await workspaceService.writeFile(targetPath, content);
      res.status(201).json({ file });
    })
  );

  app.put(
    '/api/workspace/files',
    asyncHandler(async (req, res) => {
      const targetPath = extractWildcardFilePath(req);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const file = await workspaceService.writeFile(targetPath, content);
      res.json({ file });
    })
  );

  app.put(
    '/api/workspace/files/*',
    asyncHandler(async (req, res) => {
      const targetPath = extractWildcardFilePath(req);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const file = await workspaceService.writeFile(targetPath, content);
      res.json({ file });
    })
  );

  const handleRename = asyncHandler(async (req, res) => {
    const oldPath =
      typeof req.body?.oldPath === 'string'
        ? req.body.oldPath
        : typeof req.body?.from === 'string'
          ? req.body.from
          : '';
    const newPath =
      typeof req.body?.newPath === 'string'
        ? req.body.newPath
        : typeof req.body?.to === 'string'
          ? req.body.to
          : '';
    const file = await workspaceService.renameFile(oldPath, newPath);
    res.json({ file });
  });

  app.patch('/api/workspace/files/rename', handleRename);
  app.post('/api/workspace/rename', handleRename);

  const handleDelete = asyncHandler(async (req, res) => {
    const targetPath = extractWildcardFilePath(req);
    await workspaceService.deleteFile(targetPath);
    res.json({ deleted: true, path: targetPath });
  });

  app.delete('/api/workspace/files', handleDelete);
  app.delete('/api/workspace/files/*', handleDelete);

  // ---------------------------------------------------------------------------
  // Native Workspace Document Vault API (Binary PDFs, Images, DOCX, Notes)
  // ---------------------------------------------------------------------------

  const decodeHeaderComponent = (raw: string | undefined): string | null => {
    if (typeof raw !== 'string') return null;
    try {
      return decodeURIComponent(raw.trim());
    } catch {
      return null;
    }
  };

  app.get(
    '/api/workspace/documents',
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const result = await documentVaultService.listDocuments();
      res.json(result);
    })
  );

  app.post(
    '/api/workspace/documents',
    documentRawParser,
    asyncHandler(async (req, res) => {
      const rawNameHeader = req.header('x-document-name');
      if (!rawNameHeader) {
        res.status(400).json({
          error: 'Missing X-Document-Name header.',
          code: 'DOCUMENT_INVALID_NAME',
        });
        return;
      }
      const decodedName = decodeHeaderComponent(rawNameHeader);
      if (!decodedName) {
        res.status(400).json({
          error: 'Malformed X-Document-Name header.',
          code: 'DOCUMENT_INVALID_NAME',
        });
        return;
      }

      const rawFolderHeader = req.header('x-document-folder');
      let decodedFolder: string | undefined;
      if (rawFolderHeader !== undefined) {
        const parsedFolder = decodeHeaderComponent(rawFolderHeader);
        if (parsedFolder === null) {
          res.status(400).json({
            error: 'Malformed X-Document-Folder header.',
            code: 'DOCUMENT_INVALID_FOLDER',
          });
          return;
        }
        decodedFolder = parsedFolder;
      }

      if (!Buffer.isBuffer(req.body)) {
        res.status(415).json({
          error: 'Unsupported Content-Type for binary document upload.',
          code: 'DOCUMENT_UNSUPPORTED_TYPE',
        });
        return;
      }

      const document = await documentVaultService.saveDocument(req.body, decodedName, {
        folder: decodedFolder,
      });
      res.status(201).json({ document });
    })
  );

  app.get(
    '/api/workspace/documents/:id/raw',
    asyncHandler(async (req, res) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const result = await documentVaultService.getDocumentStream(id);

      const asciiFallback = result.safeFileName
        .replace(/[^\x20-\x7e]/g, '_')
        .replace(/["\\;\r\n]/g, '_') || 'document';
      const encodedName = encodeURIComponent(result.safeFileName);

      res.setHeader('Content-Type', result.contentType);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
      );
      res.setHeader('Content-Length', String(result.contentLength));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=3600');

      const onClose = () => {
        if (!result.stream.destroyed) {
          result.stream.destroy();
        }
      };
      res.on('close', onClose);
      result.stream.on('error', () => {
        res.off('close', onClose);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to stream document.', code: 'DOCUMENT_STREAM_ERROR' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      result.stream.on('end', () => {
        res.off('close', onClose);
      });
      result.stream.pipe(res);
    })
  );

  app.patch(
    '/api/workspace/documents/:id',
    asyncHandler(async (req, res) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const body = (req.body ?? {}) as {
        name?: unknown;
        folder?: unknown;
        pageCount?: unknown;
      };
      const patch: { name?: string; folder?: string | null; pageCount?: number } = {};
      if (body.name !== undefined) {
        if (typeof body.name !== 'string') {
          res.status(400).json({ error: 'name must be a string.', code: 'DOCUMENT_INVALID_NAME' });
          return;
        }
        patch.name = body.name;
      }
      if (body.folder !== undefined) {
        if (body.folder !== null && typeof body.folder !== 'string') {
          res.status(400).json({
            error: 'folder must be a string or null.',
            code: 'DOCUMENT_INVALID_FOLDER',
          });
          return;
        }
        patch.folder = body.folder;
      }
      if (body.pageCount !== undefined) {
        if (typeof body.pageCount !== 'number') {
          res.status(400).json({
            error: 'pageCount must be a number.',
            code: 'DOCUMENT_INVALID_META',
          });
          return;
        }
        patch.pageCount = body.pageCount;
      }
      const document = await documentVaultService.updateDocumentMeta(id, patch);
      res.json({ document });
    })
  );

  app.delete(
    '/api/workspace/documents/:id',
    asyncHandler(async (req, res) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const result = await documentVaultService.deleteDocument(id);
      res.json(result);
    })
  );

  // ---------------------------------------------------------------------------
  // Compile, Run & Assembly Endpoints
  // ---------------------------------------------------------------------------

  app.post(
    '/api/compile',
    asyncHandler(async (req, res) => {
      if (!isValidRunPayload(req.body)) {
        res.status(400).json({
          error: `Invalid compile payload: language, files (max ${MAX_FILES_PER_REQUEST}), and entryFile required.`,
        });
        return;
      }
      const result = await checkLanguageSyntax(req.body);
      res.json(result);
    })
  );

  app.post(
    '/api/run',
    asyncHandler(async (req, res) => {
      if (!isValidRunPayload(req.body)) {
        res.status(400).json({
          error: `Invalid run payload: language, files (max ${MAX_FILES_PER_REQUEST}), and entryFile required.`,
        });
        return;
      }
      const flagError = validateRunCompilerFlags(req.body);
      if (flagError) {
        res.status(400).json({ error: flagError });
        return;
      }
      const result = await runLanguageBatch(req.body);
      res.json(result);
    })
  );

  app.post(
    '/api/assembly',
    asyncHandler(async (req, res) => {
      const body = req.body as {
        files?: WorkspaceFileInput[];
        entryFile?: string;
        standard?: CppStandard | CStandard;
        optimization?: 'O0' | 'O2';
        isC?: boolean;
        language?: SupportedLanguageId;
      };

      if (!isValidFilesArray(body?.files) || typeof body?.entryFile !== 'string' || !body.entryFile) {
        res.status(400).json({
          error: `Invalid assembly payload: files (max ${MAX_FILES_PER_REQUEST}) and entryFile required.`,
        });
        return;
      }

      const isC =
        body.isC ??
        (body.language === 'c' || body.entryFile.toLowerCase().endsWith('.c'));

      const asmResult: AssemblyResult = await compileSemaphore.run(() =>
        cppEngine.generateAssembly({
          files: body.files!,
          entryFile: body.entryFile!,
          standard: body.standard,
          optimization: body.optimization,
          isC,
        })
      );
      res.json(asmResult);
    })
  );

  // ---------------------------------------------------------------------------
  // Admin Key Unlock / Lock & AI Streaming (SSE) / Watchdog / Inline Predict
  // ---------------------------------------------------------------------------

  const publicGeminiRateBuckets = new Map<string, RateBucket>();
  const PUBLIC_GEMINI_WINDOW_MS = 15 * 60_000;
  const PUBLIC_GEMINI_MAX_REQUESTS = 20;
  const PAID_GEMINI_MODELS = new Set(['gemini-4-neon', 'gemini-4-carbon']);

  const consumePublicGeminiQuota = (req: Request, res: Response): boolean => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = publicGeminiRateBuckets.get(clientIp);
    if (!existing || existing.resetAt <= now) {
      if (publicGeminiRateBuckets.size >= MAX_RATE_BUCKETS) {
        for (const [k, b] of publicGeminiRateBuckets.entries()) {
          if (b.resetAt <= now) publicGeminiRateBuckets.delete(k);
        }
      }
      publicGeminiRateBuckets.set(clientIp, { count: 1, resetAt: now + PUBLIC_GEMINI_WINDOW_MS });
      return true;
    }
    if (existing.count >= PUBLIC_GEMINI_MAX_REQUESTS) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Free public Gemini quota limit reached (${PUBLIC_GEMINI_MAX_REQUESTS} requests per 15 min). Retry in ${retryAfterSec}s or add your own API key in Settings.`,
        code: 'PUBLIC_GEMINI_RATE_LIMIT',
      });
      return false;
    }
    existing.count += 1;
    return true;
  };

  const clampPublicGeminiModel = (
    model: string | undefined,
    isPublicFreeAccess: boolean
  ): string | undefined => {
    if (!isPublicFreeAccess) return model;
    const normalized = (model ?? '').trim().toLowerCase();
    if (PAID_GEMINI_MODELS.has(normalized)) {
      return config.defaultGeminiModel;
    }
    return model;
  };

  const authorizeAiRequest = (
    req: Request,
    res: Response,
    provider: LLMProvider | undefined,
    _authHeaders: AiRequestAuthHeaders
  ): (AiRequestAuthHeaders & { isPublicFreeGemini?: boolean }) | null => {
    const effectiveProvider = provider ?? 'gemini';
    if (effectiveProvider !== 'gemini') {
      res.status(400).json({
        error: 'Only Google Gemini models are supported.',
        code: 'UNSUPPORTED_PROVIDER',
      });
      return null;
    }
    if (config.publicCloudMode && !consumePublicGeminiQuota(req, res)) {
      return null;
    }
    return { allowServerKeys: true, isPublicFreeGemini: true };
  };

  app.post('/api/ai/unlock', unlockRateLimiter.handler, (req, res) => {
    const required = isAdminKeyLockRequired(config);
    if (!required) {
      res.json({ ok: true, unlocked: true, required: false } satisfies AdminUnlockStatusResponse);
      return;
    }

    if (!config.adminUnlockPassword || !config.adminSessionSecret) {
      res.status(403).json({
        ok: false,
        unlocked: false,
        required: true,
        error: 'Admin unlock password is not configured on this server. Use your own API key in Settings.',
      } satisfies AdminUnlockStatusResponse);
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyAdminPassword(password, config.adminUnlockPassword)) {
      res.status(401).json({
        ok: false,
        unlocked: false,
        required: true,
        error: 'Invalid admin password.',
      } satisfies AdminUnlockStatusResponse);
      return;
    }

    const { token, expiresAt } = createAdminUnlockToken(config.adminSessionSecret);
    res.setHeader(
      'Set-Cookie',
      buildAdminUnlockCookie(
        token,
        Math.floor(ADMIN_UNLOCK_TTL_MS / 1000),
        isSecureRequest(req, trustProxy)
      )
    );
    res.json({
      ok: true,
      unlocked: true,
      required: true,
      expiresAt,
    } satisfies AdminUnlockStatusResponse);
  });

  app.post('/api/ai/lock', (req, res) => {
    const required = isAdminKeyLockRequired(config);
    // Only rotate global admin generation when the caller actually holds a valid admin unlock session.
    if (required && isAdminUnlockedForRequest(req, config)) {
      rotateAdminSessionGeneration();
    }
    res.setHeader(
      'Set-Cookie',
      buildAdminUnlockCookie('', 0, isSecureRequest(req, trustProxy))
    );
    res.json({
      ok: true,
      unlocked: false,
      required,
    } satisfies AdminUnlockStatusResponse);
  });

  app.post('/api/ai/rotate-session', (req, res) => {
    const required = isAdminKeyLockRequired(config);
    if (!required) {
      res.json({ ok: true, unlocked: true, required: false } satisfies AdminUnlockStatusResponse);
      return;
    }

    if (!config.adminSessionSecret || !isAdminUnlockedForRequest(req, config)) {
      res.status(403).json({
        ok: false,
        unlocked: false,
        required: true,
        error: 'Admin session is locked. Unlock before rotating session.',
      } satisfies AdminUnlockStatusResponse);
      return;
    }

    const generation = rotateAdminSessionGeneration();
    const { token, expiresAt } = createAdminUnlockToken(
      config.adminSessionSecret,
      Date.now(),
      generation
    );
    res.setHeader(
      'Set-Cookie',
      buildAdminUnlockCookie(
        token,
        Math.floor(ADMIN_UNLOCK_TTL_MS / 1000),
        isSecureRequest(req, trustProxy)
      )
    );
    res.json({
      ok: true,
      unlocked: true,
      required: true,
      expiresAt,
    } satisfies AdminUnlockStatusResponse);
  });

  app.post(
    '/api/ai/stream',
    asyncHandler(async (req, res) => {
      const body = req.body as Partial<AIStreamRequest> | undefined;
      const hasDocumentSources =
        Array.isArray(body?.context?.documentSources) && body.context.documentSources.length > 0;
      const hasValidFileName = typeof body?.context?.fileName === 'string';
      if (
        !body ||
        typeof body.provider !== 'string' ||
        !Array.isArray(body.messages) ||
        !body.context ||
        (!hasValidFileName && !hasDocumentSources)
      ) {
        res.status(400).json({ error: 'Invalid AI stream request payload.' });
        return;
      }
      if (!hasValidFileName && hasDocumentSources) {
        body.context.fileName = '';
      }

      const authHeaders = authorizeAiRequest(
        req,
        res,
        body.provider as LLMProvider,
        extractAiAuthHeaders(req)
      );
      if (!authHeaders) {
        return;
      }
      body.model = clampPublicGeminiModel(body.model, true);

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const abortController = new AbortController();
      let streamFinished = false;

      const handleDisconnect = () => {
        if (!streamFinished) {
          abortController.abort();
        }
      };

      req.on('aborted', handleDisconnect);
      res.on('close', handleDisconnect);
      res.on('error', handleDisconnect);

      const keepaliveTimer = setInterval(() => {
        if (!streamFinished && !abortController.signal.aborted && !res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, SSE_KEEPALIVE_MS);
      keepaliveTimer.unref();

      try {
        await streamAiResponse(
          body as AIStreamRequest,
          authHeaders,
          abortController.signal,
          (event) => {
            if (!abortController.signal.aborted && !res.writableEnded) {
              res.write(encodeSseEvent(event));
            }
          }
        );
      } catch (err) {
        if (!abortController.signal.aborted && !res.writableEnded) {
          const message = redactSecrets(
            err instanceof Error ? err.message : 'AI stream failed unexpectedly.',
            [
              authHeaders.providerApiKey,
              authHeaders.geminiApiKey,
              authHeaders.anthropicApiKey,
              authHeaders.openaiApiKey,
            ]
          );
          res.write(encodeSseEvent({ type: 'error', message, code: 'STREAM_ERROR' }));
        }
      } finally {
        streamFinished = true;
        clearInterval(keepaliveTimer);
        req.off('aborted', handleDisconnect);
        res.off('close', handleDisconnect);
        res.off('error', handleDisconnect);
        if (!res.writableEnded) {
          res.end();
        }
      }
    })
  );

  app.post(
    '/api/ai/agent-repair',
    repairAgentLimiter.handler,
    asyncHandler(async (req, res) => {
      const body = req.body as Partial<AgentRepairRequest> | undefined;
      if (
        !body ||
        typeof body.fileName !== 'string' ||
        !body.fileName.trim() ||
        typeof body.code !== 'string' ||
        (body.language !== 'cpp' && body.language !== 'c')
      ) {
        res.status(400).json({
          error: 'Invalid agent repair request payload: fileName, code, and language (cpp|c) required.',
        });
        return;
      }

      const authHeaders = authorizeAiRequest(
        req,
        res,
        (body.provider ?? 'gemini') as LLMProvider,
        extractAiAuthHeaders(req)
      );
      if (!authHeaders) {
        return;
      }
      body.model = clampPublicGeminiModel(body.model, true);

      if (activeRepairAgents >= MAX_CONCURRENT_REPAIR_AGENTS) {
        res.setHeader('Retry-After', '5');
        res.status(429).json({
          error: 'Too many concurrent repair agent sessions. Please wait and retry.',
          code: 'CONCURRENCY_LIMIT',
        });
        return;
      }
      activeRepairAgents += 1;

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const abortController = new AbortController();
      let streamFinished = false;

      const handleDisconnect = () => {
        if (!streamFinished) {
          abortController.abort();
        }
      };

      req.on('aborted', handleDisconnect);
      res.on('close', handleDisconnect);
      res.on('error', handleDisconnect);

      const keepaliveTimer = setInterval(() => {
        if (!streamFinished && !abortController.signal.aborted && !res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, SSE_KEEPALIVE_MS);
      keepaliveTimer.unref();

      const encodeAgentRepairSse = (event: AgentRepairEvent): string =>
        `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

      try {
        await runCompilerVerifiedRepairAgent(
          body as AgentRepairRequest,
          authHeaders,
          abortController.signal,
          (event) => {
            if (!abortController.signal.aborted && !res.writableEnded) {
              res.write(encodeAgentRepairSse(event));
            }
          },
          {
            runSerialized: (task) => compileSemaphore.run(task),
          }
        );
      } catch (err) {
        if (!abortController.signal.aborted && !res.writableEnded) {
          const sanitized = redactSecrets(
            err instanceof Error ? err.message : 'Repair agent failed unexpectedly.',
            [
              authHeaders.providerApiKey,
              authHeaders.geminiApiKey,
              authHeaders.anthropicApiKey,
              authHeaders.openaiApiKey,
            ]
          );
          res.write(
            encodeAgentRepairSse({
              type: 'error',
              message: sanitized || 'Repair agent failed unexpectedly.',
              code: 'REPAIR_AGENT_ERROR',
            })
          );
          res.write(
            encodeAgentRepairSse({
              type: 'done',
              model: body.model?.trim() || config.defaultGeminiModel,
              iterationsUsed: 0,
              verified: false,
            })
          );
        }
      } finally {
        activeRepairAgents = Math.max(0, activeRepairAgents - 1);
        streamFinished = true;
        clearInterval(keepaliveTimer);
        req.off('aborted', handleDisconnect);
        res.off('close', handleDisconnect);
        res.off('error', handleDisconnect);
        if (!res.writableEnded) {
          res.end();
        }
      }
    })
  );

  app.post(
    '/api/ai/watchdog',
    asyncHandler(async (req, res) => {
      const body = req.body as Partial<WatchdogRequest> | undefined;
      if (
        !body ||
        typeof body.fileName !== 'string' ||
        typeof body.code !== 'string' ||
        typeof body.language !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid watchdog request payload.' });
        return;
      }

      const authHeaders = authorizeAiRequest(
        req,
        res,
        body.provider ?? 'gemini',
        extractAiAuthHeaders(req)
      );
      if (!authHeaders) {
        return;
      }

      const abortController = new AbortController();
      let finished = false;
      const onDisconnect = () => {
        if (!finished) abortController.abort();
      };
      req.on('aborted', onDisconnect);
      res.on('close', onDisconnect);

      try {
        const result = await checkWatchdog(
          {
            fileName: body.fileName,
            code: body.code,
            language: body.language,
            cursorLine: typeof body.cursorLine === 'number' ? body.cursorLine : 1,
            diagnostics: Array.isArray(body.diagnostics) ? body.diagnostics : [],
            provider: body.provider,
            model: body.model,
          },
          authHeaders,
          abortController.signal
        );
        if (!res.headersSent) {
          res.json(result);
        }
      } finally {
        finished = true;
        req.off('aborted', onDisconnect);
        res.off('close', onDisconnect);
      }
    })
  );

  app.post(
    '/api/ai/predict',
    asyncHandler(async (req, res) => {
      const body = req.body as Partial<InlinePredictRequest> | undefined;
      if (
        !body ||
        typeof body.fileName !== 'string' ||
        typeof body.language !== 'string' ||
        typeof body.prefix !== 'string' ||
        typeof body.suffix !== 'string'
      ) {
        res.status(400).json({
          error: 'Invalid inline predict payload: fileName, language, prefix, and suffix required.',
        });
        return;
      }

      const authHeaders = authorizeAiRequest(
        req,
        res,
        body.provider ?? 'gemini',
        extractAiAuthHeaders(req)
      );
      if (!authHeaders) {
        return;
      }

      const abortController = new AbortController();
      let finished = false;
      const onDisconnect = () => {
        if (!finished) abortController.abort();
      };
      req.on('aborted', onDisconnect);
      res.on('close', onDisconnect);

      try {
        const result = await predictInlineCompletion(
          {
            fileName: body.fileName,
            language: body.language,
            prefix: body.prefix,
            suffix: body.suffix,
            cursorLine: typeof body.cursorLine === 'number' ? body.cursorLine : 1,
            cursorColumn: typeof body.cursorColumn === 'number' ? body.cursorColumn : 1,
            localSymbols: Array.isArray(body.localSymbols) ? body.localSymbols : undefined,
            includes: Array.isArray(body.includes) ? body.includes : undefined,
            diagnostics: Array.isArray(body.diagnostics) ? body.diagnostics : undefined,
            provider: body.provider,
            model: body.model,
          },
          authHeaders,
          abortController.signal
        );
        if (!res.headersSent) {
          res.json(result);
        }
      } finally {
        finished = true;
        req.off('aborted', onDisconnect);
        res.off('close', onDisconnect);
      }
    })
  );

  // ---------------------------------------------------------------------------
  // Public Google Drive Link Import Proxy (Zero Server AI Keys)
  // ---------------------------------------------------------------------------

  app.post(
    '/api/import/drive-link',
    driveImportLimiter.handler,
    asyncHandler(async (req, res) => {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!url) {
        res.status(400).json({ error: 'A Google Drive URL is required.', code: 'INVALID_DRIVE_URL' });
        return;
      }
      if (activeDriveImports >= MAX_CONCURRENT_DRIVE_IMPORTS) {
        res.setHeader('Retry-After', '5');
        res.status(429).json({
          error: 'Too many concurrent Drive imports. Please wait and retry.',
          code: 'CONCURRENCY_LIMIT',
        });
        return;
      }
      activeDriveImports += 1;
      try {
        const fetched = await fetchPublicDriveFile(url);
        res.json({
          ok: true,
          filename: fetched.filename,
          mimeType: fetched.mimeType,
          contentBase64: fetched.contentBase64,
          sizeBytes: fetched.sizeBytes,
        });
      } finally {
        activeDriveImports = Math.max(0, activeDriveImports - 1);
      }
    })
  );

  // ---------------------------------------------------------------------------
  // Production Static Assets + SPA Fallback
  // ---------------------------------------------------------------------------

  const cwdDistDir = path.resolve(process.cwd(), 'dist');
  const moduleDistDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
  const distDir = fs.existsSync(path.join(cwdDistDir, 'index.html')) ? cwdDistDir : moduleDistDir;
  const distIndex = path.join(distDir, 'index.html');
  if ((config.nodeEnv === 'production' || config.hostingMode === 'docker') && fs.existsSync(distIndex)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(distIndex);
    });
  }

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found', code: 'NOT_FOUND' });
  });

  // ---------------------------------------------------------------------------
  // Error Handler (Sanitized via redactSecrets)
  // ---------------------------------------------------------------------------

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DriveLinkError) {
      res.status(err.statusCode).json({ error: redactSecrets(err.message), code: err.code });
      return;
    }

    if (err instanceof DocumentVaultError) {
      res.status(err.statusCode).json({ error: redactSecrets(err.message), code: err.code });
      return;
    }

    if (err instanceof WorkspaceError) {
      res.status(err.statusCode).json({ error: redactSecrets(err.message), code: err.code });
      return;
    }

    if (
      err &&
      typeof err === 'object' &&
      (('status' in err && (err as { status?: number }).status === 413) ||
        ('type' in err && (err as { type?: string }).type === 'entity.too.large'))
    ) {
      res.status(413).json({
        error: 'Request payload exceeds maximum allowed size.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }

    if (err instanceof Error && err.message === 'CORS_ORIGIN_DENIED') {
      res.status(403).json({ error: 'Origin not allowed by CORS policy', code: 'CORS_DENIED' });
      return;
    }

    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: 'Invalid JSON request body', code: 'INVALID_JSON' });
      return;
    }

    const message = redactSecrets(err instanceof Error ? err.message : 'Internal server error');
    res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
  });

  return app;
}

export function attachWebSockets(
  server: http.Server,
  overrides?: Partial<ServerConfig>,
  options?: { isMaintenanceActive?: () => boolean }
): { close: () => Promise<void> } {
  const config = loadServerConfig(overrides);
  const trustProxyHops = getTrustProxyHops(config);
  const trustProxy = trustProxyHops > 0;
  const execWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const debugWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  const activeTearDowns = new Set<() => Promise<void>>();
  let activeWsGlobalCount = 0;
  const activeWsByIp = new Map<string, number>();

  const resolveWsClientIp = (req: http.IncomingMessage): string => {
    if (trustProxy) {
      const rawXff = req.headers['x-forwarded-for'];
      const joined = Array.isArray(rawXff) ? rawXff.join(',') : rawXff;
      const hops = joined
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (hops && hops.length > 0) {
        return hops[Math.max(0, hops.length - trustProxyHops)];
      }
    }
    return req.socket.remoteAddress || 'unknown';
  };

  const trackWsConnectionSlot = (ws: WebSocket, clientIp: string): void => {
    activeWsGlobalCount += 1;
    activeWsByIp.set(clientIp, (activeWsByIp.get(clientIp) ?? 0) + 1);
    let released = false;
    const releaseSlot = () => {
      if (released) return;
      released = true;
      activeWsGlobalCount = Math.max(0, activeWsGlobalCount - 1);
      const next = (activeWsByIp.get(clientIp) ?? 1) - 1;
      if (next <= 0) {
        activeWsByIp.delete(clientIp);
      } else {
        activeWsByIp.set(clientIp, next);
      }
    };
    ws.on('close', releaseSlot);
    ws.on('error', releaseSlot);
  };

  const createWsMessageRateChecker = () => {
    let windowStartMs = Date.now();
    let msgCount = 0;
    return (): boolean => {
      const now = Date.now();
      if (now - windowStartMs >= WS_MSG_RATE_WINDOW_MS) {
        windowStartMs = now;
        msgCount = 0;
      }
      msgCount += 1;
      return msgCount <= WS_MSG_RATE_MAX;
    };
  };

  // ---------------------------------------------------------------------------
  // WS /ws/exec — Live Interactive Stdin/Stdout Execution
  // ---------------------------------------------------------------------------
  execWss.on('connection', (ws) => {
    let activeHandle: InteractiveProcessHandle | null = null;
    let activeCleanup: (() => Promise<void>) | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let startGeneration = 0;
    const allowWsMessage = createWsMessageRateChecker();

    const clearIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const teardownActive = async () => {
      const handle = activeHandle;
      const cleanup = activeCleanup;
      activeHandle = null;
      activeCleanup = null;
      if (handle) {
        try {
          handle.kill();
        } catch {
          // Ignore kill failures
        }
      }
      if (cleanup) {
        await cleanup().catch(() => {});
      }
    };

    const resetIdle = () => {
      clearIdle();
      idleTimer = setTimeout(() => {
        startGeneration += 1;
        if (!closed) {
          sendWsJson(ws, {
            type: 'error',
            message: 'Execution session closed due to 60s inactivity.',
          });
          try {
            ws.close(1000, 'Idle timeout');
          } catch {
            // Ignore close failures
          }
        }
        void teardownActive();
      }, EXEC_IDLE_TTL_MS);
      idleTimer.unref?.();
    };

    resetIdle();
    const teardownWithIdle = async () => {
      clearIdle();
      await teardownActive();
    };
    activeTearDowns.add(teardownWithIdle);

    ws.on('message', async (raw) => {
      try {
        if (closed) return;
        if (!allowWsMessage()) {
          sendWsJson(ws, { type: 'error', message: 'WebSocket message rate limit exceeded.' });
          return;
        }
        resetIdle();

        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          sendWsJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
          return;
        }

        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendWsJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
          return;
        }
        const msg = parsed as ExecWsClientMessage & { data?: unknown };

        if (msg.type === 'stdin') {
          if (msg.data !== undefined && typeof msg.data !== 'string') {
            sendWsJson(ws, { type: 'error', message: 'Invalid stdin payload: string expected.' });
            return;
          }
          activeHandle?.writeStdin(typeof msg.data === 'string' ? msg.data : '');
          return;
        }

        if (msg.type === 'kill') {
          activeHandle?.kill();
          return;
        }

        if (msg.type === 'start') {
          const myGeneration = ++startGeneration;
          await teardownActive();
          if (closed || myGeneration !== startGeneration) return;

          const request = msg.request;
          if (!isValidRunPayload(request)) {
            sendWsJson(ws, {
              type: 'error',
              message: `Invalid execution request (max ${MAX_FILES_PER_REQUEST} files).`,
            });
            return;
          }
          const flagError = validateRunCompilerFlags(request);
          if (flagError) {
            sendWsJson(ws, {
              type: 'error',
              message: flagError,
            });
            return;
          }

          let resolvedHandle: InteractiveProcessHandle | null = null;
          let localCleanup: (() => Promise<void>) | null = null;

          try {
            if (request.language === 'cpp' || request.language === 'c') {
              sendWsJson(ws, { type: 'compiling', message: `Compiling ${request.entryFile}...` });
              const startedExec = await compileSemaphore.run(() =>
                cppEngine.startInteractiveExec(request)
              );
              localCleanup = startedExec.cleanup;

              if (closed || myGeneration !== startGeneration) {
                startedExec.handle?.kill();
                await localCleanup().catch(() => {});
                return;
              }

              activeCleanup = localCleanup;

              sendWsJson(ws, {
                type: 'compiled',
                cached: startedExec.cached,
                compileTimeMs: startedExec.compileTimeMs,
                diagnostics: startedExec.diagnostics,
              });

              if (!startedExec.started || !startedExec.handle) {
                sendWsJson(ws, {
                  type: 'error',
                  message: 'Compilation failed.',
                  diagnostics: startedExec.diagnostics,
                });
                await teardownActive();
                return;
              }

              resolvedHandle = startedExec.handle;
            } else if (
              request.language === 'python' ||
              request.language === 'javascript' ||
              request.language === 'typescript'
            ) {
              const startedScript = await startInteractiveScriptExec(request);
              localCleanup = startedScript.cleanup;

              if (closed || myGeneration !== startGeneration) {
                startedScript.handle?.kill();
                await localCleanup().catch(() => {});
                return;
              }

              activeCleanup = localCleanup;

              if (!startedScript.started || !startedScript.handle) {
                sendWsJson(ws, {
                  type: 'error',
                  message: startedScript.diagnostics[0]?.message || 'Unable to start runtime.',
                  diagnostics: startedScript.diagnostics,
                });
                await teardownActive();
                return;
              }

              resolvedHandle = startedScript.handle;
            } else {
              const batchResult = await runLanguageBatch(request);
              if (closed || myGeneration !== startGeneration) return;
              sendWsJson(ws, { type: 'started', sessionId: crypto.randomUUID() });
              if (batchResult.stdout) {
                sendWsJson(ws, { type: 'stdout', data: batchResult.stdout });
              }
              if (batchResult.stderr) {
                sendWsJson(ws, { type: 'stderr', data: batchResult.stderr });
              }
              sendWsJson(ws, {
                type: 'exit',
                exitCode: batchResult.exitCode,
                executionTimeMs: batchResult.executionTimeMs,
                timedOut: batchResult.timedOut,
                peakMemoryKb: batchResult.peakMemoryKb,
              });
              return;
            }

            activeHandle = resolvedHandle;
            resolvedHandle.onStdout((chunk) => {
              resetIdle();
              if (myGeneration === startGeneration) sendWsJson(ws, { type: 'stdout', data: chunk });
            });
            resolvedHandle.onStderr((chunk) => {
              resetIdle();
              if (myGeneration === startGeneration) sendWsJson(ws, { type: 'stderr', data: chunk });
            });
            resolvedHandle.onExit(async (exitRes) => {
              if (!closed && myGeneration === startGeneration) {
                sendWsJson(ws, {
                  type: 'exit',
                  exitCode: exitRes.exitCode,
                  executionTimeMs: exitRes.executionTimeMs,
                  timedOut: exitRes.timedOut,
                  peakMemoryKb: exitRes.peakMemoryKb,
                  ...(exitRes.diagnostics && exitRes.diagnostics.length > 0
                    ? { diagnostics: exitRes.diagnostics }
                    : {}),
                });
              }
              if (activeHandle === resolvedHandle) {
                const cleanup = activeCleanup;
                activeHandle = null;
                activeCleanup = null;
                if (cleanup) {
                  await cleanup().catch(() => {});
                }
              }
            });

            sendWsJson(ws, { type: 'started', sessionId: resolvedHandle.sessionId });
            if (request.stdin) {
              resolvedHandle.writeStdin(request.stdin);
            }
          } catch (err) {
            if (localCleanup && activeCleanup !== localCleanup) {
              await localCleanup().catch(() => {});
            }
            if (!closed && myGeneration === startGeneration) {
              sendWsJson(ws, {
                type: 'error',
                message: redactSecrets(err instanceof Error ? err.message : 'Execution failed'),
              });
            }
            await teardownActive();
          }
        }
      } catch (err) {
        if (!closed) {
          sendWsJson(ws, {
            type: 'error',
            message: redactSecrets(err instanceof Error ? err.message : 'WebSocket handler error'),
          });
        }
      }
    });

    const onDisconnect = () => {
      closed = true;
      startGeneration += 1;
      clearIdle();
      activeTearDowns.delete(teardownWithIdle);
      void teardownActive();
    };

    ws.on('close', onDisconnect);
    ws.on('error', onDisconnect);
  });

  // ---------------------------------------------------------------------------
  // WS /ws/debug — Real GDB/MI Step-by-Step Debugger
  // ---------------------------------------------------------------------------
  debugWss.on('connection', (ws) => {
    let activeSession: GdbSessionHandle | null = null;
    let unsubEvent: (() => void) | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTtlTimer: ReturnType<typeof setTimeout> | null = null;
    let lastSentStepIndex = -1;
    let closed = false;
    let startGeneration = 0;
    const allowWsMessage = createWsMessageRateChecker();

    const clearIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const clearHardTtl = () => {
      if (hardTtlTimer) {
        clearTimeout(hardTtlTimer);
        hardTtlTimer = null;
      }
    };

    const stopSession = async () => {
      clearIdle();
      clearHardTtl();
      const unsub = unsubEvent;
      const session = activeSession;
      unsubEvent = null;
      activeSession = null;
      lastSentStepIndex = -1;
      unsub?.();
      if (session) {
        await session.stop().catch(() => {});
      }
    };

    const resetIdle = () => {
      clearIdle();
      idleTimer = setTimeout(() => {
        startGeneration += 1;
        if (!closed) {
          sendWsJson(ws, {
            type: 'exited',
            exitCode: 0,
            message: 'Debug session closed due to 60s inactivity.',
          });
        }
        void stopSession();
      }, DEBUG_IDLE_TTL_MS);
      idleTimer.unref?.();
    };

    const startHardTtl = () => {
      clearHardTtl();
      hardTtlTimer = setTimeout(() => {
        startGeneration += 1;
        if (!closed) {
          sendWsJson(ws, {
            type: 'exited',
            exitCode: 0,
            message: 'Debug session closed after reaching maximum 10-minute duration.',
          });
        }
        void stopSession();
      }, DEBUG_MAX_WALL_TTL_MS);
      hardTtlTimer.unref?.();
    };

    activeTearDowns.add(stopSession);

    const emitSnapshotIfNew = (snapshot: Awaited<ReturnType<GdbSessionHandle['start']>>) => {
      if (!snapshot || closed) return;
      if (snapshot.stepIndex !== lastSentStepIndex) {
        lastSentStepIndex = snapshot.stepIndex;
        sendWsJson(ws, { type: 'snapshot', snapshot });
      }
    };

    ws.on('message', async (raw) => {
      try {
        if (closed) return;
        if (!allowWsMessage()) {
          sendWsJson(ws, { type: 'error', message: 'WebSocket message rate limit exceeded.' });
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          sendWsJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
          return;
        }

        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendWsJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
          return;
        }

        const msg = parsed as DebugWsClientMessage & { data?: unknown; breakpoints?: unknown; lines?: unknown };

        resetIdle();

        if (msg.type === 'stop') {
          startGeneration += 1;
          await stopSession();
          sendWsJson(ws, { type: 'exited', exitCode: 0, message: 'Debug session stopped.' });
          return;
        }

        if (msg.type === 'stdin') {
          if (msg.data !== undefined && typeof msg.data !== 'string') {
            sendWsJson(ws, { type: 'error', message: 'Invalid stdin payload: string expected.' });
            return;
          }
          activeSession?.sendStdin(typeof msg.data === 'string' ? msg.data : '');
          return;
        }

        if (msg.type === 'set_breakpoints') {
          const rawBreakpoints = msg.breakpoints !== undefined ? msg.breakpoints : msg.lines;
          if (!isValidBreakpointsArray(rawBreakpoints)) {
            sendWsJson(ws, {
              type: 'error',
              message: 'Invalid breakpoints payload: positive integer array required.',
            });
            return;
          }
          if (activeSession) {
            await activeSession.setBreakpoints(rawBreakpoints);
          }
          return;
        }

        if (msg.type === 'start') {
          const myGeneration = ++startGeneration;
          await stopSession();
          if (closed || myGeneration !== startGeneration) return;
          resetIdle();
          startHardTtl();

          if (
            !isValidFilesArray(msg.files) ||
            typeof msg.entryFile !== 'string' ||
            !msg.entryFile ||
            (msg.stdin !== undefined && typeof msg.stdin !== 'string')
          ) {
            sendWsJson(ws, {
              type: 'error',
              message: `Invalid debug start payload (max ${MAX_FILES_PER_REQUEST} files).`,
            });
            return;
          }
          if (msg.breakpoints !== undefined && !isValidBreakpointsArray(msg.breakpoints)) {
            sendWsJson(ws, {
              type: 'error',
              message: 'Invalid breakpoints payload: positive integer array required.',
            });
            return;
          }

          let localSession: GdbSessionHandle | null = null;
          try {
            const session = await cppEngine.startDebugSession({
              files: msg.files,
              entryFile: msg.entryFile,
              standard: msg.standard,
              buildMode: msg.buildMode,
              stdin: msg.stdin,
              breakpoints: msg.breakpoints,
            });
            localSession = session;

            if (closed || myGeneration !== startGeneration) {
              await session.stop().catch(() => {});
              return;
            }

            activeSession = session;
            unsubEvent = session.onEvent((event) => {
              if (closed || myGeneration !== startGeneration || activeSession !== session) return;
              if (event.type === 'snapshot') {
                if (event.snapshot.stepIndex === lastSentStepIndex) return;
                lastSentStepIndex = event.snapshot.stepIndex;
              }
              sendWsJson(ws, event);
            });

            const initialSnap = await session.start();
            if (closed || myGeneration !== startGeneration || activeSession !== session) {
              if (activeSession !== session) {
                await session.stop().catch(() => {});
              }
              return;
            }
            if (initialSnap) {
              emitSnapshotIfNew(initialSnap);
            } else {
              await stopSession();
            }
          } catch (err) {
            const diagnostics: CompilerDiagnostic[] | undefined =
              err && typeof err === 'object' && 'diagnostics' in err
                ? ((err as { diagnostics?: CompilerDiagnostic[] }).diagnostics ?? undefined)
                : undefined;
            if (localSession && activeSession !== localSession) {
              await localSession.stop().catch(() => {});
            }
            if (!closed && myGeneration === startGeneration) {
              sendWsJson(ws, {
                type: 'error',
                message: redactSecrets(
                  err instanceof Error ? err.message : 'Failed to start debug session'
                ),
                diagnostics,
              });
              if (!localSession || activeSession === localSession) {
                await stopSession();
              }
            }
          }
          return;
        }

        if (!activeSession) {
          sendWsJson(ws, { type: 'error', message: 'No active debug session.' });
          return;
        }

        try {
          if (msg.type === 'step_over') {
            emitSnapshotIfNew(await activeSession.stepOver());
          } else if (msg.type === 'step_into') {
            emitSnapshotIfNew(await activeSession.stepInto());
          } else if (msg.type === 'step_out') {
            emitSnapshotIfNew(await activeSession.stepOut());
          } else if (msg.type === 'continue') {
            emitSnapshotIfNew(await activeSession.continueExec());
          }
        } catch (err) {
          sendWsJson(ws, {
            type: 'error',
            message: redactSecrets(err instanceof Error ? err.message : 'Debug command failed'),
          });
        }
      } catch (err) {
        if (!closed) {
          sendWsJson(ws, {
            type: 'error',
            message: redactSecrets(err instanceof Error ? err.message : 'Debug WebSocket error'),
          });
        }
      }
    });

    const onDisconnect = () => {
      closed = true;
      startGeneration += 1;
      activeTearDowns.delete(stopSession);
      void stopSession();
    };

    ws.on('close', onDisconnect);
    ws.on('error', onDisconnect);
  });

  const wsAliveState = new WeakMap<WebSocket, boolean>();
  const trackHeartbeat = (ws: WebSocket) => {
    wsAliveState.set(ws, true);
    ws.on('pong', () => {
      wsAliveState.set(ws, true);
    });
  };
  execWss.on('connection', trackHeartbeat);
  debugWss.on('connection', trackHeartbeat);

  const heartbeatTimer = setInterval(() => {
    for (const wss of [execWss, debugWss]) {
      for (const client of wss.clients) {
        if (wsAliveState.get(client) === false) {
          client.terminate();
          continue;
        }
        wsAliveState.set(client, false);
        if (client.readyState === WebSocket.OPEN) {
          client.ping();
        }
      }
    }
  }, WS_HEARTBEAT_MS);
  heartbeatTimer.unref();

  // ---------------------------------------------------------------------------
  // Strict Origin-Validated & Capacity-Capped HTTP Upgrade Routing
  // ---------------------------------------------------------------------------
  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (!isWebSocketOriginAllowed(req, config)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (pathname !== '/ws/exec' && pathname !== '/ws/debug') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (options?.isMaintenanceActive?.() && !isOwnerBypassCookieValid(req, config)) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const clientIp = resolveWsClientIp(req);
    if (
      activeWsGlobalCount >= MAX_WS_CLIENTS_GLOBAL ||
      (activeWsByIp.get(clientIp) ?? 0) >= MAX_WS_CLIENTS_PER_IP
    ) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (pathname === '/ws/exec') {
      execWss.handleUpgrade(req, socket, head, (ws) => {
        trackWsConnectionSlot(ws, clientIp);
        execWss.emit('connection', ws, req);
      });
      return;
    }

    debugWss.handleUpgrade(req, socket, head, (ws) => {
      trackWsConnectionSlot(ws, clientIp);
      debugWss.emit('connection', ws, req);
    });
  });

  return {
    async close(): Promise<void> {
      clearInterval(heartbeatTimer);
      await Promise.all(Array.from(activeTearDowns).map((fn) => fn().catch(() => {})));
      for (const client of execWss.clients) client.terminate();
      for (const client of debugWss.clients) client.terminate();
      await Promise.all([
        new Promise<void>((resolve) => execWss.close(() => resolve())),
        new Promise<void>((resolve) => debugWss.close(() => resolve())),
      ]);
    },
  };
}

export function createHttpServer(overrides?: Partial<FullServerConfig>): {
  app: Express;
  server: http.Server;
  config: FullServerConfig;
  close: () => Promise<void>;
} {
  const config = loadServerConfig(overrides);
  const app = createApp(config);
  const server = http.createServer(app);
  const wsController = attachWebSockets(server, config, {
    isMaintenanceActive: () => appMaintenanceRegistry.get(app)?.() ?? false,
  });

  return {
    app,
    server,
    config,
    async close() {
      appCleanupRegistry.get(app)?.();
      await wsController.close();
      killAllActiveProcesses();
      await clearCompileCache().catch(() => {});
      clearWatchdogCache();
      clearInlinePredictCache();
      if (server.listening) {
        server.closeIdleConnections?.();
        await new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        });
      }
    },
  };
}

function isDirectEntrypoint(): boolean {
  if (process.env.VITEST) return false;
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  const invokedPath = path.resolve(argv1);
  return process.platform === 'win32'
    ? selfPath.toLowerCase() === invokedPath.toLowerCase()
    : selfPath === invokedPath;
}

if (isDirectEntrypoint()) {
  installSafeUnhandledRejectionHandler();
  const { server, config, close } = createHttpServer();

  server.listen(config.port, config.host, () => {
    console.log(
      `[C++ AI Studio] Server listening at http://${config.host}:${config.port} (mode=${config.hostingMode}, publicCloud=${config.publicCloudMode}, dockerenv=${hasDockerEnvFile()})`
    );
    void warmCppToolchain().catch(() => {});
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[C++ AI Studio] Received ${signal}, shutting down gracefully...`);
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.();
      process.exit(1);
    }, 5_000);
    forceTimer.unref();
    try {
      await close();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}
