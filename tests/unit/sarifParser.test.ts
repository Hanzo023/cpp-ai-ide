import { describe, expect, it } from 'vitest';
import {
  parseSarifOutput,
  sanitizeCompilerStderr,
  sanitizeDiagnosticPath,
  sanitizeSarifObject,
  stripSarifBlobs,
} from '../../server/cpp/sarifParser';

const REAL_GCC16_SARIF_PAYLOAD = JSON.stringify(
  {
    $schema:
      'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'GNU C++23',
            fullName: 'GNU C++23 version 16.2.0 (x86_64-w64-mingw32)',
            version: '16.2.0',
          },
        },
        invocations: [
          {
            arguments: [
              'C:/Users/tester/mingw64/libexec/gcc/16.2.0/cc1plus.exe',
              '-quiet',
              'C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123\\main.cpp',
              '-std=c++23',
              '-fdiagnostics-format=sarif-stderr',
            ],
            workingDirectory: {
              uri: 'D:\\C++ compiler with ai agent',
              uriBaseId: 'PWD',
            },
            executionSuccessful: false,
          },
        ],
        originalUriBaseIds: {
          PWD: { uri: 'file://D:\\C++ compiler with ai agent/' },
        },
        artifacts: [
          {
            location: {
              uri: 'C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123\\main.cpp',
              uriBaseId: 'PWD',
            },
            sourceLanguage: 'cplusplus',
          },
        ],
        results: [
          {
            ruleId: '-fpermissive',
            level: 'error',
            message: {
              text: "invalid conversion from 'const char*' to 'int' in C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123\\main.cpp",
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: {
                    uri: 'C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123\\main.cpp',
                    uriBaseId: 'PWD',
                  },
                  region: {
                    startLine: 3,
                    startColumn: 11,
                    endColumn: 16,
                  },
                  contextRegion: {
                    startLine: 3,
                    snippet: {
                      text: '  int x = "abc";\n',
                    },
                  },
                },
              },
            ],
          },
          {
            ruleId: '-Wunused-variable',
            level: 'warning',
            message: {
              text: "unused variable 'x'",
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: {
                    uri: 'file:///C:/Users/tester/AppData/Local/Temp/cpp-studio-run-xyz123/include/helper.hpp',
                    uriBaseId: 'PWD',
                  },
                  region: {
                    startLine: 7,
                    startColumn: 7,
                    endLine: 7,
                    endColumn: 8,
                  },
                },
              },
            ],
          },
          {
            level: 'note',
            message: {
              text: 'declared here',
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: {
                    uri: '/tmp/cpp-studio-run-abc/main.cpp',
                  },
                  region: {
                    startLine: 2,
                    startColumn: 3,
                  },
                },
              },
            ],
          },
          {
            ruleId: 'error',
            level: 'error',
            message: {
              text: "expected ';' before 'return'",
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: {
                    uri: 'C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123\\main.cpp',
                  },
                  region: {
                    startLine: 5,
                    startColumn: 1,
                  },
                },
              },
            ],
            fixes: [
              {
                description: { text: "Insert ';'" },
                artifactChanges: [
                  {
                    artifactLocation: {
                      uri: 'C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123\\main.cpp',
                    },
                    replacements: [
                      {
                        deletedRegion: {
                          startLine: 4,
                          startColumn: 20,
                          endLine: 4,
                          endColumn: 20,
                        },
                        insertedContent: { text: ';' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  null,
  2
);

describe('sarifParser', () => {
  const workDirWin = 'C:\\Users\\tester\\AppData\\Local\\Temp\\cpp-studio-run-xyz123';

  it('parses GCC 16.2 SARIF 2.1.0 errors, warnings, notes, snippets, and fixes', () => {
    const diags = parseSarifOutput(REAL_GCC16_SARIF_PAYLOAD, workDirWin);

    expect(diags).toHaveLength(4);

    expect(diags[0]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'error',
      line: 3,
      column: 11,
      endColumn: 16,
      ruleId: '-fpermissive',
      source: 'sarif',
      codeSnippet: '  int x = "abc";',
    });
    expect(diags[0].message).not.toContain('cpp-studio-run-xyz123');
    expect(diags[0].message).toContain("invalid conversion from 'const char*' to 'int'");

    expect(diags[1]).toMatchObject({
      fileName: 'include/helper.hpp',
      severity: 'warning',
      line: 7,
      column: 7,
      endLine: 7,
      endColumn: 8,
      ruleId: '-Wunused-variable',
      source: 'sarif',
    });

    expect(diags[2]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'info',
      line: 2,
      column: 3,
      message: 'declared here',
    });

    expect(diags[3].fixes).toEqual([
      {
        title: "Insert ';'",
        replacement: ';',
        startLine: 4,
        startColumn: 20,
        endLine: 4,
        endColumn: 20,
      },
    ]);
  });

  it('strips invocations[].arguments, originalUriBaseIds, and temp dir paths during sanitization', () => {
    const parsed = JSON.parse(REAL_GCC16_SARIF_PAYLOAD);
    const sanitizedObj = sanitizeSarifObject(parsed, workDirWin);
    const run = sanitizedObj.runs?.[0];

    expect(run?.originalUriBaseIds).toBeUndefined();
    expect(run?.invocations?.[0]).not.toHaveProperty('arguments');
    expect(run?.invocations?.[0]).not.toHaveProperty('workingDirectory');
    expect(run?.artifacts?.[0]?.location?.uri).toBe('main.cpp');
    expect(run?.artifacts?.[0]?.location?.uriBaseId).toBeUndefined();

    const rawSanitized = sanitizeCompilerStderr(REAL_GCC16_SARIF_PAYLOAD, workDirWin);
    expect(rawSanitized).not.toContain('originalUriBaseIds');
    expect(rawSanitized).not.toContain('cc1plus.exe');
    expect(rawSanitized).not.toContain('cpp-studio-run-xyz123');
    expect(rawSanitized).not.toContain('C:\\Users\\tester');
  });

  it('parses trailing ld.exe linker diagnostics alongside empty SARIF results', () => {
    const emptySarifPlusLd = [
      JSON.stringify({
        version: '2.1.0',
        runs: [
          {
            originalUriBaseIds: { PWD: { uri: 'file://D:\\secret\\' } },
            invocations: [{ arguments: ['cc1plus.exe', '-secret'], executionSuccessful: true }],
            results: [],
          },
        ],
      }),
      'C:/Users/tester/mingw64/bin/../x86_64-w64-mingw32/bin/ld.exe: C:\\Users\\tester\\AppData\\Local\\Temp\\cc2Y9BY8.o:linkerr.cpp:(.text+0xe): undefined reference to `missingFunc()\'',
      'collect2.exe: error: ld returned 1 exit status',
    ].join('\n');

    const diags = parseSarifOutput(emptySarifPlusLd, workDirWin);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      fileName: 'linkerr.cpp',
      severity: 'error',
      ruleId: 'linker',
      source: 'gcc',
    });
    expect(diags[0].message).toContain("undefined reference to `missingFunc()'");

    const sanitizedStderr = sanitizeCompilerStderr(emptySarifPlusLd, workDirWin);
    expect(sanitizedStderr).not.toContain('originalUriBaseIds');
    expect(sanitizedStderr).not.toContain('-secret');
    expect(sanitizedStderr).not.toContain('C:/Users/tester');
  });

  it('falls back cleanly to plain GCC diagnostics and handles empty/malformed inputs', () => {
    expect(parseSarifOutput('')).toEqual([]);
    expect(parseSarifOutput('   \n  ')).toEqual([]);

    const plain = [
      `${workDirWin}\\app.cpp:14:9: error: 'foo' was not declared in this scope`,
      `${workDirWin}\\app.cpp:15:5: warning: unused variable 'bar'`,
    ].join('\n');

    const diags = parseSarifOutput(plain, workDirWin);
    expect(diags).toEqual([
      {
        fileName: 'app.cpp',
        severity: 'error',
        message: "'foo' was not declared in this scope",
        line: 14,
        column: 9,
        source: 'gcc',
      },
      {
        fileName: 'app.cpp',
        severity: 'warning',
        message: "unused variable 'bar'",
        line: 15,
        column: 5,
        source: 'gcc',
      },
    ]);
  });

  it('normalizes Unix and Windows file URIs cleanly', () => {
    expect(
      sanitizeDiagnosticPath('file:///tmp/cpp-studio-run-99/src/math.cpp', '/tmp/cpp-studio-run-99')
    ).toBe('src/math.cpp');
    expect(
      sanitizeDiagnosticPath('C:\\Users\\alice\\AppData\\Local\\Temp\\cpp-studio-1\\main.cpp')
    ).toBe('main.cpp');
  });

  it('extracts all concatenated multi-TU SARIF docs and strips empty synthetic _studio_unbuffered_io.cpp runs', () => {
    const syntheticUnbufDoc = JSON.stringify({
      $schema:
        'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: { driver: { name: 'GNU C++23', version: '16.2.0' } },
          invocations: [{ arguments: ['cc1plus.exe', '-secret-unbuf'], executionSuccessful: true }],
          originalUriBaseIds: { PWD: { uri: 'file://D:\\secret\\' } },
          artifacts: [
            {
              location: {
                uri: `${workDirWin}\\_studio_unbuffered_io.cpp`,
                uriBaseId: 'PWD',
              },
            },
          ],
          results: [],
        },
      ],
    });

    const userErrorDoc = JSON.stringify({
      $schema:
        'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: { driver: { name: 'GNU C++23', version: '16.2.0' } },
          invocations: [{ arguments: ['cc1plus.exe', '-secret-1a'], executionSuccessful: false }],
          originalUriBaseIds: { PWD: { uri: 'file://D:\\secret\\' } },
          artifacts: [
            {
              location: { uri: `${workDirWin}\\1a.cpp`, uriBaseId: 'PWD' },
              contents: { text: 'int main() { cout >> "out"; }\n' },
            },
          ],
          results: [
            {
              ruleId: 'error',
              level: 'error',
              message: {
                text: "no match for 'operator>>' (operand types are 'std::ostream' and 'const char [4]')",
              },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: `${workDirWin}\\1a.cpp`, uriBaseId: 'PWD' },
                    region: { startLine: 14, startColumn: 10, endColumn: 12 },
                  },
                },
              ],
            },
          ],
        },
      ],
    });

    // Concatenated back-to-back with synthetic empty run FIRST.
    const concatenated = `${syntheticUnbufDoc}\n${userErrorDoc}`;
    const diags = parseSarifOutput(concatenated, workDirWin);

    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      fileName: '1a.cpp',
      severity: 'error',
      line: 14,
      column: 10,
      endColumn: 12,
      source: 'sarif',
    });
    expect(diags[0].message).toContain("no match for 'operator>>'");
    expect(JSON.stringify(diags)).not.toContain('$schema');
    expect(JSON.stringify(diags)).not.toContain('_studio_unbuffered_io.cpp');

    // sanitizeCompilerStderr must sanitize BOTH docs and drop the empty synthetic run.
    const sanitized = sanitizeCompilerStderr(concatenated, workDirWin);
    expect(sanitized).not.toContain('-secret-unbuf');
    expect(sanitized).not.toContain('-secret-1a');
    expect(sanitized).not.toContain('originalUriBaseIds');
    expect(sanitized).not.toContain('_studio_unbuffered_io.cpp');
    expect(sanitized).toContain('1a.cpp');
  });

  it('never leaks malformed or truncated SARIF JSON blobs as 1:1 diagnostics', () => {
    const malformedBalanced =
      '{"$schema":"https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json","version":"2.1.0","runs":[{"artifacts":[{"location":{"uri":"_studio_unbuffered_io.cpp"}}],"results":[BROKEN]}]}';
    expect(parseSarifOutput(malformedBalanced, workDirWin)).toEqual([]);
    expect(sanitizeCompilerStderr(malformedBalanced, workDirWin)).toBe('');
    expect(stripSarifBlobs(malformedBalanced)).toBe('');

    const truncated =
      '{"$schema":"https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json","version":"2.1.0","runs":[{"results":[{"message":{"text":"cut off';
    expect(parseSarifOutput(truncated, workDirWin)).toEqual([]);
    expect(stripSarifBlobs(truncated)).toBe('');
  });

  it('captures both SARIF diagnostics and trailing ld linker errors across mixed output', () => {
    const validWarningSarif = JSON.stringify({
      $schema:
        'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          results: [
            {
              ruleId: '-Wunused-variable',
              level: 'warning',
              message: { text: "unused variable 'tmp'" },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: `${workDirWin}\\main.cpp` },
                    region: { startLine: 8, startColumn: 9 },
                  },
                },
              ],
            },
          ],
        },
      ],
    });

    const mixed = [
      validWarningSarif,
      'C:/Users/tester/mingw64/bin/../x86_64-w64-mingw32/bin/ld.exe: C:\\Users\\tester\\AppData\\Local\\Temp\\ccAb12Cd.o:main.cpp:(.text+0x12): undefined reference to `helper()\'',
      'collect2.exe: error: ld returned 1 exit status',
    ].join('\n');

    const diags = parseSarifOutput(mixed, workDirWin);
    expect(diags).toHaveLength(2);
    expect(diags[0]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'warning',
      line: 8,
      column: 9,
      ruleId: '-Wunused-variable',
      source: 'sarif',
    });
    expect(diags[1]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'error',
      ruleId: 'linker',
      source: 'gcc',
    });
    expect(diags[1].message).toContain("undefined reference to `helper()'");
    expect(JSON.stringify(diags)).not.toContain('$schema');

    // Also recover trailing ld error after a truncated SARIF blob.
    const truncatedThenLd = [
      '{"$schema":"https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json","version":"2.1.0","runs":[{"results":[',
      'ld: main.cpp:(.text+0x4): undefined reference to `boom()\'',
    ].join('\n');
    const recovered = parseSarifOutput(truncatedThenLd, workDirWin);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({
      fileName: 'main.cpp',
      severity: 'error',
      ruleId: 'linker',
    });
  });
});
