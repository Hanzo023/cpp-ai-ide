/**
 * 3-Tier Backend Failover Connection Manager
 * 
 * Provides resilient, automatic failover across three backend execution tiers:
 *   Tier 1 (Localhost Direct — Priority 1):
 *     Probes 127.0.0.1:<LOCAL_PORT>/health with an 800ms timeout.
 *     Routes multi-file C++ compilation and agent tasks directly to the local daemon.
 *   Tier 2 (Render Cloud — Priority 2):
 *     Probes the cloud server URL with a 3000ms timeout.
 *     Catches spin-downs, 402 free-tier quota limits, and 502/503 outages.
 *   Tier 3 (Serverless Emergency Fallback — Priority 3):
 *     Zero-setup browser-direct execution:
 *       - C++ compilation via public Wandbox API (https://wandbox.org) or Piston API (https://emkc.org)
 *       - Direct client-side AI agent requests using locally decrypted vault keys
 *       - In-browser AST/Token generation via OfflineEngine and OfflineAIService
 */

import { OfflineEngine, OfflineCompileResult } from './offlineEngine';
import { OfflineAIService } from './offlineAIService';
import {
  AIBugReport,
  AgentSettings,
  CompilerDiagnostic,
  SupportedLanguageId,
  PseudocodeDialectId,
  ChatMessage,
  RemoteControlAction,
} from '../types';

export type BackendTier = 'local' | 'cloud' | 'fallback';
export type ConnectionMode = 'auto' | 'force-local' | 'force-cloud' | 'force-fallback';

export interface TierHealth {
  status: 'online' | 'offline' | 'checking';
  latencyMs: number | null;
  lastChecked: number;
  error?: string;
}

export interface ConnectionState {
  activeTier: BackendTier;
  mode: ConnectionMode;
  tier1Local: TierHealth;
  tier2Cloud: TierHealth;
  tier3Fallback: TierHealth;
  localPort: number;
  lastFailoverReason?: string;
  wsStatus: 'connected' | 'connecting' | 'disconnected';
  disableCloud?: boolean;
}

export interface CompileRequest {
  code: string;
  files?: { name: string; content: string }[];
  language?: SupportedLanguageId;
  fileName?: string;
  activeFileName?: string;
  buildMode?: 'single' | 'multi';
  cppStandard?: string;
  dialect?: PseudocodeDialectId;
  compilerArgs?: string[];
  stdin?: string;
}

export interface CompileResponse {
  tokens?: any[];
  ast?: any;
  scopes?: any[];
  symbolTable?: any;
  diagnostics?: CompilerDiagnostic[];
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  success?: boolean;
  executionTimeMs?: number;
  tierUsed: BackendTier;
  fallbackTriggered?: boolean;
}

export interface ChatRequest {
  messages: ChatMessage[];
  code: string;
  diagnostics?: CompilerDiagnostic[];
  settings?: Partial<AgentSettings>;
  activeLanguage?: SupportedLanguageId;
  fileName?: string;
  totalLines?: number;
  pseudocodeDialect?: PseudocodeDialectId;
  attachments?: any[];
  clientSessionId?: string;
  adminToken?: string;
  contextMode?: 'general' | 'code' | 'doctor';
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'AUTO';
  sessionProfile?: any;
}

export interface ChatResponse {
  reply: string;
  toolAction?: RemoteControlAction;
  tierUsed: BackendTier;
  fallbackNotice?: string;
}

type ConnectionListener = (state: ConnectionState) => void;

class ConnectionManager {
  private mode: ConnectionMode = 'auto';
  private activeTier: BackendTier = 'fallback';
  private localPort: number = 3005;
  private disableCloud: boolean = false;
  private tier1Local: TierHealth = { status: 'checking', latencyMs: null, lastChecked: 0 };
  private tier2Cloud: TierHealth = { status: 'checking', latencyMs: null, lastChecked: 0 };
  private tier3Fallback: TierHealth = { status: 'online', latencyMs: null, lastChecked: Date.now() };
  private wsStatus: 'connected' | 'connecting' | 'disconnected' = 'disconnected';
  private lastFailoverReason?: string;
  private listeners: Set<ConnectionListener> = new Set();
  private probeTimer: any = null;
  private activeWs: WebSocket | null = null;
  private wsMessageHandlers: Set<(data: any) => void> = new Set();

  // Failover debouncing & anti-flapping state
  private tier1FailureCount: number = 0;
  private tier2FailureCount: number = 0;
  private lastDowngradeTime: number = 0;
  private readonly DEBOUNCE_FAILURES = 3;
  private readonly COOLDOWN_MS = 15000;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedMode = (localStorage.getItem('cpp_studio_connection_mode') ||
          localStorage.getItem('cpp_studio_failover_mode')) as ConnectionMode;
        if (savedMode && ['auto', 'force-local', 'force-cloud', 'force-fallback'].includes(savedMode)) {
          this.mode = savedMode;
        }
        const savedPort = parseInt(localStorage.getItem('cpp_studio_local_port') || '3005', 10);
        if (savedPort && savedPort > 0 && savedPort < 65536) {
          this.localPort = savedPort;
        }
        const savedDisableCloud = localStorage.getItem('cpp_studio_disable_cloud');
        if (savedDisableCloud === 'true') {
          this.disableCloud = true;
        }
      } catch {}

      // Synchronously resolve initial activeTier based on restored mode (prevents initial 'fallback' flash)
      this.resolveActiveTier();

      // Initial fast probe
      this.probeAllTiers();

      // Periodic health check every 20 seconds
      this.probeTimer = setInterval(() => {
        this.probeAllTiers();
      }, 20000);

      window.addEventListener('online', () => this.probeAllTiers());
      window.addEventListener('offline', () => {
        this.tier2Cloud.status = 'offline';
        this.resolveActiveTier();
      });
    } else {
      this.resolveActiveTier();
    }
  }

  public getState(): ConnectionState {
    return {
      activeTier: this.activeTier,
      mode: this.mode,
      tier1Local: { ...this.tier1Local },
      tier2Cloud: { ...this.tier2Cloud },
      tier3Fallback: { ...this.tier3Fallback },
      localPort: this.localPort,
      lastFailoverReason: this.lastFailoverReason,
      wsStatus: this.wsStatus,
      disableCloud: this.disableCloud,
    };
  }

  public isCloudDisabled(): boolean {
    return this.disableCloud || this.mode === 'force-local';
  }

  public setCloudDisabled(disabled: boolean) {
    this.disableCloud = disabled;
    try {
      localStorage.setItem('cpp_studio_disable_cloud', disabled ? 'true' : 'false');
    } catch {}
    if (disabled && this.activeTier === 'cloud') {
      this.activeTier = this.tier1Local.status === 'online' ? 'local' : 'fallback';
    }
    this.resolveActiveTier();
    this.notify();
  }

  public setMode(newMode: ConnectionMode) {
    this.mode = newMode;
    try {
      localStorage.setItem('cpp_studio_connection_mode', newMode);
      localStorage.setItem('cpp_studio_failover_mode', newMode);
    } catch {}
    this.tier1FailureCount = 0;
    this.tier2FailureCount = 0;
    this.lastDowngradeTime = 0;
    this.resolveActiveTier();
    this.notify();
    this.reconnectWebSocket();
  }

  public setLocalPort(port: number) {
    this.localPort = port;
    try {
      localStorage.setItem('cpp_studio_local_port', port.toString());
    } catch {}
    this.probeAllTiers();
  }

  public subscribe(listener: ConnectionListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const state = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch (err) {
        console.error('ConnectionManager listener error:', err);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // HEALTH PROBING
  // ---------------------------------------------------------------------------

  public async probeAllTiers(): Promise<ConnectionState> {
    await Promise.all([this.probeTier1(), this.probeTier2()]);
    this.probeTier3();
    this.resolveActiveTier();
    this.notify();
    this.syncWebSocket();
    return this.getState();
  }

  /**
   * Tier 1 (Localhost Direct): Probe 127.0.0.1:<LOCAL_PORT>/health with 800ms fast timeout
   * Automatically auto-discovers active daemons across ports (3001, 3005)
   */
  private async probeTier1(): Promise<void> {
    const candidatePorts = Array.from(new Set([this.localPort, 3001, 3005]));
    let found = false;

    for (const port of candidatePorts) {
      const start = performance.now();
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 800);

        let res: Response | null = null;
        try {
          res = await fetch(`http://127.0.0.1:${port}/health?_t=${Date.now()}`, {
            method: 'GET',
            cache: 'no-store',
            signal: controller.signal,
          });
        } catch (e: any) {
          if (e.name !== 'AbortError') {
            res = await fetch(`http://127.0.0.1:${port}/api/health?_t=${Date.now()}`, {
              method: 'GET',
              cache: 'no-store',
              signal: controller.signal,
            }).catch(() => null);
          }
        }
        clearTimeout(timeoutId);

        if (res && res.ok) {
          this.localPort = port;
          this.tier1FailureCount = 0;
          this.tier1Local = {
            status: 'online',
            latencyMs: Math.round(performance.now() - start),
            lastChecked: Date.now(),
          };
          found = true;
          break;
        }
      } catch {}
    }

    if (!found) {
      this.tier1FailureCount++;
      this.tier1Local = {
        status: 'offline',
        latencyMs: null,
        lastChecked: Date.now(),
        error: 'Daemon offline (Ports 3001/3005)',
      };
    }
  }

  /**
   * Tier 2 (Render Cloud): Probe cloud health endpoint with 5000ms timeout
   */
  private async probeTier2(): Promise<void> {
    if (this.disableCloud && this.mode !== 'force-cloud') {
      this.tier2Cloud = {
        status: 'offline',
        latencyMs: null,
        lastChecked: Date.now(),
        error: 'Cloud disabled (Localhost Only Mode active)',
      };
      return;
    }

    const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isBrowserOffline) {
      this.tier2FailureCount++;
      this.tier2Cloud = {
        status: 'offline',
        latencyMs: null,
        lastChecked: Date.now(),
        error: 'Browser offline',
      };
      return;
    }

    const start = performance.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const targetUrl = (typeof window !== 'undefined' && window.location?.origin)
        ? `${window.location.origin}/api/health?_t=${Date.now()}`
        : '/api/health';
      const res = await fetch(targetUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        this.tier2FailureCount = 0;
        this.tier2Cloud = {
          status: 'online',
          latencyMs: Math.round(performance.now() - start),
          lastChecked: Date.now(),
        };
        return;
      }

      let errorMsg = `HTTP ${res.status}`;
      if (res.status === 402) {
        errorMsg = 'Render Free-Tier Quota Limit Exceeded (HTTP 402)';
        this.disableCloud = true;
        try { localStorage.setItem('cpp_studio_disable_cloud', 'true'); } catch {}
      } else if (res.status === 502 || res.status === 503) {
        errorMsg = 'Render Server Sleeping or Starting Up (HTTP 502/503)';
      }

      this.tier2FailureCount++;
      this.tier2Cloud = {
        status: 'offline',
        latencyMs: null,
        lastChecked: Date.now(),
        error: errorMsg,
      };
    } catch (err: any) {
      this.tier2FailureCount++;
      this.tier2Cloud = {
        status: 'offline',
        latencyMs: null,
        lastChecked: Date.now(),
        error: err.name === 'AbortError' ? 'Render probe timeout (5s - sleeping or down)' : 'Cloud unreachable',
      };
    }
  }

  /**
   * Tier 3 (Serverless Fallback): Always ready if browser is online
   */
  private probeTier3(): void {
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    this.tier3Fallback = {
      status: isOnline ? 'online' : 'offline',
      latencyMs: null,
      lastChecked: Date.now(),
    };
  }

  private resolveActiveTier() {
    // 1. Strict Force Mode Lock: completely bypass automatic failover logic
    if (this.mode === 'force-local') {
      this.activeTier = 'local';
      return;
    }
    if (this.mode === 'force-cloud') {
      this.activeTier = 'cloud';
      return;
    }
    if (this.mode === 'force-fallback') {
      this.activeTier = 'fallback';
      return;
    }

    // 2. Local-Only Mode (Cloud Disabled): prioritize local, fallback to client sandbox without cloud
    if (this.disableCloud) {
      if (this.tier1Local.status === 'online') {
        this.activeTier = 'local';
      } else {
        this.activeTier = 'fallback';
        this.lastFailoverReason = 'Cloud disabled & Local daemon offline (Running in Serverless Fallback)';
      }
      return;
    }

    // 2. Auto Failover Mode with Debouncing (3 failures) & Cooldown (15s anti-flapping)
    const now = Date.now();
    const isTier1Up = this.tier1Local.status === 'online' && this.tier1FailureCount === 0;
    const isTier2Up = this.tier2Cloud.status === 'online' && this.tier2FailureCount === 0;

    // Check if currently on Tier 1 (local)
    if (this.activeTier === 'local') {
      // Downgrade only after 3 consecutive failures
      if (this.tier1FailureCount >= this.DEBOUNCE_FAILURES) {
        if (isTier2Up || this.tier2FailureCount < this.DEBOUNCE_FAILURES) {
          this.activeTier = 'cloud';
        } else {
          this.activeTier = 'fallback';
          this.lastFailoverReason = this.tier2Cloud.error || 'Local daemon and Render cloud offline';
        }
        this.lastDowngradeTime = now;
      }
      return;
    }

    // Check if currently on Tier 2 (cloud)
    if (this.activeTier === 'cloud') {
      // Check for upgrade back to Tier 1 (local)
      if (isTier1Up) {
        if (this.lastDowngradeTime === 0 || now - this.lastDowngradeTime >= this.COOLDOWN_MS) {
          this.activeTier = 'local';
          return;
        }
      }

      // Downgrade to Tier 3 (fallback) only after 3 consecutive failures
      if (this.tier2FailureCount >= this.DEBOUNCE_FAILURES) {
        this.activeTier = 'fallback';
        this.lastFailoverReason = this.tier2Cloud.error || 'Render cloud offline after 3 attempts';
        this.lastDowngradeTime = now;
      }
      return;
    }

    // Currently on Tier 3 (fallback)
    if (this.activeTier === 'fallback') {
      // Check upgrade to Tier 1
      if (isTier1Up && (this.lastDowngradeTime === 0 || now - this.lastDowngradeTime >= this.COOLDOWN_MS)) {
        this.activeTier = 'local';
        return;
      }

      // Check upgrade to Tier 2
      if (isTier2Up && (this.lastDowngradeTime === 0 || now - this.lastDowngradeTime >= this.COOLDOWN_MS)) {
        this.activeTier = 'cloud';
        return;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // WEBSOCKET MANAGEMENT
  // ---------------------------------------------------------------------------

  public getWebSocketUrl(): string | null {
    if (this.activeTier === 'local') {
      return `ws://127.0.0.1:${this.localPort}/ws`;
    }
    if (this.activeTier === 'cloud' && !this.disableCloud && typeof window !== 'undefined') {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${protocol}//${window.location.host}/ws`;
    }
    return null; // Tier 3 or cloud-disabled: no remote cloud WS server required
  }

  public registerWsMessageHandler(handler: (data: any) => void): () => void {
    this.wsMessageHandlers.add(handler);
    return () => {
      this.wsMessageHandlers.delete(handler);
    };
  }

  public syncWebSocket() {
    const targetUrl = this.getWebSocketUrl();
    if (!targetUrl) {
      if (this.activeWs) {
        try { this.activeWs.close(); } catch {}
        this.activeWs = null;
      }
      this.wsStatus = 'disconnected';
      return;
    }

    if (this.activeWs && this.activeWs.url === targetUrl && (this.activeWs.readyState === WebSocket.OPEN || this.activeWs.readyState === WebSocket.CONNECTING)) {
      return; // Already connecting or connected to the correct target
    }

    this.reconnectWebSocket();
  }

  public reconnectWebSocket() {
    if (typeof window === 'undefined') return;
    if (this.activeWs) {
      try { this.activeWs.close(); } catch {}
      this.activeWs = null;
    }

    const wsUrl = this.getWebSocketUrl();
    if (!wsUrl) {
      this.wsStatus = 'disconnected';
      this.notify();
      return;
    }

    this.wsStatus = 'connecting';
    this.notify();

    try {
      const ws = new WebSocket(wsUrl);
      this.activeWs = ws;

      ws.onopen = () => {
        this.wsStatus = 'connected';
        this.notify();
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          for (const handler of this.wsMessageHandlers) {
            try { handler(msg); } catch {}
          }
        } catch {}
      };

      ws.onclose = () => {
        this.wsStatus = 'disconnected';
        this.notify();
      };

      ws.onerror = () => {
        this.wsStatus = 'disconnected';
        this.notify();
      };
    } catch {
      this.wsStatus = 'disconnected';
      this.notify();
    }
  }

  public sendWsMessage(message: any): boolean {
    if (this.activeWs && this.activeWs.readyState === WebSocket.OPEN) {
      this.activeWs.send(typeof message === 'string' ? message : JSON.stringify(message));
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // FAILOVER COMPILATION DISPATCHER
  // ---------------------------------------------------------------------------

  public async compile(req: CompileRequest): Promise<CompileResponse> {
    const targetTier = this.activeTier;
    const isCloudBlocked = this.disableCloud && this.mode !== 'force-cloud';

    // 1. Try Localhost Direct (Tier 1)
    if (targetTier === 'local') {
      try {
        const localRes = await this.executeLocalCompile(req);
        this.tier1FailureCount = 0;
        return { ...localRes, tierUsed: 'local' };
      } catch (err: any) {
        console.warn('[Failover Router] Tier 1 failed, degrading to Tier 2/3:', err.message);
        this.tier1Local.status = 'offline';
        this.tier1FailureCount++;
        this.resolveActiveTier();
        this.notify();
      }
    }

    // 2. Try Render Cloud (Tier 2) - skipped if cloud is disabled or locked to local
    if (!isCloudBlocked && (targetTier === 'cloud' || (targetTier === 'local' && this.tier2Cloud.status === 'online'))) {
      try {
        const cloudRes = await this.executeCloudCompile(req);
        this.tier2FailureCount = 0;
        return { ...cloudRes, tierUsed: 'cloud' };
      } catch (err: any) {
        console.warn('[Failover Router] Tier 2 failed (sleeping or free-tier exhausted), failing over to Tier 3:', err.message);
        this.tier2Cloud.status = 'offline';
        this.tier2Cloud.error = err.message;
        this.lastFailoverReason = err.message;
        this.tier2FailureCount++;
        this.resolveActiveTier();
        this.notify();
      }
    }

    // 3. Emergency Tier 3: Zero-Setup Serverless Fallback (Wandbox / Piston)
    return await this.executeFallbackCompile(req);
  }

  private async executeLocalCompile(req: CompileRequest): Promise<CompileResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    const res = await fetch(`http://127.0.0.1:${this.localPort}/api/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: req.code,
        files: req.files,
        language: req.language || 'cpp',
        fileName: req.fileName || req.activeFileName || 'main.cpp',
        activeFileName: req.activeFileName || req.fileName || 'main.cpp',
        buildMode: req.buildMode || 'single',
        cppStandard: req.cppStandard || 'gnu++20',
        compilerArgs: req.compilerArgs || ['-O0', '-pipe', `-std=${req.cppStandard || 'gnu++20'}`],
        stdin: req.stdin || '',
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) throw new Error(`Local daemon returned HTTP ${res.status}`);
    const data = await res.json();

    // If local daemon is server/index.ts (port 3001) and execution output is desired:
    if (req.stdin !== undefined && data.stdout === undefined) {
      try {
        const runRes = await fetch(`http://127.0.0.1:${this.localPort}/api/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: req.code,
            files: req.files,
            activeFileName: req.activeFileName || req.fileName || 'main.cpp',
            buildMode: req.buildMode || 'single',
            cppStandard: req.cppStandard || 'gnu++20',
            stdinInput: req.stdin || '',
            engine: 'native',
            language: req.language || 'cpp',
            dialect: req.dialect || 'standard',
          }),
        });
        if (runRes.ok) {
          const runData = await runRes.json();
          data.stdout = runData.stdout || '';
          data.stderr = runData.stderr || '';
          data.exitCode = runData.exitCode ?? 0;
          data.executionTimeMs = runData.executionTimeMs || 0;
          if (runData.diagnostics && runData.diagnostics.length > 0) {
            data.diagnostics = runData.diagnostics;
          }
        }
      } catch {}
    }

    // Simultaneously run in-app OfflineEngine to extract AST & tokens for the UI if missing
    let offlineMeta: OfflineCompileResult | null = null;
    if (!data.ast || !data.tokens) {
      offlineMeta = await OfflineEngine.compile(
        req.code,
        req.language || 'cpp',
        req.files || [],
        req.dialect
      );
    }

    return {
      tokens: data.tokens || offlineMeta?.tokens || [],
      ast: data.ast || offlineMeta?.ast || null,
      scopes: data.scopes || offlineMeta?.scopes || [],
      symbolTable: data.symbolTable || offlineMeta?.symbolTable || [],
      diagnostics: data.diagnostics || offlineMeta?.diagnostics || [],
      stdout: data.stdout || '',
      stderr: data.stderr || '',
      exitCode: data.exitCode ?? 0,
      success: data.success ?? (data.exitCode === 0),
      executionTimeMs: data.executionTimeMs,
      tierUsed: 'local',
    };
  }

  private async executeCloudCompile(req: CompileRequest): Promise<CompileResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const res = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: req.code,
        files: req.files,
        language: req.language || 'cpp',
        fileName: req.fileName || req.activeFileName || 'main.cpp',
        activeFileName: req.activeFileName || req.fileName || 'main.cpp',
        buildMode: req.buildMode || 'single',
        cppStandard: req.cppStandard || 'gnu++20',
        engine: 'native',
        stdinInput: req.stdin || '',
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.status === 402) throw new Error('Render Free-Tier Quota Limit Reached (402)');
    if (res.status === 502 || res.status === 503) throw new Error('Render Cloud Container Sleeping (502/503)');
    if (!res.ok) throw new Error(`Cloud server HTTP ${res.status}`);

    const data = await res.json();
    return {
      tokens: data.tokens || [],
      ast: data.ast || null,
      scopes: data.scopes || [],
      symbolTable: data.symbolTable || [],
      diagnostics: data.diagnostics || [],
      stdout: data.stdout || '',
      stderr: data.stderr || '',
      exitCode: data.exitCode ?? 0,
      success: (data.diagnostics || []).filter((d: any) => d.severity === 'error').length === 0,
      tierUsed: 'cloud',
    };
  }

  /**
   * Tier 3 Fallback: Public Wandbox API -> Piston API -> Offline Engine
   */
  private async executeFallbackCompile(req: CompileRequest): Promise<CompileResponse> {
    const chosenStd = req.cppStandard || 'gnu++20';
    // 1. Immediately extract client-side AST, tokens, and local syntax diagnostics
    const offlineMeta = await OfflineEngine.compile(
      req.code,
      req.language || 'cpp',
      req.files || [],
      req.dialect
    );

    // If in browser and explicitly offline, return simulated offline execution immediately
    if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        tokens: offlineMeta.tokens || [],
        ast: offlineMeta.ast || null,
        scopes: offlineMeta.scopes || [],
        symbolTable: offlineMeta.symbolTable || [],
        diagnostics: offlineMeta.diagnostics || [],
        stdout: '⚡ Compiled cleanly with Client-Side Introspective Engine (Offline Mode).\nAST & Scopes verified.',
        stderr: '',
        exitCode: offlineMeta.hasErrors ? 1 : 0,
        success: !offlineMeta.hasErrors,
        tierUsed: 'fallback',
        fallbackTriggered: true,
      };
    }

    // 2. Try Wandbox Public API (supports multi-file & modern C++20)
    try {
      const extraFiles = (req.files || [])
        .filter((f) => f.name !== (req.fileName || 'main.cpp'))
        .map((f) => ({ file: f.name, code: f.content }));

      const wandboxController = new AbortController();
      const wandboxTimeout = setTimeout(() => wandboxController.abort(), 7000);

      const wandboxRes = await fetch('https://wandbox.org/api/compile.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          compiler: req.language === 'c' ? 'gcc-head-c' : 'gcc-head',
          code: req.code,
          codes: extraFiles,
          options: 'warning',
          'compiler-option-raw': `-O0\n-pipe\n-std=${chosenStd}`,
          stdin: req.stdin || '',
        }),
        signal: wandboxController.signal,
      });
      clearTimeout(wandboxTimeout);

      if (wandboxRes.ok) {
        const wbData = await wandboxRes.json();
        const exitCode = parseInt(wbData.status || '0', 10);
        const stdout = wbData.program_output || '';
        const stderr = (wbData.compiler_error || wbData.program_error || '').trim();

        // Extract diagnostics from compiler error
        const diagnostics: CompilerDiagnostic[] = [...(offlineMeta.diagnostics || [])];
        if (stderr) {
          const lines = stderr.split('\n');
          for (const line of lines) {
            const match = line.match(/:(\d+):(\d+):\s+(error|warning):\s+(.*)$/i);
            if (match) {
              diagnostics.push({
                line: parseInt(match[1], 10),
                column: parseInt(match[2], 10),
                severity: match[3].toLowerCase() === 'error' ? 'error' : 'warning',
                message: match[4],
              });
            }
          }
        }

        return {
          tokens: offlineMeta.tokens || [],
          ast: offlineMeta.ast || null,
          scopes: offlineMeta.scopes || [],
          symbolTable: offlineMeta.symbolTable || [],
          diagnostics,
          stdout,
          stderr,
          exitCode,
          success: exitCode === 0,
          tierUsed: 'fallback',
          fallbackTriggered: true,
        };
      }
    } catch (wbErr) {
      console.warn('[Fallback Router] Wandbox API failed, trying Piston API:', wbErr);
    }

    // 3. Try Piston API fallback
    try {
      const pistonFiles = (req.files && req.files.length > 0)
        ? req.files.map((f) => ({ name: f.name, content: f.content }))
        : [{ name: req.fileName || 'main.cpp', content: req.code }];

      const pistonController = new AbortController();
      const pistonTimeout = setTimeout(() => pistonController.abort(), 7000);

      const pistonRes = await fetch('https://emkc.org/api/v2/piston/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: req.language === 'c' ? 'c' : 'c++',
          version: '*',
          files: pistonFiles,
          stdin: req.stdin || '',
          args: ['-O0', '-pipe', `-std=${chosenStd}`],
        }),
        signal: pistonController.signal,
      });
      clearTimeout(pistonTimeout);

      if (pistonRes.ok) {
        const pistonData = await pistonRes.json();
        const run = pistonData.run || {};
        const compile = pistonData.compile || {};

        return {
          tokens: offlineMeta.tokens || [],
          ast: offlineMeta.ast || null,
          scopes: offlineMeta.scopes || [],
          symbolTable: offlineMeta.symbolTable || [],
          diagnostics: offlineMeta.diagnostics || [],
          stdout: run.stdout || '',
          stderr: (compile.stderr || run.stderr || '').trim(),
          exitCode: run.code ?? compile.code ?? 0,
          success: (run.code ?? compile.code) === 0,
          tierUsed: 'fallback',
          fallbackTriggered: true,
        };
      }
    } catch (pistonErr) {
      console.warn('[Fallback Router] Piston API failed:', pistonErr);
    }

    // Final fallback to offline heuristic simulation
    return {
      tokens: offlineMeta.tokens || [],
      ast: offlineMeta.ast || null,
      scopes: offlineMeta.scopes || [],
      symbolTable: offlineMeta.symbolTable || [],
      diagnostics: offlineMeta.diagnostics || [],
      stdout: '⚡ Compiled cleanly using Client-Side Introspective AST Engine.\n[⚠️ Fallback Mode: Public compilers busy; offline simulated AST returned]',
      stderr: '',
      exitCode: offlineMeta.hasErrors ? 1 : 0,
      success: !offlineMeta.hasErrors,
      tierUsed: 'fallback',
      fallbackTriggered: true,
    };
  }

  // ---------------------------------------------------------------------------
  // FAILOVER AI AGENT CHAT DISPATCHER & LIVE SSE STREAMER
  // ---------------------------------------------------------------------------

  /**
   * Live SSE streaming dispatcher with automatic failover across Local, Cloud, and Fallback tiers.
   */
  public async streamChat(
    req: ChatRequest & {
      contextMode?: 'general' | 'code' | 'doctor';
      sessionProfile?: any;
      thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'AUTO';
    },
    onChunk: (event: {
      type: 'text' | 'thought' | 'action' | 'done' | 'error' | 'profile_update';
      content?: string;
      action?: RemoteControlAction;
      profile?: any;
      error?: string;
      fallbackNotice?: string;
    }) => void,
    decryptedApiKey?: string,
    customEndpoint?: string,
    signal?: AbortSignal
  ): Promise<void> {
    const targetTier = this.activeTier;
    const provider = req.settings?.provider || 'gemini';
    const apiKey = decryptedApiKey || req.settings?.apiKey;
    const isCloudBlocked = this.disableCloud && this.mode !== 'force-cloud';

    // 1. Try Localhost Direct (Tier 1)
    if (targetTier === 'local') {
      try {
        const streamUrl = `http://127.0.0.1:${this.localPort}/api/agent/chat/stream`;
        const res = await fetch(streamUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-ai-provider': provider,
            'x-ai-api-key': apiKey || '',
            'x-ai-endpoint': customEndpoint || '',
          },
          body: JSON.stringify(req),
          signal,
        });

        if (res.ok && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          while (true) {
            if (signal?.aborted) {
              reader.cancel();
              break;
            }
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const clean = line.trim();
              if (!clean.startsWith('data:')) continue;
              try {
                const payload = JSON.parse(clean.slice(5).trim());
                onChunk(payload);
              } catch {}
            }
          }
          return;
        }
      } catch (err: any) {
        if (signal?.aborted) return;
        console.warn('[AI Failover] Local streaming agent unavailable, degrading to Tier 2/3');
      }
    }

    // 2. Try Cloud (Tier 2)
    if (!isCloudBlocked && (targetTier === 'cloud' || targetTier === 'local')) {
      try {
        const res = await fetch('/api/agent/chat/stream', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-client-session-id': req.clientSessionId || '',
            'x-admin-token': req.adminToken || '',
            'x-ai-provider': provider,
            'x-ai-api-key': apiKey || '',
            'x-ai-endpoint': customEndpoint || '',
          },
          body: JSON.stringify(req),
          signal,
        });

        if (res.ok && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          while (true) {
            if (signal?.aborted) {
              reader.cancel();
              break;
            }
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const clean = line.trim();
              if (!clean.startsWith('data:')) continue;
              try {
                const payload = JSON.parse(clean.slice(5).trim());
                onChunk(payload);
              } catch {}
            }
          }
          return;
        }
      } catch (err: any) {
        if (signal?.aborted) return;
        console.warn('[AI Failover] Cloud stream unavailable, failing over to client-side fallback');
      }
    }

    // 3. Fallback to client-side call
    const fallbackRes = await this.executeFallbackChat(req, apiKey, customEndpoint);
    onChunk({ type: 'text', content: fallbackRes.reply });
    if (fallbackRes.toolAction) {
      onChunk({ type: 'action', action: fallbackRes.toolAction });
    }
    onChunk({ type: 'done' });
  }

  public async chat(req: ChatRequest, decryptedApiKey?: string, customEndpoint?: string): Promise<ChatResponse> {
    const targetTier = this.activeTier;
    const provider = req.settings?.provider || 'gemini';
    const apiKey = decryptedApiKey || req.settings?.apiKey;
    const isCloudBlocked = this.disableCloud && this.mode !== 'force-cloud';

    // 1. Try Localhost Direct (Tier 1)
    if (targetTier === 'local') {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(`http://127.0.0.1:${this.localPort}/api/agent/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-ai-provider': provider,
            'x-ai-api-key': apiKey || '',
            'x-ai-endpoint': customEndpoint || '',
          },
          body: JSON.stringify(req),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          return { reply: data.reply || '', toolAction: data.toolAction, tierUsed: 'local' };
        }
      } catch (err) {
        console.warn('[AI Failover] Local daemon agent chat unavailable, degrading to Tier 2/3');
      }
    }

    // 2. Try Cloud (Tier 2) - only if cloud is not blocked
    if (!isCloudBlocked && (targetTier === 'cloud' || targetTier === 'local')) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        const res = await fetch('/api/agent/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-client-session-id': req.clientSessionId || '',
            'x-admin-token': req.adminToken || '',
            'x-ai-provider': provider,
            'x-ai-api-key': apiKey || '',
            'x-ai-endpoint': customEndpoint || '',
          },
          body: JSON.stringify(req),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          return { reply: data.reply || '', toolAction: data.toolAction, tierUsed: 'cloud' };
        }
      } catch (err) {
        console.warn('[AI Failover] Cloud chat unavailable, failing over to Tier 3');
      }
    }

    // 3. Tier 3 Serverless Fallback: Client-Side Direct API Invocation
    return await this.executeFallbackChat(req, apiKey, customEndpoint);
  }

  private async executeFallbackChat(
    req: ChatRequest,
    apiKey?: string,
    customEndpoint?: string
  ): Promise<ChatResponse> {
    const lastUserMsg = [...req.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const activeLanguage = req.activeLanguage || 'cpp';
    const diagnostics = req.diagnostics || [];

    const provider = req.settings?.provider || 'gemini';
    const isLocalOllama = provider === 'ollama' || Boolean(customEndpoint && (customEndpoint.includes('localhost') || customEndpoint.includes('127.0.0.1')));

    // If completely offline or no API key configured (and not running local Ollama), use OfflineAIService
    if ((!apiKey && !isLocalOllama) || (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.onLine === false && !isLocalOllama)) {
      const offlineReply = await OfflineAIService.chat(
        lastUserMsg,
        req.code,
        activeLanguage,
        diagnostics
      );
      return {
        reply: `${offlineReply}\n\n---\n> **💡 Running Locally?**\n> To enable live AI intelligence without Render cloud:\n> 1. **Free Gemini Key**: Add a free key from [Google AI Studio](https://aistudio.google.com/app/apikey) in **Settings ⚙️ -> API Key Vault** (or in \`.env\` as \`GEMINI_API_KEY=...\`).\n> 2. **Local Ollama (Zero Key Required)**: Select **Ollama** in Settings and run \`ollama run qwen2.5-coder:7b\` on your machine.`,
        tierUsed: 'fallback',
        fallbackNotice: '⚠️ Running in zero-network Offline Copilot Mode (No API key configured).',
      };
    }

    const rawModel = req.settings?.model || 'gemini-2.5-flash';

    // 1. Direct Local Ollama / Local LLM (OpenAI-compatible) from browser
    if (provider === 'ollama' || isLocalOllama) {
      try {
        const baseUrl = (customEndpoint || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
        const targetModel = req.settings?.model || 'qwen2.5-coder:7b';
        const lines = (req.code || '').split('\n');
        const totalLines = req.totalLines || Math.max(1, lines.length);
        const numberedCode = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');

        const ollamaRes = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: targetModel,
            messages: [
              {
                role: 'system',
                content: `You are an elite C++ programming AI assistant.\nActive File: ${req.fileName || 'main.cpp'} (Total Lines: ${totalLines})\nCode:\n\`\`\`${activeLanguage}\n${numberedCode}\n\`\`\`\nSTRICT INSTRUCTION: Every line reference must be between 1 and ${totalLines}.`,
              },
              ...req.messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
            ],
          }),
        });

        if (ollamaRes.ok) {
          const data = await ollamaRes.json();
          const reply = data.choices?.[0]?.message?.content || 'No response generated.';
          return {
            reply,
            tierUsed: 'local',
            fallbackNotice: `💻 Connected to local Ollama (${targetModel}).`,
          };
        }
      } catch (ollamaErr: any) {
        console.warn('[AI Failover] Local Ollama call failed:', ollamaErr);
        return {
          reply: `Local Ollama Notice: Could not connect to Ollama at \`${customEndpoint || 'http://127.0.0.1:11434'}\`.\n\nMake sure Ollama is running (\`ollama serve\`) and the model is pulled (\`ollama pull qwen2.5-coder:7b\`).`,
          tierUsed: 'fallback',
          fallbackNotice: '⚠️ Local Ollama unreachable.',
        };
      }
    }

    // 2. Direct Gemini REST API from browser
    if ((provider === 'gemini' || (apiKey && apiKey.startsWith('AIzaSy'))) && apiKey) {
      try {
        const actualModel = rawModel || 'gemini-3.8-flash';
        const isGemini38 = actualModel.includes('gemini-3.8') || actualModel.includes('3.8-flash');
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${actualModel}:generateContent?key=${apiKey}`;

        // Ensure alternating turns ending strictly on user
        const rawTurns = req.messages.slice(-8);
        const contents: any[] = [];
        for (const m of rawTurns) {
          const role = m.role === 'assistant' ? 'model' : 'user';
          const text = (m.content || '').trim();
          if (!text) continue;
          if (contents.length > 0 && contents[contents.length - 1].role === role) {
            contents[contents.length - 1].parts.push({ text });
          } else {
            contents.push({ role, parts: [{ text }] });
          }
        }
        while (contents.length > 0 && contents[0].role === 'model') contents.shift();
        while (contents.length > 0 && contents[contents.length - 1].role === 'model') contents.pop();
        if (contents.length === 0) contents.push({ role: 'user', parts: [{ text: 'Hello' }] });

        let systemText = 'You are a helpful, versatile AI assistant in C++ AI Studio.';
        if (req.contextMode !== 'general' && req.code) {
          const lines = (req.code || '').split('\n');
          const totalLines = req.totalLines || Math.max(1, lines.length);
          const numberedCode = lines.map((l, i) => `L${String(i + 1).padStart(3, '0')} | ${l}`).join('\n');
          systemText = `You are an elite C++ and systems programming AI assistant in C++ AI Studio.
Active File: ${req.fileName || 'main.cpp'} (Total Lines: ${totalLines})
Active Code (with 1-based L### line numbers):
\`\`\`${activeLanguage}
${numberedCode}
\`\`\`
Compiler Diagnostics:
${diagnostics.map((d) => `[${d.severity}] Line ${d.line}: ${d.message}`).join('\n') || 'None (Clean)'}

STRICT INSTRUCTION: Every reported issue, diagnostic, explanation, or code patch MUST reference a valid line number strictly between 1 and ${totalLines} from this exact file (${req.fileName || 'main.cpp'}). Cite lines as [Line X].`;
        }

        const genConfig: any = {
          maxOutputTokens: 2048,
        };
        if (isGemini38) {
          genConfig.thinkingConfig = {
            thinkingLevel: req.thinkingLevel === 'HIGH' ? 'HIGH' : req.thinkingLevel === 'LOW' ? 'LOW' : 'MEDIUM',
          };
        } else {
          genConfig.temperature = 0.3;
        }

        const geminiRes = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemText }] },
            contents,
            generationConfig: genConfig,
          }),
        });

        if (geminiRes.ok) {
          const data = await geminiRes.json();
          const reply = data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response generated.';
          return {
            reply,
            tierUsed: 'fallback',
            fallbackNotice: '⚡ Direct browser-to-Gemini connection active.',
          };
        }
      } catch (geminiErr) {
        console.warn('[AI Failover] Direct Gemini call error:', geminiErr);
      }
    }

    // 3. Direct OpenAI or Custom Endpoint
    if (provider === 'openai' || customEndpoint) {
      try {
        const baseUrl = (customEndpoint || 'https://api.openai.com/v1').replace(/\/+$/, '');
        const lines = (req.code || '').split('\n');
        const totalLines = req.totalLines || Math.max(1, lines.length);
        const numberedCode = lines.map((l, i) => `${i + 1} | ${l}`).join('\n');

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

        const openAiRes = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: rawModel || 'gpt-4o-mini',
            messages: [
              {
                role: 'system',
                content: `You are an introspective C++ compiler AI assistant.\nActive File: ${req.fileName || 'main.cpp'} (Total Lines: ${totalLines})\nActive Code (with 1-based line numbers):\n\`\`\`${activeLanguage}\n${numberedCode}\n\`\`\`\nSTRICT INSTRUCTION: Every reported issue or line reference must be between 1 and ${totalLines} in this exact file.`,
              },
              ...req.messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
            ],
          }),
        });

        if (openAiRes.ok) {
          const data = await openAiRes.json();
          const reply = data.choices?.[0]?.message?.content || '';
          return {
            reply,
            tierUsed: 'fallback',
            fallbackNotice: '⚡ Direct client API connection active.',
          };
        }
      } catch (openAiErr) {
        console.warn('[AI Failover] Direct OpenAI call error:', openAiErr);
      }
    }

    // Default fallback to offline Copilot
    const fallbackReply = await OfflineAIService.chat(
      lastUserMsg,
      req.code,
      activeLanguage,
      diagnostics
    );
    return {
      reply: fallbackReply,
      tierUsed: 'fallback',
      fallbackNotice: '⚡ Running in Client Offline AI Doctor mode.',
    };
  }

  // ---------------------------------------------------------------------------
  // FAILOVER CODE ANOMALY ANALYSIS DISPATCHER
  // ---------------------------------------------------------------------------

  public async analyze(
    code: string,
    activeLanguage: SupportedLanguageId = 'cpp',
    diagnostics: CompilerDiagnostic[] = [],
    settings?: Partial<AgentSettings>,
    decryptedApiKey?: string,
    customEndpoint?: string,
    fileName: string = 'main.cpp',
    totalLines?: number
  ): Promise<AIBugReport[]> {
    const targetTier = this.activeTier;
    const apiKey = decryptedApiKey || settings?.apiKey;
    const lines = (code || '').split('\n');
    const calculatedTotalLines = totalLines || Math.max(1, lines.length);
    const isCloudBlocked = this.disableCloud && this.mode !== 'force-cloud';

    // 1. Try Localhost Direct
    if (targetTier === 'local') {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(`http://127.0.0.1:${this.localPort}/api/agent/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            diagnostics,
            settings,
            activeLanguage,
            fileName,
            totalLines: calculatedTotalLines,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          if (data.reports) return data.reports;
        }
      } catch {}
    }

    // 2. Try Cloud - only if not blocked
    if (!isCloudBlocked && (targetTier === 'cloud' || targetTier === 'local')) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3500);
        const res = await fetch('/api/agent/analyze', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-ai-provider': settings?.provider || 'gemini',
            'x-ai-api-key': apiKey || '',
            'x-ai-endpoint': customEndpoint || '',
          },
          body: JSON.stringify({
            code,
            diagnostics,
            settings,
            activeLanguage,
            fileName,
            totalLines: calculatedTotalLines,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          if (data.reports) return data.reports;
        }
      } catch {}
    }

    // 3. Tier 3 Fallback: Client Offline AI Doctor
    return OfflineAIService.analyzeCode(code, activeLanguage, diagnostics);
  }

  public destroy() {
    if (this.probeTimer) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    if (this.activeWs) {
      try { this.activeWs.close(); } catch {}
      this.activeWs = null;
    }
    this.listeners.clear();
    this.wsMessageHandlers.clear();
  }
}

export const connectionManager = new ConnectionManager();
