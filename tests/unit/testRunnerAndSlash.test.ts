import { afterEach, describe, expect, it } from 'vitest';
import {
  AI_SLASH_COMMANDS,
  expandSlashCommand,
  matchSlashCommands,
  parseSlashCommand,
  resolveConvertTargetLanguage,
} from '@/hooks/useAiAssistant';
import { setStorageScopeUid } from '@/storage/idbStore';
import {
  buildTestCaseFileKey,
  clearScopedTestCases,
  compareTestOutput,
  loadTestCases,
  parseGeneratedTestCases,
  saveTestCases,
} from '@/storage/testCasesStore';

describe('compareTestOutput', () => {
  it('passes on exact multi-line match', () => {
    const res = compareTestOutput('1\n2\n3', '1\n2\n3', false);
    expect(res.passed).toBe(true);
    expect(res.diffLines).toEqual([
      { lineNumber: 1, status: 'same', expected: '1', actual: '1' },
      { lineNumber: 2, status: 'same', expected: '2', actual: '2' },
      { lineNumber: 3, status: 'same', expected: '3', actual: '3' },
    ]);
  });

  it('normalizes CRLF and trailing whitespace when trimWhitespace is enabled (default)', () => {
    const res = compareTestOutput('Hello World\r\n42   \r\n\r\n', 'Hello World\n42\n');
    expect(res.passed).toBe(true);
    expect(res.diffLines.every((line) => line.status === 'same')).toBe(true);
    expect(res.diffLines).toHaveLength(2);
  });

  it('detects trailing whitespace differences when trimWhitespace is false', () => {
    const res = compareTestOutput('42\n', '42 \n', false);
    expect(res.passed).toBe(false);
    expect(res.diffLines[0]).toEqual({
      lineNumber: 1,
      status: 'changed',
      expected: '42',
      actual: '42 ',
    });
  });

  it('produces changed, removed, and added line diff statuses on mismatch', () => {
    const changed = compareTestOutput('a\nb\nc', 'a\nX\nc');
    expect(changed.passed).toBe(false);
    expect(changed.diffLines).toEqual([
      { lineNumber: 1, status: 'same', expected: 'a', actual: 'a' },
      { lineNumber: 2, status: 'changed', expected: 'b', actual: 'X' },
      { lineNumber: 3, status: 'same', expected: 'c', actual: 'c' },
    ]);

    const missingLine = compareTestOutput('first\nsecond', 'first');
    expect(missingLine.passed).toBe(false);
    expect(missingLine.diffLines).toEqual([
      { lineNumber: 1, status: 'same', expected: 'first', actual: 'first' },
      { lineNumber: 2, status: 'removed', expected: 'second' },
    ]);

    const extraLine = compareTestOutput('first', 'first\nextra');
    expect(extraLine.passed).toBe(false);
    expect(extraLine.diffLines).toEqual([
      { lineNumber: 1, status: 'same', expected: 'first', actual: 'first' },
      { lineNumber: 2, status: 'added', actual: 'extra' },
    ]);
  });

  it('handles empty expected and actual outputs cleanly', () => {
    expect(compareTestOutput('', '').passed).toBe(true);
    expect(compareTestOutput('', '').diffLines).toEqual([]);

    const unexpected = compareTestOutput('', 'unexpected');
    expect(unexpected.passed).toBe(false);
    expect(unexpected.diffLines).toEqual([
      { lineNumber: 1, status: 'added', actual: 'unexpected' },
    ]);
  });
});

describe('parseGeneratedTestCases', () => {
  it('extracts structured test cases from a fenced json block inside AI markdown', () => {
    const markdown = [
      'Here are 4 edge-case test cases for your binary search:',
      '```json',
      JSON.stringify(
        [
          { name: 'Empty array', stdin: '0\n5\n', expectedStdout: '-1\n' },
          { name: 'Single element hit', stdin: '1\n7\n7\n', expectedStdout: '0\n' },
          { name: 'Boundary high', stdin: '3\n1 2 9\n9\n', expectedStdout: '2\n' },
          { name: 'Not found', stdin: '3\n1 2 9\n4\n', expectedStdout: '-1\n', trimWhitespace: false },
        ],
        null,
        2
      ),
      '```',
      'Each test checks a distinct branch.',
    ].join('\n');

    const parsed = parseGeneratedTestCases(markdown);
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({
      name: 'Empty array',
      stdin: '0\n5\n',
      expectedStdout: '-1\n',
      trimWhitespace: true,
    });
    expect(parsed[3]).toMatchObject({
      name: 'Not found',
      trimWhitespace: false,
    });
    expect(new Set(parsed.map((c) => c.id)).size).toBe(4);
  });

  it('supports object-wrapped arrays and coerced primitive values', () => {
    const markdown =
      '```json\n{"testCases":[{"title":"Sum zero","input":"0 0","expected":0}]}\n```';
    const parsed = parseGeneratedTestCases(markdown);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      name: 'Sum zero',
      stdin: '0 0',
      expectedStdout: '0',
    });
  });

  it('returns an empty array gracefully on malformed JSON or unrelated markdown', () => {
    expect(parseGeneratedTestCases('')).toEqual([]);
    expect(parseGeneratedTestCases('Just some plain explanation text.')).toEqual([]);
    expect(parseGeneratedTestCases('```json\n[{"name": "broken"\n```')).toEqual([]);
    expect(parseGeneratedTestCases('```json\n[1, 2, 3]\n```')).toEqual([]);
    expect(parseGeneratedTestCases('```json\n[{"foo": "bar"}]\n```')).toEqual([]);
  });
});

describe('testCasesStore per-file & per-UID persistence', () => {
  afterEach(() => {
    clearScopedTestCases();
    setStorageScopeUid(null);
    clearScopedTestCases();
  });

  it('isolates persisted test cases by file key and authenticated UID scope', () => {
    const keyA = buildTestCaseFileKey({ id: 'file-a', name: 'a.cpp' });
    const keyB = buildTestCaseFileKey({ id: 'file-b', name: 'b.cpp' });

    setStorageScopeUid('user-1');
    saveTestCases(keyA, [
      { id: 'tc-1', name: 'Basic', stdin: '2 3', expectedStdout: '5', trimWhitespace: true },
    ]);
    saveTestCases(keyB, [
      { id: 'tc-2', name: 'Edge', stdin: '0 0', expectedStdout: '0', trimWhitespace: true },
    ]);

    expect(loadTestCases(keyA)).toHaveLength(1);
    expect(loadTestCases(keyA)[0].expectedStdout).toBe('5');
    expect(loadTestCases(keyB)[0].expectedStdout).toBe('0');

    // Switching UID must not leak user-1 test cases
    setStorageScopeUid('user-2');
    expect(loadTestCases(keyA)).toEqual([]);

    setStorageScopeUid('user-1');
    expect(loadTestCases(keyA)).toHaveLength(1);
  });
});

describe('Expanded AI slash commands', () => {
  it('registers all 9 expected slash commands', () => {
    expect(AI_SLASH_COMMANDS.map((c) => c.command)).toEqual([
      '/clear',
      '/explain',
      '/fix',
      '/tests',
      '/complexity',
      '/convert',
      '/summarize',
      '/check-spec',
      '/implement',
    ]);
  });

  it('matches prefixes accurately across all slash commands', () => {
    expect(matchSlashCommands('/').map((c) => c.command)).toEqual([
      '/clear',
      '/explain',
      '/fix',
      '/tests',
      '/complexity',
      '/convert',
      '/summarize',
      '/check-spec',
      '/implement',
    ]);
    expect(matchSlashCommands('/e').map((c) => c.command)).toEqual(['/explain']);
    expect(matchSlashCommands('/f').map((c) => c.command)).toEqual(['/fix']);
    expect(matchSlashCommands('/t').map((c) => c.command)).toEqual(['/tests']);
    expect(matchSlashCommands('/co').map((c) => c.command)).toEqual([
      '/complexity',
      '/convert',
    ]);
    expect(matchSlashCommands('/CONV').map((c) => c.command)).toEqual(['/convert']);
    expect(matchSlashCommands('/s').map((c) => c.command)).toEqual(['/summarize']);
    expect(matchSlashCommands('/ch').map((c) => c.command)).toEqual(['/check-spec']);
    expect(matchSlashCommands('/i').map((c) => c.command)).toEqual(['/implement']);
    // Typing space closes completion suggestions so user can type args
    expect(matchSlashCommands('/convert python')).toEqual([]);
  });

  it('parses slash commands and trailing arguments', () => {
    expect(parseSlashCommand('/clear')).toEqual({ command: '/clear', args: '' });
    expect(parseSlashCommand('/clear now')).toBeNull();
    expect(parseSlashCommand('/explain pointer arithmetic')).toEqual({
      command: '/explain',
      args: 'pointer arithmetic',
    });
    expect(parseSlashCommand('/CONVERT python')).toEqual({
      command: '/convert',
      args: 'python',
    });
    expect(parseSlashCommand('/unknown')).toBeNull();
  });

  it('expands /explain, /fix, /tests, /complexity, and /convert with proper context', () => {
    expect(expandSlashCommand('/clear')).toEqual({ kind: 'clear' });

    const explainSel = expandSlashCommand('/explain', {
      fileName: 'sort.cpp',
      language: 'cpp',
      selection: { startLine: 10, startColumn: 1, endLine: 25, endColumn: 1 },
    });
    expect(explainSel?.kind).toBe('prompt');
    if (explainSel?.kind === 'prompt') {
      expect(explainSel.command).toBe('/explain');
      expect(explainSel.expandedPrompt).toContain('lines 10–25 in sort.cpp');
      expect(explainSel.includeFile).toBe(true);
    }

    // /fix triggers Auto-Fix on C/C++ when preferAutoFix is enabled
    const fixAuto = expandSlashCommand('/fix segfault on empty input', {
      fileName: 'main.cpp',
      language: 'cpp',
      preferAutoFix: true,
    });
    expect(fixAuto).toEqual({
      kind: 'agent_repair',
      userGoal: 'Diagnose and fix main.cpp: segfault on empty input',
    });

    // /fix falls back to chat repair prompt on Python or when offline
    const fixChat = expandSlashCommand('/fix', {
      fileName: 'app.py',
      language: 'python',
      preferAutoFix: true,
    });
    expect(fixChat?.kind).toBe('prompt');
    if (fixChat?.kind === 'prompt') {
      expect(fixChat.command).toBe('/fix');
      expect(fixChat.includeDiagnostics).toBe(true);
      expect(fixChat.includeTerminal).toBe(true);
    }

    // /tests instructs strict JSON output compatible with parseGeneratedTestCases
    const testsCmd = expandSlashCommand('/tests', {
      fileName: 'graph.cpp',
      language: 'cpp',
    });
    expect(testsCmd?.kind).toBe('prompt');
    if (testsCmd?.kind === 'prompt') {
      expect(testsCmd.command).toBe('/tests');
      expect(testsCmd.expandedPrompt).toContain('```json');
      expect(testsCmd.expandedPrompt).toContain('expectedStdout');
    }

    // /complexity requests Big-O time & space analysis
    const complexityCmd = expandSlashCommand('/complexity', {
      fileName: 'dp.cpp',
      language: 'cpp',
    });
    expect(complexityCmd?.kind).toBe('prompt');
    if (complexityCmd?.kind === 'prompt') {
      expect(complexityCmd.command).toBe('/complexity');
      expect(complexityCmd.expandedPrompt).toContain('Time Complexity');
      expect(complexityCmd.expandedPrompt).toContain('Space Complexity');
    }

    // /convert resolves language aliases and sensible defaults
    expect(resolveConvertTargetLanguage('py', 'cpp')).toBe('Python');
    expect(resolveConvertTargetLanguage('cpp', 'python')).toBe('C++');
    expect(resolveConvertTargetLanguage('', 'cpp')).toBe('Python');
    expect(resolveConvertTargetLanguage('', 'python')).toBe('C++');

    const convertCmd = expandSlashCommand('/convert python', {
      fileName: 'main.cpp',
      language: 'cpp',
    });
    expect(convertCmd?.kind).toBe('prompt');
    if (convertCmd?.kind === 'prompt') {
      expect(convertCmd.command).toBe('/convert');
      expect(convertCmd.displayPrompt).toBe('/convert python');
      expect(convertCmd.expandedPrompt).toContain('from cpp to idiomatic Python');
    }
  });
});
