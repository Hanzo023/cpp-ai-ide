import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AsmLine,
  AssemblyResult,
  BuildMode,
  CompilerDiagnostic,
  CppStandard,
  CStandard,
  WorkspaceFileInput,
} from '../../shared/types';
import type {
  AssemblyOptions,
  CompileOptions,
  CompileOutput,
  CppToolchainInfo,
  SyntaxCheckOptions,
  SyntaxCheckOutput,
} from '../../shared/serverContracts';
import { compileSemaphore, loadServerConfig } from '../config';
import {
  getMinimalRunnerEnv,
  killProcessTree,
  registerActiveChild,
  removeTempDir,
} from '../runners/processHelpers';
import {
  parseSarifOutput,
  sanitizeCompilerStderr,
  sanitizeDiagnosticPath,
  sanitizeDiagnosticText,
  stripSarifBlobs,
} from './sarifParser';

export const CPP_STANDARD_SET = new Set<CppStandard>(['c++17', 'c++20', 'c++23', 'c++26']);
export const C_STANDARD_SET = new Set<CStandard>(['c11', 'c17', 'c23']);
const CPP_EXTS = new Set(['.cpp', '.cc', '.cxx']);
const C_EXTS = new Set(['.c']);
const MAX_CACHE_ENTRIES = 20;
const MAX_PCH_ENTRIES = 16;
const COMPILE_TIMEOUT_BUDGET_MS = 45_000;
const SYNTAX_TIMEOUT_BUDGET_MS = 35_000;
const MIN_RETRY_BUDGET_MS = 2_000;

const ALLOWED_EXTRA_FLAGS = new Set<string>([
  '-O0',
  '-O1',
  '-O2',
  '-O3',
  '-Os',
  '-Og',
  '-g',
  '-g1',
  '-g2',
  '-g3',
  '-Wall',
  '-Wextra',
  '-Wpedantic',
  '-Werror',
  '-Wshadow',
  '-Wconversion',
  '-Wnon-virtual-dtor',
  '-Wsign-conversion',
  '-Wdouble-promotion',
  '-Wformat=2',
  '-fno-omit-frame-pointer',
  '-fsanitize=address',
  '-fsanitize=undefined',
  '-fsanitize=thread',
  '-fsanitize=leak',
  '-lm',
  '-pthread',
  '-DNDEBUG',
]);

interface CacheEntry {
  key: string;
  binaryPath: string;
  inUse: number;
}

const TOOLCHAIN_NEGATIVE_TTL_MS = 30_000;
const COMPILER_PROBE_TIMEOUT_MS = 15_000;
const GDB_PROBE_TIMEOUT_MS = 15_000;

const binaryCache = new Map<string, CacheEntry>();
const pendingCompiles = new Map<string, Promise<{ ok: boolean; binaryPath?: string; diagnostics: CompilerDiagnostic[]; rawStderr: string }>>();
let cachedToolchainInfo: CppToolchainInfo | null = null;
let cachedToolchainTimestamp = 0;
let detectingToolchainPromise: Promise<CppToolchainInfo> | null = null;
let cachedToolchainFlagsKey: string | null = null;
let cachedStdcppExpSupported: boolean | null = null;
let cachedSarifStderrSupported: boolean | null = null;
let cachedCpp26Supported: boolean | null = null;
let cachedC23Flag: string | null = null;
let lastGppProbeError: string | undefined;
let lastGccProbeError: string | undefined;

export function getLastToolchainProbeErrors(): {
  gppProbeError?: string;
  gccProbeError?: string;
} {
  return {
    gppProbeError: lastGppProbeError,
    gccProbeError: lastGccProbeError,
  };
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(MODULE_DIR, '../..');
const BIN_CACHE_DIR = path.join(os.tmpdir(), 'cpp-studio-bincache');
const PCH_CACHE_DIR = path.join(os.tmpdir(), 'cpp-studio-pch');
const pchInFlight = new Map<string, Promise<string | null>>();
const pchReadyDirs = new Map<string, string>();
const pchFailedKeys = new Set<string>();

interface CommandProbeResult {
  code: number;
  stdout: string;
  stderr: string;
}

const MAX_GCC_OUTPUT_BYTES = 8 * 1024 * 1024; // 8 MB cap for SARIF/ASM compiler output

function runCommand(
  cmd: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}
): Promise<CommandProbeResult> {
  return new Promise((resolve) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let outputExceeded = false;
    let settled = false;

    const child = spawn(cmd, args, {
      cwd: options.cwd,
      env: options.env ?? getMinimalRunnerEnv(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    registerActiveChild(child);

    const timer =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            killProcessTree(child);
            resolve({
              code: 124,
              stdout: Buffer.concat(stdoutChunks).toString('utf8'),
              stderr: Buffer.concat(stderrChunks).toString('utf8') + '\nCommand timed out.',
            });
          }, options.timeoutMs)
        : null;

    const appendChunk = (target: Buffer[], chunk: Buffer) => {
      if (outputExceeded) return;
      const remaining = MAX_GCC_OUTPUT_BYTES - totalBytes;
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
      if (timer) clearTimeout(timer);
      resolve({
        code: 127,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: err.message,
      });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}

/**
 * Returns a copy of `env` with `binDir` prepended to `PATH` (handling Windows `Path` key casing).
 */
export function withToolchainPath(
  baseEnv: NodeJS.ProcessEnv | Record<string, string> = getMinimalRunnerEnv(),
  binDir?: string
): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  let existingPath = '';

  for (const [k, v] of Object.entries(baseEnv)) {
    if (k.toLowerCase() === 'path') {
      if (v) {
        existingPath = existingPath ? `${existingPath}${path.delimiter}${v}` : v;
      }
    } else if (v !== undefined) {
      result[k] = v;
    }
  }

  if (binDir) {
    const parts = existingPath.split(path.delimiter).filter(Boolean);
    const hasDir = parts.some((p) => p.toLowerCase() === binDir.toLowerCase());
    result.PATH = hasDir ? existingPath : [binDir, existingPath].filter(Boolean).join(path.delimiter);
  } else if (existingPath) {
    result.PATH = existingPath;
  }

  return result;
}

async function resolveExecutableLocation(name: string): Promise<string | undefined> {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  const res = await runCommand(finder, [name], { timeoutMs: 3000 });
  if (res.code !== 0) return undefined;
  const first = res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return first;
}

function formatProbeFailure(res: CommandProbeResult, timeoutMs: number): string {
  if (res.code === 124) {
    return `timeout (${Math.round(timeoutMs / 1000)}s)`;
  }
  if (/\bENOENT\b/i.test(res.stderr)) {
    return 'ENOENT (binary not found)';
  }
  const firstErrLine = res.stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (firstErrLine) {
    const compact = firstErrLine.replace(/\s+/g, ' ').slice(0, 120);
    return `exit ${res.code}: ${compact}`;
  }
  return `exit ${res.code}`;
}

async function probeBinaryVersion(
  binary: string,
  options: { timeoutMs?: number; retriesOnTimeout?: number } = {}
): Promise<{
  available: boolean;
  version?: string;
  resolvedPath?: string;
  error?: string;
  timedOut?: boolean;
}> {
  const timeoutMs = options.timeoutMs ?? 4000;
  const maxAttempts = 1 + (options.retriesOnTimeout ?? 0);
  // On Linux/Unix, spawn the binary directly to avoid `which` adding 3s overhead under contention;
  // keep `resolveExecutableLocation` on Windows for MinGW DLL directory discovery.
  const resolvedPath =
    process.platform === 'win32' ? await resolveExecutableLocation(binary) : undefined;
  const cmd = resolvedPath ?? binary;

  let lastRes: CommandProbeResult = { code: 1, stdout: '', stderr: '' };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    lastRes = await runCommand(cmd, ['--version'], { timeoutMs });
    if (lastRes.code === 0) {
      const firstLine = lastRes.stdout.split(/\r?\n/)[0]?.trim() ?? '';
      const verMatch = firstLine.match(/\b(\d+\.\d+(?:\.\d+)?)\b/);
      return {
        available: true,
        version: verMatch ? verMatch[1] : firstLine,
        resolvedPath,
      };
    }
    if (lastRes.code !== 124) {
      break;
    }
  }

  return {
    available: false,
    error: formatProbeFailure(lastRes, timeoutMs),
    timedOut: lastRes.code === 124,
  };
}

function detectMingwBinDir(gppPath?: string, gccPath?: string, gdbPath?: string): string | undefined {
  if (process.platform !== 'win32') return undefined;
  for (const candidate of [gppPath, gccPath, gdbPath]) {
    if (!candidate) continue;
    const dir = path.dirname(candidate);
    if (
      fs.existsSync(path.join(dir, 'libstdc++-6.dll')) ||
      fs.existsSync(path.join(dir, 'libgcc_s_seh-1.dll')) ||
      fs.existsSync(path.join(dir, 'libwinpthread-1.dll'))
    ) {
      return dir;
    }
  }
  return undefined;
}

async function probeStdcppExpSupport(gppCmd: string): Promise<boolean> {
  const res = await runCommand(gppCmd, ['-print-file-name=libstdc++exp.a'], { timeoutMs: 3000 });
  if (res.code !== 0) return false;
  const resolved = res.stdout.trim();
  if (!resolved || resolved === 'libstdc++exp.a') return false;
  return fs.existsSync(resolved);
}

/**
 * Probes whether GCC accepts a flag (e.g. `-fdiagnostics-format=sarif-stderr` on GCC 13+
 * or `-std=c++26` / `-std=c23` on GCC 14+) without writing temp files.
 */
async function probeGccFlagSupport(
  cmd: string,
  flag: string,
  lang: 'c' | 'c++'
): Promise<boolean> {
  const res = await runCommand(cmd, [flag, '-E', '-x', lang, '-'], { timeoutMs: 3000 });
  return res.code === 0;
}

/**
 * Probes host `g++`, `gcc`, `gdb`, MinGW DLL directory, and OS sandbox launcher availability.
 */
export async function detectCppToolchain(forceRefresh = false): Promise<CppToolchainInfo> {
  if (cachedToolchainInfo && !forceRefresh) {
    const allAvailable =
      cachedToolchainInfo.gppAvailable &&
      cachedToolchainInfo.gccAvailable &&
      cachedToolchainInfo.gdbAvailable;
    if (allAvailable || Date.now() - cachedToolchainTimestamp < TOOLCHAIN_NEGATIVE_TTL_MS) {
      return cachedToolchainInfo;
    }
  }
  // Join any in-flight probe even when forceRefresh is true to avoid overlapping fork storms on 0.1 vCPU hosts.
  if (detectingToolchainPromise) {
    return detectingToolchainPromise;
  }

  const prevToolchain = cachedToolchainInfo;

  detectingToolchainPromise = (async () => {
    try {
      // Probe g++, gcc, and gdb sequentially with generous timeouts + retry to prevent
      // CPU starvation on 0.1 vCPU containers (e.g., Render free tier cold start or compile bursts).
      const gppRaw = await probeBinaryVersion('g++', {
        timeoutMs: COMPILER_PROBE_TIMEOUT_MS,
        retriesOnTimeout: 1,
      });
      const gccRaw = await probeBinaryVersion('gcc', {
        timeoutMs: COMPILER_PROBE_TIMEOUT_MS,
        retriesOnTimeout: 1,
      });
      const gdbRaw = await probeBinaryVersion('gdb', {
        timeoutMs: GDB_PROBE_TIMEOUT_MS,
        retriesOnTimeout: 1,
      });

      // Never downgrade a previously verified binary to unavailable due to a transient timeout
      // during CPU contention (genuine ENOENT or non-timeout errors still report unavailable).
      const gpp =
        !gppRaw.available && gppRaw.timedOut && prevToolchain?.gppAvailable
          ? {
              available: true,
              version: prevToolchain.gppVersion,
              resolvedPath: undefined,
              error: undefined,
              timedOut: false,
            }
          : gppRaw;
      const gcc =
        !gccRaw.available && gccRaw.timedOut && prevToolchain?.gccAvailable
          ? {
              available: true,
              version: prevToolchain.gccVersion,
              resolvedPath: undefined,
              error: undefined,
              timedOut: false,
            }
          : gccRaw;
      const gdb =
        !gdbRaw.available && gdbRaw.timedOut && prevToolchain?.gdbAvailable
          ? {
              available: true,
              version: prevToolchain.gdbVersion,
              resolvedPath: undefined,
              error: undefined,
              timedOut: false,
            }
          : gdbRaw;

      if (!gppRaw.available) {
        console.warn(
          `[cpp-toolchain] g++ probe failed: ${gppRaw.error ?? 'unknown error'}${
            gpp.available ? ` (preserving previously verified g++ ${gpp.version ?? ''})` : ''
          }`
        );
      }
      if (!gccRaw.available) {
        console.warn(
          `[cpp-toolchain] gcc probe failed: ${gccRaw.error ?? 'unknown error'}${
            gcc.available ? ` (preserving previously verified gcc ${gcc.version ?? ''})` : ''
          }`
        );
      }
      if (!gdbRaw.available) {
        console.warn(
          `[cpp-toolchain] gdb probe failed: ${gdbRaw.error ?? 'unknown error'}${
            gdb.available ? ` (preserving previously verified gdb ${gdb.version ?? ''})` : ''
          }`
        );
      }

      lastGppProbeError = gpp.available ? undefined : gpp.error;
      lastGccProbeError = gcc.available ? undefined : gcc.error;

      const gppCmd = gpp.resolvedPath ?? 'g++';
      const gccCmd = gcc.resolvedPath ?? 'gcc';
      const flagsKey = `${gpp.available ? gpp.version ?? '1' : '0'}|${gcc.available ? gcc.version ?? '1' : '0'}`;

      if (cachedToolchainFlagsKey !== flagsKey || cachedStdcppExpSupported === null) {
        // Run flag probes sequentially so we don't spawn 5 concurrent cc1plus processes on 0.1 vCPU hosts.
        const stdcppExp = gpp.available ? await probeStdcppExpSupport(gppCmd) : false;
        const sarifGpp = gpp.available
          ? await probeGccFlagSupport(gppCmd, '-fdiagnostics-format=sarif-stderr', 'c++')
          : false;
        const sarifGcc =
          !gpp.available && gcc.available
            ? await probeGccFlagSupport(gccCmd, '-fdiagnostics-format=sarif-stderr', 'c')
            : false;
        const cpp26Ok = gpp.available
          ? await probeGccFlagSupport(gppCmd, '-std=c++26', 'c++')
          : false;
        const c23Ok = gcc.available ? await probeGccFlagSupport(gccCmd, '-std=c23', 'c') : false;
        const c2xOk =
          gcc.available && !c23Ok ? await probeGccFlagSupport(gccCmd, '-std=c2x', 'c') : false;

        cachedStdcppExpSupported = stdcppExp;
        cachedSarifStderrSupported = gpp.available ? sarifGpp : sarifGcc;
        cachedCpp26Supported = cpp26Ok;
        cachedC23Flag = c23Ok ? 'c23' : c2xOk ? 'c2x' : 'c17';
        cachedToolchainFlagsKey = flagsKey;
      }

      const mingwBinDir =
        detectMingwBinDir(gpp.resolvedPath, gcc.resolvedPath, gdb.resolvedPath) ??
        prevToolchain?.mingwBinDir;
      const sandboxDir = path.join(REPO_ROOT, 'sandbox');
      const winSandboxExe = path.join(sandboxDir, 'win32_sandbox.exe');
      const winSandboxCpp = path.join(sandboxDir, 'win32_sandbox.cpp');
      const unixSandboxSh = path.join(sandboxDir, 'unix_sandbox.sh');

      let sandboxAvailable = false;
      let sandboxBinaryPath: string | undefined;

      if (process.platform === 'win32') {
        if (fs.existsSync(winSandboxExe)) {
          sandboxAvailable = true;
          sandboxBinaryPath = winSandboxExe;
        } else if (fs.existsSync(winSandboxCpp) && gpp.available) {
          sandboxAvailable = true;
          sandboxBinaryPath = winSandboxExe;
        }
      } else if (fs.existsSync(unixSandboxSh)) {
        sandboxAvailable = true;
        sandboxBinaryPath = unixSandboxSh;
      }

      const info: CppToolchainInfo = {
        gppAvailable: gpp.available,
        gppVersion: gpp.version,
        gccAvailable: gcc.available,
        gccVersion: gcc.version,
        gdbAvailable: gdb.available,
        gdbVersion: gdb.version,
        gdbProbeError: gdb.available ? undefined : gdb.error,
        sandboxAvailable,
        sandboxBinaryPath,
        mingwBinDir,
      };

      cachedToolchainInfo = info;
      cachedToolchainTimestamp = Date.now();
      return info;
    } finally {
      detectingToolchainPromise = null;
    }
  })();

  return detectingToolchainPromise;
}

function normalizeRelativeFileName(name: string): string {
  const trimmed = (name || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!trimmed || path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) {
    throw new Error(`Invalid workspace file path: ${name}`);
  }
  const normalized = path.posix.normalize(trimmed);
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('\0')) {
    throw new Error(`Path traversal rejected: ${name}`);
  }
  return normalized;
}

function stripCommentsAndStrings(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < code.length && code[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '"' || ch === '\'') {
      const quote = ch;
      out += quote;
      i += 1;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += quote;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function definesMainFunction(code: string): boolean {
  const stripped = stripCommentsAndStrings(code);
  return /\b(?:int|auto|signed)\s+main\s*\(/.test(stripped);
}

function extractLocalIncludes(code: string): string[] {
  const stripped = stripCommentsAndStrings(code);
  // Restore #include "..." paths since stripCommentsAndStrings empties string contents
  const results: string[] = [];
  const lineCommentsStripped = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, '');
  const re = /^\s*#\s*include\s*"([^"]+)"/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(lineCommentsStripped)) !== null) {
    results.push(match[1].replace(/\\/g, '/'));
  }
  void stripped;
  return results;
}

/**
 * Resolves which translation units should be passed to `g++`/`gcc` based on build mode.
 * - `single`: entry file plus non-`main()` companion `.cpp`/`.c` files matching included local headers.
 * - `multi`: all `.cpp`/`.cc`/`.cxx` (or `.c` for C) files in the workspace.
 */
export function resolveTranslationUnits(
  files: WorkspaceFileInput[],
  entryFile: string,
  buildMode: BuildMode = 'single',
  isC = false
): string[] {
  const validExts = isC ? C_EXTS : CPP_EXTS;
  const normalizedMap = new Map<string, string>();
  for (const file of files) {
    const clean = normalizeRelativeFileName(file.name);
    normalizedMap.set(clean, file.content);
  }

  const cleanEntry = normalizeRelativeFileName(entryFile);
  if (!normalizedMap.has(cleanEntry)) {
    throw new Error(`Entry file '${entryFile}' not found in workspace files.`);
  }

  if (buildMode === 'multi') {
    const allUnits = Array.from(normalizedMap.keys()).filter((name) =>
      validExts.has(path.posix.extname(name).toLowerCase())
    );
    if (!allUnits.includes(cleanEntry)) {
      allUnits.unshift(cleanEntry);
    }
    return allUnits;
  }

  const selected = new Set<string>([cleanEntry]);
  const visitedHeaders = new Set<string>();
  const queue: string[] = [cleanEntry];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const content = normalizedMap.get(current);
    if (content === undefined) continue;

    const baseDir = path.posix.dirname(current);
    for (const inc of extractLocalIncludes(content)) {
      const candidateHeader =
        baseDir !== '.' ? path.posix.normalize(path.posix.join(baseDir, inc)) : path.posix.normalize(inc);
      const headerName = normalizedMap.has(candidateHeader)
        ? candidateHeader
        : normalizedMap.has(inc)
          ? inc
          : undefined;

      if (!headerName || visitedHeaders.has(headerName)) continue;
      visitedHeaders.add(headerName);
      queue.push(headerName);

      const headerStem = headerName.replace(/\.[^.]+$/, '');
      const headerBaseStem = path.posix.basename(headerStem);

      for (const [candidateFile, candidateContent] of normalizedMap.entries()) {
        if (selected.has(candidateFile)) continue;
        const ext = path.posix.extname(candidateFile).toLowerCase();
        if (!validExts.has(ext)) continue;

        const fileStem = candidateFile.replace(/\.[^.]+$/, '');
        const fileBaseStem = path.posix.basename(fileStem);
        if (fileStem === headerStem || fileBaseStem === headerBaseStem) {
          if (!definesMainFunction(candidateContent)) {
            selected.add(candidateFile);
            queue.push(candidateFile);
          }
        }
      }
    }
  }

  return Array.from(selected);
}

async function createEphemeralWorkDir(prefix = 'cpp-studio-'): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  if (process.platform !== 'win32') {
    await fs.promises.chmod(dir, 0o700);
  }
  return dir;
}

async function materializeWorkspace(workDir: string, files: WorkspaceFileInput[]): Promise<string[]> {
  const written: string[] = [];
  const rootResolved = path.resolve(workDir);

  for (const file of files) {
    const rel = normalizeRelativeFileName(file.name);
    const dest = path.resolve(rootResolved, rel);
    if (!dest.startsWith(rootResolved + path.sep)) {
      throw new Error(`Containment violation for '${file.name}'.`);
    }
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, file.content, 'utf8');
    written.push(rel);
  }
  return written;
}

export class CppSourceDirectiveError extends Error {
  readonly fileName: string;
  readonly line: number;
  readonly directive: string;

  constructor(fileName: string, line: number, directive: string, reason: string) {
    super(`Blocked unsafe ${directive} directive in '${fileName}' at line ${line}: ${reason}`);
    this.name = 'CppSourceDirectiveError';
    this.fileName = fileName;
    this.line = line;
    this.directive = directive;
  }
}

export function validateExtraFlags(flags: string[] | undefined): string[] {
  if (!flags || flags.length === 0) return [];
  const validated: string[] = [];
  for (const raw of flags) {
    const flag = typeof raw === 'string' ? raw.trim() : '';
    if (!flag || !ALLOWED_EXTRA_FLAGS.has(flag)) {
      throw new Error(`Disallowed compiler flag rejected: ${String(raw)}`);
    }
    validated.push(flag);
  }
  return validated;
}

function isUnsafeDirectivePath(rawTarget: string): string | null {
  const target = rawTarget.trim();
  if (!target) return 'empty path';
  if (target.includes('\0')) return 'null byte in path';
  if (target.startsWith('/') || target.startsWith('\\')) {
    return 'absolute paths are not permitted';
  }
  if (/^[a-zA-Z]:/.test(target)) {
    return 'drive-qualified paths are not permitted';
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(target)) {
    return 'parent-directory traversal (..) is not permitted';
  }
  return null;
}

function stripCppCommentsPreserveStrings(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : '';

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) i += 2;
      out += ' ';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const cur = source[i];
        out += cur;
        if (cur === '\\' && i + 1 < n) {
          out += source[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (cur === quote) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }

  return out;
}

function toLogicalLines(source: string): Array<{ line: number; text: string }> {
  const physicalLines = source.split(/\r?\n/);
  const logical: Array<{ line: number; text: string }> = [];
  let i = 0;
  while (i < physicalLines.length) {
    const startLine = i + 1;
    let combined = physicalLines[i];
    while (combined.endsWith('\\') && i + 1 < physicalLines.length) {
      combined = combined.slice(0, -1) + physicalLines[i + 1];
      i += 1;
    }
    logical.push({ line: startLine, text: combined });
    i += 1;
  }
  return logical;
}

/**
 * Scans C/C++/assembly workspace files prior to invoking GCC/G++/Cppcheck and rejects
 * `#include`, `#include_next`, `#embed`, `#import`, and `.incbin` directives referencing
 * absolute paths or parent-directory traversal (`..`).
 * Standard system headers (`<iostream>`, `<bits/stdc++.h>`, `<sys/types.h>`) and safe
 * relative workspace headers (`"helper.h"`, `"src/util.hpp"`) remain permitted.
 */
export function assertSafeCppSourceDirectives(files: WorkspaceFileInput[]): void {
  const ppDirectiveRe = /^\s*(?:#|%:|(?:\?\?=))\s*(include_next|include|embed|import)\b(.*)$/i;
  const incbinLineRe = /\.incbin\b/i;

  for (const file of files) {
    const content = file.content ?? '';
    if (!content) continue;
    const stripped = stripCppCommentsPreserveStrings(content);
    const logicalLines = toLogicalLines(stripped);

    for (const { line, text } of logicalLines) {
      const ppMatch = ppDirectiveRe.exec(text);
      if (ppMatch) {
        const directive = `#${ppMatch[1].toLowerCase()}`;
        const argPart = ppMatch[2].trim();
        const quoted = /^"([^"]*)"/.exec(argPart) ?? /^<([^>]*)>/.exec(argPart);
        if (quoted) {
          const target = quoted[1];
          const reason = isUnsafeDirectivePath(target);
          if (reason) {
            throw new CppSourceDirectiveError(file.name, line, directive, reason);
          }
        }
      }

      if (incbinLineRe.test(text)) {
        // Collapse adjacent unescaped C string literals before unescaping quotes so
        // `asm(".incbin " "\"/etc/passwd\"")` preserves the inner escaped quotes cleanly.
        const normalizedAsm = text
          .replace(/(?<!\\)"\s*"/g, '')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
        const incbinRe = /\.incbin\b([^\n;)]*)/gi;
        let m: RegExpExecArray | null;
        while ((m = incbinRe.exec(normalizedAsm)) !== null) {
          const rest = (m[1] ?? '').trim();
          const pathMatch = /^"([^"]*)"/.exec(rest) ?? /^'([^']*)'/.exec(rest) ?? /^([^\s,;]+)/.exec(rest);
          const target = (pathMatch ? pathMatch[1] : '').replace(/^["']+|["']+$/g, '');
          const reason = isUnsafeDirectivePath(target);
          if (reason) {
            throw new CppSourceDirectiveError(file.name, line, '.incbin', reason);
          }
        }
      }
    }
  }
}

async function ensureSecureCacheDir(dirPath: string): Promise<void> {
  await fs.promises.mkdir(dirPath, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    const stat = await fs.promises.lstat(dirPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error(`Unsafe cache directory (expected non-symlink directory): ${dirPath}`);
    }
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
      throw new Error(`Unsafe cache directory owner for ${dirPath}`);
    }
    if ((stat.mode & 0o077) !== 0) {
      await fs.promises.chmod(dirPath, 0o700);
      const verified = await fs.promises.lstat(dirPath);
      if ((verified.mode & 0o077) !== 0) {
        throw new Error(`Failed to enforce 0700 permissions on cache directory: ${dirPath}`);
      }
    }
  }
}

function touchPchEntry(key: string, dir: string): void {
  pchReadyDirs.delete(key);
  pchReadyDirs.set(key, dir);
}

function evictPchCacheIfNeeded(): void {
  while (pchReadyDirs.size > MAX_PCH_ENTRIES) {
    const oldest = pchReadyDirs.entries().next().value as [string, string] | undefined;
    if (!oldest) break;
    const [oldKey, oldDir] = oldest;
    pchReadyDirs.delete(oldKey);
    void removeTempDir(oldDir);
  }
}

function recordPchFailure(key: string): void {
  if (pchFailedKeys.size >= MAX_PCH_ENTRIES * 2) {
    const oldest = pchFailedKeys.values().next().value as string | undefined;
    if (oldest) pchFailedKeys.delete(oldest);
  }
  pchFailedKeys.add(key);
}

export function resolveStandard(standard: CppStandard | CStandard | undefined, isC: boolean): string {
  if (isC) {
    const chosen = standard && C_STANDARD_SET.has(standard as CStandard) ? standard : 'c17';
    if (chosen === 'c23' && cachedC23Flag) {
      return cachedC23Flag;
    }
    return chosen;
  }
  const chosen = standard && CPP_STANDARD_SET.has(standard as CppStandard) ? standard : 'c++23';
  if (chosen === 'c++26' && cachedCpp26Supported === false) {
    return 'c++23';
  }
  return chosen;
}

function getDiagnosticFormatArgs(): string[] {
  return cachedSarifStderrSupported ? ['-fdiagnostics-format=sarif-stderr'] : [];
}

function getCompilerPipelineArgs(): string[] {
  // On low-RAM cloud containers (512 MB), omitting -pipe avoids keeping cc1plus + as in memory simultaneously.
  return loadServerConfig().publicCloudMode ? [] : ['-pipe'];
}

function hasWorkspaceHeaderNamed(files: WorkspaceFileInput[], headerName: string): boolean {
  const lower = headerName.toLowerCase();
  return files.some((f) => path.posix.basename(f.name.replace(/\\/g, '/')).toLowerCase() === lower);
}

/**
 * Builds/reuses a precompiled `<iostream>` header (`.gch`) matching exact compiler version + flags
 * so repeated C++ compiles on constrained cloud CPUs skip re-parsing 30k+ stdlib header lines.
 */
async function ensureIostreamPchArgs(params: {
  compilerBin: 'g++' | 'gcc';
  compilerVersion: string;
  standard: string;
  debugSymbols: boolean;
  extraFlags: string[];
  files: WorkspaceFileInput[];
  mingwBinDir?: string;
}): Promise<string[]> {
  if (params.compilerBin !== 'g++' || params.debugSymbols || params.extraFlags.length > 0) {
    return [];
  }
  if (hasWorkspaceHeaderNamed(params.files, 'iostream')) {
    return [];
  }

  const key = crypto
    .createHash('sha256')
    .update(`${params.compilerVersion}|${params.standard}|-O0|-Wall|-Wextra`)
    .digest('hex')
    .slice(0, 16);

  if (pchFailedKeys.has(key)) return [];

  const cachedDir = pchReadyDirs.get(key);
  if (cachedDir && fs.existsSync(path.join(cachedDir, 'iostream.gch'))) {
    touchPchEntry(key, cachedDir);
    return ['-isystem', cachedDir];
  }

  let pending = pchInFlight.get(key);
  if (!pending) {
    pending = (async (): Promise<string | null> => {
      const pchDir = path.join(PCH_CACHE_DIR, key);
      const headerPath = path.join(pchDir, 'iostream');
      const gchPath = path.join(pchDir, 'iostream.gch');
      try {
        await ensureSecureCacheDir(PCH_CACHE_DIR);
        await fs.promises.mkdir(pchDir, { recursive: true, mode: 0o700 });
        if (!fs.existsSync(headerPath)) {
          await fs.promises.writeFile(headerPath, '#include_next <iostream>\n', 'utf8');
        }
        if (fs.existsSync(gchPath)) {
          touchPchEntry(key, pchDir);
          evictPchCacheIfNeeded();
          return pchDir;
        }
        const env = withToolchainPath(getMinimalRunnerEnv(), params.mingwBinDir);
        const res = await runCommand(
          'g++',
          [`-std=${params.standard}`, '-O0', '-Wall', '-Wextra', '-x', 'c++-header', headerPath, '-o', gchPath],
          { cwd: pchDir, env, timeoutMs: COMPILE_TIMEOUT_BUDGET_MS }
        );
        if (res.code === 0 && fs.existsSync(gchPath)) {
          touchPchEntry(key, pchDir);
          evictPchCacheIfNeeded();
          return pchDir;
        }
        recordPchFailure(key);
        return null;
      } catch {
        recordPchFailure(key);
        return null;
      } finally {
        pchInFlight.delete(key);
      }
    })();
    pchInFlight.set(key, pending);
  }

  const readyDir = await pending;
  return readyDir ? ['-isystem', readyDir] : [];
}

/**
 * Pre-warms toolchain detection and the default `c++23` `<iostream>` precompiled header on server boot.
 * On constrained public cloud containers (0.1 vCPU / 512 MB), defer PCH compilation slightly and run it
 * inside `compileSemaphore` so initial boot requests and `/api/capabilities` probes are not starved.
 */
export async function warmCppToolchain(): Promise<void> {
  const toolchain = await detectCppToolchain();
  if (!toolchain.gppAvailable) return;

  const buildPch = async () => {
    await compileSemaphore.run(() =>
      ensureIostreamPchArgs({
        compilerBin: 'g++',
        compilerVersion: toolchain.gppVersion ?? 'unknown',
        standard: 'c++23',
        debugSymbols: false,
        extraFlags: [],
        files: [],
        mingwBinDir: toolchain.mingwBinDir,
      })
    );
  };

  if (loadServerConfig().publicCloudMode) {
    const timer = setTimeout(() => {
      void buildPch().catch(() => {});
    }, 5_000);
    timer.unref();
    return;
  }

  await buildPch();
}

function formatDiagnosticsAsStderr(diagnostics: CompilerDiagnostic[]): string {
  return diagnostics
    .map((d) => {
      const loc = d.fileName ? `${d.fileName}:${d.line}:${d.column}: ` : '';
      return `${loc}${d.severity}: ${d.message}`;
    })
    .join('\n');
}

function computeCompileCacheKey(params: {
  compilerVersion: string;
  isC: boolean;
  standard: string;
  buildMode: BuildMode;
  debugSymbols: boolean;
  unbufferedStdout: boolean;
  extraFlags: string[];
  entryFile: string;
  files: WorkspaceFileInput[];
}): string {
  const hash = crypto.createHash('sha256');
  const sortedFiles = [...params.files]
    .map((f) => [normalizeRelativeFileName(f.name), f.content] as const)
    .sort(([a], [b]) => a.localeCompare(b));

  hash.update(
    JSON.stringify({
      compilerVersion: params.compilerVersion,
      isC: params.isC,
      standard: params.standard,
      buildMode: params.buildMode,
      debugSymbols: params.debugSymbols,
      unbufferedStdout: params.unbufferedStdout,
      extraFlags: params.extraFlags,
      entryFile: normalizeRelativeFileName(params.entryFile),
      files: sortedFiles,
    })
  );
  return hash.digest('hex');
}

function touchCacheEntry(entry: CacheEntry): void {
  binaryCache.delete(entry.key);
  binaryCache.set(entry.key, entry);
}

function evictCacheIfNeeded(): void {
  while (binaryCache.size > MAX_CACHE_ENTRIES) {
    const oldest = binaryCache.values().next().value as CacheEntry | undefined;
    if (!oldest) break;
    binaryCache.delete(oldest.key);
    if (oldest.inUse === 0) {
      fs.promises.unlink(oldest.binaryPath).catch(() => {});
    }
  }
}

export async function clearCompileCache(): Promise<void> {
  for (const entry of binaryCache.values()) {
    if (entry.inUse === 0) {
      await fs.promises.unlink(entry.binaryPath).catch(() => {});
    }
  }
  binaryCache.clear();
}

/**
 * Compiles C/C++ workspace files into an executable binary using an ephemeral `0700`
 * temp directory and an LRU SHA-256 binary cache (up to 20 binaries).
 * Note: `cleanup()` removes the per-run temp source/cwd directory WITHOUT deleting cached binaries.
 */
export async function compileCpp(options: CompileOptions): Promise<CompileOutput> {
  const startedAt = Date.now();
  let toolchain = await detectCppToolchain();
  const isC = Boolean(options.isC);
  const compilerBin = isC ? 'gcc' : 'g++';

  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    toolchain = await detectCppToolchain(true);
  }
  const compilerVersion = (isC ? toolchain.gccVersion : toolchain.gppVersion) ?? 'unknown';

  const workDir = await createEphemeralWorkDir('cpp-studio-run-');
  const cleanupWorkDirOnly = async () => {
    await removeTempDir(workDir);
  };

  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    const probeErr = isC ? lastGccProbeError : lastGppProbeError;
    const detail = probeErr ? ` (${probeErr})` : '';
    const msg = `${compilerBin} compiler is not available on this host${detail}.`;
    return {
      success: false,
      workDir,
      diagnostics: [
        {
          severity: 'error',
          message: msg,
          line: 1,
          column: 1,
          source: 'gcc',
        },
      ],
      rawStderr: msg,
      compileTimeMs: Date.now() - startedAt,
      cached: false,
      cleanup: cleanupWorkDirOnly,
    };
  }

  const standard = resolveStandard(options.standard, isC);
  const buildMode: BuildMode = options.buildMode ?? 'single';
  const debugSymbols = Boolean(options.debugSymbols);
  const unbufferedStdout = Boolean(options.unbufferedStdout);
  const extraFlags = validateExtraFlags(options.extraFlags);

  try {
    try {
      assertSafeCppSourceDirectives(options.files);
    } catch (err) {
      if (err instanceof CppSourceDirectiveError) {
        await cleanupWorkDirOnly();
        return {
          success: false,
          workDir,
          diagnostics: [
            {
              fileName: err.fileName,
              severity: 'error',
              message: err.message,
              line: err.line,
              column: 1,
              ruleId: 'security/unsafe-directive',
              source: 'gcc',
            },
          ],
          rawStderr: err.message,
          compileTimeMs: Date.now() - startedAt,
          cached: false,
          cleanup: cleanupWorkDirOnly,
        };
      }
      throw err;
    }

    await materializeWorkspace(workDir, options.files);

    const cacheKey = computeCompileCacheKey({
      compilerVersion,
      isC,
      standard,
      buildMode,
      debugSymbols,
      unbufferedStdout,
      extraFlags,
      entryFile: options.entryFile,
      files: options.files,
    });

    const existing = binaryCache.get(cacheKey);
    if (existing && fs.existsSync(existing.binaryPath)) {
      touchCacheEntry(existing);
      existing.inUse += 1;
      let cleaned = false;
      return {
        success: true,
        binaryPath: existing.binaryPath,
        workDir,
        diagnostics: [],
        rawStderr: '',
        compileTimeMs: Date.now() - startedAt,
        cached: true,
        cleanup: async () => {
          if (cleaned) return;
          cleaned = true;
          existing.inUse = Math.max(0, existing.inUse - 1);
          if (!binaryCache.has(existing.key) && existing.inUse === 0) {
            await fs.promises.unlink(existing.binaryPath).catch(() => {});
          }
          await cleanupWorkDirOnly();
        },
      };
    }

    // Ensure cache directory exists with verified 0700 permissions and ownership.
    await ensureSecureCacheDir(BIN_CACHE_DIR);

    const exeExt = process.platform === 'win32' ? '.exe' : '.out';
    const cachedBinaryPath = path.join(BIN_CACHE_DIR, `${cacheKey}${exeExt}`);

    const runCompile = async () => {
      const tuRelPaths = resolveTranslationUnits(options.files, options.entryFile, buildMode, isC);
      const tuFullPaths = tuRelPaths.map((rel) => path.resolve(workDir, rel));

      if (unbufferedStdout) {
        const helperName = isC ? '_studio_unbuffered_io.c' : '_studio_unbuffered_io.cpp';
        const helperPath = path.join(workDir, helperName);
        const helperCode = isC
          ? `#include <stdio.h>\n__attribute__((constructor)) static void _studio_unbuf(void) { setvbuf(stdout, NULL, _IONBF, 0); setvbuf(stderr, NULL, _IONBF, 0); }\n`
          : `#include <cstdio>\n__attribute__((constructor)) static void _studio_unbuf(void) { std::setvbuf(stdout, nullptr, _IONBF, 0); std::setvbuf(stderr, nullptr, _IONBF, 0); }\n`;
        await fs.promises.writeFile(helperPath, helperCode, 'utf8');
        tuFullPaths.push(helperPath);
      }

      const tempOutPath = path.join(
        BIN_CACHE_DIR,
        `${cacheKey}.${crypto.randomBytes(4).toString('hex')}${exeExt}`
      );

      const linkArgs: string[] =
        !isC &&
        (standard === 'c++23' || standard === 'c++26') &&
        cachedStdcppExpSupported
          ? ['-lstdc++exp']
          : [];

      const pchArgs = await ensureIostreamPchArgs({
        compilerBin,
        compilerVersion,
        standard,
        debugSymbols,
        extraFlags,
        files: options.files,
        mingwBinDir: toolchain.mingwBinDir,
      });

      try {
        const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
        const buildArgs = (includePch: boolean, includeSarif: boolean): string[] => [
          `-std=${standard}`,
          debugSymbols ? '-g' : '-O0',
          ...(debugSymbols ? ['-O0'] : []),
          ...getCompilerPipelineArgs(),
          '-Wall',
          '-Wextra',
          ...(includeSarif ? getDiagnosticFormatArgs() : []),
          `-I${workDir}`,
          ...(includePch ? pchArgs : []),
          ...extraFlags,
          ...tuFullPaths,
          ...linkArgs,
          '-o',
          tempOutPath,
        ];

        const compileDeadline = Date.now() + COMPILE_TIMEOUT_BUDGET_MS;
        const remainingBudgetMs = () => Math.max(0, compileDeadline - Date.now());

        let res = await runCommand(compilerBin, buildArgs(true, true), {
          cwd: workDir,
          env,
          timeoutMs: Math.max(MIN_RETRY_BUDGET_MS, remainingBudgetMs()),
        });

        let combinedRaw = [res.stderr, res.stdout].filter(Boolean).join('\n');
        let diagnostics = parseSarifOutput(combinedRaw, workDir);
        let sanitizedStderr = sanitizeCompilerStderr(combinedRaw, workDir);
        let hasErrors = diagnostics.some((d) => d.severity === 'error');

        // GCC 16.2.0 silently drops the entire SARIF document (emitting only "\n") for
        // certain diagnostics involving precompiled headers (e.g. `cout >> "out";` with iostream.gch).
        // Keep PCH on the fast path, and retry without PCH within the remaining compile timeout budget.
        if (
          res.code !== 0 &&
          res.code !== 124 &&
          !hasErrors &&
          pchArgs.length > 0 &&
          remainingBudgetMs() >= MIN_RETRY_BUDGET_MS
        ) {
          const retryRes = await runCommand(compilerBin, buildArgs(false, true), {
            cwd: workDir,
            env,
            timeoutMs: remainingBudgetMs(),
          });
          const retryRaw = [retryRes.stderr, retryRes.stdout].filter(Boolean).join('\n');
          const retryDiags = parseSarifOutput(retryRaw, workDir);
          const retrySanitized = sanitizeCompilerStderr(retryRaw, workDir);
          res = retryRes;
          combinedRaw = retryRaw;
          diagnostics = retryDiags;
          sanitizedStderr = retrySanitized;
          hasErrors = diagnostics.some((d) => d.severity === 'error');
        }

        // Secondary safeguard: if SARIF still produced no error diagnostics on failure, re-run with plain stderr
        // within the same overall timeout budget.
        if (
          res.code !== 0 &&
          res.code !== 124 &&
          !hasErrors &&
          cachedSarifStderrSupported &&
          remainingBudgetMs() >= MIN_RETRY_BUDGET_MS
        ) {
          const plainRes = await runCommand(compilerBin, buildArgs(false, false), {
            cwd: workDir,
            env,
            timeoutMs: remainingBudgetMs(),
          });
          const plainRaw = [plainRes.stderr, plainRes.stdout].filter(Boolean).join('\n');
          const plainDiags = parseSarifOutput(plainRaw, workDir);
          if (plainDiags.length > 0) {
            diagnostics = plainDiags;
            sanitizedStderr = sanitizeCompilerStderr(plainRaw, workDir);
            hasErrors = diagnostics.some((d) => d.severity === 'error');
          }
        }

        const ok = res.code === 0 && !hasErrors && fs.existsSync(tempOutPath);

        if (ok) {
          try {
            await fs.promises.rename(tempOutPath, cachedBinaryPath);
          } catch {
            await fs.promises.copyFile(tempOutPath, cachedBinaryPath);
            await fs.promises.unlink(tempOutPath).catch(() => {});
          }
          return { ok: true, binaryPath: cachedBinaryPath, diagnostics, rawStderr: sanitizedStderr };
        }

        await fs.promises.unlink(tempOutPath).catch(() => {});
        if (diagnostics.length === 0) {
          const plainFallback = stripSarifBlobs(sanitizedStderr);
          if (plainFallback) {
            diagnostics.push({
              severity: 'error',
              message: plainFallback,
              line: 1,
              column: 1,
              source: 'gcc',
            });
          } else {
            diagnostics.push({
              severity: 'error',
              message: `Compilation failed with exit code ${res.code} without diagnostic output.`,
              line: 1,
              column: 1,
              source: 'gcc',
            });
          }
        }
        return { ok: false, diagnostics, rawStderr: sanitizedStderr };
      } catch (err) {
        await fs.promises.unlink(tempOutPath).catch(() => {});
        throw err;
      }
    };

    let compilePromise = pendingCompiles.get(cacheKey);
    if (!compilePromise) {
      compilePromise = runCompile().finally(() => {
        pendingCompiles.delete(cacheKey);
      });
      pendingCompiles.set(cacheKey, compilePromise);
    }

    const outcome = await compilePromise;
    const compileTimeMs = Date.now() - startedAt;

    if (!outcome.ok || !outcome.binaryPath) {
      await cleanupWorkDirOnly();
      return {
        success: false,
        workDir,
        diagnostics: outcome.diagnostics,
        rawStderr: outcome.rawStderr || formatDiagnosticsAsStderr(outcome.diagnostics),
        compileTimeMs,
        cached: false,
        cleanup: cleanupWorkDirOnly,
      };
    }

    const cacheEntry: CacheEntry = binaryCache.get(cacheKey) ?? {
      key: cacheKey,
      binaryPath: outcome.binaryPath,
      inUse: 0,
    };
    cacheEntry.inUse += 1;
    touchCacheEntry(cacheEntry);
    evictCacheIfNeeded();

    let cleaned = false;
    return {
      success: true,
      binaryPath: outcome.binaryPath,
      workDir,
      diagnostics: outcome.diagnostics,
      rawStderr: outcome.rawStderr,
      compileTimeMs,
      cached: false,
      cleanup: async () => {
        if (cleaned) return;
        cleaned = true;
        cacheEntry.inUse = Math.max(0, cacheEntry.inUse - 1);
        if (!binaryCache.has(cacheEntry.key) && cacheEntry.inUse === 0) {
          await fs.promises.unlink(cacheEntry.binaryPath).catch(() => {});
        }
        await cleanupWorkDirOnly();
      },
    };
  } catch (err) {
    await cleanupWorkDirOnly();
    throw err;
  }
}

/**
 * Runs fast `-fsyntax-only` SARIF 2.1.0 checking via `g++`/`gcc`.
 */
export async function checkGccSyntax(options: SyntaxCheckOptions): Promise<SyntaxCheckOutput> {
  const startedAt = Date.now();
  let toolchain = await detectCppToolchain();
  const isC = Boolean(options.isC);
  const compilerBin = isC ? 'gcc' : 'g++';

  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    toolchain = await detectCppToolchain(true);
  }

  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    const probeErr = isC ? lastGccProbeError : lastGppProbeError;
    const detail = probeErr ? ` (${probeErr})` : '';
    const msg = `${compilerBin} compiler is not available on this host${detail}.`;
    return {
      success: false,
      diagnostics: [
        {
          severity: 'error',
          message: msg,
          line: 1,
          column: 1,
          source: 'gcc',
        },
      ],
      rawStderr: msg,
      checkTimeMs: Date.now() - startedAt,
    };
  }

  const workDir = await createEphemeralWorkDir('cpp-studio-check-');
  try {
    try {
      assertSafeCppSourceDirectives(options.files);
    } catch (err) {
      if (err instanceof CppSourceDirectiveError) {
        return {
          success: false,
          diagnostics: [
            {
              fileName: err.fileName,
              severity: 'error',
              message: err.message,
              line: err.line,
              column: 1,
              ruleId: 'security/unsafe-directive',
              source: 'gcc',
            },
          ],
          rawStderr: err.message,
          checkTimeMs: Date.now() - startedAt,
        };
      }
      throw err;
    }

    await materializeWorkspace(workDir, options.files);
    const standard = resolveStandard(options.standard, isC);
    const tuRelPaths = resolveTranslationUnits(
      options.files,
      options.entryFile,
      options.buildMode ?? 'single',
      isC
    );
    const tuFullPaths = tuRelPaths.map((rel) => path.resolve(workDir, rel));

    const pchArgs = await ensureIostreamPchArgs({
      compilerBin,
      compilerVersion: (isC ? toolchain.gccVersion : toolchain.gppVersion) ?? 'unknown',
      standard,
      debugSymbols: false,
      extraFlags: [],
      files: options.files,
      mingwBinDir: toolchain.mingwBinDir,
    });

    const buildSyntaxArgs = (includePch: boolean, includeSarif: boolean): string[] => [
      `-std=${standard}`,
      '-fsyntax-only',
      '-Wall',
      '-Wextra',
      ...(includeSarif ? getDiagnosticFormatArgs() : []),
      `-I${workDir}`,
      ...(includePch ? pchArgs : []),
      ...tuFullPaths,
    ];

    const syntaxDeadline = Date.now() + SYNTAX_TIMEOUT_BUDGET_MS;
    const remainingBudgetMs = () => Math.max(0, syntaxDeadline - Date.now());

    const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
    let res = await runCommand(compilerBin, buildSyntaxArgs(true, true), {
      cwd: workDir,
      env,
      timeoutMs: Math.max(MIN_RETRY_BUDGET_MS, remainingBudgetMs()),
    });

    let combinedRaw = [res.stderr, res.stdout].filter(Boolean).join('\n');
    let diagnostics = parseSarifOutput(combinedRaw, workDir);
    let rawStderr = sanitizeCompilerStderr(combinedRaw, workDir);
    let hasErrors = diagnostics.some((d) => d.severity === 'error');

    // Mirror compileCpp(): retry without PCH within the overall timeout budget.
    if (
      res.code !== 0 &&
      res.code !== 124 &&
      !hasErrors &&
      pchArgs.length > 0 &&
      remainingBudgetMs() >= MIN_RETRY_BUDGET_MS
    ) {
      const retryRes = await runCommand(compilerBin, buildSyntaxArgs(false, true), {
        cwd: workDir,
        env,
        timeoutMs: remainingBudgetMs(),
      });
      const retryRaw = [retryRes.stderr, retryRes.stdout].filter(Boolean).join('\n');
      res = retryRes;
      combinedRaw = retryRaw;
      diagnostics = parseSarifOutput(retryRaw, workDir);
      rawStderr = sanitizeCompilerStderr(retryRaw, workDir);
      hasErrors = diagnostics.some((d) => d.severity === 'error');
    }

    if (
      res.code !== 0 &&
      res.code !== 124 &&
      !hasErrors &&
      cachedSarifStderrSupported &&
      remainingBudgetMs() >= MIN_RETRY_BUDGET_MS
    ) {
      const plainRes = await runCommand(compilerBin, buildSyntaxArgs(false, false), {
        cwd: workDir,
        env,
        timeoutMs: remainingBudgetMs(),
      });
      const plainRaw = [plainRes.stderr, plainRes.stdout].filter(Boolean).join('\n');
      const plainDiags = parseSarifOutput(plainRaw, workDir);
      if (plainDiags.length > 0) {
        diagnostics = plainDiags;
        rawStderr = sanitizeCompilerStderr(plainRaw, workDir);
        hasErrors = diagnostics.some((d) => d.severity === 'error');
      }
    }

    return {
      success: res.code === 0 && !hasErrors,
      diagnostics,
      rawStderr,
      checkTimeMs: Date.now() - startedAt,
    };
  } finally {
    await removeTempDir(workDir);
  }
}

function isAsmDirectiveLine(trimmed: string): boolean {
  if (!trimmed) return true;
  if (trimmed.startsWith('.')) return true;
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) return true;
  return false;
}

function parseDwarfFileDirective(trimmed: string): { id: number; path: string } | null {
  // Matches both `.file 1 "path"` and DWARF-5 `.file 0 "dir" "file"`
  const twoPart = trimmed.match(/^\.file\s+(\d+)\s+"([^"]*)"\s+"([^"]*)"/);
  if (twoPart) {
    const id = Number.parseInt(twoPart[1], 10);
    const combined = twoPart[3].includes('/') || twoPart[3].includes('\\') || /^[a-zA-Z]:/.test(twoPart[3])
      ? twoPart[3]
      : `${twoPart[2].replace(/\/+$/, '')}/${twoPart[3]}`;
    return { id, path: combined };
  }
  const onePart = trimmed.match(/^\.file\s+(\d+)\s+"([^"]*)"/);
  if (onePart) {
    return { id: Number.parseInt(onePart[1], 10), path: onePart[2] };
  }
  return null;
}

function parseIntelAsmWithLoc(
  rawAsm: string,
  workDir: string,
  workspaceFiles: Set<string>
): { asmLines: AsmLine[]; sanitizedAsm: string } {
  const sanitizedAsm = sanitizeDiagnosticText(rawAsm, workDir);
  const rawLines = rawAsm.split(/\r?\n/);
  const sanitizedLines = sanitizedAsm.split(/\r?\n/);

  const fileIdMap = new Map<number, { isWorkspace: boolean; fileName: string }>();
  let activeLine: number | undefined;
  let activeFile: string | undefined;

  const asmLines: AsmLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    const cleanText = sanitizedLines[i] ?? sanitizeDiagnosticText(rawLine, workDir);
    const trimmed = rawLine.trim();

    const fileDir = parseDwarfFileDirective(trimmed);
    if (fileDir) {
      const sanitizedFile = sanitizeDiagnosticPath(fileDir.path, workDir) ?? path.posix.basename(fileDir.path.replace(/\\/g, '/'));
      const normRaw = fileDir.path.replace(/\\/g, '/').toLowerCase();
      const normWork = workDir.replace(/\\/g, '/').toLowerCase();
      const isWorkspace =
        normRaw.startsWith(normWork + '/') ||
        workspaceFiles.has(sanitizedFile.toLowerCase());
      fileIdMap.set(fileDir.id, { isWorkspace, fileName: sanitizedFile });
    }

    const locMatch = trimmed.match(/^\.loc\s+(\d+)\s+(\d+)(?:\s+(\d+))?/);
    if (locMatch) {
      const fileId = Number.parseInt(locMatch[1], 10);
      const lineNum = Number.parseInt(locMatch[2], 10);
      const mappedFile = fileIdMap.get(fileId);
      if (mappedFile?.isWorkspace && lineNum > 0) {
        activeLine = lineNum;
        activeFile = mappedFile.fileName;
      } else {
        activeLine = undefined;
        activeFile = mappedFile?.fileName;
      }
    } else if (/^\.(?:cfi_endproc|seh_endproc|text|data|section)\b/.test(trimmed)) {
      activeLine = undefined;
    }

    const directive = isAsmDirectiveLine(trimmed);
    const isCommentOnly = trimmed.startsWith('#') || trimmed.startsWith('//');

    asmLines.push({
      text: cleanText,
      sourceLine: !directive && !isCommentOnly ? activeLine : undefined,
      sourceFile: !directive && !isCommentOnly ? activeFile : undefined,
      isDirective: directive,
    });
  }

  return { asmLines, sanitizedAsm };
}

/**
 * Generates Intel-syntax x86_64 assembly (`-S -masm=intel -g1 -fverbose-asm`) with `.loc`
 * source-line mappings for Godbolt-style bidirectional highlighting.
 */
export async function generateAssembly(options: AssemblyOptions): Promise<AssemblyResult> {
  const isC = Boolean(options.isC);
  let toolchain = await detectCppToolchain();
  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    toolchain = await detectCppToolchain(true);
  }
  const standard = resolveStandard(options.standard, isC) as CppStandard | CStandard;
  const optimization: 'O0' | 'O2' = options.optimization === 'O2' ? 'O2' : 'O0';
  const compilerBin = isC ? 'gcc' : 'g++';

  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    const probeErr = isC ? lastGccProbeError : lastGppProbeError;
    const detail = probeErr ? ` (${probeErr})` : '';
    return {
      success: false,
      asmLines: [],
      rawAsm: '',
      standard,
      optimization,
      error: `${compilerBin} compiler is not available on this host${detail}.`,
    };
  }

  try {
    assertSafeCppSourceDirectives(options.files);
  } catch (err) {
    if (err instanceof CppSourceDirectiveError) {
      return {
        success: false,
        asmLines: [],
        rawAsm: '',
        standard,
        optimization,
        error: err.message,
      };
    }
    throw err;
  }

  const workDir = await createEphemeralWorkDir('cpp-studio-asm-');
  try {
    const written = await materializeWorkspace(workDir, options.files);
    const cleanEntry = normalizeRelativeFileName(options.entryFile);
    const entryPath = path.resolve(workDir, cleanEntry);
    const asmPath = path.join(workDir, 'output.s');

    const args = [
      `-std=${standard}`,
      `-${optimization}`,
      '-g1',
      '-S',
      '-masm=intel',
      '-fverbose-asm',
      ...getDiagnosticFormatArgs(),
      `-I${workDir}`,
      entryPath,
      '-o',
      asmPath,
    ];

    const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
    const res = await runCommand(compilerBin, args, {
      cwd: workDir,
      env,
      timeoutMs: 25_000,
    });

    if (res.code !== 0 || !fs.existsSync(asmPath)) {
      const diagnostics = parseSarifOutput(res.stderr, workDir);
      const errMsg =
        diagnostics.length > 0
          ? formatDiagnosticsAsStderr(diagnostics)
          : sanitizeCompilerStderr(res.stderr, workDir) || 'Assembly generation failed.';
      return {
        success: false,
        asmLines: [],
        rawAsm: '',
        standard,
        optimization,
        error: errMsg,
      };
    }

    const rawAsm = await fs.promises.readFile(asmPath, 'utf8');
    const workspaceSet = new Set(written.map((w) => w.toLowerCase()));
    const { asmLines, sanitizedAsm } = parseIntelAsmWithLoc(rawAsm, workDir, workspaceSet);

    return {
      success: true,
      asmLines,
      rawAsm: sanitizedAsm,
      standard,
      optimization,
    };
  } finally {
    await removeTempDir(workDir);
  }
}
