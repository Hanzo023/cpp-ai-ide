import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminUnlockStatusResponse,
  AIStreamEvent,
  CapabilitiesResponse,
} from '../../shared/types';
import { parseSseResponse } from '../../shared/sseParser';
import {
  ROTATION_EPOCH_MS,
  advanceGeminiKeyPool,
  createAdminUnlockToken,
  getAdminSessionGeneration,
  getGeminiKeyPool,
  isAdminKeyLockRequired,
  redactSecrets,
  rotateAdminSessionGeneration,
  verifyAdminPassword,
  verifyAdminUnlockToken,
} from '../../server/config';
import { createHttpServer } from '../../server/index';

const TEST_PASS = 'synthetic-unit-test-lock-value';
const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Admin Key Lock & Unlock Unit + Endpoint Tests', () => {
  let lockedServer: ReturnType<typeof createHttpServer>;
  let lockedUrl = '';

  let failClosedServer: ReturnType<typeof createHttpServer>;
  let failClosedUrl = '';

  let mockOpenAiServer: http.Server;
  let mockOpenAiUrl = '';

  beforeAll(async () => {
    mockOpenAiServer = http.createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer sk-proj-user-byok-test-1234567890') {
        res.statusCode = 401;
        res.end('Missing expected user BYOK key');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"BYOK_OK"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    await new Promise<void>((resolve) => mockOpenAiServer.listen(0, '127.0.0.1', () => resolve()));
    const mockAddr = mockOpenAiServer.address();
    if (!mockAddr || typeof mockAddr === 'string') throw new Error('Mock bind failed');
    mockOpenAiUrl = `http://127.0.0.1:${mockAddr.port}/v1/chat/completions`;

    lockedServer = createHttpServer({
      port: 0,
      host: '127.0.0.1',
      publicCloudMode: false,
      adminUnlockPassword: TEST_PASS,
      adminSessionSecret: TEST_SECRET,
    });
    await new Promise<void>((resolve) => lockedServer.server.listen(0, '127.0.0.1', () => resolve()));
    const lockedAddr = lockedServer.server.address();
    if (!lockedAddr || typeof lockedAddr === 'string') throw new Error('Locked server bind failed');
    lockedUrl = `http://127.0.0.1:${lockedAddr.port}`;

    failClosedServer = createHttpServer({
      port: 0,
      host: '127.0.0.1',
      publicCloudMode: true,
      hostingMode: 'docker',
      adminUnlockPassword: undefined,
      adminSessionSecret: TEST_SECRET,
    });
    await new Promise<void>((resolve) =>
      failClosedServer.server.listen(0, '127.0.0.1', () => resolve())
    );
    const fcAddr = failClosedServer.server.address();
    if (!fcAddr || typeof fcAddr === 'string') throw new Error('Fail-closed server bind failed');
    failClosedUrl = `http://127.0.0.1:${fcAddr.port}`;
  });

  afterAll(async () => {
    await Promise.all([
      lockedServer.close(),
      failClosedServer.close(),
      new Promise<void>((resolve) => mockOpenAiServer.close(() => resolve())),
    ]);
  });

  it('verifies timing-safe password comparison and v2 epoch-rotating HKDF/HMAC-SHA256 unlock tokens', () => {
    // Admin key lock is disabled in free public Gemini key mode
    expect(isAdminKeyLockRequired({ publicCloudMode: false, adminUnlockPassword: undefined })).toBe(false);
    expect(isAdminKeyLockRequired({ publicCloudMode: true, adminUnlockPassword: undefined })).toBe(false);
    expect(isAdminKeyLockRequired({ publicCloudMode: false, adminUnlockPassword: TEST_PASS })).toBe(false);

    expect(verifyAdminPassword(TEST_PASS, TEST_PASS)).toBe(true);
    expect(verifyAdminPassword('wrong-password', TEST_PASS)).toBe(false);
    expect(verifyAdminPassword('', TEST_PASS)).toBe(false);
    expect(verifyAdminPassword(TEST_PASS, undefined)).toBe(false);

    // Align base timestamp to the start of an epoch for deterministic rollover boundaries
    const epochStart = Math.floor(1_700_000_000_000 / ROTATION_EPOCH_MS) * ROTATION_EPOCH_MS;
    const baseGen = getAdminSessionGeneration();
    const { token, expiresAt, epoch, generation } = createAdminUnlockToken(
      TEST_SECRET,
      epochStart + 60_000,
      baseGen
    );
    expect(token.startsWith('v2.')).toBe(true);
    expect(token.split('.')).toHaveLength(5);
    expect(epoch).toBe(Math.floor(epochStart / ROTATION_EPOCH_MS));
    expect(generation).toBe(baseGen);
    expect(expiresAt).toBeGreaterThan(epochStart + 60_000);

    // Current epoch valid
    expect(verifyAdminUnlockToken(token, TEST_SECRET, epochStart + 120_000, baseGen).valid).toBe(true);
    // Previous epoch valid (seamless rollover into next epoch)
    expect(
      verifyAdminUnlockToken(token, TEST_SECRET, epochStart + ROTATION_EPOCH_MS + 1000, baseGen).valid
    ).toBe(true);
    // Two epochs old invalid even before expiresAt
    expect(
      verifyAdminUnlockToken(token, TEST_SECRET, epochStart + 2 * ROTATION_EPOCH_MS + 1000, baseGen).valid
    ).toBe(false);
    // Future epoch invalid
    expect(verifyAdminUnlockToken(token, TEST_SECRET, epochStart - 1000, baseGen).valid).toBe(false);
    // Generation bump immediately invalidates old token
    expect(verifyAdminUnlockToken(token, TEST_SECRET, epochStart + 120_000, baseGen + 1).valid).toBe(
      false
    );
    // Wrong secret, expired, tampered, and legacy v1 format all rejected
    expect(verifyAdminUnlockToken(token, 'wrong-secret', epochStart + 120_000, baseGen).valid).toBe(
      false
    );
    expect(verifyAdminUnlockToken(token, TEST_SECRET, expiresAt + 1, baseGen).valid).toBe(false);
    expect(verifyAdminUnlockToken('tampered.token', TEST_SECRET, epochStart + 120_000, baseGen).valid).toBe(
      false
    );
    expect(
      verifyAdminUnlockToken(`${expiresAt}.${'a'.repeat(64)}`, TEST_SECRET, epochStart + 120_000, baseGen)
        .valid
    ).toBe(false);

    const nextGen = rotateAdminSessionGeneration();
    expect(nextGen).toBe(baseGen + 1);
    expect(verifyAdminUnlockToken(token, TEST_SECRET, epochStart + 120_000).valid).toBe(false);
  });

  it('redacts AQ. Gemini keys and dedupes, rotates, and redacts GEMINI_API_KEYS pool entries', () => {
    const prevSingle = process.env.GEMINI_API_KEY;
    const prevPool = process.env.GEMINI_API_KEYS;
    try {
      const keyPrimary = 'AQ.Ab8RN6PrimaryPoolSecretKey0001';
      const keyBackup = 'AQ.Ab8RN6BackupPoolSecretKey0002';
      const keyThird = 'AIzaSyFakePoolSecretKey000000003';
      process.env.GEMINI_API_KEY = keyPrimary;
      process.env.GEMINI_API_KEYS = ` ${keyBackup} , ${keyPrimary}, , ${keyThird} `;

      const initialPool = getGeminiKeyPool();
      expect(initialPool).toHaveLength(3);
      expect(new Set(initialPool).size).toBe(3);
      expect(initialPool).toContain(keyPrimary);
      expect(initialPool).toContain(keyBackup);
      expect(initialPool).toContain(keyThird);

      const firstBefore = initialPool[0];
      advanceGeminiKeyPool();
      const rotatedPool = getGeminiKeyPool();
      expect(rotatedPool).toHaveLength(3);
      expect(rotatedPool[0]).not.toBe(firstBefore);
      expect(rotatedPool[rotatedPool.length - 1]).toBe(firstBefore);

      // Pattern-based AQ. redaction (even for keys not in env)
      const arbitraryAqKey = 'AQ.Zz9UnknownRuntimeKey1234567890';
      expect(redactSecrets(`upstream error: ${arbitraryAqKey}`)).toBe(
        'upstream error: [REDACTED_GEMINI_KEY]'
      );

      // Exact env pool redaction scrubs every key in GEMINI_API_KEYS + GEMINI_API_KEY
      const scrubbed = redactSecrets(`leak ${keyPrimary} | ${keyBackup} | ${keyThird}`);
      expect(scrubbed).not.toContain(keyPrimary);
      expect(scrubbed).not.toContain(keyBackup);
      expect(scrubbed).not.toContain(keyThird);
      expect(redactSecrets(`error with x-anthropic-api-key: sk-ant-secret1234567890`)).not.toContain(
        'sk-ant-secret1234567890'
      );
    } finally {
      if (prevSingle === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevSingle;
      if (prevPool === undefined) delete process.env.GEMINI_API_KEYS;
      else process.env.GEMINI_API_KEYS = prevPool;
    }
  });

  it('keeps AI routes unlocked in public free Gemini mode and rejects non-Gemini providers', async () => {
    const capRes = await fetch(`${lockedUrl}/api/capabilities`);
    expect(capRes.status).toBe(200);
    const capData = (await capRes.json()) as CapabilitiesResponse;
    expect(capData.adminKeyLock).toEqual({ required: false, unlocked: true });

    // Watchdog is open without requiring an admin unlock cookie
    const watchdogRes = await fetch(`${lockedUrl}/api/ai/watchdog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'main.cpp',
        code: 'int main() {\n  int x =\n}',
        language: 'cpp',
        cursorLine: 2,
        diagnostics: [],
      }),
    });
    expect(watchdogRes.status).toBe(200);

    // Non-Gemini providers are rejected cleanly
    const nonGeminiStream = await fetch(`${lockedUrl}/api/ai/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o-mini',
        customEndpoint: mockOpenAiUrl,
        messages: [{ role: 'user', content: 'hi' }],
        context: {
          fileName: 'main.cpp',
          baseHash: '0'.repeat(64),
          totalLines: 1,
          cursorLine: 1,
          activeLanguage: 'cpp',
          diagnostics: [],
          foreignDiagnostics: [],
          numberedCodeWindow: '1 | int main() {}',
        },
      }),
    });
    expect(nonGeminiStream.status).toBe(200);
    const events: AIStreamEvent[] = [];
    for await (const ev of parseSseResponse(nonGeminiStream)) events.push(ev);
    expect(events.some((e) => e.type === 'error' && e.code === 'UNSUPPORTED_PROVIDER')).toBe(true);

    // Unlock/lock endpoints report open unlocked state
    const unlockRes = await fetch(`${failClosedUrl}/api/ai/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'attempt' }),
    });
    expect(unlockRes.status).toBe(200);
    const unlockData = (await unlockRes.json()) as AdminUnlockStatusResponse;
    expect(unlockData).toMatchObject({ ok: true, required: false, unlocked: true });
  });
});
