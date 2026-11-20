import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Play,
  Save,
  Cpu,
  Layers,
  Sparkles,
  Download,
  Terminal as TerminalIcon,
  Network,
  Bug,
  CheckCircle,
  FolderClosed,
  Settings as SettingsIcon,
  Maximize2,
  Minimize2,
  Wifi,
  WifiOff,
  ChevronRight,
  FileCode,
  Radio,
  Bot,
  Shield,
  ShieldAlert,
  FastForward,
  Activity,
  X,
  Check,
  AlertTriangle,
  RotateCcw,
  Share2,
} from 'lucide-react';

import { CodeEditor } from './components/editor/CodeEditor';
import { FileExplorer } from './components/file-tree/FileExplorer';
import { TerminalConsole } from './components/terminal/TerminalConsole';
import { CompilerInspector } from './components/compiler-view/CompilerInspector';
import { MemoryInspector } from './components/debugger/MemoryInspector';
import { AIAgentPanel } from './components/agent-panel/AIAgentPanel';
import { SettingsModal } from './components/settings/SettingsModal';
import { LiquidGlassPreflight } from './components/preflight/LiquidGlassPreflight';
import { PerspectiveTunnel } from './components/tunnel/PerspectiveTunnel';
import { EmptyWorkspaceCard } from './components/welcome/EmptyWorkspaceCard';
import { LocalBridgeModal } from './components/bridge/LocalBridgeModal';
import { LiquidNavbar } from './components/navbar/LiquidNavbar';
import { NewFileModal } from './components/modals/NewFileModal';
import { UnifiedDockHeader, DockTab } from './components/terminal/UnifiedDockHeader';
import { CommandPalette } from './components/common/CommandPalette';
import { ResizableSplitter } from './components/common/ResizableSplitter';
import { Toaster, toast } from 'sonner';
import { networkManager } from './services/networkManager';
import { connectionManager } from './services/connectionManager';
import { OfflineEngine } from './services/offlineEngine';
import { OfflineAIService } from './services/offlineAIService';
import { usePerformanceMonitor } from './hooks/usePerformanceMonitor';

import {
  ProjectFile,
  CompilerDiagnostic,
  Token,
  ASTNode,
  ScopeInfo,
  SymbolEntry,
  ExecutionResult,
  AIBugReport,
  AgentSettings,
  ChatMessage,
  ChatAttachment,
  RemoteControlAction,
  ExecutionStepSnapshot,
  UserAITier,
  SupportedLanguageId,
  PseudocodeDialectId,
  GrammarCheckResult,
  ChatThread,
  ThinkingLevelOverride,
} from './types';
import { ThreadStorageService } from './services/threadStorage';
import { resolveContextMode } from './utils/editorContext';
import {
  detectLanguageFromFilename,
  detectCodeLanguage,
  getLanguageDefinition,
  POLYGLOT_STARTERS,
  resolveTargetFileInfo,
} from './config/languages';
import {
  decryptSecret,
  loadVaultConfig,
  saveVaultConfig,
  getNextApiKey,
  markKeyRateLimited,
} from './utils/cryptoVault';
import {
  openFilesWithUniversalPicker,
  openFolderWithUniversalPicker,
  saveDirectToDisk,
  exportFileUniversal,
  downloadFileDirect,
  exportCodeAsPdf,
  exportCodeAsDocx,
  exportCodeAsDoc,
  printCodeFormatted,
  saveWorkspaceCache,
  loadWorkspaceCache,
  saveCodeFolderUniversal,
  downloadFolderAsZip,
} from './utils/fileSystem';
import { runHeuristicGrammarCheck } from './utils/grammarChecker';
import { getStoredTheme, applyTheme, toggleTheme, StudioTheme } from './utils/theme';
import { parseStreamPayload } from './utils/streamParser';
import { getLiveEditorContext } from './utils/editorContext';

interface StudioLayoutConfig {
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
}

const LAYOUT_STORAGE_KEY = 'cpp_studio_layout_v4';

const DEFAULT_LAYOUT: StudioLayoutConfig = {
  leftWidth: 240,
  rightWidth: 340,
  bottomHeight: 220,
};

function loadStoredLayout(): StudioLayoutConfig {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw);
    const leftWidth = Number.isFinite(parsed?.leftWidth)
      ? Math.max(200, Math.min(420, parsed.leftWidth))
      : DEFAULT_LAYOUT.leftWidth;
    const rightWidth = Number.isFinite(parsed?.rightWidth)
      ? Math.max(300, Math.min(520, parsed.rightWidth))
      : DEFAULT_LAYOUT.rightWidth;
    const bottomHeight = Number.isFinite(parsed?.bottomHeight)
      ? Math.max(140, Math.min(500, parsed.bottomHeight))
      : DEFAULT_LAYOUT.bottomHeight;
    return { leftWidth, rightWidth, bottomHeight };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export const App: React.FC = () => {
  // Theme state
  const [theme, setThemeState] = useState<StudioTheme>(getStoredTheme);

  const handleToggleTheme = () => {
    const next = toggleTheme();
    setThemeState(next);
  };

  useEffect(() => {
    applyTheme(theme);
    const handleThemeChange = (e: any) => {
      if (e.detail && (e.detail === 'dark' || e.detail === 'light')) {
        setThemeState(e.detail);
      }
    };
    window.addEventListener('cpp_studio_theme_changed', handleThemeChange);
    return () => window.removeEventListener('cpp_studio_theme_changed', handleThemeChange);
  }, [theme]);

  // Preflight & 3D Perspective Tunnel Hero Lifecycle
  // Preflight loading screen diagnostics ALWAYS run on startup to audit services & compiler readiness.
  // The 3D scroll mini-game is bypassed if auto-skip is enabled (defaults to true so developers jump straight to code).
  const isAutoSkipMiniGameEnabled = () => {
    try {
      const minigame = localStorage.getItem('cpp_ide_auto_skip_minigame');
      const intro = localStorage.getItem('cpp_ide_auto_skip_intro');
      if (minigame !== null) {
        try {
          const parsed = JSON.parse(minigame);
          if (typeof parsed === 'boolean') return parsed;
        } catch {
          return minigame === 'true';
        }
      }
      if (intro !== null) {
        try {
          const parsed = JSON.parse(intro);
          if (typeof parsed === 'boolean') return parsed;
        } catch {
          return intro === 'true';
        }
      }
      return true; // Default to true: bypass scroll mini-game directly into workspace
    } catch {
      return true;
    }
  };

  const [preflightPassed, setPreflightPassed] = useState<boolean>(false);
  const [tunnelCompleted, setTunnelCompleted] = useState<boolean>(isAutoSkipMiniGameEnabled);

  useEffect(() => {
    const handleSkipChanged = (e: any) => {
      // If skip is requested, mark tunnel completed immediately
      if (e.detail === true) {
        setTunnelCompleted(true);
      }
      // CRITICAL: Never set tunnelCompleted to false during an active session!
      // The tunnel is strictly an intro screen; changing settings or saving API keys
      // while inside the IDE must never trigger or relaunch the scrolling mini-game.
    };
    window.addEventListener('cpp_ide_auto_skip_minigame_changed', handleSkipChanged);
    window.addEventListener('cpp_ide_auto_skip_intro_changed', handleSkipChanged);
    return () => {
      window.removeEventListener('cpp_ide_auto_skip_minigame_changed', handleSkipChanged);
      window.removeEventListener('cpp_ide_auto_skip_intro_changed', handleSkipChanged);
    };
  }, []);

  // Performance Monitor & Adaptive FPS Governor (Module 2)
  const { fps, isPerformanceMode } = usePerformanceMonitor(48);

  // Workspace & Files (Module 1 Clean-Slate Workspace: zero preloaded files)
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [activeFileId, setActiveFileId] = useState<string>('');
  const [activeCode, setActiveCode] = useState<string>('');
  const [showFileExplorer, setShowFileExplorer] = useState<boolean>(true);
  const [showAgentPanel, setShowAgentPanel] = useState<boolean>(true);
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isNewFileModalOpen, setIsNewFileModalOpen] = useState<boolean>(false);

  // Responsive Viewport Tracking (Desktop >=1024, Tablet 768-1023, Mobile <768)
  const [windowWidth, setWindowWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200
  );
  const [mobileTab, setMobileTab] = useState<'editor' | 'output' | 'ai' | 'files'>('editor');

  // Dismiss virtual keyboard on mobile whenever tabs switch (e.g. code tab, output tab, files, ai)
  useEffect(() => {
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [mobileTab]);

  useEffect(() => {
    const handleWinResize = () => {
      setWindowWidth(window.innerWidth);
    };
    window.addEventListener('resize', handleWinResize);
    window.addEventListener('orientationchange', handleWinResize);
    return () => {
      window.removeEventListener('resize', handleWinResize);
      window.removeEventListener('orientationchange', handleWinResize);
    };
  }, []);

  const isMobile = windowWidth < 768;
  const isTablet = windowWidth >= 768 && windowWidth < 1024;

  // Reverse WebSocket Bridge & Local File System Access state (Module 2)
  const [isBridgeModalOpen, setIsBridgeModalOpen] = useState<boolean>(false);
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [storageMode, setStorageMode] = useState<'cloud' | 'local_fs' | 'bridge'>('cloud');

  // Admin & Secret Passphrase Challenge State
  const [adminToken, setAdminToken] = useState<string>(() => {
    try {
      return localStorage.getItem('cpp_ide_admin_token') || '';
    } catch {
      return '';
    }
  });
  const hasServerAdminAccess = Boolean(adminToken);

  const clientSessionId = useMemo(() => {
    try {
      let sid = sessionStorage.getItem('cpp_client_session_id');
      if (!sid) {
        sid = `cs_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        sessionStorage.setItem('cpp_client_session_id', sid);
      }
      return sid;
    } catch {
      return 'fallback_session';
    }
  }, []);

  // Polyglot Language & Compiler State
  const [language, setLanguage] = useState<SupportedLanguageId>('cpp');
  const [dialect, setDialect] = useState<PseudocodeDialectId>('universal');
  const [autoOutput, setAutoOutput] = useState<boolean>(true);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);

  // C++ Build Scope: 'single' (active file only) vs 'multi' (all workspace files)
  const [buildMode, setBuildMode] = useState<'single' | 'multi'>(() => {
    try {
      const saved = localStorage.getItem('cpp_ide_build_mode');
      return saved === 'multi' || saved === 'single' ? saved : 'single';
    } catch {
      return 'single';
    }
  });

  const handleToggleBuildMode = useCallback((mode: 'single' | 'multi') => {
    setBuildMode(mode);
    try {
      localStorage.setItem('cpp_ide_build_mode', mode);
    } catch {}
  }, []);

  // Grammar Checker 💀 State & Polyglot Agent Tab Sync
  const [grammarResult, setGrammarResult] = useState<GrammarCheckResult | null>(null);
  const [isGrammarChecking, setIsGrammarChecking] = useState<boolean>(false);
  const [agentPanelTab, setAgentPanelTab] = useState<'chat' | 'doctor' | 'grammar'>('chat');

  // Content-Mismatch Guard: detect language from code & filename if not switched
  const effectiveLanguage = useMemo(() => {
    return detectCodeLanguage(activeCode, activeFileId, language);
  }, [activeCode, activeFileId, language]);

  const languageRef = useRef<SupportedLanguageId>(effectiveLanguage);
  useEffect(() => {
    languageRef.current = effectiveLanguage;
  }, [effectiveLanguage]);

  // Global Command Palette Hotkey (Ctrl+Shift+P / Ctrl+K)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'k' || (e.shiftKey && e.key.toLowerCase() === 'p'))) {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Compiler & Runtime
  const [engine, setEngine] = useState<'introspective' | 'native'>('introspective');
  const [cppStandard, setCppStandard] = useState<string>('gnu++20');
  const [diagnostics, setDiagnostics] = useState<CompilerDiagnostic[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [ast, setAst] = useState<ASTNode | null>(null);
  const [scopes, setScopes] = useState<ScopeInfo[]>([]);
  const [symbolTable, setSymbolTable] = useState<SymbolEntry[]>([]);
  const [executionResult, setExecutionResult] = useState<ExecutionResult | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [stdinInput, setStdinInput] = useState<string>('');
  const [activeStepLine, setActiveStepLine] = useState<number | null>(null);
  const [activeStepSnapshot, setActiveStepSnapshot] = useState<ExecutionStepSnapshot | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState<number>(0);

  // Resizable split-pane dimensions (persisted with cpp_studio_layout_v4)
  const [fileTreeWidth, setFileTreeWidth] = useState<number>(() => loadStoredLayout().leftWidth);
  const [agentPanelWidth, setAgentPanelWidth] = useState<number>(() => loadStoredLayout().rightWidth);
  const [bottomDockHeight, setBottomDockHeight] = useState<number>(() => loadStoredLayout().bottomHeight);

  // Sync to localStorage & purge legacy layout keys
  useEffect(() => {
    try {
      localStorage.removeItem('cpp_studio_layout_v1');
      localStorage.removeItem('cpp_studio_layout_v2');
      localStorage.removeItem('cpp_studio_layout_v3');
      localStorage.removeItem('react-resizable-panels:cpp-studio-h-panels');
      localStorage.removeItem('react-resizable-panels:cpp-studio-v-panels');
      localStorage.setItem(
        LAYOUT_STORAGE_KEY,
        JSON.stringify({
          leftWidth: Math.max(200, Math.min(420, fileTreeWidth)),
          rightWidth: Math.max(300, Math.min(520, agentPanelWidth)),
          bottomHeight: Math.max(140, Math.min(500, bottomDockHeight)),
        })
      );
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, [fileTreeWidth, agentPanelWidth, bottomDockHeight]);

  // Bottom Dock Tab & Utilities
  const [bottomTab, setBottomTab] = useState<DockTab>('console');
  const [showStdinDrawer, setShowStdinDrawer] = useState<boolean>(false);
  const [showWarpCli, setShowWarpCli] = useState<boolean>(false);
  const [isOutputCopied, setIsOutputCopied] = useState<boolean>(false);

  // Quick Template Loader
  const handleSelectTemplate = (templateCode: string, name: string) => {
    setActiveCode(templateCode);
    setSaveStatus('unsaved');
    setRemoteActionBanner(`Loaded "${name}" starter template`);
    setTimeout(() => setRemoteActionBanner(null), 3000);
    setTimeout(() => {
      handleCompile(templateCode);
      handleAnalyze(templateCode);
    }, 200);
  };

  // Copy Output to Clipboard
  const handleCopyConsoleOutput = () => {
    const text = executionResult?.stdout || '';
    if (text) {
      navigator.clipboard.writeText(text);
      setIsOutputCopied(true);
      setTimeout(() => setIsOutputCopied(false), 2000);
    }
  };

  // AI Agent & Reports
  const [bugReports, setBugReports] = useState<AIBugReport[]>([]);
  const [selectedBugReport, setSelectedBugReport] = useState<AIBugReport | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);

  // Persistent Multi-Thread Conversation Store
  const [threads, setThreads] = useState<ChatThread[]>(() => {
    const loaded = ThreadStorageService.loadThreads();
    if (loaded.length > 0) return loaded;
    const initial = ThreadStorageService.createThread('Welcome & Exploration', 'general', 'gemini-3.8-flash');
    return [initial];
  });
  const [activeThreadId, setActiveThreadId] = useState<string>(() => {
    return ThreadStorageService.getActiveThreadId() || threads[0]?.id || '';
  });
  const activeThreadIdRef = useRef<string>(activeThreadId);
  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const activeThread = useMemo(() => {
    return threads.find((t) => t.id === activeThreadId) || threads[0] || null;
  }, [threads, activeThreadId]);

  const chatMessages = useMemo(() => {
    return activeThread?.messages || [];
  }, [activeThread]);

  const setChatMessages = useCallback((updater: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => {
    setThreads((prevThreads) => {
      const curActiveId = activeThreadIdRef.current || prevThreads[0]?.id;
      return prevThreads.map((t) => {
        if (t.id === curActiveId) {
          const nextMsgs = typeof updater === 'function' ? updater(t.messages) : updater;
          return { ...t, messages: nextMsgs, updatedAt: Date.now() };
        }
        return t;
      });
    });
  }, []);

  // Save threads to localStorage on update
  useEffect(() => {
    ThreadStorageService.saveThreads(threads);
  }, [threads]);

  // Agent Settings with Encrypted Vault (Default: Gemini 3.8 Flash Flagship)
  const [agentSettings, setAgentSettings] = useState<AgentSettings>({
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    watchMode: true,
    debounceMs: 600,
    remoteControlEnabled: false,
    autoSkipIntro: true,
  });

  const [thinkingLevelOverride, setThinkingLevelOverride] = useState<ThinkingLevelOverride>(() => {
    return ThreadStorageService.loadPreferences().thinkingLevelOverride || 'AUTO';
  });

  const handleUpdateThinkingLevel = useCallback((level: ThinkingLevelOverride) => {
    setThinkingLevelOverride(level);
    ThreadStorageService.savePreferences({
      ...ThreadStorageService.loadPreferences(),
      thinkingLevelOverride: level,
    });
  }, []);

  const handleCreateThread = useCallback((title?: string, mode: 'general' | 'code' | 'doctor' = 'general') => {
    const newThread = ThreadStorageService.createThread(title, mode, agentSettings.model || 'gemini-3.8-flash');
    setThreads((prev) => [newThread, ...prev]);
    setActiveThreadId(newThread.id);
  }, [agentSettings.model]);

  const handleSwitchThread = useCallback((id: string) => {
    setActiveThreadId(id);
    ThreadStorageService.setActiveThreadId(id);
  }, []);

  const handleDeleteThread = useCallback((id: string) => {
    const remaining = ThreadStorageService.deleteThread(id);
    setThreads(remaining.length > 0 ? remaining : [ThreadStorageService.createThread('New Conversation', 'general', agentSettings.model || 'gemini-3.8-flash')]);
    const nextActive = ThreadStorageService.getActiveThreadId() || remaining[0]?.id || '';
    setActiveThreadId(nextActive);
  }, [agentSettings.model]);

  const handleRenameThread = useCallback((id: string, newTitle: string) => {
    setThreads((prev) =>
      prev.map((t) => (t.id === id ? { ...t, title: newTitle, updatedAt: Date.now() } : t))
    );
  }, []);

  const handleClearChat = useCallback(() => {
    setChatMessages([]);
  }, [setChatMessages]);

  const [isChatLoading, setIsChatLoading] = useState<boolean>(false);
  const chatAbortControllerRef = useRef<AbortController | null>(null);

  const handleStopStreaming = useCallback(() => {
    if (chatAbortControllerRef.current) {
      chatAbortControllerRef.current.abort();
      chatAbortControllerRef.current = null;
    }
    setIsChatLoading(false);
    setChatMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
    );
    toast.info('AI generation stopped');
  }, [setChatMessages]);

  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');

  // Gemini Live Voice & Remote Control
  const [isLiveVoiceActive, setIsLiveVoiceActive] = useState<boolean>(false);
  const [isRemoteControlGranted, setIsRemoteControlGranted] = useState<boolean>(false);
  const [isRemoteControlActive, setIsRemoteControlActive] = useState<boolean>(false);
  const [remoteControlStatus, setRemoteControlStatus] = useState<'idle' | 'analyzing' | 'editing' | 'compiling' | 'auto_healing'>('idle');
  const [remoteTargetFile, setRemoteTargetFile] = useState<string>('');
  const autoHealAttemptsRef = useRef<number>(0);
  const isRemoteControlAbortedRef = useRef<boolean>(false);
  const monacoEditorRef = useRef<any>(null);
  const [showConsentModal, setShowConsentModal] = useState<boolean>(false);
  const [remoteActionBanner, setRemoteActionBanner] = useState<string | null>(null);
  const executeRemoteActionRef = useRef<((action: RemoteControlAction) => Promise<void>) | null>(null);
  const lastAutoFixKeyRef = useRef<string>('');
  const lastAutoFixTimeRef = useRef<number>(0);

  // WebSocket Connection State
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline'>('reconnecting');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<any>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const lastNotifiedOnlineRef = useRef<boolean | null>(null);

  const debounceTimerRef = useRef<any>(null);

  // Load Saved Settings from localStorage on Mount & clean up deprecated models
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cpp_studio_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          !parsed.model ||
          parsed.model.includes('1.5') ||
          parsed.model.includes('2.0') ||
          parsed.model.includes('2.5')
        ) {
          parsed.model = 'gemini-3.8-flash';
        }
        setAgentSettings((prev) => ({ ...prev, ...parsed }));
      }
    } catch {
      // ignore
    }
  }, []);

  // Secure WebSocket Connection with Multi-Tier Failover Auto-Reconnect
  const connectWebSocket = useCallback(() => {
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const wsUrl = connectionManager.getWebSocketUrl();
      if (!wsUrl) {
        setWsStatus('offline');
        return;
      }

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsStatus('connected');
        reconnectAttemptsRef.current = 0;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'watch_result') {
            // Guard against stale response from previous language
            if (msg.language && msg.language !== languageRef.current) {
              return;
            }
            if (msg.diagnostics) setDiagnostics(msg.diagnostics);
            if (msg.reports) {
              setBugReports(msg.reports);
              // Autonomous Immediate Auto-Fix via WS
              const isRemoteEnabled = (isRemoteControlGranted || isRemoteControlActive) && !isRemoteControlAbortedRef.current;
              if (isRemoteEnabled && msg.reports.length > 0) {
                const actionable = msg.reports.find(
                  (r: AIBugReport) => r.replacementCode && (r.severity === 'critical' || r.severity === 'warning')
                );
                if (actionable && actionable.replacementCode) {
                  const fixKey = `${actionable.id}:${actionable.lineStart}:${actionable.replacementCode}`;
                  const now = Date.now();
                  if (lastAutoFixKeyRef.current !== fixKey || (now - lastAutoFixTimeRef.current) > 3000) {
                    lastAutoFixKeyRef.current = fixKey;
                    lastAutoFixTimeRef.current = now;
                    if (executeRemoteActionRef.current) {
                      executeRemoteActionRef.current({
                        type: 'edit',
                        fileName: activeFileId || 'main.cpp',
                        startLine: actionable.lineStart,
                        endLine: actionable.lineEnd || actionable.lineStart,
                        replacementCode: actionable.replacementCode,
                        explanation: actionable.suggestion || actionable.explanation || 'Auto-fixed syntax error',
                      });
                      toast.success(`🤖 AI Doctor auto-fixed ${actionable.title || 'syntax error'} on line ${actionable.lineStart}`);
                    }
                  }
                }
              }
            }
            setIsAnalyzing(false);
          }
        } catch (err) {
          console.error('[WS Parse Error]:', err);
        }
      };

      ws.onclose = () => {
        setWsStatus('reconnecting');
        wsRef.current = null;
        const delay = Math.min(1000 * Math.pow(1.5, reconnectAttemptsRef.current), 10000);
        reconnectAttemptsRef.current++;
        reconnectTimeoutRef.current = setTimeout(connectWebSocket, delay);
      };

      ws.onerror = () => {
        setWsStatus('offline');
        ws.close();
      };
    } catch (err) {
      console.warn('[WS Init Exception]:', err);
      setWsStatus('offline');
    }
  }, []);

  useEffect(() => {
    connectWebSocket();
    return () => {
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [connectWebSocket]);

  // Dynamic Online/Offline Network Status Listener & Notifications (Strictly transition-based to prevent popup spam)
  useEffect(() => {
    const unsubscribe = networkManager.subscribe((status) => {
      if (lastNotifiedOnlineRef.current === null) {
        lastNotifiedOnlineRef.current = status.isOnline;
        return; // Initial mount, quiet
      }
      if (lastNotifiedOnlineRef.current === status.isOnline) {
        return; // No state change, skip completely
      }
      lastNotifiedOnlineRef.current = status.isOnline;

      if (status.isOnline) {
        toast.success('🟢 Online Mode Connected', { id: 'network-status', duration: 2500 });
        connectWebSocket();
      } else {
        toast.info('⚡ Offline Mode Active (Local C++ VM)', { id: 'network-status', duration: 2500 });
      }
    });

    const unsubscribeConn = connectionManager.subscribe((connState) => {
      const activeUrl = connectionManager.getWebSocketUrl();
      if (wsRef.current && activeUrl && wsRef.current.url !== activeUrl) {
        try { wsRef.current.close(); } catch {}
        wsRef.current = null;
        connectWebSocket();
      }
    });

    return () => {
      unsubscribe();
      unsubscribeConn();
    };
  }, [connectWebSocket]);

  // Load Workspace Files or Instant Shared Code from URL hash (#code=...) on Mount
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#code=')) {
      try {
        const rawHash = window.location.hash.slice(6);
        const decoded = decodeURIComponent(escape(atob(decodeURIComponent(rawHash))));
        if (decoded && decoded.trim()) {
          const sharedFile: ProjectFile = {
            id: 'main.cpp',
            name: 'main.cpp',
            content: decoded,
            isDirty: false,
          };
          setFiles([sharedFile]);
          setActiveFileId('main.cpp');
          setActiveCode(decoded);
          setRemoteActionBanner('Loaded shared C++ code from URL hash');
          setTimeout(() => setRemoteActionBanner(null), 3000);
          return;
        }
      } catch (err) {
        console.warn('Failed to parse URL hash code:', err);
      }
    }

    fetch('/api/workspace/files')
      .then((res) => res.json())
      .then((data) => {
        if (data.files && data.files.length > 0) {
          setFiles(data.files);
          setActiveFileId(data.files[0].id);
          setActiveCode(data.files[0].content);
          const detected = detectLanguageFromFilename(data.files[0].name || data.files[0].id);
          setLanguage(detected);
        } else {
          // If server returned no files, restore from client universal cache (Brave/Firefox/offline)
          const cached = loadWorkspaceCache();
          if (cached && cached.length > 0) {
            setFiles(cached);
            setActiveFileId(cached[0].id);
            setActiveCode(cached[0].content);
            const detected = detectLanguageFromFilename(cached[0].name || cached[0].id);
            setLanguage(detected);
            setStorageMode('local_fs');
          } else {
            // Explicit clean slate: show empty workspace welcome card
            setFiles([]);
            setActiveFileId('');
            setActiveCode('');
          }
        }
      })
      .catch((err) => {
        console.error('Failed to load workspace files from server:', err);
        const cached = loadWorkspaceCache();
        if (cached && cached.length > 0) {
          setFiles(cached);
          setActiveFileId(cached[0].id);
          setActiveCode(cached[0].content);
          const detected = detectLanguageFromFilename(cached[0].name || cached[0].id);
          setLanguage(detected);
          setStorageMode('local_fs');
        } else {
          setFiles([]);
          setActiveFileId('');
          setActiveCode('');
        }
      });
  }, []);

  // Keyboard shortcut for Zen Mode (Ctrl+\), Esc to cancel Remote Control, and Ctrl+S to save
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveFile();
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setIsNewFileModalOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenLocalFolder();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsBridgeModalOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setShowFileExplorer((prev) => !prev);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        toggleZenMode();
      }
      if (e.key === 'Escape' && isRemoteControlGranted) {
        setIsRemoteControlGranted(false);
        setRemoteActionBanner('Agent Remote Control revoked via Esc');
        setTimeout(() => setRemoteActionBanner(null), 3000);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zenMode, isRemoteControlGranted, activeFileId, activeCode, files]);

  const toggleZenMode = () => {
    if (zenMode) {
      setShowFileExplorer(true);
      setShowAgentPanel(true);
      setZenMode(false);
    } else {
      setShowFileExplorer(false);
      setShowAgentPanel(false);
      setZenMode(true);
    }
  };

  // Helper to fetch decrypted API key, rotating key index, and custom endpoint from Non-Extractable Web Crypto Vault
  const getCredentialsForProvider = async (
    prov: string
  ): Promise<{ apiKey: string; customEndpoint?: string; selectedTier?: UserAITier }> => {
    // 1. Try Hardware Non-Extractable Vault v2 first
    try {
      const vault = await loadVaultConfig();
      if (vault && vault.apiKeys && vault.apiKeys.length > 0) {
        const rotated = getNextApiKey(vault.apiKeys);
        return {
          apiKey: rotated.key,
          customEndpoint: vault.customEndpoint || agentSettings.customEndpoint || '',
          selectedTier: vault.selectedTier || agentSettings.selectedTier || 'auto',
        };
      }
    } catch (err) {
      console.warn('Failed to load credentials from v2 vault:', err);
    }

    // 2. Fallback to single-key encrypted legacy storage
    const encKey = localStorage.getItem(`cpp_studio_key_${prov}`);
    const key = encKey ? await decryptSecret(encKey) : agentSettings.apiKey || '';

    const encEp = localStorage.getItem(`cpp_studio_endpoint_${prov}`);
    const customEndpoint = encEp ? await decryptSecret(encEp) : agentSettings.customEndpoint || '';

    return {
      apiKey: key,
      customEndpoint,
      selectedTier: agentSettings.selectedTier || 'auto',
    };
  };

  // Select File with Language Auto-Detection
  const handleSelectFile = (file: ProjectFile) => {
    if (activeFileId && activeCode) {
      const current = files.find((f) => f.id === activeFileId);
      if (current?.fileHandle && 'createWritable' in current.fileHandle) {
        saveDirectToDisk(current.fileHandle, activeCode).catch(() => {});
      }
      setFiles((prev) => {
        const updated = prev.map((f) =>
          f.id === activeFileId ? { ...f, isDirty: false, content: activeCode } : f
        );
        saveWorkspaceCache(updated);
        return updated;
      });
      fetch('/api/workspace/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: activeFileId, content: activeCode }),
      }).catch(() => {});
    }
    setActiveFileId(file.id);
    setActiveCode(file.content);
    setExecutionResult(null);
    setActiveStepLine(null);
    setDiagnostics([]); // Immediately clear diagnostics from previous file
    setBugReports([]);
    setSelectedBugReport(null);

    // Auto-detect and switch compiler/language based on extension
    const detected = detectLanguageFromFilename(file.name || file.id);
    setLanguage(detected);

    setTimeout(() => {
      handleCompile(file.content);
      handleAnalyze(file.content, []);
    }, 50);
  };

  // Switch Language directly (from Dropdown or Command Palette)
  const handleLanguageChange = (newLang: SupportedLanguageId) => {
    setLanguage(newLang);
    setDiagnostics([]); // Immediately clear diagnostics from previous language
    setBugReports([]);

    // Default filenames per language
    const defaultFileMap: Record<SupportedLanguageId, string> = {
      cpp: 'main.cpp',
      c: 'main.c',
      python: 'main.py',
      pseudocode: 'main.pseudo',
      java: 'Main.java',
      javascript: 'index.js',
      typescript: 'index.ts',
      rust: 'main.rs',
      go: 'main.go',
      csharp: 'Program.cs',
      kotlin: 'Main.kt',
      swift: 'main.swift',
      sql: 'query.sql',
      r: 'script.r',
      bash: 'script.sh',
      php: 'index.php',
      ruby: 'main.rb',
    };

    const targetFileName = defaultFileMap[newLang] || `main.${newLang}`;
    const defaultNames = [
      'main.cpp', 'main.c', 'main.py', 'main.pseudo', 'Main.java',
      'index.js', 'index.ts', 'main.rs', 'main.go', 'Program.cs'
    ];

    if (activeFileId && defaultNames.includes(activeFileId)) {
      setFiles((prev) =>
        prev.map((f) =>
          f.id === activeFileId ? { ...f, id: targetFileName, name: targetFileName } : f
        )
      );
      setActiveFileId(targetFileName);
    }

    setTimeout(() => {
      handleCompile(activeCode);
      handleAnalyze(activeCode, []);
    }, 50);
  };

  // Compile Code with 3-Tier Multi-File Linking & Automatic Cloud Failover
  const handleCompile = useCallback(
    async (codeToCompile: string = activeCode) => {
      setIsCompiling(true);
      const payloadFiles = files.map((f) => ({
        name: f.name,
        content: f.id === activeFileId ? codeToCompile : f.content,
      }));

      const currentFile = files.find((f) => f.id === activeFileId);
      const activeFileName = currentFile?.name || activeFileId || 'main.cpp';

      try {
        const compileRes = await connectionManager.compile({
          code: codeToCompile,
          files: payloadFiles,
          language: effectiveLanguage,
          fileName: activeFileName,
          activeFileName,
          buildMode,
          cppStandard,
          dialect,
        });

        setTokens(compileRes.tokens || []);
        setAst(compileRes.ast || null);
        setScopes(compileRes.scopes || []);
        setSymbolTable(compileRes.symbolTable || []);
        setDiagnostics(compileRes.diagnostics || []);

        if (compileRes.fallbackTriggered) {
          toast.info('⚡ Compiled with Serverless Compiler Fallback', {
            id: 'compile-fallback-notice',
            duration: 3500,
          });
        }
        return compileRes;
      } catch (err) {
        // Transparent fallback to offline engine if all remote tiers fail
        try {
          const offlineRes = await OfflineEngine.compile(
            codeToCompile,
            effectiveLanguage,
            payloadFiles,
            dialect
          );
          setTokens(offlineRes.tokens || []);
          setAst(offlineRes.ast || null);
          setScopes(offlineRes.scopes || []);
          setSymbolTable(offlineRes.symbolTable || []);
          setDiagnostics(offlineRes.diagnostics || []);
          return offlineRes;
        } catch {}
      } finally {
        setIsCompiling(false);
      }
    },
    [activeCode, activeFileId, files, effectiveLanguage, dialect, buildMode, cppStandard]
  );

  // AI Anomaly Analysis with Encrypted Vault Key Headers & 3-Tier Multi-Backend Doctor
  const handleAnalyze = useCallback(
    async (codeToAnalyze?: string, currentDiags?: CompilerDiagnostic[]) => {
      setIsAnalyzing(true);

      // Read live Monaco editor buffer directly on click / trigger
      const live = getLiveEditorContext(monacoEditorRef.current, activeCode, activeFileId || 'main.cpp');
      const targetCode = typeof codeToAnalyze === 'string' ? codeToAnalyze : live.code;
      const targetDiags = currentDiags !== undefined ? currentDiags : diagnostics;
      const targetFileName = activeFileId || live.fileName || 'main.cpp';
      const targetLineCount = targetCode === live.code ? live.lineCount : Math.max(1, targetCode.split('\n').length);

      // Fast Offline Code Doctor Execution if device is offline
      if (!networkManager.getStatus().isOnline) {
        try {
          const reports = OfflineAIService.analyzeCode(targetCode, effectiveLanguage, targetDiags);
          setBugReports(reports);

          const isRemoteEnabled = (isRemoteControlGranted || isRemoteControlActive) && !isRemoteControlAbortedRef.current;
          if (isRemoteEnabled && reports.length > 0) {
            const actionable = reports.find(
              (r: AIBugReport) => r.replacementCode && (r.severity === 'critical' || r.severity === 'warning')
            );
            if (actionable && actionable.replacementCode) {
              const fixKey = `${actionable.id}:${actionable.lineStart}:${actionable.replacementCode}`;
              const now = Date.now();
              if (lastAutoFixKeyRef.current !== fixKey || (now - lastAutoFixTimeRef.current) > 3000) {
                lastAutoFixKeyRef.current = fixKey;
                lastAutoFixTimeRef.current = now;
                if (executeRemoteActionRef.current) {
                  executeRemoteActionRef.current({
                    type: 'edit',
                    fileName: targetFileName,
                    startLine: actionable.lineStart,
                    endLine: actionable.lineEnd || actionable.lineStart,
                    replacementCode: actionable.replacementCode,
                    explanation: actionable.suggestion || actionable.explanation || 'Auto-fixed syntax error',
                  });
                  toast.success(`⚡ Offline Doctor auto-fixed ${actionable.title || 'syntax error'} on line ${actionable.lineStart}`);
                }
              }
            }
          }
        } finally {
          setIsAnalyzing(false);
        }
        return;
      }

      try {
        const { apiKey, customEndpoint } = await getCredentialsForProvider(agentSettings.provider);

        // Try WebSocket first if connected
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'watch',
              code: targetCode,
              language: effectiveLanguage,
              fileName: targetFileName,
              totalLines: targetLineCount,
              dialect,
              settings: {
                ...agentSettings,
                apiKey,
                customEndpoint,
              },
            })
          );
          return;
        }

        // Route via connectionManager failover dispatcher
        const reports = await connectionManager.analyze(
          targetCode,
          effectiveLanguage,
          targetDiags,
          agentSettings,
          apiKey,
          customEndpoint,
          targetFileName,
          targetLineCount
        );
        setBugReports(reports);

        // Autonomous Immediate Auto-Fix: If Remote Control is granted/active, detect wrong syntax and fix it immediately in Monaco editor
        const isRemoteEnabled = (isRemoteControlGranted || isRemoteControlActive) && !isRemoteControlAbortedRef.current;
        if (isRemoteEnabled && reports.length > 0) {
          const actionable = reports.find(
            (r: AIBugReport) => r.replacementCode && (r.severity === 'critical' || r.severity === 'warning')
          );
          if (actionable && actionable.replacementCode) {
            const fixKey = `${actionable.id}:${actionable.lineStart}:${actionable.replacementCode}`;
            const now = Date.now();
            if (lastAutoFixKeyRef.current !== fixKey || (now - lastAutoFixTimeRef.current) > 3000) {
              lastAutoFixKeyRef.current = fixKey;
              lastAutoFixTimeRef.current = now;
              if (executeRemoteActionRef.current) {
                executeRemoteActionRef.current({
                  type: 'edit',
                  fileName: targetFileName,
                  startLine: actionable.lineStart,
                  endLine: actionable.lineEnd || actionable.lineStart,
                  replacementCode: actionable.replacementCode,
                  explanation: actionable.suggestion || actionable.explanation || 'Auto-fixed syntax error',
                });
                toast.success(`🤖 AI Doctor auto-fixed ${actionable.title || 'syntax error'} on line ${actionable.lineStart}`);
              }
            }
          }
        }
      } catch (err) {
        console.error('Agent analysis failed:', err);
        const reports = OfflineAIService.analyzeCode(targetCode, effectiveLanguage, targetDiags);
        setBugReports(reports);
      } finally {
        setIsAnalyzing(false);
      }
    },
    [activeCode, activeFileId, diagnostics, agentSettings, effectiveLanguage, dialect, isRemoteControlGranted, isRemoteControlActive]
  );

  // Debounced Live Watcher
  const handleCodeChange = (newCode: string) => {
    if (activeStepLine !== null) {
      setActiveStepLine(null);
      setActiveStepIndex(0);
      setActiveStepSnapshot(null);
    }
    setActiveCode(newCode);
    setSaveStatus('unsaved');

    setFiles((prev) =>
      prev.map((f) => (f.id === activeFileId ? { ...f, content: newCode, isDirty: true } : f))
    );

    if (agentSettings.watchMode || isRemoteControlGranted || isRemoteControlActive) {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(async () => {
        const compileData = await handleCompile(newCode);
        if (compileData) {
          handleAnalyze(newCode, compileData.diagnostics || []);
        }
      }, agentSettings.debounceMs || 600);
    }
  };

  // Save File (Supports direct File System Access API disk save or explicit Save As fallback)
  const handleSaveFile = async (forceSaveAs = false, silent = false) => {
    if (!activeFileId) return;
    setSaveStatus('saving');

    const currentFile = files.find((f) => f.id === activeFileId);

    // 1. Direct native disk write if opened with FileSystemFileHandle and not explicitly forcing Save As
    if (!forceSaveAs && currentFile?.fileHandle && 'createWritable' in currentFile.fileHandle) {
      const success = await saveDirectToDisk(currentFile.fileHandle, activeCode);
      if (success) {
        setSaveStatus('saved');
        if (!silent) toast.success(`Saved ${currentFile.name} to disk`);
        setFiles((prev) => {
          const updated = prev.map((f) =>
            f.id === activeFileId ? { ...f, isDirty: false, content: activeCode } : f
          );
          saveWorkspaceCache(updated);
          return updated;
        });
        return;
      }
    }

    // 2. Explicit Save As: user deliberately chose "Save File As..." so pick location on machine
    if (forceSaveAs) {
      const fileName = currentFile ? currentFile.name : (activeFileId || 'main.cpp');
      try {
        const newHandle = await exportFileUniversal(fileName, activeCode);
        if (newHandle) {
          setFiles((prev) => {
            const updated = prev.map((f) =>
              f.id === activeFileId ? { ...f, fileHandle: newHandle, isDirty: false, content: activeCode } : f
            );
            saveWorkspaceCache(updated);
            return updated;
          });
          setSaveStatus('saved');
          toast.success(`Saved ${fileName} to your computer`);
          return;
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          console.error('exportFileUniversal failed:', err);
        }
      }
      setSaveStatus('saved');
      return;
    }

    // 3. Normal in-memory / localStorage workspace cache save (no popup dialogs)
    const fileName = currentFile ? currentFile.name : (activeFileId || 'main.cpp');
    setFiles((prev) => {
      const updated = prev.map((f) =>
        f.id === activeFileId ? { ...f, isDirty: false, content: activeCode } : f
      );
      saveWorkspaceCache(updated);
      return updated;
    });

    setSaveStatus('saved');
    if (!silent) toast.success(`Saved ${fileName}`);

    // 4. Cloud backend save attempt (silent synchronization)
    try {
      await fetch('/api/workspace/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: activeFileId, content: activeCode }),
      });
    } catch {
      // Ignore background sync errors
    }
  };

  // Save entire code folder to local machine (Directory Picker -> select folder on PC, with ZIP fallback)
  const handleSaveFolderToDisk = async () => {
    if (files.length === 0) {
      toast.error('No files in workspace to save');
      return;
    }

    try {
      const result = await saveCodeFolderUniversal(files);
      if (result) {
        if (result.method === 'disk') {
          toast.success(`Saved all ${result.count} files into folder "${result.name}" on your computer!`);
        } else {
          toast.success(`Downloaded all ${result.count} files as ${result.name}!`);
        }
      }
    } catch (err) {
      console.error('handleSaveFolderToDisk failed:', err);
      toast.error('Failed to save folder to machine');
    }
  };

  // Direct 1-click Download for active file (.cpp or whatever format) so student can submit assignment
  const handleDownloadActiveFile = () => {
    const currentFile = files.find((f) => f.id === activeFileId);
    const target = resolveTargetFileInfo(currentFile ? currentFile.name : activeFileId, activeCode, language);
    downloadFileDirect(target.fileName, activeCode);
    setSaveStatus('saved');
    toast.success(`Downloaded ${target.fileName} to your computer! Ready to upload for your assignment.`);
  };

  // Export as Formatted PDF (School / Assignment submission)
  const handleExportPdf = async () => {
    try {
      const currentFile = files.find((f) => f.id === activeFileId);
      const target = resolveTargetFileInfo(currentFile ? currentFile.name : activeFileId, activeCode, language);
      toast.loading(`Generating PDF for ${target.fileName}...`, { id: 'export-pdf' });
      await exportCodeAsPdf(target.fileName, activeCode, target.languageName);
      toast.success(`Exported ${target.fileName.replace(/\.[^/.]+$/, '')}.pdf successfully!`, { id: 'export-pdf' });
    } catch (err: any) {
      console.error('Failed to export PDF:', err);
      toast.error(`PDF export failed: ${err?.message || 'Unknown error'}`, { id: 'export-pdf' });
    }
  };

  // Export as Microsoft Word Document (.docx)
  const handleExportDocx = async () => {
    try {
      const currentFile = files.find((f) => f.id === activeFileId);
      const target = resolveTargetFileInfo(currentFile ? currentFile.name : activeFileId, activeCode, language);
      toast.loading(`Generating Word (.docx) document...`, { id: 'export-docx' });
      await exportCodeAsDocx(target.fileName, activeCode, target.languageName);
      toast.success(`Exported ${target.fileName.replace(/\.[^/.]+$/, '')}.docx successfully!`, { id: 'export-docx' });
    } catch (err: any) {
      console.error('Failed to export DOCX:', err);
      toast.error(`Word export failed: ${err?.message || 'Unknown error'}`, { id: 'export-docx' });
    }
  };

  // Export as Word Document (.doc)
  const handleExportDoc = () => {
    try {
      const currentFile = files.find((f) => f.id === activeFileId);
      const target = resolveTargetFileInfo(currentFile ? currentFile.name : activeFileId, activeCode, language);
      exportCodeAsDoc(target.fileName, activeCode, target.languageName);
      toast.success(`Exported ${target.fileName.replace(/\.[^/.]+$/, '')}.doc successfully!`);
    } catch (err: any) {
      console.error('Failed to export DOC:', err);
      toast.error(`Document export failed: ${err?.message || 'Unknown error'}`);
    }
  };

  // Print Formatted Code / Save as PDF via native print preview
  const handlePrintCode = () => {
    try {
      const currentFile = files.find((f) => f.id === activeFileId);
      const target = resolveTargetFileInfo(currentFile ? currentFile.name : activeFileId, activeCode, language);
      printCodeFormatted(target.fileName, activeCode, target.languageName);
    } catch (err: any) {
      console.error('Failed to print code:', err);
      toast.error(`Print failed: ${err?.message || 'Unknown error'}`);
    }
  };
  const handleExportWorkspaceZip = async () => {
    if (files.length === 0) {
      toast.error('No files in workspace to export');
      return;
    }
    try {
      await downloadFolderAsZip(files, 'cpp-code-workspace.zip');
      toast.success(`Downloaded all ${files.length} files as cpp-code-workspace.zip`);
    } catch (err) {
      console.error('handleExportWorkspaceZip failed:', err);
      toast.error('Failed to export ZIP');
    }
  };

  // Handler for loaded/dropped files into workspace (from universal opener, folder, or drag-and-drop)
  const handleFilesLoaded = (newFiles: ProjectFile[], targetActiveId?: string) => {
    if (newFiles.length === 0) return;

    setFiles((prev) => {
      const fileMap = new Map<string, ProjectFile>();
      prev.forEach((f) => fileMap.set(f.id, f));
      newFiles.forEach((f) => fileMap.set(f.id, f));
      const merged = Array.from(fileMap.values());
      saveWorkspaceCache(merged);
      return merged;
    });

    const active = targetActiveId
      ? newFiles.find((f) => f.id === targetActiveId) || newFiles[0]
      : newFiles.find((f) => f.name.endsWith('main.cpp') || f.name === 'main.cpp') || newFiles[0];

    if (active) {
      setActiveFileId(active.id);
      setActiveCode(active.content);
      const detected = detectLanguageFromFilename(active.name || active.id);
      setLanguage(detected);
    }
    setActiveStepLine(null);
    setActiveStepIndex(0);
    setActiveStepSnapshot(null);
    setDiagnostics([]);
    setBugReports([]);
    setExecutionResult(null);
    setStorageMode('local_fs');
    setRemoteActionBanner(`Loaded ${newFiles.length} file(s) into workspace`);
    setTimeout(() => setRemoteActionBanner(null), 3000);
  };

  // Open File(s) via Universal 3-Tier Opener
  const handleOpenFiles = async () => {
    try {
      const loaded = await openFilesWithUniversalPicker();
      if (loaded.length > 0) {
        handleFilesLoaded(loaded);
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        console.error('Error opening file(s):', err);
      }
    }
  };

  // Open Local Folder via Universal 3-Tier Opener (Native FSA or webkitdirectory - Zero Blocking Alerts)
  const handleOpenLocalFolder = async () => {
    try {
      const loaded = await openFolderWithUniversalPicker();
      if (loaded.length > 0) {
        setFiles(loaded);
        saveWorkspaceCache(loaded);
        const primary =
          loaded.find((f) => f.name.endsWith('main.cpp') || f.name === 'main.cpp') || loaded[0];
        setActiveFileId(primary.id);
        setActiveCode(primary.content);
        const detected = detectLanguageFromFilename(primary.name || primary.id);
        setLanguage(detected);
        setStorageMode('local_fs');
        setRemoteActionBanner(`Opened folder with ${loaded.length} file(s)`);
        setTimeout(() => setRemoteActionBanner(null), 3000);
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        console.error('Error opening local folder:', err);
      }
    }
  };

  // Receive files from Reverse WebSocket Local Machine Bridge
  const handleBridgeFilesLoaded = (bridgeFiles: ProjectFile[], targetDir: string) => {
    if (bridgeFiles.length > 0) {
      setFiles(bridgeFiles);
      setActiveFileId(bridgeFiles[0].id);
      setActiveCode(bridgeFiles[0].content);
      const detected = detectLanguageFromFilename(bridgeFiles[0].name || bridgeFiles[0].id);
      setLanguage(detected);
      setStorageMode('bridge');
      setBridgeConnected(true);
    }
  };

  const handleOpenBridge = () => {
    if (!hasServerAdminAccess) {
      toast.error('🔒 Admin privilege required to pair local PC bridge', { id: 'admin-bridge-error' });
      return;
    }
    setIsBridgeModalOpen(true);
  };

  // Create File
  const handleCreateFile = async (name: string, customContent?: string) => {
    setActiveStepLine(null);
    setActiveStepIndex(0);
    setActiveStepSnapshot(null);
    setDiagnostics([]);
    setBugReports([]);
    setExecutionResult(null);

    const detected = detectLanguageFromFilename(name);
    setLanguage(detected);
    const template =
      customContent !== undefined
        ? customContent
        : POLYGLOT_STARTERS[detected] ||
          `#include <iostream>\n\nint main() {\n    std::cout << "Hello from ${name}!" << std::endl;\n    return 0;\n}\n`;
    try {
      const res = await fetch('/api/workspace/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, content: template }),
      });
      const data = await res.json();
      if (data.file) {
        setFiles((prev) => {
          const idx = prev.findIndex((f) => f.id === data.file.id || f.name === data.file.name);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = data.file;
            return next;
          }
          return [...prev, data.file];
        });
        setActiveFileId(data.file.id);
        setActiveCode(data.file.content);
      } else {
        const localFile: ProjectFile = {
          id: name,
          name,
          content: template,
          isDirty: false,
        };
        setFiles((prev) => {
          const idx = prev.findIndex((f) => f.id === name || f.name === name);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = localFile;
            return next;
          }
          return [...prev, localFile];
        });
        setActiveFileId(name);
        setActiveCode(template);
      }
    } catch (err) {
      console.error('Create file failed:', err);
      const localFile: ProjectFile = {
        id: name,
        name,
        content: template,
        isDirty: false,
      };
      setFiles((prev) => {
        const idx = prev.findIndex((f) => f.id === name || f.name === name);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = localFile;
          return next;
        }
        return [...prev, localFile];
      });
      setActiveFileId(name);
      setActiveCode(template);
    }
  };

  // Delete File
  const handleDeleteFile = async (name: string) => {
    setActiveStepLine(null);
    setActiveStepIndex(0);
    setActiveStepSnapshot(null);

    // Optimistically remove from state and cache immediately
    setFiles((prev) => {
      const target = prev.find((f) => f.name === name || f.id === name);
      const updated = prev.filter((f) => f.name !== name && f.id !== name);
      saveWorkspaceCache(updated);

      if (updated.length === 0) {
        setActiveFileId('');
        setActiveCode('');
        setDiagnostics([]);
        setBugReports([]);
        setExecutionResult(null);
      } else if (activeFileId === name || (target && activeFileId === target.id)) {
        setActiveFileId(updated[0].id);
        setActiveCode(updated[0].content);
        const detected = detectLanguageFromFilename(updated[0].name || updated[0].id);
        setLanguage(detected);
        setDiagnostics([]);
        setBugReports([]);
        setExecutionResult(null);
      }
      return updated;
    });

    toast.success(`Deleted ${name}`, { duration: 2000 });

    try {
      await fetch(`/api/workspace/files/${encodeURIComponent(name)}`, { method: 'DELETE' });
    } catch (err) {
      console.warn('Backend file deletion failed, removed locally:', err);
    }
  };

  // Clear All Files / Clean Workspace
  const handleClearWorkspace = async () => {
    try {
      await fetch('/api/workspace/clear', { method: 'POST' });
    } catch (err) {
      console.error('Failed to clear workspace on server:', err);
    }
    setFiles([]);
    saveWorkspaceCache([]);
    setActiveFileId('');
    setActiveCode('');
    setDiagnostics([]);
    setBugReports([]);
    setExecutionResult(null);
    setRemoteActionBanner('Workspace reset to clean slate');
    setTimeout(() => setRemoteActionBanner(null), 3000);
  };

  // Rename File
  const handleRenameFile = async (oldName: string, newName: string) => {
    try {
      await fetch('/api/workspace/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldName, newName }),
      });
      setFiles((prev) =>
        prev.map((f) => (f.name === oldName ? { ...f, id: newName, name: newName } : f))
      );
      if (activeFileId === oldName) {
        setActiveFileId(newName);
      }
    } catch (err) {
      console.error('Rename file failed:', err);
    }
  };

  // Run Program
  const handleRun = async (overrideEngine?: 'native' | 'introspective', customStdin?: string) => {
    const runEngine = overrideEngine || engine;
    const runStdin = customStdin !== undefined ? customStdin : stdinInput;

    setIsRunning(true);
    setBottomTab('console');
    setActiveStepLine(null);
    if (windowWidth < 768) {
      setMobileTab('output');
    }

    await handleSaveFile(false, true);
    await handleCompile();

    const payloadFiles = files.map((f) => ({
      name: f.name,
      content: f.id === activeFileId ? activeCode : f.content,
    }));

    // 1. If device is explicitly offline, execute completely within client-side OfflineEngine
    if (!networkManager.getStatus().isOnline) {
      try {
        const data = await OfflineEngine.run(
          activeCode,
          (effectiveLanguage || language) as SupportedLanguageId,
          runStdin,
          payloadFiles,
          dialect
        );
        setExecutionResult(data);
        if (data.diagnostics) {
          setDiagnostics(data.diagnostics);
        }
        if (runEngine === 'introspective' || bottomTab === 'visualize') {
          if (data.executionSteps && data.executionSteps.length > 0) {
            const lastIdx = data.executionSteps.length - 1;
            setActiveStepIndex(lastIdx);
            setActiveStepSnapshot(data.executionSteps[lastIdx]);
            setActiveStepLine(data.executionSteps[lastIdx].line);
          } else if (data.memorySnapshot) {
            setActiveStepLine(data.memorySnapshot.currentLine);
            setActiveStepSnapshot(null);
          }
        } else {
          setActiveStepLine(null);
          setActiveStepIndex(0);
          setActiveStepSnapshot(null);
        }
        return data;
      } finally {
        setIsRunning(false);
      }
    }

    const currentFile = files.find((f) => f.id === activeFileId);
    const activeFileName = currentFile?.name || activeFileId || 'main.cpp';

    // 2. If Localhost Daemon (Tier 1) is active or user forced local, run via local daemon
    const connState = connectionManager.getState();
    const isLocal = connState.activeTier === 'local' || connState.mode === 'force-local';
    if (isLocal && runEngine === 'native') {
      try {
        const localCompileRes = await connectionManager.compile({
          code: activeCode,
          files: payloadFiles,
          language: (effectiveLanguage || language) as SupportedLanguageId,
          fileName: activeFileName,
          activeFileName,
          buildMode,
          cppStandard,
          dialect,
          stdin: runStdin,
        });

        // Transparent auto-fallback if native g++ is not installed on this system
        if (localCompileRes.stderr && localCompileRes.stderr.includes('ENOENT')) {
          toast.info('⚡ Native g++ not found on system. Auto-switching to built-in VM engine...', {
            duration: 4000,
          });
          setEngine('introspective');
          return await handleRun('introspective', customStdin);
        }

        const execData: ExecutionResult = {
          stdout: localCompileRes.stdout || '',
          stderr: localCompileRes.stderr || '',
          exitCode: localCompileRes.exitCode ?? 0,
          executionTimeMs: localCompileRes.executionTimeMs || 0,
          diagnostics: localCompileRes.diagnostics || [],
          engineUsed: 'native',
        };
        setExecutionResult(execData);
        if (localCompileRes.diagnostics) setDiagnostics(localCompileRes.diagnostics);
        return execData;
      } catch (err) {
        console.warn('Local native run failed, falling through to offline engine:', err);
      } finally {
        setIsRunning(false);
      }
    }

    // Determine target run endpoint: direct local daemon if cloud is disabled, or standard /api/run
    const runEndpoint = (connectionManager.isCloudDisabled() || connState.mode === 'force-local') && connState.tier1Local.status === 'online'
      ? `http://127.0.0.1:${connState.localPort}/api/run`
      : '/api/run';

    try {
      const res = await fetch(runEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-session-id': clientSessionId,
          'x-admin-token': adminToken,
        },
        body: JSON.stringify({
          code: activeCode,
          files: payloadFiles,
          activeFileName,
          buildMode,
          cppStandard,
          stdinInput: runStdin,
          engine: runEngine,
          language,
          dialect,
          autoOutput,
          clientSessionId,
          adminToken,
        }),
      });

      if (res.status === 402) {
        connectionManager.setCloudDisabled(true);
        throw new Error('Cloud Free-Tier Quota Limit Reached (402)');
      }
      if (res.status === 502 || res.status === 503 || !res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }

      const data: ExecutionResult = await res.json();
      setExecutionResult(data);

      if (data.adminToken) {
        try {
          localStorage.setItem('cpp_ide_admin_token', data.adminToken);
        } catch {}
        setAdminToken(data.adminToken);
      }

      if (data.diagnostics) {
        setDiagnostics(data.diagnostics);
      }

      if (runEngine === 'introspective' || bottomTab === 'visualize') {
        if (data.executionSteps && data.executionSteps.length > 0) {
          const lastIdx = data.executionSteps.length - 1;
          setActiveStepIndex(lastIdx);
          setActiveStepSnapshot(data.executionSteps[lastIdx]);
          setActiveStepLine(data.executionSteps[lastIdx].line);
        } else if (data.memorySnapshot) {
          setActiveStepLine(data.memorySnapshot.currentLine);
          setActiveStepSnapshot(null);
        }
      } else {
        setActiveStepLine(null);
        setActiveStepIndex(0);
        setActiveStepSnapshot(null);
      }
      return data;
    } catch (err: any) {
      // Automatic fallback to Serverless Compiler (Wandbox/Piston) or Offline Engine
      try {
        const fallbackRes = await connectionManager.compile({
          code: activeCode,
          files: payloadFiles,
          language: (effectiveLanguage || language) as SupportedLanguageId,
          fileName: activeFileId || 'main.cpp',
          dialect,
          stdin: runStdin,
        });

        if (fallbackRes.stdout || fallbackRes.stderr || fallbackRes.exitCode !== undefined) {
          const execData: ExecutionResult = {
            stdout: fallbackRes.stdout || '',
            stderr: fallbackRes.stderr || '',
            exitCode: fallbackRes.exitCode ?? 0,
            executionTimeMs: fallbackRes.executionTimeMs || 0,
            diagnostics: fallbackRes.diagnostics || [],
            engineUsed: 'native',
          };
          setExecutionResult(execData);
          if (fallbackRes.diagnostics) setDiagnostics(fallbackRes.diagnostics);
          toast.info('⚡ Executed via Serverless Compiler Fallback', {
            id: 'serverless-run-fallback',
            duration: 3500,
          });
          return execData;
        }
      } catch {}

      // Graceful offline VM simulation fallback
      try {
        const fallbackData = await OfflineEngine.run(
          activeCode,
          (effectiveLanguage || language) as SupportedLanguageId,
          runStdin,
          payloadFiles,
          dialect
        );
        setExecutionResult(fallbackData);
        if (fallbackData.diagnostics) {
          setDiagnostics(fallbackData.diagnostics);
        }
        return fallbackData;
      } catch {}

      const errRes: ExecutionResult = {
        stdout: '',
        stderr: `Execution error: ${err.message || String(err)}`,
        exitCode: 1,
        executionTimeMs: 0,
        diagnostics: [],
        engineUsed: runEngine,
      };
      setExecutionResult(errRes);
      return errRes;
    } finally {
      setIsRunning(false);
    }
  };

  // Step Debugger
  const handleStepDebug = async () => {
    setEngine('introspective');
    setBottomTab('visualize');
    if (windowWidth < 768) {
      setMobileTab('output');
    }
    await handleRun('introspective');
  };

  // Live Interactive std::cin Input Feed
  const handleSendLiveInput = async (inputVal: string) => {
    if (!executionResult?.sessionId) return;
    setIsRunning(true);
    try {
      const res = await fetch('/api/run/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: executionResult.sessionId,
          input: inputVal,
        }),
      });
      const data: ExecutionResult = await res.json();
      setExecutionResult(data);
      if (data.executionSteps && data.executionSteps.length > 0) {
        const lastIdx = data.executionSteps.length - 1;
        setActiveStepIndex(lastIdx);
        setActiveStepSnapshot(data.executionSteps[lastIdx]);
        setActiveStepLine(data.executionSteps[lastIdx].line);
      } else if (data.memorySnapshot) {
        setActiveStepLine(data.memorySnapshot.currentLine);
      }
    } catch (err: any) {
      console.error('Failed to send live input:', err);
    } finally {
      setIsRunning(false);
    }
  };

  // Step Debugger Scrubber Listener
  const handleStepChange = (step: ExecutionStepSnapshot, index: number) => {
    setActiveStepIndex(index);
    setActiveStepSnapshot(step);
    setActiveStepLine(step.line);
  };

  // AI Explain & 1-Click Fix Trigger
  const handleExplainWithAI = (errorText?: string, line?: number) => {
    setShowAgentPanel(true);
    if (windowWidth < 768) {
      setMobileTab('ai');
    }
    const currentLangDef = getLanguageDefinition(effectiveLanguage);
    const langName = currentLangDef ? currentLangDef.name : effectiveLanguage.toUpperCase();
    const currentFile = files.find((f) => f.id === activeFileId);
    const fileName = currentFile ? currentFile.name : (activeFileId || `main.${currentLangDef?.monacoLang || 'txt'}`);

    const cleanError = errorText ? errorText.replace(/`{3,}/g, '').trim() : '';

    let prompt = '';
    if (cleanError) {
      prompt = `I encountered an issue in my ${langName} file (\`${fileName}\`)${line ? ` at Line ${line}` : ''}:
Error: ${cleanError}

Here is my current ${langName} source code:
\`\`\`${currentLangDef?.monacoLang || effectiveLanguage}
${activeCode}
\`\`\`

Please explain what caused this issue and provide the complete corrected ${langName} code. Keep all output strictly in ${langName}.`;
    } else if (diagnostics.length > 0) {
      const errors = diagnostics.map((d) => `• Line ${d.line} [${d.severity.toUpperCase()}]: ${d.message.replace(/`{3,}/g, '')}`).join('\n');
      prompt = `My ${langName} file (\`${fileName}\`) reported diagnostics:
${errors}

Here is my current ${langName} source code:
\`\`\`${currentLangDef?.monacoLang || effectiveLanguage}
${activeCode}
\`\`\`

Please explain the root cause and provide the complete corrected ${langName} code. Keep all output strictly in ${langName}.`;
    } else if (executionResult?.stderr) {
      const cleanStderr = executionResult.stderr.replace(/`{3,}/g, '').trim();
      prompt = `My ${langName} file (\`${fileName}\`) failed with runtime error:
${cleanStderr}

Here is my current ${langName} source code:
\`\`\`${currentLangDef?.monacoLang || effectiveLanguage}
${activeCode}
\`\`\`

Please explain what caused this error and provide the complete corrected ${langName} code. Keep all output strictly in ${langName}.`;
    } else {
      prompt = `Please review my ${langName} code in \`${fileName}\` for potential bugs, syntax issues, and performance improvements:
\`\`\`${currentLangDef?.monacoLang || effectiveLanguage}
${activeCode}
\`\`\`

Ensure all recommendations and code remain strictly in ${langName}.`;
    }
    handleSendChatMessage(prompt);
  };

  // 1-Click Share Link (Render Free Tier Compatible Hash)
  const handleShareCode = () => {
    try {
      const encoded = btoa(encodeURIComponent(activeCode));
      const shareUrl = `${window.location.origin}${window.location.pathname}#code=${encoded}`;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(shareUrl);
      }
      toast.success('Instant share link copied to clipboard!');
      setRemoteActionBanner('Instant Share Link copied to clipboard! Anyone opening it loads your code.');
      setTimeout(() => setRemoteActionBanner(null), 3500);
    } catch (err) {
      console.error('Failed to create share link:', err);
    }
  };

  // Decoupled Code Sharing for AI Code Context (Bypasses Screen Capture Entirely)
  const handleShareCodeContextToAI = useCallback(() => {
    setShowAgentPanel(true);
    if (windowWidth < 768) {
      setMobileTab('ai');
    }
    const monaco = (window as any).monaco;
    const editor = monacoEditorRef.current || (monaco?.editor?.getEditors?.()[0]);
    const models = monaco?.editor?.getModels?.() || [];

    let currentCode = activeCode;
    if (editor && typeof editor.getValue === 'function') {
      currentCode = editor.getValue();
    } else if (models.length > 0 && typeof models[0].getValue === 'function') {
      currentCode = models[0].getValue();
    }

    const currentFile = files.find((f) => f.id === activeFileId);
    const fileName = currentFile ? currentFile.name : (activeFileId || 'main.cpp');

    let cursorPosition: { line: number; column: number } | null = null;
    let selectionInfo: {
      startLine: number;
      startColumn: number;
      endLine: number;
      endColumn: number;
      selectedText: string;
    } | null = null;

    if (editor) {
      const pos = editor.getPosition?.();
      if (pos) {
        cursorPosition = { line: pos.lineNumber, column: pos.column };
      }
      const sel = editor.getSelection?.();
      if (sel && (sel.startLineNumber !== sel.endLineNumber || sel.startColumn !== sel.endColumn)) {
        const model = editor.getModel?.();
        const selectedText = model ? model.getValueInRange(sel) : '';
        if (selectedText) {
          selectionInfo = {
            startLine: sel.startLineNumber,
            startColumn: sel.startColumn,
            endLine: sel.endLineNumber,
            endColumn: sel.endColumn,
            selectedText,
          };
        }
      }
    }

    const stdout = (executionResult?.stdout || '').trim();
    const stderr = (executionResult?.stderr || '').trim();

    const codeContextPayload = {
      type: 'editor_code_context',
      fileName,
      language: effectiveLanguage,
      cursorPosition,
      selection: selectionInfo,
      compilerTerminal: {
        stdout,
        stderr,
        hasErrors: Boolean(stderr && stderr.length > 0),
      },
      code: currentCode,
    };

    const jsonString = JSON.stringify(codeContextPayload, null, 2);
    const base64Data = btoa(unescape(encodeURIComponent(jsonString)));
    const dataUrl = `data:application/json;base64,${base64Data}`;

    const attachment: ChatAttachment = {
      name: `${fileName}_context.json`,
      type: 'application/json',
      dataUrl,
    };

    const promptText = selectionInfo?.selectedText
      ? `Please inspect the selected lines (${selectionInfo.startLine}-${selectionInfo.endLine}) in \`${fileName}\` and check compiler status.`
      : stderr
      ? `Please review \`${fileName}\` to resolve the compiler error:\n${stderr.split('\n')[0]}`
      : `Please review my active code in \`${fileName}\` and compiler status.`;

    handleSendChatMessage(promptText, [attachment]);
    toast.success('Shared clean Monaco code & terminal context with AI (direct raw JSON)!');
  }, [activeCode, activeFileId, files, effectiveLanguage, executionResult, windowWidth]);

  // User AI Tier Update & Persistence
  const handleUpdateTier = async (tier: UserAITier) => {
    setAgentSettings((prev) => {
      const updated = { ...prev, selectedTier: tier };
      const { apiKey: _k, apiKeys: _ks, ...safeUpdated } = updated as any;
      localStorage.setItem('cpp_studio_settings', JSON.stringify(safeUpdated));
      return updated;
    });
    try {
      const vault = await loadVaultConfig();
      if (vault) {
        await saveVaultConfig({
          ...vault,
          selectedTier: tier,
        });
      }
    } catch (err) {
      console.warn('Failed to update tier in vault:', err);
    }
  };

  // 1-Click Apply Fix
  const handleApplyFix = (report: AIBugReport) => {
    if (!report.replacementCode) return;

    let updatedCode = activeCode;
    if (report.originalCode && updatedCode.includes(report.originalCode)) {
      updatedCode = updatedCode.replace(report.originalCode, report.replacementCode);
    } else {
      const lines = updatedCode.split('\n');
      const startIdx = Math.max(0, report.lineStart - 1);
      const endIdx = Math.min(lines.length, report.lineEnd || report.lineStart);
      lines.splice(startIdx, endIdx - startIdx, report.replacementCode);
      updatedCode = lines.join('\n');
    }

    setActiveCode(updatedCode);
    setSaveStatus('unsaved');
    setSelectedBugReport(null);
    setBugReports((prev) => prev.filter((r) => r.id !== report.id));

    setTimeout(() => {
      handleCompile(updatedCode);
      handleAnalyze(updatedCode);
    }, 200);
  };

  // Execute Agent Remote Takeover Action with Step A-D Pipeline
  const executeRemoteAction = async (action: RemoteControlAction) => {
    if (!hasServerAdminAccess) {
      console.warn('Blocked unauthorized remote action: admin privilege required');
      return;
    }
    if (!isRemoteControlGranted && !isRemoteControlActive) {
      setShowConsentModal(true);
      return;
    }

    if (action.type === 'edit') {
      try {
        // Step A (Switch/Select Tab): Call existing file-tab switcher if target differs
        const targetFileName = action.fileName || activeFileId || 'main.cpp';
        setRemoteTargetFile(targetFileName);
        const targetFile = files.find((f) => f.name === targetFileName || f.id === targetFileName);
        if (targetFile && targetFile.id !== activeFileId) {
          handleSelectFile(targetFile);
          await new Promise((r) => setTimeout(r, 200));
        }

        if (isRemoteControlAbortedRef.current) return;

        // Step B (Non-Destructive Monaco Edit): Uses editor.executeEdits to preserve Ctrl+Z undo history
        setRemoteControlStatus('editing');
        const editor = monacoEditorRef.current;
        const monacoInstance = (window as any).monaco;

        if (editor && editor.getModel() && monacoInstance) {
          const model = editor.getModel();
          const startLine = Math.max(1, action.startLine || 1);
          const endLine = Math.min(model.getLineCount(), action.endLine || model.getLineCount());
          const range = new monacoInstance.Range(
            startLine,
            1,
            endLine,
            model.getLineMaxColumn(endLine)
          );

          editor.executeEdits('ai-remote-control', [
            {
              range,
              text: action.replacementCode,
              forceMoveMarkers: true,
            },
          ]);
          editor.revealLineInCenter(startLine);

          // Apply temporary 2-second highlight decoration
          const linesCount = action.replacementCode.split('\n').length;
          const decRange = new monacoInstance.Range(
            startLine,
            1,
            Math.min(startLine + linesCount - 1, model.getLineCount()),
            1
          );
          const decorations = editor.deltaDecorations(
            [],
            [
              {
                range: decRange,
                options: {
                  isWholeLine: true,
                  className: 'bg-emerald-500/20 border-l-2 border-emerald-400',
                },
              },
            ]
          );
          setTimeout(() => {
            try {
              editor.deltaDecorations(decorations, []);
            } catch {}
          }, 2000);

          const updated = model.getValue();
          setActiveCode(updated);
          setSaveStatus('unsaved');
        } else {
          handleApplyCodeToEditor(action.replacementCode);
        }

        setRemoteActionBanner(
          `AI Remote Control: Edited ${targetFileName} lines ${action.startLine}-${action.endLine} (${action.explanation})`
        );
        setTimeout(() => setRemoteActionBanner(null), 3500);

        if (isRemoteControlAbortedRef.current) return;

        // Step C (Auto-Compile & Verify): Automatically triggers Compile/Run after 400ms delay
        setRemoteControlStatus('compiling');
        await new Promise((r) => setTimeout(r, 400));
        if (isRemoteControlAbortedRef.current) return;

        const runResult = await handleRun();

        // Step D (1-Step Auto-Heal Guardrail): Feeds stderr back at most 1 time to prevent infinite loops
        if (
          runResult &&
          (runResult.exitCode !== 0 ||
            runResult.stderr ||
            runResult.diagnostics?.some((d) => d.severity === 'error'))
        ) {
          if (autoHealAttemptsRef.current === 0) {
            autoHealAttemptsRef.current = 1;
            setRemoteControlStatus('auto_healing');
            const errDetail =
              runResult.stderr ||
              runResult.diagnostics?.find((d) => d.severity === 'error')?.message ||
              'Compilation error';
            toast.info('Auto-Heal: Sending error back to AI for 1-step automated correction...');

            setTimeout(() => {
              if (!isRemoteControlAbortedRef.current) {
                handleSendChatMessage(
                  `Auto-Heal: The applied fix resulted in a compilation/runtime error:\n\`\`\`\n${errDetail}\n\`\`\`\nPlease fix this error.`,
                  undefined,
                  true
                );
              }
            }, 600);
            return;
          } else {
            toast.warning('Auto-Heal limit reached (1 attempt per turn). Manual inspection recommended.');
          }
        }

        setRemoteControlStatus('idle');
      } catch (err: any) {
        console.error('Remote Control execution error:', err);
        setRemoteControlStatus('idle');
      }
    } else if (action.type === 'compile') {
      setRemoteActionBanner(`AI Remote Control: Executing compilation & run...`);
      await handleRun(action.engineMode || engine, action.stdinInput);
      setTimeout(() => setRemoteActionBanner(null), 3000);
      setRemoteControlStatus('idle');
    } else if (action.type === 'switch_view') {
      if (action.panelName === 'memory') setBottomTab('visualize');
      else if (action.panelName === 'ast' || action.panelName === 'tokens') setBottomTab('ast');
      else setBottomTab('console');

      setRemoteActionBanner(`AI Remote Control: Switched inspection dock to ${action.panelName.toUpperCase()}`);
      setTimeout(() => setRemoteActionBanner(null), 3000);
      setRemoteControlStatus('idle');
    }
  };
  executeRemoteActionRef.current = executeRemoteAction;

  // AI Copilot Chat Message Handler with Real Live Token Streaming & Dual-Layer Memory
  const handleSendChatMessage = async (
    content: string,
    attachments?: ChatAttachment[],
    isAutoHeal: boolean = false
  ) => {
    if (!isAutoHeal) {
      autoHealAttemptsRef.current = 0;
    }
    isRemoteControlAbortedRef.current = false;
    if (isRemoteControlActive) {
      setRemoteControlStatus('analyzing');
    }

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content,
      timestamp: Date.now(),
      attachments,
    };

    // Update conversation with user turn
    const curMessages = [...chatMessages, userMsg];
    setChatMessages(curMessages);
    setIsChatLoading(true);

    // Auto-generate title for new threads
    if (activeThread && (activeThread.title === 'New Conversation' || activeThread.title === 'Welcome & Exploration') && chatMessages.length === 0) {
      const generatedTitle = ThreadStorageService.generateTitleFromPrompt(content);
      handleRenameThread(activeThread.id, generatedTitle);
    }

    // Abort any prior in-flight chat stream
    if (chatAbortControllerRef.current) {
      chatAbortControllerRef.current.abort();
    }
    const abortController = new AbortController();
    chatAbortControllerRef.current = abortController;

    // Detect Context Mode
    const live = getLiveEditorContext(monacoEditorRef.current, activeCode, activeFileId || 'main.cpp');
    const hasSelection = Boolean(live.selection && live.selection.selectedText);
    const hasDiagnostics = diagnostics.length > 0;
    const detectedContextMode = resolveContextMode(content, hasSelection, hasDiagnostics);

    const assistantMsgId = `msg-${Date.now() + 1}`;
    const initialAssistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      thinking: '',
      isThinkingOpen: false,
      timestamp: Date.now(),
      isStreaming: true,
    };
    setChatMessages([...curMessages, initialAssistantMsg]);

    let accumulatedContent = '';
    let accumulatedThinking = '';
    let capturedToolAction: any = undefined;

    try {
      if (!networkManager.getStatus().isOnline) {
        // 100% Offline Local Copilot Response
        accumulatedContent = await OfflineAIService.chat(content, live.code, effectiveLanguage, diagnostics);
        setChatMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, content: accumulatedContent, isStreaming: false } : m
          )
        );
      } else {
        const { apiKey, customEndpoint } = await getCredentialsForProvider(agentSettings.provider);

        await connectionManager.streamChat(
          {
            messages: curMessages,
            code: detectedContextMode === 'general' ? '' : live.code,
            totalLines: live.lineCount,
            diagnostics: detectedContextMode === 'general' ? [] : diagnostics,
            settings: {
              ...agentSettings,
              remoteControlEnabled: (isRemoteControlGranted || isRemoteControlActive) && hasServerAdminAccess,
            },
            attachments,
            activeLanguage: effectiveLanguage,
            fileName: activeFileId || live.fileName || 'main.cpp',
            pseudocodeDialect: dialect,
            clientSessionId,
            adminToken,
            contextMode: detectedContextMode,
            sessionProfile: activeThread?.sessionProfile,
            thinkingLevel: thinkingLevelOverride,
          },
          (chunk) => {
            if (chunk.type === 'thought' && chunk.content) {
              accumulatedThinking += chunk.content;
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, thinking: accumulatedThinking, isThinkingOpen: true }
                    : m
                )
              );
            } else if (chunk.type === 'text' && chunk.content) {
              accumulatedContent += chunk.content;
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: accumulatedContent }
                    : m
                )
              );
            } else if (chunk.type === 'action' && chunk.action) {
              const actionPayload = chunk.action;
              capturedToolAction = actionPayload;
              setChatMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, toolCall: { name: actionPayload.type, args: actionPayload } }
                    : m
                )
              );
            } else if (chunk.type === 'profile_update' && chunk.profile) {
              if (activeThreadId) {
                ThreadStorageService.updateSessionProfile(activeThreadId, chunk.profile);
              }
            } else if (chunk.fallbackNotice) {
              toast.info(chunk.fallbackNotice, { id: 'ai-fallback-notice', duration: 3500 });
            } else if (chunk.type === 'error' && chunk.error) {
              toast.error(chunk.error);
            }
          },
          apiKey,
          customEndpoint,
          abortController.signal
        );
      }

      // Finalize Assistant Message
      setChatMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: accumulatedContent || m.content || 'No response generated.',
                isStreaming: false,
                isThinkingOpen: false,
              }
            : m
        )
      );
      setIsChatLoading(false);
      chatAbortControllerRef.current = null;

      // Autonomous Remote Control execution pipeline if active
      if ((isRemoteControlActive || isRemoteControlGranted) && !isRemoteControlAbortedRef.current) {
        const parsed = parseStreamPayload(accumulatedContent, 'assistant');
        const patch =
          capturedToolAction ||
          (parsed.codePatch
            ? {
                type: 'edit' as const,
                fileName: parsed.codePatch.fileName || activeFileId || 'main.cpp',
                startLine: parsed.codePatch.startLine || 1,
                endLine: parsed.codePatch.endLine || 1,
                replacementCode: parsed.codePatch.replacementCode || '',
                explanation: parsed.codePatch.explanation || '',
              }
            : undefined);

        if (patch && patch.type === 'edit' && patch.replacementCode) {
          executeRemoteAction(patch);
        } else {
          setRemoteControlStatus('idle');
        }
      }

      // Spoken voice playback if Gemini Live Voice is active
      if (isLiveVoiceActive && 'speechSynthesis' in window && accumulatedContent) {
        const parsed = parseStreamPayload(accumulatedContent, 'assistant');
        const speakText = parsed.explanation || accumulatedContent;
        const utterance = new SpeechSynthesisUtterance(speakText.slice(0, 180));
        utterance.rate = 1.05;
        window.speechSynthesis.speak(utterance);
      }
    } catch (err: any) {
      setIsChatLoading(false);
      setRemoteControlStatus('idle');
      chatAbortControllerRef.current = null;
      if (err.name === 'AbortError') return;

      const errMsg = err?.message || 'Chat request failed';
      setChatMessages((prev) => [
        ...prev.filter((m) => m.id !== assistantMsgId),
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `Notice: ${errMsg}`,
          timestamp: Date.now(),
        },
      ]);
      toast.error('AI request error. Please try again or check settings.');
    }
  };

  // Run Grammar Checker 💀 Scan
  const handleRunGrammarCheck = async () => {
    setIsGrammarChecking(true);
    setAgentPanelTab('grammar');
    setShowAgentPanel(true);
    if (window.innerWidth < 768) {
      setMobileTab('ai');
    }
    try {
      const { apiKey, customEndpoint } = await getCredentialsForProvider(agentSettings.provider);
      const res = await fetch('/api/agent/grammar-check', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-session-id': clientSessionId,
          'x-admin-token': adminToken,
          'x-ai-provider': agentSettings.provider,
          'x-ai-api-key': apiKey,
          'x-ai-endpoint': customEndpoint || '',
          'x-user-api-key': apiKey,
          'x-user-endpoint': customEndpoint || '',
          'x-user-tier-override': agentSettings.selectedTier || 'auto',
        },
        body: JSON.stringify({
          code: activeCode,
          fileName: activeFileId || 'main.cpp',
          activeLanguage: effectiveLanguage,
          pseudocodeDialect: dialect,
          settings: agentSettings,
        }),
      });
      const data = await res.json();
      if (res.ok && data.result) {
        setGrammarResult(data.result);
      } else {
        const fallback = runHeuristicGrammarCheck(activeCode, activeFileId || 'main.cpp', effectiveLanguage);
        setGrammarResult(fallback);
      }
    } catch (err) {
      console.warn('Network grammar check unavailable, using high-speed local heuristic check:', err);
      const fallback = runHeuristicGrammarCheck(activeCode, activeFileId || 'main.cpp', effectiveLanguage);
      setGrammarResult(fallback);
    } finally {
      setIsGrammarChecking(false);
    }
  };

  // Polyglot-Aware Apply to Editor with automatic language and file synchronization
  const handleApplyCodeToEditor = (newCode: string, targetLang?: string) => {
    setActiveCode(newCode);
    setSaveStatus('unsaved');

    const detected = targetLang || detectCodeLanguage(newCode, activeFileId, language);
    if (detected && detected !== language) {
      setLanguage(detected as SupportedLanguageId);

      // Auto-update default file extension to match language (e.g. main.cpp -> main.py or main.pseudo)
      if (activeFileId === 'main.cpp' || activeFileId === 'main.py' || activeFileId === 'main.pseudo') {
        const targetExt =
          detected === 'python'
            ? 'main.py'
            : detected === 'pseudocode'
            ? 'main.pseudo'
            : detected === 'c'
            ? 'main.c'
            : 'main.cpp';

        if (targetExt !== activeFileId) {
          setFiles((prev) =>
            prev.map((f) =>
              f.id === activeFileId ? { ...f, id: targetExt, name: targetExt, content: newCode } : f
            )
          );
          setActiveFileId(targetExt);
        }
      }
    }

    setTimeout(() => {
      handleCompile(newCode);
      handleAnalyze(newCode);
    }, 200);
  };

  // Export Active File (Native showSaveFilePicker or 1-click Download fallback)
  const handleExportFile = async () => {
    const currentFile = files.find((f) => f.id === activeFileId);
    const fileName = currentFile ? currentFile.name : (activeFileId || 'main.cpp');
    const code = activeCode;

    const newHandle = await exportFileUniversal(fileName, code);
    if (newHandle && currentFile) {
      setFiles((prev) => {
        const updated = prev.map((f) =>
          f.id === activeFileId ? { ...f, fileHandle: newHandle, isDirty: false } : f
        );
        saveWorkspaceCache(updated);
        return updated;
      });
    }
    setSaveStatus('saved');
  };

  // Toggle Live Voice Mode
  const handleToggleLiveVoice = () => {
    setIsLiveVoiceActive((prev) => !prev);
  };

  return (
    <div
      className={`flex flex-col h-[100dvh] max-h-[100dvh] w-full max-w-[100vw] bg-ide-bg text-ide-text overflow-hidden font-sans relative select-none ${
        isPerformanceMode ? 'perf-mode' : ''
      }`}
    >
      {/* 1. SCREEN FLOW: Preflight Diagnostics Screen (Module 1) */}
      {!preflightPassed && (
        <LiquidGlassPreflight onComplete={() => setPreflightPassed(true)} />
      )}

      {/* 2. SCREEN FLOW: 3D Perspective Tunnel Hero Mini-Game (Module 2) */}
      {/* Zero-Cost Unmounting: As soon as completed, this component is unmounted and RAF cancelled */}
      {preflightPassed && !tunnelCompleted && (
        <PerspectiveTunnel
          onComplete={() => setTunnelCompleted(true)}
          onSkip={() => setTunnelCompleted(true)}
        />
      )}

      {/* Remote Takeover Animated Glowing Boundary */}
      {isRemoteControlGranted && (
        <div className="absolute inset-0 pointer-events-none border-2 border-purple-500/60 shadow-[inset_0_0_20px_rgba(163,113,247,0.35)] z-40 transition-all duration-300" />
      )}

      {/* Remote Action Live Notification Pill */}
      {remoteActionBanner && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-2xl liquid-glass border border-cyan-400/50 shadow-2xl flex items-center gap-2 animate-in fade-in slide-in-from-top duration-200 max-w-[calc(100vw-32px)]">
          <Bot size={15} className="text-cyan-400 animate-pulse shrink-0" />
          <span className="text-xs font-mono text-cyan-200 truncate">{remoteActionBanner}</span>
        </div>
      )}

      {/* Consent Modal for Remote Takeover (Module 5) */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
          <div className="max-w-md w-full liquid-glass rounded-3xl p-5 sm:p-6 border border-purple-500/40 shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-300">
                <Bot size={22} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white tracking-tight">
                  Grant AI Agent Remote Control?
                </h3>
                <p className="text-[11px] text-[#94a3b8]">
                  Co-pilot workspace takeover consent
                </p>
              </div>
            </div>

            <p className="text-xs text-[#cbd5e1] leading-relaxed mb-5">
              Allow C++ AI Agent to remotely control your editor, compiler, and inspector panels?
              The agent will be able to apply code fixes, execute compiler runs, and navigate
              memory traces on your behalf.
            </p>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/[0.08]">
              <button
                onClick={() => {
                  setShowConsentModal(false);
                  setIsRemoteControlGranted(false);
                }}
                className="px-4 py-2 rounded-xl text-xs text-[#94a3b8] hover:text-white transition"
              >
                Deny
              </button>
              <button
                onClick={() => {
                  setShowConsentModal(false);
                  setIsRemoteControlGranted(true);
                  setRemoteActionBanner('Agent Remote Takeover granted! Press Esc anytime to stop.');
                  setTimeout(() => setRemoteActionBanner(null), 4000);
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white shadow-sm transition active:scale-95"
              >
                <Check size={14} />
                <span>Grant Remote Control</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. 21st.dev FLOATING COMMAND NAVBAR */}
      <LiquidNavbar
        isAdmin={hasServerAdminAccess}
        activeFileId={activeFileId}
        saveStatus={saveStatus}
        onSelectTemplate={handleSelectTemplate}
        isRunning={isRunning}
        activeCode={activeCode}
        onRun={() => handleRun()}
        onStepDebug={handleStepDebug}
        engine={engine}
        onToggleEngine={setEngine}
        cppStandard={cppStandard}
        onSelectCppStandard={setCppStandard}
        buildMode={buildMode}
        onToggleBuildMode={handleToggleBuildMode}
        fps={fps}
        wsStatus={wsStatus}
        isLiveVoiceActive={isLiveVoiceActive}
        onToggleLiveVoice={handleToggleLiveVoice}
        isRemoteControlGranted={isRemoteControlGranted || isRemoteControlActive}
        onToggleRemoteControl={() => {
          if (isRemoteControlGranted || isRemoteControlActive) {
            setIsRemoteControlGranted(false);
            setIsRemoteControlActive(false);
            setRemoteControlStatus('idle');
            toast.info('AI Remote Control disabled');
          } else {
            setIsRemoteControlGranted(true);
            setIsRemoteControlActive(true);
            isRemoteControlAbortedRef.current = false;
            toast.success('🟢 Autonomous AI Remote Control enabled!');
          }
        }}
        onShareCode={handleShareCode}
        onExportFile={handleExportFile}
        onDownloadFile={handleDownloadActiveFile}
        onSaveFile={handleSaveFile}
        onSaveFileAs={() => handleSaveFile(true)}
        onSaveFolderToDisk={handleSaveFolderToDisk}
        onExportZip={handleExportWorkspaceZip}
        onExportPdf={handleExportPdf}
        onExportDocx={handleExportDocx}
        onExportDoc={handleExportDoc}
        onPrintCode={handlePrintCode}
        onOpenSettings={() => setIsSettingsOpen(true)}
        tier={agentSettings.selectedTier || 'auto'}
        keyCount={1}
        zenMode={zenMode}
        onToggleZenMode={toggleZenMode}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        fileCount={files.length}
        showFileExplorer={showFileExplorer}
        onToggleFileExplorer={() => setShowFileExplorer(!showFileExplorer)}
        showAgentPanel={showAgentPanel}
        onToggleAgentPanel={() => setShowAgentPanel(!showAgentPanel)}
        language={language}
        onSelectLanguage={handleLanguageChange}
        dialect={dialect}
        onSelectDialect={setDialect}
        autoOutput={autoOutput}
        onToggleAutoOutput={() => setAutoOutput((prev) => !prev)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onTriggerGrammarCheck={handleRunGrammarCheck}
      />

      {/* 4. MAIN WORKSPACE VIEWPORT */}
      {isMobile ? (
        /* MOBILE VIEWPORT (<768px): Single active panel + fixed bottom liquid glass navigation dock */
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative pb-14 pb-safe">
          {mobileTab === 'files' && (
            <div className="flex-1 overflow-hidden">
              <FileExplorer
                files={files}
                activeFileId={activeFileId}
                onSelectFile={(f) => {
                  handleSelectFile(f);
                  setMobileTab('editor');
                }}
                onCreateFile={(name) => {
                  handleCreateFile(name);
                  setMobileTab('editor');
                }}
                onDeleteFile={handleDeleteFile}
                onClearWorkspace={handleClearWorkspace}
                onRenameFile={handleRenameFile}
                onExport={handleExportFile}
                onSaveFile={handleSaveFile}
                onSaveFileAs={() => handleSaveFile(true)}
                onSaveFolderToDisk={handleSaveFolderToDisk}
                onExportZip={handleExportWorkspaceZip}
                onOpenFiles={handleOpenFiles}
                onOpenLocalFolder={handleOpenLocalFolder}
                onFilesLoaded={(loaded, targetId) => {
                  handleFilesLoaded(loaded, targetId);
                  setMobileTab('editor');
                }}
                onOpenBridgeModal={handleOpenBridge}
                onOpenNewFileModal={() => setIsNewFileModalOpen(true)}
                storageMode={storageMode}
                bridgeConnected={bridgeConnected}
                isAdmin={hasServerAdminAccess}
              />
            </div>
          )}

          {mobileTab === 'editor' && (
            <div className="flex-1 relative overflow-hidden flex flex-col">
              {files.length === 0 ? (
                <EmptyWorkspaceCard
                  onNewFile={() => setIsNewFileModalOpen(true)}
                  onOpenFiles={handleOpenFiles}
                  onOpenLocalFolder={handleOpenLocalFolder}
                  onOpenBridge={handleOpenBridge}
                  onFilesDropped={handleFilesLoaded}
                  onSelectTemplate={handleSelectTemplate}
                  isAdmin={hasServerAdminAccess}
                />
              ) : (
                <CodeEditor
                  code={activeCode}
                  activeFileName={activeFileId || 'main.cpp'}
                  onChange={handleCodeChange}
                  diagnostics={diagnostics}
                  activeLine={activeStepLine}
                  activeBugReport={selectedBugReport}
                  activeVariableChanges={activeStepSnapshot?.variableChanges}
                  activeExplanation={activeStepSnapshot?.explanation}
                  onExplainWithAI={handleExplainWithAI}
                  onSave={handleSaveFile}
                  onDownloadFile={handleDownloadActiveFile}
                  onSaveAs={() => handleSaveFile(true)}
                  onExportPdf={handleExportPdf}
                  onExportDocx={handleExportDocx}
                  onExportDoc={handleExportDoc}
                  onPrintCode={handlePrintCode}
                  onRun={() => {
                    handleRun();
                    setMobileTab('output');
                  }}
                  onFilesDropped={handleFilesLoaded}
                  files={files}
                  language={getLanguageDefinition(language).monacoLang}
                  onMount={(editor) => {
                    monacoEditorRef.current = editor;
                  }}
                  onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                />
              )}
            </div>
          )}

          {mobileTab === 'output' && (
            <div className="flex-1 flex flex-col overflow-hidden bg-ide-header/90">
              <UnifiedDockHeader
                activeTab={bottomTab}
                onChangeTab={setBottomTab}
                isRunning={isRunning}
                isWaitingForInput={executionResult?.status === 'waiting_for_input'}
                errorCount={diagnostics.filter((d) => d.severity === 'error').length}
                warningCount={diagnostics.filter((d) => d.severity === 'warning').length}
                hasMemorySteps={Boolean(executionResult?.executionSteps && executionResult.executionSteps.length > 0)}
                showStdinDrawer={showStdinDrawer}
                onToggleStdinDrawer={() => setShowStdinDrawer(!showStdinDrawer)}
                hasStdinContent={Boolean(stdinInput.trim())}
                showWarpCli={showWarpCli}
                onToggleWarpCli={() => setShowWarpCli(!showWarpCli)}
                onCopyOutput={handleCopyConsoleOutput}
                isCopied={isOutputCopied}
                onClear={() => setExecutionResult(null)}
                executionResult={executionResult}
                theme={theme}
                language={language}
              />
              <div className="flex-1 overflow-hidden">
                {(bottomTab === 'console' || bottomTab === 'problems') && (
                  <TerminalConsole
                    executionResult={executionResult}
                    diagnostics={diagnostics}
                    isRunning={isRunning}
                    stdinInput={stdinInput}
                    onStdinChange={setStdinInput}
                    onClear={() => setExecutionResult(null)}
                    onSendLiveInput={handleSendLiveInput}
                    onExplainWithAI={handleExplainWithAI}
                    showHeaderTabs={false}
                    activeTabOverride={bottomTab === 'problems' ? 'problems' : 'console'}
                    showStdinDrawerExternal={showStdinDrawer}
                    onToggleStdinDrawerExternal={() => setShowStdinDrawer(!showStdinDrawer)}
                    showWarpCliExternal={showWarpCli}
                    language={language}
                  />
                )}
                {(bottomTab === 'visualize' || bottomTab === 'memory') && (
                  <MemoryInspector
                    memorySnapshot={executionResult?.memorySnapshot || null}
                    activeStepIndex={activeStepIndex}
                    onStepChange={handleStepChange}
                  />
                )}
                {bottomTab === 'ast' && (
                  <CompilerInspector
                    tokens={tokens}
                    ast={ast}
                    scopes={scopes}
                    symbolTable={symbolTable}
                    onHoverLine={(line: number | null) => setActiveStepLine(line)}
                  />
                )}
              </div>
            </div>
          )}

          {mobileTab === 'ai' && (
            <div className="flex-1 overflow-hidden">
              <AIAgentPanel
                isAdmin={hasServerAdminAccess}
                diagnostics={diagnostics}
                bugReports={bugReports}
                isAnalyzing={isAnalyzing}
                settings={agentSettings}
                onOpenSettings={() => setIsSettingsOpen(true)}
                onUpdateTier={handleUpdateTier}
                onApplyFix={handleApplyFix}
                onApplyDiagnosticFix={(diag) => {
                  if (diag.suggestedFix) {
                    const lines = activeCode.split('\n');
                    if (diag.line > 0 && diag.line <= lines.length) {
                      lines[diag.line - 1] = diag.suggestedFix;
                      const updated = lines.join('\n');
                      setActiveCode(updated);
                      setSaveStatus('unsaved');
                      setTimeout(() => {
                        handleCompile(updated);
                        handleAnalyze(updated);
                      }, 200);
                      return;
                    }
                  }
                  handleSendChatMessage(
                    `Please fix the issue on Line ${diag.line}: "${diag.message}". Output the full corrected ${getLanguageDefinition(language)?.name || 'program'} code.`
                  );
                }}
                onApplyCodeToEditor={(newCode, targetLang) => {
                  handleApplyCodeToEditor(newCode, targetLang);
                  setMobileTab('editor');
                }}
                onSelectBugReport={setSelectedBugReport}
                selectedBugReportId={selectedBugReport?.id || null}
                onSendMessage={handleSendChatMessage}
                chatMessages={chatMessages}
                isChatLoading={isChatLoading}
                activeCode={activeCode}
                activeFileName={activeFileId}
                editorInstance={monacoEditorRef.current}
                compilerStdout={executionResult?.stdout}
                compilerStderr={executionResult?.stderr}
                isRemoteControlGranted={isRemoteControlGranted}
                isRemoteControlActive={isRemoteControlActive}
                remoteControlStatus={remoteControlStatus}
                remoteTargetFile={remoteTargetFile}
                onToggleRemoteControl={() => {
                  setIsRemoteControlActive((prev) => {
                    const next = !prev;
                    setIsRemoteControlGranted(next);
                    if (next) {
                      isRemoteControlAbortedRef.current = false;
                      toast.success('🟢 Autonomous AI Remote Control enabled!');
                    } else {
                      toast.info('AI Remote Control disabled');
                    }
                    return next;
                  });
                }}
                onStopRemoteControl={() => {
                  isRemoteControlAbortedRef.current = true;
                  setRemoteControlStatus('idle');
                  toast.info('Remote Control stopped.');
                }}
                onRequestRemoteControl={() => {
                  isRemoteControlAbortedRef.current = false;
                  setIsRemoteControlActive(true);
                  setIsRemoteControlGranted(true);
                  toast.success('🟢 Autonomous AI Remote Control enabled!');
                }}
                onRevokeRemoteControl={() => {
                  setIsRemoteControlActive(false);
                  setIsRemoteControlGranted(false);
                  setRemoteControlStatus('idle');
                  toast.info('AI Remote Control disabled');
                }}
                isLiveVoiceActive={isLiveVoiceActive}
                onToggleLiveVoice={handleToggleLiveVoice}
                fileCount={files.length}
                activeLanguage={effectiveLanguage}
                pseudocodeDialect={dialect}
                activeTab={agentPanelTab}
                onTabChange={setAgentPanelTab}
                onTriggerGrammarCheck={handleRunGrammarCheck}
                grammarResult={grammarResult}
                isGrammarChecking={isGrammarChecking}
                onClearChat={handleClearChat}
                threads={threads}
                activeThreadId={activeThreadId}
                onCreateThread={handleCreateThread}
                onSwitchThread={handleSwitchThread}
                onDeleteThread={handleDeleteThread}
                onRenameThread={handleRenameThread}
                thinkingLevelOverride={thinkingLevelOverride}
                onUpdateThinkingLevel={handleUpdateThinkingLevel}
                onStopStreaming={handleStopStreaming}
              />
            </div>
          )}

          {/* Floating Mobile Liquid-Glass Bottom Navigation Bar */}
          <nav className="fixed bottom-0 left-0 right-0 z-40 bg-ide-header/95 dark:bg-[#070b14]/95 backdrop-blur-2xl border-t border-ide-border pb-safe flex items-center justify-around h-14 select-none shadow-[0_-4px_20px_rgba(0,0,0,0.3)]">
            <button
              onClick={() => setMobileTab('editor')}
              className={`flex flex-col items-center justify-center flex-1 h-full py-1 transition relative ${
                mobileTab === 'editor'
                  ? 'text-cyan-500 dark:text-cyan-400 font-semibold'
                  : 'text-ide-muted hover:text-ide-text'
              }`}
            >
              <FileCode size={18} />
              <span className="text-[10px] tracking-tight mt-0.5">Code</span>
              {mobileTab === 'editor' && (
                <span className="absolute bottom-0.5 w-6 h-0.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
              )}
            </button>

            <button
              onClick={() => setMobileTab('output')}
              className={`flex flex-col items-center justify-center flex-1 h-full py-1 transition relative ${
                mobileTab === 'output'
                  ? 'text-cyan-500 dark:text-cyan-400 font-semibold'
                  : 'text-ide-muted hover:text-ide-text'
              }`}
            >
              <div className="relative">
                <TerminalIcon size={18} />
                {isRunning && (
                  <span className="absolute -top-1 -right-1.5 w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                )}
                {diagnostics.some((d) => d.severity === 'error') && !isRunning && (
                  <span className="absolute -top-1 -right-1.5 w-2 h-2 rounded-full bg-red-500" />
                )}
              </div>
              <span className="text-[10px] tracking-tight mt-0.5">Output</span>
              {mobileTab === 'output' && (
                <span className="absolute bottom-0.5 w-6 h-0.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
              )}
            </button>

            <button
              onClick={() => setMobileTab('ai')}
              className={`flex flex-col items-center justify-center flex-1 h-full py-1 transition relative ${
                mobileTab === 'ai'
                  ? 'text-cyan-500 dark:text-cyan-400 font-semibold'
                  : 'text-ide-muted hover:text-ide-text'
              }`}
            >
              <div className="relative">
                <Bot size={18} />
                {(diagnostics.length > 0 || bugReports.length > 0) && (
                  <span className="absolute -top-1 -right-2 px-1 py-0.2 rounded-full text-[8px] bg-red-500 text-white font-mono font-bold leading-tight">
                    {diagnostics.length + bugReports.length}
                  </span>
                )}
              </div>
              <span className="text-[10px] tracking-tight mt-0.5">Copilot</span>
              {mobileTab === 'ai' && (
                <span className="absolute bottom-0.5 w-6 h-0.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
              )}
            </button>

            <button
              onClick={() => setMobileTab('files')}
              className={`flex flex-col items-center justify-center flex-1 h-full py-1 transition relative ${
                mobileTab === 'files'
                  ? 'text-cyan-500 dark:text-cyan-400 font-semibold'
                  : 'text-ide-muted hover:text-ide-text'
              }`}
            >
              <div className="relative">
                <FolderClosed size={18} />
                {files.length > 0 && (
                  <span className="absolute -top-1 -right-2 px-1 py-0.2 rounded-full text-[8px] bg-cyan-500/20 text-cyan-400 border border-cyan-400/30 font-mono font-bold leading-tight">
                    {files.length}
                  </span>
                )}
              </div>
              <span className="text-[10px] tracking-tight mt-0.5">Files</span>
              {mobileTab === 'files' && (
                <span className="absolute bottom-0.5 w-6 h-0.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
              )}
            </button>
          </nav>
        </div>
      ) : isTablet ? (
        /* TABLET VIEWPORT (768px - 1024px): Full-width editor + overlay sidebars */
        <div className="flex-1 flex overflow-hidden relative">
          {/* Slide-over Left Drawer for Files */}
          {showFileExplorer && (
            <div className="fixed inset-0 z-40 flex">
              <div
                className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
                onClick={() => setShowFileExplorer(false)}
              />
              <aside className="relative z-50 w-72 sm:w-80 h-full bg-ide-surface/95 backdrop-blur-2xl border-r border-ide-border shadow-2xl animate-in slide-in-from-left duration-200">
                <FileExplorer
                  files={files}
                  activeFileId={activeFileId}
                  onSelectFile={(f) => {
                    handleSelectFile(f);
                    setShowFileExplorer(false);
                  }}
                  onCreateFile={handleCreateFile}
                  onDeleteFile={handleDeleteFile}
                  onClearWorkspace={handleClearWorkspace}
                  onRenameFile={handleRenameFile}
                  onExport={handleExportFile}
                  onSaveFile={handleSaveFile}
                  onSaveFileAs={() => handleSaveFile(true)}
                  onSaveFolderToDisk={handleSaveFolderToDisk}
                  onExportZip={handleExportWorkspaceZip}
                  onOpenFiles={handleOpenFiles}
                  onOpenLocalFolder={handleOpenLocalFolder}
                  onFilesLoaded={handleFilesLoaded}
                  onOpenBridgeModal={handleOpenBridge}
                  onOpenNewFileModal={() => setIsNewFileModalOpen(true)}
                  storageMode={storageMode}
                  bridgeConnected={bridgeConnected}
                  isAdmin={hasServerAdminAccess}
                  onClose={() => setShowFileExplorer(false)}
                  onMinimize={() => setShowFileExplorer(false)}
                />
              </aside>
            </div>
          )}

          {/* Central Monaco Editor + Bottom Dock (Takes 100% width on Tablet) */}
          <main className="flex-1 flex flex-col min-w-0">
            <div className="flex-1 min-h-[35%] relative">
              {files.length === 0 ? (
                <EmptyWorkspaceCard
                  onNewFile={() => setIsNewFileModalOpen(true)}
                  onOpenFiles={handleOpenFiles}
                  onOpenLocalFolder={handleOpenLocalFolder}
                  onOpenBridge={handleOpenBridge}
                  onFilesDropped={handleFilesLoaded}
                  onSelectTemplate={handleSelectTemplate}
                  isAdmin={hasServerAdminAccess}
                />
              ) : (
                <CodeEditor
                  code={activeCode}
                  activeFileName={activeFileId || 'main.cpp'}
                  onChange={handleCodeChange}
                  diagnostics={diagnostics}
                  activeLine={activeStepLine}
                  activeBugReport={selectedBugReport}
                  activeVariableChanges={activeStepSnapshot?.variableChanges}
                  activeExplanation={activeStepSnapshot?.explanation}
                  onExplainWithAI={handleExplainWithAI}
                  onSave={handleSaveFile}
                  onDownloadFile={handleDownloadActiveFile}
                  onSaveAs={() => handleSaveFile(true)}
                  onExportPdf={handleExportPdf}
                  onExportDocx={handleExportDocx}
                  onExportDoc={handleExportDoc}
                  onPrintCode={handlePrintCode}
                  onRun={() => handleRun()}
                  onFilesDropped={handleFilesLoaded}
                  files={files}
                  language={getLanguageDefinition(language).monacoLang}
                  onMount={(editor) => {
                    monacoEditorRef.current = editor;
                  }}
                  onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                />
              )}
            </div>

            {/* Horizontal Pointer-Event Resizable Splitter (Tablet) */}
            <ResizableSplitter
              direction="horizontal"
              themeColor="cyan"
              onResize={(delta) =>
                setBottomDockHeight((prev) => Math.max(140, Math.min(550, prev - delta)))
              }
              onReset={() => setBottomDockHeight(270)}
              title="Drag to resize Bottom Dock (Double-tap to reset)"
            />

            {/* Bottom Dock */}
            <div
              style={{ height: `${bottomDockHeight}px` }}
              className="flex-shrink-0 flex flex-col bg-ide-header/90 border-t border-ide-border"
            >
              <UnifiedDockHeader
                activeTab={bottomTab}
                onChangeTab={setBottomTab}
                isRunning={isRunning}
                isWaitingForInput={executionResult?.status === 'waiting_for_input'}
                errorCount={diagnostics.filter((d) => d.severity === 'error').length}
                warningCount={diagnostics.filter((d) => d.severity === 'warning').length}
                hasMemorySteps={Boolean(executionResult?.executionSteps && executionResult.executionSteps.length > 0)}
                showStdinDrawer={showStdinDrawer}
                onToggleStdinDrawer={() => setShowStdinDrawer(!showStdinDrawer)}
                hasStdinContent={Boolean(stdinInput.trim())}
                showWarpCli={showWarpCli}
                onToggleWarpCli={() => setShowWarpCli(!showWarpCli)}
                onCopyOutput={handleCopyConsoleOutput}
                isCopied={isOutputCopied}
                onClear={() => setExecutionResult(null)}
                executionResult={executionResult}
                theme={theme}
                language={language}
              />
              <div className="flex-1 overflow-hidden">
                {(bottomTab === 'console' || bottomTab === 'problems') && (
                  <TerminalConsole
                    executionResult={executionResult}
                    diagnostics={diagnostics}
                    isRunning={isRunning}
                    stdinInput={stdinInput}
                    onStdinChange={setStdinInput}
                    onClear={() => setExecutionResult(null)}
                    onSendLiveInput={handleSendLiveInput}
                    onExplainWithAI={handleExplainWithAI}
                    showHeaderTabs={false}
                    activeTabOverride={bottomTab === 'problems' ? 'problems' : 'console'}
                    showStdinDrawerExternal={showStdinDrawer}
                    onToggleStdinDrawerExternal={() => setShowStdinDrawer(!showStdinDrawer)}
                    showWarpCliExternal={showWarpCli}
                    language={language}
                  />
                )}
                {(bottomTab === 'visualize' || bottomTab === 'memory') && (
                  <MemoryInspector
                    memorySnapshot={executionResult?.memorySnapshot || null}
                    activeStepIndex={activeStepIndex}
                    onStepChange={handleStepChange}
                  />
                )}
                {bottomTab === 'ast' && (
                  <CompilerInspector
                    tokens={tokens}
                    ast={ast}
                    scopes={scopes}
                    symbolTable={symbolTable}
                    onHoverLine={(line: number | null) => setActiveStepLine(line)}
                  />
                )}
              </div>
            </div>
          </main>

          {/* Slide-over Right Drawer for AI Assistant */}
          {showAgentPanel && (
            <div className="fixed inset-0 z-40 flex justify-end">
              <div
                className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
                onClick={() => setShowAgentPanel(false)}
              />
              <aside className="relative z-50 w-80 sm:w-96 h-full bg-ide-surface/95 backdrop-blur-2xl border-l border-ide-border shadow-2xl animate-in slide-in-from-right duration-200">
                <AIAgentPanel
                  isAdmin={hasServerAdminAccess}
                  diagnostics={diagnostics}
                  bugReports={bugReports}
                  isAnalyzing={isAnalyzing}
                  settings={agentSettings}
                  onOpenSettings={() => setIsSettingsOpen(true)}
                  onUpdateTier={handleUpdateTier}
                  onApplyFix={handleApplyFix}
                  onApplyDiagnosticFix={(diag) => {
                    if (diag.suggestedFix) {
                      const lines = activeCode.split('\n');
                      if (diag.line > 0 && diag.line <= lines.length) {
                        lines[diag.line - 1] = diag.suggestedFix;
                        const updated = lines.join('\n');
                        setActiveCode(updated);
                        setSaveStatus('unsaved');
                        setTimeout(() => {
                          handleCompile(updated);
                          handleAnalyze(updated);
                        }, 200);
                        return;
                      }
                    }
                    handleSendChatMessage(
                      `Please fix the issue on Line ${diag.line}: "${diag.message}". Output the full corrected ${getLanguageDefinition(language)?.name || 'program'} code.`
                    );
                  }}
                  onApplyCodeToEditor={(newCode, targetLang) => {
                    handleApplyCodeToEditor(newCode, targetLang);
                  }}
                  onSelectBugReport={setSelectedBugReport}
                  selectedBugReportId={selectedBugReport?.id || null}
                  onSendMessage={handleSendChatMessage}
                  chatMessages={chatMessages}
                  isChatLoading={isChatLoading}
                  activeCode={activeCode}
                  activeFileName={activeFileId}
                  editorInstance={monacoEditorRef.current}
                  compilerStdout={executionResult?.stdout}
                  compilerStderr={executionResult?.stderr}
                  isRemoteControlGranted={isRemoteControlGranted}
                  isRemoteControlActive={isRemoteControlActive}
                  remoteControlStatus={remoteControlStatus}
                  remoteTargetFile={remoteTargetFile}
                  onToggleRemoteControl={() => {
                    setIsRemoteControlActive((prev) => {
                      const next = !prev;
                      setIsRemoteControlGranted(next);
                      if (next) {
                        isRemoteControlAbortedRef.current = false;
                        toast.success('🟢 Autonomous AI Remote Control enabled!');
                      } else {
                        toast.info('AI Remote Control disabled');
                      }
                      return next;
                    });
                  }}
                  onStopRemoteControl={() => {
                    isRemoteControlAbortedRef.current = true;
                    setRemoteControlStatus('idle');
                    toast.info('Remote Control stopped.');
                  }}
                  onRequestRemoteControl={() => {
                    isRemoteControlAbortedRef.current = false;
                    setIsRemoteControlActive(true);
                    setIsRemoteControlGranted(true);
                    toast.success('🟢 Autonomous AI Remote Control enabled!');
                  }}
                  onRevokeRemoteControl={() => {
                    setIsRemoteControlActive(false);
                    setIsRemoteControlGranted(false);
                    setRemoteControlStatus('idle');
                    toast.info('AI Remote Control disabled');
                  }}
                  isLiveVoiceActive={isLiveVoiceActive}
                  onToggleLiveVoice={handleToggleLiveVoice}
                  fileCount={files.length}
                  onClose={() => setShowAgentPanel(false)}
                  onMinimize={() => setShowAgentPanel(false)}
                  activeLanguage={effectiveLanguage}
                  pseudocodeDialect={dialect}
                  activeTab={agentPanelTab}
                  onTabChange={setAgentPanelTab}
                  onTriggerGrammarCheck={handleRunGrammarCheck}
                  grammarResult={grammarResult}
                  isGrammarChecking={isGrammarChecking}
                  onClearChat={handleClearChat}
                  threads={threads}
                  activeThreadId={activeThreadId}
                  onCreateThread={handleCreateThread}
                  onSwitchThread={handleSwitchThread}
                  onDeleteThread={handleDeleteThread}
                  onRenameThread={handleRenameThread}
                  thinkingLevelOverride={thinkingLevelOverride}
                  onUpdateThinkingLevel={handleUpdateThinkingLevel}
                  onStopStreaming={handleStopStreaming}
                />
              </aside>
            </div>
          )}
        </div>
      ) : (
        /* DESKTOP VIEWPORT (>=1024px): Hardware-Accelerated Resizable Split Panels */
        <div className="flex flex-row flex-1 w-full h-full min-h-0 min-w-0 overflow-hidden relative">
          {/* Left: Collapsible Resizable File Explorer */}
          {showFileExplorer ? (
            <>
              <aside
                style={{ width: `${Math.max(200, Math.min(420, fileTreeWidth))}px` }}
                className="shrink-0 min-w-[200px] max-w-[420px] h-full overflow-hidden flex flex-col bg-ide-surface/90 border-r border-ide-border"
              >
                <FileExplorer
                  files={files}
                  activeFileId={activeFileId}
                  onSelectFile={handleSelectFile}
                  onCreateFile={handleCreateFile}
                  onDeleteFile={handleDeleteFile}
                  onClearWorkspace={handleClearWorkspace}
                  onRenameFile={handleRenameFile}
                  onExport={handleExportFile}
                  onSaveFile={handleSaveFile}
                  onSaveFileAs={() => handleSaveFile(true)}
                  onSaveFolderToDisk={handleSaveFolderToDisk}
                  onExportZip={handleExportWorkspaceZip}
                  onOpenFiles={handleOpenFiles}
                  onOpenLocalFolder={handleOpenLocalFolder}
                  onFilesLoaded={handleFilesLoaded}
                  onOpenBridgeModal={handleOpenBridge}
                  onOpenNewFileModal={() => setIsNewFileModalOpen(true)}
                  storageMode={storageMode}
                  bridgeConnected={bridgeConnected}
                  isAdmin={hasServerAdminAccess}
                  onClose={() => setShowFileExplorer(false)}
                  onMinimize={() => setShowFileExplorer(false)}
                />
              </aside>
              <ResizableSplitter
                direction="vertical"
                onResize={(delta) =>
                  setFileTreeWidth((prev) => Math.max(200, Math.min(420, prev + delta)))
                }
                onReset={() => setFileTreeWidth(DEFAULT_LAYOUT.leftWidth)}
                title="Drag to resize File Explorer (Double-click to reset)"
              />
            </>
          ) : (
            /* Left Collapsed Strip (Activity Rail) - ONLY renders icon buttons, NO file tree or vertical text */
            <aside
              onClick={() => setShowFileExplorer(true)}
              className="w-9 shrink-0 h-full border-r border-ide-border bg-ide-surface/80 hover:bg-ide-surface flex flex-col items-center py-3 cursor-pointer group transition-colors select-none"
              title="Expand File Explorer (Ctrl+B)"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowFileExplorer(true);
                }}
                className="p-1.5 rounded-lg text-ide-muted group-hover:text-cyan-400 group-hover:bg-cyan-500/10 transition relative"
                title="Expand File Explorer (Ctrl+B)"
              >
                <FolderClosed size={16} />
                {files.length > 0 && (
                  <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-cyan-400" />
                )}
              </button>
            </aside>
          )}

          {/* Center: Editor + Bottom Inspection Dock */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative">
            <div className="flex-1 min-w-0 min-h-0 relative overflow-hidden flex flex-col">
              {files.length === 0 ? (
                <EmptyWorkspaceCard
                  onNewFile={() => setIsNewFileModalOpen(true)}
                  onOpenFiles={handleOpenFiles}
                  onOpenLocalFolder={handleOpenLocalFolder}
                  onOpenBridge={handleOpenBridge}
                  onFilesDropped={handleFilesLoaded}
                  onSelectTemplate={handleSelectTemplate}
                  isAdmin={hasServerAdminAccess}
                />
              ) : (
                <CodeEditor
                  code={activeCode}
                  activeFileName={activeFileId || 'main.cpp'}
                  onChange={handleCodeChange}
                  diagnostics={diagnostics}
                  activeLine={activeStepLine}
                  activeBugReport={selectedBugReport}
                  activeVariableChanges={activeStepSnapshot?.variableChanges}
                  activeExplanation={activeStepSnapshot?.explanation}
                  onExplainWithAI={handleExplainWithAI}
                  onSave={handleSaveFile}
                  onDownloadFile={handleDownloadActiveFile}
                  onSaveAs={() => handleSaveFile(true)}
                  onExportPdf={handleExportPdf}
                  onExportDocx={handleExportDocx}
                  onExportDoc={handleExportDoc}
                  onPrintCode={handlePrintCode}
                  onRun={() => handleRun()}
                  onFilesDropped={handleFilesLoaded}
                  files={files}
                  language={getLanguageDefinition(language).monacoLang}
                  onMount={(editor) => {
                    monacoEditorRef.current = editor;
                  }}
                  onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                />
              )}
            </div>

            <ResizableSplitter
              direction="horizontal"
              onResize={(delta) =>
                setBottomDockHeight((prev) => Math.max(140, Math.min(500, prev - delta)))
              }
              onReset={() => setBottomDockHeight(DEFAULT_LAYOUT.bottomHeight)}
              title="Drag to resize dock (Double-click to reset)"
            />

            <div
              style={{ height: `${Math.max(140, Math.min(500, bottomDockHeight))}px` }}
              className="shrink-0 flex flex-col bg-ide-header/90 border-t border-ide-border overflow-hidden"
            >
              <UnifiedDockHeader
                activeTab={bottomTab}
                onChangeTab={setBottomTab}
                isRunning={isRunning}
                isWaitingForInput={executionResult?.status === 'waiting_for_input'}
                errorCount={diagnostics.filter((d) => d.severity === 'error').length}
                warningCount={diagnostics.filter((d) => d.severity === 'warning').length}
                hasMemorySteps={Boolean(executionResult?.executionSteps && executionResult.executionSteps.length > 0)}
                showStdinDrawer={showStdinDrawer}
                onToggleStdinDrawer={() => setShowStdinDrawer(!showStdinDrawer)}
                hasStdinContent={Boolean(stdinInput.trim())}
                showWarpCli={showWarpCli}
                onToggleWarpCli={() => setShowWarpCli(!showWarpCli)}
                onCopyOutput={handleCopyConsoleOutput}
                isCopied={isOutputCopied}
                onClear={() => setExecutionResult(null)}
                executionResult={executionResult}
                theme={theme}
                language={language}
              />
              <div className="flex-1 min-h-0 overflow-hidden">
                {(bottomTab === 'console' || bottomTab === 'problems') && (
                  <TerminalConsole
                    executionResult={executionResult}
                    diagnostics={diagnostics}
                    isRunning={isRunning}
                    stdinInput={stdinInput}
                    onStdinChange={setStdinInput}
                    onClear={() => setExecutionResult(null)}
                    onSendLiveInput={handleSendLiveInput}
                    onExplainWithAI={handleExplainWithAI}
                    showHeaderTabs={false}
                    activeTabOverride={bottomTab === 'problems' ? 'problems' : 'console'}
                    showStdinDrawerExternal={showStdinDrawer}
                    onToggleStdinDrawerExternal={() => setShowStdinDrawer(!showStdinDrawer)}
                    showWarpCliExternal={showWarpCli}
                    language={language}
                  />
                )}
                {(bottomTab === 'visualize' || bottomTab === 'memory') && (
                  <MemoryInspector
                    memorySnapshot={executionResult?.memorySnapshot || null}
                    activeStepIndex={activeStepIndex}
                    onStepChange={handleStepChange}
                  />
                )}
                {bottomTab === 'ast' && (
                  <CompilerInspector
                    tokens={tokens}
                    ast={ast}
                    scopes={scopes}
                    symbolTable={symbolTable}
                    onHoverLine={(line: number | null) => setActiveStepLine(line)}
                  />
                )}
              </div>
            </div>
          </main>

          {/* Right: Collapsible Resizable AI Agent Panel */}
          {showAgentPanel ? (
            <>
              <ResizableSplitter
                direction="vertical"
                themeColor="purple"
                onResize={(delta) =>
                  setAgentPanelWidth((prev) => Math.max(300, Math.min(520, prev - delta)))
                }
                onReset={() => setAgentPanelWidth(DEFAULT_LAYOUT.rightWidth)}
                title="Drag to resize AI Copilot (Double-click to reset)"
              />
              <aside
                style={{ width: `${Math.max(300, Math.min(520, agentPanelWidth))}px` }}
                className="shrink-0 min-w-[300px] max-w-[520px] h-full overflow-hidden flex flex-col bg-ide-surface/95 border-l border-ide-border"
              >
                <AIAgentPanel
                  isAdmin={hasServerAdminAccess}
                  diagnostics={diagnostics}
                  bugReports={bugReports}
                  isAnalyzing={isAnalyzing}
                  settings={agentSettings}
                  onOpenSettings={() => setIsSettingsOpen(true)}
                  onUpdateTier={handleUpdateTier}
                  onApplyFix={handleApplyFix}
                  onApplyDiagnosticFix={(diag) => {
                    if (diag.suggestedFix) {
                      const lines = activeCode.split('\n');
                      if (diag.line > 0 && diag.line <= lines.length) {
                        lines[diag.line - 1] = diag.suggestedFix;
                        const updated = lines.join('\n');
                        setActiveCode(updated);
                        setSaveStatus('unsaved');
                        setTimeout(() => {
                          handleCompile(updated);
                          handleAnalyze(updated);
                        }, 200);
                        return;
                      }
                    }
                    handleSendChatMessage(
                      `Please fix the issue on Line ${diag.line}: "${diag.message}". Output the full corrected ${getLanguageDefinition(language)?.name || 'program'} code.`
                    );
                  }}
                  onApplyCodeToEditor={(newCode, targetLang) => {
                    handleApplyCodeToEditor(newCode, targetLang);
                  }}
                  onSelectBugReport={setSelectedBugReport}
                  selectedBugReportId={selectedBugReport?.id || null}
                  onSendMessage={handleSendChatMessage}
                  chatMessages={chatMessages}
                  isChatLoading={isChatLoading}
                  activeCode={activeCode}
                  activeFileName={activeFileId}
                  editorInstance={monacoEditorRef.current}
                  compilerStdout={executionResult?.stdout}
                  compilerStderr={executionResult?.stderr}
                  isRemoteControlGranted={isRemoteControlGranted}
                  isRemoteControlActive={isRemoteControlActive}
                  remoteControlStatus={remoteControlStatus}
                  remoteTargetFile={remoteTargetFile}
                  onToggleRemoteControl={() => {
                    setIsRemoteControlActive((prev) => {
                      const next = !prev;
                      setIsRemoteControlGranted(next);
                      if (next) {
                        isRemoteControlAbortedRef.current = false;
                        toast.success('🟢 Autonomous AI Remote Control enabled!');
                      } else {
                        toast.info('AI Remote Control disabled');
                      }
                      return next;
                    });
                  }}
                  onStopRemoteControl={() => {
                    isRemoteControlAbortedRef.current = true;
                    setRemoteControlStatus('idle');
                    toast.info('Remote Control stopped.');
                  }}
                  onRequestRemoteControl={() => {
                    isRemoteControlAbortedRef.current = false;
                    setIsRemoteControlActive(true);
                    setIsRemoteControlGranted(true);
                    toast.success('🟢 Autonomous AI Remote Control enabled!');
                  }}
                  onRevokeRemoteControl={() => {
                    setIsRemoteControlActive(false);
                    setIsRemoteControlGranted(false);
                    setRemoteControlStatus('idle');
                    toast.info('AI Remote Control disabled');
                  }}
                  isLiveVoiceActive={isLiveVoiceActive}
                  onToggleLiveVoice={handleToggleLiveVoice}
                  fileCount={files.length}
                  onClose={() => setShowAgentPanel(false)}
                  onMinimize={() => setShowAgentPanel(false)}
                  activeLanguage={effectiveLanguage}
                  pseudocodeDialect={dialect}
                  activeTab={agentPanelTab}
                  onTabChange={setAgentPanelTab}
                  onTriggerGrammarCheck={handleRunGrammarCheck}
                  grammarResult={grammarResult}
                  isGrammarChecking={isGrammarChecking}
                  onClearChat={handleClearChat}
                  threads={threads}
                  activeThreadId={activeThreadId}
                  onCreateThread={handleCreateThread}
                  onSwitchThread={handleSwitchThread}
                  onDeleteThread={handleDeleteThread}
                  onRenameThread={handleRenameThread}
                  thinkingLevelOverride={thinkingLevelOverride}
                  onUpdateThinkingLevel={handleUpdateThinkingLevel}
                  onStopStreaming={handleStopStreaming}
                />
              </aside>
            </>
          ) : (
            /* Right Collapsed Strip (Activity Rail) - ONLY renders icon buttons, NO chat text or vertical text */
            <aside
              onClick={() => setShowAgentPanel(true)}
              className="w-9 shrink-0 h-full border-l border-ide-border bg-ide-surface/80 hover:bg-ide-surface flex flex-col items-center py-3 cursor-pointer group transition-colors select-none"
              title="Expand AI Copilot (Ctrl+I)"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowAgentPanel(true);
                }}
                className="p-1.5 rounded-lg text-ide-muted group-hover:text-purple-400 group-hover:bg-purple-500/10 transition relative"
                title="Expand AI Copilot (Ctrl+I)"
              >
                <Bot size={16} />
                {(diagnostics.length > 0 || bugReports.length > 0) && (
                  <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-red-500" />
                )}
              </button>
            </aside>
          )}
        </div>
      )}

      {/* 5. MODALS & DIALOGS */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        activeLanguage={language}
        onSelectLanguage={handleLanguageChange}
        activeDialect={dialect}
        onSelectDialect={setDialect}
        autoOutput={autoOutput}
        onToggleAutoOutput={() => setAutoOutput((prev) => !prev)}
        onRun={() => handleRun()}
        onStepDebug={handleStepDebug}
        engine={engine}
        onToggleEngine={setEngine}
        showFileExplorer={showFileExplorer}
        onToggleFileExplorer={() => setShowFileExplorer((prev) => !prev)}
        showAgentPanel={showAgentPanel}
        onToggleAgentPanel={() => setShowAgentPanel((prev) => !prev)}
        zenMode={zenMode}
        onToggleZenMode={toggleZenMode}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onNewFile={() => setIsNewFileModalOpen(true)}
        onClearWorkspace={handleClearWorkspace}
        onOpenFiles={handleOpenFiles}
        onOpenFolder={handleOpenLocalFolder}
        onShare={handleShareCode}
        onShareCodeContext={handleShareCodeContextToAI}
        onExport={handleExportFile}
      />

      <LocalBridgeModal
        isOpen={isBridgeModalOpen && hasServerAdminAccess}
        adminToken={adminToken}
        onClose={() => setIsBridgeModalOpen(false)}
        onFilesLoaded={handleBridgeFilesLoaded}
        onBridgeStatusChange={setBridgeConnected}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={agentSettings}
        isAdmin={hasServerAdminAccess}
        buildMode={buildMode}
        onToggleBuildMode={handleToggleBuildMode}
        onSaveSettings={(newSettings) => {
          const sanitizedSettings = {
            ...newSettings,
            remoteControlEnabled: hasServerAdminAccess ? Boolean(newSettings.remoteControlEnabled) : false,
          };
          setAgentSettings(sanitizedSettings);
          // Defensive SAST Hardening: Strip plain API keys before saving to unencrypted localStorage
          const { apiKey: _k, apiKeys: _ks, ...safeSettings } = sanitizedSettings as any;
          localStorage.setItem('cpp_studio_settings', JSON.stringify(safeSettings));
          if (sanitizedSettings.remoteControlEnabled && hasServerAdminAccess) {
            setIsRemoteControlGranted(true);
            setIsRemoteControlActive(true);
            isRemoteControlAbortedRef.current = false;
          } else {
            setIsRemoteControlGranted(false);
            setIsRemoteControlActive(false);
          }
        }}
      />

      <NewFileModal
        isOpen={isNewFileModalOpen}
        onClose={() => setIsNewFileModalOpen(false)}
        onCreateFile={handleCreateFile}
        activeLanguage={effectiveLanguage}
        existingFileNames={files.map((f) => f.name)}
      />

      {/* Desktop Stacked Toast Notifications */}
      <Toaster position="bottom-right" richColors theme={theme === 'dark' ? 'dark' : 'light'} />
    </div>
  );
};
