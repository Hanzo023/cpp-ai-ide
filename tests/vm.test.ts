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
});
