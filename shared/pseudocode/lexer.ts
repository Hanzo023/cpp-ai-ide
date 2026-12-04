import type { CompilerDiagnostic } from '../types';

export type TokenType =
  | 'NEWLINE'
  | 'EOF'
  | 'NUMBER'
  | 'STRING'
  | 'IDENT'
  | 'ASSIGN'
  | 'EQ'
  | 'EQEQ'
  | 'NEQ'
  | 'LT'
  | 'LTE'
  | 'GT'
  | 'GTE'
  | 'PLUS'
  | 'MINUS'
  | 'STAR'
  | 'SLASH'
  | 'PERCENT'
  | 'CARET'
  | 'AND_OP'
  | 'OR_OP'
  | 'BANG'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'LBRACE'
  | 'RBRACE'
  | 'COMMA'
  | 'COLON'
  | 'SEMI'
  | 'DOT'
  | 'HASH_DIRECTIVE';

export interface Token {
  type: TokenType;
  value: string;
  upper: string;
  line: number;
  column: number;
  endColumn: number;
}

export interface LexResult {
  tokens: Token[];
  diagnostics: CompilerDiagnostic[];
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_\u00C0-\u024F]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_\u00C0-\u024F]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

export function tokenizePseudocode(source: string): LexResult {
  const tokens: Token[] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  const text = (source ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  let i = 0;
  let line = 1;
  let col = 1;
  const len = text.length;

  const pushToken = (type: TokenType, value: string, startLine: number, startCol: number, endCol: number) => {
    tokens.push({
      type,
      value,
      upper: value.toUpperCase(),
      line: startLine,
      column: startCol,
      endColumn: endCol,
    });
  };

  while (i < len) {
    const ch = text[i];

    // Spaces and tabs
    if (ch === ' ' || ch === '\t') {
      i += 1;
      col += 1;
      continue;
    }

    // Newline
    if (ch === '\n') {
      pushToken('NEWLINE', '\n', line, col, col + 1);
      i += 1;
      line += 1;
      col = 1;
      continue;
    }

    // Line comment //
    if (ch === '/' && text[i + 1] === '/') {
      while (i < len && text[i] !== '\n') {
        i += 1;
        col += 1;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && text[i + 1] === '*') {
      const startLine = line;
      const startCol = col;
      i += 2;
      col += 2;
      let closed = false;
      while (i < len) {
        if (text[i] === '*' && text[i + 1] === '/') {
          i += 2;
          col += 2;
          closed = true;
          break;
        }
        if (text[i] === '\n') {
          i += 1;
          line += 1;
          col = 1;
        } else {
          i += 1;
          col += 1;
        }
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          source: 'pseudocode',
          ruleId: 'pseudocode/unclosed-comment',
          message: 'Unclosed block comment (missing */)',
          line: startLine,
          column: startCol,
          endLine: line,
          endColumn: col,
        });
      }
      continue;
    }

    // Hash comment (# ...), but preserve C/C++ #include / #define artifacts for clear diagnostics
    if (ch === '#') {
      const rest = text.slice(i);
      if (/^#\s*(?:include|define|pragma|ifdef|ifndef)\b/.test(rest)) {
        const startCol = col;
        let raw = '';
        while (i < len && text[i] !== '\n') {
          raw += text[i];
          i += 1;
          col += 1;
        }
        pushToken('HASH_DIRECTIVE', raw, line, startCol, col);
        continue;
      }
      while (i < len && text[i] !== '\n') {
        i += 1;
        col += 1;
      }
      continue;
    }

    // String literals ("..." or '...')
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      const startCol = col;
      i += 1;
      col += 1;
      let str = '';
      let closed = false;

      while (i < len) {
        const cur = text[i];
        if (cur === '\n') {
          break;
        }
        if (cur === '\\' && i + 1 < len && text[i + 1] !== '\n') {
          const esc = text[i + 1];
          if (esc === 'n') str += '\n';
          else if (esc === 't') str += '\t';
          else if (esc === 'r') str += '\r';
          else str += esc;
          i += 2;
          col += 2;
          continue;
        }
        if (cur === quote) {
          i += 1;
          col += 1;
          closed = true;
          break;
        }
        str += cur;
        i += 1;
        col += 1;
      }

      if (!closed) {
        diagnostics.push({
          severity: 'error',
          source: 'pseudocode',
          ruleId: 'pseudocode/unclosed-string',
          message: `Unclosed string literal (missing ${quote})`,
          line: startLine,
          column: startCol,
          endLine: startLine,
          endColumn: col,
          fixes: [
            {
              title: `Add closing ${quote}`,
              replacement: quote,
              startLine,
              startColumn: col,
              endLine: startLine,
              endColumn: col,
            },
          ],
        });
      }

      pushToken('STRING', str, startLine, startCol, col);
      continue;
    }

    // Numeric literals (integers and decimals)
    if (isDigit(ch)) {
      const startCol = col;
      let num = '';
      let seenDot = false;
      while (i < len) {
        const cur = text[i];
        if (isDigit(cur)) {
          num += cur;
          i += 1;
          col += 1;
        } else if (cur === '.' && !seenDot && isDigit(text[i + 1] ?? '')) {
          seenDot = true;
          num += cur;
          i += 1;
          col += 1;
        } else {
          break;
        }
      }
      pushToken('NUMBER', num, line, startCol, col);
      continue;
    }

    // Identifiers & Keywords (including French JUSQU'A)
    if (isIdentStart(ch)) {
      const startCol = col;
      let word = '';
      while (i < len && isIdentPart(text[i])) {
        word += text[i];
        i += 1;
        col += 1;
      }

      // Handle French keyword JUSQU'A / JUSQU'À without treating apostrophe as a string
      if (
        word.toUpperCase() === 'JUSQU' &&
        (text[i] === "'" || text[i] === '\u2019') &&
        (text[i + 1]?.toUpperCase() === 'A' || text[i + 1]?.toUpperCase() === 'À')
      ) {
        i += 2;
        col += 2;
        while (i < len && isIdentPart(text[i])) {
          i += 1;
          col += 1;
        }
        word = 'JUSQUA';
      }

      pushToken('IDENT', word, line, startCol, col);
      continue;
    }

    // Multi-char and Unicode operators
    const startCol = col;
    const next = text[i + 1] ?? '';

    if (ch === '<' && next === '-') {
      pushToken('ASSIGN', '<-', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '←') {
      pushToken('ASSIGN', '←', line, startCol, startCol + 1);
      i += 1;
      col += 1;
      continue;
    }
    if (ch === ':' && next === '=') {
      pushToken('ASSIGN', ':=', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '<' && next === '>') {
      pushToken('NEQ', '<>', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '!' && next === '=') {
      pushToken('NEQ', '!=', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '≠') {
      pushToken('NEQ', '≠', line, startCol, startCol + 1);
      i += 1;
      col += 1;
      continue;
    }
    if (ch === '<' && next === '=') {
      pushToken('LTE', '<=', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '≤') {
      pushToken('LTE', '≤', line, startCol, startCol + 1);
      i += 1;
      col += 1;
      continue;
    }
    if (ch === '>' && next === '=') {
      pushToken('GTE', '>=', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '≥') {
      pushToken('GTE', '≥', line, startCol, startCol + 1);
      i += 1;
      col += 1;
      continue;
    }
    if (ch === '=' && next === '=') {
      pushToken('EQEQ', '==', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '&' && next === '&') {
      pushToken('AND_OP', '&&', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '|' && next === '|') {
      pushToken('OR_OP', '||', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }
    if (ch === '*' && next === '*') {
      pushToken('CARET', '**', line, startCol, startCol + 2);
      i += 2;
      col += 2;
      continue;
    }

    // Single-char tokens
    const singleMap: Record<string, TokenType> = {
      '=': 'EQ',
      '<': 'LT',
      '>': 'GT',
      '+': 'PLUS',
      '-': 'MINUS',
      '*': 'STAR',
      '/': 'SLASH',
      '%': 'PERCENT',
      '^': 'CARET',
      '!': 'BANG',
      '(': 'LPAREN',
      ')': 'RPAREN',
      '[': 'LBRACKET',
      ']': 'RBRACKET',
      '{': 'LBRACE',
      '}': 'RBRACE',
      ',': 'COMMA',
      ':': 'COLON',
      ';': 'SEMI',
      '.': 'DOT',
    };

    const mapped = singleMap[ch];
    if (mapped) {
      pushToken(mapped, ch, line, startCol, startCol + 1);
      i += 1;
      col += 1;
      continue;
    }

    diagnostics.push({
      severity: 'error',
      source: 'pseudocode',
      ruleId: 'pseudocode/unexpected-character',
      message: `Unexpected character '${ch}'`,
      line,
      column: startCol,
      endLine: line,
      endColumn: startCol + 1,
    });
    i += 1;
    col += 1;
  }

  pushToken('EOF', '', line, col, col);
  return { tokens, diagnostics };
}
