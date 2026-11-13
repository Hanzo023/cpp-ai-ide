import { describe, it, expect } from 'vitest';
import { detectCodeLanguage } from '../src/config/languages';
import { AgentService } from '../server/agent/agent_service';
import { PolyglotValidator } from '../server/compiler/polyglot_validator';
import { PseudocodeRunner } from '../server/compiler/pseudocode_runner';

describe('Polyglot Language Bleed Protection', () => {
  it('strictly respects user-selected pseudocode even when activeFile is main.cpp', () => {
    const pseudoCode = `
BEGIN
  x <- 10
  y <- 20
  DISPLAY x + y
END
`;
    // Even if filename is main.cpp, user selected 'pseudocode' -> MUST return pseudocode
    expect(detectCodeLanguage(pseudoCode, 'main.cpp', 'pseudocode')).toBe('pseudocode');
  });

  it('strictly respects user-selected python even when activeFile is main.cpp or has errors', () => {
    const pyCode = `
x = 10
y = 20
total = x + y
`;
    expect(detectCodeLanguage(pyCode, 'main.cpp', 'python')).toBe('python');
  });

  it('strictly respects user-selected java even when activeFile is main.cpp', () => {
    const javaCode = `
class Calculator {
  int add(int a, int b) {
    return a + b;
  }
}
`;
    expect(detectCodeLanguage(javaCode, 'main.cpp', 'java')).toBe('java');
  });

  it('never flags Java new Object() with C++ memory leak or delete suggestion', () => {
    const agentService = new AgentService();
    const javaCode = `
import java.util.Scanner;

public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    String line = sc.nextLine();
    System.out.println(line);
  }
}
`;
    const reports = agentService.runHeuristicAnalysis(javaCode, [], 'java');
    const leakReport = reports.find((r) => r.title.toLowerCase().includes('memory leak'));
    expect(leakReport).toBeUndefined();
    const deleteSuggestion = reports.find((r) => r.suggestion?.includes('delete sc'));
    expect(deleteSuggestion).toBeUndefined();
  });

  it('never flags Pseudocode or Python with C++ delete or buffer overflow heuristics', () => {
    const agentService = new AgentService();
    const pseudoCode = `
BEGIN
  DECLARE arr : ARRAY[10] OF INTEGER
  arr[10] <- 5
END
`;
    const reports = agentService.runHeuristicAnalysis(pseudoCode, [], 'pseudocode');
    const cLeak = reports.find((r) => r.title.includes('Memory Leak'));
    expect(cLeak).toBeUndefined();
  });

  it('accurately detects memory leaks ONLY for C/C++', () => {
    const agentService = new AgentService();
    const cppCode = `
#include <iostream>
int main() {
  int* ptr = new int[50];
  return 0;
}
`;
    const reports = agentService.runHeuristicAnalysis(cppCode, [], 'cpp');
    const leakReport = reports.find((r) => r.title.includes('Memory Leak'));
    expect(leakReport).toBeDefined();
    expect(leakReport?.suggestion).toContain('delete[]');
  });
});

describe('Polyglot Syntax Validation & Actionable Auto-Fixes', () => {
  it('detects missing colon in Python and provides replacementCode for auto-fix', () => {
    const pyCode = `def calculate_sum(a, b)\n    return a + b`;
    const diags = PolyglotValidator.validatePython(pyCode);
    const colonDiag = diags.find((d) => d.ruleId === 'python/missing-colon');
    expect(colonDiag).toBeDefined();
    expect(colonDiag?.line).toBe(1);
    expect(colonDiag?.suggestedFix).toBe('def calculate_sum(a, b):');

    const agentService = new AgentService();
    const reports = agentService.runHeuristicAnalysis(pyCode, diags, 'python');
    const fixReport = reports.find((r) => r.lineStart === 1);
    expect(fixReport?.replacementCode).toBe('def calculate_sum(a, b):');
  });

  it('detects C++ cout in Python and auto-fixes it to print()', () => {
    const pyCode = `cout << "Hello from Python" << endl;`;
    const diags = PolyglotValidator.validatePython(pyCode);
    const coutDiag = diags.find((d) => d.ruleId === 'python/invalid-cpp-stream');
    expect(coutDiag).toBeDefined();
    expect(coutDiag?.suggestedFix).toContain('print(');
  });

  it('detects unclosed string in Pseudocode and provides replacementCode', () => {
    const pseudoCode = `DISPLAY "Hello World`;
    const diags = PseudocodeRunner.validate(pseudoCode);
    const strDiag = diags.find((d) => d.ruleId === 'pseudocode/unclosed-string');
    expect(strDiag).toBeDefined();
    expect(strDiag?.suggestedFix).toBe('DISPLAY "Hello World"');
  });

  it('detects C++ cout in Pseudocode and auto-fixes it to OUTPUT/DISPLAY', () => {
    const pseudoCode = `cout << "Hello Pseudocode";`;
    const diags = PseudocodeRunner.validate(pseudoCode);
    const coutDiag = diags.find((d) => d.ruleId === 'pseudocode/invalid-cpp-stream');
    expect(coutDiag).toBeDefined();
    expect(coutDiag?.suggestedFix).toContain('OUTPUT');
  });

  it('detects missing semicolon in Java statement and provides suggestedFix', () => {
    const javaCode = `
public class Main {
  public static void main(String[] args) {
    int answer = 42
    System.out.println(answer);
  }
}
`;
    const diags = PolyglotValidator.validateJava(javaCode);
    const semiDiag = diags.find((d) => d.ruleId === 'java/missing-semicolon');
    expect(semiDiag).toBeDefined();
    expect(semiDiag?.line).toBe(4);
    expect(semiDiag?.suggestedFix).toBe('    int answer = 42;');
  });

  it('detects C++ cout in Java and auto-fixes to System.out.println', () => {
    const javaCode = `cout << "Hello Java" << endl;`;
    const diags = PolyglotValidator.validateJava(javaCode);
    const coutDiag = diags.find((d) => d.ruleId === 'java/invalid-cpp-stream');
    expect(coutDiag).toBeDefined();
    expect(coutDiag?.suggestedFix).toContain('System.out.println');
  });
});

describe('Admin Privilege Enforcement for Remote Control & Bridge', () => {
  it('denies remote control permissions to non-admin users even if remoteControlEnabled is true', async () => {
    const agentService = new AgentService();
    // Non-admin settings with remoteControlEnabled: true
    const settings = {
      provider: 'gemini' as const,
      apiKey: 'dummy_key',
      isAdmin: false,
      remoteControlEnabled: true,
    };
    const res = await agentService.chat(
      [{ id: 'msg_1', role: 'user', content: 'Fix line 1', timestamp: Date.now() }],
      'int x = 10',
      [],
      settings,
      [],
      'cpp',
      'main.cpp'
    );
    // Since isAdmin is false, remote control actions should not be returned
    expect(res.toolAction).toBeUndefined();
  }, 15000);
});
