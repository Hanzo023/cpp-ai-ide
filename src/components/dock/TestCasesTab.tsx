import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  GraduationCap,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { buildCppExtraFlags } from '@shared/compilerFlags';
import type {
  BuildMode,
  CapabilitiesResponse,
  CppOptimizationLevel,
  CppSanitizerMode,
  CppStandard,
  ExecutionResult,
  PseudocodeDialectId,
  RunRequest,
  WorkspaceFile,
  WorkspaceFileInput,
} from '@shared/types';
import { resolveAvailableSanitizer } from '@/hooks/useCompiler';
import * as apiClient from '@/services/apiClient';
import {
  cancelActiveWorkers,
  runJsWorker,
  runPseudocodeWorker,
  runSqlWorker,
} from '@/services/workerRunner';
import {
  compareTestOutput,
  createTestCaseId,
  type TestCase,
  type TestCaseRunResult,
  type TestOutputDiffLine,
} from '@/storage/testCasesStore';

export interface FailingTestCasePayload {
  testCase: TestCase;
  result: TestCaseRunResult;
}

interface TestCasesTabProps {
  activeFile: WorkspaceFile | null;
  files: WorkspaceFile[];
  testCases: TestCase[];
  results: Record<string, TestCaseRunResult>;
  onChangeTestCases: (next: TestCase[]) => void;
  onChangeResults: React.Dispatch<React.SetStateAction<Record<string, TestCaseRunResult>>>;
  cppStandard: CppStandard;
  cppOptimization?: CppOptimizationLevel;
  cppSanitizer?: CppSanitizerMode;
  warningsAsErrors?: boolean;
  buildMode: BuildMode;
  pseudocodeDialect: PseudocodeDialectId;
  capabilities: CapabilitiesResponse | null;
  onGenerateWithAi: () => void;
  onSendFailingToAutoFix: (failures: FailingTestCasePayload[]) => void;
  onAskSocraticTutor: (failures: FailingTestCasePayload[]) => void;
}

function toWorkspaceInputs(
  files: WorkspaceFile[],
  activeFile: WorkspaceFile
): WorkspaceFileInput[] {
  const map = new Map<string, WorkspaceFileInput>();
  for (const f of files) {
    map.set(f.path || f.name, { name: f.path || f.name, content: f.content });
  }
  map.set(activeFile.path || activeFile.name, {
    name: activeFile.path || activeFile.name,
    content: activeFile.content,
  });
  return Array.from(map.values());
}

async function executeSingleTestCase(
  activeFile: WorkspaceFile,
  files: WorkspaceFile[],
  testCase: TestCase,
  options: {
    cppStandard: CppStandard;
    cppOptimization: CppOptimizationLevel;
    cppSanitizer: CppSanitizerMode;
    warningsAsErrors: boolean;
    buildMode: BuildMode;
    pseudocodeDialect: PseudocodeDialectId;
    capabilities: CapabilitiesResponse | null;
    signal: AbortSignal;
  }
): Promise<TestCaseRunResult> {
  const startedAt = performance.now();
  const language = activeFile.language;
  const entryFile = activeFile.path || activeFile.name;
  const allInputs = toWorkspaceInputs(files, activeFile);
  const backendOnline =
    options.capabilities !== null && options.capabilities.hostingMode !== 'browser-only';
  const langCap = options.capabilities?.languages.find((l) => l.id === language);

  const finalize = (execResult: ExecutionResult): TestCaseRunResult => {
    const actualStdout = execResult.stdout ?? '';
    const stderr = execResult.stderr ?? '';
    const exitCode = typeof execResult.exitCode === 'number' ? execResult.exitCode : 1;
    const durationMs =
      typeof execResult.executionTimeMs === 'number'
        ? execResult.executionTimeMs
        : Math.max(1, Math.round(performance.now() - startedAt));
    const comparison = compareTestOutput(
      testCase.expectedStdout,
      actualStdout,
      testCase.trimWhitespace ?? true
    );
    const passed = exitCode === 0 && !execResult.timedOut && comparison.passed;
    return {
      caseId: testCase.id,
      passed,
      actualStdout,
      stderr,
      exitCode,
      durationMs,
      diffLines: comparison.diffLines,
    };
  };

  if (language === 'html') {
    const comparison = compareTestOutput(
      testCase.expectedStdout,
      '',
      testCase.trimWhitespace ?? true
    );
    return {
      caseId: testCase.id,
      passed: false,
      actualStdout: '',
      stderr: 'HTML files render visually in Live Preview rather than producing stdout.',
      exitCode: 1,
      durationMs: 0,
      diffLines: comparison.diffLines,
    };
  }

  try {
    if (language === 'pseudocode') {
      const res = await runPseudocodeWorker(activeFile.content, {
        dialect: options.pseudocodeDialect,
        stdin: testCase.stdin,
      });
      return finalize(res);
    }

    if (language === 'sql') {
      if (backendOnline && langCap?.available && langCap.executionMode === 'native') {
        try {
          const res = await apiClient.runBatch(
            {
              language: 'sql',
              files: allInputs,
              entryFile,
              stdin: testCase.stdin.length > 0 ? testCase.stdin : undefined,
            },
            options.signal
          );
          return finalize(res);
        } catch (err) {
          if (options.signal.aborted) throw err;
          // Fall back to in-browser SQLite WASM worker
        }
      }
      const wasmRes = await runSqlWorker(activeFile.content);
      return finalize(wasmRes);
    }

    if (language === 'javascript' || language === 'typescript') {
      if (!backendOnline || !langCap?.available || langCap.executionMode === 'worker') {
        const workerRes = await runJsWorker(activeFile.content, language);
        return finalize(workerRes);
      }
    }

    if (!backendOnline) {
      const comparison = compareTestOutput(
        testCase.expectedStdout,
        '',
        testCase.trimWhitespace ?? true
      );
      return {
        caseId: testCase.id,
        passed: false,
        actualStdout: '',
        stderr: `Offline / Standalone mode: ${language.toUpperCase()} requires a compiler backend to execute test cases.`,
        exitCode: 1,
        durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
        diffLines: comparison.diffLines,
      };
    }

    const isCppOrC = language === 'cpp' || language === 'c';
    const effectiveSanitizer = isCppOrC
      ? resolveAvailableSanitizer(options.cppSanitizer, options.capabilities)
      : 'none';
    const extraFlags = isCppOrC
      ? buildCppExtraFlags({
          optimization: options.cppOptimization,
          sanitizer: effectiveSanitizer,
          warningsAsErrors: options.warningsAsErrors,
        })
      : undefined;

    const request: RunRequest = {
      language,
      files: allInputs,
      entryFile,
      stdin: testCase.stdin.length > 0 ? testCase.stdin : undefined,
      standard: language === 'c' ? 'c17' : options.cppStandard,
      buildMode: options.buildMode,
      dialect: options.pseudocodeDialect,
      unbufferedStdout: true,
      ...(isCppOrC
        ? {
            optimization: options.cppOptimization,
            sanitizer: effectiveSanitizer,
            warningsAsErrors: options.warningsAsErrors,
            extraFlags,
          }
        : {}),
    };

    const res = await apiClient.runBatch(request, options.signal);
    return finalize(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const comparison = compareTestOutput(
      testCase.expectedStdout,
      '',
      testCase.trimWhitespace ?? true
    );
    return {
      caseId: testCase.id,
      passed: false,
      actualStdout: '',
      stderr: message,
      exitCode: 1,
      durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
      diffLines: comparison.diffLines,
    };
  }
}

const InlineDiffView: React.FC<{
  caseId: string;
  diffLines: TestOutputDiffLine[];
}> = ({ caseId, diffLines }) => {
  if (diffLines.length === 0) {
    return (
      <div
        data-testid={`test-case-diff-${caseId}`}
        className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))] px-2.5 py-2 font-mono text-[11.5px] text-[var(--text-muted)]"
      >
        Both expected and actual stdout are empty.
      </div>
    );
  }

  return (
    <div
      data-testid={`test-case-diff-${caseId}`}
      className="overflow-x-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))] font-mono text-[11.5px] leading-[1.5]"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-muted)]">
        <span>Inline Output Diff</span>
        <span className="flex items-center gap-3">
          <span className="text-[var(--status-error)]">- expected</span>
          <span className="text-[var(--status-success)]">+ actual</span>
        </span>
      </div>
      <div className="divide-y divide-[color-mix(in_srgb,var(--border-subtle)_45%,transparent)]">
        {diffLines.map((line) => {
          if (line.status === 'same') {
            return (
              <div
                key={`same-${line.lineNumber}`}
                className="flex items-baseline gap-2 px-2.5 py-0.5 text-[var(--text-secondary)]"
              >
                <span className="w-6 shrink-0 select-none text-right tabular-nums text-[var(--text-muted)]">
                  {line.lineNumber}
                </span>
                <span className="w-3 shrink-0 select-none text-[var(--text-muted)]"> </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {line.actual ?? ''}
                </span>
              </div>
            );
          }

          if (line.status === 'removed') {
            return (
              <div
                key={`rem-${line.lineNumber}`}
                className="flex items-baseline gap-2 bg-[color-mix(in_srgb,var(--status-error)_11%,transparent)] px-2.5 py-0.5 text-[var(--status-error)]"
              >
                <span className="w-6 shrink-0 select-none text-right tabular-nums opacity-75">
                  {line.lineNumber}
                </span>
                <span className="w-3 shrink-0 select-none font-semibold">-</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {line.expected ?? ''}
                </span>
              </div>
            );
          }

          if (line.status === 'added') {
            return (
              <div
                key={`add-${line.lineNumber}`}
                className="flex items-baseline gap-2 bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)] px-2.5 py-0.5 text-[var(--status-warning)]"
              >
                <span className="w-6 shrink-0 select-none text-right tabular-nums opacity-75">
                  {line.lineNumber}
                </span>
                <span className="w-3 shrink-0 select-none font-semibold">+</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {line.actual ?? ''}
                </span>
              </div>
            );
          }

          return (
            <div key={`chg-${line.lineNumber}`}>
              <div className="flex items-baseline gap-2 bg-[color-mix(in_srgb,var(--status-error)_11%,transparent)] px-2.5 py-0.5 text-[var(--status-error)]">
                <span className="w-6 shrink-0 select-none text-right tabular-nums opacity-75">
                  {line.lineNumber}
                </span>
                <span className="w-3 shrink-0 select-none font-semibold">-</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {line.expected ?? ''}
                </span>
              </div>
              <div className="flex items-baseline gap-2 bg-[color-mix(in_srgb,var(--status-success)_10%,transparent)] px-2.5 py-0.5 text-[var(--text-primary)]">
                <span className="w-6 shrink-0 select-none text-right tabular-nums text-[var(--text-muted)]">
                  {line.lineNumber}
                </span>
                <span className="w-3 shrink-0 select-none font-semibold text-[var(--status-success)]">
                  +
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {line.actual ?? ''}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const TestCasesTab: React.FC<TestCasesTabProps> = ({
  activeFile,
  files,
  testCases,
  results,
  onChangeTestCases,
  onChangeResults,
  cppStandard,
  cppOptimization = 'O0',
  cppSanitizer = 'none',
  warningsAsErrors = false,
  buildMode,
  pseudocodeDialect,
  capabilities,
  onGenerateWithAi,
  onSendFailingToAutoFix,
  onAskSocraticTutor,
}) => {
  const [isRunning, setIsRunning] = useState(false);
  const [runningCaseId, setRunningCaseId] = useState<string | null>(null);
  const [runProgress, setRunProgress] = useState<{ current: number; total: number } | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedDiffIds, setExpandedDiffIds] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const prevActiveFileIdRef = useRef<string | undefined>(activeFile?.id);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runSeqRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  // Stop any running batch when active file changes
  useEffect(() => {
    const nextFileId = activeFile?.id;
    if (prevActiveFileIdRef.current === nextFileId) return;
    prevActiveFileIdRef.current = nextFileId;
    runSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setIsRunning(false);
    setRunningCaseId(null);
    setRunProgress(null);
  }, [activeFile?.id]);

  const stopRun = useCallback(() => {
    runSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (
      activeFile &&
      (activeFile.language === 'pseudocode' ||
        activeFile.language === 'javascript' ||
        activeFile.language === 'typescript' ||
        activeFile.language === 'sql')
    ) {
      cancelActiveWorkers();
    }
    if (mountedRef.current) {
      setIsRunning(false);
      setRunningCaseId(null);
      setRunProgress(null);
    }
  }, [activeFile]);

  const runCasesList = useCallback(
    async (casesToRun: TestCase[]) => {
      if (!activeFile || casesToRun.length === 0) return;
      stopRun();
      const seq = ++runSeqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      setIsRunning(true);
      setRunProgress({ current: 0, total: casesToRun.length });

      try {
        for (let i = 0; i < casesToRun.length; i += 1) {
          if (!mountedRef.current || controller.signal.aborted || runSeqRef.current !== seq) {
            break;
          }
          const tc = casesToRun[i];
          setRunningCaseId(tc.id);
          setRunProgress({ current: i + 1, total: casesToRun.length });

          const result = await executeSingleTestCase(activeFile, files, tc, {
            cppStandard,
            cppOptimization,
            cppSanitizer,
            warningsAsErrors,
            buildMode,
            pseudocodeDialect,
            capabilities,
            signal: controller.signal,
          });

          if (!mountedRef.current || controller.signal.aborted || runSeqRef.current !== seq) {
            break;
          }

          onChangeResults((prev) => ({ ...prev, [tc.id]: result }));
          if (!result.passed) {
            // Auto-expand failing case and its inline diff so discrepancies are immediately visible
            setCollapsedIds((prev) => ({ ...prev, [tc.id]: false }));
            setExpandedDiffIds((prev) => ({ ...prev, [tc.id]: true }));
          }
        }
      } finally {
        if (mountedRef.current && runSeqRef.current === seq) {
          abortRef.current = null;
          setIsRunning(false);
          setRunningCaseId(null);
          setRunProgress(null);
        }
      }
    },
    [
      activeFile,
      buildMode,
      capabilities,
      cppOptimization,
      cppSanitizer,
      cppStandard,
      files,
      onChangeResults,
      pseudocodeDialect,
      stopRun,
      warningsAsErrors,
    ]
  );

  const handleAddCase = () => {
    const newCase: TestCase = {
      id: createTestCaseId(),
      name: `Test Case ${testCases.length + 1}`,
      stdin: '',
      expectedStdout: '',
      trimWhitespace: true,
    };
    onChangeTestCases([...testCases, newCase]);
    setCollapsedIds((prev) => ({ ...prev, [newCase.id]: false }));
  };

  const handleUpdateCase = (id: string, patch: Partial<TestCase>) => {
    onChangeTestCases(
      testCases.map((tc) => (tc.id === id ? { ...tc, ...patch } : tc))
    );
  };

  const handleDeleteCase = (id: string) => {
    onChangeTestCases(testCases.filter((tc) => tc.id !== id));
    onChangeResults((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const summary = useMemo(() => {
    let ran = 0;
    let passed = 0;
    const failures: FailingTestCasePayload[] = [];
    for (const tc of testCases) {
      const res = results[tc.id];
      if (!res) continue;
      ran += 1;
      if (res.passed) {
        passed += 1;
      } else {
        failures.push({ testCase: tc, result: res });
      }
    }
    return { total: testCases.length, ran, passed, failures };
  }, [results, testCases]);

  const isCppOrC =
    activeFile !== null && (activeFile.language === 'cpp' || activeFile.language === 'c');

  return (
    <div
      data-testid="test-cases-tab-panel"
      className="flex h-full min-h-0 flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    >
      {/* Matte Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {isRunning ? (
            <button
              type="button"
              data-testid="test-runner-stop-btn"
              onClick={stopRun}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--status-error)] bg-[var(--status-error)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] md:h-7 md:min-h-0"
            >
              <Square className="h-3 w-3 fill-current" strokeWidth={1.75} aria-hidden="true" />
              <span className="font-mono tabular-nums">
                Stop{runProgress ? ` (${runProgress.current}/${runProgress.total})` : ''}
              </span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="test-runner-run-all-btn"
              disabled={!activeFile || testCases.length === 0}
              onClick={() => void runCasesList(testCases)}
              className="v3-run-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] disabled:cursor-not-allowed disabled:opacity-45 md:h-7 md:min-h-0"
            >
              <Play className="h-3 w-3 fill-current" strokeWidth={1.75} aria-hidden="true" />
              <span>Run All</span>
            </button>
          )}

          <button
            type="button"
            data-testid="test-runner-add-case-btn"
            onClick={handleAddCase}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>Add Case</span>
          </button>

          <button
            type="button"
            data-testid="test-runner-generate-ai-btn"
            disabled={!activeFile}
            onClick={onGenerateWithAi}
            title="Ask AI to generate 4–6 edge-case test cases (/tests)"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45 md:h-7 md:min-h-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
            <span>Generate with AI</span>
            <span className="hidden font-mono text-[11px] text-[var(--text-muted)] sm:inline">
              /tests
            </span>
          </button>
        </div>

        {/* Summary Badge + Failure Recovery Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          {summary.ran > 0 && (
            <span
              data-testid="test-runner-summary-badge"
              className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 font-mono text-[11.5px] font-medium leading-none tabular-nums ${
                summary.failures.length === 0
                  ? 'border-[color-mix(in_srgb,var(--status-success)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-success)_12%,transparent)] text-[var(--status-success)]'
                  : 'border-[color-mix(in_srgb,var(--status-error)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-error)_12%,transparent)] text-[var(--status-error)]'
              }`}
            >
              {summary.failures.length === 0 ? (
                <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <XCircle className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span>
                {summary.passed}/{summary.total} Passed
              </span>
            </span>
          )}

          {summary.failures.length > 0 && (
            <>
              {isCppOrC && (
                <button
                  type="button"
                  data-testid="test-runner-send-autofix-btn"
                  onClick={() => onSendFailingToAutoFix(summary.failures)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
                >
                  <Wrench className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                  <span>Send Failing Cases to Auto-Fix</span>
                </button>
              )}

              <button
                type="button"
                data-testid="test-runner-ask-tutor-btn"
                onClick={() => onAskSocraticTutor(summary.failures)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-7 md:min-h-0"
              >
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                <span>Ask Socratic Tutor</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Case List or Empty State */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {testCases.length === 0 ? (
          <div
            data-testid="test-cases-empty-state"
            className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2.5 px-4 py-4 text-center"
          >
            <div className="flex items-center gap-2 text-[var(--text-primary)]">
              <FlaskConical
                className="h-4 w-4 text-[var(--accent)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="text-[13px] font-semibold">
                No test cases for {activeFile?.name ?? 'this file'} yet
              </span>
            </div>
            <p className="max-w-[44ch] text-[12px] leading-5 text-[var(--text-muted)]">
              Add input/output cases manually or run <code className="font-mono text-[var(--accent)]">/tests</code> to
              generate boundary and edge cases with 1-click import.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleAddCase}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] md:h-7 md:min-h-0"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Add Case</span>
              </button>
              <button
                type="button"
                disabled={!activeFile}
                onClick={onGenerateWithAi}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45 md:h-7 md:min-h-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                <span>Generate with AI (/tests)</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {testCases.map((tc, idx) => {
              const res = results[tc.id];
              const isCaseRunning = runningCaseId === tc.id;
              const isCollapsed = collapsedIds[tc.id] ?? false;
              const diffOpen = expandedDiffIds[tc.id] ?? Boolean(res && !res.passed);
              const trimEnabled = tc.trimWhitespace ?? true;

              return (
                <article
                  key={tc.id}
                  data-testid={`test-case-card-${idx}`}
                  className={`overflow-hidden rounded-[8px] border bg-[var(--bg-surface)] ${
                    res
                      ? res.passed
                        ? 'border-[color-mix(in_srgb,var(--status-success)_40%,var(--border-subtle))]'
                        : 'border-[color-mix(in_srgb,var(--status-error)_45%,var(--border-subtle))]'
                      : 'border-[var(--border-subtle)]'
                  }`}
                >
                  {/* Case Header Row */}
                  <div className="flex min-h-[44px] items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 md:min-h-[34px]">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      aria-label={isCollapsed ? `Expand ${tc.name}` : `Collapse ${tc.name}`}
                      onClick={() =>
                        setCollapsedIds((prev) => ({ ...prev, [tc.id]: !isCollapsed }))
                      }
                      className="vesper-icon-ghost inline-flex h-[44px] w-[36px] shrink-0 items-center justify-center rounded-[6px] md:h-6 md:w-6"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>

                    {/* Pass / Fail / Running / Idle Status Marker */}
                    <span className="inline-flex shrink-0 items-center">
                      {isCaseRunning ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin text-[var(--accent)]"
                          strokeWidth={1.75}
                          aria-label="Running"
                        />
                      ) : res ? (
                        res.passed ? (
                          <CheckCircle2
                            className="h-3.5 w-3.5 text-[var(--status-success)]"
                            strokeWidth={1.75}
                            aria-label="Passed"
                          />
                        ) : (
                          <XCircle
                            className="h-3.5 w-3.5 text-[var(--status-error)]"
                            strokeWidth={1.75}
                            aria-label="Failed"
                          />
                        )
                      ) : (
                        <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                          #{idx + 1}
                        </span>
                      )}
                    </span>

                    {/* Editable Case Name */}
                    <input
                      type="text"
                      aria-label={`Test case ${idx + 1} name`}
                      data-testid={`test-case-name-${idx}`}
                      value={tc.name}
                      onChange={(e) => handleUpdateCase(tc.id, { name: e.target.value })}
                      className="min-w-0 flex-1 rounded-[4px] border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-canvas)] focus:outline-none md:text-[12.5px]"
                    />

                    {/* Timing / Exit Code Badge */}
                    {res && (
                      <div className="hidden shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums sm:flex">
                        <span
                          className={
                            res.passed
                              ? 'text-[var(--status-success)]'
                              : 'text-[var(--status-error)]'
                          }
                        >
                          {res.passed ? 'Pass' : 'Fail'}
                        </span>
                        <span className="text-[var(--text-muted)]">{res.durationMs}ms</span>
                        {res.exitCode !== null && res.exitCode !== 0 && (
                          <span className="text-[var(--status-error)]">exit {res.exitCode}</span>
                        )}
                      </div>
                    )}

                    {/* Individual Run Button */}
                    <button
                      type="button"
                      title={`Run "${tc.name}"`}
                      aria-label={`Run ${tc.name}`}
                      data-testid={`test-case-run-${idx}`}
                      disabled={!activeFile || isRunning}
                      onClick={() => void runCasesList([tc])}
                      className="vesper-icon-ghost inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40 md:h-6 md:w-6"
                    >
                      <Play className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>

                    {/* Delete Case Button */}
                    <button
                      type="button"
                      title={`Delete "${tc.name}"`}
                      aria-label={`Delete ${tc.name}`}
                      data-testid={`test-case-delete-${idx}`}
                      disabled={isRunning}
                      onClick={() => handleDeleteCase(tc.id)}
                      className="vesper-icon-ghost inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--status-error)] disabled:cursor-not-allowed disabled:opacity-40 md:h-6 md:w-6"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>

                  {/* Case Editor Body */}
                  {!isCollapsed && (
                    <div className="space-y-2 p-2.5">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex flex-col gap-1">
                          <span className="font-mono text-[11px] font-medium text-[var(--text-muted)]">
                            stdin
                          </span>
                          <textarea
                            rows={2}
                            data-testid={`test-case-stdin-${idx}`}
                            value={tc.stdin}
                            onChange={(e) => handleUpdateCase(tc.id, { stdin: e.target.value })}
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="(empty stdin)"
                            className="w-full resize-y rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5 font-mono text-[16px] leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:text-xs"
                          />
                        </label>

                        <label className="flex flex-col gap-1">
                          <span className="font-mono text-[11px] font-medium text-[var(--text-muted)]">
                            expected stdout
                          </span>
                          <textarea
                            rows={2}
                            data-testid={`test-case-expected-${idx}`}
                            value={tc.expectedStdout}
                            onChange={(e) =>
                              handleUpdateCase(tc.id, { expectedStdout: e.target.value })
                            }
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="(expected stdout)"
                            className="w-full resize-y rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5 font-mono text-[16px] leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none md:text-xs"
                          />
                        </label>
                      </div>

                      {/* Options + Result Controls Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-[12px] text-[var(--text-secondary)] md:min-h-0">
                          <input
                            type="checkbox"
                            data-testid={`test-case-trim-${idx}`}
                            checked={trimEnabled}
                            onChange={(e) =>
                              handleUpdateCase(tc.id, { trimWhitespace: e.target.checked })
                            }
                            className="h-3.5 w-3.5 accent-[var(--accent)]"
                          />
                          <span>Trim whitespace</span>
                        </label>

                        {res && (
                          <button
                            type="button"
                            data-testid={`test-case-diff-toggle-${idx}`}
                            aria-expanded={diffOpen}
                            onClick={() =>
                              setExpandedDiffIds((prev) => ({ ...prev, [tc.id]: !diffOpen }))
                            }
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[11px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-6 md:min-h-0"
                          >
                            {diffOpen ? (
                              <ChevronDown className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                            )}
                            <span>{res.passed ? 'View Output' : 'View Diff'}</span>
                          </button>
                        )}
                      </div>

                      {/* Stderr Banner (Compile/Runtime Errors) */}
                      {res && res.stderr.trim().length > 0 && (
                        <div
                          data-testid={`test-case-stderr-${idx}`}
                          className="rounded-[6px] border border-[var(--border-subtle)] border-l-2 border-l-[var(--status-error)] bg-[color-mix(in_srgb,var(--status-error)_7%,var(--bg-surface))] px-2.5 py-1.5 font-mono text-[11.5px] leading-5 text-[var(--status-error)] whitespace-pre-wrap break-words"
                        >
                          {res.stderr}
                        </div>
                      )}

                      {/* Expandable Inline Stdout Diff */}
                      {res && diffOpen && (
                        <InlineDiffView caseId={tc.id} diffLines={res.diffLines} />
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
