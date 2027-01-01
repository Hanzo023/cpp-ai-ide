import { getStorageScopeUid } from '@/storage/idbStore';

// =============================================================================
// Multi-Case Test Runner Storage & Pure Diff / AI Parser Utilities
// =============================================================================

export interface TestCase {
  id: string;
  name: string;
  stdin: string;
  expectedStdout: string;
  trimWhitespace?: boolean;
}

export type DiffLineStatus = 'same' | 'added' | 'removed' | 'changed';

export interface TestOutputDiffLine {
  lineNumber: number;
  status: DiffLineStatus;
  expected?: string;
  actual?: string;
}

export interface TestCaseRunResult {
  caseId: string;
  passed: boolean;
  actualStdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  diffLines: TestOutputDiffLine[];
}

export interface CompareTestOutputResult {
  passed: boolean;
  normalizedExpected: string;
  normalizedActual: string;
  diffLines: TestOutputDiffLine[];
}

const TEST_CASES_STORAGE_PREFIX = 'cpp_studio_test_cases_v1';

// Per-UID in-memory fallback used when localStorage is unavailable (e.g., Node Vitest)
const memoryStoreByScope = new Map<string, Record<string, TestCase[]>>();

function getScopeKey(uid: string | null = getStorageScopeUid()): string {
  return uid && uid.trim().length > 0 ? uid.trim() : '__default__';
}

function getStorageKey(uid: string | null = getStorageScopeUid()): string {
  return `${TEST_CASES_STORAGE_PREFIX}:${getScopeKey(uid)}`;
}

function hasLocalStorage(): boolean {
  try {
    return typeof globalThis !== 'undefined' && typeof globalThis.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function createTestCaseId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `tc_${globalThis.crypto.randomUUID()}`;
  }
  return `tc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function buildTestCaseFileKey(
  file: { id?: string; path?: string; name?: string } | null | undefined
): string {
  if (!file) return '__scratch__';
  const idPart = typeof file.id === 'string' ? file.id.trim() : '';
  if (idPart) return `id:${idPart}`;
  const pathPart = typeof file.path === 'string' ? file.path.trim() : '';
  if (pathPart) return `path:${pathPart}`;
  const namePart = typeof file.name === 'string' ? file.name.trim() : '';
  if (namePart) return `name:${namePart}`;
  return '__scratch__';
}

function sanitizeStoredCase(raw: unknown, index: number): TestCase | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : createTestCaseId();
  const name =
    typeof rec.name === 'string' && rec.name.trim()
      ? rec.name.trim()
      : `Test Case ${index + 1}`;
  const stdin = typeof rec.stdin === 'string' ? rec.stdin : '';
  const expectedStdout = typeof rec.expectedStdout === 'string' ? rec.expectedStdout : '';
  const trimWhitespace = typeof rec.trimWhitespace === 'boolean' ? rec.trimWhitespace : true;
  return { id, name, stdin, expectedStdout, trimWhitespace };
}

function readScopeMap(): Record<string, TestCase[]> {
  const scopeKey = getScopeKey();
  if (hasLocalStorage()) {
    try {
      const raw = globalThis.localStorage.getItem(getStorageKey());
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const result: Record<string, TestCase[]> = {};
      for (const [fileKey, list] of Object.entries(parsed as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        result[fileKey] = list
          .map((item, idx) => sanitizeStoredCase(item, idx))
          .filter((tc): tc is TestCase => tc !== null);
      }
      return result;
    } catch {
      return {};
    }
  }
  const existing = memoryStoreByScope.get(scopeKey);
  if (!existing) return {};
  const clone: Record<string, TestCase[]> = {};
  for (const [fileKey, list] of Object.entries(existing)) {
    clone[fileKey] = list.map((tc) => ({ ...tc }));
  }
  return clone;
}

function writeScopeMap(map: Record<string, TestCase[]>): void {
  const scopeKey = getScopeKey();
  if (hasLocalStorage()) {
    try {
      globalThis.localStorage.setItem(getStorageKey(), JSON.stringify(map));
      return;
    } catch {
      // Fall back to in-memory store if storage quota is exceeded or blocked
    }
  }
  const clone: Record<string, TestCase[]> = {};
  for (const [fileKey, list] of Object.entries(map)) {
    clone[fileKey] = list.map((tc) => ({ ...tc }));
  }
  memoryStoreByScope.set(scopeKey, clone);
}

export function loadTestCases(fileKey: string): TestCase[] {
  const normalizedKey = fileKey.trim();
  if (!normalizedKey) return [];
  const map = readScopeMap();
  return (map[normalizedKey] ?? []).map((tc) => ({ ...tc }));
}

export function saveTestCases(fileKey: string, cases: TestCase[]): void {
  const normalizedKey = fileKey.trim();
  if (!normalizedKey) return;
  const map = readScopeMap();
  if (cases.length === 0) {
    delete map[normalizedKey];
  } else {
    map[normalizedKey] = cases.map((tc, idx) => ({
      id: tc.id || createTestCaseId(),
      name: tc.name.trim() || `Test Case ${idx + 1}`,
      stdin: tc.stdin ?? '',
      expectedStdout: tc.expectedStdout ?? '',
      trimWhitespace: tc.trimWhitespace ?? true,
    }));
  }
  writeScopeMap(map);
}

export function deleteTestCasesForFile(fileKey: string): void {
  saveTestCases(fileKey, []);
}

export function clearScopedTestCases(): void {
  const scopeKey = getScopeKey();
  memoryStoreByScope.delete(scopeKey);
  if (hasLocalStorage()) {
    try {
      globalThis.localStorage.removeItem(getStorageKey());
    } catch {
      // Ignore storage restriction
    }
  }
}

// =============================================================================
// Output Comparison & Line-by-Line Diff
// =============================================================================

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function normalizeForComparison(value: string, trimWhitespace: boolean): string {
  const lf = normalizeLineEndings(value);
  if (!trimWhitespace) {
    return lf;
  }
  // Strip trailing horizontal whitespace per line, then trim outer blank lines / whitespace
  return lf
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

function splitDiffLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.split('\n');
}

/**
 * Compares expected and actual stdout and produces a line-by-line diff suitable
 * for inline diff rendering. Normalizes CRLF/CR line endings unconditionally;
 * when `trimWhitespace` is true (default), also trims trailing spaces per line
 * and leading/trailing outer whitespace.
 */
export function compareTestOutput(
  expected: string,
  actual: string,
  trimWhitespace = true
): CompareTestOutputResult {
  const normalizedExpected = normalizeForComparison(expected ?? '', trimWhitespace);
  const normalizedActual = normalizeForComparison(actual ?? '', trimWhitespace);

  const expectedLines = splitDiffLines(normalizedExpected);
  const actualLines = splitDiffLines(normalizedActual);
  const maxLines = Math.max(expectedLines.length, actualLines.length);

  const diffLines: TestOutputDiffLine[] = [];
  let passed = true;

  for (let i = 0; i < maxLines; i += 1) {
    const hasExp = i < expectedLines.length;
    const hasAct = i < actualLines.length;
    const expLine = hasExp ? expectedLines[i] : undefined;
    const actLine = hasAct ? actualLines[i] : undefined;

    if (hasExp && hasAct) {
      if (expLine === actLine) {
        diffLines.push({
          lineNumber: i + 1,
          status: 'same',
          expected: expLine,
          actual: actLine,
        });
      } else {
        passed = false;
        diffLines.push({
          lineNumber: i + 1,
          status: 'changed',
          expected: expLine,
          actual: actLine,
        });
      }
    } else if (hasExp) {
      passed = false;
      diffLines.push({
        lineNumber: i + 1,
        status: 'removed',
        expected: expLine,
      });
    } else if (hasAct) {
      passed = false;
      diffLines.push({
        lineNumber: i + 1,
        status: 'added',
        actual: actLine,
      });
    }
  }

  return {
    passed,
    normalizedExpected,
    normalizedActual,
    diffLines,
  };
}

// =============================================================================
// AI `/tests` Markdown JSON Block Parser
// =============================================================================

function coerceIoString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) {
    return value.map(String).join('\n');
  }
  return null;
}

function extractTestCasesFromParsedJson(parsed: unknown): TestCase[] {
  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const candidate = obj.testCases ?? obj.cases ?? obj.tests;
    if (Array.isArray(candidate)) {
      rawList = candidate;
    }
  }

  if (!rawList) return [];

  const cases: TestCase[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;

    const rawExpected =
      rec.expectedStdout ??
      rec.expected_stdout ??
      rec.expectedOutput ??
      rec.expected_output ??
      rec.expected ??
      rec.output;

    const rawStdin = rec.stdin ?? rec.input;

    const expectedStdout = coerceIoString(rawExpected);
    const stdin = rawStdin === undefined || rawStdin === null ? '' : coerceIoString(rawStdin);

    // Require at least a valid expectedStdout field so unrelated JSON arrays are not misclassified
    if (expectedStdout === null || stdin === null) continue;

    const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
    const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
    const rawDesc = typeof rec.description === 'string' ? rec.description.trim() : '';
    const name = rawName || rawTitle || rawDesc || `Test Case ${cases.length + 1}`;
    const trimWhitespace = typeof rec.trimWhitespace === 'boolean' ? rec.trimWhitespace : true;

    cases.push({
      id: createTestCaseId(),
      name,
      stdin,
      expectedStdout,
      trimWhitespace,
    });
  }

  return cases;
}

function tryParseJsonArrayCandidate(candidate: string): TestCase[] {
  const trimmed = candidate.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return extractTestCasesFromParsedJson(parsed);
  } catch {
    return [];
  }
}

/**
 * Extracts structured test cases from a JSON code block emitted by the AI
 * `/tests` command (e.g. ```json [{"name":"...","stdin":"...","expectedStdout":"..."}] ```).
 * Gracefully falls back to empty array on malformed or unrelated markdown.
 */
export function parseGeneratedTestCases(aiMarkdown: string): TestCase[] {
  if (typeof aiMarkdown !== 'string' || !aiMarkdown.trim()) return [];

  const fencedBlocks: Array<{ lang: string; body: string }> = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(aiMarkdown)) !== null) {
    fencedBlocks.push({
      lang: (match[1] ?? '').trim().toLowerCase(),
      body: match[2] ?? '',
    });
  }

  // Prefer explicit json / jsonc blocks first
  const orderedBlocks = [
    ...fencedBlocks.filter((b) => b.lang === 'json' || b.lang === 'jsonc'),
    ...fencedBlocks.filter((b) => b.lang !== 'json' && b.lang !== 'jsonc'),
  ];

  for (const block of orderedBlocks) {
    const parsed = tryParseJsonArrayCandidate(block.body);
    if (parsed.length > 0) return parsed;
  }

  // Fallback: attempt to parse raw JSON directly if the response wasn't fenced
  const direct = tryParseJsonArrayCandidate(aiMarkdown);
  if (direct.length > 0) return direct;

  const firstBracket = aiMarkdown.indexOf('[');
  const lastBracket = aiMarkdown.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return tryParseJsonArrayCandidate(aiMarkdown.slice(firstBracket, lastBracket + 1));
  }

  return [];
}
