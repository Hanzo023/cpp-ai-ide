import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeConversationHistory } from '@shared/aiPrompts';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  normalizeGeminiModel,
} from '@shared/geminiModels';
import { applySearchReplacePatch, computeSha256 } from '@shared/searchReplace';
import type {
  AIAttachment,
  AIContextEnvelope,
  AIStreamRequest,
  AdminUnlockStatusResponse,
  AgentMode,
  AgentRepairRequest,
  AgentTraceStep,
  AiTaskIntent,
  CapabilitiesResponse,
  ChatMessage,
  ChatThread,
  CompilerDiagnostic,
  DocumentCachedSummary,
  DocumentContextExcerpt,
  DocumentTextIndex,
  EditorSelectionRange,
  ExplanationLanguage,
  ForeignSyntaxDiagnostic,
  ProposedPatch,
  SupportedLanguageId,
  WatchdogAlert,
  WorkspaceFile,
} from '@shared/types';
import * as apiClient from '@/services/apiClient';
import { ApiHttpError } from '@/services/apiClient';
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  formatCoveredPageLabel,
  selectDocumentContextChunks,
} from '@/services/documentIndexService';
import * as idbStore from '@/storage/idbStore';
import type {
  AISettings,
  AdminKeyLockState,
  RunAgentRepairOptions,
  SendMessageOptions,
  UseAiAssistantResult,
} from '@/types/workbench';

const AI_SETTINGS_KEY = 'cpp_studio_ai_settings';
export const MAX_PINNED_DOCS_PER_THREAD = 3;
const MAX_PERSISTED_ATTACHMENT_BASE64_CHARS = 64_000;

const WATCHDOG_SKIP_LANGUAGES = new Set<SupportedLanguageId>([
  'markdown',
  'json',
  'yaml',
  'xml',
  'ini',
]);

const CODE_IDENTIFIER_STOPWORDS = new Set([
  'auto', 'bool', 'break', 'case', 'catch', 'char', 'class', 'const', 'continue',
  'default', 'delete', 'double', 'else', 'enum', 'false', 'float', 'for', 'friend',
  'goto', 'include', 'inline', 'int', 'long', 'main', 'namespace', 'new', 'nullptr',
  'private', 'protected', 'public', 'return', 'short', 'signed', 'sizeof', 'static',
  'std', 'string', 'struct', 'switch', 'template', 'this', 'throw', 'true', 'try',
  'typedef', 'typename', 'unsigned', 'using', 'vector', 'virtual', 'void', 'while',
  'cout', 'cin', 'endl', 'printf', 'scanf', 'def', 'import', 'from', 'function',
  'let', 'var', 'async', 'await', 'export',
]);

export type AiSlashCommandName =
  | '/clear'
  | '/explain'
  | '/fix'
  | '/tests'
  | '/complexity'
  | '/convert'
  | '/summarize'
  | '/check-spec'
  | '/implement';

export interface AiSlashCommand {
  command: AiSlashCommandName;
  usage?: string;
  description: string;
  takesArgs?: boolean;
}

export const AI_SLASH_COMMANDS: readonly AiSlashCommand[] = [
  { command: '/clear', description: 'Clear active chat messages' },
  { command: '/explain', description: 'Explain selected code or active file step by step' },
  {
    command: '/fix',
    description: 'Diagnose and fix compiler/runtime errors (or Auto-Fix C/C++)',
  },
  {
    command: '/tests',
    description: 'Generate 4–6 edge-case test cases as importable JSON',
  },
  {
    command: '/complexity',
    description: 'Analyze time & space Big-O complexity and bottlenecks',
  },
  {
    command: '/convert',
    usage: '/convert <lang>',
    description: 'Convert active file to another language (e.g. /convert python)',
    takesArgs: true,
  },
  {
    command: '/summarize',
    description: 'Summarize active or pinned document with page citations',
  },
  {
    command: '/check-spec',
    description: 'Audit active code against pinned document specification',
  },
  {
    command: '/implement',
    usage: '/implement <requirement>',
    description: 'Implement a requirement from attached PDF into active code',
    takesArgs: true,
  },
] as const;

export interface ParsedSlashCommand {
  command: AiSlashCommandName;
  args: string;
}

export interface SlashCommandExpansionContext {
  fileName?: string;
  language?: SupportedLanguageId;
  selection?: EditorSelectionRange;
  diagnosticsCount?: number;
  terminalOutput?: string;
  preferAutoFix?: boolean;
  activeDocTitle?: string;
  hasDocuments?: boolean;
}

export type SlashCommandAction =
  | { kind: 'clear' }
  | { kind: 'agent_repair'; userGoal: string }
  | {
      kind: 'prompt';
      command: Exclude<AiSlashCommandName, '/clear'>;
      displayPrompt: string;
      expandedPrompt: string;
      includeFile: boolean;
      includeDiagnostics: boolean;
      includeTerminal: boolean;
      includeDocument?: boolean;
      taskIntent?: AiTaskIntent;
      cacheSummary?: boolean;
    };

const CONVERT_LANGUAGE_ALIASES: Record<string, string> = {
  py: 'Python',
  python: 'Python',
  python3: 'Python',
  cpp: 'C++',
  'c++': 'C++',
  cxx: 'C++',
  c: 'C',
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  rs: 'Rust',
  rust: 'Rust',
  go: 'Go',
  golang: 'Go',
  java: 'Java',
  cs: 'C#',
  csharp: 'C#',
  'c#': 'C#',
  pseudo: 'Pseudocode',
  pseudocode: 'Pseudocode',
  sql: 'SQL',
};

export function isClearSlashCommand(input: string): boolean {
  return input.trim().toLowerCase() === '/clear';
}

export function matchSlashCommands(input: string): readonly AiSlashCommand[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/') || /\s/.test(trimmed)) return [];
  const token = trimmed.toLowerCase();
  return AI_SLASH_COMMANDS.filter((cmd) => cmd.command.startsWith(token));
}

export function parseSlashCommand(input: string): ParsedSlashCommand | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;

  const firstSpace = trimmed.search(/\s/);
  const rawCmd = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase();
  const args = firstSpace === -1 ? '' : trimmed.slice(firstSpace).trim();

  const matched = AI_SLASH_COMMANDS.find((entry) => entry.command === rawCmd);
  if (!matched) return null;

  // Keep /clear strict: trailing arguments should not accidentally wipe the thread
  if (matched.command === '/clear' && args.length > 0) {
    return null;
  }

  return { command: matched.command, args };
}

export function resolveConvertTargetLanguage(
  rawArg: string,
  currentLanguage?: SupportedLanguageId
): string {
  const firstToken = rawArg.trim().split(/\s+/)[0] ?? '';
  if (firstToken) {
    const normalized = CONVERT_LANGUAGE_ALIASES[firstToken.toLowerCase()];
    return normalized ?? firstToken;
  }
  return currentLanguage === 'cpp' || currentLanguage === 'c' ? 'Python' : 'C++';
}

export function expandSlashCommand(
  input: string,
  context: SlashCommandExpansionContext = {}
): SlashCommandAction | null {
  const parsed = parseSlashCommand(input);
  if (!parsed) return null;

  const fileLabel = context.fileName?.trim() || 'the active file';
  const langLabel = context.language ?? 'cpp';
  const extraNote = parsed.args ? `\n\nAdditional focus from user: ${parsed.args}` : '';

  switch (parsed.command) {
    case '/clear':
      return { kind: 'clear' };

    case '/explain': {
      const targetDesc = context.selection
        ? `lines ${context.selection.startLine}–${context.selection.endLine} in ${fileLabel}`
        : fileLabel;
      return {
        kind: 'prompt',
        command: '/explain',
        displayPrompt: parsed.args ? `/explain ${parsed.args}` : '/explain',
        expandedPrompt:
          `Explain ${targetDesc} step by step. Break down the control flow, key variables/invariants, ` +
          `edge cases, and reference specific lines using [Line X] anchors.${extraNote}`,
        includeFile: true,
        includeDiagnostics: false,
        includeTerminal: false,
      };
    }

    case '/fix': {
      const isCppOrC = langLabel === 'cpp' || langLabel === 'c';
      const userGoal = parsed.args
        ? `Diagnose and fix ${fileLabel}: ${parsed.args}`
        : `Diagnose and fix current compiler and runtime errors in ${fileLabel}.`;
      if (isCppOrC && context.preferAutoFix) {
        return {
          kind: 'agent_repair',
          userGoal,
        };
      }
      return {
        kind: 'prompt',
        command: '/fix',
        displayPrompt: parsed.args ? `/fix ${parsed.args}` : '/fix',
        expandedPrompt:
          `Diagnose and fix all current compiler diagnostics and runtime errors in ${fileLabel} (${langLabel}). ` +
          `Explain the root cause concisely with [Line X] references and propose a minimal SEARCH/REPLACE patch.${extraNote}`,
        includeFile: true,
        includeDiagnostics: true,
        includeTerminal: true,
      };
    }

    case '/tests':
      return {
        kind: 'prompt',
        command: '/tests',
        displayPrompt: parsed.args ? `/tests ${parsed.args}` : '/tests',
        expandedPrompt:
          `Generate 4 to 6 high-value test cases for ${fileLabel} (${langLabel}) covering: ` +
          `typical input, boundary conditions, empty or minimal input, large/stress values, and tricky edge cases. ` +
          `Output a single fenced \`\`\`json code block containing ONLY a valid JSON array with exact keys:\n` +
          `[{"name": "Short case name", "stdin": "exact stdin (empty string if none)", "expectedStdout": "exact expected stdout"}]\n` +
          `Double-check every expectedStdout against the intended specification, then briefly list what each case verifies.${extraNote}`,
        includeFile: true,
        includeDiagnostics: false,
        includeTerminal: false,
      };

    case '/complexity':
      return {
        kind: 'prompt',
        command: '/complexity',
        displayPrompt: parsed.args ? `/complexity ${parsed.args}` : '/complexity',
        expandedPrompt:
          `Analyze the Time Complexity (best, average, and worst-case Big-O) and Space Complexity ` +
          `(auxiliary memory + recursion stack) of ${fileLabel} (${langLabel}). ` +
          `Pinpoint concrete performance bottlenecks using [Line X] references and suggest practical optimizations with trade-offs.${extraNote}`,
        includeFile: true,
        includeDiagnostics: false,
        includeTerminal: false,
      };

    case '/convert': {
      const targetLang = resolveConvertTargetLanguage(parsed.args, context.language);
      const restNotes = parsed.args.trim().split(/\s+/).slice(1).join(' ');
      const extraConvertNote = restNotes ? `\n\nAdditional conversion requirements: ${restNotes}` : '';
      return {
        kind: 'prompt',
        command: '/convert',
        displayPrompt: `/convert ${parsed.args || targetLang.toLowerCase()}`,
        expandedPrompt:
          `Convert ${fileLabel} from ${langLabel} to idiomatic ${targetLang}. ` +
          `Preserve exact I/O behavior and edge-case semantics, include the complete converted code in a fenced code block, ` +
          `and briefly note any important language differences (types, memory, standard library).${extraConvertNote}`,
        includeFile: true,
        includeDiagnostics: false,
        includeTerminal: false,
      };
    }

    case '/summarize': {
      const docLabel = context.activeDocTitle?.trim()
        ? `"${context.activeDocTitle.trim()}"`
        : 'the attached document(s)';
      return {
        kind: 'prompt',
        command: '/summarize',
        displayPrompt: parsed.args ? `/summarize ${parsed.args}` : '/summarize',
        expandedPrompt:
          `Produce a concise, structured technical summary of ${docLabel}. ` +
          `Highlight the core objectives, key definitions/formulas, constraints, and required deliverables. ` +
          `Cite exact page anchors using [p.X] (or [docTitle p.X] when multiple documents are attached) for every key point, ` +
          `and explicitly note which pages were covered if the document is partially retrieved.${extraNote}`,
        includeFile: false,
        includeDiagnostics: false,
        includeTerminal: false,
        includeDocument: true,
        taskIntent: 'doc_qa',
        cacheSummary: true,
      };
    }

    case '/check-spec': {
      const docLabel = context.activeDocTitle?.trim()
        ? `"${context.activeDocTitle.trim()}"`
        : 'the attached specification document(s)';
      return {
        kind: 'prompt',
        command: '/check-spec',
        displayPrompt: parsed.args ? `/check-spec ${parsed.args}` : '/check-spec',
        expandedPrompt:
          `Audit ${fileLabel} (${langLabel}) against every requirement, input/output constraint, complexity bound, and edge case in ${docLabel}. ` +
          `List compliant items and any gaps or discrepancies citing [p.X] from the specification alongside [Line Y] in ${fileLabel}. ` +
          `If fixes are needed, propose minimal exact SEARCH/REPLACE blocks targeting ${fileLabel}.${extraNote}`,
        includeFile: true,
        includeDiagnostics: true,
        includeTerminal: false,
        includeDocument: true,
        taskIntent: 'code_vs_doc',
      };
    }

    case '/implement': {
      const docLabel = context.activeDocTitle?.trim()
        ? `"${context.activeDocTitle.trim()}"`
        : 'the attached document(s)';
      const focus = parsed.args
        ? `the requirement "${parsed.args}"`
        : 'the primary algorithm/requirement described in the retrieved sections';
      return {
        kind: 'prompt',
        command: '/implement',
        displayPrompt: parsed.args ? `/implement ${parsed.args}` : '/implement',
        expandedPrompt:
          `Implement ${focus} from ${docLabel} into ${fileLabel} (${langLabel}). ` +
          `Cite the governing specification details with [p.X] and apply the changes via exact SEARCH/REPLACE blocks targeting ${fileLabel}. ` +
          `State clearly if any required detail is missing from the retrieved document pages.`,
        includeFile: true,
        includeDiagnostics: false,
        includeTerminal: false,
        includeDocument: true,
        taskIntent: 'code_vs_doc',
      };
    }
  }
}

export function clearThreadMessages(thread: ChatThread, now = Date.now()): ChatThread {
  return {
    ...thread,
    messages: [],
    updatedAt: now,
  };
}

const DEFAULT_AI_SETTINGS: AISettings = {
  provider: 'gemini',
  model: DEFAULT_GEMINI_CHAT_MODEL,
  thinkingLevel: 'auto',
  agentMode: 'chat',
  explanationLanguage: 'en',
  keySource: 'env',
  modelCustomized: false,
  watchdogEnabled: true,
};

function isValidAgentMode(value: unknown): value is AgentMode {
  return value === 'chat' || value === 'agent_repair' || value === 'socratic_tutor';
}

function isValidExplanationLanguage(value: unknown): value is ExplanationLanguage {
  return value === 'en' || value === 'km';
}

function readAiSettings(): AISettings {
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (!raw) return DEFAULT_AI_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AISettings>;
    const merged: AISettings = {
      ...DEFAULT_AI_SETTINGS,
      ...parsed,
      provider: 'gemini',
      keySource: 'env',
      thinkingLevel: 'auto',
      customEndpoint: undefined,
      model: normalizeGeminiModel(parsed.model),
      agentMode: isValidAgentMode(parsed.agentMode)
        ? parsed.agentMode
        : DEFAULT_AI_SETTINGS.agentMode,
      explanationLanguage: isValidExplanationLanguage(parsed.explanationLanguage)
        ? parsed.explanationLanguage
        : DEFAULT_AI_SETTINGS.explanationLanguage,
    };
    return merged;
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `id_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildNumberedCodeWindow(code: string, cursorLine: number): {
  totalLines: number;
  numberedCodeWindow: string;
} {
  const lines = code.split(/\r?\n/);
  const totalLines = lines.length;

  if (totalLines <= 400) {
    return {
      totalLines,
      numberedCodeWindow: lines.map((line, i) => `${i + 1} | ${line}`).join('\n'),
    };
  }

  // Keep header lines 1..25 plus a generous window around the active cursor line
  const headerEnd = 25;
  const windowStart = Math.max(headerEnd + 1, cursorLine - 160);
  const windowEnd = Math.min(totalLines, cursorLine + 160);

  const chunks: string[] = [];
  for (let i = 0; i < headerEnd; i += 1) {
    chunks.push(`${i + 1} | ${lines[i]}`);
  }
  if (windowStart > headerEnd + 1) {
    chunks.push(`... (${windowStart - headerEnd - 1} lines omitted) ...`);
  }
  for (let i = windowStart - 1; i < windowEnd; i += 1) {
    chunks.push(`${i + 1} | ${lines[i]}`);
  }
  if (windowEnd < totalLines) {
    chunks.push(`... (${totalLines - windowEnd} trailing lines omitted) ...`);
  }

  return {
    totalLines,
    numberedCodeWindow: chunks.join('\n'),
  };
}

function extractCodeIdentifiers(code: string): string[] {
  if (!code) return [];
  const counts = new Map<string, number>();
  const regex = /\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g;
  for (let m = regex.exec(code); m !== null; m = regex.exec(code)) {
    const ident = m[0];
    const lowered = ident.toLowerCase();
    if (CODE_IDENTIFIER_STOPWORDS.has(lowered)) continue;
    counts.set(ident, (counts.get(ident) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 40)
    .map(([ident]) => ident);
}

function sanitizeAttachmentForPersistence(att: AIAttachment): AIAttachment {
  const isPdf =
    att.mimeType.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(att.name);
  if (isPdf || att.dataBase64.length > MAX_PERSISTED_ATTACHMENT_BASE64_CHARS) {
    return {
      name: att.name,
      mimeType: att.mimeType,
      dataBase64: '',
      ...(att.textPreview ? { textPreview: att.textPreview.slice(0, 2000) } : {}),
    };
  }
  return att;
}

export function sanitizeThreadForPersistence(thread: ChatThread): ChatThread {
  return {
    ...thread,
    messages: thread.messages.map((msg) => {
      if (!msg.attachments || msg.attachments.length === 0) return msg;
      return {
        ...msg,
        attachments: msg.attachments.map(sanitizeAttachmentForPersistence),
      };
    }),
  };
}

export interface ActiveDocumentContextInput {
  docId: string;
  title: string;
  currentPage: number;
  selection?: { page: number; text: string } | null;
}

export type DocumentSelectionAction = 'explain' | 'check_code' | 'extract_tests';

export interface DocumentSelectionPayload {
  docId: string;
  title: string;
  page: number;
  text: string;
}

export interface ExtendedSendMessageOptions extends SendMessageOptions {
  includeDocument?: boolean;
  taskIntent?: AiTaskIntent;
  selectionQuote?: { docId: string; page: number; text: string };
  extraDocIds?: string[];
  cacheSummaryForDocId?: string;
}

export interface UseAiAssistantDocumentControls {
  pinnedDocIds: string[];
  pinDocument: (docId: string) => Promise<void>;
  unpinDocument: (docId: string) => Promise<void>;
  togglePinDocument: (docId: string) => Promise<void>;
  includeActiveCode: boolean;
  setIncludeActiveCode: (include: boolean) => void;
  includeActiveDocument: boolean;
  setIncludeActiveDocument: (include: boolean) => void;
  docContextTokens: number;
  docContextBudget: number;
  docContextPagesLabel: string;
  hasActiveDocuments: boolean;
  askAboutDocumentSelection: (
    action: DocumentSelectionAction,
    payload: DocumentSelectionPayload
  ) => Promise<void>;
}

export interface UseAiAssistantExtendedResult
  extends Omit<UseAiAssistantResult, 'sendMessage'>,
    UseAiAssistantDocumentControls {
  sendMessage: (text: string, options?: ExtendedSendMessageOptions) => Promise<void>;
}

export interface UseAiAssistantOptions {
  activeFile: WorkspaceFile | null;
  files: WorkspaceFile[];
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics: ForeignSyntaxDiagnostic[];
  cursorLine: number;
  selection?: EditorSelectionRange;
  terminalOutput?: string;
  capabilities?: CapabilitiesResponse | null;
  onAdminKeyLockChange?: (lock: AdminKeyLockState) => void;
  updateFileContent: (id: string, content: string) => void;
  applyEditorPatch?: (
    fileName: string,
    updatedContent: string,
    startLine?: number,
    endLine?: number
  ) => boolean;
  documentIndexes?: DocumentTextIndex[];
  activeDocument?: ActiveDocumentContextInput | null;
  appMode?: 'lab' | 'code';
  onSaveCachedDocumentSummary?: (
    docId: string,
    summary: DocumentCachedSummary
  ) => void;
}

export function useAiAssistant({
  activeFile,
  files,
  diagnostics,
  foreignDiagnostics,
  cursorLine,
  selection,
  terminalOutput,
  capabilities = null,
  onAdminKeyLockChange,
  updateFileContent,
  applyEditorPatch,
  documentIndexes = [],
  activeDocument = null,
  appMode = 'code',
  onSaveCachedDocumentSummary,
}: UseAiAssistantOptions): UseAiAssistantExtendedResult {
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [watchdogAlert, setWatchdogAlert] = useState<WatchdogAlert | null>(null);
  const [watchdogStatus, setWatchdogStatus] = useState<
    'idle' | 'checking' | 'clean' | 'alert'
  >('idle');
  const [rateLimitRetrySeconds, setRateLimitRetrySeconds] = useState<number | null>(null);
  const [adminKeyLock, setAdminKeyLock] = useState<AdminKeyLockState | null>(
    capabilities?.adminKeyLock ?? null
  );
  const [settings, setSettings] = useState<AISettings>(readAiSettings);
  const [pendingPinnedDocIds, setPendingPinnedDocIds] = useState<string[]>([]);
  const [includeActiveCode, setIncludeActiveCode] = useState<boolean>(true);
  const [includeActiveDocument, setIncludeActiveDocument] = useState<boolean>(true);

  const appModeRef = useRef<'lab' | 'code'>(appMode);
  appModeRef.current = appMode;
  const pendingPinnedDocIdsRef = useRef<string[]>(pendingPinnedDocIds);
  pendingPinnedDocIdsRef.current = pendingPinnedDocIds;
  const includeActiveCodeRef = useRef<boolean>(includeActiveCode);
  includeActiveCodeRef.current = includeActiveCode;
  const includeActiveDocumentRef = useRef<boolean>(includeActiveDocument);
  includeActiveDocumentRef.current = includeActiveDocument;
  const documentIndexesRef = useRef<DocumentTextIndex[]>(documentIndexes);
  documentIndexesRef.current = documentIndexes;
  const activeDocumentRef = useRef<ActiveDocumentContextInput | null>(activeDocument);
  activeDocumentRef.current = activeDocument;
  const onSaveCachedDocumentSummaryRef = useRef(onSaveCachedDocumentSummary);
  onSaveCachedDocumentSummaryRef.current = onSaveCachedDocumentSummary;

  const streamAbortRef = useRef<AbortController | null>(null);
  const streamingThreadIdRef = useRef<string | null>(null);
  const deletedThreadIdsRef = useRef<Set<string>>(new Set());
  const watchdogAbortRef = useRef<AbortController | null>(null);
  const lastWatchdogKeyRef = useRef<string>('');
  const cursorLineRef = useRef<number>(cursorLine);
  cursorLineRef.current = cursorLine;
  const diagnosticsRef = useRef(diagnostics);
  diagnosticsRef.current = diagnostics;
  const mountedRef = useRef(true);
  const threadsRef = useRef<ChatThread[]>(threads);
  threadsRef.current = threads;
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const settingsRef = useRef<AISettings>(settings);
  settingsRef.current = settings;
  const runAgentRepairRef = useRef<((options?: RunAgentRepairOptions) => Promise<void>) | null>(
    null
  );

  // Load persisted threads from IndexedDB on mount
  useEffect(() => {
    let mounted = true;
    void idbStore.getAllThreads().then((loaded) => {
      if (!mounted) return;
      // Avoid overwriting threads created or cleared before initial IDB load resolved
      if (threadsRef.current.length > 0) return;
      const filtered = loaded.filter((t) => !deletedThreadIdsRef.current.has(t.id));
      threadsRef.current = filtered;
      setThreads(filtered);
      if (filtered.length > 0) {
        setActiveThreadId((prev) => {
          const next = prev ?? filtered[0].id;
          activeThreadIdRef.current = next;
          return next;
        });
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // Sync adminKeyLock from capabilities probe
  useEffect(() => {
    if (capabilities?.adminKeyLock) {
      setAdminKeyLock(capabilities.adminKeyLock);
    } else if (capabilities === null) {
      setAdminKeyLock(null);
    }
  }, [capabilities]);

  const markAdminKeyLocked = useCallback(() => {
    setAdminKeyLock((prev) => {
      const nextLock: AdminKeyLockState = {
        required: true,
        unlocked: false,
        ...(prev?.publicFreeGemini ? { publicFreeGemini: true } : {}),
      };
      onAdminKeyLockChange?.(nextLock);
      return nextLock;
    });
  }, [onAdminKeyLockChange]);

  const unlockAdminKey = useCallback(
    async (password: string): Promise<AdminUnlockStatusResponse> => {
      const res = await apiClient.unlockAdminKey(password);
      const nextLock: AdminKeyLockState = {
        required: res.required,
        unlocked: res.unlocked,
        ...(adminKeyLock?.publicFreeGemini ? { publicFreeGemini: true } : {}),
      };
      if (mountedRef.current) {
        setAdminKeyLock(nextLock);
      }
      onAdminKeyLockChange?.(nextLock);
      return res;
    },
    [adminKeyLock?.publicFreeGemini, onAdminKeyLockChange]
  );

  const lockAdminKey = useCallback(async (): Promise<AdminUnlockStatusResponse> => {
    const res = await apiClient.lockAdminKey();
    const nextLock: AdminKeyLockState = {
      required: res.required,
      unlocked: res.unlocked,
      ...(adminKeyLock?.publicFreeGemini ? { publicFreeGemini: true } : {}),
    };
    if (mountedRef.current) {
      setAdminKeyLock(nextLock);
    }
    onAdminKeyLockChange?.(nextLock);
    return res;
  }, [adminKeyLock?.publicFreeGemini, onAdminKeyLockChange]);

  // Sync backend URL override if set in settings
  useEffect(() => {
    if (settings.backendUrl !== undefined) {
      apiClient.setConfiguredBackendUrl(settings.backendUrl);
    }
  }, [settings.backendUrl]);

  // Sync default Gemini model from server .env unless the user picked a custom model
  useEffect(() => {
    const rawEnvModel = capabilities?.aiDefaults?.geminiModel?.trim();
    if (!rawEnvModel) return;
    const envModel = normalizeGeminiModel(rawEnvModel);
    if (settings.provider !== 'gemini' || settings.keySource === 'vault' || settings.modelCustomized) {
      return;
    }
    if (settings.model !== envModel) {
      setSettings((prev) => {
        if (prev.provider !== 'gemini' || prev.keySource === 'vault' || prev.modelCustomized) {
          return prev;
        }
        const next = { ...prev, model: envModel };
        try {
          localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });
    }
  }, [
    capabilities?.aiDefaults?.geminiModel,
    settings.keySource,
    settings.model,
    settings.modelCustomized,
    settings.provider,
  ]);

  // 429 countdown ticker
  useEffect(() => {
    if (rateLimitRetrySeconds === null || rateLimitRetrySeconds <= 0) return;
    const timer = setInterval(() => {
      setRateLimitRetrySeconds((prev) => {
        if (prev === null || prev <= 1) return null;
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [rateLimitRetrySeconds]);

  const updateSettings = useCallback((partial: Partial<AISettings>) => {
    const safeAgentMode =
      appModeRef.current === 'lab' && partial.agentMode === 'agent_repair'
        ? 'chat'
        : partial.agentMode;
    const sanitizedPartial: Partial<AISettings> = {
      ...partial,
      ...(safeAgentMode !== undefined ? { agentMode: safeAgentMode } : {}),
      provider: 'gemini',
      keySource: 'env',
      thinkingLevel: 'auto',
      ...(partial.model !== undefined ? { model: normalizeGeminiModel(partial.model) } : {}),
    };
    const optimisticNext = { ...settingsRef.current, ...sanitizedPartial };
    settingsRef.current = optimisticNext;
    setSettings((prev) => {
      const next = { ...prev, ...sanitizedPartial };
      settingsRef.current = next;
      try {
        localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      if (partial.backendUrl !== undefined) {
        apiClient.setConfiguredBackendUrl(partial.backendUrl);
      }
      return next;
    });
  }, []);

  // Auto-fallback from C++ Auto-Fix to Chat whenever entering Research Lab
  useEffect(() => {
    if (appMode === 'lab' && settingsRef.current.agentMode === 'agent_repair') {
      updateSettings({ agentMode: 'chat' });
    }
  }, [appMode, updateSettings]);

  const persistThread = useCallback(async (thread: ChatThread) => {
    await idbStore.saveThread(sanitizeThreadForPersistence(thread));
  }, []);

  const createThread = useCallback(async (): Promise<ChatThread> => {
    const now = Date.now();
    const isLabMode = appModeRef.current === 'lab';
    const initialPinned = pendingPinnedDocIdsRef.current.slice(0, MAX_PINNED_DOCS_PER_THREAD);
    const thread: ChatThread = {
      id: createUuid(),
      title: isLabMode
        ? activeDocumentRef.current
          ? `${activeDocumentRef.current.title} Session`
          : 'Research Chat'
        : activeFile
          ? `${activeFile.name} Session`
          : activeDocumentRef.current
            ? `${activeDocumentRef.current.title} Session`
            : 'New Chat',
      createdAt: now,
      updatedAt: now,
      activeFileName: isLabMode ? undefined : activeFile?.name,
      ...(initialPinned.length > 0 ? { pinnedDocIds: initialPinned } : {}),
      messages: [],
    };
    await persistThread(thread);
    const nextThreads = [thread, ...threadsRef.current];
    threadsRef.current = nextThreads;
    activeThreadIdRef.current = thread.id;
    setThreads(nextThreads);
    setActiveThreadId(thread.id);
    return thread;
  }, [activeFile, persistThread]);

  const selectThread = useCallback((id: string) => {
    activeThreadIdRef.current = id;
    setActiveThreadId(id);
  }, []);

  const renameThread = useCallback(async (id: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const target = threadsRef.current.find((t) => t.id === id);
    if (!target) return;
    const updated: ChatThread = { ...target, title: trimmed, updatedAt: Date.now() };
    await persistThread(updated);
    const nextThreads = threadsRef.current.map((t) => (t.id === id ? updated : t));
    threadsRef.current = nextThreads;
    setThreads(nextThreads);
  }, [persistThread]);

  const updateActiveThreadPinnedDocIds = useCallback(
    async (updater: (current: string[]) => string[]) => {
      const targetId = activeThreadIdRef.current;
      const target = targetId
        ? threadsRef.current.find((t) => t.id === targetId) ?? null
        : null;

      if (!target) {
        const next = Array.from(new Set(updater(pendingPinnedDocIdsRef.current))).slice(
          0,
          MAX_PINNED_DOCS_PER_THREAD
        );
        pendingPinnedDocIdsRef.current = next;
        setPendingPinnedDocIds(next);
        return;
      }

      const nextPinned = Array.from(new Set(updater(target.pinnedDocIds ?? []))).slice(
        0,
        MAX_PINNED_DOCS_PER_THREAD
      );
      const updated: ChatThread = {
        ...target,
        pinnedDocIds: nextPinned,
        updatedAt: Date.now(),
      };
      const nextThreads = threadsRef.current.map((t) =>
        t.id === target.id ? updated : t
      );
      threadsRef.current = nextThreads;
      if (mountedRef.current) {
        setThreads(nextThreads);
      }
      await persistThread(updated);
    },
    [persistThread]
  );

  const pinDocument = useCallback(
    async (docId: string) => {
      if (!docId) return;
      await updateActiveThreadPinnedDocIds((current) => {
        if (current.includes(docId) || current.length >= MAX_PINNED_DOCS_PER_THREAD) {
          return current;
        }
        return [...current, docId];
      });
    },
    [updateActiveThreadPinnedDocIds]
  );

  const unpinDocument = useCallback(
    async (docId: string) => {
      if (!docId) return;
      await updateActiveThreadPinnedDocIds((current) =>
        current.filter((id) => id !== docId)
      );
    },
    [updateActiveThreadPinnedDocIds]
  );

  const togglePinDocument = useCallback(
    async (docId: string) => {
      if (!docId) return;
      await updateActiveThreadPinnedDocIds((current) => {
        if (current.includes(docId)) {
          return current.filter((id) => id !== docId);
        }
        if (current.length >= MAX_PINNED_DOCS_PER_THREAD) {
          return current;
        }
        return [...current, docId];
      });
    },
    [updateActiveThreadPinnedDocIds]
  );

  const stopStream = useCallback(() => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    streamingThreadIdRef.current = null;
    if (mountedRef.current) {
      setIsStreaming(false);
    }
  }, []);

  const clearActiveThread = useCallback(async () => {
    // Cancel any in-flight stream before clearing so chunks cannot repopulate messages
    stopStream();
    const targetId = activeThreadIdRef.current;
    if (!targetId) return;
    const target = threadsRef.current.find((t) => t.id === targetId);
    if (!target) return;
    const cleared = clearThreadMessages(target);
    const nextThreads = threadsRef.current.map((t) => (t.id === targetId ? cleared : t));
    threadsRef.current = nextThreads;
    if (mountedRef.current) {
      setThreads(nextThreads);
    }
    await persistThread(cleared);
  }, [persistThread, stopStream]);

  const deleteThread = useCallback(
    async (id: string) => {
      if (streamingThreadIdRef.current === id || activeThreadIdRef.current === id) {
        stopStream();
      }
      deletedThreadIdsRef.current.add(id);
      const remaining = threadsRef.current.filter((t) => t.id !== id);
      threadsRef.current = remaining;
      if (mountedRef.current) {
        setThreads(remaining);
      }
      if (activeThreadIdRef.current === id) {
        const nextActive = remaining[0]?.id ?? null;
        activeThreadIdRef.current = nextActive;
        if (mountedRef.current) {
          setActiveThreadId(nextActive);
        }
      }
      await idbStore.deleteThread(id);
    },
    [stopStream]
  );

  const mutateThreadMessage = useCallback(
    (
      threadId: string,
      messageId: string,
      updater: (msg: ChatMessage) => ChatMessage,
      persist = false
    ) => {
      if (deletedThreadIdsRef.current.has(threadId)) return;
      let modifiedThread: ChatThread | null = null;
      const nextThreads = threadsRef.current.map((t) => {
        if (t.id !== threadId) return t;
        // Skip writes if the message was already removed (e.g., via /clear)
        if (!t.messages.some((m) => m.id === messageId)) return t;
        modifiedThread = {
          ...t,
          updatedAt: Date.now(),
          messages: t.messages.map((m) => (m.id === messageId ? updater(m) : m)),
        };
        return modifiedThread;
      });
      if (!modifiedThread) return;
      threadsRef.current = nextThreads;
      if (mountedRef.current) {
        setThreads(nextThreads);
      }
      if (persist && !deletedThreadIdsRef.current.has(threadId)) {
        void persistThread(modifiedThread);
      }
    },
    [persistThread]
  );

  const sendMessage = useCallback(
    async (text: string, options: ExtendedSendMessageOptions = {}) => {
      const trimmed = text.trim();
      const isLabMode = appModeRef.current === 'lab';
      const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';
      const effectiveSelection = isLabMode ? undefined : (options.selection ?? selection);
      const currentActiveDoc = activeDocumentRef.current;
      const currentIndexes = documentIndexesRef.current;
      const existingThread =
        threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ?? null;
      const currentPinnedIds = existingThread
        ? (existingThread.pinnedDocIds ?? [])
        : pendingPinnedDocIdsRef.current;
      const hasAnyGroundedDoc = Boolean(
        (includeActiveDocumentRef.current && currentActiveDoc) ||
          currentPinnedIds.length > 0 ||
          options.selectionQuote ||
          (options.extraDocIds && options.extraDocIds.length > 0)
      );

      const slashAction = expandSlashCommand(trimmed, {
        fileName: isLabMode ? undefined : activeFile?.name,
        language: isLabMode ? undefined : activeFile?.language,
        selection: effectiveSelection,
        diagnosticsCount: isLabMode ? 0 : diagnostics.length,
        terminalOutput: isLabMode ? undefined : (options.terminalOutput ?? terminalOutput),
        preferAutoFix:
          !isLabMode &&
          backendOnline &&
          activeFile !== null &&
          (activeFile.language === 'cpp' || activeFile.language === 'c'),
        activeDocTitle:
          currentActiveDoc?.title ??
          currentIndexes.find((idx) => currentPinnedIds.includes(idx.docId))?.title,
        hasDocuments: hasAnyGroundedDoc,
      });

      if (slashAction?.kind === 'clear' || isClearSlashCommand(trimmed)) {
        await clearActiveThread();
        return;
      }

      if (slashAction?.kind === 'agent_repair' && !isLabMode) {
        if (runAgentRepairRef.current) {
          await runAgentRepairRef.current({ userGoal: slashAction.userGoal });
          return;
        }
      }

      if (!trimmed && (!options.attachments || options.attachments.length === 0)) return;

      const displayText =
        slashAction?.kind === 'prompt' ? slashAction.displayPrompt : trimmed;
      const llmPromptText =
        slashAction?.kind === 'prompt' ? slashAction.expandedPrompt : trimmed;

      stopStream();

      const controller = new AbortController();
      streamAbortRef.current = controller;

      let targetThread =
        threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ?? null;
      if (!targetThread) {
        targetThread = await createThread();
      }
      if (!mountedRef.current || controller.signal.aborted) return;
      const threadId = targetThread.id;
      streamingThreadIdRef.current = threadId;

      const shouldIncludeDoc =
        slashAction?.kind === 'prompt' && slashAction.includeDocument !== undefined
          ? slashAction.includeDocument
          : options.includeDocument !== false;

      // Resolve active + pinned document indexes for BM25/viewport chunk selection
      const targetDocIdList: string[] = [];
      if (shouldIncludeDoc) {
        if (options.selectionQuote?.docId) {
          targetDocIdList.push(options.selectionQuote.docId);
        }
        if (includeActiveDocumentRef.current && currentActiveDoc?.docId) {
          targetDocIdList.push(currentActiveDoc.docId);
        }
        for (const pid of targetThread.pinnedDocIds ?? []) {
          targetDocIdList.push(pid);
        }
        for (const extraId of options.extraDocIds ?? []) {
          targetDocIdList.push(extraId);
        }
      }
      const uniqueDocIds = Array.from(new Set(targetDocIdList));
      const indexById = new Map(currentIndexes.map((idx) => [idx.docId, idx]));
      const resolvedDocIndexes = uniqueDocIds
        .map((id) => indexById.get(id))
        .filter((idx): idx is DocumentTextIndex => Boolean(idx));

      // Strict mode isolation: Research Lab never auto-attaches Code Studio files unless explicitly requested
      const effectiveIncludeCode = isLabMode
        ? options.includeFile === true && Boolean(activeFile)
        : slashAction?.kind === 'prompt'
          ? slashAction.includeFile && Boolean(activeFile)
          : options.includeFile !== undefined
            ? options.includeFile && Boolean(activeFile)
            : includeActiveCodeRef.current && Boolean(activeFile);

      const includeDiagnostics =
        !isLabMode &&
        effectiveIncludeCode &&
        (slashAction?.kind === 'prompt'
          ? slashAction.includeDiagnostics
          : options.includeDiagnostics !== false);
      const includeTerminal =
        !isLabMode &&
        effectiveIncludeCode &&
        (slashAction?.kind === 'prompt' ? slashAction.includeTerminal : true);

      const code = effectiveIncludeCode && activeFile ? activeFile.content : '';
      const baseHash =
        effectiveIncludeCode && activeFile ? await computeSha256(activeFile.content) : '';
      if (!mountedRef.current || controller.signal.aborted) return;
      const { totalLines, numberedCodeWindow } = effectiveIncludeCode
        ? buildNumberedCodeWindow(code, cursorLine)
        : { totalLines: 0, numberedCodeWindow: '' };

      // Select document chunks right before sending
      const activeSelectionQuote =
        options.selectionQuote ??
        (currentActiveDoc?.selection?.text?.trim()
          ? {
              docId: currentActiveDoc.docId,
              page: currentActiveDoc.selection.page,
              text: currentActiveDoc.selection.text,
            }
          : undefined);

      let selectedDocSources: DocumentContextExcerpt[] = [];
      if (resolvedDocIndexes.length > 0) {
        selectedDocSources = selectDocumentContextChunks({
          indexes: resolvedDocIndexes,
          query: llmPromptText,
          activeCodeIdentifiers: effectiveIncludeCode
            ? extractCodeIdentifiers(code)
            : undefined,
          activeDocViewport:
            currentActiveDoc && resolvedDocIndexes.some((d) => d.docId === currentActiveDoc.docId)
              ? { docId: currentActiveDoc.docId, page: currentActiveDoc.currentPage }
              : undefined,
          selectionQuote: activeSelectionQuote,
          maxTotalTokens: DEFAULT_MAX_CONTEXT_TOKENS,
        });
      }

      const resolvedTaskIntent: AiTaskIntent =
        options.taskIntent ??
        (isLabMode && !effectiveIncludeCode
          ? 'doc_qa'
          : (slashAction?.kind === 'prompt' ? slashAction.taskIntent : undefined) ??
            (selectedDocSources.length > 0
              ? effectiveIncludeCode
                ? 'code_vs_doc'
                : 'doc_qa'
              : 'code_chat'));

      const contextLabels: string[] = [];
      if (slashAction?.kind === 'prompt') {
        contextLabels.push(slashAction.command);
      }
      if (effectiveIncludeCode && activeFile) contextLabels.push(`@${activeFile.name}`);
      if (
        effectiveIncludeCode &&
        effectiveSelection &&
        (options.selection || slashAction?.kind === 'prompt')
      ) {
        contextLabels.push(
          `L${effectiveSelection.startLine}-${effectiveSelection.endLine}`
        );
      }
      if (includeDiagnostics && diagnostics.length > 0) {
        contextLabels.push(`${diagnostics.length} diagnostics`);
      }
      for (const docSrc of selectedDocSources) {
        const pageSuffix = docSrc.coveredPageLabel ? ` (${docSrc.coveredPageLabel})` : '';
        contextLabels.push(`${docSrc.title}${pageSuffix}`);
      }

      const context: AIContextEnvelope = {
        fileName: effectiveIncludeCode ? (activeFile?.name ?? 'untitled.cpp') : '',
        baseHash,
        totalLines,
        cursorLine: effectiveIncludeCode ? cursorLine : 1,
        selectionRange: effectiveIncludeCode
          ? (options.selection ?? (slashAction?.kind === 'prompt' ? effectiveSelection : undefined))
          : undefined,
        activeLanguage: effectiveIncludeCode ? (activeFile?.language ?? 'cpp') : 'markdown',
        diagnostics: includeDiagnostics ? diagnostics : [],
        foreignDiagnostics: includeDiagnostics ? foreignDiagnostics : [],
        numberedCodeWindow,
        attachedFiles: options.extraFiles,
        terminalOutput: includeTerminal ? (options.terminalOutput ?? terminalOutput) : undefined,
        includeActiveCode: effectiveIncludeCode,
        ...(selectedDocSources.length > 0 ? { documentSources: selectedDocSources } : {}),
      };

      const userMsg: ChatMessage = {
        id: createUuid(),
        role: 'user',
        content: displayText,
        attachments: options.attachments,
        contextLabels,
        timestamp: Date.now(),
      };

      const assistantMsgId = createUuid();
      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        thought: '',
        patches: [],
        timestamp: Date.now(),
        isStreaming: true,
      };

      const isFirstMessage = targetThread.messages.length === 0;
      const updatedTitle = isFirstMessage
        ? displayText.slice(0, 48) || targetThread.title
        : targetThread.title;

      const nextMessages = [...targetThread.messages, userMsg, assistantPlaceholder];
      const seededThread: ChatThread = {
        ...targetThread,
        title: updatedTitle,
        updatedAt: Date.now(),
        activeFileName: isLabMode
          ? targetThread.activeFileName
          : (activeFile?.name ?? targetThread.activeFileName),
        messages: nextMessages,
      };

      const nextThreads = threadsRef.current.map((t) =>
        t.id === threadId ? seededThread : t
      );
      threadsRef.current = nextThreads;
      setThreads(nextThreads);
      await persistThread(seededThread);
      if (!mountedRef.current || controller.signal.aborted) return;

      setIsStreaming(true);
      setRateLimitRetrySeconds(null);

      let accumulatedAssistantText = '';
      let streamHadError = false;
      const shouldCacheSummary =
        Boolean(options.cacheSummaryForDocId) ||
        (slashAction?.kind === 'prompt' && Boolean(slashAction.cacheSummary));
      const summaryTargetExcerpt =
        (options.cacheSummaryForDocId
          ? selectedDocSources.find((d) => d.docId === options.cacheSummaryForDocId)
          : undefined) ??
        (currentActiveDoc
          ? selectedDocSources.find((d) => d.docId === currentActiveDoc.docId)
          : undefined) ??
        selectedDocSources[0];

      try {
        const activeSettings = settingsRef.current;
        if (!mountedRef.current || controller.signal.aborted) return;

        // Strip attachments from all older history turns and bound history length/size
        const historyTurns = sanitizeConversationHistory([
          ...targetThread.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          {
            role: userMsg.role,
            content: llmPromptText,
            attachments: userMsg.attachments,
          },
        ]);

        const streamReq: AIStreamRequest = {
          provider: 'gemini',
          model: normalizeGeminiModel(activeSettings.model),
          thinkingLevel: 'auto',
          agentMode: activeSettings.agentMode,
          explanationLanguage: activeSettings.explanationLanguage,
          taskIntent: resolvedTaskIntent,
          messages: historyTurns,
          context,
        };

        if (!backendOnline) {
          throw new Error(
            'Backend AI server is offline. Start the local server or configure a Backend Server URL in Settings → General.'
          );
        }
        const streamSource = apiClient.streamAiResponse(streamReq, null, controller.signal);

        for await (const event of streamSource) {
          if (controller.signal.aborted) break;

          switch (event.type) {
            case 'thought':
              mutateThreadMessage(threadId, assistantMsgId, (msg) => ({
                ...msg,
                thought: (msg.thought ?? '') + event.delta,
              }));
              break;
            case 'text':
              accumulatedAssistantText += event.delta;
              mutateThreadMessage(threadId, assistantMsgId, (msg) => ({
                ...msg,
                content: msg.content + event.delta,
              }));
              break;
            case 'patch': {
              if (resolvedTaskIntent === 'doc_qa') {
                break;
              }
              const incomingPatch: ProposedPatch = {
                ...event.patch,
                baseHash: event.patch.baseHash || baseHash,
                fileName: event.patch.fileName || context.fileName,
                status: event.patch.status || 'pending',
              };
              mutateThreadMessage(threadId, assistantMsgId, (msg) => ({
                ...msg,
                patches: [...(msg.patches ?? []), incomingPatch],
              }));
              break;
            }
            case 'error':
              streamHadError = true;
              if (event.code === 'RATE_LIMIT') {
                setRateLimitRetrySeconds(event.retryAfterSeconds ?? 15);
              }
              if (event.code === 'ADMIN_KEY_LOCKED') {
                markAdminKeyLocked();
              }
              mutateThreadMessage(
                threadId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  isStreaming: false,
                  error: event.message,
                }),
                true
              );
              break;
            case 'done':
              if (
                shouldCacheSummary &&
                !streamHadError &&
                summaryTargetExcerpt &&
                accumulatedAssistantText.trim() &&
                onSaveCachedDocumentSummaryRef.current
              ) {
                onSaveCachedDocumentSummaryRef.current(summaryTargetExcerpt.docId, {
                  text: accumulatedAssistantText.trim(),
                  coveredPages:
                    summaryTargetExcerpt.coveredPageLabel ||
                    formatCoveredPageLabel(
                      summaryTargetExcerpt.chunks,
                      summaryTargetExcerpt.totalPages
                    ),
                  model: event.model || activeSettings.model,
                  generatedAt: Date.now(),
                });
              }
              mutateThreadMessage(
                threadId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  isStreaming: false,
                  usage: event.usage,
                }),
                true
              );
              break;
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          if (err instanceof ApiHttpError && err.status === 429) {
            setRateLimitRetrySeconds(err.retryAfterSeconds ?? 15);
          }
          if (err instanceof ApiHttpError && err.code === 'ADMIN_KEY_LOCKED') {
            markAdminKeyLocked();
          }
          const errMessage = err instanceof Error ? err.message : String(err);
          mutateThreadMessage(
            threadId,
            assistantMsgId,
            (msg) => ({
              ...msg,
              isStreaming: false,
              error: errMessage,
            }),
            true
          );
        } else {
          mutateThreadMessage(
            threadId,
            assistantMsgId,
            (msg) => ({ ...msg, isStreaming: false }),
            true
          );
        }
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
          streamingThreadIdRef.current = null;
        }
        if (mountedRef.current && streamAbortRef.current === null) {
          setIsStreaming(false);
        }
        // Only finalize if this thread still exists and still contains the streaming placeholder
        if (!deletedThreadIdsRef.current.has(threadId)) {
          const finalThread = threadsRef.current.find((t) => t.id === threadId);
          if (
            finalThread?.messages.some((m) => m.id === assistantMsgId && m.isStreaming)
          ) {
            const cleaned: ChatThread = {
              ...finalThread,
              messages: finalThread.messages.map((m) =>
                m.id === assistantMsgId && m.isStreaming ? { ...m, isStreaming: false } : m
              ),
            };
            void persistThread(cleaned);
          }
        }
      }
    },
    [
      activeFile,
      capabilities,
      clearActiveThread,
      createThread,
      cursorLine,
      diagnostics,
      foreignDiagnostics,
      markAdminKeyLocked,
      mutateThreadMessage,
      persistThread,
      selection,
      stopStream,
      terminalOutput,
    ]
  );

  const runAgentRepair = useCallback(
    async (options: RunAgentRepairOptions = {}) => {
      stopStream();

      const controller = new AbortController();
      streamAbortRef.current = controller;

      let targetThread =
        threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ?? null;
      if (!targetThread) {
        targetThread = await createThread();
      }
      if (!mountedRef.current || controller.signal.aborted) return;
      const threadId = targetThread.id;
      streamingThreadIdRef.current = threadId;

      const trimmedGoal = options.userGoal?.trim() ?? '';
      const isCppOrC =
        activeFile !== null && (activeFile.language === 'cpp' || activeFile.language === 'c');

      const contextLabels: string[] = [];
      if (activeFile) contextLabels.push(`@${activeFile.name}`);
      contextLabels.push('Auto-Fix Agent');
      if (options.stdin && options.stdin.length > 0) contextLabels.push('+ stdin');
      if (options.expectedOutput !== undefined && options.expectedOutput.length > 0) {
        contextLabels.push('+ expected output');
      }

      const userMsg: ChatMessage = {
        id: createUuid(),
        role: 'user',
        content:
          trimmedGoal ||
          `Auto-fix and verify ${activeFile?.name ?? 'current file'} with GCC + Sandbox`,
        contextLabels,
        timestamp: Date.now(),
      };

      const assistantMsgId = createUuid();
      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        patches: [],
        agentTrace: [],
        timestamp: Date.now(),
        isStreaming: isCppOrC,
        error: isCppOrC
          ? undefined
          : 'Auto-Fix Agent only supports C and C++ files. Select a .cpp or .c file to run compiler-verified repair.',
      };

      const isFirstMessage = targetThread.messages.length === 0;
      const updatedTitle = isFirstMessage
        ? (trimmedGoal || `Auto-Fix ${activeFile?.name ?? 'C++'}`).slice(0, 48)
        : targetThread.title;

      const seededThread: ChatThread = {
        ...targetThread,
        title: updatedTitle,
        updatedAt: Date.now(),
        activeFileName: activeFile?.name ?? targetThread.activeFileName,
        messages: [...targetThread.messages, userMsg, assistantPlaceholder],
      };

      const nextThreads = threadsRef.current.map((t) =>
        t.id === threadId ? seededThread : t
      );
      threadsRef.current = nextThreads;
      setThreads(nextThreads);
      await persistThread(seededThread);
      if (!isCppOrC || !activeFile) {
        streamAbortRef.current = null;
        streamingThreadIdRef.current = null;
        return;
      }
      if (!mountedRef.current || controller.signal.aborted) return;

      const baseHash = await computeSha256(activeFile.content);
      if (!mountedRef.current || controller.signal.aborted) return;

      setIsStreaming(true);
      setRateLimitRetrySeconds(null);

      try {
        const backendOnline =
          capabilities !== null && capabilities.hostingMode !== 'browser-only';
        if (!backendOnline) {
          throw new Error(
            'Auto-Fix Agent requires the backend GCC + Sandbox server. Configure a Backend Server URL in Settings → AI & Connection.'
          );
        }

        if (!mountedRef.current || controller.signal.aborted) return;

        const repairReq: AgentRepairRequest = {
          fileName: activeFile.name,
          code: activeFile.content,
          language: activeFile.language as 'cpp' | 'c',
          stdin: options.stdin,
          expectedOutput: options.expectedOutput,
          userGoal: trimmedGoal || undefined,
          maxIterations: options.maxIterations ?? 4,
          provider: 'gemini',
          model: normalizeGeminiModel(settings.model),
          thinkingLevel: 'auto',
        };

        const upsertTraceStep = (
          existing: AgentTraceStep[] | undefined,
          step: AgentTraceStep
        ): AgentTraceStep[] => {
          const list = existing ?? [];
          const idx = list.findIndex((s) => s.id === step.id);
          if (idx === -1) return [...list, step];
          const copy = list.slice();
          copy[idx] = step;
          return copy;
        };

        for await (const event of apiClient.streamAgentRepair(
          repairReq,
          null,
          controller.signal
        )) {
          if (controller.signal.aborted) break;

          switch (event.type) {
            case 'trace_step':
              mutateThreadMessage(threadId, assistantMsgId, (msg) => ({
                ...msg,
                agentTrace: upsertTraceStep(msg.agentTrace, event.step),
              }));
              break;
            case 'text':
              mutateThreadMessage(threadId, assistantMsgId, (msg) => ({
                ...msg,
                content: msg.content + event.delta,
              }));
              break;
            case 'verified_patch': {
              const incomingPatch: ProposedPatch = {
                ...event.patch,
                baseHash: event.patch.baseHash || baseHash,
                fileName: event.patch.fileName || activeFile.name,
                status: event.patch.status || 'pending',
              };
              mutateThreadMessage(
                threadId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  patches: [...(msg.patches ?? []), incomingPatch],
                  verifiedRepair: {
                    iterationsUsed: event.iterationsUsed,
                    compilePassed: event.compilePassed,
                    runtimePassed: event.runtimePassed,
                  },
                }),
                true
              );
              break;
            }
            case 'error':
              if (event.code === 'RATE_LIMIT') {
                setRateLimitRetrySeconds(15);
              }
              if (event.code === 'ADMIN_KEY_LOCKED') {
                markAdminKeyLocked();
              }
              mutateThreadMessage(
                threadId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  isStreaming: false,
                  error: event.message,
                }),
                true
              );
              break;
            case 'done':
              mutateThreadMessage(
                threadId,
                assistantMsgId,
                (msg) => ({
                  ...msg,
                  isStreaming: false,
                  verifiedRepair:
                    msg.verifiedRepair ??
                    (event.verified
                      ? {
                          iterationsUsed: event.iterationsUsed,
                          compilePassed: true,
                          runtimePassed: true,
                        }
                      : undefined),
                }),
                true
              );
              break;
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          if (err instanceof ApiHttpError && err.status === 429) {
            setRateLimitRetrySeconds(err.retryAfterSeconds ?? 15);
          }
          if (err instanceof ApiHttpError && err.code === 'ADMIN_KEY_LOCKED') {
            markAdminKeyLocked();
          }
          const errMessage = err instanceof Error ? err.message : String(err);
          mutateThreadMessage(
            threadId,
            assistantMsgId,
            (msg) => ({
              ...msg,
              isStreaming: false,
              error: errMessage,
            }),
            true
          );
        } else {
          mutateThreadMessage(
            threadId,
            assistantMsgId,
            (msg) => ({
              ...msg,
              isStreaming: false,
              agentTrace: msg.agentTrace?.map((s) =>
                s.status === 'running'
                  ? { ...s, status: 'failed', summary: `${s.summary} (aborted)` }
                  : s
              ),
            }),
            true
          );
        }
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null;
          streamingThreadIdRef.current = null;
        }
        if (mountedRef.current && streamAbortRef.current === null) {
          setIsStreaming(false);
        }
        if (!deletedThreadIdsRef.current.has(threadId)) {
          const finalThread = threadsRef.current.find((t) => t.id === threadId);
          if (
            finalThread?.messages.some((m) => m.id === assistantMsgId && m.isStreaming)
          ) {
            const cleaned: ChatThread = {
              ...finalThread,
              messages: finalThread.messages.map((m) =>
                m.id === assistantMsgId && m.isStreaming ? { ...m, isStreaming: false } : m
              ),
            };
            void persistThread(cleaned);
          }
        }
      }
    },
    [
      activeFile,
      capabilities,
      createThread,
      markAdminKeyLocked,
      mutateThreadMessage,
      persistThread,
      settings.model,
      stopStream,
    ]
  );
  runAgentRepairRef.current = runAgentRepair;

  const askAboutDocumentSelection = useCallback(
    async (action: DocumentSelectionAction, payload: DocumentSelectionPayload) => {
      const quoted = payload.text.trim().slice(0, 2000);
      if (!quoted) return;

      const cite = `[${payload.title} p.${payload.page}]`;
      const hasCode = Boolean(activeFile);

      if (action === 'explain') {
        await sendMessage(
          `Explain this excerpt from ${cite} clearly, breaking down key concepts, formulas, or constraints and referencing surrounding context with page citations:\n\n> ${quoted}`,
          {
            includeFile: false,
            includeDiagnostics: false,
            includeDocument: true,
            taskIntent: 'doc_qa',
            selectionQuote: {
              docId: payload.docId,
              page: payload.page,
              text: quoted,
            },
          }
        );
        return;
      }

      if (action === 'check_code') {
        await sendMessage(
          `Audit ${activeFile?.name ?? 'the active code'} against this requirement from ${cite}. Cite ${cite} alongside [Line Y] code anchors and propose a minimal SEARCH/REPLACE fix if anything diverges:\n\n> ${quoted}`,
          {
            includeFile: hasCode,
            includeDiagnostics: hasCode,
            includeDocument: true,
            taskIntent: hasCode ? 'code_vs_doc' : 'doc_qa',
            selectionQuote: {
              docId: payload.docId,
              page: payload.page,
              text: quoted,
            },
          }
        );
        return;
      }

      // action === 'extract_tests'
      await sendMessage(
        `Extract 4 to 6 concrete test cases directly from this specification excerpt in ${cite} (including boundary and edge cases). ` +
          `Output a single fenced \`\`\`json code block containing ONLY a valid JSON array with exact keys:\n` +
          `[{"name": "Short case name", "stdin": "exact stdin (empty string if none)", "expectedStdout": "exact expected stdout"}]\n` +
          `Then briefly map each test case back to ${cite}:\n\n> ${quoted}`,
        {
          includeFile: hasCode,
          includeDiagnostics: false,
          includeDocument: true,
          taskIntent: hasCode ? 'code_vs_doc' : 'doc_qa',
          selectionQuote: {
            docId: payload.docId,
            page: payload.page,
            text: quoted,
          },
        }
      );
    },
    [activeFile, sendMessage]
  );

  const triggerConvertWithAi = useCallback(
    async (fromLang: SupportedLanguageId, toLang: SupportedLanguageId) => {
      await sendMessage(
        `Convert the code in ${activeFile?.name ?? 'this file'} from ${fromLang} to idiomatic ${toLang}. Return a SEARCH/REPLACE patch block targeting the full file.`,
        {
          includeFile: true,
          includeDiagnostics: true,
        }
      );
    },
    [activeFile?.name, sendMessage]
  );

  const triggerFixWithAi = useCallback(
    async (diagnostic: CompilerDiagnostic) => {
      const ruleText = diagnostic.ruleId ? ` [${diagnostic.ruleId}]` : '';
      await sendMessage(
        `Fix this ${diagnostic.severity}${ruleText} at line ${diagnostic.line}, column ${diagnostic.column}: ${diagnostic.message}. Propose a minimal SEARCH/REPLACE patch.`,
        {
          includeFile: true,
          includeDiagnostics: true,
        }
      );
    },
    [sendMessage]
  );

  const triggerExplainError = useCallback(
    async (stderrText: string) => {
      await sendMessage(
        `Explain why this runtime/compiler error occurred and suggest a fix if needed:\n\n\`\`\`\n${stderrText.slice(0, 2000)}\n\`\`\``,
        {
          includeFile: true,
          includeDiagnostics: true,
          terminalOutput: stderrText,
        }
      );
    },
    [sendMessage]
  );

  const acceptPatch = useCallback(
    async (
      messageId: string,
      patchId: string
    ): Promise<{ applied: boolean; reason?: string }> => {
      const thread = threadsRef.current.find((t) =>
        t.messages.some((m) => m.id === messageId)
      );
      if (!thread) return { applied: false, reason: 'thread_not_found' };

      const message = thread.messages.find((m) => m.id === messageId);
      const patch = message?.patches?.find((p) => p.id === patchId);
      if (!patch) return { applied: false, reason: 'patch_not_found' };

      const targetFile =
        files.find(
          (f) => f.name === patch.fileName || f.path === patch.fileName
        ) ?? activeFile;

      if (!targetFile) {
        return { applied: false, reason: 'file_not_found' };
      }

      const result = await applySearchReplacePatch(targetFile.content, {
        baseHash: patch.baseHash,
        searchBlock: patch.searchBlock,
        replaceBlock: patch.replaceBlock,
      });

      if (!result.success || result.updatedContent === undefined) {
        if (result.reason === 'hash_mismatch') {
          mutateThreadMessage(
            thread.id,
            messageId,
            (msg) => ({
              ...msg,
              patches: msg.patches?.map((p) =>
                p.id === patchId ? { ...p, status: 'stale' } : p
              ),
            }),
            true
          );
        }
        return { applied: false, reason: result.reason ?? result.error ?? 'apply_failed' };
      }

      let appliedViaEditor = false;
      if (applyEditorPatch) {
        appliedViaEditor = applyEditorPatch(
          targetFile.name,
          result.updatedContent,
          result.startLine,
          result.endLine
        );
      }
      if (!appliedViaEditor) {
        updateFileContent(targetFile.id, result.updatedContent);
      }

      mutateThreadMessage(
        thread.id,
        messageId,
        (msg) => ({
          ...msg,
          patches: msg.patches?.map((p) =>
            p.id === patchId
              ? {
                  ...p,
                  status: 'accepted',
                  startLine: result.startLine ?? p.startLine,
                  endLine: result.endLine ?? p.endLine,
                }
              : p
          ),
        }),
        true
      );

      return { applied: true };
    },
    [activeFile, applyEditorPatch, files, mutateThreadMessage, updateFileContent]
  );

  const rejectPatch = useCallback(
    (messageId: string, patchId: string) => {
      const thread = threadsRef.current.find((t) =>
        t.messages.some((m) => m.id === messageId)
      );
      if (!thread) return;
      mutateThreadMessage(
        thread.id,
        messageId,
        (msg) => ({
          ...msg,
          patches: msg.patches?.map((p) =>
            p.id === patchId ? { ...p, status: 'rejected' } : p
          ),
        }),
        true
      );
    },
    [mutateThreadMessage]
  );

  const dismissWatchdog = useCallback(() => {
    setWatchdogAlert(null);
    setWatchdogStatus('clean');
  }, []);

  // Debounced Watchdog background trap check (deduplicated per code snapshot; no flicker on fast responses)
  const serverProviderKeyReady = Boolean(capabilities?.aiServerKeysConfigured?.[settings.provider]);
  const watchdogBackendOnline =
    capabilities !== null && capabilities.hostingMode !== 'browser-only';
  const watchdogFileId = activeFile?.id ?? null;
  const watchdogFileName = activeFile?.name ?? '';
  const watchdogFileContent = activeFile?.content ?? '';
  const watchdogFileLanguage = activeFile?.language ?? 'cpp';

  const watchdogFileIsNonCompilable =
    !watchdogFileId ||
    WATCHDOG_SKIP_LANGUAGES.has(watchdogFileLanguage) ||
    /\.(?:md|markdown|txt|pdf|docx|png|jpe?g|webp)$/i.test(watchdogFileName);

  useEffect(() => {
    if (appMode === 'lab' || watchdogFileIsNonCompilable) {
      lastWatchdogKeyRef.current = '';
      setWatchdogAlert(null);
      setWatchdogStatus('idle');
      return;
    }

    if (
      !watchdogBackendOnline ||
      !serverProviderKeyReady ||
      !settings.watchdogEnabled ||
      !watchdogFileId ||
      isStreaming ||
      rateLimitRetrySeconds !== null
    ) {
      return;
    }

    if (watchdogFileContent.trim().length < 20) {
      lastWatchdogKeyRef.current = '';
      setWatchdogStatus('idle');
      return;
    }

    const checkKey = `${watchdogFileId}:${watchdogFileLanguage}:gemini:${settings.model}:${watchdogFileContent}`;
    if (lastWatchdogKeyRef.current === checkKey) {
      return;
    }

    let checkingIndicatorTimer: ReturnType<typeof setTimeout> | null = null;

    const timer = setTimeout(() => {
      watchdogAbortRef.current?.abort();
      const controller = new AbortController();
      watchdogAbortRef.current = controller;

      // Only show "Checking" if the request actually takes > 350ms so fast checks never flicker
      checkingIndicatorTimer = setTimeout(() => {
        if (mountedRef.current && !controller.signal.aborted) {
          setWatchdogStatus('checking');
        }
      }, 350);

      void (async () => {
        try {
          const response = await apiClient.requestWatchdog(
            {
              fileName: watchdogFileName,
              code: watchdogFileContent,
              language: watchdogFileLanguage,
              cursorLine: cursorLineRef.current,
              diagnostics: diagnosticsRef.current,
              provider: 'gemini',
              // Let Gemini background watchdog use the fast lite model from server config
              model: undefined,
            },
            null,
            controller.signal
          );

          if (checkingIndicatorTimer !== null) {
            clearTimeout(checkingIndicatorTimer);
            checkingIndicatorTimer = null;
          }

          if (!mountedRef.current || controller.signal.aborted) return;
          lastWatchdogKeyRef.current = checkKey;

          if (response.status === 'alert' && response.alert) {
            setWatchdogAlert(response.alert);
            setWatchdogStatus('alert');
          } else if (response.status === 'clean') {
            setWatchdogAlert(null);
            setWatchdogStatus('clean');
          } else {
            setWatchdogStatus('idle');
          }
        } catch (err) {
          if (checkingIndicatorTimer !== null) {
            clearTimeout(checkingIndicatorTimer);
            checkingIndicatorTimer = null;
          }
          if (err instanceof ApiHttpError && err.code === 'ADMIN_KEY_LOCKED') {
            markAdminKeyLocked();
          }
          if (mountedRef.current && !controller.signal.aborted) {
            lastWatchdogKeyRef.current = checkKey;
            setWatchdogStatus('idle');
          }
        }
      })();
    }, 1800);

    return () => {
      clearTimeout(timer);
      if (checkingIndicatorTimer !== null) {
        clearTimeout(checkingIndicatorTimer);
      }
      watchdogAbortRef.current?.abort();
    };
  }, [
    appMode,
    isStreaming,
    markAdminKeyLocked,
    rateLimitRetrySeconds,
    serverProviderKeyReady,
    settings.model,
    settings.watchdogEnabled,
    watchdogBackendOnline,
    watchdogFileContent,
    watchdogFileId,
    watchdogFileIsNonCompilable,
    watchdogFileLanguage,
    watchdogFileName,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      streamAbortRef.current?.abort();
      watchdogAbortRef.current?.abort();
    };
  }, []);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [activeThreadId, threads]
  );

  const pinnedDocIds = useMemo(
    () =>
      activeThread
        ? (activeThread.pinnedDocIds ?? []).slice(0, MAX_PINNED_DOCS_PER_THREAD)
        : pendingPinnedDocIds.slice(0, MAX_PINNED_DOCS_PER_THREAD),
    [activeThread, pendingPinnedDocIds]
  );

  const { docContextTokens, docContextPagesLabel, hasActiveDocuments } = useMemo(() => {
    const idList: string[] = [];
    if (includeActiveDocument && activeDocument?.docId) {
      idList.push(activeDocument.docId);
    }
    for (const pid of pinnedDocIds) {
      idList.push(pid);
    }
    const uniqueIds = Array.from(new Set(idList));
    if (uniqueIds.length === 0) {
      return {
        docContextTokens: 0,
        docContextPagesLabel: '',
        hasActiveDocuments: false,
      };
    }

    const indexMap = new Map(documentIndexes.map((idx) => [idx.docId, idx]));
    const resolved = uniqueIds
      .map((id) => indexMap.get(id))
      .filter((idx): idx is DocumentTextIndex => Boolean(idx));

    if (resolved.length === 0) {
      return {
        docContextTokens: 0,
        docContextPagesLabel: '',
        hasActiveDocuments: true,
      };
    }

    const previewExcerpts = selectDocumentContextChunks({
      indexes: resolved,
      query: '',
      activeDocViewport:
        activeDocument && resolved.some((d) => d.docId === activeDocument.docId)
          ? { docId: activeDocument.docId, page: activeDocument.currentPage }
          : undefined,
      selectionQuote:
        activeDocument?.selection?.text?.trim()
          ? {
              docId: activeDocument.docId,
              page: activeDocument.selection.page,
              text: activeDocument.selection.text,
            }
          : undefined,
      maxTotalTokens: DEFAULT_MAX_CONTEXT_TOKENS,
    });

    const totalTokens = previewExcerpts.reduce(
      (sum, excerpt) => sum + (excerpt.estTokens ?? 0),
      0
    );
    const pagesLabel =
      previewExcerpts.length === 1
        ? (previewExcerpts[0].coveredPageLabel ?? '')
        : previewExcerpts
            .map((e) => `${e.title}: ${e.coveredPageLabel ?? `0/${e.totalPages}`}`)
            .join(' · ');

    return {
      docContextTokens: totalTokens,
      docContextPagesLabel: pagesLabel,
      hasActiveDocuments: true,
    };
  }, [activeDocument, documentIndexes, includeActiveDocument, pinnedDocIds]);

  return {
    threads,
    activeThreadId,
    activeThread,
    isStreaming,
    watchdogAlert,
    watchdogStatus,
    rateLimitRetrySeconds,
    adminKeyLock,
    unlockAdminKey,
    lockAdminKey,
    settings,
    updateSettings,
    createThread,
    selectThread,
    renameThread,
    deleteThread,
    sendMessage,
    runAgentRepair,
    stopStream,
    triggerConvertWithAi,
    triggerFixWithAi,
    triggerExplainError,
    acceptPatch,
    rejectPatch,
    dismissWatchdog,
    pinnedDocIds,
    pinDocument,
    unpinDocument,
    togglePinDocument,
    includeActiveCode,
    setIncludeActiveCode,
    includeActiveDocument,
    setIncludeActiveDocument,
    docContextTokens,
    docContextBudget: DEFAULT_MAX_CONTEXT_TOKENS,
    docContextPagesLabel,
    hasActiveDocuments,
    askAboutDocumentSelection,
  };
}
