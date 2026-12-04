import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { detectForeignLanguageSyntax } from '../shared/foreignSyntaxDetector';
import { encodeSseEvent } from '../shared/sseParser';
import type {
  AIStreamRequest,
  AssemblyResult,
  BuildMode,
  CompilerDiagnostic,
  CppStandard,
  CStandard,
  DebugWsClientMessage,
  DebugWsServerMessage,
  ExecWsClientMessage,
  ExecWsServerMessage,
  InlinePredictRequest,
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
  predictInlineCompletion,
  streamAiResponse,
} from './ai/aiService';
import {
  compileSemaphore,
  isAllowedOrigin,
  loadServerConfig,
  redactSecrets,
} from './config';
import { cppEngine } from './cpp/index';
import {
  checkLanguageSyntax,
  probeCapabilities,
  runLanguageBatch,
  startInteractiveScriptExec,
} from './runners/registry';
import {
  createWorkspaceService,
  WorkspaceError,
  type WorkspaceService,
} from './workspace/workspaceService';

const DEBUG_IDLE_TTL_MS = 60_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(config: ServerConfig): express.RequestHandler {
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

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health' || req.path === '/api/health') {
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
  if (req.path.startsWith(prefix)) {
    const rawTail = req.path.slice(prefix.length);
    return decodeURIComponent(rawTail);
  }
  const paramZero = (req.params as Record<string, string | undefined>)['0'];
  return paramZero ? decodeURIComponent(paramZero) : '';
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
    if (isAllowedOrigin(origin, config.allowedOrigins)) {
      return true;
    }
    try {
      const parsed = new URL(origin);
      if (req.headers.host && parsed.host === req.headers.host) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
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

export function createApp(overrides?: Partial<ServerConfig>): Express {
  const config = loadServerConfig(overrides);
  const workspaceService = createWorkspaceService({
    workspaceRoot: config.workspaceRoot,
    publicCloudMode: config.publicCloudMode,
  });

  const app = express();
  app.disable('x-powered-by');

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (isAllowedOrigin(origin, config.allowedOrigins)) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS_ORIGIN_DENIED'));
      },
      credentials: false,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'x-provider-api-key', 'x-gemini-api-key'],
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createRateLimiter(config));

  // ---------------------------------------------------------------------------
  // Health & Capabilities
  // ---------------------------------------------------------------------------

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'ok',
      hostingMode: config.hostingMode,
      publicCloudMode: config.publicCloudMode,
      uptimeSec: Math.floor(process.uptime()),
      timestamp: Date.now(),
    });
  });

  app.get('/api/capabilities', async (req, res, next) => {
    try {
      const forceRefresh = req.query.refresh === 'true';
      const capabilities = await probeCapabilities(forceRefresh);
      res.json(capabilities);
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
  // AI Streaming (SSE) & Debounced Watchdog
  // ---------------------------------------------------------------------------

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

    const authHeaders = {
      providerApiKey: req.header('x-provider-api-key'),
      geminiApiKey: req.header('x-gemini-api-key'),
    };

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
      req.off('aborted', handleDisconnect);
      res.off('close', handleDisconnect);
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
        {
          providerApiKey: req.header('x-provider-api-key'),
          geminiApiKey: req.header('x-gemini-api-key'),
        },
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

    const abortController = new AbortController();
    let finished = false;
    const onDisconnect = () => {
      if (!finished) abortController.abort();
    };
    req.on('aborted', onDisconnect);
    res.on('close', onDisconnect);

    try {
      const apiKeyOverride =
        req.header('x-gemini-api-key') || req.header('x-provider-api-key');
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
        apiKeyOverride,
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
  // Production Static Assets + SPA Fallback
  // ---------------------------------------------------------------------------

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  if (config.nodeEnv === 'production' && fs.existsSync(distIndex)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(distIndex);
    });
  }

  // ---------------------------------------------------------------------------
  // Error Handler (Sanitized via redactSecrets)
  // ---------------------------------------------------------------------------

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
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
        await teardownActive();
        const request = msg.request;
        if (!request || !Array.isArray(request.files) || !request.entryFile) {
          sendWsJson(ws, { type: 'error', message: 'Invalid execution request.' });
          return;
        }

        let resolvedHandle: InteractiveProcessHandle | null = null;

        try {
          if (request.language === 'cpp' || request.language === 'c') {
            sendWsJson(ws, { type: 'compiling', message: `Compiling ${request.entryFile}...` });
            const startedExec = await compileSemaphore.run(() =>
              cppEngine.startInteractiveExec(request)
            );
            activeCleanup = startedExec.cleanup;

            sendWsJson(ws, {
              type: 'compiled',
              cached: startedExec.cached,
              compileTimeMs: startedExec.compileTimeMs,
              diagnostics: startedExec.diagnostics,
            });

            if (!startedExec.started || !startedExec.handle || closed) {
              if (!closed) {
                sendWsJson(ws, {
                  type: 'error',
                  message: 'Compilation failed.',
                  diagnostics: startedExec.diagnostics,
                });
              }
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
            activeCleanup = startedScript.cleanup;

            if (!startedScript.started || !startedScript.handle || closed) {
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
          resolvedHandle.onStdout((chunk) => sendWsJson(ws, { type: 'stdout', data: chunk }));
          resolvedHandle.onStderr((chunk) => sendWsJson(ws, { type: 'stderr', data: chunk }));
          resolvedHandle.onExit(async (exitRes) => {
            if (!closed) {
              sendWsJson(ws, {
                type: 'exit',
                exitCode: exitRes.exitCode,
                executionTimeMs: exitRes.executionTimeMs,
                timedOut: exitRes.timedOut,
                peakMemoryKb: exitRes.peakMemoryKb,
              });
            }
            const cleanup = activeCleanup;
            activeHandle = null;
            activeCleanup = null;
            if (cleanup) {
              await cleanup().catch(() => {});
            }
          });

          sendWsJson(ws, { type: 'started', sessionId: resolvedHandle.sessionId });
          if (request.stdin) {
            resolvedHandle.writeStdin(request.stdin);
          }
        } catch (err) {
          sendWsJson(ws, {
            type: 'error',
            message: redactSecrets(err instanceof Error ? err.message : 'Execution failed'),
          });
          await teardownActive();
        }
      }
    });

    const onDisconnect = () => {
      closed = true;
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
          await activeSession.setBreakpoints(Array.isArray(msg.lines) ? msg.lines : []);
        }
        return;
      }

      if (msg.type === 'start') {
        await stopSession();
        resetIdle();

        if (!Array.isArray(msg.files) || !msg.entryFile) {
          sendWsJson(ws, { type: 'error', message: 'Invalid debug start payload.' });
          return;
        }

        try {
          const session = await compileSemaphore.run(() =>
            cppEngine.startDebugSession({
              files: msg.files,
              entryFile: msg.entryFile,
              standard: msg.standard,
              buildMode: msg.buildMode,
              stdin: msg.stdin,
              breakpoints: msg.breakpoints,
            })
          );

          if (closed) {
            await session.stop().catch(() => {});
            return;
          }

          activeSession = session;
          unsubEvent = session.onEvent((event) => {
            if (closed) return;
            if (event.type === 'snapshot') {
              if (event.snapshot.stepIndex === lastSentStepIndex) return;
              lastSentStepIndex = event.snapshot.stepIndex;
            }
            sendWsJson(ws, event);
          });

          sendWsJson(ws, { type: 'started', sessionId: session.sessionId });
          const initialSnap = await session.start();
          emitSnapshotIfNew(initialSnap);
        } catch (err) {
          const diagnostics: CompilerDiagnostic[] | undefined =
            err && typeof err === 'object' && 'diagnostics' in err
              ? ((err as { diagnostics?: CompilerDiagnostic[] }).diagnostics ?? undefined)
              : undefined;
          sendWsJson(ws, {
            type: 'error',
            message: redactSecrets(
              err instanceof Error ? err.message : 'Failed to start debug session'
            ),
            diagnostics,
          });
          await stopSession();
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
      activeTearDowns.delete(stopSession);
      void stopSession();
    };

    ws.on('close', onDisconnect);
    ws.on('error', onDisconnect);
  });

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

export function createHttpServer(overrides?: Partial<ServerConfig>): {
  app: Express;
  server: http.Server;
  config: ServerConfig;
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
      await wsController.close();
      if (server.listening) {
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
      `[C++ AI Studio] Server listening at http://${config.host}:${config.port} (mode=${config.hostingMode}, publicCloud=${config.publicCloudMode})`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[C++ AI Studio] Received ${signal}, shutting down gracefully...`);
    const forceTimer = setTimeout(() => process.exit(1), 5_000);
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
