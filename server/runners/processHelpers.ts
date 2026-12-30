import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkspaceFileInput } from '../../shared/types';
import type {
  InteractiveProcessHandle,
  SandboxRunResult,
} from '../../shared/serverContracts';

export const DEFAULT_BATCH_TIMEOUT_MS = 10_000;
export const DEFAULT_INTERACTIVE_TIMEOUT_MS = 60_000;
export const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
export const MAX_PROCESS_OUTPUT_BYTES = 1024 * 1024; // 1 MB

const PROCESS_HELPERS_DIR = path.dirname(fileURLToPath(import.meta.url));
const UNIX_SANDBOX_SCRIPT_PATH = path.resolve(PROCESS_HELPERS_DIR, '../../sandbox/unix_sandbox.sh');

export function getUnixSandboxScriptPath(): string | null {
  if (process.platform === 'win32') return null;
  return fs.existsSync(UNIX_SANDBOX_SCRIPT_PATH) ? UNIX_SANDBOX_SCRIPT_PATH : null;
}

const activeChildProcesses = new Set<ChildProcess>();

/**
 * Tracks a spawned child process so server shutdown (`SIGTERM`/`SIGINT`) can kill
 * any in-flight compilers, debuggers, or user runners reliably.
 */
export function registerActiveChild(child: ChildProcess): void {
  activeChildProcesses.add(child);
  const unregister = () => {
    activeChildProcesses.delete(child);
  };
  child.once('close', unregister);
  child.once('error', unregister);
}

export function killAllActiveProcesses(): void {
  for (const child of Array.from(activeChildProcesses)) {
    killProcessTree(child);
  }
  activeChildProcesses.clear();
}

export function getMinimalRunnerEnv(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  const allowKeys =
    process.platform === 'win32'
      ? [
          'PATH',
          'Path',
          'SystemRoot',
          'WINDIR',
          'COMSPEC',
          'TEMP',
          'TMP',
          'USERPROFILE',
          'PATHEXT',
        ]
      : ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'TZ'];

  for (const key of allowKeys) {
    const val = process.env[key];
    if (val !== undefined) {
      env[key] = val;
    }
  }

  return {
    ...env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    NODE_NO_WARNINGS: '1',
    ...extra,
  };
}

function sanitizeTempRelativePath(rawName: string): string {
  const normalized = rawName.trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!normalized || normalized.includes('\0') || path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Invalid workspace file path: ${rawName}`);
  }
  const parts = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (parts.length === 0 || parts.some((seg) => seg === '..')) {
    throw new Error(`Unsafe workspace file path: ${rawName}`);
  }
  return parts.join('/');
}

export async function createIsolatedTempDir(prefix = 'cpp-studio-'): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  if (process.platform !== 'win32') {
    await fsp.chmod(dir, 0o700).catch(() => {});
  }
  return dir;
}

export async function removeTempDir(dirPath: string): Promise<void> {
  if (!dirPath) return;
  try {
    await fsp.rm(dirPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    // Best-effort cleanup on Windows file lock release
  }
}

export async function materializeFilesToTempDir(
  files: WorkspaceFileInput[],
  entryFile: string,
  prefix = 'cpp-studio-run-'
): Promise<{ workDir: string; entryAbsPath: string; entryRelPath: string }> {
  const workDir = await createIsolatedTempDir(prefix);
  const realWorkDir = fs.realpathSync(workDir);
  const writtenPaths = new Map<string, string>();

  try {
    for (const file of files) {
      const rel = sanitizeTempRelativePath(file.name);
      const abs = path.resolve(realWorkDir, rel);
      if (!abs.startsWith(realWorkDir + path.sep)) {
        throw new Error(`Path escapes temp directory: ${file.name}`);
      }
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, file.content ?? '', 'utf8');
      writtenPaths.set(rel, abs);
    }

    const cleanEntry = sanitizeTempRelativePath(entryFile);
    let entryAbsPath = writtenPaths.get(cleanEntry);
    let entryRelPath = cleanEntry;

    if (!entryAbsPath) {
      const baseMatch = Array.from(writtenPaths.entries()).find(
        ([rel]) => path.posix.basename(rel) === path.posix.basename(cleanEntry)
      );
      if (baseMatch) {
        entryRelPath = baseMatch[0];
        entryAbsPath = baseMatch[1];
      } else if (writtenPaths.size > 0) {
        const first = writtenPaths.entries().next().value as [string, string];
        entryRelPath = first[0];
        entryAbsPath = first[1];
      } else {
        throw new Error(`Entry file "${entryFile}" not found in request files`);
      }
    }

    return { workDir: realWorkDir, entryAbsPath, entryRelPath };
  } catch (err) {
    await removeTempDir(realWorkDir);
    throw err;
  }
}

export function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) return;

  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
      });
      killer.on('error', () => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore already exited
        }
      });
      killer.unref();
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // Ignore already exited
    }
  }
}

export interface SpawnBoundedOptions {
  command: string;
  args: string[];
  cwd: string;
  stdin?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: Record<string, string>;
}

export async function runBoundedProcess(
  options: SpawnBoundedOptions
): Promise<SandboxRunResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_BATCH_TIMEOUT_MS;
  const maxBytes = options.maxOutputBytes ?? MAX_PROCESS_OUTPUT_BYTES;
  const startTime = performance.now();

  return new Promise<SandboxRunResult>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let outputExceeded = false;
    let totalBytes = 0;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env ?? getMinimalRunnerEnv(),
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    registerActiveChild(child);

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);

    const appendChunk = (target: Buffer[], chunk: Buffer) => {
      if (outputExceeded) return;
      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) {
        outputExceeded = true;
        killProcessTree(child);
        return;
      }
      if (chunk.length > remaining) {
        target.push(chunk.subarray(0, remaining));
        totalBytes += remaining;
        outputExceeded = true;
        killProcessTree(child);
      } else {
        target.push(chunk);
        totalBytes += chunk.length;
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => appendChunk(stdoutChunks, chunk));
    child.stderr?.on('data', (chunk: Buffer) => appendChunk(stderrChunks, chunk));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (outputExceeded) {
        stderr += '\n[Output truncated: 1 MB limit exceeded]';
      }
      if (timedOut && !stderr.includes('timed out')) {
        stderr += `\n[Execution timed out after ${Math.round(timeoutMs / 1000)}s]`;
      }
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr,
        exitCode: timedOut ? 124 : code ?? 1,
        executionTimeMs: Math.round(performance.now() - startTime),
        timedOut,
        killedBySandbox: timedOut || outputExceeded,
      });
    });

    if (child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when child exits before consuming stdin
      });
      if (options.stdin !== undefined && options.stdin.length > 0) {
        child.stdin.write(options.stdin);
      }
      child.stdin.end();
    }
  });
}

export function createInteractiveChildHandle(
  sessionId: string,
  command: string,
  args: string[],
  cwd: string,
  env?: Record<string, string>,
  wallTimeoutMs = DEFAULT_INTERACTIVE_TIMEOUT_MS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  maxBytes = MAX_PROCESS_OUTPUT_BYTES
): InteractiveProcessHandle {
  const startTime = performance.now();
  const stdoutListeners = new Set<(chunk: string) => void>();
  const stderrListeners = new Set<(chunk: string) => void>();
  const exitListeners = new Set<(result: SandboxRunResult) => void>();

  let exited = false;
  let timedOut = false;
  let totalBytes = 0;
  let stdoutAcc = '';
  let stderrAcc = '';
  let finalResult: SandboxRunResult | null = null;
  let idleTimer: NodeJS.Timeout | null = null;

  const child = spawn(command, args, {
    cwd,
    env: env ?? getMinimalRunnerEnv(),
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  registerActiveChild(child);

  const clearAllTimers = () => {
    clearTimeout(wallTimer);
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const emitExit = (result: SandboxRunResult) => {
    if (exited) return;
    exited = true;
    finalResult = result;
    clearAllTimers();
    for (const listener of exitListeners) {
      listener(result);
    }
    stdoutListeners.clear();
    stderrListeners.clear();
    exitListeners.clear();
  };

  const resetIdleTimer = () => {
    if (exited) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      timedOut = true;
      for (const listener of stderrListeners) {
        listener(`\n[Idle timeout after ${Math.round(idleTimeoutMs / 1000)}s]\n`);
      }
      killProcessTree(child);
    }, idleTimeoutMs);
  };

  const wallTimer = setTimeout(() => {
    timedOut = true;
    for (const listener of stderrListeners) {
      listener(`\n[Execution limit reached (${Math.round(wallTimeoutMs / 1000)}s)]\n`);
    }
    killProcessTree(child);
  }, wallTimeoutMs);

  resetIdleTimer();

  const forwardStream = (
    chunk: Buffer,
    listeners: Set<(data: string) => void>,
    isStderr: boolean
  ) => {
    if (exited) return;
    resetIdleTimer();
    const remaining = maxBytes - totalBytes;
    if (remaining <= 0) {
      killProcessTree(child);
      return;
    }
    const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
    totalBytes += slice.length;
    const text = slice.toString('utf8');
    if (isStderr) {
      stderrAcc += text;
    } else {
      stdoutAcc += text;
    }
    for (const listener of listeners) {
      listener(text);
    }
    if (totalBytes >= maxBytes) {
      for (const listener of stderrListeners) {
        listener('\n[Output truncated: 1 MB limit exceeded]\n');
      }
      killProcessTree(child);
    }
  };

  child.stdout?.on('data', (chunk: Buffer) => forwardStream(chunk, stdoutListeners, false));
  child.stderr?.on('data', (chunk: Buffer) => forwardStream(chunk, stderrListeners, true));

  child.on('error', (err) => {
    for (const listener of stderrListeners) {
      listener(`${err.message}\n`);
    }
    emitExit({
      stdout: stdoutAcc,
      stderr: stderrAcc + err.message,
      exitCode: 1,
      executionTimeMs: Math.round(performance.now() - startTime),
      timedOut: false,
    });
  });

  child.on('close', (code) => {
    emitExit({
      stdout: stdoutAcc,
      stderr: stderrAcc,
      exitCode: timedOut ? 124 : code ?? 0,
      executionTimeMs: Math.round(performance.now() - startTime),
      timedOut,
      killedBySandbox: timedOut,
    });
  });

  child.stdin?.on('error', () => {
    // Ignore EPIPE when child closes early
  });

  return {
    sessionId,
    writeStdin(data: string) {
      if (exited || !child.stdin || child.stdin.destroyed) return;
      resetIdleTimer();
      try {
        child.stdin.write(data);
      } catch {
        // Ignore write-after-destroy race
      }
    },
    kill() {
      if (exited) return;
      clearAllTimers();
      killProcessTree(child);
    },
    onStdout(listener) {
      stdoutListeners.add(listener);
      return () => stdoutListeners.delete(listener);
    },
    onStderr(listener) {
      stderrListeners.add(listener);
      return () => stderrListeners.delete(listener);
    },
    onExit(listener) {
      if (finalResult) {
        listener(finalResult);
        return () => {};
      }
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
  };
}
