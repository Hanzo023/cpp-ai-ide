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

  it('detects invalid conversion from const char* to char', () => {
    const code = `
      int main() {
        char g = "A"; // Error: double-quoted string literal assigned to char
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();
    const analyzer = new SemanticAnalyzer();
    const { diagnostics } = analyzer.analyze(ast);

    const typeError = diagnostics.find((d) => d.ruleId === 'analyzer/type-mismatch');
    expect(typeError).toBeDefined();
    expect(typeError?.message).toContain("invalid conversion from 'const char*' to 'char'");
  });

  it('does not false-flag valid legacy or modern C++ syntax', () => {
    const code = `
      #include <iostream>
      #include <string>
      #include <vector>
      #include <cmath>
      #include <iomanip>
      using namespace std;

      int main() {
        char g = 'A';
        int ascii1 = g;
        int ascii2 = (int)g;
        auto ascii3 = static_cast<int>(g);
        double r{5.0};
        constexpr double PI = 3.14159;

        cout << "Char: " << g << endl;
        cout << "ASCII: " << ascii1 << " " << ascii2 << " " << ascii3 << endl;
        cout << fixed << setprecision(2) << "Area: " << pow(r, 2) * PI << endl;

        vector<string> items = {"one", "two"};
        for (const auto& item : items) {
          cout << item << endl;
        }
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics: parseDiags } = parser.parse();
    expect(parseDiags).toHaveLength(0);

    const analyzer = new SemanticAnalyzer();
    const { diagnostics: semDiags } = analyzer.analyze(ast);
    const errors = semDiags.filter((d) => d.severity === 'error');
    expect(errors).toHaveLength(0);
  });
});
