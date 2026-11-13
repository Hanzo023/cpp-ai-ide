import { describe, it, expect, vi } from 'vitest';
import { getLiveEditorContext, formatCodeWithLineNumbers } from '../src/utils/editorContext';
import { OfflineAIService } from '../src/services/offlineAIService';

describe('AI Check Context & Live Monaco Buffer Bounding (Bug 2)', () => {
  it('reads live code directly from the Monaco editor instance instead of stale state', () => {
    // Mock a Monaco editor instance
    const mockEditor = {
      getValue: vi.fn(() => '#include <iostream>\nint main() {\n  return 0;\n}'),
      getModel: vi.fn(() => ({
        getLineCount: vi.fn(() => 4),
      })),
      getSelection: vi.fn(() => null),
    };

    const staleReactCode = '// Old code from previous tab\nint a = 1;';
    const ctx = getLiveEditorContext(mockEditor, staleReactCode, '6.cpp');

    expect(mockEditor.getValue).toHaveBeenCalled();
    expect(ctx.code).toContain('#include <iostream>');
    expect(ctx.code).not.toContain('staleReactCode');
    expect(ctx.fileName).toBe('6.cpp');
    expect(ctx.lineCount).toBe(4);
    expect(ctx.numberedCode).toBe(
      '1 | #include <iostream>\n2 | int main() {\n3 |   return 0;\n4 | }'
    );
  });

  it('formats every line with 1-based line numbers', () => {
    const code = 'line one\nline two\nline three';
    const { numberedCode, lineCount } = formatCodeWithLineNumbers(code);

    expect(lineCount).toBe(3);
    expect(numberedCode).toBe('1 | line one\n2 | line two\n3 | line three');
  });

  it('clamps diagnostics to valid line range between 1 and total lines (no hallucinated line numbers)', () => {
    // 10-line file (like 6.cpp)
    const tenLineCode = [
      '#include <iostream>',
      'int main() {',
      '  int x = 10;',
      '  std::cout << x;',
      '  return 0;',
      '}',
      '// line 7',
      '// line 8',
      '// line 9',
      '// line 10',
    ].join('\n');

    // Diagnostic reporting impossible line 76 (e.g. from previous file 5.cpp)
    const staleDiags = [
      {
        line: 76,
        column: 5,
        message: 'expected semicolon',
        severity: 'error' as const,
      },
    ];

    const reports = OfflineAIService.analyzeCode(tenLineCode, 'cpp', staleDiags);
    expect(reports.length).toBeGreaterThan(0);
    // Line number must be strictly bounded between 1 and 10
    expect(reports[0].lineStart).toBeLessThanOrEqual(10);
    expect(reports[0].lineStart).toBeGreaterThanOrEqual(1);
    expect(reports[0].lineEnd).toBeLessThanOrEqual(10);
  });

  it('handles empty code and null editor gracefully', () => {
    const ctx = getLiveEditorContext(null, '', 'empty.cpp');
    expect(ctx.code).toBe('');
    expect(ctx.lineCount).toBe(1);
    expect(ctx.fileName).toBe('empty.cpp');
    expect(ctx.numberedCode).toBe('1 | ');
  });
});
