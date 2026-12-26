import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyProviderError } from '../../server/ai/aiService';
import { syncDotEnvFromDisk } from '../../server/config';

describe('Gemini 429 Error Parsing & Live .env Sync', () => {
  const tempDirs: string[] = [];
  const originalEnv = { ...process.env };

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  });

  it('unwraps nested Gemini 429 RESOURCE_EXHAUSTED JSON into a clean message and retryAfterSeconds', () => {
    const nestedError = new Error(
      JSON.stringify({
        error: {
          message: JSON.stringify({
            error: {
              code: 429,
              message:
                'You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash. Please retry in 17h33m57.15s.',
              status: 'RESOURCE_EXHAUSTED',
              details: [
                {
                  '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                  violations: [
                    {
                      quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                      quotaValue: '20',
                      quotaDimensions: { model: 'gemini-3.8-flash', location: 'global' },
                    },
                  ],
                },
                {
                  '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                  retryDelay: '63237s',
                },
              ],
            },
          }),
          code: 429,
          status: 'Too Many Requests',
        },
      })
    );

    const classified = classifyProviderError(nestedError);
    expect(classified.code).toBe('RATE_LIMIT');
    expect(classified.retryAfterSeconds).toBe(63237);
    expect(classified.message).toContain('Gemini daily quota exceeded for gemini-3.8-flash');
    expect(classified.message).toContain('Free Tier limit: 20/day');
    expect(classified.message).toContain('Gemini 4 Helium or Gemini 4 Hydrogen');
    expect(classified.message).not.toContain('RESOURCE_EXHAUSTED');
  });

  it('explains pay-as-you-go billing requirement when Gemini 4 Carbon or Neon returns 429', () => {
    const neonErr = new Error(
      JSON.stringify({
        error: {
          code: 429,
          message: 'Quota exceeded for model: gemini-4-neon.',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [
                {
                  quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                  quotaValue: '0',
                  quotaDimensions: { model: 'gemini-4-neon' },
                },
              ],
            },
          ],
        },
      })
    );
    const classified = classifyProviderError(neonErr);
    expect(classified.code).toBe('RATE_LIMIT');
    expect(classified.message).toContain('Pay-as-you-go API billing required');
    expect(classified.message).toContain('Google AI Pro and Ultra subscriptions do not include API access');
  });

  it('classifies 503 UNAVAILABLE / high demand errors as OVERLOADED', () => {
    const overloaded = classifyProviderError(
      new Error('HTTP 503 UNAVAILABLE: This model is currently experiencing high demand.')
    );
    expect(overloaded.code).toBe('OVERLOADED');
    expect(overloaded.message).toContain('Gemini 4 Helium');
    expect(overloaded.message).toContain('Gemini 4 Hydrogen');
  });

  it('syncs and hot-reloads .env edits and key removals via syncDotEnvFromDisk', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'env-sync-test-'));
    tempDirs.push(tmpDir);
    const envFile = path.join(tmpDir, '.env');

    await fs.writeFile(
      envFile,
      'GEMINI_API_KEY=AIzaFirstTestKey1234567890123456\nGEMINI_MODEL=gemini-4-hydrogen\n',
      'utf8'
    );

    const firstSync = syncDotEnvFromDisk({ force: true, envPath: envFile });
    expect(firstSync).toBe(true);
    expect(process.env.GEMINI_API_KEY).toBe('AIzaFirstTestKey1234567890123456');
    expect(process.env.GEMINI_MODEL).toBe('gemini-4-hydrogen');

    // Update .env with a new key and remove GEMINI_MODEL
    await new Promise((r) => setTimeout(r, 25));
    await fs.writeFile(
      envFile,
      'GEMINI_API_KEY=AIzaSecondTestKey987654321098765\n',
      'utf8'
    );

    const secondSync = syncDotEnvFromDisk({ force: true, envPath: envFile });
    expect(secondSync).toBe(true);
    expect(process.env.GEMINI_API_KEY).toBe('AIzaSecondTestKey987654321098765');
    expect(process.env.GEMINI_MODEL).toBeUndefined();
  });
});
