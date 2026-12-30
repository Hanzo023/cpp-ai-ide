import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFirebaseTokenVerifier } from '../../server/announcements/announcementService';
import { createHttpServer } from '../../server/index';
import { buildNewDeviceAlertEmail } from '../../server/security/emailTransport';
import {
  createSecurityActionToken,
  maskClientIp,
  verifySecurityActionToken,
} from '../../server/security/securityAlertService';

const TEST_ACTION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_PROJECT_ID = 'security-alerts-test-project';
const TEST_KID = 'sec-test-key-1';

// Minimal ephemeral self-signed X.509 certificate for offline RS256 token verification tests.
function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let remaining = len;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}

function derSeq(...items: Buffer[]): Buffer {
  return derWrap(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derWrap(0x31, Buffer.concat(items));
}

function derOid(bytes: number[]): Buffer {
  return derWrap(0x06, Buffer.from(bytes));
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derInt(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = value;
  do {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  } while (remaining > 0);
  if (bytes[0] & 0x80) bytes.unshift(0x00);
  return derWrap(0x02, Buffer.from(bytes));
}

function derBitString(buf: Buffer): Buffer {
  return derWrap(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derUtcTime(iso: string): Buffer {
  return derWrap(0x17, Buffer.from(iso, 'ascii'));
}

function createSelfSignedRsaCert(commonName = 'security-test-signer') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const spkiDer = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' });
  const sha256WithRsaAlg = derSeq(
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    derNull()
  );
  const name = derSeq(
    derSet(
      derSeq(
        derOid([0x55, 0x04, 0x03]),
        derWrap(0x0c, Buffer.from(commonName, 'utf8'))
      )
    )
  );
  const validity = derSeq(derUtcTime('250101000000Z'), derUtcTime('350101000000Z'));
  const tbsCert = derSeq(
    derWrap(0xa0, derInt(2)),
    derInt(1),
    sha256WithRsaAlg,
    name,
    validity,
    name,
    spkiDer
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbsCert);
  signer.end();
  const signature = signer.sign(privateKey);
  const certDer = derSeq(tbsCert, sha256WithRsaAlg, derBitString(signature));
  const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return {
    privateKey,
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`,
  };
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signSyntheticFirebaseJwt(
  privateKeyPem: string,
  payloadOverrides: Record<string, unknown> = {},
  nowSec = Math.floor(Date.now() / 1000)
): string {
  const header = { alg: 'RS256', typ: 'JWT', kid: TEST_KID };
  const payload = {
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    aud: TEST_PROJECT_ID,
    auth_time: nowSec - 60,
    iat: nowSec - 60,
    exp: nowSec + 3600,
    sub: 'uid-security-user-1',
    email: 'user@example.test',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    ...payloadOverrides,
  };
  const signingInput = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput, 'utf8');
  signer.end();
  return `${signingInput}.${toBase64Url(signer.sign(privateKeyPem))}`;
}

const rsaKey = createSelfSignedRsaCert();

describe('securityAlertService tokens & IP masking', () => {
  it('round-trips valid revoke and approve tokens and rejects tampered, wrong-secret, and expired tokens', () => {
    const issuedAt = 1_760_000_000_000;
    const ttlMs = 60_000;

    const revokeToken = createSecurityActionToken(
      {
        uid: 'uid-1',
        deviceId: 'dev-android',
        sessionId: 'sess-1',
        alertId: 'alert-1',
        deviceLabel: 'Pixel 9',
        platform: 'Android',
        action: 'revoke',
      },
      TEST_ACTION_SECRET,
      issuedAt,
      ttlMs
    );

    const verifiedRevoke = verifySecurityActionToken(
      revokeToken,
      TEST_ACTION_SECRET,
      issuedAt + 10_000
    );
    expect(verifiedRevoke.ok).toBe(true);
    if (verifiedRevoke.ok) {
      expect(verifiedRevoke.payload).toMatchObject({
        v: 1,
        uid: 'uid-1',
        deviceId: 'dev-android',
        sessionId: 'sess-1',
        alertId: 'alert-1',
        deviceLabel: 'Pixel 9',
        platform: 'Android',
        action: 'revoke',
        iat: issuedAt,
        exp: issuedAt + ttlMs,
      });
      expect(verifiedRevoke.payload.nonce.length).toBeGreaterThanOrEqual(16);
    }

    const approveToken = createSecurityActionToken(
      {
        uid: 'uid-1',
        deviceId: 'dev-win',
        sessionId: 'sess-2',
        alertId: 'alert-2',
        deviceLabel: 'Windows PC',
        platform: 'Windows',
        action: 'approve',
      },
      TEST_ACTION_SECRET,
      issuedAt,
      ttlMs
    );

    const verifiedApprove = verifySecurityActionToken(
      approveToken,
      TEST_ACTION_SECRET,
      issuedAt + 10_000
    );
    expect(verifiedApprove.ok).toBe(true);
    if (verifiedApprove.ok) {
      expect(verifiedApprove.payload.action).toBe('approve');
      expect(verifiedApprove.payload.deviceLabel).toBe('Windows PC');
    }

    // Tampered signature rejected
    const parts = revokeToken.split('.');
    const lastHex = parts[2].slice(-1);
    const flippedHex = lastHex === 'a' ? 'b' : 'a';
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}${flippedHex}`;
    expect(verifySecurityActionToken(tampered, TEST_ACTION_SECRET, issuedAt + 10_000)).toEqual({
      ok: false,
      reason: 'invalid_signature',
    });

    // Wrong secret rejected
    expect(
      verifySecurityActionToken(revokeToken, 'wrong-secret-value-0000', issuedAt + 10_000)
    ).toEqual({
      ok: false,
      reason: 'invalid_signature',
    });

    // Expired token rejected
    expect(verifySecurityActionToken(revokeToken, TEST_ACTION_SECRET, issuedAt + ttlMs)).toEqual({
      ok: false,
      reason: 'expired',
    });

    // Malformed tokens rejected
    expect(verifySecurityActionToken('not-a-valid-token', TEST_ACTION_SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(verifySecurityActionToken(undefined, TEST_ACTION_SECRET, issuedAt)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('masks IPv4, IPv4-mapped IPv6, and IPv6 addresses', () => {
    expect(maskClientIp('203.0.113.42')).toBe('203.0.113.x');
    expect(maskClientIp('::ffff:1.2.3.4')).toBe('1.2.3.x');
    expect(maskClientIp('2001:db8:85a3::8a2e:370:7334')).toBe('2001:db8::x');
    expect(maskClientIp('')).toBeUndefined();
    expect(maskClientIp(undefined)).toBeUndefined();
  });
});

describe('emailTransport buildNewDeviceAlertEmail', () => {
  it('includes escaped device label and action URLs while preventing XSS injection', () => {
    const xssDeviceLabel = '<script>alert("xss")</script> & "Pixel"';
    const revokeUrl = 'https://app.example.test/api/security/action?token=rev123&mode=1';
    const approveUrl = 'https://app.example.test/api/security/action?token=app456&mode=2';
    const accountUrl = 'https://app.example.test/?openSettings=account';

    const email = buildNewDeviceAlertEmail({
      toEmail: 'user@example.test',
      deviceLabel: xssDeviceLabel,
      platform: 'Android',
      userAgentSummary: 'Chrome · Android',
      ipMasked: '1.2.3.x',
      signedInAtMs: Date.UTC(2026, 11, 29, 10, 0, 0),
      revokeUrl,
      approveUrl,
      accountUrl,
    });

    expect(email.subject).toContain('Android');
    expect(email.text).toContain(revokeUrl);
    expect(email.text).toContain(approveUrl);
    expect(email.text).toContain(accountUrl);

    // HTML escapes dangerous markup completely — no raw <script> tag anywhere.
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('alert("xss")');
    expect(email.html).toContain(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &quot;Pixel&quot;'
    );
    expect(email.html).toContain(
      'https://app.example.test/api/security/action?token=rev123&amp;mode=1'
    );
    expect(email.html).toContain(
      'https://app.example.test/api/security/action?token=app456&amp;mode=2'
    );
    expect(email.html).toContain(accountUrl);
  });
});

describe('createFirebaseTokenVerifier provider options', () => {
  it('accepts non-Google providers when requireGoogleProvider is false, while rejecting them by default', async () => {
    const nowMs = 1_760_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ [TEST_KID]: rsaKey.certPem }), {
        status: 200,
        headers: { 'cache-control': 'public, max-age=3600' },
      })
    );

    const verifier = createFirebaseTokenVerifier({
      fetchImpl: fetchSpy,
      now: () => nowMs,
    });

    const passwordToken = signSyntheticFirebaseJwt(
      rsaKey.privateKey,
      { firebase: { sign_in_provider: 'password' } },
      nowSec
    );

    // Default (requireGoogleProvider: true) rejects non-Google sign-in providers.
    const defaultResult = await verifier.verify(passwordToken, TEST_PROJECT_ID);
    expect(defaultResult).toEqual({ ok: false, reason: 'invalid_provider' });

    const explicitStrictResult = await verifier.verify(passwordToken, TEST_PROJECT_ID, {
      requireGoogleProvider: true,
    });
    expect(explicitStrictResult).toEqual({ ok: false, reason: 'invalid_provider' });

    // Relaxed option ({ requireGoogleProvider: false }) accepts email/password provider tokens.
    const relaxedResult = await verifier.verify(passwordToken, TEST_PROJECT_ID, {
      requireGoogleProvider: false,
    });
    expect(relaxedResult).toEqual({
      ok: true,
      uid: 'uid-security-user-1',
      email: 'user@example.test',
    });
  });
});

describe('security endpoints HTTP integration', () => {
  let httpServer: ReturnType<typeof createHttpServer>;
  let baseUrl = '';
  const savedEnv: Record<string, string | undefined> = {};
  const ENV_KEYS = [
    'SMTP_USER',
    'SMTP_PASS',
    'GMAIL_SMTP_USER',
    'GMAIL_SMTP_APP_PASSWORD',
    'RESEND_API_KEY',
  ] as const;

  beforeAll(async () => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }

    httpServer = createHttpServer({
      port: 0,
      host: '127.0.0.1',
      publicCloudMode: false,
      firebaseProjectId: TEST_PROJECT_ID,
      securityActionSecret: TEST_ACTION_SECRET,
      publicAppUrl: 'http://127.0.0.1:5173',
    });
    await new Promise<void>((resolve) =>
      httpServer.server.listen(0, '127.0.0.1', () => resolve())
    );
    const addr = httpServer.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Test server failed to bind');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await httpServer.close();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  it('GET /api/security/status returns emailConfigured and firebaseProjectConfigured while omitting emailProvider when unauthenticated', async () => {
    const res = await fetch(`${baseUrl}/api/security/status`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      emailConfigured: boolean;
      emailProvider?: string;
      firebaseProjectConfigured: boolean;
    };
    expect(body).toEqual({
      emailConfigured: false,
      firebaseProjectConfigured: true,
    });
    expect(body.emailProvider).toBeUndefined();
  });

  it('GET /api/security/action is prefetch-safe (does not consume nonce) and POST /api/security/action enforces single-use nonce', async () => {
    const token = createSecurityActionToken(
      {
        uid: 'uid-http-1',
        deviceId: 'dev-phone-1',
        sessionId: 'sess-phone-1',
        alertId: 'alert-phone-1',
        deviceLabel: 'Pixel 9 Pro',
        platform: 'Android',
        action: 'revoke',
      },
      TEST_ACTION_SECRET
    );

    // First GET (e.g., email client link scanner prefetch) returns HTML confirmation form.
    const firstGet = await fetch(
      `${baseUrl}/api/security/action?token=${encodeURIComponent(token)}`
    );
    expect(firstGet.status).toBe(200);
    expect(firstGet.headers.get('content-type')).toContain('text/html');
    const firstHtml = await firstGet.text();
    expect(firstHtml).toContain('<form method="POST" action="/api/security/action"');
    expect(firstHtml).toContain('Log out Pixel 9 Pro?');
    expect(firstHtml).not.toContain('Action Already Completed');

    // Second GET proves the nonce was NOT consumed by prefetching.
    const secondGet = await fetch(
      `${baseUrl}/api/security/action?token=${encodeURIComponent(token)}`
    );
    expect(secondGet.status).toBe(200);
    const secondHtml = await secondGet.text();
    expect(secondHtml).toContain('<form method="POST" action="/api/security/action"');
    expect(secondHtml).not.toContain('Action Already Completed');

    // First POST consumes the nonce and executes the revocation.
    const firstPost = await fetch(`${baseUrl}/api/security/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ token }),
    });
    expect(firstPost.status).toBe(200);
    expect(await firstPost.json()).toEqual({
      ok: true,
      action: 'revoke',
      deviceId: 'dev-phone-1',
    });

    // Subsequent POST with the same token reports already completed (single-use nonce).
    const replayPostJson = await fetch(`${baseUrl}/api/security/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ token }),
    });
    expect(replayPostJson.status).toBe(200);
    expect(await replayPostJson.json()).toEqual({
      ok: true,
      alreadyCompleted: true,
      action: 'revoke',
    });

    // Subsequent form POST also reports Already Completed in HTML.
    const replayPostHtml = await fetch(`${baseUrl}/api/security/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ token }).toString(),
    });
    expect(replayPostHtml.status).toBe(200);
    expect(await replayPostHtml.text()).toContain('Already Completed');

    // Subsequent GET now reports Action Already Completed instead of confirmation form.
    const postConsumeGet = await fetch(
      `${baseUrl}/api/security/action?token=${encodeURIComponent(token)}`
    );
    expect(postConsumeGet.status).toBe(200);
    const postConsumeHtml = await postConsumeGet.text();
    expect(postConsumeHtml).toContain('Action Already Completed');
    expect(postConsumeHtml).not.toContain('<form method="POST"');
  });
});
