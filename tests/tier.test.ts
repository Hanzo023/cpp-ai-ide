import { describe, it, expect, vi } from 'vitest';
import { validateAndDetectTier } from '../server/agent/model_registry';

describe('Google AI Tier Detection & Rate Limiter Pacing', () => {
  it('identifies invalid key format immediately or on verification failure', async () => {
    const res = await validateAndDetectTier('gemini', 'too-short');
    expect(res.valid).toBe(false);
    expect(res.tier).toBe('unverified');
    expect(res.error).toMatch(/API key|Invalid/i);
  });

  it('detects Custom Endpoint tier when custom base URL is supplied', async () => {
    // Mock global.fetch to return models
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          { name: 'models/gemini-3.5-flash-lite' },
          { name: 'models/gemini-3.8-flash' },
        ],
      }),
      headers: new Headers(),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await validateAndDetectTier(
      'gemini',
      'AIzaSyTestKey1234567890123456789012345678',
      'https://custom-proxy.internal/v1'
    );

    expect(res.valid).toBe(true);
    expect(res.tier).toBe('custom');
    expect(res.tierName).toBe('Custom Endpoint');
    expect(res.rateLimitRpm).toBe(60);

    vi.unstubAllGlobals();
  });

  it('correctly classifies Pro-capable key without high billing concurrency as Google AI Pro (Trial)', async () => {
    // Return Pro model with 15-30 RPM trial headers
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          { name: 'models/gemini-3.5-flash-lite' },
          { name: 'models/gemini-4-argon' },
        ],
      }),
      headers: new Headers({
        'x-ratelimit-limit-requests': '30',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await validateAndDetectTier(
      'gemini',
      'AIzaSyTestKey1234567890123456789012345678'
    );

    expect(res.valid).toBe(true);
    expect(res.tier).toBe('ai-pro-trial');
    expect(res.tierName).toBe('Google AI Pro (Trial / Sub)');
    expect(res.rateLimitRpm).toBe(30);

    vi.unstubAllGlobals();
  });

  it('classifies accounts with high RPM headers (> 60) as Paid Tier', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          { name: 'models/gemini-3.5-flash-lite' },
          { name: 'models/gemini-4-argon' },
        ],
      }),
      headers: new Headers({
        'x-ratelimit-limit-requests': '1000',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await validateAndDetectTier(
      'gemini',
      'AIzaSyTestKey1234567890123456789012345678'
    );

    expect(res.valid).toBe(true);
    expect(res.tier).toBe('paid');
    expect(res.tierName).toBe('Paid Tier (Pay-As-You-Go)');
    expect(res.rateLimitRpm).toBe(1000);

    vi.unstubAllGlobals();
  });

  it('classifies keys with only Flash models and low limits as Free Tier', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          { name: 'models/gemini-3.5-flash-lite' },
        ],
      }),
      headers: new Headers({
        'x-ratelimit-limit-requests': '15',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await validateAndDetectTier(
      'gemini',
      'AIzaSyTestKey1234567890123456789012345678'
    );

    expect(res.valid).toBe(true);
    expect(res.tier).toBe('free');
    expect(res.tierName).toBe('Free Tier');
    expect(res.rateLimitRpm).toBe(15);
    expect(res.disabledModels.length).toBeGreaterThan(0);

    vi.unstubAllGlobals();
  });
});
