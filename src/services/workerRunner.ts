import { detectForeignLanguageSyntax } from '@shared/foreignSyntaxDetector';
import type {
  CompilerDiagnostic,
  ExecutionResult,
  PseudocodeDialectId,
} from '@shared/types';
import {
  BLOCKED_GLOBALS,
  BLOCKED_NAVIGATOR_PROPS,
  CRITICAL_LOCKDOWN_GLOBALS,
  MAX_JS_OUTPUT_BYTES,
  stripTypeScriptTypes,
  type JsWorkerResponse,
} from './js.worker';
import type { PseudocodeWorkerResponse } from './pseudocode.worker';
import type { SqlWorkerResponse } from './sql.worker';

export const JS_SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; connect-src 'none';";

const activeWorkerCancelers = new Set<() => void>();

function createRequestId(): string {
  return `wrk_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function terminateWorkerSafely(worker: Worker): void {
  try {
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  } catch {
    // Ignore already terminated worker
  }
}

export function cancelActiveWorkers(): void {
  // Snapshot because each canceler deletes itself from the set
  const cancelers = Array.from(activeWorkerCancelers);
  for (const cancel of cancelers) {
    cancel();
  }
  activeWorkerCancelers.clear();
}

function buildSandboxRunnerScriptBody(): string {
  const blockedGlobalsJson = JSON.stringify(BLOCKED_GLOBALS);
  const criticalGlobalsJson = JSON.stringify(CRITICAL_LOCKDOWN_GLOBALS);
  const blockedNavPropsJson = JSON.stringify(BLOCKED_NAVIGATOR_PROPS);
  const shadowedJson = JSON.stringify([...BLOCKED_GLOBALS, 'postMessage', 'onmessage', 'close']);

  return `
    var MAX_BYTES = ${MAX_JS_OUTPUT_BYTES};
    var WRAPPER_OFFSET = 3;
    var BLOCKED = ${blockedGlobalsJson};
    var CRITICAL = ${criticalGlobalsJson};
    var BLOCKED_NAV = ${blockedNavPropsJson};
    var SHADOWED = ${shadowedJson};
    var enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

    function byteLen(s) {
      return enc ? enc.encode(s).byteLength : s.length;
    }

    function createBuffer() {
      var lines = [];
      var bytes = 0;
      var truncated = false;
      return {
        append: function(line) {
          if (truncated) return;
          var sep = lines.length > 0 ? 1 : 0;
          var rem = MAX_BYTES - bytes - sep;
          if (rem <= 0) {
            truncated = true;
            lines.push('[Output truncated at 512 KB limit]');
            return;
          }
          var cand = line.length > rem ? line.slice(0, rem) : line;
          var cb = byteLen(cand);
          if (cb <= rem && cand.length === line.length) {
            lines.push(line);
            bytes += sep + cb;
            return;
          }
          var fit = cand;
          while (fit.length > 0 && byteLen(fit) > rem) {
            fit = fit.slice(0, Math.floor(fit.length * 0.8));
          }
          if (fit.length > 0) {
            lines.push(fit);
            bytes += sep + byteLen(fit);
          }
          lines.push('[Output truncated at 512 KB limit]');
          truncated = true;
        },
        clear: function() {
          lines.length = 0;
          bytes = 0;
          truncated = false;
        },
        toString: function() {
          return lines.length > 0 ? lines.join('\\n') + '\\n' : '';
        }
      };
    }

    function formatValue(value, seen) {
      if (!seen) seen = new WeakSet();
      if (value === null) return 'null';
      if (value === undefined) return 'undefined';
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
      if (typeof value === 'symbol') return value.toString();
      if (typeof value === 'function') return '[Function' + (value.name ? ': ' + value.name : '') + ']';
      if (value instanceof Error) return value.stack || (value.name + ': ' + value.message);
      if (typeof value === 'object') {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
        if (Array.isArray(value)) {
          return '[' + value.map(function(item) { return typeof item === 'string' ? "'" + item + "'" : formatValue(item, seen); }).join(', ') + ']';
        }
        if (value instanceof Map) {
          var entries = Array.from(value.entries()).map(function(e) {
            var k = typeof e[0] === 'string' ? "'" + e[0] + "'" : formatValue(e[0], seen);
            var v = typeof e[1] === 'string' ? "'" + e[1] + "'" : formatValue(e[1], seen);
            return k + ' => ' + v;
          }).join(', ');
          return 'Map(' + value.size + ') { ' + entries + ' }';
        }
        if (value instanceof Set) {
          var items = Array.from(value.values()).map(function(v) {
            return typeof v === 'string' ? "'" + v + "'" : formatValue(v, seen);
          }).join(', ');
          return 'Set(' + value.size + ') { ' + items + ' }';
        }
        try {
          return JSON.stringify(value, function(_k, v) { return typeof v === 'bigint' ? v + 'n' : v; }, 2);
        } catch (_) {
          return Object.prototype.toString.call(value);
        }
      }
      return String(value);
    }

    function formatArgs(args) {
      return args.map(function(a) { return formatValue(a); }).join(' ');
    }

    function extractErrorLine(err) {
      if (err instanceof Error && err.stack) {
        var v8Anon = err.stack.match(/<anonymous>:(\\d+):(\\d+)/);
        if (v8Anon) return Math.max(1, Number(v8Anon[1]) - WRAPPER_OFFSET);
        var ffEval = err.stack.match(/@[^\\n]*>\\s*(?:Async)?Function:(\\d+):(\\d+)/);
        if (ffEval) return Math.max(1, Number(ffEval[1]) - WRAPPER_OFFSET);
      }
      return 1;
    }

    function disableProp(root, prop, forceRoot) {
      if (!root || (typeof root !== 'object' && typeof root !== 'function')) return;
      var curr = root;
      var isRoot = true;
      while (curr && curr !== Object.prototype) {
        var hasOwn = Object.prototype.hasOwnProperty.call(curr, prop);
        if (hasOwn || (isRoot && forceRoot)) {
          try {
            Object.defineProperty(curr, prop, { value: undefined, writable: false, configurable: false });
          } catch (_) {
            try { curr[prop] = undefined; } catch (__) {}
          }
        }
        isRoot = false;
        curr = Object.getPrototypeOf(curr);
      }
    }

    function hardenGlobals(strictFailClosed) {
      var targets = [];
      if (typeof globalThis !== 'undefined') targets.push(globalThis);
      if (typeof self !== 'undefined' && targets.indexOf(self) === -1) targets.push(self);
      for (var t = 0; t < targets.length; t++) {
        for (var i = 0; i < BLOCKED.length; i++) {
          disableProp(targets[t], BLOCKED[i], true);
        }
      }
      if (typeof navigator !== 'undefined' && navigator !== null) {
        for (var n = 0; n < BLOCKED_NAV.length; n++) {
          disableProp(navigator, BLOCKED_NAV[n], false);
        }
      }
      if (strictFailClosed) {
        for (var t2 = 0; t2 < targets.length; t2++) {
          for (var c = 0; c < CRITICAL.length; c++) {
            var curVal;
            try { curVal = targets[t2][CRITICAL[c]]; } catch (_) { curVal = undefined; }
            if (typeof curVal !== 'undefined') {
              throw new Error('Sandbox security lockdown failed: unable to disable critical global "' + CRITICAL[c] + '".');
            }
          }
        }
      }
    }

    async function executeUserJs(id, jsCode, language, strictFailClosed) {
      var startedAt = performance.now();
      var stdoutBuf = createBuffer();
      var stderrBuf = createBuffer();
      var diagnostics = [];
      var sandboxConsole = {
        log: function() { stdoutBuf.append(formatArgs(Array.prototype.slice.call(arguments))); },
        info: function() { stdoutBuf.append(formatArgs(Array.prototype.slice.call(arguments))); },
        debug: function() { stdoutBuf.append(formatArgs(Array.prototype.slice.call(arguments))); },
        warn: function() { stderrBuf.append('[warn] ' + formatArgs(Array.prototype.slice.call(arguments))); },
        error: function() { stderrBuf.append(formatArgs(Array.prototype.slice.call(arguments))); },
        dir: function(obj) { stdoutBuf.append(formatValue(obj)); },
        clear: function() { stdoutBuf.clear(); }
      };
      var success = true;
      var exitCode = 0;
      try {
        hardenGlobals(strictFailClosed);
        var AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
        var args = ['console'].concat(SHADOWED).concat(['"use strict";\\n' + jsCode]);
        var runner = AsyncFunction.apply(null, args);
        var vals = [sandboxConsole].concat(SHADOWED.map(function() { return undefined; }));
        await runner.apply(null, vals);
      } catch (err) {
        success = false;
        exitCode = 1;
        var message = err instanceof Error ? err.message : String(err);
        var line = extractErrorLine(err);
        stderrBuf.append(err instanceof Error ? (err.name + ': ' + message) : message);
        diagnostics.push({
          severity: 'error',
          message: message,
          line: line,
          column: 1,
          source: language === 'typescript' ? 'ts' : 'runner'
        });
      }
      return {
        type: 'sandbox-result',
        id: id,
        success: success,
        stdout: stdoutBuf.toString(),
        stderr: stderrBuf.toString(),
        exitCode: exitCode,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: diagnostics
      };
    }
  `;
}

export function buildJsSandboxSrcDoc(requestId: string): string {
  const runnerBody = buildSandboxRunnerScriptBody();
  const safeId = JSON.stringify(requestId);
  const safeRunnerSource = JSON.stringify(
    `${runnerBody}\nself.onmessage = async function(ev) { self.postMessage({ type: 'started' }); var res = await executeUserJs(ev.data.id, ev.data.jsCode, ev.data.language, true); self.postMessage({ type: 'result', response: res }); };`
  );

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${JS_SANDBOX_CSP}" />
</head>
<body>
<script>
(function() {
  var EXPECTED_ID = ${safeId};
  var WORKER_SRC = ${safeRunnerSource};
  ${runnerBody}
  var executed = false;

  function sendReply(replyPort, payload) {
    if (replyPort) {
      try {
        replyPort.postMessage(payload);
        return;
      } catch (_) {}
    }
    try {
      window.parent.postMessage(payload, '*');
    } catch (_) {}
  }

  window.addEventListener('message', function(ev) {
    if (executed) return;
    if (ev.source !== window.parent) return;
    var data = ev.data;
    if (!data || data.type !== 'sandbox-exec' || data.id !== EXPECTED_ID) return;
    executed = true;
    var replyPort = ev.ports && ev.ports[0] ? ev.ports[0] : null;
    var runFallback = function() {
      executeUserJs(data.id, data.jsCode, data.language, false).then(function(res) {
        sendReply(replyPort, res);
      });
    };

    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      var blobUrl = '';
      var worker = null;
      var workerStarted = false;
      var finished = false;
      try {
        blobUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
        worker = new Worker(blobUrl);
        worker.onmessage = function(wev) {
          if (finished) return;
          if (wev.data && wev.data.type === 'started') {
            workerStarted = true;
            return;
          }
          if (wev.data && wev.data.type === 'result') {
            finished = true;
            try { worker.terminate(); } catch (_) {}
            try { URL.revokeObjectURL(blobUrl); } catch (_) {}
            sendReply(replyPort, wev.data.response);
          }
        };
        worker.onerror = function(werr) {
          if (finished) return;
          try { worker.terminate(); } catch (_) {}
          try { URL.revokeObjectURL(blobUrl); } catch (_) {}
          if (!workerStarted) {
            runFallback();
            return;
          }
          finished = true;
          var msg = (werr && werr.message) ? werr.message : 'JavaScript sandbox execution failed.';
          sendReply(replyPort, {
            type: 'sandbox-result',
            id: data.id,
            success: false,
            stdout: '',
            stderr: msg + '\\n',
            exitCode: 1,
            executionTimeMs: 1,
            diagnostics: [{ severity: 'error', message: msg, line: 1, column: 1, source: data.language === 'typescript' ? 'ts' : 'runner' }]
          });
        };
        worker.postMessage({ id: data.id, jsCode: data.jsCode, language: data.language });
        return;
      } catch (_) {
        if (worker) { try { worker.terminate(); } catch (__) {} }
        if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch (__) {} }
      }
    }

    runFallback();
  });

  try {
    window.parent.postMessage({ type: 'sandbox-ready', id: EXPECTED_ID }, '*');
  } catch (_) {}
})();
</script>
</body>
</html>`;
}

function runJsInOpaqueIframe(
  code: string,
  language: 'javascript' | 'typescript',
  timeoutMs: number
): Promise<ExecutionResult> {
  return new Promise((resolve) => {
    const id = createRequestId();
    const startedAt = performance.now();
    let jsCode: string;
    try {
      jsCode = language === 'typescript' ? stripTypeScriptTypes(code) : code;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'TypeScript transpilation failed.';
      resolve({
        success: false,
        stdout: '',
        stderr: `${message}\n`,
        exitCode: 1,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [{ severity: 'error', message, line: 1, column: 1, source: 'ts' }],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.display = 'none';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';

    let settled = false;
    let dispatched = false;
    let channel: MessageChannel | null = null;

    const cleanup = () => {
      clearTimeout(timer);
      activeWorkerCancelers.delete(cancel);
      window.removeEventListener('message', onWindowMessage);
      if (channel) {
        try {
          channel.port1.onmessage = null;
          channel.port1.close();
        } catch {
          // Ignore channel cleanup errors
        }
        channel = null;
      }
      try {
        iframe.remove();
      } catch {
        // Ignore already removed iframe
      }
    };

    const settleFromPayload = (data: JsWorkerResponse) => {
      if (settled || !data || data.id !== id) return;
      settled = true;
      cleanup();
      resolve({
        success: Boolean(data.success),
        stdout: typeof data.stdout === 'string' ? data.stdout : '',
        stderr: typeof data.stderr === 'string' ? data.stderr : '',
        exitCode: typeof data.exitCode === 'number' ? data.exitCode : 1,
        executionTimeMs:
          typeof data.executionTimeMs === 'number'
            ? data.executionTimeMs
            : Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: Array.isArray(data.diagnostics) ? data.diagnostics : [],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: 'Execution cancelled.\n',
        exitCode: 130,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    };

    activeWorkerCancelers.add(cancel);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: `Execution timed out after ${timeoutMs}ms (sandbox terminated).\n`,
        exitCode: 124,
        executionTimeMs: timeoutMs,
        timedOut: true,
        diagnostics: [
          {
            severity: 'error',
            message: `Execution timed out after ${timeoutMs}ms`,
            line: 1,
            column: 1,
            source: 'runner',
          },
        ],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    }, timeoutMs);

    const onWindowMessage = (event: MessageEvent) => {
      if (settled) return;
      if (event.origin !== 'null') return;
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.id !== id) return;

      if (data.type === 'sandbox-ready' && !dispatched) {
        dispatched = true;
        try {
          if (typeof MessageChannel !== 'undefined') {
            channel = new MessageChannel();
            channel.port1.onmessage = (portEvent: MessageEvent<JsWorkerResponse>) => {
              settleFromPayload(portEvent.data);
            };
            iframe.contentWindow.postMessage(
              { type: 'sandbox-exec', id, jsCode, language },
              '*',
              [channel.port2]
            );
          } else {
            iframe.contentWindow.postMessage(
              { type: 'sandbox-exec', id, jsCode, language },
              '*'
            );
          }
        } catch (err) {
          settled = true;
          cleanup();
          const message =
            err instanceof Error ? err.message : 'Failed to dispatch code to JS sandbox.';
          resolve({
            success: false,
            stdout: '',
            stderr: `${message}\n`,
            exitCode: 1,
            executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
            diagnostics: [{ severity: 'error', message, line: 1, column: 1, source: 'runner' }],
            foreignDiagnostics: detectForeignLanguageSyntax(code, language),
            language,
            engine: 'worker',
          });
        }
        return;
      }

      if (data.type === 'sandbox-result') {
        settleFromPayload(data as unknown as JsWorkerResponse);
      }
    };

    window.addEventListener('message', onWindowMessage);
    iframe.srcdoc = buildJsSandboxSrcDoc(id);
    const mountPoint = document.body ?? document.documentElement;
    mountPoint.appendChild(iframe);
  });
}

function runJsInWebWorker(
  code: string,
  language: 'javascript' | 'typescript',
  timeoutMs: number
): Promise<ExecutionResult> {
  return new Promise((resolve) => {
    const id = createRequestId();
    const startedAt = performance.now();
    const worker = new Worker(new URL('./js.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      activeWorkerCancelers.delete(cancel);
      terminateWorkerSafely(worker);
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: 'Execution cancelled.\n',
        exitCode: 130,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    };

    activeWorkerCancelers.add(cancel);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: `Execution timed out after ${timeoutMs}ms (worker terminated).\n`,
        exitCode: 124,
        executionTimeMs: timeoutMs,
        timedOut: true,
        diagnostics: [
          {
            severity: 'error',
            message: `Execution timed out after ${timeoutMs}ms`,
            line: 1,
            column: 1,
            source: 'runner',
          },
        ],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<JsWorkerResponse>) => {
      if (event.data.id !== id || settled) return;
      settled = true;
      cleanup();
      const data = event.data;
      resolve({
        success: data.success,
        stdout: data.stdout,
        stderr: data.stderr,
        exitCode: data.exitCode,
        executionTimeMs: data.executionTimeMs,
        diagnostics: data.diagnostics,
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const message = err.message || 'JavaScript Worker execution failed.';
      resolve({
        success: false,
        stdout: '',
        stderr: `${message}\n`,
        exitCode: 1,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [{ severity: 'error', message, line: 1, column: 1, source: 'runner' }],
        foreignDiagnostics: detectForeignLanguageSyntax(code, language),
        language,
        engine: 'worker',
      });
    };

    worker.postMessage({ id, code, language });
  });
}

export function runJsWorker(
  code: string,
  language: 'javascript' | 'typescript',
  timeoutMs = 5000
): Promise<ExecutionResult> {
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    return runJsInOpaqueIframe(code, language, timeoutMs);
  }
  return runJsInWebWorker(code, language, timeoutMs);
}

export function runSqlWorker(sql: string, timeoutMs = 10000): Promise<ExecutionResult> {
  return new Promise((resolve) => {
    const id = createRequestId();
    const startedAt = performance.now();
    const worker = new Worker(new URL('./sql.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      activeWorkerCancelers.delete(cancel);
      terminateWorkerSafely(worker);
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: 'SQL execution cancelled.\n',
        exitCode: 130,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [],
        foreignDiagnostics: detectForeignLanguageSyntax(sql, 'sql'),
        sqlResults: [],
        language: 'sql',
        engine: 'sql.js',
      });
    };

    activeWorkerCancelers.add(cancel);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: `SQL query timed out after ${timeoutMs}ms (worker terminated).\n`,
        exitCode: 124,
        executionTimeMs: timeoutMs,
        timedOut: true,
        diagnostics: [
          {
            severity: 'error',
            message: `SQL execution timed out after ${timeoutMs}ms`,
            line: 1,
            column: 1,
            source: 'sql',
          },
        ],
        foreignDiagnostics: detectForeignLanguageSyntax(sql, 'sql'),
        sqlResults: [],
        language: 'sql',
        engine: 'sql.js',
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<SqlWorkerResponse>) => {
      if (event.data.id !== id || settled) return;
      settled = true;
      cleanup();
      const data = event.data;
      resolve({
        success: data.success,
        stdout: data.stdout,
        stderr: data.stderr,
        exitCode: data.exitCode,
        executionTimeMs: data.executionTimeMs,
        diagnostics: data.diagnostics,
        foreignDiagnostics: detectForeignLanguageSyntax(sql, 'sql'),
        sqlResults: data.sqlResults,
        language: 'sql',
        engine: 'sql.js',
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const message = err.message || 'SQLite WASM Worker failed.';
      resolve({
        success: false,
        stdout: '',
        stderr: `${message}\n`,
        exitCode: 1,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [{ severity: 'error', message, line: 1, column: 1, source: 'sql' }],
        foreignDiagnostics: detectForeignLanguageSyntax(sql, 'sql'),
        sqlResults: [],
        language: 'sql',
        engine: 'sql.js',
      });
    };

    worker.postMessage({ id, sql });
  });
}

export function runPseudocodeWorker(
  code: string,
  opts?: {
    dialect?: PseudocodeDialectId;
    stdin?: string;
    maxSteps?: number;
    timeoutMs?: number;
  }
): Promise<ExecutionResult> {
  const timeoutMs = opts?.timeoutMs ?? 10000;
  return new Promise((resolve) => {
    const id = createRequestId();
    const startedAt = performance.now();
    const worker = new Worker(new URL('./pseudocode.worker.ts', import.meta.url), {
      type: 'module',
    });
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      activeWorkerCancelers.delete(cancel);
      terminateWorkerSafely(worker);
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: 'Pseudocode execution cancelled.\n',
        exitCode: 130,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [],
        foreignDiagnostics: detectForeignLanguageSyntax(code, 'pseudocode'),
        steps: [],
        language: 'pseudocode',
        engine: 'pseudocode',
      });
    };

    activeWorkerCancelers.add(cancel);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        success: false,
        stdout: '',
        stderr: `Pseudocode execution timed out after ${timeoutMs}ms (worker terminated).\n`,
        exitCode: 124,
        executionTimeMs: timeoutMs,
        timedOut: true,
        diagnostics: [
          {
            severity: 'error',
            message: `Execution timed out after ${timeoutMs}ms`,
            line: 1,
            column: 1,
            source: 'pseudocode',
          },
        ],
        foreignDiagnostics: detectForeignLanguageSyntax(code, 'pseudocode'),
        steps: [],
        language: 'pseudocode',
        engine: 'pseudocode',
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<PseudocodeWorkerResponse>) => {
      const data = event.data;
      if (data.id !== id || data.action !== 'run' || settled) return;
      settled = true;
      cleanup();
      resolve({
        ...data.result,
        foreignDiagnostics:
          data.result.foreignDiagnostics ?? detectForeignLanguageSyntax(code, 'pseudocode'),
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const message = err.message || 'Pseudocode Worker failed.';
      resolve({
        success: false,
        stdout: '',
        stderr: `${message}\n`,
        exitCode: 1,
        executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diagnostics: [{ severity: 'error', message, line: 1, column: 1, source: 'pseudocode' }],
        foreignDiagnostics: detectForeignLanguageSyntax(code, 'pseudocode'),
        steps: [],
        language: 'pseudocode',
        engine: 'pseudocode',
      });
    };

    worker.postMessage({
      id,
      action: 'run',
      code,
      dialect: opts?.dialect,
      stdin: opts?.stdin,
      maxSteps: opts?.maxSteps,
    });
  });
}

export function checkPseudocodeWorker(
  code: string,
  dialect?: PseudocodeDialectId,
  timeoutMs = 3000
): Promise<CompilerDiagnostic[]> {
  return new Promise((resolve) => {
    const id = createRequestId();
    const worker = new Worker(new URL('./pseudocode.worker.ts', import.meta.url), {
      type: 'module',
    });
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      activeWorkerCancelers.delete(cancel);
      terminateWorkerSafely(worker);
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([]);
    };

    activeWorkerCancelers.add(cancel);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([]);
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<PseudocodeWorkerResponse>) => {
      const data = event.data;
      if (data.id !== id || data.action !== 'check' || settled) return;
      settled = true;
      cleanup();
      resolve(data.diagnostics);
    };

    worker.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([]);
    };

    worker.postMessage({ id, action: 'check', code, dialect });
  });
}
