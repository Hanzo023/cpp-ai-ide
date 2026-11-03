import React, { useState, useEffect, useRef, useCallback } from 'react';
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
import { LiquidNavbar, LiquidNavItem, NimbusIcons } from './components/navbar/LiquidNavbar';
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
} from './types';
import { decryptSecret } from './utils/cryptoVault';

export const App: React.FC = () => {
  // Preflight & 3D Perspective Tunnel Hero Lifecycle
  const [preflightPassed, setPreflightPassed] = useState<boolean>(false);
  const [tunnelCompleted, setTunnelCompleted] = useState<boolean>(false);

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

  // Reverse WebSocket Bridge & Local File System Access state (Module 2)
  const [isBridgeModalOpen, setIsBridgeModalOpen] = useState<boolean>(false);
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);
  const [storageMode, setStorageMode] = useState<'cloud' | 'local_fs' | 'bridge'>('cloud');

  // Compiler & Runtime
  const [engine, setEngine] = useState<'introspective' | 'native'>('introspective');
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

  // Bottom Dock Tab
  const [bottomTab, setBottomTab] = useState<'terminal' | 'compiler' | 'memory'>('terminal');

  // AI Agent & Reports
  const [bugReports, setBugReports] = useState<AIBugReport[]>([]);
  const [selectedBugReport, setSelectedBugReport] = useState<AIBugReport | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');

  // Gemini Live Voice & Remote Control
  const [isLiveVoiceActive, setIsLiveVoiceActive] = useState<boolean>(false);
  const [isRemoteControlGranted, setIsRemoteControlGranted] = useState<boolean>(false);
  const [showConsentModal, setShowConsentModal] = useState<boolean>(false);
  const [remoteActionBanner, setRemoteActionBanner] = useState<string | null>(null);

  // WebSocket Connection State
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline'>('reconnecting');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<any>(null);
  const reconnectAttemptsRef = useRef<number>(0);

  // Agent Settings with Encrypted Vault (Default: Gemini 3.5 Flash-Lite for sub-second speed)
  const [agentSettings, setAgentSettings] = useState<AgentSettings>({
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    watchMode: true,
    debounceMs: 600,
    remoteControlEnabled: false,
  });

  const debounceTimerRef = useRef<any>(null);

  // Load Saved Settings from localStorage on Mount & clean up deprecated models
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cpp_studio_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Automatically migrate deprecated or slow models to gemini-3.5-flash-lite
        if (
          !parsed.model ||
          parsed.model.includes('1.5') ||
          parsed.model.includes('2.0') ||
          parsed.model.includes('2.5') ||
          parsed.model === 'gemini-3.8-flash'
        ) {
          parsed.model = 'gemini-3.5-flash-lite';
        }
        setAgentSettings((prev) => ({ ...prev, ...parsed }));
      }
    } catch {
      // ignore
    }
  }, []);

  // Secure WebSocket Connection with Exponential Backoff Auto-Reconnect
  const connectWebSocket = useCallback(() => {
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;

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
            if (msg.diagnostics) setDiagnostics(msg.diagnostics);
            if (msg.reports) setBugReports(msg.reports);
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

  // Load Workspace Files on Mount
  useEffect(() => {
    fetch('/api/workspace/files')
      .then((res) => res.json())
      .then((data) => {
        if (data.files && data.files.length > 0) {
          setFiles(data.files);
          setActiveFileId(data.files[0].id);
          setActiveCode(data.files[0].content);
        }
      })
      .catch((err) => console.error('Failed to load workspace files:', err));
  }, []);

  // Keyboard shortcut for Zen Mode (Ctrl+\) and Esc to cancel Remote Control
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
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
  }, [zenMode, isRemoteControlGranted]);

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

  // Helper to fetch decrypted API key and custom endpoint for network calls
  const getCredentialsForProvider = async (prov: string): Promise<{ apiKey: string; customEndpoint?: string }> => {
    const encKey = localStorage.getItem(`cpp_studio_key_${prov}`);
    const key = encKey ? await decryptSecret(encKey) : agentSettings.apiKey || '';

    const encEp = localStorage.getItem(`cpp_studio_endpoint_${prov}`);
    const customEndpoint = encEp ? await decryptSecret(encEp) : agentSettings.customEndpoint || '';

    return { apiKey: key, customEndpoint };
  };

  // Select File
  const handleSelectFile = (file: ProjectFile) => {
    if (activeFileId && activeCode) {
      handleSaveFile();
    }
    setActiveFileId(file.id);
    setActiveCode(file.content);
    setExecutionResult(null);
    setActiveStepLine(null);
  };

  // Compile Code
  const handleCompile = useCallback(
    async (codeToCompile: string = activeCode) => {
      setIsCompiling(true);
      try {
        const res = await fetch('/api/compile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: codeToCompile }),
        });
        const data = await res.json();
        setTokens(data.tokens || []);
        setAst(data.ast || null);
        setScopes(data.scopes || []);
        setSymbolTable(data.symbolTable || []);
        setDiagnostics(data.diagnostics || []);
        return data;
      } catch (err) {
        console.error('Compilation request failed:', err);
      } finally {
        setIsCompiling(false);
      }
    },
    [activeCode]
  );

  // AI Anomaly Analysis with Encrypted Vault Key Headers
  const handleAnalyze = useCallback(
    async (codeToAnalyze: string = activeCode, currentDiags: CompilerDiagnostic[] = diagnostics) => {
      setIsAnalyzing(true);
      try {
        const { apiKey, customEndpoint } = await getCredentialsForProvider(agentSettings.provider);

        // Try WebSocket first if connected
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'watch',
              code: codeToAnalyze,
              settings: {
                ...agentSettings,
                apiKey,
                customEndpoint,
              },
            })
          );
          return;
        }

        // Fallback to REST
        const res = await fetch('/api/agent/analyze', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-ai-provider': agentSettings.provider,
            'x-ai-api-key': apiKey,
            'x-ai-endpoint': customEndpoint || '',
          },
          body: JSON.stringify({
            code: codeToAnalyze,
            diagnostics: currentDiags,
            settings: agentSettings,
          }),
        });
        const data = await res.json();
        setBugReports(data.reports || []);
      } catch (err) {
        console.error('Agent analysis failed:', err);
      } finally {
        setIsAnalyzing(false);
      }
    },
    [activeCode, diagnostics, agentSettings]
  );

  // Debounced Live Watcher
  const handleCodeChange = (newCode: string) => {
    setActiveCode(newCode);
    setSaveStatus('unsaved');

    setFiles((prev) =>
      prev.map((f) => (f.id === activeFileId ? { ...f, content: newCode, isDirty: true } : f))
    );

    if (agentSettings.watchMode) {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(async () => {
        const compileData = await handleCompile(newCode);
        if (compileData) {
          handleAnalyze(newCode, compileData.diagnostics || []);
        }
      }, agentSettings.debounceMs);
    }
  };

  // Save File (Supports direct File System Access API disk save or Cloud backend)
  const handleSaveFile = async () => {
    if (!activeFileId) return;
    setSaveStatus('saving');

    const currentFile = files.find((f) => f.id === activeFileId);

    // If file was opened via Native File System Access API
    if (currentFile?.fileHandle && 'createWritable' in currentFile.fileHandle) {
      try {
        const writable = await currentFile.fileHandle.createWritable();
        await writable.write(activeCode);
        await writable.close();
        setSaveStatus('saved');
        setFiles((prev) =>
          prev.map((f) => (f.id === activeFileId ? { ...f, isDirty: false } : f))
        );
        return;
      } catch (err) {
        console.error('Direct disk write failed:', err);
      }
    }

    // Cloud backend save
    try {
      const res = await fetch('/api/workspace/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: activeFileId, content: activeCode }),
      });
      if (res.ok) {
        setSaveStatus('saved');
        setFiles((prev) =>
          prev.map((f) => (f.id === activeFileId ? { ...f, isDirty: false } : f))
        );
      }
    } catch (err) {
      console.error('Save failed:', err);
      setSaveStatus('unsaved');
    }
  };

  // Open Local Folder via Browser File System Access API
  const handleOpenLocalFolder = async () => {
    try {
      if ('showDirectoryPicker' in window) {
        const dirHandle = await (window as any).showDirectoryPicker();
        const loaded: ProjectFile[] = [];
        for await (const [name, handle] of dirHandle.entries()) {
          if (handle.kind === 'file' && /\.(cpp|h|hpp|c|cc|txt)$/i.test(name)) {
            const f = await handle.getFile();
            const text = await f.text();
            loaded.push({
              id: name,
              name: name,
              content: text,
              isDirty: false,
              fileHandle: handle,
              source: 'local_fs',
            });
          }
        }
        if (loaded.length > 0) {
          setFiles(loaded);
          setActiveFileId(loaded[0].id);
          setActiveCode(loaded[0].content);
          setStorageMode('local_fs');
        } else {
          // If empty folder, create minimal main.cpp
          const newFile: ProjectFile = {
            id: 'main.cpp',
            name: 'main.cpp',
            content: '#include <iostream>\n\nint main() {\n    std::cout << "Hello from local workspace!" << std::endl;\n    return 0;\n}\n',
            isDirty: false,
            source: 'local_fs',
          };
          setFiles([newFile]);
          setActiveFileId(newFile.id);
          setActiveCode(newFile.content);
          setStorageMode('local_fs');
        }
      } else {
        alert('File System Access API is supported in Chromium browsers (Chrome, Edge). You can also use the Reverse Bridge for full cross-browser pairing.');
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
      setStorageMode('bridge');
      setBridgeConnected(true);
    }
  };

  // Create File
  const handleCreateFile = async (name: string) => {
    const template = `#include <iostream>\n\nint main() {\n    std::cout << "Hello from ${name}!" << std::endl;\n    return 0;\n}\n`;
    try {
      const res = await fetch('/api/workspace/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, content: template }),
      });
      const data = await res.json();
      if (data.file) {
        setFiles((prev) => [...prev, data.file]);
        setActiveFileId(data.file.id);
        setActiveCode(data.file.content);
      } else {
        const localFile: ProjectFile = {
          id: name,
          name,
          content: template,
          isDirty: false,
        };
        setFiles((prev) => [...prev, localFile]);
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
      setFiles((prev) => [...prev, localFile]);
      setActiveFileId(name);
      setActiveCode(template);
    }
  };

  // Delete File
  const handleDeleteFile = async (name: string) => {
    try {
      await fetch(`/api/workspace/files/${encodeURIComponent(name)}`, { method: 'DELETE' });
      setFiles((prev) => {
        const updated = prev.filter((f) => f.name !== name);
        if (activeFileId === name && updated.length > 0) {
          setActiveFileId(updated[0].id);
          setActiveCode(updated[0].content);
        }
        return updated;
      });
    } catch (err) {
      console.error('Delete file failed:', err);
    }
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
    setBottomTab('terminal');
    setActiveStepLine(null);

    await handleSaveFile();
    await handleCompile();

    try {
      const res = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: activeCode,
          stdinInput: runStdin,
          engine: runEngine,
        }),
      });
      const data: ExecutionResult = await res.json();
      setExecutionResult(data);

      if (data.diagnostics) {
        setDiagnostics(data.diagnostics);
      }

      if (data.memorySnapshot) {
        setActiveStepLine(data.memorySnapshot.currentLine);
      }
    } catch (err: any) {
      setExecutionResult({
        stdout: '',
        stderr: `Execution error: ${err.message || String(err)}`,
        exitCode: 1,
        executionTimeMs: 0,
        diagnostics: [],
        engineUsed: runEngine,
      });
    } finally {
      setIsRunning(false);
    }
  };

  // Step Debugger
  const handleStepDebug = async () => {
    setEngine('introspective');
    setBottomTab('memory');
    await handleRun('introspective');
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

  // Execute Agent Remote Takeover Action (Module 5)
  const executeRemoteAction = (action: RemoteControlAction) => {
    if (!isRemoteControlGranted) {
      setShowConsentModal(true);
      return;
    }

    if (action.type === 'edit') {
      let updatedCode = activeCode;
      const lines = updatedCode.split('\n');
      const startIdx = Math.max(0, action.startLine - 1);
      const endIdx = Math.min(lines.length, action.endLine);
      lines.splice(startIdx, endIdx - startIdx, action.replacementCode);
      updatedCode = lines.join('\n');

      setActiveCode(updatedCode);
      setSaveStatus('unsaved');
      setRemoteActionBanner(`AI Remote Control: Edited lines ${action.startLine}-${action.endLine} (${action.explanation})`);
      setTimeout(() => setRemoteActionBanner(null), 4500);

      setTimeout(() => {
        handleCompile(updatedCode);
        handleAnalyze(updatedCode);
      }, 250);
    } else if (action.type === 'compile') {
      setRemoteActionBanner(`AI Remote Control: Executing compilation & run...`);
      handleRun(action.engineMode || engine, action.stdinInput);
      setTimeout(() => setRemoteActionBanner(null), 3000);
    } else if (action.type === 'switch_view') {
      if (action.panelName === 'memory') setBottomTab('memory');
      else if (action.panelName === 'ast' || action.panelName === 'tokens') setBottomTab('compiler');
      else setBottomTab('terminal');

      setRemoteActionBanner(`AI Remote Control: Switched inspection dock to ${action.panelName.toUpperCase()}`);
      setTimeout(() => setRemoteActionBanner(null), 3000);
    }
  };

  // AI Copilot Chat Message Handler with Multimodal & Tool Support
  const handleSendChatMessage = async (content: string, attachments?: ChatAttachment[]) => {
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content,
      timestamp: Date.now(),
      attachments,
    };

    setChatMessages((prev) => [...prev, userMsg]);
    setIsChatLoading(true);

    try {
      const { apiKey, customEndpoint } = await getCredentialsForProvider(agentSettings.provider);

      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ai-provider': agentSettings.provider,
          'x-ai-api-key': apiKey,
          'x-ai-endpoint': customEndpoint || '',
        },
        body: JSON.stringify({
          messages: [...chatMessages, userMsg],
          code: activeCode,
          diagnostics,
          settings: {
            ...agentSettings,
            remoteControlEnabled: isRemoteControlGranted,
          },
          attachments,
        }),
      });
      const data = await res.json();

      const assistantMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}`,
        role: 'assistant',
        content: data.reply || 'No response received.',
        timestamp: Date.now(),
        toolCall: data.toolAction ? { name: data.toolAction.type, args: data.toolAction } : undefined,
      };
      setChatMessages((prev) => [...prev, assistantMsg]);

      // If model returned a tool action and consent is granted, execute it live!
      if (data.toolAction && isRemoteControlGranted) {
        executeRemoteAction(data.toolAction);
      } else if (data.toolAction && !isRemoteControlGranted) {
        setShowConsentModal(true);
      }

      // Spoken voice playback if Gemini Live Voice is active
      if (isLiveVoiceActive && 'speechSynthesis' in window && data.reply) {
        const utterance = new SpeechSynthesisUtterance(data.reply.slice(0, 180));
        utterance.rate = 1.05;
        window.speechSynthesis.speak(utterance);
      }
    } catch (err: any) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now() + 1}`,
          role: 'assistant',
          content: `Error communicating with AI: ${err.message}`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsChatLoading(false);
    }
  };

  // Export File
  const handleExportFile = () => {
    const blob = new Blob([activeCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFileId || 'main.cpp';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Toggle Live Voice Mode
  const handleToggleLiveVoice = () => {
    setIsLiveVoiceActive((prev) => !prev);
  };

  return (
    <div
      className={`flex flex-col h-screen w-screen bg-[#060911] text-[#e2e8f0] overflow-hidden font-sans relative ${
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
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-2xl liquid-glass border border-cyan-400/50 shadow-2xl flex items-center gap-2 animate-in fade-in slide-in-from-top duration-200">
          <Bot size={16} className="text-cyan-400 animate-pulse" />
          <span className="text-xs font-mono text-cyan-200">{remoteActionBanner}</span>
        </div>
      )}

      {/* Consent Modal for Remote Takeover (Module 5) */}
      {showConsentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
          <div className="max-w-md w-full liquid-glass rounded-3xl p-6 border border-purple-500/40 shadow-2xl">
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
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-xs font-semibold text-white shadow-lg shadow-purple-900/40 transition active:scale-95"
              >
                <Check size={14} />
                <span>Grant Remote Control</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. FLOATING LIQUID GLASS NAVBAR (Module 2) */}
      <header className="flex items-center justify-between px-4 py-2.5 bg-white/[0.035] backdrop-blur-2xl border-b border-white/[0.1] shadow-[inset_0_1px_1px_rgba(255,255,255,0.18)] select-none z-30">
        {/* Brand & Breadcrumb */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-cyan-500/20 via-purple-500/20 to-blue-500/20 border border-white/20 flex items-center justify-center text-sm shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]">
              ⚡
            </div>
            <span className="font-extrabold text-xs tracking-tight text-white flex items-center gap-1.5">
              C++ AI Studio
              <span className="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                Liquid
              </span>
            </span>
          </div>

          <div className="h-4 w-[1px] bg-white/[0.08] mx-1" />

          {/* Breadcrumb */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[#94a3b8] flex items-center gap-1 font-mono text-[11px]">
              <FileCode size={13} />
              workspace
            </span>
            <ChevronRight size={12} className="text-[#64748b]" />
            <span className="font-mono text-cyan-300 font-semibold">{activeFileId}</span>
            {saveStatus === 'saving' && (
              <span className="text-[10px] text-[#94a3b8] italic ml-1">Saving...</span>
            )}
            {saveStatus === 'unsaved' && (
              <span className="text-[10px] text-amber-400 flex items-center gap-1 font-mono ml-1">
                • Unsaved (Ctrl+S)
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-mono ml-1">
                <CheckCircle size={10} /> Saved
              </span>
            )}
          </div>
        </div>

        {/* Center: Compilation & Engine Controls + Liquid Navbar */}
        <div className="flex items-center gap-2.5">
          {/* Primary glowing Compile & Run Button */}
          <button
            onClick={() => handleRun()}
            disabled={isRunning || !activeCode}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-semibold text-xs transition shadow-lg shadow-blue-900/30 disabled:opacity-50 cursor-pointer active:scale-95"
            title="Compile &amp; Run C++ Program (Ctrl+Enter)"
          >
            {isRunning ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-white border-t-transparent animate-spin" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
            <span>Compile &amp; Run</span>
          </button>

          {/* Step Debug Button */}
          <button
            onClick={handleStepDebug}
            disabled={isRunning || !activeCode}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-white/90 text-xs font-medium transition border border-white/[0.08] disabled:opacity-50"
            title="Step Debug into Introspective Virtual Machine"
          >
            <Layers size={13} className="text-purple-400" />
            <span>Step Debug</span>
          </button>

          {/* Engine Mode Toggle */}
          <div className="flex items-center p-0.5 rounded-xl bg-black/40 border border-white/[0.08] text-[11px]">
            <button
              onClick={() => setEngine('introspective')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                engine === 'introspective'
                  ? 'bg-purple-600/30 text-purple-200 border border-purple-400/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
              title="Introspective Virtual Machine with dynamic heap & pointer tracking"
            >
              Introspective VM
            </button>
            <button
              onClick={() => setEngine('native')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                engine === 'native'
                  ? 'bg-cyan-600/30 text-cyan-200 border border-cyan-400/40 shadow-sm'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
              title="Native g++ / clang++ executable runner"
            >
              Native g++
            </button>
          </div>

          {/* Nimbus UI Liquid Navbar ("Waterline" WebGL Fluid Physics) */}
          <LiquidNavbar
            items={[
              { label: 'Terminal', id: 'terminal', fx: 'wave', icon: NimbusIcons.home },
              { label: 'Compiler AST', id: 'compiler', fx: 'glow', icon: NimbusIcons.globe },
              { label: 'Memory Heap', id: 'memory', fx: 'drop', icon: NimbusIcons.plane },
            ]}
            active={bottomTab === 'terminal' ? 0 : bottomTab === 'compiler' ? 1 : 2}
            onChange={(_idx, item) => {
              if (item.id) setBottomTab(item.id as any);
            }}
            tone="dark"
            sound={true}
            className="hidden xl:flex scale-90"
          />
        </div>

        {/* Right: Live Voice, Remote Control Badge, FPS Counter, Settings */}
        <div className="flex items-center gap-2">
          {/* Gemini Live Voice Status Pill */}
          <button
            onClick={handleToggleLiveVoice}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-mono transition border ${
              isLiveVoiceActive
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40 shadow-[0_0_12px_rgba(6,182,212,0.3)]'
                : 'bg-white/[0.02] text-[#94a3b8] border-white/[0.06] hover:text-white'
            }`}
            title="Toggle Gemini Live Voice Mode"
          >
            <Radio size={12} className={isLiveVoiceActive ? 'text-cyan-400 animate-pulse' : ''} />
            <span>{isLiveVoiceActive ? 'Live Voice Active' : 'Live Voice'}</span>
          </button>

          {/* Remote Control Permission Badge */}
          {isRemoteControlGranted ? (
            <button
              onClick={() => setIsRemoteControlGranted(false)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-mono bg-purple-600/30 text-purple-200 border border-purple-400/50 hover:bg-red-600/30 hover:text-red-200 transition"
              title="Click or press Esc to Stop Agent Remote Control"
            >
              <Bot size={12} className="text-purple-400 animate-pulse" />
              <span>Takeover On (Esc)</span>
            </button>
          ) : (
            agentSettings.remoteControlEnabled && (
              <button
                onClick={() => setShowConsentModal(true)}
                className="flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-mono bg-white/[0.02] text-[#94a3b8] hover:text-white border border-white/[0.06]"
                title="Grant Agent Remote Control"
              >
                <Bot size={12} />
                <span>Remote Off</span>
              </button>
            )
          )}

          {/* FPS Counter Badge */}
          <div
            className={`flex items-center gap-1 px-2 py-1 rounded-xl text-[10px] font-mono border ${
              fps >= 55
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                : fps >= 45
                ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20'
                : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
            }`}
            title={`Real-time rendering frame rate (${fps} FPS). ${isPerformanceMode ? 'Auto-Performance Mode Active' : ''}`}
          >
            <Activity size={11} />
            <span>{fps} FPS</span>
          </div>

          {/* WebSocket Status Indicator */}
          <div
            className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-xl bg-white/[0.02] border border-white/[0.06]"
            title={`WebSocket Gateway Status: ${wsStatus}`}
          >
            {wsStatus === 'connected' ? (
              <Wifi size={12} className="text-emerald-400" />
            ) : wsStatus === 'reconnecting' ? (
              <Wifi size={12} className="text-amber-400 animate-pulse" />
            ) : (
              <WifiOff size={12} className="text-red-400" />
            )}
          </div>

          {/* Replay 3D Tunnel Button */}
          <button
            onClick={() => setTunnelCompleted(false)}
            title="Replay 3D Perspective Tunnel"
            className="p-1.5 rounded-xl hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
          >
            <FastForward size={14} />
          </button>

          {/* Zen Focus Mode Toggle */}
          <button
            onClick={toggleZenMode}
            title={zenMode ? 'Exit Zen Mode (Ctrl+\\)' : 'Enter Zen Focus Mode (Ctrl+\\)'}
            className={`p-1.5 rounded-xl transition ${
              zenMode
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                : 'hover:bg-white/[0.08] text-[#94a3b8] hover:text-white'
            }`}
          >
            {zenMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          {/* API Vault Settings Button */}
          <button
            onClick={() => setIsSettingsOpen(true)}
            title="Open AI Provider Vault &amp; Settings"
            className="p-1.5 rounded-xl hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
          >
            <SettingsIcon size={14} />
          </button>
        </div>
      </header>

      {/* 4. MAIN WORKSPACE VIEWPORT */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Collapsible File Explorer */}
        {showFileExplorer && (
          <aside className="w-56 flex-shrink-0 transition-all duration-200 ease-out">
            <FileExplorer
              files={files}
              activeFileId={activeFileId}
              onSelectFile={handleSelectFile}
              onCreateFile={handleCreateFile}
              onDeleteFile={handleDeleteFile}
              onRenameFile={handleRenameFile}
              onExport={handleExportFile}
              onOpenLocalFolder={handleOpenLocalFolder}
              onOpenBridgeModal={() => setIsBridgeModalOpen(true)}
              storageMode={storageMode}
              bridgeConnected={bridgeConnected}
            />
          </aside>
        )}

        {/* Center: Monaco Code Editor + Bottom Inspection Dock */}
        <main className="flex-1 flex flex-col min-w-0 border-r border-white/[0.08]">
          {/* Top Monaco Editor Pane or Empty Workspace Welcome Card */}
          <div className="flex-1 min-h-[35%] relative">
            {files.length === 0 ? (
              <EmptyWorkspaceCard
                onNewFile={() => handleCreateFile('main.cpp')}
                onOpenLocalFolder={handleOpenLocalFolder}
                onOpenBridge={() => setIsBridgeModalOpen(true)}
              />
            ) : (
              <CodeEditor
                code={activeCode}
                onChange={handleCodeChange}
                diagnostics={diagnostics}
                activeLine={activeStepLine}
                activeBugReport={selectedBugReport}
                onSave={handleSaveFile}
                onRun={() => handleRun()}
              />
            )}
          </div>

          {/* Unified Bottom Inspection Dock */}
          <div className="h-64 flex-shrink-0 flex flex-col bg-[#0c121e]/90 border-t border-white/[0.08]">
            {/* Dock Tabs Header */}
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.08] bg-white/[0.02]">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setBottomTab('terminal')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                    bottomTab === 'terminal'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30'
                      : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <TerminalIcon size={13} />
                  <span>Terminal &amp; stdout</span>
                  {executionResult?.exitCode !== undefined && (
                    <span
                      className={`ml-1 text-[9px] font-mono px-1 rounded ${
                        executionResult.exitCode === 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-red-500/20 text-red-300'
                      }`}
                    >
                      {executionResult.exitCode === 0 ? '0' : 'err'}
                    </span>
                  )}
                </button>

                <button
                  onClick={() => setBottomTab('compiler')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                    bottomTab === 'compiler'
                      ? 'bg-purple-500/20 text-purple-300 border border-purple-400/30'
                      : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <Network size={13} />
                  <span>Tokens &amp; AST</span>
                  {ast && (
                    <span className="ml-1 text-[9px] font-mono px-1 rounded bg-purple-500/20 text-purple-300">
                      AST
                    </span>
                  )}
                </button>

                <button
                  onClick={() => setBottomTab('memory')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                    bottomTab === 'memory'
                      ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-400/30'
                      : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <Layers size={13} />
                  <span>Memory &amp; Stack</span>
                  {executionResult?.memorySnapshot?.heap?.some((h) => !h.freed) && (
                    <span className="ml-1 text-[9px] font-mono px-1 rounded bg-red-500/20 text-red-300 animate-pulse">
                      leak!
                    </span>
                  )}
                </button>
              </div>

              {/* Execution Duration Pill */}
              {executionResult && (
                <div className="text-[11px] font-mono text-[#94a3b8] flex items-center gap-2">
                  <span>{executionResult.engineUsed === 'native' ? 'g++' : 'Introspective VM'}</span>
                  <span className="px-1.5 py-0.2 rounded bg-white/[0.06] text-white">
                    {executionResult.executionTimeMs}ms
                  </span>
                </div>
              )}
            </div>

            {/* Dock Content Body */}
            <div className="flex-1 overflow-hidden">
              {bottomTab === 'terminal' && (
                <TerminalConsole
                  executionResult={executionResult}
                  diagnostics={diagnostics}
                  isRunning={isRunning}
                  stdinInput={stdinInput}
                  onStdinChange={setStdinInput}
                  onClear={() => setExecutionResult(null)}
                />
              )}

              {bottomTab === 'compiler' && (
                <CompilerInspector
                  tokens={tokens}
                  ast={ast}
                  scopes={scopes}
                  symbolTable={symbolTable}
                  onHoverLine={(line: number | null) => setActiveStepLine(line)}
                />
              )}

              {bottomTab === 'memory' && (
                <MemoryInspector
                  memorySnapshot={executionResult?.memorySnapshot || null}
                />
              )}
            </div>
          </div>
        </main>

        {/* Right: AI Agent Panel (Code Doctor + Copilot Chat) */}
        {showAgentPanel && (
          <aside className="w-[360px] lg:w-[400px] shrink-0 flex flex-col h-full overflow-hidden transition-all duration-200 ease-out">
            <AIAgentPanel
              diagnostics={diagnostics}
              bugReports={bugReports}
              isAnalyzing={isAnalyzing}
              settings={agentSettings}
              onOpenSettings={() => setIsSettingsOpen(true)}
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
                  `Please fix the issue on Line ${diag.line}: "${diag.message}". Output the full corrected C++ code.`
                );
              }}
              onApplyCodeToEditor={(newCode) => {
                setActiveCode(newCode);
                setSaveStatus('unsaved');
                setTimeout(() => {
                  handleCompile(newCode);
                  handleAnalyze(newCode);
                }, 200);
              }}
              onSelectBugReport={setSelectedBugReport}
              selectedBugReportId={selectedBugReport?.id || null}
              onSendMessage={handleSendChatMessage}
              chatMessages={chatMessages}
              isChatLoading={isChatLoading}
              activeCode={activeCode}
              activeFileName={activeFileId}
              isRemoteControlGranted={isRemoteControlGranted}
              onRequestRemoteControl={() => setShowConsentModal(true)}
              onRevokeRemoteControl={() => setIsRemoteControlGranted(false)}
              isLiveVoiceActive={isLiveVoiceActive}
              onToggleLiveVoice={handleToggleLiveVoice}
            />
          </aside>
        )}
      </div>

      {/* 5. MODALS & DIALOGS */}
      <LocalBridgeModal
        isOpen={isBridgeModalOpen}
        onClose={() => setIsBridgeModalOpen(false)}
        onFilesLoaded={handleBridgeFilesLoaded}
        onBridgeStatusChange={setBridgeConnected}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={agentSettings}
        onSaveSettings={(newSettings) => {
          setAgentSettings(newSettings);
          localStorage.setItem('cpp_studio_settings', JSON.stringify(newSettings));
          if (newSettings.remoteControlEnabled) {
            setIsRemoteControlGranted(true);
          } else {
            setIsRemoteControlGranted(false);
          }
        }}
      />
    </div>
  );
};
