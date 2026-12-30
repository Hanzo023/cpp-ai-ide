import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import {
  GoogleGenAI,
  ThinkingLevel as GenAIThinkingLevel,
  type Content,
  type Part,
} from '@google/genai';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  DEFAULT_GEMINI_FAST_MODEL,
  getGeminiFallbackChain,
  isFirstTokenTimeoutError,
  isOverloadOrQuotaError,
  normalizeGeminiModel,
  supportsMinimalThinking,
} from '../../shared/geminiModels';
import { computeSha256, extractSearchReplaceBlocks } from '../../shared/searchReplace';
import { SseParser } from '../../shared/sseParser';
import type {
  AIConversationTurn,
  AIStreamEvent,
  AIStreamRequest,
  InlinePredictRequest,
  InlinePredictResponse,
  LLMProvider,
  ProposedPatch,
  ThinkingLevel,
  WatchdogAlert,
  WatchdogRequest,
  WatchdogResponse,
} from '../../shared/types';
import {
  advanceGeminiKeyPool,
  assertSafeEndpoint,
  getGeminiKeyPool,
  getServerApiKeys,
  loadServerConfig,
  redactSecrets,
} from '../config';
import {
  buildInlinePredictPrompt,
  buildSocraticSystemPrompt,
  buildSystemPrompt,
  buildUserContextMessage,
  buildWatchdogPrompt,
} from './prompts';

export interface AiRequestAuthHeaders {
  providerApiKey?: string;
  geminiApiKey?: string;
  anthropicApiKey?: string;
  openaiApiKey?: string;
  allowServerKeys?: boolean;
}

const WATCHDOG_TTL_MS = 45_000;
const WATCHDOG_TIMEOUT_MS = 6_000;
const WATCHDOG_MAX_ENTRIES = 64;

interface WatchdogCacheEntry {
  response: WatchdogResponse;
  expiresAt: number;
}

const watchdogCache = new Map<string, WatchdogCacheEntry>();

function resolveProviderApiKey(
  provider: LLMProvider,
  headers?: AiRequestAuthHeaders
): string | undefined {
  const headerPrimary = headers?.providerApiKey?.trim();
  const headerGemini = headers?.geminiApiKey?.trim();
  const headerAnthropic = headers?.anthropicApiKey?.trim();
  const headerOpenai = headers?.openaiApiKey?.trim();
  const allowServer = headers?.allowServerKeys !== false;
  const envKeys = allowServer ? getServerApiKeys() : undefined;

  switch (provider) {
    case 'gemini':
      return headerPrimary || headerGemini || envKeys?.gemini;
    case 'anthropic':
      return headerPrimary || headerAnthropic || envKeys?.anthropic;
    case 'openai':
      return headerPrimary || headerOpenai || envKeys?.openai;
    case 'ollama':
      return headerPrimary || undefined;
  }
}

function resolveGeminiKeyCandidates(headers?: AiRequestAuthHeaders): {
  keys: string[];
  usingServerPool: boolean;
} {
  const headerKey = headers?.providerApiKey?.trim() || headers?.geminiApiKey?.trim();
  if (headerKey) {
    return { keys: [headerKey], usingServerPool: false };
  }
  if (headers?.allowServerKeys !== false) {
    return { keys: getGeminiKeyPool(), usingServerPool: true };
  }
  return { keys: [], usingServerPool: false };
}

function isQuotaExhaustedError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const status =
      (err as { status?: unknown; statusCode?: unknown }).status ??
      (err as { statusCode?: unknown }).statusCode;
    if (status === 429) {
      return true;
    }
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(message);
}

export function hasByokKeyForProvider(
  provider: LLMProvider | undefined,
  headers?: AiRequestAuthHeaders
): boolean {
  const target = provider ?? 'gemini';
  if (target === 'ollama') return false;
  return Boolean(resolveProviderApiKey(target, { ...headers, allowServerKeys: false }));
}

function mapGeminiThinkingLevel(
  level: ThinkingLevel | undefined,
  model: string
): GenAIThinkingLevel {
  switch (level) {
    case 'high':
      return GenAIThinkingLevel.HIGH;
    case 'medium':
      return GenAIThinkingLevel.MEDIUM;
    case 'low':
    default:
      return supportsMinimalThinking(model)
        ? GenAIThinkingLevel.MINIMAL
        : GenAIThinkingLevel.LOW;
  }
}

function formatRetryDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const totalMinutes = Math.ceil(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function parseRetrySecondsFromText(text: string): number | undefined {
  const retryDelayJson = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(text);
  if (retryDelayJson) {
    const val = Math.ceil(Number(retryDelayJson[1]));
    if (Number.isFinite(val) && val > 0) return val;
  }

  const hmsMatch = /retry in\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?/i.exec(text);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const h = Number(hmsMatch[1] ?? 0);
    const m = Number(hmsMatch[2] ?? 0);
    const s = Number(hmsMatch[3] ?? 0);
    const total = Math.ceil(h * 3600 + m * 60 + s);
    if (Number.isFinite(total) && total > 0) return total;
  }
  return undefined;
}

function unwrapJsonErrorEnvelope(raw: string): {
  innerMessage: string;
  retryAfterSeconds?: number;
  quotaModel?: string;
  quotaValue?: string;
  quotaId?: string;
} {
  let current = raw.trim();
  let retryAfterSeconds = parseRetrySecondsFromText(current);
  let quotaModel: string | undefined;
  let quotaValue: string | undefined;
  let quotaId: string | undefined;

  for (let depth = 0; depth < 4; depth += 1) {
    if (!current.startsWith('{')) break;
    try {
      const parsed = JSON.parse(current) as Record<string, unknown>;
      const errObj =
        parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as Record<string, unknown>)
          : parsed;

      if (Array.isArray(errObj.details)) {
        for (const detail of errObj.details) {
          if (!detail || typeof detail !== 'object') continue;
          const d = detail as Record<string, unknown>;
          if (typeof d.retryDelay === 'string') {
            const sec = Number.parseFloat(d.retryDelay.replace(/s$/i, ''));
            if (Number.isFinite(sec) && sec > 0) {
              retryAfterSeconds = Math.ceil(sec);
            }
          }
          if (Array.isArray(d.violations) && d.violations.length > 0) {
            const v = d.violations[0] as Record<string, unknown>;
            if (typeof v.quotaId === 'string') quotaId = v.quotaId;
            if (typeof v.quotaValue === 'string') quotaValue = v.quotaValue;
            const dims = v.quotaDimensions as Record<string, unknown> | undefined;
            if (dims && typeof dims.model === 'string') quotaModel = dims.model;
          }
        }
      }

      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        current = errObj.message.trim();
        retryAfterSeconds = retryAfterSeconds ?? parseRetrySecondsFromText(current);
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  return {
    innerMessage: current,
    retryAfterSeconds,
    quotaModel,
    quotaValue,
    quotaId,
  };
}

export function classifyProviderError(
  err: unknown,
  extraSecrets?: Array<string | undefined>
): {
  message: string;
  code: string;
  retryAfterSeconds?: number;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const statusMatch = /\b(401|403|429|500|502|503|504)\b/.exec(rawMessage);
  const status = statusMatch?.[1];
  const { innerMessage, retryAfterSeconds, quotaModel, quotaValue, quotaId } =
    unwrapJsonErrorEnvelope(rawMessage);

  if (status === '429' || /rate limit|quota|resource_exhausted/i.test(rawMessage)) {
    const retryText = retryAfterSeconds ? formatRetryDuration(retryAfterSeconds) : '';
    const isDailyOrFreeTier =
      Boolean(quotaId && /FreeTier|PerDay/i.test(quotaId)) ||
      /free tier|per day/i.test(innerMessage) ||
      (retryAfterSeconds !== undefined && retryAfterSeconds >= 3600);

    const isPaidTierOnlyModel = Boolean(
      quotaModel && /gemini-4-(?:carbon|neon)/i.test(quotaModel)
    );
    const cleanMsg = isPaidTierOnlyModel
      ? `Pay-as-you-go API billing required for ${quotaModel}. Google AI Pro and Ultra subscriptions do not include API access to Carbon or Neon — link billing to your API key project or switch to Gemini 3.5 Flash-Lite or Gemini 3.8 Flash.`
      : isDailyOrFreeTier
        ? `Gemini daily quota exceeded${quotaModel ? ` for ${quotaModel}` : ''}${
            quotaValue ? ` (Free Tier limit: ${quotaValue}/day)` : ''
          }.${retryText ? ` Retry in ${retryText},` : ''} Switch to Gemini 3.5 Flash-Lite or Gemini 3.8 Flash, or update GEMINI_API_KEY in .env.`
        : `Rate limit exceeded${quotaModel ? ` for ${quotaModel}` : ''}.${
            retryText ? ` Retry in ${retryText}.` : ' Please wait a moment and retry.'
          }`;

    return {
      message: redactSecrets(cleanMsg, extraSecrets),
      code: 'RATE_LIMIT',
      retryAfterSeconds,
    };
  }

  if (
    status === '503' ||
    status === '504' ||
    /unavailable|high demand|overloaded|temporarily unavailable/i.test(rawMessage)
  ) {
    return {
      message: redactSecrets(
        'Selected Gemini model is temporarily overloaded or experiencing high demand. Switch to Gemini 3.5 Flash-Lite or Gemini 3.8 Flash and retry.',
        extraSecrets
      ),
      code: 'OVERLOADED',
      retryAfterSeconds,
    };
  }

  if (status === '401' || status === '403' || /api key|unauthorized|permission/i.test(rawMessage)) {
    return { message: redactSecrets(innerMessage, extraSecrets), code: 'AUTH_ERROR' };
  }
  if (/abort|cancel|timeout/i.test(rawMessage)) {
    return { message: redactSecrets(innerMessage, extraSecrets), code: 'ABORTED' };
  }
  return { message: redactSecrets(innerMessage, extraSecrets), code: 'PROVIDER_ERROR' };
}

function buildConversationTurns(request: AIStreamRequest): {
  systemPrompt: string;
  turns: AIConversationTurn[];
} {
  const systemPrompt =
    request.agentMode === 'socratic_tutor'
      ? buildSocraticSystemPrompt(request.context, request.explanationLanguage ?? 'en')
      : buildSystemPrompt(request.context);
  const contextText = buildUserContextMessage(request.context);
  const turns = request.messages.map((m) => ({ ...m }));

  if (turns.length === 0) {
    turns.push({ role: 'user', content: contextText });
  } else {
    const lastUserIdx = [...turns].reverse().findIndex((t) => t.role === 'user');
    if (lastUserIdx !== -1) {
      const targetIdx = turns.length - 1 - lastUserIdx;
      turns[targetIdx] = {
        ...turns[targetIdx],
        content: `${contextText}\n\n[USER REQUEST]\n${turns[targetIdx].content}`,
      };
    } else {
      turns.push({ role: 'user', content: contextText });
    }
  }

  return { systemPrompt, turns };
}

function toGeminiContents(turns: AIConversationTurn[]): Content[] {
  return turns.map((turn) => {
    const parts: Part[] = [{ text: turn.content }];
    if (turn.role === 'user' && turn.attachments) {
      for (const att of turn.attachments) {
        if (att.dataBase64 && att.mimeType) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        }
      }
    }
    return {
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });
}

const DEFAULT_MAX_ERROR_BODY_BYTES = 64 * 1024; // 64 KB
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024; // 16 MB

export interface SafeEndpointFetchOptions {
  allowLoopback?: boolean;
  requireHttps?: boolean;
  maxErrorBodyBytes?: number;
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
}

function extractFetchUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

async function readCappedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > maxBytes ? buf.subarray(0, maxBytes) : buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already released reader
    }
  }
  return Buffer.concat(chunks, total);
}

function createByteCappedStream(
  source: ReadableStream<Uint8Array>,
  maxBytes: number
): ReadableStream<Uint8Array> {
  let received = 0;
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      if (!value) return;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        controller.error(new Error(`Upstream response exceeded ${maxBytes} byte limit`));
        return;
      }
      controller.enqueue(value);
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
    },
  });
}

/**
 * Wraps `fetch` for outbound AI provider requests with strict SSRF protection:
 * - Validates scheme (HTTPS required when `requireHttps` is true)
 * - Validates static URL and DNS resolution via `assertSafeEndpoint`
 * - Enforces `redirect: 'error'` so 3xx responses cannot pivot to private IPs
 * - Caps error and streaming response body sizes to prevent OOM DoS
 */
export function createSafeEndpointFetch(options?: SafeEndpointFetchOptions): typeof fetch {
  const allowLoopback = Boolean(options?.allowLoopback);
  const requireHttps = Boolean(options?.requireHttps);
  const maxErrorBodyBytes = options?.maxErrorBodyBytes ?? DEFAULT_MAX_ERROR_BODY_BYTES;
  const maxResponseBytes = options?.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const baseFetch = options?.fetchImpl ?? globalThis.fetch;

  return async (input, init) => {
    const urlString = extractFetchUrl(input);
    let parsed: URL;
    try {
      parsed = new URL(urlString);
    } catch {
      throw new Error('Blocked unsafe or malformed endpoint URL');
    }
    if (requireHttps && parsed.protocol !== 'https:') {
      throw new Error('Blocked unsafe non-HTTPS endpoint URL');
    }

    await assertSafeEndpoint(urlString, { allowLoopback });

    const response = await baseFetch(input, {
      ...init,
      redirect: 'error',
    });

    if (!response.ok) {
      const cappedBytes = await readCappedBytes(response, maxErrorBodyBytes);
      const headers = new Headers(response.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      return new Response(Buffer.from(cappedBytes), {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    const declaredLength = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Upstream response exceeded ${maxResponseBytes} byte limit`);
    }

    if (response.body) {
      const cappedStream = createByteCappedStream(response.body, maxResponseBytes);
      return new Response(cappedStream, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    return response;
  };
}

function createGeminiClient(
  apiKey: string,
  customBaseUrl?: string,
  safeFetch?: typeof fetch
): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      ...(customBaseUrl ? { baseUrl: customBaseUrl } : {}),
      ...(safeFetch ? { fetch: safeFetch } : {}),
      // Explicitly pass key via x-goog-api-key header (never query ?key=)
      headers: {
        'x-goog-api-key': apiKey,
      },
    },
  });
}

function buildProposedPatch(
  block: ReturnType<typeof extractSearchReplaceBlocks>[number],
  request: AIStreamRequest
): ProposedPatch {
  return {
    id: crypto.randomUUID(),
    fileName: block.fileName || request.context.fileName,
    baseHash: request.context.baseHash,
    searchBlock: block.search,
    replaceBlock: block.replace,
    explanation: block.explanation,
    status: 'pending',
  };
}

const GEMINI_FIRST_TOKEN_TIMEOUT_MS = 5_000;

function createFirstTokenTimeoutError(model: string): Error {
  const err = new Error(`First-token timeout waiting for ${model}.`);
  err.name = 'FirstTokenTimeoutError';
  return err;
}

async function streamGemini(
  request: AIStreamRequest,
  apiKeys: string | string[],
  signal: AbortSignal,
  emit: (event: AIStreamEvent) => void,
  options?: { usingServerPool?: boolean }
): Promise<{
  fullText: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  modelUsed: string;
}> {
  const config = loadServerConfig();
  const candidates = getGeminiFallbackChain(request.model?.trim() || config.defaultGeminiModel);
  const keyPool = (Array.isArray(apiKeys) ? apiKeys : [apiKeys]).filter(Boolean);
  const usingServerPool = Boolean(options?.usingServerPool);
  let customBaseUrl: string | undefined;

  if (request.customEndpoint?.trim()) {
    if (usingServerPool) {
      throw new Error('Blocked unsafe custom endpoint: server API keys cannot be sent to custom endpoints');
    }
    const trimmed = request.customEndpoint.trim();
    if (config.publicCloudMode && !/^https:\/\//i.test(trimmed)) {
      throw new Error('Blocked unsafe custom endpoint: HTTPS is required in public cloud mode');
    }
    await assertSafeEndpoint(trimmed, { allowLoopback: false });
    customBaseUrl = trimmed.replace(/\/+$/, '');
  }

  const safeFetch = createSafeEndpointFetch({
    allowLoopback: false,
    requireHttps: config.publicCloudMode || !customBaseUrl,
  });

  const { systemPrompt, turns } = buildConversationTurns(request);
  const contents = toGeminiContents(turns);

  let lastError: unknown;

  modelLoop: for (let i = 0; i < candidates.length; i++) {
    if (signal.aborted) break;

    const candidateModel = candidates[i];
    const hasFallback = i < candidates.length - 1;
    const isLegacyGemini25 = /gemini-2\.5/i.test(candidateModel);

    for (let keyIdx = 0; keyIdx < keyPool.length; keyIdx++) {
      if (signal.aborted) break modelLoop;

      const ai = createGeminiClient(keyPool[keyIdx], customBaseUrl, safeFetch);
      const hasNextKey = usingServerPool && keyIdx < keyPool.length - 1;

      const attemptController = new AbortController();
      const onCallerAbort = () => attemptController.abort();
      signal.addEventListener('abort', onCallerAbort, { once: true });

      let timedOutFirstToken = false;
      let firstTokenTimer: ReturnType<typeof setTimeout> | null = null;
      if (hasFallback) {
        firstTokenTimer = setTimeout(() => {
          timedOutFirstToken = true;
          attemptController.abort();
        }, GEMINI_FIRST_TOKEN_TIMEOUT_MS);
      }

      const clearFirstTokenTimer = () => {
        if (firstTokenTimer) {
          clearTimeout(firstTokenTimer);
          firstTokenTimer = null;
        }
      };

      let fullText = '';
      let sawTextDelta = false;
      let inputTokens: number | undefined;
      let outputTokens: number | undefined;

      try {
        const responseStream = await ai.models.generateContentStream({
          model: candidateModel,
          contents,
          config: {
            systemInstruction: systemPrompt,
            ...(isLegacyGemini25
              ? {}
              : {
                  thinkingConfig: {
                    includeThoughts: true,
                    thinkingLevel: mapGeminiThinkingLevel(
                      request.thinkingLevel,
                      candidateModel
                    ),
                  },
                }),
            abortSignal: attemptController.signal,
          },
        });

        for await (const chunk of responseStream) {
          if (signal.aborted) break;

          const parts = chunk.candidates?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            if (!part.text) continue;
            clearFirstTokenTimer();
            if (part.thought) {
              emit({ type: 'thought', delta: part.text });
            } else {
              sawTextDelta = true;
              fullText += part.text;
              emit({ type: 'text', delta: part.text });
            }
          }

          if (chunk.usageMetadata) {
            inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
            const candTokens = chunk.usageMetadata.candidatesTokenCount ?? 0;
            const thoughtTokens = chunk.usageMetadata.thoughtsTokenCount ?? 0;
            if (candTokens > 0 || thoughtTokens > 0) {
              outputTokens = candTokens + thoughtTokens;
            }
          }
        }

        if (timedOutFirstToken && !sawTextDelta && !signal.aborted) {
          throw createFirstTokenTimeoutError(candidateModel);
        }

        return {
          fullText,
          usage:
            inputTokens !== undefined || outputTokens !== undefined
              ? { inputTokens, outputTokens }
              : undefined,
          modelUsed: candidateModel,
        };
      } catch (err) {
        if (signal.aborted) {
          throw err;
        }
        const effectiveErr = timedOutFirstToken
          ? createFirstTokenTimeoutError(candidateModel)
          : err;
        lastError = effectiveErr;

        // Rotate across server pool keys on 429 quota exhaustion before switching models
        if (!sawTextDelta && hasNextKey && isQuotaExhaustedError(effectiveErr)) {
          advanceGeminiKeyPool();
          emit({
            type: 'thought',
            delta: 'Server key quota reached — retrying with backup key…\n',
          });
          continue;
        }

        if (
          !sawTextDelta &&
          hasFallback &&
          (isOverloadOrQuotaError(effectiveErr) || isFirstTokenTimeoutError(effectiveErr))
        ) {
          if (usingServerPool && keyPool.length > 1 && isQuotaExhaustedError(effectiveErr)) {
            advanceGeminiKeyPool();
          }
          const nextModel = candidates[i + 1];
          emit({
            type: 'thought',
            delta: `Model ${candidateModel} is busy/high-demand — switching to ${nextModel}…\n`,
          });
          continue modelLoop;
        }

        throw effectiveErr;
      } finally {
        clearFirstTokenTimer();
        signal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  throw lastError ?? new Error('No Gemini model candidate succeeded.');
}

async function streamAnthropic(
  request: AIStreamRequest,
  apiKey: string,
  signal: AbortSignal,
  emit: (event: AIStreamEvent) => void
): Promise<{
  fullText: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}> {
  const config = loadServerConfig();
  let baseURL: string | undefined;
  if (request.customEndpoint?.trim()) {
    const trimmed = request.customEndpoint.trim();
    if (config.publicCloudMode && !/^https:\/\//i.test(trimmed)) {
      throw new Error('Blocked unsafe custom endpoint: HTTPS is required in public cloud mode');
    }
    await assertSafeEndpoint(trimmed, { allowLoopback: false });
    baseURL = trimmed.replace(/\/+$/, '');
  }

  const safeFetch = createSafeEndpointFetch({
    allowLoopback: false,
    requireHttps: config.publicCloudMode || !baseURL,
  });

  const client = new Anthropic({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
    fetch: safeFetch,
  });
  const model = request.model?.trim() || 'claude-3-7-sonnet-latest';
  const { systemPrompt, turns } = buildConversationTurns(request);

  const supportsThinking = /claude-(?:3-7|sonnet-4|opus-4|haiku-4|4)/i.test(model);
  const thinkingBudget =
    request.thinkingLevel === 'high' ? 4096 : request.thinkingLevel === 'medium' ? 2048 : 0;

  // Anthropic requires alternating user/assistant turns starting with 'user'
  const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const turn of turns) {
    const prev = anthropicMessages[anthropicMessages.length - 1];
    if (prev && prev.role === turn.role) {
      prev.content = `${prev.content}\n\n${turn.content}`;
    } else if (!prev && turn.role === 'assistant') {
      anthropicMessages.push({ role: 'user', content: '(Context follows)' });
      anthropicMessages.push({ role: 'assistant', content: turn.content });
    } else {
      anthropicMessages.push({ role: turn.role, content: turn.content });
    }
  }

  const stream = await client.messages.create(
    {
      model,
      max_tokens: supportsThinking && thinkingBudget > 0 ? 8192 : 4096,
      system: systemPrompt,
      messages: anthropicMessages,
      stream: true,
      ...(supportsThinking && thinkingBudget > 0
        ? { thinking: { type: 'enabled' as const, budget_tokens: thinkingBudget } }
        : {}),
    },
    { signal }
  );

  let fullText = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  for await (const event of stream) {
    if (signal.aborted) break;

    if (event.type === 'message_start') {
      inputTokens = event.message.usage?.input_tokens ?? inputTokens;
    } else if (event.type === 'message_delta') {
      outputTokens = event.usage?.output_tokens ?? outputTokens;
    } else if (event.type === 'content_block_delta') {
      if (event.delta.type === 'thinking_delta') {
        emit({ type: 'thought', delta: event.delta.thinking });
      } else if (event.delta.type === 'text_delta') {
        fullText += event.delta.text;
        emit({ type: 'text', delta: event.delta.text });
      }
    }
  }

  return {
    fullText,
    usage:
      inputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, outputTokens }
        : undefined,
  };
}

async function streamOpenAiCompatible(
  request: AIStreamRequest,
  endpointUrl: string,
  apiKey: string | undefined,
  signal: AbortSignal,
  emit: (event: AIStreamEvent) => void,
  options?: { allowLoopback?: boolean; requireHttps?: boolean }
): Promise<{
  fullText: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}> {
  const { systemPrompt, turns } = buildConversationTurns(request);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const safeFetch = createSafeEndpointFetch({
    allowLoopback: Boolean(options?.allowLoopback),
    requireHttps: Boolean(options?.requireHttps),
  });

  const response = await safeFetch(endpointUrl, {
    method: 'POST',
    headers,
    signal,
    redirect: 'error',
    body: JSON.stringify({
      model: request.model,
      stream: true,
      ...(request.provider === 'openai' ? { stream_options: { include_usage: true } } : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        ...turns.map((t) => ({ role: t.role, content: t.content })),
      ],
    }),
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}: ${redactSecrets(errBody, [apiKey]) || response.statusText}`);
  }

  if (!response.body) {
    throw new Error('Upstream AI provider returned an empty response body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const sseParser = new SseParser();

  let fullText = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  const processFrameData = (rawData: string) => {
    if (!rawData || rawData === '[DONE]') return;
    try {
      const parsed = JSON.parse(rawData) as {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const delta = parsed.choices?.[0]?.delta;
      const thoughtDelta = delta?.reasoning_content ?? delta?.reasoning;
      if (thoughtDelta) {
        emit({ type: 'thought', delta: thoughtDelta });
      }
      if (delta?.content) {
        fullText += delta.content;
        emit({ type: 'text', delta: delta.content });
      }
      if (parsed.usage) {
        inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
        outputTokens = parsed.usage.completion_tokens ?? outputTokens;
      }
    } catch {
      // Ignore malformed keepalive fragments
    }
  };

  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const textChunk = decoder.decode(value, { stream: true });
      for (const frame of sseParser.feed(textChunk)) {
        processFrameData(frame.data);
      }
    }

    for (const frame of sseParser.flush()) {
      processFrameData(frame.data);
    }
  } finally {
    await reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      // Ignore already released lock
    }
  }

  return {
    fullText,
    usage:
      inputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, outputTokens }
        : undefined,
  };
}

export async function streamAiResponse(
  request: AIStreamRequest,
  authHeaders: AiRequestAuthHeaders,
  signal: AbortSignal,
  emit: (event: AIStreamEvent) => void
): Promise<void> {
  const config = loadServerConfig();
  const envKeys = getServerApiKeys();
  const model = request.model?.trim() || config.defaultGeminiModel;
  const customEndpoint = request.customEndpoint?.trim() || undefined;

  try {
    // NEVER send server API keys to a client-supplied customEndpoint, and require HTTPS in publicCloudMode.
    if (
      customEndpoint &&
      (request.provider === 'gemini' ||
        request.provider === 'anthropic' ||
        request.provider === 'openai')
    ) {
      if (config.publicCloudMode && !/^https:\/\//i.test(customEndpoint)) {
        emit({
          type: 'error',
          code: 'UNSAFE_ENDPOINT',
          message: 'Blocked unsafe custom endpoint: HTTPS is required in public cloud mode.',
        });
        return;
      }
      if (!hasByokKeyForProvider(request.provider, authHeaders)) {
        emit({
          type: 'error',
          code: 'BYOK_REQUIRED_FOR_CUSTOM_ENDPOINT',
          message:
            'A client-supplied API key (BYOK) is required when using a custom endpoint. Server API keys are never sent to custom endpoints.',
        });
        return;
      }
    }

    const effectiveAuthHeaders: AiRequestAuthHeaders =
      customEndpoint && request.provider !== 'ollama'
        ? { ...authHeaders, allowServerKeys: false }
        : authHeaders;

    let result: {
      fullText: string;
      usage?: { inputTokens?: number; outputTokens?: number };
      modelUsed?: string;
    };

    if (request.provider === 'gemini') {
      const { keys, usingServerPool } = resolveGeminiKeyCandidates(effectiveAuthHeaders);
      if (keys.length === 0) {
        emit({
          type: 'error',
          code: 'MISSING_API_KEY',
          message: 'Gemini API key is missing. Add one in Settings > AI & Vault or .env.',
        });
        return;
      }
      result = await streamGemini(request, keys, signal, emit, { usingServerPool });
    } else if (request.provider === 'anthropic') {
      const apiKey = resolveProviderApiKey('anthropic', effectiveAuthHeaders);
      if (!apiKey) {
        emit({
          type: 'error',
          code: 'MISSING_API_KEY',
          message: 'Anthropic API key is missing. Add one in Settings > AI & Vault or .env.',
        });
        return;
      }
      result = await streamAnthropic(request, apiKey, signal, emit);
    } else if (request.provider === 'openai') {
      const apiKey = resolveProviderApiKey('openai', effectiveAuthHeaders);
      if (!apiKey) {
        emit({
          type: 'error',
          code: 'MISSING_API_KEY',
          message: 'OpenAI API key is missing. Add one in Settings > AI & Vault or .env.',
        });
        return;
      }
      const rawEndpoint =
        customEndpoint || 'https://api.openai.com/v1/chat/completions';
      const normalizedEndpoint = rawEndpoint.endsWith('/chat/completions')
        ? rawEndpoint
        : `${rawEndpoint.replace(/\/+$/, '')}/chat/completions`;
      await assertSafeEndpoint(normalizedEndpoint, { allowLoopback: false });
      result = await streamOpenAiCompatible(request, normalizedEndpoint, apiKey, signal, emit, {
        allowLoopback: false,
        requireHttps: config.publicCloudMode || !customEndpoint,
      });
    } else if (request.provider === 'ollama') {
      if (config.publicCloudMode || !config.allowLocalEndpoints) {
        emit({
          type: 'error',
          code: 'OLLAMA_DISABLED',
          message:
            'Local Ollama endpoints are disabled when PUBLIC_CLOUD_MODE=true or ALLOW_LOCAL_ENDPOINTS=false.',
        });
        return;
      }
      const base = customEndpoint || envKeys.ollamaBaseUrl;
      const endpoint = base.endsWith('/chat/completions')
        ? base
        : `${base.replace(/\/+$/, '')}/chat/completions`;
      await assertSafeEndpoint(endpoint, { allowLoopback: true });
      const apiKey = resolveProviderApiKey('ollama', authHeaders);
      result = await streamOpenAiCompatible(request, endpoint, apiKey, signal, emit, {
        allowLoopback: true,
        requireHttps: false,
      });
    } else {
      emit({
        type: 'error',
        code: 'UNSUPPORTED_PROVIDER',
        message: `Unsupported LLM provider: ${String(request.provider)}`,
      });
      return;
    }

    if (signal.aborted) return;

    const blocks = extractSearchReplaceBlocks(result.fullText);
    for (const block of blocks) {
      emit({
        type: 'patch',
        patch: buildProposedPatch(block, request),
      });
    }

    emit({
      type: 'done',
      model: result.modelUsed ?? model,
      usage: result.usage,
    });
  } catch (err) {
    if (signal.aborted) return;
    const { message, code, retryAfterSeconds } = classifyProviderError(err, [
      authHeaders.providerApiKey,
      authHeaders.geminiApiKey,
      authHeaders.anthropicApiKey,
      authHeaders.openaiApiKey,
    ]);
    emit({ type: 'error', message, code, retryAfterSeconds });
  }
}

// -----------------------------------------------------------------------------
// Debounced Watchdog (45s LRU + 6s AbortController Timeout)
// -----------------------------------------------------------------------------

function isUnfinishedCursorLine(code: string, cursorLine: number): boolean {
  const lines = code.split(/\r?\n/);
  const activeLine = lines[cursorLine - 1];
  if (activeLine === undefined) return false;
  const trimmed = activeLine.trim();
  if (!trimmed) return false;

  // Common incomplete typing patterns on the line the developer is actively editing
  if (/[=+\-*/%&|^!<>?:.,(\[{]$/.test(trimmed)) return true;
  if (/^(?:#include|import|from|using|namespace|template|class|struct|if|for|while)\s*$/.test(trimmed)) {
    return true;
  }

  // Unbalanced quotes on the active line
  const singleQuotes = (trimmed.match(/(?<!\\)'/g) ?? []).length;
  const doubleQuotes = (trimmed.match(/(?<!\\)"/g) ?? []).length;
  if (singleQuotes % 2 !== 0 || doubleQuotes % 2 !== 0) return true;

  return false;
}

function setWatchdogCache(key: string, response: WatchdogResponse): void {
  const now = Date.now();
  for (const [k, v] of watchdogCache.entries()) {
    if (v.expiresAt <= now) {
      watchdogCache.delete(k);
    }
  }
  if (watchdogCache.has(key)) {
    watchdogCache.delete(key);
  } else if (watchdogCache.size >= WATCHDOG_MAX_ENTRIES) {
    const oldestKey = watchdogCache.keys().next().value;
    if (oldestKey !== undefined) {
      watchdogCache.delete(oldestKey);
    }
  }
  watchdogCache.set(key, {
    response,
    expiresAt: now + WATCHDOG_TTL_MS,
  });
}

function parseWatchdogJson(
  rawText: string,
  fileName: string,
  baseHash: string
): WatchdogResponse {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned) as {
    status?: 'clean' | 'alert';
    alert?: {
      line?: number;
      severity?: 'warning' | 'info' | 'error';
      title?: string;
      explanation?: string;
      search?: string;
      replace?: string;
    };
  };

  if (parsed.status !== 'alert' || !parsed.alert?.title || !parsed.alert?.explanation) {
    return { status: 'clean' };
  }

  const alert: WatchdogAlert = {
    id: crypto.randomUUID(),
    line: Math.max(1, Number(parsed.alert.line) || 1),
    severity:
      parsed.alert.severity === 'error' ||
      parsed.alert.severity === 'info' ||
      parsed.alert.severity === 'warning'
        ? parsed.alert.severity
        : 'warning',
    title: parsed.alert.title,
    explanation: parsed.alert.explanation,
    ...(parsed.alert.search && parsed.alert.replace !== undefined
      ? {
          suggestedPatch: {
            id: crypto.randomUUID(),
            fileName,
            baseHash,
            searchBlock: parsed.alert.search,
            replaceBlock: parsed.alert.replace,
            status: 'pending' as const,
          },
        }
      : {}),
  };

  return { status: 'alert', alert };
}

export async function checkWatchdog(
  request: WatchdogRequest,
  authHeaders: AiRequestAuthHeaders,
  externalSignal?: AbortSignal
): Promise<WatchdogResponse> {
  if (externalSignal?.aborted) {
    return { status: 'skipped' };
  }
  if (!request.code || request.code.trim().length < 5) {
    return { status: 'skipped' };
  }

  // Skip while user is mid-statement on active cursor line without unrelated diagnostics
  const hasNonCursorDiag = request.diagnostics.some((d) => d.line !== request.cursorLine);
  if (isUnfinishedCursorLine(request.code, request.cursorLine) && !hasNonCursorDiag) {
    return { status: 'skipped' };
  }

  const config = loadServerConfig();
  const provider: LLMProvider = request.provider ?? 'gemini';
  const apiKey = resolveProviderApiKey(provider, authHeaders);

  if (provider !== 'ollama' && !apiKey) {
    return { status: 'skipped' };
  }

  if (provider === 'ollama' && (config.publicCloudMode || !config.allowLocalEndpoints)) {
    return { status: 'skipped' };
  }

  const isByokRequest =
    hasByokKeyForProvider(provider, authHeaders) || authHeaders.allowServerKeys === false;

  const [fileHash, diagHash] = await Promise.all([
    computeSha256(request.code),
    computeSha256(JSON.stringify(request.diagnostics ?? [])),
  ]);
  const cacheKey = `${fileHash}:${diagHash}:${request.cursorLine}:${request.language}:${provider}`;

  if (!isByokRequest) {
    const cached = watchdogCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      // Refresh LRU position
      watchdogCache.delete(cacheKey);
      watchdogCache.set(cacheKey, cached);
      return { ...cached.response, cached: true };
    }
    if (cached) {
      watchdogCache.delete(cacheKey);
    }
  }

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), WATCHDOG_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const { system, user } = buildWatchdogPrompt(request);
    let rawJson = '';

    if (provider === 'gemini') {
      const safeFetch = createSafeEndpointFetch({ allowLoopback: false, requireHttps: true });
      const ai = createGeminiClient(apiKey!, undefined, safeFetch);
      const primaryModel = normalizeGeminiModel(
        request.model?.trim() || config.watchdogGeminiModel
      );
      const fallbackModel =
        primaryModel === DEFAULT_GEMINI_FAST_MODEL
          ? DEFAULT_GEMINI_CHAT_MODEL
          : DEFAULT_GEMINI_FAST_MODEL;
      const callWatchdog = (targetModel: string) =>
        ai.models.generateContent({
          model: targetModel,
          contents: [{ role: 'user', parts: [{ text: user }] }],
          config: {
            systemInstruction: system,
            temperature: 1.0,
            responseMimeType: 'application/json',
            abortSignal: controller.signal,
          },
        });
      let response: Awaited<ReturnType<typeof callWatchdog>>;
      try {
        response = await callWatchdog(primaryModel);
      } catch (err) {
        if (!controller.signal.aborted && isOverloadOrQuotaError(err)) {
          response = await callWatchdog(fallbackModel);
        } else {
          throw err;
        }
      }
      rawJson = response.text ?? '{"status":"clean"}';
    } else if (provider === 'anthropic') {
      const safeFetch = createSafeEndpointFetch({ allowLoopback: false, requireHttps: true });
      const client = new Anthropic({ apiKey: apiKey!, fetch: safeFetch });
      const msg = await client.messages.create(
        {
          model: request.model?.trim() || 'claude-3-5-haiku-latest',
          max_tokens: 512,
          system,
          messages: [{ role: 'user', content: user }],
        },
        { signal: controller.signal }
      );
      const textBlock = msg.content.find((b) => b.type === 'text');
      rawJson = textBlock && textBlock.type === 'text' ? textBlock.text : '{"status":"clean"}';
    } else {
      const envKeys = getServerApiKeys();
      const isOllama = provider === 'ollama';
      const endpoint = isOllama
        ? `${envKeys.ollamaBaseUrl}/chat/completions`
        : 'https://api.openai.com/v1/chat/completions';
      const safeFetch = createSafeEndpointFetch({
        allowLoopback: isOllama,
        requireHttps: !isOllama,
      });

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const res = await safeFetch(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        redirect: 'error',
        body: JSON.stringify({
          model: request.model?.trim() || (isOllama ? 'llama3.2' : 'gpt-4o-mini'),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      if (!res.ok) {
        return { status: 'skipped' };
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawJson = data.choices?.[0]?.message?.content ?? '{"status":"clean"}';
    }

    const result = parseWatchdogJson(rawJson, request.fileName, fileHash);
    if (!isByokRequest) {
      setWatchdogCache(cacheKey, result);
    }
    return result;
  } catch {
    return { status: 'skipped' };
  } finally {
    clearTimeout(timeoutTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function clearWatchdogCache(): void {
  watchdogCache.clear();
}

// -----------------------------------------------------------------------------
// Low-Latency Inline Code Prediction (Gemini FIM + Comment-to-Code + LRU/TTL)
// -----------------------------------------------------------------------------

const INLINE_PREDICT_TTL_MS = 30_000;
const INLINE_PREDICT_TIMEOUT_MS = 4_000;
const INLINE_PREDICT_MAX_ENTRIES = 128;
const INLINE_PREDICT_MAX_LINES = 24;
const INLINE_PREDICT_MAX_CHARS = 1600;
const INLINE_OVERLAP_WINDOW = 200;

interface InlinePredictCacheEntry {
  response: InlinePredictResponse;
  expiresAt: number;
}

const inlinePredictCache = new Map<string, InlinePredictCacheEntry>();

function setInlinePredictCache(key: string, response: InlinePredictResponse): void {
  const now = Date.now();
  for (const [k, v] of inlinePredictCache.entries()) {
    if (v.expiresAt <= now) {
      inlinePredictCache.delete(k);
    }
  }
  if (inlinePredictCache.has(key)) {
    inlinePredictCache.delete(key);
  } else if (inlinePredictCache.size >= INLINE_PREDICT_MAX_ENTRIES) {
    const oldestKey = inlinePredictCache.keys().next().value;
    if (oldestKey !== undefined) {
      inlinePredictCache.delete(oldestKey);
    }
  }
  inlinePredictCache.set(key, {
    response,
    expiresAt: now + INLINE_PREDICT_TTL_MS,
  });
}

function buildInlinePredictCacheKey(
  request: InlinePredictRequest,
  model: string
): string {
  const prefixTail = request.prefix.slice(-500);
  const suffixHead = request.suffix.slice(0, 250);
  const rawKey = JSON.stringify([
    request.fileName,
    request.language,
    model,
    prefixTail,
    suffixHead,
  ]);
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function breaksInternalBracketPair(text: string, overlapLen: number): boolean {
  const candidate = text.slice(0, text.length - overlapLen);
  const pairs: Array<[string, string]> = [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ];
  for (const [open, close] of pairs) {
    let textBalance = 0;
    let textMinExcess = 0;
    for (const ch of text) {
      if (ch === open) textBalance += 1;
      else if (ch === close) {
        textBalance -= 1;
        textMinExcess = Math.min(textMinExcess, textBalance);
      }
    }
    const textUnmatchedClose = -textMinExcess;
    let overlapClose = 0;
    for (const ch of text.slice(text.length - overlapLen)) {
      if (ch === close) overlapClose += 1;
    }
    if (overlapClose > textUnmatchedClose && candidate.includes(open)) {
      return true;
    }
  }
  return false;
}

export function sanitizeInlineCompletion(
  rawText: string,
  prefix: string,
  suffix: string
): string {
  if (!rawText) return '';

  let text = rawText.replace(/\r\n/g, '\n');

  // Strip accidental FIM marker echoes if the model emitted them
  text = text
    .replace(/^\s*<CURSOR>\s*/i, '')
    .replace(/^\s*<PREFIX>[\s\S]*?<\/PREFIX>\s*/i, '')
    .replace(/\s*<SUFFIX>[\s\S]*$/i, '');

  // Strip markdown code fences (complete or unclosed leading fence)
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    text = trimmed
      .replace(/^```[a-zA-Z0-9_+-]*[ \t]*\n?/, '')
      .replace(/\n?```[ \t]*$/, '');
  }

  // Trim leading overlap with the end of prefix
  const normalizedPrefix = prefix.replace(/\r\n/g, '\n');
  const prefixTail = normalizedPrefix.slice(-INLINE_OVERLAP_WINDOW);
  const maxPrefixOverlap = Math.min(prefixTail.length, text.length);
  for (let len = maxPrefixOverlap; len >= 1; len--) {
    if (prefixTail.endsWith(text.slice(0, len))) {
      text = text.slice(len);
      break;
    }
  }

  // Trim trailing overlap with the start of suffix without breaking balanced pairs
  const normalizedSuffix = suffix.replace(/\r\n/g, '\n');
  const suffixHead = normalizedSuffix.slice(0, INLINE_OVERLAP_WINDOW);
  const maxSuffixOverlap = Math.min(suffixHead.length, text.length);
  for (let len = maxSuffixOverlap; len >= 1; len--) {
    if (
      suffixHead.startsWith(text.slice(text.length - len)) &&
      !breaksInternalBracketPair(text, len)
    ) {
      text = text.slice(0, text.length - len);
      break;
    }
  }

  // Cap excessive lines while preserving valid code indentation
  const lines = text.split('\n');
  if (lines.length > INLINE_PREDICT_MAX_LINES) {
    text = lines.slice(0, INLINE_PREDICT_MAX_LINES).join('\n');
  }

  // Drop trailing blank lines that add ghost-text noise
  text = text.replace(/\n[ \t]*$/, '');

  if (text.length > INLINE_PREDICT_MAX_CHARS) {
    text = text.slice(0, INLINE_PREDICT_MAX_CHARS);
  }

  if (!text.trim()) {
    return '';
  }

  return text;
}

export async function predictInlineCompletion(
  request: InlinePredictRequest,
  apiKeyOverride?: string | AiRequestAuthHeaders,
  externalSignal?: AbortSignal
): Promise<InlinePredictResponse> {
  const startedAt = Date.now();

  if (externalSignal?.aborted) {
    return { completion: '', multiLine: false, source: 'local', latencyMs: 0 };
  }

  if (request.provider && request.provider !== 'gemini') {
    return { completion: '', multiLine: false, source: 'local', latencyMs: 0 };
  }

  const authHeaders: AiRequestAuthHeaders =
    typeof apiKeyOverride === 'string'
      ? { geminiApiKey: apiKeyOverride }
      : (apiKeyOverride ?? {});

  const apiKey = resolveProviderApiKey('gemini', authHeaders);
  if (!apiKey) {
    return { completion: '', multiLine: false, source: 'local', latencyMs: 0 };
  }

  const isHeaderByok =
    typeof apiKeyOverride === 'object' &&
    apiKeyOverride !== null &&
    (hasByokKeyForProvider('gemini', authHeaders) || authHeaders.allowServerKeys === false);
  const cacheScope =
    typeof apiKeyOverride === 'string'
      ? `override:${crypto.createHash('sha256').update(apiKeyOverride).digest('hex')}`
      : 'server';

  const config = loadServerConfig();
  const model = normalizeGeminiModel(
    request.model?.trim() || config.watchdogGeminiModel || config.defaultGeminiModel
  );
  const cacheKey = `${cacheScope}:${buildInlinePredictCacheKey(request, model)}`;

  if (!isHeaderByok) {
    const cached = inlinePredictCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      inlinePredictCache.delete(cacheKey);
      inlinePredictCache.set(cacheKey, cached);
      return {
        ...cached.response,
        cached: true,
        latencyMs: Date.now() - startedAt,
      };
    }
    if (cached) {
      inlinePredictCache.delete(cacheKey);
    }
  }

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), INLINE_PREDICT_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const { system, user } = buildInlinePredictPrompt(request);
    const safeFetch = createSafeEndpointFetch({ allowLoopback: false, requireHttps: true });
    const ai = createGeminiClient(apiKey, undefined, safeFetch);
    const fallbackModel =
      model === DEFAULT_GEMINI_FAST_MODEL
        ? DEFAULT_GEMINI_CHAT_MODEL
        : DEFAULT_GEMINI_FAST_MODEL;
    const callPredict = (targetModel: string) => {
      const isGemini25 = /gemini-2\.5/i.test(targetModel);
      return ai.models.generateContent({
        model: targetModel,
        contents: [{ role: 'user', parts: [{ text: user }] }],
        config: {
          systemInstruction: system,
          temperature: 0.2,
          maxOutputTokens: 256,
          thinkingConfig: isGemini25
            ? { includeThoughts: false, thinkingBudget: 0 }
            : {
                includeThoughts: false,
                thinkingLevel: supportsMinimalThinking(targetModel)
                  ? GenAIThinkingLevel.MINIMAL
                  : GenAIThinkingLevel.LOW,
              },
          abortSignal: controller.signal,
        },
      });
    };

    let response: Awaited<ReturnType<typeof callPredict>>;
    try {
      response = await callPredict(model);
    } catch (err) {
      if (!controller.signal.aborted && isOverloadOrQuotaError(err)) {
        response = await callPredict(fallbackModel);
      } else {
        throw err;
      }
    }

    if (controller.signal.aborted) {
      return {
        completion: '',
        multiLine: false,
        source: 'local',
        latencyMs: Date.now() - startedAt,
      };
    }

    const completion = sanitizeInlineCompletion(
      response.text ?? '',
      request.prefix,
      request.suffix
    );
    const result: InlinePredictResponse = {
      completion,
      multiLine: completion.includes('\n'),
      source: 'gemini',
      cached: false,
      latencyMs: Date.now() - startedAt,
    };

    if (!isHeaderByok) {
      setInlinePredictCache(cacheKey, result);
    }
    return result;
  } catch {
    return {
      completion: '',
      multiLine: false,
      source: 'local',
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timeoutTimer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export function clearInlinePredictCache(): void {
  inlinePredictCache.clear();
}
