import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Terminal,
  AlertTriangle,
  Clock,
  Trash2,
  Send,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Cpu,
  Layers,
  Sparkles,
  Link,
  Code,
  Play,
  Copy,
  Check,
  Zap,
  HardDrive,
  FileText,
} from 'lucide-react';
import { CompilerDiagnostic, ExecutionResult, SupportedLanguageId } from '../../types';
import { getLanguageDefinition } from '../../config/languages';

interface CommandSuggestion {
  text: string;
  syntax: string;
  description: string;
  category: 'Compiler' | 'Debugger' | 'Workspace' | 'Bridge' | 'AI Agent' | 'UI Tools';
  icon: any;
}

interface TerminalConsoleProps {
  executionResult: ExecutionResult | null;
  diagnostics: CompilerDiagnostic[];
  isRunning: boolean;
  stdinInput: string;
  onStdinChange: (val: string) => void;
  onClear: () => void;
  onNavigateToLine?: (line: number, column?: number) => void;
  openFiles?: string[];
  onExecuteCommand?: (cmd: string) => void;
  onOpenBridgeModal?: () => void;
  onSendLiveInput?: (input: string) => void;
  onExplainWithAI?: (errorText: string, line?: number) => void;
  showHeaderTabs?: boolean;
  activeTabOverride?: 'console' | 'problems';
  showStdinDrawerExternal?: boolean;
  onToggleStdinDrawerExternal?: () => void;
  showWarpCliExternal?: boolean;
  language?: SupportedLanguageId | string;
}

// Helper to sanitize compiler stderr (strip Node "Command failed:" and temporary build directories)
const formatStderr = (stderr: string): string => {
  if (!stderr) return '';
  return stderr
    .replace(/^Command failed:.*?(?:\r?\n)/gm, '')
    .replace(/(?:[a-zA-Z]:)?[\/\\](?:[^\s:\/\\]+[\/\\])*cpp_ide_[^\s:\/\\]+[\/\\]/g, '')
    .trim();
};

export const TerminalConsole: React.FC<TerminalConsoleProps> = ({
  executionResult,
  diagnostics,
  isRunning,
  stdinInput,
  onStdinChange,
  onClear,
  onNavigateToLine,
  openFiles = [],
  onExecuteCommand,
  onOpenBridgeModal,
  onSendLiveInput,
  onExplainWithAI,
  showHeaderTabs = true,
  activeTabOverride,
  showStdinDrawerExternal,
  onToggleStdinDrawerExternal,
  showWarpCliExternal,
  language,
}) => {
  const [internalTab, setInternalTab] = useState<'console' | 'problems'>('console');
  const activeTab = activeTabOverride !== undefined ? activeTabOverride : internalTab;
  const setActiveTab = setInternalTab;
  const [liveCommandLine, setLiveCommandLine] = useState('');
  const [liveInteractiveInput, setLiveInteractiveInput] = useState('');
  const [internalStdinDrawer, setInternalStdinDrawer] = useState(false);
  const showStdinDrawer = showStdinDrawerExternal !== undefined ? showStdinDrawerExternal : internalStdinDrawer;
  const setShowStdinDrawer = onToggleStdinDrawerExternal ? () => onToggleStdinDrawerExternal() : setInternalStdinDrawer;
  const [internalWarpCli, setInternalWarpCli] = useState(true);
  const showWarpCli = showWarpCliExternal !== undefined ? showWarpCliExternal : internalWarpCli;
  const [isCopied, setIsCopied] = useState(false);

  // Warp / Fig Autocomplete State
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const interactiveInputRef = useRef<HTMLInputElement | null>(null);
  const consoleOutputRef = useRef<HTMLDivElement | null>(null);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  const isWaitingForInput = executionResult?.status === 'waiting_for_input';

  // Auto-focus interactive input when waiting for cin (desktop only, to prevent mobile keyboard from popping up unexpectedly)
  useEffect(() => {
    if (isWaitingForInput) {
      const isMobile =
        typeof window !== 'undefined' &&
        (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
          (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
          window.innerWidth < 768);

      if (!isMobile) {
        setActiveTab('console');
        setTimeout(() => {
          interactiveInputRef.current?.focus();
        }, 50);
      }
    }
  }, [isWaitingForInput]);

  // Auto-scroll console to bottom
  useEffect(() => {
    if (consoleOutputRef.current) {
      consoleOutputRef.current.scrollTop = consoleOutputRef.current.scrollHeight;
    }
  }, [executionResult?.stdout, executionResult?.stderr, isWaitingForInput]);

  const currentLangDef = useMemo(() => {
    const langId = language || executionResult?.language;
    return langId ? getLanguageDefinition(langId as any) : null;
  }, [language, executionResult?.language]);

  const activeLanguageName = currentLangDef ? currentLangDef.name : 'C++';

  // Load Command History from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cpp_ide_cmd_history');
      if (saved) setCommandHistory(JSON.parse(saved));
    } catch {}
  }, []);

  const handleCopyOutput = () => {
    const text = [executionResult?.stdout, formatStderr(executionResult?.stderr || '')].filter(Boolean).join('\n');
    if (text) {
      navigator.clipboard.writeText(text);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  const handleSendLiveInput = () => {
    if (onSendLiveInput) {
      onSendLiveInput(liveInteractiveInput);
      setLiveInteractiveInput('');
    }
  };

  // Built-in Contextual Command Dictionary
  const baseSuggestions: CommandSuggestion[] = useMemo(() => {
    const list: CommandSuggestion[] = [
      {
        text: 'run',
        syntax: 'run [introspective|native]',
        description: `Execute active ${activeLanguageName} program in toolchain`,
        category: 'Debugger',
        icon: Play,
      },
      {
        text: 'step',
        syntax: 'step',
        description: 'Single-step through introspective VM execution line-by-line',
        category: 'Debugger',
        icon: Layers,
      },
      {
        text: 'inspect memory',
        syntax: 'inspect memory',
        description: 'Switch dock to visual stack frames & dynamic heap blocks',
        category: 'Debugger',
        icon: Layers,
      },
      {
        text: 'clear',
        syntax: 'clear',
        description: 'Clear terminal output buffer and execution logs',
        category: 'Workspace',
        icon: Trash2,
      },
      {
        text: '/fix',
        syntax: '/fix [line]',
        description: 'AI Code Doctor: Automatically patch bugs and memory leaks',
        category: 'AI Agent',
        icon: Sparkles,
      },
      {
        text: '/explain',
        syntax: '/explain',
        description: `AI Copilot: Explain ${activeLanguageName} structure and memory layout`,
        category: 'AI Agent',
        icon: Sparkles,
      },
      {
        text: '21dev',
        syntax: 'npx 21st@latest add <component>',
        description: '21st.dev Magic UI & Tailwind component installer',
        category: 'UI Tools',
        icon: Sparkles,
      },
      {
        text: 'aceternity',
        syntax: 'npx aceternity-ui add <component>',
        description: 'Aceternity UI animated primitives and 3D card installer',
        category: 'UI Tools',
        icon: Layers,
      },
    ];

    if (language === 'cpp' || !language) {
      list.unshift(
        {
          text: 'g++ -std=c++20 main.cpp -o main',
          syntax: 'g++ -std=c++20 <file> -o <bin>',
          description: 'Compile C++20 with standard flags and native optimizations',
          category: 'Compiler',
          icon: Cpu,
        },
        {
          text: 'g++ -O3 -Wall -Wextra main.cpp',
          syntax: 'g++ -O3 -Wall ...',
          description: 'Maximum optimization with all compiler warnings enabled',
          category: 'Compiler',
          icon: Cpu,
        }
      );
    } else if (language === 'python') {
      list.unshift({
        text: 'python3 main.py',
        syntax: 'python3 <file>',
        description: 'Execute Python 3 script',
        category: 'Compiler',
        icon: Cpu,
      });
    } else if (language === 'pseudocode') {
      list.unshift({
        text: 'run pseudocode',
        syntax: 'run [universal|cambridge|french]',
        description: 'Interpret Omni-Dialect Pseudocode program',
        category: 'Compiler',
        icon: Cpu,
      });
    } else if (language === 'rust') {
      list.unshift({
        text: 'cargo run',
        syntax: 'cargo run',
        description: 'Compile and run Rust cargo binary',
        category: 'Compiler',
        icon: Cpu,
      });
    }

    for (const f of openFiles) {
      list.push({
        text: `run ${f}`,
        syntax: `run ${f}`,
        description: `Execute open workspace file ${f}`,
        category: 'Compiler',
        icon: Cpu,
      });
    }

    return list;
  }, [openFiles, activeLanguageName, language]);

  // Filter and Rank Predictions based on current user typing
  const filteredSuggestions = useMemo(() => {
    if (!liveCommandLine.trim()) return [];
    const query = liveCommandLine.toLowerCase().trim();

    return baseSuggestions
      .filter((s) => s.text.toLowerCase().includes(query) || s.syntax.toLowerCase().includes(query))
      .sort((a, b) => {
        const aStarts = a.text.toLowerCase().startsWith(query);
        const bStarts = b.text.toLowerCase().startsWith(query);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
        return 0;
      })
      .slice(0, 6);
  }, [liveCommandLine, baseSuggestions]);

  // Top Ghost Text Prediction (Inline dimmed auto-fill)
  const topGhostPrediction = useMemo(() => {
    if (!liveCommandLine.trim() || filteredSuggestions.length === 0) return '';
    const top = filteredSuggestions[0].text;
    if (top.toLowerCase().startsWith(liveCommandLine.toLowerCase())) {
      return liveCommandLine + top.slice(liveCommandLine.length);
    }
    return '';
  }, [liveCommandLine, filteredSuggestions]);

  const executeCommand = (cmdToRun: string) => {
    const trimmed = cmdToRun.trim();
    if (!trimmed) return;

    setCommandHistory((prev) => {
      const updated = [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 40);
      try {
        localStorage.setItem('cpp_ide_cmd_history', JSON.stringify(updated));
      } catch {}
      return updated;
    });

    setLiveCommandLine('');
    setShowSuggestions(false);

    if (trimmed === 'clear') {
      onClear();
      return;
    }

    if (trimmed === 'bridge connect' || trimmed === 'bridge') {
      onOpenBridgeModal?.();
      return;
    }

    if (trimmed === '21dev' || trimmed === '21st' || trimmed.startsWith('21dev') || trimmed.startsWith('21st')) {
      window.open('https://21st.dev', '_blank');
      return;
    }

    if (trimmed === 'aceternity' || trimmed.startsWith('aceternity')) {
      window.open('https://ui.aceternity.com', '_blank');
      return;
    }

    if (onExecuteCommand) {
      onExecuteCommand(trimmed);
      return;
    }

    const updated = stdinInput ? `${stdinInput}\n${trimmed}` : trimmed;
    onStdinChange(updated);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (showSuggestions && filteredSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % filteredSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + filteredSuggestions.length) % filteredSuggestions.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'ArrowRight' && topGhostPrediction)) {
        e.preventDefault();
        const chosen = filteredSuggestions[selectedIndex]?.text || topGhostPrediction;
        setLiveCommandLine(chosen);
        setShowSuggestions(false);
        return;
      }
      if (e.key === 'Escape') {
        setShowSuggestions(false);
        return;
      }
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (showSuggestions && filteredSuggestions[selectedIndex]) {
        executeCommand(filteredSuggestions[selectedIndex].text);
      } else {
        executeCommand(liveCommandLine);
      }
    }
  };

  return (
    <div className="flex flex-col h-full bg-ide-bg select-none text-xs font-sans relative">
      {/* Header (hidden if parent dock manages tabs) */}
      {showHeaderTabs && (
        <div className="flex items-center justify-between px-3.5 py-1.5 border-b border-ide-border bg-ide-header/80 backdrop-blur-md">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setActiveTab('console')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium transition ${
                activeTab === 'console'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <Terminal size={13} />
              <span>Interactive Terminal</span>
              {isWaitingForInput && (
                <span className="flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[9px] bg-amber-500/20 text-amber-300 border border-amber-400/40 animate-pulse font-mono font-bold">
                  Waiting for std::cin
                </span>
              )}
              {isRunning && !isWaitingForInput && (
                <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping ml-1" />
              )}
            </button>

            <button
              onClick={() => setActiveTab('problems')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium transition ${
                activeTab === 'problems'
                  ? 'bg-purple-500/20 text-purple-300 border border-purple-400/30'
                  : 'text-[#94a3b8] hover:text-white'
              }`}
            >
              <AlertTriangle size={13} className={errorCount > 0 ? 'text-red-400' : 'text-[#94a3b8]'} />
              <span>Problems</span>
              {(errorCount > 0 || warningCount > 0) && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-white/[0.08] font-mono text-white">
                  {errorCount + warningCount}
                </span>
              )}
            </button>
          </div>

          {/* Actions & Metrics */}
          <div className="flex items-center gap-2 text-[#94a3b8]">
            {/* Execution Time & Peak Memory Badge */}
            {executionResult && (
              <div className="flex items-center gap-1.5 text-[10px] font-mono">
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.06] text-[#e2e8f0]">
                  <Clock size={10} className="text-cyan-400" />
                  {executionResult.executionTimeMs}ms
                </span>
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.06] text-[#e2e8f0]">
                  <HardDrive size={10} className="text-indigo-400" />
                  {executionResult.peakMemoryKb || 220} KB
                </span>
                <span
                  className={`flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                    executionResult.exitCode === 0
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                      : 'bg-red-500/10 border-red-500/20 text-red-400'
                  }`}
                >
                  exit: {executionResult.exitCode}
                </span>
              </div>
            )}

            {/* Pre-fill Batch stdin Drawer Toggle */}
            <button
              onClick={() => setShowStdinDrawer(!showStdinDrawer)}
              className={`flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-mono transition border ${
                showStdinDrawer || stdinInput.trim()
                  ? 'bg-purple-500/20 text-purple-300 border-purple-400/40'
                  : 'bg-white/[0.02] border-white/[0.08] text-[#94a3b8] hover:text-white'
              }`}
              title="Toggle Pre-fill Batch stdin drawer for competitive programming test cases"
            >
              <FileText size={11} />
              <span>Batch stdin{stdinInput.trim() ? ' (active)' : ''}</span>
              {showStdinDrawer ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>

            {/* Copy Output Button */}
            <button
              onClick={handleCopyOutput}
              className="flex items-center gap-1 p-1.5 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition text-[11px]"
              title="Copy Output"
            >
              {isCopied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
            </button>

            {/* Clear Output Button */}
            <button
              onClick={onClear}
              className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
              title="Clear Output"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Pre-fill Batch stdin Drawer for Competitive Programming */}
      {showStdinDrawer && (
        <div className="p-3 bg-ide-header border-b border-ide-border space-y-2 animate-in slide-in-from-top-2 duration-150">
          <div className="flex items-center justify-between text-[11px] gap-2 min-w-0">
            <span className="font-semibold text-ide-text flex items-center gap-1.5 truncate min-w-0">
              <FileText size={12} className="text-purple-400 shrink-0" />
              <span className="truncate">Pre-filled Batch stdin</span>
            </span>
            <span className="text-ide-muted font-mono text-[10px] hidden sm:inline shrink-0">
              Fed automatically to {activeLanguageName === 'Pseudocode' ? 'INPUT' : activeLanguageName === 'C++' ? 'cin' : 'stdin'}
            </span>
          </div>
          <textarea
            value={stdinInput}
            onChange={(e) => onStdinChange(e.target.value)}
            placeholder="Paste multi-line input test cases here (e.g. 5\n10 20 30 40 50)..."
            rows={3}
            className="w-full p-2.5 rounded-xl bg-ide-surface/60 border border-ide-border text-xs font-mono text-cyan-600 dark:text-cyan-200 placeholder-ide-muted focus:outline-none focus:border-purple-400/50 custom-scrollbar"
          />
        </div>
      )}

      {/* Terminal Output Body */}
      {activeTab === 'console' && (
        <div
          ref={consoleOutputRef}
          className="flex-1 overflow-y-auto p-3 font-mono text-xs text-ide-text bg-ide-bg leading-relaxed select-text space-y-1.5"
        >
          {isRunning && !isWaitingForInput && (
            <div className="flex items-center gap-2 text-cyan-500 dark:text-cyan-400 py-1">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
              <span>
                {activeLanguageName === 'Pseudocode'
                  ? 'Interpreting Pseudocode...'
                  : executionResult?.engineUsed === 'cloud'
                  ? `Executing ${activeLanguageName} (Cloud Sandbox)...`
                  : `Executing ${activeLanguageName} program...`}
              </span>
            </div>
          )}

          {!executionResult && !isRunning && (
            <div className="text-ide-muted italic py-2">
              Terminal ready. Press &quot;Compile &amp; Run (Ctrl+Enter)&quot; or type below. Supports live interactive{' '}
              <code className="text-cyan-600 dark:text-cyan-400 font-mono">
                {activeLanguageName === 'Pseudocode'
                  ? 'INPUT / ACCEPT'
                  : activeLanguageName === 'C++' || activeLanguageName === 'C'
                  ? 'std::cin / scanf'
                  : activeLanguageName === 'Python 3'
                  ? 'input()'
                  : 'stdin'}
              </code>.
            </div>
          )}

          {/* Standard Output with Live Blinking Input Cursor */}
          <div className="whitespace-pre-wrap text-ide-text leading-snug">
            {executionResult?.stdout}

            {/* PART 3: Interactive Live std::cin Focus Prompt right after output */}
            {isWaitingForInput && (
              <span className="inline-flex items-center gap-1.5 ml-1">
                <input
                  ref={interactiveInputRef}
                  type="text"
                  value={liveInteractiveInput}
                  onChange={(e) => setLiveInteractiveInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSendLiveInput();
                    }
                  }}
                  placeholder="Type input..."
                  className="bg-cyan-500/10 border-b-2 border-cyan-400 text-cyan-200 font-mono text-xs focus:outline-none px-2 py-0.5 rounded-t min-w-[90px] shadow-[0_0_8px_rgba(6,182,212,0.3)]"
                  autoFocus={false}
                />
                <button
                  type="button"
                  onClick={handleSendLiveInput}
                  className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/40 text-[10px] font-semibold transition"
                >
                  Enter ↵
                </button>
                <span className="w-1.5 h-3.5 bg-cyan-400 animate-pulse inline-block" />
              </span>
            )}
          </div>

          {/* Standard Error with 1-Click "Explain & Fix with AI" */}
          {executionResult?.stderr && (
            <div className="bg-red-950/25 border border-red-500/30 rounded-xl p-3 my-2 space-y-2.5 shadow-lg shadow-red-950/30">
              <div className="whitespace-pre-wrap text-red-400 text-xs font-mono">
                {formatStderr(executionResult.stderr)}
              </div>

              {onExplainWithAI && (
                <div className="pt-2 border-t border-red-500/20 flex items-center justify-between">
                  <span className="text-[11px] text-[#cbd5e1] font-sans">
                    Encountered runtime or compilation failure
                  </span>
                  <button
                    onClick={() => onExplainWithAI(formatStderr(executionResult.stderr))}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 font-medium text-xs transition shadow-sm active:scale-95"
                  >
                    <Sparkles size={13} className="text-cyan-400 dark:text-cyan-600" />
                    <span>Explain &amp; Fix with AI</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Problems Tab */}
      {activeTab === 'problems' && (
        <div className="flex-1 overflow-y-auto p-3 bg-[#060911] space-y-2">
          {diagnostics.length === 0 ? (
            <div className="text-center text-[#64748b] py-8 text-xs italic">
              No problems detected. Code syntax is clean.
            </div>
          ) : (
            diagnostics.map((diag, i) => {
              const isErr = diag.severity === 'error';
              return (
                <div
                  key={i}
                  onClick={() => onNavigateToLine?.(diag.line, diag.column)}
                  className={`p-2.5 rounded-xl border flex items-start gap-2.5 cursor-pointer transition ${
                    isErr
                      ? 'bg-red-950/20 border-red-500/30 hover:border-red-500/60'
                      : 'bg-amber-950/20 border-amber-500/30 hover:border-amber-500/60'
                  }`}
                >
                  <AlertTriangle
                    size={15}
                    className={`mt-0.5 flex-shrink-0 ${isErr ? 'text-red-400' : 'text-amber-400'}`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white truncate">{diag.message}</span>
                      <span className="text-[10px] font-mono text-[#94a3b8] flex-shrink-0">
                        Line {diag.line}, Col {diag.column}
                      </span>
                    </div>
                    {diag.suggestedFix && (
                      <p className="text-[11px] text-cyan-300 font-mono mt-1">
                        Suggested Fix: {diag.suggestedFix}
                      </p>
                    )}
                    {onExplainWithAI && isErr && (
                      <div className="mt-2 pt-2 border-t border-white/[0.06] flex justify-end">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onExplainWithAI(diag.message, diag.line);
                          }}
                          className="flex items-center gap-1 text-[11px] text-purple-300 hover:text-white"
                        >
                          <Sparkles size={11} />
                          <span>Explain &amp; Fix with AI</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* WARP / FIG FLOATING AUTOCOMPLETE PREDICTION POPUP */}
      {showSuggestions && filteredSuggestions.length > 0 && (
        <div className="absolute bottom-12 left-2 right-2 sm:left-4 sm:right-4 z-50 liquid-glass rounded-2xl border border-cyan-400/40 shadow-2xl p-1.5 backdrop-blur-2xl animate-in fade-in slide-in-from-bottom-2 duration-150 max-w-[calc(100vw-16px)]">
          <div className="flex items-center justify-between px-2.5 sm:px-3 py-1 border-b border-white/[0.08] text-[10px] font-mono text-[#94a3b8] gap-2 min-w-0">
            <span className="flex items-center gap-1.5 text-cyan-300 shrink-0">
              <Zap size={11} className="text-cyan-400" />
              <span><span className="hidden xs:inline">Warp </span>IntelliSense</span>
            </span>
            <span className="hidden sm:inline truncate">Tab / Right Arrow to complete • Enter to run • Esc dismiss</span>
            <span className="sm:hidden text-[9px] text-[#94a3b8] truncate">Tap to pick</span>
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1 p-1">
            {filteredSuggestions.map((item, idx) => {
              const isSelected = selectedIndex === idx;
              const IconComp = item.icon;
              return (
                <div
                  key={idx}
                  onClick={() => executeCommand(item.text)}
                  className={`flex items-center justify-between p-2 rounded-xl text-xs cursor-pointer transition ${
                    isSelected
                      ? 'bg-cyan-500/15 border border-cyan-500/40 shadow-xs text-white'
                      : 'hover:bg-white/[0.05] text-[#cbd5e1]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 ${
                        isSelected ? 'bg-cyan-400/20 text-cyan-300' : 'bg-white/[0.06] text-[#94a3b8]'
                      }`}
                    >
                      <IconComp size={13} />
                    </div>
                    <div className="truncate">
                      <div className="font-mono font-medium truncate flex items-center gap-2">
                        <span>{item.text}</span>
                        <span className="text-[10px] text-[#64748b] font-normal truncate">
                          {item.description}
                        </span>
                      </div>
                    </div>
                  </div>

                  <span className="text-[9px] uppercase font-mono px-2 py-0.5 rounded-full border flex-shrink-0 ml-2 text-cyan-300 bg-cyan-500/10 border-cyan-500/20">
                    {item.category}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* PINNED INTERACTIVE CLI INPUT BAR */}
      {showWarpCli && (
        <div className="p-2 border-t border-white/[0.08] bg-[#0c121e]/90 backdrop-blur-md relative flex-shrink-0">
          <div className="relative flex items-center">
            <span className="absolute left-3 text-cyan-400 font-mono text-xs select-none">
              ❯
            </span>

            {/* Inline Ghost Text Prediction Overlay */}
            {topGhostPrediction && topGhostPrediction.length > liveCommandLine.length && (
              <div
                className="absolute left-7 right-10 py-1.5 font-mono text-xs pointer-events-none text-white/35 whitespace-pre truncate"
                aria-hidden="true"
              >
                <span className="opacity-0">{liveCommandLine}</span>
                <span>{topGhostPrediction.slice(liveCommandLine.length)}</span>
              </div>
            )}

            {/* Real Interactive Input */}
            <input
              ref={inputRef}
              type="text"
              value={liveCommandLine}
              onChange={(e) => setLiveCommandLine(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => {
                if (filteredSuggestions.length > 0) setShowSuggestions(true);
              }}
              placeholder="> Type a command or /ask..."
              className="w-full pl-7 pr-10 py-1.5 rounded-xl bg-black/50 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60 shadow-[inset_0_1px_1px_rgba(0,0,0,0.4)]"
            />

            <button
              onClick={() => executeCommand(liveCommandLine)}
              className="absolute right-2 p-1 text-[#94a3b8] hover:text-white transition"
              title="Submit Command (Enter)"
            >
              <Send size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
