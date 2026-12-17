import { detectForeignLanguageSyntax } from '@shared/foreignSyntaxDetector';
import type {
  CompilerDiagnostic,
  ExecutionResult,
  PseudocodeDialectId,
} from '@shared/types';
import type { JsWorkerResponse } from './js.worker';
import type { PseudocodeWorkerResponse } from './pseudocode.worker';
import type { SqlWorkerResponse } from './sql.worker';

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

export function runJsWorker(
  code: string,
  language: 'javascript' | 'typescript',
  timeoutMs = 5000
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
