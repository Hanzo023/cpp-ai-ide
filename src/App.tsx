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
} from 'lucide-react';

import { CodeEditor } from './components/editor/CodeEditor';
import { FileExplorer } from './components/file-tree/FileExplorer';
import { TerminalConsole } from './components/terminal/TerminalConsole';
import { CompilerInspector } from './components/compiler-view/CompilerInspector';
import { MemoryInspector } from './components/debugger/MemoryInspector';
import { AIAgentPanel } from './components/agent-panel/AIAgentPanel';
import { SettingsModal } from './components/settings/SettingsModal';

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
} from './types';
import { decryptApiKey } from './utils/cryptoVault';

export const App: React.FC = () => {
  // Workspace & Files
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [activeFileId, setActiveFileId] = useState<string>('main.cpp');
  const [activeCode, setActiveCode] = useState<string>('');
  const [showFileExplorer, setShowFileExplorer] = useState<boolean>(true);
  const [showAgentPanel, setShowAgentPanel] = useState<boolean>(true);
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);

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

  // WebSocket Connection State
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline'>('reconnecting');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);

  // Agent Settings with Encrypted Vault
  const [agentSettings, setAgentSettings] = useState<AgentSettings>({
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-latest',
    watchMode: true,
    debounceMs: 700,
  });

  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Load Saved Settings from localStorage on Mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cpp_studio_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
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

  // Keyboard shortcut for Zen Mode (Ctrl+\)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        toggleZenMode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zenMode]);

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

  // Helper to fetch decrypted API key for network calls
  const getDecryptedKeyForProvider = async (prov: string): Promise<string> => {
    const enc = localStorage.getItem(`cpp_studio_key_${prov}`);
    if (enc) {
      return await decryptApiKey(enc);
    }
    return agentSettings.apiKey || '';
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
  const handleCompile = useCallback(async (codeToCompile: string = activeCode) => {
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
  }, [activeCode]);

  // AI Anomaly Analysis with Encrypted Vault Key Headers
  const handleAnalyze = useCallback(
    async (codeToAnalyze: string = activeCode, currentDiags: CompilerDiagnostic[] = diagnostics) => {
      setIsAnalyzing(true);
      try {
        const key = await getDecryptedKeyForProvider(agentSettings.provider);

        // Try WebSocket first if connected
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'watch',
              code: codeToAnalyze,
              settings: {
                ...agentSettings,
                apiKey: key,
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
            'x-ai-api-key': key,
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

  // Save File
  const handleSaveFile = async () => {
    if (!activeFileId) return;
    setSaveStatus('saving');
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

  // Create File
  const handleCreateFile = async (name: string) => {
    const template = `#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "New file: ${name}" << endl;\n    return 0;\n}\n`;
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
      }
    } catch (err) {
      console.error('Create file failed:', err);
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
  const handleRun = async () => {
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
          stdinInput,
          engine,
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
        engineUsed: engine,
      });
    } finally {
      setIsRunning(false);
    }
  };

  // Step Debugger
  const handleStepDebug = async () => {
    setEngine('introspective');
    setBottomTab('memory');
    await handleRun();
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

  // AI Copilot Chat Message Handler
  const handleSendChatMessage = async (content: string) => {
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: 'user',
      content,
      timestamp: Date.now(),
    };

    setChatMessages((prev) => [...prev, userMsg]);
    setIsChatLoading(true);

    try {
      const key = await getDecryptedKeyForProvider(agentSettings.provider);

      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ai-provider': agentSettings.provider,
          'x-ai-api-key': key,
        },
        body: JSON.stringify({
          messages: [...chatMessages, userMsg].map((m) => ({ role: m.role, content: m.content })),
          code: activeCode,
          diagnostics,
          settings: agentSettings,
        }),
      });
      const data = await res.json();

      const assistantMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}`,
        role: 'assistant',
        content: data.reply || 'No response received.',
        timestamp: Date.now(),
      };
      setChatMessages((prev) => [...prev, assistantMsg]);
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

  return (
    <div className="flex flex-col h-screen w-screen bg-[#090d16] text-[#c9d1d9] overflow-hidden font-sans">
      {/* 1. TOP COMMAND BAR */}
      <header className="flex items-center justify-between px-3.5 py-2 bg-[#0d131f]/95 border-b border-white/[0.07] select-none z-10 backdrop-blur-md">
        {/* Brand & Breadcrumbs */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">⚡</span>
            <span className="font-extrabold text-sm tracking-tight text-white flex items-center gap-1.5">
              C++ AI Studio
            </span>
          </div>

          <div className="h-4 w-[1px] bg-white/[0.08] mx-1" />

          {/* Breadcrumb */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[#8b949e] flex items-center gap-1 font-mono text-[11px]">
              <FileCode size={13} />
              workspace
            </span>
            <ChevronRight size={12} className="text-[#8b949e]" />
            <span className="font-mono text-ide-accent font-semibold">{activeFileId}</span>
            {saveStatus === 'saving' && (
              <span className="text-[10px] text-[#8b949e] italic ml-1">Saving...</span>
            )}
            {saveStatus === 'unsaved' && (
              <span className="text-[10px] text-ide-warning flex items-center gap-1 font-mono ml-1">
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

        {/* Center: Compilation & Execution Controls */}
        <div className="flex items-center gap-2">
          {/* Run & Inspect Button */}
          <button
            onClick={handleRun}
            disabled={isRunning}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-ide-accent hover:bg-ide-accent/90 text-white font-semibold text-xs transition shadow-glow disabled:opacity-50"
            title="Run C++ Program (Ctrl+Enter)"
          >
            {isRunning ? (
              <span className="w-3 h-3 rounded-full border-2 border-white border-t-transparent animate-spin" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
            <span>Run &amp; Inspect</span>
          </button>

          {/* Step Debugger Button */}
          <button
            onClick={handleStepDebug}
            disabled={isRunning}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111726] hover:bg-[#161e31] text-[#c9d1d9] border border-white/[0.08] text-xs transition font-medium"
            title="Step Debug & Inspect Memory"
          >
            <Bug size={13} className="text-ide-warning" />
            <span>Step Debug</span>
          </button>

          {/* Save Button */}
          <button
            onClick={handleSaveFile}
            className="p-1.5 rounded-lg hover:bg-white/[0.06] text-[#8b949e] hover:text-white transition"
            title="Save File (Ctrl+S)"
          >
            <Save size={14} />
          </button>

          <div className="h-4 w-[1px] bg-white/[0.08] mx-1" />

          {/* Engine Selector */}
          <div className="flex items-center gap-1.5 bg-[#090d16] px-2.5 py-1 rounded-xl border border-white/[0.08] text-xs">
            <Cpu size={13} className="text-ide-accent" />
            <select
              value={engine}
              onChange={(e) => setEngine(e.target.value as any)}
              className="bg-transparent border-none text-[11px] text-[#c9d1d9] focus:outline-none cursor-pointer font-medium"
            >
              <option value="introspective" className="bg-[#0d131f] text-white">
                Introspective VM (Step Debug)
              </option>
              <option value="native" className="bg-[#0d131f] text-white">
                Native g++ Toolchain
              </option>
            </select>
          </div>
        </div>

        {/* Right Actions: Zen Mode, Connection Badge, Settings */}
        <div className="flex items-center gap-2">
          {/* WebSocket Status Badge */}
          <div
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
              wsStatus === 'connected'
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                : wsStatus === 'reconnecting'
                ? 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20'
                : 'bg-white/[0.05] text-[#8b949e] border-white/[0.08]'
            }`}
            title={`WebSocket: ${wsStatus}`}
          >
            {wsStatus === 'connected' ? (
              <Wifi size={11} className="text-emerald-400" />
            ) : (
              <WifiOff size={11} className="text-yellow-400" />
            )}
            <span className="capitalize">{wsStatus}</span>
          </div>

          {/* Zen Mode Toggle */}
          <button
            onClick={toggleZenMode}
            className={`p-1.5 rounded-lg transition ${
              zenMode
                ? 'text-ide-accent bg-ide-accent/15 border border-ide-accent/30'
                : 'text-[#8b949e] hover:text-white hover:bg-white/[0.06]'
            }`}
            title="Zen Focus Mode (Ctrl+\)"
          >
            {zenMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          {/* Toggle Explorer */}
          {!zenMode && (
            <button
              onClick={() => setShowFileExplorer(!showFileExplorer)}
              className={`p-1.5 rounded-lg transition ${
                showFileExplorer ? 'text-ide-accent bg-white/[0.06]' : 'text-[#8b949e] hover:text-white'
              }`}
              title="Toggle File Explorer"
            >
              <FolderClosed size={15} />
            </button>
          )}

          {/* Toggle AI Panel */}
          {!zenMode && (
            <button
              onClick={() => setShowAgentPanel(!showAgentPanel)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl transition text-xs font-medium ${
                showAgentPanel
                  ? 'bg-ide-purple/20 text-ide-purple border border-ide-purple/30'
                  : 'text-[#8b949e] hover:text-white border border-white/[0.08]'
              }`}
              title="Toggle AI Code Doctor"
            >
              <Sparkles size={13} />
              <span>AI Doctor</span>
              {bugReports.length > 0 && (
                <span className="w-4 h-4 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center font-bold">
                  {bugReports.length}
                </span>
              )}
            </button>
          )}

          {/* Settings Gear */}
          <button
            onClick={() => setIsSettingsOpen(true)}
            className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-white/[0.06] transition"
            title="Configure AI & Compiler"
          >
            <SettingsIcon size={15} />
          </button>
        </div>
      </header>

      {/* 2. MAIN WORKSPACE (Split Pane Layout) */}
      <div className="flex-1 flex overflow-hidden">
        {/* LEFT: File Explorer */}
        {showFileExplorer && !zenMode && (
          <aside className="w-56 flex-shrink-0 transition-all duration-200 ease-out">
            <FileExplorer
              files={files}
              activeFileId={activeFileId}
              onSelectFile={handleSelectFile}
              onCreateFile={handleCreateFile}
              onDeleteFile={handleDeleteFile}
              onRenameFile={handleRenameFile}
              onExport={handleExportFile}
              onLoadSample={(name, content) => {
                setActiveCode(content);
                handleSaveFile();
              }}
            />
          </aside>
        )}

        {/* CENTER: Monaco Code Editor + Bottom Inspection Dock */}
        <main className="flex-1 flex flex-col overflow-hidden">
          {/* Top Half: Monaco Editor */}
          <div className="flex-1 relative overflow-hidden">
            <CodeEditor
              code={activeCode}
              onChange={handleCodeChange}
              onSave={handleSaveFile}
              onRun={handleRun}
              diagnostics={diagnostics}
              activeBugReport={selectedBugReport}
              activeLine={activeStepLine}
            />
          </div>

          {/* Bottom Half: Unified Inspection Dock */}
          <div className="h-64 flex-shrink-0 flex flex-col border-t border-white/[0.07] bg-[#0d131f]">
            {/* Dock Tab Bar */}
            <div className="flex items-center justify-between px-3 bg-[#111726]/80 backdrop-blur-md border-b border-white/[0.07] text-xs">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setBottomTab('terminal')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium transition ${
                    bottomTab === 'terminal'
                      ? 'border-ide-accent text-ide-accent bg-[#0d131f]'
                      : 'border-transparent text-[#8b949e] hover:text-white'
                  }`}
                >
                  <TerminalIcon size={13} />
                  Terminal &amp; Logs
                </button>

                <button
                  onClick={() => {
                    setBottomTab('compiler');
                    handleCompile();
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium transition ${
                    bottomTab === 'compiler'
                      ? 'border-ide-accent text-ide-accent bg-[#0d131f]'
                      : 'border-transparent text-[#8b949e] hover:text-white'
                  }`}
                >
                  <Network size={13} />
                  Tokens &amp; AST Visualizer
                  {isCompiling && <span className="w-1.5 h-1.5 rounded-full bg-ide-accent animate-ping" />}
                </button>

                <button
                  onClick={() => setBottomTab('memory')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium transition ${
                    bottomTab === 'memory'
                      ? 'border-ide-accent text-ide-accent bg-[#0d131f]'
                      : 'border-transparent text-[#8b949e] hover:text-white'
                  }`}
                >
                  <Layers size={13} />
                  Memory &amp; Call Stack
                  {executionResult?.memorySnapshot && executionResult.memorySnapshot.heap.filter((h) => !h.freed).length > 0 && (
                    <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  )}
                </button>
              </div>
            </div>

            {/* Dock Content */}
            <div className="flex-1 overflow-hidden">
              {bottomTab === 'terminal' && (
                <TerminalConsole
                  executionResult={executionResult}
                  diagnostics={diagnostics}
                  isRunning={isRunning}
                  stdinInput={stdinInput}
                  onStdinChange={setStdinInput}
                  onClear={() => setExecutionResult(null)}
                  onNavigateToLine={(line) => setActiveStepLine(line)}
                />
              )}

              {bottomTab === 'compiler' && (
                <CompilerInspector
                  tokens={tokens}
                  ast={ast}
                  scopes={scopes}
                  symbolTable={symbolTable}
                  onHoverLine={(line) => setActiveStepLine(line)}
                />
              )}

              {bottomTab === 'memory' && (
                <MemoryInspector memorySnapshot={executionResult?.memorySnapshot || null} />
              )}
            </div>
          </div>
        </main>

        {/* RIGHT: AI Agent Panel */}
        {showAgentPanel && !zenMode && (
          <aside className="w-84 flex-shrink-0 transition-all duration-200 ease-out">
            <AIAgentPanel
              bugReports={bugReports}
              isAnalyzing={isAnalyzing}
              settings={agentSettings}
              onOpenSettings={() => setIsSettingsOpen(true)}
              onApplyFix={handleApplyFix}
              onSelectBugReport={(rep) => setSelectedBugReport(rep)}
              selectedBugReportId={selectedBugReport?.id || null}
              onSendMessage={handleSendChatMessage}
              chatMessages={chatMessages}
              isChatLoading={isChatLoading}
            />
          </aside>
        )}
      </div>

      {/* 3. SETTINGS MODAL */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={agentSettings}
        onSaveSettings={(newSettings) => {
          setAgentSettings(newSettings);
          localStorage.setItem('cpp_studio_settings', JSON.stringify({
            provider: newSettings.provider,
            model: newSettings.model,
            watchMode: newSettings.watchMode,
            debounceMs: newSettings.debounceMs,
          }));
        }}
      />
    </div>
  );
};
