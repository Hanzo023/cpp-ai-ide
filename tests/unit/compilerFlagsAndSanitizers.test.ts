import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_EXTRA_FLAGS,
  ASAN_RUNTIME_OPTIONS,
  UBSAN_RUNTIME_OPTIONS,
  buildCppExtraFlags,
  getSanitizerRuntimeEnv,
  hasAsanFlag,
  hasUbsanFlag,
  resolveCppRunFlags,
  validateCppExtraFlags,
} from '../../shared/compilerFlags';
import { REPO_ROOT, validateExtraFlags } from '../../server/cpp/gccRunner';
import { parseSanitizerDiagnostics } from '../../server/cpp/sanitizerParser';

describe('compiler flags builder & strict allowlist validation', () => {
  it('builds optimization flags for O0, O2, and O3', () => {
    expect(buildCppExtraFlags({ optimization: 'O0' })).toEqual(['-O0']);
    expect(buildCppExtraFlags({ optimization: 'O2' })).toEqual(['-O2']);
    expect(buildCppExtraFlags({ optimization: 'O3' })).toEqual(['-O3']);
    expect(buildCppExtraFlags({})).toEqual([]);
  });

  it('builds UBSan and ASan+UBSan flag sets with line tables and frame pointers', () => {
    expect(buildCppExtraFlags({ sanitizer: 'none' })).toEqual([]);
    expect(buildCppExtraFlags({ sanitizer: 'ubsan' })).toEqual([
      '-fsanitize=undefined',
      '-fno-omit-frame-pointer',
      '-g1',
    ]);
    expect(buildCppExtraFlags({ sanitizer: 'asan_ubsan' })).toEqual([
      '-fsanitize=address',
      '-fsanitize=undefined',
      '-fno-omit-frame-pointer',
      '-g1',
    ]);
  });

  it('appends -Werror when warningsAsErrors is enabled and combines all options cleanly', () => {
    expect(buildCppExtraFlags({ warningsAsErrors: false })).toEqual([]);
    expect(buildCppExtraFlags({ warningsAsErrors: true })).toEqual(['-Werror']);

    const combined = buildCppExtraFlags({
      optimization: 'O3',
      sanitizer: 'asan_ubsan',
      warningsAsErrors: true,
    });
    expect(combined).toEqual([
      '-O3',
      '-fsanitize=address',
      '-fsanitize=undefined',
      '-fno-omit-frame-pointer',
      '-g1',
      '-Werror',
    ]);
    for (const flag of combined) {
      expect(ALLOWED_EXTRA_FLAGS.has(flag)).toBe(true);
    }
  });

  it('resolves and deduplicates structured + explicit allowlisted RunRequest flags', () => {
    const resolved = resolveCppRunFlags({
      optimization: 'O2',
      sanitizer: 'ubsan',
      warningsAsErrors: true,
      extraFlags: ['-O2', '-Wshadow', '-Werror'],
    });
    expect(resolved).toEqual([
      '-O2',
      '-fsanitize=undefined',
      '-fno-omit-frame-pointer',
      '-g1',
      '-Werror',
      '-Wshadow',
    ]);
  });

  it('strictly rejects disallowed or dangerous compiler flags', () => {
    const dangerous = [
      '-fplugin=/tmp/evil.so',
      '--specs=/tmp/evil.specs',
      '-I/etc',
      '-o',
      '-Wl,--dynamic-linker=/evil',
      '-DEXEC=$(id)',
      '-O4',
      '',
      '   ',
    ];

    for (const flag of dangerous) {
      expect(() => validateCppExtraFlags([flag])).toThrow(/Disallowed compiler flag/i);
      expect(() => validateExtraFlags([flag])).toThrow(/Disallowed compiler flag/i);
      expect(() => resolveCppRunFlags({ extraFlags: [flag] })).toThrow(/Disallowed compiler flag/i);
    }

    expect(() =>
      resolveCppRunFlags({
        optimization: 'O9' as unknown as 'O0',
      })
    ).toThrow(/Invalid optimization level/i);

    expect(() =>
      resolveCppRunFlags({
        sanitizer: 'msan' as unknown as 'none',
      })
    ).toThrow(/Invalid sanitizer mode/i);
  });

  it('produces container-safe ASAN_OPTIONS and UBSAN_OPTIONS runtime env', () => {
    expect(getSanitizerRuntimeEnv(['-O2'])).toEqual({});
    expect(hasAsanFlag(['-fsanitize=address'])).toBe(true);
    expect(hasUbsanFlag(['-fsanitize=undefined'])).toBe(true);

    const env = getSanitizerRuntimeEnv(['-fsanitize=address', '-fsanitize=undefined']);
    expect(env.ASAN_OPTIONS).toBe(ASAN_RUNTIME_OPTIONS);
    expect(env.ASAN_OPTIONS).toContain('detect_leaks=0');
    expect(env.ASAN_OPTIONS).toContain('abort_on_error=1');
    expect(env.ASAN_OPTIONS).toContain('halt_on_error=1');
    expect(env.ASAN_OPTIONS).toContain('quarantine_size_mb=16');
    expect(env.ASAN_OPTIONS).toContain('hard_rss_limit_mb=200');
    expect(env.UBSAN_OPTIONS).toBe(UBSAN_RUNTIME_OPTIONS);
  });

  it('guards RLIMIT_AS (ulimit -v) in unix_sandbox.sh when ASAN_OPTIONS is active', () => {
    const script = fs.readFileSync(path.join(REPO_ROOT, 'sandbox', 'unix_sandbox.sh'), 'utf8');
    expect(script).toMatch(/ASAN_OPTIONS/);
    expect(script).toMatch(/apply_ulimit\s+-v/);
  });
});

describe('AddressSanitizer & UndefinedBehaviorSanitizer stderr parser', () => {
  it('parses ASan heap-buffer-overflow with exact file, line, column, and access size', () => {
    const workDir = '/tmp/cpp-studio-run-a1b2c3';
    const stderr = [
      '=================================================================',
      '==12345==ERROR: AddressSanitizer: heap-buffer-overflow on address 0x602000000024 at pc 0x55a1b2c3d4e5 bp 0x7ffd12345670 sp 0x7ffd12345668',
      'WRITE of size 4 at 0x602000000024 thread T0',
      '    #0 0x55a1b2c3d4e4 in main /tmp/cpp-studio-run-a1b2c3/main.cpp:9:12',
      '    #1 0x7f123456789a in __libc_start_main (/lib/x86_64-linux-gnu/libc.so.6+0x29d8f)',
      'SUMMARY: AddressSanitizer: heap-buffer-overflow /tmp/cpp-studio-run-a1b2c3/main.cpp:9:12 in main',
    ].join('\n');

    const diags = parseSanitizerDiagnostics(stderr, { workDir });
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'error',
      line: 9,
      column: 12,
      source: 'asan',
      ruleId: 'asan/heap-buffer-overflow',
    });
    expect(diags[0].message).toContain('heap-buffer-overflow');
    expect(diags[0].message).toContain('WRITE of size 4');
    expect(diags[0].message).not.toContain(workDir);
  });

  it('prefers the first user-code frame over libasan/system headers and ignores secondary freed stack', () => {
    const workDir = '/tmp/cpp-studio-run-uaf99';
    const stderr = [
      '==99==ERROR: AddressSanitizer: heap-use-after-free on address 0x603000000010 at pc 0x7f111111 bp 0x7ffd sp 0x7ffd',
      'READ of size 4 at 0x603000000010 thread T0',
      '    #0 0x7f1111111111 in __interceptor_strlen (/usr/lib/x86_64-linux-gnu/libasan.so.8+0x4a123)',
      '    #1 0x555555555200 in std::vector<int>::at(unsigned long) /usr/include/c++/14/bits/stl_vector.h:1147:9',
      '    #2 0x555555555289 in process(int*) /tmp/cpp-studio-run-uaf99/src/app.cpp:42:9',
      '',
      'freed by thread T0 here:',
      '    #0 0x7f2222222222 in operator delete(void*) (/usr/lib/x86_64-linux-gnu/libasan.so.8+0x99999)',
      '    #1 0x555555555110 in cleanup() /tmp/cpp-studio-run-uaf99/src/app.cpp:17:5',
      'SUMMARY: AddressSanitizer: heap-use-after-free /tmp/cpp-studio-run-uaf99/src/app.cpp:42:9 in process(int*)',
    ].join('\n');

    const diags = parseSanitizerDiagnostics(stderr, { workDir });
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      fileName: 'src/app.cpp',
      severity: 'error',
      line: 42,
      column: 9,
      source: 'asan',
      ruleId: 'asan/heap-use-after-free',
    });
    expect(diags[0].message).toContain('READ of size 4');
  });

  it('handles ASan stack-buffer-overflow without column, C++ scoped symbols, and Windows paths', () => {
    const stderr = [
      '==42==ERROR: AddressSanitizer: SEGV on unknown address 0x000000000000 (pc 0x5555555551a0 bp 0x7ffd sp 0x7ffd T0)',
      '    #0 0x55555555519f in MyNamespace::Worker::crash(int) C:\\Users\\alice\\AppData\\Local\\Temp\\cpp-studio-run-123\\worker.cpp:19',
    ].join('\n');

    const diags = parseSanitizerDiagnostics(stderr);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      fileName: 'worker.cpp',
      severity: 'error',
      line: 19,
      column: 1,
      source: 'asan',
      ruleId: 'asan/segv',
    });
    expect(diags[0].message).toContain('SEGV on unknown address');
  });

  it('parses UBSan runtime errors with exact file, line, column, ruleId, and ANSI stripping', () => {
    const workDir = '/tmp/cpp-studio-run-ub1';
    const stderr = [
      "\x1b[1m/tmp/cpp-studio-run-ub1/main.cpp:12:15:\x1b[0m \x1b[1;31mruntime error:\x1b[0m signed integer overflow: 2147483647 + 1 cannot be represented in type 'int'",
      '/tmp/cpp-studio-run-ub1/math.cpp:8:12: runtime error: division by zero',
      'SUMMARY: UndefinedBehaviorSanitizer: undefined-behavior /tmp/cpp-studio-run-ub1/main.cpp:12:15 in',
    ].join('\n');

    const diags = parseSanitizerDiagnostics(stderr, { workDir });
    expect(diags).toHaveLength(2);

    expect(diags[0]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'error',
      line: 12,
      column: 15,
      source: 'ubsan',
      ruleId: 'ubsan/signed-integer-overflow',
    });
    expect(diags[0].message).toContain('signed integer overflow');

    expect(diags[1]).toMatchObject({
      fileName: 'math.cpp',
      severity: 'error',
      line: 8,
      column: 12,
      source: 'ubsan',
      ruleId: 'ubsan/division-by-zero',
    });
  });

  it('parses combined UBSan + ASan output from a single run without duplicates', () => {
    const stderr = [
      'main.cpp:5:10: runtime error: index 10 out of bounds for type \'int [5]\'',
      '==777==ERROR: AddressSanitizer: stack-buffer-overflow on address 0x7ffc1234 at pc 0x401234 bp 0x7ffc1200 sp 0x7ffc11f0',
      'WRITE of size 4 at 0x7ffc1234 thread T0',
      '    #0 0x401233 in main main.cpp:5:10',
      'SUMMARY: AddressSanitizer: stack-buffer-overflow main.cpp:5:10 in main',
    ].join('\n');

    const diags = parseSanitizerDiagnostics(stderr);
    expect(diags).toHaveLength(2);
    expect(diags[0]).toMatchObject({
      fileName: 'main.cpp',
      line: 5,
      column: 10,
      source: 'ubsan',
      ruleId: 'ubsan/out-of-bounds',
    });
    expect(diags[1]).toMatchObject({
      fileName: 'main.cpp',
      line: 5,
      column: 10,
      source: 'asan',
      ruleId: 'asan/stack-buffer-overflow',
    });
  });

  it('returns empty array for clean stderr without sanitizer diagnostics', () => {
    expect(parseSanitizerDiagnostics('')).toEqual([]);
    expect(parseSanitizerDiagnostics('Normal program warning on stderr\n')).toEqual([]);
  });
});
