import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AssemblyResult,
  CapabilitiesResponse,
  CompilerDiagnostic,
  ExecutionResult,
  ForeignSyntaxDiagnostic,
  RunRequest,
} from '../../shared/types';
import type { SyntaxCheckOutput } from '../../shared/serverContracts';
import { createHttpServer } from '../../server/index';

function hasCpp23PrintHeader(): boolean {
  try {
    execFileSync('g++', ['-std=c++23', '-x', 'c++', '-fsyntax-only', '-'], {
      input: '#include <print>\nint main() { return 0; }\n',
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 5_000,
    });
    return true;
  } catch {
    return false;
  }
}

const HAS_STD_PRINT = hasCpp23PrintHeader();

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

describe('C++ Toolchain, Workspace 1-12, SARIF 2.1.0 & Intel Assembly Integration', () => {
  it('exposes /api/health and /api/capabilities with real GCC 16 + GDB + sandbox', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; status: string };
    expect(health.ok).toBe(true);
    expect(health.status).toBe('ok');

    const capRes = await fetch(`${baseUrl}/api/capabilities?refresh=true`);
    expect(capRes.status).toBe(200);
    const caps = (await capRes.json()) as CapabilitiesResponse;
    expect(caps.sandboxAvailable).toBe(true);
    expect(caps.cppStandards).toContain('c++23');
    expect(caps.cppStandards).toContain('c++26');

    const cppCap = caps.languages.find((l) => l.id === 'cpp');
    expect(cppCap).toBeDefined();
    expect(cppCap?.available).toBe(true);
    expect(cppCap?.supportsDebug).toBe(true);
    expect(cppCap?.supportsAssembly).toBe(true);
  });

  it('compiles and executes all 12 sample lab programs (1.cpp–12.cpp) with -std=c++23', async () => {
    const cases: Array<{ file: string; content: string; stdin?: string; expectedSubstrings: string[] }> = [
      {
        file: '1.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    std::cout << "Hello Future Hackers!\\n";',
          '    std::cout << "Welcome to Lab Week2\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        expectedSubstrings: ['Hello Future Hackers!', 'Welcome to Lab Week2'],
      },
      {
        file: '2.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    std::cout << "Hello\\nFuture\\nHackers!\\n";',
          '    std::cout << "Welcome\\nto\\nLab\\nWeek2\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        expectedSubstrings: ['Hello\nFuture\nHackers!', 'Welcome\nto\nLab\nWeek2'],
      },
      {
        file: '3.cpp',
        content: [
          '#include <iostream>',
          '#include <string>',
          'int main() {',
          '    std::string studentId;',
          '    std::cout << "Enter your StudentID: ";',
          '    std::cin >> studentId;',
          '    std::cout << studentId << "@student.curtin.edu.my\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '20260001\n',
        expectedSubstrings: ['Enter your StudentID:', '20260001@student.curtin.edu.my'],
      },
      {
        file: '4.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    double num = 0;',
          '    std::cout << "Enter a number: ";',
          '    std::cin >> num;',
          '    std::cout << "The number entered was " << num << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '42.5\n',
        expectedSubstrings: ['Enter a number:', 'The number entered was 42.5'],
      },
      {
        file: '5.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    int num = 0;',
          '    std::cout << "Enter a number: ";',
          '    std::cin >> num;',
          '    std::cout << "The square of " << num << " is " << (num * num) << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '7\n',
        expectedSubstrings: ['Enter a number:', 'The square of 7 is 49'],
      },
      {
        file: '6.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    double side = 0;',
          '    std::cout << "Please enter the side length of the square: ";',
          '    std::cin >> side;',
          '    std::cout << "The Perimeter of a Square is: " << (4 * side) << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '5\n',
        expectedSubstrings: ['Please enter the side length of the square:', 'The Perimeter of a Square is: 20'],
      },
      {
        file: '7.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    double a = 0, b = 0, h = 0;',
          '    std::cin >> a >> b >> h;',
          '    std::cout << "The Area of the Trapezium is: " << (0.5 * (a + b) * h) << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '4\n6\n5\n',
        expectedSubstrings: ['The Area of the Trapezium is: 25'],
      },
      {
        file: '8.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    double t1 = 0, t2 = 0;',
          '    std::cin >> t1 >> t2;',
          '    std::cout << "The average marks for Test1 and Test2 marks: " << ((t1 + t2) / 2.0) << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '80\n90\n',
        expectedSubstrings: ['The average marks for Test1 and Test2 marks: 85'],
      },
      {
        file: '9.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    int n = 0;',
          '    std::cin >> n;',
          '    std::cout << n << (n % 2 == 0 ? " is an even number" : " is an odd number") << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '7\n',
        expectedSubstrings: ['7 is an odd number'],
      },
      {
        file: '10.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    int age = 0;',
          '    std::cin >> age;',
          '    if (age >= 18) {',
          '        std::cout << "You are eligable to vote\\n";',
          '    } else {',
          '        std::cout << "You are not eligable to vote\\n";',
          '    }',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '20\n',
        expectedSubstrings: ['You are eligable to vote'],
      },
      {
        file: '11.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    int a = 0, b = 0;',
          '    std::cin >> a >> b;',
          '    int diff = a > b ? (a - b) : (b - a);',
          '    std::cout << "the difference of the two numbers are: " << diff << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '3\n10\n',
        expectedSubstrings: ['the difference of the two numbers are: 7'],
      },
      {
        file: '12.cpp',
        content: [
          '#include <iostream>',
          'int main() {',
          '    double t1 = 0, t2 = 0;',
          '    std::cin >> t1 >> t2;',
          '    if (t2 > t1) {',
          '        std::cout << "Test2 mark is higher!\\n";',
          '    } else if (t1 > t2) {',
          '        std::cout << "Test1 mark is higher!\\n";',
          '    } else {',
          '        std::cout << "Both marks are equal!\\n";',
          '    }',
          '    std::cout << "The average marks for Test1 and Test2 marks: " << ((t1 + t2) / 2.0) << "\\n";',
          '    return 0;',
          '}',
          '',
        ].join('\n'),
        stdin: '85\n95\n',
        expectedSubstrings: ['Test2 mark is higher!', 'The average marks for Test1 and Test2 marks: 90'],
      },
    ];

    for (const tc of cases) {
      const payload: RunRequest = {
        language: 'cpp',
        files: [{ name: tc.file, content: tc.content }],
        entryFile: tc.file,
        stdin: tc.stdin,
        standard: 'c++23',
        buildMode: 'single',
      };

      const { status, data } = await postJson<ExecutionResult>('/api/run', payload);
      expect(status, `HTTP status for ${tc.file}`).toBe(200);
      expect(data.success, `Execution failed for ${tc.file}: ${data.stderr}`).toBe(true);
      expect(data.exitCode, `Exit code for ${tc.file}`).toBe(0);
      expect(data.engine).toBe('g++');
      const normStdout = data.stdout.replace(/\r\n/g, '\n');
      for (const expected of tc.expectedSubstrings) {
        expect(normStdout, `${tc.file} stdout`).toContain(expected);
      }
    }
  }, 60_000);

  it.skipIf(!HAS_STD_PRINT)(
    'compiles and executes -std=c++23 and -std=c++26 with <print> (std::println)',
    async () => {
    const code = [
      '#include <print>',
      'int main() {',
      '  std::println("C++26 print: {} + {} = {}", 19, 23, 42);',
      '  return 0;',
      '}',
      '',
    ].join('\n');

    for (const standard of ['c++23', 'c++26'] as const) {
      const { status, data } = await postJson<ExecutionResult>('/api/run', {
        language: 'cpp',
        files: [{ name: 'main.cpp', content: code }],
        entryFile: 'main.cpp',
        standard,
      } satisfies RunRequest);

      expect(status).toBe(200);
      expect(data.success, `${standard} <print> stderr: ${data.stderr}`).toBe(true);
      expect(data.exitCode).toBe(0);
      expect(data.stdout.trim()).toBe('C++26 print: 19 + 23 = 42');
    }
  });

  it('handles single-mode companion headers vs multi-mode duplicate main() diagnostics and binary caching', async () => {
    const files = [
      {
        name: 'math_utils.h',
        content: '#pragma once\nint add_ints(int a, int b);\n',
      },
      {
        name: 'math_utils.cpp',
        content: '#include "math_utils.h"\nint add_ints(int a, int b) { return a + b; }\n',
      },
      {
        name: 'main.cpp',
        content:
          '#include <iostream>\n#include "math_utils.h"\nint main() { std::cout << add_ints(12, 30) << "\\n"; return 0; }\n',
      },
      {
        name: 'other.cpp',
        content: '#include <iostream>\nint main() { std::cout << "other\\n"; return 0; }\n',
      },
    ];

    const first = await postJson<ExecutionResult>('/api/run', {
      language: 'cpp',
      files,
      entryFile: 'main.cpp',
      buildMode: 'single',
      standard: 'c++23',
    } satisfies RunRequest);

    expect(first.status).toBe(200);
    expect(first.data.success, `Single mode stderr: ${first.data.stderr}`).toBe(true);
    expect(first.data.stdout.trim()).toBe('42');

    // Second identical run should hit SHA-256 binary cache
    const second = await postJson<ExecutionResult>('/api/run', {
      language: 'cpp',
      files,
      entryFile: 'main.cpp',
      buildMode: 'single',
      standard: 'c++23',
    } satisfies RunRequest);
    expect(second.status).toBe(200);
    expect(second.data.success).toBe(true);
    expect(second.data.cached).toBe(true);
    expect(second.data.stdout.trim()).toBe('42');

    // Multi mode with two main() definitions must fail with linker error
    const multi = await postJson<ExecutionResult>('/api/run', {
      language: 'cpp',
      files,
      entryFile: 'main.cpp',
      buildMode: 'multi',
      standard: 'c++23',
    } satisfies RunRequest);
    expect(multi.status).toBe(200);
    expect(multi.data.success).toBe(false);
    expect(multi.data.exitCode).not.toBe(0);
    expect(multi.data.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });

  it('emits accurate SARIF 2.1.0 line/column diagnostics and strips host tmpDir/build paths in /api/compile and /api/run', async () => {
    const brokenCode = [
      '#include <iostream>',
      'int main() {',
      '    int value = "not_an_int";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const compileRes = await postJson<SyntaxCheckOutput & { foreignDiagnostics: ForeignSyntaxDiagnostic[] }>(
      '/api/compile',
      {
        language: 'cpp',
        files: [{ name: 'broken.cpp', content: brokenCode }],
        entryFile: 'broken.cpp',
        standard: 'c++23',
      } satisfies RunRequest
    );

    expect(compileRes.status).toBe(200);
    expect(compileRes.data.success).toBe(false);
    expect(compileRes.data.diagnostics.length).toBeGreaterThan(0);

    const primaryErr = compileRes.data.diagnostics.find((d: CompilerDiagnostic) => d.severity === 'error');
    expect(primaryErr).toBeDefined();
    expect(primaryErr?.fileName).toBe('broken.cpp');
    expect(primaryErr?.line).toBe(3);
    expect(primaryErr?.column).toBeGreaterThanOrEqual(5);
    expect(primaryErr?.source).toBe('sarif');

    const compileJsonStr = JSON.stringify(compileRes.data);
    expect(compileJsonStr).not.toMatch(/cpp-studio-/i);
    expect(compileJsonStr).not.toMatch(/AppData[\\/]Local[\\/]Temp/i);
    expect(compileJsonStr).not.toContain('originalUriBaseIds');
    expect(compileJsonStr).not.toContain('cc1plus');
    expect(compileJsonStr).not.toMatch(/C:\\\\Users\\\\/i);
    expect(compileRes.data.rawStderr).not.toMatch(/cpp-studio-/i);
    expect(compileRes.data.rawStderr).not.toContain('originalUriBaseIds');

    const runRes = await postJson<ExecutionResult>('/api/run', {
      language: 'cpp',
      files: [{ name: 'broken.cpp', content: brokenCode }],
      entryFile: 'broken.cpp',
      standard: 'c++23',
    } satisfies RunRequest);

    expect(runRes.status).toBe(200);
    expect(runRes.data.success).toBe(false);
    expect(runRes.data.diagnostics.length).toBeGreaterThan(0);
    expect(runRes.data.diagnostics[0].line).toBe(3);

    const runJsonStr = JSON.stringify(runRes.data);
    expect(runJsonStr).not.toMatch(/cpp-studio-/i);
    expect(runJsonStr).not.toMatch(/AppData[\\/]Local[\\/]Temp/i);
    expect(runJsonStr).not.toContain('originalUriBaseIds');
  });

  it('generates Intel assembly with mapped sourceLine entries in both O0 and O2 without temp path leaks', async () => {
    const code = [
      '#include <iostream>',
      'int square(int n) {',
      '    return n * n;',
      '}',
      'int main() {',
      '    int v = square(7);',
      '    std::cout << v << "\\n";',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    for (const optimization of ['O0', 'O2'] as const) {
      const { status, data } = await postJson<AssemblyResult>('/api/assembly', {
        language: 'cpp',
        files: [{ name: 'asm_demo.cpp', content: code }],
        entryFile: 'asm_demo.cpp',
        standard: 'c++23',
        optimization,
      });

      expect(status).toBe(200);
      expect(data.success, `ASM generation failed for ${optimization}: ${data.error}`).toBe(true);
      expect(data.optimization).toBe(optimization);
      expect(data.asmLines.length).toBeGreaterThan(10);

      const mappedLines = data.asmLines.filter(
        (l) => typeof l.sourceLine === 'number' && l.sourceLine >= 2 && l.sourceLine <= 9
      );
      expect(mappedLines.length, `Expected mapped .loc sourceLine entries in ${optimization}`).toBeGreaterThan(0);

      // Verify Intel syntax indicators (e.g., DWORD PTR / rsp / rbp, not AT&T %rax)
      expect(data.rawAsm).toMatch(/\.intel_syntax\s+noprefix|PTR\s+|mov\s+[er][abcds]/i);
      expect(data.rawAsm).not.toMatch(/cpp-studio-asm-/i);
      expect(data.rawAsm).not.toMatch(/AppData[\\/]Local[\\/]Temp/i);
    }
  });

  it('compiles and runs C17/C23 programs and captures linker diagnostics without temp-path leaks', async () => {
    const cCode = [
      '#include <stdio.h>',
      'int main(void) {',
      '    int arr[] = {3, 7, 12};',
      '    printf("C_SUM=%d\\n", arr[0] + arr[1] + arr[2]);',
      '    return 0;',
      '}',
      '',
    ].join('\n');

    const cRun = await postJson<ExecutionResult>('/api/run', {
      language: 'c',
      files: [{ name: 'main.c', content: cCode }],
      entryFile: 'main.c',
      standard: 'c17',
    } satisfies RunRequest);

    expect(cRun.status).toBe(200);
    expect(cRun.data.success, `C17 stderr: ${cRun.data.stderr}`).toBe(true);
    expect(cRun.data.engine).toBe('gcc');
    expect(cRun.data.stdout.trim()).toBe('C_SUM=22');

    const linkerFailCode = [
      'void missing_symbol_xyz();',
      'int main() { missing_symbol_xyz(); return 0; }',
      '',
    ].join('\n');

    const linkRes = await postJson<ExecutionResult>('/api/run', {
      language: 'cpp',
      files: [{ name: 'linkerr.cpp', content: linkerFailCode }],
      entryFile: 'linkerr.cpp',
      standard: 'c++23',
    } satisfies RunRequest);

    expect(linkRes.status).toBe(200);
    expect(linkRes.data.success).toBe(false);
    expect(linkRes.data.exitCode).not.toBe(0);
    expect(linkRes.data.diagnostics.some((d) => d.severity === 'error')).toBe(true);
    const jsonStr = JSON.stringify(linkRes.data);
    expect(jsonStr).not.toMatch(/cpp-studio-/i);
    expect(jsonStr).not.toMatch(/AppData[\\/]Local[\\/]Temp/i);
  });
});
