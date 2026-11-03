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
    <div className="flex flex-col h-full bg-ide-surface border-t border-ide-border select-none text-xs">
      {/* Tab Navigation */}
      <div className="flex items-center justify-between px-3 border-b border-ide-border bg-ide-header/80">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('console')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'console'
                ? 'border-ide-accent text-ide-accent bg-ide-surface'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <Terminal size={14} />
            Terminal Output
            {isRunning && (
              <span className="w-2 h-2 rounded-full bg-ide-accent animate-ping ml-1" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('problems')}
            className={`flex items-center gap-1.5 px-3 py-2 border-b-2 font-medium transition ${
              activeTab === 'problems'
                ? 'border-ide-accent text-ide-accent bg-ide-surface'
                : 'border-transparent text-ide-muted hover:text-ide-text'
            }`}
          >
            <AlertTriangle size={14} className={errorCount > 0 ? 'text-ide-danger' : 'text-ide-muted'} />
            Problems
            {(errorCount > 0 || warningCount > 0) && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-ide-hover font-mono">
                {errorCount + warningCount}
              </span>
            )}
          </button>
        </div>

        {/* Console Actions & Status */}
        <div className="flex items-center gap-3 text-ide-muted">
          {executionResult && (
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="flex items-center gap-1">
                <Clock size={12} />
                {executionResult.executionTimeMs}ms
              </span>
              <span
                className={`flex items-center gap-1 font-semibold ${
                  executionResult.exitCode === 0 ? 'text-ide-success' : 'text-ide-danger'
                }`}
              >
                {executionResult.exitCode === 0 ? (
                  <CheckCircle2 size={12} />
                ) : (
                  <XCircle size={12} />
                )}
                Exit {executionResult.exitCode}
              </span>
            </div>
          )}

          <button
            onClick={onClear}
            className="p-1 hover:bg-ide-hover rounded text-ide-muted hover:text-ide-text transition"
            title="Clear Console"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Tab 1: Terminal Console Body */}
      {activeTab === 'console' && (
        <div className="flex flex-col flex-1 overflow-hidden font-mono bg-ide-bg text-ide-text">
          <div className="flex-1 p-3 overflow-y-auto whitespace-pre-wrap select-text leading-relaxed">
            {isRunning ? (
              <div className="flex items-center gap-2 text-ide-accent">
                <span className="w-2 h-2 rounded-full bg-ide-accent animate-pulse" />
                <span>Compiling and executing program...</span>
              </div>
            ) : executionResult ? (
              <>
                {executionResult.stdout && (
                  <div className="text-ide-text">{executionResult.stdout}</div>
                )}
                {executionResult.stderr && (
                  <div className="text-ide-danger mt-1 font-semibold">{executionResult.stderr}</div>
                )}
                {!executionResult.stdout && !executionResult.stderr && (
                  <div className="text-ide-muted italic">[Program executed with no console output]</div>
                )}
              </>
            ) : (
              <div className="text-ide-muted italic">
                Press "Run" (Ctrl+Enter) or "Step Debug" to compile and execute your C++ program.
              </div>
            )}
          </div>

          {/* Interactive Stdin Bar */}
          <form
            onSubmit={handleSendInput}
            className="flex items-center gap-2 px-3 py-1.5 border-t border-ide-border bg-ide-surface/80"
          >
            <span className="text-ide-muted text-xs flex items-center gap-1 font-sans">
              <ArrowRight size={13} className="text-ide-accent" />
              stdin:
            </span>
            <input
              type="text"
              placeholder="Type input for std::cin >> and press Enter..."
              value={liveInput}
              onChange={(e) => setLiveInput(e.target.value)}
              className="flex-1 bg-ide-bg border border-ide-border px-2.5 py-1 rounded text-xs text-ide-text focus:outline-none focus:border-ide-accent font-mono"
            />
            <button
              type="submit"
              className="px-2.5 py-1 bg-ide-hover hover:bg-ide-accent hover:text-white rounded text-ide-text transition flex items-center gap-1"
            >
              <Send size={12} />
              <span className="text-[11px] font-sans">Send</span>
            </button>
          </form>
        </div>
      )}

      {/* Tab 2: Problems List */}
      {activeTab === 'problems' && (
        <div className="flex-1 overflow-y-auto p-2 bg-ide-bg">
          {diagnostics.length === 0 ? (
            <div className="flex items-center justify-center h-full text-ide-muted italic">
              No errors or warnings found. Code is clean!
            </div>
          ) : (
            <div className="space-y-1">
              {diagnostics.map((d, idx) => (
                <div
                  key={idx}
                  onClick={() => onNavigateToLine && onNavigateToLine(d.line, d.column)}
                  className={`flex items-start gap-2.5 p-2 rounded cursor-pointer transition ${
                    d.severity === 'error'
                      ? 'bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20'
                      : d.severity === 'warning'
                      ? 'bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-400 border border-yellow-500/20'
                      : 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20'
                  }`}
                >
                  <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                  <div className="flex-1">
                    <div className="font-semibold text-xs flex items-center justify-between">
                      <span>{d.message}</span>
                      <span className="text-[10px] font-mono opacity-80">
                        Line {d.line}, Col {d.column}
                      </span>
                    </div>
                    {d.ruleId && (
                      <span className="text-[10px] opacity-60 font-mono mt-0.5 block">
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
