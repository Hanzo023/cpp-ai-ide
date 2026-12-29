import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  normalizeGeminiModel,
} from '@shared/geminiModels';
import { applySearchReplacePatch, computeSha256 } from '@shared/searchReplace';
import type {
  AIContextEnvelope,
  AdminUnlockStatusResponse,
  AgentMode,
  AgentRepairRequest,
  AgentTraceStep,
  CapabilitiesResponse,
  ChatMessage,
  ChatThread,
  CompilerDiagnostic,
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
import { streamDirectProviderAi } from '@/services/directAiClient';
import * as cryptoVault from '@/storage/cryptoVault';
import * as idbStore from '@/storage/idbStore';
import type {
  AISettings,
  AdminKeyLockState,
  RunAgentRepairOptions,
  SendMessageOptions,
  UseAiAssistantResult,
} from '@/types/workbench';

const AI_SETTINGS_KEY = 'cpp_studio_ai_settings';

export interface AiSlashCommand {
  command: '/clear';
  description: string;
}

export const AI_SLASH_COMMANDS: readonly AiSlashCommand[] = [
  { command: '/clear', description: 'Clear active chat messages' },
] as const;

export function isClearSlashCommand(input: string): boolean {
  return input.trim().toLowerCase() === '/clear';
}

export function matchSlashCommands(input: string): readonly AiSlashCommand[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('/') || /\s/.test(trimmed)) return [];
  const token = trimmed.toLowerCase();
  return AI_SLASH_COMMANDS.filter((cmd) => cmd.command.startsWith(token));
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
  thinkingLevel: 'low',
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
      agentMode: isValidAgentMode(parsed.agentMode)
        ? parsed.agentMode
        : DEFAULT_AI_SETTINGS.agentMode,
      explanationLanguage: isValidExplanationLanguage(parsed.explanationLanguage)
        ? parsed.explanationLanguage
        : DEFAULT_AI_SETTINGS.explanationLanguage,
    };
    if (merged.provider === 'gemini') {
      merged.model = normalizeGeminiModel(merged.model);
    }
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
}

export function useAiAssistant({
  activeFile,
  files,
  diagnostics,
  foreignDiagnostics,
  cursorLine,
  selection: _selection,
  terminalOutput,
  capabilities = null,
  onAdminKeyLockChange,
  updateFileContent,
  applyEditorPatch,
}: UseAiAssistantOptions): UseAiAssistantResult {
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

  const streamAbortRef = useRef<AbortController | null>(null);
  const streamingThreadIdRef = useRef<string | null>(null);
  const deletedThreadIdsRef = useRef<Set<string>>(new Set());
  const watchdogAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const threadsRef = useRef<ChatThread[]>(threads);
  threadsRef.current = threads;
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;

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
  }, [capabilities?.adminKeyLock?.required, capabilities?.adminKeyLock?.unlocked, capabilities]);

  const markAdminKeyLocked = useCallback(() => {
    const nextLock: AdminKeyLockState = { required: true, unlocked: false };
    setAdminKeyLock(nextLock);
    onAdminKeyLockChange?.(nextLock);
  }, [onAdminKeyLockChange]);

  const unlockAdminKey = useCallback(
    async (password: string): Promise<AdminUnlockStatusResponse> => {
      const res = await apiClient.unlockAdminKey(password);
      const nextLock: AdminKeyLockState = {
        required: res.required,
        unlocked: res.unlocked,
      };
      if (mountedRef.current) {
        setAdminKeyLock(nextLock);
      }
      onAdminKeyLockChange?.(nextLock);
      return res;
    },
    [onAdminKeyLockChange]
  );

  const lockAdminKey = useCallback(async (): Promise<AdminUnlockStatusResponse> => {
    const res = await apiClient.lockAdminKey();
    const nextLock: AdminKeyLockState = {
      required: res.required,
      unlocked: res.unlocked,
    };
    if (mountedRef.current) {
      setAdminKeyLock(nextLock);
    }
    onAdminKeyLockChange?.(nextLock);
    return res;
  }, [onAdminKeyLockChange]);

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
    setSettings((prev) => {
      const next = { ...prev, ...partial };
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

  const createThread = useCallback(async (): Promise<ChatThread> => {
    const now = Date.now();
    const thread: ChatThread = {
      id: createUuid(),
      title: activeFile ? `${activeFile.name} Session` : 'New Chat',
      createdAt: now,
      updatedAt: now,
      activeFileName: activeFile?.name,
      messages: [],
    };
    await idbStore.saveThread(thread);
    const nextThreads = [thread, ...threadsRef.current];
    threadsRef.current = nextThreads;
    activeThreadIdRef.current = thread.id;
    setThreads(nextThreads);
    setActiveThreadId(thread.id);
    return thread;
  }, [activeFile]);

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
    await idbStore.saveThread(updated);
    const nextThreads = threadsRef.current.map((t) => (t.id === id ? updated : t));
    threadsRef.current = nextThreads;
    setThreads(nextThreads);
  }, []);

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
    await idbStore.saveThread(cleared);
  }, [stopStream]);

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
        void idbStore.saveThread(modifiedThread);
      }
    },
    []
  );

  const sendMessage = useCallback(
    async (text: string, options: SendMessageOptions = {}) => {
      const trimmed = text.trim();
      if (isClearSlashCommand(trimmed)) {
        await clearActiveThread();
        return;
      }
      if (!trimmed && (!options.attachments || options.attachments.length === 0)) return;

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

      const includeFile = options.includeFile !== false;
      const includeDiagnostics = options.includeDiagnostics !== false;
      const code = includeFile && activeFile ? activeFile.content : '';
      const baseHash = activeFile ? await computeSha256(activeFile.content) : '';
      if (!mountedRef.current || controller.signal.aborted) return;
      const { totalLines, numberedCodeWindow } = buildNumberedCodeWindow(code, cursorLine);

      const contextLabels: string[] = [];
      if (includeFile && activeFile) contextLabels.push(`@${activeFile.name}`);
      if (options.selection) {
        contextLabels.push(
          `L${options.selection.startLine}-${options.selection.endLine}`
        );
      }
      if (includeDiagnostics && diagnostics.length > 0) {
        contextLabels.push(`${diagnostics.length} diagnostics`);
      }

      const context: AIContextEnvelope = {
        fileName: activeFile?.name ?? 'untitled.cpp',
        baseHash,
        totalLines,
        cursorLine,
        selectionRange: options.selection,
        activeLanguage: activeFile?.language ?? 'cpp',
        diagnostics: includeDiagnostics ? diagnostics : [],
        foreignDiagnostics: includeDiagnostics ? foreignDiagnostics : [],
        numberedCodeWindow,
        attachedFiles: options.extraFiles,
        terminalOutput: options.terminalOutput ?? terminalOutput,
      };

      const userMsg: ChatMessage = {
        id: createUuid(),
        role: 'user',
        content: trimmed,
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
        ? trimmed.slice(0, 48) || targetThread.title
        : targetThread.title;

      const nextMessages = [...targetThread.messages, userMsg, assistantPlaceholder];
      const seededThread: ChatThread = {
        ...targetThread,
        title: updatedTitle,
        updatedAt: Date.now(),
        activeFileName: activeFile?.name ?? targetThread.activeFileName,
        messages: nextMessages,
      };

      const nextThreads = threadsRef.current.map((t) =>
        t.id === threadId ? seededThread : t
      );
      threadsRef.current = nextThreads;
      setThreads(nextThreads);
      await idbStore.saveThread(seededThread);
      if (!mountedRef.current || controller.signal.aborted) return;

      setIsStreaming(true);
      setRateLimitRetrySeconds(null);

      try {
        const serverHasEnvKey = Boolean(capabilities?.aiServerKeysConfigured?.[settings.provider]);
        const useServerEnvKey = settings.keySource !== 'vault' && serverHasEnvKey;
        const apiKey = useServerEnvKey
          ? null
          : await cryptoVault.getActiveApiKey(settings.provider);
        if (!mountedRef.current || controller.signal.aborted) return;
        const historyTurns = [...targetThread.messages, userMsg].map((m) => ({
          role: m.role,
          content: m.content,
          attachments: m.attachments,
        }));

        const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';
        const streamReq = {
          provider: settings.provider,
          model: settings.model,
          thinkingLevel: settings.thinkingLevel,
          agentMode: settings.agentMode,
          explanationLanguage: settings.explanationLanguage,
          messages: historyTurns,
          context,
          customEndpoint: settings.customEndpoint,
        };

        let streamSource: AsyncGenerator<import('@shared/types').AIStreamEvent>;
        if (backendOnline) {
          streamSource = apiClient.streamAiResponse(streamReq, apiKey, controller.signal);
        } else {
          if (!apiKey || !apiKey.trim()) {
            throw new Error(
              `Offline / Standalone mode: Add a ${settings.provider} API key in Settings → AI & Connection (Encrypted Browser Vault), or configure a Backend Server URL.`
            );
          }
          streamSource = streamDirectProviderAi(streamReq, apiKey, controller.signal);
        }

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
              mutateThreadMessage(threadId, assistantMsgId, (msg) => ({
                ...msg,
                content: msg.content + event.delta,
              }));
              break;
            case 'patch': {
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
            void idbStore.saveThread(cleaned);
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
      settings.agentMode,
      settings.customEndpoint,
      settings.explanationLanguage,
      settings.keySource,
      settings.model,
      settings.provider,
      settings.thinkingLevel,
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
      await idbStore.saveThread(seededThread);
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

        const serverHasEnvKey = Boolean(
          capabilities?.aiServerKeysConfigured?.[settings.provider]
        );
        const useServerEnvKey = settings.keySource !== 'vault' && serverHasEnvKey;
        const apiKey = useServerEnvKey
          ? null
          : await cryptoVault.getActiveApiKey(settings.provider);
        if (!mountedRef.current || controller.signal.aborted) return;

        const repairReq: AgentRepairRequest = {
          fileName: activeFile.name,
          code: activeFile.content,
          language: activeFile.language as 'cpp' | 'c',
          stdin: options.stdin,
          expectedOutput: options.expectedOutput,
          userGoal: trimmedGoal || undefined,
          maxIterations: options.maxIterations ?? 4,
          provider: settings.provider,
          model: settings.model,
          thinkingLevel: settings.thinkingLevel,
          customEndpoint: settings.customEndpoint,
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
          apiKey,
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
            void idbStore.saveThread(cleaned);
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
      settings.customEndpoint,
      settings.keySource,
      settings.model,
      settings.provider,
      settings.thinkingLevel,
      stopStream,
    ]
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

  // Debounced Watchdog background trap check
  useEffect(() => {
    const backendOnline = capabilities !== null && capabilities.hostingMode !== 'browser-only';
    const adminLocked = Boolean(adminKeyLock?.required && !adminKeyLock.unlocked);
    if (
      !backendOnline ||
      !settings.watchdogEnabled ||
      !activeFile ||
      isStreaming ||
      rateLimitRetrySeconds !== null ||
      (adminLocked && settings.keySource !== 'vault')
    ) {
      return;
    }

    const code = activeFile.content;
    if (code.trim().length < 20) {
      setWatchdogStatus('idle');
      return;
    }

    const timer = setTimeout(() => {
      watchdogAbortRef.current?.abort();
      const controller = new AbortController();
      watchdogAbortRef.current = controller;

      setWatchdogStatus('checking');

      void (async () => {
        try {
          const serverHasEnvKey = Boolean(capabilities?.aiServerKeysConfigured?.[settings.provider]);
          const useServerEnvKey = settings.keySource !== 'vault' && serverHasEnvKey;
          const apiKey = useServerEnvKey
            ? null
            : await cryptoVault.getActiveApiKey(settings.provider);
          const response = await apiClient.requestWatchdog(
            {
              fileName: activeFile.name,
              code,
              language: activeFile.language,
              cursorLine,
              diagnostics,
              provider: settings.provider,
              // Let Gemini background watchdog use the fast lite model from server config
              model: settings.provider === 'gemini' ? undefined : settings.model,
            },
            apiKey,
            controller.signal
          );

          if (!mountedRef.current || controller.signal.aborted) return;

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
          if (err instanceof ApiHttpError && err.code === 'ADMIN_KEY_LOCKED') {
            markAdminKeyLocked();
          }
          if (mountedRef.current && !controller.signal.aborted) {
            setWatchdogStatus('idle');
          }
        }
      })();
    }, 1800);

    return () => {
      clearTimeout(timer);
      watchdogAbortRef.current?.abort();
    };
  }, [
    activeFile?.id,
    activeFile?.content,
    activeFile?.name,
    activeFile?.language,
    adminKeyLock?.required,
    adminKeyLock?.unlocked,
    capabilities?.hostingMode,
    capabilities?.aiServerKeysConfigured,
    cursorLine,
    diagnostics,
    isStreaming,
    markAdminKeyLocked,
    rateLimitRetrySeconds,
    settings.keySource,
    settings.model,
    settings.provider,
    settings.watchdogEnabled,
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
  };
}
