import React, { useState } from 'react';
import {
  Terminal,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Trash2,
  Send,
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { CompilerDiagnostic, ExecutionResult } from '../../types';

interface TerminalConsoleProps {
  executionResult: ExecutionResult | null;
  diagnostics: CompilerDiagnostic[];
  isRunning: boolean;
  stdinInput: string;
  onStdinChange: (val: string) => void;
  onClear: () => void;
  onNavigateToLine?: (line: number, column?: number) => void;
}

export const TerminalConsole: React.FC<TerminalConsoleProps> = ({
  executionResult,
  diagnostics,
  isRunning,
  stdinInput,
  onStdinChange,
  onClear,
  onNavigateToLine,
}) => {
  const [activeTab, setActiveTab] = useState<'console' | 'problems'>('console');
  const [liveInput, setLiveInput] = useState('');
  const [showStdinBox, setShowStdinBox] = useState(true);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  const handleSendInput = (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveInput) return;
    const updated = stdinInput ? `${stdinInput}\n${liveInput}` : liveInput;
    onStdinChange(updated);
    setLiveInput('');
  };

  return (
    <div className="flex flex-col h-full bg-[#0d131f] select-none text-xs font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-3 border-b border-white/[0.07] bg-[#111726]/90 backdrop-blur-md">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('console')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'console'
                ? 'border-ide-accent text-ide-accent bg-[#0d131f]'
                : 'border-transparent text-[#8b949e] hover:text-white'
            }`}
          >
            <Terminal size={13} />
            Terminal Output
            {isRunning && (
              <span className="w-2 h-2 rounded-full bg-ide-accent animate-ping ml-1" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('problems')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'problems'
                ? 'border-ide-accent text-ide-accent bg-[#0d131f]'
                : 'border-transparent text-[#8b949e] hover:text-white'
            }`}
          >
            <AlertTriangle size={13} className={errorCount > 0 ? 'text-red-400' : 'text-[#8b949e]'} />
            Problems
            {(errorCount > 0 || warningCount > 0) && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-white/[0.08] font-mono text-white">
                {errorCount + warningCount}
              </span>
            )}
          </button>
        </div>

        {/* Actions & Status */}
        <div className="flex items-center gap-3 text-[#8b949e]">
          {executionResult && (
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.06] text-[#c9d1d9]">
                <Clock size={11} className="text-ide-accent" />
                {executionResult.executionTimeMs}ms
              </span>
              <span
                className={`flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold border ${
                  executionResult.exitCode === 0
                    ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                    : 'bg-red-500/10 border-red-500/20 text-red-400'
                }`}
              >
                {executionResult.exitCode === 0 ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                Exit {executionResult.exitCode}
              </span>
            </div>
          )}

          {activeTab === 'console' && (
            <button
              onClick={() => setShowStdinBox(!showStdinBox)}
              className="p-1 hover:bg-white/[0.06] rounded text-[#8b949e] hover:text-white transition flex items-center gap-1 text-[11px]"
              title="Toggle std::cin Input Box"
            >
              <span>stdin</span>
              {showStdinBox ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
            </button>
          )}

          <button
            onClick={onClear}
            className="p-1.5 hover:bg-white/[0.06] rounded-lg text-[#8b949e] hover:text-white transition"
            title="Clear Console"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* TAB 1: CONSOLE */}
      {activeTab === 'console' && (
        <div className="flex flex-col flex-1 overflow-hidden font-mono bg-[#090d16] text-[#c9d1d9]">
          <div className="flex-1 p-3 overflow-y-auto whitespace-pre-wrap select-text leading-relaxed">
            {isRunning ? (
              <div className="flex items-center gap-2 text-ide-accent">
                <span className="w-2 h-2 rounded-full bg-ide-accent animate-pulse" />
                <span>Compiling and executing program...</span>
              </div>
            ) : executionResult ? (
              <>
                {executionResult.stdout && (
                  <div className="text-white">{executionResult.stdout}</div>
                )}
                {executionResult.stderr && (
                  <div className="text-red-400 mt-1 font-semibold">{executionResult.stderr}</div>
                )}
                {!executionResult.stdout && !executionResult.stderr && (
                  <div className="text-[#8b949e] italic">[Program executed with clean return and no console output]</div>
                )}
              </>
            ) : (
              <div className="text-[#8b949e] italic">
                Press "Run &amp; Inspect" (Ctrl+Enter) or "Step Debug" to compile and execute your C++ program.
              </div>
            )}
          </div>

          {/* Interactive Collapsible Stdin Bar */}
          {showStdinBox && (
            <form
              onSubmit={handleSendInput}
              className="flex items-center gap-2 px-3 py-2 border-t border-white/[0.07] bg-[#0d131f]/90"
            >
              <span className="text-[#8b949e] text-xs flex items-center gap-1 font-sans">
                <ArrowRight size={13} className="text-ide-accent" />
                std::cin:
              </span>
              <input
                type="text"
                placeholder="Feed inputs for cin >> (e.g. 42 10) and press Enter..."
                value={liveInput}
                onChange={(e) => setLiveInput(e.target.value)}
                className="flex-1 bg-[#090d16] border border-white/[0.1] px-3 py-1 rounded-lg text-xs text-white focus:outline-none focus:border-ide-accent font-mono"
              />
              <button
                type="submit"
                className="px-3 py-1 bg-white/[0.08] hover:bg-ide-accent hover:text-white rounded-lg text-white transition flex items-center gap-1 font-sans text-[11px] font-semibold"
              >
                <Send size={11} />
                <span>Pass Input</span>
              </button>
            </form>
          )}
        </div>
      )}

      {/* TAB 2: PROBLEMS */}
      {activeTab === 'problems' && (
        <div className="flex-1 overflow-y-auto p-3 bg-[#090d16]">
          {diagnostics.length === 0 ? (
            <div className="flex items-center justify-center h-full text-[#8b949e] italic">
              No errors or warnings found. Code is clean!
            </div>
          ) : (
            <div className="space-y-1.5">
              {diagnostics.map((d, idx) => (
                <div
                  key={idx}
                  onClick={() => onNavigateToLine && onNavigateToLine(d.line, d.column)}
                  className={`flex items-start gap-3 p-2.5 rounded-xl cursor-pointer transition ${
                    d.severity === 'error'
                      ? 'bg-red-500/10 hover:bg-red-500/15 text-red-300 border border-red-500/20'
                      : d.severity === 'warning'
                      ? 'bg-yellow-500/10 hover:bg-yellow-500/15 text-yellow-300 border border-yellow-500/20'
                      : 'bg-blue-500/10 hover:bg-blue-500/15 text-blue-300 border border-blue-500/20'
                  }`}
                >
                  <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                  <div className="flex-1">
                    <div className="font-semibold text-xs flex items-center justify-between">
                      <span>{d.message}</span>
                      <span className="text-[10px] font-mono opacity-80 bg-black/30 px-1.5 py-0.5 rounded border border-white/[0.06]">
                        Line {d.line}:{d.column}
                      </span>
                    </div>
                    {d.ruleId && (
                      <span className="text-[10px] opacity-60 font-mono mt-1 block">
                        [{d.ruleId}]
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
