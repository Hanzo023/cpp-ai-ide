import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  DEFAULT_GEMINI_FAST_MODEL,
  GEMINI_MODELS,
  getGeminiFallbackChain,
  isFirstTokenTimeoutError,
  isOverloadOrQuotaError,
  normalizeGeminiModel,
  supportsMinimalThinking,
} from '@shared/geminiModels';

describe('shared/geminiModels', () => {
  it('exposes Gemini 3.5 Flash-Lite, Gemini 3.8 Flash, and the Gemini 4 lineup with fast defaults', () => {
    expect(DEFAULT_GEMINI_CHAT_MODEL).toBe('gemini-3.5-flash-lite');
    expect(DEFAULT_GEMINI_FAST_MODEL).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_MODELS.map((m) => ({ value: m.value, label: m.label }))).toEqual([
      {
        value: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash-Lite (Fastest · Default)',
      },
      {
        value: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash (Balanced)',
      },
      {
        value: 'gemini-4-helium',
        label: 'Gemini 4 Helium',
      },
      {
        value: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
      },
      {
        value: 'gemini-4-neon',
        label: 'Gemini 4 Neon (Pay-As-You-Go)',
      },
      {
        value: 'gemini-4-carbon',
        label: 'Gemini 4 Carbon (Pay-As-You-Go)',
      },
    ]);
  });

  it('preserves active 3.5/3.8/4 models and normalizes deprecated Gemini aliases', () => {
    expect(normalizeGeminiModel()).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('   ')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-3.5-flash-lite')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-3.8-flash')).toBe('gemini-3.8-flash');
    expect(normalizeGeminiModel('gemini-4-helium')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('gemini-4-hydrogen')).toBe('gemini-4-hydrogen');
    expect(normalizeGeminiModel('gemini-4-neon')).toBe('gemini-4-neon');
    expect(normalizeGeminiModel('gemini-4-carbon')).toBe('gemini-4-carbon');
    expect(normalizeGeminiModel('gemini-4-argon')).toBe('gemini-4-carbon');
    expect(normalizeGeminiModel('gemini-helium')).toBe('gemini-4-helium');
    expect(normalizeGeminiModel('GEMINI-2.5-FLASH')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-2.5-pro')).toBe('gemini-3.8-flash');
    expect(normalizeGeminiModel('gemini-3.7-flash')).toBe('gemini-3.8-flash');
    expect(normalizeGeminiModel('gemini-3.5-flash')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-3.1-flash-lite')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-2.0-flash')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-2.0-flash-lite')).toBe('gemini-3.5-flash-lite');
    expect(normalizeGeminiModel('gemini-custom-preview')).toBe('gemini-custom-preview');
  });

  it('builds deduplicated fallback chains starting with normalized requested model', () => {
    expect(getGeminiFallbackChain('gemini-4-argon')).toEqual([
      'gemini-4-carbon',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-helium',
    ]);
    expect(getGeminiFallbackChain('gemini-3.5-flash-lite')).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-helium',
    ]);
    expect(getGeminiFallbackChain('gemini-3.8-flash')).toEqual([
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-4-helium',
    ]);
    expect(getGeminiFallbackChain('gemini-4-helium')).toEqual([
      'gemini-4-helium',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
    ]);
  });

  it('identifies models that support minimal thinking level without API errors', () => {
    expect(supportsMinimalThinking('gemini-3.5-flash-lite')).toBe(true);
    expect(supportsMinimalThinking(' GEMINI-3.5-FLASH-LITE ')).toBe(true);
    expect(supportsMinimalThinking('gemini-3.1-flash-lite')).toBe(true);
    expect(supportsMinimalThinking('gemini-4-helium')).toBe(true);
    expect(supportsMinimalThinking('gemini-helium')).toBe(true);

    expect(supportsMinimalThinking('gemini-3.8-flash')).toBe(false);
    expect(supportsMinimalThinking('gemini-4-hydrogen')).toBe(false);
    expect(supportsMinimalThinking('gemini-4-neon')).toBe(false);
    expect(supportsMinimalThinking('gemini-4-carbon')).toBe(false);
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
