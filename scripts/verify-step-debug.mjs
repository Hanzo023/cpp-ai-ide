#!/usr/bin/env node
// =============================================================================
// End-to-End Step Debugger & Backend Health Verification Script
// =============================================================================
// Verifies that a running backend (local or hosted Render) serves:
//   1. GET /api/health (200 OK)
//   2. GET /api/capabilities?refresh=true (cpp available + supportsDebug: true)
//   3. GET /api/maintenance/status & GET /api/announcements/active (200 OK)
//   4. Live WebSocket /ws/debug GDB/MI session: compiles a tiny C++ program,
//      receives `started` + first `snapshot`, steps over once, verifies a
//      second snapshot arrives, and cleanly stops the session.
//
// Usage:
//   node scripts/verify-step-debug.mjs
//   node scripts/verify-step-debug.mjs https://cpp-ai-ide-docker.onrender.com

import { WebSocket } from 'ws';

const rawBase = (process.argv[2] || process.env.VERIFY_TARGET_URL || 'http://127.0.0.1:3001').trim();
const baseUrl = rawBase.replace(/\/+$/, '');
const parsedBase = new URL(baseUrl);
const wsProtocol = parsedBase.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${wsProtocol}//${parsedBase.host}/ws/debug`;
const origin = parsedBase.origin;

const SAMPLE_CPP = `#include <iostream>
int main() {
  int x = 42;
  int y = x + 1;
  std::cout << y << std::endl;
  return 0;
}
`;

function fail(step, detail) {
  console.error(`[FAIL] ${step}: ${detail}`);
  process.exit(1);
}

async function checkJsonEndpoint(label, pathname, validate) {
  const url = `${baseUrl}${pathname}`;
  const res = await fetch(url, {
    headers: { Origin: origin, Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    fail(label, `HTTP ${res.status} from ${url}`);
  }
  const data = await res.json();
  if (validate) {
    const err = validate(data);
    if (err) fail(label, err);
  }
  console.log(`[PASS] ${label} (${res.status})`);
  return data;
}

async function verifyDebugWebSocket() {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, {
      headers: { Origin: origin },
      handshakeTimeout: 15_000,
    });

    let gotStarted = false;
    let snapshotCount = 0;
    let sentStep = false;
    let done = false;

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      ws.terminate();
      reject(
        new Error(
          `Timed out waiting for GDB/MI step snapshots (started=${gotStarted}, snapshots=${snapshotCount})`
        )
      );
    }, 30_000);

    const finishOk = (msg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws.send(JSON.stringify({ type: 'stop' }));
      } catch {
        // ignore close race
      }
      ws.close();
      console.log(`[PASS] /ws/debug GDB/MI step-debug: ${msg}`);
      resolve();
    };

    const finishErr = (errMsg) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ws.terminate();
      reject(new Error(errMsg));
    };

    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          type: 'start',
          files: [{ name: 'main.cpp', path: 'main.cpp', content: SAMPLE_CPP }],
          entryFile: 'main.cpp',
          standard: 'c++23',
          buildMode: 'single',
        })
      );
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (msg.type === 'error') {
        finishErr(`Server returned debug error: ${msg.message}`);
        return;
      }
      if (msg.type === 'started') {
        gotStarted = true;
        return;
      }
      if (msg.type === 'snapshot') {
        snapshotCount += 1;
        if (!sentStep) {
          sentStep = true;
          ws.send(JSON.stringify({ type: 'step_over' }));
          return;
        }
        const line = msg.snapshot?.line ?? '?';
        finishOk(`started=${gotStarted}, snapshots=${snapshotCount}, line=${line}`);
        return;
      }
      if (msg.type === 'exited' && snapshotCount > 0) {
        finishOk(`program exited cleanly after ${snapshotCount} snapshot(s)`);
      }
    });

    ws.on('unexpected-response', (_req, res) => {
      finishErr(`WebSocket upgrade rejected with HTTP ${res.statusCode}`);
    });

    ws.on('error', (err) => {
      finishErr(`WebSocket error: ${err.message}`);
    });

    ws.on('close', (code) => {
      if (!done) {
        finishErr(`WebSocket closed early (code=${code}, started=${gotStarted}, snapshots=${snapshotCount})`);
      }
    });
  });
}

async function main() {
  console.log(`Verifying Step Debugger & backend at ${baseUrl}`);
  await checkJsonEndpoint('/api/health', '/api/health', (d) =>
    d?.ok === true ? null : 'Expected ok: true'
  );
  await checkJsonEndpoint('/api/capabilities?refresh=true', '/api/capabilities?refresh=true', (d) => {
    if (!d || d.hostingMode === 'browser-only') {
      return `Unexpected hostingMode: ${d?.hostingMode}`;
    }
    const cpp = Array.isArray(d.languages) ? d.languages.find((l) => l.id === 'cpp') : null;
    if (!cpp?.available) return `g++ unavailable: ${cpp?.note ?? 'missing'}`;
    if (cpp.supportsDebug !== true) return `GDB step debug disabled: ${cpp?.note ?? 'supportsDebug=false'}`;
    return null;
  });
  await checkJsonEndpoint('/api/maintenance/status', '/api/maintenance/status', (d) =>
    d?.maintenance ? null : 'Missing maintenance payload'
  );
  await checkJsonEndpoint('/api/announcements/active', '/api/announcements/active', (d) =>
    Array.isArray(d?.announcements) ? null : 'Missing announcements array'
  );
  await verifyDebugWebSocket();
  console.log('ALL CHECKS PASSED.');
}

main().catch((err) => {
  fail('verify-step-debug', err instanceof Error ? err.message : String(err));
});
