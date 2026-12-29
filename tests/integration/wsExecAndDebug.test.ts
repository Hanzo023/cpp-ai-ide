import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { DebugWsServerMessage, ExecWsServerMessage, StepSnapshot } from '../../shared/types';
import { createHttpServer } from '../../server/index';

let serverHandle: ReturnType<typeof createHttpServer>;
let wsBaseUrl = '';

function connectWs(
  pathname: string,
  headers?: Record<string, string>
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}${pathname}`, {
      headers: {
        Origin: 'http://localhost:5173',
        ...headers,
      },
    });
    const onOpen = () => {
      cleanup();
      resolve(ws);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      ws.off('open', onOpen);
      ws.off('error', onError);
    };
    ws.on('open', onOpen);
    ws.on('error', onError);
  });
}

function isWsErrorMessage(msg: unknown): msg is { type: 'error'; message?: string } {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { type?: unknown }).type === 'error'
  );
}

function formatUnexpectedWsError(msg: { type: 'error'; message?: string }): Error {
  return new Error(`Unexpected WS error message: ${msg.message ?? JSON.stringify(msg)}`);
}

function createMessageQueue<T extends { type: string }>(ws: WebSocket) {
  const queue: T[] = [];
  const waiters: Array<{
    predicate: (msg: T) => boolean;
    resolve: (msg: T) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];
  let closedErr: Error | null = null;

  ws.on('message', (raw) => {
    let parsed: T;
    try {
      parsed = JSON.parse(raw.toString()) as T;
    } catch {
      return;
    }

    const idx = waiters.findIndex((w) => w.predicate(parsed));
    if (idx !== -1) {
      const waiter = waiters.splice(idx, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(parsed);
      return;
    }

    if (isWsErrorMessage(parsed) && waiters.length > 0) {
      const err = formatUnexpectedWsError(parsed);
      while (waiters.length > 0) {
        const waiter = waiters.shift()!;
        clearTimeout(waiter.timer);
        waiter.reject(err);
      }
      return;
    }

    queue.push(parsed);
  });

  ws.on('close', () => {
    closedErr = new Error('WebSocket closed');
    while (waiters.length > 0) {
      const waiter = waiters.shift()!;
      clearTimeout(waiter.timer);
      waiter.reject(closedErr);
    }
  });

  const waitFor = (predicate: (msg: T) => boolean, timeoutMs = 15_000): Promise<T> => {
    const existingIdx = queue.findIndex(predicate);
    if (existingIdx !== -1) {
      return Promise.resolve(queue.splice(existingIdx, 1)[0]);
    }
    const existingErrIdx = queue.findIndex((m) => isWsErrorMessage(m));
    if (existingErrIdx !== -1) {
      const errMsg = queue.splice(existingErrIdx, 1)[0] as unknown as {
        type: 'error';
        message?: string;
      };
      return Promise.reject(formatUnexpectedWsError(errMsg));
    }
    if (closedErr) {
      return Promise.reject(closedErr);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters.findIndex((w) => w.timer === timer);
        if (i !== -1) waiters.splice(i, 1);
        const queuedTypes = queue.map((m) => m.type).join(', ');
        reject(
          new Error(
            `Timed out waiting for WS message (${timeoutMs}ms); queued=[${queuedTypes}]`
          )
        );
      }, timeoutMs);
      waiters.push({ predicate, resolve, reject, timer });
    });
  };

  return { waitFor, queue };
}

beforeAll(async () => {
  serverHandle = createHttpServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => {
    serverHandle.server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = serverHandle.server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral WS server port');
  }
  wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await serverHandle.close();
});

describe('Live WS /ws/exec & Real GDB/MI WS /ws/debug Integration', () => {
  it('streams un-newlined C++ prompt BEFORE EOF, accepts interactive stdin, and exits 0 on /ws/exec', async () => {
    const code = [
      '#include <iostream>',
      '#include <string>',
      'int main() {',
      '    std::string name;',
      '    std::cout << "Enter student name: ";',
      '    std::cin >> name;',
      '    std::cout << "Hello, " << name << "!\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const ws = await connectWs('/ws/exec');
    const mq = createMessageQueue<ExecWsServerMessage>(ws);

    try {
      ws.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'cpp',
            files: [{ name: 'interactive.cpp', content: code }],
            entryFile: 'interactive.cpp',
            standard: 'c++23',
          },
        })
      );

      const compiled = await mq.waitFor((m) => m.type === 'compiled');
      expect(compiled.type).toBe('compiled');
      if (compiled.type === 'compiled') {
        expect(compiled.diagnostics).toEqual([]);
      }

      await mq.waitFor((m) => m.type === 'started');

      // Crucial check: the un-newlined prompt MUST arrive BEFORE we ever write stdin or EOF
      let accumulatedStdout = '';
      while (!accumulatedStdout.includes('Enter student name: ')) {
        const chunk = await mq.waitFor((m) => m.type === 'stdout' || m.type === 'exit');
        if (chunk.type === 'exit') {
          throw new Error(`Exited prematurely before prompt; stdout=${accumulatedStdout}`);
        }
        if (chunk.type === 'stdout') {
          accumulatedStdout += chunk.data;
        }
      }
      expect(accumulatedStdout).toContain('Enter student name: ');

      // Now deliver interactive stdin
      ws.send(JSON.stringify({ type: 'stdin', data: 'Ada\n' }));

      while (!accumulatedStdout.includes('Hello, Ada!')) {
        const chunk = await mq.waitFor((m) => m.type === 'stdout' || m.type === 'exit');
        if (chunk.type === 'stdout') {
          accumulatedStdout += chunk.data;
        } else {
          break;
        }
      }

      const exitMsg = await mq.waitFor((m) => m.type === 'exit');
      expect(exitMsg.type).toBe('exit');
      if (exitMsg.type === 'exit') {
        expect(exitMsg.exitCode).toBe(0);
      }
      expect(accumulatedStdout).toContain('Hello, Ada!');
    } finally {
      ws.close();
    }
  });

  it('streams inline 3.cpp prompt and C unbuffered printf prompt BEFORE stdin over /ws/exec', async () => {
    const cpp3 = [
      '#include <iostream>',
      '#include <string>',
      'int main() {',
      '    std::string studentId;',
      '    std::cout << "Enter your StudentID: ";',
      '    std::cin >> studentId;',
      '    std::cout << studentId << "@student.curtin.edu.my\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n');
    const ws = await connectWs('/ws/exec');
    const mq = createMessageQueue<ExecWsServerMessage>(ws);

    try {
      ws.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'cpp',
            files: [{ name: '3.cpp', content: cpp3 }],
            entryFile: '3.cpp',
            standard: 'c++23',
          },
        })
      );

      await mq.waitFor((m) => m.type === 'started');
      let out = '';
      while (!out.includes('Enter your StudentID: ')) {
        const msg = await mq.waitFor((m) => m.type === 'stdout' || m.type === 'exit');
        if (msg.type === 'exit') throw new Error(`Exited before prompt: ${out}`);
        if (msg.type === 'stdout') out += msg.data;
      }

      ws.send(JSON.stringify({ type: 'stdin', data: '20269999\n' }));
      while (!out.includes('20269999@student.curtin.edu.my')) {
        const msg = await mq.waitFor((m) => m.type === 'stdout' || m.type === 'exit');
        if (msg.type === 'stdout') out += msg.data;
        else break;
      }
      const exitMsg = await mq.waitFor((m) => m.type === 'exit');
      expect(exitMsg).toMatchObject({ type: 'exit', exitCode: 0 });
      expect(out).toContain('20269999@student.curtin.edu.my');
    } finally {
      ws.close();
    }

    // Also test raw C printf without trailing newline using unbufferedStdout: true
    const cPromptCode = [
      '#include <stdio.h>',
      'int main(void) {',
      '    int n = 0;',
      '    printf("C_PROMPT:");',
      '    if (scanf("%d", &n) == 1) printf("VAL=%d\\n", n * 2);',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const wsC = await connectWs('/ws/exec');
    const mqC = createMessageQueue<ExecWsServerMessage>(wsC);
    try {
      wsC.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'c',
            files: [{ name: 'prompt.c', content: cPromptCode }],
            entryFile: 'prompt.c',
            standard: 'c17',
            unbufferedStdout: true,
          },
        })
      );

      await mqC.waitFor((m) => m.type === 'started');
      let cOut = '';
      while (!cOut.includes('C_PROMPT:')) {
        const msg = await mqC.waitFor((m) => m.type === 'stdout' || m.type === 'exit');
        if (msg.type === 'exit') throw new Error(`C exited before prompt: ${cOut}`);
        if (msg.type === 'stdout') cOut += msg.data;
      }

      wsC.send(JSON.stringify({ type: 'stdin', data: '21\n' }));
      const exitC = await mqC.waitFor((m) => m.type === 'exit');
      expect(exitC).toMatchObject({ type: 'exit', exitCode: 0 });
      // Drain remaining stdout already queued before exit
      while (mqC.queue.length > 0) {
        const next = mqC.queue.shift()!;
        if (next.type === 'stdout') cOut += next.data;
      }
      expect(cOut).toContain('VAL=42');
    } finally {
      wsC.close();
    }
  });

  it('kills an interactive C++ program cleanly on { type: "kill" } over /ws/exec', async () => {
    const code = [
      '#include <iostream>',
      'int main() {',
      '    std::cout << "READY\\n" << std::flush;',
      '    while (true) {}',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const ws = await connectWs('/ws/exec');
    const mq = createMessageQueue<ExecWsServerMessage>(ws);

    try {
      ws.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'cpp',
            files: [{ name: 'loop.cpp', content: code }],
            entryFile: 'loop.cpp',
            standard: 'c++23',
          },
        })
      );

      await mq.waitFor((m) => m.type === 'stdout' && m.data.includes('READY'));
      ws.send(JSON.stringify({ type: 'kill' }));

      const exitMsg = await mq.waitFor((m) => m.type === 'exit');
      expect(exitMsg.type).toBe('exit');
      if (exitMsg.type === 'exit') {
        expect(exitMsg.exitCode).not.toBe(0);
      }
    } finally {
      ws.close();
    }
  });

  it('streams interactive Python unbuffered prompt + stdin over /ws/exec', async () => {
    const pyCode = [
      'name = input("PY_PROMPT: ")',
      'print(f"PY_HI:{name}")',
      '',
    ].join('\n');

    const ws = await connectWs('/ws/exec');
    const mq = createMessageQueue<ExecWsServerMessage>(ws);

    try {
      ws.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'python',
            files: [{ name: 'ask.py', content: pyCode }],
            entryFile: 'ask.py',
          },
        })
      );

      await mq.waitFor((m) => m.type === 'started');
      const promptMsg = await mq.waitFor((m) => m.type === 'stdout' && m.data.includes('PY_PROMPT:'));
      expect(promptMsg.type).toBe('stdout');

      ws.send(JSON.stringify({ type: 'stdin', data: 'Grace\n' }));
      const outMsg = await mq.waitFor((m) => m.type === 'stdout' && m.data.includes('PY_HI:Grace'));
      expect(outMsg.type).toBe('stdout');

      const exitMsg = await mq.waitFor((m) => m.type === 'exit');
      expect(exitMsg).toMatchObject({ type: 'exit', exitCode: 0 });
    } finally {
      ws.close();
    }
  });

  it('drives real GDB/MI stepping over /ws/debug with stack frames, locals, pointsTo, changedVariables, waiting_stdin, and exited', async () => {
    const debugCpp = [
      '#include <iostream>',
      'int bump(int val, int* target) {',
      '    *target = val + 5;',
      '    return *target;',
      '}',
      'int main() {',
      '    int x = 10;',
      '    int* ptr = &x;',
      '    int res = bump(4, ptr);',
      '    int userVal = 0;',
      '    std::cout << "Enter val: ";',
      '    std::cin >> userVal;',
      '    std::cout << "OUT=" << (res + userVal) << "\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const ws = await connectWs('/ws/debug');
    const mq = createMessageQueue<DebugWsServerMessage>(ws);

    try {
      ws.send(
        JSON.stringify({
          type: 'start',
          files: [{ name: 'debug_demo.cpp', content: debugCpp }],
          entryFile: 'debug_demo.cpp',
          standard: 'c++23',
        })
      );

      const started = await mq.waitFor((m) => m.type === 'started');
      expect(started.type).toBe('started');

      const initialSnapMsg = await mq.waitFor((m) => m.type === 'snapshot');
      expect(initialSnapMsg.type).toBe('snapshot');

      const snapshots: StepSnapshot[] = [];
      if (initialSnapMsg.type === 'snapshot') {
        snapshots.push(initialSnapMsg.snapshot);
        expect(initialSnapMsg.snapshot.callStack[0]?.functionName).toBe('main');
      }

      // Step over until reaching `int res = bump(4, ptr);` (line 9); GCC 13.3 may initially stop at line 6.
      let currentSnap: StepSnapshot | null =
        initialSnapMsg.type === 'snapshot' ? initialSnapMsg.snapshot : null;
      const bumpCallLine = 9;
      for (let steps = 0; steps < 6 && currentSnap && currentSnap.line < bumpCallLine; steps++) {
        ws.send(JSON.stringify({ type: 'step_over' }));
        const stepMsg = await mq.waitFor((m) => m.type === 'snapshot');
        if (stepMsg.type === 'snapshot') {
          currentSnap = stepMsg.snapshot;
          snapshots.push(currentSnap);
        }
      }
      expect(currentSnap?.line).toBe(bumpCallLine);

      // Step into `bump(4, ptr)`
      ws.send(JSON.stringify({ type: 'step_into' }));
      const s3 = await mq.waitFor((m) => m.type === 'snapshot');
      if (s3.type === 'snapshot') {
        snapshots.push(s3.snapshot);
        expect(s3.snapshot.callStack.length).toBeGreaterThanOrEqual(2);
        expect(s3.snapshot.callStack[0].functionName).toBe('bump');
        expect(s3.snapshot.callStack[1].functionName).toBe('main');

        const bumpArgs = s3.snapshot.callStack[0].arguments;
        const valArg = bumpArgs.find((v) => v.name === 'val');
        const targetArg = bumpArgs.find((v) => v.name === 'target');
        expect(valArg?.value).toBe('4');
        expect(targetArg?.isPointer).toBe(true);
        expect(targetArg?.pointsTo).toBe('10');
      }

      // Step over `*target = val + 5;` so target deref updates to 9
      ws.send(JSON.stringify({ type: 'step_over' }));
      const s4 = await mq.waitFor((m) => m.type === 'snapshot');
      if (s4.type === 'snapshot') {
        snapshots.push(s4.snapshot);
        const targetArg = s4.snapshot.callStack[0].arguments.find((v) => v.name === 'target');
        expect(targetArg?.pointsTo).toBe('9');
      }

      // Step out back to main, inspect locals & changedVariables
      ws.send(JSON.stringify({ type: 'step_out' }));
      const s5 = await mq.waitFor((m) => m.type === 'snapshot');
      if (s5.type === 'snapshot') {
        snapshots.push(s5.snapshot);
      }

      // Step to `std::cout << "Enter val: ";` and `std::cin >> userVal;`
      ws.send(JSON.stringify({ type: 'continue' }));

      const waiting = await mq.waitFor((m) => m.type === 'waiting_stdin', 10_000);
      expect(waiting.type).toBe('waiting_stdin');

      ws.send(JSON.stringify({ type: 'stdin', data: '11\n' }));

      // Accumulate stdout across chunks so split pipe/PTY writes (e.g. "OUT" + "=20\n") still match.
      let combinedStdout = '';
      let sawExited: DebugWsServerMessage | null = null;
      while (!combinedStdout.includes('OUT=20')) {
        const nextMsg = await mq.waitFor(
          (m) => m.type === 'stdout' || m.type === 'exited'
        );
        if (nextMsg.type === 'stdout') {
          combinedStdout += nextMsg.data;
        } else if (nextMsg.type === 'exited') {
          sawExited = nextMsg;
          break;
        }
      }
      expect(combinedStdout).toContain('OUT=20');

      const exited = sawExited ?? (await mq.waitFor((m) => m.type === 'exited'));
      expect(exited.type).toBe('exited');
      if (exited.type === 'exited') {
        expect(exited.exitCode).toBe(0);
      }

      // Verify changedVariables was populated during stepping and ptr deref worked in main too
      expect(snapshots.some((snap) => snap.changedVariables.length > 0)).toBe(true);
      expect(
        snapshots.some((snap) =>
          snap.callStack.some((f) => f.locals.some((l) => l.name === 'ptr' && l.isPointer))
        )
      ).toBe(true);
    } finally {
      ws.close();
    }
  });

  it('cleans up GDB process cleanly when client disconnects mid-session', async () => {
    const code = [
      'int main() {',
      '    int a = 1;',
      '    int b = 2;',
      '    return a + b;',
      '}',
      '',
    ].join('\n');

    const ws = await connectWs('/ws/debug');
    const mq = createMessageQueue<DebugWsServerMessage>(ws);

    ws.send(
      JSON.stringify({
        type: 'start',
        files: [{ name: 'abort_debug.cpp', content: code }],
        entryFile: 'abort_debug.cpp',
        standard: 'c++23',
      })
    );

    await mq.waitFor((m) => m.type === 'snapshot');
    ws.close();

    // Wait briefly for server teardown hook to run without throwing
    await new Promise((r) => setTimeout(r, 500));

    // Verify server still accepts a subsequent debug session cleanly
    const ws2 = await connectWs('/ws/debug');
    const mq2 = createMessageQueue<DebugWsServerMessage>(ws2);
    try {
      ws2.send(
        JSON.stringify({
          type: 'start',
          files: [{ name: 'after_abort.cpp', content: code }],
          entryFile: 'after_abort.cpp',
          standard: 'c++23',
        })
      );
      const snap = await mq2.waitFor((m) => m.type === 'snapshot');
      expect(snap.type).toBe('snapshot');
      ws2.send(JSON.stringify({ type: 'stop' }));
      const exited = await mq2.waitFor((m) => m.type === 'exited');
      expect(exited.type).toBe('exited');
    } finally {
      ws2.close();
    }
  });

  it('matches terminal /ws/exec stdout & stderr parity during /ws/debug stepping (un-newlined prompt, MI-like lines, trailing text)', async () => {
    const code = [
      '#include <iostream>',
      '#include <string>',
      'int main() {',
      '    std::cout << "Line 1\\n";',
      '    std::cout << "Line 2\\n";',
      '    std::string name;',
      '    std::cout << "=== Enter name: ";',
      '    std::cin >> name;',
      '    std::cout << "Hello, " << name << "!\\n";',
      '    std::cout << "*done\\n";',
      '    std::cout << "=result\\n";',
      '    std::cerr << "ERR_LINE\\n";',
      '    std::cout << "NO_NL_END";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    // 1. Run via terminal endpoint /ws/exec
    const execWs = await connectWs('/ws/exec');
    const execMq = createMessageQueue<ExecWsServerMessage>(execWs);
    let execStdout = '';
    let execStderr = '';
    try {
      execWs.send(
        JSON.stringify({
          type: 'start',
          request: {
            language: 'cpp',
            files: [{ name: 'parity.cpp', content: code }],
            entryFile: 'parity.cpp',
            standard: 'c++23',
            unbufferedStdout: true,
          },
        })
      );
      await execMq.waitFor((m) => m.type === 'started');
      while (!execStdout.includes('=== Enter name: ')) {
        const msg = await execMq.waitFor((m) => m.type === 'stdout' || m.type === 'stderr' || m.type === 'exit');
        if (msg.type === 'stdout') execStdout += msg.data;
        else if (msg.type === 'stderr') execStderr += msg.data;
        else throw new Error(`Exec exited before prompt: ${execStdout}`);
      }
      execWs.send(JSON.stringify({ type: 'stdin', data: 'Ada\n' }));
      while (true) {
        const msg = await execMq.waitFor((m) => m.type === 'stdout' || m.type === 'stderr' || m.type === 'exit');
        if (msg.type === 'stdout') execStdout += msg.data;
        else if (msg.type === 'stderr') execStderr += msg.data;
        else if (msg.type === 'exit') {
          expect(msg.exitCode).toBe(0);
          break;
        }
      }
    } finally {
      execWs.close();
    }

    // 2. Run via step debugger /ws/debug, stepping past Line 1 so snapshot stdoutSoFar is non-empty
    const dbgWs = await connectWs('/ws/debug');
    const dbgMq = createMessageQueue<DebugWsServerMessage>(dbgWs);
    let dbgStdout = '';
    let dbgStderr = '';
    let latestSnap: StepSnapshot | null = null;
    try {
      dbgWs.send(
        JSON.stringify({
          type: 'start',
          files: [{ name: 'parity.cpp', content: code }],
          entryFile: 'parity.cpp',
          standard: 'c++23',
        })
      );
      await dbgMq.waitFor((m) => m.type === 'started');
      const s0 = await dbgMq.waitFor((m) => m.type === 'snapshot');
      if (s0.type === 'snapshot') latestSnap = s0.snapshot;

      // Step over until at least "Line 1" is in snapshot stdoutSoFar
      for (let i = 0; i < 6 && !(latestSnap?.stdoutSoFar ?? '').includes('Line 1'); i++) {
        dbgWs.send(JSON.stringify({ type: 'step_over' }));
        while (true) {
          const msg = await dbgMq.waitFor((m) => m.type === 'snapshot' || m.type === 'stdout' || m.type === 'stderr');
          if (msg.type === 'stdout') dbgStdout += msg.data;
          else if (msg.type === 'stderr') dbgStderr += msg.data;
          else if (msg.type === 'snapshot') {
            latestSnap = msg.snapshot;
            break;
          }
        }
      }
      expect(latestSnap?.stdoutSoFar).toContain('Line 1');

      // Continue to interactive cin prompt
      dbgWs.send(JSON.stringify({ type: 'continue' }));
      let promptSeen = '';
      while (true) {
        const msg = await dbgMq.waitFor(
          (m) => m.type === 'stdout' || m.type === 'stderr' || m.type === 'waiting_stdin' || m.type === 'exited'
        );
        if (msg.type === 'stdout') dbgStdout += msg.data;
        else if (msg.type === 'stderr') dbgStderr += msg.data;
        else if (msg.type === 'waiting_stdin') {
          promptSeen = msg.prompt ?? '';
          break;
        } else {
          throw new Error(`Debug exited before waiting_stdin: ${dbgStdout}`);
        }
      }
      expect(promptSeen).toContain('=== Enter name: ');
      expect(dbgStdout).toContain('=== Enter name: ');

      dbgWs.send(JSON.stringify({ type: 'stdin', data: 'Ada\n' }));
      while (true) {
        const msg = await dbgMq.waitFor((m) => m.type === 'stdout' || m.type === 'stderr' || m.type === 'exited');
        if (msg.type === 'stdout') dbgStdout += msg.data;
        else if (msg.type === 'stderr') dbgStderr += msg.data;
        else if (msg.type === 'exited') {
          expect(msg.exitCode).toBe(0);
          break;
        }
      }
    } finally {
      dbgWs.close();
    }

    const norm = (s: string) => s.replace(/\r\n/g, '\n');
    expect(norm(dbgStdout)).toBe(norm(execStdout));
    expect(norm(dbgStderr)).toBe(norm(execStderr));
    expect(dbgStderr).not.toMatch(/index cache directory/i);
  });

  it('steps through multi-cin interactive program (module8_1_4.cpp pattern) with clean per-prompt waiting_stdin and accurate locals', async () => {
    const module8Code = [
      '#include <iostream>',
      'using namespace std;',
      'int main() {',
      '    int A, B, C;',
      '    cout << "Input value of A: ";',
      '    cin >> A;',
      '    cout << "Input value of B: ";',
      '    cin >> B;',
      '    cout << "Input value of C: ";',
      '    cin >> C;',
      '    int smallest = A;',
      '    if (B < smallest) {',
      '        smallest = B;',
      '    }',
      '    if (C < smallest) {',
      '        smallest = C;',
      '    }',
      '    cout << "Smallest = " << smallest << "\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const ws = await connectWs('/ws/debug');
    const mq = createMessageQueue<DebugWsServerMessage>(ws);

    try {
      ws.send(
        JSON.stringify({
          type: 'start',
          files: [{ name: 'module8_1_4.cpp', content: module8Code }],
          entryFile: 'module8_1_4.cpp',
          standard: 'c++23',
        })
      );

      await mq.waitFor((m) => m.type === 'started');
      const s0 = await mq.waitFor((m) => m.type === 'snapshot');
      expect(s0.type).toBe('snapshot');

      // Continue through all 3 interactive cin prompts
      ws.send(JSON.stringify({ type: 'continue' }));

      const waitA = await mq.waitFor((m) => m.type === 'waiting_stdin', 10_000);
      expect(waitA.type).toBe('waiting_stdin');
      if (waitA.type === 'waiting_stdin') {
        expect(waitA.prompt).toContain('Input value of A: ');
      }
      ws.send(JSON.stringify({ type: 'stdin', data: '15\n' }));

      const waitB = await mq.waitFor((m) => m.type === 'waiting_stdin', 10_000);
      expect(waitB.type).toBe('waiting_stdin');
      if (waitB.type === 'waiting_stdin') {
        expect(waitB.prompt).toContain('Input value of B: ');
        // Ensure prior prompt did not remain glued to the new prompt
        expect(waitB.prompt).not.toContain('Input value of A:');
      }
      ws.send(JSON.stringify({ type: 'stdin', data: '4\n' }));

      const waitC = await mq.waitFor((m) => m.type === 'waiting_stdin', 10_000);
      expect(waitC.type).toBe('waiting_stdin');
      if (waitC.type === 'waiting_stdin') {
        expect(waitC.prompt).toContain('Input value of C: ');
        expect(waitC.prompt).not.toContain('Input value of B:');
      }
      ws.send(JSON.stringify({ type: 'stdin', data: '9\n' }));

      let out = '';
      let exitCode = -1;
      while (true) {
        const msg = await mq.waitFor((m) => m.type === 'stdout' || m.type === 'exited');
        if (msg.type === 'stdout') {
          out += msg.data;
        } else if (msg.type === 'exited') {
          exitCode = msg.exitCode;
          break;
        }
      }

      expect(exitCode).toBe(0);
      expect(out).toContain('Smallest = 4');
    } finally {
      ws.close();
    }
  });
});
