#!/usr/bin/env node
/**
 * C++ AI Studio — Dual-Mode Local Machine Daemon & Reverse Bridge
 * 
 * Mode 1 (Localhost Direct — Tier 1):
 *   Spins up an HTTP & WebSocket server bound to 127.0.0.1:<LOCAL_PORT> (default 3005).
 *   Includes Private Network Access (PNA) and CORS headers so HTTPS static frontends
 *   (Render, GitHub Pages, Cloudflare Pages, or local files) can communicate directly.
 * 
 * Mode 2 (Reverse Tunnel to Render):
 *   If a pairing token and server URL are provided, maintains an outbound reverse
 *   WebSocket connection to Render for remote sync. If Render is down or sleeping,
 *   the local daemon remains fully operational.
 * 
 * Usage:
 *   Local Daemon Only  : node local-cpp-bridge.mjs --port 3005
 *   Dual-Mode          : node local-cpp-bridge.mjs --server wss://... --token 123456 --port 3005
 *   Background Daemon  : node local-cpp-bridge.mjs --port 3005 --background
 *   Stop Daemon        : node local-cpp-bridge.mjs --stop
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Parse command line arguments
const args = process.argv.slice(2);
const noCloud = args.includes('--no-cloud') || args.includes('--local-only');
let serverUrl = 'wss://cpp-ai-ide.onrender.com/ws/bridge';
let pairingToken = '';
let targetDir = process.cwd();
let localPort = 3005;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--server' && args[i + 1]) serverUrl = args[++i];
  else if (args[i] === '--token' && args[i + 1]) pairingToken = args[++i];
  else if (args[i] === '--dir' && args[i + 1]) targetDir = path.resolve(args[++i]);
  else if (args[i] === '--port' && args[i + 1]) localPort = parseInt(args[++i], 10) || 3005;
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
  const childArgs = args.filter((a) => a !== '--background' && a !== '-d');
  childArgs.push('--daemon-child');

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
  console.log('\x1b[1m⚡ C++ AI Studio — Dual-Mode Local Daemon (Tier 1)\x1b[0m');
  console.log(`📂 Mounted Directory : \x1b[33m${targetDir}\x1b[0m`);
  console.log(`🌐 Local HTTP / WS   : \x1b[32mhttp://127.0.0.1:${localPort}\x1b[0m`);
  if (pairingToken) {
    console.log(`☁️ Cloud Gateway    : \x1b[35m${serverUrl}\x1b[0m`);
    console.log(`🔑 Pairing Token     : \x1b[32m${pairingToken}\x1b[0m`);
  } else {
    console.log(`☁️ Cloud Gateway    : \x1b[90m(None - Standalone Localhost Mode)\x1b[0m`);
  }
  console.log(`🚀 Background PID    : \x1b[35m${child.pid}\x1b[0m`);
  console.log('\x1b[36m====================================================\x1b[0m\n');
  console.log('\x1b[32m[✓] Daemon is now running silently in the background!\x1b[0m');
  console.log('\x1b[36m[*] Direct browser connection to 127.0.0.1 is active.\x1b[0m');
  console.log(`\x1b[90m[*] To stop it, run: node local-cpp-bridge.mjs --stop\x1b[0m\n`);
  process.exit(0);
}

if (!fs.existsSync(targetDir)) {
  fs.mkdirSync(targetDir, { recursive: true });
}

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

// Binary Cache & Helpers for Sub-Second Native Compilation
const bridgeBinaryCache = [];
const MAX_BRIDGE_CACHE = 20;

function bridgeContainsMain(code) {
  if (!code || typeof code !== 'string') return false;
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  return /\b(?:int|auto|void)?\s*main\s*\(/m.test(stripped);
}

function bridgeSanitizeStderr(rawStderr, buildDir) {
  if (!rawStderr || typeof rawStderr !== 'string') return '';
  let cleaned = rawStderr.replace(/^Command failed:.*?(?:\r?\n)/gm, '');
  if (buildDir) {
    const escaped = buildDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`${escaped}[/\\\\]?`, 'g'), '');
  }
  cleaned = cleaned.replace(/(?:[a-zA-Z]:)?[\/\\](?:[^\s:\/\\]+[\/\\])*\.cpp_build_temp[\/\\]/g, '');
  cleaned = cleaned.replace(/(?:[a-zA-Z]:)?[\/\\](?:[^\s:\/\\]+[\/\\])*cpp_ide_[^\s:\/\\]+[\/\\]/g, '');
  return cleaned.trim();
}

// Multi-file C++ Compilation Helper
async function compileAndExecute(options) {
  const {
    code = '',
    files = [],
    language = 'cpp',
    fileName = 'main.cpp',
    activeFileName = options.fileName || 'main.cpp',
    buildMode = 'single',
    cppStandard = options.cppStandard || 'gnu++20',
    compilerArgs = ['-O0', '-pipe', `-std=${options.cppStandard || 'gnu++20'}`],
    stdin = '',
  } = options;

  const buildDir = path.resolve(targetDir, '.cpp_build_temp');
  if (!fs.existsSync(buildDir)) {
    fs.mkdirSync(buildDir, { recursive: true });
  }

  const cacheDir = path.resolve(buildDir, 'cache');
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  const cleanActiveName = path.basename(activeFileName || fileName || 'main.cpp');

  // 1. Write payload files to disk
  const fileContentMap = new Map();
  if (files && Array.isArray(files) && files.length > 0) {
    for (const f of files) {
      if (!f || !f.name) continue;
      const safeFilePath = resolveSafePath(buildDir, f.name);
      if (safeFilePath) {
        fs.mkdirSync(path.dirname(safeFilePath), { recursive: true });
        const contentToWrite = f.name === cleanActiveName ? (code || f.content) : f.content;
        fs.writeFileSync(safeFilePath, contentToWrite || '', 'utf8');
        fileContentMap.set(f.name, contentToWrite || '');
      }
    }
  }

  // Ensure active file exists
  const activeSafePath = resolveSafePath(buildDir, cleanActiveName);
  if (activeSafePath) {
    fs.writeFileSync(activeSafePath, code || '', 'utf8');
    fileContentMap.set(cleanActiveName, code || '');
  }

  // 2. Smart Single-File vs. Multi-File Selection
  const cppFiles = [];
  const filesWithMain = [];
  for (const [name, content] of fileContentMap.entries()) {
    if (/\.(cpp|cc|cxx|c)$/i.test(name)) {
      cppFiles.push(name);
      if (bridgeContainsMain(content)) {
        filesWithMain.push(name);
      }
    }
  }

  const shouldCompileSingle = buildMode === 'single' || filesWithMain.length > 1;
  const writtenSourceFiles = [];

  if (shouldCompileSingle) {
    // Only compile active file + companion headers without main()
    const activePath = path.resolve(buildDir, cleanActiveName);
    writtenSourceFiles.push(activePath);

    const localHeaders = new Set();
    const includeRegex = /^[ \t]*#[ \t]*include[ \t]*["']([^"']+)["']/gm;
    let match;
    while ((match = includeRegex.exec(code)) !== null) {
      localHeaders.add(path.parse(match[1].trim()).name.toLowerCase());
    }

    for (const name of cppFiles) {
      if (name === cleanActiveName) continue;
      const content = fileContentMap.get(name) || '';
      if (bridgeContainsMain(content)) continue; // Exclude any other main()

      const baseName = path.parse(name).name.toLowerCase();
      if (localHeaders.has(baseName)) {
        writtenSourceFiles.push(path.resolve(buildDir, name));
      }
    }
  } else {
    // Multi-File Project Mode
    for (const name of cppFiles) {
      writtenSourceFiles.push(path.resolve(buildDir, name));
    }
  }

  if (writtenSourceFiles.length === 0) {
    const mainPath = path.resolve(buildDir, cleanActiveName);
    fs.writeFileSync(mainPath, code || '', 'utf8');
    writtenSourceFiles.push(mainPath);
  }

  const isWindows = process.platform === 'win32';
  const outBinary = path.resolve(buildDir, isWindows ? 'local_out.exe' : 'local_out');
  const compilerBin = (language === 'c') ? 'gcc' : 'g++';
  const finalArgs = [...compilerArgs, `-I${buildDir}`, ...writtenSourceFiles, '-o', outBinary];

  // 3. Binary Caching by SHA-256 Source Hash
  const hash = crypto.createHash('sha256');
  hash.update(`ACTIVE:${cleanActiveName}\n${code}\n`);
  hash.update(`ARGS:${finalArgs.join(' ')}\n`);
  const cacheKey = hash.digest('hex');
  const cachedExe = path.resolve(cacheDir, `bin_${cacheKey}${isWindows ? '.exe' : ''}`);

  const startTime = Date.now();

  // Cache Hit Check (0ms compile time)
  if (fs.existsSync(cachedExe)) {
    return new Promise((resolve) => {
      let execStdout = '';
      let execStderr = '';
      let child;
      try {
        child = spawn(cachedExe, [], { cwd: buildDir });
      } catch (err) {
        resolve({
          success: false,
          exitCode: 1,
          stdout: '',
          stderr: `Failed to spawn cached executable: ${err.message}`,
          executionTimeMs: Date.now() - startTime,
        });
        return;
      }

      const execTimeout = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        resolve({
          success: false,
          exitCode: 124,
          stdout: execStdout,
          stderr: (execStderr ? execStderr + '\n' : '') + 'Execution timed out (10s limit exceeded)',
          executionTimeMs: Date.now() - startTime,
        });
      }, 10000);

      if (stdin) {
        try {
          child.stdin.write(stdin);
          child.stdin.end();
        } catch {}
      }

      child.stdout.on('data', (d) => { execStdout += d.toString(); });
      child.stderr.on('data', (d) => { execStderr += d.toString(); });

      child.on('close', (code) => {
        clearTimeout(execTimeout);
        resolve({
          success: code === 0,
          exitCode: code ?? 0,
          stdout: execStdout,
          stderr: execStderr,
          diagnostics: [],
          executionTimeMs: Date.now() - startTime,
        });
      });
    });
  }

  return new Promise((resolve) => {
    let compileStderr = '';
    let compilerProc;

    try {
      compilerProc = spawn(compilerBin, finalArgs, { cwd: buildDir });
    } catch (err) {
      resolve({
        success: false,
        exitCode: 127,
        stdout: '',
        stderr: `Local compiler invocation failed: ${err.message}. Ensure ${compilerBin} is installed and in your system PATH.`,
        diagnostics: [{
          line: 1,
          column: 1,
          message: `Compiler binary '${compilerBin}' not found in system PATH.`,
          severity: 'error'
        }],
        executionTimeMs: 0
      });
      return;
    }

    compilerProc.on('error', (err) => {
      resolve({
        success: false,
        exitCode: 127,
        stdout: '',
        stderr: `Local compiler error: ${err.message}. Make sure MinGW-w64 or GCC/Clang is installed.`,
        diagnostics: [{
          line: 1,
          column: 1,
          message: err.message,
          severity: 'error'
        }],
        executionTimeMs: 0
      });
    });

    compilerProc.stderr.on('data', (d) => { compileStderr += d.toString(); });

    compilerProc.on('close', (code) => {
      if (code !== 0) {
        // Sanitize compileStderr to strip buildDir and Command failed prefixes
        const cleanedStderr = bridgeSanitizeStderr(compileStderr, buildDir);
        // Parse compiler error lines into diagnostics
        const diagnostics = [];
        const lines = cleanedStderr.split('\n');
        for (const line of lines) {
          const match = line.match(/:(\d+):(\d+):\s+(error|warning):\s+(.*)$/i);
          if (match) {
            diagnostics.push({
              line: parseInt(match[1], 10),
              column: parseInt(match[2], 10),
              severity: match[3].toLowerCase() === 'error' ? 'error' : 'warning',
              message: match[4]
            });
          }
        }

        resolve({
          success: false,
          exitCode: code,
          stdout: '',
          stderr: cleanedStderr,
          diagnostics,
          executionTimeMs: Date.now() - startTime
        });
        return;
      }

      // Cache binary for 0ms re-execution
      try {
        fs.copyFileSync(outBinary, cachedExe);
        bridgeBinaryCache.push({ key: cacheKey, exePath: cachedExe, lastUsed: Date.now() });
        if (bridgeBinaryCache.length > MAX_BRIDGE_CACHE) {
          bridgeBinaryCache.sort((a, b) => a.lastUsed - b.lastUsed);
          while (bridgeBinaryCache.length > MAX_BRIDGE_CACHE) {
            const oldest = bridgeBinaryCache.shift();
            if (oldest && fs.existsSync(oldest.exePath)) {
              try { fs.unlinkSync(oldest.exePath); } catch {}
            }
          }
        }
      } catch {}

      // Execute compiled binary with 10s watchdog timeout
      let execStdout = '';
      let execStderr = '';
      let child;

      try {
        child = spawn(outBinary, [], { cwd: buildDir });
      } catch (err) {
        resolve({
          success: false,
          exitCode: 1,
          stdout: '',
          stderr: `Failed to spawn executable: ${err.message}`,
          executionTimeMs: Date.now() - startTime
        });
        return;
      }

      const execTimeout = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        execStderr += '\n[Process terminated: Execution timeout (10s)]';
      }, 10000);

      if (stdin && child.stdin) {
        try {
          child.stdin.write(stdin);
          child.stdin.end();
        } catch {}
      }

      child.stdout.on('data', (d) => { execStdout += d.toString(); });
      child.stderr.on('data', (d) => { execStderr += d.toString(); });

      child.on('close', (runCode) => {
        clearTimeout(execTimeout);
        resolve({
          success: runCode === 0,
          exitCode: runCode ?? 0,
          stdout: execStdout,
          stderr: execStderr,
          diagnostics: [],
          executionTimeMs: Date.now() - startTime
        });
      });
    });
  });
}

// =========================================================================
// 3. SPIN UP LOCAL HTTP + WEBSOCKET SERVER (TIER 1 DIRECT LISTENER)
// =========================================================================

const localHttpServer = http.createServer(async (req, res) => {
  // Strict CORS + Private Network Access (PNA) Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);

  // Helper to read JSON request body
  const readJsonBody = () => new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve({});
      }
    });
  });

  // Health check endpoint (probed by ConnectionManager with fast 800ms timeout)
  if (url.pathname === '/health' || url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      tier: 'local',
      port: localPort,
      targetDir,
      timestamp: Date.now(),
      version: '1.0.0',
      capabilities: ['cpp_compile', 'fs', 'agent_proxy']
    }));
    return;
  }

  // Local compilation endpoint
  if (url.pathname === '/api/compile' && req.method === 'POST') {
    const payload = await readJsonBody();
    const result = await compileAndExecute(payload);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // Local file system list
  if (url.pathname === '/api/fs/list') {
    const files = [];
    const readRec = (dir, prefix = '') => {
      try {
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
      } catch {}
    };
    readRec(targetDir);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, files, targetDir }));
    return;
  }

  // Local agent chat and analysis forwarding (Tier 1 AI)
  if (url.pathname.startsWith('/api/agent/')) {
    const payload = await readJsonBody();

    // 1. If full local server (port 3001) is running, forward there
    try {
      const forwardRes = await fetch(`http://127.0.0.1:3001${url.pathname}`, {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          'x-ai-provider': req.headers['x-ai-provider'] || '',
          'x-ai-api-key': req.headers['x-ai-api-key'] || '',
          'x-ai-endpoint': req.headers['x-ai-endpoint'] || '',
        },
        body: req.method === 'POST' ? JSON.stringify(payload) : undefined,
      });
      const data = await forwardRes.json();
      res.writeHead(forwardRes.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
      return;
    } catch (forwardErr) {
      // Port 3001 not listening, proceed to bridge local fallbacks
    }

    // 2. Direct Ollama fallback if requested
    const provider = req.headers['x-ai-provider'] || payload.settings?.provider || 'ollama';
    if (provider === 'ollama' && url.pathname === '/api/agent/chat') {
      const endpoint = req.headers['x-ai-endpoint'] || payload.settings?.customEndpoint || 'http://127.0.0.1:11434/v1';
      try {
        const ollamaRes = await fetch(`${endpoint.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: payload.settings?.model || 'qwen2.5-coder:7b',
            messages: (payload.messages || []).map((m) => ({ role: m.role, content: m.content })),
          }),
        });
        const ollamaData = await ollamaRes.json();
        const reply = ollamaData.choices?.[0]?.message?.content || 'No response generated.';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ reply, tierUsed: 'local' }));
        return;
      } catch (ollamaErr) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          reply: `Local Bridge could not connect to Ollama at ${endpoint}. Run 'ollama serve' on your machine.`,
          error: ollamaErr.message,
        }));
        return;
      }
    }

    // 3. Fallback notice instructing user
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      reply: "Local Bridge Active: To enable full AI features on localhost, either run 'npm run server:dev' (port 3001) with your GEMINI_API_KEY in .env, or use local Ollama ('ollama serve').",
      tierUsed: 'local'
    }));
    return;
  }

  // Static frontend serving if dist/ exists
  const distDir = path.resolve(__dirname, 'dist');
  if (req.method === 'GET' && !url.pathname.startsWith('/api') && !url.pathname.startsWith('/ws')) {
    const rawPath = url.pathname === '/' ? '/index.html' : url.pathname;
    const safePath = path.normalize(rawPath).replace(/^(\.\.[\/\\])+/, '');
    const filePath = path.join(distDir, safePath);

    if (filePath.startsWith(distDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.ttf': 'font/ttf',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
      };
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // SPA fallback: return dist/index.html if it exists
    const spaIndex = path.join(distDir, 'index.html');
    if (fs.existsSync(spaIndex)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(spaIndex).pipe(res);
      return;
    }

    // Status landing page if dist/ has not been built
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>C++ AI Studio Daemon</title><style>body{font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}.card{background:#18181b;border:1px solid #27272a;padding:2rem;border-radius:8px;max-width:480px;text-align:center;}a{color:#38bdf8;text-decoration:none;font-weight:bold;}code{background:#27272a;padding:2px 6px;border-radius:4px;color:#a1a1aa;}</style></head>
<body>
<div class="card">
  <h2>⚡ C++ AI Studio Daemon Active</h2>
  <p>Local Native Bridge is running on port ${localPort}.</p>
  <p>To launch the web studio interface, run: <br><code>npm run dev</code></p>
  <p>Open: <a href="http://localhost:5173">http://localhost:5173</a></p>
</div>
</body>
</html>`);
    return;
  }

  // Fallback 404
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint not found' }));
});

// WebSocket Server on Local Listener
const localWss = new WebSocketServer({ server: localHttpServer });

localWss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'connected', tier: 'local', message: 'Local machine daemon ready' }));

  ws.on('message', async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.action === 'compile' || msg.type === 'compile') {
        const result = await compileAndExecute(msg.payload || msg);
        ws.send(JSON.stringify({ type: 'compile_result', ...result, id: msg.id }));
      } else if (msg.action === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
      }
    } catch (err) {
      ws.send(JSON.stringify({ type: 'error', error: err.message }));
    }
  });
});

localHttpServer.listen(localPort, '127.0.0.1', () => {
  if (!isDaemonChild) {
    console.log('\x1b[36m====================================================\x1b[0m');
    console.log('\x1b[1m⚡ C++ AI Studio — Dual-Mode Local Daemon (Tier 1)\x1b[0m');
    console.log(`📂 Mounted Directory : \x1b[33m${targetDir}\x1b[0m`);
    console.log(`🌐 Local Direct HTTP : \x1b[32mhttp://127.0.0.1:${localPort}\x1b[0m`);
    console.log(`⚡ Local Direct WS   : \x1b[32mws://127.0.0.1:${localPort}/ws\x1b[0m`);
    if (pairingToken) {
      console.log(`☁️ Cloud Gateway    : \x1b[35m${serverUrl}\x1b[0m`);
      console.log(`🔑 Pairing Token     : \x1b[32m${pairingToken}\x1b[0m`);
    } else {
      console.log(`☁️ Cloud Gateway    : \x1b[90m(None - Standalone Localhost Mode)\x1b[0m`);
    }
    console.log('\x1b[36m====================================================\x1b[0m\n');
  }
});

localHttpServer.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.warn(`[!] Port ${localPort} is already in use. Local daemon is already running or another process owns port ${localPort}.`);
  } else {
    console.error('[!] Local HTTP Server error:', err.message);
  }
});

// =========================================================================
// 4. OPTIONAL REVERSE WEBSOCKET TUNNEL TO RENDER CLOUD
// =========================================================================

let tunnelRetries = 0;
const MAX_TUNNEL_RETRIES = 3;

function connectReverseTunnel() {
  if (noCloud || !pairingToken) return;
  if (tunnelRetries >= MAX_TUNNEL_RETRIES) {
    if (!isDaemonChild) {
      console.log('\x1b[33m[!] Cloud tunnel suspended after 3 attempts (server unreachable or quota limit hit). Standalone local daemon remains 100% active on http://127.0.0.1:' + localPort + '\x1b[0m');
    }
    return;
  }

  const wsEndpoint = `${serverUrl}?token=${encodeURIComponent(pairingToken)}&type=daemon&dirName=${encodeURIComponent(path.basename(targetDir))}`;
  if (!isDaemonChild) {
    console.log(`[*] Connecting reverse tunnel to ${serverUrl}...`);
  }

  let ws;
  try {
    ws = new WebSocket(wsEndpoint);
  } catch (err) {
    tunnelRetries++;
    if (!isDaemonChild) console.warn('[!] Reverse tunnel creation error:', err.message);
    if (tunnelRetries < MAX_TUNNEL_RETRIES) {
      setTimeout(connectReverseTunnel, 5000);
    }
    return;
  }

  ws.on('open', () => {
    tunnelRetries = 0;
    if (!isDaemonChild) {
      console.log('\x1b[32m[✓] Cloud bridge paired with C++ AI Studio!\x1b[0m');
    }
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

        case 'exec:local_compile': {
          const result = await compileAndExecute(payload || {});
          ws.send(JSON.stringify({
            id,
            action: 'exec:local_compile:res',
            success: result.success,
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr
          }));
          break;
        }

        default:
          break;
      }
    } catch (err) {
      console.error('[Bridge Message Error]:', err.message);
    }
  });

  ws.on('close', () => {
    tunnelRetries++;
    if (tunnelRetries >= MAX_TUNNEL_RETRIES) {
      if (!isDaemonChild) {
        console.log('\x1b[33m[!] Cloud tunnel suspended (free-tier limit or server unreachable). Standalone local daemon remains 100% active.\x1b[0m');
      }
      return;
    }
    if (!isDaemonChild) {
      console.log(`[!] Cloud tunnel closed (attempt ${tunnelRetries}/${MAX_TUNNEL_RETRIES}). Retrying in 5s... (Local daemon remains active)`);
    }
    setTimeout(connectReverseTunnel, 5000);
  });

  ws.on('error', (err) => {
    if (!isDaemonChild) {
      console.warn('[!] Reverse tunnel connection notice:', err.message);
    }
  });
}

// Clean up PID on termination
process.on('SIGTERM', () => {
  try { fs.unlinkSync(pidFile); } catch {}
  process.exit(0);
});
process.on('SIGINT', () => {
  try { fs.unlinkSync(pidFile); } catch {}
  process.exit(0);
});

// Launch reverse tunnel only if token configured and cloud not disabled
if (pairingToken && !noCloud) {
  connectReverseTunnel();
}
