import { CompilerDiagnostic } from '../../src/types';

/**
 * Polyglot Offline Syntax Validators for Python, Java, etc.
 * Provides instant 0ms offline diagnostics and actionable suggested fixes
 * so the AI Remote Control can detect wrong syntax and auto-fix it immediately.
 */
export class PolyglotValidator {
  /**
   * Fast offline static syntax validation for Python 3
   */
  public static validatePython(code: string): CompilerDiagnostic[] {
    const diagnostics: CompilerDiagnostic[] = [];
    const lines = (code || '').split('\n');

    let inDocstring = false;
    let docstringChar = '';

    const parenStack: { char: string; line: number; col: number }[] = [];

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const rawLine = lines[i];

      // Check multi-line docstring toggle
      const docMatch = rawLine.match(/("""|''')/g);
      if (docMatch && docMatch.length % 2 === 1) {
        if (!inDocstring) {
          inDocstring = true;
          docstringChar = docMatch[0];
        } else if (rawLine.includes(docstringChar)) {
          inDocstring = false;
          docstringChar = '';
        }
      }
      if (inDocstring) continue;

      // Strip single-line comments
      let line = rawLine;
      const commentIdx = line.indexOf('#');
      if (commentIdx !== -1) {
        line = line.substring(0, commentIdx);
      }
      const trimmed = line.trim();
      if (!trimmed) continue;

      // 1. C++ artifacts in Python
      if (/^\s*#include\b/.test(trimmed)) {
        diagnostics.push({
          line: lineNum,
          column: 1,
          message: "C++ header '#include' is invalid in Python. Use 'import' or standard modules.",
          severity: 'error',
          ruleId: 'python/invalid-cpp-header',
          suggestedFix: '',
        });
        continue;
      }

      if (/\bcout\s*<</.test(trimmed)) {
        const streamParts = trimmed
          .replace(/cout\s*<<\s*/, '')
          .replace(/<<\s*(std::)?endl;?/gi, '')
          .replace(/;\s*$/, '')
          .split('<<')
          .map((s) => s.trim())
          .join(', ');
        diagnostics.push({
          line: lineNum,
          column: 1,
          message: "C++ 'cout <<' is invalid in Python. Use 'print(...)' instead.",
          severity: 'error',
          ruleId: 'python/invalid-cpp-stream',
          suggestedFix: `${rawLine.replace(/cout\s*<<.*/, `print(${streamParts})`)}`,
        });
      }

      // 2. Missing colon at end of block statements
      const colonHeaderMatch = trimmed.match(
        /^(def\s+\w+\s*\(.*?\)|if\b.*|elif\b.*|else|for\b.*|while\b.*|class\b.*|try|except(\s+.*)?|finally|with\b.*)$/
      );
      if (colonHeaderMatch && !trimmed.endsWith(':') && !trimmed.endsWith('\\')) {
        diagnostics.push({
          line: lineNum,
          column: trimmed.length + 1,
          message: `Missing colon ':' at the end of '${colonHeaderMatch[0].split(/\s|\(/)[0]}' statement`,
          severity: 'error',
          ruleId: 'python/missing-colon',
          suggestedFix: `${rawLine}:`,
        });
      }

      // 3. Unnecessary trailing semicolons in Python
      if (trimmed.endsWith(';') && !trimmed.endsWith('\\;')) {
        diagnostics.push({
          line: lineNum,
          column: trimmed.length,
          message: 'Unnecessary semicolon at end of statement in Python',
          severity: 'warning',
          ruleId: 'python/trailing-semicolon',
          suggestedFix: rawLine.replace(/;\s*$/, ''),
        });
      }

      // 4. Bracket / parenthesis balance
      let inStr = false;
      let strChar = '';
      for (let c = 0; c < line.length; c++) {
        const ch = line[c];
        if (inStr) {
          if (ch === strChar && line[c - 1] !== '\\') {
            inStr = false;
          }
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = true;
          strChar = ch;
          continue;
        }

        if (ch === '(' || ch === '[' || ch === '{') {
          parenStack.push({ char: ch, line: lineNum, col: c + 1 });
        } else if (ch === ')' || ch === ']' || ch === '}') {
          const expected = ch === ')' ? '(' : ch === ']' ? '[' : '{';
          if (parenStack.length === 0 || parenStack[parenStack.length - 1].char !== expected) {
            diagnostics.push({
              line: lineNum,
              column: c + 1,
              message: `Mismatched closing bracket '${ch}'`,
              severity: 'error',
              ruleId: 'python/mismatched-bracket',
            });
          } else {
            parenStack.pop();
          }
        }
      }

      // Unclosed single-line string
      if (inStr) {
        diagnostics.push({
          line: lineNum,
          column: line.length,
          message: `Unclosed string literal (missing ${strChar})`,
          severity: 'error',
          ruleId: 'python/unclosed-string',
          suggestedFix: `${rawLine}${strChar}`,
        });
      }
    }

    // Unclosed brackets at EOF
    for (const p of parenStack) {
      const closer = p.char === '(' ? ')' : p.char === '[' ? ']' : '}';
      diagnostics.push({
        line: p.line,
        column: p.col,
        message: `Unclosed delimiter '${p.char}' (missing '${closer}')`,
        severity: 'error',
        ruleId: 'python/unclosed-delimiter',
        suggestedFix: `${lines[lines.length - 1] || ''}${closer}`,
      });
    }

    return diagnostics;
  }

  /**
   * Fast offline static syntax validation for Java
   */
  public static validateJava(code: string): CompilerDiagnostic[] {
    const diagnostics: CompilerDiagnostic[] = [];
    const lines = (code || '').split('\n');

    let braceBalance = 0;

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const rawLine = lines[i];

      // Strip single-line comments
      let line = rawLine;
      const commentIdx = line.indexOf('//');
      if (commentIdx !== -1) {
        line = line.substring(0, commentIdx);
      }
      const trimmed = line.trim();
      if (!trimmed) continue;

      // 1. C++ artifacts in Java
      if (/^\s*#include\b/.test(trimmed)) {
        diagnostics.push({
          line: lineNum,
          column: 1,
          message: "C++ header '#include' is invalid in Java. Use 'import' instead.",
          severity: 'error',
          ruleId: 'java/invalid-cpp-header',
          suggestedFix: '',
        });
        continue;
      }

      if (/\bcout\s*<</.test(trimmed)) {
        const streamParts = trimmed
          .replace(/cout\s*<<\s*/, '')
          .replace(/<<\s*(std::)?endl;?/gi, '')
          .replace(/;\s*$/, '')
          .split('<<')
          .map((s) => s.trim())
          .join(' + ');
        diagnostics.push({
          line: lineNum,
          column: 1,
          message: "C++ 'cout <<' is invalid in Java. Use 'System.out.println(...)' instead.",
          severity: 'error',
          ruleId: 'java/invalid-cpp-stream',
          suggestedFix: `${rawLine.replace(/cout\s*<<.*/, `System.out.println(${streamParts});`)}`,
        });
        continue;
      }

      // 2. Track curly braces
      for (let c = 0; c < line.length; c++) {
        if (line[c] === '{') braceBalance++;
        if (line[c] === '}') braceBalance--;
      }

      // 3. Check missing semicolon on statements
      const isStatement =
        !trimmed.endsWith('{') &&
        !trimmed.endsWith('}') &&
        !trimmed.endsWith(';') &&
        !trimmed.startsWith('@') &&
        !trimmed.startsWith('//') &&
        !/^(if|else|for|while|do|switch|case|default|class|interface|enum|public\s+class)\b/.test(trimmed);

      if (isStatement) {
        diagnostics.push({
          line: lineNum,
          column: trimmed.length + 1,
          message: "Missing semicolon ';' at end of Java statement",
          severity: 'error',
          ruleId: 'java/missing-semicolon',
          suggestedFix: `${rawLine};`,
        });
      }
    }

    if (braceBalance > 0) {
      diagnostics.push({
        line: lines.length,
        column: 1,
        message: `Missing ${braceBalance} closing brace '}' in Java class/method`,
        severity: 'error',
        ruleId: 'java/unclosed-brace',
        suggestedFix: `${lines[lines.length - 1] || ''}\n${'}'.repeat(braceBalance)}`,
      });
    }

    return diagnostics;
  }
}
