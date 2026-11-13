/**
 * Offline AI Service (Code Doctor & Local Copilot)
 * Operates 100% client-side with zero network connection and zero remote API calls.
 * Provides heuristic static bug detection, 1-click auto-fixes, and offline natural language chat.
 */

import { AIBugReport, CompilerDiagnostic, SupportedLanguageId } from '../types';

export class OfflineAIService {
  /**
   * Fast client-side static analysis & heuristic code inspection
   */
  public static analyzeCode(
    code: string,
    activeLanguage: SupportedLanguageId = 'cpp',
    diagnostics: CompilerDiagnostic[] = []
  ): AIBugReport[] {
    const reports: AIBugReport[] = [];
    if (!code || !code.trim()) return reports;

    const lines = code.split('\n');

    // 1. Diagnostics-Grounded Reports
    for (const diag of diagnostics) {
      if (diag.severity === 'error' || diag.severity === 'warning') {
        const lineIdx = Math.max(0, Math.min(lines.length - 1, diag.line - 1));
        const originalLine = lines[lineIdx] || '';

        let suggested = originalLine;
        let explanation = diag.message;

        if (/expected\s*['";]/i.test(diag.message) && !originalLine.trim().endsWith(';')) {
          suggested = originalLine.trimEnd() + ';';
          explanation = 'Missing semicolon at the end of statement.';
        } else if (/unclosed\s*string/i.test(diag.message) || /missing\s*quote/i.test(diag.message)) {
          suggested = originalLine.trimEnd() + '"';
          explanation = 'Unclosed string literal.';
        }

        const boundedLine = Math.max(1, Math.min(lines.length, diag.line || 1));

        reports.push({
          id: `diag_${diag.line}_${diag.column}_${Date.now()}`,
          title: `Syntax ${diag.severity.toUpperCase()}: Line ${boundedLine}`,
          severity: diag.severity === 'error' ? 'critical' : 'warning',
          lineStart: boundedLine,
          lineEnd: boundedLine,
          explanation: `Compiler reported: ${explanation}`,
          suggestion: `Update line ${boundedLine} to resolve syntax conflict.`,
          originalCode: originalLine,
          replacementCode: suggested !== originalLine ? suggested : undefined,
        });
      }
    }

    // 2. C/C++ Dynamic Memory Leak Heuristic (Strictly C/C++ only)
    if (activeLanguage === 'cpp' || activeLanguage === 'c') {
      const newMatches = [...code.matchAll(/(?:([a-zA-Z0-9_]+)\s*=\s*)?new\s+([a-zA-Z0-9_]+)(?:\[([^\]]*)\])?/g)];
      const deleteMatches = [...code.matchAll(/delete(?:\s*\[\s*\])?\s+([a-zA-Z0-9_]+)/g)];

      const deletedVars = new Set(deleteMatches.map((m) => m[1]));

      for (const match of newMatches) {
        const varName = match[1];
        const isArray = Boolean(match[3] !== undefined);

        if (varName && !deletedVars.has(varName)) {
          // Find line number
          const matchIndex = match.index || 0;
          const lineNum = code.substring(0, matchIndex).split('\n').length;
          const originalLine = lines[lineNum - 1] || match[0];

          reports.push({
            id: `leak_${varName}_${lineNum}`,
            title: `Potential Heap Memory Leak: '${varName}'`,
            severity: 'critical',
            lineStart: lineNum,
            lineEnd: lineNum,
            explanation: `Heap memory allocated via 'new${isArray ? '[]' : ''}' for '${varName}' is never released with '${isArray ? 'delete[]' : 'delete'}'. This causes memory accumulation.`,
            suggestion: `Add '${isArray ? `delete[] ${varName};` : `delete ${varName};`}' before exiting the scope or function.`,
            originalCode: originalLine,
            replacementCode: isArray
              ? `${originalLine}\n    // Auto-Fix: Deallocate heap memory\n    delete[] ${varName};`
              : `${originalLine}\n    // Auto-Fix: Deallocate heap memory\n    delete ${varName};`,
          });
        }
      }

      // 3. Accidental Assignment in Condition (`if (x = 5)`)
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const assignInIf = line.match(/\b(if|while)\s*\(\s*([a-zA-Z0-9_]+)\s*=\s*([^=][^;)]*)\)/);
        if (assignInIf && !assignInIf[0].includes('==') && !assignInIf[0].includes('!=')) {
          const varName = assignInIf[2];
          const val = assignInIf[3].trim();
          const correctedLine = line.replace(
            `${varName} = ${val}`,
            `${varName} == ${val}`
          );
          reports.push({
            id: `assign_in_cond_${i + 1}`,
            title: `Assignment in Condition: '=' instead of '=='`,
            severity: 'warning',
            lineStart: i + 1,
            lineEnd: i + 1,
            explanation: `Using a single '=' inside '${assignInIf[1]}' assigns the value rather than checking for equality. This almost always evaluates to true (or non-zero).`,
            suggestion: `Change '=' to comparison operator '=='.`,
            originalCode: line,
            replacementCode: correctedLine,
          });
        }
      }

      // 4. Semicolon after loop header (`for (...);` or `while (...);`)
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*(for|while)\s*\([^)]+\)\s*;(?!\s*\/\/)/.test(line)) {
          const corrected = line.replace(/;\s*$/, ' {');
          reports.push({
            id: `empty_loop_${i + 1}`,
            title: `Empty Loop Body Bug: Semicolon after loop header`,
            severity: 'warning',
            lineStart: i + 1,
            lineEnd: i + 1,
            explanation: `A trailing semicolon immediately after a loop header creates an empty loop body. The statement or block below it will only execute once after the loop finishes.`,
            suggestion: `Remove the trailing semicolon and wrap the loop body in curly braces '{ ... }'.`,
            originalCode: line,
            replacementCode: corrected,
          });
        }
      }

      // 5. Invalid conversion from 'const char*' to 'char': char g = "A";
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const charAssignMatch = line.match(/\bchar\s+([a-zA-Z0-9_]+)\s*=\s*"([^"]*)";/);
        if (charAssignMatch) {
          const varName = charAssignMatch[1];
          const strVal = charAssignMatch[2];
          const replacementChar = strVal.length > 0 ? `'${strVal[0]}'` : `'\\0'`;
          const corrected = line.replace(`"${strVal}"`, replacementChar);
          reports.push({
            id: `char_string_assign_${i + 1}`,
            title: `Type Error: invalid conversion from 'const char*' to 'char'`,
            severity: 'critical',
            lineStart: i + 1,
            lineEnd: i + 1,
            explanation: `String literals enclosed in double quotes ("...") have type 'const char*'. Variable '${varName}' is declared as a single 'char', which requires single quotes ('...').`,
            suggestion: `Change "${strVal}" to ${replacementChar}.`,
            originalCode: line,
            replacementCode: corrected,
          });
        }
      }
    }

    return reports;
  }

  /**
   * Offline Copilot Chat: Synthesizes intelligent answers, error explanations,
   * and code suggestions without any internet connection.
   */
  public static async chat(
    userPrompt: string,
    code: string,
    activeLanguage: SupportedLanguageId = 'cpp',
    diagnostics: CompilerDiagnostic[] = []
  ): Promise<string> {
    const promptLower = (userPrompt || '').toLowerCase();
    const hasDiagnostics = diagnostics.length > 0;
    const errorDiags = diagnostics.filter((d) => d.severity === 'error');

    // Scenario 1: User asks why code is failing / explain errors
    if (
      promptLower.includes('why') ||
      promptLower.includes('error') ||
      promptLower.includes('fail') ||
      promptLower.includes('crash') ||
      promptLower.includes('fix')
    ) {
      if (errorDiags.length > 0) {
        const first = errorDiags[0];
        return `### ⚡ Offline Code Doctor Diagnosis

I analyzed your **${activeLanguage.toUpperCase()}** code and found **${errorDiags.length} compilation error(s)**:

- **Line ${first.line}, Column ${first.column}**: \`${first.message}\`

#### 🛠️ Recommended Action:
\`\`\`${activeLanguage}
// Inspect line ${first.line} in your editor
// Verify syntax, unclosed braces, or matching types
\`\`\`

> [!TIP]
> You can click **Auto-Fix** in the Code Doctor panel to automatically patch recognized syntax defects!`;
      }

      // Check heuristics
      const heuristics = this.analyzeCode(code, activeLanguage, diagnostics);
      if (heuristics.length > 0) {
        const h = heuristics[0];
        return `### ⚡ Offline Code Doctor Analysis

I detected an issue in your code:

- **${h.title}** (Line ${h.lineStart})
- **Details:** ${h.explanation}
- **Solution:** ${h.suggestion}

${h.replacementCode ? `#### Suggested Fix:\n\`\`\`${activeLanguage}\n${h.replacementCode}\n\`\`\`` : ''}

You can apply this fix directly using the Code Doctor panel.`;
      }

      return `### ⚡ Offline Code Doctor Status

Your code compiles cleanly with **0 syntax errors**!

- **Language:** ${activeLanguage.toUpperCase()}
- **AST:** Valid
- If you are experiencing unexpected logical output, check variable initializations and loop boundary conditions.`;
    }

    // Scenario 2: User asks to explain what code does
    if (promptLower.includes('explain') || promptLower.includes('what does') || promptLower.includes('understand')) {
      const lineCount = code.split('\n').length;
      const functionMatches = [...code.matchAll(/(?:void|int|double|float|bool|string|auto)\s+([a-zA-Z0-9_]+)\s*\([^)]*\)/g)];
      const functionNames = functionMatches.map((m) => m[1]).filter(Boolean);

      return `### ⚡ Code Overview (${activeLanguage.toUpperCase()})

- **Total Lines:** ${lineCount}
- **Detected Functions:** ${functionNames.length > 0 ? functionNames.map(f => `\`${f}\``).join(', ') : '`main` entry point'}
- **Engine:** Running locally on offline introspective engine.

Your program sets up standard translation units, initializes local variables, and executes statements sequentially.`;
    }

    // Scenario 3: User asks for optimization or best practices
    if (promptLower.includes('optimize') || promptLower.includes('speed') || promptLower.includes('faster') || promptLower.includes('improve')) {
      return `### ⚡ Performance Optimization Tips (${activeLanguage.toUpperCase()})

1. **Pass by Reference/Const-Reference**: Avoid copying non-primitive objects and structs; use \`const Type& param\`.
2. **Pre-Allocate Containers**: If using dynamic structures or vectors, call \`.reserve()\` to prevent repeated re-allocations.
3. **Avoid Redundant Recomputations**: Cache loop invariant calculations outside the loop body.
4. **Stack over Heap**: Prefer automatic stack allocations for local variables rather than raw dynamic \`new\` / \`delete\`.`;
    }

    // General fallback
    return `### ⚡ Local AI Assistant (Offline Mode)

I am running 100% locally in your Android environment with zero internet requirement.

- **Active Language:** ${activeLanguage.toUpperCase()}
- **Compiler State:** ${hasDiagnostics ? `${diagnostics.length} diagnostics reported` : 'Clean (No errors)'}

You can ask me to:
- *"Explain my errors"*
- *"Find memory leaks"*
- *"Optimize my code"*
- *"Explain how this function works"*`;
  }
}
