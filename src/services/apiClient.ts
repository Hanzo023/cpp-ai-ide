import { Capacitor } from '@capacitor/core';
import { SseParser, parseSseResponse, type SseFrame } from '@shared/sseParser';
import type { SyntaxCheckOutput } from '@shared/serverContracts';
import type {
  AIStreamEvent,
  AIStreamRequest,
  AdminUnlockStatusResponse,
  AgentRepairEvent,
  AgentRepairRequest,
  AssemblyResult,
  BuildMode,
  CapabilitiesResponse,
  CppStandard,
  CStandard,
  ExecutionResult,
  ForeignSyntaxDiagnostic,
  InlinePredictRequest,
  InlinePredictResponse,
  RunRequest,
  SupportedLanguageId,
  WatchdogRequest,
  WatchdogResponse,
  WorkspaceFile,
  WorkspaceFileInput,
} from '@shared/types';

const BACKEND_URL_STORAGE_KEY = 'cpp_studio_backend_url';
// Default hosted backend for the standalone Android APK, where relative /api URLs have no server.
const NATIVE_DEFAULT_BACKEND_URL = 'https://cpp-ai-ide-docker.onrender.com';

export class ApiHttpError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly code?: string;

  constructor(
    message: string,
    status: number,
    options?: { retryAfterSeconds?: number; code?: string }
  ) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.code = options?.code;
  }
}

export function normalizeBaseUrl(raw: string | undefined | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '');
}

export function getConfiguredBackendUrl(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(BACKEND_URL_STORAGE_KEY);
      if (saved && saved.trim()) {
        return normalizeBaseUrl(saved);
      }
    }
  } catch {
    // Ignore storage restriction
  }
  const envBase =
    typeof import.meta !== 'undefined'
      ? import.meta.env?.VITE_API_BASE_URL || import.meta.env?.VITE_API_URL
      : undefined;
  const normalizedEnv = normalizeBaseUrl(envBase);
  if (normalizedEnv) return normalizedEnv;
  try {
    if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
      return NATIVE_DEFAULT_BACKEND_URL;
    }
  } catch {
    // Capacitor unavailable
  }
  return '';
}

function isHttpsBrowserPage(): boolean {
  return typeof window !== 'undefined' && window.location?.protocol === 'https:';
}

function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function setConfiguredBackendUrl(url: string): void {
  const normalized = normalizeBaseUrl(url);
  try {
    if (typeof localStorage !== 'undefined') {
      if (normalized) {
        localStorage.setItem(BACKEND_URL_STORAGE_KEY, normalized);
      } else {
        localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage restriction
  }
}

export function resolveApiUrl(path: string): string {
  const base = getConfiguredBackendUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (!base) {
    return normalizedPath;
  }
  // Prevent mixed-content blocking when served over HTTPS (e.g. Render)
  if (isHttpsBrowserPage() && base.startsWith('http://') && !isLoopbackUrl(base)) {
    return `https://${base.slice(7)}${normalizedPath}`;
  }
  return `${base}${normalizedPath}`;
}

export function resolveWsUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getConfiguredBackendUrl();
  const httpsPage = isHttpsBrowserPage();

  if (base.startsWith('https://')) {
    return `wss://${base.slice(8)}${normalizedPath}`;
  }
  if (base.startsWith('http://')) {
    const protocol = httpsPage && !isLoopbackUrl(base) ? 'wss://' : 'ws://';
    return `${protocol}${base.slice(7)}${normalizedPath}`;
  }
  if (base.startsWith('wss://')) {
    return `${base}${normalizedPath}`;
  }
  if (base.startsWith('ws://')) {
    if (httpsPage && !isLoopbackUrl(base.replace(/^ws:\/\//, 'http://'))) {
      return `wss://${base.slice(5)}${normalizedPath}`;
    }
    return `${base}${normalizedPath}`;
  }

  if (typeof window !== 'undefined' && window.location) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${normalizedPath}`;
  }

  return normalizedPath;
}

async function parseErrorResponse(response: Response): Promise<ApiHttpError> {
  const retryHeader = response.headers.get('Retry-After');
  let retryAfterSeconds: number | undefined;
  if (retryHeader) {
    const parsed = Number(retryHeader);
    if (Number.isFinite(parsed) && parsed > 0) {
      retryAfterSeconds = Math.ceil(parsed);
    }
  }

  let message = `HTTP ${response.status} ${response.statusText}`;
  let code: string | undefined;

  try {
    const text = await response.text();
    if (text) {
      try {
        const json = JSON.parse(text) as {
          error?: string;
          message?: string;
          code?: string;
          retryAfterSeconds?: number;
          retryAfter?: number;
        };
        message = json.error || json.message || message;
        code = json.code;
        if (!retryAfterSeconds) {
          const bodyRetry = json.retryAfterSeconds ?? json.retryAfter;
          if (typeof bodyRetry === 'number' && Number.isFinite(bodyRetry) && bodyRetry > 0) {
            retryAfterSeconds = Math.ceil(bodyRetry);
          }
        }
      } catch {
        message = text.slice(0, 300);
      }
    }
  } catch {
    // Keep fallback status message
  }

  if (response.status === 429 && !retryAfterSeconds) {
    retryAfterSeconds = 15;
  }

  return new ApiHttpError(message, response.status, { retryAfterSeconds, code });
}

async function fetchJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(resolveApiUrl(path), {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return (await response.json()) as T;
}

// -----------------------------------------------------------------------------
// Health & Capabilities
// -----------------------------------------------------------------------------

export async function fetchHealth(
  signal?: AbortSignal
): Promise<{ ok: boolean; hostingMode?: string }> {
  return fetchJson<{ ok: boolean; hostingMode?: string }>('/api/health', {
    method: 'GET',
    signal,
  });
}

export async function fetchCapabilities(
  signalOrRefresh?: AbortSignal | boolean,
  signalArg?: AbortSignal
): Promise<CapabilitiesResponse> {
  const refresh = typeof signalOrRefresh === 'boolean' ? signalOrRefresh : false;
  const signal = typeof signalOrRefresh === 'boolean' ? signalArg : signalOrRefresh;
  const endpoint = refresh ? '/api/capabilities?refresh=true' : '/api/capabilities';
  return fetchJson<CapabilitiesResponse>(endpoint, {
    method: 'GET',
    signal,
  });
}

// -----------------------------------------------------------------------------
// Workspace Disk API
// -----------------------------------------------------------------------------

export async function listWorkspaceFiles(signal?: AbortSignal): Promise<WorkspaceFile[]> {
  const data = await fetchJson<WorkspaceFile[] | { files: WorkspaceFile[] }>(
    '/api/workspace/files',
    { method: 'GET', signal }
  );
  return Array.isArray(data) ? data : data.files ?? [];
}

export async function createWorkspaceFile(
  path: string,
  content: string
): Promise<WorkspaceFile> {
  const data = await fetchJson<WorkspaceFile | { file: WorkspaceFile }>('/api/workspace/files', {
    method: 'POST',
    body: JSON.stringify({ path, content }),
  });
  return 'file' in data ? data.file : data;
}

export async function writeWorkspaceFile(
  path: string,
  content: string,
  options?: { keepalive?: boolean; signal?: AbortSignal }
): Promise<WorkspaceFile> {
  const canKeepalive = Boolean(options?.keepalive) && content.length <= 60_000;
  const data = await fetchJson<WorkspaceFile | { file: WorkspaceFile }>('/api/workspace/files', {
    method: 'PUT',
    body: JSON.stringify({ path, content }),
    keepalive: canKeepalive,
    signal: options?.signal,
  });
  return 'file' in data ? data.file : data;
}

export async function renameWorkspaceFile(
  oldPath: string,
  newPath: string
): Promise<WorkspaceFile> {
  const data = await fetchJson<WorkspaceFile | { file: WorkspaceFile }>(
    '/api/workspace/files/rename',
    {
      method: 'PATCH',
      body: JSON.stringify({ oldPath, newPath }),
    }
  );
  return 'file' in data ? data.file : data;
}

export async function deleteWorkspaceFile(path: string): Promise<void> {
  const response = await fetch(
    resolveApiUrl(`/api/workspace/files?path=${encodeURIComponent(path)}`),
    { method: 'DELETE', credentials: 'include' }
  );
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
}

// -----------------------------------------------------------------------------
// Compile, Batch Run & Assembly
// -----------------------------------------------------------------------------

export interface CompileSyntaxRequest {
  language: SupportedLanguageId;
  files: WorkspaceFileInput[];
  entryFile: string;
  standard?: CppStandard | CStandard;
  buildMode?: BuildMode;
  deepCheck?: boolean;
  strictMode?: boolean;
}

export interface CompileSyntaxResponse extends SyntaxCheckOutput {
  foreignDiagnostics?: ForeignSyntaxDiagnostic[];
}

export async function checkSyntax(
  payload: CompileSyntaxRequest,
  signal?: AbortSignal
): Promise<CompileSyntaxResponse> {
  return fetchJson<CompileSyntaxResponse>('/api/compile', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export async function runBatch(
  request: RunRequest,
  signal?: AbortSignal
): Promise<ExecutionResult> {
  return fetchJson<ExecutionResult>('/api/run', {
    method: 'POST',
    body: JSON.stringify(request),
    signal,
  });
}

export interface FetchAssemblyRequest {
  files: WorkspaceFileInput[];
  entryFile: string;
  standard?: CppStandard | CStandard;
  optimization?: 'O0' | 'O2';
  isC?: boolean;
}

export async function fetchAssembly(
  payload: FetchAssemblyRequest,
  signal?: AbortSignal
): Promise<AssemblyResult> {
  return fetchJson<AssemblyResult>('/api/assembly', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

// -----------------------------------------------------------------------------
// AI Streaming (SSE) & Watchdog
// -----------------------------------------------------------------------------

export async function* streamAiResponse(
  request: AIStreamRequest,
  apiKey: string | null,
  signal?: AbortSignal
): AsyncGenerator<AIStreamEvent> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (apiKey && apiKey.trim()) {
    headers['x-provider-api-key'] = apiKey.trim();
  }

  const response = await fetch(resolveApiUrl('/api/ai/stream'), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  for await (const event of parseSseResponse(response, signal)) {
    yield event;
  }
}

function frameToAgentRepairEvent(frame: SseFrame): AgentRepairEvent | null {
  const trimmed = frame.data.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(frame.data);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid JSON';
    return {
      type: 'error',
      message: `Malformed SSE JSON payload: ${detail}`,
      code: 'SSE_PARSE_ERROR',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      type: 'error',
      message: 'Malformed SSE event payload: expected JSON object.',
      code: 'SSE_INVALID_EVENT',
    };
  }

  const record = parsed as Record<string, unknown>;
  const eventType = typeof record.type === 'string' ? record.type : frame.event;

  if (
    eventType !== 'trace_step' &&
    eventType !== 'text' &&
    eventType !== 'verified_patch' &&
    eventType !== 'error' &&
    eventType !== 'done'
  ) {
    return {
      type: 'error',
      message: `Unknown agent repair SSE event type: ${String(eventType)}`,
      code: 'SSE_UNKNOWN_EVENT',
    };
  }

  if (typeof record.type !== 'string') {
    return { ...record, type: eventType } as AgentRepairEvent;
  }

  return parsed as AgentRepairEvent;
}

export async function* streamAgentRepair(
  request: AgentRepairRequest,
  apiKey: string | null,
  signal?: AbortSignal
): AsyncGenerator<AgentRepairEvent> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (apiKey && apiKey.trim()) {
    headers['x-provider-api-key'] = apiKey.trim();
  }

  const response = await fetch(resolveApiUrl('/api/ai/agent-repair'), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (signal?.aborted) {
    return;
  }

  const parser = new SseParser();

  if (!response.body) {
    const raw = await response.text();
    for (const frame of parser.feed(raw)) {
      const ev = frameToAgentRepairEvent(frame);
      if (ev) yield ev;
    }
    for (const frame of parser.flush()) {
      const ev = frameToAgentRepairEvent(frame);
      if (ev) yield ev;
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (!signal?.aborted) {
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        throw err;
      }

      if (readResult.done) {
        break;
      }

      const textChunk = decoder.decode(readResult.value, { stream: true });
      for (const frame of parser.feed(textChunk)) {
        const ev = frameToAgentRepairEvent(frame);
        if (ev) yield ev;
      }
    }

    if (signal?.aborted) {
      return;
    }

    const tail = decoder.decode();
    if (tail) {
      for (const frame of parser.feed(tail)) {
        const ev = frameToAgentRepairEvent(frame);
        if (ev) yield ev;
      }
    }

    for (const frame of parser.flush()) {
      const ev = frameToAgentRepairEvent(frame);
      if (ev) yield ev;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
}

export async function requestWatchdog(
  request: WatchdogRequest,
  apiKey: string | null,
  signal?: AbortSignal
): Promise<WatchdogResponse> {
  const headers: Record<string, string> = {};
  if (apiKey && apiKey.trim()) {
    headers['x-provider-api-key'] = apiKey.trim();
  }

  return fetchJson<WatchdogResponse>('/api/ai/watchdog', {
    method: 'POST',
    headers,
    body: JSON.stringify(request),
    signal,
  });
}

export async function requestInlinePrediction(
  request: InlinePredictRequest,
  apiKey: string | null,
  signal?: AbortSignal
): Promise<InlinePredictResponse> {
  const headers: Record<string, string> = {};
  if (apiKey && apiKey.trim()) {
    headers['x-gemini-api-key'] = apiKey.trim();
  }

  return fetchJson<InlinePredictResponse>('/api/ai/predict', {
    method: 'POST',
    headers,
    body: JSON.stringify(request),
    signal,
  });
}

export async function unlockAdminKey(password: string): Promise<AdminUnlockStatusResponse> {
  return fetchJson<AdminUnlockStatusResponse>('/api/ai/unlock', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function lockAdminKey(): Promise<AdminUnlockStatusResponse> {
  return fetchJson<AdminUnlockStatusResponse>('/api/ai/lock', {
    method: 'POST',
  });
}

// -----------------------------------------------------------------------------
// WebSocket Helpers
// -----------------------------------------------------------------------------

export function createExecWebSocket(): WebSocket {
  return new WebSocket(resolveWsUrl('/ws/exec'));
}

export function createDebugWebSocket(): WebSocket {
  return new WebSocket(resolveWsUrl('/ws/debug'));
}
