#!/usr/bin/env node
/**
 * C++ AI Studio — Local Reverse WebSocket Bridge Client
 * Connects your local machine's directory and compiler to the C++ AI Studio web IDE.
 * 
 * Usage:
 *   node local-cpp-bridge.mjs --server wss://your-render-app.onrender.com/ws/bridge --token 123456 --dir ./my-cpp-project
 */

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { WebSocket } from 'ws';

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

if (!pairingToken) {
  console.error('\x1b[31m[Error] Missing pairing token!\x1b[0m');
  console.log('Usage: node local-cpp-bridge.mjs --server <WSS_URL> --token <TOKEN> [--dir <DIRECTORY>]');
  process.exit(1);
}

if (!fs.existsSync(targetDir)) {
  fs.mkdirSync(targetDir, { recursive: true });
}

console.log('\x1b[36m====================================================\x1b[0m');
console.log('\x1b[1m⚡ C++ AI Studio — Reverse WebSocket Machine Bridge\x1b[0m');
console.log(`📂 Mounted Directory : \x1b[33m${targetDir}\x1b[0m`);
console.log(`🌐 Web IDE Gateway  : \x1b[35m${serverUrl}\x1b[0m`);
console.log(`🔑 Pairing Token     : \x1b[32m${pairingToken}\x1b[0m`);
console.log('\x1b[36m====================================================\x1b[0m\n');

function connect() {
  const wsEndpoint = `${serverUrl}?token=${encodeURIComponent(pairingToken)}&type=daemon&dirName=${encodeURIComponent(path.basename(targetDir))}`;
  console.log(`[*] Connecting reverse tunnel to ${serverUrl}...`);

  const ws = new WebSocket(wsEndpoint);

  ws.on('open', () => {
    console.log('\x1b[32m[✓] Bridge established! Your local machine is now paired with C++ AI Studio.\x1b[0m');
    console.log('[*] Listening for file edits, compile requests, and directory sync...\n');
  });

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
          const targetFile = path.resolve(targetDir, payload.path);
          if (fs.existsSync(targetFile)) {
            const content = fs.readFileSync(targetFile, 'utf8');
            ws.send(JSON.stringify({ id, action: 'fs:read:res', success: true, content, path: payload.path }));
          } else {
            ws.send(JSON.stringify({ id, action: 'fs:read:res', success: false, error: 'File not found' }));
          }
          break;
        }

        case 'fs:write': {
          const targetFile = path.resolve(targetDir, payload.path);
          fs.mkdirSync(path.dirname(targetFile), { recursive: true });
          fs.writeFileSync(targetFile, payload.content, 'utf8');
          console.log(`\x1b[32m[Disk Write]\x1b[0m Saved local file: ${payload.path} (${payload.content.length} bytes)`);
          ws.send(JSON.stringify({ id, action: 'fs:write:res', success: true, path: payload.path }));
          break;
        }

        case 'fs:create': {
          const targetFile = path.resolve(targetDir, payload.name);
          fs.mkdirSync(path.dirname(targetFile), { recursive: true });
          fs.writeFileSync(targetFile, payload.content || '', 'utf8');
          ws.send(JSON.stringify({ id, action: 'fs:create:res', success: true, name: payload.name }));
          break;
        }

        case 'fs:delete': {
          const targetFile = path.resolve(targetDir, payload.name);
          if (fs.existsSync(targetFile)) {
            fs.unlinkSync(targetFile);
          }
          ws.send(JSON.stringify({ id, action: 'fs:delete:res', success: true, name: payload.name }));
          break;
        }

        case 'exec:local_compile': {
          console.log(`\x1b[33m[Local Native Compile]\x1b[0m Compiling ${payload.fileName || 'main.cpp'} with local g++...`);
          const sourcePath = path.resolve(targetDir, payload.fileName || 'main.cpp');
          const exeExt = process.platform === 'win32' ? '.exe' : '';
          const outBinary = path.resolve(targetDir, `a_out${exeExt}`);

          // Spawn g++ locally
          const compiler = spawn('g++', [sourcePath, '-o', outBinary, '-O2', '-std=c++20'], { cwd: targetDir });
          let compileErr = '';

          compiler.stderr.on('data', (d) => { compileErr += d.toString(); });

          compiler.on('close', (code) => {
            if (code !== 0) {
              ws.send(JSON.stringify({
                id,
                action: 'exec:local_compile:res',
                success: false,
                stderr: compileErr || 'Local g++ compilation failed.',
                exitCode: code,
              }));
              return;
            }

            // Run compiled binary
            const startTime = Date.now();
            const child = spawn(outBinary, [], { cwd: targetDir });
            let stdout = '';
            let stderr = '';

            if (payload.stdin) {
              child.stdin.write(payload.stdin);
              child.stdin.end();
            }

            child.stdout.on('data', (d) => { stdout += d.toString(); });
            child.stderr.on('data', (d) => { stderr += d.toString(); });

            child.on('close', (exitCode) => {
              try { fs.unlinkSync(outBinary); } catch {}
              ws.send(JSON.stringify({
                id,
                action: 'exec:local_compile:res',
                success: true,
                stdout,
                stderr,
                exitCode,
                executionTimeMs: Date.now() - startTime,
              }));
            });
          });
          break;
        }
      }
    } catch (err) {
      console.error('[Error handling message]:', err);
    }
  });

  ws.on('close', () => {
    console.log('\x1b[33m[!] Bridge disconnected. Reconnecting in 3s...\x1b[0m');
    setTimeout(connect, 3000);
  });

  ws.on('error', (err) => {
    console.warn('[Bridge Network Notice]:', err.message);
  });
}

connect();
