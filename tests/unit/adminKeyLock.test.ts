import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminUnlockStatusResponse,
  AIStreamEvent,
  CapabilitiesResponse,
} from '../../shared/types';
import { parseSseResponse } from '../../shared/sseParser';
import {
  ADMIN_UNLOCK_COOKIE_NAME,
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
    expect(isAdminKeyLockRequired({ publicCloudMode: false, adminUnlockPassword: undefined })).toBe(false);
    expect(isAdminKeyLockRequired({ publicCloudMode: true, adminUnlockPassword: undefined })).toBe(true);
    expect(isAdminKeyLockRequired({ publicCloudMode: false, adminUnlockPassword: TEST_PASS })).toBe(true);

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

  it('gates server AI routes with 403 ADMIN_KEY_LOCKED, allows BYOK bypass, and supports cookie unlock/lock', async () => {
    const capLocked = await fetch(`${lockedUrl}/api/capabilities`);
    expect(capLocked.status).toBe(200);
    const capData = (await capLocked.json()) as CapabilitiesResponse;
    expect(capData.adminKeyLock).toEqual({ required: true, unlocked: false });

    const streamBody = {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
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
    };

    const lockedStream = await fetch(`${lockedUrl}/api/ai/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(streamBody),
    });
    expect(lockedStream.status).toBe(403);
    expect(await lockedStream.json()).toMatchObject({ code: 'ADMIN_KEY_LOCKED' });

    const lockedWatchdog = await fetch(`${lockedUrl}/api/ai/watchdog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'main.cpp',
        code: 'int main() { return 0; }',
        language: 'cpp',
        cursorLine: 1,
        diagnostics: [],
      }),
    });
    expect(lockedWatchdog.status).toBe(403);
    expect(await lockedWatchdog.json()).toMatchObject({ code: 'ADMIN_KEY_LOCKED' });

    const lockedPredict = await fetch(`${lockedUrl}/api/ai/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'main.cpp',
        language: 'cpp',
        prefix: 'int main() {',
        suffix: '}',
      }),
    });
    expect(lockedPredict.status).toBe(403);
    expect(await lockedPredict.json()).toMatchObject({ code: 'ADMIN_KEY_LOCKED' });

    // BYOK header bypasses lock using user-supplied key only
    const byokPredict = await fetch(`${lockedUrl}/api/ai/predict`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-gemini-api-key': '',
      },
      body: JSON.stringify({
        fileName: 'main.cpp',
        language: 'cpp',
        prefix: 'int main() {',
        suffix: '}',
      }),
    });
    // Empty BYOK header must NOT bypass lock
    expect(byokPredict.status).toBe(403);

    // Ollama-compatible local mock with explicit endpoint is not allowed with openai without valid public URL,
    // so test BYOK header presence check on /api/ai/stream (passes lock gate and hits AI service)
    const byokStream = await fetch(`${lockedUrl}/api/ai/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-openai-api-key': 'sk-proj-user-byok-test-1234567890',
      },
      body: JSON.stringify({
        ...streamBody,
        provider: 'openai',
        model: 'gpt-4o-mini',
        customEndpoint: mockOpenAiUrl,
      }),
    });
    // Passes lock gate (200 SSE stream), then SSRF guard blocks 127.0.0.1 for openai as expected
    expect(byokStream.status).toBe(200);
    const byokEvents: AIStreamEvent[] = [];
    for await (const ev of parseSseResponse(byokStream)) byokEvents.push(ev);
    expect(byokEvents.some((e) => e.type === 'error' && /blocked|unsafe|private/i.test(e.message))).toBe(true);

    // Wrong password returns 401
    const wrongUnlock = await fetch(`${lockedUrl}/api/ai/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    expect(wrongUnlock.status).toBe(401);
    const wrongData = (await wrongUnlock.json()) as AdminUnlockStatusResponse;
    expect(wrongData.ok).toBe(false);
    expect(wrongData.unlocked).toBe(false);

    // Correct password sets HttpOnly SameSite=Lax cookie and unlocks capabilities & AI routes
    const goodUnlock = await fetch(`${lockedUrl}/api/ai/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: TEST_PASS }),
    });
    expect(goodUnlock.status).toBe(200);
    const goodData = (await goodUnlock.json()) as AdminUnlockStatusResponse;
    expect(goodData.ok).toBe(true);
    expect(goodData.unlocked).toBe(true);
    expect(goodData.required).toBe(true);

    const setCookie = goodUnlock.headers.get('set-cookie') || '';
    expect(setCookie).toContain(`${ADMIN_UNLOCK_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    const cookiePair = setCookie.split(';')[0];

    const capUnlocked = await fetch(`${lockedUrl}/api/capabilities`, {
      headers: { Cookie: cookiePair },
    });
    const capUnlockedData = (await capUnlocked.json()) as CapabilitiesResponse;
    expect(capUnlockedData.adminKeyLock).toEqual({ required: true, unlocked: true });

    // Unlocked cookie lets watchdog pass gate (returns 200 skipped/clean instead of 403)
    const unlockedWatchdog = await fetch(`${lockedUrl}/api/ai/watchdog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({
        fileName: 'main.cpp',
        code: 'int main() {\n  int x =\n}',
        language: 'cpp',
        cursorLine: 2,
        diagnostics: [],
      }),
    });
    expect(unlockedWatchdog.status).toBe(200);

    // rotate-session without valid cookie must fail with 403
    const unauthRotate = await fetch(`${lockedUrl}/api/ai/rotate-session`, {
      method: 'POST',
    });
    expect(unauthRotate.status).toBe(403);

    // rotate-session with valid cookie issues fresh cookie and kills old (stolen) cookie
    const rotateRes = await fetch(`${lockedUrl}/api/ai/rotate-session`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    expect(rotateRes.status).toBe(200);
    const rotateData = (await rotateRes.json()) as AdminUnlockStatusResponse;
    expect(rotateData).toMatchObject({ ok: true, unlocked: true, required: true });
    expect(typeof rotateData.expiresAt).toBe('number');
    const rotatedCookiePair = (rotateRes.headers.get('set-cookie') || '').split(';')[0];
    expect(rotatedCookiePair).toContain(`${ADMIN_UNLOCK_COOKIE_NAME}=`);
    expect(rotatedCookiePair).not.toBe(cookiePair);

    const staleCapAfterRotate = await fetch(`${lockedUrl}/api/capabilities`, {
      headers: { Cookie: cookiePair },
    });
    expect(((await staleCapAfterRotate.json()) as CapabilitiesResponse).adminKeyLock).toEqual({
      required: true,
      unlocked: false,
    });

    const freshCapAfterRotate = await fetch(`${lockedUrl}/api/capabilities`, {
      headers: { Cookie: rotatedCookiePair },
    });
    expect(((await freshCapAfterRotate.json()) as CapabilitiesResponse).adminKeyLock).toEqual({
      required: true,
      unlocked: true,
    });

    // Lock clears cookie AND bumps generation so even a stolen copy of the cookie is immediately dead
    const stolenCookieCopy = rotatedCookiePair;
    const lockRes = await fetch(`${lockedUrl}/api/ai/lock`, {
      method: 'POST',
      headers: { Cookie: rotatedCookiePair },
    });
    expect(lockRes.status).toBe(200);
    expect(await lockRes.json()).toMatchObject({ ok: true, unlocked: false, required: true });
    expect(lockRes.headers.get('set-cookie') || '').toContain('Max-Age=0');

    const stolenCapAfterLock = await fetch(`${lockedUrl}/api/capabilities`, {
      headers: { Cookie: stolenCookieCopy },
    });
    expect(((await stolenCapAfterLock.json()) as CapabilitiesResponse).adminKeyLock).toEqual({
      required: true,
      unlocked: false,
    });
    const stolenWatchdogAfterLock = await fetch(`${lockedUrl}/api/ai/watchdog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: stolenCookieCopy },
      body: JSON.stringify({
        fileName: 'main.cpp',
        code: 'int main() {\n  int x =\n}',
        language: 'cpp',
        cursorLine: 2,
        diagnostics: [],
      }),
    });
    expect(stolenWatchdogAfterLock.status).toBe(403);
    expect(await stolenWatchdogAfterLock.json()).toMatchObject({ code: 'ADMIN_KEY_LOCKED' });
  });

  it('fails closed in publicCloudMode when ADMIN_UNLOCK_PASSWORD is unset and rate-limits brute force on /api/ai/unlock', async () => {
    const capRes = await fetch(`${failClosedUrl}/api/capabilities`);
    expect(capRes.status).toBe(200);
    const caps = (await capRes.json()) as CapabilitiesResponse;
    expect(caps.adminKeyLock).toEqual({ required: true, unlocked: false });

    for (let i = 0; i < 10; i++) {
      const attempt = await fetch(`${failClosedUrl}/api/ai/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'attempt' }),
      });
      expect(attempt.status).toBe(403);
    }

    const rateLimited = await fetch(`${failClosedUrl}/api/ai/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'attempt' }),
    });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.headers.get('retry-after')).toBeTruthy();
  });
});
