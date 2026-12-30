import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { SUPPORTED_LANGUAGES } from '../../shared/languages';
import { detectForeignLanguageSyntax } from '../../shared/foreignSyntaxDetector';
import { checkPseudocodeSyntax, runPseudocode } from '../../shared/pseudocode/index';
import type {
  CapabilitiesResponse,
  CompilerDiagnostic,
  CppStandard,
  CStandard,
  ExecutionResult,
  ForeignSyntaxDiagnostic,
  RunRequest,
  SqlResultSet,
  SupportedLanguageId,
  ToolchainCapability,
} from '../../shared/types';
import type {
  InteractiveExecStartResult,
  LanguageRunner,
  SyntaxCheckOutput,
} from '../../shared/serverContracts';
import { compileSemaphore, createSemaphore, getServerApiKeys, hasDockerEnvFile, loadServerConfig } from '../config';
import { cppEngine, detectCppToolchain, getLastToolchainProbeErrors, parseSarifOutput, sanitizeCompilerStderr, withToolchainPath } from '../cpp/index';
import {
  assertSafeCppSourceDirectives,
  CPP_STANDARD_SET,
  CppSourceDirectiveError,
  C_STANDARD_SET,
  resolveStandard,
} from '../cpp/gccRunner';
import {
  getStrictCppFlags,
  probeCppCheckers,
  runCppcheck,
  runGccFanalyzer,
} from '../checkers/cppCheckers';
import { probePythonCheckers, runPythonDiagnostics } from '../checkers/pythonAstChecker';
import { checkJsTsSyntax, probeJsTsCheckers } from '../checkers/jsTsChecker';
import { checkHtmlSyntax, checkSqlSyntax } from '../checkers/webSqlChecker';
import {
  createInteractiveChildHandle,
  DEFAULT_BATCH_TIMEOUT_MS,
  DEFAULT_INTERACTIVE_TIMEOUT_MS,
  getMinimalRunnerEnv,
  getUnixSandboxScriptPath,
  materializeFilesToTempDir,
  removeTempDir,
  runBoundedProcess,
} from './processHelpers';

const require = createRequire(import.meta.url);

interface PythonProbeInfo {
  available: boolean;
  binary?: string;
  version?: string;
  sqliteVersion?: string;
}

interface BinaryProbeResult {
  available: boolean;
  binary?: string;
  version?: string;
}

const CAPABILITY_TTL_MS = 30_000;
const CAPABILITY_NEGATIVE_TTL_MS = 5_000;
const runnerSemaphore = createSemaphore(4);
let cachedCapabilities: { value: CapabilitiesResponse; expiresAt: number } | null = null;
let probingCapabilitiesPromise: Promise<CapabilitiesResponse> | null = null;
let cachedPythonProbe: PythonProbeInfo | null = null;
let cachedShellcheckProbe: { available: boolean; binary?: string; version?: string; expiresAt: number } | null = null;

async function probeShellcheck(forceRefresh = false): Promise<{ available: boolean; binary?: string; version?: string }> {
  if (!forceRefresh && cachedShellcheckProbe && Date.now() < cachedShellcheckProbe.expiresAt) {
    return cachedShellcheckProbe;
  }
  const probe = await probeBinary(['shellcheck'], ['--version'], (out) => {
    const m = /version:\s*([^\s]+)/i.exec(out);
    return m?.[1] ?? null;
  });
  cachedShellcheckProbe = { ...probe, expiresAt: Date.now() + 60_000 };
  return probe;
}

function resolveTsxCliPath(): string | null {
  try {
    return require.resolve('tsx/cli');
  } catch {
    return null;
  }
}

async function probeBinary(
  candidates: string[],
  args: string[],
  extractVersion: (output: string) => string | null
): Promise<BinaryProbeResult> {
  for (const bin of candidates) {
    try {
      const res = await runBoundedProcess({
        command: bin,
        args,
        cwd: process.cwd(),
        timeoutMs: 3_000,
        maxOutputBytes: 64 * 1024,
      });
      if (res.exitCode !== 0) continue;
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const version = extractVersion(combined);
      if (version) {
        return { available: true, binary: bin, version };
      }
    } catch {
      // Try next candidate
    }
  }
  return { available: false };
}

async function probePythonEnvironment(forceRefresh = false): Promise<PythonProbeInfo> {
  if (cachedPythonProbe && !forceRefresh) {
    return cachedPythonProbe;
  }

  // On Windows, `python3` in WindowsApps is often a Microsoft Store stub; prefer `python` first.
  const candidates =
    process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  const script = [
    'import json, sys',
    'try:',
    ' import sqlite3',
    ' sv=sqlite3.sqlite_version',
    'except Exception:',
    ' sv=""',
    'print(json.dumps({"version": sys.version.split()[0], "sqlite": sv, "executable": sys.executable}))',
  ].join('\n');

  for (const bin of candidates) {
    try {
      const res = await runBoundedProcess({
        command: bin,
        args: ['-I', '-B', '-c', script],
        cwd: process.cwd(),
        timeoutMs: 3_000,
        maxOutputBytes: 32 * 1024,
      });
      if (res.exitCode !== 0) continue;
      const parsed = JSON.parse(res.stdout.trim()) as {
        version?: string;
        sqlite?: string;
        executable?: string;
      };
      if (parsed.version && /^\d+\.\d+/.test(parsed.version)) {
        cachedPythonProbe = {
          available: true,
          binary: parsed.executable || bin,
          version: parsed.version,
          sqliteVersion: parsed.sqlite || undefined,
        };
        return cachedPythonProbe;
      }
    } catch {
      // Try next binary candidate
    }
  }

  cachedPythonProbe = { available: false };
  return cachedPythonProbe;
}

function normalizeTempRelativePath(rawName: string): string {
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

function getEntryContent(request: RunRequest): string {
  const norm = (s: string) => s.trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  const entryNorm = norm(request.entryFile);
  const match = request.files.find((f) => f.name === request.entryFile || norm(f.name) === entryNorm);
  if (match) return match.content;
  const entryBase = path.posix.basename(entryNorm);
  const baseMatch = request.files.find((f) => path.posix.basename(norm(f.name)) === entryBase);
  return baseMatch?.content ?? request.files[0]?.content ?? '';
}

function attachForeignDiagnostics(
  result: ExecutionResult,
  request: RunRequest
): ExecutionResult {
  const entryContent = getEntryContent(request);
  const foreignDiagnostics = detectForeignLanguageSyntax(entryContent, request.language);
  return {
    ...result,
    foreignDiagnostics,
  };
}

function parsePythonDiagnostics(
  stderr: string,
  entryFile: string,
  workDir?: string
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  const lines = stderr.split(/\r?\n/);
  const filePattern = /File\s+"([^"]+)",\s+line\s+(\d+)/;

  for (let i = 0; i < lines.length; i++) {
    const match = filePattern.exec(lines[i]);
    if (!match) continue;
    const rawFile = match[1];
    const lineNum = Math.max(1, Number.parseInt(match[2], 10) || 1);
    const fileName =
      workDir && rawFile.startsWith(workDir)
        ? path.relative(workDir, rawFile).split(path.sep).join('/')
        : path.basename(rawFile) || entryFile;

    let column = 1;
    let message = '';
    // Look ahead for caret indicator and exception message
    for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
      const caretIdx = lines[j].indexOf('^');
      if (caretIdx !== -1 && /^\s*\^+\s*$/.test(lines[j])) {
        column = caretIdx + 1;
        continue;
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*(Error|Exception|Warning):/.test(lines[j].trim())) {
        message = lines[j].trim();
        break;
      }
    }

    if (message || i === lines.length - 2) {
      diagnostics.push({
        fileName,
        severity: 'error',
        message: message || 'Python runtime/syntax error',
        line: lineNum,
        column,
        source: 'python',
      });
    }
  }

  return diagnostics;
}

function parseJsTsDiagnostics(
  stderr: string,
  entryFile: string,
  source: 'ts' | 'runner'
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  const cleanName = path.basename(entryFile).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const linePattern = new RegExp(`${cleanName}:(\\d+)(?::(\\d+))?`);
  const lines = stderr.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const match = linePattern.exec(lines[i]);
    if (!match) continue;
    const lineNum = Math.max(1, Number.parseInt(match[1], 10) || 1);
    const colNum = Math.max(1, Number.parseInt(match[2] ?? '1', 10) || 1);
    const errLine =
      lines.find((l) => /(?:SyntaxError|ReferenceError|TypeError|Error):/.test(l))?.trim() ??
      lines[i + 1]?.trim() ??
      'Execution error';

    diagnostics.push({
      fileName: entryFile,
      severity: 'error',
      message: errLine,
      line: lineNum,
      column: colNum,
      source,
    });
    break;
  }

  return diagnostics;
}

function sanitizeStderrPaths(stderr: string, workDir: string): string {
  if (!stderr || !workDir) return stderr;
  const escaped = workDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedPosix = workDir.split(path.sep).join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return stderr
    .replace(new RegExp(escaped + '[\\\\/]?', 'g'), '')
    .replace(new RegExp(escapedPosix + '/?', 'g'), '');
}

const PYTHON_SQLITE_HELPER = `
import json, sqlite3, sys, time

sql_path = sys.argv[1]
with open(sql_path, "r", encoding="utf-8") as f:
    script = f.read()

def split_statements(src):
    statements = []
    buf = []
    stmt_start_line = 1
    cur_line = 1
    i = 0
    n = len(src)
    in_single = False
    in_double = False
    in_line_comment = False
    in_block_comment = False

    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""

        if not buf and ch in (" ", "\\t", "\\r", "\\n"):
            if ch == "\\n":
                cur_line += 1
            stmt_start_line = cur_line
            i += 1
            continue

        buf.append(ch)
        if ch == "\\n":
            cur_line += 1

        if in_line_comment:
            if ch == "\\n":
                in_line_comment = False
        elif in_block_comment:
            if ch == "*" and nxt == "/":
                buf.append(nxt)
                i += 1
                in_block_comment = False
        elif in_single:
            if ch == "'" and nxt == "'":
                buf.append(nxt)
                i += 1
            elif ch == "'":
                in_single = False
        elif in_double:
            if ch == '"' and nxt == '"':
                buf.append(nxt)
                i += 1
            elif ch == '"':
                in_double = False
        else:
            if ch == "-" and nxt == "-":
                buf.append(nxt)
                i += 1
                in_line_comment = True
            elif ch == "/" and nxt == "*":
                buf.append(nxt)
                i += 1
                in_block_comment = True
            elif ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == ";":
                candidate = "".join(buf)
                if sqlite3.complete_statement(candidate):
                    cleaned = candidate.strip()
                    if cleaned:
                        statements.append((stmt_start_line, cleaned))
                    buf = []
                    stmt_start_line = cur_line
        i += 1

    trailing = "".join(buf).strip()
    if trailing:
        statements.append((stmt_start_line, trailing))
    return statements

def normalize_cell(val):
    if val is None or isinstance(val, (str, int, float, bool)):
        return val
    if isinstance(val, (bytes, bytearray)):
        return "0x" + bytes(val).hex()
    return str(val)

conn = sqlite3.connect(":memory:")
conn.execute("PRAGMA max_page_count = 4096")

SAFE_READONLY_PRAGMAS = {
    "table_info",
    "table_xinfo",
    "table_list",
    "index_list",
    "index_info",
    "index_xinfo",
    "foreign_key_list",
    "database_list",
    "collation_list",
    "compile_options",
}

def sql_authorizer(action, arg1, arg2, dbname, source):
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_PRAGMA:
        if (arg1 or "").lower() in SAFE_READONLY_PRAGMAS:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and (arg2 or "").lower() == "load_extension":
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK

conn.set_authorizer(sql_authorizer)

MAX_PROGRESS_TICKS = 1000
progress_ticks = [0]

def progress_handler():
    progress_ticks[0] += 1
    return 1 if progress_ticks[0] > MAX_PROGRESS_TICKS else 0

conn.set_progress_handler(progress_handler, 10000)

cur = conn.cursor()
results = []
logs = []
diagnostics = []
exit_code = 0

stmts = split_statements(script)
for idx, (line_no, stmt) in enumerate(stmts):
    t0 = time.perf_counter()
    try:
        cur.execute(stmt)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        if cur.description is not None:
            columns = [d[0] for d in cur.description]
            raw_rows = cur.fetchmany(5000)
            rows = [[normalize_cell(c) for c in row] for row in raw_rows]
            results.append({
                "statementIndex": idx,
                "sql": stmt,
                "columns": columns,
                "rows": rows,
                "executionTimeMs": elapsed_ms,
            })
            logs.append(f"[Statement {idx + 1}] Returned {len(rows)} row(s) in {elapsed_ms}ms")
        else:
            affected = cur.rowcount if cur.rowcount >= 0 else 0
            logs.append(f"[Statement {idx + 1}] OK ({affected} row(s) affected) in {elapsed_ms}ms")
    except sqlite3.Error as err:
        exit_code = 1
        msg = str(err)
        diagnostics.append({
            "severity": "error",
            "message": msg,
            "line": line_no,
            "column": 1,
            "source": "sql",
        })
        logs.append(f"[Statement {idx + 1} ERROR at line {line_no}] {msg}")
        break

conn.close()
print(json.dumps({
    "exitCode": exit_code,
    "sqlResults": results,
    "stdout": "\\n".join(logs),
    "diagnostics": diagnostics,
}))
`.trim();

// -----------------------------------------------------------------------------
// Individual Language Runners
// -----------------------------------------------------------------------------

const pythonRunner: LanguageRunner = {
  id: 'python',
  async detectCapability(): Promise<ToolchainCapability> {
    const info = await probePythonEnvironment();
    return {
      id: 'python',
      available: info.available,
      version: info.version,
      binary: info.binary,
      executionMode: info.available ? 'native' : 'worker',
      note: info.available ? 'CPython sandboxed (-I -B)' : 'Python 3 runtime not detected on server',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const py = await probePythonEnvironment();
    return runPythonDiagnostics({
      files: request.files,
      entryFile: request.entryFile,
      py,
      deepCheck: request.deepCheck,
    });
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const py = await probePythonEnvironment();
    if (!py.available || !py.binary) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'Python 3 toolchain is not installed on this server.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'python',
          engine: 'python',
        },
        request
      );
    }

    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-py-'
    );

    try {
      const useSandbox =
        getUnixSandboxScriptPath() !== null ||
        (process.platform === 'win32' && (await cppEngine.detectCppToolchain()).sandboxAvailable);
      const env = getMinimalRunnerEnv();
      const runResult = useSandbox
        ? await cppEngine.runInSandbox({
            executablePath: py.binary,
            args: ['-I', '-B', entryAbsPath],
            cwd: workDir,
            stdin: request.stdin,
            timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
            memoryLimitMb: 256,
            env,
          })
        : await runBoundedProcess({
            command: py.binary,
            args: ['-I', '-B', entryAbsPath],
            cwd: workDir,
            stdin: request.stdin,
            timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
            env,
          });

      const sanitizedStderr = sanitizeStderrPaths(runResult.stderr, workDir);
      const diagnostics =
        runResult.exitCode !== 0
          ? parsePythonDiagnostics(sanitizedStderr, request.entryFile, workDir)
          : [];

      return attachForeignDiagnostics(
        {
          success: runResult.exitCode === 0 && !runResult.timedOut && !runResult.killedBySandbox,
          stdout: runResult.stdout,
          stderr: sanitizedStderr,
          exitCode: runResult.exitCode,
          executionTimeMs: runResult.executionTimeMs,
          peakMemoryKb: runResult.peakMemoryKb,
          timedOut: runResult.timedOut,
          diagnostics,
          language: 'python',
          engine: 'python',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

const jsRunner: LanguageRunner = {
  id: 'javascript',
  async detectCapability(): Promise<ToolchainCapability> {
    return {
      id: 'javascript',
      available: true,
      version: process.version.replace(/^v/, ''),
      binary: 'node',
      executionMode: 'native',
      note: 'Sandboxed Node.js subprocess / browser Web Worker',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    return checkJsTsSyntax({
      files: request.files,
      entryFile: request.entryFile,
      isJs: true,
      strictMode: request.strictMode,
      deepCheck: request.deepCheck,
    });
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-js-'
    );
    try {
      const env = getMinimalRunnerEnv();
      const res =
        getUnixSandboxScriptPath() !== null
          ? await cppEngine.runInSandbox({
              executablePath: process.execPath,
              args: ['--max-old-space-size=256', entryAbsPath],
              cwd: workDir,
              stdin: request.stdin,
              timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
              // Node V8 reserves virtual address space >256MB; heap is capped via --max-old-space-size=256
              // while unix_sandbox.sh enforces CPU, file size, core, and open-FD limits.
              memoryLimitMb: 0,
              env,
            })
          : await runBoundedProcess({
              command: process.execPath,
              args: ['--max-old-space-size=256', entryAbsPath],
              cwd: workDir,
              stdin: request.stdin,
              timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
              env,
            });
      const sanitized = sanitizeStderrPaths(res.stderr, workDir);
      return attachForeignDiagnostics(
        {
          success: res.exitCode === 0 && !res.timedOut && !res.killedBySandbox,
          stdout: res.stdout,
          stderr: sanitized,
          exitCode: res.exitCode,
          executionTimeMs: res.executionTimeMs,
          timedOut: res.timedOut,
          diagnostics:
            res.exitCode !== 0 ? parseJsTsDiagnostics(sanitized, request.entryFile, 'runner') : [],
          language: 'javascript',
          engine: 'node',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

const tsRunner: LanguageRunner = {
  id: 'typescript',
  async detectCapability(): Promise<ToolchainCapability> {
    const tsxCli = resolveTsxCliPath();
    return {
      id: 'typescript',
      available: Boolean(tsxCli),
      version: process.version.replace(/^v/, ''),
      binary: tsxCli ? 'tsx' : undefined,
      executionMode: tsxCli ? 'native' : 'worker',
      note: tsxCli ? 'TSX isolated subprocess' : 'Browser Web Worker fallback',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    return checkJsTsSyntax({
      files: request.files,
      entryFile: request.entryFile,
      isJs: false,
      strictMode: request.strictMode,
      deepCheck: request.deepCheck,
    });
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const tsxCli = resolveTsxCliPath();
    if (!tsxCli) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'TypeScript TSX runner is not available on this server.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'typescript',
          engine: 'tsx',
        },
        request
      );
    }

    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-ts-'
    );
    try {
      const env = getMinimalRunnerEnv();
      const res =
        getUnixSandboxScriptPath() !== null
          ? await cppEngine.runInSandbox({
              executablePath: process.execPath,
              args: ['--max-old-space-size=256', tsxCli, entryAbsPath],
              cwd: workDir,
              stdin: request.stdin,
              timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
              memoryLimitMb: 0,
              env,
            })
          : await runBoundedProcess({
              command: process.execPath,
              args: ['--max-old-space-size=256', tsxCli, entryAbsPath],
              cwd: workDir,
              stdin: request.stdin,
              timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
              env,
            });
      const sanitized = sanitizeStderrPaths(res.stderr, workDir);
      return attachForeignDiagnostics(
        {
          success: res.exitCode === 0 && !res.timedOut && !res.killedBySandbox,
          stdout: res.stdout,
          stderr: sanitized,
          exitCode: res.exitCode,
          executionTimeMs: res.executionTimeMs,
          timedOut: res.timedOut,
          diagnostics:
            res.exitCode !== 0 ? parseJsTsDiagnostics(sanitized, request.entryFile, 'ts') : [],
          language: 'typescript',
          engine: 'tsx',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

const sqlRunner: LanguageRunner = {
  id: 'sql',
  async detectCapability(): Promise<ToolchainCapability> {
    const py = await probePythonEnvironment();
    const hasSqlite = Boolean(py.available && py.sqliteVersion);
    return {
      id: 'sql',
      available: hasSqlite,
      version: py.sqliteVersion,
      binary: hasSqlite ? `${py.binary} sqlite3` : undefined,
      executionMode: hasSqlite ? 'native' : 'worker',
      note: hasSqlite
        ? `SQLite ${py.sqliteVersion} (:memory:)`
        : 'Uses browser sql.js WASM worker',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const py = await probePythonEnvironment();
    return checkSqlSyntax({
      files: request.files,
      entryFile: request.entryFile || 'script.sql',
      pythonBinary: py.available && py.sqliteVersion ? py.binary : undefined,
    });
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const py = await probePythonEnvironment();
    if (!py.available || !py.binary || !py.sqliteVersion) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'Server Python sqlite3 is unavailable; run SQL in browser sql.js mode.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'sql',
          engine: 'sqlite3',
        },
        request
      );
    }

    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile || 'script.sql',
      'cpp-studio-sql-'
    );
    try {
      const env = getMinimalRunnerEnv();
      const res =
        getUnixSandboxScriptPath() !== null
          ? await cppEngine.runInSandbox({
              executablePath: py.binary,
              args: ['-I', '-B', '-c', PYTHON_SQLITE_HELPER, entryAbsPath],
              cwd: workDir,
              timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
              memoryLimitMb: 256,
              env,
            })
          : await runBoundedProcess({
              command: py.binary,
              args: ['-I', '-B', '-c', PYTHON_SQLITE_HELPER, entryAbsPath],
              cwd: workDir,
              timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
              env,
            });

      if (res.timedOut) {
        return attachForeignDiagnostics(
          {
            success: false,
            stdout: '',
            stderr: sanitizeStderrPaths(res.stderr, workDir) || 'SQL execution timed out.',
            exitCode: res.exitCode,
            executionTimeMs: res.executionTimeMs,
            timedOut: true,
            diagnostics: [],
            language: 'sql',
            engine: 'sqlite3',
          },
          request
        );
      }

      try {
        const payload = JSON.parse(res.stdout) as {
          exitCode: number;
          sqlResults: SqlResultSet[];
          stdout: string;
          diagnostics: CompilerDiagnostic[];
        };
        const diags = (payload.diagnostics ?? []).map((d) => ({
          ...d,
          fileName: request.entryFile,
        }));
        const stderrMsg =
          payload.exitCode !== 0 && diags.length > 0
            ? diags.map((d) => `Line ${d.line}: ${d.message}`).join('\n')
            : sanitizeStderrPaths(res.stderr, workDir);

        return attachForeignDiagnostics(
          {
            success: payload.exitCode === 0,
            stdout: payload.stdout ?? '',
            stderr: stderrMsg,
            exitCode: payload.exitCode,
            executionTimeMs: res.executionTimeMs,
            diagnostics: diags,
            sqlResults: payload.sqlResults ?? [],
            language: 'sql',
            engine: 'sqlite3',
          },
          request
        );
      } catch {
        return attachForeignDiagnostics(
          {
            success: false,
            stdout: res.stdout,
            stderr: sanitizeStderrPaths(res.stderr, workDir) || 'Failed to parse SQL runner output',
            exitCode: res.exitCode || 1,
            executionTimeMs: res.executionTimeMs,
            diagnostics: [],
            language: 'sql',
            engine: 'sqlite3',
          },
          request
        );
      }
    } finally {
      await removeTempDir(workDir);
    }
  },
};

const pseudocodeRunner: LanguageRunner = {
  id: 'pseudocode',
  async detectCapability(): Promise<ToolchainCapability> {
    return {
      id: 'pseudocode',
      available: true,
      version: 'omni-5-dialects',
      executionMode: 'worker',
      supportsDebug: true,
      note: 'Universal Omni-Dialect Engine (server + offline parity)',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const start = performance.now();
    const diagnostics = checkPseudocodeSyntax(getEntryContent(request), request.dialect);
    return {
      success: diagnostics.every((d) => d.severity !== 'error'),
      diagnostics,
      rawStderr: '',
      checkTimeMs: Math.round(performance.now() - start),
      checkersUsed: ['pseudocode'],
    };
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const result = runPseudocode(getEntryContent(request), {
      dialect: request.dialect,
      stdin: request.stdin,
    });
    return attachForeignDiagnostics(result, request);
  },
};

const htmlRunner: LanguageRunner = {
  id: 'html',
  async detectCapability(): Promise<ToolchainCapability> {
    return {
      id: 'html',
      available: true,
      executionMode: 'iframe',
      note: 'Sandboxed Live Preview Iframe',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    return checkHtmlSyntax(getEntryContent(request), request.entryFile || 'index.html');
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    return attachForeignDiagnostics(
      {
        success: true,
        stdout: 'HTML/CSS/JS renders in the sandboxed Live Preview pane.',
        stderr: '',
        exitCode: 0,
        executionTimeMs: 0,
        diagnostics: [],
        language: 'html',
        engine: 'iframe',
      },
      request
    );
  },
};

// -----------------------------------------------------------------------------
// Optional Polyglot Native Toolchains (Java, Go, Rust, C#)
// -----------------------------------------------------------------------------

function parseGenericLineDiagnostics(
  stderr: string,
  pattern: RegExp,
  defaultFile: string,
  source: CompilerDiagnostic['source'] = 'runner'
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    const match = pattern.exec(line);
    if (!match) continue;
    diagnostics.push({
      fileName: match[1] ? path.basename(match[1]) : defaultFile,
      line: Math.max(1, Number.parseInt(match[2], 10) || 1),
      column: match[3] ? Math.max(1, Number.parseInt(match[3], 10) || 1) : 1,
      severity: /\bwarning\b/i.test(line) ? 'warning' : 'error',
      message: (match[4] ?? line).trim(),
      source,
    });
  }
  return diagnostics;
}

function stripJavaCommentsAndLiterals(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const nxt = i + 1 < n ? source[i + 1] : '';
    if (ch === '/' && nxt === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && nxt === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (source.startsWith('"""', i)) {
      i += 3;
      while (i < n && !source.startsWith('"""', i)) {
        if (source[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 3;
      out += '""';
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i++;
      out += quote + quote;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function resolveJavaMainClass(source: string, entryFile: string): string {
  const stripped = stripJavaCommentsAndLiterals(source);
  const pkgMatch = /^\s*package\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*;/m.exec(stripped);
  const packageName = pkgMatch?.[1] ?? '';

  const mainMethodRe =
    /\b(?:(?:public|final|synchronized|strictfp)\s+)*static\s+(?:(?:public|final|synchronized|strictfp)\s+)*void\s+main\s*\(\s*(?:final\s+)?(?:java\.lang\.)?String(?:\s*\[\s*\]\s+[A-Za-z_]\w*|\s*\.\.\.\s+[A-Za-z_]\w*|\s+[A-Za-z_]\w*\s*\[\s*\])\s*\)/;
  const classHeaderRe =
    /(?:^|[\s;\]])((?:(?:public|final|abstract|sealed|non-sealed|strictfp)\s+)*)(?:class|record|enum)\s+([A-Za-z_]\w*)\b/;

  const candidates: Array<{ name: string; isPublic: boolean; hasMain: boolean }> = [];
  let depth = 0;
  let headerStart = 0;
  let activeDecl: { name: string; isPublic: boolean; bodyStart: number } | null = null;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === ';' && depth === 0) {
      headerStart = i + 1;
    } else if (ch === '{') {
      if (depth === 0) {
        const header = stripped.slice(headerStart, i);
        const match = classHeaderRe.exec(header);
        if (match) {
          const modifiers = match[1] ?? '';
          activeDecl = {
            name: match[2],
            isPublic: /\bpublic\b/.test(modifiers),
            bodyStart: i + 1,
          };
        } else {
          activeDecl = null;
        }
      }
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0) {
          if (activeDecl) {
            const body = stripped.slice(activeDecl.bodyStart, i);
            candidates.push({
              name: activeDecl.name,
              isPublic: activeDecl.isPublic,
              hasMain: mainMethodRe.test(body),
            });
            activeDecl = null;
          }
          headerStart = i + 1;
        }
      }
    }
  }

  const chosen =
    candidates.find((c) => c.hasMain) ??
    candidates.find((c) => c.isPublic) ??
    candidates[0];
  const baseName = path.posix.basename(entryFile.trim().replace(/\\/g, '/'), '.java');
  const simpleName = chosen?.name ?? baseName;
  const rawMainClass = packageName ? `${packageName}.${simpleName}` : simpleName;
  return /^[A-Za-z_][A-Za-z0-9_$.]*$/.test(rawMainClass) ? rawMainClass : 'Main';
}

const javaRunner: LanguageRunner = {
  id: 'java',
  async detectCapability(): Promise<ToolchainCapability> {
    const probe = await probeBinary(['javac'], ['-version'], (out) => {
      const m = /javac\s+([^\s]+)/i.exec(out);
      return m?.[1] ?? (out ? out.split(/\r?\n/)[0] : null);
    });
    return {
      id: 'java',
      available: probe.available,
      version: probe.version,
      binary: probe.binary,
      executionMode: probe.available ? 'native' : 'highlight-only',
      note: probe.available ? 'OpenJDK javac/java' : 'Requires Local/Docker Toolchain',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const start = performance.now();
    const cap = await this.detectCapability();
    if (!cap.available) {
      return { success: true, diagnostics: [], rawStderr: '', checkTimeMs: 0, checkersUsed: [] };
    }
    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-javacheck-'
    );
    try {
      const res = await runBoundedProcess({
        command: 'javac',
        args: ['-encoding', 'UTF-8', '-Xlint:all', '-d', workDir, entryAbsPath],
        cwd: workDir,
        timeoutMs: 10_000,
      });
      const stderr = sanitizeStderrPaths(res.stderr, workDir);
      const diagnostics = parseGenericLineDiagnostics(
        stderr,
        /^([^:\n]+\.java):(\d+):(?:\s*(\d+):)?\s*(?:error|warning):\s*(.+)$/,
        request.entryFile,
        'java'
      );
      return {
        success: res.exitCode === 0 && diagnostics.every((d) => d.severity !== 'error'),
        diagnostics,
        rawStderr: stderr,
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['java'],
      };
    } finally {
      await removeTempDir(workDir);
    }
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const cap = await this.detectCapability();
    if (!cap.available) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'Java (javac) toolchain is not installed on this server.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'java',
          engine: 'toolchain',
        },
        request
      );
    }

    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-java-'
    );
    try {
      const javaFiles = request.files
        .filter((f) => f.name.toLowerCase().endsWith('.java'))
        .map((f) => {
          const rel = normalizeTempRelativePath(f.name);
          const abs = path.resolve(workDir, rel);
          if (!abs.startsWith(workDir + path.sep)) {
            throw new Error(`Path escapes temp directory: ${f.name}`);
          }
          return abs;
        });
      const compileTargets = javaFiles.length > 0 ? javaFiles : [entryAbsPath];
      const compileRes = await runBoundedProcess({
        command: 'javac',
        args: ['-encoding', 'UTF-8', '-d', workDir, ...compileTargets],
        cwd: workDir,
        timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
      });

      if (compileRes.exitCode !== 0) {
        const stderr = sanitizeStderrPaths(compileRes.stderr, workDir);
        return attachForeignDiagnostics(
          {
            success: false,
            stdout: compileRes.stdout,
            stderr,
            exitCode: compileRes.exitCode,
            executionTimeMs: compileRes.executionTimeMs,
            diagnostics: parseGenericLineDiagnostics(
              stderr,
              /^([^:\n]+\.java):(\d+):(?:\s*(\d+):)?\s*(?:error|warning):\s*(.+)$/,
              request.entryFile
            ),
            language: 'java',
            engine: 'toolchain',
          },
          request
        );
      }

      const content = getEntryContent(request);
      const mainClass = resolveJavaMainClass(content, request.entryFile);
      const runRes = await runBoundedProcess({
        command: 'java',
        args: ['-Xmx256m', '-cp', workDir, mainClass],
        cwd: workDir,
        stdin: request.stdin,
        timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
      });

      return attachForeignDiagnostics(
        {
          success: runRes.exitCode === 0 && !runRes.timedOut,
          stdout: runRes.stdout,
          stderr: sanitizeStderrPaths(runRes.stderr, workDir),
          exitCode: runRes.exitCode,
          executionTimeMs: compileRes.executionTimeMs + runRes.executionTimeMs,
          timedOut: runRes.timedOut,
          diagnostics: [],
          language: 'java',
          engine: 'toolchain',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

function isIgnoredGoConfigFile(fileName: string): boolean {
  const base = path.posix.basename(fileName.trim().replace(/\\/g, '/')).toLowerCase();
  return base === 'go.mod' || base === 'go.sum' || base === 'go.work' || base === 'go.work.sum';
}

function assertSafeGoFilename(rawName: string): void {
  const clean = normalizeTempRelativePath(rawName);
  if (clean.startsWith('-') || clean.split('/').some((seg) => seg.startsWith('-'))) {
    throw new Error(`Unsafe Go filename (leading dash rejected): ${rawName}`);
  }
}

const GO_HARDENED_ENV = {
  CGO_ENABLED: '0',
  GOPROXY: 'off',
  GOSUMDB: 'off',
};

const goRunner: LanguageRunner = {
  id: 'go',
  async detectCapability(): Promise<ToolchainCapability> {
    const probe = await probeBinary(['go'], ['version'], (out) => {
      const m = /go(\d+\.\d+[^\s]*)/i.exec(out);
      return m?.[1] ?? (out ? out.split(/\r?\n/)[0] : null);
    });
    return {
      id: 'go',
      available: probe.available,
      version: probe.version,
      binary: probe.binary,
      executionMode: probe.available ? 'native' : 'highlight-only',
      note: probe.available ? 'Go toolchain (go run)' : 'Requires Local/Docker Toolchain',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const start = performance.now();
    const cap = await this.detectCapability();
    if (!cap.available) {
      return { success: true, diagnostics: [], rawStderr: '', checkTimeMs: 0, checkersUsed: [] };
    }
    assertSafeGoFilename(request.entryFile);
    const filteredFiles = request.files.filter((f) => !isIgnoredGoConfigFile(f.name));
    for (const file of filteredFiles) {
      assertSafeGoFilename(file.name);
    }
    if (filteredFiles.length === 0) {
      return {
        success: false,
        diagnostics: [
          {
            fileName: request.entryFile,
            severity: 'error',
            message: 'No Go source files provided (user go.mod/go.work files are ignored).',
            line: 1,
            column: 1,
            source: 'go',
          },
        ],
        rawStderr: 'No Go source files provided.',
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['go'],
      };
    }

    const { workDir, entryRelPath } = await materializeFilesToTempDir(
      filteredFiles,
      request.entryFile,
      'cpp-studio-gocheck-'
    );
    try {
      assertSafeGoFilename(entryRelPath);
      const goModPath = path.join(workDir, 'go.mod');
      await fsp.writeFile(goModPath, 'module sandbox\n\ngo 1.21\n', 'utf8');
      const entryTarget = `./${entryRelPath}`;
      const res = await runBoundedProcess({
        command: 'go',
        args: ['vet', entryTarget],
        cwd: workDir,
        env: getMinimalRunnerEnv(GO_HARDENED_ENV),
        timeoutMs: 10_000,
      });
      const stderr = sanitizeStderrPaths(res.stderr, workDir);
      const diagnostics = parseGenericLineDiagnostics(
        stderr,
        /^\.?[\\/]?([^:\n]+\.go):(\d+):(\d+):\s*(.+)$/,
        request.entryFile,
        'go'
      );
      return {
        success: res.exitCode === 0 && diagnostics.every((d) => d.severity !== 'error'),
        diagnostics,
        rawStderr: stderr,
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['go'],
      };
    } finally {
      await removeTempDir(workDir);
    }
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const cap = await this.detectCapability();
    if (!cap.available) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'Go toolchain is not installed on this server.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'go',
          engine: 'toolchain',
        },
        request
      );
    }

    assertSafeGoFilename(request.entryFile);
    const filteredFiles = request.files.filter((f) => !isIgnoredGoConfigFile(f.name));
    for (const file of filteredFiles) {
      assertSafeGoFilename(file.name);
    }
    if (filteredFiles.length === 0) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'No Go source files provided (user go.mod/go.work files are ignored).',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'go',
          engine: 'toolchain',
        },
        request
      );
    }

    const { workDir, entryRelPath } = await materializeFilesToTempDir(
      filteredFiles,
      request.entryFile,
      'cpp-studio-go-'
    );
    try {
      assertSafeGoFilename(entryRelPath);
      const goModPath = path.join(workDir, 'go.mod');
      await fsp.writeFile(goModPath, 'module sandbox\n\ngo 1.21\n', 'utf8');
      const entryTarget = `./${entryRelPath}`;
      const res = await runBoundedProcess({
        command: 'go',
        args: ['run', entryTarget],
        cwd: workDir,
        stdin: request.stdin,
        env: getMinimalRunnerEnv(GO_HARDENED_ENV),
        timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
      });
      const stderr = sanitizeStderrPaths(res.stderr, workDir);
      return attachForeignDiagnostics(
        {
          success: res.exitCode === 0 && !res.timedOut,
          stdout: res.stdout,
          stderr,
          exitCode: res.exitCode,
          executionTimeMs: res.executionTimeMs,
          timedOut: res.timedOut,
          diagnostics:
            res.exitCode !== 0
              ? parseGenericLineDiagnostics(
                  stderr,
                  /^\.?[\\/]?([^:\n]+\.go):(\d+):(\d+):\s*(.+)$/,
                  request.entryFile
                )
              : [],
          language: 'go',
          engine: 'toolchain',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

const rustRunner: LanguageRunner = {
  id: 'rust',
  async detectCapability(): Promise<ToolchainCapability> {
    const probe = await probeBinary(['rustc'], ['--version'], (out) => {
      const m = /rustc\s+([^\s]+)/i.exec(out);
      return m?.[1] ?? (out ? out.split(/\r?\n/)[0] : null);
    });
    return {
      id: 'rust',
      available: probe.available,
      version: probe.version,
      binary: probe.binary,
      executionMode: probe.available ? 'native' : 'highlight-only',
      note: probe.available ? 'Rust compiler (rustc)' : 'Requires Local/Docker Toolchain',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const start = performance.now();
    const cap = await this.detectCapability();
    if (!cap.available) {
      return { success: true, diagnostics: [], rawStderr: '', checkTimeMs: 0, checkersUsed: [] };
    }
    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-rustcheck-'
    );
    try {
      const res = await runBoundedProcess({
        command: 'rustc',
        args: ['--emit=metadata', '--error-format=short', '-o', path.join(workDir, 'check.rmeta'), entryAbsPath],
        cwd: workDir,
        timeoutMs: 10_000,
      });
      const stderr = sanitizeStderrPaths(res.stderr, workDir);
      const diagnostics = parseGenericLineDiagnostics(
        stderr,
        /^([^:\n]+\.rs):(\d+):(\d+):\s*(?:error|warning)[^:]*:\s*(.+)$/,
        request.entryFile,
        'rust'
      );
      return {
        success: res.exitCode === 0 && diagnostics.every((d) => d.severity !== 'error'),
        diagnostics,
        rawStderr: stderr,
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['rust'],
      };
    } finally {
      await removeTempDir(workDir);
    }
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const cap = await this.detectCapability();
    if (!cap.available) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'Rust (rustc) toolchain is not installed on this server.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'rust',
          engine: 'toolchain',
        },
        request
      );
    }

    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      'cpp-studio-rust-'
    );
    try {
      const outBin = path.join(
        workDir,
        process.platform === 'win32' ? 'program.exe' : 'program'
      );
      const compileRes = await runBoundedProcess({
        command: 'rustc',
        args: [entryAbsPath, '-o', outBin],
        cwd: workDir,
        timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
      });

      if (compileRes.exitCode !== 0) {
        const stderr = sanitizeStderrPaths(compileRes.stderr, workDir);
        return attachForeignDiagnostics(
          {
            success: false,
            stdout: compileRes.stdout,
            stderr,
            exitCode: compileRes.exitCode,
            executionTimeMs: compileRes.executionTimeMs,
            diagnostics: parseGenericLineDiagnostics(
              stderr,
              /-->\s*([^:\n]+\.rs):(\d+):(\d+)/,
              request.entryFile
            ),
            language: 'rust',
            engine: 'toolchain',
          },
          request
        );
      }

      const runRes = await runBoundedProcess({
        command: outBin,
        args: [],
        cwd: workDir,
        stdin: request.stdin,
        timeoutMs: DEFAULT_BATCH_TIMEOUT_MS,
      });

      return attachForeignDiagnostics(
        {
          success: runRes.exitCode === 0 && !runRes.timedOut,
          stdout: runRes.stdout,
          stderr: sanitizeStderrPaths(runRes.stderr, workDir),
          exitCode: runRes.exitCode,
          executionTimeMs: compileRes.executionTimeMs + runRes.executionTimeMs,
          timedOut: runRes.timedOut,
          diagnostics: [],
          language: 'rust',
          engine: 'toolchain',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

function isDisallowedDotnetBuildFile(fileName: string): boolean {
  const base = path.posix.basename(fileName.trim().replace(/\\/g, '/')).toLowerCase();
  return (
    base.endsWith('.csproj') ||
    base.endsWith('.fsproj') ||
    base.endsWith('.vbproj') ||
    base.endsWith('.props') ||
    base.endsWith('.targets') ||
    base.endsWith('.sln') ||
    base === 'nuget.config' ||
    base === 'global.json'
  );
}

function buildSafeDotnetCsproj(tfm: string): string {
  return (
    `<Project Sdk="Microsoft.NET.Sdk">` +
    `<PropertyGroup>` +
    `<OutputType>Exe</OutputType>` +
    `<TargetFramework>${tfm}</TargetFramework>` +
    `<ImplicitUsings>enable</ImplicitUsings>` +
    `<RestoreIgnoreFailedSources>true</RestoreIgnoreFailedSources>` +
    `<RestoreSources></RestoreSources>` +
    `<ImportDirectoryBuildProps>false</ImportDirectoryBuildProps>` +
    `<ImportDirectoryBuildTargets>false</ImportDirectoryBuildTargets>` +
    `<ImportProjectExtensionProps>false</ImportProjectExtensionProps>` +
    `</PropertyGroup>` +
    `</Project>`
  );
}

const csharpRunner: LanguageRunner = {
  id: 'csharp',
  async detectCapability(): Promise<ToolchainCapability> {
    // Requires an installed .NET SDK (not merely the runtime), so check `--list-sdks`.
    const probe = await probeBinary(['dotnet'], ['--list-sdks'], (out) => {
      const firstLine = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => /^\d+\.\d+/.test(l));
      return firstLine ? firstLine.split(/\s+/)[0] : null;
    });
    return {
      id: 'csharp',
      available: probe.available,
      version: probe.version,
      binary: probe.binary,
      executionMode: probe.available ? 'native' : 'highlight-only',
      note: probe.available ? '.NET SDK' : 'Requires Local/Docker Toolchain',
    };
  },

  async checkSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
    const start = performance.now();
    const cap = await this.detectCapability();
    if (!cap.available || !cap.version) {
      return { success: true, diagnostics: [], rawStderr: '', checkTimeMs: 0, checkersUsed: [] };
    }
    const safeFiles = request.files.filter((f) => !isDisallowedDotnetBuildFile(f.name));
    if (safeFiles.length === 0) {
      return {
        success: false,
        diagnostics: [
          {
            fileName: request.entryFile,
            severity: 'error',
            message: 'No C# source files provided (user .csproj and MSBuild config files are ignored).',
            line: 1,
            column: 1,
            source: 'dotnet',
          },
        ],
        rawStderr: 'No C# source files provided.',
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['dotnet'],
      };
    }
    const entryCandidate = isDisallowedDotnetBuildFile(request.entryFile)
      ? safeFiles[0].name
      : request.entryFile;
    const { workDir } = await materializeFilesToTempDir(
      safeFiles,
      entryCandidate,
      'cpp-studio-cscheck-'
    );
    try {
      const major = Number.parseInt(cap.version.split('.')[0] ?? '8', 10) || 8;
      const tfm = `net${major}.0`;
      // Always generate a server-controlled .csproj; never accept user-supplied .csproj files.
      const projectFile = 'SandboxCheck.csproj';
      await fsp.writeFile(path.join(workDir, projectFile), buildSafeDotnetCsproj(tfm), 'utf8');
      const env = getMinimalRunnerEnv({
        DOTNET_NOLOGO: '1',
        DOTNET_CLI_TELEMETRY_OPTOUT: '1',
        DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1',
      });
      const res = await runBoundedProcess({
        command: 'dotnet',
        args: ['build', '--no-restore', projectFile],
        cwd: workDir,
        timeoutMs: 12_000,
        env,
      });
      const combined = sanitizeStderrPaths(`${res.stdout}\n${res.stderr}`, workDir);
      const diagnostics = parseGenericLineDiagnostics(
        combined,
        /([^(\n]+\.cs)\((\d+),(\d+)\):\s*(?:error|warning)\s+[^:]+:\s*(.+)$/,
        request.entryFile,
        'dotnet'
      );
      return {
        success: res.exitCode === 0 && diagnostics.every((d) => d.severity !== 'error'),
        diagnostics,
        rawStderr: combined,
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['dotnet'],
      };
    } finally {
      await removeTempDir(workDir);
    }
  },

  async runBatch(request: RunRequest): Promise<ExecutionResult> {
    const cap = await this.detectCapability();
    if (!cap.available || !cap.version) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: '.NET SDK (dotnet) is not installed on this server.',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'csharp',
          engine: 'toolchain',
        },
        request
      );
    }

    const safeFiles = request.files.filter((f) => !isDisallowedDotnetBuildFile(f.name));
    if (safeFiles.length === 0) {
      return attachForeignDiagnostics(
        {
          success: false,
          stdout: '',
          stderr: 'No C# source files provided (user .csproj and MSBuild config files are ignored).',
          exitCode: 1,
          executionTimeMs: 0,
          diagnostics: [],
          language: 'csharp',
          engine: 'toolchain',
        },
        request
      );
    }
    const entryCandidate = isDisallowedDotnetBuildFile(request.entryFile)
      ? safeFiles[0].name
      : request.entryFile;
    const { workDir } = await materializeFilesToTempDir(
      safeFiles,
      entryCandidate,
      'cpp-studio-cs-'
    );
    try {
      const major = Number.parseInt(cap.version.split('.')[0] ?? '8', 10) || 8;
      const tfm = `net${major}.0`;
      // Always generate a server-controlled .csproj; never accept user-supplied .csproj files.
      const projectFile = 'SandboxApp.csproj';
      await fsp.writeFile(path.join(workDir, projectFile), buildSafeDotnetCsproj(tfm), 'utf8');

      const hasRestoredAssets = fs.existsSync(path.join(workDir, 'obj', 'project.assets.json'));
      const dotnetArgs = ['run'];
      if (hasRestoredAssets) {
        dotnetArgs.push('--no-restore');
      }
      dotnetArgs.push('--project', projectFile);

      const env = getMinimalRunnerEnv({
        DOTNET_NOLOGO: '1',
        DOTNET_CLI_TELEMETRY_OPTOUT: '1',
        DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1',
      });

      const res = await runBoundedProcess({
        command: 'dotnet',
        args: dotnetArgs,
        cwd: workDir,
        stdin: request.stdin,
        timeoutMs: 15_000,
        env,
      });

      const stderr = sanitizeStderrPaths(res.stderr, workDir);
      const stdout = res.exitCode !== 0 ? sanitizeStderrPaths(res.stdout, workDir) : res.stdout;
      const diagSource = res.exitCode !== 0 ? `${stdout}\n${stderr}` : '';
      return attachForeignDiagnostics(
        {
          success: res.exitCode === 0 && !res.timedOut,
          stdout,
          stderr,
          exitCode: res.exitCode,
          executionTimeMs: res.executionTimeMs,
          timedOut: res.timedOut,
          diagnostics:
            res.exitCode !== 0
              ? parseGenericLineDiagnostics(
                  diagSource,
                  /([^(\n]+\.cs)\((\d+),(\d+)\):\s*error\s+[^:]+:\s*(.+)$/,
                  request.entryFile
                )
              : [],
          language: 'csharp',
          engine: 'toolchain',
        },
        request
      );
    } finally {
      await removeTempDir(workDir);
    }
  },
};

const REGISTERED_RUNNERS = new Map<SupportedLanguageId, LanguageRunner>([
  ['python', pythonRunner],
  ['javascript', jsRunner],
  ['typescript', tsRunner],
  ['sql', sqlRunner],
  ['pseudocode', pseudocodeRunner],
  ['html', htmlRunner],
  ['java', javaRunner],
  ['go', goRunner],
  ['rust', rustRunner],
  ['csharp', csharpRunner],
]);

// -----------------------------------------------------------------------------
// Public Registry API
// -----------------------------------------------------------------------------

export async function probeCapabilities(forceRefresh = false): Promise<CapabilitiesResponse> {
  const config = loadServerConfig();
  const keys = getServerApiKeys();
  const freshAiServerKeysConfigured = {
    gemini: Boolean(keys.gemini),
    anthropic: Boolean(keys.anthropic),
    openai: Boolean(keys.openai),
    ollama: !config.publicCloudMode && config.allowLocalEndpoints,
  };
  const freshAiDefaults = {
    geminiModel: config.defaultGeminiModel,
    geminiWatchdogModel: config.watchdogGeminiModel,
  };

  const hasHealthyCoreCpp = (caps: CapabilitiesResponse): boolean => {
    const cpp = caps.languages.find((l) => l.id === 'cpp');
    const c = caps.languages.find((l) => l.id === 'c');
    return Boolean(cpp?.available && cpp.supportsDebug && c?.available && c.supportsDebug);
  };

  const now = Date.now();
  if (cachedCapabilities && now < cachedCapabilities.expiresAt) {
    // In immutable public cloud containers, once g++/gcc/gdb are confirmed healthy,
    // avoid re-running 15+ compiler/sanitizer link probes on every browser tab focus (?refresh=true).
    // Always return fresh AI key and model configuration.
    if (!forceRefresh || (config.publicCloudMode && hasHealthyCoreCpp(cachedCapabilities.value))) {
      return {
        ...cachedCapabilities.value,
        aiServerKeysConfigured: freshAiServerKeysConfigured,
        aiDefaults: freshAiDefaults,
      };
    }
  }

  if (probingCapabilitiesPromise) {
    const inFlight = await probingCapabilitiesPromise;
    return {
      ...inFlight,
      aiServerKeysConfigured: freshAiServerKeysConfigured,
      aiDefaults: freshAiDefaults,
    };
  }

  const previousUnhealthy = Boolean(
    cachedCapabilities && !hasHealthyCoreCpp(cachedCapabilities.value)
  );
  const shouldForceCppProbe = forceRefresh || previousUnhealthy;

  const runProbe = async (): Promise<CapabilitiesResponse> => {
    // Probe C/C++ toolchain sequentially first so GDB isn't starved by an 11-way Promise.all on 0.1 vCPU hosts.
    // Force-refresh C/C++ toolchain when recovering from an expired unhealthy capability snapshot.
    const cppInfo = await detectCppToolchain(shouldForceCppProbe);
    const compilerErrors = getLastToolchainProbeErrors();
    const [pyCap, jsCap, tsCap, sqlCap, htmlCap, pseudoCap, javaCap, goCap, rustCap, csCap] =
      await Promise.all([
        pythonRunner.detectCapability(),
        jsRunner.detectCapability(),
        tsRunner.detectCapability(),
        sqlRunner.detectCapability(),
        htmlRunner.detectCapability(),
        pseudocodeRunner.detectCapability(),
        javaRunner.detectCapability(),
        goRunner.detectCapability(),
        rustRunner.detectCapability(),
        csharpRunner.detectCapability(),
      ]);

    const pyProbe = await probePythonEnvironment();
    const [cppCheckers, pyCheckers, jsTsCheckers, shellcheckProbe] = await Promise.all([
      probeCppCheckers(forceRefresh, cppInfo),
      probePythonCheckers(pyProbe, forceRefresh),
      probeJsTsCheckers(forceRefresh),
      probeShellcheck(forceRefresh),
    ]);

    const checkers = {
      cppcheck: cppCheckers.cppcheck,
      fanalyzer: cppCheckers.fanalyzer,
      ccache: cppCheckers.ccache,
      asan: cppCheckers.asan,
      ubsan: cppCheckers.ubsan,
      tsan: cppCheckers.tsan,
      pythonAst: pyCheckers.pythonAst,
      ruff: pyCheckers.ruff,
      tsc: jsTsCheckers.tsc,
      biome: jsTsCheckers.biome,
      html: { available: true, binary: 'in-process', note: 'Structural HTML + inline script syntax validator' },
      sqlite: {
        available: sqlCap.available,
        version: sqlCap.version,
        binary: sqlCap.binary,
        note: sqlCap.note,
      },
      pseudocode: {
        available: true,
        version: 'omni-5-dialects',
        binary: 'in-process',
        note: 'Offline AST static analyzer (uninitialized, unused, duplicate labels, type mismatch)',
      },
      dotnet: {
        available: csCap.available,
        version: csCap.version,
        binary: csCap.binary,
        note: csCap.note,
      },
      java: {
        available: javaCap.available,
        version: javaCap.version,
        binary: javaCap.binary,
        note: javaCap.note,
      },
      go: {
        available: goCap.available,
        version: goCap.version,
        binary: goCap.binary,
        note: goCap.note,
      },
      rust: {
        available: rustCap.available,
        version: rustCap.version,
        binary: rustCap.binary,
        note: rustCap.note,
      },
      shellcheck: {
        available: shellcheckProbe.available,
        version: shellcheckProbe.version,
        binary: shellcheckProbe.binary,
        note: shellcheckProbe.available ? 'ShellCheck static analyzer' : 'shellcheck not installed',
      },
    };

    const missingGdbNote = (compiler: 'g++' | 'gcc'): string =>
      cppInfo.gdbProbeError
        ? `GCC ${compiler} available (GDB unavailable: ${cppInfo.gdbProbeError} — step debug disabled)`
        : `GCC ${compiler} available (GDB missing/unavailable — step debug disabled)`;

    const missingCompilerNote = (compiler: 'g++' | 'gcc', err?: string): string =>
      err ? `Server ${compiler} unavailable (${err})` : `Server ${compiler} unavailable`;

    const cppCap: ToolchainCapability = {
      id: 'cpp',
      available: cppInfo.gppAvailable,
      version: cppInfo.gppVersion,
      binary: 'g++',
      executionMode: cppInfo.gppAvailable ? 'native' : 'worker',
      supportsDebug: cppInfo.gppAvailable && cppInfo.gdbAvailable,
      supportsAssembly: cppInfo.gppAvailable,
      note: !cppInfo.gppAvailable
        ? missingCompilerNote('g++', compilerErrors.gppProbeError)
        : cppInfo.gdbAvailable
          ? 'GCC g++ + GDB/MI'
          : missingGdbNote('g++'),
    };

    const cCap: ToolchainCapability = {
      id: 'c',
      available: cppInfo.gccAvailable,
      version: cppInfo.gccVersion,
      binary: 'gcc',
      executionMode: cppInfo.gccAvailable ? 'native' : 'worker',
      supportsDebug: cppInfo.gccAvailable && cppInfo.gdbAvailable,
      supportsAssembly: cppInfo.gccAvailable,
      note: !cppInfo.gccAvailable
        ? missingCompilerNote('gcc', compilerErrors.gccProbeError)
        : cppInfo.gdbAvailable
          ? 'GCC gcc + GDB/MI'
          : missingGdbNote('gcc'),
    };

    const primaryCaps = new Map<SupportedLanguageId, ToolchainCapability>([
      ['cpp', cppCap],
      ['c', cCap],
      ['python', pyCap],
      ['javascript', jsCap],
      ['typescript', tsCap],
      ['sql', sqlCap],
      ['html', htmlCap],
      ['pseudocode', pseudoCap],
      ['java', javaCap],
      ['go', goCap],
      ['rust', rustCap],
      ['csharp', csCap],
    ]);

    const languages: ToolchainCapability[] = SUPPORTED_LANGUAGES.map((lang) => {
      const probed = primaryCaps.get(lang.id);
      if (probed) return probed;
      return {
        id: lang.id,
        available: false,
        executionMode: 'highlight-only',
        note: 'Highlight-Only (No Runtime)',
      };
    });

    const response: CapabilitiesResponse = {
      hostingMode: config.hostingMode,
      publicCloudMode: config.publicCloudMode,
      dockerEnvDetected: hasDockerEnvFile(),
      diskWorkspaceAvailable: !config.publicCloudMode && fs.existsSync(config.workspaceRoot),
      sandboxAvailable: cppInfo.sandboxAvailable,
      platform: process.platform,
      cppStandards: ['c++17', 'c++20', 'c++23', 'c++26'],
      defaultCppStandard: 'c++23',
      languages,
      checkers,
      aiServerKeysConfigured: freshAiServerKeysConfigured,
      aiDefaults: freshAiDefaults,
    };

    const coreHealthy = cppInfo.gppAvailable && cppInfo.gccAvailable && cppInfo.gdbAvailable;
    cachedCapabilities = {
      value: response,
      expiresAt: Date.now() + (coreHealthy ? CAPABILITY_TTL_MS : CAPABILITY_NEGATIVE_TTL_MS),
    };

    return response;
  };

  probingCapabilitiesPromise = runProbe().finally(() => {
    probingCapabilitiesPromise = null;
  });

  return probingCapabilitiesPromise;
}

export async function runLanguageBatch(request: RunRequest): Promise<ExecutionResult> {
  if (request.language === 'cpp' || request.language === 'c') {
    const res = await compileSemaphore.run(() => cppEngine.runBatchCpp(request));
    return attachForeignDiagnostics(res, request);
  }

  const runner = REGISTERED_RUNNERS.get(request.language);
  if (runner) {
    if (request.language === 'pseudocode' || request.language === 'html') {
      return runner.runBatch(request);
    }
    return runnerSemaphore.run(() => runner.runBatch(request));
  }

  return attachForeignDiagnostics(
    {
      success: false,
      stdout: '',
      stderr: `Language "${request.language}" is syntax-highlighted only (no server runtime execution).`,
      exitCode: 1,
      executionTimeMs: 0,
      diagnostics: [],
      language: request.language,
      engine: 'toolchain',
    },
    request
  );
}

async function runStrictCppSyntaxPass(request: RunRequest): Promise<SyntaxCheckOutput> {
  const startedAt = Date.now();
  const toolchain = await detectCppToolchain();
  const isC = request.language === 'c';
  const compilerBin = isC ? 'gcc' : 'g++';
  if ((isC && !toolchain.gccAvailable) || (!isC && !toolchain.gppAvailable)) {
    return {
      success: false,
      diagnostics: [
        {
          severity: 'error',
          message: `${compilerBin} compiler is not available on this host.`,
          line: 1,
          column: 1,
          source: 'gcc',
        },
      ],
      rawStderr: `${compilerBin} compiler is not available on this host.`,
      checkTimeMs: Date.now() - startedAt,
    };
  }

  try {
    assertSafeCppSourceDirectives(request.files);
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
        checkersUsed: [compilerBin],
      };
    }
    throw err;
  }

  const validatedStandard: CppStandard | CStandard | undefined = isC
    ? request.standard && C_STANDARD_SET.has(request.standard as CStandard)
      ? (request.standard as CStandard)
      : undefined
    : request.standard && CPP_STANDARD_SET.has(request.standard as CppStandard)
      ? (request.standard as CppStandard)
      : undefined;
  const stdFlag = resolveStandard(validatedStandard, isC);

  const { workDir, entryAbsPath } = await materializeFilesToTempDir(
    request.files,
    request.entryFile,
    'cpp-studio-strictcheck-'
  );
  try {
    const args = [
      `-std=${stdFlag}`,
      '-fsyntax-only',
      '-Wall',
      '-Wextra',
      ...getStrictCppFlags(isC),
      `-I${workDir}`,
      entryAbsPath,
    ];
    const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
    const res = await runBoundedProcess({
      command: compilerBin,
      args,
      cwd: workDir,
      env: env as Record<string, string>,
      timeoutMs: 25_000,
      maxOutputBytes: 1024 * 1024,
    });
    const combinedRaw = [res.stderr, res.stdout].filter(Boolean).join('\n');
    const diagnostics = parseSarifOutput(combinedRaw, workDir);
    const rawStderr = sanitizeCompilerStderr(combinedRaw, workDir);
    return {
      success: res.exitCode === 0 && !diagnostics.some((d) => d.severity === 'error'),
      diagnostics,
      rawStderr,
      checkTimeMs: Date.now() - startedAt,
      checkersUsed: [compilerBin],
    };
  } finally {
    await removeTempDir(workDir);
  }
}

function deduplicateDiagnostics(list: CompilerDiagnostic[]): CompilerDiagnostic[] {
  const seen = new Set<string>();
  const out: CompilerDiagnostic[] = [];
  for (const d of list) {
    const key = `${d.fileName ?? ''}:${d.line}:${d.column}:${d.severity}:${d.ruleId ?? ''}:${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

async function checkShellSyntax(request: RunRequest): Promise<SyntaxCheckOutput> {
  const start = performance.now();
  const probe = await probeShellcheck();
  if (!probe.available || !probe.binary) {
    return {
      success: true,
      diagnostics: [],
      rawStderr: '',
      checkTimeMs: 0,
      checkersUsed: [],
    };
  }

  const { workDir, entryAbsPath } = await materializeFilesToTempDir(
    request.files,
    request.entryFile || 'script.sh',
    'cpp-studio-shcheck-'
  );
  try {
    const res = await runBoundedProcess({
      command: probe.binary,
      args: ['-f', 'json', entryAbsPath],
      cwd: workDir,
      timeoutMs: 6_000,
      maxOutputBytes: 512 * 1024,
    });
    const parsed = JSON.parse(res.stdout || '[]') as Array<{
      line?: number;
      column?: number;
      endLine?: number;
      endColumn?: number;
      level?: string;
      code?: number;
      message?: string;
    }>;
    const diagnostics: CompilerDiagnostic[] = Array.isArray(parsed)
      ? parsed.map((item) => ({
          fileName: request.entryFile,
          severity: item.level === 'error' ? 'error' : item.level === 'warning' ? 'warning' : 'info',
          ruleId: item.code ? `SC${item.code}` : undefined,
          message: sanitizeStderrPaths(item.message ?? 'ShellCheck issue', workDir),
          line: Math.max(1, item.line ?? 1),
          column: Math.max(1, item.column ?? 1),
          endLine: item.endLine,
          endColumn: item.endColumn,
          source: 'shellcheck',
        }))
      : [];
    return {
      success: diagnostics.every((d) => d.severity !== 'error'),
      diagnostics,
      rawStderr: '',
      checkTimeMs: Math.round(performance.now() - start),
      checkersUsed: ['shellcheck'],
    };
  } catch {
    return {
      success: true,
      diagnostics: [],
      rawStderr: '',
      checkTimeMs: Math.round(performance.now() - start),
      checkersUsed: [],
    };
  } finally {
    await removeTempDir(workDir);
  }
}

export async function checkLanguageSyntax(
  request: RunRequest
): Promise<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }> {
  const entryContent = getEntryContent(request);
  const foreignDiagnostics = detectForeignLanguageSyntax(entryContent, request.language);

  if (request.language === 'cpp' || request.language === 'c') {
    const isC = request.language === 'c';
    const baseCheck = await compileSemaphore.run(() =>
      request.strictMode
        ? runStrictCppSyntaxPass(request)
        : cppEngine.checkGccSyntax({
            files: request.files,
            entryFile: request.entryFile,
            standard: request.standard,
            buildMode: request.buildMode,
            isC,
            deepCheck: request.deepCheck,
            strictMode: request.strictMode,
          })
    );

    const checkersUsed = [...(baseCheck.checkersUsed ?? [isC ? 'gcc' : 'g++'])];
    let diagnostics = [...baseCheck.diagnostics];

    if (request.deepCheck) {
      const [cppcheckDiags, fanalyzerDiags] = await Promise.all([
        runCppcheck({
          files: request.files,
          entryFile: request.entryFile,
          standard: request.standard,
          buildMode: request.buildMode,
          isC,
          deepCheck: true,
          strictMode: request.strictMode,
        }),
        runGccFanalyzer({
          files: request.files,
          entryFile: request.entryFile,
          standard: request.standard,
          buildMode: request.buildMode,
          isC,
          deepCheck: true,
          strictMode: request.strictMode,
        }),
      ]);
      if (cppcheckDiags.length > 0) checkersUsed.push('cppcheck');
      if (fanalyzerDiags.length > 0) checkersUsed.push('fanalyzer');
      diagnostics = deduplicateDiagnostics([...diagnostics, ...cppcheckDiags, ...fanalyzerDiags]);
    }

    return {
      ...baseCheck,
      diagnostics,
      success: baseCheck.success && diagnostics.every((d) => d.severity !== 'error'),
      checkersUsed,
      foreignDiagnostics,
    };
  }

  if (request.language === 'bash') {
    const res = await checkShellSyntax(request);
    return { ...res, foreignDiagnostics };
  }

  const runner = REGISTERED_RUNNERS.get(request.language);
  if (runner?.checkSyntax) {
    const res = await runner.checkSyntax(request);
    return { ...res, foreignDiagnostics };
  }

  return {
    success: true,
    diagnostics: [],
    rawStderr: '',
    checkTimeMs: 0,
    foreignDiagnostics,
  };
}

/**
 * Interactive streaming execution fallback for Python / JavaScript / TypeScript
 * over `WS /ws/exec`.
 */
export async function startInteractiveScriptExec(
  request: RunRequest
): Promise<InteractiveExecStartResult> {
  const sessionId = crypto.randomUUID();

  let command: string;
  let buildArgs: (entryAbsPath: string) => string[];
  let tempPrefix: string;
  let memoryLimitMb = 256;

  if (request.language === 'python') {
    const py = await probePythonEnvironment();
    if (!py.available || !py.binary) {
      return {
        started: false,
        compileTimeMs: 0,
        cached: false,
        diagnostics: [
          {
            severity: 'error',
            message: 'Python 3 runtime is not installed on this server.',
            line: 1,
            column: 1,
            source: 'python',
          },
        ],
        cleanup: async () => {},
      };
    }
    command = py.binary;
    // `-u` unbuffers stdout/stderr so prompts like `input("Name: ")` flush immediately
    buildArgs = (entryAbsPath) => ['-u', '-I', '-B', entryAbsPath];
    tempPrefix = 'cpp-studio-pyexec-';
    memoryLimitMb = 256;
  } else if (request.language === 'javascript') {
    command = process.execPath;
    buildArgs = (entryAbsPath) => ['--max-old-space-size=256', entryAbsPath];
    tempPrefix = 'cpp-studio-jsexec-';
    memoryLimitMb = 0;
  } else if (request.language === 'typescript') {
    const tsxCli = resolveTsxCliPath();
    if (!tsxCli) {
      return {
        started: false,
        compileTimeMs: 0,
        cached: false,
        diagnostics: [
          {
            severity: 'error',
            message: 'TSX runtime is not available on this server.',
            line: 1,
            column: 1,
            source: 'ts',
          },
        ],
        cleanup: async () => {},
      };
    }
    command = process.execPath;
    buildArgs = (entryAbsPath) => ['--max-old-space-size=256', tsxCli, entryAbsPath];
    tempPrefix = 'cpp-studio-tsexec-';
    memoryLimitMb = 0;
  } else {
    return {
      started: false,
      compileTimeMs: 0,
      cached: false,
      diagnostics: [],
      cleanup: async () => {},
    };
  }

  const release = await runnerSemaphore.acquire();
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    release();
  };

  let workDir = '';
  try {
    const materialized = await materializeFilesToTempDir(
      request.files,
      request.entryFile,
      tempPrefix
    );
    workDir = materialized.workDir;
    const unixSandbox = getUnixSandboxScriptPath();
    const spawnCmd = unixSandbox ? 'bash' : command;
    const spawnArgs = unixSandbox
      ? [
          unixSandbox,
          '--timeout-ms',
          String(DEFAULT_INTERACTIVE_TIMEOUT_MS),
          '--memory-mb',
          String(memoryLimitMb),
          '--cwd',
          workDir,
          '--',
          command,
          ...buildArgs(materialized.entryAbsPath),
        ]
      : buildArgs(materialized.entryAbsPath);

    const handle = createInteractiveChildHandle(
      sessionId,
      spawnCmd,
      spawnArgs,
      workDir
    );
    handle.onExit(() => {
      releaseOnce();
    });
    return {
      started: true,
      compileTimeMs: 0,
      cached: false,
      diagnostics: [],
      handle,
      cleanup: async () => {
        try {
          await removeTempDir(workDir);
        } finally {
          releaseOnce();
        }
      },
    };
  } catch (err) {
    try {
      if (workDir) {
        await removeTempDir(workDir);
      }
    } finally {
      releaseOnce();
    }
    throw err;
  }
}
