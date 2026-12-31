import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  isValidMaintenanceState,
  MAINTENANCE_MAX_MESSAGE_LENGTH,
  validateMaintenanceUpdate,
} from '../../shared/maintenance';
import { createAnnouncementHub } from '../../server/announcements/announcementService';
import { createApp } from '../../server/index';
import {
  createR2StorageService,
  R2_FREE_TIER_CAPACITY_BYTES,
  R2_FREE_TIER_SAFE_CAP_BYTES,
  type R2StorageConfig,
} from '../../server/storage/r2StorageService';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Persistent Site Maintenance Mode', () => {
  it('validates maintenance payloads and defaults blank messages', () => {
    const ok = validateMaintenanceUpdate({ enabled: true, message: '   ' });
    expect(ok).toEqual({
      ok: true,
      draft: { enabled: true, message: DEFAULT_MAINTENANCE_MESSAGE },
    });

    const custom = validateMaintenanceUpdate({
      enabled: true,
      message: 'Fixing compiler runner\u0007 now.',
    });
    expect(custom).toEqual({
      ok: true,
      draft: { enabled: true, message: 'Fixing compiler runner now.' },
    });

    expect(validateMaintenanceUpdate({ enabled: 'yes' }).ok).toBe(false);
    expect(
      validateMaintenanceUpdate({
        enabled: true,
        message: 'a'.repeat(MAINTENANCE_MAX_MESSAGE_LENGTH + 1),
      }).ok
    ).toBe(false);

    expect(
      isValidMaintenanceState({
        enabled: true,
        message: DEFAULT_MAINTENANCE_MESSAGE,
        updatedAt: Date.now(),
      })
    ).toBe(true);
    expect(isValidMaintenanceState({ enabled: true, message: 'x', updatedAt: -1 })).toBe(false);
  });

  it('persists maintenance state across hub restarts and broadcasts SSE maintenance events', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp-maint-'));
    tempDirs.push(tmpDir);
    const maintFile = path.join(tmpDir, 'maintenance.json');

    const chunks: string[] = [];
    const hub1 = createAnnouncementHub({
      maintenanceFilePath: maintFile,
      now: () => 1_700_000_000_000,
    });
    hub1.addClient('127.0.0.1', {
      write: (chunk) => chunks.push(chunk),
      end: () => {},
      on: () => {},
      off: () => {},
    });

    const saved = hub1.setMaintenance({
      enabled: true,
      message: 'Upgrading v3.3.8 right now.',
    });
    expect(saved.persistedToDisk).toBe(true);
    expect(saved.state).toEqual({
      enabled: true,
      message: 'Upgrading v3.3.8 right now.',
      updatedAt: 1_700_000_000_000,
    });
    expect(chunks.some((c) => c.startsWith('event: maintenance\n') && c.includes('"enabled":true'))).toBe(
      true
    );
    hub1.dispose();

    // Simulate server restart reading the same persistence file
    const hub2 = createAnnouncementHub({ maintenanceFilePath: maintFile });
    expect(hub2.getMaintenance()).toEqual(saved.state);

    // Turning maintenance off clears lock persistently
    hub2.setMaintenance({ enabled: false });
    hub2.dispose();

    const hub3 = createAnnouncementHub({ maintenanceFilePath: maintFile });
    expect(hub3.getMaintenance().enabled).toBe(false);
    // Reconnecting SSE clients must receive maintenance=false so lock screens clear
    const reconnectChunks: string[] = [];
    hub3.addClient('127.0.0.1', {
      write: (chunk) => reconnectChunks.push(chunk),
      end: () => {},
      on: () => {},
      off: () => {},
    });
    expect(
      reconnectChunks.some(
        (c) => c.startsWith('event: maintenance\n') && c.includes('"enabled":false')
      )
    ).toBe(true);
    hub3.dispose();
  });

  it('persists maintenance state to Backblaze B2 system/maintenance.json', async () => {
    const store = new Map<string, Buffer>();
    const config: R2StorageConfig = {
      provider: 'backblaze-b2',
      endpointOrigin: 'https://s3.us-east-005.backblazeb2.com',
      region: 'us-east-005',
      useVirtualHostedStyle: true,
      accountId: '',
      accessKeyId: '005testkeyid',
      secretAccessKey: 'K005testsecretkey',
      bucketName: 'cpp-ai-studio-backups',
      userQuotaBytes: 512 * 1024 * 1024,
      totalCapacityBytes: R2_FREE_TIER_CAPACITY_BYTES,
      freeTierSafeCapBytes: R2_FREE_TIER_SAFE_CAP_BYTES,
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const key = url.pathname.replace(/^\/+/, '');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT') {
        store.set(key, Buffer.from(init?.body as Uint8Array));
        return new Response(null, { status: 200 });
      }
      if (method === 'GET') {
        const hit = store.get(key);
        if (!hit) return new Response('Not Found', { status: 404 });
        return new Response(new Uint8Array(hit), { status: 200 });
      }
      return new Response(null, { status: 405 });
    };

    const storage = createR2StorageService(config, { fetchImpl });
    const state = {
      enabled: true,
      message: DEFAULT_MAINTENANCE_MESSAGE,
      updatedAt: 1_700_000_123_000,
    };
    expect(await storage.writeSystemMaintenance(state)).toBe(true);
    expect(store.has('system/maintenance.json')).toBe(true);
    expect(await storage.readSystemMaintenance()).toEqual(state);
  });

  it('serves /api/maintenance/status and rejects unauthenticated PUT /api/maintenance', async () => {
    const app = createApp({ publicCloudMode: true });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const getRes = await fetch(`http://127.0.0.1:${port}/api/maintenance/status`);
      expect(getRes.status).toBe(200);
      const data = (await getRes.json()) as { maintenance: { enabled: boolean; message: string } };
      expect(data.maintenance.enabled).toBe(false);
      expect(data.maintenance.message).toBe(DEFAULT_MAINTENANCE_MESSAGE);

      const putRes = await fetch(`http://127.0.0.1:${port}/api/maintenance`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      expect(putRes.status).toBe(401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('blocks non-owner API routes with 503 when persisted maintenance is active while keeping health/status open', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp-maint-503-'));
    tempDirs.push(tmpDir);
    const maintFile = path.join(tmpDir, 'maintenance.json');
    fs.writeFileSync(
      maintFile,
      JSON.stringify({
        enabled: true,
        message: 'The site is under maintenance. Please wait patiently while we fix what is broken.',
        updatedAt: Date.now(),
      }),
      'utf8'
    );
    const prevEnv = process.env.MAINTENANCE_DATA_FILE;
    process.env.MAINTENANCE_DATA_FILE = maintFile;
    try {
      const app = createApp({ publicCloudMode: true });
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const port = (server.address() as AddressInfo).port;
        expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);
        expect((await fetch(`http://127.0.0.1:${port}/api/maintenance/status`)).status).toBe(200);
        expect((await fetch(`http://127.0.0.1:${port}/api/announcements/active`)).status).toBe(200);

        const blocked = await fetch(`http://127.0.0.1:${port}/api/storage/r2/status`);
        expect(blocked.status).toBe(503);
        const body = (await blocked.json()) as { code: string; error: string };
        expect(body.code).toBe('SITE_UNDER_MAINTENANCE');
        expect(body.error).toContain('under maintenance');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      if (prevEnv === undefined) delete process.env.MAINTENANCE_DATA_FILE;
      else process.env.MAINTENANCE_DATA_FILE = prevEnv;
    }
  });
});
