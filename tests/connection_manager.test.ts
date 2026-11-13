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
  });
});
