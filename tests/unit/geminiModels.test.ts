import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  DEFAULT_GEMINI_FAST_MODEL,
  GEMINI_MODELS,
  getGeminiFallbackChain,
  isFirstTokenTimeoutError,
  isOverloadOrQuotaError,
  normalizeGeminiModel,
} from '@shared/geminiModels';

describe('shared/geminiModels', () => {
  it('exposes strictly the Gemini 4 lineup and defaults', () => {
    expect(DEFAULT_GEMINI_CHAT_MODEL).toBe('gemini-4-helium');
    expect(DEFAULT_GEMINI_FAST_MODEL).toBe('gemini-4-helium');
    expect(GEMINI_MODELS.map((m) => m.value)).toEqual([
      'gemini-4-helium',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon',
    ]);
  });

  it('normalizes legacy and deprecated Gemini aliases to Gemini 4', () => {
    expect(normalizeGeminiModel()).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('   ')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-4-argon')).toBe('gemini-4-carbon');
    expect(normalizeGeminiModel('gemini-helium')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('GEMINI-2.5-FLASH')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-2.5-pro')).toBe('gemini-4-carbon');
    expect(normalizeGeminiModel('gemini-3.8-flash')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-3.5-flash-lite')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-3.1-flash-lite')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-4-hydrogen')).toBe('gemini-4-hydrogen');
    expect(normalizeGeminiModel('gemini-2.0-flash')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-custom-preview')).toBe('gemini-custom-preview');
  });

  it('builds deduplicated Gemini 4 fallback chains starting with normalized requested model', () => {
    expect(getGeminiFallbackChain('gemini-4-argon')).toEqual([
      'gemini-4-carbon',
      'gemini-4-helium',
      'gemini-4-hydrogen',
    ]);
    expect(getGeminiFallbackChain('gemini-4-helium')).toEqual([
      'gemini-4-helium',
      'gemini-4-hydrogen',
    ]);
    expect(getGeminiFallbackChain('gemini-4-hydrogen')).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-helium',
    ]);
  });

  it('detects overload/quota and first-token timeout errors accurately', () => {
    expect(isOverloadOrQuotaError(new Error('HTTP 503 UNAVAILABLE: high demand'))).toBe(true);
    expect(isOverloadOrQuotaError(new Error('429 RESOURCE_EXHAUSTED quota exceeded'))).toBe(true);
    expect(isOverloadOrQuotaError(new Error('504 Gateway Timeout'))).toBe(true);
    expect(isOverloadOrQuotaError(new Error('Service overloaded, retry shortly'))).toBe(true);
    expect(isOverloadOrQuotaError(new Error('temporarily unavailable'))).toBe(true);
    expect(isOverloadOrQuotaError({ status: 503 })).toBe(true);
    expect(isOverloadOrQuotaError(new Error('401 Invalid API key'))).toBe(false);

    const ftErr = new Error('Timed out');
    ftErr.name = 'FirstTokenTimeoutError';
    expect(isFirstTokenTimeoutError(ftErr)).toBe(true);
    expect(isFirstTokenTimeoutError(new Error('First-token timeout waiting for model'))).toBe(
      true
    );
    expect(isFirstTokenTimeoutError(new Error('Network reset'))).toBe(false);
  });
});
