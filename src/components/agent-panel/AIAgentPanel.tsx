import React, { useState } from 'react';
import {
  Sparkles,
  MessageSquare,
  Settings as SettingsIcon,
  Check,
  AlertTriangle,
  Send,
  Wand2,
  Eye,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { AIBugReport, AgentSettings, ChatMessage } from '../../types';

interface AIAgentPanelProps {
  bugReports: AIBugReport[];
  isAnalyzing: boolean;
  settings: AgentSettings;
  onOpenSettings: () => void;
  onApplyFix: (report: AIBugReport) => void;
  onSelectBugReport: (report: AIBugReport | null) => void;
  selectedBugReportId: string | null;
  onSendMessage: (content: string) => void;
  chatMessages: ChatMessage[];
  isChatLoading: boolean;
}

export const AIAgentPanel: React.FC<AIAgentPanelProps> = ({
  bugReports,
  isAnalyzing,
  settings,
  onOpenSettings,
  onApplyFix,
  onSelectBugReport,
  selectedBugReportId,
  onSendMessage,
  chatMessages,
  isChatLoading,
}) => {
  const [activeTab, setActiveTab] = useState<'spotter' | 'chat'>('spotter');
  const [inputMessage, setInputMessage] = useState('');

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMessage.trim() || isChatLoading) return;
    onSendMessage(inputMessage.trim());
    setInputMessage('');
  };

  const quickPrompts = [
    { label: '🌲 Explain AST', text: 'Walk through the Abstract Syntax Tree (AST) structure of this C++ code and explain how each declaration is resolved.' },
    { label: '⚠️ Find Memory Leaks', text: 'Audit this code for dynamic memory leaks, dangling pointers, and missing delete/delete[] statements.' },
    { label: '⚡ Optimize Big-O', text: 'Analyze the asymptotic time and space complexity of this program. How can we optimize it?' },
    { label: '🔬 Dry-Run Step-by-Step', text: 'Perform a step-by-step dry-run of this code trace, showing variable values and stack frames at each line.' },
  ];

  return (
    <div className="flex flex-col h-full bg-[#0d131f] border-l border-white/[0.07] select-none text-xs font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.07] bg-[#111726]/80 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-ide-purple/20 border border-ide-purple/30 flex items-center justify-center text-ide-purple">
            <Sparkles size={13} className="animate-pulse-purple" />
          </div>
          <span className="font-bold text-xs tracking-tight text-white">
            Code Doctor
          </span>
          {settings.watchMode && (
            <span className="flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/15 text-emerald-400 font-mono border border-emerald-500/25">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('spotter')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1 ${
              activeTab === 'spotter'
                ? 'bg-ide-accent/20 text-ide-accent border border-ide-accent/30'
                : 'text-[#8b949e] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Zap size={13} />
            Spotter
            {bugReports.length > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-red-500 text-white font-mono font-bold">
                {bugReports.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('chat')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1 ${
              activeTab === 'chat'
                ? 'bg-ide-purple/20 text-ide-purple border border-ide-purple/30'
                : 'text-[#8b949e] hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <MessageSquare size={13} />
            Copilot
          </button>

          <button
            onClick={onOpenSettings}
            className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-white/[0.06] transition"
            title="AI & Compiler Settings"
          >
            <SettingsIcon size={14} />
          </button>
        </div>
      </div>

      {/* TAB 1: SPOTTER */}
      {activeTab === 'spotter' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#090d16]">
          <div className="flex items-center justify-between text-[#8b949e] text-[11px] pb-1 border-b border-white/[0.06]">
            <span>
              {isAnalyzing ? (
                <span className="text-ide-accent flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-ide-accent animate-ping" />
                  Inspecting code AST &amp; memory...
                </span>
              ) : (
                `Active Anomaly Reports (${bugReports.length})`
              )}
            </span>
            <span className="text-[10px] font-mono text-ide-purple uppercase tracking-wider font-semibold">
              {settings.provider}
            </span>
          </div>

          {bugReports.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-center text-[#8b949e] space-y-2.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                <Check size={20} />
              </div>
              <div className="font-bold text-white text-xs">Code is Clean &amp; Memory-Safe</div>
              <p className="text-[11px] max-w-[220px] text-[#8b949e] leading-relaxed">
                The AI Doctor continuously watches. Any buffer overflow, un-freed pointer, or syntax flaw will be spotted here instantly.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {bugReports.map((report) => {
                const isSelected = selectedBugReportId === report.id;
                return (
                  <div
                    key={report.id}
                    onClick={() => onSelectBugReport(isSelected ? null : report)}
                    className={`rounded-xl border p-3.5 cursor-pointer transition shadow-sm ${
                      isSelected
                        ? 'border-ide-accent bg-[#111726] shadow-glow'
                        : 'border-white/[0.08] bg-[#111726]/80 hover:border-white/[0.15]'
                    }`}
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5">
                        {report.severity === 'critical' ? (
                          <ShieldAlert size={14} className="text-red-400 flex-shrink-0" />
                        ) : (
                          <AlertTriangle size={14} className="text-yellow-400 flex-shrink-0" />
                        )}
                        <span className="font-bold text-xs text-white leading-tight">{report.title}</span>
                      </div>
                      <span className="text-[10px] font-mono text-[#8b949e] bg-[#090d16] px-1.5 py-0.5 rounded border border-white/[0.06]">
                        Line {report.lineStart}
                      </span>
                    </div>

                    {/* Explanation */}
                    <p className="text-[#8b949e] text-[11px] leading-relaxed mb-2.5">
                      {report.explanation}
                    </p>

                    {/* Diff Preview */}
                    {report.replacementCode && (
                      <div className="my-2.5 p-2 rounded-lg bg-[#090d16] border border-white/[0.06] font-mono text-[11px] space-y-1">
                        {report.originalCode && (
                          <div className="text-red-400 line-through opacity-75 truncate">
                            - {report.originalCode.trim()}
                          </div>
                        )}
                        <div className="text-emerald-400 truncate font-semibold">
                          + {report.replacementCode.trim()}
                        </div>
                      </div>
                    )}

                    {/* Action: 1-Click Fix */}
                    {report.replacementCode && (
                      <div className="mt-3 flex items-center justify-between pt-2.5 border-t border-white/[0.06]">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onApplyFix(report);
                          }}
                          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-ide-accent hover:bg-ide-accent/90 text-white font-semibold text-xs transition shadow-sm"
                        >
                          <Wand2 size={13} />
                          1-Click Apply Fix
                        </button>
                        <span className="text-[10px] text-[#8b949e] flex items-center gap-1">
                          <Eye size={12} /> Click to highlight
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: COPILOT CHAT */}
      {activeTab === 'chat' && (
        <div className="flex flex-col flex-1 overflow-hidden bg-[#090d16]">
          {/* Quick Prompt Chips */}
          <div className="p-2 border-b border-white/[0.07] bg-[#0d131f]/90 flex gap-1.5 overflow-x-auto no-scrollbar">
            {quickPrompts.map((qp, i) => (
              <button
                key={i}
                onClick={() => onSendMessage(qp.text)}
                className="whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#111726] hover:bg-[#161e31] text-[11px] text-[#c9d1d9] border border-white/[0.08] transition"
              >
                {qp.label}
              </button>
            ))}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {chatMessages.length === 0 ? (
              <div className="text-center py-10 text-[#8b949e] text-xs space-y-2">
                <div className="w-10 h-10 rounded-xl bg-ide-purple/15 border border-ide-purple/25 flex items-center justify-center text-ide-purple mx-auto">
                  <MessageSquare size={18} />
                </div>
                <div className="font-bold text-white">C++ Copilot Ready</div>
                <p className="text-[11px] max-w-[220px] mx-auto leading-relaxed">
                  Ask questions about pointer memory, algorithms, syntax errors, or ask for code generation.
                </p>
              </div>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[88%] p-3 rounded-xl text-xs leading-relaxed select-text ${
                      msg.role === 'user'
                        ? 'bg-ide-accent text-white shadow-sm'
                        : 'bg-[#111726] border border-white/[0.08] text-[#c9d1d9]'
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  </div>
                  <span className="text-[9px] text-[#8b949e] mt-1 px-1">
                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))
            )}

            {isChatLoading && (
              <div className="flex items-center gap-2 p-2.5 rounded-lg bg-[#111726] border border-white/[0.08] text-[#8b949e] text-xs">
                <span className="w-1.5 h-1.5 rounded-full bg-ide-purple animate-ping" />
                Copilot is reasoning...
              </div>
            )}
          </div>

          {/* Chat Input */}
          <form
            onSubmit={handleSendChat}
            className="p-2.5 border-t border-white/[0.07] bg-[#0d131f] flex items-center gap-2"
          >
            <input
              type="text"
              placeholder="Ask about compiler errors, memory flow, or AST..."
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              className="flex-1 bg-[#090d16] border border-white/[0.1] px-3.5 py-2 rounded-xl text-xs text-white focus:outline-none focus:border-ide-accent"
            />
            <button
              type="submit"
              disabled={!inputMessage.trim() || isChatLoading}
              className="p-2 bg-ide-accent hover:bg-ide-accent/90 disabled:opacity-50 text-white rounded-xl transition"
            >
              <Send size={13} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
