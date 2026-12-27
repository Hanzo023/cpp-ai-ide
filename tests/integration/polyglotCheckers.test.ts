import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PSEUDOCODE_DIALECTS } from '../../shared/languages';
import { analyzePseudocode, checkPseudocodeSyntax, parsePseudocode } from '../../shared/pseudocode/index';
import type {
  CapabilitiesResponse,
  ForeignSyntaxDiagnostic,
  RunRequest,
} from '../../shared/types';
import type { SyntaxCheckOutput } from '../../shared/serverContracts';
import { createHttpServer } from '../../server/index';

type CheckResponse = SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] };

let serverHandle: ReturnType<typeof createHttpServer>;
let baseUrl = '';

async function postCompile(body: RunRequest): Promise<{ status: number; data: CheckResponse }> {
  const res = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as CheckResponse;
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

describe('Gate B1: Polyglot Zero-Setup Diagnostics Engine', () => {
  it('exposes honest checker capabilities in /api/capabilities including sanitizer link-probes', async () => {
    const res = await fetch(`${baseUrl}/api/capabilities?refresh=true`);
    expect(res.status).toBe(200);
    const caps = (await res.json()) as CapabilitiesResponse;

    expect(caps.checkers).toBeDefined();
    const checkers = caps.checkers!;

    // Always-available zero-setup engines
    expect(checkers.pythonAst?.available).toBe(true);
    expect(checkers.tsc?.available).toBe(true);
    expect(checkers.html?.available).toBe(true);
    expect(checkers.sqlite?.available).toBe(true);
    expect(checkers.pseudocode?.available).toBe(true);

    // Local WinLibs host tools
    expect(checkers.cppcheck?.available).toBe(true);
    expect(checkers.ccache?.available).toBe(true);
    expect(checkers.biome?.available).toBe(true);

    // On Windows MinGW, sanitizers fail to link and must honestly report false
    if (process.platform === 'win32') {
      expect(checkers.asan?.available).toBe(false);
      expect(checkers.ubsan?.available).toBe(false);
      expect(checkers.tsan?.available).toBe(false);
      expect(checkers.asan?.note).toMatch(/unavailable|probe failed|error/i);
    }

    // Missing SDKs/CLIs honestly report boolean false (not faked true)
    for (const id of ['dotnet', 'java', 'go', 'rust', 'shellcheck', 'ruff'] as const) {
      expect(typeof checkers[id]?.available).toBe('boolean');
    }
    const dotnetLang = caps.languages.find((l) => l.id === 'csharp');
    expect(checkers.dotnet?.available).toBe(dotnetLang?.available);
  }, 30_000);

  it('runs C++ deepCheck (Cppcheck) and strictMode flags without temp-path leaks', async () => {
    const cppBuggy = [
      'int main() {',
      '    int arr[3] = {1, 2, 3};',
      '    int x = 10;',
      '    if (x == 10) {',
      '        int x = 20;',
      '        (void)x;',
      '    }',
      '    return arr[5];',
      '}',
      '',
    ].join('\n');

    const deepRes = await postCompile({
      language: 'cpp',
      files: [{ name: 'buggy.cpp', content: cppBuggy }],
      entryFile: 'buggy.cpp',
      standard: 'c++23',
      deepCheck: true,
      strictMode: true,
    });

    expect(deepRes.status).toBe(200);
    expect(deepRes.data.diagnostics.length).toBeGreaterThan(0);

    const cppcheckDiag = deepRes.data.diagnostics.find((d) => d.source === 'cppcheck');
    expect(cppcheckDiag, `Expected cppcheck diagnostic, got: ${JSON.stringify(deepRes.data.diagnostics)}`).toBeDefined();
    expect(cppcheckDiag?.fileName).toBe('buggy.cpp');
    expect(cppcheckDiag?.line).toBe(8);

    const shadowDiag = deepRes.data.diagnostics.find((d) => /shadow/i.test(d.message));
    expect(shadowDiag, 'Expected -Wshadow diagnostic in strictMode').toBeDefined();

    const serialized = JSON.stringify(deepRes.data);
    expect(serialized).not.toMatch(/cpp-studio-/i);
    expect(serialized).not.toMatch(/AppData[\\/]Local[\\/]Temp/i);
  }, 30_000);

  it('runs zero-setup Python stdlib AST linter catching all 5 bug patterns accurately', async () => {
    const pyCode = [
      'import os',
      'def demo(items=[]):',
      '    unused_var = 123',
      '    if items == None:',
      '        try:',
      '            return 1',
      '            dead_code = 2',
      '        except:',
      '            return 0',
      '    return len(items)',
      '',
    ].join('\n');

    const res = await postCompile({
      language: 'python',
      files: [{ name: 'lint_me.py', content: pyCode }],
      entryFile: 'lint_me.py',
    });

    expect(res.status).toBe(200);
    expect(res.data.success).toBe(true); // warnings only, no syntax error
    const diags = res.data.diagnostics;
    expect(diags.every((d) => d.source === 'python')).toBe(true);

    expect(diags.find((d) => d.ruleId === 'py/unused-import' && d.line === 1)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'py/mutable-default' && d.line === 2)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'py/unused-variable' && d.line === 3)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'py/compare-none' && d.line === 4)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'py/unreachable-code' && d.line === 7)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'py/bare-except' && d.line === 8)).toBeDefined();

    expect(JSON.stringify(res.data)).not.toMatch(/cpp-studio-pycheck-/i);
  });

  it('runs virtual in-process TypeScript CompilerHost (with strictMode) and local Biome CLI', async () => {
    const tsCode = [
      'function greet(name) {',
      '  const unusedLocal = 42;',
      '  const count: number = "not a number";',
      '  return `${name}: ${count}`;',
      '}',
      'greet("Ada");',
      '',
    ].join('\n');

    const nonStrict = await postCompile({
      language: 'typescript',
      files: [{ name: 'app.ts', content: tsCode }],
      entryFile: 'app.ts',
      strictMode: false,
    });
    expect(nonStrict.status).toBe(200);
    expect(nonStrict.data.success).toBe(false);
    const typeErr = nonStrict.data.diagnostics.find((d) => d.source === 'tsc' && d.line === 3);
    expect(typeErr).toBeDefined();
    expect(typeErr?.ruleId).toBe('TS2322');
    expect(nonStrict.data.diagnostics.some((d) => d.ruleId === 'TS6133')).toBe(false);

    const strict = await postCompile({
      language: 'typescript',
      files: [{ name: 'app.ts', content: tsCode }],
      entryFile: 'app.ts',
      strictMode: true,
      deepCheck: true,
    });
    expect(strict.status).toBe(200);
    expect(strict.data.success).toBe(false);
    expect(strict.data.diagnostics.some((d) => d.source === 'tsc' && d.ruleId === 'TS6133' && d.line === 2)).toBe(true);
    expect(strict.data.diagnostics.some((d) => d.source === 'tsc' && d.ruleId === 'TS7006' && d.line === 1)).toBe(true);
    expect(strict.data.checkersUsed).toContain('tsc');
    expect(strict.data.checkersUsed).toContain('biome');
    expect(JSON.stringify(strict.data)).not.toMatch(/cpp-studio-biome-/i);

    // JavaScript check catches undeclared/invalid syntax cleanly
    const jsRes = await postCompile({
      language: 'javascript',
      files: [{ name: 'bad.js', content: 'const a = 1;\nconst b = (;\n' }],
      entryFile: 'bad.js',
    });
    expect(jsRes.status).toBe(200);
    expect(jsRes.data.success).toBe(false);
    expect(jsRes.data.diagnostics[0]?.line).toBe(2);
    expect(jsRes.data.diagnostics[0]?.source).toBe('tsc');
  }, 20_000);

  it('dry-runs SQLite :memory: syntax and schema checks with line-accurate source=sql errors', async () => {
    const validSql = [
      'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);',
      "INSERT INTO items VALUES (1, 'Pen');",
      'SELECT id, name FROM items;',
      '',
    ].join('\n');

    const okRes = await postCompile({
      language: 'sql',
      files: [{ name: 'ok.sql', content: validSql }],
      entryFile: 'ok.sql',
    });
    expect(okRes.status).toBe(200);
    expect(okRes.data.success).toBe(true);
    expect(okRes.data.diagnostics).toEqual([]);

    const badSql = [
      'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);',
      'SELECT missing_col FROM items;',
      'SELEC * FROM items;',
      '',
    ].join('\n');

    const errRes = await postCompile({
      language: 'sql',
      files: [{ name: 'bad.sql', content: badSql }],
      entryFile: 'bad.sql',
    });
    expect(errRes.status).toBe(200);
    expect(errRes.data.success).toBe(false);
    expect(errRes.data.diagnostics.every((d) => d.source === 'sql')).toBe(true);
    expect(errRes.data.diagnostics.some((d) => d.line === 2 && /missing_col/i.test(d.message))).toBe(true);
    expect(errRes.data.diagnostics.some((d) => d.line === 3 && /syntax error/i.test(d.message))).toBe(true);
  });

  it('validates HTML structure, accessibility alt, duplicate ids, and inline script syntax', async () => {
    const validHtml = [
      '<!DOCTYPE html>',
      '<html>',
      '<head><meta charset="utf-8"><title>Demo</title></head>',
      '<body>',
      '  <img src="pic.png" alt="Logo">',
      '  <div id="hero"><br><p>Hello</p></div>',
      '  <script>const x = 1 + 2; console.log(x);</script>',
      '</body>',
      '</html>',
      '',
    ].join('\n');

    const okRes = await postCompile({
      language: 'html',
      files: [{ name: 'ok.html', content: validHtml }],
      entryFile: 'ok.html',
    });
    expect(okRes.status).toBe(200);
    expect(okRes.data.success).toBe(true);
    expect(okRes.data.diagnostics).toEqual([]);

    const badHtml = [
      '<!DOCTYPE html>',
      '<html>',
      '<body>',
      '  <div id="dup">',
      '    <span id="dup">mismatch</div>',
      '  <img src="a.png">',
      '  <script>',
      '    const broken = (;',
      '  </script>',
      '</body>',
      '</html>',
      '',
    ].join('\n');

    const errRes = await postCompile({
      language: 'html',
      files: [{ name: 'bad.html', content: badHtml }],
      entryFile: 'bad.html',
    });
    expect(errRes.status).toBe(200);
    expect(errRes.data.success).toBe(false);
    const diags = errRes.data.diagnostics;
    expect(diags.every((d) => d.source === 'html')).toBe(true);

    expect(diags.find((d) => d.ruleId === 'html/duplicate-id' && d.line === 5)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'html/unclosed-tag' && d.message.includes('span'))).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'html/missing-alt' && d.line === 6)).toBeDefined();
    expect(diags.find((d) => d.ruleId === 'html/inline-script-syntax' && d.line === 8)).toBeDefined();
  });

  it('runs offline pseudocode static analyzer for uninitialized, unused, duplicate label, and type mismatch', async () => {
    // 1. All 5 built-in dialect samples remain clean (0 diagnostics)
    for (const dialect of PSEUDOCODE_DIALECTS) {
      expect(checkPseudocodeSyntax(dialect.sampleCode, dialect.id), dialect.id).toEqual([]);
    }

    // 2. Static issues detected offline AND via /api/compile
    const pseudoCode = [
      'BEGIN',
      '  DECLARE count : INTEGER',
      '  DECLARE unusedVar : STRING',
      '  OUTPUT count',
      '  count <- "hello"',
      '  loopStart:',
      '  loopStart:',
      'END',
      '',
    ].join('\n');

    const parsed = parsePseudocode(pseudoCode, 'universal');
    const directDiags = analyzePseudocode(parsed.program, pseudoCode);
    expect(directDiags.some((d) => d.ruleId === 'pseudocode/uninitialized-variable' && d.line === 4)).toBe(true);
    expect(directDiags.some((d) => d.ruleId === 'pseudocode/unused-variable' && d.line === 3)).toBe(true);
    expect(directDiags.some((d) => d.ruleId === 'pseudocode/type-mismatch' && d.line === 5)).toBe(true);
    expect(directDiags.some((d) => d.ruleId === 'pseudocode/duplicate-label' && d.line === 7)).toBe(true);

    const apiRes = await postCompile({
      language: 'pseudocode',
      dialect: 'universal',
      files: [{ name: 'algo.pseudo', content: pseudoCode }],
      entryFile: 'algo.pseudo',
    });
    expect(apiRes.status).toBe(200);
    // Duplicate label is an error, wait — check line-level parse error vs analyzer error
    expect(apiRes.data.diagnostics.length).toBeGreaterThan(0);
    expect(apiRes.data.diagnostics.every((d) => d.source === 'pseudocode')).toBe(true);
  });
});
