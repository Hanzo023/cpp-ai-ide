import express from 'express';
import cors from 'cors';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

import { Lexer } from './compiler/lexer';
import { Parser } from './compiler/parser';
import { SemanticAnalyzer } from './compiler/analyzer';
import { VirtualMachine } from './compiler/vm';
import { NativeRunner } from './compiler/native_runner';
import { WorkspaceService } from './workspace/workspace_service';
import { AgentService } from './agent/agent_service';
import { ExecutionResult, CompilerDiagnostic } from '../src/types';

dotenv.config();

const app = express();
const port = parseInt(process.env.PORT || '3000', 10);
const host = '0.0.0.0';

app.use(cors());
app.use(express.json({ limit: '10mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const workspaceService = new WorkspaceService();
const agentService = new AgentService();

// Lightweight Health Check & Toolchain Info for Render / UptimeRobot
app.get('/api/health', async (_req, res) => {
  const nativeCompiler = await NativeRunner.detectToolchain();
  res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: Date.now(),
    nativeCompilerAvailable: Boolean(nativeCompiler),
    compilerName: nativeCompiler || 'Introspective Built-in Engine',
  });
});

// Compile Endpoint (Lexer -> Parser -> Semantic Analyzer)
app.post('/api/compile', (req, res) => {
  const { code } = req.body;
  if (typeof code !== 'string') {
    return res.status(400).json({ error: 'Source code string is required' });
  }

  const lexer = new Lexer(code);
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

// Run Endpoint
app.post('/api/run', async (req, res) => {
  const { code, stdinInput = '', engine = 'introspective' } = req.body;

  if (typeof code !== 'string') {
    return res.status(400).json({ error: 'Code is required' });
  }

  const startTime = Date.now();

  // If user requested native engine
  if (engine === 'native') {
    const result = await NativeRunner.compileAndRun(code, stdinInput);
    return res.json(result);
  }

  // Introspective Built-in Engine & VM execution
  const lexer = new Lexer(code);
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

  const result: ExecutionResult = {
    stdout: memorySnapshot.stdout,
    stderr: memorySnapshot.errorMessage ? `Runtime Error: ${memorySnapshot.errorMessage}` : '',
    exitCode: memorySnapshot.errorMessage ? 1 : 0,
    executionTimeMs: Date.now() - startTime,
    diagnostics: allDiagnostics,
    memorySnapshot,
    engineUsed: 'introspective',
  };

  res.json(result);
});

// AI Agent Code Anomaly Analysis (Supports x-ai-provider, x-ai-api-key, and x-ai-endpoint headers)
app.post('/api/agent/analyze', async (req, res) => {
  const { code, diagnostics = [], astSummary = '', settings = {} } = req.body;

  const headerProvider = req.headers['x-ai-provider'] as string;
  const headerApiKey = req.headers['x-ai-api-key'] as string;
  const headerEndpoint = req.headers['x-ai-endpoint'] as string;

  const mergedSettings = {
    ...settings,
    provider: headerProvider || settings.provider,
    apiKey: headerApiKey || settings.apiKey,
    customEndpoint: headerEndpoint || settings.customEndpoint,
  };

  const reports = await agentService.analyzeCode(code, diagnostics, astSummary, mergedSettings);
  res.json({ reports });
});

// AI Agent Chat with Multimodal Attachments & Tool Action Support
app.post('/api/agent/chat', async (req, res) => {
  const { messages = [], code = '', diagnostics = [], settings = {}, attachments = [] } = req.body;

  const headerProvider = req.headers['x-ai-provider'] as string;
  const headerApiKey = req.headers['x-ai-api-key'] as string;
  const headerEndpoint = req.headers['x-ai-endpoint'] as string;

  const mergedSettings = {
    ...settings,
    provider: headerProvider || settings.provider,
    apiKey: headerApiKey || settings.apiKey,
    customEndpoint: headerEndpoint || settings.customEndpoint,
  };

  const { reply, toolAction } = await agentService.chat(
    messages,
    code,
    diagnostics,
    mergedSettings,
    attachments
  );
  res.json({ reply, toolAction });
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

// WebSocket Server for Live Real-Time Agent Watcher
wss.on('connection', (ws: WebSocket) => {
  ws.on('message', async (data: string) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'watch') {
        const { code, settings } = msg;

        // 1. Run local compiler fast-pass
        const lexer = new Lexer(code || '');
        const { tokens, diagnostics: lexDiags } = lexer.tokenize();
        const parser = new Parser(tokens);
        const { ast, diagnostics: parseDiags } = parser.parse();
        const analyzer = new SemanticAnalyzer();
        const { diagnostics: semDiags } = analyzer.analyze(ast);

        const diagnostics = [...lexDiags, ...parseDiags, ...semDiags];

        // 2. Run agent analysis
        const reports = await agentService.analyzeCode(
          code || '',
          diagnostics,
          `Declarations: ${ast.declarations.map((d) => d.type).join(', ')}`,
          settings
        );

        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'watch_result',
              diagnostics,
              reports,
            })
          );
        }
      }
    } catch (err) {
      console.error('WS Error:', err);
    }
  });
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
});
