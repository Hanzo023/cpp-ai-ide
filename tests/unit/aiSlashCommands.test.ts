import { describe, expect, it } from 'vitest';
import type { ChatThread } from '@shared/types';
import {
  AI_SLASH_COMMANDS,
  clearThreadMessages,
  isClearSlashCommand,
  matchSlashCommands,
} from '@/hooks/useAiAssistant';
import * as idbStore from '@/storage/idbStore';

function makeThread(overrides: Partial<ChatThread> = {}): ChatThread {
  return {
    id: 'thread-clear-test',
    title: 'main.cpp Session',
    createdAt: 1000,
    updatedAt: 2000,
    activeFileName: 'main.cpp',
    messages: [
      { id: 'm1', role: 'user', content: 'Explain pointers', timestamp: 1100 },
      { id: 'm2', role: 'assistant', content: 'Pointers store addresses.', timestamp: 1200 },
    ],
    ...overrides,
  };
}

describe('AI /clear slash command helpers', () => {
  it('matches /clear case-insensitively with surrounding whitespace only', () => {
    expect(isClearSlashCommand('/clear')).toBe(true);
    expect(isClearSlashCommand('/CLEAR')).toBe(true);
    expect(isClearSlashCommand('  /Clear \n')).toBe(true);

    expect(isClearSlashCommand('')).toBe(false);
    expect(isClearSlashCommand('clear')).toBe(false);
    expect(isClearSlashCommand('/reset')).toBe(false);
    expect(isClearSlashCommand('/clear now')).toBe(false);
    expect(isClearSlashCommand('please /clear')).toBe(false);
  });

  it('suggests matching slash commands only while typing a single slash command token', () => {
    const clearCmd = AI_SLASH_COMMANDS.find((cmd) => cmd.command === '/clear');
    expect(clearCmd).toBeDefined();

    expect(matchSlashCommands('/')).toEqual(AI_SLASH_COMMANDS);
    expect(matchSlashCommands('/c').map((c) => c.command)).toEqual([
      '/clear',
      '/complexity',
      '/convert',
      '/check-spec',
    ]);
    expect(matchSlashCommands('/CL')).toEqual([clearCmd]);
    expect(matchSlashCommands('  /clear')).toEqual([clearCmd]);

    expect(matchSlashCommands('')).toEqual([]);
    expect(matchSlashCommands('hello')).toEqual([]);
    expect(matchSlashCommands('/clear extra')).toEqual([]);
    expect(matchSlashCommands('/help')).toEqual([]);
  });

  it('clears messages immutably while preserving thread metadata', () => {
    const original = makeThread();
    const cleared = clearThreadMessages(original, 5000);

    expect(cleared).toEqual({
      id: 'thread-clear-test',
      title: 'main.cpp Session',
      createdAt: 1000,
      updatedAt: 5000,
      activeFileName: 'main.cpp',
      messages: [],
    });
    // Original thread must not be mutated in place
    expect(original.messages).toHaveLength(2);
    expect(original.updatedAt).toBe(2000);
  });

  it('persists cleared thread messages to idbStore without resurrecting old entries', async () => {
    const thread = makeThread({ id: 'thread-persist-clear' });
    await idbStore.saveThread(thread);
    expect((await idbStore.getThread(thread.id))?.messages).toHaveLength(2);

    const cleared = clearThreadMessages(thread, 9000);
    await idbStore.saveThread(cleared);

    const reloaded = await idbStore.getThread(thread.id);
    expect(reloaded?.messages).toEqual([]);
    expect(reloaded?.updatedAt).toBe(9000);
    expect(reloaded?.title).toBe(thread.title);

    await idbStore.deleteThread(thread.id);
    expect(await idbStore.getThread(thread.id)).toBeUndefined();
  });
});
