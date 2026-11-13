import { describe, it, expect } from 'vitest';
import { OfflineAIService } from '../src/services/offlineAIService';
import { Lexer } from '../server/compiler/lexer';
import { Parser } from '../server/compiler/parser';
import { SemanticAnalyzer } from '../server/compiler/analyzer';

describe('Offline Code Doctor (OfflineAIService)', () => {
  it('detects invalid conversion from const char* to char and provides 1-click auto-fix', () => {
    const code = `
      int main() {
        char g = "A";
        return 0;
      }
    `;

    const reports = OfflineAIService.analyzeCode(code, 'cpp', []);
    const charBug = reports.find((r) => r.id.startsWith('char_string_assign_'));

    expect(charBug).toBeDefined();
    expect(charBug?.title).toContain("invalid conversion from 'const char*' to 'char'");
    expect(charBug?.severity).toBe('critical');
    expect(charBug?.replacementCode).toContain("char g = 'A';");
  });

  it('grounds reports in compiler diagnostics from AST Semantic Analyzer', () => {
    const code = `
      int main() {
        char g = "Z";
        return 0;
      }
    `;

    const lexer = new Lexer(code);
    const { tokens } = lexer.tokenize();
    const parser = new Parser(tokens);
    const { ast } = parser.parse();
    const analyzer = new SemanticAnalyzer();
    const { diagnostics } = analyzer.analyze(ast);

    const reports = OfflineAIService.analyzeCode(code, 'cpp', diagnostics);
    expect(reports.length).toBeGreaterThan(0);
    const typeMismatchReport = reports.find((r) =>
      r.explanation.includes("invalid conversion from 'const char*' to 'char'")
    );
    expect(typeMismatchReport).toBeDefined();
  });

  it('does not flag valid single quotes or modern/legacy C++ constructs', () => {
    const code = `
      #include <iostream>
      using namespace std;

      int main() {
        char g = 'A';
        auto x = 10;
        int a(5);
        double r{5.0};
        return 0;
      }
    `;

    const reports = OfflineAIService.analyzeCode(code, 'cpp', []);
    const falsePositives = reports.filter(
      (r) => r.id.startsWith('char_string_assign_') || r.severity === 'critical'
    );
    expect(falsePositives).toHaveLength(0);
  });
});
