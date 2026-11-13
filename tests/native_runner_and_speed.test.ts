import { describe, it, expect } from 'vitest';
import { NativeRunner } from '../server/compiler/native_runner';
import path from 'path';

describe('NativeRunner: Multi-File Collision & Speed Optimizations', () => {
  describe('1. int main() Detection & Comment Stripping', () => {
    it('correctly identifies main entry points in standard C++', () => {
      expect(NativeRunner.containsMain('int main() { return 0; }')).toBe(true);
      expect(NativeRunner.containsMain('int main(int argc, char** argv) { return 0; }')).toBe(true);
      expect(NativeRunner.containsMain('auto main() -> int { return 0; }')).toBe(true);
      expect(NativeRunner.containsMain('void main() {}')).toBe(true);
    });

    it('does not falsely trigger on comments mentioning main', () => {
      const codeWithComments = `
        // In student homework, int main() is defined elsewhere
        /*
          int main() {
             test();
          }
        */
        void helper() {
          int x = 10;
        }
      `;
      expect(NativeRunner.containsMain(codeWithComments)).toBe(false);
    });
  });

  describe('2. Smart Single-File vs Multi-File Resolution', () => {
    const tmpDir = '/tmp/cpp_ide_mock';

    it('compiles ONLY the active file when multiple files contain main()', () => {
      const fileMap = new Map<string, string>([
        ['main.cpp', 'int main() { return 1; }'],
        ['2.cpp', 'int main() { return 2; }'],
        ['3.cpp', 'int main() { return 3; }'],
        ['4.cpp', 'int main() { return 4; }'],
        ['5.cpp', 'int main() { return 5; }'],
        ['6.cpp', 'int main() { return 6; }'],
      ]);

      const result = NativeRunner.resolveTranslationUnits(
        tmpDir,
        fileMap,
        '6.cpp',
        'int main() { return 6; }',
        'single'
      );

      expect(result.resolvedFiles).toEqual(['6.cpp']);
      expect(result.translationUnits).toEqual([path.resolve(tmpDir, '6.cpp')]);
    });

    it('prevents multiple definition collision even if user requested multi-file mode', () => {
      const fileMap = new Map<string, string>([
        ['main.cpp', 'int main() { return 1; }'],
        ['6.cpp', 'int main() { return 6; }'],
      ]);

      // When multiple files contain main(), buildMode: 'multi' must auto-fall back to single-file
      const result = NativeRunner.resolveTranslationUnits(
        tmpDir,
        fileMap,
        '6.cpp',
        'int main() { return 6; }',
        'multi'
      );

      expect(result.resolvedFiles).toEqual(['6.cpp']);
      expect(result.translationUnits).toEqual([path.resolve(tmpDir, '6.cpp')]);
    });

    it('includes companion .cpp without main() only when active file includes local header', () => {
      const activeCode = `#include "math.h"\nint main() { return add(2, 3); }`;
      const fileMap = new Map<string, string>([
        ['6.cpp', activeCode],
        ['math.h', 'int add(int a, int b);'],
        ['math.cpp', 'int add(int a, int b) { return a + b; }'], // No main
        ['other_exercise.cpp', 'int main() { return 99; }'], // Has main, must be excluded
      ]);

      const result = NativeRunner.resolveTranslationUnits(
        tmpDir,
        fileMap,
        '6.cpp',
        activeCode,
        'single'
      );

      expect(result.resolvedFiles).toContain('6.cpp');
      expect(result.resolvedFiles).toContain('math.cpp');
      expect(result.resolvedFiles).not.toContain('other_exercise.cpp');
    });

    it('links all files in multi-file project mode when only one file has main', () => {
      const activeCode = `#include "utils.h"\nint main() { return calc(); }`;
      const fileMap = new Map<string, string>([
        ['main.cpp', activeCode],
        ['utils.cpp', 'int calc() { return 42; }'],
      ]);

      const result = NativeRunner.resolveTranslationUnits(
        tmpDir,
        fileMap,
        'main.cpp',
        activeCode,
        'multi'
      );

      expect(result.resolvedFiles).toEqual(['main.cpp', 'utils.cpp']);
    });
  });

  describe('3. Compiler Diagnostic Error Sanitization', () => {
    it('strips Node Command failed message and temp directory prefixes', () => {
      const mockTmpDir = '/tmp/cpp_ide_1794556162910_tzfdtg';
      const rawStderr = `Command failed: g++ -std=c++20 -O2 -Wall /tmp/cpp_ide_1794556162910_tzfdtg/6.cpp -o /tmp/cpp_ide_1794556162910_tzfdtg/main
/tmp/cpp_ide_1794556162910_tzfdtg/6.cpp:8:10: error: 'cout' was not declared in this scope
    8 |     cout << "Hello" << endl;
      |          ^~~~
/tmp/cpp_ide_1794556162910_tzfdtg/6.cpp:8:24: error: 'endl' was not declared in this scope
    8 |     cout << "Hello" << endl;
      |                        ^~~~`;

      const cleaned = NativeRunner.sanitizeStderr(rawStderr, mockTmpDir);

      expect(cleaned).not.toContain('Command failed');
      expect(cleaned).not.toContain('/tmp/cpp_ide_1794556162910_tzfdtg');
      expect(cleaned).toContain("6.cpp:8:10: error: 'cout' was not declared in this scope");
      expect(cleaned).toContain("6.cpp:8:24: error: 'endl' was not declared in this scope");
    });

    it('sanitizes Windows backslash temp directory prefixes', () => {
      const mockWinTmpDir = 'C:\\Users\\dsoph\\AppData\\Local\\Temp\\cpp_ide_1794556162910_tzfdtg';
      const rawStderr = `Command failed: g++ -std=c++20 C:\\Users\\dsoph\\AppData\\Local\\Temp\\cpp_ide_1794556162910_tzfdtg\\6.cpp
C:\\Users\\dsoph\\AppData\\Local\\Temp\\cpp_ide_1794556162910_tzfdtg\\6.cpp:12:5: error: expected ';' before '}' token`;

      const cleaned = NativeRunner.sanitizeStderr(rawStderr, mockWinTmpDir);

      expect(cleaned).not.toContain('Command failed');
      expect(cleaned).not.toContain('cpp_ide_1794556162910_tzfdtg');
      expect(cleaned).toContain("6.cpp:12:5: error: expected ';' before '}' token");
    });

    it('parses clean diagnostics with filename and line numbers', () => {
      const sanitized = `6.cpp:8:10: error: 'cout' was not declared in this scope
6.cpp:15:3: warning: unused variable 'x'`;

      const diagnostics = NativeRunner.parseCompilerOutput(sanitized);

      expect(diagnostics).toHaveLength(2);
      expect(diagnostics[0]).toMatchObject({
        fileName: '6.cpp',
        line: 8,
        column: 10,
        severity: 'error',
        message: "'cout' was not declared in this scope",
      });
      expect(diagnostics[1]).toMatchObject({
        fileName: '6.cpp',
        line: 15,
        column: 3,
        severity: 'warning',
        message: "unused variable 'x'",
      });
    });
  });

  describe('4. Binary Caching & Source Hash Computation', () => {
    it('produces deterministic SHA-256 hash for identical source and flags', () => {
      const code = 'int main() { return 0; }';
      const flags = ['-std=c++20', '-O0', '-pipe'];
      const hash1 = NativeRunner.computeSourceHash(code, 'main.cpp', flags);
      const hash2 = NativeRunner.computeSourceHash(code, 'main.cpp', flags);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
    });

    it('produces different hashes when source code changes', () => {
      const flags = ['-std=c++20', '-O0', '-pipe'];
      const hash1 = NativeRunner.computeSourceHash('int main() { return 1; }', 'main.cpp', flags);
      const hash2 = NativeRunner.computeSourceHash('int main() { return 2; }', 'main.cpp', flags);

      expect(hash1).not.toBe(hash2);
    });

    it('produces different hashes when compiler flags change', () => {
      const code = 'int main() { return 0; }';
      const hashO0 = NativeRunner.computeSourceHash(code, 'main.cpp', ['-std=c++20', '-O0', '-pipe']);
      const hashO2 = NativeRunner.computeSourceHash(code, 'main.cpp', ['-std=c++20', '-O2']);

      expect(hashO0).not.toBe(hashO2);
    });
  });
});
