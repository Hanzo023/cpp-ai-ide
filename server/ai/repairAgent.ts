import crypto from 'node:crypto';
import {
  applySearchReplacePatch,
  computeSha256,
  extractSearchReplaceBlocks,
} from '../../shared/searchReplace';
import type {
  CompileOptions,
  CompileOutput,
  SandboxOptions,
  SandboxRunResult,
} from '../../shared/serverContracts';
import type {
  AIStreamEvent,
  AIStreamRequest,
  AgentRepairEvent,
  AgentRepairRequest,
  CompilerDiagnostic,
  LLMProvider,
  ProposedPatch,
} from '../../shared/types';
import { loadServerConfig, redactSecrets } from '../config';
import { compileCpp, runInSandbox } from '../cpp/index';
import { type AiRequestAuthHeaders, streamAiResponse } from './aiService';
import { buildRepairAgentPrompt } from './prompts';

export interface RepairAgentDeps {
  compileCpp: (options: CompileOptions) => Promise<CompileOutput>;
  runInSandbox: (options: SandboxOptions) => Promise<SandboxRunResult>;
  streamAiResponse: (
    request: AIStreamRequest,
    authHeaders: AiRequestAuthHeaders,
    signal: AbortSignal,
    emit: (event: AIStreamEvent) => void
  ) => Promise<void>;
  runSerialized?: <T>(task: () => Promise<T>) => Promise<T>;
}

const DEFAULT_MAX_ITERATIONS = 4;
const HARD_MAX_ITERATIONS = 4;

function normalizeOutput(value: string): string {
  return value.replace(/\r\n/g, '\n').trim();
}

function formatDiagnosticsDetails(diagnostics: CompilerDiagnostic[], rawStderr: string): string {
  if (diagnostics.length > 0) {
    return diagnostics
      .slice(0, 15)
      .map(
        (d) =>
          `L${d.line}:${d.column} [${d.severity}]${d.ruleId ? ` (${d.ruleId})` : ''} ${d.message}`
      )
      .join('\n');
  }
  return rawStderr.trim().slice(0, 2000);
}

function buildDiagnosticSignature(
  compileSuccess: boolean,
  diagnostics: CompilerDiagnostic[],
  rawStderr: string,
  runtimeFailure?: string
): string {
  if (!compileSuccess) {
    if (diagnostics.length > 0) {
      return `compile:${diagnostics
        .map((d) => `${d.severity}:${d.line}:${d.column}:${d.message.trim()}`)
        .sort()
        .join('|')}`;
    }
    return `compile-raw:${rawStderr.trim()}`;
  }
  return `runtime:${(runtimeFailure ?? '').trim()}`;
}

function formatNumberedCode(code: string): string {
  return code
    .split(/\r?\n/)
    .map((line, idx) => `${idx + 1} | ${line}`)
    .join('\n');
}

export async function runCompilerVerifiedRepairAgent(
  request: AgentRepairRequest,
  authHeaders: AiRequestAuthHeaders,
  signal: AbortSignal,
  emit: (event: AgentRepairEvent) => void,
  deps?: Partial<RepairAgentDeps>
): Promise<void> {
  const activeDeps: RepairAgentDeps = {
    compileCpp: deps?.compileCpp ?? compileCpp,
    runInSandbox: deps?.runInSandbox ?? runInSandbox,
    streamAiResponse: deps?.streamAiResponse ?? streamAiResponse,
    runSerialized: deps?.runSerialized,
  };

  const extraSecrets = [
    authHeaders.providerApiKey,
    authHeaders.geminiApiKey,
    authHeaders.anthropicApiKey,
    authHeaders.openaiApiKey,
  ];

  const config = loadServerConfig();
  const provider: LLMProvider = request.provider ?? 'gemini';
  const configuredModel = request.model?.trim() || config.defaultGeminiModel;
  const requestedMax = request.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxIterations = Math.min(
    HARD_MAX_ITERATIONS,
    Math.max(1, Number.isFinite(requestedMax) ? Math.floor(requestedMax) : DEFAULT_MAX_ITERATIONS)
  );

  let lastModelUsed = configuredModel;
  let iterationsUsed = 0;

  const emitAbortAndDone = () => {
    emit({
      type: 'error',
      message: 'Repair agent aborted.',
      code: 'ABORTED',
    });
    emit({
      type: 'done',
      model: lastModelUsed,
      iterationsUsed,
      verified: false,
    });
  };

  try {
    const originalCode = request.code;
    const originalHash = await computeSha256(originalCode);
    let workingCode = originalCode;
    let prevDiagSignature: string | null = null;
    let stalledCount = 0;
    const previousAttempts: string[] = [];

    if (signal.aborted) {
      emitAbortAndDone();
      return;
    }

    for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
      if (signal.aborted) {
        emitAbortAndDone();
        return;
      }

      iterationsUsed = iteration;
      const compileStepId = `iter-${iteration}-compile`;
      emit({
        type: 'trace_step',
        step: {
          id: compileStepId,
          iteration,
          type: 'compile',
          status: 'running',
          summary: `Compiling ${request.fileName} (iteration ${iteration}/${maxIterations})...`,
        },
      });

      let compileResult: CompileOutput | undefined;
      let compilePassed = false;
      let runtimePassed = false;
      let runtimeFailure: string | undefined;
      let actualStdout: string | undefined;
      let diagnostics: CompilerDiagnostic[] = [];
      let rawStderr = '';

      try {
        const invokeCompile = () =>
          activeDeps.compileCpp({
            files: [{ name: request.fileName, content: workingCode }],
            entryFile: request.fileName,
            isC: request.language === 'c',
            buildMode: 'single',
            unbufferedStdout: true,
          });
        compileResult = activeDeps.runSerialized
          ? await activeDeps.runSerialized(invokeCompile)
          : await invokeCompile();

      if (signal.aborted) {
        emitAbortAndDone();
        return;
      }

      diagnostics = compileResult.diagnostics ?? [];
      rawStderr = compileResult.rawStderr ?? '';
      compilePassed = Boolean(compileResult.success && compileResult.binaryPath);

      if (!compilePassed) {
        const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
        const summary =
          errorCount > 0
            ? `Compilation failed with ${errorCount} error(s).`
            : 'Compilation failed.';
        emit({
          type: 'trace_step',
          step: {
            id: compileStepId,
            iteration,
            type: 'compile',
            status: 'failed',
            summary,
            details: formatDiagnosticsDetails(diagnostics, rawStderr),
            durationMs: compileResult.compileTimeMs,
          },
        });
      } else {
        emit({
          type: 'trace_step',
          step: {
            id: compileStepId,
            iteration,
            type: 'compile',
            status: 'passed',
            summary: `Compiled cleanly in ${compileResult.compileTimeMs}ms.`,
            durationMs: compileResult.compileTimeMs,
          },
        });

        const runStepId = `iter-${iteration}-run`;
        emit({
          type: 'trace_step',
          step: {
            id: runStepId,
            iteration,
            type: 'run',
            status: 'running',
            summary: 'Running compiled binary in sandbox...',
          },
        });

        const runResult = await activeDeps.runInSandbox({
          executablePath: compileResult.binaryPath!,
          cwd: compileResult.workDir,
          stdin: request.stdin,
        });

        if (signal.aborted) {
          emitAbortAndDone();
          return;
        }

        actualStdout = runResult.stdout;
        const processOk =
          runResult.exitCode === 0 && !runResult.timedOut && !runResult.killedBySandbox;
        const outputMatches =
          request.expectedOutput === undefined
            ? true
            : normalizeOutput(runResult.stdout) === normalizeOutput(request.expectedOutput);

        runtimePassed = processOk && outputMatches;

        if (runtimePassed) {
          emit({
            type: 'trace_step',
            step: {
              id: runStepId,
              iteration,
              type: 'run',
              status: 'passed',
              summary: `Runtime passed (exit 0, ${runResult.executionTimeMs}ms).`,
              details: runResult.stdout ? `stdout:\n${runResult.stdout.slice(0, 1000)}` : undefined,
              durationMs: runResult.executionTimeMs,
            },
          });
        } else {
          const failureReasons: string[] = [];
          if (runResult.timedOut) {
            failureReasons.push('Execution timed out.');
          }
          if (runResult.killedBySandbox) {
            failureReasons.push('Process was terminated by sandbox limits.');
          }
          if (runResult.exitCode !== 0) {
            failureReasons.push(`Non-zero exit code: ${runResult.exitCode}.`);
          }
          if (runResult.stderr.trim()) {
            failureReasons.push(`stderr: ${runResult.stderr.trim().slice(0, 1000)}`);
          }
          if (processOk && !outputMatches) {
            failureReasons.push(
              `Output mismatch. Expected:\n${normalizeOutput(request.expectedOutput ?? '')}\nActual:\n${normalizeOutput(runResult.stdout)}`
            );
          }

          runtimeFailure = failureReasons.join('\n');
          emit({
            type: 'trace_step',
            step: {
              id: runStepId,
              iteration,
              type: 'run',
              status: 'failed',
              summary: processOk
                ? 'Runtime output did not match expected output.'
                : `Runtime failed (exit ${runResult.exitCode}).`,
              details: runtimeFailure,
              durationMs: runResult.executionTimeMs,
            },
          });
        }
      }
    } finally {
      if (compileResult) {
        await compileResult.cleanup().catch(() => {});
      }
    }

    // Verified success path
    if (compilePassed && runtimePassed) {
      const verifyStepId = `iter-${iteration}-verify`;
      if (workingCode === originalCode) {
        emit({
          type: 'trace_step',
          step: {
            id: verifyStepId,
            iteration,
            type: 'verify',
            status: 'passed',
            summary: 'Original code already compiles cleanly and passes runtime verification.',
          },
        });
        emit({
          type: 'text',
          delta: `\`${request.fileName}\` already compiles cleanly and passes runtime verification with no changes needed.`,
        });
        emit({
          type: 'done',
          model: lastModelUsed,
          iterationsUsed,
          verified: true,
        });
        return;
      }

      const patch: ProposedPatch = {
        id: crypto.randomUUID(),
        fileName: request.fileName,
        baseHash: originalHash,
        searchBlock: originalCode,
        replaceBlock: workingCode,
        startLine: 1,
        endLine: originalCode.split(/\r?\n/).length,
        explanation: `Compiler- and runtime-verified repair completed in ${iterationsUsed} iteration(s).`,
        status: 'pending',
      };

      emit({
        type: 'trace_step',
        step: {
          id: verifyStepId,
          iteration,
          type: 'verify',
          status: 'passed',
          summary: `Verified patch after ${iterationsUsed} iteration(s): compiles and passes runtime checks.`,
        },
      });
      emit({
        type: 'verified_patch',
        patch,
        verifiedCode: workingCode,
        iterationsUsed,
        compilePassed: true,
        runtimePassed: true,
      });
      emit({
        type: 'done',
        model: lastModelUsed,
        iterationsUsed,
        verified: true,
      });
      return;
    }

    // Bounded loop termination: do not call LLM after the final verification pass
    if (iteration === maxIterations) {
      emit({
        type: 'trace_step',
        step: {
          id: `iter-${iteration}-verify`,
          iteration,
          type: 'verify',
          status: 'failed',
          summary: `Reached maximum iterations (${maxIterations}) without a fully verified fix.`,
          details: compilePassed
            ? runtimeFailure
            : formatDiagnosticsDetails(diagnostics, rawStderr),
        },
      });
      emit({
        type: 'text',
        delta: `Unable to produce a compiler- and runtime-verified patch within ${maxIterations} iteration(s).`,
      });
      emit({
        type: 'done',
        model: lastModelUsed,
        iterationsUsed,
        verified: false,
      });
      return;
    }

    // Stalled diagnostic detection across consecutive iterations
    const diagSignature = buildDiagnosticSignature(
      compilePassed,
      diagnostics,
      rawStderr,
      runtimeFailure
    );
    if (prevDiagSignature !== null && diagSignature === prevDiagSignature) {
      stalledCount += 1;
    } else {
      stalledCount = 0;
    }
    prevDiagSignature = diagSignature;

    const diagnoseStepId = `iter-${iteration}-diagnose`;
    const diagnoseStartMs = Date.now();
    emit({
      type: 'trace_step',
      step: {
        id: diagnoseStepId,
        iteration,
        type: 'diagnose',
        status: 'running',
        summary:
          stalledCount > 0
            ? 'Identical diagnostic detected across iterations; requesting alternative repair...'
            : 'Analyzing diagnostics and generating SEARCH/REPLACE repair...',
      },
    });

    const repairPrompt = buildRepairAgentPrompt({
      fileName: request.fileName,
      language: request.language,
      iteration,
      maxIterations,
      code: workingCode,
      diagnostics,
      rawStderr: compilePassed ? undefined : rawStderr,
      runtimeFailure,
      expectedOutput: request.expectedOutput,
      actualOutput: actualStdout,
      userGoal: request.userGoal,
      stalledWarning: stalledCount > 0,
      previousAttempts,
    });

    const workingHash = await computeSha256(workingCode);
    const firstDiagLine = diagnostics[0]?.line ?? 1;
    const aiRequest: AIStreamRequest = {
      provider,
      model: configuredModel,
      thinkingLevel: request.thinkingLevel,
      customEndpoint: request.customEndpoint,
      agentMode: 'agent_repair',
      messages: [
        {
          role: 'user',
          content: repairPrompt.user,
        },
      ],
      context: {
        fileName: request.fileName,
        baseHash: workingHash,
        totalLines: workingCode.split(/\r?\n/).length,
        cursorLine: firstDiagLine,
        activeLanguage: request.language,
        diagnostics,
        foreignDiagnostics: [],
        numberedCodeWindow: formatNumberedCode(workingCode),
        terminalOutput: runtimeFailure ?? (compilePassed ? undefined : rawStderr),
      },
    };

    let llmText = '';
    let llmError: { message: string; code?: string } | null = null;

    try {
      await activeDeps.streamAiResponse(aiRequest, authHeaders, signal, (event) => {
        if (event.type === 'text') {
          llmText += event.delta;
          emit({ type: 'text', delta: event.delta });
        } else if (event.type === 'done') {
          if (event.model) {
            lastModelUsed = event.model;
          }
        } else if (event.type === 'error') {
          llmError = { message: event.message, code: event.code };
        }
      });
    } catch (err) {
      if (signal.aborted) {
        emitAbortAndDone();
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      llmError = { message, code: 'REPAIR_LLM_ERROR' };
    }

    if (signal.aborted) {
      emitAbortAndDone();
      return;
    }

    const diagnoseDurationMs = Date.now() - diagnoseStartMs;
    if (llmError) {
      emit({
        type: 'trace_step',
        step: {
          id: diagnoseStepId,
          iteration,
          type: 'diagnose',
          status: 'failed',
          summary: `Model error: ${llmError.message}`,
          durationMs: diagnoseDurationMs,
        },
      });
      emit({
        type: 'error',
        message: llmError.message,
        code: llmError.code,
      });
      emit({
        type: 'done',
        model: lastModelUsed,
        iterationsUsed,
        verified: false,
      });
      return;
    }

    emit({
      type: 'trace_step',
      step: {
        id: diagnoseStepId,
        iteration,
        type: 'diagnose',
        status: 'passed',
        summary: 'Generated candidate repair.',
        durationMs: diagnoseDurationMs,
      },
    });

    const patchStepId = `iter-${iteration}-patch`;
    emit({
      type: 'trace_step',
      step: {
        id: patchStepId,
        iteration,
        type: 'patch',
        status: 'running',
        summary: 'Applying SEARCH/REPLACE patch...',
      },
    });

    const blocks = extractSearchReplaceBlocks(llmText);
    if (blocks.length === 0) {
      const reason = 'Model output contained no valid SEARCH/REPLACE blocks.';
      previousAttempts.push(`Iteration ${iteration}: ${reason}`);
      emit({
        type: 'trace_step',
        step: {
          id: patchStepId,
          iteration,
          type: 'patch',
          status: 'failed',
          summary: reason,
        },
      });
      continue;
    }

    let candidateCode = workingCode;
    let appliedCount = 0;
    const applyErrors: string[] = [];

    for (const block of blocks) {
      const candidateHash = await computeSha256(candidateCode);
      const result = await applySearchReplacePatch(candidateCode, {
        baseHash: candidateHash,
        searchBlock: block.search,
        replaceBlock: block.replace,
      });
      if (result.success && result.updatedContent !== undefined) {
        candidateCode = result.updatedContent;
        appliedCount += 1;
      } else {
        applyErrors.push(result.error ?? result.reason ?? 'Patch application failed.');
      }
    }

    if (appliedCount > 0 && candidateCode !== workingCode) {
      workingCode = candidateCode;
      previousAttempts.push(
        `Iteration ${iteration}: Applied ${appliedCount}/${blocks.length} SEARCH/REPLACE block(s).`
      );
      emit({
        type: 'trace_step',
        step: {
          id: patchStepId,
          iteration,
          type: 'patch',
          status: 'passed',
          summary: `Applied ${appliedCount} SEARCH/REPLACE block(s).`,
          details: applyErrors.length > 0 ? applyErrors.join('\n') : undefined,
        },
      });
    } else {
      const detail = applyErrors.join(' | ') || 'Patch produced no code changes.';
      previousAttempts.push(`Iteration ${iteration}: Failed to apply patch (${detail}).`);
        emit({
          type: 'trace_step',
          step: {
            id: patchStepId,
            iteration,
            type: 'patch',
            status: 'failed',
            summary: 'Failed to apply SEARCH/REPLACE patch.',
            details: detail,
          },
        });
      }
    }
  } catch (err) {
    if (signal.aborted) {
      emitAbortAndDone();
      return;
    }
    const sanitized = redactSecrets(
      err instanceof Error ? err.message : 'Repair agent failed unexpectedly.',
      extraSecrets
    );
    emit({
      type: 'error',
      message: sanitized || 'Repair agent failed unexpectedly.',
      code: 'REPAIR_AGENT_ERROR',
    });
    emit({
      type: 'done',
      model: lastModelUsed,
      iterationsUsed,
      verified: false,
    });
  }
}
