import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface MockSpawnResult {
  code?: number;
  stdout?: string;
  stderr?: string;
  error?: Error;
}

const spawnMock = vi.fn();

vi.mock('node:child_process', () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}));

function makeMockChild(result: MockSpawnResult) {
  const child = new EventEmitter() as EventEmitter & {
    pid: number;
    stdout: PassThrough;
    stderr: PassThrough;
    stdin: PassThrough;
    kill: () => boolean;
  };
  child.pid = Math.floor(Math.random() * 10000) + 1000;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => true;

  queueMicrotask(() => {
    if (result.error) {
      child.emit('error', result.error);
      return;
    }
    if (result.stdout) {
      child.stdout.write(result.stdout);
    }
    child.stdout.end();
    if (result.stderr) {
      child.stderr.write(result.stderr);
    }
    child.stderr.end();
    child.emit('close', result.code ?? 0);
  });

  return child;
}

describe('detectCppToolchain & capabilities resilience', () => {
  const originalPlatform = process.platform;

  beforeEach(() => {
    vi.resetModules();
    spawnMock.mockReset();
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
  });

  it('probes g++/gcc before gdb sequentially, skips `which` on Linux, retries gdb once on timeout, caches negative result for 30s, then recovers', async () => {
    const callOrder: string[] = [];
    let gdbAttempts = 0;

    spawnMock.mockImplementation((cmd: string, args: string[]) => {
      callOrder.push(`${cmd} ${args.join(' ')}`);
      if (cmd === 'g++' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'g++ (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gcc' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'gcc (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gdb' && args[0] === '--version') {
        gdbAttempts += 1;
        if (gdbAttempts <= 2) {
          // Simulate timeout (code 124) on both initial attempt and single retry
          return makeMockChild({ code: 124, stderr: 'Command timed out.' });
        }
        return makeMockChild({ code: 0, stdout: 'GNU gdb (Debian 13.1-3) 13.1\n' });
      }
      return makeMockChild({ code: 0, stdout: '' });
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);

    const { detectCppToolchain } = await import('../../server/cpp/gccRunner');

    // First probe: g++/gcc succeed, gdb times out twice -> gdbAvailable: false with reason
    const first = await detectCppToolchain();
    expect(first.gppAvailable).toBe(true);
    expect(first.gccAvailable).toBe(true);
    expect(first.gdbAvailable).toBe(false);
    expect(first.gdbProbeError).toBe('timeout (15s)');
    expect(gdbAttempts).toBe(2);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('timeout (15s)'));

    // `which` must NOT be called on Linux
    expect(callOrder.some((c) => c.startsWith('which '))).toBe(false);
    // `gdb --version` must run AFTER both `g++ --version` and `gcc --version`
    const gppIdx = callOrder.indexOf('g++ --version');
    const gccIdx = callOrder.indexOf('gcc --version');
    const firstGdbIdx = callOrder.indexOf('gdb --version');
    expect(firstGdbIdx).toBeGreaterThan(gppIdx);
    expect(firstGdbIdx).toBeGreaterThan(gccIdx);

    // Within 30s negative TTL: returns cached failure without re-probing gdb
    nowSpy.mockReturnValue(1_029_000);
    const cached = await detectCppToolchain();
    expect(cached.gdbAvailable).toBe(false);
    expect(gdbAttempts).toBe(2);

    // Past 30s negative TTL: re-probes and recovers gdbAvailable: true
    nowSpy.mockReturnValue(1_031_000);
    const recovered = await detectCppToolchain();
    expect(recovered.gdbAvailable).toBe(true);
    expect(recovered.gdbVersion).toBe('13.1');
    expect(recovered.gdbProbeError).toBeUndefined();
    expect(gdbAttempts).toBe(3);

    // Successful result remains cached well past 30s
    nowSpy.mockReturnValue(2_000_000);
    const stillCached = await detectCppToolchain();
    expect(stillCached.gdbAvailable).toBe(true);
    expect(gdbAttempts).toBe(3);
  });

  it('surfaces ENOENT gdbProbeError in /api/capabilities notes, avoids retrying non-timeout failures, and runs cpp probe before other languages', async () => {
    const callOrder: string[] = [];
    let gdbAttempts = 0;

    spawnMock.mockImplementation((cmd: string, args: string[]) => {
      callOrder.push(cmd);
      if (cmd === 'g++' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'g++ (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gcc' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'gcc (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gdb' && args[0] === '--version') {
        gdbAttempts += 1;
        return makeMockChild({ error: new Error('spawn gdb ENOENT') });
      }
      return makeMockChild({ code: 0, stdout: '' });
    });

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { probeCapabilities } = await import('../../server/runners/registry');

    const caps = await probeCapabilities(true);
    const cppCap = caps.languages.find((l) => l.id === 'cpp');
    const cCap = caps.languages.find((l) => l.id === 'c');

    expect(gdbAttempts).toBe(1);
    const gdbIdx = callOrder.indexOf('gdb');
    const otherLangIdx = callOrder.findIndex((c) => ['python3', 'python', 'javac', 'go', 'rustc', 'dotnet'].includes(c));
    expect(gdbIdx).toBeGreaterThan(-1);
    expect(otherLangIdx).toBeGreaterThan(gdbIdx);
    expect(cppCap?.supportsDebug).toBe(false);
    expect(cppCap?.note).toBe(
      'GCC g++ available (GDB unavailable: ENOENT (binary not found) — step debug disabled)'
    );
    expect(cCap?.supportsDebug).toBe(false);
    expect(cCap?.note).toBe(
      'GCC gcc available (GDB unavailable: ENOENT (binary not found) — step debug disabled)'
    );
  });
});
