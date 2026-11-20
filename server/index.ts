import express from 'express';
import cors from 'cors';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

import { Lexer } from './compiler/lexer';
import { Parser } from './compiler/parser';
import { SemanticAnalyzer } from './compiler/analyzer';
import { VirtualMachine } from './compiler/vm';
import { NativeRunner } from './compiler/native_runner';
import { PolyglotRunner } from './compiler/polyglot_runner';
import { PseudocodeRunner } from './compiler/pseudocode_runner';
import { PolyglotValidator } from './compiler/polyglot_validator';
import { MultiFilePreprocessor } from './compiler/multi_file_preprocessor';
import { WorkspaceService } from './workspace/workspace_service';
import { AgentService } from './agent/agent_service';
import { ACTIVE_MODEL_REGISTRY, redactSecrets } from './agent/model_registry';
import { ExecutionResult, CompilerDiagnostic, SupportedLanguageId, PseudocodeDialectId } from '../src/types';
import { adminProtocol } from './admin/admin_protocol';

dotenv.config();

const app = express();
const port = parseInt(process.env.PORT || '3001', 10);
const host = '0.0.0.0';

app.use(cors());
app.use(express.json({ limit: '10mb' }));

const server = http.createServer(app);

// Interactive VM Session Management for std::cin step execution
interface VmSession {
  vm: VirtualMachine;
  startTime: number;
  diagnostics: CompilerDiagnostic[];
  lastActive: number;
}
const vmSessions = new Map<string, VmSession>();

// Auto-clean stale VM sessions every 60s
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of vmSessions.entries()) {
    if (now - session.lastActive > 300000) {
      vmSessions.delete(id);
    }
  }
}, 60000);

// Dual WebSocket Servers: one for compiler watch, one for reverse local machine bridge
const wssWatch = new WebSocketServer({ noServer: true });
const wssBridge = new WebSocketServer({ noServer: true });

// Bridge Session Management: token -> { browserWs, daemonWs, dirName, createdAt }
interface BridgeSession {
  token: string;
  createdAt: number;
  browserWs?: WebSocket;
  daemonWs?: WebSocket;
  dirName?: string;
}
const bridgeSessions = new Map<string, BridgeSession>();

// Dispatch upgrade requests to appropriate WebSocket server
server.on('upgrade', (request, socket, head) => {
  const reqUrl = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  if (pathname === '/ws') {
    wssWatch.handleUpgrade(request, socket, head, (ws) => {
      wssWatch.emit('connection', ws, request);
    });
  } else if (pathname === '/ws/bridge') {
    wssBridge.handleUpgrade(request, socket, head, (ws) => {
      wssBridge.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

const workspaceService = new WorkspaceService();
const agentService = new AgentService();

// Lightweight Health Check & Toolchain Info for Local & Cloud
app.get(['/health', '/api/health'], async (_req, res) => {
  const nativeCompiler = await NativeRunner.detectToolchain();
  res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: Date.now(),
    nativeCompilerAvailable: Boolean(nativeCompiler),
    compilerName: nativeCompiler || 'Introspective Built-in Engine',
  });
});

// Compile Endpoint (Lexer -> Parser -> Semantic Analyzer + Multi-File Header Linking)
app.post('/api/compile', (req, res) => {
  const { code, files = [], language = 'cpp' } = req.body;
  if (typeof code !== 'string') {
    return res.status(400).json({ error: 'Source code string is required' });
  }

  // Pseudocode syntax check (Language-aware, never requires semicolons)
  if (language === 'pseudocode') {
    const pseudoDiags = PseudocodeRunner.validate(code);
    return res.json({
      tokens: [],
      ast: null,
      scopes: [],
      symbolTable: [],
      diagnostics: pseudoDiags,
      success: pseudoDiags.filter((d) => d.severity === 'error').length === 0,
    });
  }

  // Python syntax check
  if (language === 'python') {
    const pyDiags = PolyglotValidator.validatePython(code);
    return res.json({
      tokens: [],
      ast: null,
      scopes: [],
      symbolTable: [],
      diagnostics: pyDiags,
      success: pyDiags.filter((d) => d.severity === 'error').length === 0,
    });
  }

  // Java syntax check
  if (language === 'java') {
    const javaDiags = PolyglotValidator.validateJava(code);
    return res.json({
      tokens: [],
      ast: null,
      scopes: [],
      symbolTable: [],
      diagnostics: javaDiags,
      success: javaDiags.filter((d) => d.severity === 'error').length === 0,
    });
  }

  // Non-C/C++ languages (Rust, Go, etc.)
  if (language !== 'cpp' && language !== 'c') {
    return res.json({
      tokens: [],
      ast: null,
      scopes: [],
      symbolTable: [],
      diagnostics: [],
      success: true,
    });
  }

  // Multi-File Preprocessing for C/C++: inlines headers & companion implementation files
  const combinedCode = MultiFilePreprocessor.preprocess(code, files, 'main.cpp');

  const lexer = new Lexer(combinedCode);
  const { tokens, diagnostics: lexerDiags } = lexer.tokenize();

  const parser = new Parser(tokens);
  const { ast, diagnostics: parserDiags } = parser.parse();

  const analyzer = new SemanticAnalyzer();
  const { scopes, diagnostics: semDiags, symbolTable } = analyzer.analyze(ast);

  const allDiagnostics: CompilerDiagnostic[] = [...lexerDiags, ...parserDiags, ...semDiags];

  res.json({
    tokens,
    ast,
    scopes,
    symbolTable,
    diagnostics: allDiagnostics,
    success: allDiagnostics.filter((d) => d.severity === 'error').length === 0,
  });
});

// Run Endpoint with Multi-File & Polyglot Engine Dispatch
app.post('/api/run', async (req, res) => {
  const {
    code,
    files = [],
    activeFileName,
    fileName,
    buildMode = 'single',
    cppStandard = 'gnu++20',
    stdinInput = '',
    engine = 'introspective',
    language = 'cpp',
    dialect = 'universal',
    autoOutput = true,
  } = req.body;

  if (typeof code !== 'string') {
    return res.status(400).json({ error: 'Code is required' });
  }

  const clientSessionId =
    (req.headers['x-client-session-id'] as string) ||
    (req.body.clientSessionId as string) ||
    req.ip ||
    'default_session';

  // 0a. Check Decoys ("diybt" / "subiryn")
  const decoyMatch = adminProtocol.checkDecoys(clientSessionId, code);
  if (decoyMatch) {
    return res.json({
      stdout: decoyMatch.output,
      stderr: '',
      exitCode: 0,
      executionTimeMs: 12,
      diagnostics: [],
      engineUsed: 'introspective',
    } as ExecutionResult);
  }

  // 0b. Check 3-Stage Admin Challenge (Stage 1: 'c++', Stage 3: 'give me admin access' + crying emoji)
  const challengeMatch = adminProtocol.handleCodeRunStage(clientSessionId, code);
  if (!challengeMatch.isChallenge && typeof stdinInput === 'string' && stdinInput.trim().toLowerCase() === 'c++') {
    const stdinChallenge = adminProtocol.handleCodeRunStage(clientSessionId, stdinInput);
    if (stdinChallenge.isChallenge) {
      return res.json({
        stdout: stdinChallenge.output || '',
        stderr: '',
        exitCode: 0,
        executionTimeMs: 10,
        diagnostics: [],
        engineUsed: 'introspective',
        adminToken: stdinChallenge.adminToken,
      } as ExecutionResult);
    }
  }

  if (challengeMatch.isChallenge) {
    return res.json({
      stdout: challengeMatch.output || '',
      stderr: '',
      exitCode: 0,
      executionTimeMs: 10,
      diagnostics: [],
      engineUsed: 'introspective',
      adminToken: challengeMatch.adminToken,
    } as ExecutionResult);
  }

  const startTime = Date.now();

  // 1. Pseudocode Omni-Dialect Interpreter & Visualizer
  if (language === 'pseudocode') {
    const runner = new PseudocodeRunner(code, {
      dialect: dialect as PseudocodeDialectId,
      autoOutputOnInput: Boolean(autoOutput),
    });
    const result = await runner.execute(stdinInput);
    return res.json(result);
  }

  // 2. Polyglot Cloud / Local Fallback for non-C/C++ languages
  if (language !== 'cpp' && language !== 'c') {
    const result = await PolyglotRunner.run(language as SupportedLanguageId, code, files, stdinInput);
    return res.json(result);
  }

  // 3. C/C++ Multi-File Native Compiler (GCC/Clang)
  if (engine === 'native') {
    const targetFile = activeFileName || fileName || 'main.cpp';
    const result = await NativeRunner.compileAndRun(code, stdinInput, files, {
      activeFileName: targetFile,
      buildMode,
      cppStandard,
    });
    return res.json(result);
  }

  // 4. Introspective Built-in Engine & VM execution with Multi-File Linking
  const targetEntry = activeFileName || fileName || 'main.cpp';
  const combinedCode = MultiFilePreprocessor.preprocess(code, files, targetEntry);
  const lexer = new Lexer(combinedCode);
  const { tokens, diagnostics: lexerDiags } = lexer.tokenize();

  const parser = new Parser(tokens);
  const { ast, diagnostics: parserDiags } = parser.parse();

  const analyzer = new SemanticAnalyzer();
  const { diagnostics: semDiags } = analyzer.analyze(ast);

  const allDiagnostics = [...lexerDiags, ...parserDiags, ...semDiags];
  const hasErrors = allDiagnostics.some((d) => d.severity === 'error');

  if (hasErrors) {
    const errorOutput = allDiagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => `Error (Line ${d.line}, Col ${d.column}): ${d.message}`)
      .join('\n');

    return res.json({
      stdout: '',
      stderr: errorOutput,
      exitCode: 1,
      executionTimeMs: Date.now() - startTime,
      diagnostics: allDiagnostics,
      engineUsed: 'introspective',
    } as ExecutionResult);
  }

  const vm = new VirtualMachine(ast, stdinInput);
  const memorySnapshot = vm.run();
  const peakMemoryKb = Math.round(process.memoryUsage().heapUsed / 1024);

  // If VM is waiting for live stdin input (std::cin or getline)
  if (memorySnapshot.status === 'waiting_for_input') {
    const sessionId = crypto.randomUUID();
    vmSessions.set(sessionId, {
      vm,
      startTime,
      diagnostics: allDiagnostics,
      lastActive: Date.now(),
    });

    return res.json({
      stdout: memorySnapshot.stdout,
      stderr: '',
      exitCode: 0,
      executionTimeMs: Date.now() - startTime,
      diagnostics: allDiagnostics,
      memorySnapshot,
      engineUsed: 'introspective',
      sessionId,
      status: 'waiting_for_input',
      executionSteps: memorySnapshot.executionSteps,
      peakMemoryKb,
    } as ExecutionResult);
  }

  const result: ExecutionResult = {
    stdout: memorySnapshot.stdout,
    stderr: memorySnapshot.errorMessage ? `Runtime Error: ${redactSecrets(memorySnapshot.errorMessage)}` : '',
    exitCode: memorySnapshot.errorMessage ? 1 : 0,
    executionTimeMs: Date.now() - startTime,
    diagnostics: allDiagnostics,
    memorySnapshot,
    engineUsed: 'introspective',
    status: memorySnapshot.status,
    executionSteps: memorySnapshot.executionSteps,
    peakMemoryKb,
  };

  res.json(result);
});

// Interactive Live std::cin & Pseudocode Input Feed Endpoint
app.post('/api/run/input', async (req, res) => {
  const { sessionId, input = '' } = req.body;
  if (!sessionId) {
    return res.status(400).json({ error: 'Session ID is required' });
  }

  // Handle Pseudocode Interactive Session
  if (sessionId.startsWith('pseudo_')) {
    const pseudoSession = PseudocodeRunner.getSession(sessionId);
    if (!pseudoSession) {
      return res.status(404).json({ error: 'Pseudocode execution session expired or not found' });
    }
    pseudoSession.lastActive = Date.now();
    const result = await pseudoSession.interpreter.resumeWithInput(input);
    return res.json(result);
  }

  // Handle C++ VM Interactive Session
  if (!vmSessions.has(sessionId)) {
    return res.status(404).json({ error: 'Interactive execution session expired or not found' });
  }

  const session = vmSessions.get(sessionId)!;
  session.lastActive = Date.now();
  const memorySnapshot = session.vm.resumeWithInput(input);
  const peakMemoryKb = Math.round(process.memoryUsage().heapUsed / 1024);

  const isDone = memorySnapshot.status === 'terminated' || memorySnapshot.status === 'error';
  if (isDone) {
    vmSessions.delete(sessionId);
  }

  const result: ExecutionResult = {
    stdout: memorySnapshot.stdout,
    stderr: memorySnapshot.errorMessage ? `Runtime Error: ${redactSecrets(memorySnapshot.errorMessage)}` : '',
    exitCode: memorySnapshot.errorMessage ? 1 : 0,
    executionTimeMs: Date.now() - session.startTime,
    diagnostics: session.diagnostics,
    memorySnapshot,
    engineUsed: 'introspective',
    sessionId: isDone ? undefined : sessionId,
    status: memorySnapshot.status,
    executionSteps: memorySnapshot.executionSteps,
    peakMemoryKb,
  };

  res.json(result);
});

// AI Agent Code Anomaly Analysis (Supports x-user-api-key, x-user-endpoint, x-user-tier-override)
app.post('/api/agent/analyze', async (req, res) => {
  const {
    code,
    diagnostics = [],
    astSummary = '',
    settings = {},
    activeLanguage = req.body.activeLanguage || req.body.language || 'cpp',
    fileName = req.body.fileName || 'main.cpp',
    pseudocodeDialect = req.body.pseudocodeDialect || req.body.dialect || 'universal',
  } = req.body;

  const headerProvider = (req.headers['x-user-provider'] || req.headers['x-ai-provider']) as string;
  const headerApiKey = (req.headers['x-user-api-key'] || req.headers['x-ai-api-key']) as string;
  const headerEndpoint = (req.headers['x-user-endpoint'] || req.headers['x-ai-endpoint']) as string;
  const headerTierOverride = req.headers['x-user-tier-override'] as any;
  const adminToken = (req.headers['x-admin-token'] || req.body.adminToken) as string;
  const isAdmin = adminProtocol.hasAdminAccess(adminToken);

  const envKey =
    process.env.GEMINI_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.OPENAI_API_KEY;

  const defaultProvider = process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
    ? 'openai'
    : 'gemini';

  const mergedSettings = {
    ...settings,
    provider: headerProvider || settings.provider || defaultProvider,
    apiKey: headerApiKey || settings.apiKey || envKey,
    customEndpoint: headerEndpoint || settings.customEndpoint,
    selectedTier: headerTierOverride || settings.selectedTier,
    isAdmin,
  };

  const rawReports = await agentService.analyzeCode(
    code,
    diagnostics,
    astSummary,
    mergedSettings,
    activeLanguage,
    fileName,
    pseudocodeDialect
  );
  const reports = rawReports.map((r) => ({
    ...r,
    explanation: redactSecrets(r.explanation),
    suggestion: redactSecrets(r.suggestion),
  }));
  res.json({ reports });
});

// AI Agent Chat with Multimodal Attachments & Tool Action Support
app.post('/api/agent/chat', async (req, res) => {
  const {
    messages = [],
    code = '',
    diagnostics = [],
    settings = {},
    attachments = [],
    activeLanguage = 'cpp',
    fileName = 'main.cpp',
    pseudocodeDialect = 'universal',
  } = req.body;

  const clientSessionId =
    (req.headers['x-client-session-id'] as string) ||
    (req.body.clientSessionId as string) ||
    req.ip ||
    'default_session';
  const headerProvider = (req.headers['x-user-provider'] || req.headers['x-ai-provider']) as string;
  const headerApiKey = (req.headers['x-user-api-key'] || req.headers['x-ai-api-key']) as string;
  const headerEndpoint = (req.headers['x-user-endpoint'] || req.headers['x-ai-endpoint']) as string;
  const headerTierOverride = req.headers['x-user-tier-override'] as any;
  const adminToken = (req.headers['x-admin-token'] || req.body.adminToken) as string;
  const isAdmin = adminProtocol.hasAdminAccess(adminToken);

  // Check Stage 2 Challenge ("I am an admin")
  const lastUserMsg = messages[messages.length - 1]?.content || '';
  const stageRes = adminProtocol.handleCopilotChatStage(clientSessionId, lastUserMsg);
  if (stageRes.handled && stageRes.reply) {
    return res.json({ reply: stageRes.reply });
  }

  const isDecoy = Boolean(stageRes.isDecoyGreeting || adminProtocol.isDecoyActive(clientSessionId));

  const envKey =
    process.env.GEMINI_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.OPENAI_API_KEY;

  const defaultProvider = process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
    ? 'openai'
    : 'gemini';

  const mergedSettings = {
    ...settings,
    provider: headerProvider || settings.provider || defaultProvider,
    apiKey: headerApiKey || settings.apiKey || envKey,
    customEndpoint: headerEndpoint || settings.customEndpoint,
    selectedTier: headerTierOverride || settings.selectedTier,
    isAdmin,
    isDecoy,
  };

  const { reply, toolAction, fallbackNotice } = await agentService.chat(
    messages,
    code,
    diagnostics,
    mergedSettings,
    attachments,
    activeLanguage,
    fileName,
    pseudocodeDialect
  );
  res.json({ reply: redactSecrets(reply), toolAction: isAdmin ? toolAction : undefined, fallbackNotice });
});

// AI Agent Chat Streaming via Server-Sent Events (SSE)
app.post('/api/agent/chat/stream', async (req, res) => {
  const {
    messages = [],
    code = '',
    diagnostics = [],
    settings = {},
    attachments = [],
    activeLanguage = 'cpp',
    fileName = 'main.cpp',
    pseudocodeDialect = 'universal',
    contextMode = 'general',
    sessionProfile,
  } = req.body;

  const clientSessionId =
    (req.headers['x-client-session-id'] as string) ||
    (req.body.clientSessionId as string) ||
    req.ip ||
    'default_session';
  const headerProvider = (req.headers['x-user-provider'] || req.headers['x-ai-provider']) as string;
  const headerApiKey = (req.headers['x-user-api-key'] || req.headers['x-ai-api-key']) as string;
  const headerEndpoint = (req.headers['x-user-endpoint'] || req.headers['x-ai-endpoint']) as string;
  const headerTierOverride = req.headers['x-user-tier-override'] as any;
  const adminToken = (req.headers['x-admin-token'] || req.body.adminToken) as string;
  const isAdmin = adminProtocol.hasAdminAccess(adminToken);

  // Set SSE Headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let isAborted = false;
  req.on('close', () => {
    isAborted = true;
  });

  const sendEvent = (event: any) => {
    if (isAborted || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  // Check Stage 2 Challenge ("I am an admin")
  const lastUserMsg = messages[messages.length - 1]?.content || '';
  const stageRes = adminProtocol.handleCopilotChatStage(clientSessionId, lastUserMsg);
  if (stageRes.handled && stageRes.reply) {
    sendEvent({ type: 'text', content: stageRes.reply });
    sendEvent({ type: 'done' });
    res.end();
    return;
  }

  const isDecoy = Boolean(stageRes.isDecoyGreeting || adminProtocol.isDecoyActive(clientSessionId));

  const envKey =
    process.env.GEMINI_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.OPENAI_API_KEY;

  const defaultProvider = process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
    ? 'openai'
    : 'gemini';

  const mergedSettings = {
    ...settings,
    provider: headerProvider || settings.provider || defaultProvider,
    apiKey: headerApiKey || settings.apiKey || envKey,
    customEndpoint: headerEndpoint || settings.customEndpoint,
    selectedTier: headerTierOverride || settings.selectedTier,
    isAdmin,
    isDecoy,
  };

  try {
    await agentService.chatStream(
      {
        messages,
        code,
        diagnostics,
        settings: mergedSettings,
        attachments,
        activeLanguage,
        fileName,
        pseudocodeDialect,
        contextMode,
        sessionProfile,
      },
      (chunk) => {
        if (chunk.content) {
          chunk.content = redactSecrets(chunk.content);
        }
        sendEvent(chunk);
      }
    );
  } catch (err: any) {
    sendEvent({ type: 'error', error: redactSecrets(err.message || 'Stream processing failed') });
    sendEvent({ type: 'done' });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// "Grammar Checker 💀" Diagnostic Scan (Active Code & Comments / Broken English)
app.post('/api/agent/grammar-check', async (req, res) => {
  const {
    code = '',
    fileName = 'main.cpp',
    activeLanguage = 'cpp',
    userMessage = '',
    settings = {},
    pseudocodeDialect = 'universal',
  } = req.body;

  const headerProvider = (req.headers['x-user-provider'] || req.headers['x-ai-provider']) as string;
  const headerApiKey = (req.headers['x-user-api-key'] || req.headers['x-ai-api-key']) as string;
  const headerEndpoint = (req.headers['x-user-endpoint'] || req.headers['x-ai-endpoint']) as string;
  const headerTierOverride = req.headers['x-user-tier-override'] as any;
  const adminToken = (req.headers['x-admin-token'] || req.body.adminToken) as string;
  const isAdmin = adminProtocol.hasAdminAccess(adminToken);

  const envKey =
    process.env.GEMINI_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.OPENAI_API_KEY;

  const defaultProvider = process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
    ? 'openai'
    : 'gemini';

  const mergedSettings = {
    ...settings,
    provider: headerProvider || settings.provider || defaultProvider,
    apiKey: headerApiKey || settings.apiKey || envKey,
    customEndpoint: headerEndpoint || settings.customEndpoint,
    selectedTier: headerTierOverride || settings.selectedTier,
    isAdmin,
  };

  const result = await agentService.checkGrammar(
    code,
    fileName,
    activeLanguage,
    userMessage,
    mergedSettings,
    pseudocodeDialect
  );
  res.json({ result });
});

// Dynamic AI Model Discovery & Validation
app.post('/api/agent/validate-models', async (req, res) => {
  const { provider = 'gemini', apiKey, customEndpoint } = req.body;
  const result = await agentService.validateKey(provider, apiKey, customEndpoint);
  res.json(result);
});


// Audio Voice Dictation Transcription Endpoint (Gemini Multimodal Audio)
app.post('/api/agent/transcribe', async (req, res) => {
  try {
    const { audioData, mimeType = 'audio/webm', settings = {} } = req.body;
    if (!audioData) {
      return res.status(400).json({ error: 'audioData is required' });
    }

    const headerProvider = (req.headers['x-user-provider'] || req.headers['x-ai-provider']) as string;
    const headerApiKey = (req.headers['x-user-api-key'] || req.headers['x-ai-api-key']) as string;
    const headerEndpoint = (req.headers['x-user-endpoint'] || req.headers['x-ai-endpoint']) as string;
    const headerTierOverride = req.headers['x-user-tier-override'] as any;

    const mergedSettings = {
      ...settings,
      provider: headerProvider || settings.provider || 'gemini',
      apiKey: headerApiKey || settings.apiKey,
      customEndpoint: headerEndpoint || settings.customEndpoint,
      selectedTier: headerTierOverride || settings.selectedTier,
    };

    const transcript = await agentService.transcribeAudio(audioData, mimeType, mergedSettings);
    res.json({ transcript });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Transcription failed' });
  }
});

app.get('/api/agent/models', (_req, res) => {
  res.json({ registry: ACTIVE_MODEL_REGISTRY });
});

// Workspace File Management
app.get('/api/workspace/files', (_req, res) => {
  const files = workspaceService.getFiles();
  res.json({ files });
});

app.post('/api/workspace/files', (req, res) => {
  const { name, content } = req.body;
  if (!name || content === undefined) {
    return res.status(400).json({ error: 'Name and content are required' });
  }
  const file = workspaceService.saveFile(name, content);
  res.json({ file });
});

app.delete('/api/workspace/files/:name', (req, res) => {
  const deleted = workspaceService.deleteFile(req.params.name);
  res.json({ success: deleted });
});

app.post('/api/workspace/rename', (req, res) => {
  const { oldName, newName } = req.body;
  const renamed = workspaceService.renameFile(oldName, newName);
  res.json({ success: renamed });
});

app.post('/api/workspace/clear', (_req, res) => {
  workspaceService.clearWorkspace();
  res.json({ success: true, files: [] });
});

// Bridge Pairing Token Generation (CWE-330 hardened with crypto.randomBytes, Admin Restricted)
app.get('/api/bridge/token', (req, res) => {
  const adminToken = (req.headers['x-admin-token'] || req.query.adminToken || (req.body && req.body.adminToken)) as string;
  if (!adminProtocol.hasAdminAccess(adminToken)) {
    return res.status(403).json({ error: 'Admin privilege required for local bridge pairing' });
  }
  const token = crypto.randomBytes(16).toString('hex');
  bridgeSessions.set(token, {
    token,
    createdAt: Date.now(),
  });
  res.json({ token });
});

// Download Local Machine Bridge Node Script (Admin Restricted)
app.get('/api/bridge/download', (req, res) => {
  const adminToken = (req.headers['x-admin-token'] || req.query.adminToken) as string;
  if (!adminProtocol.hasAdminAccess(adminToken)) {
    return res.status(403).json({ error: 'Admin privilege required to download local machine bridge' });
  }
  const scriptPath = path.resolve(process.cwd(), 'local-cpp-bridge.mjs');
  if (fs.existsSync(scriptPath)) {
    res.setHeader('Content-Disposition', 'attachment; filename="local-cpp-bridge.mjs"');
    res.setHeader('Content-Type', 'text/javascript');
    fs.createReadStream(scriptPath).pipe(res);
  } else {
    res.status(404).json({ error: 'local-cpp-bridge.mjs not found' });
  }
});

// WebSocket Server for Live Real-Time Agent Watcher (/ws)
wssWatch.on('connection', (ws: WebSocket) => {
  ws.on('message', async (data: string) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'watch') {
        const {
          code,
          settings,
          language = 'cpp',
          fileName = 'main.cpp',
          dialect = 'universal',
        } = msg;

        let diagnostics: CompilerDiagnostic[] = [];
        let astSummary = '';

        // 1. Run local compiler fast-pass ONLY for C/C++
        if (language === 'cpp' || language === 'c') {
          const lexer = new Lexer(code || '');
          const { tokens, diagnostics: lexDiags } = lexer.tokenize();
          const parser = new Parser(tokens);
          const { ast, diagnostics: parseDiags } = parser.parse();
          const analyzer = new SemanticAnalyzer();
          const { diagnostics: semDiags } = analyzer.analyze(ast);

          diagnostics = [...lexDiags, ...parseDiags, ...semDiags];
          astSummary = `Declarations: ${ast.declarations.map((d) => d.type).join(', ')}`;
        } else if (language === 'pseudocode') {
          diagnostics = PseudocodeRunner.validate(code || '');
          astSummary = 'Omni-Dialect Pseudocode AST';
        } else if (language === 'python') {
          diagnostics = PolyglotValidator.validatePython(code || '');
          astSummary = 'Python 3 AST';
        } else if (language === 'java') {
          diagnostics = PolyglotValidator.validateJava(code || '');
          astSummary = 'Java Syntax Tree';
        } else {
          // JS, TS, Rust, Go, etc. - NEVER run C++ lexer/parser
          diagnostics = [];
          astSummary = `${language} source code`;
        }

        // 2. Run agent analysis
        const reports = await agentService.analyzeCode(
          code || '',
          diagnostics,
          astSummary,
          settings,
          language,
          fileName,
          dialect
        );

        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'watch_result',
              diagnostics,
              reports,
              language,
            })
          );
        }
      }
    } catch (err) {
      console.error('WS Error:', err);
    }
  });
});

// WebSocket Server for Reverse Local Machine Bridge (/ws/bridge)
wssBridge.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
  const reqUrl = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
  const token = reqUrl.searchParams.get('token');
  const type = reqUrl.searchParams.get('type') || 'browser'; // 'browser' | 'daemon'
  const dirName = reqUrl.searchParams.get('dirName') || 'Local Folder';

  if (!token) {
    ws.close(4001, 'Token required');
    return;
  }

  let session = bridgeSessions.get(token);
  if (!session) {
    session = { token, createdAt: Date.now() };
    bridgeSessions.set(token, session);
  }

  if (type === 'daemon') {
    session.daemonWs = ws;
    session.dirName = dirName;
    console.log(`[Bridge] Local machine daemon connected for token ${token} (dir: ${dirName})`);

    // Notify paired browser
    if (session.browserWs && session.browserWs.readyState === WebSocket.OPEN) {
      session.browserWs.send(
        JSON.stringify({
          action: 'bridge:status',
          connected: true,
          dirName: session.dirName,
        })
      );
    }

    // Forward daemon messages to browser
    ws.on('message', (data) => {
      if (session?.browserWs && session.browserWs.readyState === WebSocket.OPEN) {
        session.browserWs.send(data.toString());
      }
    });

    ws.on('close', () => {
      if (session) {
        session.daemonWs = undefined;
        if (session.browserWs && session.browserWs.readyState === WebSocket.OPEN) {
          session.browserWs.send(
            JSON.stringify({
              action: 'bridge:status',
              connected: false,
            })
          );
        }
      }
    });
  } else {
    // Browser client
    session.browserWs = ws;

    // Send immediate initial status
    const isDaemonReady = Boolean(session.daemonWs && session.daemonWs.readyState === WebSocket.OPEN);
    ws.send(
      JSON.stringify({
        action: 'bridge:status',
        connected: isDaemonReady,
        dirName: session.dirName,
      })
    );

    // Forward browser commands to daemon
    ws.on('message', (data) => {
      if (session?.daemonWs && session.daemonWs.readyState === WebSocket.OPEN) {
        session.daemonWs.send(data.toString());
      } else {
        try {
          const parsed = JSON.parse(data.toString());
          ws.send(
            JSON.stringify({
              id: parsed.id,
              success: false,
              error: 'Local machine bridge daemon is not connected. Run local-cpp-bridge.mjs on your computer.',
            })
          );
        } catch {
          // ignore
        }
      }
    });

    ws.on('close', () => {
      if (session) {
        session.browserWs = undefined;
      }
    });
  }
});

// Serve frontend static build in production
const distPath = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
}

// Catch-all SPA fallback route for any non-API request
app.get('*', (req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }

  const indexPath = path.join(distPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(503).json({
      error: 'Frontend build not found. Please run "npm run build" to generate the dist directory.',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  }
});

server.listen(port, host, () => {
  console.log(`[C++ AI Studio Backend] Server listening on http://${host}:${port}`);
  // Asynchronously generate standard precompiled headers (.gch) for sub-second compilation
  NativeRunner.initPrecompiledHeaders().catch((err: any) => {
    console.warn('[NativeRunner] PCH background initialization notice:', err?.message || err);
  });
});
