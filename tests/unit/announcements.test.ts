import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANNOUNCEMENT_DEFAULT_TTL_MINUTES,
  ANNOUNCEMENT_MAX_LENGTH,
  ANNOUNCEMENT_MAX_TTL_MINUTES,
  ANNOUNCEMENT_SEVERITIES,
  isAnnouncementExpired,
  isValidAnnouncementPayload,
  sanitizeAnnouncementMessage,
  validateAnnouncementDraft,
} from '@shared/announcements';
import {
  createAnnouncementHub,
  createFirebaseTokenVerifier,
  isConfiguredOwner,
  type SseClientResponse,
} from '../../server/announcements/announcementService';

const TEST_PROJECT_ID = 'demo-project-test';
const TEST_KID = 'test-key-1';
const TEST_OTHER_KID = 'test-key-2';
const TEST_EMAIL = 'owner@example.test';
const TEST_UID = 'synthetic-uid-1001';

// Generate an ephemeral 2048-bit RSA keypair and self-signed x509 certificate for RS256 tests.
function createSelfSignedRsaCert(commonName = 'test-signer') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  // Node 24 does not bundle X509Certificate builder in crypto; build a minimal DER X.509 v3 cert
  // so crypto.createVerify('RSA-SHA256').verify(certPem, sig) exercises real x509 cert parsing.
  const certPem = buildMinimalSelfSignedCertPem(publicKey, privateKey, commonName);
  return { privateKey, certPem };
}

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

function buildMinimalSelfSignedCertPem(
  spkiPem: string,
  privateKeyPem: string,
  commonName: string
): string {
  const spkiDer = crypto.createPublicKey(spkiPem).export({ type: 'spki', format: 'der' });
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
    derWrap(0xa0, derInt(2)), // v3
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
  const signature = signer.sign(privateKeyPem);
  const certDer = derSeq(tbsCert, sha256WithRsaAlg, derBitString(signature));
  const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signSyntheticJwt(
  privateKeyPem: string,
  payloadOverrides: Record<string, unknown> = {},
  headerOverrides: Record<string, unknown> = {},
  nowSec = Math.floor(Date.now() / 1000)
): string {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: TEST_KID,
    ...headerOverrides,
  };
  const payload = {
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    aud: TEST_PROJECT_ID,
    auth_time: nowSec - 60,
    iat: nowSec - 60,
    exp: nowSec + 3600,
    sub: TEST_UID,
    email: TEST_EMAIL,
    email_verified: true,
    firebase: {
      sign_in_provider: 'google.com',
    },
    ...payloadOverrides,
  };
  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  if (header.alg === 'none') {
    return `${signingInput}.`;
  }

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput, 'utf8');
  signer.end();
  const signature = signer.sign(privateKeyPem);
  return `${signingInput}.${toBase64Url(signature)}`;
}

function createMockSseResponse(): {
  res: SseClientResponse;
  chunks: string[];
  emitDisconnect: (event?: 'close' | 'error') => void;
  ended: () => boolean;
} {
  const emitter = new EventEmitter();
  const chunks: string[] = [];
  let isEnded = false;
  const res: SseClientResponse = {
    write: (chunk: string) => {
      chunks.push(chunk);
      return true;
    },
    end: () => {
      isEnded = true;
    },
    on: (event: string, listener: () => void) => {
      emitter.on(event, listener);
    },
    off: (event: string, listener: () => void) => {
      emitter.off(event, listener);
    },
    get writableEnded() {
      return isEnded;
    },
    destroyed: false,
  };
  return {
    res,
    chunks,
    emitDisconnect: (event = 'close') => emitter.emit(event),
    ended: () => isEnded,
  };
}

const primaryKey = createSelfSignedRsaCert('primary');
const secondaryKey = createSelfSignedRsaCert('secondary');

afterEach(() => {
  vi.useRealTimers();
});

describe('shared/announcements validation', () => {
  it('sanitizes control characters and normalizes CRLF line endings', () => {
    const raw = '  \x00Hello\r\nWorld\x07\x1b[31m!\x7f\rEnd  ';
    expect(sanitizeAnnouncementMessage(raw)).toBe('Hello\nWorld[31m!\nEnd');
  });

  it('validates announcement drafts strictly', () => {
    expect(ANNOUNCEMENT_SEVERITIES).toEqual(['info', 'update', 'maintenance', 'urgent']);

    const valid = validateAnnouncementDraft({
      message: '  Scheduled maintenance at 02:00 UTC\r\nExpect brief restart.\x00  ',
      severity: 'maintenance',
      dismissible: false,
      ttlMinutes: 120,
    });
    expect(valid).toEqual({
      ok: true,
      draft: {
        message: 'Scheduled maintenance at 02:00 UTC\nExpect brief restart.',
        severity: 'maintenance',
        dismissible: false,
        ttlMinutes: 120,
      },
    });

    const defaults = validateAnnouncementDraft({
      message: 'Quick update',
      severity: 'update',
    });
    expect(defaults).toEqual({
      ok: true,
      draft: {
        message: 'Quick update',
        severity: 'update',
        dismissible: true,
        ttlMinutes: ANNOUNCEMENT_DEFAULT_TTL_MINUTES,
      },
    });

    const persistent = validateAnnouncementDraft({
      message: 'Persistent notice',
      severity: 'info',
      dismissible: true,
      ttlMinutes: null,
    });
    expect(persistent.ok).toBe(true);
    if (persistent.ok) {
      expect(persistent.draft.ttlMinutes).toBeNull();
    }

    expect(validateAnnouncementDraft(null).ok).toBe(false);
    expect(validateAnnouncementDraft({ message: '   \x00\x07  ', severity: 'info' }).ok).toBe(false);
    expect(
      validateAnnouncementDraft({
        message: 'x'.repeat(ANNOUNCEMENT_MAX_LENGTH + 1),
        severity: 'info',
      }).ok
    ).toBe(false);
    expect(validateAnnouncementDraft({ message: 'Hello', severity: 'critical' }).ok).toBe(false);
    expect(
      validateAnnouncementDraft({ message: 'Hello', severity: 'info', ttlMinutes: 0 }).ok
    ).toBe(false);
    expect(
      validateAnnouncementDraft({
        message: 'Hello',
        severity: 'info',
        ttlMinutes: ANNOUNCEMENT_MAX_TTL_MINUTES + 1,
      }).ok
    ).toBe(false);
    expect(
      validateAnnouncementDraft({ message: 'Hello', severity: 'info', ttlMinutes: 12.5 }).ok
    ).toBe(false);
  });

  it('validates payloads and detects expiration accurately', () => {
    const base = {
      id: 'abc-123',
      message: 'Server updated.',
      severity: 'update' as const,
      dismissible: true,
      createdAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
    };

    expect(isValidAnnouncementPayload(base)).toBe(true);
    expect(isValidAnnouncementPayload({ ...base, expiresAt: null })).toBe(true);
    expect(isValidAnnouncementPayload({ ...base, id: '' })).toBe(false);
    expect(isValidAnnouncementPayload({ ...base, severity: 'warn' })).toBe(false);
    expect(isValidAnnouncementPayload({ ...base, expiresAt: base.createdAt - 1 })).toBe(false);

    expect(isAnnouncementExpired(base, base.createdAt + 10_000)).toBe(false);
    expect(isAnnouncementExpired(base, base.expiresAt)).toBe(true);
    expect(isAnnouncementExpired({ ...base, expiresAt: null }, base.createdAt + 999_999_999)).toBe(
      false
    );
  });
});

describe('Firebase RS256 Google ID token verifier', () => {
  it('accepts a valid Google RS256 ID token and caches Google x509 certs', async () => {
    const nowMs = 1_760_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ [TEST_KID]: primaryKey.certPem }), {
        status: 200,
        headers: { 'cache-control': 'public, max-age=3600' },
      })
    );

    const verifier = createFirebaseTokenVerifier({
      fetchImpl: fetchSpy,
      now: () => nowMs,
    });

    const token = signSyntheticJwt(primaryKey.privateKey, {}, {}, nowSec);
    const first = await verifier.verify(token, TEST_PROJECT_ID);
    const second = await verifier.verify(token, TEST_PROJECT_ID);

    expect(first).toEqual({ ok: true, uid: TEST_UID, email: TEST_EMAIL });
    expect(second).toEqual({ ok: true, uid: TEST_UID, email: TEST_EMAIL });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects expired, premature, wrong aud/iss, tampered, alg=none, unknown kid, unverified email, and non-Google providers', async () => {
    let nowMs = 1_760_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ [TEST_KID]: primaryKey.certPem }), {
        status: 200,
        headers: { 'cache-control': 'public, max-age=3600' },
      })
    );

    const verifier = createFirebaseTokenVerifier({
      fetchImpl: fetchSpy,
      now: () => nowMs,
    });

    // Expired token
    const expired = signSyntheticJwt(primaryKey.privateKey, { exp: nowSec - 1 }, {}, nowSec);
    expect((await verifier.verify(expired, TEST_PROJECT_ID)).ok).toBe(false);

    // Future iat beyond 30s skew
    const futureIat = signSyntheticJwt(primaryKey.privateKey, { iat: nowSec + 120 }, {}, nowSec);
    expect((await verifier.verify(futureIat, TEST_PROJECT_ID)).ok).toBe(false);

    // Wrong aud
    const wrongAud = signSyntheticJwt(primaryKey.privateKey, { aud: 'other-project' }, {}, nowSec);
    expect((await verifier.verify(wrongAud, TEST_PROJECT_ID)).ok).toBe(false);

    // Wrong iss
    const wrongIss = signSyntheticJwt(
      primaryKey.privateKey,
      { iss: 'https://evil.example/project' },
      {},
      nowSec
    );
    expect((await verifier.verify(wrongIss, TEST_PROJECT_ID)).ok).toBe(false);

    // Tampered signature (flip leading char so it never lands in unused trailing base64 padding bits)
    const valid = signSyntheticJwt(primaryKey.privateKey, {}, {}, nowSec);
    const parts = valid.split('.');
    const tamperedSig = (parts[2].startsWith('A') ? 'B' : 'A') + parts[2].slice(1);
    expect((await verifier.verify(`${parts[0]}.${parts[1]}.${tamperedSig}`, TEST_PROJECT_ID)).ok).toBe(
      false
    );

    // Signed by wrong private key
    const wrongKey = signSyntheticJwt(secondaryKey.privateKey, {}, {}, nowSec);
    expect((await verifier.verify(wrongKey, TEST_PROJECT_ID)).ok).toBe(false);

    // alg: 'none'
    const algNone = signSyntheticJwt(primaryKey.privateKey, {}, { alg: 'none' }, nowSec);
    expect((await verifier.verify(algNone, TEST_PROJECT_ID)).ok).toBe(false);

    // Unknown kid (triggers max 1 forced refresh within 30s cooldown)
    const unknownKid = signSyntheticJwt(
      primaryKey.privateKey,
      {},
      { kid: TEST_OTHER_KID },
      nowSec
    );
    expect((await verifier.verify(unknownKid, TEST_PROJECT_ID)).ok).toBe(false);
    expect((await verifier.verify(unknownKid, TEST_PROJECT_ID)).ok).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // email_verified: false
    const unverifiedEmail = signSyntheticJwt(
      primaryKey.privateKey,
      { email_verified: false },
      {},
      nowSec
    );
    expect((await verifier.verify(unverifiedEmail, TEST_PROJECT_ID)).ok).toBe(false);

    // Email/password provider spoofing blocked
    const passwordProvider = signSyntheticJwt(
      primaryKey.privateKey,
      { firebase: { sign_in_provider: 'password' } },
      {},
      nowSec
    );
    expect((await verifier.verify(passwordProvider, TEST_PROJECT_ID)).ok).toBe(false);

    // Oversized token rejected before parsing
    expect((await verifier.verify('a'.repeat(8193), TEST_PROJECT_ID)).ok).toBe(false);

    // Ensure failure reasons never echo email or UID
    const res = await verifier.verify(passwordProvider, TEST_PROJECT_ID);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).not.toContain(TEST_EMAIL);
      expect(res.reason).not.toContain(TEST_UID);
    }

    // Advance time past cooldown so another unknown kid can refresh
    nowMs += 31_000;
    expect((await verifier.verify(unknownKid, TEST_PROJECT_ID)).ok).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});

describe('isConfiguredOwner', () => {
  it('fails closed when neither email nor UID is configured', () => {
    expect(
      isConfiguredOwner(
        { uid: TEST_UID, email: TEST_EMAIL },
        { ownerGoogleEmail: '', ownerFirebaseUid: '' }
      )
    ).toBe(false);
  });

  it('matches UID only, email only (case-insensitive), and requires both when both are configured', () => {
    expect(
      isConfiguredOwner(
        { uid: TEST_UID, email: 'other@example.test' },
        { ownerGoogleEmail: '', ownerFirebaseUid: TEST_UID }
      )
    ).toBe(true);

    expect(
      isConfiguredOwner(
        { uid: 'other-uid', email: 'OWNER@EXAMPLE.TEST' },
        { ownerGoogleEmail: TEST_EMAIL, ownerFirebaseUid: '' }
      )
    ).toBe(true);

    expect(
      isConfiguredOwner(
        { uid: TEST_UID, email: TEST_EMAIL },
        { ownerGoogleEmail: TEST_EMAIL, ownerFirebaseUid: TEST_UID }
      )
    ).toBe(true);

    expect(
      isConfiguredOwner(
        { uid: TEST_UID, email: 'wrong@example.test' },
        { ownerGoogleEmail: TEST_EMAIL, ownerFirebaseUid: TEST_UID }
      )
    ).toBe(false);

    expect(
      isConfiguredOwner(
        { uid: 'wrong-uid', email: TEST_EMAIL },
        { ownerGoogleEmail: TEST_EMAIL, ownerFirebaseUid: TEST_UID }
      )
    ).toBe(false);
  });
});

describe('announcement hub', () => {
  it('stacks up to 3 active announcements, rejects the 4th, removes by id, expires individually, and broadcasts arrays', () => {
    vi.useFakeTimers();
    const startMs = 1_760_000_000_000;
    vi.setSystemTime(startMs);

    const hub = createAnnouncementHub();
    const client = createMockSseResponse();
    expect(hub.addClient('127.0.0.1', client.res)).toBe(true);
    expect(client.chunks[0]).toBe('event: announcement\ndata: []\n\n');

    const first = hub.publish(
      {
        message: 'First hotfix notice.',
        severity: 'update',
        dismissible: true,
        ttlMinutes: 1,
      },
      startMs
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    expect(Object.keys(first.announcement).sort()).toEqual([
      'createdAt',
      'dismissible',
      'expiresAt',
      'id',
      'message',
      'severity',
    ]);
    expect(first.announcement).not.toHaveProperty('email');
    expect(first.announcement).not.toHaveProperty('uid');
    expect(first.announcement).not.toHaveProperty('author');
    expect(first.announcement).not.toHaveProperty('photoURL');
    expect(isValidAnnouncementPayload(first.announcement)).toBe(true);
    expect(client.chunks[1]).toContain('event: maintenance\n');
    expect(client.chunks[2]).toBe(
      `event: announcement\ndata: ${JSON.stringify([first.announcement])}\n\n`
    );

    const second = hub.publish(
      {
        message: 'Second notice.',
        severity: 'info',
        dismissible: true,
        ttlMinutes: null,
      },
      startMs
    );
    const third = hub.publish(
      {
        message: 'Third urgent notice.',
        severity: 'urgent',
        dismissible: false,
        ttlMinutes: null,
      },
      startMs
    );
    expect(second.ok && third.ok).toBe(true);
    if (!second.ok || !third.ok) return;
    expect(hub.getActive()).toHaveLength(3);

    // 4th active announcement is rejected cleanly
    const fourth = hub.publish(
      {
        message: 'Should be rejected.',
        severity: 'info',
        dismissible: true,
        ttlMinutes: null,
      },
      startMs
    );
    expect(fourth.ok).toBe(false);
    if (!fourth.ok) {
      expect(fourth.error).toContain('3');
    }
    expect(hub.getActive()).toHaveLength(3);

    // Only the 1st announcement expires after 60s; 2nd and 3rd stay live
    vi.advanceTimersByTime(60_000);
    expect(hub.getActive().map((a) => a.id)).toEqual([
      second.announcement.id,
      third.announcement.id,
    ]);
    expect(client.chunks[client.chunks.length - 1]).toBe(
      `event: announcement\ndata: ${JSON.stringify([second.announcement, third.announcement])}\n\n`
    );

    // Per-ID remove removes only the targeted item
    expect(hub.remove('missing-id')).toBe(false);
    expect(hub.remove(second.announcement.id)).toBe(true);
    expect(hub.getActive().map((a) => a.id)).toEqual([third.announcement.id]);

    // Clear all broadcasts []
    hub.clear();
    expect(hub.getActive()).toEqual([]);
    expect(client.chunks[client.chunks.length - 1]).toBe('event: announcement\ndata: []\n\n');

    hub.dispose();
    expect(client.ended()).toBe(true);
    expect(hub.getClientCount()).toBe(0);
  });

  it('enforces per-IP and global SSE connection caps and cleans up on disconnect', () => {
    const hub = createAnnouncementHub({ maxClientsPerIp: 2, maxClientsGlobal: 3 });
    const c1 = createMockSseResponse();
    const c2 = createMockSseResponse();
    const c3 = createMockSseResponse();
    const c4 = createMockSseResponse();
    const c5 = createMockSseResponse();

    expect(hub.addClient('10.0.0.1', c1.res)).toBe(true);
    expect(hub.addClient('10.0.0.1', c2.res)).toBe(true);
    // Exceeds per-IP cap (2)
    expect(hub.addClient('10.0.0.1', c3.res)).toBe(false);
    // Allowed from a different IP (global count becomes 3)
    expect(hub.addClient('10.0.0.2', c4.res)).toBe(true);
    // Exceeds global cap (3)
    expect(hub.addClient('10.0.0.3', c5.res)).toBe(false);

    // Disconnect frees slot
    c1.emitDisconnect('close');
    expect(hub.getClientCountForIp('10.0.0.1')).toBe(1);
    expect(hub.addClient('10.0.0.1', c3.res)).toBe(true);

    hub.dispose();
  });
});
