import { describe, it, expect } from 'vitest';
import { Lexer } from '../server/compiler/lexer';
import { Parser } from '../server/compiler/parser';
import { FunctionDeclNode, VarDeclNode, BinaryExprNode } from '../server/compiler/ast';

describe('C++ Parser', () => {
  it('parses function definitions with parameters and body', () => {
    const code = `
      int add(int a, int b) {
        return a + b;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);
    expect(ast.declarations).toHaveLength(1);

    const fn = ast.declarations[0] as FunctionDeclNode;
    expect(fn.type).toBe('FunctionDecl');
    expect(fn.name).toBe('add');
    expect(fn.params).toHaveLength(2);
    expect(fn.params[0].name).toBe('a');
    expect(fn.params[1].name).toBe('b');
    expect(fn.body?.statements).toHaveLength(1);
  });

  it('respects operator precedence (* before +)', () => {
    const code = `
      int main() {
        int x = 2 + 3 * 4;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();

    const mainFn = ast.declarations[0] as FunctionDeclNode;
    const varDecl = mainFn.body?.statements[0] as VarDeclNode;
    const initExpr = varDecl.initializer as BinaryExprNode;

    // + should be root of 2 + (3 * 4)
    expect(initExpr.operator).toBe('+');
    expect((initExpr.right as BinaryExprNode).operator).toBe('*');
  });

  it('parses structs and pointers', () => {
    const code = `
      struct Point {
        int x;
        int y;
      };
      int main() {
        int* p = nullptr;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);
    expect(ast.declarations).toHaveLength(2);
    expect(ast.declarations[0].type).toBe('StructDecl');
  });

  it('parses and validates standard C++ starter template with zero diagnostics', () => {
    const code = `
      #include <iostream>

      int main() {
        std::cout << "Hello from C++ AI Studio!" << std::endl;
        int a = 10;
        int b = 25;
        int total = a + b;
        std::cout << "Calculating: " << a << " + " << b << " = " << total << std::endl;
        for (int i = 1; i <= 3; i++) {
          std::cout << "  * Step " << i << " completed" << std::endl;
        }
        std::cout << "Ready for high-performance C++ execution!" << std::endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);
    expect(ast.declarations).toHaveLength(1);
    expect((ast.declarations[0] as FunctionDeclNode).name).toBe('main');
  });

  it('parses vector and range-for without cascading syntax errors', () => {
    const code = `
      #include <iostream>
      #include <vector>
      #include <string>

      int main() {
        std::cout << "Hello from C++20!" << std::endl;
        std::vector<std::string> tools = {"GCC C++20", "Introspective VM", "Multi-File Linking"};
        for (const auto& tool : tools) {
          std::cout << "  * " << tool << std::endl;
        }
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);
    expect(ast.declarations).toHaveLength(1);
  });
});
