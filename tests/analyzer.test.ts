import { describe, it, expect } from 'vitest';
import { Lexer } from '../server/compiler/lexer';
import { Parser } from '../server/compiler/parser';
import { SemanticAnalyzer } from '../server/compiler/analyzer';

describe('Semantic Analyzer', () => {
  it('detects undeclared identifiers', () => {
    const code = `
      int main() {
        int a = 5;
        int b = a + c; // 'c' is undeclared
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();
    const analyzer = new SemanticAnalyzer();
    const { diagnostics } = analyzer.analyze(ast);

    const undeclared = diagnostics.find((d) => d.ruleId === 'analyzer/undeclared-identifier');
    expect(undeclared).toBeDefined();
    expect(undeclared?.message).toContain("'c'");
  });

  it('detects division by zero statically', () => {
    const code = `
      int main() {
        int x = 10 / 0;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();
    const analyzer = new SemanticAnalyzer();
    const { diagnostics } = analyzer.analyze(ast);

    const divZero = diagnostics.find((d) => d.ruleId === 'analyzer/division-by-zero');
    expect(divZero).toBeDefined();
  });

  it('detects array out of bounds statically', () => {
    const code = `
      int main() {
        int arr[5];
        arr[10] = 42;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();
    const analyzer = new SemanticAnalyzer();
    const { diagnostics } = analyzer.analyze(ast);

    const oob = diagnostics.find((d) => d.ruleId === 'analyzer/array-out-of-bounds');
    expect(oob).toBeDefined();
    expect(oob?.message).toContain('10');
  });
});
