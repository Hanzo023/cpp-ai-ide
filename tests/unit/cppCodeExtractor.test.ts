import { describe, expect, it } from 'vitest';
import {
  applyOcrCppFixes,
  extractCppBlocks,
  inferLanguageFromFilename,
  normalizeCppText,
} from '@/services/cppCodeExtractor';

describe('inferLanguageFromFilename', () => {
  it('maps common source extensions accurately', () => {
    expect(inferLanguageFromFilename('main.cpp')).toBe('cpp');
    expect(inferLanguageFromFilename('solver.cc')).toBe('cpp');
    expect(inferLanguageFromFilename('algo.cxx')).toBe('cpp');
    expect(inferLanguageFromFilename('util.hpp')).toBe('cpp');
    expect(inferLanguageFromFilename('header.h')).toBe('cpp');
    expect(inferLanguageFromFilename('legacy.c')).toBe('c');
    expect(inferLanguageFromFilename('script.py')).toBe('python');
    expect(inferLanguageFromFilename('app.js')).toBe('javascript');
    expect(inferLanguageFromFilename('types.ts')).toBe('typescript');
    expect(inferLanguageFromFilename('schema.sql')).toBe('sql');
    expect(inferLanguageFromFilename('index.html')).toBe('html');
    expect(inferLanguageFromFilename('style.css')).toBe('css');
  });
});

describe('normalizeCppText', () => {
  it('normalizes smart quotes, dashes, ligatures, Greek semicolons, fullwidth punctuation, and spaces', () => {
    const dirty =
      '\uFEFF#include\u00A0<iostream>\r\n' +
      'int main（） {\r\n' +
      '    int x = 5 \u2212 2\u037E\u200B\r\n' +
      '    std::cout << \u201Cﬁnd ﬂoat\u201D << x\uFF1B   \r\n' +
      '}\r\n\r\n\r\n\r\n';

    const clean = normalizeCppText(dirty);
    expect(clean).toBe(
      '#include <iostream>\n' +
        'int main() {\n' +
        '    int x = 5 - 2;\n' +
        '    std::cout << "find float" << x;\n' +
        '}'
    );
  });
});

describe('extractCppBlocks', () => {
  it('extracts fenced markdown code blocks with exact confidence', () => {
    const md = [
      '# Homework 1',
      'Write a hello world program:',
      '```cpp',
      '#include <iostream>',
      'int main() {',
      '    std::cout << "Hi" << std::endl;',
      '}',
      '```',
      'And a Python helper:',
      '```python',
      'print("hello")',
      '```',
    ].join('\n');

    const blocks = extractCppBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      confidence: 'exact',
      language: 'cpp',
    });
    expect(blocks[0].code).toContain('#include <iostream>');
    expect(blocks[1]).toMatchObject({
      confidence: 'exact',
      language: 'python',
      code: 'print("hello")',
    });
  });

  it('detects brace-balanced C++ code heuristically without breaking on braces inside strings or comments', () => {
    const raw = [
      'Problem Statement:',
      'Print curly braces as shown below.',
      '',
      '#include <iostream>',
      'int main() {',
      '    // ignored comment brace }',
      '    std::cout << "literal } brace";',
      '    return 0;',
      '}',
      '',
      'End of assignment instructions.',
    ].join('\n');

    const blocks = extractCppBlocks(raw);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].confidence).toBe('heuristic');
    expect(blocks[0].language).toBe('cpp');
    expect(blocks[0].code).toContain('#include <iostream>');
    expect(blocks[0].code).toContain('return 0;');
    expect(blocks[0].code).toContain('}');
    expect(blocks[0].code).not.toContain('Problem Statement');
    expect(blocks[0].code).not.toContain('End of assignment');
  });

  it('falls back to normalized text with heuristic confidence when no block markers match', () => {
    const blocks = extractCppBlocks('  x \u2212 1 = 0\u037E  ');
    expect(blocks).toEqual([
      {
        code: 'x - 1 = 0;',
        language: 'cpp',
        confidence: 'heuristic',
      },
    ]);
  });
});

describe('applyOcrCppFixes', () => {
  it('fixes common OCR punctuation/keyword mistakes while preserving string literals, char literals, and comments', () => {
    const ocrText = [
      '#1nclude <i0stream>',
      '1nt ma1n() {',
      '    // keep comment c0ut end1 retum intact',
      '    std;:c0ut < < "c0ut end1 retum #1nclude <i0stream>" << end1:',
      '    const char* raw = R"(v0id f0r std;:c0ut)";',
      "    char ch = '1';",
      '    retum 0:',
      '}',
    ].join('\n');

    const { code, fixesApplied } = applyOcrCppFixes(ocrText);

    expect(code).toContain('#include <iostream>');
    expect(code).toContain('int main() {');
    expect(code).toContain('std::cout << "c0ut end1 retum #1nclude <i0stream>" << endl;');
    expect(code).toContain('const char* raw = R"(v0id f0r std;:c0ut)";');
    expect(code).toContain("char ch = '1';");
    expect(code).toContain('// keep comment c0ut end1 retum intact');
    expect(code).toContain('return 0;');
    expect(fixesApplied.length).toBeGreaterThan(0);
  });
});
