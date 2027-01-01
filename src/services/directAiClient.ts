import {
  DEFAULT_GEMINI_CHAT_MODEL,
  getGeminiFallbackChain,
  isOverloadOrQuotaError,
  supportsMinimalThinking,
} from '@shared/geminiModels';
import {
  extractSearchReplaceBlocks,
} from '@shared/searchReplace';
import { SseParser } from '@shared/sseParser';
import type {
  AIContextEnvelope,
  AIStreamEvent,
  AIStreamRequest,
  ProposedPatch,
} from '@shared/types';
import { ApiHttpError } from './apiClient';

function buildDirectSystemPrompt(context: AIContextEnvelope): string {
  return [
    'You are the Principal Systems & Polyglot Code Engineer embedded inside C++ AI Studio.',
    `Active file: ${context.fileName} (language: ${context.activeLanguage}, lines: ${context.totalLines}, cursor: L${context.cursorLine}).`,
    '',
    'CORE RULES:',
    '1. Be concise, accurate, and technically rigorous. Cite exact line numbers when explaining bugs.',
    '2. When proposing edits to the active file, ALWAYS output exact SEARCH/REPLACE blocks in this strict format:',
    `File: ${context.fileName}`,
    '<<<<<<< SEARCH',
    '<exact verbatim lines from the active file>',
    '=======',
    '<replacement lines>',
    '>>>>>>> REPLACE',
    '3. Every SEARCH block must match a unique contiguous span of lines verbatim.',
    '4. Never silently fabricate compiler or runtime output.',
    '5. C++ STYLE REQUIREMENT (STRICT): Whenever writing or editing C++ code, ALWAYS include `using namespace std;` and NEVER prefix standard library names with `std::` (write `cout`, `cin`, `endl`, `string`, `vector`, `sort`, etc. directly).',
  ].join('\n');
}

function buildDirectUserContext(context: AIContextEnvelope): string {
  const parts = [
    '[CONTEXT ENVELOPE]',
    `File: ${context.fileName}`,
    `Language: ${context.activeLanguage}`,
    `BaseSHA256: ${context.baseHash}`,
    `CursorLine: ${context.cursorLine}`,
  ];
  if (context.diagnostics.length > 0) {
    parts.push('', '[DIAGNOSTICS]');
    for (const d of context.diagnostics.slice(0, 15)) {
      parts.push(`- ${d.severity.toUpperCase()} L${d.line}:${d.column}: ${d.message}`);
    }
  }
  if (context.terminalOutput?.trim()) {
    parts.push('', '[RECENT TERMINAL OUTPUT]', context.terminalOutput.slice(0, 3000));
  }
  parts.push('', '[NUMBERED CODE WINDOW]', '```' + context.activeLanguage, context.numberedCodeWindow, '```');
  return parts.join('\n');
}

async function* iterateSseJsonFrames(
  response: Response,
  signal?: AbortSignal
): AsyncGenerator<Record<string, unknown>> {
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const retryHeader = Number(response.headers.get('Retry-After'));
    throw new ApiHttpError(
      errText.slice(0, 300) || `HTTP ${response.status} ${response.statusText}`,
      response.status,
      {
        retryAfterSeconds:
          response.status === 429
            ? Number.isFinite(retryHeader) && retryHeader > 0
              ? Math.ceil(retryHeader)
              : 15
            : undefined,
      }
    );
  }
  if (!response.body) return;

  const parser = new SseParser();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const frames = parser.feed(decoder.decode(value, { stream: true }));
      for (const frame of frames) {
        const trimmed = frame.data.trim();
        if (!trimmed || trimmed === '[DONE]') continue;
        try {
          const parsed = JSON.parse(trimmed) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            yield parsed as Record<string, unknown>;
          }
        } catch {
          // Skip non-JSON SSE keepalives
        }
      }
    }
    for (const frame of parser.flush()) {
      const trimmed = frame.data.trim();
      if (!trimmed || trimmed === '[DONE]') continue;
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          yield parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore trailing parse error
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Ignore
    }
  }
}

function toProposedPatches(text: string, context: AIContextEnvelope): ProposedPatch[] {
  return extractSearchReplaceBlocks(text).map((blk, i) => ({
    id: `direct_patch_${Date.now()}_${i}`,
    fileName: blk.fileName || context.fileName,
    baseHash: context.baseHash,
    searchBlock: blk.search,
    replaceBlock: blk.replace,
    explanation: blk.explanation,
    status: 'pending',
  }));
}

const GEMINI_FIRST_TOKEN_TIMEOUT_MS = 5_000;

/**
 * Direct browser-to-provider SSE streaming fallback used when no local/remote
 * backend server is reachable (e.g. standalone Android APK with a Vault key).
 */
export async function* streamDirectProviderAi(
  request: AIStreamRequest,
  apiKey: string,
  signal?: AbortSignal
): AsyncGenerator<AIStreamEvent> {
  const systemPrompt = buildDirectSystemPrompt(request.context);
  const contextBlob = buildDirectUserContext(request.context);
  const turns = request.messages.map((m, idx) =>
    idx === request.messages.length - 1 && m.role === 'user'
      ? { role: m.role, content: `${contextBlob}\n\n[USER REQUEST]\n${m.content}` }
      : { role: m.role, content: m.content }
  );

  let fullText = '';
  let modelUsed = request.model;

  if (request.provider === 'gemini') {
    const candidates = getGeminiFallbackChain(request.model || DEFAULT_GEMINI_CHAT_MODEL);
    modelUsed = candidates[0] ?? DEFAULT_GEMINI_CHAT_MODEL;
    let emittedText = false;

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const hasFallback = i < candidates.length - 1;
      const attemptController = new AbortController();
      let timedOutBeforeFirstChunk = false;
      let receivedFirstChunk = false;

      const onCallerAbort = () => {
        attemptController.abort();
      };
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      signal?.addEventListener('abort', onCallerAbort, { once: true });

      const firstTokenTimer = hasFallback
        ? setTimeout(() => {
            if (!receivedFirstChunk) {
              timedOutBeforeFirstChunk = true;
              attemptController.abort();
            }
          }, GEMINI_FIRST_TOKEN_TIMEOUT_MS)
        : null;

      const clearFirstTokenTimer = () => {
        if (firstTokenTimer !== null) {
          clearTimeout(firstTokenTimer);
        }
      };

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:streamGenerateContent?alt=sse`;
      const body: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: turns.map((t) => ({
          role: t.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: t.content }],
        })),
      };
      if (!/^gemini-2\.5-/i.test(candidate)) {
        const resolvedThinkingLevel =
          !request.thinkingLevel || request.thinkingLevel === 'low'
            ? supportsMinimalThinking(candidate)
              ? 'MINIMAL'
              : 'LOW'
            : request.thinkingLevel.toUpperCase();
        body.generationConfig = {
          thinkingConfig: {
            thinkingLevel: resolvedThinkingLevel,
          },
        };
      }

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey.trim(),
          },
          body: JSON.stringify(body),
          signal: attemptController.signal,
        });

        for await (const frame of iterateSseJsonFrames(res, attemptController.signal)) {
          const candidatesList = frame.candidates as Array<{
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }> | undefined;
          const parts = candidatesList?.[0]?.content?.parts ?? [];
          for (const part of parts) {
            if (!part.text) continue;
            if (!receivedFirstChunk) {
              receivedFirstChunk = true;
              clearFirstTokenTimer();
            }
            if (part.thought) {
              yield { type: 'thought', delta: part.text };
            } else {
              emittedText = true;
              fullText += part.text;
              yield { type: 'text', delta: part.text };
            }
          }
        }
        modelUsed = candidate;
        clearFirstTokenTimer();
        signal?.removeEventListener('abort', onCallerAbort);
        break;
      } catch (err) {
        clearFirstTokenTimer();
        signal?.removeEventListener('abort', onCallerAbort);
        if (signal?.aborted) {
          throw err;
        }
        if (
          !emittedText &&
          hasFallback &&
          (timedOutBeforeFirstChunk || isOverloadOrQuotaError(err))
        ) {
          yield {
            type: 'thought',
            delta: `Model ${candidate} is busy/high-demand — switching to ${candidates[i + 1]}…\n`,
          };
          continue;
        }
        throw err;
      }
    }
  } else if (request.provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: request.model || 'claude-3-7-sonnet-latest',
        max_tokens: 4096,
        stream: true,
        system: systemPrompt,
        messages: turns.map((t) => ({ role: t.role, content: t.content })),
      }),
      signal,
    });

    for await (const frame of iterateSseJsonFrames(res, signal)) {
      if (frame.type === 'content_block_delta') {
        const delta = frame.delta as { type?: string; text?: string; thinking?: string } | undefined;
        if (delta?.thinking) {
          yield { type: 'thought', delta: delta.thinking };
        } else if (delta?.text) {
          fullText += delta.text;
          yield { type: 'text', delta: delta.text };
        }
      }
    }
  } else if (request.provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: request.model || 'gpt-4o',
        stream: true,
        messages: [
          { role: 'system', content: systemPrompt },
          ...turns.map((t) => ({ role: t.role, content: t.content })),
        ],
      }),
      signal,
    });

    for await (const frame of iterateSseJsonFrames(res, signal)) {
      const choices = frame.choices as Array<{
        delta?: { content?: string };
      }> | undefined;
      const textDelta = choices?.[0]?.delta?.content;
      if (textDelta) {
        fullText += textDelta;
        yield { type: 'text', delta: textDelta };
      }
    }
  } else {
    throw new Error(
      'Ollama requires a local PC backend. Connect a Backend Server URL in Settings or switch to Gemini/OpenAI/Claude with a Vault key.'
    );
  }

  for (const patch of toProposedPatches(fullText, request.context)) {
    yield { type: 'patch', patch };
  }
  yield { type: 'done', model: modelUsed };
}
