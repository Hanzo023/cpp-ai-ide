import { describe, expect, it, vi } from 'vitest';
import type { CompilerDiagnostic, WorkspaceFile } from '@shared/types';
import {
  extractDiagnosticHints,
  parseCppSource,
  parseWorkspaceCppContext,
  resolveCppCompletions,
} from '@/services/cppIntellisense';
import {
  PredictionCache,
  getLocalInlinePrediction,
  registerHybridPredictionProvider,
} from '@/services/hybridPrediction';

// =============================================================================
// 1. C/C++ Single-File & Multi-File Context Parsing
// =============================================================================

describe('cppIntellisense parser', () => {
  it('parses includes, structs, classes, enums, type aliases, functions, and typed variables', () => {
    const code = `
#include <iostream>
#include <vector>
#include "graph.hpp"

namespace algo {
    using Weight = long long;
    typedef int NodeId;

    enum class Color { RED, GREEN, BLUE };

    struct Node {
        int id;
        double weight;
        Node* next;
        int getId() const { return id; }
    };

    class Graph {
    public:
        void addEdge(int u, int v);
        int vertexCount() const;
    private:
        std::vector<int> adj;
    };
}

int computeScore(const std::vector<int>& nums, Node* root) {
    std::string label = "ready";
    auto ptr = std::make_unique<Node>();
    for (int i = 0; i < 10; ++i) {
        // loop
    }
    return 0;
}
`;

    const ctx = parseCppSource(code, 'main.cpp', 32);

    expect(ctx.includes.map((i) => i.header)).toEqual(['iostream', 'vector', 'graph.hpp']);
    expect(ctx.includes[0].isSystem).toBe(true);
    expect(ctx.includes[2].isSystem).toBe(false);

    expect(ctx.namespaces).toContain('algo');
    expect(ctx.typeAliases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Weight', target: 'long long' }),
        expect.objectContaining({ name: 'NodeId', target: 'int' }),
      ])
    );

    const nodeStruct = ctx.structs.find((s) => s.name === 'Node');
    expect(nodeStruct?.kind).toBe('struct');
    expect(nodeStruct?.members.map((m) => m.name)).toEqual(
      expect.arrayContaining(['id', 'weight', 'next', 'getId'])
    );

    const graphClass = ctx.structs.find((s) => s.name === 'Graph');
    expect(graphClass?.kind).toBe('class');
    expect(graphClass?.members.map((m) => m.name)).toEqual(
      expect.arrayContaining(['addEdge', 'vertexCount', 'adj'])
    );

    const colorEnum = ctx.structs.find((s) => s.name === 'Color');
    expect(colorEnum?.enumValues).toEqual(['RED', 'GREEN', 'BLUE']);

    const fn = ctx.functions.find((f) => f.name === 'computeScore');
    expect(fn).toBeDefined();
    expect(fn?.returnType).toBe('int');

    const numsVar = ctx.variables.find((v) => v.name === 'nums');
    expect(numsVar?.baseType).toBe('vector');
    expect(numsVar?.isLocal).toBe(true);

    const rootVar = ctx.variables.find((v) => v.name === 'root');
    expect(rootVar?.baseType).toBe('Node');
    expect(rootVar?.isPointer).toBe(true);

    const ptrVar = ctx.variables.find((v) => v.name === 'ptr');
    expect(ptrVar?.baseType).toBe('unique_ptr');
    expect(ptrVar?.templateArg).toBe('Node');

    const labelVar = ctx.variables.find((v) => v.name === 'label');
    expect(labelVar?.baseType).toBe('string');
  });

  it('merges symbols across open workspace .h/.hpp/.cpp files', () => {
    const headerFile: WorkspaceFile = {
      id: 'f1',
      name: 'point.hpp',
      path: 'point.hpp',
      language: 'cpp',
      updatedAt: 1,
      content: `
#pragma once
struct Point3D {
    double x;
    double y;
    double z;
    double norm() const;
};
double dotProduct(const Point3D& a, const Point3D& b);
`,
    };

    const activeCode = `
#include "point.hpp"
int main() {
    Point3D origin;
    origin.
    return 0;
}
`;

    const ctx = parseWorkspaceCppContext(activeCode, 'main.cpp', [headerFile], 5);
    expect(ctx.structs.some((s) => s.name === 'Point3D' && s.fileName === 'point.hpp')).toBe(true);
    expect(ctx.functions.some((f) => f.name === 'dotProduct' && f.fileName === 'point.hpp')).toBe(
      true
    );

    const completions = resolveCppCompletions({
      code: activeCode,
      fileName: 'main.cpp',
      lineNumber: 5,
      column: 12,
      language: 'cpp',
      workspaceFiles: [headerFile],
    });

    const labels = completions.map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['x', 'y', 'z', 'norm']));
  });
});

// =============================================================================
// 2. Member Completion Resolution (vec., ptr->, std::, #include)
// =============================================================================

describe('resolveCppCompletions', () => {
  it('resolves STL container methods on obj. (vector, string, unordered_map)', () => {
    const code = `
#include <vector>
#include <string>
#include <unordered_map>

int main() {
    std::vector<int> vec;
    vec.
    std::string text;
    text.
    std::unordered_map<std::string, int> freq;
    freq.
    return 0;
}
`;
    const vecLabels = resolveCppCompletions({
      code,
      fileName: 'main.cpp',
      lineNumber: 8,
      column: 9,
      language: 'cpp',
    }).map((c) => c.label);
    expect(vecLabels).toEqual(
      expect.arrayContaining(['push_back', 'emplace_back', 'size', 'empty', 'clear', 'begin'])
    );

    const strLabels = resolveCppCompletions({
      code,
      fileName: 'main.cpp',
      lineNumber: 10,
      column: 10,
      language: 'cpp',
    }).map((c) => c.label);
    expect(strLabels).toEqual(
      expect.arrayContaining(['length', 'substr', 'find', 'c_str', 'starts_with'])
    );

    const mapLabels = resolveCppCompletions({
      code,
      fileName: 'main.cpp',
      lineNumber: 12,
      column: 10,
      language: 'cpp',
    }).map((c) => c.label);
    expect(mapLabels).toEqual(
      expect.arrayContaining(['insert', 'emplace', 'find', 'contains', 'erase'])
    );
  });

  it('resolves raw pointer and unique_ptr members on ptr->', () => {
    const code = `
#include <memory>
struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    bool isLeaf() const { return !left && !right; }
};

int main() {
    TreeNode* curr = nullptr;
    curr->
    auto smart = std::make_unique<TreeNode>();
    smart->
    return 0;
}
`;
    const rawPtrLabels = resolveCppCompletions({
      code,
      fileName: 'main.cpp',
      lineNumber: 12,
      column: 11,
      language: 'cpp',
    }).map((c) => c.label);
    expect(rawPtrLabels).toEqual(expect.arrayContaining(['val', 'left', 'right', 'isLeaf']));

    const smartPtrLabels = resolveCppCompletions({
      code,
      fileName: 'main.cpp',
      lineNumber: 14,
      column: 12,
      language: 'cpp',
    }).map((c) => c.label);
    expect(smartPtrLabels).toEqual(
      expect.arrayContaining(['val', 'left', 'right', 'isLeaf', 'get', 'reset', 'release'])
    );
  });

  it('resolves std:: namespace, enum::, and #include <...> / "..." headers with diagnostic boosting', () => {
    const stdCode = `int main() {\n    std::\n}`;
    const stdLabels = resolveCppCompletions({
      code: stdCode,
      fileName: 'main.cpp',
      lineNumber: 2,
      column: 10,
      language: 'cpp',
    }).map((c) => c.label);
    expect(stdLabels).toEqual(
      expect.arrayContaining(['cout', 'cin', 'vector', 'string', 'sort', 'unordered_map'])
    );

    const incCode = `#include <vec\n`;
    const diags: CompilerDiagnostic[] = [
      {
        severity: 'error',
        message: "'vector' is not a member of 'std'; did you forget '#include <vector>'?",
        line: 5,
        column: 5,
      },
    ];
    const hints = extractDiagnosticHints(diags, 5);
    expect(hints.missingHeaders).toContain('vector');

    const incItems = resolveCppCompletions({
      code: incCode,
      fileName: 'main.cpp',
      lineNumber: 1,
      column: 14,
      language: 'cpp',
      diagnostics: diags,
    });
    const vectorHdr = incItems.find((i) => i.label === 'vector');
    expect(vectorHdr).toBeDefined();
    expect(vectorHdr?.sortText.startsWith('0_')).toBe(true);
    expect(vectorHdr?.replacePrefixLength).toBe(3);

    const localHeader: WorkspaceFile = {
      id: 'hdr',
      name: 'utils.hpp',
      path: 'utils.hpp',
      content: 'int add(int a, int b);',
      language: 'cpp',
      updatedAt: 1,
    };
    const localIncItems = resolveCppCompletions({
      code: '#include "ut\n',
      fileName: 'main.cpp',
      lineNumber: 1,
      column: 13,
      language: 'cpp',
      workspaceFiles: [localHeader],
    });
    expect(localIncItems.map((i) => i.label)).toContain('utils.hpp');
  });

  it('consumes auto-closed delimiter on #include and replaces full int/hash prefix on main & #include snippets', () => {
    const localHeader: WorkspaceFile = {
      id: 'hdr',
      name: 'utils.hpp',
      path: 'utils.hpp',
      content: 'int add(int a, int b);',
      language: 'cpp',
      updatedAt: 1,
    };

    const sysIncWithClose = resolveCppCompletions({
      code: '#include <vec>\n',
      fileName: 'main.cpp',
      lineNumber: 1,
      column: 14,
      language: 'cpp',
    }).find((i) => i.label === 'vector');
    expect(sysIncWithClose?.replacePrefixLength).toBe(3);
    expect(sysIncWithClose?.replaceSuffixLength).toBe(1);

    const localIncWithClose = resolveCppCompletions({
      code: '#include "ut"\n',
      fileName: 'main.cpp',
      lineNumber: 1,
      column: 13,
      language: 'cpp',
      workspaceFiles: [localHeader],
    }).find((i) => i.label === 'utils.hpp');
    expect(localIncWithClose?.replacePrefixLength).toBe(2);
    expect(localIncWithClose?.replaceSuffixLength).toBe(1);

    const intMainSnippet = resolveCppCompletions({
      code: 'int ma',
      fileName: 'main.cpp',
      lineNumber: 1,
      column: 7,
      language: 'cpp',
    }).find((i) => i.label === 'main' && i.kind === 'snippet');
    expect(intMainSnippet?.replacePrefixLength).toBe(6);
    expect(intMainSnippet?.filterText).toBe('int main');

    const diagInclude = resolveCppCompletions({
      code: '#inc',
      fileName: 'main.cpp',
      lineNumber: 1,
      column: 5,
      language: 'cpp',
      diagnostics: [
        {
          severity: 'error',
          message: "'vector' is not a member of 'std'; did you forget '#include <vector>'?",
          line: 1,
          column: 1,
        },
      ],
    }).find((i) => i.label === '#include <vector>');
    expect(diagInclude?.replacePrefixLength).toBe(4);
  });
});

// =============================================================================
// 3. Comment-to-Code Local Prediction & Prefix-Continuation Cache
// =============================================================================

describe('hybridPrediction local templates & PredictionCache', () => {
  it('generates indented C++ binary search completion from // binary search comment', () => {
    const prefix = '    // binary search';
    const pred = getLocalInlinePrediction({
      prefix,
      suffix: '',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 1,
      cursorColumn: prefix.length + 1,
    });

    expect(pred).not.toBeNull();
    expect(pred?.multiLine).toBe(true);
    expect(pred?.reason).toBe('comment:binary-search');
    expect(pred?.completion).toContain('\n    int binarySearch(const std::vector<int>& arr, int target)');
    expect(pred?.completion).toContain('mid = left + (right - left) / 2');
  });

  it('generates templates for dfs, bfs, dijkstra, quick sort, and structural #include/cout', () => {
    const dfsPred = getLocalInlinePrediction({
      prefix: '// dfs\n',
      suffix: '',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 2,
      cursorColumn: 1,
    });
    expect(dfsPred?.completion).toContain('void dfs(');

    const incPred = getLocalInlinePrediction({
      prefix: '#include <iost',
      suffix: '',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 1,
      cursorColumn: 15,
    });
    expect(incPred?.completion).toBe('ream>');
    expect(incPred?.multiLine).toBe(false);

    const coutPred = getLocalInlinePrediction({
      prefix: '    std::cout << answer',
      suffix: '',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 1,
      cursorColumn: 24,
    });
    expect(coutPred?.completion).toBe(" << '\\n';");
  });

  it('slices cached ghost text cleanly on matching prefix continuation and misses on divergence', () => {
    const cache = new PredictionCache();
    cache.set({
      fileName: 'main.cpp',
      prefixSnapshot: 'std::cout << ',
      completion: 'result << "\\n";',
      multiLine: false,
      source: 'gemini',
    });

    // Exact match
    expect(cache.getContinuation('main.cpp', 'std::cout << ')).toEqual({
      completion: 'result << "\\n";',
      multiLine: false,
      source: 'gemini',
    });

    // User typed 'res' matching start of 'result << "\n";'
    expect(cache.getContinuation('main.cpp', 'std::cout << res')).toEqual({
      completion: 'ult << "\\n";',
      multiLine: false,
      source: 'gemini',
    });

    // User diverged by typing 'xyz'
    expect(cache.getContinuation('main.cpp', 'std::cout << xyz')).toBeNull();

    // Different file misses
    expect(cache.getContinuation('other.cpp', 'std::cout << res')).toBeNull();
  });

  it('degrades gracefully to local prediction when cloud request fails or returns empty', async () => {
    let capturedProvider: {
      provideInlineCompletions: (
        model: unknown,
        position: { lineNumber: number; column: number },
        context: { triggerKind: number },
        token: { isCancellationRequested: boolean; onCancellationRequested: () => { dispose: () => void } }
      ) => Promise<{ items: Array<{ insertText: string }> } | undefined>;
    } | null = null;

    const fakeMonaco = {
      Range: class {
        constructor(
          public startLineNumber: number,
          public startColumn: number,
          public endLineNumber: number,
          public endColumn: number
        ) {}
      },
      languages: {
        InlineCompletionTriggerKind: { Automatic: 0, Explicit: 1 },
        registerInlineCompletionsProvider: (_langs: unknown, provider: typeof capturedProvider) => {
          capturedProvider = provider;
          return { dispose: vi.fn() };
        },
      },
    };

    const requestPrediction = vi.fn().mockRejectedValue(new Error('Network offline'));

    const disp = registerHybridPredictionProvider(
      fakeMonaco as never,
      () => ({
        files: [],
        activeFile: null,
        diagnostics: [],
        model: 'gemini-2.5-flash',
        serverHasGeminiKey: true,
        getApiKey: async () => 'test-key',
        requestPrediction,
      }),
      new PredictionCache()
    );

    const text = '// binary search';
    const fakeModel = {
      getLanguageId: () => 'cpp',
      uri: { path: '/main.cpp' },
      getOffsetAt: () => text.length,
      getValue: () => text,
    };
    const fakeToken = {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => {} }),
    };

    const result = await capturedProvider!.provideInlineCompletions(
      fakeModel,
      { lineNumber: 1, column: text.length + 1 },
      { triggerKind: 1 },
      fakeToken
    );

    expect(requestPrediction).toHaveBeenCalledTimes(1);
    expect(result?.items[0]?.insertText).toContain('int binarySearch(');

    disp.dispose();
  });

  it('uses cloud Gemini completion when available and caches for prefix continuation', async () => {
    let capturedProvider: {
      provideInlineCompletions: (
        model: unknown,
        position: { lineNumber: number; column: number },
        context: { triggerKind: number },
        token: { isCancellationRequested: boolean; onCancellationRequested: () => { dispose: () => void } }
      ) => Promise<{ items: Array<{ insertText: string }> } | undefined>;
    } | null = null;

    const fakeMonaco = {
      Range: class {
        constructor(
          public startLineNumber: number,
          public startColumn: number,
          public endLineNumber: number,
          public endColumn: number
        ) {}
      },
      languages: {
        InlineCompletionTriggerKind: { Automatic: 0, Explicit: 1 },
        registerInlineCompletionsProvider: (_langs: unknown, provider: typeof capturedProvider) => {
          capturedProvider = provider;
          return { dispose: vi.fn() };
        },
      },
    };

    const requestPrediction = vi.fn().mockResolvedValue({
      completion: 'std::sort(nums.begin(), nums.end());',
      multiLine: false,
      source: 'gemini',
    });

    const disp = registerHybridPredictionProvider(
      fakeMonaco as never,
      () => ({
        files: [],
        activeFile: null,
        diagnostics: [],
        model: 'gemini-2.5-flash',
        serverHasGeminiKey: false,
        getApiKey: async () => 'user-gemini-key',
        requestPrediction,
      }),
      new PredictionCache()
    );

    const prefix1 = '    ';
    const fakeToken = {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => {} }),
    };

    const first = await capturedProvider!.provideInlineCompletions(
      {
        getLanguageId: () => 'cpp',
        uri: { path: '/main.cpp' },
        getOffsetAt: () => prefix1.length,
        getValue: () => prefix1,
      },
      { lineNumber: 1, column: prefix1.length + 1 },
      { triggerKind: 1 }, // Explicit
      fakeToken
    );
    expect(first?.items[0]?.insertText).toBe('std::sort(nums.begin(), nums.end());');
    expect(requestPrediction).toHaveBeenCalledTimes(1);

    // User types 'std::so' -> should hit prefix-continuation cache without re-fetching!
    const prefix2 = '    std::so';
    const second = await capturedProvider!.provideInlineCompletions(
      {
        getLanguageId: () => 'cpp',
        uri: { path: '/main.cpp' },
        getOffsetAt: () => prefix2.length,
        getValue: () => prefix2,
      },
      { lineNumber: 1, column: prefix2.length + 1 },
      { triggerKind: 0 }, // Automatic
      fakeToken
    );
    expect(second?.items[0]?.insertText).toBe('rt(nums.begin(), nums.end());');
    expect(requestPrediction).toHaveBeenCalledTimes(1);

    disp.dispose();
  });

  it('replaces auto-closed delimiters and guards cout prediction against strings/semicolons', () => {
    const mainPredWithParen = getLocalInlinePrediction({
      prefix: 'int main(',
      suffix: ')',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 1,
      cursorColumn: 10,
    });
    expect(mainPredWithParen?.reason).toBe('structural:main-signature');
    expect(mainPredWithParen?.replaceSuffixLength).toBe(1);
    expect(mainPredWithParen?.completion).toBe(') {\n    return 0;\n}');

    const mainPredNoParen = getLocalInlinePrediction({
      prefix: 'int main(',
      suffix: '',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 1,
      cursorColumn: 10,
    });
    expect(mainPredNoParen?.replaceSuffixLength).toBeUndefined();

    const forPredWithParen = getLocalInlinePrediction({
      prefix: '    for (int i = 0;',
      suffix: ')',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 2,
      cursorColumn: 20,
    });
    expect(forPredWithParen?.reason).toBe('structural:for-loop');
    expect(forPredWithParen?.replaceSuffixLength).toBe(1);

    const incPredWithAngle = getLocalInlinePrediction({
      prefix: '#include <iost',
      suffix: '>',
      fileName: 'main.cpp',
      language: 'cpp',
      cursorLine: 1,
      cursorColumn: 15,
    });
    expect(incPredWithAngle?.completion).toBe('ream>');
    expect(incPredWithAngle?.replaceSuffixLength).toBe(1);

    expect(
      getLocalInlinePrediction({
        prefix: 'std::cout << "',
        suffix: '"',
        fileName: 'main.cpp',
        language: 'cpp',
        cursorLine: 1,
        cursorColumn: 15,
      })
    ).toBeNull();

    expect(
      getLocalInlinePrediction({
        prefix: 'std::cout << x',
        suffix: ';',
        fileName: 'main.cpp',
        language: 'cpp',
        cursorLine: 1,
        cursorColumn: 15,
      })
    ).toBeNull();
  });

  it('expands provider replacement range for auto-closed ) on int main( without stale cache reuse', async () => {
    let capturedProvider: {
      provideInlineCompletions: (
        model: unknown,
        position: { lineNumber: number; column: number },
        context: { triggerKind: number },
        token: { isCancellationRequested: boolean; onCancellationRequested: () => { dispose: () => void } }
      ) => Promise<{
        items: Array<{
          insertText: string;
          range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
        }>;
      } | undefined>;
    } | null = null;

    const fakeMonaco = {
      Range: class {
        constructor(
          public startLineNumber: number,
          public startColumn: number,
          public endLineNumber: number,
          public endColumn: number
        ) {}
      },
      languages: {
        InlineCompletionTriggerKind: { Automatic: 0, Explicit: 1 },
        registerInlineCompletionsProvider: (_langs: unknown, provider: typeof capturedProvider) => {
          capturedProvider = provider;
          return { dispose: vi.fn() };
        },
      },
    };

    const disp = registerHybridPredictionProvider(
      fakeMonaco as never,
      () => ({
        files: [],
        activeFile: null,
        diagnostics: [],
        model: '',
        serverHasGeminiKey: false,
        getApiKey: async () => null,
        requestPrediction: async () => ({ completion: '', multiLine: false, source: 'local' }),
      }),
      new PredictionCache()
    );

    const fakeToken = {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => {} }),
    };

    // With auto-closed ')' in suffix -> endColumn advances by 1 to consume ')'
    const withParen = await capturedProvider!.provideInlineCompletions(
      {
        getLanguageId: () => 'cpp',
        uri: { path: '/main.cpp' },
        getOffsetAt: () => 9,
        getValue: () => 'int main()',
      },
      { lineNumber: 1, column: 10 },
      { triggerKind: 0 },
      fakeToken
    );
    expect(withParen?.items[0]?.insertText).toBe(') {\n    return 0;\n}');
    expect(withParen?.items[0]?.range).toEqual({
      startLineNumber: 1,
      startColumn: 10,
      endLineNumber: 1,
      endColumn: 11,
    });

    // If user later removes ')' and re-triggers at same prefix -> range is zero-width (no stale cache)
    const withoutParen = await capturedProvider!.provideInlineCompletions(
      {
        getLanguageId: () => 'cpp',
        uri: { path: '/main.cpp' },
        getOffsetAt: () => 9,
        getValue: () => 'int main(',
      },
      { lineNumber: 1, column: 10 },
      { triggerKind: 0 },
      fakeToken
    );
    expect(withoutParen?.items[0]?.range).toEqual({
      startLineNumber: 1,
      startColumn: 10,
      endLineNumber: 1,
      endColumn: 10,
    });

    disp.dispose();
  });
});
