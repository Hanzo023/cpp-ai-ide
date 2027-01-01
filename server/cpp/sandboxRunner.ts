import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CompilerDiagnostic, ExecutionResult, RunRequest } from '../../shared/types';
import {
  getSanitizerRuntimeEnv,
  hasAsanFlag,
  resolveCppRunFlags,
} from '../../shared/compilerFlags';
import type {
  InteractiveExecStartResult,
  InteractiveProcessHandle,
  SandboxOptions,
  SandboxRunResult,
} from '../../shared/serverContracts';
import {
  getMinimalRunnerEnv,
  killProcessTree,
  registerActiveChild,
} from '../runners/processHelpers';
import {
  compileCpp,
  detectCppToolchain,
  REPO_ROOT,
  withToolchainPath,
} from './gccRunner';
import { parseSanitizerDiagnostics } from './sanitizerParser';
import { sanitizeDiagnosticText } from './sarifParser';

const DEFAULT_BATCH_TIMEOUT_MS = 10_000;
const DEFAULT_INTERACTIVE_TIMEOUT_MS = 60_000;
const DEFAULT_INTERACTIVE_IDLE_MS = 30_000;
const DEFAULT_MEMORY_MB = 256;
const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576; // 1 MB

let sandboxBuildPromise: Promise<string> | null = null;

interface SandboxReport {
  exitCode?: number;
  timedOut?: boolean;
  memoryLimitHit?: boolean;
  peakMemoryKb?: number;
}

const OOM_STDERR_PATTERN =
  /std::bad_alloc|cannot allocate memory|out of memory|memory allocation of .* failed|MemoryError/i;

const UNIX_SIGNAL_NAMES: Record<number, string> = {
  132: 'SIGILL',
  134: 'SIGABRT',
  136: 'SIGFPE',
  137: 'SIGKILL',
  139: 'SIGSEGV',
  143: 'SIGTERM',
  152: 'SIGXCPU',
  153: 'SIGXFSZ',
};

function isLikelyOomStderr(stderr: string): boolean {
  return OOM_STDERR_PATTERN.test(stderr);
}

function hasSanitizerReport(stderr: string): boolean {
  return /(?:ERROR:\s*AddressSanitizer:|UndefinedBehaviorSanitizer:|:\d+:(?:\d+:)?\s*runtime error:)/i.test(
    stderr
  );
}

function mergeDiagnostics(
  base: CompilerDiagnostic[],
  added: CompilerDiagnostic[]
): CompilerDiagnostic[] {
  if (added.length === 0) return base;
  if (base.length === 0) return added;
  const seen = new Set(
    base.map((d) => `${d.fileName ?? ''}:${d.line}:${d.column}:${d.source ?? ''}:${d.message}`)
  );
  const out = [...base];
  for (const diag of added) {
    const key = `${diag.fileName ?? ''}:${diag.line}:${diag.column}:${diag.source ?? ''}:${diag.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(diag);
    }
  }
  return out;
}

function formatTerminationDiagnostic(params: {
  isWin32: boolean;
  exitCode: number;
  timedOut: boolean;
  memoryLimitHit: boolean;
  memoryLimitMb: number;
  stderr: string;
}): string | null {
  const { isWin32, exitCode, timedOut, memoryLimitHit, memoryLimitMb, stderr } = params;
  if (memoryLimitHit && !stderr.includes('memory')) {
    return `[Sandbox] Process exceeded ${memoryLimitMb} MB memory limit.`;
  }
  if (isWin32 || timedOut || memoryLimitHit) {
    return null;
  }
  if (exitCode === 152) {
    return '[Sandbox] Process exceeded CPU time limit (SIGXCPU, exit code 152).';
  }
  if (exitCode === 153) {
    return '[Sandbox] Process exceeded file size limit (SIGXFSZ, exit code 153).';
  }
  if (exitCode === 134 && hasSanitizerReport(stderr)) {
    return null;
  }
  const signalName = UNIX_SIGNAL_NAMES[exitCode];
  if (signalName && !stderr.includes(signalName)) {
    return `[Sandbox] Process terminated by signal ${signalName} (exit code ${exitCode}).`;
  }
  return null;
}

function runRawProcess(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, shell: false, stdio: 'pipe', windowsHide: true });
    registerActiveChild(child);
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('error', () => resolve(1));
    child.on('close', (code) => {
      if (code !== 0 && stderr) {
        console.error('[sandboxRunner] Build stderr:', stderr);
      }
      resolve(code ?? 1);
    });
  });
}

async function ensureSandboxLauncher(): Promise<{ command: string; isWin32: boolean }> {
  const sandboxDir = path.join(REPO_ROOT, 'sandbox');

  if (process.platform === 'win32') {
    const toolchain = await detectCppToolchain();
    const exePath = path.join(sandboxDir, 'win32_sandbox.exe');
    const cppPath = path.join(sandboxDir, 'win32_sandbox.cpp');

    let needsBuild = !fs.existsSync(exePath);
    if (!needsBuild && fs.existsSync(cppPath)) {
      const [exeStat, cppStat] = await Promise.all([
        fs.promises.stat(exePath),
        fs.promises.stat(cppPath),
      ]);
      if (cppStat.mtimeMs > exeStat.mtimeMs) {
        needsBuild = true;
      }
    }

    if (needsBuild) {
      if (!fs.existsSync(cppPath)) {
        throw new Error(`Missing Windows sandbox source at ${cppPath}`);
      }
      if (!sandboxBuildPromise) {
        sandboxBuildPromise = (async () => {
          const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
          let code = await runRawProcess(
            'g++',
            ['-std=c++23', '-O2', '-static', cppPath, '-o', exePath],
            env
          );
          if (code !== 0) {
            code = await runRawProcess('g++', ['-std=c++23', '-O2', cppPath, '-o', exePath], env);
          }
          if (code !== 0 || !fs.existsSync(exePath)) {
            throw new Error('Failed to compile sandbox/win32_sandbox.cpp with g++.');
          }
          return exePath;
        })().finally(() => {
          sandboxBuildPromise = null;
        });
      }
      await sandboxBuildPromise;
    }

    return { command: exePath, isWin32: true };
  }

  const shPath = path.join(sandboxDir, 'unix_sandbox.sh');
  if (!fs.existsSync(shPath)) {
    throw new Error(`Missing Unix sandbox wrapper at ${shPath}`);
  }
  return { command: shPath, isWin32: false };
}

async function readSandboxReport(reportPath: string): Promise<SandboxReport | null> {
  try {
    const raw = await fs.promises.readFile(reportPath, 'utf8');
    return JSON.parse(raw) as SandboxReport;
  } catch {
    return null;
  } finally {
    await fs.promises.unlink(reportPath).catch(() => {});
  }
}

/**
 * Executes a compiled binary inside the platform's OS sandbox (`win32_sandbox.exe` on Windows,
 * `unix_sandbox.sh` on Linux/Docker) with timeout, memory, process-tree, and output caps.
 */
export async function runInSandbox(options: SandboxOptions): Promise<SandboxRunResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_BATCH_TIMEOUT_MS;
  const memoryLimitMb = options.memoryLimitMb ?? DEFAULT_MEMORY_MB;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  const toolchain = process.platform === 'win32' ? await detectCppToolchain() : null;
  const launcher = await ensureSandboxLauncher();
  const reportPath = path.join(
    os.tmpdir(),
    `cpp-sb-report-${crypto.randomBytes(6).toString('hex')}.json`
  );

  const wrapperArgs = [
    '--timeout-ms',
    String(timeoutMs),
    '--memory-mb',
    String(memoryLimitMb),
    '--cwd',
    options.cwd,
    '--report-file',
    reportPath,
    '--',
    options.executablePath,
    ...(options.args ?? []),
  ];

  const cmd = launcher.isWin32 ? launcher.command : 'bash';
  const args = launcher.isWin32 ? wrapperArgs : [launcher.command, ...wrapperArgs];
  const mergedEnv = withToolchainPath(
    { ...getMinimalRunnerEnv(), ...(options.env ?? {}) },
    toolchain?.mingwBinDir
  );

  const startedAt = Date.now();

  return new Promise<SandboxRunResult>((resolve) => {
    const child = spawn(cmd, args, {
      cwd: options.cwd,
      env: mergedEnv,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: !launcher.isWin32,
      windowsHide: true,
    });
    registerActiveChild(child);

    let totalBytes = 0;
    let outputTruncated = false;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;
    let nodeTimedOut = false;

    const appendChunk = (target: Buffer[], chunk: Buffer) => {
      if (outputTruncated) return;
      const remaining = maxOutputBytes - totalBytes;
      if (chunk.length <= remaining) {
        target.push(chunk);
        totalBytes += chunk.length;
      } else {
        if (remaining > 0) {
          target.push(chunk.subarray(0, remaining));
          totalBytes += remaining;
        }
        outputTruncated = true;
        stderrChunks.push(Buffer.from('\n[Sandbox] Output limit (1 MB) exceeded; process terminated.\n'));
        killProcessTree(child);
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => appendChunk(stdoutChunks, chunk));
    child.stderr?.on('data', (chunk: Buffer) => appendChunk(stderrChunks, chunk));

    if (options.stdin !== undefined && child.stdin) {
      child.stdin.on('error', () => {});
      if (options.stdin.length > 0) {
        child.stdin.write(options.stdin);
      }
      child.stdin.end();
    } else if (child.stdin) {
      child.stdin.end();
    }

    const safetyTimeout =
      timeoutMs > 0
        ? setTimeout(() => {
            nodeTimedOut = true;
            killProcessTree(child);
          }, timeoutMs + 1500)
        : null;

    child.on('error', async (err) => {
      if (settled) return;
      settled = true;
      if (safetyTimeout) clearTimeout(safetyTimeout);
      await fs.promises.unlink(reportPath).catch(() => {});
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: err.message,
        exitCode: 125,
        executionTimeMs: Date.now() - startedAt,
        timedOut: false,
        killedBySandbox: true,
      });
    });

    child.on('close', async (code) => {
      if (settled) return;
      settled = true;
      if (safetyTimeout) clearTimeout(safetyTimeout);

      const elapsed = Date.now() - startedAt;
      const report = await readSandboxReport(reportPath);
      const exitCode = code ?? report?.exitCode ?? 1;
      const graceMs = timeoutMs < 1000 ? Math.floor(timeoutMs / 4) : 250;
      const timedOut = Boolean(
        report?.timedOut ||
          nodeTimedOut ||
          (timeoutMs > 0 && exitCode === 124 && elapsed >= Math.max(0, timeoutMs - graceMs))
      );

      let stderr = Buffer.concat(stderrChunks).toString('utf8');
      const memoryLimitHit = Boolean(
        report?.memoryLimitHit ||
          (!launcher.isWin32 &&
            memoryLimitMb > 0 &&
            !timedOut &&
            (exitCode === 134 || exitCode === 137 || exitCode === 139) &&
            isLikelyOomStderr(stderr))
      );
      const cpuLimitHit = Boolean(!launcher.isWin32 && !timedOut && exitCode === 152);
      const fsizeLimitHit = Boolean(!launcher.isWin32 && !timedOut && exitCode === 153);
      const killedBySandbox = Boolean(
        timedOut || memoryLimitHit || cpuLimitHit || fsizeLimitHit || outputTruncated
      );

      const diagnostic = formatTerminationDiagnostic({
        isWin32: launcher.isWin32,
        exitCode,
        timedOut,
        memoryLimitHit,
        memoryLimitMb,
        stderr,
      });
      if (diagnostic) {
        stderr = `${stderr}${stderr ? '\n' : ''}${diagnostic}`;
      }

      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr,
        exitCode,
        executionTimeMs: elapsed,
        peakMemoryKb: report?.peakMemoryKb,
        timedOut,
        killedBySandbox,
      });
    });
  });
}

/**
 * Compiles and executes a batch C/C++ request in the OS sandbox (`10s` timeout, `256 MB` RAM,
 * `1 MB` output cap), cleaning up ephemeral temp directories afterwards.
 */
export async function runBatchCpp(request: RunRequest): Promise<ExecutionResult> {
  const isC = request.language === 'c';
  const engine = isC ? 'gcc' : 'g++';
  const extraFlags = resolveCppRunFlags(request);
  const sanitizerEnv = getSanitizerRuntimeEnv(extraFlags);
  const isAsan = hasAsanFlag(extraFlags);
  // On Linux, ASan reserves ~16-20 TB of MAP_NORESERVE virtual shadow memory which fails under
  // `ulimit -v` (RLIMIT_AS). Skip RLIMIT_AS and bound physical RSS via ASAN_OPTIONS instead.
  const effectiveMemoryLimitMb = isAsan
    ? process.platform === 'win32'
      ? 512
      : 0
    : DEFAULT_MEMORY_MB;

  const compileResult = await compileCpp({
    files: request.files,
    entryFile: request.entryFile,
    standard: request.standard,
    buildMode: request.buildMode,
    isC,
    extraFlags,
    unbufferedStdout: request.unbufferedStdout,
  });

  if (!compileResult.success || !compileResult.binaryPath) {
    await compileResult.cleanup();
    const formattedErrors = compileResult.diagnostics
      .map((d) => `${d.fileName ? `${d.fileName}:${d.line}:${d.column}: ` : ''}${d.severity}: ${d.message}`)
      .join('\n');
    return {
      success: false,
      stdout: '',
      stderr: formattedErrors || compileResult.rawStderr || 'Compilation failed.',
      exitCode: 1,
      executionTimeMs: compileResult.compileTimeMs,
      diagnostics: compileResult.diagnostics,
      language: request.language,
      engine,
      cached: compileResult.cached,
    };
  }

  try {
    const runResult = await runInSandbox({
      executablePath: compileResult.binaryPath,
      cwd: compileResult.workDir,
      stdin: request.stdin,
      timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
      memoryLimitMb: effectiveMemoryLimitMb,
      maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
      env: sanitizerEnv,
    });

    const sanitizerDiagnostics = parseSanitizerDiagnostics(runResult.stderr, {
      workDir: compileResult.workDir,
      fallbackFile: request.entryFile,
    });
    const cleanStderr =
      sanitizerDiagnostics.length > 0
        ? sanitizeDiagnosticText(runResult.stderr, compileResult.workDir)
        : runResult.stderr;

    return {
      success:
        runResult.exitCode === 0 &&
        !runResult.timedOut &&
        !runResult.killedBySandbox &&
        sanitizerDiagnostics.length === 0,
      stdout: runResult.stdout,
      stderr: cleanStderr,
      exitCode: runResult.exitCode,
      executionTimeMs: runResult.executionTimeMs,
      peakMemoryKb: runResult.peakMemoryKb,
      timedOut: runResult.timedOut,
      diagnostics: mergeDiagnostics(compileResult.diagnostics, sanitizerDiagnostics),
      language: request.language,
      engine,
      cached: compileResult.cached,
    };
  } finally {
    await compileResult.cleanup();
  }
}

/**
 * Compiles and launches a C/C++ binary for real-time interactive `stdin`/`stdout`/`stderr`
 * streaming (supporting un-newlined prompts such as `workspace/3.cpp`–`12.cpp`).
 */
export async function startInteractiveExec(
  request: RunRequest
): Promise<InteractiveExecStartResult> {
  const isC = request.language === 'c';
  const extraFlags = resolveCppRunFlags(request);
  const sanitizerEnv = getSanitizerRuntimeEnv(extraFlags);
  const isAsan = hasAsanFlag(extraFlags);

  const compileResult = await compileCpp({
    files: request.files,
    entryFile: request.entryFile,
    standard: request.standard,
    buildMode: request.buildMode,
    isC,
    extraFlags,
    unbufferedStdout: request.unbufferedStdout,
  });

  if (!compileResult.success || !compileResult.binaryPath) {
    await compileResult.cleanup();
    return {
      started: false,
      compileTimeMs: compileResult.compileTimeMs,
      cached: compileResult.cached,
      diagnostics: compileResult.diagnostics,
      cleanup: async () => {},
    };
  }

  let toolchain: Awaited<ReturnType<typeof detectCppToolchain>>;
  let launcher: { command: string; isWin32: boolean };
  try {
    toolchain = await detectCppToolchain();
    launcher = await ensureSandboxLauncher();
  } catch (err) {
    await compileResult.cleanup();
    throw err;
  }

  const effectiveMemoryLimitMb = isAsan ? (launcher.isWin32 ? 512 : 0) : DEFAULT_MEMORY_MB;

  const reportPath = path.join(
    os.tmpdir(),
    `cpp-sb-int-${crypto.randomBytes(6).toString('hex')}.json`
  );

  const wrapperArgs = [
    '--timeout-ms',
    String(DEFAULT_INTERACTIVE_TIMEOUT_MS),
    '--memory-mb',
    String(effectiveMemoryLimitMb),
    '--cwd',
    compileResult.workDir,
    '--report-file',
    reportPath,
    '--',
    compileResult.binaryPath,
  ];

  const cmd = launcher.isWin32 ? launcher.command : 'bash';
  const args = launcher.isWin32 ? wrapperArgs : [launcher.command, ...wrapperArgs];
  const env = withToolchainPath(
    { ...getMinimalRunnerEnv(), ...sanitizerEnv },
    toolchain.mingwBinDir
  );

  const startedAt = Date.now();
  const child = spawn(cmd, args, {
    cwd: compileResult.workDir,
    env,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: !launcher.isWin32,
    windowsHide: true,
  });
  registerActiveChild(child);

  const sessionId = crypto.randomUUID();
  const stdoutListeners = new Set<(chunk: string) => void>();
  const stderrListeners = new Set<(chunk: string) => void>();
  const exitListeners = new Set<(result: SandboxRunResult) => void>();
  const pendingStdout: string[] = [];
  const pendingStderr: string[] = [];

  let totalBytes = 0;
  let outputTruncated = false;
  let settled = false;
  let idleTimedOut = false;
  let wallTimedOut = false;
  let allStdout = '';
  let allStderr = '';

  const emitStdout = (text: string) => {
    allStdout += text;
    if (stdoutListeners.size === 0) {
      pendingStdout.push(text);
    } else {
      for (const listener of stdoutListeners) listener(text);
    }
  };

  const emitStderr = (text: string) => {
    allStderr += text;
    if (stderrListeners.size === 0) {
      pendingStderr.push(text);
    } else {
      for (const listener of stderrListeners) listener(text);
    }
  };

  let idleTimer: NodeJS.Timeout | null = null;
  const resetIdleTimer = () => {
    if (settled) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimedOut = true;
      emitStderr('\n[Sandbox] Interactive session idle timeout (30s) exceeded.\n');
      killProcessTree(child);
    }, DEFAULT_INTERACTIVE_IDLE_MS);
  };
  resetIdleTimer();

  const wallTimer = setTimeout(() => {
    wallTimedOut = true;
    emitStderr('\n[Sandbox] Interactive session wall-clock timeout (60s) exceeded.\n');
    killProcessTree(child);
  }, DEFAULT_INTERACTIVE_TIMEOUT_MS + 1500);

  const handleChunk = (chunk: Buffer, emit: (t: string) => void) => {
    if (outputTruncated) return;
    resetIdleTimer();
    const remaining = DEFAULT_MAX_OUTPUT_BYTES - totalBytes;
    if (chunk.length <= remaining) {
      totalBytes += chunk.length;
      emit(chunk.toString('utf8'));
    } else {
      if (remaining > 0) {
        totalBytes += remaining;
        emit(chunk.subarray(0, remaining).toString('utf8'));
      }
      outputTruncated = true;
      emitStderr('\n[Sandbox] Output limit (1 MB) exceeded; process terminated.\n');
      killProcessTree(child);
    }
  };

  child.stdout?.on('data', (chunk: Buffer) => handleChunk(chunk, emitStdout));
  child.stderr?.on('data', (chunk: Buffer) => handleChunk(chunk, emitStderr));
  child.stdin?.on('error', () => {});

  if (request.stdin && child.stdin && !child.stdin.destroyed) {
    child.stdin.write(request.stdin);
  }

  let finalResult: SandboxRunResult | null = null;
  const clearAllTimers = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    clearTimeout(wallTimer);
  };

  const cleanupAll = async () => {
    clearAllTimers();
    if (!settled) {
      killProcessTree(child);
    }
    await fs.promises.unlink(reportPath).catch(() => {});
    await compileResult.cleanup();
  };

  child.on('close', async (code) => {
    if (settled) return;
    settled = true;
    clearAllTimers();

    const report = await readSandboxReport(reportPath);
    const exitCode = code ?? report?.exitCode ?? 1;
    const timedOut = Boolean(report?.timedOut || idleTimedOut || wallTimedOut);
    const memoryLimitHit = Boolean(
      report?.memoryLimitHit ||
        (!launcher.isWin32 &&
          effectiveMemoryLimitMb > 0 &&
          !timedOut &&
          (exitCode === 134 || exitCode === 137 || exitCode === 139) &&
          isLikelyOomStderr(allStderr))
    );
    const cpuLimitHit = Boolean(!launcher.isWin32 && !timedOut && exitCode === 152);
    const fsizeLimitHit = Boolean(!launcher.isWin32 && !timedOut && exitCode === 153);
    const killedBySandbox = Boolean(
      timedOut || memoryLimitHit || cpuLimitHit || fsizeLimitHit || outputTruncated
    );

    const diagnostic = formatTerminationDiagnostic({
      isWin32: launcher.isWin32,
      exitCode,
      timedOut,
      memoryLimitHit,
      memoryLimitMb: effectiveMemoryLimitMb,
      stderr: allStderr,
    });
    if (diagnostic) {
      emitStderr(`${allStderr ? '\n' : ''}${diagnostic}`);
    }

    const sanitizerDiagnostics = parseSanitizerDiagnostics(allStderr, {
      workDir: compileResult.workDir,
      fallbackFile: request.entryFile,
    });

    finalResult = {
      stdout: allStdout,
      stderr: allStderr,
      exitCode,
      executionTimeMs: Date.now() - startedAt,
      peakMemoryKb: report?.peakMemoryKb,
      timedOut,
      killedBySandbox,
      diagnostics: sanitizerDiagnostics.length > 0 ? sanitizerDiagnostics : undefined,
    };

    for (const listener of exitListeners) listener(finalResult);
    stdoutListeners.clear();
    stderrListeners.clear();
    exitListeners.clear();
    pendingStdout.length = 0;
    pendingStderr.length = 0;
    await compileResult.cleanup();
  });

  child.on('error', async (err) => {
    if (settled) return;
    settled = true;
    clearAllTimers();
    await fs.promises.unlink(reportPath).catch(() => {});

    emitStderr(err.message);
    finalResult = {
      stdout: allStdout,
      stderr: allStderr,
      exitCode: 125,
      executionTimeMs: Date.now() - startedAt,
      timedOut: false,
      killedBySandbox: true,
    };
    for (const listener of exitListeners) listener(finalResult);
    stdoutListeners.clear();
    stderrListeners.clear();
    exitListeners.clear();
    pendingStdout.length = 0;
    pendingStderr.length = 0;
    await compileResult.cleanup();
  });

  const handle: InteractiveProcessHandle = {
    sessionId,
    writeStdin: (data: string) => {
      if (settled || !child.stdin || child.stdin.destroyed) return;
      resetIdleTimer();
      try {
        child.stdin.write(data);
      } catch {
        // Ignore write-after-destroy race
      }
    },
    kill: () => {
      clearAllTimers();
      killProcessTree(child);
    },
    onStdout: (listener) => {
      stdoutListeners.add(listener);
      if (pendingStdout.length > 0) {
        const queued = pendingStdout.splice(0, pendingStdout.length);
        for (const chunk of queued) listener(chunk);
      }
      return () => {
        stdoutListeners.delete(listener);
      };
    },
    onStderr: (listener) => {
      stderrListeners.add(listener);
      if (pendingStderr.length > 0) {
        const queued = pendingStderr.splice(0, pendingStderr.length);
        for (const chunk of queued) listener(chunk);
      }
      return () => {
        stderrListeners.delete(listener);
      };
    },
    onExit: (listener) => {
      if (finalResult) {
        listener(finalResult);
        return () => {};
      }
      exitListeners.add(listener);
      return () => {
        exitListeners.delete(listener);
      };
    },
  };

  return {
    started: true,
    compileTimeMs: compileResult.compileTimeMs,
    cached: compileResult.cached,
    diagnostics: compileResult.diagnostics,
    handle,
    cleanup: cleanupAll,
  };
}
