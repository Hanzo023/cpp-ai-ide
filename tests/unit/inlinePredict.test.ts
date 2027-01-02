import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InlinePredictRequest, InlinePredictResponse } from '../../shared/types';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: mockGenerateContent,
      };
    },
  };
});

import { buildInlinePredictPrompt } from '../../server/ai/prompts';
import {
  clearInlinePredictCache,
  predictInlineCompletion,
  sanitizeInlineCompletion,
} from '../../server/ai/aiService';
import { createApp } from '../../server/index';

describe('buildInlinePredictPrompt', () => {
  it('includes file metadata, includes, local symbols, diagnostics, and bounded FIM markers', () => {
    const longPrefix = 'A'.repeat(4000) + '\n// binary search\n';
    const longSuffix = '\nreturn 0;\n' + 'Z'.repeat(2000);
    const req: InlinePredictRequest = {
      fileName: 'main.cpp',
      language: 'cpp',
      prefix: longPrefix,
      suffix: longSuffix,
      cursorLine: 42,
      cursorColumn: 5,
      includes: ['<vector>', '<algorithm>'],
      localSymbols: ['binarySearch', 'nums', 'target'],
      diagnostics: [
        {
          fileName: 'main.cpp',
          severity: 'error',
          message: "use of undeclared identifier 'mid'",
          line: 40,
          column: 12,
        },
      ],
    };

    const { system, user } = buildInlinePredictPrompt(req);

    expect(system).toContain('Fill-In-the-Middle');
    expect(system).toContain('NO markdown code fences');
    expect(system).toContain('Comment-to-code');
    expect(user).toContain('File: main.cpp');
    expect(user).toContain('Language: cpp');
    expect(user).toContain('Cursor: L42:C5');
    expect(user).toContain('Active Includes: <vector>, <algorithm>');
    expect(user).toContain('Local Symbols: binarySearch, nums, target');
    expect(user).toContain("L40:12 [error] use of undeclared identifier 'mid'");
    expect(user).toContain('<PREFIX>');
    expect(user).toContain('<CURSOR>');
    expect(user).toContain('<SUFFIX>');
    expect(user).toContain('// binary search');
    expect(user.length).toBeLessThan(6500);
  });
});

describe('sanitizeInlineCompletion', () => {
  it('strips markdown code fences and language tags', () => {
    const raw = '```cpp\nint mid = left + (right - left) / 2;\n```';
    expect(sanitizeInlineCompletion(raw, '    ', '\n}')).toBe(
      'int mid = left + (right - left) / 2;'
    );
  });

  it('trims leading overlap with prefix tail and trailing overlap with suffix head', () => {
    const prefix = 'std::cout << "Result: ';
    const suffix = ' << std::endl;';
    const raw = '"Result: " << ans << std::endl;';
    expect(sanitizeInlineCompletion(raw, prefix, suffix)).toBe('" << ans');
  });

  it('preserves balanced internal parentheses even when suffix starts with )', () => {
    const prefix = 'foo(';
    const suffix = ')';
    const raw = 'bar()';
    expect(sanitizeInlineCompletion(raw, prefix, suffix)).toBe('bar()');
  });

  it('trims unmatched trailing closer when suffix already provides it', () => {
    const prefix = 'if (x > 0';
    const suffix = ') {';
    const raw = ' && y > 0) {';
    expect(sanitizeInlineCompletion(raw, prefix, suffix)).toBe(' && y > 0');
  });

  it('caps excessive line count and returns empty string for whitespace-only output', () => {
    const manyLines = Array.from({ length: 40 }, (_, i) => `int v${i} = ${i};`).join('\n');
    const sanitized = sanitizeInlineCompletion(manyLines, '', '');
    expect(sanitized.split('\n')).toHaveLength(24);
    expect(sanitizeInlineCompletion('   \n  \t  ', '', '')).toBe('');
  });
});

describe('predictInlineCompletion', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    clearInlinePredictCache();
    mockGenerateContent.mockReset();
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    if (originalGeminiKey !== undefined) {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  const baseReq: InlinePredictRequest = {
    fileName: 'algo.cpp',
    language: 'cpp',
    prefix: '#include <vector>\n// binary search\n',
    suffix: '\nint main() { return 0; }',
    cursorLine: 3,
    cursorColumn: 1,
    includes: ['<vector>'],
    localSymbols: ['binarySearch'],
  };

  it('returns clean local fallback without calling Gemini when no API key is configured', async () => {
    const result = await predictInlineCompletion(baseReq);
    expect(result).toEqual({
      completion: '',
      multiLine: false,
      source: 'local',
      latencyMs: 0,
    });
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('calls Gemini with low-latency config, sanitizes response, and serves subsequent calls from LRU/TTL cache', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: '```cpp\nint binarySearch(const std::vector<int>& arr, int target) {\n  return -1;\n}\n```',
    });

    const first = await predictInlineCompletion(baseReq, 'AIzaFakeTestKey123456789012345');
    expect(first.source).toBe('gemini');
    expect(first.cached).toBe(false);
    expect(first.multiLine).toBe(true);
    expect(first.completion).toBe(
      'int binarySearch(const std::vector<int>& arr, int target) {\n  return -1;\n}'
    );
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    const callArg = mockGenerateContent.mock.calls[0]?.[0];
    expect(callArg?.config?.temperature).toBe(0.2);
    expect(callArg?.config?.thinkingConfig?.includeThoughts).toBe(false);

    const second = await predictInlineCompletion(baseReq, 'AIzaFakeTestKey123456789012345');
    expect(second.source).toBe('gemini');
    expect(second.cached).toBe(true);
    expect(second.completion).toBe(first.completion);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('returns empty local fallback immediately when AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await predictInlineCompletion(
      baseReq,
      'AIzaFakeTestKey123456789012345',
      controller.signal
    );
    expect(result).toEqual({
      completion: '',
      multiLine: false,
      source: 'local',
      latencyMs: 0,
    });
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('aborts an in-flight Gemini call when external AbortSignal fires', async () => {
    const controller = new AbortController();
    mockGenerateContent.mockImplementationOnce(
      ({ config }: { config?: { abortSignal?: AbortSignal } }) =>
        new Promise((resolve) => {
          config?.abortSignal?.addEventListener('abort', () => {
            resolve({ text: 'should be discarded' });
          });
        })
    );

    const pending = predictInlineCompletion(
      baseReq,
      'AIzaFakeTestKey123456789012345',
      controller.signal
    );
    controller.abort();

    const result = await pending;
    expect(result.source).toBe('local');
    expect(result.completion).toBe('');
    expect(result.multiLine).toBe(false);
  });

  it('degrades gracefully when Gemini call throws', async () => {
    mockGenerateContent.mockRejectedValueOnce(new Error('network timeout'));
    const result = await predictInlineCompletion(baseReq, 'AIzaFakeTestKey123456789012345');
    expect(result.source).toBe('local');
    expect(result.completion).toBe('');
    expect(result.multiLine).toBe(false);
  });
});

describe('POST /api/ai/predict HTTP endpoint', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  let server: http.Server | null = null;
  let baseUrl = '';

  beforeEach(async () => {
    clearInlinePredictCache();
    mockGenerateContent.mockReset();
    delete process.env.GEMINI_API_KEY;

    const app = createApp({ port: 0 });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    if (originalGeminiKey !== undefined) {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  it('returns 400 on invalid request payload', async () => {
    const res = await fetch(`${baseUrl}/api/ai/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'main.cpp' }),
    });
    expect(res.status).toBe(400);
  });

  it('returns HTTP 200 local fallback when no API key is configured', async () => {
    const res = await fetch(`${baseUrl}/api/ai/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'main.cpp',
        language: 'cpp',
        prefix: 'int main() {\n  ',
        suffix: '\n}',
        cursorLine: 2,
        cursorColumn: 3,
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as InlinePredictResponse;
    expect(data).toEqual({
      completion: '',
      multiLine: false,
      source: 'local',
      latencyMs: 0,
    });
  });

  it('uses server GEMINI_API_KEY when configured and returns sanitized Gemini completion', async () => {
    process.env.GEMINI_API_KEY = 'AIzaServerTestKey123456789012345';
    mockGenerateContent.mockResolvedValueOnce({
      text: 'std::cout << "hello" << std::endl;\nreturn 0;',
    });

    const res = await fetch(`${baseUrl}/api/ai/predict`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'main.cpp',
        language: 'cpp',
        prefix: 'int main() {\n  ',
        suffix: '\n}',
        cursorLine: 2,
        cursorColumn: 3,
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as InlinePredictResponse;
    expect(data.source).toBe('gemini');
    expect(data.multiLine).toBe(true);
    expect(data.completion).toBe('std::cout << "hello" << std::endl;\nreturn 0;');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });
});
