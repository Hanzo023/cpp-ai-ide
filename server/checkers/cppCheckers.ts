import fs from 'node:fs';
import path from 'node:path';
import type {
  CheckerCapability,
  CompilerDiagnostic,
  CppStandard,
  CStandard,
  DiagnosticSeverity,
} from '../../shared/types';
import type { CppToolchainInfo, SyntaxCheckOptions } from '../../shared/serverContracts';
import {
  ASAN_RUNTIME_OPTIONS,
  UBSAN_RUNTIME_OPTIONS,
} from '../../shared/compilerFlags';
import {
  assertSafeCppSourceDirectives,
  CppSourceDirectiveError,
  detectCppToolchain,
  withToolchainPath,
} from '../cpp/gccRunner';
import { parseSarifOutput, sanitizeDiagnosticText } from '../cpp/sarifParser';
import {
  createIsolatedTempDir,
  getMinimalRunnerEnv,
  materializeFilesToTempDir,
  removeTempDir,
  runBoundedProcess,
} from '../runners/processHelpers';

export interface CppCheckerCapabilities {
  cppcheck: CheckerCapability;
  fanalyzer: CheckerCapability;
  ccache: CheckerCapability;
  asan: CheckerCapability;
  ubsan: CheckerCapability;
  tsan: CheckerCapability;
}

const CAP_TTL_MS = 60_000;
let cachedCppCheckers: { value: CppCheckerCapabilities; expiresAt: number } | null = null;

/**
 * Strict warning flags added when `strictMode` is enabled for C/C++ checks.
 */
export function getStrictCppFlags(isC = false): string[] {
  const flags = ['-Wpedantic', '-Wconversion', '-Wshadow'];
  if (!isC) {
    flags.push('-Wnon-virtual-dtor');
  }
  return flags;
}

function mapCppcheckSeverity(raw: string): DiagnosticSeverity {
  const lower = raw.toLowerCase();
  if (lower === 'error') return 'error';
  if (lower === 'warning') return 'warning';
  if (lower === 'style' || lower === 'performance' || lower === 'portability') return 'info';
  return 'hint';
}

function sanitizeFilePath(rawPath: string, workDir: string, fallback: string): string {
  if (!rawPath) return fallback;
  const normalizedWork = workDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalizedRaw = rawPath.replace(/\\/g, '/');
  if (normalizedWork && normalizedRaw.toLowerCase().startsWith(normalizedWork.toLowerCase() + '/')) {
    return normalizedRaw.slice(normalizedWork.length + 1);
  }
  if (normalizedWork && normalizedRaw.toLowerCase() === normalizedWork.toLowerCase()) {
    return fallback;
  }
  return path.posix.basename(normalizedRaw) || fallback;
}

async function probeBinaryWithVersion(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  extract: (out: string) => string | null
): Promise<CheckerCapability> {
  try {
    const res = await runBoundedProcess({
      command: bin,
      args,
      cwd: process.cwd(),
      env: env as Record<string, string>,
      timeoutMs: 4_000,
      maxOutputBytes: 64 * 1024,
    });
    if (res.exitCode !== 0) {
      return { available: false, note: `${bin} exited with code ${res.exitCode}` };
    }
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    const version = extract(combined) ?? undefined;
    return { available: true, binary: bin, version };
  } catch {
    return { available: false, note: `${bin} not found in PATH` };
  }
}

/**
 * Performs a real tiny compile+link probe for a GCC sanitizer (`address`, `undefined`, `thread`).
 * On Windows MinGW-W64 where `-lasan`/`-lubsan`/`-ltsan` are absent, this honestly returns `false`.
 */
async function probeSanitizerLink(
  compilerBin: string,
  sanitizer: 'address' | 'undefined' | 'thread',
  env: NodeJS.ProcessEnv
): Promise<CheckerCapability> {
  const workDir = await createIsolatedTempDir(`cpp-studio-san-${sanitizer}-`);
  try {
    const srcPath = path.join(workDir, 'probe.cpp');
    const outPath = path.join(workDir, process.platform === 'win32' ? 'probe.exe' : 'probe.out');
    await fs.promises.writeFile(srcPath, 'int main() { return 0; }\n', 'utf8');

    const res = await runBoundedProcess({
      command: compilerBin,
      args: [`-fsanitize=${sanitizer}`, srcPath, '-o', outPath],
      cwd: workDir,
      env: env as Record<string, string>,
      timeoutMs: 8_000,
      maxOutputBytes: 64 * 1024,
    });

    if (res.exitCode === 0 && fs.existsSync(outPath)) {
      // Also verify the compiled sanitizer binary actually executes under container-safe
      // runtime options (e.g. catches missing libasan.so or blocked shadow-memory mmap on Linux).
      const runEnv: Record<string, string> = {
        ...(env as Record<string, string>),
        ...(sanitizer === 'address' ? { ASAN_OPTIONS: ASAN_RUNTIME_OPTIONS } : {}),
        ...(sanitizer === 'undefined' ? { UBSAN_OPTIONS: UBSAN_RUNTIME_OPTIONS } : {}),
      };
      const execRes = await runBoundedProcess({
        command: outPath,
        args: [],
        cwd: workDir,
        env: runEnv,
        timeoutMs: 4_000,
        maxOutputBytes: 32 * 1024,
      });

      if (execRes.exitCode === 0 && !execRes.timedOut) {
        return {
          available: true,
          binary: compilerBin,
          note: `-fsanitize=${sanitizer} compile and runtime probe succeeded`,
        };
      }

      const runErr = sanitizeDiagnosticText(`${execRes.stderr}\n${execRes.stdout}`, workDir)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);

      return {
        available: false,
        note: runErr
          ? `-fsanitize=${sanitizer} runtime unavailable: ${runErr.slice(0, 120)}`
          : `-fsanitize=${sanitizer} runtime probe failed (exit ${execRes.exitCode})`,
      };
    }

    const firstErr = sanitizeDiagnosticText(`${res.stderr}\n${res.stdout}`, workDir)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);

    return {
      available: false,
      note: firstErr
        ? `-fsanitize=${sanitizer} unavailable: ${firstErr.slice(0, 120)}`
        : `-fsanitize=${sanitizer} link probe failed (exit ${res.exitCode})`,
    };
  } catch (err) {
    return {
      available: false,
      note: `-fsanitize=${sanitizer} probe error: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    await removeTempDir(workDir);
  }
}

async function probeFanalyzerSupport(
  compilerBin: string,
  env: NodeJS.ProcessEnv
): Promise<CheckerCapability> {
  const workDir = await createIsolatedTempDir('cpp-studio-fanalyzer-');
  try {
    const srcPath = path.join(workDir, 'probe.c');
    await fs.promises.writeFile(srcPath, 'int main(void) { return 0; }\n', 'utf8');
    const res = await runBoundedProcess({
      command: compilerBin,
      args: ['-fanalyzer', '-fsyntax-only', srcPath],
      cwd: workDir,
      env: env as Record<string, string>,
      timeoutMs: 6_000,
      maxOutputBytes: 64 * 1024,
    });
    if (res.exitCode === 0) {
      return { available: true, binary: compilerBin, note: 'GCC -fanalyzer supported' };
    }
    return { available: false, note: 'GCC -fanalyzer not supported on this host' };
  } catch {
    return { available: false, note: 'GCC -fanalyzer probe failed' };
  } finally {
    await removeTempDir(workDir);
  }
}

/**
 * Probes host C/C++ static analysis & sanitizer capabilities (`cppcheck`, `fanalyzer`,
 * `ccache`, `asan`, `ubsan`, `tsan`). Cached for 60s unless `forceRefresh` is true.
 */
export async function probeCppCheckers(
  forceRefresh = false,
  preProbedToolchain?: CppToolchainInfo
): Promise<CppCheckerCapabilities> {
  if (!forceRefresh && cachedCppCheckers && Date.now() < cachedCppCheckers.expiresAt) {
    return cachedCppCheckers.value;
  }

  // Reuse an already-probed toolchain snapshot so callers don't double-probe gdb when forceRefresh is true.
  const toolchain = preProbedToolchain ?? (await detectCppToolchain(false));
  const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);

  const ccacheEnv: NodeJS.ProcessEnv = {
    ...env,
    CCACHE_DISABLE: '1',
    ...(process.env.LOCALAPPDATA ? { LOCALAPPDATA: process.env.LOCALAPPDATA } : {}),
  };

  const [cppcheck, ccache] = await Promise.all([
    probeBinaryWithVersion('cppcheck', ['--version'], env, (out) => {
      const m = /Cppcheck\s+([^\s]+)/i.exec(out);
      return m?.[1] ?? (out.split(/\r?\n/)[0] || null);
    }),
    probeBinaryWithVersion('ccache', ['--version'], ccacheEnv, (out) => {
      const m = /ccache\s+version\s+([^\s]+)/i.exec(out);
      return m?.[1] ?? (out.split(/\r?\n/)[0] || null);
    }),
  ]);

  let fanalyzer: CheckerCapability = { available: false, note: 'GCC not available' };
  let asan: CheckerCapability = { available: false, note: 'g++ not available' };
  let ubsan: CheckerCapability = { available: false, note: 'g++ not available' };
  let tsan: CheckerCapability = { available: false, note: 'g++ not available' };

  if (toolchain.gppAvailable || toolchain.gccAvailable) {
    const analyzerBin = toolchain.gccAvailable ? 'gcc' : 'g++';
    const sanBin = toolchain.gppAvailable ? 'g++' : 'gcc';
    [fanalyzer, asan, ubsan, tsan] = await Promise.all([
      probeFanalyzerSupport(analyzerBin, env),
      probeSanitizerLink(sanBin, 'address', env),
      probeSanitizerLink(sanBin, 'undefined', env),
      probeSanitizerLink(sanBin, 'thread', env),
    ]);
  }

  const value: CppCheckerCapabilities = {
    cppcheck: cppcheck.available
      ? { ...cppcheck, note: 'Cppcheck static analyzer' }
      : cppcheck,
    fanalyzer,
    ccache: ccache.available
      ? { ...ccache, note: 'Compiler cache wrapper detected' }
      : ccache,
    asan,
    ubsan,
    tsan,
  };

  cachedCppCheckers = { value, expiresAt: Date.now() + CAP_TTL_MS };
  return value;
}

/**
 * Resolves `ccache` wrapper availability for optional compiler caching.
 */
export async function detectCcacheWrapper(): Promise<CheckerCapability> {
  const caps = await probeCppCheckers();
  return caps.ccache;
}

function parseCppcheckGccTemplate(
  output: string,
  workDir: string,
  entryFile: string
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  const lineRe = /^(.*?):(\d+):(\d+):\s*(error|warning|style|performance|portability|information|note):\s*(.*?)(?:\s+\[([A-Za-z0-9_.:-]+)\])?$/;

  for (const rawLine of output.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const match = lineRe.exec(trimmed);
    if (!match) continue;
    const [, rawFile, lineStr, colStr, rawSev, rawMsg, ruleId] = match;
    if (ruleId === 'missingIncludeSystem' || ruleId === 'missingInclude' || ruleId === 'checkersReport') {
      continue;
    }
    const lineNum = Math.max(1, Number.parseInt(lineStr, 10) || 1);
    const colNum = Math.max(1, Number.parseInt(colStr, 10) || 1);
    diagnostics.push({
      fileName: sanitizeFilePath(rawFile, workDir, entryFile),
      severity: mapCppcheckSeverity(rawSev),
      message: sanitizeDiagnosticText(rawMsg.trim(), workDir),
      line: lineNum,
      column: colNum,
      ...(ruleId ? { ruleId } : {}),
      source: 'cppcheck',
    });
  }

  return diagnostics;
}

function mapCppcheckStd(standard: CppStandard | CStandard | undefined, isC: boolean): string {
  if (isC) {
    if (standard === 'c11' || standard === 'c17') return standard;
    return 'c17';
  }
  if (standard === 'c++17' || standard === 'c++20' || standard === 'c++23') return standard;
  // Cppcheck 2.x may not accept c++26 explicitly yet; fall back cleanly to c++23
  return 'c++23';
}

/**
 * Runs `cppcheck --enable=warning,style,performance,portability --template=gcc`
 * against isolated temp copies of workspace files (no shell, temp paths stripped).
 */
export async function runCppcheck(options: SyntaxCheckOptions): Promise<CompilerDiagnostic[]> {
  try {
    assertSafeCppSourceDirectives(options.files);
  } catch (err) {
    if (err instanceof CppSourceDirectiveError) {
      return [
        {
          fileName: err.fileName,
          severity: 'error',
          message: err.message,
          line: err.line,
          column: 1,
          ruleId: 'security/unsafe-directive',
          source: 'cppcheck',
        },
      ];
    }
    throw err;
  }

  const caps = await probeCppCheckers();
  if (!caps.cppcheck.available || !caps.cppcheck.binary) {
    return [];
  }

  const toolchain = await detectCppToolchain();
  const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
  const { workDir, entryAbsPath } = await materializeFilesToTempDir(
    options.files,
    options.entryFile,
    'cpp-studio-cppcheck-'
  );

  try {
    const isC = Boolean(options.isC);
    const stdFlag = mapCppcheckStd(options.standard, isC);
    const args = [
      '--enable=warning,style,performance,portability',
      '--template=gcc',
      `--language=${isC ? 'c' : 'c++'}`,
      `--std=${stdFlag}`,
      '--suppress=missingIncludeSystem',
      '--suppress=missingInclude',
      '--suppress=checkersReport',
      '--quiet',
      '-I',
      workDir,
      entryAbsPath,
    ];

    const res = await runBoundedProcess({
      command: caps.cppcheck.binary,
      args,
      cwd: workDir,
      env: env as Record<string, string>,
      timeoutMs: 12_000,
      maxOutputBytes: 512 * 1024,
    });

    const combined = `${res.stderr}\n${res.stdout}`;
    return parseCppcheckGccTemplate(combined, workDir, options.entryFile);
  } catch {
    return [];
  } finally {
    await removeTempDir(workDir);
  }
}

/**
 * Runs GCC's static analyzer (`-fanalyzer -fsyntax-only`) when supported on the host.
 * Tags emitted diagnostics with `source: 'fanalyzer'`.
 */
export async function runGccFanalyzer(options: SyntaxCheckOptions): Promise<CompilerDiagnostic[]> {
  try {
    assertSafeCppSourceDirectives(options.files);
  } catch (err) {
    if (err instanceof CppSourceDirectiveError) {
      return [
        {
          fileName: err.fileName,
          severity: 'error',
          message: err.message,
          line: err.line,
          column: 1,
          ruleId: 'security/unsafe-directive',
          source: 'fanalyzer',
        },
      ];
    }
    throw err;
  }

  const caps = await probeCppCheckers();
  if (!caps.fanalyzer.available) {
    return [];
  }

  const toolchain = await detectCppToolchain();
  const isC = Boolean(options.isC);
  const compilerBin = isC ? 'gcc' : 'g++';
  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    return [];
  }

  const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
  const { workDir, entryAbsPath } = await materializeFilesToTempDir(
    options.files,
    options.entryFile,
    'cpp-studio-fanalyzer-'
  );

  try {
    const stdFlag = isC
      ? options.standard === 'c11' || options.standard === 'c17' || options.standard === 'c23'
        ? options.standard
        : 'c17'
      : options.standard === 'c++17' ||
          options.standard === 'c++20' ||
          options.standard === 'c++23' ||
          options.standard === 'c++26'
        ? options.standard
        : 'c++23';

    const args = [
      `-std=${stdFlag}`,
      '-fanalyzer',
      '-fsyntax-only',
      '-Wno-analyzer-too-complex',
      `-I${workDir}`,
      entryAbsPath,
    ];

    const res = await runBoundedProcess({
      command: compilerBin,
      args,
      cwd: workDir,
      env: env as Record<string, string>,
      timeoutMs: 15_000,
      maxOutputBytes: 512 * 1024,
    });

    const combined = `${res.stderr}\n${res.stdout}`;
    const parsed = parseSarifOutput(combined, workDir);
    return parsed
      .filter((d) => /analyzer/i.test(d.ruleId ?? '') || /analyzer/i.test(d.message) || d.severity !== 'info')
      .map((d) => ({
        ...d,
        fileName: d.fileName ? sanitizeFilePath(d.fileName, workDir, options.entryFile) : options.entryFile,
        message: sanitizeDiagnosticText(d.message, workDir),
        source: 'fanalyzer' as const,
      }));
  } catch {
    return [];
  } finally {
    await removeTempDir(workDir);
  }
}
