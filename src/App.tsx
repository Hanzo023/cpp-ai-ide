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
  AlertCircle,
  HelpCircle,
  FolderClosed,
} from 'lucide-react';

import { CodeEditor } from './components/editor/CodeEditor';
import { FileExplorer } from './components/file-tree/FileExplorer';
import { TerminalConsole } from './components/terminal/TerminalConsole';
import { CompilerInspector } from './components/compiler-view/CompilerInspector';
import { MemoryInspector } from './components/debugger/MemoryInspector';
import { AIAgentPanel } from './components/agent-panel/AIAgentPanel';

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

export const App: React.FC = () => {
  // Workspace & Files State
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [activeFileId, setActiveFileId] = useState<string>('main.cpp');
  const [activeCode, setActiveCode] = useState<string>('');
  const [showFileExplorer, setShowFileExplorer] = useState<boolean>(true);
  const [showAgentPanel, setShowAgentPanel] = useState<boolean>(true);

  // Compiler & Runtime State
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

  // Bottom Pane Tab State
  const [bottomTab, setBottomTab] = useState<'terminal' | 'compiler' | 'memory'>('terminal');

  // AI Agent State
  const [bugReports, setBugReports] = useState<AIBugReport[]>([]);
  const [selectedBugReport, setSelectedBugReport] = useState<AIBugReport | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');

  const [agentSettings, setAgentSettings] = useState<AgentSettings>({
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-latest',
    watchMode: true,
    debounceMs: 700,
  });

  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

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
      .catch((err) => console.error('Failed to load files:', err));
  }, []);

  // Update activeCode when active file changes
  const handleSelectFile = (file: ProjectFile) => {
    // If current file has unsaved changes, save first
    if (activeFileId && activeCode) {
      handleSaveFile();
    }
    setActiveFileId(file.id);
    setActiveCode(file.content);
    setExecutionResult(null);
    setActiveStepLine(null);
  };

  // Compile Code (Lexer + Parser + Analyzer)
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

  // Run AI Anomaly Spotter
  const handleAnalyze = useCallback(
    async (codeToAnalyze: string = activeCode, currentDiags: CompilerDiagnostic[] = diagnostics) => {
      setIsAnalyzing(true);
      try {
        const res = await fetch('/api/agent/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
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

  // Debounced Live Watcher (triggers compile + AI spotter as user types)
  const handleCodeChange = (newCode: string) => {
    setActiveCode(newCode);
    setSaveStatus('unsaved');

    // Mark current file dirty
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

  // Save File to Disk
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

  // Create New File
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

  // Run Program (Real execution)
  const handleRun = async () => {
    setIsRunning(true);
    setBottomTab('terminal');
    setActiveStepLine(null);

    // Save first
    await handleSaveFile();

    // Fast compile pass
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

      // If memory snapshot available, switch to memory tab if user was in debug mode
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

  // 1-Click Apply Fix from AI Spotter
  const handleApplyFix = (report: AIBugReport) => {
    if (!report.replacementCode) return;

    let updatedCode = activeCode;
    if (report.originalCode && updatedCode.includes(report.originalCode)) {
      updatedCode = updatedCode.replace(report.originalCode, report.replacementCode);
    } else {
      // Fallback: line-based replacement
      const lines = updatedCode.split('\n');
      const startIdx = Math.max(0, report.lineStart - 1);
      const endIdx = Math.min(lines.length, report.lineEnd || report.lineStart);
      lines.splice(startIdx, endIdx - startIdx, report.replacementCode);
      updatedCode = lines.join('\n');
    }

    setActiveCode(updatedCode);
    setSaveStatus('unsaved');
    setSelectedBugReport(null);

    // Remove fixed report
    setBugReports((prev) => prev.filter((r) => r.id !== report.id));

    // Re-compile & re-analyze immediately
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
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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

  // Export Active File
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
    <div className="flex flex-col h-screen w-screen bg-ide-bg text-ide-text overflow-hidden">
      {/* 1. TOP NAVIGATION / TOOLBAR */}
      <header className="flex items-center justify-between px-3 py-2 bg-ide-surface border-b border-ide-border select-none z-10">
        {/* Brand & File name */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">⚡</span>
            <span className="font-bold text-sm tracking-tight text-white">
              C++ AI Studio
            </span>
          </div>

          <div className="h-4 w-[1px] bg-ide-border mx-1" />

          {/* Active file & Save Status */}
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono text-ide-accent font-semibold">{activeFileId}</span>
            {saveStatus === 'saving' && (
              <span className="text-[10px] text-ide-muted italic">Saving...</span>
            )}
            {saveStatus === 'unsaved' && (
              <span className="text-[10px] text-ide-warning flex items-center gap-1 font-mono">
                • Unsaved (Ctrl+S)
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="text-[10px] text-ide-success flex items-center gap-1">
                <CheckCircle size={11} /> Saved
              </span>
            )}
          </div>
        </div>

        {/* Center: Compilation & Execution Controls */}
        <div className="flex items-center gap-2">
          {/* Run Button */}
          <button
            onClick={handleRun}
            disabled={isRunning}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs transition shadow-sm disabled:opacity-50"
            title="Run C++ Program (Ctrl+Enter)"
          >
            <Play size={13} fill="currentColor" />
            <span>Run</span>
          </button>

          {/* Step Debugger Button */}
          <button
            onClick={handleStepDebug}
            disabled={isRunning}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-ide-hover hover:bg-ide-surface text-ide-text border border-ide-border text-xs transition"
            title="Step Debug & Inspect Memory"
          >
            <Bug size={13} className="text-ide-warning" />
            <span>Step Debug</span>
          </button>

          {/* Save Button */}
          <button
            onClick={handleSaveFile}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded hover:bg-ide-hover text-ide-muted hover:text-ide-text transition text-xs"
            title="Save File (Ctrl+S)"
          >
            <Save size={14} />
          </button>

          <div className="h-4 w-[1px] bg-ide-border mx-1" />

          {/* Engine Selector */}
          <div className="flex items-center gap-1.5 bg-ide-bg px-2 py-1 rounded border border-ide-border text-xs">
            <Cpu size={13} className="text-ide-accent" />
            <select
              value={engine}
              onChange={(e) => setEngine(e.target.value as any)}
              className="bg-transparent border-none text-[11px] text-ide-text focus:outline-none cursor-pointer"
            >
              <option value="introspective">Introspective Compiler (AST & Memory Debugger)</option>
              <option value="native">Native C++ Runner (GCC/Clang/MSVC)</option>
            </select>
          </div>
        </div>

        {/* Right Actions: Layout & AI Status */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowFileExplorer(!showFileExplorer)}
            className={`p-1.5 rounded transition ${
              showFileExplorer ? 'text-ide-accent bg-ide-hover' : 'text-ide-muted hover:text-ide-text'
            }`}
            title="Toggle File Explorer"
          >
            <FolderClosed size={15} />
          </button>

          <button
            onClick={() => setShowAgentPanel(!showAgentPanel)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition text-xs ${
              showAgentPanel
                ? 'bg-ide-accent/20 text-ide-accent border border-ide-accent/30'
                : 'text-ide-muted hover:text-ide-text border border-ide-border'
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
        </div>
      </header>

      {/* 2. MAIN WORKSPACE BODY (Split Pane Layout) */}
      <div className="flex-1 flex overflow-hidden">
        {/* LEFT PANE: File Explorer */}
        {showFileExplorer && (
          <aside className="w-56 flex-shrink-0">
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

        {/* CENTER PANE: Monaco Editor + Bottom Inspector Tabs */}
        <main className="flex-1 flex flex-col overflow-hidden">
          {/* Top Half: Code Editor */}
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

          {/* Bottom Half: Tabbed Console & Inspectors */}
          <div className="h-64 flex-shrink-0 flex flex-col border-t border-ide-border bg-ide-surface">
            {/* Inspector Tab Bar */}
            <div className="flex items-center justify-between px-3 bg-ide-header border-b border-ide-border text-xs">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setBottomTab('terminal')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium transition ${
                    bottomTab === 'terminal'
                      ? 'border-ide-accent text-ide-accent bg-ide-surface'
                      : 'border-transparent text-ide-muted hover:text-ide-text'
                  }`}
                >
                  <TerminalIcon size={13} />
                  Terminal & Output
                </button>

                <button
                  onClick={() => {
                    setBottomTab('compiler');
                    handleCompile();
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium transition ${
                    bottomTab === 'compiler'
                      ? 'border-ide-accent text-ide-accent bg-ide-surface'
                      : 'border-transparent text-ide-muted hover:text-ide-text'
                  }`}
                >
                  <Network size={13} />
                  Compiler Internals (Tokens & AST)
                  {isCompiling && <span className="w-1.5 h-1.5 rounded-full bg-ide-accent animate-ping" />}
                </button>

                <button
                  onClick={() => setBottomTab('memory')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 border-b-2 font-medium transition ${
                    bottomTab === 'memory'
                      ? 'border-ide-accent text-ide-accent bg-ide-surface'
                      : 'border-transparent text-ide-muted hover:text-ide-text'
                  }`}
                >
                  <Layers size={13} />
                  Memory & Call Stack Visualizer
                </button>
              </div>
            </div>

            {/* Tab Contents */}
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
                />
              )}

              {bottomTab === 'memory' && (
                <MemoryInspector memorySnapshot={executionResult?.memorySnapshot || null} />
              )}
            </div>
          </div>
        </main>

        {/* RIGHT PANE: AI Agent Code Doctor & Copilot */}
        {showAgentPanel && (
          <aside className="w-84 flex-shrink-0">
            <AIAgentPanel
              bugReports={bugReports}
              isAnalyzing={isAnalyzing}
              settings={agentSettings}
              onUpdateSettings={(newSet) => setAgentSettings((prev) => ({ ...prev, ...newSet }))}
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
    </div>
  );
};
