import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGUAGES } from '../../shared/languages';
import { runPseudocode } from '../../shared/pseudocode/interpreter';
import {
  MAX_SHARE_DECODED_BYTES,
  MAX_SHARE_STDIN_BYTES,
  SHARE_HASH_PREFIX,
  buildShareUrl,
  bytesToBase64Url,
  decodeShareToken,
  encodeShareSnapshot,
  hasShareHash,
  parseShareHash,
  sanitizeShareFileName,
  supportsDeflateRaw,
} from '../../shared/shareCodec';
import {
  CURATED_STARTER_TEMPLATES,
  STARTER_TEMPLATE_CATEGORIES,
  getDefaultNewFileBoilerplate,
  getStarterTemplateById,
} from '../../shared/starterTemplates';

describe('shareCodec', () => {
  it('round-trips a compressed deflate-raw snapshot including stdin and Unicode', async () => {
    expect(supportsDeflateRaw()).toBe(true);

    const sampleCode = [
      '#include <iostream>',
      '// សួស្តី C++23',
      'int main() {',
      '  int a, b;',
      '  std::cin >> a >> b;',
      '  std::cout << (a + b) << "\\n";',
      '  return 0;',
      '}',
      '',
    ].join('\n');

    const built = await buildShareUrl(
      'https://studio.example.com/ide?mode=compact#old-hash',
      {
        name: 'khmer_sum.cpp',
        language: 'cpp',
        code: sampleCode.repeat(4),
        stdin: '12 30\n',
      },
      { compression: 'deflate-raw' }
    );

    expect(built.encoding).toBe('deflate-raw');
    expect(built.token.startsWith('z:')).toBe(true);
    expect(built.hash.startsWith(`${SHARE_HASH_PREFIX}z:`)).toBe(true);
    expect(built.url).toBe(`https://studio.example.com/ide?mode=compact${built.hash}`);
    expect(built.encodedBytes).toBeLessThan(built.rawBytes);
    expect(hasShareHash(built.hash)).toBe(true);

    const decoded = await parseShareHash(built.hash);
    expect(decoded).not.toBeNull();
    expect(decoded?.ok).toBe(true);
    if (decoded?.ok) {
      expect(decoded.encoding).toBe('deflate-raw');
      expect(decoded.payload).toEqual({
        v: 1,
        name: 'khmer_sum.cpp',
        language: 'cpp',
        code: sampleCode.repeat(4),
        stdin: '12 30\n',
      });
    }
  });

  it('round-trips the uncompressed UTF-8 base64url fallback (r:)', async () => {
    const encoded = await encodeShareSnapshot(
      {
        name: 'notes.sql',
        language: 'sql',
        code: "SELECT 'សួស្តី' AS greeting, 42 AS answer;\n",
      },
      { compression: 'raw' }
    );

    expect(encoded.encoding).toBe('raw');
    expect(encoded.token.startsWith('r:')).toBe(true);

    const decoded = await parseShareHash(encoded.hash);
    expect(decoded?.ok).toBe(true);
    if (decoded?.ok) {
      expect(decoded.encoding).toBe('raw');
      expect(decoded.payload.name).toBe('notes.sql');
      expect(decoded.payload.language).toBe('sql');
      expect(decoded.payload.code).toContain('សួស្តី');
      expect(decoded.payload.stdin).toBeUndefined();
    }
  });

  it('returns null for non-share hashes', async () => {
    expect(hasShareHash('')).toBe(false);
    expect(hasShareHash('#section-2')).toBe(false);
    expect(await parseShareHash('#section-2')).toBeNull();
    expect(await parseShareHash('')).toBeNull();
  });

  it('rejects oversized payloads on encode and on both raw and compressed decode (zip-bomb guard)', async () => {
    const tooLargeCode = 'A'.repeat(MAX_SHARE_DECODED_BYTES + 256);
    await expect(
      encodeShareSnapshot({
        name: 'huge.cpp',
        language: 'cpp',
        code: tooLargeCode,
      })
    ).rejects.toThrow(/too large/i);

    const tooLargeStdin = '1\n'.repeat(MAX_SHARE_STDIN_BYTES);
    await expect(
      encodeShareSnapshot({
        name: 'ok.cpp',
        language: 'cpp',
        code: 'int main() {}',
        stdin: tooLargeStdin,
      })
    ).rejects.toThrow(/standard input/i);

    // Craft an oversized raw r: token directly
    const oversizedJson = JSON.stringify({
      v: 1,
      name: 'bomb.cpp',
      language: 'cpp',
      code: 'X'.repeat(MAX_SHARE_DECODED_BYTES + 1024),
    });
    const rawBytes = new TextEncoder().encode(oversizedJson);
    const rawToken = `r:${bytesToBase64Url(rawBytes)}`;
    const rawDecoded = await decodeShareToken(rawToken);
    expect(rawDecoded.ok).toBe(false);
    if (!rawDecoded.ok) {
      expect(rawDecoded.code).toBe('payload_too_large');
    }

    // Craft a highly compressible >64KB deflate-raw bomb (small compressed size, >64KB inflated)
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    void writer.write(new Uint8Array(rawBytes)).then(() => writer.close());
    const reader = cs.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const deflated = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      deflated.set(c, offset);
      offset += c.byteLength;
    }
    expect(deflated.byteLength).toBeLessThan(2048);

    const bombToken = `z:${bytesToBase64Url(deflated)}`;
    const bombDecoded = await decodeShareToken(bombToken);
    expect(bombDecoded.ok).toBe(false);
    if (!bombDecoded.ok) {
      expect(bombDecoded.code).toBe('payload_too_large');
    }
  });

  it('rejects invalid languages, schema versions, and malformed tokens safely', async () => {
    const makeRawToken = (obj: unknown) =>
      `r:${bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)))}`;

    const badLang = await decodeShareToken(
      makeRawToken({ v: 1, name: 'a.foo', language: 'brainfuck-evil', code: '+++' })
    );
    expect(badLang.ok).toBe(false);
    if (!badLang.ok) expect(badLang.code).toBe('invalid_language');

    const badVersion = await decodeShareToken(
      makeRawToken({ v: 99, name: 'main.cpp', language: 'cpp', code: 'int main(){}' })
    );
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.code).toBe('unsupported_version');

    const badPrefix = await decodeShareToken('x:YWJj');
    expect(badPrefix.ok).toBe(false);
    if (!badPrefix.ok) expect(badPrefix.code).toBe('invalid_encoding');

    const badB64 = await decodeShareToken('r:not+valid/base64url!');
    expect(badB64.ok).toBe(false);
    if (!badB64.ok) expect(badB64.code).toBe('invalid_format');

    const corruptDeflate = await decodeShareToken('z:AAAAAAAAAAAAAAAA');
    expect(corruptDeflate.ok).toBe(false);
    if (!corruptDeflate.ok) expect(corruptDeflate.code).toBe('decompression_failed');
  });

  it('sanitizes unsafe filenames including path traversal and illegal characters', async () => {
    expect(sanitizeShareFileName('../../etc/passwd', 'cpp')).toBe('passwd');
    expect(sanitizeShareFileName('..\\..\\evil:file*?.cpp', 'cpp')).toBe('evilfile.cpp');
    expect(sanitizeShareFileName('...///...', 'sql')).toBe('queries.sql');
    expect(sanitizeShareFileName('', 'pseudocode')).toBe('algorithm.pseudo');

    const encoded = await encodeShareSnapshot({
      name: '../../../secret/../../../hacked<>:"|.cpp',
      language: 'cpp',
      code: 'int main() { return 0; }\n',
    });
    expect(encoded.payload.name).toBe('hacked.cpp');
    expect(encoded.payload.name).not.toContain('/');
    expect(encoded.payload.name).not.toContain('..');
  });
});

describe('starterTemplates', () => {
  it('exposes exactly 6 curated starter templates with valid metadata and languages', () => {
    expect(CURATED_STARTER_TEMPLATES).toHaveLength(6);

    const validLangIds = new Set(SUPPORTED_LANGUAGES.map((l) => l.id));
    const validCategories = new Set(
      STARTER_TEMPLATE_CATEGORIES.filter((c) => c.id !== 'all').map((c) => c.id)
    );
    const seenIds = new Set<string>();

    for (const tpl of CURATED_STARTER_TEMPLATES) {
      expect(seenIds.has(tpl.id)).toBe(false);
      seenIds.add(tpl.id);
      expect(validLangIds.has(tpl.language)).toBe(true);
      expect(validCategories.has(tpl.category)).toBe(true);
      expect(tpl.title.trim().length).toBeGreaterThan(3);
      expect(tpl.fileName).toMatch(/^[a-zA-Z0-9_.-]+$/);
      expect(tpl.code.trim().length).toBeGreaterThan(40);
      expect(getStarterTemplateById(tpl.id)).toBe(tpl);
    }
  });

  it('includes C++23 ranges, UB Bug Lab, DP Grid with stdin/stdout, Khmer C++ I/O, and SQL Joins', () => {
    const cppAlgo = getStarterTemplateById('cpp23-hello-algorithms');
    expect(cppAlgo?.code).toContain('std::ranges::sort');

    const ubLab = getStarterTemplateById('cpp-ub-bug-lab');
    expect(ubLab?.code).toContain('const int&');
    expect(ubLab?.code).toContain('<= scores.size()');

    const dpGrid = getStarterTemplateById('cpp-competitive-dp-grid');
    expect(dpGrid?.stdin?.trim().length).toBeGreaterThan(0);
    expect(dpGrid?.expectedStdout).toContain('7');

    const khmerIo = getStarterTemplateById('khmer-cs-beginner-io');
    expect(khmerIo?.code).toMatch(/[\u1780-\u17FF]/);
    expect(khmerIo?.code).toContain('int main()');
    expect(khmerIo?.stdin).toContain('Sophea');

    const sqlTemplate = getStarterTemplateById('sql-joins-aggregation');
    expect(sqlTemplate?.language).toBe('sql');
    expect(sqlTemplate?.code).toMatch(/INNER JOIN/i);
    expect(sqlTemplate?.code).toMatch(/GROUP BY/i);
  });

  it('executes the Cambridge Pseudocode Loop & Array starter template cleanly with expected stdout', () => {
    const cambridge = getStarterTemplateById('cambridge-pseudocode-loop-array');
    expect(cambridge).toBeDefined();
    expect(cambridge?.language).toBe('pseudocode');
    expect(cambridge?.dialect).toBe('cambridge');

    const result = runPseudocode(cambridge!.code, { dialect: 'cambridge' });
    expect(result.success).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(result.stdout).toBe(cambridge!.expectedStdout);
  });
});

describe('getDefaultNewFileBoilerplate', () => {
  it('provides minimal runnable stubs for C++, C, headers, Python, HTML, SQL, and Pseudocode', () => {
    expect(getDefaultNewFileBoilerplate('sort.cpp')).toBe(
      '#include <iostream>\nusing namespace std;\n\nint main() {\n    \n    return 0;\n}\n'
    );
    expect(getDefaultNewFileBoilerplate('src/helper.cc')).toContain('#include <iostream>');
    expect(getDefaultNewFileBoilerplate('src/helper.cc')).toContain('using namespace std;');
    expect(getDefaultNewFileBoilerplate('MODULE.CXX')).toContain('int main()');

    expect(getDefaultNewFileBoilerplate('main.c')).toBe(
      '#include <stdio.h>\n\nint main(void) {\n    \n    return 0;\n}\n'
    );

    expect(getDefaultNewFileBoilerplate('utils.hpp')).toBe('#pragma once\n\n');
    expect(getDefaultNewFileBoilerplate('types.h')).toBe('#pragma once\n\n');

    expect(getDefaultNewFileBoilerplate('script.py')).toContain('def main()');
    expect(getDefaultNewFileBoilerplate('index.html')).toContain('<!DOCTYPE html>');
    expect(getDefaultNewFileBoilerplate('queries.sql')).toContain('SELECT');
    expect(getDefaultNewFileBoilerplate('lab.pseudo')).toContain('BEGIN');
    expect(getDefaultNewFileBoilerplate('lab.algo')).toContain('END');
  });

  it('returns empty string for unknown, plain-text, or extensionless filenames', () => {
    expect(getDefaultNewFileBoilerplate('notes.txt')).toBe('');
    expect(getDefaultNewFileBoilerplate('README.md')).toBe('');
    expect(getDefaultNewFileBoilerplate('data.json')).toBe('');
    expect(getDefaultNewFileBoilerplate('Makefile')).toBe('');
    expect(getDefaultNewFileBoilerplate('.gitignore')).toBe('');
    expect(getDefaultNewFileBoilerplate('')).toBe('');
  });
});
