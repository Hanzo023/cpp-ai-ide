import { describe, it, expect, beforeEach } from 'vitest';
import {
  normalizeConversationHistory,
  sanitizeGeminiParams,
  resolveThinkingLevel,
} from '../server/agent/agent_service';
import { ThreadStorageService } from '../src/services/threadStorage';
import { formatCodeWithLineNumbers, parseLineAnchors } from '../src/utils/editorContext';
import { ChatMessage } from '../src/types';

describe('AI Assistant v2: Gemini 3.8 Flash & Dual-Layer Memory', () => {
  beforeEach(() => {
    // In-memory localStorage polyfill for Node runner
    if (typeof globalThis.localStorage === 'undefined' || !globalThis.localStorage.getItem) {
      const store = new Map<string, string>();
      globalThis.localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        },
      } as Storage;
    } else {
      globalThis.localStorage.clear();
    }
  });

  describe('History Sanitizer & Alternating Turns', () => {
    it('purges leading model turns and merges consecutive turns of the same role', () => {
      const messages: ChatMessage[] = [
        { id: '1', role: 'assistant', content: 'Leading bot message', timestamp: 1 },
        { id: '2', role: 'user', content: 'First query', timestamp: 2 },
        { id: '3', role: 'user', content: 'Second immediate query', timestamp: 3 },
        { id: '4', role: 'assistant', content: 'Model answer part 1', timestamp: 4 },
        { id: '5', role: 'assistant', content: 'Model answer part 2', timestamp: 5 },
        { id: '6', role: 'user', content: 'Follow-up question', timestamp: 6 },
      ];

      const normalized = normalizeConversationHistory(messages);

      expect(normalized.length).toBe(3);
      expect(normalized[0].role).toBe('user');
      expect(normalized[0].parts[0].text).toContain('First query');
      expect(normalized[0].parts[1].text).toContain('Second immediate query');
      expect(normalized[1].role).toBe('model');
      expect(normalized[1].parts[0].text).toContain('Model answer part 1');
      expect(normalized[2].role).toBe('user');
      expect(normalized[2].parts[0].text).toBe('Follow-up question');
    });

    it('strips empty turns and ensures conversation ends strictly on a user turn', () => {
      const messages: ChatMessage[] = [
        { id: '1', role: 'user', content: '   ', timestamp: 1 },
        { id: '2', role: 'user', content: 'Valid question', timestamp: 2 },
        { id: '3', role: 'assistant', content: 'Ending model answer', timestamp: 3 },
      ];

      const normalized = normalizeConversationHistory(messages);

      expect(normalized.length).toBe(1);
      expect(normalized[0].role).toBe('user');
      expect(normalized[0].parts[0].text).toBe('Valid question');
    });
  });

  describe('Parameter Sanitizer for Gemini 3.8 Flash', () => {
    it('strips unsupported parameters on gemini-3.8-flash', () => {
      const config: any = {
        temperature: 0.7,
        top_p: 0.9,
        top_k: 40,
        candidate_count: 1,
        frequency_penalty: 0.5,
        presence_penalty: 0.5,
        thinking_budget: 1024,
        maxOutputTokens: 2048,
        thinkingConfig: { thinkingLevel: 'LOW' },
      };

      sanitizeGeminiParams('gemini-3.8-flash', config);

      expect(config.temperature).toBeUndefined();
      expect(config.top_p).toBeUndefined();
      expect(config.top_k).toBeUndefined();
      expect(config.candidate_count).toBeUndefined();
      expect(config.frequency_penalty).toBeUndefined();
      expect(config.presence_penalty).toBeUndefined();
      expect(config.thinking_budget).toBeUndefined();
      expect(config.maxOutputTokens).toBe(2048);
      expect(config.thinkingConfig.thinkingLevel).toBe('LOW');
    });

    it('preserves temperature on non-3.8 models', () => {
      const config: any = {
        temperature: 0.7,
        maxOutputTokens: 2048,
      };

      sanitizeGeminiParams('gemini-1.5-pro', config);

      expect(config.temperature).toBe(0.7);
    });
  });

  describe('Smart thinking_level Routing', () => {
    it('routes complexity to LOW, MEDIUM, and HIGH, never MINIMAL', () => {
      expect(resolveThinkingLevel('hi there')).toBe('LOW');
      expect(resolveThinkingLevel('translate to French: hello')).toBe('LOW');
      expect(resolveThinkingLevel('Can you explain how RAII works in modern C++?')).toBe('MEDIUM');
      expect(resolveThinkingLevel('Debug memory leak with multithreading and solve this complex math theorem')).toBe('HIGH');
    });

    it('sanitizes MINIMAL override to LOW because 3.8 Flash does not support MINIMAL', () => {
      expect(resolveThinkingLevel('any prompt', 'MINIMAL')).toBe('LOW');
      expect(resolveThinkingLevel('any prompt', 'LOW')).toBe('LOW');
      expect(resolveThinkingLevel('any prompt', 'MEDIUM')).toBe('MEDIUM');
      expect(resolveThinkingLevel('any prompt', 'HIGH')).toBe('HIGH');
    });
  });

  describe('Thread Storage & Dual-Layer Memory', () => {
    it('creates, saves, switches, and deletes threads', () => {
      const thread1 = ThreadStorageService.createThread('Initial Thread', 'general', 'gemini-3.8-flash');
      expect(thread1.id).toBeDefined();
      expect(thread1.contextMode).toBe('general');

      const thread2 = ThreadStorageService.createThread('Coding Thread', 'code', 'gemini-3.8-flash');
      ThreadStorageService.setActiveThreadId(thread2.id);
      expect(ThreadStorageService.getActiveThreadId()).toBe(thread2.id);

      const remaining = ThreadStorageService.deleteThread(thread1.id);
      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe(thread2.id);
    });

    it('generates clean short thread titles from user prompt', () => {
      const title = ThreadStorageService.generateThreadTitle('How do I implement lock-free queues in C++?');
      expect(title.length).toBeLessThanOrEqual(36);
      expect(title).toContain('How do I implement lock-free');
    });

    it('persists and updates session profile', () => {
      const thread = ThreadStorageService.createThread('Test Profile', 'general', 'gemini-3.8-flash');
      const profile = {
        user_intent_and_goals: 'Build low-latency engine',
        communication_style: 'Concise and mathematical',
        recurring_patterns_or_mistakes: 'Forgets noexcept',
        key_decisions_and_facts: ['Targeting C++20'],
        open_questions: ['Benchmark allocator'],
      };

      ThreadStorageService.updateSessionProfile(thread.id, profile);
      const loaded = ThreadStorageService.loadThreads().find((t) => t.id === thread.id);
      expect(loaded?.sessionProfile?.user_intent_and_goals).toBe('Build low-latency engine');
      expect(loaded?.sessionProfile?.key_decisions_and_facts?.[0]).toBe('Targeting C++20');
    });
  });

  describe('Adaptive Context Envelope Line Anchors', () => {
    it('formats code with 3-digit zero-padded L### line numbers when prefix is L', () => {
      const code = 'int main() {\n  return 0;\n}';
      const { numberedCode, lineCount } = formatCodeWithLineNumbers(code, 1, 'L');
      expect(lineCount).toBe(3);
      expect(numberedCode).toBe('L001 | int main() {\nL002 |   return 0;\nL003 | }');
    });

    it('parses [Line X], [L001], and Lines X-Y jump anchors', () => {
      const text = 'Look at [Line 14] and [L025] or Lines 10-15 for details.';
      const tokens = parseLineAnchors(text);
      const anchors = tokens.filter((t): t is { raw: string; startLine: number; endLine?: number } => typeof t !== 'string');
      
      expect(anchors.some((a) => a.startLine === 14)).toBe(true);
      expect(anchors.some((a) => a.startLine === 25)).toBe(true);
      expect(anchors.some((a) => a.startLine === 10 && a.endLine === 15)).toBe(true);
    });
  });
});
