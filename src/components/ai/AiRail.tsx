import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  History,
  KeyRound,
  Lock,
  Paperclip,
  Send,
  ShieldCheck,
  MessageSquareCode,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { GEMINI_MODELS } from '@shared/geminiModels';
import type {
  AIAttachment,
  CapabilitiesResponse,
  EditorSelectionRange,
  LLMProvider,
  ProposedPatch,
  ThinkingLevel,
  WorkspaceFile,
} from '@shared/types';
import { isClearSlashCommand, matchSlashCommands } from '@/hooks/useAiAssistant';
import * as cryptoVault from '@/storage/cryptoVault';
import type { UseAiAssistantResult } from '@/types/workbench';
import { DiffProposalCard } from './DiffProposalCard';
import { ThreadDrawer } from './ThreadDrawer';

interface AiRailProps {
  ai: UseAiAssistantResult;
  activeFile: WorkspaceFile | null;
  activeFileHash: string | null;
  selection?: EditorSelectionRange;
  diagnosticCount: number;
  terminalOutput: string;
  capabilities?: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  onOpenAiSettings?: () => void;
  onJumpToLine: (line: number) => void;
  onInsertSnippet: (code: string) => void;
  onPreviewPatch: (messageId: string, patch: ProposedPatch) => void;
  onCollapseRail: () => void;
  isMobile?: boolean;
}

const PROVIDER_MODELS: Record<LLMProvider, Array<{ value: string; label: string }>> = {
  gemini: GEMINI_MODELS.map(({ value, label }) => ({ value, label })),
  anthropic: [
    { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { value: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
  ],
  openai: [
    { value: 'gpt-4o', label: 'GPT-4o' },
    { value: 'o3-mini', label: 'o3-mini' },
  ],
  ollama: [
    { value: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder 7B' },
    { value: 'llama3.2', label: 'Llama 3.2' },
  ],
};

function renderFormattedLine(
  text: string,
  onJumpToLine: (line: number) => void
): React.ReactNode[] {
  // Highlight inline `code`, **bold**, and clickable [Line X] / L12 anchors
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[Line\s+\d+\]|\bL\d+\b)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const lineMatch = part.match(/^(?:\[Line\s+(\d+)\]|L(\d+))$/);
    if (lineMatch) {
      const lineNum = Number(lineMatch[1] || lineMatch[2]);
      return (
        <button
          key={idx}
          type="button"
          onClick={() => onJumpToLine(lineNum)}
          className="mx-0.5 inline-flex items-center rounded bg-[var(--bg-active-row)] px-1 py-0.5 font-mono text-[11px] text-[var(--accent)] hover:underline"
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const MarkdownMessageBody: React.FC<{
  content: string;
  onJumpToLine: (line: number) => void;
  onInsertSnippet: (code: string) => void;
}> = ({ content, onJumpToLine, onInsertSnippet }) => {
  const [copiedBlockIdx, setCopiedBlockIdx] = useState<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);
  // Strip out raw SEARCH/REPLACE marker blocks so DiffProposalCard owns rendering them cleanly
  const cleaned = content
    .replace(/```[\s\S]*?<<<<<<< SEARCH[\s\S]*?>>>>>>> REPLACE[\s\S]*?```/g, '')
    .replace(/<<<<<<< SEARCH[\s\S]*?>>>>>>> REPLACE/g, '')
    .trim();

  if (!cleaned) return null;

  const segments = cleaned.split(/(```[a-zA-Z0-9_+-]*\n[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[13px] leading-5 text-[var(--text-primary)]">
      {segments.map((seg, segIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const firstNewline = seg.indexOf('\n');
          const lang = firstNewline > 3 ? seg.slice(3, firstNewline).trim() : 'text';
          const codeBody =
            firstNewline > -1 ? seg.slice(firstNewline + 1, -3) : seg.slice(3, -3);
          return (
            <div
              key={segIdx}
              className="overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10px] text-[var(--text-muted)]">
                <span>{lang}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(codeBody);
                      setCopiedBlockIdx(segIdx);
                      if (copiedTimerRef.current !== null) {
                        window.clearTimeout(copiedTimerRef.current);
                      }
                      copiedTimerRef.current = window.setTimeout(() => {
                        copiedTimerRef.current = null;
                        setCopiedBlockIdx(null);
                      }, 1200);
                    }}
                    className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    {copiedBlockIdx === segIdx ? (
                      <Check className="h-3 w-3 text-[var(--status-success)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onInsertSnippet(codeBody)}
                    className="hover:text-[var(--accent)]"
                  >
                    Insert
                  </button>
                </div>
              </div>
              <pre className="overflow-x-auto p-2 font-mono text-[11px] leading-5 text-[var(--text-primary)]">
                {codeBody}
              </pre>
            </div>
          );
        }

        const lines = seg.split('\n');
        return (
          <div key={segIdx} className="space-y-1">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return null;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lIdx} className="pt-1 text-xs font-semibold text-[var(--text-primary)]">
                    {renderFormattedLine(trimmed.slice(4), onJumpToLine)}
                  </h4>
                );
              }
              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lIdx} className="flex gap-1.5 pl-1">
                    <span className="text-[var(--text-muted)]">•</span>
                    <span className="min-w-0 flex-1 break-words">
                      {renderFormattedLine(trimmed.slice(2), onJumpToLine)}
                    </span>
                  </div>
                );
              }
              return (
                <p key={lIdx} className="break-words">
                  {renderFormattedLine(line, onJumpToLine)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

export const AiRail: React.FC<AiRailProps> = ({
  ai,
  activeFile,
  activeFileHash,
  selection,
  diagnosticCount,
  terminalOutput,
  capabilities = null,
  onRefreshCapabilities,
  onOpenAiSettings,
  onJumpToLine,
  onInsertSnippet,
  onPreviewPatch,
  onCollapseRail,
  isMobile = false,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [includeFile, setIncludeFile] = useState(true);
  const [includeSelection, setIncludeSelection] = useState(false);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [includeTerminal, setIncludeTerminal] = useState(false);
  const [attachments, setAttachments] = useState<AIAttachment[]>([]);
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [watchdogExpanded, setWatchdogExpanded] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [hasVaultKey, setHasVaultKey] = useState(false);
  const [clearNotice, setClearNotice] = useState<string | null>(null);
  const clearNoticeTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const refreshVaultKeyStatus = useCallback(() => {
    if (ai.settings.provider === 'ollama') {
      setHasVaultKey(false);
      return;
    }
    void cryptoVault
      .listProviderKeys(ai.settings.provider)
      .then((entries) => {
        if (mountedRef.current) {
          setHasVaultKey(entries.length > 0);
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setHasVaultKey(false);
        }
      });
  }, [ai.settings.provider]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (clearNoticeTimerRef.current !== null) {
        window.clearTimeout(clearNoticeTimerRef.current);
        clearNoticeTimerRef.current = null;
      }
    };
  }, []);

  const showClearNotice = useCallback((message = 'Chat cleared') => {
    setClearNotice(message);
    if (clearNoticeTimerRef.current !== null) {
      window.clearTimeout(clearNoticeTimerRef.current);
    }
    clearNoticeTimerRef.current = window.setTimeout(() => {
      clearNoticeTimerRef.current = null;
      if (mountedRef.current) {
        setClearNotice(null);
      }
    }, 2500);
  }, []);

  const messages = ai.activeThread?.messages ?? [];

  useEffect(() => {
    refreshVaultKeyStatus();
    const onWindowFocus = () => refreshVaultKeyStatus();
    window.addEventListener('focus', onWindowFocus);
    return () => {
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [refreshVaultKeyStatus, ai.settings.keySource, messages.length, ai.isStreaming]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, ai.isStreaming]);

  useEffect(() => {
    if (selection) {
      setIncludeSelection(true);
    }
  }, [selection]);

  const handleAttachFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList) return;
    const loaded: AIAttachment[] = [];
    for (const file of Array.from(fileList)) {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const dataBase64 = btoa(binary);
      const isText =
        file.type.startsWith('text/') ||
        /\.(cpp|cc|h|hpp|c|py|js|ts|sql|html|md|json|txt|pseudo)$/i.test(file.name);
      loaded.push({
        name: file.name,
        mimeType: file.type || 'text/plain',
        dataBase64,
        textPreview: isText ? await file.text() : undefined,
      });
    }
    e.target.value = '';
    setAttachments((prev) => [...prev, ...loaded]);
  };

  const handleClearChat = useCallback(async () => {
    setPrompt('');
    setAttachments([]);
    setExpandedThoughts({});
    if (ai.isStreaming) {
      ai.stopStream();
    }
    await ai.sendMessage('/clear');
    if (mountedRef.current) {
      showClearNotice('Chat cleared');
    }
  }, [ai, showClearNotice]);

  const handleSend = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    // Allow /clear even while an AI response is streaming
    if (isClearSlashCommand(trimmed)) {
      await handleClearChat();
      return;
    }
    if (ai.isStreaming) return;
    const currentAttachments = attachments;
    setPrompt('');
    setAttachments([]);
    await ai.sendMessage(trimmed, {
      includeFile,
      selection: includeSelection ? selection : undefined,
      includeDiagnostics,
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      terminalOutput: includeTerminal ? terminalOutput : undefined,
    });
  };

  const slashSuggestions = matchSlashCommands(prompt);

  const baseModelChoices = PROVIDER_MODELS[ai.settings.provider] ?? PROVIDER_MODELS.gemini;
  const modelChoices = baseModelChoices.some((m) => m.value === ai.settings.model)
    ? baseModelChoices
    : [{ value: ai.settings.model, label: ai.settings.model }, ...baseModelChoices];
  const serverKeyConfigured = Boolean(
    capabilities?.aiServerKeysConfigured?.[ai.settings.provider]
  );
  const usingEnvKey = ai.settings.keySource !== 'vault' && serverKeyConfigured;
  const adminKeyLocked =
    Boolean(ai.adminKeyLock?.required && !ai.adminKeyLock.unlocked) &&
    ai.settings.keySource !== 'vault';
  const adminKeyUnlocked =
    Boolean(ai.adminKeyLock?.required && ai.adminKeyLock.unlocked) &&
    ai.settings.keySource !== 'vault';
  const hasUnlockedServerKey = usingEnvKey && !adminKeyLocked;
  const hasUsableVaultKey = !adminKeyLocked && hasVaultKey;
  const needsApiKey =
    ai.settings.provider !== 'ollama' && !hasUnlockedServerKey && !hasUsableVaultKey;

  const openKeyVaultSettings = () => {
    ai.updateSettings({ keySource: 'vault' });
    onOpenAiSettings?.();
  };

  const renderApiKeyGuideCard = () => (
    <div
      data-testid="api-key-guide-card"
      className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-[11px] leading-4 text-[var(--text-secondary)]"
    >
      <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
        <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
        <span>How to get a free Gemini API key (30s)</span>
      </div>
      <ol className="list-decimal space-y-1 pl-4">
        <li>
          Open{' '}
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-mono font-medium text-[var(--accent)] underline underline-offset-2 hover:opacity-90"
          >
            <span>aistudio.google.com/apikey</span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
          </a>
          , sign in with Google, and click{' '}
          <strong className="font-semibold text-[var(--text-primary)]">Create API key</strong>{' '}
          (free for Flash 3.5 / 3.8 / Helium — no credit card required).
        </li>
        <li>
          Click{' '}
          <button
            type="button"
            data-testid="api-key-guide-open-vault-btn"
            onClick={openKeyVaultSettings}
            className="inline-flex min-h-[44px] min-w-[44px] items-center rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-0.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-0 md:min-w-0 md:px-1.5"
          >
            Open Key Vault
          </button>{' '}
          → paste it into{' '}
          <strong className="font-semibold text-[var(--text-primary)]">Browser Key Vault</strong>{' '}
          → click <strong className="font-semibold text-[var(--text-primary)]">Encrypt</strong>.
        </li>
      </ol>
      <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] leading-4 text-[var(--text-secondary)]">
        <strong className="font-semibold text-[var(--text-primary)]">Security note:</strong>{' '}
        Treat your API key like a password — anyone with it can spend your quota. Your key is
        encrypted locally on this device with rotating{' '}
        <strong className="font-semibold text-[var(--text-primary)]">AES-256-GCM</strong> and is
        never synced to the cloud.
      </div>
    </div>
  );

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPassword || unlockBusy) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await ai.unlockAdminKey(adminPassword);
      if (mountedRef.current) {
        setAdminPassword('');
        setUnlockError(null);
      }
    } catch (err) {
      if (mountedRef.current) {
        setUnlockError(err instanceof Error ? err.message : 'Unable to unlock admin key.');
      }
    } finally {
      if (mountedRef.current) {
        setUnlockBusy(false);
      }
    }
  };

  const formatCountdown = (seconds: number): string => {
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.ceil(seconds / 60);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
  };

  return (
    <aside
      aria-label="AI Engineering Assistant"
      data-testid="ai-rail"
      onPointerEnter={refreshVaultKeyStatus}
      className="relative flex h-full min-h-0 w-full flex-col rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      {/* Non-Blocking Watchdog Status Strip (28px) */}
      <div
        data-testid="watchdog-strip"
        className={`flex min-h-[28px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 text-[11px] ${
          ai.watchdogStatus === 'alert' && ai.watchdogAlert
            ? 'bg-[var(--bg-elevated)] text-[var(--status-warning)]'
            : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {ai.watchdogStatus === 'alert' && ai.watchdogAlert ? (
            <>
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span className="truncate font-medium">
                L{ai.watchdogAlert.line}: {ai.watchdogAlert.title}
              </span>
            </>
          ) : (
            <>
              <ShieldCheck className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
              <span className="truncate">
                {ai.watchdogStatus === 'checking' ? 'Watchdog: Checking...' : 'Watchdog: Clean'}
              </span>
            </>
          )}
        </div>

        {ai.watchdogStatus === 'alert' && ai.watchdogAlert ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onJumpToLine(ai.watchdogAlert!.line);
                setWatchdogExpanded((prev) => !prev);
              }}
              className="min-h-[44px] md:min-h-0 rounded px-2 md:px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              View
            </button>
            <button
              type="button"
              onClick={() => {
                setWatchdogExpanded(false);
                ai.dismissWatchdog();
              }}
              className="min-h-[44px] md:min-h-0 rounded px-2 md:px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Dismiss
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            {adminKeyUnlocked && (
              <button
                type="button"
                data-testid="ai-lock-admin-btn"
                onClick={() => void ai.lockAdminKey()}
                title="Lock server admin API key"
                className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Lock className="h-2.5 w-2.5" />
                <span>Lock</span>
              </button>
            )}
            <button
              type="button"
              data-testid="ai-key-source-pill"
              onClick={() => {
                if (usingEnvKey && !adminKeyLocked && onRefreshCapabilities) {
                  onRefreshCapabilities();
                } else {
                  onOpenAiSettings?.();
                }
              }}
              title={
                adminKeyLocked
                  ? 'Admin key locked — unlock or switch to Browser Vault'
                  : usingEnvKey
                    ? 'Synced with server .env key (click to refresh .env)'
                    : ai.settings.keySource === 'vault'
                      ? 'Using Browser Vault key (click to configure)'
                      : 'Configure API key in .env or Settings'
              }
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] hover:bg-[var(--bg-hover)] md:min-h-0 md:min-w-0 md:px-1.5"
            >
              {adminKeyLocked ? (
                <span className="text-[var(--status-warning)]">Locked</span>
              ) : usingEnvKey ? (
                <span className="text-[var(--status-success)]">.env</span>
              ) : ai.settings.keySource === 'vault' ? (
                <span className="text-[var(--text-secondary)]">Vault</span>
              ) : (
                <span className="text-[var(--text-muted)]">Key</span>
              )}
            </button>
          </div>
        )}
      </div>

      {watchdogExpanded && ai.watchdogAlert && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs text-[var(--text-secondary)]">
          <div className="mb-1 font-medium text-[var(--text-primary)]">
            {ai.watchdogAlert.title} (Line {ai.watchdogAlert.line})
          </div>
          <p className="text-[11px] leading-4">{ai.watchdogAlert.explanation}</p>
        </div>
      )}

      {/* Header & Provider/Thinking Controls */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="ai-threads-btn"
            onClick={() => setDrawerOpen(true)}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 md:px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <History className="h-3 w-3 text-[var(--text-secondary)]" />
            <span>Threads ({ai.threads.length})</span>
          </button>

          <button
            type="button"
            data-testid="ai-clear-chat-btn"
            title="Clear active chat (/clear)"
            aria-label="Clear active chat"
            disabled={messages.length === 0 && !ai.isStreaming}
            onClick={() => void handleClearChat()}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:px-1.5 items-center justify-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" />
            <span className="hidden md:inline">Clear</span>
          </button>

          <select
            aria-label="AI Model"
            data-testid="ai-model-select"
            value={ai.settings.model}
            onChange={(e) => ai.updateSettings({ model: e.target.value, modelCustomized: true })}
            className="min-h-[44px] md:min-h-0 md:h-6 max-w-[140px] rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            {modelChoices.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1">
          <div
            role="group"
            aria-label="Thinking Level"
            className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[10px]"
          >
            {(['low', 'medium', 'high'] as ThinkingLevel[]).map((lvl) => (
              <button
                key={lvl}
                type="button"
                data-testid={`thinking-level-${lvl}`}
                onClick={() => ai.updateSettings({ thinkingLevel: lvl })}
                className={`min-h-[44px] md:min-h-0 rounded px-2 md:px-1.5 py-0.5 capitalize ${
                  ai.settings.thinkingLevel === lvl
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {lvl === 'medium' ? 'Med' : lvl}
              </button>
            ))}
          </div>

          {!isMobile && (
            <button
              type="button"
              title="Collapse AI Rail (Ctrl+Shift+A)"
              aria-label="Collapse AI Rail"
              onClick={onCollapseRail}
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Paid-tier billing notice for Gemini 4 Carbon / Neon */}
      {ai.settings.provider === 'gemini' &&
        (ai.settings.model === 'gemini-4-carbon' || ai.settings.model === 'gemini-4-neon') && (
          <div
            role="note"
            data-testid="gemini-paid-tier-warning"
            className="flex shrink-0 items-start gap-2 border-b border-[var(--border-subtle)] px-3 py-2 text-[11px] leading-snug text-[var(--status-warning)]"
            style={{ backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, transparent)' }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
            <span>
              <strong>Pay-as-you-go API billing required:</strong> Gemini 4 Carbon and Neon are not
              included in Google AI Pro or Ultra subscriptions.
            </span>
          </div>
        )}

      {/* Compact Admin Key Locked Bar */}
      {adminKeyLocked && (
        <div
          data-testid="admin-key-lock-bar"
          className="shrink-0 space-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[var(--status-warning)]">
              <Lock className="h-3 w-3 shrink-0" />
              <span className="truncate">Admin Key Locked</span>
            </div>
            <button
              type="button"
              data-testid="admin-use-own-key-btn"
              onClick={openKeyVaultSettings}
              className="min-h-[44px] md:min-h-0 shrink-0 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              Use My Own Key
            </button>
          </div>
          <form onSubmit={(e) => void handleUnlockSubmit(e)} className="flex items-center gap-1.5">
            <input
              type="password"
              data-testid="admin-unlock-password-input"
              value={adminPassword}
              onChange={(e) => {
                setAdminPassword(e.target.value);
                if (unlockError) setUnlockError(null);
              }}
              placeholder="Admin unlock password..."
              autoComplete="current-password"
              className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              data-testid="admin-unlock-submit-btn"
              disabled={unlockBusy || !adminPassword}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-7 shrink-0 items-center rounded bg-[var(--accent)] px-2.5 text-[11px] font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {unlockBusy ? 'Unlocking...' : 'Unlock'}
            </button>
          </form>
          {unlockError && (
            <div role="alert" className="text-[11px] text-[var(--status-error)]">
              {unlockError}
            </div>
          )}
          {needsApiKey && renderApiKeyGuideCard()}
        </div>
      )}

      {/* Beginner API Key Guide when no unlocked server key and no saved Vault key */}
      {!adminKeyLocked && needsApiKey && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2">
          {renderApiKeyGuideCard()}
        </div>
      )}

      {/* Streaming Chat Stream */}
      <div
        data-testid="ai-message-stream"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
      >
        {messages.length === 0 && (
          <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs text-[var(--text-secondary)]">
            <div className="mb-1 flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <MessageSquareCode className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>AI Compiler Copilot</span>
            </div>
            <p className="leading-5">
              Ask about C++23 semantics, compiler diagnostics, pointers, or request a
              hash-verified diff edit. Context chips below control what gets sent.
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const thoughtOpen = expandedThoughts[msg.id] ?? Boolean(msg.isStreaming && msg.thought);

          return (
            <div
              key={msg.id}
              data-testid={`ai-msg-${msg.role}`}
              className={`rounded-md border p-2.5 ${
                isUser
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                <span className="font-semibold uppercase tracking-wider">
                  {isUser ? 'You' : 'Assistant'}
                </span>
                {msg.contextLabels && msg.contextLabels.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {msg.contextLabels.map((lbl) => (
                      <span
                        key={lbl}
                        className="rounded bg-[var(--bg-surface)] px-1 font-mono text-[10px] text-[var(--text-secondary)]"
                      >
                        {lbl}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Collapsible Thinking Accordion */}
              {!isUser && msg.thought && (
                <div className="mb-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <button
                    type="button"
                    data-testid="ai-thinking-toggle"
                    onClick={() =>
                      setExpandedThoughts((prev) => ({
                        ...prev,
                        [msg.id]: !thoughtOpen,
                      }))
                    }
                    className="flex w-full items-center gap-1.5 px-2 py-1 text-left font-mono text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {thoughtOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" />
                    )}
                    <span>{msg.isStreaming ? 'Thinking...' : 'Thought Process'}</span>
                  </button>
                  {thoughtOpen && (
                    <pre className="max-h-40 overflow-y-auto border-t border-[var(--border-subtle)] px-2 py-1.5 font-mono text-[11px] leading-4 text-[var(--text-muted)] whitespace-pre-wrap">
                      {msg.thought}
                    </pre>
                  )}
                </div>
              )}

              <MarkdownMessageBody
                content={msg.content}
                onJumpToLine={onJumpToLine}
                onInsertSnippet={onInsertSnippet}
              />

              {msg.isStreaming && !msg.content && !msg.thought && (
                <div className="font-mono text-[11px] text-[var(--text-muted)]">
                  Streaming response...
                </div>
              )}

              {msg.error && (
                <div className="mt-2 rounded border border-[var(--status-error)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--status-error)]">
                  {msg.error}
                </div>
              )}

              {/* Diff Review Cards */}
              {msg.patches && msg.patches.length > 0 && (
                <div className="mt-2">
                  {msg.patches.map((patch) => (
                    <DiffProposalCard
                      key={patch.id}
                      patch={patch}
                      currentFileHash={
                        activeFile && patch.fileName === activeFile.name ? activeFileHash : null
                      }
                      onPreview={(p) => onPreviewPatch(msg.id, p)}
                      onAccept={(patchId) => void ai.acceptPatch(msg.id, patchId)}
                      onReject={(patchId) => ai.rejectPatch(msg.id, patchId)}
                      onRegenerate={() =>
                        void ai.sendMessage(
                          `Please regenerate the edit for ${patch.fileName} against the latest file contents.`,
                          { includeFile: true, includeDiagnostics: true }
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {ai.rateLimitRetrySeconds !== null && (
          <div
            data-testid="rate-limit-banner"
            className="flex items-center gap-2 rounded border border-[var(--status-warning)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--status-warning)]"
          >
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span className="tabular-nums">
              Rate limited — retry in {formatCountdown(ai.rateLimitRetrySeconds)}
            </span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Pinned Composer */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
        {/* Context Pills */}
        <div className="mb-2 flex flex-wrap items-center gap-1">
          {activeFile && (
            <button
              type="button"
              data-testid="ctx-pill-file"
              onClick={() => setIncludeFile((p) => !p)}
              className={`min-h-[44px] md:min-h-0 rounded border px-2 md:px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                includeFile
                  ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              @{activeFile.name}
            </button>
          )}
          {selection && (
            <button
              type="button"
              data-testid="ctx-pill-selection"
              onClick={() => setIncludeSelection((p) => !p)}
              className={`min-h-[44px] md:min-h-0 rounded border px-2 md:px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition-colors ${
                includeSelection
                  ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              + Selection (L{selection.startLine}–{selection.endLine})
            </button>
          )}
          <button
            type="button"
            data-testid="ctx-pill-errors"
            onClick={() => setIncludeDiagnostics((p) => !p)}
            className={`min-h-[44px] md:min-h-0 rounded border px-2 md:px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition-colors ${
              includeDiagnostics
                ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            + Errors ({diagnosticCount})
          </button>
          {terminalOutput.trim().length > 0 && (
            <button
              type="button"
              data-testid="ctx-pill-terminal"
              onClick={() => setIncludeTerminal((p) => !p)}
              className={`min-h-[44px] md:min-h-0 rounded border px-2 md:px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                includeTerminal
                  ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              + Terminal
            </button>
          )}
        </div>

        {/* Pending Attachment Chips */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1">
            {attachments.map((att, idx) => (
              <span
                key={`${att.name}-${idx}`}
                className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
              >
                <span className="max-w-[120px] truncate">{att.name}</span>
                <button
                  type="button"
                  className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 items-center justify-center"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Clear confirmation status */}
        {clearNotice && (
          <div
            role="status"
            aria-live="polite"
            data-testid="ai-clear-notice"
            className="mb-2 flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]"
          >
            <Check className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
            <span>{clearNotice}</span>
          </div>
        )}

        {/* Composer Input Box */}
        <div className="flex flex-col gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2 focus-within:border-[var(--accent)]">
          {slashSuggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Slash commands"
              data-testid="ai-slash-menu"
              className="flex flex-col gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1"
            >
              {slashSuggestions.map((cmd) => (
                <button
                  key={cmd.command}
                  type="button"
                  role="option"
                  aria-selected={isClearSlashCommand(prompt)}
                  data-testid={`ai-slash-option-${cmd.command.slice(1)}`}
                  onClick={() => void handleClearChat()}
                  className="flex min-h-[44px] md:min-h-0 w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-[var(--bg-hover)]"
                >
                  <span className="font-mono font-medium text-[var(--accent)]">
                    {cmd.command}
                  </span>
                  <span className="truncate text-[var(--text-muted)]">{cmd.description}</span>
                </button>
              ))}
            </div>
          )}

          <textarea
            rows={2}
            data-testid="ai-composer-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab' && slashSuggestions.length === 1) {
                e.preventDefault();
                setPrompt(slashSuggestions[0].command);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Ask AI, describe an edit, or type /clear... (Enter to send)"
            className="max-h-32 w-full resize-none bg-transparent text-[16px] md:text-[13px] leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Attach image, PDF, or source file"
                aria-label="Attach file"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.txt,.md,.cpp,.cc,.h,.hpp,.c,.py,.js,.ts,.sql,.html"
                className="hidden"
                onChange={handleAttachFiles}
              />
            </div>

            {ai.isStreaming ? (
              <button
                type="button"
                data-testid="ai-stop-btn"
                onClick={ai.stopStream}
                className="inline-flex min-h-[44px] md:min-h-0 md:h-7 items-center gap-1 rounded bg-[var(--status-error)] px-3 md:px-2.5 text-xs font-medium text-[var(--accent-fg)]"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="ai-send-btn"
                disabled={!prompt.trim()}
                onClick={() => void handleSend()}
                className="inline-flex min-h-[44px] md:min-h-0 md:h-7 items-center gap-1 rounded bg-[var(--accent)] px-3 md:px-2.5 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Send className="h-3 w-3" />
                <span>Send</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Thread Drawer Slide-Over */}
      {drawerOpen && (
        <ThreadDrawer
          threads={ai.threads}
          activeThreadId={ai.activeThreadId}
          onSelectThread={ai.selectThread}
          onCreateThread={async () => {
            await ai.createThread();
          }}
          onRenameThread={ai.renameThread}
          onClearActiveThread={handleClearChat}
          onDeleteThread={ai.deleteThread}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </aside>
  );
};
