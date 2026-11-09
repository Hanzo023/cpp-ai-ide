#!/usr/bin/env node
/**
 * C++ AI Studio — Local Reverse WebSocket Bridge Client
 * Connects your local machine's directory and compiler to the C++ AI Studio web IDE.
 * 
 * Works for ANY user on ANY machine (Windows, macOS, Linux).
 * Supports foreground interactive mode and silent background daemon mode.
 * 
 * Usage:
 *   Foreground : node local-cpp-bridge.mjs --server wss://... --token 123456
 *   Background : node local-cpp-bridge.mjs --server wss://... --token 123456 --background
 *   Stop       : node local-cpp-bridge.mjs --stop
 */

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);

// Parse command line arguments
const args = process.argv.slice(2);
let serverUrl = 'ws://localhost:3000/ws/bridge';
let pairingToken = '';
let targetDir = process.cwd();

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--server' && args[i + 1]) serverUrl = args[++i];
  else if (args[i] === '--token' && args[i + 1]) pairingToken = args[++i];
  else if (args[i] === '--dir' && args[i + 1]) targetDir = path.resolve(args[++i]);
}

const pidFile = path.resolve(targetDir, '.bridge.pid');

// 1. Handle --stop command
if (args.includes('--stop')) {
  if (fs.existsSync(pidFile)) {
    try {
      const pid = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      process.kill(pid);
      try { fs.unlinkSync(pidFile); } catch {}
      console.log(`\x1b[32m[✓] Background bridge daemon (PID: ${pid}) has been stopped.\x1b[0m`);
    } catch (err) {
      console.log(`\x1b[33m[*] Process already terminated. Removing .bridge.pid.\x1b[0m`);
      try { fs.unlinkSync(pidFile); } catch {}
    }
  } else {
    console.log(`\x1b[33m[*] No active background bridge process found (.bridge.pid not present).\x1b[0m`);
  }
  process.exit(0);
}

// 2. Handle --background / -d daemon launch
const runInBackground = args.includes('--background') || args.includes('-d');
const isDaemonChild = args.includes('--daemon-child');

if (runInBackground && !isDaemonChild) {
  if (!pairingToken) {
    console.error('\x1b[31m[Error] Missing pairing token!\x1b[0m');
    console.log('Usage: node local-cpp-bridge.mjs --server <WSS_URL> --token <TOKEN> [--dir <DIR>] --background');
    process.exit(1);
  }

  const childArgs = args.filter((a) => a !== '--background' && a !== '-d');
  childArgs.push('--daemon-child');

  // Spawn detached process that survives after shell closes
  const child = spawn(process.execPath, [__filename, ...childArgs], {
    detached: true,
    stdio: 'ignore',
    cwd: targetDir,
    windowsHide: true,
  });

  child.unref();

  try {
    fs.writeFileSync(pidFile, child.pid.toString(), 'utf8');
  } catch (err) {
    console.warn('Could not write .bridge.pid:', err.message);
  }

  console.log('\x1b[36m====================================================\x1b[0m');
  console.log('\x1b[1m⚡ C++ AI Studio — Reverse WebSocket Machine Bridge\x1b[0m');
  console.log(`📂 Mounted Directory : \x1b[33m${targetDir}\x1b[0m`);
  console.log(`🌐 Web IDE Gateway  : \x1b[35m${serverUrl}\x1b[0m`);
  console.log(`🔑 Pairing Token     : \x1b[32m${pairingToken}\x1b[0m`);
  console.log(`🚀 Background PID    : \x1b[35m${child.pid}\x1b[0m`);
  console.log('\x1b[36m====================================================\x1b[0m\n');
  console.log('\x1b[32m[✓] Daemon is now running silently in the background!\x1b[0m');
  console.log('\x1b[36m[*] You can safely CLOSE this terminal window anytime.\x1b[0m');
  console.log(`\x1b[90m[*] To stop it, run: node local-cpp-bridge.mjs --stop\x1b[0m\n`);
  process.exit(0);
}

if (!pairingToken) {
  console.error('\x1b[31m[Error] Missing pairing token!\x1b[0m');
  console.log('Usage: node local-cpp-bridge.mjs --server <WSS_URL> --token <TOKEN> [--dir <DIRECTORY>] [--background]');
  process.exit(1);
}

if (!fs.existsSync(targetDir)) {
  fs.mkdirSync(targetDir, { recursive: true });
}

if (!isDaemonChild) {
  console.log('\x1b[36m====================================================\x1b[0m');
  console.log('\x1b[1m⚡ C++ AI Studio — Reverse WebSocket Machine Bridge\x1b[0m');
  console.log(`📂 Mounted Directory : \x1b[33m${targetDir}\x1b[0m`);
  console.log(`🌐 Web IDE Gateway  : \x1b[35m${serverUrl}\x1b[0m`);
  console.log(`🔑 Pairing Token     : \x1b[32m${pairingToken}\x1b[0m`);
  console.log('\x1b[36m====================================================\x1b[0m\n');
}

function connect() {
  const wsEndpoint = `${serverUrl}?token=${encodeURIComponent(pairingToken)}&type=daemon&dirName=${encodeURIComponent(path.basename(targetDir))}`;
  if (!isDaemonChild) {
    console.log(`[*] Connecting reverse tunnel to ${serverUrl}...`);
  }

  const ws = new WebSocket(wsEndpoint);

  ws.on('open', () => {
    if (!isDaemonChild) {
      console.log('\x1b[32m[✓] Bridge established! Your local machine is paired with C++ AI Studio.\x1b[0m');
      console.log('[*] Listening for file edits, compile requests, and directory sync...\n');
    }
  });

  // Path Traversal Sanitizer for Bridge File System Operations
  const resolveSafePath = (target, userPath) => {
    if (!userPath || typeof userPath !== 'string') return null;
    const normalizedTarget = path.resolve(target);
    const resolved = path.resolve(normalizedTarget, userPath);
    if (!resolved.startsWith(normalizedTarget + path.sep) && resolved !== normalizedTarget) {
      return null;
    }
    return resolved;
  };

  ws.on('message', async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      const { id, action, payload } = msg;

      switch (action) {
        case 'fs:list': {
          const files = [];
          const readRec = (dir, prefix = '') => {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const ent of entries) {
              if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'dist') continue;
              const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
              if (ent.isDirectory()) {
                readRec(path.join(dir, ent.name), rel);
              } else if (/\.(cpp|h|hpp|cc|cxx|c|txt|json|md)$/i.test(ent.name)) {
                const fullPath = path.join(dir, ent.name);
                files.push({
                  id: rel,
                  name: ent.name,
                  relativePath: rel,
                  content: fs.readFileSync(fullPath, 'utf8'),
                });
              }
            }
          };
          readRec(targetDir);
          ws.send(JSON.stringify({ id, action: 'fs:list:res', success: true, files, targetDir }));
          break;
        }

        case 'fs:read': {
          const targetFile = resolveSafePath(targetDir, payload.path);
          if (!targetFile) {
            ws.send(JSON.stringify({ id, action: 'fs:read:res', success: false, error: 'Path traversal forbidden' }));
            break;
          }
          if (fs.existsSync(targetFile)) {
            const content = fs.readFileSync(targetFile, 'utf8');
            ws.send(JSON.stringify({ id, action: 'fs:read:res', success: true, content, path: payload.path }));
          } else {
            ws.send(JSON.stringify({ id, action: 'fs:read:res', success: false, error: 'File not found' }));
          }
          break;
        }

        case 'fs:write': {
          const targetFile = resolveSafePath(targetDir, payload.path);
          if (!targetFile) {
            ws.send(JSON.stringify({ id, action: 'fs:write:res', success: false, error: 'Path traversal forbidden' }));
            break;
          }
          fs.mkdirSync(path.dirname(targetFile), { recursive: true });
          fs.writeFileSync(targetFile, payload.content, 'utf8');
          ws.send(JSON.stringify({ id, action: 'fs:write:res', success: true, path: payload.path }));
          break;
        }

        case 'fs:create': {
          const targetFile = resolveSafePath(targetDir, payload.name);
          if (!targetFile) {
            ws.send(JSON.stringify({ id, action: 'fs:create:res', success: false, error: 'Path traversal forbidden' }));
            break;
          }
          if (!fs.existsSync(targetFile)) {
            fs.writeFileSync(targetFile, payload.content || '', 'utf8');
            ws.send(JSON.stringify({ id, action: 'fs:create:res', success: true, name: payload.name }));
          } else {
            ws.send(JSON.stringify({ id, action: 'fs:create:res', success: false, error: 'File already exists' }));
          }
          break;
        }

        case 'fs:delete': {
          const targetFile = resolveSafePath(targetDir, payload.name);
          if (!targetFile) {
            ws.send(JSON.stringify({ id, action: 'fs:delete:res', success: false, error: 'Path traversal forbidden' }));
            break;
          }
          if (fs.existsSync(targetFile)) {
            fs.unlinkSync(targetFile);
            ws.send(JSON.stringify({ id, action: 'fs:delete:res', success: true, name: payload.name }));
          } else {
            ws.send(JSON.stringify({ id, action: 'fs:delete:res', success: false, error: 'File not found' }));
          }
          break;
        }

        case 'exec:local_compile': {
          const sourcePath = resolveSafePath(targetDir, payload.file || 'main.cpp');
          if (!sourcePath) {
            ws.send(JSON.stringify({ id, action: 'exec:local_compile:res', success: false, error: 'Path traversal forbidden' }));
            break;
          }
          const isWindows = process.platform === 'win32';
          const outBinary = path.resolve(targetDir, isWindows ? 'local_out.exe' : 'local_out');

          const compiler = spawn('g++', [sourcePath, '-o', outBinary, '-O2', '-std=c++20'], { cwd: targetDir });
          let stderr = '';

          compiler.stderr.on('data', (d) => { stderr += d.toString(); });

          compiler.on('close', (code) => {
            if (code !== 0) {
              ws.send(JSON.stringify({
                id,
                action: 'exec:local_compile:res',
                success: false,
                exitCode: code,
                stderr,
              }));
              return;
            }

            // Run compiled binary
            const child = spawn(outBinary, [], { cwd: targetDir });
            let stdout = '';
            let runStderr = '';

            child.stdout.on('data', (d) => { stdout += d.toString(); });
            child.stderr.on('data', (d) => { runStderr += d.toString(); });

            child.on('close', (runCode) => {
              ws.send(JSON.stringify({
                id,
                action: 'exec:local_compile:res',
                success: true,
                exitCode: runCode,
                stdout,
                stderr: runStderr,
              }));
            });
          });
          break;
        }

        default:
          break;
      }
    } catch (err) {
      console.error('[Bridge Error]:', err.message);
    }
  });

  ws.on('close', () => {
    if (!isDaemonChild) {
      console.log('[!] Bridge connection closed. Reconnecting in 3 seconds...');
    }
    setTimeout(connect, 3000);
  });

  ws.on('error', (err) => {
    if (!isDaemonChild) {
      console.warn('[!] Bridge connection error:', err.message);
    }
  });
}

// Clean up PID on termination
if (isDaemonChild) {
  process.on('SIGTERM', () => {
    try { fs.unlinkSync(pidFile); } catch {}
    process.exit(0);
  });
  process.on('SIGINT', () => {
    try { fs.unlinkSync(pidFile); } catch {}
    process.exit(0);
  });
}

connect();
