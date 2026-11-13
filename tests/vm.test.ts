import { describe, it, expect } from 'vitest';
import { Lexer } from '../server/compiler/lexer';
import { Parser } from '../server/compiler/parser';
import { VirtualMachine } from '../server/compiler/vm';

describe('C++ Virtual Machine', () => {
  it('executes arithmetic, function calls, and loops with correct stdout', () => {
    const code = `
      int factorial(int n) {
        int res = 1;
        for (int i = 1; i <= n; i++) {
          res = res * i;
        }
        return res;
      }

      int main() {
        int fact5 = factorial(5);
        cout << "Factorial 5 is " << fact5 << endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();

    const vm = new VirtualMachine(ast);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toContain('Factorial 5 is 120');
  });

  it('detects null pointer dereference runtime error', () => {
    const code = `
      int main() {
        int* ptr = nullptr;
        *ptr = 50;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();

    const vm = new VirtualMachine(ast);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('error');
    expect(snapshot.errorMessage).toContain('Null pointer dereference');
  });

  it('tracks heap allocations and detects memory leaks', () => {
    const code = `
      int main() {
        int* arr = new int[3];
        arr[0] = 7;
        cout << "arr[0] = " << arr[0] << endl;
        // missing delete[] arr;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();

    const vm = new VirtualMachine(ast);
    const snapshot = vm.run();

    expect(snapshot.stdout).toContain('arr[0] = 7');
    expect(snapshot.stdout).toContain('Memory Leak');
    expect(snapshot.heap).toHaveLength(1);
    expect(snapshot.heap[0].freed).toBe(false);
  });

  it('pauses cleanly in waiting_for_input on std::cin and flushes previous cout', () => {
    const code = `
      int main() {
        int x;
        cout << "Enter a number: ";
        cin >> x;
        cout << "Double is " << (x * 2) << endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();

    // Run without stdin: should pause at cin and flush prompt
    const vm = new VirtualMachine(ast, '');
    const pauseSnapshot = vm.run();

    expect(pauseSnapshot.status).toBe('waiting_for_input');
    expect(pauseSnapshot.stdout).toBe('Enter a number: ');

    // Resume with input: should complete execution
    const resumeSnapshot = vm.resumeWithInput('21');
    expect(resumeSnapshot.status).toBe('terminated');
    expect(resumeSnapshot.stdout).toContain('Double is 42');
  });

  it('records execution steps with variable changes for time-travel debugging', () => {
    const code = `
      int main() {
        int sum = 0;
        for (int i = 1; i <= 3; i++) {
          sum = sum + i;
        }
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();

    const vm = new VirtualMachine(ast);
    const snapshot = vm.run();

    expect(snapshot.executionSteps).toBeDefined();
    expect(snapshot.executionSteps!.length).toBeGreaterThan(0);

    // Verify step properties
    const firstStep = snapshot.executionSteps![0];
    expect(firstStep).toHaveProperty('stepIndex');
    expect(firstStep).toHaveProperty('line');
    expect(firstStep).toHaveProperty('activeScopeVariables');
    expect(firstStep).toHaveProperty('callStackFrames');
    expect(firstStep).toHaveProperty('explanation');

    // Verify variable change detection
    const stepsWithChanges = snapshot.executionSteps!.filter(
      (s) => s.variableChanges && s.variableChanges.length > 0
    );
    expect(stepsWithChanges.length).toBeGreaterThan(0);

    const sumChange = stepsWithChanges.find((s) =>
      s.variableChanges?.some((vc) => vc.name === 'sum')
    );
    expect(sumChange).toBeDefined();
  });

  it('runs standard C++ starter template cleanly without errors in VM', () => {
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
    const { ast } = parser.parse();

    const vm = new VirtualMachine(ast);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toContain('Hello from C++ AI Studio!');
    expect(snapshot.stdout).toContain('Calculating: 10 + 25 = 35');
    expect(snapshot.stdout).toContain('Step 3 completed');
    expect(snapshot.stdout).toContain('Ready for high-performance C++ execution!');
  });

  it('handles char-to-int promotion, type casting, and char arithmetic matching real g++', () => {
    const code = `
      int main() {
        char g = 'A';
        int ascii = g;
        cout << g << " " << ascii << " " << (int)'a' << " " << ('A' + 1) << endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);
    expect(ast).not.toBeNull();

    const vm = new VirtualMachine(ast!);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toBe('A 65 97 66\n');
  });

  it('supports static_cast, functional cast, and int-to-char conversions', () => {
    const code = `
      int main() {
        char g = 'A';
        int s1 = static_cast<int>(g);
        char c1 = static_cast<char>(66);
        int s2 = int('z');
        char c2 = char(98);
        char c3 = 65;
        cout << s1 << " " << c1 << " " << s2 << " " << c2 << " " << c3 << endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);

    const vm = new VirtualMachine(ast!);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toBe('65 B 122 b A\n');
  });

  it('evaluates char arithmetic and relational operations as integral promotion', () => {
    const code = `
      int main() {
        char c = 'a';
        char upper = c - 32;
        int diff = 'a' - 'A';
        char inc = 'A';
        inc++;
        cout << upper << " " << diff << " " << inc;
        if ('A' == 65) {
          cout << " EQ";
        }
        if ('A' < 'B') {
          cout << " LT";
        }
        cout << endl;
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);

    const vm = new VirtualMachine(ast!);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toBe('A 32 B EQ LT\n');
  });

  it('correctly executes combined Legacy and Modern C++ test suite', () => {
    const code = `
      #include <iostream>
      #include <string>
      #include <cmath>
      #include <iomanip>
      using namespace std;

      int main() {
          // Legacy C-style & implicit char-to-int
          char g = 'A';
          int ascii1 = g;
          int ascii2 = (int)g;

          // Modern C++11/17 style
          auto ascii3 = static_cast<int>(g);
          double r{5.0};
          constexpr double PI = 3.14159;

          cout << "Char: " << g << endl;
          cout << "ASCII: " << ascii1 << " " << ascii2 << " " << ascii3 << endl;
          cout << fixed << setprecision(2) << "Area: " << pow(r, 2) * PI << endl;
          return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);

    const vm = new VirtualMachine(ast!);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toBe(
      'Char: A\nASCII: 65 65 65\nArea: 78.54\n'
    );
  });

  it('executes do-while, switch-case, range-for, string methods, and printf correctly', () => {
    const code = `
      #include <iostream>
      #include <string>
      #include <vector>
      #include <cstdio>
      using namespace std;

      int main() {
          // Do-while
          int d = 0;
          do {
            d++;
          } while (d < 3);

          // Switch-case with break
          int swVal = 2;
          string swRes = "none";
          switch (swVal) {
            case 1:
              swRes = "one";
              break;
            case 2:
              swRes = "two";
              break;
            default:
              swRes = "other";
              break;
          }

          // String methods & concatenation
          string hello = "Hello";
          string sub = hello.substr(1, 3);
          int len = hello.length();

          // Range-based for
          vector<string> words = {"alpha", "beta"};
          string joined = "";
          for (const auto& w : words) {
            joined = joined + w + "-";
          }

          cout << d << " " << swRes << " " << sub << " " << len << " " << joined << endl;
          printf("Printf: %d %.2f %s\\n", 42, 3.14159, "OK");
          return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast, diagnostics } = parser.parse();

    expect(diagnostics).toHaveLength(0);

    const vm = new VirtualMachine(ast!);
    const snapshot = vm.run();

    expect(snapshot.status).toBe('terminated');
    expect(snapshot.stdout).toBe(
      '3 two ell 5 alpha-beta-\nPrintf: 42 3.14 OK\n'
    );
  });
});
