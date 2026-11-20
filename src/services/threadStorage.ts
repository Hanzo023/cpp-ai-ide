import { ChatMessage, ChatThread, SessionProfile, UserAIPreferences, ThinkingLevelOverride } from '../types';

const THREADS_STORAGE_KEY = 'cpp_studio_threads_v2';
const ACTIVE_THREAD_KEY = 'cpp_studio_active_thread_id';
const PREFERENCES_KEY = 'cpp_studio_ai_preferences';
const MAX_TURNS_PER_THREAD = 60; // Keep local storage quota safe

function getStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
    return (globalThis as any).localStorage;
  }
  return null;
}

export class ThreadStorageService {
  /**
   * Generates a clean, short human-readable thread title from the first prompt
   */
  public static generateTitleFromPrompt(prompt: string): string {
    if (!prompt || !prompt.trim()) return 'New Conversation';
    const clean = prompt
      .replace(/^(\/|#|>|`|\*)+/g, '')
      .replace(/[\r\n]+/g, ' ')
      .trim();
    if (clean.length <= 36) return clean;
    return clean.slice(0, 33) + '...';
  }

  public static generateThreadTitle(prompt: string): string {
    return ThreadStorageService.generateTitleFromPrompt(prompt);
  }

  public static loadThreads(): ChatThread[] {
    const storage = getStorage();
    if (!storage) return [];
    try {
      const raw = storage.getItem(THREADS_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
      return [];
    } catch (e) {
      console.warn('[ThreadStorage] Failed to parse threads:', e);
      return [];
    }
  }

  public static saveThreads(threads: ChatThread[]): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      // Enforce max turns per thread to avoid localStorage quota overflow
      const sanitized = threads.map((t) => ({
        ...t,
        messages: t.messages.slice(-MAX_TURNS_PER_THREAD),
      }));
      storage.setItem(THREADS_STORAGE_KEY, JSON.stringify(sanitized));
    } catch (e) {
      console.error('[ThreadStorage] Failed to save threads to localStorage:', e);
    }
  }

  public static getActiveThreadId(): string | null {
    const storage = getStorage();
    if (!storage) return null;
    return storage.getItem(ACTIVE_THREAD_KEY);
  }

  public static setActiveThreadId(id: string): void {
    const storage = getStorage();
    if (!storage) return;
    storage.setItem(ACTIVE_THREAD_KEY, id);
  }

  public static createThread(
    initialTitle?: string,
    initialMode: 'general' | 'code' | 'doctor' = 'general',
    modelId: string = 'gemini-3.8-flash'
  ): ChatThread {
    const newThread: ChatThread = {
      id: `thread-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      title: initialTitle || 'New Conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      contextMode: initialMode,
      messages: [],
      modelId,
      sessionProfile: {
        lastUpdatedTurn: 0,
      },
    };

    const threads = this.loadThreads();
    const updated = [newThread, ...threads];
    this.saveThreads(updated);
    this.setActiveThreadId(newThread.id);
    return newThread;
  }

  public static getThread(id: string): ChatThread | null {
    const threads = this.loadThreads();
    return threads.find((t) => t.id === id) || null;
  }

  public static updateThread(id: string, updates: Partial<ChatThread>): ChatThread | null {
    const threads = this.loadThreads();
    let updatedThread: ChatThread | null = null;
    const nextThreads = threads.map((t) => {
      if (t.id === id) {
        updatedThread = { ...t, ...updates, updatedAt: Date.now() };
        return updatedThread;
      }
      return t;
    });
    if (updatedThread) {
      this.saveThreads(nextThreads);
    }
    return updatedThread;
  }

  public static deleteThread(id: string): ChatThread[] {
    const threads = this.loadThreads();
    const filtered = threads.filter((t) => t.id !== id);
    this.saveThreads(filtered);

    const activeId = this.getActiveThreadId();
    if (activeId === id) {
      const nextActive = filtered[0]?.id || null;
      if (nextActive) {
        this.setActiveThreadId(nextActive);
      } else {
        const storage = getStorage();
        if (storage) storage.removeItem(ACTIVE_THREAD_KEY);
      }
    }
    return filtered;
  }

  public static saveMessages(threadId: string, messages: ChatMessage[]): void {
    const thread = this.getThread(threadId);
    if (!thread) return;

    let title = thread.title;
    if ((title === 'New Conversation' || title === 'Untitled Chat') && messages.length > 0) {
      const firstUserMsg = messages.find((m) => m.role === 'user');
      if (firstUserMsg && firstUserMsg.content) {
        title = this.generateTitleFromPrompt(firstUserMsg.content);
      }
    }

    this.updateThread(threadId, {
      messages,
      title,
      updatedAt: Date.now(),
    });
  }

  public static updateSessionProfile(threadId: string, profileUpdate: Partial<SessionProfile>): void {
    const thread = this.getThread(threadId);
    if (!thread) return;

    const current = thread.sessionProfile || {};
    const merged: SessionProfile = {
      ...current,
      ...profileUpdate,
      key_decisions_and_facts: [
        ...(current.key_decisions_and_facts || []),
        ...(profileUpdate.key_decisions_and_facts || []),
      ].slice(-10),
      open_questions: (profileUpdate.open_questions || current.open_questions || []).slice(-5),
      lastUpdatedTurn: profileUpdate.lastUpdatedTurn ?? current.lastUpdatedTurn ?? 0,
    };

    this.updateThread(threadId, { sessionProfile: merged });
  }

  /**
   * Quota-safe check: only refresh session profile every 4-5 user turns
   */
  public static shouldRefreshSessionProfile(thread: ChatThread): boolean {
    const userTurnCount = thread.messages.filter((m) => m.role === 'user').length;
    const lastTurn = thread.sessionProfile?.lastUpdatedTurn || 0;
    return userTurnCount >= 4 && userTurnCount - lastTurn >= 4;
  }

  public static loadPreferences(): UserAIPreferences {
    const storage = getStorage();
    if (!storage) {
      return { thinkingLevelOverride: 'AUTO', conciseness: 'balanced' };
    }
    try {
      const raw = storage.getItem(PREFERENCES_KEY);
      if (!raw) return { thinkingLevelOverride: 'AUTO', conciseness: 'balanced' };
      return JSON.parse(raw);
    } catch {
      return { thinkingLevelOverride: 'AUTO', conciseness: 'balanced' };
    }
  }

  public static savePreferences(prefs: UserAIPreferences): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
    } catch (e) {
      console.warn('[ThreadStorage] Failed to save preferences:', e);
    }
  }
}
