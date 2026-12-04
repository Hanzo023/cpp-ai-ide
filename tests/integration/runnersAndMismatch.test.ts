import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PSEUDOCODE_DIALECTS } from '../../shared/languages';
import type {
  ExecutionResult,
  ForeignSyntaxDiagnostic,
  RunRequest,
} from '../../shared/types';
import type { SyntaxCheckOutput } from '../../shared/serverContracts';
import { createHttpServer } from '../../server/index';

let serverHandle: ReturnType<typeof createHttpServer>;
let baseUrl = '';

async function postJson<T>(endpoint: string, body: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

beforeAll(async () => {
  serverHandle = createHttpServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => {
    serverHandle.server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = serverHandle.server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral HTTP port');
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await serverHandle.close();
});

describe('Multi-Language Runners, Universal Pseudocode & Cross-Language Mismatch Integration', () => {
  it('executes Python 3 with stdin, checks AST syntax errors, and parses runtime diagnostics', async () => {
    const pyRun = await postJson<ExecutionResult>('/api/run', {
      language: 'python',
      files: [{ name: 'main.py', content: 'name = input()\nprint("PY:", int(name) * 2)' }],
      entryFile: 'main.py',
      stdin: '21\n',
    } satisfies RunRequest);

    expect(pyRun.status).toBe(200);
    expect(pyRun.data.success).toBe(true);
    expect(pyRun.data.engine).toBe('python');
    expect(pyRun.data.stdout.trim()).toBe('PY: 42');
    expect(pyRun.data.foreignDiagnostics).toEqual([]);

    const pySyntaxErr = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'python',
        files: [{ name: 'bad.py', content: 'def broken(:\n    pass\n' }],
        entryFile: 'bad.py',
      } satisfies RunRequest
    );
    expect(pySyntaxErr.status).toBe(200);
    expect(pySyntaxErr.data.success).toBe(false);
    expect(pySyntaxErr.data.diagnostics[0]).toMatchObject({
      fileName: 'bad.py',
      severity: 'error',
      line: 1,
      source: 'python',
    });

    const pyRuntimeErr = await postJson<ExecutionResult>('/api/run', {
      language: 'python',
      files: [{ name: 'err.py', content: 'x = 1\ny = 1 / 0\n' }],
      entryFile: 'err.py',
    } satisfies RunRequest);
    expect(pyRuntimeErr.status).toBe(200);
    expect(pyRuntimeErr.data.success).toBe(false);
    expect(pyRuntimeErr.data.diagnostics[0]).toMatchObject({
      severity: 'error',
      line: 2,
      source: 'python',
    });
    expect(pyRuntimeErr.data.diagnostics[0].message).toContain('ZeroDivisionError');
    expect(pyRuntimeErr.data.stderr).not.toMatch(/cpp-studio-py-/i);
  });

  it('executes JavaScript (Node) and TypeScript (TSX) and reports syntax/runtime diagnostics', async () => {
    const jsRun = await postJson<ExecutionResult>('/api/run', {
      language: 'javascript',
      files: [{ name: 'app.js', content: 'const fs = require("fs"); console.log("JS_OK", 6 * 7);' }],
      entryFile: 'app.js',
    } satisfies RunRequest);
    expect(jsRun.status).toBe(200);
    expect(jsRun.data.success).toBe(true);
    expect(jsRun.data.engine).toBe('node');
    expect(jsRun.data.stdout.trim()).toBe('JS_OK 42');

    const jsCheck = await postJson<SyntaxCheckOutput>('/api/compile', {
      language: 'javascript',
      files: [{ name: 'bad.js', content: 'const x = (;\n' }],
      entryFile: 'bad.js',
    } satisfies RunRequest);
    expect(jsCheck.status).toBe(200);
    expect(jsCheck.data.success).toBe(false);
    expect(jsCheck.data.diagnostics[0]?.line).toBe(1);

    const tsRun = await postJson<ExecutionResult>('/api/run', {
      language: 'typescript',
      files: [
        {
          name: 'app.ts',
          content: 'interface Pair { a: number; b: number }\nconst p: Pair = { a: 10, b: 32 };\nconsole.log(`TS_SUM=${p.a + p.b}`);\n',
        },
      ],
      entryFile: 'app.ts',
    } satisfies RunRequest);
    expect(tsRun.status).toBe(200);
    expect(tsRun.data.success, `TS stderr: ${tsRun.data.stderr}`).toBe(true);
    expect(tsRun.data.engine).toBe('tsx');
    expect(tsRun.data.stdout.trim()).toBe('TS_SUM=42');
  });

  it('executes multi-statement SQLite queries with NULL handling and returns structured SqlResultSet[]', async () => {
    const sqlScript = `
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, note TEXT);
INSERT INTO users (id, name, note) VALUES (1, 'Alice', NULL);
INSERT INTO users (id, name, note) VALUES (2, 'Bob', 'Honor');

SELECT id, name, note FROM users ORDER BY id ASC;
SELECT COUNT(*) AS total, COUNT(note) AS with_note FROM users;
`;

    const res = await postJson<ExecutionResult>('/api/run', {
      language: 'sql',
      files: [{ name: 'queries.sql', content: sqlScript }],
      entryFile: 'queries.sql',
    } satisfies RunRequest);

    expect(res.status).toBe(200);
    expect(res.data.success, `SQL stderr: ${res.data.stderr}`).toBe(true);
    expect(res.data.engine).toBe('sqlite3');
    expect(res.data.sqlResults).toHaveLength(2);

    const first = res.data.sqlResults![0];
    expect(first.columns).toEqual(['id', 'name', 'note']);
    expect(first.rows).toEqual([
      [1, 'Alice', null],
      [2, 'Bob', 'Honor'],
    ]);

    const second = res.data.sqlResults![1];
    expect(second.columns).toEqual(['total', 'with_note']);
    expect(second.rows).toEqual([[2, 1]]);

    // SQL error returns diagnostic line
    const badSql = await postJson<ExecutionResult>('/api/run', {
      language: 'sql',
      files: [{ name: 'bad.sql', content: 'SELECT 1;\nSELEC FROM missing_table;\n' }],
      entryFile: 'bad.sql',
    } satisfies RunRequest);
    expect(badSql.status).toBe(200);
    expect(badSql.data.success).toBe(false);
    expect(badSql.data.diagnostics[0]).toMatchObject({
      severity: 'error',
      line: 2,
      source: 'sql',
    });
  });

  it('runs all 5 Universal Pseudocode dialects via /api/compile and /api/run with step traces', async () => {
    const stdins: Record<string, string> = {
      universal: 'Ada\n20\n',
      textbook: '10\n15\n',
      cambridge: '',
      french: '100\n',
      ib_ap: '82\n',
    };
    const expectedOutputs: Record<string, string> = {
      universal: 'Hello Ada, in 5 years you will be 25!',
      textbook: 'Sum of 10 and 15 is:',
      cambridge: 'Final Sum = 15',
      french: 'Prix TTC : 120',
      ib_ap: 'Pass with score: 82',
    };

    for (const dialect of PSEUDOCODE_DIALECTS) {
      const checkRes = await postJson<SyntaxCheckOutput>('/api/compile', {
        language: 'pseudocode',
        dialect: dialect.id,
        files: [{ name: 'algo.pseudo', content: dialect.sampleCode }],
        entryFile: 'algo.pseudo',
      } satisfies RunRequest);

      expect(checkRes.status).toBe(200);
      expect(checkRes.data.success, `Syntax check failed for ${dialect.id}`).toBe(true);
      expect(checkRes.data.diagnostics).toEqual([]);

      const runRes = await postJson<ExecutionResult>('/api/run', {
        language: 'pseudocode',
        dialect: dialect.id,
        files: [{ name: 'algo.pseudo', content: dialect.sampleCode }],
        entryFile: 'algo.pseudo',
        stdin: stdins[dialect.id],
      } satisfies RunRequest);

      expect(runRes.status).toBe(200);
      expect(runRes.data.success, `Pseudocode failed for ${dialect.id}: ${runRes.data.stderr}`).toBe(true);
      expect(runRes.data.engine).toBe('pseudocode');
      expect(runRes.data.stdout).toContain(expectedOutputs[dialect.id]);
      expect(runRes.data.steps?.length).toBeGreaterThan(0);
    }
  });

  it('detects cross-language mismatches (foreignDiagnostics) accurately and ignores strings/comments', async () => {
    // 1. Python pasted into .cpp
    const pyInCpp = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'cpp',
        files: [{ name: 'main.cpp', content: 'def foo(x):\n    return x + 1\n' }],
        entryFile: 'main.cpp',
      } satisfies RunRequest
    );
    expect(pyInCpp.status).toBe(200);
    expect(pyInCpp.data.foreignDiagnostics.length).toBeGreaterThan(0);
    expect(pyInCpp.data.foreignDiagnostics[0]).toMatchObject({
      category: 'foreign_syntax',
      selectedLanguage: 'cpp',
      detectedLanguage: 'python',
    });
    expect(pyInCpp.data.foreignDiagnostics[0].actions[0].targetLanguage).toBe('python');

    // 2. JS pasted into .cpp
    const jsInCpp = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'cpp',
        files: [{ name: 'main.cpp', content: 'console.log("hello");\n' }],
        entryFile: 'main.cpp',
      } satisfies RunRequest
    );
    expect(jsInCpp.data.foreignDiagnostics[0]?.detectedLanguage).toBe('javascript');

    // 3. Pseudocode pasted into .cpp
    const pseudoInCpp = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'cpp',
        files: [{ name: 'main.cpp', content: 'BEGIN\nDISPLAY "Hi"\nEND\n' }],
        entryFile: 'main.cpp',
      } satisfies RunRequest
    );
    expect(pseudoInCpp.data.foreignDiagnostics.some((d) => d.detectedLanguage === 'pseudocode')).toBe(true);

    // 4. C++ pasted into .py and .pseudo
    const cppInPy = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'python',
        files: [{ name: 'main.py', content: '#include <iostream>\nstd::cout << "hi";\n' }],
        entryFile: 'main.py',
      } satisfies RunRequest
    );
    expect(cppInPy.data.foreignDiagnostics.some((d) => d.detectedLanguage === 'cpp')).toBe(true);

    const cppInPseudo = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'pseudocode',
        files: [{ name: 'algo.pseudo', content: '#include <iostream>\nint main() { std::cout << 1; }\n' }],
        entryFile: 'algo.pseudo',
      } satisfies RunRequest
    );
    expect(cppInPseudo.data.foreignDiagnostics.some((d) => d.detectedLanguage === 'cpp')).toBe(true);

    // 5. Negative case: C++ string literal & comment containing foreign syntax MUST emit 0 foreignDiagnostics
    const negativeCpp = await postJson<ExecutionResult>('/api/run', {
      language: 'cpp',
      files: [
        {
          name: 'safe.cpp',
          content: [
            '#include <iostream>',
            'int main() {',
            '    // def foo(): console.log("hi"); DISPLAY "x"',
            '    std::cout << "def foo():" << std::endl;',
            '    return 0;',
            '}',
            '',
          ].join('\n'),
        },
      ],
      entryFile: 'safe.cpp',
      standard: 'c++23',
    } satisfies RunRequest);

    expect(negativeCpp.status).toBe(200);
    expect(negativeCpp.data.success).toBe(true);
    expect(negativeCpp.data.foreignDiagnostics).toEqual([]);
  });

  it('handles HTML iframe runner and highlight-only languages cleanly without crashing', async () => {
    const htmlRes = await postJson<ExecutionResult>('/api/run', {
      language: 'html',
      files: [{ name: 'index.html', content: '<!DOCTYPE html><html><body><h1>Hi</h1></body></html>' }],
      entryFile: 'index.html',
    } satisfies RunRequest);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.data.success).toBe(true);
    expect(htmlRes.data.engine).toBe('iframe');

    const highlightRes = await postJson<ExecutionResult>('/api/run', {
      language: 'ruby',
      files: [{ name: 'main.rb', content: 'puts "hello"' }],
      entryFile: 'main.rb',
    } satisfies RunRequest);
    expect(highlightRes.status).toBe(200);
    expect(highlightRes.data.success).toBe(false);
    expect(highlightRes.data.stderr).toContain('syntax-highlighted only');
  });
});
