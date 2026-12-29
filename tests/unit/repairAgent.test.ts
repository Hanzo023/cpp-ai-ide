import { describe, expect, it, vi } from 'vitest';
import { applySearchReplacePatch, computeSha256 } from '../../shared/searchReplace';
import type { CompileOutput, SandboxRunResult } from '../../shared/serverContracts';
import type { AgentRepairEvent, AgentRepairRequest } from '../../shared/types';
import { runCompilerVerifiedRepairAgent, type RepairAgentDeps } from '../../server/ai/repairAgent';

function makeCompileOutput(overrides: Partial<CompileOutput> = {}): CompileOutput {
  return {
    success: true,
    binaryPath: '/tmp/mock/a.out',
    workDir: '/tmp/mock',
    diagnostics: [],
    rawStderr: '',
    compileTimeMs: 42,
    cached: false,
    cleanup: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeSandboxResult(overrides: Partial<SandboxRunResult> = {}): SandboxRunResult {
  return {
    stdout: '42\n',
    stderr: '',
    exitCode: 0,
    executionTimeMs: 12,
    timedOut: false,
    killedBySandbox: false,
    ...overrides,
  };
}

describe('runCompilerVerifiedRepairAgent', () => {
  it('(a) passes immediately on iteration 1 without invoking LLM when code already compiles and runs cleanly', async () => {
    const originalCode = '#include <iostream>\nint main() { std::cout << 42 << "\\n"; return 0; }\n';
    const request: AgentRepairRequest = {
      fileName: 'main.cpp',
      code: originalCode,
      language: 'cpp',
      expectedOutput: '42',
    };

    const cleanup = vi.fn().mockResolvedValue(undefined);
    const deps: RepairAgentDeps = {
      compileCpp: vi.fn().mockResolvedValue(makeCompileOutput({ cleanup })),
      runInSandbox: vi.fn().mockResolvedValue(makeSandboxResult({ stdout: '42\r\n' })),
      streamAiResponse: vi.fn(),
    };

    const events: AgentRepairEvent[] = [];
    const controller = new AbortController();

    await runCompilerVerifiedRepairAgent(
      request,
      {},
      controller.signal,
      (ev) => events.push(ev),
      deps
    );

    expect(deps.compileCpp).toHaveBeenCalledTimes(1);
    expect(deps.runInSandbox).toHaveBeenCalledTimes(1);
    expect(deps.streamAiResponse).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);

    const verifyEvent = events.find(
      (e) => e.type === 'trace_step' && e.step.type === 'verify' && e.step.status === 'passed'
    );
    expect(verifyEvent).toBeDefined();

    const textEvent = events.find((e) => e.type === 'text');
    expect(textEvent).toBeDefined();

    const verifiedPatchEvent = events.find((e) => e.type === 'verified_patch');
    expect(verifiedPatchEvent).toBeUndefined();

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toEqual(
      expect.objectContaining({
        type: 'done',
        iterationsUsed: 1,
        verified: true,
      })
    );
  });

  it('(b) repairs a compile error via SEARCH/REPLACE and emits verified_patch on iteration 2', async () => {
    const brokenCode = [
      '#include <iostream>',
      'int main() {',
      '  std::cout << "hello" << std::endl',
      '  return 0;',
      '}',
    ].join('\n');

    const fixedCode = [
      '#include <iostream>',
      'int main() {',
      '  std::cout << "hello" << std::endl;',
      '  return 0;',
      '}',
    ].join('\n');

    const request: AgentRepairRequest = {
      fileName: 'main.cpp',
      code: brokenCode,
      language: 'cpp',
      expectedOutput: 'hello',
      model: 'gemini-test-model',
    };

    const compileCpp = vi
      .fn()
      .mockResolvedValueOnce(
        makeCompileOutput({
          success: false,
          binaryPath: undefined,
          diagnostics: [
            {
              fileName: 'main.cpp',
              severity: 'error',
              message: "expected ';' before 'return'",
              line: 3,
              column: 37,
              source: 'gcc',
            },
          ],
          rawStderr: "main.cpp:3:37: error: expected ';' before 'return'",
        })
      )
      .mockResolvedValueOnce(makeCompileOutput({ success: true }));

    const runInSandbox = vi
      .fn()
      .mockResolvedValue(makeSandboxResult({ stdout: 'hello\n', exitCode: 0 }));

    const streamAiResponse = vi.fn().mockImplementation(async (_req, _auth, _sig, emit) => {
      emit({
        type: 'text',
        delta: [
          'Adding missing semicolon on line 3.',
          'File: main.cpp',
          '<<<<<<< SEARCH',
          '  std::cout << "hello" << std::endl',
          '=======',
          '  std::cout << "hello" << std::endl;',
          '>>>>>>> REPLACE',
        ].join('\n'),
      });
      emit({ type: 'done', model: 'gemini-test-model' });
    });

    const events: AgentRepairEvent[] = [];
    await runCompilerVerifiedRepairAgent(
      request,
      {},
      new AbortController().signal,
      (ev) => events.push(ev),
      { compileCpp, runInSandbox, streamAiResponse }
    );

    expect(compileCpp).toHaveBeenCalledTimes(2);
    expect(runInSandbox).toHaveBeenCalledTimes(1);
    expect(streamAiResponse).toHaveBeenCalledTimes(1);

    const verifiedPatch = events.find((e) => e.type === 'verified_patch');
    expect(verifiedPatch).toBeDefined();
    if (verifiedPatch && verifiedPatch.type === 'verified_patch') {
      expect(verifiedPatch.verifiedCode).toBe(fixedCode);
      expect(verifiedPatch.iterationsUsed).toBe(2);
      expect(verifiedPatch.compilePassed).toBe(true);
      expect(verifiedPatch.runtimePassed).toBe(true);
      expect(verifiedPatch.patch.baseHash).toBe(await computeSha256(brokenCode));

      const applied = await applySearchReplacePatch(brokenCode, verifiedPatch.patch);
      expect(applied.success).toBe(true);
      expect(applied.updatedContent).toBe(fixedCode);
    }

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toEqual({
      type: 'done',
      model: 'gemini-test-model',
      iterationsUsed: 2,
      verified: true,
    });
  });

  it('(c) halts cleanly at maxIterations without an infinite loop when errors persist', async () => {
    const brokenCode = 'int main() { return undeclared_var; }\n';
    const request: AgentRepairRequest = {
      fileName: 'main.cpp',
      code: brokenCode,
      language: 'cpp',
      maxIterations: 3,
      model: 'gemini-test-model',
    };

    const compileCpp = vi.fn().mockImplementation(async () =>
      makeCompileOutput({
        success: false,
        binaryPath: undefined,
        diagnostics: [
          {
            fileName: 'main.cpp',
            severity: 'error',
            message: "'undeclared_var' was not declared in this scope",
            line: 1,
            column: 21,
            source: 'gcc',
          },
        ],
      })
    );

    const streamAiResponse = vi.fn().mockImplementation(async (_req, _auth, _sig, emit) => {
      emit({
        type: 'text',
        delta: 'No patch block provided in this response.',
      });
      emit({ type: 'done', model: 'gemini-test-model' });
    });

    const events: AgentRepairEvent[] = [];
    await runCompilerVerifiedRepairAgent(
      request,
      {},
      new AbortController().signal,
      (ev) => events.push(ev),
      {
        compileCpp,
        runInSandbox: vi.fn(),
        streamAiResponse,
      }
    );

    expect(compileCpp).toHaveBeenCalledTimes(3);
    // LLM is only called on iterations 1 and 2; iteration 3 is the final verification pass
    expect(streamAiResponse).toHaveBeenCalledTimes(2);

    const stalledDiagnose = events.find(
      (e) =>
        e.type === 'trace_step' &&
        e.step.type === 'diagnose' &&
        e.step.iteration === 2 &&
        e.step.summary.toLowerCase().includes('identical diagnostic')
    );
    expect(stalledDiagnose).toBeDefined();

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toEqual({
      type: 'done',
      model: 'gemini-test-model',
      iterationsUsed: 3,
      verified: false,
    });
  });

  it('(d) respects AbortSignal and cleans up compile artifacts promptly', async () => {
    const controller = new AbortController();
    const cleanup = vi.fn().mockResolvedValue(undefined);

    const compileCpp = vi.fn().mockImplementation(async () => {
      controller.abort();
      return makeCompileOutput({ cleanup, success: false, binaryPath: undefined });
    });
    const streamAiResponse = vi.fn();

    const events: AgentRepairEvent[] = [];
    await runCompilerVerifiedRepairAgent(
      {
        fileName: 'main.cpp',
        code: 'int main() { return 0 }',
        language: 'cpp',
      },
      {},
      controller.signal,
      (ev) => events.push(ev),
      {
        compileCpp,
        runInSandbox: vi.fn(),
        streamAiResponse,
      }
    );

    expect(compileCpp).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(streamAiResponse).not.toHaveBeenCalled();

    const errorEvent = events.find((e) => e.type === 'error');
    expect(errorEvent).toEqual(
      expect.objectContaining({
        type: 'error',
        code: 'ABORTED',
      })
    );

    const doneEvent = events.find((e) => e.type === 'done');
    expect(doneEvent).toEqual(
      expect.objectContaining({
        type: 'done',
        verified: false,
      })
    );
  });
});
