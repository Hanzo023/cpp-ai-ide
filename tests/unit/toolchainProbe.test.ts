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

  it('probes g++ -> gcc -> gdb sequentially, retries g++ on timeout, and never downgrades verified g++ on a subsequent timeout re-probe', async () => {
    const callOrder: string[] = [];
    let gppAttempts = 0;
    let simulateContentionTimeout = false;

    spawnMock.mockImplementation((cmd: string, args: string[]) => {
      if (args[0] === '--version') {
        callOrder.push(`${cmd} --version`);
      }
      if (cmd === 'g++' && args[0] === '--version') {
        gppAttempts += 1;
        if (gppAttempts === 1 || simulateContentionTimeout) {
          return makeMockChild({ code: 124, stderr: 'Command timed out.' });
        }
        return makeMockChild({ code: 0, stdout: 'g++ (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gcc' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'gcc (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gdb' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'GNU gdb (Debian 13.1-3) 13.1\n' });
      }
      return makeMockChild({ code: 0, stdout: '' });
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { detectCppToolchain } = await import('../../server/cpp/gccRunner');

    // Initial cold-start probe: first g++ attempt times out, single retry succeeds
    const initial = await detectCppToolchain();
    expect(initial.gppAvailable).toBe(true);
    expect(initial.gppVersion).toBe('12.2.0');
    expect(initial.gccAvailable).toBe(true);
    expect(initial.gdbAvailable).toBe(true);
    expect(gppAttempts).toBe(2);

    // Strictly sequential order: g++ -> gcc -> gdb
    const lastInitGpp = callOrder.lastIndexOf('g++ --version');
    const firstGcc = callOrder.indexOf('gcc --version');
    const firstGdb = callOrder.indexOf('gdb --version');
    expect(firstGcc).toBeGreaterThan(lastInitGpp);
    expect(firstGdb).toBeGreaterThan(firstGcc);

    // Simulate a later forceRefresh during heavy CPU saturation (e.g. PCH build or compile burst)
    simulateContentionTimeout = true;
    const afterContention = await detectCppToolchain(true);
    expect(afterContention.gppAvailable).toBe(true);
    expect(afterContention.gppVersion).toBe('12.2.0');
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('preserving previously verified g++'));
  });

  it('skips redundant public-cloud forceRefresh probe storms once g++/gcc/gdb are healthy, and uses 5s negative TTL when g++ fails', async () => {
    const prevPublicCloud = process.env.PUBLIC_CLOUD_MODE;
    process.env.PUBLIC_CLOUD_MODE = 'true';

    let gppCalls = 0;
    let gppShouldFail = true;

    spawnMock.mockImplementation((cmd: string, args: string[]) => {
      if (cmd === 'g++' && args[0] === '--version') {
        gppCalls += 1;
        if (gppShouldFail) {
          return makeMockChild({ code: 124, stderr: 'Command timed out.' });
        }
        return makeMockChild({ code: 0, stdout: 'g++ (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gcc' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'gcc (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gdb' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'GNU gdb (Debian 13.1-3) 13.1\n' });
      }
      return makeMockChild({ code: 0, stdout: '' });
    });

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(5_000_000);

    try {
      const { probeCapabilities } = await import('../../server/runners/registry');

      // 1. Cold-start failure surfaces exact probe error detail
      const failedCaps = await probeCapabilities(false);
      const failedCpp = failedCaps.languages.find((l) => l.id === 'cpp');
      expect(failedCpp?.available).toBe(false);
      expect(failedCpp?.note).toContain('Server g++ unavailable');
      expect(failedCpp?.note).toContain('timeout (15s)');
      expect(gppCalls).toBe(2); // initial + 1 retry

      // 2. Non-refresh probeCapabilities(false) after 5s negative TTL force-refreshes toolchain and recovers
      // (does not stay stuck on gccRunner's 30s negative TTL)
      gppShouldFail = false;
      nowSpy.mockReturnValue(5_006_000);
      const recoveredCaps = await probeCapabilities(false);
      const recoveredCpp = recoveredCaps.languages.find((l) => l.id === 'cpp');
      expect(recoveredCpp?.available).toBe(true);
      expect(recoveredCpp?.supportsDebug).toBe(true);
      expect(gppCalls).toBe(3);

      // 3. Subsequent window-focus forceRefresh in publicCloudMode reuses healthy cache (no probe storm)
      nowSpy.mockReturnValue(5_010_000);
      const focusCaps = await probeCapabilities(true);
      expect(focusCaps.languages.find((l) => l.id === 'cpp')?.available).toBe(true);
      expect(gppCalls).toBe(3);
    } finally {
      if (prevPublicCloud === undefined) {
        delete process.env.PUBLIC_CLOUD_MODE;
      } else {
        process.env.PUBLIC_CLOUD_MODE = prevPublicCloud;
      }
    }
  });

  it('compileCpp force-refreshes a stale negative gppAvailable cache instead of failing immediately', async () => {
    let gppFail = true;
    let gppVersionProbes = 0;

    spawnMock.mockImplementation((cmd: string, args: string[]) => {
      if (cmd === 'g++' && args[0] === '--version') {
        gppVersionProbes += 1;
        if (gppFail) {
          return makeMockChild({ code: 124, stderr: 'Command timed out.' });
        }
        return makeMockChild({ code: 0, stdout: 'g++ (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gcc' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'gcc (Debian 12.2.0-14) 12.2.0\n' });
      }
      if (cmd === 'gdb' && args[0] === '--version') {
        return makeMockChild({ code: 0, stdout: 'GNU gdb (Debian 13.1-3) 13.1\n' });
      }
      return makeMockChild({ code: 0, stdout: '' });
    });

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(9_000_000);
    const { detectCppToolchain, checkGccSyntax } = await import('../../server/cpp/gccRunner');

    // Seed stale negative cache (within 30s TTL)
    const initial = await detectCppToolchain();
    expect(initial.gppAvailable).toBe(false);
    expect(gppVersionProbes).toBe(2);

    // g++ is now healthy; checkGccSyntax should force-refresh even within 30s TTL
    gppFail = false;
    nowSpy.mockReturnValue(9_005_000);
    const syntaxRes = await checkGccSyntax({
      files: [{ name: 'main.cpp', content: 'int main() { return 0; }\n' }],
      entryFile: 'main.cpp',
      standard: 'c++23',
    });

    expect(gppVersionProbes).toBe(3);
    expect(syntaxRes.success).toBe(true);
    expect(syntaxRes.rawStderr).not.toContain('not available');
  });
});
