import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../../server/config';
import { createApp } from '../../server/index';
import {
  assertValidBackupId,
  assertValidUid,
  createR2StorageService,
  loadR2StorageConfig,
  parseListObjectsV2Xml,
  R2_FREE_TIER_CAPACITY_BYTES,
  R2_FREE_TIER_SAFE_CAP_BYTES,
  R2StorageError,
  sanitizeBackupFiles,
  signR2Request,
  type R2StorageConfig,
} from '../../server/storage/r2StorageService';

function makeTestConfig(overrides?: Partial<R2StorageConfig>): R2StorageConfig {
  return {
    accountId: '0123456789abcdef0123456789abcdef',
    accessKeyId: 'test_r2_access_key_123456',
    secretAccessKey: 'test_r2_secret_key_9876543210abcdef',
    bucketName: 'cpp-ai-studio-free',
    userQuotaBytes: 50 * 1024 * 1024,
    totalCapacityBytes: R2_FREE_TIER_CAPACITY_BYTES,
    freeTierSafeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
    ...overrides,
  };
}

function createMockR2Fetch(bucketName: string) {
  const store = new Map<string, { body: Buffer; contentType: string; lastModified: string }>();
  const ops: Array<{ method: string; path: string; isList: boolean }> = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const prefix = `/${bucketName}`;
    const rawKey = url.pathname.startsWith(`${prefix}/`)
      ? decodeURIComponent(url.pathname.slice(prefix.length + 1))
      : '';
    const isList = method === 'GET' && url.searchParams.get('list-type') === '2';
    ops.push({ method, path: rawKey, isList });

    if (isList) {
      const keyPrefix = url.searchParams.get('prefix') ?? '';
      const entries = Array.from(store.entries())
        .filter(([k]) => k.startsWith(keyPrefix))
        .map(
          ([k, v]) =>
            `<Contents><Key>${k}</Key><Size>${v.body.byteLength}</Size><LastModified>${v.lastModified}</LastModified></Contents>`
        )
        .join('');
      const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${entries}</ListBucketResult>`;
      return new Response(xml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }

    if (method === 'PUT') {
      const buf = init?.body ? Buffer.from(init.body as Uint8Array) : Buffer.alloc(0);
      store.set(rawKey, {
        body: buf,
        contentType: 'application/octet-stream',
        lastModified: new Date('2026-12-31T04:00:00Z').toISOString(),
      });
      return new Response(null, { status: 200 });
    }

    if (method === 'GET') {
      const item = store.get(rawKey);
      if (!item) return new Response('Not Found', { status: 404 });
      return new Response(new Uint8Array(item.body), { status: 200 });
    }

    if (method === 'DELETE') {
      store.delete(rawKey);
      return new Response(null, { status: 204 });
    }

    return new Response('Method Not Allowed', { status: 405 });
  };

  return { fetchImpl, store, ops };
}

describe('Cloudflare R2 Always-Free 10 GB Storage Service', () => {
  it('enforces Always-Free 9.5 GB cap when loading config and rejects invalid account/bucket names', () => {
    expect(loadR2StorageConfig({})).toBeNull();
    expect(
      loadR2StorageConfig({
        R2_ACCOUNT_ID: 'bad-id',
        R2_ACCESS_KEY_ID: 'k',
        R2_SECRET_ACCESS_KEY: 's',
        R2_BUCKET_NAME: 'valid-bucket',
      })
    ).toBeNull();

    const loaded = loadR2StorageConfig({
      R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
      R2_ACCESS_KEY_ID: 'ak_test_123456',
      R2_SECRET_ACCESS_KEY: 'sk_test_123456',
      R2_BUCKET_NAME: 'CPP-Studio-Free',
      R2_USER_QUOTA_MB: '999999', // must clamp to 9.5 GB Always-Free safety cap
    });
    expect(loaded).not.toBeNull();
    expect(loaded?.provider).toBe('cloudflare-r2');
    expect(loaded?.bucketName).toBe('cpp-studio-free');
    expect(loaded?.totalCapacityBytes).toBe(R2_FREE_TIER_CAPACITY_BYTES);
    expect(loaded?.freeTierSafeCapBytes).toBe(R2_FREE_TIER_SAFE_CAP_BYTES);
    expect(loaded?.userQuotaBytes).toBe(R2_FREE_TIER_SAFE_CAP_BYTES);
  });

  it('loads Backblaze B2 config, rejects non-B2 endpoints (SSRF guard), and signs virtual-hosted SigV4 requests with B2 region', () => {
    expect(
      loadR2StorageConfig({
        B2_ENDPOINT: 'https://evil.example.com',
        B2_ACCESS_KEY_ID: '004keyid123',
        B2_SECRET_ACCESS_KEY: 'K004secretkey123',
        B2_BUCKET_NAME: 'cpp-ai-studio-b2',
      })
    ).toBeNull();

    expect(
      loadR2StorageConfig({
        B2_ENDPOINT: 'http://s3.us-west-004.backblazeb2.com',
        B2_ACCESS_KEY_ID: '004keyid123',
        B2_SECRET_ACCESS_KEY: 'K004secretkey123',
        B2_BUCKET_NAME: 'cpp-ai-studio-b2',
      })
    ).toBeNull();

    const loaded = loadR2StorageConfig({
      B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
      B2_ACCESS_KEY_ID: '004keyid123',
      B2_SECRET_ACCESS_KEY: 'K004secretkey123',
      B2_BUCKET_NAME: 'CPP-AI-Studio-B2',
      B2_USER_QUOTA_MB: '256',
    });
    expect(loaded).not.toBeNull();
    expect(loaded?.provider).toBe('backblaze-b2');
    expect(loaded?.region).toBe('us-west-004');
    expect(loaded?.endpointOrigin).toBe('https://s3.us-west-004.backblazeb2.com');
    expect(loaded?.bucketName).toBe('cpp-ai-studio-b2');
    expect(loaded?.useVirtualHostedStyle).toBe(true);
    expect(loaded?.userQuotaBytes).toBe(256 * 1024 * 1024);

    const fixedDate = new Date('2026-12-31T04:15:00.000Z');
    const signedPut = signR2Request({
      config: loaded!,
      method: 'PUT',
      key: 'users/uid_1/backups/bk_test1234.json.gz',
      body: Buffer.from('hello b2'),
      contentType: 'application/gzip',
      date: fixedDate,
    });
    expect(signedPut.url).toBe(
      'https://cpp-ai-studio-b2.s3.us-west-004.backblazeb2.com/users/uid_1/backups/bk_test1234.json.gz'
    );
    expect(signedPut.headers.Authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=004keyid123/20261231/us-west-004/s3/aws4_request'
    );

    const signedList = signR2Request({
      config: loaded!,
      method: 'GET',
      key: '',
      query: { 'list-type': '2', prefix: 'users/uid_1/backups/' },
      date: fixedDate,
    });
    expect(signedList.url).toBe(
      'https://cpp-ai-studio-b2.s3.us-west-004.backblazeb2.com/?list-type=2&prefix=users%2Fuid_1%2Fbackups%2F'
    );
  });

  it('produces deterministic AWS4-HMAC-SHA256 SigV4 headers for Cloudflare R2 auto/s3 scope', () => {
    const config = makeTestConfig();
    const fixedDate = new Date('2026-12-31T04:15:00.000Z');
    const signed1 = signR2Request({
      config,
      method: 'PUT',
      key: 'users/uid_1/backups/bk_test1234.json.gz',
      body: Buffer.from('hello r2'),
      contentType: 'application/gzip',
      date: fixedDate,
    });
    const signed2 = signR2Request({
      config,
      method: 'PUT',
      key: 'users/uid_1/backups/bk_test1234.json.gz',
      body: Buffer.from('hello r2'),
      contentType: 'application/gzip',
      date: fixedDate,
    });

    expect(signed1.url).toBe(
      `https://${config.accountId}.r2.cloudflarestorage.com/cpp-ai-studio-free/users/uid_1/backups/bk_test1234.json.gz`
    );
    expect(signed1.headers.Authorization).toBe(signed2.headers.Authorization);
    expect(signed1.headers.Authorization).toContain(
      `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/20261231/auto/s3/aws4_request`
    );
    expect(signed1.headers['x-amz-date']).toBe('20261231T041500Z');
  });

  it('blocks path traversal, invalid IDs, and excludes sensitive secret files (.env, .pem, .key)', () => {
    expect(() => assertValidUid('../admin')).toThrow(R2StorageError);
    expect(() => assertValidBackupId('../escape')).toThrow(R2StorageError);
    expect(() =>
      sanitizeBackupFiles([{ id: '1', name: 'evil.cpp', path: '../etc/passwd', content: 'x', language: 'cpp' }])
    ).toThrow(/Unsafe or invalid file path/);

    const sanitized = sanitizeBackupFiles([
      { id: '1', name: 'main.cpp', path: 'src/main.cpp', content: 'int main(){}', language: 'cpp' },
      { id: '2', name: '.env', path: '.env', content: 'GEMINI_API_KEY=secret', language: 'text' },
      { id: '3', name: 'private.pem', path: 'certs/private.pem', content: 'KEY', language: 'text' },
      { id: '4', name: 'tls.key', path: 'tls.key', content: 'KEY', language: 'text' },
    ]);
    expect(sanitized.files).toHaveLength(1);
    expect(sanitized.files[0].path).toBe('src/main.cpp');
    expect(sanitized.skippedSensitiveCount).toBe(3);
  });

  it('supports gzipped create/list/restore/delete round-trip, uses Class B reads for listing, and isolates users', async () => {
    const config = makeTestConfig();
    const mock = createMockR2Fetch(config.bucketName);
    const service = createR2StorageService(config, {
      fetchImpl: mock.fetchImpl,
      now: () => new Date('2026-12-31T04:20:00.000Z'),
    });

    const created = await service.createUserBackup('user_alpha', {
      label: 'Pre-Friday Release Snapshot',
      files: [
        { id: 'f1', name: 'main.cpp', path: 'main.cpp', content: '#include <iostream>\nint main(){return 0;}\n', language: 'cpp' },
        { id: 'f2', name: '.env.local', path: '.env.local', content: 'SECRET=1', language: 'text' },
      ],
    });
    expect(created.backup.fileCount).toBe(1);
    expect(created.skippedSensitiveCount).toBe(1);
    expect(created.status.freeTierProtected).toBe(true);
    expect(created.status.backupCount).toBe(1);

    // Listing uses Class B GetObject on index.json (zero Class A ListObjectsV2 calls!)
    const opsBeforeList = mock.ops.length;
    const listed = await service.listUserBackups('user_alpha');
    const opsDuringList = mock.ops.slice(opsBeforeList);
    expect(listed.backups).toHaveLength(1);
    expect(listed.backups[0].label).toBe('Pre-Friday Release Snapshot');
    expect(opsDuringList.some((op) => op.isList)).toBe(false);

    // Cross-user isolation: user_beta cannot fetch user_alpha's backup
    await expect(service.getUserBackup('user_beta', created.backup.id)).rejects.toMatchObject({
      statusCode: 404,
      code: 'BACKUP_NOT_FOUND',
    });

    // Restore returns exact decompressed files
    const restored = await service.getUserBackup('user_alpha', created.backup.id);
    expect(restored.files).toHaveLength(1);
    expect(restored.files[0].content).toContain('#include <iostream>');

    // Delete frees storage cleanly
    const deleted = await service.deleteUserBackup('user_alpha', created.backup.id);
    expect(deleted.deleted).toBe(true);
    expect(deleted.status.backupCount).toBe(0);
    expect(deleted.status.usedBytes).toBe(0);
  });

  it('enforces the hard 9.5 GB Always-Free bucket safety cap before allowing uploads', async () => {
    const config = makeTestConfig({
      userQuotaBytes: 1024 * 1024,
      freeTierSafeCapBytes: 500, // Tiny simulated safe cap
    });
    const mock = createMockR2Fetch(config.bucketName);
    // Pre-seed bucket near cap
    mock.store.set('users/other/backups/existing.json.gz', {
      body: Buffer.alloc(490),
      contentType: 'application/gzip',
      lastModified: new Date().toISOString(),
    });
    const service = createR2StorageService(config, { fetchImpl: mock.fetchImpl });

    await expect(
      service.createUserBackup('user_alpha', {
        label: 'Over cap',
        files: [{ id: '1', name: 'main.cpp', path: 'main.cpp', content: 'int main(){return 0;}', language: 'cpp' }],
      })
    ).rejects.toMatchObject({
      statusCode: 413,
      code: 'FREE_TIER_CAP_REACHED',
    });
  });

  it('persists active non-expired system announcements in R2 across restarts', async () => {
    const config = makeTestConfig();
    const mock = createMockR2Fetch(config.bucketName);
    const nowMs = Date.parse('2026-12-31T04:20:00.000Z');
    const service = createR2StorageService(config, {
      fetchImpl: mock.fetchImpl,
      now: () => new Date(nowMs),
    });

    const ok = await service.writeSystemAnnouncements([
      {
        id: 'ann_active',
        message: 'Friday v3.3.8 security update deploying soon.',
        severity: 'info',
        dismissible: true,
        createdAt: nowMs - 10_000,
        expiresAt: nowMs + 3_600_000,
      },
      {
        id: 'ann_expired',
        message: 'Old expired notice',
        severity: 'info',
        dismissible: true,
        createdAt: nowMs - 20_000,
        expiresAt: nowMs - 1_000,
      },
    ]);
    expect(ok).toBe(true);

    const hydrated = await service.readSystemAnnouncements();
    expect(hydrated).toHaveLength(1);
    expect(hydrated?.[0].id).toBe('ann_active');
  });

  it('returns privacy-safe aggregate shared pool usage without exposing user keys or UIDs', async () => {
    const config = makeTestConfig();
    const mock = createMockR2Fetch(config.bucketName);
    mock.store.set('users/user_secret_uid_1/backups/bk_11111111.json.gz', {
      body: Buffer.alloc(4096, 0x61),
      contentType: 'application/gzip',
      lastModified: new Date().toISOString(),
    });
    mock.store.set('users/user_secret_uid_2/backups/bk_22222222.json.gz', {
      body: Buffer.alloc(2048, 0x62),
      contentType: 'application/gzip',
      lastModified: new Date().toISOString(),
    });

    const service = createR2StorageService(config, { fetchImpl: mock.fetchImpl });
    const pool = await service.getSharedPoolUsage(true);

    expect(pool.configured).toBe(true);
    expect(pool.usedBytes).toBe(6144);
    expect(pool.totalCapacityBytes).toBe(10 * 1024 * 1024 * 1024);
    expect(pool.remainingBytes).toBe(pool.totalCapacityBytes - 6144);
    const serialized = JSON.stringify(pool);
    expect(serialized).not.toContain('user_secret_uid_1');
    expect(serialized).not.toContain('user_secret_uid_2');
    expect(serialized).not.toContain('bk_11111111');
  });

  it('parses S3 ListObjectsV2 XML and redacts R2 credentials in redactSecrets', () => {
    const parsed = parseListObjectsV2Xml(
      `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>users/u1/backups/bk_12345678.json.gz</Key><Size>1234</Size><LastModified>2026-12-31T00:00:00Z</LastModified></Contents></ListBucketResult>`
    );
    expect(parsed.items).toEqual([
      { key: 'users/u1/backups/bk_12345678.json.gz', size: 1234, lastModified: '2026-12-31T00:00:00Z' },
    ]);

    const prevAccess = process.env.R2_ACCESS_KEY_ID;
    const prevSecret = process.env.R2_SECRET_ACCESS_KEY;
    const prevB2Access = process.env.B2_ACCESS_KEY_ID;
    const prevB2Secret = process.env.B2_SECRET_ACCESS_KEY;
    process.env.R2_ACCESS_KEY_ID = 'r2_live_access_key_999999';
    process.env.R2_SECRET_ACCESS_KEY = 'r2_live_secret_key_888888';
    process.env.B2_ACCESS_KEY_ID = 'b2_live_access_key_777777';
    process.env.B2_SECRET_ACCESS_KEY = 'b2_live_secret_key_666666';
    try {
      const scrubbed = redactSecrets(
        'err r2_live_access_key_999999 r2_live_secret_key_888888 b2_live_access_key_777777 b2_live_secret_key_666666'
      );
      expect(scrubbed).not.toContain('r2_live_access_key_999999');
      expect(scrubbed).not.toContain('r2_live_secret_key_888888');
      expect(scrubbed).not.toContain('b2_live_access_key_777777');
      expect(scrubbed).not.toContain('b2_live_secret_key_666666');
    } finally {
      if (prevAccess === undefined) delete process.env.R2_ACCESS_KEY_ID;
      else process.env.R2_ACCESS_KEY_ID = prevAccess;
      if (prevSecret === undefined) delete process.env.R2_SECRET_ACCESS_KEY;
      else process.env.R2_SECRET_ACCESS_KEY = prevSecret;
      if (prevB2Access === undefined) delete process.env.B2_ACCESS_KEY_ID;
      else process.env.B2_ACCESS_KEY_ID = prevB2Access;
      if (prevB2Secret === undefined) delete process.env.B2_SECRET_ACCESS_KEY;
      else process.env.B2_SECRET_ACCESS_KEY = prevB2Secret;
    }
  });

  it('rejects unauthenticated requests to /api/storage/r2/* endpoints with 401', async () => {
    const app = createApp({ publicCloudMode: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const resStatus = await fetch(`http://127.0.0.1:${port}/api/storage/r2/status`);
      const resBackups = await fetch(`http://127.0.0.1:${port}/api/storage/r2/backups`);
      expect(resStatus.status).toBe(401);
      expect(resBackups.status).toBe(401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
