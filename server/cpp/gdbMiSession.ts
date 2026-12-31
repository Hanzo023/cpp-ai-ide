import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CompilerDiagnostic,
  DebugFrame,
  DebugVariable,
  DebugWsServerMessage,
  StepSnapshot,
} from '../../shared/types';
import type { DebugSessionOptions, GdbSessionHandle } from '../../shared/serverContracts';
import { compileSemaphore } from '../config';
import {
  getMinimalRunnerEnv,
  killProcessTree,
  MAX_PROCESS_OUTPUT_BYTES,
  registerActiveChild,
} from '../runners/processHelpers';
import {
  compileCpp,
  detectCppToolchain,
  getLastToolchainProbeErrors,
  withToolchainPath,
} from './gccRunner';
import { sanitizeDiagnosticPath } from './sarifParser';

const SESSION_IDLE_TTL_MS = 60_000;
const MI_COMMAND_TIMEOUT_MS = 15_000;
const STDIN_PROMPT_WAIT_MS = 250;
const MAX_STACK_FRAMES = 12;
const MAX_POINTER_DEREFS = 8;

type MiValue = string | MiObject | MiValue[];
interface MiObject {
  [key: string]: MiValue;
}

interface ParsedMiLine {
  kind: 'result' | 'exec' | 'notify' | 'stream';
  token?: number;
  recordClass: string;
  payload: MiObject;
  streamChar?: '~' | '@' | '&';
  streamText?: string;
}

class MiStreamParser {
  private index = 0;
  constructor(private readonly text: string) {}

  parseKeyValues(): MiObject {
    const obj: MiObject = {};
    while (this.index < this.text.length) {
      this.skipCommaAndWhitespace();
      if (this.index >= this.text.length) break;
      const key = this.readKey();
      if (!key) break;
      if (this.text[this.index] === '=') {
        this.index += 1;
        obj[key] = this.readValue();
      } else {
        obj[key] = '';
      }
    }
    return obj;
  }

  private skipCommaAndWhitespace(): void {
    while (
      this.index < this.text.length &&
      (this.text[this.index] === ',' ||
        this.text[this.index] === ' ' ||
        this.text[this.index] === '\t')
    ) {
      this.index += 1;
    }
  }

  private readKey(): string {
    const start = this.index;
    while (this.index < this.text.length && /[a-zA-Z0-9_-]/.test(this.text[this.index])) {
      this.index += 1;
    }
    return this.text.slice(start, this.index);
  }

  private readValue(): MiValue {
    const ch = this.text[this.index];
    if (ch === '"') return this.readCString();
    if (ch === '{') return this.readTuple();
    if (ch === '[') return this.readList();
    const start = this.index;
    while (
      this.index < this.text.length &&
      this.text[this.index] !== ',' &&
      this.text[this.index] !== '}' &&
      this.text[this.index] !== ']'
    ) {
      this.index += 1;
    }
    return this.text.slice(start, this.index);
  }

  readCString(): string {
    if (this.text[this.index] !== '"') return '';
    this.index += 1;
    let out = '';
    while (this.index < this.text.length) {
      const ch = this.text[this.index++];
      if (ch === '"') break;
      if (ch === '\\' && this.index < this.text.length) {
        const esc = this.text[this.index++];
        switch (esc) {
          case 'n':
            out += '\n';
            break;
          case 'r':
            out += '\r';
            break;
          case 't':
            out += '\t';
            break;
          case '\\':
            out += '\\';
            break;
          case '"':
            out += '"';
            break;
          default:
            out += esc;
            break;
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  private readTuple(): MiObject {
    const obj: MiObject = {};
    this.index += 1; // skip '{'
    while (this.index < this.text.length) {
      if (this.text[this.index] === '}') {
        this.index += 1;
        break;
      }
      if (this.text[this.index] === ',') {
        this.index += 1;
        continue;
      }
      const key = this.readKey();
      if (!key) {
        this.index += 1;
        continue;
      }
      if (this.text[this.index] === '=') {
        this.index += 1;
        obj[key] = this.readValue();
      }
    }
    return obj;
  }

  private readList(): MiValue[] {
    const items: MiValue[] = [];
    this.index += 1; // skip '['
    while (this.index < this.text.length) {
      if (this.text[this.index] === ']') {
        this.index += 1;
        break;
      }
      if (this.text[this.index] === ',') {
        this.index += 1;
        continue;
      }
      // Check for key=value items inside MI list (e.g. stack=[frame={...},frame={...}])
      const save = this.index;
      const maybeKey = this.readKey();
      if (maybeKey && this.text[this.index] === '=') {
        this.index += 1;
        const val = this.readValue();
        items.push({ [maybeKey]: val });
      } else {
        this.index = save;
        items.push(this.readValue());
      }
    }
    return items;
  }
}

function parseMiLine(line: string): ParsedMiLine | null {
  const trimmed = line.replace(/\r$/, '');
  if (!trimmed) return null;

  if (trimmed[0] === '~' || trimmed[0] === '@' || trimmed[0] === '&') {
    const parser = new MiStreamParser(trimmed.slice(1));
    return {
      kind: 'stream',
      recordClass: 'stream',
      payload: {},
      streamChar: trimmed[0] as '~' | '@' | '&',
      streamText: parser.readCString(),
    };
  }

  const resultMatch = trimmed.match(/^(\d*)\^([a-z-]+)(?:,(.*))?$/);
  if (resultMatch) {
    const [, tokStr, cls, rest] = resultMatch;
    return {
      kind: 'result',
      token: tokStr ? Number.parseInt(tokStr, 10) : undefined,
      recordClass: cls,
      payload: rest ? new MiStreamParser(rest).parseKeyValues() : {},
    };
  }

  const asyncMatch = trimmed.match(/^(\*|=)([a-z-]+)(?:,(.*))?$/);
  if (asyncMatch) {
    const [, prefix, cls, rest] = asyncMatch;
    return {
      kind: prefix === '*' ? 'exec' : 'notify',
      recordClass: cls,
      payload: rest ? new MiStreamParser(rest).parseKeyValues() : {},
    };
  }

  return null;
}

const KNOWN_MI_EXEC_CLASSES = new Set(['running', 'stopped']);

function isKnownMiNotifyClass(cls: string): boolean {
  return (
    cls.startsWith('thread-') ||
    cls.startsWith('library-') ||
    cls.startsWith('breakpoint-') ||
    cls.startsWith('cmd-param-') ||
    cls.startsWith('memory-') ||
    cls.startsWith('record-') ||
    cls.startsWith('tsv-') ||
    cls.startsWith('shlib-') ||
    cls === 'download'
  );
}

function isPossibleIncompleteMiPrefix(buf: string): boolean {
  if (/^[~@&](?:"|$)/.test(buf)) return true;
  if ('(gdb)'.startsWith(buf)) return true;
  if (/^\d+\^(?:[a-z-]*(?:,|$))?/.test(buf)) return true;
  if (/^\^(?:[a-z-]*(?:,|$))?/.test(buf)) return true;
  if (/^[*=](?:[a-z-]+(?:,|$)|[a-z-]*$)/.test(buf)) return true;
  return false;
}

const GDB_NOISE_STDERR_RE =
  /(?:^|[\\/])gdb(?:\.exe)?:\s*(?:[^\n]*?\bwarning:\s*)?Couldn't determine a path for the index cache directory\.\s*$/i;

function isPossibleGdbWarningPrefix(text: string): boolean {
  return /(?:^|[\\/])gdb(?:\.exe)?:/i.test(text);
}

function isMiPrompt(line: string): boolean {
  return /^\(gdb\)\s*$/.test(line.replace(/\r$/, ''));
}

function asString(v: MiValue | undefined): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function asObject(v: MiValue | undefined): MiObject | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as MiObject) : undefined;
}

function asArray(v: MiValue | undefined): MiValue[] {
  return Array.isArray(v) ? v : [];
}

function isInsideWorkDir(filePath: string | undefined, workDir: string): boolean {
  if (!filePath) return false;
  const normFile = filePath.replace(/\\/g, '/').toLowerCase();
  const normWork = workDir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return normFile.startsWith(normWork + '/') || !normFile.includes('/');
}

interface PendingResultWaiter {
  token: number;
  resolve: (record: ParsedMiLine) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface PendingStopWaiter {
  resolve: (record: ParsedMiLine) => void;
  reject: (err: Error) => void;
}

function formatMiExecError(miExecCmd: string, rawMsg?: string): string {
  const base = rawMsg?.trim() || `GDB execution failed: ${miExecCmd}`;
  if (/ptrace|could not trace|cannot attach|operation not permitted/i.test(base)) {
    return `${base} — This host container (e.g., Render) may block ptrace / CAP_SYS_PTRACE required by GDB to trace processes.`;
  }
  return base;
}

interface BreakpointEntry {
  file: string;
  line: number;
}

type BreakpointItem =
  | number
  | {
      line: number;
      file?: string;
      fileName?: string;
      path?: string;
    };

type BreakpointInput = BreakpointItem[] | Record<string, number[]>;

const GDB_HARDENING_INIT_SCRIPT = [
  'set confirm off',
  'define shell',
  '  # disabled',
  'end',
  'define python',
  '  # disabled',
  'end',
  'define py',
  '  # disabled',
  'end',
  'define python-interactive',
  '  # disabled',
  'end',
  'define pi',
  '  # disabled',
  'end',
  'define source',
  '  # disabled',
  'end',
  'define attach',
  '  # disabled',
  'end',
  'define dump',
  '  # disabled',
  'end',
  'define dump memory',
  '  # disabled',
  'end',
  'define dump value',
  '  # disabled',
  'end',
  'define dump binary',
  '  # disabled',
  'end',
  'define pipe',
  '  # disabled',
  'end',
  'define make',
  '  # disabled',
  'end',
  '',
].join('\n');

const GDB_FALLBACK_BLOCKED_LINE_RE =
  /^\s*(?:!|\d*-|(?:shell|python|py|python-interactive|pi|source|attach|dump|pipe|make|define|interpreter-exec|exec-file|add-symbol-file|symbol-file|target|remote|call|eval)\b)/i;

function sanitizeFallbackStdinData(data: string): string | null {
  const lines = data.split(/(?<=\n)/);
  const safeLines: string[] = [];
  for (const line of lines) {
    if (!line) continue;
    if (GDB_FALLBACK_BLOCKED_LINE_RE.test(line)) {
      return null;
    }
    safeLines.push(line);
  }
  return safeLines.join('');
}

async function createInferiorStdinFifo(
  workDir: string
): Promise<{ fifoName: string; fifoPath: string; fd: number } | null> {
  if (process.platform === 'win32') return null;
  const fifoName = `.studio_inferior_in_${crypto.randomBytes(6).toString('hex')}.fifo`;
  const fifoPath = path.join(workDir, fifoName);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('mkfifo', ['-m', '0600', fifoPath], {
        cwd: workDir,
        stdio: 'ignore',
        shell: false,
      });
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error('mkfifo timed out'));
      }, 3_000);
      timer.unref?.();
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`mkfifo exited with code ${code ?? -1}`));
      });
    });
    // Open O_RDWR | O_NONBLOCK so Node holds the write end without blocking, and the inferior
    // can immediately open the read end via `< fifoName` without deadlocking or seeing premature EOF.
    const fd = fs.openSync(fifoPath, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    return { fifoName, fifoPath, fd };
  } catch {
    await fs.promises.unlink(fifoPath).catch(() => {});
    return null;
  }
}

function normalizeBreakpointFilePath(
  rawFile: string | undefined,
  fallbackEntryFile: string,
  workDir: string
): string | null {
  const candidate = (rawFile && rawFile.trim() ? rawFile : fallbackEntryFile)
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');
  if (!candidate) return null;
  if (/[\u0000-\u001f\u007f"']/.test(candidate)) return null;
  if (path.isAbsolute(candidate) || candidate.startsWith('/') || /^[a-zA-Z]:/.test(candidate)) {
    return null;
  }
  const normalized = path.posix.normalize(candidate);
  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.startsWith('/') ||
    normalized.startsWith('-') ||
    normalized.split('/').some((seg) => seg.startsWith('-'))
  ) {
    return null;
  }
  if (workDir) {
    const rootResolved = path.resolve(workDir);
    const targetResolved = path.resolve(rootResolved, normalized);
    if (!targetResolved.startsWith(rootResolved + path.sep)) {
      return null;
    }
  }
  return normalized;
}

function normalizeBreakpoints(
  input: BreakpointInput | undefined,
  fallbackEntryFile: string,
  workDir: string
): BreakpointEntry[] {
  if (!input) return [];
  const entries: BreakpointEntry[] = [];
  const seen = new Set<string>();

  const push = (rawFile: string | undefined, rawLine: unknown) => {
    if (typeof rawLine !== 'number' || !Number.isInteger(rawLine) || rawLine <= 0) return;
    const file = normalizeBreakpointFilePath(rawFile, fallbackEntryFile, workDir);
    if (!file) return;
    const key = `${file}:${rawLine}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ file, line: rawLine });
  };

  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'number') {
        push(undefined, item);
      } else if (item && typeof item === 'object') {
        const obj = item as { line?: unknown; file?: unknown; fileName?: unknown; path?: unknown };
        const file =
          typeof obj.fileName === 'string'
            ? obj.fileName
            : typeof obj.file === 'string'
              ? obj.file
              : typeof obj.path === 'string'
                ? obj.path
                : undefined;
        push(file, obj.line);
      }
    }
  } else if (typeof input === 'object') {
    for (const [fileKey, lines] of Object.entries(input)) {
      if (!Array.isArray(lines)) continue;
      for (const line of lines) {
        push(fileKey, line);
      }
    }
  }

  return entries;
}

function cloneBreakpointInput(input: BreakpointInput | undefined): BreakpointInput {
  if (!input) return [];
  if (Array.isArray(input)) return [...input];
  const copy: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(input)) {
    if (Array.isArray(v)) copy[k] = [...v];
  }
  return copy;
}

function formatBreakInsertLocation(file: string, line: number): string {
  const spec = `${file}:${line}`;
  return /^[a-zA-Z0-9._/:-]+$/.test(spec) ? spec : `"${spec}"`;
}

/**
 * Starts a real `gdb -q -i=mi` step debugging session against `-g -O0` compiled C/C++ code.
 * Note: `start()` and step methods both emit `{ type: 'snapshot', snapshot }` to `onEvent`
 * listeners AND return `StepSnapshot | null` directly.
 */
export async function startDebugSession(options: DebugSessionOptions): Promise<GdbSessionHandle> {
  const sessionId = crypto.randomUUID();
  const isC = path.extname(options.entryFile).toLowerCase() === '.c';
  const listeners = new Set<(event: DebugWsServerMessage) => void>();

  const emit = (event: DebugWsServerMessage) => {
    for (const listener of listeners) {
      listener(event);
    }
  };

  let gdbProcess: ChildProcess | null = null;
  let compileCleanup: (() => Promise<void>) | null = null;
  let workDir = '';
  let inferiorStdinFd: number | null = null;
  let inferiorStdinFifoName: string | null = null;
  let closed = false;
  let started = false;
  let reachedMain = false;
  let inferiorRunning = false;
  let stepIndex = 0;
  let nextToken = 1;
  let stdoutSoFar = '';
  let lastUnnewlinedStdout = '';
  let userBreakpointIds: string[] = [];
  let pendingBreakpoints: BreakpointInput = cloneBreakpointInput(
    options.breakpoints as BreakpointInput | undefined
  );
  const queuedStdinLines: string[] = options.stdin
    ? options.stdin.split(/(?<=\n)/).filter((s) => s.length > 0)
    : [];

  const prevVarValues = new Map<string, string>();
  const pendingResults = new Map<number, PendingResultWaiter>();
  let stopWaiter: PendingStopWaiter | null = null;
  let readyWaiter: { resolve: () => void; reject: (err: Error) => void; timer: NodeJS.Timeout } | null = null;
  let readyReceived = false;
  let activeThreadId = '1';
  let stdinPromptTimer: NodeJS.Timeout | null = null;
  let idleTtlTimer: NodeJS.Timeout | null = null;
  let rawBuffer = '';
  let pendingStderrLine = '';
  let stdoutTruncated = false;

  const closeInferiorStdin = () => {
    if (inferiorStdinFd !== null) {
      const fd = inferiorStdinFd;
      inferiorStdinFd = null;
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore already-closed fd
      }
    }
    inferiorStdinFifoName = null;
  };

  const clearTimers = () => {
    if (stdinPromptTimer) {
      clearTimeout(stdinPromptTimer);
      stdinPromptTimer = null;
    }
    if (idleTtlTimer) {
      clearTimeout(idleTtlTimer);
      idleTtlTimer = null;
    }
  };

  const resetIdleTtl = () => {
    if (closed) return;
    if (idleTtlTimer) clearTimeout(idleTtlTimer);
    idleTtlTimer = setTimeout(() => {
      void stop();
    }, SESSION_IDLE_TTL_MS);
  };

  const failPendingWaiters = (reason: string) => {
    for (const waiter of pendingResults.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    pendingResults.clear();
    if (stopWaiter) {
      const sw = stopWaiter;
      stopWaiter = null;
      sw.reject(new Error(reason));
    }
    if (readyWaiter) {
      const rw = readyWaiter;
      readyWaiter = null;
      clearTimeout(rw.timer);
      rw.reject(new Error(reason));
    }
  };

  const pushInferiorStdout = (chunk: string) => {
    if (!chunk) return;
    if (stdoutSoFar.length < MAX_PROCESS_OUTPUT_BYTES) {
      const remaining = MAX_PROCESS_OUTPUT_BYTES - stdoutSoFar.length;
      if (chunk.length <= remaining) {
        stdoutSoFar += chunk;
      } else {
        stdoutSoFar += chunk.slice(0, remaining);
        stdoutTruncated = true;
      }
    } else if (!stdoutTruncated) {
      stdoutTruncated = true;
      emit({ type: 'stderr', data: '\n[Debug output truncated: 1 MB limit exceeded]\n' });
      void stop();
      return;
    }
    const lastNl = chunk.lastIndexOf('\n');
    if (lastNl >= 0) {
      lastUnnewlinedStdout = chunk.slice(lastNl + 1);
    } else {
      lastUnnewlinedStdout += chunk;
    }
    emit({ type: 'stdout', data: chunk });
  };

  const handleParsedLine = (line: string) => {
    const cleanLine = line.replace(/\r$/, '');
    if (!cleanLine) {
      // With unbufferedStdout (_IONBF), `std::endl` / `'\n'` often arrives as its own
      // chunk after the preceding text was already flushed. Preserve it while inferior runs.
      if (inferiorRunning) {
        pushInferiorStdout('\n');
      }
      return;
    }
    if (isMiPrompt(cleanLine)) {
      if (!readyReceived) {
        readyReceived = true;
        if (readyWaiter) {
          const rw = readyWaiter;
          readyWaiter = null;
          clearTimeout(rw.timer);
          rw.resolve();
        }
      }
      return;
    }

    const parsed = parseMiLine(cleanLine);
    if (!parsed) {
      // Any non-MI line emitted while inferior is running is target stdout.
      if (inferiorRunning) {
        pushInferiorStdout(cleanLine + '\n');
      }
      return;
    }

    if (parsed.kind === 'stream') {
      if (parsed.streamChar === '@' && parsed.streamText) {
        pushInferiorStdout(parsed.streamText);
      }
      return;
    }

    if (parsed.kind === 'result') {
      if (parsed.recordClass === 'running') {
        inferiorRunning = true;
      }
      if (parsed.token !== undefined) {
        const waiter = pendingResults.get(parsed.token);
        if (waiter) {
          pendingResults.delete(parsed.token);
          clearTimeout(waiter.timer);
          waiter.resolve(parsed);
        }
      }
      return;
    }

    if (parsed.kind === 'exec') {
      if (parsed.recordClass === 'running') {
        inferiorRunning = true;
      } else if (parsed.recordClass === 'stopped') {
        inferiorRunning = false;
        if (stdinPromptTimer) {
          clearTimeout(stdinPromptTimer);
          stdinPromptTimer = null;
        }
        if (stopWaiter) {
          const sw = stopWaiter;
          stopWaiter = null;
          sw.resolve(parsed);
        }
      } else if (inferiorRunning && !KNOWN_MI_EXEC_CLASSES.has(parsed.recordClass)) {
        // Inferior stdout lines like `*done` or `*result` match the MI exec regex; forward them.
        pushInferiorStdout(cleanLine + '\n');
      }
      return;
    }

    if (parsed.kind === 'notify' && inferiorRunning && !isKnownMiNotifyClass(parsed.recordClass)) {
      // Inferior stdout lines like `=result` match the MI notify regex; forward them.
      pushInferiorStdout(cleanLine + '\n');
    }
  };

  const processStdoutBuffer = () => {
    while (rawBuffer.length > 0) {
      const nlIdx = rawBuffer.indexOf('\n');
      if (nlIdx !== -1) {
        const segment = rawBuffer.slice(0, nlIdx);
        rawBuffer = rawBuffer.slice(nlIdx + 1);

        // If un-newlined target stdout got glued directly before an MI record on the same line
        // (e.g. `Enter n: *stopped,reason="..."`), split off the stdout prefix cleanly.
        const gluedMiIdx = segment.search(
          /(\*(?:stopped|running)(?:,|$)|=(?:thread-|library-|breakpoint-|cmd-param-)|\d+\^(?:done|running|error|exit|connected)(?:,|$)|\(gdb\)\s*$)/
        );
        if (inferiorRunning && gluedMiIdx > 0) {
          const stdoutPrefix = segment.slice(0, gluedMiIdx);
          const miRest = segment.slice(gluedMiIdx);
          if (stdoutPrefix) pushInferiorStdout(stdoutPrefix);
          handleParsedLine(miRest);
        } else {
          handleParsedLine(segment);
        }
        continue;
      }

      // Incomplete line without '\n': check for `(gdb) ` prompt or un-newlined inferior stdout.
      if (/^\(gdb\)\s*$/.test(rawBuffer)) {
        const promptLine = rawBuffer;
        rawBuffer = '';
        handleParsedLine(promptLine);
        continue;
      }

      if (inferiorRunning && !isPossibleIncompleteMiPrefix(rawBuffer)) {
        const embeddedMi = rawBuffer.search(
          /(\*(?:stopped|running)|=(?:thread-|library-|breakpoint-)|\d+\^(?:done|running|error|exit)|\(gdb\))/
        );
        if (embeddedMi > 0) {
          const stdoutPrefix = rawBuffer.slice(0, embeddedMi);
          rawBuffer = rawBuffer.slice(embeddedMi);
          pushInferiorStdout(stdoutPrefix);
          continue;
        }
        if (embeddedMi === -1) {
          // Stream un-newlined prompt immediately (e.g., `cout << "Enter n: ";`)
          const chunk = rawBuffer;
          rawBuffer = '';
          pushInferiorStdout(chunk);
        }
      }
      break;
    }
  };

  const sendMiCommand = (cmd: string, timeoutMs = MI_COMMAND_TIMEOUT_MS): Promise<ParsedMiLine> => {
    if (closed || !gdbProcess || !gdbProcess.stdin || gdbProcess.stdin.destroyed) {
      return Promise.reject(new Error('GDB session is closed.'));
    }
    const token = nextToken++;
    return new Promise<ParsedMiLine>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingResults.delete(token);
        reject(new Error(`GDB MI command timed out: ${cmd}`));
      }, timeoutMs);

      pendingResults.set(token, { token, resolve, reject, timer });
      gdbProcess!.stdin!.write(`${token}${cmd}\n`);
    });
  };

  const writeInferiorStdin = (data: string): boolean => {
    if (closed || !data) return false;
    if (inferiorStdinFd !== null) {
      // Dedicated Unix FIFO: bytes reach ONLY the inferior's fd 0 and can never be parsed by GDB MI.
      try {
        const buf = Buffer.from(data, 'utf8');
        let offset = 0;
        while (offset < buf.length) {
          const written = fs.writeSync(inferiorStdinFd, buf, offset, buf.length - offset);
          if (written <= 0) break;
          offset += written;
        }
        return true;
      } catch {
        return false;
      }
    }

    // Windows fallback (no mkfifo): never write unless inferior is actively running,
    // and reject lines starting with GDB/MI command prefixes.
    if (!inferiorRunning || !gdbProcess?.stdin || gdbProcess.stdin.destroyed) {
      return false;
    }
    const safe = sanitizeFallbackStdinData(data);
    if (safe === null || safe.length === 0) {
      return false;
    }
    try {
      gdbProcess.stdin.write(safe);
      return true;
    } catch {
      return false;
    }
  };

  const armStdinWatcher = () => {
    if (stdinPromptTimer) clearTimeout(stdinPromptTimer);
    stdinPromptTimer = setTimeout(() => {
      if (closed || !inferiorRunning) return;
      if (queuedStdinLines.length > 0) {
        const nextChunk = queuedStdinLines.shift()!;
        const toSend = nextChunk.endsWith('\n') ? nextChunk : `${nextChunk}\n`;
        writeInferiorStdin(toSend);
        armStdinWatcher();
      } else if (reachedMain) {
        emit({
          type: 'waiting_stdin',
          prompt: lastUnnewlinedStdout || undefined,
        });
      }
    }, STDIN_PROMPT_WAIT_MS);
  };

  const runExecAndAwaitStop = async (miExecCmd: string): Promise<ParsedMiLine> => {
    if (stopWaiter || inferiorRunning) {
      throw new Error('Another debug execution step is already in progress.');
    }
    let myWaiter!: PendingStopWaiter;
    const stopPromise = new Promise<ParsedMiLine>((resolve, reject) => {
      myWaiter = { resolve, reject };
      stopWaiter = myWaiter;
    });

    try {
      const res = await sendMiCommand(miExecCmd);
      if (res.recordClass === 'error') {
        if (stopWaiter === myWaiter) {
          stopWaiter = null;
        }
        throw new Error(formatMiExecError(miExecCmd, asString(res.payload.msg)));
      }
    } catch (err) {
      if (stopWaiter === myWaiter) {
        stopWaiter = null;
      }
      throw err;
    }

    // *stopped can arrive in the same stdout chunk as ^running and resolve myWaiter before
    // this continuation resumes; only mark running and arm the stdin watcher if still waiting.
    if (stopWaiter === myWaiter) {
      inferiorRunning = true;
      armStdinWatcher();
    }
    return stopPromise;
  };

  const parseVariables = async (
    items: MiValue[],
    frameLevel: number,
    functionName: string,
    threadId: string
  ): Promise<{ vars: DebugVariable[]; changedNames: string[] }> => {
    const vars: DebugVariable[] = [];
    const changedNames: string[] = [];
    let pointerDerefCount = 0;

    for (const item of items) {
      const obj = asObject(item);
      if (!obj) continue;
      const name = asString(obj.name);
      if (!name) continue;
      const type = asString(obj.type) ?? '';
      const value = asString(obj.value) ?? '';

      const key = `${functionName}:${frameLevel}:${name}`;
      const prev = prevVarValues.get(key);
      const changed = prev !== undefined && prev !== value;
      if (changed) changedNames.push(name);
      prevVarValues.set(key, value);

      const isPointer = /\*/.test(type);
      let pointsTo: string | null | undefined;

      if (
        isPointer &&
        frameLevel === 0 &&
        pointerDerefCount < MAX_POINTER_DEREFS &&
        /^0x[0-9a-fA-F]+/.test(value) &&
        !/^0x0+\b/.test(value) &&
        !/<__xd_z>/.test(value)
      ) {
        pointerDerefCount += 1;
        try {
          const exprRes = await sendMiCommand(
            `-data-evaluate-expression --thread ${threadId} --frame 0 "*${name}"`,
            3000
          );
          if (exprRes.recordClass === 'done') {
            pointsTo = asString(exprRes.payload.value) ?? null;
          } else {
            pointsTo = null;
          }
        } catch {
          pointsTo = null;
        }
      }

      vars.push({
        name,
        type,
        value,
        isPointer: isPointer || undefined,
        pointsTo,
        changed: changed || undefined,
        previousValue: changed ? prev : undefined,
      });
    }

    return { vars, changedNames };
  };

  const buildSnapshot = async (stopRecord: ParsedMiLine): Promise<StepSnapshot | null> => {
    const reason = asString(stopRecord.payload.reason);
    if (reason === 'exited-normally' || reason === 'exited' || reason === 'exited-signalled') {
      const codeStr = asString(stopRecord.payload['exit-code']);
      const exitCode = codeStr ? Number.parseInt(codeStr, 8) || Number.parseInt(codeStr, 10) || 0 : 0;
      emit({
        type: 'exited',
        exitCode,
        message: reason,
      });
      return null;
    }

    let threadId = asString(stopRecord.payload['thread-id']);
    if (!threadId || !/^\d+$/.test(threadId)) {
      try {
        const threadInfo = await sendMiCommand('-thread-info', 2000);
        const currentThread = asString(threadInfo.payload['current-thread-id']);
        if (currentThread && /^\d+$/.test(currentThread)) {
          threadId = currentThread;
        }
      } catch {
        // Fall back to previous activeThreadId ('1' initially)
      }
    }
    if (threadId && /^\d+$/.test(threadId)) {
      activeThreadId = threadId;
    }

    const framesRes = await sendMiCommand(`-stack-list-frames 0 ${MAX_STACK_FRAMES - 1}`);
    const rawStack = asArray(framesRes.payload.stack);

    const callStack: DebugFrame[] = [];
    const allChanged: string[] = [];

    for (const rawEntry of rawStack) {
      const wrapper = asObject(rawEntry);
      const frameObj = asObject(wrapper?.frame) ?? wrapper;
      if (!frameObj) continue;

      const level = Number.parseInt(asString(frameObj.level) ?? '0', 10) || 0;
      const functionName = asString(frameObj.func) ?? '??';
      const fullname = asString(frameObj.fullname) ?? asString(frameObj.file);
      const fileName = sanitizeDiagnosticPath(fullname, workDir);
      const line = Math.max(1, Number.parseInt(asString(frameObj.line) ?? '1', 10) || 1);

      let frameArgs: DebugVariable[] = [];
      let frameLocals: DebugVariable[] = [];

      if (callStack.length < 8) {
        try {
          const argsRes = await sendMiCommand(
            `-stack-list-arguments --thread ${activeThreadId} --frame ${level} --simple-values ${level} ${level}`,
            4000
          );
          const stackArgs = asArray(argsRes.payload['stack-args']);
          const firstArgFrame = asObject(stackArgs[0]);
          const argFrameObj = asObject(firstArgFrame?.frame) ?? firstArgFrame;
          const argList = asArray(argFrameObj?.args);
          const parsedArgs = await parseVariables(argList, level, functionName, activeThreadId);
          frameArgs = parsedArgs.vars;
          allChanged.push(...parsedArgs.changedNames);
        } catch {
          // ignore unavailable frame args
        }

        try {
          const localsRes = await sendMiCommand(
            `-stack-list-locals --thread ${activeThreadId} --frame ${level} --simple-values`,
            4000
          );
          const parsedLocals = await parseVariables(
            asArray(localsRes.payload.locals),
            level,
            functionName,
            activeThreadId
          );
          frameLocals = parsedLocals.vars;
          allChanged.push(...parsedLocals.changedNames);
        } catch {
          // ignore unavailable locals
        }
      }

      callStack.push({
        level,
        functionName,
        fileName,
        line,
        arguments: frameArgs,
        locals: frameLocals,
      });
    }

    const topFrame = callStack[0];
    const stopFrame = asObject(stopRecord.payload.frame);
    const snapshot: StepSnapshot = {
      stepIndex: stepIndex++,
      fileName:
        topFrame?.fileName ??
        sanitizeDiagnosticPath(
          asString(stopFrame?.fullname) ?? asString(stopFrame?.file),
          workDir
        ),
      line: topFrame?.line ?? (Number.parseInt(asString(stopFrame?.line) ?? '1', 10) || 1),
      reason,
      callStack,
      heap: [],
      stdoutSoFar,
      changedVariables: Array.from(new Set(allChanged)),
    };

    emit({ type: 'snapshot', snapshot });
    return snapshot;
  };

  const applyBreakpoints = async (input: BreakpointInput): Promise<void> => {
    if (userBreakpointIds.length > 0) {
      await sendMiCommand(`-break-delete ${userBreakpointIds.join(' ')}`).catch(() => {});
      userBreakpointIds = [];
    }

    const entries = normalizeBreakpoints(input, options.entryFile, workDir);
    for (const { file, line } of entries) {
      try {
        const location = formatBreakInsertLocation(file, line);
        const res = await sendMiCommand(`-break-insert -f -- ${location}`);
        const bkpt = asObject(res.payload.bkpt);
        const id = asString(bkpt?.number);
        if (id) userBreakpointIds.push(id);
      } catch {
        // Ignore invalid/non-executable line breakpoints
      }
    }
  };

  const stop = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    clearTimers();
    closeInferiorStdin();
    failPendingWaiters('Debug session stopped.');

    if (gdbProcess) {
      const proc = gdbProcess;
      gdbProcess = null;
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write(`${nextToken++}-gdb-exit\n`);
        }
      } catch {
        // ignore
      }
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const killTimer = setTimeout(() => {
          killProcessTree(proc);
          finish();
        }, 400);
        proc.once('close', () => {
          clearTimeout(killTimer);
          finish();
        });
        if (proc.exitCode !== null) {
          clearTimeout(killTimer);
          finish();
        }
      });
    }

    if (compileCleanup) {
      const cleanup = compileCleanup;
      compileCleanup = null;
      await cleanup();
    }
    listeners.clear();
    prevVarValues.clear();
    queuedStdinLines.length = 0;
  };

  const start = async (): Promise<StepSnapshot | null> => {
    if (closed) return null;
    if (started) {
      throw new Error('Debug session already started.');
    }
    started = true;
    resetIdleTtl();

    let toolchain = await detectCppToolchain();
    if (closed) return null;
    const compilerAvailable = (tc: typeof toolchain) => (isC ? tc.gccAvailable : tc.gppAvailable);
    if (!toolchain.gdbAvailable || !compilerAvailable(toolchain)) {
      toolchain = await detectCppToolchain(true);
      if (closed) return null;
    }
    if (!compilerAvailable(toolchain)) {
      const compilerBin = isC ? 'gcc' : 'g++';
      const probeErrors = getLastToolchainProbeErrors();
      const probeErr = isC ? probeErrors.gccProbeError : probeErrors.gppProbeError;
      const detail = probeErr ? ` (${probeErr})` : '';
      const msg =
        `${compilerBin} compiler is missing or unavailable on this backend host${detail}. On Render, ensure the service runs with runtime: docker (Dockerfile installs g++) rather than runtime: node.`;
      emit({ type: 'error', message: msg });
      await stop();
      return null;
    }
    if (!toolchain.gdbAvailable) {
      const detail = toolchain.gdbProbeError ? ` (${toolchain.gdbProbeError})` : '';
      const msg =
        `GDB debugger is missing or unavailable on this backend host${detail}. On Render, ensure the service runs with runtime: docker (Dockerfile installs gdb) rather than runtime: node.`;
      emit({ type: 'error', message: msg });
      await stop();
      return null;
    }

    const compileResult = await compileSemaphore.run(() =>
      compileCpp({
        files: options.files,
        entryFile: options.entryFile,
        standard: options.standard,
        buildMode: options.buildMode,
        isC,
        debugSymbols: true,
        unbufferedStdout: true,
      })
    );
    if (closed) {
      await compileResult.cleanup();
      return null;
    }
    compileCleanup = compileResult.cleanup;
    workDir = compileResult.workDir;

    if (!compileResult.success || !compileResult.binaryPath) {
      const diagnostics: CompilerDiagnostic[] = compileResult.diagnostics;
      emit({
        type: 'error',
        message: compileResult.rawStderr || 'Compilation failed for debug session.',
        diagnostics,
      });
      await stop();
      return null;
    }

    const initScriptPath = path.join(
      workDir,
      `.studio_gdb_init_${crypto.randomBytes(6).toString('hex')}.gdb`
    );
    await fs.promises.writeFile(initScriptPath, GDB_HARDENING_INIT_SCRIPT, {
      encoding: 'utf8',
      mode: 0o600,
    });

    const fifo = await createInferiorStdinFifo(workDir);
    if (closed) {
      if (fifo) {
        try {
          fs.closeSync(fifo.fd);
        } catch {
          // ignore
        }
      }
      await stop();
      return null;
    }
    if (fifo) {
      inferiorStdinFd = fifo.fd;
      inferiorStdinFifoName = fifo.fifoName;
    }

    const env = withToolchainPath(getMinimalRunnerEnv(), toolchain.mingwBinDir);
    const proc = spawn(
      'gdb',
      [
        '-q',
        '-nx',
        '-iex',
        'set auto-load off',
        '-x',
        initScriptPath,
        '-i=mi',
        compileResult.binaryPath,
      ],
      {
        cwd: workDir,
        env,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      }
    );
    registerActiveChild(proc);
    gdbProcess = proc;

    proc.stdout?.on('data', (chunk: Buffer) => {
      if (rawBuffer.length > MAX_PROCESS_OUTPUT_BYTES * 2) {
        rawBuffer = rawBuffer.slice(-MAX_PROCESS_OUTPUT_BYTES);
      }
      rawBuffer += chunk.toString('utf8');
      processStdoutBuffer();
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const combined = pendingStderrLine + chunk.toString('utf8');
      pendingStderrLine = '';
      let start = 0;
      let nlIdx = combined.indexOf('\n', start);
      while (nlIdx !== -1) {
        const line = combined.slice(start, nlIdx).replace(/\r$/, '');
        if (!GDB_NOISE_STDERR_RE.test(line)) {
          const withEnding = combined.slice(start, nlIdx + 1);
          if (withEnding.trim()) {
            emit({ type: 'stderr', data: withEnding });
          }
        }
        start = nlIdx + 1;
        nlIdx = combined.indexOf('\n', start);
      }
      const remainder = combined.slice(start);
      if (remainder) {
        if (isPossibleGdbWarningPrefix(remainder) && remainder.length < 512) {
          pendingStderrLine = remainder;
        } else if (remainder.trim()) {
          emit({ type: 'stderr', data: remainder });
        }
      }
    });

    proc.stdin?.on('error', () => {});

    proc.on('error', (err) => {
      clearTimers();
      closeInferiorStdin();
      failPendingWaiters(`GDB failed to start: ${err.message}`);
      if (!closed) {
        closed = true;
        emit({ type: 'error', message: `GDB failed to start: ${err.message}` });
        if (compileCleanup) {
          const c = compileCleanup;
          compileCleanup = null;
          void c();
        }
      }
    });

    proc.on('close', (code) => {
      clearTimers();
      closeInferiorStdin();
      if (rawBuffer) {
        const leftover = rawBuffer;
        rawBuffer = '';
        if (!isMiPrompt(leftover) && !parseMiLine(leftover)) {
          pushInferiorStdout(leftover);
        }
      }
      if (pendingStderrLine) {
        const tail = pendingStderrLine;
        pendingStderrLine = '';
        if (!GDB_NOISE_STDERR_RE.test(tail.replace(/\r$/, '')) && tail.trim()) {
          emit({ type: 'stderr', data: tail });
        }
      }
      failPendingWaiters('GDB process exited.');
      if (!closed) {
        closed = true;
        emit({ type: 'exited', exitCode: code ?? 0 });
        if (compileCleanup) {
          const c = compileCleanup;
          compileCleanup = null;
          void c();
        }
      }
    });

    try {
      // Wait for initial `(gdb)` prompt.
      if (!readyReceived) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            readyWaiter = null;
            reject(new Error('GDB MI failed to initialize.'));
          }, 15_000);
          readyWaiter = { resolve, reject, timer };
        });
      }

      if (closed) return null;
      // Keep mi-async off: on GDB 15.1, mi-async on intermittently fails to reap/report
      // inferior exit cleanly. This session never issues MI commands while the inferior runs.
      await sendMiCommand('-gdb-set mi-async off').catch(() => {});
      await sendMiCommand('-gdb-set pagination off').catch(() => {});
      await sendMiCommand('-gdb-set print pretty off').catch(() => {});
      if (inferiorStdinFifoName) {
        await sendMiCommand(`-exec-arguments < ${inferiorStdinFifoName}`);
      }
      const mainBreakRes = await sendMiCommand('-break-insert main');
      if (mainBreakRes.recordClass === 'error') {
        const reason = asString(mainBreakRes.payload.msg) ?? 'Could not set breakpoint on main.';
        emit({
          type: 'stderr',
          data: `[GDB warning] Failed to set breakpoint on main (missing debug symbols or main symbol): ${reason}\n`,
        });
      }

      const hasPendingBreakpoints = Array.isArray(pendingBreakpoints)
        ? pendingBreakpoints.length > 0
        : Object.keys(pendingBreakpoints).length > 0;
      if (hasPendingBreakpoints) {
        await applyBreakpoints(pendingBreakpoints);
      }

      emit({ type: 'started', sessionId });
      const stopRecord = await runExecAndAwaitStop('-exec-run');
      reachedMain = true;
      return buildSnapshot(stopRecord);
    } catch (err) {
      await stop();
      throw err;
    }
  };

  const stepCommand = async (miCmd: string, skipSystemHeaders = false): Promise<StepSnapshot | null> => {
    if (closed || !gdbProcess) return null;
    resetIdleTtl();
    let stopRecord = await runExecAndAwaitStop(miCmd);

    if (skipSystemHeaders) {
      for (let hops = 0; hops < 2; hops++) {
        const reason = asString(stopRecord.payload.reason);
        if (reason !== 'end-stepping-range') break;
        const stopFrame = asObject(stopRecord.payload.frame);
        const fullname = asString(stopFrame?.fullname) ?? asString(stopFrame?.file);
        if (!fullname || isInsideWorkDir(fullname, workDir)) break;
        stopRecord = await runExecAndAwaitStop('-exec-finish');
      }
    }

    return buildSnapshot(stopRecord);
  };

  return {
    sessionId,
    start,
    stepOver: () => stepCommand('-exec-next'),
    stepInto: () => stepCommand('-exec-step', true),
    stepOut: () => stepCommand('-exec-finish'),
    continueExec: () => stepCommand('-exec-continue'),
    setBreakpoints: async (lines: BreakpointInput) => {
      pendingBreakpoints = cloneBreakpointInput(lines);
      if (!closed && gdbProcess && !inferiorRunning) {
        resetIdleTtl();
        await applyBreakpoints(pendingBreakpoints);
      }
    },
    sendStdin: (data: string) => {
      if (closed) return;
      resetIdleTtl();
      if (data.includes('\n')) {
        lastUnnewlinedStdout = '';
      }
      if (inferiorStdinFd !== null) {
        // Unix FIFO path: ALWAYS write strictly to the inferior FIFO (or queue for FIFO), NEVER gdbProcess.stdin.
        if (inferiorRunning) {
          writeInferiorStdin(data);
          armStdinWatcher();
        } else {
          queuedStdinLines.push(data);
        }
        return;
      }

      // Windows fallback path: sanitize/reject GDB command prefixes when inferior is not actively running.
      if (inferiorRunning) {
        if (writeInferiorStdin(data)) {
          armStdinWatcher();
        }
      } else {
        const safe = sanitizeFallbackStdinData(data);
        if (safe !== null && safe.length > 0) {
          queuedStdinLines.push(safe);
        }
      }
    },
    stop,
    onEvent: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
