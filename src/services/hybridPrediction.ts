import type * as monaco from 'monaco-editor';
import { DEFAULT_GEMINI_FAST_MODEL } from '@shared/geminiModels';
import type {
  CompilerDiagnostic,
  InlinePredictRequest,
  InlinePredictResponse,
  SupportedLanguageId,
  WorkspaceFile,
} from '@shared/types';
import {
  CPP_STANDARD_HEADERS,
  C_STANDARD_HEADERS,
  parseWorkspaceCppContext,
} from './cppIntellisense';

// =============================================================================
// Client-Side Prefix-Continuation Cache
// =============================================================================

export interface CachedPredictionEntry {
  fileName: string;
  prefixSnapshot: string;
  completion: string;
  multiLine: boolean;
  source: 'gemini' | 'local';
  createdAt: number;
}

export interface PredictionCacheHit {
  completion: string;
  multiLine: boolean;
  source: 'gemini' | 'local';
}

export class PredictionCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private entries: CachedPredictionEntry[] = [];

  constructor(options?: { maxEntries?: number; ttlMs?: number }) {
    this.maxEntries = options?.maxEntries ?? 24;
    this.ttlMs = options?.ttlMs ?? 60_000;
  }

  set(entry: Omit<CachedPredictionEntry, 'createdAt'>): void {
    if (!entry.completion) return;
    const now = Date.now();
    this.prune(now);

    // Replace existing entry with same file + prefixSnapshot
    this.entries = this.entries.filter(
      (e) => !(e.fileName === entry.fileName && e.prefixSnapshot === entry.prefixSnapshot)
    );
    this.entries.unshift({
      ...entry,
      createdAt: now,
    });
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
  }

  getContinuation(fileName: string, currentPrefix: string): PredictionCacheHit | null {
    const now = Date.now();
    this.prune(now);

    for (const entry of this.entries) {
      if (entry.fileName !== fileName) continue;
      if (!currentPrefix.startsWith(entry.prefixSnapshot)) continue;

      const typedDelta = currentPrefix.slice(entry.prefixSnapshot.length);
      if (typedDelta.length === 0) {
        return {
          completion: entry.completion,
          multiLine: entry.multiLine,
          source: entry.source,
        };
      }

      if (entry.completion.startsWith(typedDelta)) {
        const remainder = entry.completion.slice(typedDelta.length);
        if (remainder.length > 0) {
          return {
            completion: remainder,
            multiLine: remainder.includes('\n'),
            source: entry.source,
          };
        }
      }
    }

    return null;
  }

  clear(fileName?: string): void {
    if (!fileName) {
      this.entries = [];
      return;
    }
    this.entries = this.entries.filter((e) => e.fileName !== fileName);
  }

  private prune(now: number): void {
    this.entries = this.entries.filter((e) => now - e.createdAt <= this.ttlMs);
  }
}

// =============================================================================
// Local Zero-Latency Prediction Engine (Comment-to-Code + Structural)
// =============================================================================

export interface LocalPredictionParams {
  prefix: string;
  suffix: string;
  fileName: string;
  language: SupportedLanguageId;
  cursorLine: number;
  cursorColumn: number;
}

export interface LocalPredictionResult {
  completion: string;
  multiLine: boolean;
  reason: string;
  /** Number of characters immediately after the cursor to replace (e.g. auto-closed ')' or '>'). */
  replaceSuffixLength?: number;
}

function isInsideStringLiteral(line: string): boolean {
  let inDouble = false;
  let inSingle = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '\'' && !inDouble) inSingle = !inSingle;
  }
  return inDouble || inSingle;
}

interface CommentTemplateRule {
  pattern: RegExp;
  reason: string;
  build: (indent: string, language: SupportedLanguageId) => string;
}

function indentBlock(lines: string[], indent: string): string {
  return lines.map((line) => (line.length > 0 ? `${indent}${line}` : '')).join('\n');
}

const COMMENT_TEMPLATES: CommentTemplateRule[] = [
  {
    pattern: /\b(binary\s*search|bin\s*search)\b/i,
    reason: 'comment:binary-search',
    build: (indent, lang) =>
      lang === 'c'
        ? indentBlock(
            [
              'int binarySearch(const int arr[], int n, int target) {',
              '    int left = 0;',
              '    int right = n - 1;',
              '    while (left <= right) {',
              '        int mid = left + (right - left) / 2;',
              '        if (arr[mid] == target) return mid;',
              '        if (arr[mid] < target) left = mid + 1;',
              '        else right = mid - 1;',
              '    }',
              '    return -1;',
              '}',
            ],
            indent
          )
        : indentBlock(
            [
              'int binarySearch(const std::vector<int>& arr, int target) {',
              '    int left = 0;',
              '    int right = static_cast<int>(arr.size()) - 1;',
              '    while (left <= right) {',
              '        int mid = left + (right - left) / 2;',
              '        if (arr[mid] == target) return mid;',
              '        if (arr[mid] < target) left = mid + 1;',
              '        else right = mid - 1;',
              '    }',
              '    return -1;',
              '}',
            ],
            indent
          ),
  },
  {
    pattern: /\b(quick\s*sort|quicksort)\b/i,
    reason: 'comment:quick-sort',
    build: (indent) =>
      indentBlock(
        [
          'int partition(std::vector<int>& arr, int low, int high) {',
          '    int pivot = arr[high];',
          '    int i = low - 1;',
          '    for (int j = low; j < high; ++j) {',
          '        if (arr[j] <= pivot) {',
          '            std::swap(arr[++i], arr[j]);',
          '        }',
          '    }',
          '    std::swap(arr[i + 1], arr[high]);',
          '    return i + 1;',
          '}',
          '',
          'void quickSort(std::vector<int>& arr, int low, int high) {',
          '    if (low < high) {',
          '        int pi = partition(arr, low, high);',
          '        quickSort(arr, low, pi - 1);',
          '        quickSort(arr, pi + 1, high);',
          '    }',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(merge\s*sort|mergesort)\b/i,
    reason: 'comment:merge-sort',
    build: (indent) =>
      indentBlock(
        [
          'void merge(std::vector<int>& arr, int left, int mid, int right) {',
          '    std::vector<int> temp;',
          '    temp.reserve(right - left + 1);',
          '    int i = left, j = mid + 1;',
          '    while (i <= mid && j <= right) {',
          '        temp.push_back(arr[i] <= arr[j] ? arr[i++] : arr[j++]);',
          '    }',
          '    while (i <= mid) temp.push_back(arr[i++]);',
          '    while (j <= right) temp.push_back(arr[j++]);',
          '    for (int k = 0; k < static_cast<int>(temp.size()); ++k) {',
          '        arr[left + k] = temp[k];',
          '    }',
          '}',
          '',
          'void mergeSort(std::vector<int>& arr, int left, int right) {',
          '    if (left >= right) return;',
          '    int mid = left + (right - left) / 2;',
          '    mergeSort(arr, left, mid);',
          '    mergeSort(arr, mid + 1, right);',
          '    merge(arr, left, mid, right);',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(dfs|depth[\s-]*first[\s-]*search)\b/i,
    reason: 'comment:dfs',
    build: (indent) =>
      indentBlock(
        [
          'void dfs(int u, const std::vector<std::vector<int>>& adj, std::vector<bool>& visited) {',
          '    visited[u] = true;',
          '    for (int v : adj[u]) {',
          '        if (!visited[v]) {',
          '            dfs(v, adj, visited);',
          '        }',
          '    }',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(bfs|breadth[\s-]*first[\s-]*search)\b/i,
    reason: 'comment:bfs',
    build: (indent) =>
      indentBlock(
        [
          'std::vector<int> bfs(int start, const std::vector<std::vector<int>>& adj) {',
          '    std::vector<int> dist(adj.size(), -1);',
          '    std::queue<int> q;',
          '    dist[start] = 0;',
          '    q.push(start);',
          '    while (!q.empty()) {',
          '        int u = q.front();',
          '        q.pop();',
          '        for (int v : adj[u]) {',
          '            if (dist[v] == -1) {',
          '                dist[v] = dist[u] + 1;',
          '                q.push(v);',
          '            }',
          '        }',
          '    }',
          '    return dist;',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(dijkstra)\b/i,
    reason: 'comment:dijkstra',
    build: (indent) =>
      indentBlock(
        [
          'std::vector<long long> dijkstra(int src, const std::vector<std::vector<std::pair<int, int>>>& adj) {',
          '    const long long INF = std::numeric_limits<long long>::max() / 4;',
          '    std::vector<long long> dist(adj.size(), INF);',
          '    using State = std::pair<long long, int>;',
          '    std::priority_queue<State, std::vector<State>, std::greater<State>> pq;',
          '    dist[src] = 0;',
          '    pq.push({0, src});',
          '    while (!pq.empty()) {',
          '        auto [d, u] = pq.top();',
          '        pq.pop();',
          '        if (d > dist[u]) continue;',
          '        for (const auto& [v, w] : adj[u]) {',
          '            if (dist[u] + w < dist[v]) {',
          '                dist[v] = dist[u] + w;',
          '                pq.push({dist[v], v});',
          '            }',
          '        }',
          '    }',
          '    return dist;',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(linked\s*list|list\s*node)\b/i,
    reason: 'comment:linked-list',
    build: (indent) =>
      indentBlock(
        [
          'struct ListNode {',
          '    int val;',
          '    ListNode* next;',
          '    explicit ListNode(int x) : val(x), next(nullptr) {}',
          '};',
        ],
        indent
      ),
  },
  {
    pattern: /\b(two\s*sum)\b/i,
    reason: 'comment:two-sum',
    build: (indent) =>
      indentBlock(
        [
          'std::vector<int> twoSum(const std::vector<int>& nums, int target) {',
          '    std::unordered_map<int, int> seen;',
          '    for (int i = 0; i < static_cast<int>(nums.size()); ++i) {',
          '        int need = target - nums[i];',
          '        auto it = seen.find(need);',
          '        if (it != seen.end()) return {it->second, i};',
          '        seen[nums[i]] = i;',
          '    }',
          '    return {};',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(prime\s*check|is\s*prime|check\s*prime)\b/i,
    reason: 'comment:prime-check',
    build: (indent) =>
      indentBlock(
        [
          'bool isPrime(long long n) {',
          '    if (n < 2) return false;',
          '    if (n == 2 || n == 3) return true;',
          '    if (n % 2 == 0 || n % 3 == 0) return false;',
          '    for (long long i = 5; i * i <= n; i += 6) {',
          '        if (n % i == 0 || n % (i + 2) == 0) return false;',
          '    }',
          '    return true;',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(gcd|greatest\s*common\s*divisor)\b/i,
    reason: 'comment:gcd',
    build: (indent) =>
      indentBlock(
        [
          'long long gcd(long long a, long long b) {',
          '    while (b != 0) {',
          '        long long rem = a % b;',
          '        a = b;',
          '        b = rem;',
          '    }',
          '    return a;',
          '}',
        ],
        indent
      ),
  },
  {
    pattern: /\b(fast\s*io|fast\s*i\/o)\b/i,
    reason: 'comment:fast-io',
    build: (indent) =>
      indentBlock(
        [
          'std::ios::sync_with_stdio(false);',
          'std::cin.tie(nullptr);',
        ],
        indent
      ),
  },
  {
    pattern: /\b(main\s*function|entry\s*point|^\s*main\s*$)\b/i,
    reason: 'comment:main',
    build: (indent) =>
      indentBlock(
        [
          'int main() {',
          '    return 0;',
          '}',
        ],
        indent
      ),
  },
];

export function getLocalInlinePrediction(
  params: LocalPredictionParams
): LocalPredictionResult | null {
  const { prefix, suffix, language } = params;
  if (language !== 'cpp' && language !== 'c') return null;

  const lines = prefix.split(/\r?\n/);
  const currentLine = lines[lines.length - 1] ?? '';
  const prevLine = lines.length >= 2 ? lines[lines.length - 2] : '';

  // 1. Comment-to-code on current comment line: `    // binary search`
  const curCommentMatch = currentLine.match(/^(\s*)\/\/\s*(.+?)\s*$/);
  if (curCommentMatch) {
    const indent = curCommentMatch[1];
    const commentText = curCommentMatch[2];
    for (const rule of COMMENT_TEMPLATES) {
      if (rule.pattern.test(commentText)) {
        const body = rule.build(indent, language);
        return {
          completion: `\n${body}`,
          multiLine: true,
          reason: rule.reason,
        };
      }
    }
  }

  // 2. Comment-to-code right after hitting Enter below a comment:
  //    Line N-1: `    // binary search`
  //    Line N:   `    ` (whitespace only)
  if (/^\s*$/.test(currentLine) && prevLine) {
    const prevCommentMatch = prevLine.match(/^(\s*)\/\/\s*(.+?)\s*$/);
    if (prevCommentMatch) {
      const commentIndent = prevCommentMatch[1];
      const commentText = prevCommentMatch[2];
      // Compute remaining indent relative to what cursor already has
      const remainingIndent =
        commentIndent.length > currentLine.length
          ? commentIndent.slice(currentLine.length)
          : '';
      for (const rule of COMMENT_TEMPLATES) {
        if (rule.pattern.test(commentText)) {
          const fullBlock = rule.build(commentIndent, language);
          const trimmedToCursor = currentLine.length <= commentIndent.length
            ? fullBlock.slice(currentLine.length)
            : indentBlock(fullBlock.split('\n').map((l) => l.trimStart()), remainingIndent);
          return {
            completion: trimmedToCursor,
            multiLine: trimmedToCursor.includes('\n'),
            reason: rule.reason,
          };
        }
      }
    }
  }

  // 3. `#include <...` line completion
  const sysIncludeMatch = currentLine.match(/^\s*#\s*include\s*<([A-Za-z0-9_./+-]+)$/);
  if (sysIncludeMatch) {
    const typed = sysIncludeMatch[1];
    const headers = language === 'c' ? C_STANDARD_HEADERS : [...CPP_STANDARD_HEADERS, ...C_STANDARD_HEADERS];
    const match = headers.find((h) => h.header.startsWith(typed) && h.header !== typed);
    if (match) {
      return {
        completion: `${match.header.slice(typed.length)}>`,
        multiLine: false,
        reason: 'structural:include-header',
        ...(suffix.startsWith('>') ? { replaceSuffixLength: 1 } : {}),
      };
    }
  }

  // 4. `std::cout << expr` -> ` << '\n';`
  if (
    /\b(?:std::)?cout\s*<<\s*[^;\n]+$/.test(currentLine) &&
    !currentLine.trimEnd().endsWith('<<') &&
    !isInsideStringLiteral(currentLine) &&
    !/^[ \t]*(?:;|<<)/.test(suffix)
  ) {
    return {
      completion: " << '\\n';",
      multiLine: false,
      reason: 'structural:cout-newline',
    };
  }
  if (/\b(?:std::)?cout\s*<<\s*$/.test(currentLine)) {
    return {
      completion: '"\\n";',
      multiLine: false,
      reason: 'structural:cout-empty',
    };
  }

  // 5. Partial `for` loop headers
  const forLoopMatch = currentLine.match(/^(\s*)for\s*\(\s*(?:int|size_t)\s+([A-Za-z_]\w*)\s*=\s*0\s*;\s*$/);
  if (forLoopMatch) {
    const indent = forLoopMatch[1];
    const idxVar = forLoopMatch[2];
    return {
      completion: `${idxVar} < n; ++${idxVar}) {\n${indent}    \n${indent}}`,
      multiLine: true,
      reason: 'structural:for-loop',
      ...(suffix.startsWith(')') ? { replaceSuffixLength: 1 } : {}),
    };
  }

  // 6. `int main(` -> `) {\n    return 0;\n}`
  const mainSigMatch = currentLine.match(/^(\s*)int\s+main\s*\(\s*$/);
  if (mainSigMatch) {
    const indent = mainSigMatch[1];
    return {
      completion: `) {\n${indent}    return 0;\n${indent}}`,
      multiLine: true,
      reason: 'structural:main-signature',
      ...(suffix.startsWith(')') ? { replaceSuffixLength: 1 } : {}),
    };
  }

  return null;
}

// =============================================================================
// Hybrid InlineCompletionsProvider (Local Zero-Latency + Debounced Gemini)
// =============================================================================

export interface HybridPredictionContext {
  files: WorkspaceFile[];
  activeFile: WorkspaceFile | null;
  diagnostics: CompilerDiagnostic[];
  model: string;
  getApiKey: () => Promise<string | null>;
  serverHasGeminiKey?: boolean;
  requestPrediction: (
    payload: InlinePredictRequest,
    apiKey: string | null,
    signal?: AbortSignal
  ) => Promise<InlinePredictResponse>;
}

const DEBOUNCE_MS = 350;
const MAX_PREFIX_CHARS = 4000;
const MAX_SUFFIX_CHARS = 1500;

function sleepWithCancellation(
  ms: number,
  token: monaco.CancellationToken
): Promise<boolean> {
  return new Promise((resolve) => {
    if (token.isCancellationRequested) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      disp.dispose();
      resolve(true);
    }, ms);
    const disp = token.onCancellationRequested(() => {
      clearTimeout(timer);
      disp.dispose();
      resolve(false);
    });
  });
}

export function registerHybridPredictionProvider(
  monacoApi: typeof monaco,
  getContext: () => HybridPredictionContext,
  cache = new PredictionCache()
): monaco.IDisposable {
  let activeAbortController: AbortController | null = null;

  const provider: monaco.languages.InlineCompletionsProvider = {
    async provideInlineCompletions(model, position, context, token) {
      const ctx = getContext();
      const langId = model.getLanguageId() as SupportedLanguageId;
      if (langId !== 'cpp' && langId !== 'c') return undefined;

      const fileName = ctx.activeFile?.name ?? model.uri.path.split('/').pop() ?? 'main.cpp';
      const offset = model.getOffsetAt(position);
      const fullText = model.getValue();
      const fullPrefix = fullText.slice(0, offset);
      const fullSuffix = fullText.slice(offset);

      // 1. Check client-side prefix-continuation cache first (zero flicker)
      const cacheHit = cache.getContinuation(fileName, fullPrefix);
      if (cacheHit) {
        return {
          items: [
            {
              insertText: cacheHit.completion,
              range: new monacoApi.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column
              ),
            },
          ],
          enableForwardStability: true,
        };
      }

      // 2. Compute zero-latency local prediction
      const localPred = getLocalInlinePrediction({
        prefix: fullPrefix,
        suffix: fullSuffix,
        fileName,
        language: langId,
        cursorLine: position.lineNumber,
        cursorColumn: position.column,
      });

      const isExplicitTrigger =
        context.triggerKind === monacoApi.languages.InlineCompletionTriggerKind.Explicit;

      // Skip cloud call if prefix is essentially empty unless triggered manually
      const lastLine = fullPrefix.split(/\r?\n/).pop() ?? '';
      if (!isExplicitTrigger && lastLine.trim().length < 2 && !localPred) {
        return undefined;
      }

      // Cancel any stale in-flight cloud request immediately
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }

      const apiKey = await ctx.getApiKey();
      if (token.isCancellationRequested) return undefined;

      const canCallCloud = Boolean(apiKey && apiKey.trim()) || Boolean(ctx.serverHasGeminiKey);
      if (!canCallCloud) {
        if (!localPred) return undefined;
        // Skip caching entries that replace suffix chars so stale suffix state can never eat user code
        if (!localPred.replaceSuffixLength) {
          cache.set({
            fileName,
            prefixSnapshot: fullPrefix,
            completion: localPred.completion,
            multiLine: localPred.multiLine,
            source: 'local',
          });
        }
        return {
          items: [
            {
              insertText: localPred.completion,
              range: new monacoApi.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column + (localPred.replaceSuffixLength ?? 0)
              ),
            },
          ],
          enableForwardStability: true,
        };
      }

      // 3. Debounce before calling cloud Gemini prediction (unless explicit trigger)
      if (!isExplicitTrigger) {
        const proceeded = await sleepWithCancellation(DEBOUNCE_MS, token);
        if (!proceeded) return undefined;
      }

      const controller = new AbortController();
      activeAbortController = controller;
      const cancelSub = token.onCancellationRequested(() => {
        controller.abort();
      });

      try {
        const parsedCtx = parseWorkspaceCppContext(
          fullText,
          fileName,
          ctx.files,
          position.lineNumber
        );

        const payload: InlinePredictRequest = {
          fileName,
          language: langId,
          prefix: fullPrefix.slice(-MAX_PREFIX_CHARS),
          suffix: fullSuffix.slice(0, MAX_SUFFIX_CHARS),
          cursorLine: position.lineNumber,
          cursorColumn: position.column,
          localSymbols: parsedCtx.allSymbolNames.slice(0, 60),
          includes: parsedCtx.includes.map((inc) => inc.header),
          diagnostics: ctx.diagnostics.slice(0, 12),
          provider: 'gemini',
          model: ctx.model || DEFAULT_GEMINI_FAST_MODEL,
        };

        const response = await ctx.requestPrediction(payload, apiKey, controller.signal);
        if (token.isCancellationRequested || controller.signal.aborted) {
          return undefined;
        }

        const completion = response.completion || localPred?.completion || '';
        if (!completion) return undefined;

        const multiLine = response.completion
          ? response.multiLine
          : Boolean(localPred?.multiLine);
        const source = response.completion ? response.source : 'local';
        const replaceSuffixLength = response.completion
          ? 0
          : (localPred?.replaceSuffixLength ?? 0);

        if (!replaceSuffixLength) {
          cache.set({
            fileName,
            prefixSnapshot: fullPrefix,
            completion,
            multiLine,
            source,
          });
        }

        return {
          items: [
            {
              insertText: completion,
              range: new monacoApi.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column + replaceSuffixLength
              ),
            },
          ],
          enableForwardStability: true,
        };
      } catch {
        if (token.isCancellationRequested || controller.signal.aborted) {
          return undefined;
        }
        // Graceful degradation to local prediction
        if (!localPred) return undefined;
        if (!localPred.replaceSuffixLength) {
          cache.set({
            fileName,
            prefixSnapshot: fullPrefix,
            completion: localPred.completion,
            multiLine: localPred.multiLine,
            source: 'local',
          });
        }
        return {
          items: [
            {
              insertText: localPred.completion,
              range: new monacoApi.Range(
                position.lineNumber,
                position.column,
                position.lineNumber,
                position.column + (localPred.replaceSuffixLength ?? 0)
              ),
            },
          ],
          enableForwardStability: true,
        };
      } finally {
        cancelSub.dispose();
        if (activeAbortController === controller) {
          activeAbortController = null;
        }
      }
    },

    freeInlineCompletions() {
      // No external resources held per completion list
    },
  };

  const disp = monacoApi.languages.registerInlineCompletionsProvider(['cpp', 'c'], provider);
  return {
    dispose() {
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
      disp.dispose();
    },
  };
}
