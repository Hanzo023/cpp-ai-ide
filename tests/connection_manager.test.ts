import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { connectionManager } from '../src/services/connectionManager';

describe('ConnectionManager 3-Tier Backend Failover', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    connectionManager.setMode('auto');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('initializes with a valid state and default mode auto', () => {
    const state = connectionManager.getState();
    expect(state).toBeDefined();
    expect(['auto', 'force-local', 'force-cloud', 'force-fallback']).toContain(state.mode);
    expect(['local', 'cloud', 'fallback']).toContain(state.activeTier);
    expect(state.localPort).toBe(3005);
  });

  it('switches modes explicitly when setMode is called', () => {
    connectionManager.setMode('force-local');
    expect(connectionManager.getState().mode).toBe('force-local');
    expect(connectionManager.getState().activeTier).toBe('local');

    connectionManager.setMode('force-cloud');
    expect(connectionManager.getState().mode).toBe('force-cloud');
    expect(connectionManager.getState().activeTier).toBe('cloud');

    connectionManager.setMode('force-fallback');
    expect(connectionManager.getState().mode).toBe('force-fallback');
    expect(connectionManager.getState().activeTier).toBe('fallback');
  });

  it('notifies subscribers when mode or tier changes', () => {
    const listener = vi.fn();
    const unsubscribe = connectionManager.subscribe(listener);

    expect(listener).toHaveBeenCalledTimes(1);

    connectionManager.setMode('force-local');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener.mock.calls[1][0].activeTier).toBe('local');

    unsubscribe();
  });

  it('returns correct WebSocket URL for each tier', () => {
    connectionManager.setMode('force-local');
    expect(connectionManager.getWebSocketUrl()).toBe('ws://127.0.0.1:3005/ws');

    connectionManager.setMode('force-fallback');
    expect(connectionManager.getWebSocketUrl()).toBeNull();
  });

  it('falls back to client-side compiler in fallback mode when network is unavailable', async () => {
    connectionManager.setMode('force-fallback');

    // Mock fetch to simulate offline / unreachable public APIs
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network error'));

    const code = `
      #include <iostream>
      int main() {
        std::cout << "Hello Fallback" << std::endl;
        return 0;
      }
    `;

    const res = await connectionManager.compile({
      code,
      files: [{ name: 'main.cpp', content: code }],
      language: 'cpp',
      fileName: 'main.cpp',
    });

    expect(res).toBeDefined();
    expect(res.tierUsed).toBe('fallback');
    expect(res.tokens).toBeDefined();
    expect(res.tokens!.length).toBeGreaterThan(0);
    expect(res.ast).toBeDefined();
  });

  it('routes compilation through Wandbox API in fallback mode when online', async () => {
    connectionManager.setMode('force-fallback');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      if (typeof url === 'string' && url.includes('wandbox.org')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: '0',
            program_output: 'Wandbox Compiled Output: 42\n',
            compiler_error: '',
          }),
        } as any;
      }
      return { ok: false, status: 500 } as any;
    });

    const code = 'int main() { return 0; }';
    const res = await connectionManager.compile({
      code,
      files: [{ name: 'main.cpp', content: code }],
      language: 'cpp',
      fileName: 'main.cpp',
    });

    expect(res.tierUsed).toBe('fallback');
    expect(res.stdout).toContain('Wandbox Compiled Output: 42');
    expect(res.exitCode).toBe(0);
    expect(res.success).toBe(true);
  });

  it('fails over to Tier 3 when Render Cloud returns HTTP 402 or 503', async () => {
    connectionManager.setMode('force-cloud');

    // Simulate Render free tier limit exceeded (HTTP 402)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes('wandbox.org')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: '0',
            program_output: 'Emergency Wandbox Output\n',
          }),
        } as any;
      }
      if (urlStr === '/api/compile' || urlStr.endsWith('/api/compile')) {
        return {
          ok: false,
          status: 402,
          statusText: 'Payment Required - Free Tier Exhausted',
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    const code = 'int main() { return 0; }';
    const res = await connectionManager.compile({
      code,
      files: [{ name: 'main.cpp', content: code }],
      language: 'cpp',
      fileName: 'main.cpp',
    });

    // Should have automatically caught the 402 error and recovered using Tier 3
    expect(res.tierUsed).toBe('fallback');
    expect(res.stdout).toContain('Emergency Wandbox Output');
    expect(res.fallbackTriggered).toBe(true);
    // Active tier remains locked to cloud
    expect(connectionManager.getState().activeTier).toBe('cloud');
  });

  it('Strict Force Mode Lock: failed probes never change activeTier when locked to force-cloud', async () => {
    connectionManager.setMode('force-cloud');
    expect(connectionManager.getState().activeTier).toBe('cloud');

    // Simulate probe failures for all endpoints (both local and cloud down)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Render latency timeout or 503'));

    await connectionManager.probeAllTiers();

    const state = connectionManager.getState();
    expect(state.mode).toBe('force-cloud');
    // Health status updates to offline, but activeTier MUST remain locked to cloud
    expect(state.tier2Cloud.status).toBe('offline');
    expect(state.activeTier).toBe('cloud');
  });

  it('Strict Force Mode Lock: failed probes never change activeTier when locked to force-local', async () => {
    connectionManager.setMode('force-local');
    expect(connectionManager.getState().activeTier).toBe('local');

    // Simulate local daemon offline
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Connection refused'));

    await connectionManager.probeAllTiers();

    const state = connectionManager.getState();
    expect(state.mode).toBe('force-local');
    expect(state.tier1Local.status).toBe('offline');
    expect(state.activeTier).toBe('local');
  });

  it('Debounce Auto Failover: requires 3 consecutive failed health checks before downgrading tier', async () => {
    connectionManager.setMode('auto');

    // Simulate Tier 2 (cloud) online and Tier 1 offline
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/health') && !urlStr.includes('127.0.0.1')) {
        return { ok: true, status: 200 } as any;
      }
      return { ok: false, status: 500 } as any;
    });

    // Starting on Tier 1 (local):
    // 1st failure on Tier 1: debounced, holds on local
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('local');

    // 2nd failure on Tier 1: debounced, still holds on local
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('local');

    // 3rd consecutive failure on Tier 1: now downgrades to Tier 2 (cloud)
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('cloud');

    // Now simulate failed probes on Tier 2 as well
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return { ok: false, status: 502 } as any;
    });

    // 1st failure on Tier 2: should NOT downgrade yet
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('cloud');

    // 2nd failure on Tier 2: should still NOT downgrade
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('cloud');

    // 3rd consecutive failure on Tier 2: now it MUST downgrade to fallback
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('fallback');
  });

  it('Anti-Flapping: enforces 15-second cooldown before upgrading back up in auto mode', async () => {
    connectionManager.setMode('auto');

    // 1. Establish Tier 2 (cloud) as the active tier
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/health') && !urlStr.includes('127.0.0.1')) {
        return { ok: true, status: 200 } as any;
      }
      return { ok: false, status: 500 } as any;
    });

    // Probes elevate to cloud
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('cloud');

    // 2. Cause 3 consecutive failures on Tier 2 to trigger a downgrade
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return { ok: false, status: 502 } as any;
    });

    await connectionManager.probeAllTiers();
    await connectionManager.probeAllTiers();
    await connectionManager.probeAllTiers();
    expect(connectionManager.getState().activeTier).toBe('fallback');

    // 3. Now simulate cloud coming back online immediately (within cooldown)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/health') && !urlStr.includes('127.0.0.1')) {
        return { ok: true, status: 200 } as any;
      }
      return { ok: false, status: 500 } as any;
    });

    // Probe immediately (within cooldown period)
    await connectionManager.probeAllTiers();
    // Cooldown holds activeTier at fallback to prevent flapping
    expect(connectionManager.getState().activeTier).toBe('fallback');
  });

  it('Local-Only / Mute Cloud: skips probing Render and never attempts cloud requests', async () => {
    connectionManager.setMode('auto');
    connectionManager.setCloudDisabled(true);
    expect(connectionManager.isCloudDisabled()).toBe(true);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok' }),
    } as any);

    await connectionManager.probeAllTiers();

    // Verify /api/health on cloud was NEVER requested
    const calledUrls = fetchSpy.mock.calls.map((c) => String(c[0]));
    const calledCloud = calledUrls.some((u) => u.includes('/api/health') && !u.includes('127.0.0.1'));
    expect(calledCloud).toBe(false);
    expect(connectionManager.getState().tier2Cloud.status).toBe('offline');

    // Reset cloud disabled
    connectionManager.setCloudDisabled(false);
  });

  it('Auto-discovers local daemon on port 3001 if active', async () => {
    connectionManager.setMode('auto');

    // Mock fetch so port 3005 is down but port 3001 responds with 200 OK
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const urlStr = String(url);
      if (urlStr.includes('127.0.0.1:3001')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'ok', compilerName: 'g++ 13' }),
        } as any;
      }
      return { ok: false, status: 500 } as any;
    });

    await connectionManager.probeAllTiers();

    expect(connectionManager.getState().tier1Local.status).toBe('online');
    expect(connectionManager.getState().localPort).toBe(3001);
  });
});
