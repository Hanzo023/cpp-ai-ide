import { useCallback, useEffect, useRef, useState } from 'react';
import { buildCppExtraFlags } from '@shared/compilerFlags';
import { detectForeignLanguageSyntax } from '@shared/foreignSyntaxDetector';
import { checkPseudocodeSyntax } from '@shared/pseudocode/index';
import type {
  AssemblyResult,
  BuildMode,
  CapabilitiesResponse,
  CompilerDiagnostic,
  CppOptimizationLevel,
  CppSanitizerMode,
  CppStandard,
  ExecWsServerMessage,
  ExecutionResult,
  ForeignSyntaxDiagnostic,
  PseudocodeDialectId,
  RunRequest,
  SqlResultSet,
  WorkspaceFile,
  WorkspaceFileInput,
} from '@shared/types';
import * as apiClient from '@/services/apiClient';
import {
  cancelActiveWorkers,
  runJsWorker,
  runPseudocodeWorker,
  runSqlWorker,
} from '@/services/workerRunner';
import type { CompilerStatus, UseCompilerResult } from '@/types/workbench';

const CPP_STD_KEY = 'cpp_studio_cpp_std';
const CPP_OPT_KEY = 'cpp_studio_cpp_opt';
const CPP_SAN_KEY = 'cpp_studio_cpp_sanitizer';
const CPP_WERROR_KEY = 'cpp_studio_cpp_werror';
const BUILD_MODE_KEY = 'cpp_studio_build_mode';
const PSEUDO_DIALECT_KEY = 'cpp_studio_pseudo_dialect';

export interface UseCompilerOptions {
  activeFile: WorkspaceFile | null;
  files: WorkspaceFile[];
  capabilities: CapabilitiesResponse | null;
}

function readCppStd(defaultStd: CppStandard): CppStandard {
  try {
    const saved = localStorage.getItem(CPP_STD_KEY);
    if (saved === 'c++17' || saved === 'c++20' || saved === 'c++23' || saved === 'c++26') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return defaultStd;
}

function readCppOptimization(): CppOptimizationLevel {
  try {
    const saved = localStorage.getItem(CPP_OPT_KEY);
    if (saved === 'O0' || saved === 'O2' || saved === 'O3') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'O0';
}

function readCppSanitizer(): CppSanitizerMode {
  try {
    const saved = localStorage.getItem(CPP_SAN_KEY);
    if (saved === 'none' || saved === 'ubsan' || saved === 'asan_ubsan') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'none';
}

function readWarningsAsErrors(): boolean {
  try {
    return localStorage.getItem(CPP_WERROR_KEY) === 'true';
  } catch {
    // Ignore
  }
  return false;
}

export function resolveAvailableSanitizer(
  requested: CppSanitizerMode,
  capabilities: CapabilitiesResponse | null
): CppSanitizerMode {
  if (requested === 'none') return 'none';
  const checkers = capabilities?.checkers;
  if (!checkers) return requested;

  const asanOk = Boolean(checkers.asan?.available);
  const ubsanOk = Boolean(checkers.ubsan?.available);

  if (requested === 'asan_ubsan') {
    if (asanOk && ubsanOk) return 'asan_ubsan';
    if (ubsanOk) return 'ubsan';
    return 'none';
  }
  if (requested === 'ubsan') {
    return ubsanOk ? 'ubsan' : 'none';
  }
  return 'none';
}

function readBuildMode(): BuildMode {
  try {
    const saved = localStorage.getItem(BUILD_MODE_KEY);
    if (saved === 'single' || saved === 'multi') return saved;
  } catch {
    // Ignore
  }
  return 'single';
}

function readDialect(): PseudocodeDialectId {
  try {
    const saved = localStorage.getItem(PSEUDO_DIALECT_KEY);
    if (
      saved === 'universal' ||
      saved === 'textbook' ||
      saved === 'cambridge' ||
      saved === 'french' ||
      saved === 'ib_ap'
    ) {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'universal';
}

function toWorkspaceInputs(
  files: WorkspaceFile[],
  activeFile: WorkspaceFile | null
): WorkspaceFileInput[] {
  const map = new Map<string, WorkspaceFileInput>();
  for (const f of files) {
    map.set(f.path || f.name, { name: f.path || f.name, content: f.content });
  }
  if (activeFile) {
    map.set(activeFile.path || activeFile.name, {
      name: activeFile.path || activeFile.name,
      content: activeFile.content,
    });
  }
  return Array.from(map.values());
}

export function useCompiler({
  activeFile,
  files,
  capabilities,
}: UseCompilerOptions): UseCompilerResult {
  const [status, setStatus] = useState<CompilerStatus>('idle');
  const [stdout, setStdout] = useState<string>('');
  const [stderr, setStderr] = useState<string>('');
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [executionTimeMs, setExecutionTimeMs] = useState<number | null>(null);
  const [diagnostics, setDiagnostics] = useState<CompilerDiagnostic[]>([]);
  const [foreignDiagnostics, setForeignDiagnostics] = useState<ForeignSyntaxDiagnostic[]>([]);
  const [sqlResults, setSqlResults] = useState<SqlResultSet[]>([]);
  const [assembly, setAssembly] = useState<AssemblyResult | null>(null);

  const [cppStandard, setCppStandardState] = useState<CppStandard>(() =>
    readCppStd(capabilities?.defaultCppStandard ?? 'c++23')
  );
  const [cppOptimization, setCppOptimizationState] =
    useState<CppOptimizationLevel>(readCppOptimization);
  const [cppSanitizer, setCppSanitizerState] = useState<CppSanitizerMode>(readCppSanitizer);
  const [warningsAsErrors, setWarningsAsErrorsState] = useState<boolean>(readWarningsAsErrors);
  const [buildMode, setBuildModeState] = useState<BuildMode>(readBuildMode);
  const [pseudocodeDialect, setPseudocodeDialectState] =
    useState<PseudocodeDialectId>(readDialect);
  const [batchStdin, setBatchStdin] = useState<string>('');
  const [waitingForStdin, setWaitingForStdin] = useState<boolean>(false);

  const activeWsRef = useRef<WebSocket | null>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const syntaxAbortRef = useRef<AbortController | null>(null);
  const assemblyAbortRef = useRef<AbortController | null>(null);
  const stdinWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const runSeqRef = useRef(0);
  const filesRef = useRef(files);
  filesRef.current = files;

  const clearStdinWaitTimer = useCallback(() => {
    if (stdinWaitTimerRef.current !== null) {
      clearTimeout(stdinWaitTimerRef.current);
      stdinWaitTimerRef.current = null;
    }
  }, []);

  const setCppStandard = useCallback((std: CppStandard) => {
    setCppStandardState(std);
    try {
      localStorage.setItem(CPP_STD_KEY, std);
    } catch {
      // Ignore
    }
  }, []);

  const setCppOptimization = useCallback((opt: CppOptimizationLevel) => {
    setCppOptimizationState(opt);
    try {
      localStorage.setItem(CPP_OPT_KEY, opt);
    } catch {
      // Ignore
    }
  }, []);

  const setCppSanitizer = useCallback((san: CppSanitizerMode) => {
    setCppSanitizerState(san);
    try {
      localStorage.setItem(CPP_SAN_KEY, san);
    } catch {
      // Ignore
    }
  }, []);

  const setWarningsAsErrors = useCallback((enabled: boolean) => {
    setWarningsAsErrorsState(enabled);
    try {
      localStorage.setItem(CPP_WERROR_KEY, enabled ? 'true' : 'false');
    } catch {
      // Ignore
    }
  }, []);

  const setBuildMode = useCallback((mode: BuildMode) => {
    setBuildModeState(mode);
    try {
      localStorage.setItem(BUILD_MODE_KEY, mode);
    } catch {
      // Ignore
    }
  }, []);

  const setPseudocodeDialect = useCallback((dialect: PseudocodeDialectId) => {
    setPseudocodeDialectState(dialect);
    try {
      localStorage.setItem(PSEUDO_DIALECT_KEY, dialect);
    } catch {
      // Ignore
    }
  }, []);

  // Debounced live syntax & cross-language mismatch detection (~150ms)
  useEffect(() => {
    if (!activeFile) {
      setDiagnostics([]);
      setForeignDiagnostics([]);
      return;
    }

    const code = activeFile.content;
    const language = activeFile.language;
    const entryFile = activeFile.path || activeFile.name;

    // Immediate deterministic foreign syntax detection
    setForeignDiagnostics(detectForeignLanguageSyntax(code, language));

    const timer = setTimeout(() => {
      if (syntaxAbortRef.current) {
        syntaxAbortRef.current.abort();
      }

      if (language === 'pseudocode') {
        setDiagnostics(checkPseudocodeSyntax(code, pseudocodeDialect));
        return;
      }

      const supportsRemoteSyntax =
        language === 'cpp' ||
        language === 'c' ||
        language === 'python' ||
        language === 'javascript' ||
        language === 'typescript';

      const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';
      const langCap = capabilities?.languages.find((l) => l.id === language);

      if (supportsRemoteSyntax && backendOnline && langCap?.available) {
        const controller = new AbortController();
        syntaxAbortRef.current = controller;

        void apiClient
          .checkSyntax(
            {
              language,
              files: toWorkspaceInputs(filesRef.current, activeFile),
              entryFile,
              standard: language === 'c' ? 'c17' : cppStandard,
              buildMode,
            },
            controller.signal
          )
          .then((res) => {
            if (!controller.signal.aborted) {
              setDiagnostics(res.diagnostics ?? []);
              if (res.foreignDiagnostics) {
                setForeignDiagnostics(res.foreignDiagnostics);
              }
            }
          })
          .catch(() => {
            // Silently ignore aborted or offline background syntax checks
          });
      } else {
        setDiagnostics([]);
      }
    }, 150);

    return () => {
      clearTimeout(timer);
      syntaxAbortRef.current?.abort();
    };
  }, [
    activeFile?.id,
    activeFile?.content,
    activeFile?.language,
    activeFile?.path,
    activeFile?.name,
    cppStandard,
    buildMode,
    pseudocodeDialect,
    capabilities,
  ]);

  const stopExecution = useCallback(() => {
    runSeqRef.current += 1;
    clearStdinWaitTimer();
    if (activeWsRef.current) {
      const ws = activeWsRef.current;
      activeWsRef.current = null;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'kill' }));
        }
        ws.close();
      } catch {
        // Ignore
      }
    }

    if (runAbortRef.current) {
      runAbortRef.current.abort();
      runAbortRef.current = null;
    }

    cancelActiveWorkers();
    if (!mountedRef.current) return;
    setWaitingForStdin(false);
    setStatus((prev) =>
      prev === 'compiling' || prev === 'running' || prev === 'waiting_stdin' ? 'idle' : prev
    );
  }, [clearStdinWaitTimer]);

  const applyExecutionResult = useCallback((result: ExecutionResult) => {
    setStdout(result.stdout ?? '');
    setStderr(result.stderr ?? '');
    setExitCode(result.exitCode);
    setExecutionTimeMs(result.executionTimeMs);
    setDiagnostics(result.diagnostics ?? []);
    if (result.foreignDiagnostics) {
      setForeignDiagnostics(result.foreignDiagnostics);
    }
    setSqlResults(result.sqlResults ?? []);
    setWaitingForStdin(false);
    setStatus(result.success ? 'done' : 'error');
  }, []);

  const runBatchFallback = useCallback(
    async (request: RunRequest, signal: AbortSignal) => {
      try {
        const result = await apiClient.runBatch(request, signal);
        if (!signal.aborted) {
          applyExecutionResult(result);
        }
      } catch (err) {
        if (signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setStderr(`${msg}\n`);
        setExitCode(1);
        setWaitingForStdin(false);
        setStatus('error');
      }
    },
    [applyExecutionResult]
  );

  const runActiveFile = useCallback(async () => {
    if (!activeFile) return;
    stopExecution();
    const runSeq = ++runSeqRef.current;
    const isStaleRun = () => !mountedRef.current || runSeqRef.current !== runSeq;

    const language = activeFile.language;
    const entryFile = activeFile.path || activeFile.name;
    const allInputs = toWorkspaceInputs(filesRef.current, activeFile);

    setStdout('');
    setStderr('');
    setExitCode(null);
    setExecutionTimeMs(null);
    setSqlResults([]);
    setWaitingForStdin(false);
    setForeignDiagnostics(detectForeignLanguageSyntax(activeFile.content, language));

    if (language === 'html') {
      setStatus('done');
      setExitCode(0);
      setExecutionTimeMs(0);
      return;
    }

    if (language === 'pseudocode') {
      setStatus('running');
      const result = await runPseudocodeWorker(activeFile.content, {
        dialect: pseudocodeDialect,
        stdin: batchStdin,
      });
      if (isStaleRun()) return;
      applyExecutionResult(result);
      return;
    }

    const langCap = capabilities?.languages.find((l) => l.id === language);
    const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';

    if (language === 'sql') {
      setStatus('running');
      if (backendOnline && langCap?.available && langCap.executionMode === 'native') {
        const controller = new AbortController();
        runAbortRef.current = controller;
        try {
          const result = await apiClient.runBatch(
            {
              language: 'sql',
              files: allInputs,
              entryFile,
            },
            controller.signal
          );
          if (!controller.signal.aborted && !isStaleRun()) {
            applyExecutionResult(result);
          }
          return;
        } catch {
          if (controller.signal.aborted || isStaleRun()) return;
          // Fall back to browser sql.js WASM worker
        }
      }
      const wasmRes = await runSqlWorker(activeFile.content);
      if (isStaleRun()) return;
      applyExecutionResult(wasmRes);
      return;
    }

    if (language === 'javascript' || language === 'typescript') {
      if (!backendOnline || !langCap?.available || langCap.executionMode === 'worker') {
        setStatus('running');
        const workerRes = await runJsWorker(activeFile.content, language);
        if (isStaleRun()) return;
        applyExecutionResult(workerRes);
        return;
      }
    }

    const isCppOrC = language === 'cpp' || language === 'c';
    const effectiveSanitizer = isCppOrC
      ? resolveAvailableSanitizer(cppSanitizer, capabilities)
      : 'none';
    const extraFlags = isCppOrC
      ? buildCppExtraFlags({
          optimization: cppOptimization,
          sanitizer: effectiveSanitizer,
          warningsAsErrors,
        })
      : undefined;

    const request: RunRequest = {
      language,
      files: allInputs,
      entryFile,
      stdin: batchStdin.length > 0 ? batchStdin : undefined,
      standard: language === 'c' ? 'c17' : cppStandard,
      buildMode,
      dialect: pseudocodeDialect,
      unbufferedStdout: true,
      ...(isCppOrC
        ? {
            optimization: cppOptimization,
            sanitizer: effectiveSanitizer,
            warningsAsErrors,
            extraFlags,
          }
        : {}),
    };

    // Interactive WebSocket execution for C/C++ (and Python/Node when native backend is up)
    const canUseInteractiveWs =
      backendOnline &&
      (language === 'cpp' ||
        language === 'c' ||
        language === 'python' ||
        language === 'javascript' ||
        language === 'typescript');

    if (canUseInteractiveWs && typeof WebSocket !== 'undefined') {
      setStatus(language === 'cpp' || language === 'c' ? 'compiling' : 'running');

      try {
        const ws = apiClient.createExecWebSocket();
        activeWsRef.current = ws;
        let hasStarted = false;
        let settled = false;

        ws.onopen = () => {
          if (activeWsRef.current !== ws || isStaleRun()) {
            ws.close();
            return;
          }
          ws.send(JSON.stringify({ type: 'start', request }));
        };

        ws.onmessage = (event) => {
          if (activeWsRef.current !== ws) return;
          let msg: ExecWsServerMessage | { type: 'waiting_stdin'; prompt?: string };
          try {
            msg = JSON.parse(String(event.data)) as
              | ExecWsServerMessage
              | { type: 'waiting_stdin'; prompt?: string };
          } catch {
            return;
          }

          if (msg.type === 'waiting_stdin') {
            clearStdinWaitTimer();
            setWaitingForStdin(true);
            setStatus('waiting_stdin');
            return;
          }

          switch (msg.type) {
            case 'compiling':
              setStatus('compiling');
              break;
            case 'compiled':
              setDiagnostics(msg.diagnostics ?? []);
              break;
            case 'started':
              hasStarted = true;
              setStatus('running');
              // /ws/exec does not emit waiting_stdin yet; wait briefly so fast non-interactive
              // runs exit without stealing focus while interactive programs still auto-focus stdin.
              if (batchStdin.length === 0) {
                clearStdinWaitTimer();
                stdinWaitTimerRef.current = setTimeout(() => {
                  stdinWaitTimerRef.current = null;
                  if (!mountedRef.current || activeWsRef.current !== ws || settled) return;
                  setWaitingForStdin(true);
                }, 250);
              }
              break;
            case 'stdout':
              setStdout((prev) => prev + msg.data);
              setStatus((curr) => (curr === 'waiting_stdin' ? 'running' : curr));
              break;
            case 'stderr':
              setStderr((prev) => prev + msg.data);
              break;
            case 'exit': {
              settled = true;
              clearStdinWaitTimer();
              const runtimeDiags = msg.diagnostics ?? [];
              if (runtimeDiags.length > 0) {
                setDiagnostics((prev) => {
                  const seen = new Set(
                    prev.map(
                      (d) =>
                        `${d.fileName ?? ''}:${d.line}:${d.column}:${d.source ?? ''}:${d.message}`
                    )
                  );
                  const merged = [...prev];
                  for (const diag of runtimeDiags) {
                    const key = `${diag.fileName ?? ''}:${diag.line}:${diag.column}:${diag.source ?? ''}:${diag.message}`;
                    if (!seen.has(key)) {
                      seen.add(key);
                      merged.push(diag);
                    }
                  }
                  return merged;
                });
              }
              setExitCode(msg.exitCode);
              setExecutionTimeMs(msg.executionTimeMs);
              setWaitingForStdin(false);
              const hasRuntimeErrors = runtimeDiags.some((d) => d.severity === 'error');
              setStatus(
                msg.exitCode === 0 && !msg.timedOut && !hasRuntimeErrors ? 'done' : 'error'
              );
              activeWsRef.current = null;
              ws.close();
              break;
            }
            case 'error':
              settled = true;
              clearStdinWaitTimer();
              if (msg.diagnostics) {
                setDiagnostics(msg.diagnostics);
              }
              setStderr((prev) => prev + (msg.message ? `${msg.message}\n` : ''));
              setExitCode(1);
              setWaitingForStdin(false);
              setStatus('error');
              activeWsRef.current = null;
              ws.close();
              break;
          }
        };

        ws.onerror = () => {
          if (activeWsRef.current !== ws || settled) return;
          clearStdinWaitTimer();
          activeWsRef.current = null;
          if (!hasStarted) {
            // Fallback to batch REST or JS worker
            if (language === 'javascript' || language === 'typescript') {
              void runJsWorker(activeFile.content, language).then((res) => {
                if (!isStaleRun()) applyExecutionResult(res);
              });
            } else {
              const controller = new AbortController();
              runAbortRef.current = controller;
              void runBatchFallback(request, controller.signal);
            }
          }
        };

        ws.onclose = () => {
          if (activeWsRef.current === ws && !settled) {
            clearStdinWaitTimer();
            activeWsRef.current = null;
            setWaitingForStdin(false);
            setStatus((curr) =>
              curr === 'compiling' || curr === 'running' || curr === 'waiting_stdin'
                ? 'error'
                : curr
            );
          }
        };
        return;
      } catch {
        // Fall through to batch REST
      }
    }

    // Batch REST execution (or JS worker offline fallback)
    if (!backendOnline && (language === 'javascript' || language === 'typescript')) {
      setStatus('running');
      const workerRes = await runJsWorker(activeFile.content, language);
      if (isStaleRun()) return;
      applyExecutionResult(workerRes);
      return;
    }

    if (!backendOnline) {
      setStderr(
        `Offline / Standalone mode: ${language.toUpperCase()} requires a compiler backend.\n` +
          '• Pseudocode, JavaScript, TypeScript, SQL (WASM), and HTML run directly in-app.\n' +
          '• To compile/run C, C++, Python, or native languages, set your Backend Server URL in Settings → General.\n'
      );
      setExitCode(1);
      setWaitingForStdin(false);
      setStatus('error');
      return;
    }

    setStatus(language === 'cpp' || language === 'c' ? 'compiling' : 'running');
    const controller = new AbortController();
    runAbortRef.current = controller;
    await runBatchFallback(request, controller.signal);
  }, [
    activeFile,
    applyExecutionResult,
    batchStdin,
    buildMode,
    capabilities,
    clearStdinWaitTimer,
    cppOptimization,
    cppSanitizer,
    cppStandard,
    pseudocodeDialect,
    runBatchFallback,
    stopExecution,
    warningsAsErrors,
  ]);

  const sendInteractiveStdin = useCallback((data: string) => {
    const ws = activeWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    clearStdinWaitTimer();
    ws.send(JSON.stringify({ type: 'stdin', data }));
    setStdout((prev) => prev + data);
    setWaitingForStdin(false);
    setStatus((curr) => (curr === 'waiting_stdin' ? 'running' : curr));
  }, [clearStdinWaitTimer]);

  const fetchAssembly = useCallback(
    async (optimization: 'O0' | 'O2' = 'O0') => {
      assemblyAbortRef.current?.abort();
      if (!activeFile || (activeFile.language !== 'cpp' && activeFile.language !== 'c')) {
        setAssembly(null);
        return;
      }
      const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';
      if (!backendOnline) {
        setAssembly({
          success: false,
          asmLines: [],
          rawAsm: '',
          standard: activeFile.language === 'c' ? 'c17' : cppStandard,
          optimization,
          error:
            'Offline / Standalone mode: Assembly inspection requires a GCC backend. Set your Backend Server URL in Settings → General.',
        });
        return;
      }
      const controller = new AbortController();
      assemblyAbortRef.current = controller;
      try {
        const res = await apiClient.fetchAssembly(
          {
            files: toWorkspaceInputs(filesRef.current, activeFile),
            entryFile: activeFile.path || activeFile.name,
            standard: activeFile.language === 'c' ? 'c17' : cppStandard,
            optimization,
            isC: activeFile.language === 'c',
          },
          controller.signal
        );
        if (!controller.signal.aborted && mountedRef.current) {
          setAssembly(res);
        }
      } catch (err) {
        if (controller.signal.aborted || !mountedRef.current) return;
        setAssembly({
          success: false,
          asmLines: [],
          rawAsm: '',
          standard: activeFile.language === 'c' ? 'c17' : cppStandard,
          optimization,
          error: err instanceof Error ? err.message : 'Failed to generate assembly.',
        });
      } finally {
        if (assemblyAbortRef.current === controller) {
          assemblyAbortRef.current = null;
        }
      }
    },
    [activeFile, capabilities, cppStandard]
  );

  const clearOutput = useCallback(() => {
    clearStdinWaitTimer();
    setStdout('');
    setStderr('');
    setExitCode(null);
    setExecutionTimeMs(null);
    setSqlResults([]);
    setWaitingForStdin(false);
    setStatus('idle');
  }, [clearStdinWaitTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopExecution();
      syntaxAbortRef.current?.abort();
      assemblyAbortRef.current?.abort();
    };
  }, [stopExecution]);

  return {
    status,
    stdout,
    stderr,
    exitCode,
    executionTimeMs,
    diagnostics,
    foreignDiagnostics,
    sqlResults,
    assembly,
    cppStandard,
    setCppStandard,
    cppOptimization,
    setCppOptimization,
    cppSanitizer,
    setCppSanitizer,
    warningsAsErrors,
    setWarningsAsErrors,
    buildMode,
    setBuildMode,
    pseudocodeDialect,
    setPseudocodeDialect,
    batchStdin,
    setBatchStdin,
    waitingForStdin,
    runActiveFile,
    stopExecution,
    sendInteractiveStdin,
    fetchAssembly,
    clearOutput,
  };
}
