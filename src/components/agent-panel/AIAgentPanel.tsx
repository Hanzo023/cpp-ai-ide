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
import { AIBugReport, AgentSettings, ChatMessage, LLMProvider } from '../../types';

interface AIAgentPanelProps {
  bugReports: AIBugReport[];
  isAnalyzing: boolean;
  settings: AgentSettings;
  onUpdateSettings: (newSettings: Partial<AgentSettings>) => void;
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
  onUpdateSettings,
  onApplyFix,
  onSelectBugReport,
  selectedBugReportId,
  onSendMessage,
  chatMessages,
  isChatLoading,
}) => {
  const [activeTab, setActiveTab] = useState<'spotter' | 'chat' | 'settings'>('spotter');
  const [inputMessage, setInputMessage] = useState('');

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputMessage.trim() || isChatLoading) return;
    onSendMessage(inputMessage.trim());
    setInputMessage('');
  };

  const quickPrompts = [
    { label: '🔍 Explain Code', text: 'Please explain the structure, memory flow, and purpose of this C++ program.' },
    { label: '⚠️ Find Memory Leaks', text: 'Audit this code for memory leaks, uninitialized pointers, or use-after-free bugs.' },
    { label: '⚡ Optimize Speed', text: 'Can this C++ algorithm be optimized for better time/space complexity?' },
    { label: '🧪 Generate Unit Tests', text: 'Generate unit tests for the functions in this code.' },
  ];

  return (
    <div className="flex flex-col h-full bg-ide-surface border-l border-ide-border select-none text-xs">
      {/* Header with Status and Tabs */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-ide-border bg-ide-header/80">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-xs tracking-wider uppercase text-ide-text flex items-center gap-1.5">
            <Sparkles size={14} className="text-ide-accent animate-pulse-subtle" />
            AI Code Doctor
          </span>
          {settings.watchMode && (
            <span className="flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] bg-emerald-500/15 text-emerald-400 font-sans border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live Watcher
            </span>
          )}
        </div>

        {/* Tab buttons */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('spotter')}
            className={`p-1.5 rounded transition ${
              activeTab === 'spotter'
                ? 'bg-ide-accent/20 text-ide-accent'
                : 'text-ide-muted hover:text-ide-text'
            }`}
            title="Live Spotter"
          >
            <Zap size={14} />
          </button>
          <button
            onClick={() => setActiveTab('chat')}
            className={`p-1.5 rounded transition ${
              activeTab === 'chat'
                ? 'bg-ide-accent/20 text-ide-accent'
                : 'text-ide-muted hover:text-ide-text'
            }`}
            title="Copilot Chat"
          >
            <MessageSquare size={14} />
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`p-1.5 rounded transition ${
              activeTab === 'settings'
                ? 'bg-ide-accent/20 text-ide-accent'
                : 'text-ide-muted hover:text-ide-text'
            }`}
            title="Agent Settings"
          >
            <SettingsIcon size={14} />
          </button>
        </div>
      </div>

      {/* TAB 1: LIVE CODE SPOTTER */}
      {activeTab === 'spotter' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-ide-bg">
          <div className="flex items-center justify-between text-ide-muted text-[11px] pb-1 border-b border-ide-border/40">
            <span>
              {isAnalyzing ? (
                <span className="text-ide-accent flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-ide-accent animate-ping" />
                  Analyzing code in real-time...
                </span>
              ) : (
                `Active Alerts (${bugReports.length})`
              )}
            </span>
            <span className="text-[10px]">Instant Detection</span>
          </div>

          {bugReports.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 text-center text-ide-muted space-y-2">
              <div className="w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                <Check size={20} />
              </div>
              <div className="font-semibold text-ide-text text-xs">No issues spotted!</div>
              <p className="text-[11px] max-w-[200px] text-ide-muted">
                The agent is watching. If you introduce an error or memory leak, it will alert you here instantly.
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
                    className={`rounded-lg border p-3 cursor-pointer transition ${
                      isSelected
                        ? 'border-ide-accent bg-ide-surface shadow-md'
                        : 'border-ide-border bg-ide-surface/70 hover:border-ide-border/80'
                    }`}
                  >
                    {/* Severity Header */}
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-1.5">
                        {report.severity === 'critical' ? (
                          <ShieldAlert size={14} className="text-red-400" />
                        ) : (
                          <AlertTriangle size={14} className="text-yellow-400" />
                        )}
                        <span className="font-bold text-xs text-ide-text">{report.title}</span>
                      </div>
                      <span className="text-[10px] font-mono text-ide-muted">
                        Line {report.lineStart}
                      </span>
                    </div>

                    {/* Explanation */}
                    <p className="text-ide-muted text-[11px] leading-relaxed mb-2">
                      {report.explanation}
                    </p>

                    {/* Diff Preview if available */}
                    {report.replacementCode && (
                      <div className="my-2 p-2 rounded bg-ide-bg border border-ide-border/60 font-mono text-[11px] space-y-1">
                        {report.originalCode && (
                          <div className="text-red-400 line-through opacity-75 truncate">
                            - {report.originalCode.trim()}
                          </div>
                        )}
                        <div className="text-emerald-400 truncate">
                          + {report.replacementCode.trim()}
                        </div>
                      </div>
                    )}

                    {/* Action Button: 1-Click Fix */}
                    {report.replacementCode && (
                      <div className="mt-2.5 flex items-center justify-between pt-2 border-t border-ide-border/40">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onApplyFix(report);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-ide-accent hover:bg-ide-accent/90 text-white font-medium text-xs transition shadow-sm"
                        >
                          <Wand2 size={13} />
                          1-Click Apply Fix
                        </button>
                        <span className="text-[10px] text-ide-muted flex items-center gap-1">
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
        <div className="flex flex-col flex-1 overflow-hidden bg-ide-bg">
          {/* Quick Prompt Chips */}
          <div className="p-2 border-b border-ide-border bg-ide-surface/50 flex gap-1.5 overflow-x-auto no-scrollbar">
            {quickPrompts.map((qp, i) => (
              <button
                key={i}
                onClick={() => onSendMessage(qp.text)}
                className="whitespace-nowrap px-2.5 py-1 rounded bg-ide-hover hover:bg-ide-surface text-[11px] text-ide-text border border-ide-border transition"
              >
                {qp.label}
              </button>
            ))}
          </div>

          {/* Messages Container */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {chatMessages.length === 0 ? (
              <div className="text-center py-8 text-ide-muted text-xs space-y-1.5">
                <MessageSquare size={24} className="mx-auto text-ide-muted/50" />
                <div className="font-semibold text-ide-text">C++ Pair Programmer Ready</div>
                <p className="text-[11px] max-w-[220px] mx-auto">
                  Ask questions about compiler errors, algorithms, pointer memory, or C++ idioms.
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
                    className={`max-w-[88%] p-2.5 rounded-lg text-xs leading-relaxed select-text ${
                      msg.role === 'user'
                        ? 'bg-ide-accent text-white'
                        : 'bg-ide-surface border border-ide-border text-ide-text'
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  </div>
                  <span className="text-[9px] text-ide-muted mt-1 px-1">
                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))
            )}

            {isChatLoading && (
              <div className="flex items-center gap-2 p-2 rounded bg-ide-surface border border-ide-border text-ide-muted text-xs">
                <span className="w-1.5 h-1.5 rounded-full bg-ide-accent animate-ping" />
                Thinking...
              </div>
            )}
          </div>

          {/* Chat Input Bar */}
          <form
            onSubmit={handleSendChat}
            className="p-2 border-t border-ide-border bg-ide-surface flex items-center gap-2"
          >
            <input
              type="text"
              placeholder="Ask AI Copilot about your code..."
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              className="flex-1 bg-ide-bg border border-ide-border px-3 py-1.5 rounded text-xs text-ide-text focus:outline-none focus:border-ide-accent font-sans"
            />
            <button
              type="submit"
              disabled={!inputMessage.trim() || isChatLoading}
              className="p-1.5 bg-ide-accent hover:bg-ide-accent/90 disabled:opacity-50 text-white rounded transition"
            >
              <Send size={14} />
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: AGENT SETTINGS */}
      {activeTab === 'settings' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-ide-bg">
          <div className="font-semibold text-xs text-ide-text border-b border-ide-border pb-1">
            AI Provider & Watcher Configuration
          </div>

          {/* Provider Selection */}
          <div className="space-y-1.5">
            <label className="text-[11px] text-ide-muted font-semibold">AI Model Provider</label>
            <select
              value={settings.provider}
              onChange={(e) => onUpdateSettings({ provider: e.target.value as LLMProvider })}
              className="w-full bg-ide-surface border border-ide-border text-ide-text rounded px-2.5 py-1.5 text-xs focus:outline-none focus:border-ide-accent"
            >
              <option value="anthropic">Anthropic Claude (Claude 3.5 Sonnet)</option>
              <option value="gemini">Google Gemini (Gemini 1.5 Flash)</option>
              <option value="openai">OpenAI (GPT-4o-mini)</option>
              <option value="ollama">Local Ollama (Offline / Localhost)</option>
            </select>
          </div>

          {/* API Key */}
          <div className="space-y-1.5">
            <label className="text-[11px] text-ide-muted font-semibold">
              API Key (Optional override)
            </label>
            <input
              type="password"
              placeholder="Leave blank to use environment key"
              value={settings.apiKey || ''}
              onChange={(e) => onUpdateSettings({ apiKey: e.target.value })}
              className="w-full bg-ide-surface border border-ide-border text-ide-text rounded px-2.5 py-1.5 text-xs focus:outline-none focus:border-ide-accent font-mono"
            />
            <p className="text-[10px] text-ide-muted">
              Environment keys (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`) are detected automatically.
            </p>
          </div>

          {/* Watch Mode Toggle */}
          <div className="pt-2 border-t border-ide-border/60 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-xs text-ide-text">Real-time Watch Mode</div>
                <div className="text-[10px] text-ide-muted">
                  Continuously inspects code as you type
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.watchMode}
                onChange={(e) => onUpdateSettings({ watchMode: e.target.checked })}
                className="w-4 h-4 rounded text-ide-accent cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between text-xs pt-1">
              <span className="text-ide-muted text-[11px]">Debounce Delay</span>
              <span className="font-mono text-ide-text">{settings.debounceMs}ms</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
