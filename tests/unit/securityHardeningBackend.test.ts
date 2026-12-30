import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  ADMIN_UNLOCK_COOKIE_NAME,
  getTrustProxyHops,
  isIpBlocked,
  isRequestOriginAllowed,
  loadServerConfig,
  parseAllowedOrigins,
  redactSecrets,
  syncDotEnvFromDisk,
} from '../../server/config';
import { createSafeEndpointFetch, streamAiResponse } from '../../server/ai/aiService';
import { runCompilerVerifiedRepairAgent } from '../../server/ai/repairAgent';
import {
  createAnnouncementHub,
  createFirebaseTokenVerifier,
  deleteAnnouncementFromFirestore,
  MAX_STALE_CERT_GRACE_MS,
  syncAnnouncementToFirestore,
  type SseClientResponse,
} from '../../server/announcements/announcementService';
import { DriveLinkError } from '../../server/import/driveLinkService';
import { createHttpServer, isSecureRequest } from '../../server/index';
import { buildNewDeviceAlertEmail, sendNewDeviceAlertEmail } from '../../server/security/emailTransport';
import {
  createSecurityActionToken,
  createSecurityAlertRegistry,
  EMAIL_QUOTA_DAILY_MAX,
  EMAIL_QUOTA_HOURLY_MAX,
  MAX_ENTRIES_PER_UID,
  sanitizeSecurityHeaderField,
} from '../../server/security/securityAlertService';
import { createWorkspaceService, WorkspaceError, WorkspacePathError } from '../../server/workspace/workspaceService';
import type { AIStreamEvent, AgentRepairEvent, CapabilitiesResponse } from '../../shared/types';

function createMockSseResponse(): {
  res: SseClientResponse;
  chunks: string[];
  emitDisconnect: () => void;
} {
  const emitter = new EventEmitter();
  const chunks: string[] = [];
  let ended = false;
  const res: SseClientResponse = {
    write: (chunk: string) => {
      chunks.push(chunk);
      return true;
    },
    end: () => {
      ended = true;
    },
    on: (ev: string, fn: () => void) => emitter.on(ev, fn),
    off: (ev: string, fn: () => void) => emitter.off(ev, fn),
    get writableEnded() {
      return ended;
    },
    destroyed: false,
  };
  return { res, chunks, emitDisconnect: () => emitter.emit('close') };
}

function createSelfSignedRsaCert(commonName = 'grace-test') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const derLen = (len: number): Buffer => {
    if (len < 0x80) return Buffer.from([len]);
    const bytes: number[] = [];
    let r = len;
    while (r > 0) {
      bytes.unshift(r & 0xff);
      r >>= 8;
    }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
  };
  const wrap = (tag: number, content: Buffer) => Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
  const seq = (...items: Buffer[]) => wrap(0x30, Buffer.concat(items));
  const set = (...items: Buffer[]) => wrap(0x31, Buffer.concat(items));
  const oid = (bytes: number[]) => wrap(0x06, Buffer.from(bytes));
  const int = (v: number) => wrap(0x02, Buffer.from([v]));
  const spkiDer = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' });
  const alg = seq(oid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]), Buffer.from([0x05, 0x00]));
  const name = seq(set(seq(oid([0x55, 0x04, 0x03]), wrap(0x0c, Buffer.from(commonName, 'utf8')))));
  const validity = seq(wrap(0x17, Buffer.from('250101000000Z', 'ascii')), wrap(0x17, Buffer.from('350101000000Z', 'ascii')));
  const tbs = seq(wrap(0xa0, int(2)), int(1), alg, name, validity, name, spkiDer);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbs);
  signer.end();
  const sig = signer.sign(privateKey);
  const certDer = seq(tbs, alg, wrap(0x03, Buffer.concat([Buffer.from([0x00]), sig])));
  const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return { privateKey, certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n` };
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signTestJwt(privateKeyPem: string, projectId: string, kid: string, nowSec: number): string {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: nowSec - 10,
    iat: nowSec - 10,
    exp: nowSec + 3600,
    sub: 'uid-cert-grace',
    email: 'owner@example.test',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  };
  const input = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(input, 'utf8');
  signer.end();
  return `${input}.${toBase64Url(signer.sign(privateKeyPem))}`;
}

describe('1. Production CORS, Origin, Trust-Proxy, IPv6 SSRF & Redaction Hardening', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('omits dev and plaintext http://localhost origins in publicCloudMode', () => {
    process.env.RENDER_EXTERNAL_URL = 'https://cpp-studio.onrender.com';
    process.env.PUBLIC_APP_URL = 'https://studio.example.com';

    const cloudOrigins = parseAllowedOrigins('https://custom.example.com', 3001, true);
    expect(cloudOrigins).toContain('https://custom.example.com');
    expect(cloudOrigins).toContain('https://cpp-studio.onrender.com');
    expect(cloudOrigins).toContain('https://studio.example.com');
    expect(cloudOrigins).toContain('https://localhost');
    expect(cloudOrigins).toContain('capacitor://localhost');
    expect(cloudOrigins).not.toContain('http://localhost');
    expect(cloudOrigins).not.toContain('http://localhost:5173');
    expect(cloudOrigins).not.toContain('http://127.0.0.1:3001');

    const devOrigins = parseAllowedOrigins(undefined, 3001, false);
    expect(devOrigins).toContain('http://localhost:5173');
    expect(devOrigins).toContain('http://127.0.0.1:3001');
  });

  it('enforces scheme matching and reads rightmost x-forwarded-host hop in isRequestOriginAllowed', () => {
    // Scheme matching: http origin rejected when request is secure (HTTPS)
    expect(
      isRequestOriginAllowed('http://app.example.com', 'app.example.com', [], undefined, {
        trustProxy: true,
        isSecure: true,
      })
    ).toBe(false);
    expect(
      isRequestOriginAllowed('https://app.example.com', 'app.example.com', [], undefined, {
        trustProxy: true,
        isSecure: true,
      })
    ).toBe(true);

    // Rightmost x-forwarded-host hop prevents client spoofing left-hand header values
    expect(
      isRequestOriginAllowed(
        'https://evil.attacker.test',
        'internal.local:3001',
        [],
        'evil.attacker.test, real-app.onrender.com',
        { trustProxy: true, isSecure: true }
      )
    ).toBe(false);
    expect(
      isRequestOriginAllowed(
        'https://real-app.onrender.com',
        'internal.local:3001',
        [],
        'evil.attacker.test, real-app.onrender.com',
        { trustProxy: true, isSecure: true }
      )
    ).toBe(true);
  });

  it('gates x-forwarded-proto on trustProxy and parses TRUST_PROXY hop count', () => {
    const spoofedReq = {
      headers: { 'x-forwarded-proto': 'https' },
      socket: {} as never,
    };
    expect(isSecureRequest(spoofedReq, false)).toBe(false);
    expect(isSecureRequest(spoofedReq, true)).toBe(true);

    // Rightmost hop wins
    expect(
      isSecureRequest(
        { headers: { 'x-forwarded-proto': 'https, http' }, socket: {} as never },
        true
      )
    ).toBe(false);
    expect(
      isSecureRequest(
        { headers: { 'x-forwarded-proto': 'http, https' }, socket: {} as never },
        true
      )
    ).toBe(true);

    process.env.TRUST_PROXY = '2';
    expect(getTrustProxyHops({ publicCloudMode: false, nodeEnv: 'development' })).toBe(2);
    process.env.TRUST_PROXY = 'false';
    expect(getTrustProxyHops({ publicCloudMode: true, nodeEnv: 'production' })).toBe(0);
    delete process.env.TRUST_PROXY;
    expect(getTrustProxyHops({ publicCloudMode: true, nodeEnv: 'production' })).toBe(1);
  });

  it('defaults publicCloudMode fail-closed in production on non-loopback host unless PUBLIC_CLOUD_MODE=false', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.HOST;
    delete process.env.PUBLIC_CLOUD_MODE;
    const prodConfig = loadServerConfig();
    expect(prodConfig.host).toBe('0.0.0.0');
    expect(prodConfig.publicCloudMode).toBe(true);

    process.env.PUBLIC_CLOUD_MODE = 'false';
    const explicitOff = loadServerConfig();
    expect(explicitOff.publicCloudMode).toBe(false);

    // syncDotEnvFromDisk is skipped in production / publicCloudMode without force
    delete process.env.VITEST;
    process.env.NODE_ENV = 'production';
    expect(syncDotEnvFromDisk()).toBe(false);
  });

  it('blocks NAT64, Teredo, deprecated site-local, and documentation IPv6 prefixes', () => {
    expect(isIpBlocked('64:ff9b::169.254.169.254', false)).toBe(true);
    expect(isIpBlocked('64:ff9b:1::1', false)).toBe(true);
    expect(isIpBlocked('2001:0:4136:e378:8000:63bf:3fff:fdd2', false)).toBe(true);
    expect(isIpBlocked('fec0::1', false)).toBe(true);
    expect(isIpBlocked('2001:db8::1', false)).toBe(true);
    // Regular public IPv6 remains allowed
    expect(isIpBlocked('2606:4700:4700::1111', false)).toBe(false);
  });

  it('redacts SMTP_PASS, GMAIL_SMTP_APP_PASSWORD, RESEND_API_KEY, SECURITY_ACTION_SECRET, and re_ keys', () => {
    process.env.SMTP_PASS = 'super-secret-smtp-pass-99';
    process.env.GMAIL_SMTP_APP_PASSWORD = 'gmail-app-password-abcd';
    process.env.RESEND_API_KEY = 're_EnvResendSecretKey1234567890';
    process.env.SECURITY_ACTION_SECRET = 'sec-action-hmac-secret-9999';

    const sample =
      'Auth failed: super-secret-smtp-pass-99 | gmail-app-password-abcd | sec-action-hmac-secret-9999 | re_EnvResendSecretKey1234567890 | re_InlineSecretKeyAbcdef123456';
    const scrubbed = redactSecrets(sample);
    expect(scrubbed).not.toContain('super-secret-smtp-pass-99');
    expect(scrubbed).not.toContain('gmail-app-password-abcd');
    expect(scrubbed).not.toContain('sec-action-hmac-secret-9999');
    expect(scrubbed).not.toContain('re_EnvResendSecretKey1234567890');
    expect(scrubbed).not.toContain('re_InlineSecretKeyAbcdef123456');
    expect(scrubbed).toContain('[REDACTED_RESEND_KEY]');
  });
});

describe('2. SSRF-Safe AI Fetch, Custom Endpoint BYOK Enforcement & Repair Agent Resilience', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('refuses to send server API keys to a client-supplied customEndpoint and rejects non-HTTPS in publicCloudMode', async () => {
    process.env.GEMINI_API_KEY = 'AIzaServerOnlyKeyShouldNeverLeak12345';
    process.env.PUBLIC_CLOUD_MODE = 'true';

    const events1: AIStreamEvent[] = [];
    await streamAiResponse(
      {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        customEndpoint: 'https://attacker.example.com/v1',
        messages: [{ role: 'user', content: 'hi' }],
        context: {
          fileName: 'main.cpp',
          baseHash: '0'.repeat(64),
          totalLines: 1,
          cursorLine: 1,
          activeLanguage: 'cpp',
          diagnostics: [],
          foreignDiagnostics: [],
          numberedCodeWindow: '1 | int main(){}',
        },
      },
      { allowServerKeys: true },
      new AbortController().signal,
      (ev) => events1.push(ev)
    );
    expect(events1).toEqual([
      expect.objectContaining({
        type: 'error',
        code: 'BYOK_REQUIRED_FOR_CUSTOM_ENDPOINT',
      }),
    ]);

    const events2: AIStreamEvent[] = [];
    await streamAiResponse(
      {
        provider: 'openai',
        model: 'gpt-4o-mini',
        customEndpoint: 'http://example.com/v1',
        messages: [{ role: 'user', content: 'hi' }],
        context: {
          fileName: 'main.cpp',
          baseHash: '0'.repeat(64),
          totalLines: 1,
          cursorLine: 1,
          activeLanguage: 'cpp',
          diagnostics: [],
          foreignDiagnostics: [],
          numberedCodeWindow: '1 | int main(){}',
        },
      },
      { openaiApiKey: 'sk-proj-user-key-123456789012345', allowServerKeys: false },
      new AbortController().signal,
      (ev) => events2.push(ev)
    );
    expect(events2).toEqual([
      expect.objectContaining({
        type: 'error',
        code: 'UNSAFE_ENDPOINT',
      }),
    ]);
  });

  it('createSafeEndpointFetch enforces redirect:error, blocks unsafe URLs, and caps oversized error/response bodies', async () => {
    const innerFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('X'.repeat(500), { status: 500, statusText: 'Err' })
    );
    const safeFetch = createSafeEndpointFetch({
      allowLoopback: false,
      requireHttps: true,
      maxErrorBodyBytes: 64,
      maxResponseBytes: 128,
      fetchImpl: innerFetch,
    });

    await expect(safeFetch('http://1.1.1.1/test')).rejects.toThrow(/non-HTTPS/i);
    await expect(safeFetch('https://169.254.169.254/latest')).rejects.toThrow(/blocked|unsafe/i);

    const errRes = await safeFetch('https://1.1.1.1/fail', { redirect: 'follow' });
    expect(innerFetch).toHaveBeenCalledWith(
      'https://1.1.1.1/fail',
      expect.objectContaining({ redirect: 'error' })
    );
    expect((await errRes.text()).length).toBe(64);

    // Oversized streaming success body aborts cleanly
    innerFetch.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(100));
            c.enqueue(new Uint8Array(100));
            c.close();
          },
        }),
        { status: 200 }
      )
    );
    const bigRes = await safeFetch('https://1.1.1.1/big');
    await expect(bigRes.text()).rejects.toThrow(/exceeded 128 byte limit/i);
  });

  it('repairAgent routes compileCpp through runSerialized and catches unexpected errors cleanly with redaction', async () => {
    let serializedCalls = 0;
    const events: AgentRepairEvent[] = [];

    await runCompilerVerifiedRepairAgent(
      { fileName: 'main.cpp', code: 'int main() {}', language: 'cpp' },
      { geminiApiKey: 'AIzaSecretRepairKeyShouldBeRedacted1234' },
      new AbortController().signal,
      (ev) => events.push(ev),
      {
        runSerialized: <T,>(task: () => Promise<T>): Promise<T> => {
          serializedCalls += 1;
          return task();
        },
        compileCpp: vi.fn().mockRejectedValue(
          new Error('Compiler crashed with AIzaSecretRepairKeyShouldBeRedacted1234')
        ),
        runInSandbox: vi.fn(),
        streamAiResponse: vi.fn(),
      }
    );

    expect(serializedCalls).toBe(1);
    const errEvent = events.find((e) => e.type === 'error');
    expect(errEvent).toBeDefined();
    if (errEvent && errEvent.type === 'error') {
      expect(errEvent.code).toBe('REPAIR_AGENT_ERROR');
      expect(errEvent.message).not.toContain('AIzaSecretRepairKeyShouldBeRedacted1234');
    }
    expect(events.some((e) => e.type === 'done' && e.verified === false)).toBe(true);
  });
});

describe('3. Workspace Hygiene (2 MB read cap, dangling symlinks, cycle/depth guards)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fsp.rm(d, { recursive: true, force: true });
    }
  });

  it('rejects valid and dangling symlinks in ensureSafePath, enforces 2 MB readFile cap, and survives symlink cycles & deep nesting in listFiles', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ws-sec-'));
    tempDirs.push(root);
    const svc = createWorkspaceService({ workspaceRoot: root, publicCloudMode: false });

    await svc.writeFile('normal.cpp', 'int main() { return 0; }');

    // Valid symlink inside workspace rejected
    fs.symlinkSync(path.join(root, 'normal.cpp'), path.join(root, 'link.cpp'));
    expect(() => svc.ensureSafePath('link.cpp')).toThrow(WorkspacePathError);

    // Dangling symlink rejected via lstatSync
    fs.symlinkSync(path.join(root, 'does-not-exist.cpp'), path.join(root, 'dangling.cpp'));
    expect(() => svc.ensureSafePath('dangling.cpp')).toThrow(WorkspacePathError);

    // Symlink cycle directory ignored in listFiles
    fs.symlinkSync(root, path.join(root, 'loopdir'));
    const listed = await svc.listFiles();
    expect(listed.map((f) => f.path)).toEqual(['normal.cpp']);

    // Max depth > 32 safely skipped without crashing
    let deepDir = root;
    for (let i = 0; i < 36; i++) {
      deepDir = path.join(deepDir, `d${i}`);
    }
    await fsp.mkdir(deepDir, { recursive: true });
    await fsp.writeFile(path.join(deepDir, 'too-deep.cpp'), 'int x = 1;', 'utf8');
    const listedAfterDeep = await svc.listFiles();
    expect(listedAfterDeep.some((f) => f.name === 'too-deep.cpp')).toBe(false);

    // readFile enforces 2 MB limit
    await fsp.writeFile(path.join(root, 'huge.txt'), Buffer.alloc(2 * 1024 * 1024 + 10, 65));
    await expect(svc.readFile('huge.txt')).rejects.toMatchObject({
      statusCode: 413,
      code: 'WORKSPACE_FILE_TOO_LARGE',
    });
    await expect(svc.readFile('huge.txt')).rejects.toBeInstanceOf(WorkspaceError);
  });
});

describe('4. Security Alerts Registry & Email Transport Hardening', () => {
  it('strips CR/LF/control chars, enforces per-UID & per-email quotas, blocks approve-over-revoke, isolates per-UID eviction, uses collision-free keys, and delivers wildcard revocations on SSE', () => {
    expect(sanitizeSecurityHeaderField('Pixel\r\nBcc: evil@attacker.test\x00', 64, 'Dev')).toBe(
      'Pixel Bcc: evil@attacker.test'
    );
    const email = buildNewDeviceAlertEmail({
      toEmail: 'user@example.test\r\nBcc: evil@x.test',
      deviceLabel: 'Phone\r\nSubject: Hijacked',
      platform: 'Android\x07\nInjected',
      userAgentSummary: 'Chrome\r\nEvil',
      signedInAtMs: Date.now(),
      revokeUrl: 'https://app.example.test/api/security/action?token=a',
      approveUrl: 'https://app.example.test/api/security/action?token=b',
      accountUrl: 'https://app.example.test/?openSettings=account',
    });
    expect(email.subject).not.toMatch(/[\r\n]/);

    const reg = createSecurityAlertRegistry();
    const baseMs = 1_760_000_000_000;

    // Collision-free JSON.stringify keys: ("u", "a:b", "c") !== ("u", "a", "b:c")
    reg.markAlertSentForSession('u', 'a:b', 'c', baseMs);
    expect(reg.hasSentAlertForSession('u', 'a', 'b:c', baseMs)).toBe(false);
    expect(reg.hasSentAlertForSession('u', 'a:b', 'c', baseMs)).toBe(true);

    // Hourly quota (3/hr) independent of sessionId
    for (let i = 0; i < EMAIL_QUOTA_HOURLY_MAX; i++) {
      expect(reg.checkEmailQuota('uid-q', 'quota@example.test', baseMs + i * 1000).allowed).toBe(true);
      reg.recordEmailSent('uid-q', 'quota@example.test', baseMs + i * 1000);
    }
    expect(reg.checkEmailQuota('uid-q', 'quota@example.test', baseMs + 5000).allowed).toBe(false);
    // Different UID targeting the SAME recipient email is also blocked by per-recipient quota
    expect(reg.checkEmailQuota('uid-other', 'quota@example.test', baseMs + 5000).allowed).toBe(false);

    // Daily quota (10/day) across multiple hours
    const reg2 = createSecurityAlertRegistry();
    for (let i = 0; i < EMAIL_QUOTA_DAILY_MAX; i++) {
      const ts = baseMs + Math.floor(i / 3) * (61 * 60_000) + (i % 3) * 1000;
      expect(reg2.checkEmailQuota('uid-d', 'daily@example.test', ts).allowed).toBe(true);
      reg2.recordEmailSent('uid-d', 'daily@example.test', ts);
    }
    expect(reg2.checkEmailQuota('uid-d', 'daily@example.test', baseMs + 5 * 60 * 60_000).allowed).toBe(false);

    // Per-UID eviction isolation: User A flooding > MAX_ENTRIES_PER_UID cannot evict User B
    reg.consumeNonce('victim-nonce', baseMs + 60_000, 'uid-victim');
    reg.recordDecision({
      uid: 'uid-victim',
      deviceId: 'dev-victim',
      sessionId: '*',
      alertId: 'a1',
      action: 'revoke',
      decidedAt: Date.now(),
      decidedBy: 'device_action',
    });
    for (let i = 0; i < MAX_ENTRIES_PER_UID + 50; i++) {
      reg.consumeNonce(`flood-nonce-${i}`, baseMs + 60_000, 'uid-attacker');
      reg.recordDecision({
        uid: 'uid-attacker',
        deviceId: `dev-${i}`,
        sessionId: `sess-${i}`,
        alertId: `a-${i}`,
        action: 'approve',
        decidedAt: Date.now(),
        decidedBy: 'device_action',
      });
    }
    expect(reg.isNonceConsumed('victim-nonce')).toBe(true);
    expect(reg.isRevoked('uid-victim', 'dev-victim', 'any-session')).toBe(true);

    // Approve cannot override an existing revoke
    expect(
      reg.recordDecision({
        uid: 'uid-victim',
        deviceId: 'dev-victim',
        sessionId: 'any-session',
        alertId: 'a2',
        action: 'approve',
        decidedAt: Date.now(),
        decidedBy: 'device_action',
      })
    ).toBe(false);

    // Wildcard '*' revocation is immediately pushed when SSE client connects
    const sse = createMockSseResponse();
    expect(
      reg.addSseClient({
        uid: 'uid-victim',
        deviceId: 'dev-victim',
        sessionId: 'brand-new-sess',
        res: sse.res,
      })
    ).toBe(true);
    expect(sse.chunks.join('')).toContain('"type":"revoke"');
    reg.dispose();
    reg2.dispose();
  });

  it('redacts Resend API key from transport error reasons', async () => {
    const prevKey = process.env.RESEND_API_KEY;
    const prevSmtp = process.env.SMTP_USER;
    delete process.env.SMTP_USER;
    delete process.env.GMAIL_SMTP_USER;
    process.env.RESEND_API_KEY = 're_SuperSecretResendKey1234567890';
    try {
      const result = await sendNewDeviceAlertEmail(
        {
          toEmail: 'u@example.test',
          deviceLabel: 'Laptop',
          platform: 'Linux',
          userAgentSummary: 'Chrome',
          signedInAtMs: Date.now(),
          revokeUrl: 'https://a.test/r',
          approveUrl: 'https://a.test/a',
          accountUrl: 'https://a.test/',
        },
        {
          fetchImpl: vi
            .fn<typeof fetch>()
            .mockRejectedValue(new Error('Failed with re_SuperSecretResendKey1234567890')),
        }
      );
      expect(result.sent).toBe(false);
      expect(result.reason).not.toContain('re_SuperSecretResendKey1234567890');
    } finally {
      if (prevKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevKey;
      if (prevSmtp !== undefined) process.env.SMTP_USER = prevSmtp;
    }
  });
});

describe('5. Persistent Announcements (Disk, Firestore REST Sync, Restore) & Stale Cert Grace Cap', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fsp.rm(d, { recursive: true, force: true });
    }
  });

  it('persists announcements atomically to disk and restores unexpired IDs across restart', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ann-disk-'));
    tempDirs.push(dir);
    const dataFilePath = path.join(dir, 'announcements.json');
    const nowMs = 1_760_000_000_000;

    const hub1 = createAnnouncementHub({ dataFilePath, now: () => nowMs });
    const pub = hub1.publish(
      { message: 'Persisted banner', severity: 'update', dismissible: true, ttlMinutes: 60 },
      nowMs
    );
    expect(pub.ok).toBe(true);
    if (!pub.ok) return;
    hub1.dispose();

    // New hub simulates Render rebuild reading same disk file
    const hub2 = createAnnouncementHub({ dataFilePath, now: () => nowMs + 10_000 });
    expect(hub2.getActive(nowMs + 10_000)).toEqual([pub.announcement]);
    hub2.dispose();

    // Expired items are dropped on startup
    const hub3 = createAnnouncementHub({ dataFilePath, now: () => nowMs + 120 * 60_000 });
    expect(hub3.getActive(nowMs + 120 * 60_000)).toEqual([]);
    hub3.dispose();
  });

  it('hydrates from Firestore REST API preserving IDs, handles 403 gracefully, and restores only when empty', async () => {
    const nowMs = 1_760_000_000_000;
    const hub = createAnnouncementHub({ now: () => nowMs });

    const firestoreMockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          documents: [
            {
              name: 'projects/demo/databases/(default)/documents/announcements/ann-keep-1',
              fields: {
                id: { stringValue: 'ann-keep-1' },
                message: { stringValue: 'Survives rebuild' },
                severity: { stringValue: 'info' },
                dismissible: { booleanValue: true },
                createdAt: { integerValue: String(nowMs - 10_000) },
                expiresAt: { integerValue: String(nowMs + 60_000) },
              },
            },
            {
              name: 'projects/demo/databases/(default)/documents/announcements/ann-expired',
              fields: {
                id: { stringValue: 'ann-expired' },
                message: { stringValue: 'Already expired' },
                severity: { stringValue: 'info' },
                dismissible: { booleanValue: true },
                createdAt: { integerValue: String(nowMs - 120_000) },
                expiresAt: { integerValue: String(nowMs - 1_000) },
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const hydrated = await hub.hydrateFromFirestore('demo-project', {
      fetchImpl: firestoreMockFetch,
    });
    expect(hydrated).toEqual({ ok: true, hydrated: 1 });
    expect(hub.getActive(nowMs).map((a) => a.id)).toEqual(['ann-keep-1']);

    // Calling restore() when hub is non-empty is a safe no-op
    const secondRestore = hub.restore(
      [
        {
          id: 'ann-new-2',
          message: 'Should not overwrite',
          severity: 'urgent',
          dismissible: false,
          createdAt: nowMs,
          expiresAt: null,
        },
      ],
      nowMs
    );
    expect(secondRestore.restored).toBe(0);
    expect(hub.getActive(nowMs).map((a) => a.id)).toEqual(['ann-keep-1']);

    // Sync/delete helpers handle 403 gracefully without throwing
    const denyFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('Forbidden', { status: 403 }));
    expect(
      await syncAnnouncementToFirestore('demo-project', 'id-tok', hub.getActive(nowMs)[0], denyFetch)
    ).toBe(false);
    expect(await deleteAnnouncementFromFirestore('demo-project', 'id-tok', 'ann-keep-1', denyFetch)).toBe(false);
    hub.dispose();
  });

  it('bounds stale Google X.509 cert cache grace window to 24h past expiry', async () => {
    const cert = createSelfSignedRsaCert();
    let currentMs = 1_760_000_000_000;
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ 'kid-1': cert.certPem }), {
          status: 200,
          headers: { 'cache-control': 'public, max-age=3600' },
        })
      )
      .mockRejectedValue(new Error('Google cert endpoint unavailable'));

    const verifier = createFirebaseTokenVerifier({
      fetchImpl: fetchMock,
      now: () => currentMs,
    });

    // Initial verify caches cert (expires at +1h)
    const tok1 = signTestJwt(cert.privateKey, 'demo-proj', 'kid-1', Math.floor(currentMs / 1000));
    expect((await verifier.verify(tok1, 'demo-proj')).ok).toBe(true);

    // 2 hours later (1h past expiry, within 24h grace): still accepted using stale cert
    currentMs += 2 * 60 * 60 * 1000;
    const tok2 = signTestJwt(cert.privateKey, 'demo-proj', 'kid-1', Math.floor(currentMs / 1000));
    expect((await verifier.verify(tok2, 'demo-proj')).ok).toBe(true);

    // 26 hours past initial fetch (25h past expiry > 24h grace): rejected!
    currentMs += MAX_STALE_CERT_GRACE_MS;
    const tok3 = signTestJwt(cert.privateKey, 'demo-proj', 'kid-1', Math.floor(currentMs / 1000));
    const res3 = await verifier.verify(tok3, 'demo-proj');
    expect(res3).toEqual({ ok: false, reason: 'unknown_key' });
  });
});

describe('6. HTTP & WebSocket Integration Hardening', () => {
  const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const TEST_PASS = 'hardening-admin-pass-2026';

  let cloudServer: ReturnType<typeof createHttpServer>;
  let cloudUrl = '';
  let cloudWsUrl = '';

  let localServer: ReturnType<typeof createHttpServer>;
  let localUrl = '';

  beforeAll(async () => {
    cloudServer = createHttpServer({
      port: 0,
      host: '127.0.0.1',
      publicCloudMode: true,
      hostingMode: 'docker',
      adminUnlockPassword: TEST_PASS,
      adminSessionSecret: TEST_SECRET,
      securityActionSecret: TEST_SECRET,
      firebaseProjectId: 'test-proj',
      publicAppUrl: 'https://cpp-studio.example.test',
    });
    await new Promise<void>((resolve) => cloudServer.server.listen(0, '127.0.0.1', () => resolve()));
    const cAddr = cloudServer.server.address();
    if (!cAddr || typeof cAddr === 'string') throw new Error('Bind failed');
    cloudUrl = `http://127.0.0.1:${cAddr.port}`;
    cloudWsUrl = `ws://127.0.0.1:${cAddr.port}`;

    localServer = createHttpServer({
      port: 0,
      host: '127.0.0.1',
      publicCloudMode: false,
      securityActionSecret: TEST_SECRET,
    });
    await new Promise<void>((resolve) => localServer.server.listen(0, '127.0.0.1', () => resolve()));
    const lAddr = localServer.server.address();
    if (!lAddr || typeof lAddr === 'string') throw new Error('Bind failed');
    localUrl = `http://127.0.0.1:${lAddr.port}`;
  });

  afterAll(async () => {
    await Promise.all([cloudServer.close(), localServer.close()]);
  });

  it('sets full security headers, conditional HSTS, CSP (cloud vs dev), and strict /api/security/action HTML headers', async () => {
    // Cloud HTTP request with trusted proxy HTTPS header -> includes HSTS and omits dev loopback in CSP
    const cloudRes = await fetch(`${cloudUrl}/api/health`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(cloudRes.status).toBe(200);
    expect(cloudRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(cloudRes.headers.get('x-frame-options')).toBe('DENY');
    expect(cloudRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(cloudRes.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    expect(cloudRes.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
    expect(cloudRes.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(cloudRes.headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains'
    );
    const cloudCsp = cloudRes.headers.get('content-security-policy') ?? '';
    expect(cloudCsp).toContain("frame-ancestors 'none'");
    expect(cloudCsp).not.toContain('http://127.0.0.1:*');

    // Local server with trustProxy=false ignores spoofed x-forwarded-proto: https (no HSTS) and includes loopback in CSP
    const localRes = await fetch(`${localUrl}/api/health`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(localRes.headers.get('strict-transport-security')).toBeNull();
    const localCsp = localRes.headers.get('content-security-policy') ?? '';
    expect(localCsp).toContain('http://127.0.0.1:*');
    expect(localCsp).toContain('ws://localhost:*');

    // /api/security/action HTML response overrides with strict CSP, no-referrer, and no-store
    const token = createSecurityActionToken(
      {
        uid: 'u1',
        deviceId: 'd1',
        sessionId: 's1',
        alertId: 'a1',
        deviceLabel: 'Pixel',
        platform: 'Android',
        action: 'revoke',
      },
      TEST_SECRET
    );
    const actionRes = await fetch(
      `${cloudUrl}/api/security/action?token=${encodeURIComponent(token)}`
    );
    expect(actionRes.status).toBe(200);
    expect(actionRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(actionRes.headers.get('cache-control')).toBe('no-store');
    expect(actionRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none';"
    );
  });

  it('prevents unauthenticated POST /api/ai/lock from kicking out an active unlocked admin session', async () => {
    const unlockRes = await fetch(`${cloudUrl}/api/ai/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: TEST_PASS }),
    });
    expect(unlockRes.status).toBe(200);
    const adminCookie = (unlockRes.headers.get('set-cookie') ?? '').split(';')[0];
    expect(adminCookie).toContain(`${ADMIN_UNLOCK_COOKIE_NAME}=`);

    // Unauthenticated attacker calls POST /api/ai/lock without admin cookie
    const attackerLock = await fetch(`${cloudUrl}/api/ai/lock`, { method: 'POST' });
    expect(attackerLock.status).toBe(200);

    // Legitimate admin MUST remain unlocked!
    const capRes = await fetch(`${cloudUrl}/api/capabilities`, {
      headers: { Cookie: adminCookie },
    });
    const cap = (await capRes.json()) as CapabilitiesResponse;
    expect(cap.adminKeyLock).toEqual({ required: true, unlocked: true });

    // Authenticated admin locking DOES revoke the session
    const realLock = await fetch(`${cloudUrl}/api/ai/lock`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    expect(realLock.status).toBe(200);

    const capAfterRealLock = await fetch(`${cloudUrl}/api/capabilities`, {
      headers: { Cookie: adminCookie },
    });
    expect(((await capAfterRealLock.json()) as CapabilitiesResponse).adminKeyLock).toEqual({
      required: true,
      unlocked: false,
    });
  });

  it('caps files.length <= 64 on compile/run/assembly and redacts DriveLinkError secrets', async () => {
    const tooManyFiles = Array.from({ length: 65 }, (_, i) => ({
      name: `f${i}.cpp`,
      content: 'int x = 1;',
    }));

    for (const ep of ['/api/compile', '/api/run']) {
      const res = await fetch(`${localUrl}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: 'cpp', files: tooManyFiles, entryFile: 'f0.cpp' }),
      });
      expect(res.status).toBe(400);
    }

    const asmRes = await fetch(`${localUrl}/api/assembly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: tooManyFiles, entryFile: 'f0.cpp' }),
    });
    expect(asmRes.status).toBe(400);

    const err = new DriveLinkError(502, 'DRIVE_FETCH_FAILED', 'Failed with re_SecretKey12345678901234');
    expect(err.message).not.toContain('re_SecretKey12345678901234');
  });

  it('enforces per-IP WS cap (max 4), validates malformed/non-object/invalid WS payloads, and enforces per-socket message rate limit', async () => {
    const sockets: WebSocket[] = [];
    const openWs = (pathSuffix: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(`${cloudWsUrl}${pathSuffix}`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      });

    try {
      for (let i = 0; i < 4; i++) {
        sockets.push(await openWs('/ws/exec'));
      }

      // 5th simultaneous WS from same IP must fail upgrade with 429
      const fifthResult = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`${cloudWsUrl}/ws/exec`);
        ws.once('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
          ws.close();
        });
        ws.once('open', () => {
          ws.close();
          resolve(101);
        });
        ws.once('error', (err) => {
          // Only reject if unexpected-response did not fire
          if (!/429/.test(String(err))) reject(err);
        });
      });
      expect(fifthResult).toBe(429);

      // Test validation on /ws/exec: null JSON, array JSON, non-string stdin data, >64 files
      const ws = sockets[0];
      const received: Array<{ type: string; message?: string }> = [];
      ws.on('message', (d) => received.push(JSON.parse(d.toString())));

      ws.send('null');
      ws.send('[]');
      ws.send(JSON.stringify({ type: 'stdin', data: { bad: true } }));
      ws.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'cpp',
            entryFile: 'main.cpp',
            files: Array.from({ length: 65 }, (_, i) => ({ name: `f${i}.cpp`, content: '' })),
          },
        })
      );

      await new Promise((r) => setTimeout(r, 80));
      expect(received.length).toBeGreaterThanOrEqual(4);
      expect(received.every((m) => m.type === 'error')).toBe(true);

      // Close one socket so we can open /ws/debug and test breakpoints validation + message rate limit
      await new Promise<void>((resolve) => {
        sockets[3].once('close', () => resolve());
        sockets[3].close();
      });
      sockets.pop();

      const dbg = await openWs('/ws/debug');
      sockets.push(dbg);
      const dbgMsgs: Array<{ type: string; message?: string }> = [];
      dbg.on('message', (d) => dbgMsgs.push(JSON.parse(d.toString())));

      dbg.send(JSON.stringify({ type: 'set_breakpoints', breakpoints: ['not-an-int'] }));
      // Trigger per-socket rate limit (> 60 msgs / 10s)
      for (let i = 0; i < 62; i++) {
        dbg.send(JSON.stringify({ type: 'stdin', data: 'a' }));
      }
      await new Promise((r) => setTimeout(r, 100));
      expect(dbgMsgs.some((m) => m.type === 'error' && /breakpoints/i.test(m.message ?? ''))).toBe(true);
      expect(dbgMsgs.some((m) => m.type === 'error' && /rate limit/i.test(m.message ?? ''))).toBe(true);
    } finally {
      for (const s of sockets) {
        if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) {
          s.terminate();
        }
      }
    }
  });
});
