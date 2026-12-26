import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AIStreamEvent, ExecutionResult, RunRequest, WatchdogResponse } from '../../shared/types';
import { parseSseResponse } from '../../shared/sseParser';
import {
  assertSafeEndpoint,
  isSafeEndpoint,
  redactSecrets,
} from '../../server/config';
import { cppEngine } from '../../server/cpp/index';
import { createHttpServer } from '../../server/index';

let tempWorkspaceDir = '';
let localServer: ReturnType<typeof createHttpServer>;
let localBaseUrl = '';
let localWsBaseUrl = '';

let cloudServer: ReturnType<typeof createHttpServer>;
let cloudBaseUrl = '';

beforeAll(async () => {
  tempWorkspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cpp-studio-qa-ws-'));
  await fs.writeFile(path.join(tempWorkspaceDir, 'seed.cpp'), 'int main() { return 0; }\n', 'utf8');

  localServer = createHttpServer({
    port: 0,
    host: '127.0.0.1',
    workspaceRoot: tempWorkspaceDir,
    publicCloudMode: false,
  });
  await new Promise<void>((resolve) => {
    localServer.server.listen(0, '127.0.0.1', () => resolve());
  });
  const localAddr = localServer.server.address();
  if (!localAddr || typeof localAddr === 'string') {
    throw new Error('Failed to bind local QA server');
  }
  localBaseUrl = `http://127.0.0.1:${localAddr.port}`;
  localWsBaseUrl = `ws://127.0.0.1:${localAddr.port}`;

  cloudServer = createHttpServer({
    port: 0,
    host: '127.0.0.1',
    workspaceRoot: tempWorkspaceDir,
    publicCloudMode: true,
    hostingMode: 'docker',
  });
  await new Promise<void>((resolve) => {
    cloudServer.server.listen(0, '127.0.0.1', () => resolve());
  });
  const cloudAddr = cloudServer.server.address();
  if (!cloudAddr || typeof cloudAddr === 'string') {
    throw new Error('Failed to bind cloud QA server');
  }
  cloudBaseUrl = `http://127.0.0.1:${cloudAddr.port}`;
});

afterAll(async () => {
  await Promise.all([localServer.close(), cloudServer.close()]);
  await fs.rm(tempWorkspaceDir, { recursive: true, force: true }).catch(() => {});
});

describe('Security, OS Sandbox Hardening, Workspace Containment & SSRF Integration', () => {
  it('kills an infinite loop cleanly in OS sandbox (timedOut: true)', async () => {
    const res = await fetch(`${localBaseUrl}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'cpp',
        files: [
          {
            name: 'inf.cpp',
            content: 'int main() { volatile long long i = 0; while (true) { ++i; } return 0; }\n',
          },
        ],
        entryFile: 'inf.cpp',
        standard: 'c++23',
      } satisfies RunRequest),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as ExecutionResult;
    expect(data.success).toBe(false);
    expect(data.timedOut).toBe(true);
    expect(data.exitCode).not.toBe(0);
  }, 25_000);

  it('kills >256 MB OOM allocation via Win32 Job Object', async () => {
    const oomCode = [
      '#include <cstring>',
      '#include <iostream>',
      '#include <vector>',
      'int main() {',
      '    std::vector<char*> blocks;',
      '    for (int i = 0; i < 32; ++i) {',
      '        char* p = new char[16 * 1024 * 1024];',
      '        std::memset(p, 1, 16 * 1024 * 1024);',
      '        blocks.push_back(p);',
      '    }',
      '    std::cout << "UNEXPECTED_OOM_BYPASS\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const compileOut = await cppEngine.compileCpp({
      files: [{ name: 'oom.cpp', content: oomCode }],
      entryFile: 'oom.cpp',
      standard: 'c++23',
    });
    expect(compileOut.success).toBe(true);
    expect(compileOut.binaryPath).toBeTruthy();

    try {
      const sbRes = await cppEngine.runInSandbox({
        executablePath: compileOut.binaryPath!,
        cwd: compileOut.workDir,
        timeoutMs: 10_000,
        memoryLimitMb: 256,
      });

      expect(sbRes.stdout).not.toContain('UNEXPECTED_OOM_BYPASS');
      expect(sbRes.exitCode).not.toBe(0);
      expect(sbRes.killedBySandbox).toBe(true);
    } finally {
      await compileOut.cleanup();
    }

    // Also verify via HTTP POST /api/run
    const httpRes = await fetch(`${localBaseUrl}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'cpp',
        files: [{ name: 'oom.cpp', content: oomCode }],
        entryFile: 'oom.cpp',
        standard: 'c++23',
      } satisfies RunRequest),
    });
    expect(httpRes.status).toBe(200);
    const data = (await httpRes.json()) as ExecutionResult;
    expect(data.success).toBe(false);
    expect(data.exitCode).not.toBe(0);
    expect(data.stdout).not.toContain('UNEXPECTED_OOM_BYPASS');
  });

  it.skipIf(process.platform !== 'win32')(
    'blocks fork-bomb child process spawning via Win32 Job Object ActiveProcessLimit = 4',
    async () => {
    const forkCode = [
      '#include <windows.h>',
      '#include <iostream>',
      '#include <string>',
      '#include <vector>',
      'int main(int argc, char** argv) {',
      '    if (argc > 1 && std::string(argv[1]) == "--child") {',
      '        Sleep(1500);',
      '        return 0;',
      '    }',
      '    int spawned = 0;',
      '    int blocked = 0;',
      '    std::vector<HANDLE> procs;',
      '    for (int i = 0; i < 10; ++i) {',
      '        STARTUPINFOA si{}; si.cb = sizeof(si);',
      '        PROCESS_INFORMATION pi{};',
      '        std::string cmd = std::string("\\"") + argv[0] + "\\" --child";',
      '        if (CreateProcessA(nullptr, cmd.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {',
      '            ++spawned;',
      '            procs.push_back(pi.hProcess);',
      '            CloseHandle(pi.hThread);',
      '        } else {',
      '            ++blocked;',
      '        }',
      '    }',
      '    std::cout << "SPAWNED=" << spawned << " BLOCKED=" << blocked << "\\n";',
      '    for (HANDLE h : procs) CloseHandle(h);',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const res = await fetch(`${localBaseUrl}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'cpp',
        files: [{ name: 'fork_test.cpp', content: forkCode }],
        entryFile: 'fork_test.cpp',
        standard: 'c++23',
      } satisfies RunRequest),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as ExecutionResult;
    expect(data.success, `Fork test stderr: ${data.stderr}`).toBe(true);
    const match = /SPAWNED=(\d+)\s+BLOCKED=(\d+)/.exec(data.stdout);
    expect(match, `Unexpected fork test output: ${data.stdout}`).not.toBeNull();
    const spawned = Number(match![1]);
    const blocked = Number(match![2]);
    // ActiveProcessLimit = 4 includes the parent, so at most 3 sleeping children can coexist
    expect(spawned).toBeLessThanOrEqual(3);
    expect(blocked).toBeGreaterThanOrEqual(7);
  });

  it('rejects workspace path traversal (../, %2e%2e, absolute paths) with 403', async () => {
    const traversalGets = [
      '/api/workspace/file?path=../package.json',
      '/api/workspace/file?path=..\\package.json',
      '/api/workspace/files/..%2Fpackage.json',
      '/api/workspace/file?path=C:/Windows/System32/drivers/etc/hosts',
      '/api/workspace/file?path=/etc/passwd',
    ];

    for (const urlPath of traversalGets) {
      const res = await fetch(`${localBaseUrl}${urlPath}`);
      expect(res.status, `Expected 403 for ${urlPath}`).toBe(403);
    }

    const traversalPost = await fetch(`${localBaseUrl}/api/workspace/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '../escape.txt', content: 'pwn' }),
    });
    expect(traversalPost.status).toBe(403);

    const traversalDelete = await fetch(`${localBaseUrl}/api/workspace/files/..%2Fpackage.json`, {
      method: 'DELETE',
    });
    expect(traversalDelete.status).toBe(403);

    // Runner payload file name traversal must also be rejected cleanly
    const runnerTraversal = await fetch(`${localBaseUrl}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'cpp',
        files: [{ name: '../escaped.cpp', content: 'int main() { return 0; }' }],
        entryFile: '../escaped.cpp',
      } satisfies RunRequest),
    });
    expect(runnerTraversal.status).toBeGreaterThanOrEqual(400);
  });

  it('supports isolated local workspace CRUD and blocks workspace writes/renames/deletes (403) in publicCloudMode', async () => {
    // Local mode CRUD works cleanly inside isolated tempWorkspaceDir
    const writeRes = await fetch(`${localBaseUrl}/api/workspace/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'temp_crud.cpp', content: '// v1' }),
    });
    expect(writeRes.status).toBe(201);

    const renameRes = await fetch(`${localBaseUrl}/api/workspace/files/rename`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: 'temp_crud.cpp', newPath: 'temp_crud_2.cpp' }),
    });
    expect(renameRes.status).toBe(200);

    const delRes = await fetch(`${localBaseUrl}/api/workspace/files/temp_crud_2.cpp`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);

    // Public Cloud Mode: reads succeed with readOnly: true, writes/renames/deletes return 403
    const listRes = await fetch(`${cloudBaseUrl}/api/workspace/files`);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { files: Array<{ name: string; isReadOnly?: boolean }>; readOnly: boolean };
    expect(listData.readOnly).toBe(true);
    expect(listData.files.some((f) => f.name === 'seed.cpp' && f.isReadOnly === true)).toBe(true);

    const postWrite = await fetch(`${cloudBaseUrl}/api/workspace/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'blocked.cpp', content: 'int main(){}' }),
    });
    expect(postWrite.status).toBe(403);

    const putWrite = await fetch(`${cloudBaseUrl}/api/workspace/files/seed.cpp`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'overwrite' }),
    });
    expect(putWrite.status).toBe(403);

    const patchRename = await fetch(`${cloudBaseUrl}/api/workspace/files/rename`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath: 'seed.cpp', newPath: 'seed2.cpp' }),
    });
    expect(patchRename.status).toBe(403);

    const delBlocked = await fetch(`${cloudBaseUrl}/api/workspace/files/seed.cpp`, {
      method: 'DELETE',
    });
    expect(delBlocked.status).toBe(403);
  });

  it('rejects disallowed WebSocket origins on /ws/exec and /ws/debug and disallowed CORS origins', async () => {
    for (const pathname of ['/ws/exec', '/ws/debug']) {
      const rejected = await new Promise<boolean>((resolve) => {
        const ws = new WebSocket(`${localWsBaseUrl}${pathname}`, {
          headers: { Origin: 'https://evil-attacker.example.com' },
        });
        ws.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode === 403);
          ws.close();
        });
        ws.on('error', () => resolve(true));
        ws.on('open', () => {
          ws.close();
          resolve(false);
        });
      });
      expect(rejected, `Bad origin must be rejected on ${pathname}`).toBe(true);
    }

    const corsRes = await fetch(`${localBaseUrl}/api/capabilities`, {
      headers: { Origin: 'https://evil-attacker.example.com' },
    });
    expect(corsRes.status).toBe(403);
  });

  it('blocks SSRF private, metadata, loopback, and obfuscated IPs in config and /api/ai/stream', async () => {
    const unsafeUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://10.0.0.1/v1',
      'http://172.16.0.5/v1',
      'http://192.168.1.10/v1',
      'http://127.0.0.1:11434/v1',
      'http://[::1]:11434/v1',
      'http://[::ffff:127.0.0.1]/v1',
      'http://2130706433/v1', // decimal 127.0.0.1
      'http://0177.0.0.1/v1', // octal 127.0.0.1
      'http://0x7f000001/v1', // hex 127.0.0.1
      'http://localhost:8080/v1',
    ];

    for (const url of unsafeUrls) {
      expect(isSafeEndpoint(url, { allowLoopback: false }), `Expected unsafe: ${url}`).toBe(false);
      await expect(assertSafeEndpoint(url, { allowLoopback: false })).rejects.toThrow();
    }

    expect(isSafeEndpoint('https://api.openai.com/v1/chat/completions', { allowLoopback: false })).toBe(true);

    // End-to-end SSRF guard via POST /api/ai/stream
    const ssrfRes = await fetch(`${localBaseUrl}/api/ai/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-provider-api-key': 'sk-proj-fakekey1234567890abcdef',
      },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o-mini',
        customEndpoint: 'http://169.254.169.254/latest/meta-data/',
        messages: [{ role: 'user', content: 'hi' }],
        context: {
          fileName: 'main.cpp',
          baseHash: '0'.repeat(64),
          totalLines: 1,
          cursorLine: 1,
          activeLanguage: 'cpp',
          diagnostics: [],
          foreignDiagnostics: [],
          numberedCodeWindow: '1 | int main() {}',
        },
      }),
    });

    expect(ssrfRes.status).toBe(200);
    const events: AIStreamEvent[] = [];
    for await (const ev of parseSseResponse(ssrfRes)) {
      events.push(ev);
    }
    expect(events.some((e) => e.type === 'error' && /blocked|unsafe|private/i.test(e.message))).toBe(true);
  });

  it('redacts API keys/tokens in redactSecrets and AI error responses, and aborts upstream stream on client disconnect', async () => {
    const sample =
      'Failed calling https://generativelanguage.googleapis.com/v1?key=AIzaSySecretToken123456789012345 ' +
      'with Authorization: Bearer my-secret-jwt-token-999 and sk-ant-api03-abcdef1234567890 ' +
      'and sk-proj-openai1234567890abcdef and x-goog-api-key: AIzaSyHeaderSecret123456789012345';
    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain('AIzaSySecretToken123456789012345');
    expect(redacted).not.toContain('my-secret-jwt-token-999');
    expect(redacted).not.toContain('sk-ant-api03-abcdef1234567890');
    expect(redacted).not.toContain('sk-proj-openai1234567890abcdef');
    expect(redacted).not.toContain('AIzaSyHeaderSecret123456789012345');

    // Mock local OpenAI-compatible server to test BOTH secret redaction in upstream HTTP error AND client abort propagation
    let upstreamAborted = false;
    let mode: 'error_secret' | 'hang_stream' = 'error_secret';
    const mockUpstream = http.createServer((req, res) => {
      if (mode === 'error_secret') {
        res.statusCode = 401;
        res.end('Unauthorized for key sk-proj-leaktest1234567890abcdef and Bearer leaked-bearer-token-abc');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"hel"}}]}\n\n');
      req.on('close', () => {
        upstreamAborted = true;
      });
    });

    await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', () => resolve()));
    const mockAddr = mockUpstream.address();
    if (!mockAddr || typeof mockAddr === 'string') throw new Error('Mock bind failed');
    const mockEndpoint = `http://127.0.0.1:${mockAddr.port}/v1/chat/completions`;

    try {
      // 1. Secret redaction in SSE error event
      const errRes = await fetch(`${localBaseUrl}/api/ai/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'ollama',
          model: 'llama3.2',
          customEndpoint: mockEndpoint,
          messages: [{ role: 'user', content: 'test' }],
          context: {
            fileName: 'main.cpp',
            baseHash: '0'.repeat(64),
            totalLines: 1,
            cursorLine: 1,
            activeLanguage: 'cpp',
            diagnostics: [],
            foreignDiagnostics: [],
            numberedCodeWindow: '1 | int main() {}',
          },
        }),
      });
      const errEvents: AIStreamEvent[] = [];
      for await (const ev of parseSseResponse(errRes)) errEvents.push(ev);
      const errMsg = errEvents.find((e) => e.type === 'error');
      expect(errMsg?.type).toBe('error');
      if (errMsg?.type === 'error') {
        expect(errMsg.message).not.toContain('sk-proj-leaktest1234567890abcdef');
        expect(errMsg.message).not.toContain('leaked-bearer-token-abc');
      }

      // 2. Client abort propagates to upstream AbortController
      mode = 'hang_stream';
      const ac = new AbortController();
      const streamRes = await fetch(`${localBaseUrl}/api/ai/stream`, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'ollama',
          model: 'llama3.2',
          customEndpoint: mockEndpoint,
          messages: [{ role: 'user', content: 'stream' }],
          context: {
            fileName: 'main.cpp',
            baseHash: '0'.repeat(64),
            totalLines: 1,
            cursorLine: 1,
            activeLanguage: 'cpp',
            diagnostics: [],
            foreignDiagnostics: [],
            numberedCodeWindow: '1 | int main() {}',
          },
        }),
      });

      const reader = streamRes.body!.getReader();
      await reader.read();
      ac.abort();
      await reader.cancel().catch(() => {});

      await new Promise((r) => setTimeout(r, 250));
      expect(upstreamAborted).toBe(true);

      // 3. Watchdog skips unfinished cursor line
      const wdRes = await fetch(`${localBaseUrl}/api/ai/watchdog`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: 'main.cpp',
          code: 'int main() {\n    int x =\n}',
          language: 'cpp',
          cursorLine: 2,
          diagnostics: [],
          provider: 'ollama',
        }),
      });
      expect(wdRes.status).toBe(200);
      const wdData = (await wdRes.json()) as WatchdogResponse;
      expect(wdData.status).toBe('skipped');
    } finally {
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    }
  });
});
