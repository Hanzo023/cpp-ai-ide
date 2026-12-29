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
  hasByokKeyForProvider,
  predictInlineCompletion,
  streamAiResponse,
  type AiRequestAuthHeaders,
} from './ai/aiService';
import { runCompilerVerifiedRepairAgent } from './ai/repairAgent';
import {
  createAnnouncementHub,
  createFirebaseTokenVerifier,
  isConfiguredOwner,
  MAX_SSE_CLIENTS_GLOBAL,
  MAX_SSE_CLIENTS_PER_IP,
} from './announcements/announcementService';
import {
  getEmailTransportStatus,
  sendNewDeviceAlertEmail,
} from './security/emailTransport';
import {
  createSecurityActionToken,
  createSecurityAlertRegistry,
  maskClientIp,
  renderActionConfirmHtml,
  renderActionResultHtml,
  verifySecurityActionToken,
} from './security/securityAlertService';
import {
  ADMIN_UNLOCK_COOKIE_NAME,
  ADMIN_UNLOCK_TTL_MS,
  compileSemaphore,
  createAdminUnlockToken,
  hasDockerEnvFile,
  isAdminKeyLockRequired,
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
  createWorkspaceService,
  WorkspaceError,
  WorkspacePathError,
  type WorkspaceService,
} from './workspace/workspaceService';

const DEBUG_IDLE_TTL_MS = 60_000;
const MAX_RATE_BUCKETS = 10_000;
const SSE_KEEPALIVE_MS = 15_000;
const WS_HEARTBEAT_MS = 30_000;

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
      { trustProxy }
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

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = req.header('x-forwarded-proto');
  return Boolean(
    forwardedProto && forwardedProto.split(',')[0].trim().toLowerCase() === 'https'
  );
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

function isValidRunPayload(body: unknown): body is RunRequest {
  if (!body || typeof body !== 'object') return false;
  const candidate = body as Partial<RunRequest>;
  return (
    typeof candidate.language === 'string' &&
    Array.isArray(candidate.files) &&
    typeof candidate.entryFile === 'string' &&
    candidate.entryFile.length > 0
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
      { trustProxy }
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

export function createApp(overrides?: Partial<FullServerConfig>): Express {
  const config = loadServerConfig(overrides);
  const workspaceService = createWorkspaceService({
    workspaceRoot: config.workspaceRoot,
    publicCloudMode: config.publicCloudMode,
  });

  const app = express();
  app.disable('x-powered-by');
  const trustProxy = shouldTrustProxy(config);
  if (trustProxy) {
    app.set('trust proxy', 1);
  }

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
          { trustProxy }
        )
      ) {
        callback(null, { ...baseOptions, origin: true });
        return;
      }
      callback(new Error('CORS_ORIGIN_DENIED'));
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  const rateLimiter = createRateLimiter(config);
  const unlockRateLimiter = createUnlockRateLimiter();
  const announcementStreamLimiter = createSimpleRateLimiter(60, 60_000);
  const announcementWriteLimiter = createSimpleRateLimiter(20, 60_000);
  const securityAlertLimiter = createSimpleRateLimiter(15, 60_000);
  const securityActionLimiter = createSimpleRateLimiter(30, 60_000);
  const announcementHub = createAnnouncementHub();
  const securityRegistry = createSecurityAlertRegistry();
  const firebaseTokenVerifier = createFirebaseTokenVerifier();
  const announcementKeepaliveTimer = setInterval(() => {
    announcementHub.broadcastKeepalive();
    securityRegistry.broadcastKeepalive();
  }, SSE_KEEPALIVE_MS);
  announcementKeepaliveTimer.unref();

  app.use('/api', rateLimiter.handler);
  appCleanupRegistry.set(app, () => {
    clearInterval(announcementKeepaliveTimer);
    rateLimiter.dispose();
    unlockRateLimiter.dispose();
    announcementStreamLimiter.dispose();
    announcementWriteLimiter.dispose();
    securityAlertLimiter.dispose();
    securityActionLimiter.dispose();
    announcementHub.dispose();
    securityRegistry.dispose();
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

  const requireOwnerGoogleAuth = async (req: Request, res: Response): Promise<boolean> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return false;
    }
    const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId);
    if (!verified.ok) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return false;
    }
    if (!isConfiguredOwner(verified, config)) {
      res.status(403).json({ error: 'Not authorized to manage announcements.' });
      return false;
    }
    return true;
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

  app.get('/api/announcements/capabilities', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAnnouncementOrigin(req, res, config)) return;
    const token = extractBearerToken(req);
    if (!token) {
      res.json({ canAnnounce: false });
      return;
    }
    const verified = await firebaseTokenVerifier.verify(token, config.firebaseProjectId);
    const canAnnounce = verified.ok && isConfiguredOwner(verified, config);
    if (!canAnnounce) {
      // Operator-only diagnostic (server logs): generic reason, never the token, email, or UID.
      const ownerConfigured = Boolean(config.ownerGoogleEmail || config.ownerFirebaseUid);
      console.warn(
        `[announcements] capabilities denied: ${
          verified.ok ? 'signed-in identity is not the configured owner' : `token rejected (${verified.reason})`
        }; ownerConfigured=${ownerConfigured}; projectIdConfigured=${Boolean(config.firebaseProjectId)}`
      );
    }
    res.json({ canAnnounce });
  });

  app.post('/api/announcements', announcementWriteLimiter.handler, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAnnouncementOrigin(req, res, config)) return;
    if (!(await requireOwnerGoogleAuth(req, res))) return;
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
    res.status(200).json({
      announcement: result.announcement,
      announcements: result.announcements,
    });
  });

  app.delete('/api/announcements/:id', announcementWriteLimiter.handler, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAnnouncementOrigin(req, res, config)) return;
    if (!(await requireOwnerGoogleAuth(req, res))) return;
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
    res.status(200).json({ ok: true, announcements: announcementHub.getActive() });
  });

  app.delete('/api/announcements', announcementWriteLimiter.handler, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAnnouncementOrigin(req, res, config)) return;
    if (!(await requireOwnerGoogleAuth(req, res))) return;
    announcementHub.clear();
    res.status(200).json({ ok: true, announcements: [] });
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
      requireVerifiedEmail: false,
    });
    if (!verified.ok) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return null;
    }
    return { uid: verified.uid, email: verified.email };
  };

  const resolvePublicBaseUrl = (req: Request): string => {
    if (config.publicAppUrl) return config.publicAppUrl;
    const proto = isSecureRequest(req) ? 'https' : 'http';
    const rawForwarded = Array.isArray(req.headers['x-forwarded-host'])
      ? req.headers['x-forwarded-host'][0]
      : req.headers['x-forwarded-host'];
    const host = (trustProxy && rawForwarded ? rawForwarded.split(',')[0].trim() : req.headers.host) || `localhost:${config.port}`;
    return `${proto}://${host}`.replace(/\/+$/, '');
  };

  app.get('/api/security/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const mail = getEmailTransportStatus();
    res.json({
      emailConfigured: mail.configured,
      emailProvider: mail.provider,
      firebaseProjectConfigured: Boolean(config.firebaseProjectId),
    });
  });

  app.post('/api/security/login-alert', securityAlertLimiter.handler, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireVerifiedFirebaseUser(req, res);
    if (!user) return;

    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim().slice(0, 128) : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim().slice(0, 128) : '';
    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim().slice(0, 128) : crypto.randomUUID();
    const deviceLabel =
      typeof req.body?.deviceLabel === 'string' && req.body.deviceLabel.trim()
        ? req.body.deviceLabel.trim().slice(0, 128)
        : 'New Device';
    const platform =
      typeof req.body?.platform === 'string' && req.body.platform.trim()
        ? req.body.platform.trim().slice(0, 64)
        : 'Web';
    const userAgentSummary =
      typeof req.body?.userAgentSummary === 'string' && req.body.userAgentSummary.trim()
        ? req.body.userAgentSummary.trim().slice(0, 256)
        : platform;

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

    if (mailResult.sent) {
      securityRegistry.markAlertSentForSession(user.uid, deviceId, sessionId);
    }

    res.json({
      ok: true,
      emailSent: mailResult.sent,
      provider: mailResult.provider,
      ...(mailResult.reason ? { reason: mailResult.reason } : {}),
      ipMasked,
    });
  });

  app.get('/api/security/action', securityActionLimiter.handler, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const appUrl = resolvePublicBaseUrl(req);
    const verified = verifySecurityActionToken(token, config.securityActionSecret);
    if (!verified.ok) {
      const msg =
        verified.reason === 'expired'
          ? 'This security link has expired (links are valid for 24 hours). Open Settings -> Account to manage your active devices.'
          : 'This security link is invalid or malformed. Open Settings -> Account to manage your active devices.';
      res
        .status(400)
        .type('html')
        .send(renderActionResultHtml({ ok: false, title: 'Link Unavailable', message: msg, appUrl }));
      return;
    }

    if (securityRegistry.isNonceConsumed(verified.payload.nonce)) {
      res.status(200).type('html').send(
        renderActionResultHtml({
          ok: true,
          title: 'Action Already Completed',
          message: 'This security action has already been processed.',
          appUrl,
        })
      );
      return;
    }

    res
      .status(200)
      .type('html')
      .send(renderActionConfirmHtml({ token, payload: verified.payload, appUrl }));
  });

  app.post('/api/security/action', securityActionLimiter.handler, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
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
      res
        .status(400)
        .type('html')
        .send(renderActionResultHtml({ ok: false, title: 'Link Unavailable', message: msg, appUrl }));
      return;
    }

    const { payload } = verified;
    if (securityRegistry.isNonceConsumed(payload.nonce)) {
      const msg = 'This security action has already been completed.';
      if (wantsJson) {
        res.status(200).json({ ok: true, alreadyCompleted: true, action: payload.action });
        return;
      }
      res.status(200).type('html').send(
        renderActionResultHtml({ ok: true, title: 'Already Completed', message: msg, appUrl })
      );
      return;
    }

    securityRegistry.consumeNonce(payload.nonce, payload.exp);
    securityRegistry.recordDecision({
      uid: payload.uid,
      deviceId: payload.deviceId,
      sessionId: payload.sessionId,
      alertId: payload.alertId,
      action: payload.action,
      decidedAt: Date.now(),
      decidedBy: 'email_action',
    });

    const isRevoke = payload.action === 'revoke';
    const title = isRevoke ? 'Device Logged Out' : 'Device Kept Signed In';
    const message = isRevoke
      ? `${payload.deviceLabel} (${payload.platform}) has been revoked and signed out immediately.`
      : `${payload.deviceLabel} (${payload.platform}) has been marked as trusted and will stay signed in.`;

    if (wantsJson) {
      res.status(200).json({ ok: true, action: payload.action, deviceId: payload.deviceId });
      return;
    }
    res.status(200).type('html').send(
      renderActionResultHtml({ ok: true, title, message, appUrl })
    );
  });

  app.post('/api/security/revoke-device', securityActionLimiter.handler, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireVerifiedFirebaseUser(req, res);
    if (!user) return;
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim().slice(0, 128) : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim().slice(0, 128) : '';
    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim().slice(0, 128) : '';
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
  });

  app.post('/api/security/approve-device', securityActionLimiter.handler, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireVerifiedFirebaseUser(req, res);
    if (!user) return;
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim().slice(0, 128) : '';
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim().slice(0, 128) : '';
    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim().slice(0, 128) : '';
    if (!deviceId) {
      res.status(400).json({ error: 'deviceId is required.' });
      return;
    }
    securityRegistry.recordDecision({
      uid: user.uid,
      deviceId,
      sessionId: sessionId || '*',
      alertId,
      action: 'approve',
      decidedAt: Date.now(),
      decidedBy: 'device_action',
    });
    res.json({ ok: true, deviceId });
  });

  app.get('/api/security/session-status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await requireVerifiedFirebaseUser(req, res);
    if (!user) return;
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim().slice(0, 128) : '';
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim().slice(0, 128) : '';
    const exact = deviceId && sessionId ? securityRegistry.getDecision(user.uid, deviceId, sessionId) : null;
    const wildcard = deviceId ? securityRegistry.getDecision(user.uid, deviceId, '*') : null;
    const allDecisions = securityRegistry.listDecisionsForUid(user.uid);
    res.json({
      decision: exact ?? wildcard,
      allDecisions,
    });
  });

  app.get('/api/security/events', announcementStreamLimiter.handler, async (req, res) => {
    const user = await requireVerifiedFirebaseUser(req, res);
    if (!user) return;
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim().slice(0, 128) : '';
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim().slice(0, 128) : '';
    if (!deviceId || !sessionId) {
      res.status(400).json({ error: 'deviceId and sessionId query params are required.' });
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
      res.status(429).end();
    }
  });

  app.get('/api/capabilities', async (req, res, next) => {
    try {
      const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
      const capabilities = await probeCapabilities(forceRefresh);
      const required = isAdminKeyLockRequired(config);
      const unlocked = !required || isAdminUnlockedForRequest(req, config);
      res.json({
        ...capabilities,
        adminKeyLock: {
          required,
          unlocked,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // Workspace File API
  // ---------------------------------------------------------------------------

  app.get('/api/workspace/files', async (_req, res, next) => {
    try {
      const files = await workspaceService.listFiles();
      res.json({ files, readOnly: config.publicCloudMode });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/workspace/file', async (req, res, next) => {
    try {
      const targetPath = typeof req.query.path === 'string' ? req.query.path : '';
      const file = await workspaceService.readFile(targetPath);
      res.json({ file });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/workspace/files/*', async (req, res, next) => {
    try {
      const targetPath = extractWildcardFilePath(req);
      const file = await workspaceService.readFile(targetPath);
      res.json({ file });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/workspace/files', async (req, res, next) => {
    try {
      const targetPath = extractWildcardFilePath(req);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const file = await workspaceService.writeFile(targetPath, content);
      res.status(201).json({ file });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/workspace/files', async (req, res, next) => {
    try {
      const targetPath = extractWildcardFilePath(req);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const file = await workspaceService.writeFile(targetPath, content);
      res.json({ file });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/workspace/files/*', async (req, res, next) => {
    try {
      const targetPath = extractWildcardFilePath(req);
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const file = await workspaceService.writeFile(targetPath, content);
      res.json({ file });
    } catch (err) {
      next(err);
    }
  });

  const handleRename = async (req: Request, res: Response, next: NextFunction) => {
    try {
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
    } catch (err) {
      next(err);
    }
  };

  app.patch('/api/workspace/files/rename', handleRename);
  app.post('/api/workspace/rename', handleRename);

  const handleDelete = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetPath = extractWildcardFilePath(req);
      await workspaceService.deleteFile(targetPath);
      res.json({ deleted: true, path: targetPath });
    } catch (err) {
      next(err);
    }
  };

  app.delete('/api/workspace/files', handleDelete);
  app.delete('/api/workspace/files/*', handleDelete);

  // ---------------------------------------------------------------------------
  // Compile, Run & Assembly Endpoints
  // ---------------------------------------------------------------------------

  app.post('/api/compile', async (req, res, next) => {
    try {
      if (!isValidRunPayload(req.body)) {
        res.status(400).json({ error: 'Invalid compile payload: language, files, and entryFile required.' });
        return;
      }
      const result = await checkLanguageSyntax(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/run', async (req, res, next) => {
    try {
      if (!isValidRunPayload(req.body)) {
        res.status(400).json({ error: 'Invalid run payload: language, files, and entryFile required.' });
        return;
      }
      const result = await runLanguageBatch(req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/assembly', async (req, res, next) => {
    try {
      const body = req.body as {
        files?: WorkspaceFileInput[];
        entryFile?: string;
        standard?: CppStandard | CStandard;
        optimization?: 'O0' | 'O2';
        isC?: boolean;
        language?: SupportedLanguageId;
      };

      if (!Array.isArray(body?.files) || !body?.entryFile) {
        res.status(400).json({ error: 'Invalid assembly payload: files and entryFile required.' });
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
    } catch (err) {
      next(err);
    }
  });

  // ---------------------------------------------------------------------------
  // Admin Key Unlock / Lock & AI Streaming (SSE) / Watchdog / Inline Predict
  // ---------------------------------------------------------------------------

  const authorizeAiRequest = (
    req: Request,
    res: Response,
    provider: LLMProvider | undefined,
    authHeaders: AiRequestAuthHeaders
  ): AiRequestAuthHeaders | null => {
    const lockRequired = isAdminKeyLockRequired(config);
    if (!lockRequired) {
      return { ...authHeaders, allowServerKeys: true };
    }

    if (isAdminUnlockedForRequest(req, config)) {
      return { ...authHeaders, allowServerKeys: true };
    }

    if (hasByokKeyForProvider(provider, authHeaders)) {
      return { ...authHeaders, allowServerKeys: false };
    }

    if (provider === 'ollama' && !config.publicCloudMode && config.allowLocalEndpoints) {
      return { ...authHeaders, allowServerKeys: false };
    }

    res.status(403).json({
      error:
        'Admin API key is locked. Enter the admin password to unlock it, or use your own API key in Settings.',
      code: 'ADMIN_KEY_LOCKED',
    });
    return null;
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
      buildAdminUnlockCookie(token, Math.floor(ADMIN_UNLOCK_TTL_MS / 1000), isSecureRequest(req))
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
    rotateAdminSessionGeneration();
    res.setHeader(
      'Set-Cookie',
      buildAdminUnlockCookie('', 0, isSecureRequest(req))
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
      buildAdminUnlockCookie(token, Math.floor(ADMIN_UNLOCK_TTL_MS / 1000), isSecureRequest(req))
    );
    res.json({
      ok: true,
      unlocked: true,
      required: true,
      expiresAt,
    } satisfies AdminUnlockStatusResponse);
  });

  app.post('/api/ai/stream', async (req, res) => {
    const body = req.body as Partial<AIStreamRequest> | undefined;
    if (
      !body ||
      typeof body.provider !== 'string' ||
      !Array.isArray(body.messages) ||
      !body.context ||
      typeof body.context.fileName !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid AI stream request payload.' });
      return;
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
  });

  app.post('/api/ai/agent-repair', async (req, res) => {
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
        }
      );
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
  });

  app.post('/api/ai/watchdog', async (req, res, next) => {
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
    } catch (err) {
      next(err);
    } finally {
      finished = true;
      req.off('aborted', onDisconnect);
      res.off('close', onDisconnect);
    }
  });

  app.post('/api/ai/predict', async (req, res, next) => {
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
    } catch (err) {
      next(err);
    } finally {
      finished = true;
      req.off('aborted', onDisconnect);
      res.off('close', onDisconnect);
    }
  });

  // ---------------------------------------------------------------------------
  // Public Google Drive Link Import Proxy (Zero Server AI Keys)
  // ---------------------------------------------------------------------------

  app.post('/api/import/drive-link', async (req, res, next) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!url) {
        res.status(400).json({ error: 'A Google Drive URL is required.', code: 'INVALID_DRIVE_URL' });
        return;
      }
      const fetched = await fetchPublicDriveFile(url);
      res.json({
        ok: true,
        filename: fetched.filename,
        mimeType: fetched.mimeType,
        contentBase64: fetched.contentBase64,
        sizeBytes: fetched.sizeBytes,
      });
    } catch (err) {
      next(err);
    }
  });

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
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }

    if (err instanceof WorkspaceError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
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
  overrides?: Partial<ServerConfig>
): { close: () => Promise<void> } {
  const config = loadServerConfig(overrides);
  const execWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const debugWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  const activeTearDowns = new Set<() => Promise<void>>();

  // ---------------------------------------------------------------------------
  // WS /ws/exec — Live Interactive Stdin/Stdout Execution
  // ---------------------------------------------------------------------------
  execWss.on('connection', (ws) => {
    let activeHandle: InteractiveProcessHandle | null = null;
    let activeCleanup: (() => Promise<void>) | null = null;
    let closed = false;
    let startGeneration = 0;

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

    activeTearDowns.add(teardownActive);

    ws.on('message', async (raw) => {
      if (closed) return;
      let msg: ExecWsClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as ExecWsClientMessage;
      } catch {
        sendWsJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
        return;
      }

      if (msg.type === 'stdin') {
        activeHandle?.writeStdin(msg.data ?? '');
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
        if (!request || !Array.isArray(request.files) || !request.entryFile) {
          sendWsJson(ws, { type: 'error', message: 'Invalid execution request.' });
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
            if (myGeneration === startGeneration) sendWsJson(ws, { type: 'stdout', data: chunk });
          });
          resolvedHandle.onStderr((chunk) => {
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
    });

    const onDisconnect = () => {
      closed = true;
      startGeneration += 1;
      activeTearDowns.delete(teardownActive);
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
    let lastSentStepIndex = -1;
    let closed = false;
    let startGeneration = 0;

    const clearIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const stopSession = async () => {
      clearIdle();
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
      if (closed) return;
      let msg: DebugWsClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as DebugWsClientMessage;
      } catch {
        sendWsJson(ws, { type: 'error', message: 'Invalid WebSocket JSON payload.' });
        return;
      }

      resetIdle();

      if (msg.type === 'stop') {
        startGeneration += 1;
        await stopSession();
        sendWsJson(ws, { type: 'exited', exitCode: 0, message: 'Debug session stopped.' });
        return;
      }

      if (msg.type === 'stdin') {
        activeSession?.sendStdin(msg.data ?? '');
        return;
      }

      if (msg.type === 'set_breakpoints') {
        if (activeSession) {
          const extended = msg as DebugWsClientMessage & { breakpoints?: unknown };
          const payload =
            extended.breakpoints !== undefined
              ? extended.breakpoints
              : Array.isArray(msg.lines)
                ? msg.lines
                : [];
          await activeSession.setBreakpoints(payload as number[]);
        }
        return;
      }

      if (msg.type === 'start') {
        const myGeneration = ++startGeneration;
        await stopSession();
        if (closed || myGeneration !== startGeneration) return;
        resetIdle();

        if (!Array.isArray(msg.files) || !msg.entryFile) {
          sendWsJson(ws, { type: 'error', message: 'Invalid debug start payload.' });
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
  // Strict Origin-Validated HTTP Upgrade Routing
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

    if (pathname === '/ws/exec') {
      execWss.handleUpgrade(req, socket, head, (ws) => {
        execWss.emit('connection', ws, req);
      });
      return;
    }

    if (pathname === '/ws/debug') {
      debugWss.handleUpgrade(req, socket, head, (ws) => {
        debugWss.emit('connection', ws, req);
      });
      return;
    }

    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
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
  const wsController = attachWebSockets(server, config);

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
