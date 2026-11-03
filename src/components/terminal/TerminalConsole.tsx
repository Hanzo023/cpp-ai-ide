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
  RotateCcw,
  Zap,
} from 'lucide-react';
import { CompilerDiagnostic, ExecutionResult } from '../../types';

interface CommandSuggestion {
  text: string;
  syntax: string;
  description: string;
  category: 'Compiler' | 'Debugger' | 'Workspace' | 'Bridge' | 'AI Agent';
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
}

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
}) => {
  const [activeTab, setActiveTab] = useState<'console' | 'problems'>('console');
  const [liveInput, setLiveInput] = useState('');
  const [showStdinBox, setShowStdinBox] = useState(true);

  // Warp / Fig Autocomplete State
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  // Load Command History from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cpp_ide_cmd_history');
      if (saved) setCommandHistory(JSON.parse(saved));
    } catch {}
  }, []);

  // Built-in Contextual Command Dictionary
  const baseSuggestions: CommandSuggestion[] = useMemo(() => {
    const list: CommandSuggestion[] = [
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
      },
      {
        text: 'g++ -fsanitize=address -g main.cpp',
        syntax: 'g++ -fsanitize=address ...',
        description: 'Compile with AddressSanitizer (ASan) memory bug detection',
        category: 'Compiler',
        icon: Cpu,
      },
      {
        text: 'run',
        syntax: 'run [introspective|native]',
        description: 'Execute active C++ program in VM or Native toolchain',
        category: 'Debugger',
        icon: Play,
      },
      {
        text: './main',
        syntax: './main',
        description: 'Execute compiled C++ binary in terminal',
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
        text: 'inspect ast',
        syntax: 'inspect ast',
        description: 'Inspect Abstract Syntax Tree & Symbol Resolution scope tables',
        category: 'Compiler',
        icon: Code,
      },
      {
        text: 'bridge connect',
        syntax: 'bridge connect',
        description: 'Open reverse WebSocket pairing tunnel to your local machine',
        category: 'Bridge',
        icon: Link,
      },
      {
        text: 'open local',
        syntax: 'open local [file|folder]',
        description: 'Mount local file or directory via File System Access API',
        category: 'Workspace',
        icon: ArrowRight,
      },
      {
        text: 'save local',
        syntax: 'save local',
        description: 'Write active buffer directly to your local PC hard drive',
        category: 'Workspace',
        icon: ArrowRight,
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
        description: 'AI Copilot: Explain AST structure, pointers, and memory layout',
        category: 'AI Agent',
        icon: Sparkles,
      },
      {
        text: '/leaks',
        syntax: '/leaks',
        description: 'AI Code Doctor: Scan for missing delete[] and heap leaks',
        category: 'AI Agent',
        icon: Zap,
      },
      {
        text: '/remote',
        syntax: '/remote [on|off]',
        description: 'Toggle consent-gated agent autonomous remote takeover',
        category: 'AI Agent',
        icon: Sparkles,
      },
    ];

    // Dynamically inject open workspace files into suggestion options
    for (const f of openFiles) {
      list.push({
        text: `g++ -std=c++20 ${f} -o ${f.replace(/\.[^/.]+$/, '')}`,
        syntax: `g++ ${f}`,
        description: `Compile open workspace file ${f}`,
        category: 'Compiler',
        icon: Cpu,
      });
    }

    return list;
  }, [openFiles]);

  // Filter and Rank Predictions based on current user typing
  const filteredSuggestions = useMemo(() => {
    if (!liveInput.trim()) return [];
    const query = liveInput.toLowerCase().trim();

    return baseSuggestions
      .filter((s) => s.text.toLowerCase().includes(query) || s.syntax.toLowerCase().includes(query))
      .sort((a, b) => {
        // Prioritize exact prefix matches
        const aStarts = a.text.toLowerCase().startsWith(query);
        const bStarts = b.text.toLowerCase().startsWith(query);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;

        // Rank by history frequency
        const aHistory = commandHistory.filter((c) => c === a.text).length;
        const bHistory = commandHistory.filter((c) => c === b.text).length;
        return bHistory - aHistory;
      })
      .slice(0, 7);
  }, [liveInput, baseSuggestions, commandHistory]);

  // Top Ghost Text Prediction (Inline dimmed auto-fill)
  const topGhostPrediction = useMemo(() => {
    if (!liveInput.trim() || filteredSuggestions.length === 0) return '';
    const top = filteredSuggestions[0].text;
    if (top.toLowerCase().startsWith(liveInput.toLowerCase())) {
      return liveInput + top.slice(liveInput.length);
    }
    return '';
  }, [liveInput, filteredSuggestions]);

  // Reset selected index when query changes
  useEffect(() => {
    setSelectedIndex(0);
    setShowSuggestions(filteredSuggestions.length > 0);
  }, [filteredSuggestions]);

  // Handle Command Submission
  const executeCommand = (cmdToRun: string) => {
    const trimmed = cmdToRun.trim();
    if (!trimmed) return;

    // Save to command history
    setCommandHistory((prev) => {
      const updated = [trimmed, ...prev.filter((c) => c !== trimmed)].slice(0, 40);
      try {
        localStorage.setItem('cpp_ide_cmd_history', JSON.stringify(updated));
      } catch {}
      return updated;
    });

    setLiveInput('');
    setShowSuggestions(false);

    // Built-in CLI commands
    if (trimmed === 'clear') {
      onClear();
      return;
    }

    if (trimmed === 'bridge connect' || trimmed === 'bridge') {
      onOpenBridgeModal?.();
      return;
    }

    if (onExecuteCommand) {
      onExecuteCommand(trimmed);
      return;
    }

    // Default stdin feed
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
        setLiveInput(chosen);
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
        executeCommand(liveInput);
      }
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#060911]/95 select-none text-xs font-sans relative">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-1.5 border-b border-white/[0.08] bg-[#0c121e]/80 backdrop-blur-md">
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
            Terminal Output
            {isRunning && (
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
            Problems
            {(errorCount > 0 || warningCount > 0) && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-white/[0.08] font-mono text-white">
                {errorCount + warningCount}
              </span>
            )}
          </button>
        </div>

        {/* Actions & Metrics */}
        <div className="flex items-center gap-3 text-[#94a3b8]">
          {executionResult && (
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.06] text-[#e2e8f0]">
                <Clock size={11} className="text-cyan-400" />
                {executionResult.executionTimeMs}ms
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

          <button
            onClick={() => setShowStdinBox(!showStdinBox)}
            className="flex items-center gap-1 text-[11px] hover:text-white transition px-2 py-1 rounded-lg hover:bg-white/[0.05]"
          >
            <span>Interactive CLI</span>
            {showStdinBox ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
          </button>

          <button
            onClick={onClear}
            className="p-1 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
            title="Clear Output"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Terminal Output Body */}
      {activeTab === 'console' && (
        <div className="flex-1 overflow-y-auto p-3 font-mono text-xs text-[#e2e8f0] bg-[#060911] leading-relaxed select-text space-y-1">
          {isRunning && (
            <div className="flex items-center gap-2 text-cyan-400 py-1">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
              <span>Executing C++ program...</span>
            </div>
          )}

          {!executionResult && !isRunning && (
            <div className="text-[#64748b] italic py-2">
              Terminal ready. Press "Compile &amp; Run (Ctrl+Enter)" or type a command below.
            </div>
          )}

          {executionResult?.stdout && (
            <div className="whitespace-pre-wrap text-[#f1f5f9]">{executionResult.stdout}</div>
          )}

          {executionResult?.stderr && (
            <div className="whitespace-pre-wrap text-red-400 bg-red-950/20 border border-red-500/20 rounded-xl p-2.5 my-1">
              {executionResult.stderr}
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
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* WARP / FIG FLOATING AUTOCOMPLETE PREDICTION POPUP */}
      {showSuggestions && filteredSuggestions.length > 0 && showStdinBox && (
        <div className="absolute bottom-12 left-4 right-4 z-50 liquid-glass rounded-2xl border border-cyan-400/40 shadow-2xl p-1.5 backdrop-blur-2xl animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center justify-between px-3 py-1 border-b border-white/[0.08] text-[10px] font-mono text-[#94a3b8]">
            <span className="flex items-center gap-1.5 text-cyan-300">
              <Zap size={11} className="text-cyan-400" />
              Warp IntelliSense CLI
            </span>
            <span>Tab / Right Arrow to complete • Enter to run • Esc dismiss</span>
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1 p-1">
            {filteredSuggestions.map((item, idx) => {
              const isSelected = selectedIndex === idx;
              const IconComp = item.icon;
              const catColors: Record<string, string> = {
                Compiler: 'text-cyan-300 bg-cyan-500/15 border-cyan-500/30',
                Debugger: 'text-purple-300 bg-purple-500/15 border-purple-500/30',
                Workspace: 'text-blue-300 bg-blue-500/15 border-blue-500/30',
                Bridge: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
                'AI Agent': 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
              };

              return (
                <div
                  key={idx}
                  onClick={() => executeCommand(item.text)}
                  className={`flex items-center justify-between p-2 rounded-xl text-xs cursor-pointer transition ${
                    isSelected
                      ? 'bg-gradient-to-r from-cyan-500/20 to-purple-500/20 border border-cyan-400/50 shadow-md text-white'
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

                  <span
                    className={`text-[9px] uppercase font-mono px-2 py-0.5 rounded-full border flex-shrink-0 ml-2 ${
                      catColors[item.category] || 'text-[#94a3b8]'
                    }`}
                  >
                    {item.category}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* INTERACTIVE CLI INPUT BAR WITH GHOST TEXT (Warp / Fig Style) */}
      {showStdinBox && (
        <div className="p-2 border-t border-white/[0.08] bg-[#0c121e]/80 relative">
          <div className="relative flex items-center">
            <span className="absolute left-3 text-cyan-400 font-mono text-xs select-none">
              ❯
            </span>

            {/* Inline Ghost Text Prediction Overlay */}
            {topGhostPrediction && topGhostPrediction.length > liveInput.length && (
              <div
                className="absolute left-7 right-10 py-1.5 font-mono text-xs pointer-events-none text-white/35 whitespace-pre truncate"
                aria-hidden="true"
              >
                <span className="opacity-0">{liveInput}</span>
                <span>{topGhostPrediction.slice(liveInput.length)}</span>
              </div>
            )}

            {/* Real Interactive Input */}
            <input
              ref={inputRef}
              type="text"
              value={liveInput}
              onChange={(e) => setLiveInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onFocus={() => {
                if (filteredSuggestions.length > 0) setShowSuggestions(true);
              }}
              placeholder="Type C++ command, g++ flag, stdin input, or /slash command..."
              className="w-full pl-7 pr-10 py-1.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60 shadow-[inset_0_1px_1px_rgba(0,0,0,0.4)]"
            />

            <button
              onClick={() => executeCommand(liveInput)}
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
