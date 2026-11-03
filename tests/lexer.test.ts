import { describe, it, expect } from 'vitest';
import { Lexer } from '../server/compiler/lexer';
import { TokenType } from '../server/compiler/tokens';

describe('C++ Lexer', () => {
  it('tokenizes keywords, identifiers, numbers, and operators', () => {
    const code = `
      #include <iostream>
      int main() {
        int x = 42;
        float pi = 3.14;
        cout << x + 1 << endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens, diagnostics } = lexer.tokenize();

    expect(diagnostics).toHaveLength(0);
    const types = tokens.map((t) => t.type);

    expect(types).toContain(TokenType.INT);
    expect(types).toContain(TokenType.IDENTIFIER);
    expect(types).toContain(TokenType.NUMBER);
    expect(types).toContain(TokenType.FLOAT_LITERAL);
    expect(types).toContain(TokenType.COUT);
    expect(types).toContain(TokenType.STREAM_INSERT);
    expect(types).toContain(TokenType.RETURN);
  });

  it('correctly tracks line and column numbers', () => {
    const code = `int a = 10;\nint b = 20;`;
    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();

    const secondInt = tokens.find((t) => t.type === TokenType.INT && t.line === 2);
    expect(secondInt).toBeDefined();
    expect(secondInt?.column).toBe(1);
  });

  it('detects unclosed strings and emits diagnostics', () => {
    const code = `string s = "unclosed;`;
    const lexer = new Lexer(code);
    const { diagnostics } = lexer.tokenize();

    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0].ruleId).toBe('lexer/unterminated-string');
  });
});
