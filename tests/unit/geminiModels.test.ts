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
  it('exposes the expected defaults and selectable Gemini models list', () => {
    expect(DEFAULT_GEMINI_CHAT_MODEL).toBe('gemini-3.5-flash-lite');
    expect(DEFAULT_GEMINI_FAST_MODEL).toBe('gemini-3.1-flash-lite');
    expect(GEMINI_MODELS.map((m) => m.value)).toEqual([
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-helium',
      'gemini-4-neon',
      'gemini-4-carbon',
    ]);
  });

  it('normalizes deprecated Gemini aliases and blank values', () => {
    expect(normalizeGeminiModel()).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('   ')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-4-argon')).toBe('gemini-4-carbon');
    expect(normalizeGeminiModel('GEMINI-2.5-FLASH')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-2.5-pro')).toBe('gemini-3.8-flash');
    expect(normalizeGeminiModel('gemini-3.7-flash')).toBe('gemini-helium');
    expect(normalizeGeminiModel('gemini-3.5-flash')).toBe('gemini-helium');
    expect(normalizeGeminiModel('gemini-4-hydrogen')).toBe('gemini-helium');
    expect(normalizeGeminiModel('gemini-2.0-flash')).toBe('gemini-3.8-flash');
    expect(normalizeGeminiModel('gemini-2.0-flash-lite')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-custom-preview')).toBe('gemini-custom-preview');
  });

  it('builds deduplicated fallback chains starting with the normalized requested model', () => {
    expect(getGeminiFallbackChain('gemini-4-argon')).toEqual([
      'gemini-4-carbon',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-helium',
    ]);
    expect(getGeminiFallbackChain('gemini-3.5-flash-lite')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-helium',
    ]);
    expect(getGeminiFallbackChain('gemini-3.8-flash')).toEqual([
      'gemini-3.8-flash',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-helium',
    ]);
    expect(getGeminiFallbackChain('gemini-4-hydrogen')).toEqual([
      'gemini-helium',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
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
