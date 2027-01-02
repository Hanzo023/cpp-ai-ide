import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  FlaskConical,
  GraduationCap,
  History,
  Loader2,
  Lock,
  MessageSquare,
  Minus,
  Paperclip,
  PictureInPicture2,
  Pin,
  Plus,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { parseDocumentCitationToken } from '@shared/aiPrompts';
import { GEMINI_MODELS } from '@shared/geminiModels';
import type {
  AIAttachment,
  AgentMode,
  CapabilitiesResponse,
  EditorSelectionRange,
  ExplanationLanguage,
  LLMProvider,
  ProposedPatch,
  ThinkingLevel,
  WorkspaceDocumentMeta,
  WorkspaceFile,
} from '@shared/types';
import {
  MAX_PINNED_DOCS_PER_THREAD,
  isClearSlashCommand,
  matchSlashCommands,
  parseSlashCommand,
  type AiSlashCommand,
  type UseAiAssistantDocumentControls,
} from '@/hooks/useAiAssistant';
import * as cryptoVault from '@/storage/cryptoVault';
import { parseGeneratedTestCases, type TestCase } from '@/storage/testCasesStore';
import type { UseAiAssistantResult } from '@/types/workbench';
import { AgentTraceTimeline } from './AgentTraceTimeline';
import { DiffProposalCard } from './DiffProposalCard';
import { ThreadDrawer } from './ThreadDrawer';

export interface AiRailActiveDocument {
  docId: string;
  title: string;
  currentPage: number;
}

export interface AiRailProps {
  ai: UseAiAssistantResult & Partial<UseAiAssistantDocumentControls>;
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
  onImportTestCases?: (cases: TestCase[]) => void;
  onPreviewPatch: (messageId: string, patch: ProposedPatch) => void;
  onCollapseRail: () => void;
  isMobile?: boolean;
  availableDocuments?: WorkspaceDocumentMeta[];
  activeDocument?: AiRailActiveDocument | null;
  onJumpToDocumentPage?: (docIdOrTitle: string | null, page: number) => void;
  panelMode?: 'docked' | 'floating';
  onFloatPanel?: () => void;
  onMinimizePanel?: () => void;
}

export const MAX_AI_ATTACHMENTS = 5;
export const MAX_AI_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }
  return Buffer.from(bytes).toString('base64');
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

const FORMATTED_LINE_TOKEN_REGEX =
  /(\*\*[^*]+\*\*|`[^`]+`|\[Line\s+\d+\]|\bL\d+\b|\[(?:[^[\]\n]+?[,\s]+)?(?:pp|PP|Pp|p|P)\.\s*\d+(?:\s*[-–]\s*\d+)?\])/g;

function formatCompactTokenCount(tokens: number): string {
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return `${k >= 10 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return String(Math.max(0, Math.round(tokens)));
}

function renderFormattedLine(
  text: string,
  onJumpToLine: (line: number) => void,
  onJumpToDocumentPage?: (docIdOrTitle: string | null, page: number) => void
): React.ReactNode[] {
  // Highlight inline `code`, **bold**, clickable [Line X] / L12 anchors, and [p.12] / [doc.pdf p.12] citations
  const parts = text.split(FORMATTED_LINE_TOKEN_REGEX);
  let cursor = 0;
  return parts.map((part) => {
    const tokenKey = `${cursor}:${part.slice(0, 16)}`;
    cursor += part.length;
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={tokenKey} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={tokenKey}
          className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[12px] text-[var(--text-primary)]"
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
          key={tokenKey}
          type="button"
          onClick={() => onJumpToLine(lineNum)}
          className="mx-0.5 inline-flex items-center rounded-[3px] bg-[var(--bg-active-row)] px-1 py-0.5 font-mono text-[12px] text-[var(--accent)] hover:underline"
        >
          {part}
        </button>
      );
    }
    if (part.startsWith('[') && part.endsWith(']')) {
      const docCitation = parseDocumentCitationToken(part);
      if (docCitation) {
        return (
          <button
            key={tokenKey}
            type="button"
            data-testid="ai-doc-citation-chip"
            onClick={() => onJumpToDocumentPage?.(docCitation.docTitle, docCitation.page)}
            disabled={!onJumpToDocumentPage}
            title={
              docCitation.docTitle
                ? `Jump to ${docCitation.docTitle} page ${docCitation.page}`
                : `Jump to document page ${docCitation.page}`
            }
            className="mx-0.5 inline-flex items-center rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-active-row)] px-1.5 py-0.5 font-mono text-[11.5px] leading-none text-[var(--accent)] transition-colors hover:underline disabled:cursor-default disabled:no-underline"
          >
            {part}
          </button>
        );
      }
    }
    return <React.Fragment key={tokenKey}>{part}</React.Fragment>;
  });
}

const MarkdownMessageBody: React.FC<{
  content: string;
  onJumpToLine: (line: number) => void;
  onJumpToDocumentPage?: (docIdOrTitle: string | null, page: number) => void;
  onInsertSnippet: (code: string) => void;
}> = ({ content, onJumpToLine, onJumpToDocumentPage, onInsertSnippet }) => {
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
    <div className="space-y-2 text-[13.5px] leading-[1.58] text-[var(--text-primary)]">
      {segments.map((seg, segIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const firstNewline = seg.indexOf('\n');
          const lang = firstNewline > 3 ? seg.slice(3, firstNewline).trim() : 'text';
          const codeBody =
            firstNewline > -1 ? seg.slice(firstNewline + 1, -3) : seg.slice(3, -3);
          return (
            <div
              key={segIdx}
              className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))]"
            >
              <div className="flex h-7 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-mono text-[11px] text-[var(--text-muted)]">
                <span className="truncate">{lang}</span>
                <div className="flex shrink-0 items-center gap-1">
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
                    className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {copiedBlockIdx === segIdx ? (
                      <Check
                        className="h-3 w-3 text-[var(--status-success)]"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    ) : (
                      <Copy className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>{copiedBlockIdx === segIdx ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onInsertSnippet(codeBody)}
                    className="inline-flex items-center rounded-[4px] px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                  >
                    Insert
                  </button>
                </div>
              </div>
              <pre className="overflow-x-auto p-2.5 font-mono text-[12px] leading-[1.55] text-[var(--text-primary)]">
                {codeBody}
              </pre>
            </div>
          );
        }

        const lines = seg.split('\n');
        return (
          <div key={segIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return null;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4
                    key={lIdx}
                    className="pt-1 text-[13px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
                  >
                    {renderFormattedLine(trimmed.slice(4), onJumpToLine, onJumpToDocumentPage)}
                  </h4>
                );
              }
              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lIdx} className="flex gap-1.5 pl-1">
                    <span className="select-none text-[var(--text-muted)]" aria-hidden="true">
                      •
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      {renderFormattedLine(trimmed.slice(2), onJumpToLine, onJumpToDocumentPage)}
                    </span>
                  </div>
                );
              }
              return (
                <p key={lIdx} className="break-words">
                  {renderFormattedLine(line, onJumpToLine, onJumpToDocumentPage)}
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
  onImportTestCases,
  onPreviewPatch,
  onCollapseRail,
  isMobile = false,
  availableDocuments = [],
  activeDocument = null,
  onJumpToDocumentPage,
  panelMode = 'docked',
  onFloatPanel,
  onMinimizePanel,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [docPickerOpen, setDocPickerOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [includeFile, setIncludeFile] = useState(true);
  const [includeSelection, setIncludeSelection] = useState(false);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [includeTerminal, setIncludeTerminal] = useState(false);
  const [attachments, setAttachments] = useState<AIAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const [watchdogExpanded, setWatchdogExpanded] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [adminLockExpanded, setAdminLockExpanded] = useState(!isMobile);
  const [hasVaultKey, setHasVaultKey] = useState(false);
  const [clearNotice, setClearNotice] = useState<string | null>(null);
  const [agentConfigOpen, setAgentConfigOpen] = useState(false);
  const [agentStdin, setAgentStdin] = useState('');
  const [agentExpectedOutput, setAgentExpectedOutput] = useState('');
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashDismissedPrompt, setSlashDismissedPrompt] = useState<string | null>(null);
  const [importedTestMsgIds, setImportedTestMsgIds] = useState<Record<string, number>>({});
  const clearNoticeTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const docPickerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!docPickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (docPickerRef.current && !docPickerRef.current.contains(e.target as Node)) {
        setDocPickerOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDocPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [docPickerOpen]);

  const effectiveIncludeFile = ai.includeActiveCode ?? includeFile;
  const effectiveIncludeActiveDoc = ai.includeActiveDocument ?? true;
  const pinnedDocIds = ai.pinnedDocIds ?? [];
  const docContextTokens = ai.docContextTokens ?? 0;
  const docContextBudget = ai.docContextBudget ?? 12_000;
  const docContextPagesLabel = ai.docContextPagesLabel ?? '';
  const hasDocumentContextActive = Boolean(
    ai.hasActiveDocuments ||
      (activeDocument && effectiveIncludeActiveDoc) ||
      pinnedDocIds.length > 0
  );
  const showDocumentGrounding = Boolean(
    activeDocument || pinnedDocIds.length > 0 || availableDocuments.length > 0
  );

  const toggleIncludeCode = useCallback(() => {
    const next = !effectiveIncludeFile;
    setIncludeFile(next);
    ai.setIncludeActiveCode?.(next);
  }, [ai, effectiveIncludeFile]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [modelMenuOpen]);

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
    setAttachmentError(null);

    const remainingSlots = Math.max(0, MAX_AI_ATTACHMENTS - attachments.length);
    const warnings: string[] = [];
    const loaded: AIAttachment[] = [];

    if (remainingSlots === 0) {
      setAttachmentError(`Maximum ${MAX_AI_ATTACHMENTS} attachments allowed per message.`);
      e.target.value = '';
      return;
    }

    for (const file of Array.from(fileList)) {
      if (loaded.length >= remainingSlots) {
        warnings.push(`Maximum ${MAX_AI_ATTACHMENTS} attachments allowed per message.`);
        break;
      }
      if (file.size > MAX_AI_ATTACHMENT_BYTES) {
        warnings.push(
          `"${file.name}" exceeds the ${Math.round(MAX_AI_ATTACHMENT_BYTES / (1024 * 1024))} MB attachment limit.`
        );
        continue;
      }
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength > MAX_AI_ATTACHMENT_BYTES) {
        warnings.push(
          `"${file.name}" exceeds the ${Math.round(MAX_AI_ATTACHMENT_BYTES / (1024 * 1024))} MB attachment limit.`
        );
        continue;
      }
      const dataBase64 = uint8ArrayToBase64(bytes);
      const isText =
        file.type.startsWith('text/') ||
        /\.(cpp|cc|h|hpp|c|py|js|ts|sql|html|md|json|txt|pseudo)$/i.test(file.name);
      loaded.push({
        name: file.name,
        mimeType: file.type || 'text/plain',
        dataBase64,
        textPreview: isText ? new TextDecoder('utf-8').decode(bytes) : undefined,
      });
    }

    e.target.value = '';
    if (warnings.length > 0) {
      setAttachmentError(warnings[0]);
    }
    if (loaded.length > 0) {
      setAttachments((prev) => [...prev, ...loaded].slice(0, MAX_AI_ATTACHMENTS));
    }
  };

  const handleClearChat = useCallback(async () => {
    setPrompt('');
    setAttachments([]);
    setAttachmentError(null);
    setExpandedThoughts({});
    if (ai.isStreaming) {
      ai.stopStream();
    }
    await ai.sendMessage('/clear');
    if (mountedRef.current) {
      showClearNotice('Chat cleared');
    }
  }, [ai, showClearNotice]);

  const agentMode: AgentMode = ai.settings.agentMode ?? 'chat';
  const explanationLanguage: ExplanationLanguage = ai.settings.explanationLanguage ?? 'en';
  const isCppOrCFile =
    activeFile !== null && (activeFile.language === 'cpp' || activeFile.language === 'c');

  const rawSlashSuggestions = matchSlashCommands(prompt);
  const slashSuggestions =
    slashDismissedPrompt !== null && slashDismissedPrompt === prompt
      ? []
      : rawSlashSuggestions;

  useEffect(() => {
    setSlashActiveIndex((prev) =>
      slashSuggestions.length === 0 ? 0 : Math.min(prev, slashSuggestions.length - 1)
    );
  }, [slashSuggestions.length]);

  const executePromptText = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      // Allow /clear even while an AI response is streaming
      if (trimmed && isClearSlashCommand(trimmed)) {
        await handleClearChat();
        return;
      }
      if (ai.isStreaming) return;

      const parsedSlash = parseSlashCommand(trimmed);
      if (parsedSlash) {
        setPrompt('');
        setSlashDismissedPrompt(null);
        await ai.sendMessage(trimmed, {
          includeFile: effectiveIncludeFile,
          selection: includeSelection ? selection : undefined,
          includeDiagnostics,
          terminalOutput: includeTerminal ? terminalOutput : undefined,
        });
        return;
      }

      if (agentMode === 'agent_repair') {
        if (!isCppOrCFile) return;
        setPrompt('');
        await ai.runAgentRepair({
          userGoal: trimmed || undefined,
          stdin: agentStdin.length > 0 ? agentStdin : undefined,
          expectedOutput: agentExpectedOutput.length > 0 ? agentExpectedOutput : undefined,
        });
        return;
      }

      if (!trimmed) return;
      const currentAttachments = attachments;
      setPrompt('');
      setAttachments([]);
      setAttachmentError(null);
      await ai.sendMessage(trimmed, {
        includeFile: effectiveIncludeFile,
        selection: includeSelection ? selection : undefined,
        includeDiagnostics,
        attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
        terminalOutput: includeTerminal ? terminalOutput : undefined,
      });
    },
    [
      agentExpectedOutput,
      agentMode,
      agentStdin,
      ai,
      attachments,
      effectiveIncludeFile,
      handleClearChat,
      includeDiagnostics,
      includeSelection,
      includeTerminal,
      isCppOrCFile,
      selection,
      terminalOutput,
    ]
  );

  const handleSend = async () => {
    await executePromptText(prompt);
  };

  const handleSelectSlashSuggestion = useCallback(
    (cmd: AiSlashCommand, mode: 'complete' | 'activate') => {
      if (cmd.command === '/clear') {
        if (mode === 'complete') {
          setPrompt('/clear');
          composerInputRef.current?.focus();
          return;
        }
        void handleClearChat();
        return;
      }

      if (cmd.takesArgs) {
        const alreadyExact = prompt.trim().toLowerCase() === cmd.command;
        if (mode === 'complete' || !alreadyExact) {
          setPrompt(`${cmd.command} `);
          setSlashDismissedPrompt(null);
          composerInputRef.current?.focus();
          return;
        }
      }

      if (mode === 'complete') {
        setPrompt(cmd.command);
        composerInputRef.current?.focus();
        return;
      }

      void executePromptText(cmd.command);
    },
    [executePromptText, handleClearChat, prompt]
  );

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

  const activeModelFullLabel =
    modelChoices.find((m) => m.value === ai.settings.model)?.label ?? ai.settings.model;
  const activeModelShortLabel = activeModelFullLabel.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const activeModeShortLabel =
    agentMode === 'agent_repair' ? 'Auto-Fix' : agentMode === 'socratic_tutor' ? 'Tutor' : 'Chat';

  const renderAdminKeyLockBar = (inStream: boolean) =>
    adminKeyLocked ? (
      <div
        data-testid="admin-key-lock-bar"
        className={inStream ? 'w-full' : 'shrink-0 border-b border-[var(--border-subtle)] px-3 py-2'}
      >
        <div className="space-y-2 rounded-[8px] border border-[color-mix(in_srgb,var(--status-warning)_30%,var(--border-subtle))] bg-[var(--bg-elevated)] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="admin-lock-expand-btn"
              aria-expanded={adminLockExpanded}
              onClick={() => setAdminLockExpanded((prev) => !prev)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] font-semibold text-[var(--status-warning)]"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="truncate">Admin Key Locked</span>
              {adminLockExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-75" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              data-testid="admin-use-own-key-btn"
              onClick={openKeyVaultSettings}
              className="vesper-top-pill vesper-top-pill-btn inline-flex h-7 shrink-0 items-center rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--text-primary)]"
            >
              Use My Own Key
            </button>
          </div>
          {adminLockExpanded && (
            <>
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
                  autoComplete="off"
                  className="v3-vesper-field min-w-0 flex-1 rounded-[6px] border px-2.5 py-1.5 font-sans text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:h-[32px] md:text-[12.5px]"
                />
                <button
                  type="submit"
                  data-testid="admin-unlock-submit-btn"
                  disabled={unlockBusy || !adminPassword}
                  className="v3-run-btn inline-flex min-h-[44px] shrink-0 items-center rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-3 text-[12px] font-semibold text-[var(--accent-fg)] disabled:cursor-not-allowed disabled:opacity-45 md:h-[32px] md:min-h-0"
                >
                  {unlockBusy ? 'Unlocking...' : 'Unlock'}
                </button>
              </form>
              {unlockError && (
                <div role="alert" className="text-[12px] text-[var(--status-error)]">
                  {unlockError}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    ) : null;

  const emptyPromptHints =
    agentMode === 'agent_repair'
      ? [
          'Fix compiler errors and verify execution',
          'Check for out-of-bounds memory access',
        ]
      : agentMode === 'socratic_tutor'
        ? [
            'Give me a hint on why this loop fails',
            'Walk me through pointer ownership here',
          ]
        : [
            'Explain diagnostics in the active file',
            'Check for undefined behavior or memory leaks',
            'Propose a C++23 refactor diff',
          ];

  return (
    <aside
      aria-label="AI Engineering Assistant"
      data-testid="ai-rail"
      onPointerEnter={refreshVaultKeyStatus}
      className={
        panelMode === 'floating'
          ? 'relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent text-[var(--text-primary)]'
          : 'v3-glass-chrome v3-panel-enter relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-none text-[var(--text-primary)] lg:rounded-[10px] lg:border lg:border-[var(--glass-border)]'
      }
    >
      {/* Compact Single-Row Mobile Bar / Calm 2-Row Studio Desktop Header */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        {isMobile ? (
          <div className="flex items-center gap-1.5 px-2 py-1.5">
            <button
              type="button"
              data-testid="ai-threads-btn"
              onClick={() => setDrawerOpen(true)}
              aria-label={`Threads (${ai.threads.length})`}
              className="vesper-top-pill vesper-top-pill-btn inline-flex min-h-[44px] h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12.5px] font-medium text-[var(--text-primary)]"
            >
              <History className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} aria-hidden="true" />
              <span className="tabular-nums">{ai.threads.length}</span>
            </button>

            <button
              type="button"
              data-testid="ai-clear-chat-btn"
              title="Clear active chat (/clear)"
              aria-label="Clear active chat"
              disabled={messages.length === 0 && !ai.isStreaming}
              onClick={() => void handleClearChat()}
              className="vesper-icon-ghost inline-flex min-h-[44px] h-[44px] w-[44px] shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="ai-mobile-controls-toggle"
              aria-expanded={mobileControlsOpen}
              onClick={() => setMobileControlsOpen((prev) => !prev)}
              className={`vesper-top-pill vesper-top-pill-btn inline-flex min-h-[44px] h-[44px] min-w-0 flex-1 items-center justify-between gap-1.5 px-2.5 text-[12.5px] font-medium ${
                mobileControlsOpen ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-80" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">
                  {activeModelShortLabel.replace(/^Gemini\s+/i, '')} · {activeModeShortLabel}
                </span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                  mobileControlsOpen ? 'rotate-180' : ''
                }`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              data-testid="ai-key-source-pill"
              onClick={() => {
                if (ai.watchdogStatus === 'alert' && ai.watchdogAlert) {
                  onJumpToLine(ai.watchdogAlert.line);
                  setWatchdogExpanded((prev) => !prev);
                } else if (adminKeyLocked) {
                  setAdminLockExpanded(true);
                  setMobileControlsOpen(false);
                } else if (usingEnvKey && onRefreshCapabilities) {
                  onRefreshCapabilities();
                } else {
                  onOpenAiSettings?.();
                }
              }}
              aria-label={adminKeyLocked ? 'Admin key locked' : 'API key status'}
              className="inline-flex min-h-[44px] h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[11.5px] font-medium"
            >
              {ai.watchdogStatus === 'alert' && ai.watchdogAlert ? (
                <AlertTriangle className="h-3.5 w-3.5 text-[var(--status-warning)]" strokeWidth={1.8} aria-hidden="true" />
              ) : adminKeyLocked ? (
                <span className="text-[var(--status-warning)]">Locked</span>
              ) : (
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    usingEnvKey || ai.settings.keySource === 'vault'
                      ? 'bg-[var(--status-success)]'
                      : 'bg-[var(--text-muted)]'
                  }`}
                />
              )}
            </button>
          </div>
        ) : (
          /* Desktop Row 1: Merged Header (Threads + Inline Watchdog Status on left; Key + Clear + Collapse on right) */
          <div className="flex h-10 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="ai-threads-btn"
                onClick={() => setDrawerOpen(true)}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <History className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} aria-hidden="true" />
                <span>Threads</span>
                <span className="font-sans text-[12px] tabular-nums text-[var(--text-muted)]">
                  ({ai.threads.length})
                </span>
              </button>

              <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

              {/* Compact Inline Watchdog Status Pill */}
              <div
                data-testid="watchdog-strip"
                className={`flex min-w-0 items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-[11.5px] ${
                  ai.watchdogStatus === 'alert' && ai.watchdogAlert
                    ? 'border-[color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_12%,transparent)] text-[var(--status-warning)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] text-[var(--text-secondary)]'
                }`}
              >
                {ai.watchdogStatus === 'alert' && ai.watchdogAlert ? (
                  <>
                    <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => {
                        onJumpToLine(ai.watchdogAlert!.line);
                        setWatchdogExpanded((prev) => !prev);
                      }}
                      title={`${ai.watchdogAlert.title} (Line ${ai.watchdogAlert.line})`}
                      className="truncate font-sans text-[12px] font-medium hover:underline"
                    >
                      L{ai.watchdogAlert.line}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWatchdogExpanded(false);
                        ai.dismissWatchdog();
                      }}
                      aria-label="Dismiss watchdog alert"
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] hover:bg-[var(--bg-hover)]"
                    >
                      <X className="h-2.5 w-2.5" strokeWidth={2} aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <>
                    <span
                      aria-hidden="true"
                      className={`v3-watchdog-dot inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                        ai.watchdogStatus === 'checking'
                          ? 'bg-[var(--accent)]'
                          : 'bg-[var(--status-success)]'
                      }`}
                    />
                    <span
                      className="truncate font-sans text-[12px] font-medium"
                      title={ai.watchdogStatus === 'checking' ? 'Watchdog: Checking...' : 'Watchdog: Clean'}
                    >
                      {ai.watchdogStatus === 'checking' ? 'Checking' : 'Clean'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {adminKeyUnlocked && (
                <button
                  type="button"
                  data-testid="ai-lock-admin-btn"
                  onClick={() => void ai.lockAdminKey()}
                  title="Lock server admin API key"
                  className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-sans text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Lock className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>Lock</span>
                </button>
              )}

              <button
                type="button"
                data-testid="ai-key-source-pill"
                onClick={() => {
                  if (adminKeyLocked) {
                    setAdminLockExpanded((prev) => !prev);
                  } else if (usingEnvKey && onRefreshCapabilities) {
                    onRefreshCapabilities();
                  } else {
                    onOpenAiSettings?.();
                  }
                }}
                title={
                  adminKeyLocked
                    ? 'Admin key locked — click to unlock or switch to Browser Vault'
                    : usingEnvKey
                      ? 'Synced with server .env key (click to refresh .env)'
                      : ai.settings.keySource === 'vault'
                        ? 'Using Browser Vault key (click to configure)'
                        : 'Configure API key in .env or Settings'
                }
                className="inline-flex h-6 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-sans text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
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

              <button
                type="button"
                data-testid="ai-clear-chat-btn"
                title="Clear active chat (/clear)"
                aria-label="Clear active chat"
                disabled={messages.length === 0 && !ai.isStreaming}
                onClick={() => void handleClearChat()}
                className="vesper-icon-ghost inline-flex h-7 w-7 shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              </button>

              {panelMode !== 'floating' && onFloatPanel && (
                <button
                  type="button"
                  data-testid="ai-float-btn"
                  title="Pop out as draggable floating panel"
                  aria-label="Float AI panel"
                  onClick={onFloatPanel}
                  className="vesper-icon-ghost inline-flex h-7 w-7 shrink-0 items-center justify-center"
                >
                  <PictureInPicture2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}

              {panelMode !== 'floating' && onMinimizePanel && (
                <button
                  type="button"
                  data-testid="ai-minimize-btn"
                  title="Minimize to pill (Ctrl+J)"
                  aria-label="Minimize AI panel"
                  onClick={onMinimizePanel}
                  className="vesper-icon-ghost inline-flex h-7 w-7 shrink-0 items-center justify-center"
                >
                  <Minus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}

              {panelMode !== 'floating' && (
                <button
                  type="button"
                  title="Collapse AI Rail (Ctrl+Shift+A)"
                  aria-label="Collapse AI Rail"
                  onClick={onCollapseRail}
                  className="vesper-icon-ghost inline-flex h-7 w-7 shrink-0 items-center justify-center"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Watchdog Alert Details Strip (Expanded on demand) */}
        {watchdogExpanded && ai.watchdogAlert && (
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--status-warning)_10%,var(--bg-surface))] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 font-medium text-[var(--text-primary)]">
                {ai.watchdogAlert.title} (Line {ai.watchdogAlert.line})
              </div>
              <p className="text-[12px] leading-4">{ai.watchdogAlert.explanation}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setWatchdogExpanded(false);
                ai.dismissWatchdog();
              }}
              className="vesper-icon-ghost inline-flex min-h-[44px] shrink-0 items-center px-2 text-[11.5px] font-medium md:h-6 md:min-h-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Row 2: Compact Control Strip (Always visible on desktop; toggled on mobile so chat stays wide open) */}
        {(!isMobile || mobileControlsOpen) && (
          <div
            data-testid="ai-controls-panel"
            className={`space-y-1.5 bg-[color-mix(in_srgb,var(--bg-shell,var(--bg-canvas))_55%,var(--bg-surface))] px-3 py-2 ${
              isMobile
                ? 'max-h-[45dvh] overflow-y-auto border-t border-[var(--border-subtle)]'
                : ''
            }`}
          >
            {/* Mode Selector (3-Column Recessed Segmented Bar) */}
            <div className="space-y-1.5">
              <fieldset
                aria-label="AI Assistant Mode"
                data-testid="ai-mode-selector"
                className="m-0 grid w-full grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] p-0.5 text-[12px]"
              >
                {(
                  [
                    { id: 'chat', label: 'Chat', title: 'Chat', Icon: MessageSquare },
                    { id: 'agent_repair', label: 'Auto-Fix', title: 'Auto-Fix Agent', Icon: Wrench },
                    { id: 'socratic_tutor', label: 'Tutor', title: 'Socratic Tutor', Icon: GraduationCap },
                  ] as const
                ).map(({ id, label, title, Icon }) => {
                  const active = agentMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={title}
                      data-testid={`agent-mode-${id}`}
                      aria-pressed={active}
                      onClick={() => ai.updateSettings({ agentMode: id })}
                      className={`inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-[5px] border px-1.5 font-medium transition-colors md:h-[26px] md:min-h-0 ${
                        active
                          ? 'v3-active-pill text-[var(--text-primary)]'
                          : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </fieldset>

              {agentMode === 'socratic_tutor' && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[12px] font-medium text-[var(--text-muted)]">
                    Tutor Language
                  </span>
                  <fieldset
                    aria-label="Tutor Explanation Language"
                    data-testid="socratic-language-toggle"
                    className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] p-0.5 text-[12px]"
                  >
                    {(
                      [
                        { id: 'en', label: 'EN' },
                        { id: 'km', label: 'ខ្មែរ' },
                      ] as const
                    ).map(({ id, label }) => {
                      const active = explanationLanguage === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          data-testid={`socratic-lang-${id}`}
                          aria-pressed={active}
                          onClick={() => ai.updateSettings({ explanationLanguage: id })}
                          className={`min-h-[44px] rounded-[5px] border px-2.5 font-medium transition-colors md:h-[24px] md:min-h-0 ${
                            active
                              ? 'v3-active-pill text-[var(--text-primary)]'
                              : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </fieldset>
                </div>
              )}
            </div>

            {/* Single Compact Row: Model Dropdown (flex-1) + Low|Med|High Thinking Level */}
            <div className="flex items-center gap-1.5">
              <div ref={modelMenuRef} className="relative min-w-0 flex-1">
                <button
                  type="button"
                  aria-label="AI Model"
                  aria-haspopup="listbox"
                  aria-expanded={modelMenuOpen}
                  data-testid="ai-model-trigger"
                  onClick={() => setModelMenuOpen((prev) => !prev)}
                  className="vesper-top-pill vesper-top-pill-btn inline-flex min-h-[44px] w-full min-w-0 items-center justify-between gap-1.5 px-2.5 md:h-[28px] md:min-h-0"
                >
                  <span className="truncate text-[12px] font-medium leading-none text-[var(--text-primary)]">
                    {activeModelShortLabel}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                      modelMenuOpen ? 'rotate-180' : ''
                    }`}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
                {/* Synchronized sr-only native select preserves Playwright selectOption() */}
                <select
                  aria-label="AI Model"
                  data-testid="ai-model-select"
                  tabIndex={-1}
                  value={ai.settings.model}
                  onChange={(e) => ai.updateSettings({ model: e.target.value, modelCustomized: true })}
                  className="sr-only"
                >
                  {modelChoices.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {modelMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="AI Model options"
                    data-testid="ai-model-popover"
                    className="v3-glass-popover v3-panel-enter absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 min-w-[210px] overflow-y-auto rounded-[10px] p-1"
                  >
                    {modelChoices.map((m) => {
                      const selected = m.value === ai.settings.model;
                      return (
                        <button
                          key={m.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          data-testid={`ai-model-option-${m.value}`}
                          onClick={() => {
                            ai.updateSettings({ model: m.value, modelCustomized: true });
                            setModelMenuOpen(false);
                          }}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[12px] transition-colors md:min-h-[30px] ${
                            selected
                              ? 'v3-active-pill font-medium text-[var(--text-primary)]'
                              : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span className="truncate">{m.label}</span>
                          {selected && (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <fieldset
                aria-label="Thinking Level"
                className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-shell,var(--bg-canvas))] p-0.5 text-[11.5px]"
              >
                {(['low', 'medium', 'high'] as ThinkingLevel[]).map((lvl) => {
                  const active = ai.settings.thinkingLevel === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      data-testid={`thinking-level-${lvl}`}
                      aria-pressed={active}
                      onClick={() => ai.updateSettings({ thinkingLevel: lvl })}
                      className={`min-h-[44px] rounded-[5px] border px-2 font-medium capitalize transition-colors md:h-[22px] md:min-h-0 md:px-1.5 ${
                        active
                          ? 'v3-active-pill text-[var(--text-primary)]'
                          : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {lvl === 'medium' ? 'Med' : lvl}
                    </button>
                  );
                })}
              </fieldset>
            </div>
          </div>
        )}
      </div>

      {/* Paid-tier billing notice for Gemini 4 Carbon / Neon */}
      {ai.settings.provider === 'gemini' &&
        (ai.settings.model === 'gemini-4-carbon' || ai.settings.model === 'gemini-4-neon') && (
          <div
            role="note"
            data-testid="gemini-paid-tier-warning"
            className="flex shrink-0 items-start gap-2 border-b border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-2 text-[12px] leading-snug text-[var(--status-warning)]"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" strokeWidth={1.75} aria-hidden="true" />
            <span>
              <strong>Pay-as-you-go API billing required:</strong> Gemini 4 Carbon and Neon are not
              included in Google AI Pro or Ultra subscriptions.
            </span>
          </div>
        )}

      {/* Admin Key Locked Bar: pinned on desktop, inside scroll stream on mobile so chat stays readable */}
      {!isMobile && renderAdminKeyLockBar(false)}

      {/* Streaming Chat Stream */}
      <div
        data-testid="ai-message-stream"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 md:space-y-3.5 md:px-3.5"
      >
        {isMobile && renderAdminKeyLockBar(true)}
        {needsApiKey && messages.length === 0 && (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
            <span className="truncate">No API key configured.</span>
            <button
              type="button"
              data-testid="api-key-guide-open-vault-btn"
              onClick={openKeyVaultSettings}
              className="shrink-0 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
            >
              Configure Key
            </button>
          </div>
        )}
        {messages.length === 0 && (
          <div className="px-1 py-4 text-[var(--text-secondary)] md:py-5">
            <div className="mb-2 flex items-center gap-2.5">
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                aria-hidden="true"
                className="shrink-0 text-[var(--accent)]"
              >
                <rect
                  x="2"
                  y="3"
                  width="20"
                  height="18"
                  rx="4"
                  stroke="currentColor"
                  strokeOpacity="0.45"
                  strokeWidth="1.4"
                />
                <path
                  d="M6.5 9.5l3 2.5-3 2.5M12 14.5h4.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M17.5 6.5l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5.5-1.2z"
                  fill="currentColor"
                  fillOpacity="0.85"
                />
              </svg>
              <span className="font-sans text-[15px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)]">
                AI Compiler Copilot
              </span>
            </div>
            <p className="max-w-[38ch] text-[13.5px] leading-[1.6] text-[var(--text-secondary)]">
              Inspect C++23 semantics, trace diagnostics, or request hash-verified diff edits.
              Context chips below scope what gets attached.
            </p>

            {/* Quiet Prompt-Starter Hints (Direct Engineering Cues) */}
            <div className="mt-4 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {emptyPromptHints.map((hint) => (
                <button
                  key={hint}
                  type="button"
                  onClick={() => {
                    setPrompt(hint);
                    composerInputRef.current?.focus();
                  }}
                  className="flex w-full items-center justify-between gap-2 py-2 text-left text-[12.5px] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                >
                  <span className="truncate">{hint}</span>
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-60" strokeWidth={1.75} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          const thoughtOpen = expandedThoughts[msg.id] ?? Boolean(msg.isStreaming && msg.thought);

          return (
            <div
              key={msg.id}
              data-testid={`ai-msg-${msg.role}`}
              className={
                isUser
                  ? 'v3-msg-enter rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5'
                  : `v3-msg-enter border-l-2 py-1 pl-3 pr-0.5 ${
                      msg.isStreaming
                        ? 'border-l-[var(--accent)]'
                        : 'border-l-[var(--border-subtle)]'
                    }`
              }
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)]">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {isUser ? 'You' : 'Assistant'}
                  </span>
                  {!isUser && msg.isStreaming && (
                    <span className="inline-flex items-center gap-1 font-sans text-[12px] text-[var(--accent)]">
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} aria-hidden="true" />
                      <span>Streaming</span>
                    </span>
                  )}
                </div>
                {msg.contextLabels && msg.contextLabels.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1">
                    {msg.contextLabels.map((lbl) => (
                      <span
                        key={lbl}
                        className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-sans text-[11.5px] leading-none text-[var(--text-secondary)]"
                      >
                        {lbl}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Quiet Hairline Thinking Accordion */}
              {!isUser && msg.thought && (
                <div className="mb-2 border-l-2 border-l-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] pl-2.5">
                  <button
                    type="button"
                    data-testid="ai-thinking-toggle"
                    aria-expanded={thoughtOpen}
                    onClick={() =>
                      setExpandedThoughts((prev) => ({
                        ...prev,
                        [msg.id]: !thoughtOpen,
                      }))
                    }
                    className="flex w-full items-center gap-1.5 py-1 text-left font-sans text-[12px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    {thoughtOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span>{msg.isStreaming ? 'Thinking...' : 'Thought Process'}</span>
                  </button>
                  {thoughtOpen && (
                    <pre className="mt-1 max-h-40 overflow-y-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))] px-2.5 py-2 font-mono text-[11.5px] leading-[1.5] text-[var(--text-muted)] whitespace-pre-wrap">
                      {msg.thought}
                    </pre>
                  )}
                </div>
              )}

              {/* Collapsible Agent Repair Trace Timeline */}
              {!isUser && msg.agentTrace && msg.agentTrace.length > 0 && (
                <AgentTraceTimeline
                  steps={msg.agentTrace}
                  verifiedRepair={msg.verifiedRepair}
                  isStreaming={msg.isStreaming}
                />
              )}

              <MarkdownMessageBody
                content={msg.content}
                onJumpToLine={onJumpToLine}
                onJumpToDocumentPage={onJumpToDocumentPage}
                onInsertSnippet={onInsertSnippet}
              />

              {/* 1-Click Import Banner when /tests emits structured JSON test cases */}
              {!isUser &&
                !msg.isStreaming &&
                onImportTestCases &&
                (() => {
                  const detectedCases = parseGeneratedTestCases(msg.content);
                  if (detectedCases.length === 0) return null;
                  const importedCount = importedTestMsgIds[msg.id];
                  return (
                    <div
                      data-testid="ai-generated-tests-card"
                      className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                        <FlaskConical
                          className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                        <span className="font-mono tabular-nums text-[var(--text-primary)]">
                          {detectedCases.length}
                        </span>
                        <span className="truncate">
                          test {detectedCases.length === 1 ? 'case' : 'cases'} ready to import
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid="ai-add-test-cases-btn"
                        onClick={() => {
                          onImportTestCases(detectedCases);
                          setImportedTestMsgIds((prev) => ({
                            ...prev,
                            [msg.id]: detectedCases.length,
                          }));
                        }}
                        className="v3-run-btn inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] md:h-7 md:min-h-0"
                      >
                        {importedCount ? (
                          <>
                            <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                            <span>Added to Test Cases</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                            <span>Add to Test Cases</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })()}

              {msg.isStreaming &&
                !msg.content &&
                !msg.thought &&
                !(msg.agentTrace && msg.agentTrace.length > 0) && (
                  <div className="flex items-center gap-1.5 py-1 font-mono text-[12px] text-[var(--text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
                    <span>Streaming response...</span>
                  </div>
                )}

              {msg.error && (
                <div className="mt-2 rounded-[6px] border border-[color-mix(in_srgb,var(--status-error)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)] px-2.5 py-1.5 text-xs text-[var(--status-error)]">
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
            className="flex items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--status-warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-2 text-xs text-[var(--status-warning)]"
          >
            <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="tabular-nums">
              Rate limited — retry in {formatCountdown(ai.rateLimitRetrySeconds)}
            </span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Pinned Tactile Composer Dock */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 md:px-3 md:py-2.5">
        {/* Document Grounding Chips Row (shown ONLY when documents exist or are active) */}
        {showDocumentGrounding && (
          <div
            data-testid="ai-doc-grounding-row"
            className="mb-1.5 flex flex-wrap items-center gap-1.5"
          >
            {activeDocument && (
              <div
                className={`inline-flex min-h-[44px] max-w-full shrink-0 items-center gap-1 rounded-md border px-2 font-sans text-[12px] font-medium transition-colors md:h-[26px] md:min-h-0 ${
                  effectiveIncludeActiveDoc
                    ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <button
                  type="button"
                  data-testid="ctx-pill-active-doc"
                  aria-pressed={effectiveIncludeActiveDoc}
                  onClick={() => ai.setIncludeActiveDocument?.(!effectiveIncludeActiveDoc)}
                  title={`Toggle active reader document (${activeDocument.title}, page ${activeDocument.currentPage})`}
                  className="inline-flex min-w-0 items-center gap-1.5"
                >
                  <FileText className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="max-w-[140px] truncate">{activeDocument.title}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums opacity-85">
                    · p.{activeDocument.currentPage}
                  </span>
                </button>
                {pinnedDocIds.includes(activeDocument.docId) && ai.unpinDocument && (
                  <button
                    type="button"
                    data-testid={`ctx-unpin-doc-${activeDocument.docId}`}
                    aria-label={`Unpin ${activeDocument.title}`}
                    onClick={() => void ai.unpinDocument?.(activeDocument.docId)}
                    className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] hover:bg-[var(--bg-hover)]"
                  >
                    <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {pinnedDocIds
              .filter((docId) => docId !== activeDocument?.docId)
              .map((docId) => {
                const docMeta = availableDocuments.find((d) => d.id === docId);
                const label = docMeta?.name ?? docId;
                return (
                  <span
                    key={docId}
                    data-testid={`ctx-pinned-doc-${docId}`}
                    className="inline-flex min-h-[44px] max-w-[175px] shrink-0 items-center gap-1 rounded-md border border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] bg-[var(--accent-subtle)] px-2 font-sans text-[12px] font-medium text-[var(--accent)] md:h-[26px] md:min-h-0"
                  >
                    <Pin className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span className="truncate">{label}</span>
                    {ai.unpinDocument && (
                      <button
                        type="button"
                        data-testid={`ctx-unpin-doc-${docId}`}
                        aria-label={`Unpin ${label}`}
                        onClick={() => void ai.unpinDocument?.(docId)}
                        className="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] hover:bg-[var(--bg-hover)]"
                      >
                        <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                  </span>
                );
              })}

            {availableDocuments.length > 0 && ai.togglePinDocument && (
              <div ref={docPickerRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="ctx-add-doc-btn"
                  aria-haspopup="listbox"
                  aria-expanded={docPickerOpen}
                  onClick={() => setDocPickerOpen((prev) => !prev)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-sans text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:h-[26px] md:min-h-0"
                >
                  <Plus className="h-3 w-3 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  <span>Doc</span>
                </button>

                {docPickerOpen && (
                  <div
                    role="listbox"
                    aria-label="Pin documents to chat"
                    data-testid="ctx-doc-picker-popover"
                    className="absolute bottom-full left-0 z-50 mb-1.5 max-h-64 w-64 overflow-y-auto rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 shadow-sm"
                  >
                    <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                      <span>Pin workspace documents</span>
                      <span className="font-mono tabular-nums">
                        {pinnedDocIds.length}/{MAX_PINNED_DOCS_PER_THREAD}
                      </span>
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {availableDocuments.map((doc) => {
                        const isPinned = pinnedDocIds.includes(doc.id);
                        const atLimit =
                          !isPinned && pinnedDocIds.length >= MAX_PINNED_DOCS_PER_THREAD;
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            role="option"
                            aria-selected={isPinned}
                            disabled={atLimit}
                            data-testid={`ctx-doc-option-${doc.id}`}
                            onClick={() => void ai.togglePinDocument?.(doc.id)}
                            className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-md border px-2 py-1 text-left text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-45 md:min-h-[28px] ${
                              isPinned
                                ? 'border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] bg-[var(--accent-subtle)] font-medium text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <FileText
                                className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span className="truncate">{doc.name}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {doc.pageCount ? (
                                <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                                  {doc.pageCount}p
                                </span>
                              ) : null}
                              {isPinned && (
                                <Check
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                                  strokeWidth={2}
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {hasDocumentContextActive && (
              <span
                data-testid="ctx-doc-token-meter"
                title={
                  docContextPagesLabel
                    ? `Document grounding coverage: ${docContextPagesLabel}`
                    : 'Estimated document context tokens'
                }
                className="ml-auto inline-flex h-[24px] shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[11px] tabular-nums text-[var(--text-muted)]"
              >
                ~{formatCompactTokenCount(docContextTokens)} /{' '}
                {formatCompactTokenCount(docContextBudget)} tok
              </span>
            )}
          </div>
        )}

        {/* Context Chips (44px hit height on mobile, crisp 26px chips on desktop) */}
        <div className="mb-2 flex flex-nowrap items-center gap-1.5 overflow-x-auto md:flex-wrap">
          {activeFile && (
            <button
              type="button"
              data-testid="ctx-pill-file"
              aria-pressed={effectiveIncludeFile}
              onClick={toggleIncludeCode}
              className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors md:h-[26px] md:min-h-0 md:px-2 ${
                effectiveIncludeFile
                  ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              @{activeFile.name}
            </button>
          )}
          {selection && (
            <button
              type="button"
              data-testid="ctx-pill-selection"
              aria-pressed={includeSelection}
              onClick={() => setIncludeSelection((p) => !p)}
              className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium tabular-nums transition-colors md:h-[26px] md:min-h-0 md:px-2 ${
                includeSelection
                  ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              + Selection (L{selection.startLine}–{selection.endLine})
            </button>
          )}
          <button
            type="button"
            data-testid="ctx-pill-errors"
            aria-pressed={includeDiagnostics}
            onClick={() => setIncludeDiagnostics((p) => !p)}
            className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium tabular-nums transition-colors md:h-[26px] md:min-h-0 md:px-2 ${
              includeDiagnostics
                ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            + Errors ({diagnosticCount})
          </button>
          {terminalOutput.trim().length > 0 && (
            <button
              type="button"
              data-testid="ctx-pill-terminal"
              aria-pressed={includeTerminal}
              onClick={() => setIncludeTerminal((p) => !p)}
              className={`min-h-[44px] shrink-0 rounded-[6px] border px-2.5 font-sans text-[12px] font-medium transition-colors md:h-[26px] md:min-h-0 md:px-2 ${
                includeTerminal
                  ? 'border-[color-mix(in_srgb,var(--accent)_45%,var(--border-subtle))] bg-[var(--accent-subtle)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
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
                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-sans text-[11.5px] text-[var(--text-secondary)]"
              >
                <span className="max-w-[120px] truncate">{att.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center hover:text-[var(--text-primary)] md:min-h-0 md:min-w-0"
                  onClick={() => {
                    setAttachments((prev) => prev.filter((_, i) => i !== idx));
                    if (attachmentError) setAttachmentError(null);
                  }}
                >
                  <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {attachmentError && (
          <div
            role="alert"
            data-testid="ai-attachment-error"
            className="mb-2 flex items-center justify-between gap-2 rounded-[6px] border border-[color-mix(in_srgb,var(--status-error)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_10%,transparent)] px-2.5 py-1 text-[12px] text-[var(--status-error)]"
          >
            <span className="min-w-0 flex-1 break-words">{attachmentError}</span>
            <button
              type="button"
              aria-label="Dismiss attachment warning"
              onClick={() => setAttachmentError(null)}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center opacity-80 hover:opacity-100 md:h-5 md:w-5 md:min-h-0 md:min-w-0"
            >
              <X className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Clear confirmation status */}
        {clearNotice && (
          <div
            role="status"
            aria-live="polite"
            data-testid="ai-clear-notice"
            className="mb-2 flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]"
          >
            <Check className="h-3 w-3 shrink-0 text-[var(--status-success)]" strokeWidth={2} aria-hidden="true" />
            <span>{clearNotice}</span>
          </div>
        )}

        {/* Auto-Fix Agent Optional Test Stdin / Expected Output Row */}
        {agentMode === 'agent_repair' && (
          <div className="mb-2">
            {isCppOrCFile ? (
              <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <button
                  type="button"
                  data-testid="agent-io-toggle"
                  aria-expanded={agentConfigOpen}
                  onClick={() => setAgentConfigOpen((prev) => !prev)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] md:min-h-0"
                >
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                    <SlidersHorizontal className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>Test Stdin / Expected Output (optional)</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(agentStdin.length > 0 || agentExpectedOutput.length > 0) && (
                      <span className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 py-0.5 font-mono text-[11px] leading-none text-[var(--accent)]">
                        Configured
                      </span>
                    )}
                    {agentConfigOpen ? (
                      <ChevronDown className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </div>
                </button>
                {agentConfigOpen && (
                  <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 sm:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        Test Stdin
                      </span>
                      <textarea
                        rows={2}
                        data-testid="agent-stdin-input"
                        value={agentStdin}
                        onChange={(e) => setAgentStdin(e.target.value)}
                        placeholder="Optional stdin..."
                        className="w-full resize-none rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))] px-2 py-1 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        Expected Output
                      </span>
                      <textarea
                        rows={2}
                        data-testid="agent-expected-output-input"
                        value={agentExpectedOutput}
                        onChange={(e) => setAgentExpectedOutput(e.target.value)}
                        placeholder="Optional expected stdout..."
                        className="w-full resize-none rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-editor,var(--bg-canvas))] px-2 py-1 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                  </div>
                )}
              </div>
            ) : (
              <div
                data-testid="agent-cpp-only-notice"
                className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--text-muted)]"
              >
                Auto-Fix Agent requires an active C or C++ file (.cpp / .c).
              </div>
            )}
          </div>
        )}

        {/* Composer Input Box: crisp 1px strong frame, compact single-row on mobile */}
        <div
          className={`v3-composer-box relative rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-editor,var(--bg-canvas))] ${
            isMobile ? 'flex flex-col gap-1 p-1.5' : 'flex flex-col gap-1.5 p-2.5'
          }`}
        >
          {slashSuggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Slash commands"
              data-testid="ai-slash-menu"
              className="v3-glass-popover v3-panel-enter mb-1 flex flex-col gap-0.5 rounded-[10px] p-1"
            >
              {slashSuggestions.map((cmd, idx) => {
                const selected = idx === slashActiveIndex;
                return (
                  <button
                    key={cmd.command}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-testid={`ai-slash-option-${cmd.command.slice(1)}`}
                    onMouseEnter={() => setSlashActiveIndex(idx)}
                    onClick={() => handleSelectSlashSuggestion(cmd, 'activate')}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[12px] transition-colors md:min-h-0 ${
                      selected
                        ? 'v3-active-pill'
                        : 'border-transparent hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span className="shrink-0 font-mono font-medium text-[var(--accent)]">
                      {cmd.usage ?? cmd.command}
                    </span>
                    <span className="truncate text-[var(--text-muted)]">{cmd.description}</span>
                  </button>
                );
              })}
              <div className="hidden items-center justify-between border-t border-[var(--border-subtle)] px-2 pt-1 font-mono text-[10.5px] text-[var(--text-muted)] md:flex">
                <span>↑↓ select · Tab complete · Enter run</span>
                <span>Esc dismiss</span>
              </div>
            </div>
          )}

          <div className={isMobile ? 'flex items-end gap-1.5' : 'flex flex-col gap-1.5'}>
            {isMobile && (
              <div className="flex shrink-0 items-center">
                <button
                  type="button"
                  title="Attach image, PDF, or source file"
                  aria-label="Attach file"
                  onClick={() => fileInputRef.current?.click()}
                  className="vesper-icon-ghost inline-flex h-[44px] w-[44px] items-center justify-center"
                >
                  <Paperclip className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            )}

            <textarea
              ref={composerInputRef}
              rows={isMobile ? 1 : 2}
              data-testid="ai-composer-input"
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setSlashDismissedPrompt(null);
              }}
              onKeyDown={(e) => {
                if (slashSuggestions.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashActiveIndex((prev) => (prev + 1) % slashSuggestions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashActiveIndex(
                      (prev) => (prev - 1 + slashSuggestions.length) % slashSuggestions.length
                    );
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setSlashDismissedPrompt(prompt);
                    return;
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const chosen = slashSuggestions[slashActiveIndex] ?? slashSuggestions[0];
                    if (chosen) handleSelectSlashSuggestion(chosen, 'complete');
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const chosen = slashSuggestions[slashActiveIndex] ?? slashSuggestions[0];
                    if (chosen) handleSelectSlashSuggestion(chosen, 'activate');
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                agentMode === 'agent_repair'
                  ? isMobile
                    ? 'Repair goal or /commands...'
                    : 'Optional repair goal (or type / for commands, Enter to auto-fix)...'
                  : agentMode === 'socratic_tutor'
                    ? explanationLanguage === 'km'
                      ? 'សួរសំណួរអំពីកូដរបស់អ្នក...'
                      : isMobile
                        ? 'Ask for a hint or /...'
                        : 'Ask for a hint or type / for commands (/explain, /tests, /complexity)...'
                    : isMobile
                      ? 'Ask AI or /commands...'
                      : 'Ask AI, describe an edit, or type / for commands (/explain, /fix, /tests)...'
              }
              className={`w-full resize-none bg-transparent font-sans text-[16px] leading-[1.45] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-[13.5px] md:leading-[1.55] ${
                isMobile ? 'max-h-28 min-h-[44px] min-w-0 flex-1 py-2.5' : 'max-h-32'
              }`}
            />

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.md,.cpp,.cc,.h,.hpp,.c,.py,.js,.ts,.sql,.html"
              className="hidden"
              onChange={handleAttachFiles}
            />

            <div className={isMobile ? 'flex shrink-0 items-center' : 'flex items-center justify-between pt-0.5'}>
              {!isMobile && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Attach image, PDF, or source file"
                    aria-label="Attach file"
                    onClick={() => fileInputRef.current?.click()}
                    className="vesper-icon-ghost inline-flex h-7 w-7 items-center justify-center"
                  >
                    <Paperclip className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2">
                {!isMobile && !ai.isStreaming && (
                  <span className="hidden select-none font-sans text-[12px] text-[var(--text-muted)] sm:inline">
                    Enter ↵
                  </span>
                )}

                {ai.isStreaming ? (
                  <button
                    type="button"
                    data-testid="ai-stop-btn"
                    onClick={ai.stopStream}
                    className={`v3-run-btn v3-run-btn-active inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--status-error)] bg-[var(--status-error)] text-[12.5px] font-medium text-[var(--accent-fg)] ${
                      isMobile ? 'h-[44px] min-w-[44px] px-3' : 'h-7 px-3'
                    }`}
                  >
                    <Square className="h-3 w-3 fill-current" strokeWidth={1.75} aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="ai-send-btn"
                    disabled={agentMode === 'agent_repair' ? !isCppOrCFile : !prompt.trim()}
                    onClick={() => void handleSend()}
                    aria-label={agentMode === 'agent_repair' ? 'Auto-Fix' : 'Send'}
                    className={`v3-run-btn inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] text-[12.5px] font-semibold text-[var(--accent-fg)] disabled:cursor-not-allowed disabled:opacity-45 ${
                      isMobile ? 'h-[44px] min-w-[44px] px-3' : 'h-7 px-3'
                    }`}
                  >
                    {agentMode === 'agent_repair' ? (
                      <Wrench className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                    )}
                    <span className={isMobile && agentMode !== 'agent_repair' ? 'sr-only' : ''}>
                      {agentMode === 'agent_repair' ? 'Auto-Fix' : 'Send'}
                    </span>
                  </button>
                )}
              </div>
            </div>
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
