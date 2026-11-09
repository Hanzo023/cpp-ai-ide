import {
  ExecutionResult,
  CompilerDiagnostic,
  MemorySnapshot,
  ExecutionStepSnapshot,
  VariableValue,
  StackFrame,
  VariableChange,
  PseudocodeDialectId,
} from '../../src/types';

interface PseudoVar {
  name: string;
  originalName: string;
  type: string;
  value: any;
  address: string;
}

export interface PseudocodeOptions {
  dialect?: PseudocodeDialectId;
  autoOutputOnInput?: boolean;
  caseInsensitive?: boolean;
}

interface InteractiveSession {
  interpreter: PseudocodeRunner;
  startTime: number;
  lastActive: number;
}

const activeSessions = new Map<string, InteractiveSession>();

// Cleanup stale sessions every 60s
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of activeSessions.entries()) {
    if (now - s.lastActive > 300000) {
      activeSessions.delete(id);
    }
  }
}, 60000);

export class PseudocodeRunner {
  private source: string;
  private lines: string[] = [];
  private options: Required<PseudocodeOptions>;
  private variables: Map<string, PseudoVar> = new Map(); // normalized key -> variable
  private stdout: string = '';
  private stdinQueue: string[] = [];
  private currentLine: number = 0;
  private executionSteps: ExecutionStepSnapshot[] = [];
  private stepIndex: number = 0;
  private pendingInputVar: string | null = null;
  private pendingInputPrompt: string | null = null;
  private sessionId?: string;
  private memoryAddressCounter: number = 0x2000;
  private hadExplicitOutput: boolean = false;
  private receivedInputs: Array<{ name: string; value: any }> = [];

  constructor(source: string, options: PseudocodeOptions = {}) {
    this.source = source;
    this.options = {
      dialect: options.dialect || 'universal',
      autoOutputOnInput: options.autoOutputOnInput ?? true,
      caseInsensitive: options.caseInsensitive ?? true,
    };
    this.lines = source.split('\n');
  }

  public static getSession(id: string): InteractiveSession | undefined {
    return activeSessions.get(id);
  }

  public static removeSession(id: string): void {
    activeSessions.delete(id);
  }

  /**
   * Fast static syntax & block balance validator for Omni-Dialect Pseudocode.
   * Tolerates all casing, assignments (<- / := / =), zero-space quotes, {var} interpolation,
   * and NEVER requires semicolons (;).
   */
  public static validate(code: string): CompilerDiagnostic[] {
    const diagnostics: CompilerDiagnostic[] = [];
    const lines = (code || '').split('\n');

    interface BlockEntry {
      type: string;
      line: number;
    }
    const blockStack: BlockEntry[] = [];

    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const rawLine = lines[i];

      // Strip comments
      let line = rawLine;
      const commentIdx = line.search(/(\/\/|#|\/\*)/);
      if (commentIdx !== -1) {
        line = line.substring(0, commentIdx);
      }
      const trimmed = line.trim();
      if (!trimmed) continue;

      // 0. Accidental C++ artifacts in Pseudocode
      if (/^\s*#include\b/.test(trimmed)) {
        diagnostics.push({
          line: lineNum,
          column: 1,
          message: "C++ header '#include' is invalid in Pseudocode",
          severity: 'error',
          ruleId: 'pseudocode/invalid-cpp-header',
          suggestedFix: `// ${trimmed}`,
        });
      } else if (/\bcout\s*<</.test(trimmed)) {
        diagnostics.push({
          line: lineNum,
          column: 1,
          message: "C++ 'cout <<' is invalid in Pseudocode. Use DISPLAY or OUTPUT",
          severity: 'error',
          ruleId: 'pseudocode/invalid-cpp-stream',
          suggestedFix: rawLine.replace(/cout\s*<<\s*/g, 'OUTPUT ').replace(/<<\s*(std::)?endl;?/gi, '').replace(/;\s*$/, ''),
        });
      }

      // 1. Check for unclosed string literals
      let inDouble = false;
      let inSingle = false;
      let escaped = false;
      for (let c = 0; c < trimmed.length; c++) {
        const char = trimmed[c];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (char === '\\') {
          escaped = true;
          continue;
        }
        if (char === '"' && !inSingle) {
          inDouble = !inDouble;
        } else if (char === "'" && !inDouble) {
          inSingle = !inSingle;
        }
      }
      if (inDouble || inSingle) {
        diagnostics.push({
          line: lineNum,
          column: trimmed.length,
          message: inDouble ? 'Unclosed string literal (missing ")' : "Unclosed string literal (missing ')",
          severity: 'error',
          ruleId: 'pseudocode/unclosed-string',
          suggestedFix: rawLine + (inDouble ? '"' : "'"),
        });
      }

      // 2. Track structured blocks (IF, WHILE, FOR, REPEAT)
      if (/^(BEGIN|START|DEBUT)\b/i.test(trimmed)) {
        blockStack.push({ type: 'BEGIN', line: lineNum });
      } else if (/^IF\b/i.test(trimmed) && !/\b(ENDIF|END\s+IF|FIN\s+SI)\b/i.test(trimmed)) {
        blockStack.push({ type: 'IF', line: lineNum });
      } else if (/^WHILE\b/i.test(trimmed) && !/\b(ENDWHILE|END\s+WHILE|FIN\s+TANT\s+QUE)\b/i.test(trimmed)) {
        blockStack.push({ type: 'WHILE', line: lineNum });
      } else if (/^FOR\b/i.test(trimmed) && !/\b(NEXT|ENDFOR|END\s+FOR|FIN\s+POUR)\b/i.test(trimmed)) {
        blockStack.push({ type: 'FOR', line: lineNum });
      } else if (/^REPEAT\b/i.test(trimmed)) {
        blockStack.push({ type: 'REPEAT', line: lineNum });
      }

      // Closing block keywords
      if (/^(END|STOP|FIN)\b/i.test(trimmed)) {
        const top = blockStack.length > 0 ? blockStack[blockStack.length - 1] : null;
        if (top && top.type === 'BEGIN') {
          blockStack.pop();
        }
      } else if (/^(ENDIF|END\s+IF|FIN\s+SI)\b/i.test(trimmed)) {
        const idx = blockStack.map((b) => b.type).lastIndexOf('IF');
        if (idx !== -1) {
          blockStack.splice(idx, 1);
        } else {
          diagnostics.push({
            line: lineNum,
            column: 1,
            message: "Mismatched 'ENDIF' without corresponding 'IF'",
            severity: 'error',
            ruleId: 'pseudocode/mismatched-block',
          });
        }
      } else if (/^(ENDWHILE|END\s+WHILE|FIN\s+TANT\s+QUE)\b/i.test(trimmed)) {
        const idx = blockStack.map((b) => b.type).lastIndexOf('WHILE');
        if (idx !== -1) {
          blockStack.splice(idx, 1);
        } else {
          diagnostics.push({
            line: lineNum,
            column: 1,
            message: "Mismatched 'ENDWHILE' without corresponding 'WHILE'",
            severity: 'error',
            ruleId: 'pseudocode/mismatched-block',
          });
        }
      } else if (/^(NEXT|ENDFOR|END\s+FOR|FIN\s+POUR)\b/i.test(trimmed)) {
        const idx = blockStack.map((b) => b.type).lastIndexOf('FOR');
        if (idx !== -1) {
          blockStack.splice(idx, 1);
        } else {
          diagnostics.push({
            line: lineNum,
            column: 1,
            message: "Mismatched 'NEXT' or 'ENDFOR' without corresponding 'FOR'",
            severity: 'error',
            ruleId: 'pseudocode/mismatched-block',
          });
        }
      } else if (/^UNTIL\b/i.test(trimmed)) {
        const idx = blockStack.map((b) => b.type).lastIndexOf('REPEAT');
        if (idx !== -1) {
          blockStack.splice(idx, 1);
        } else {
          diagnostics.push({
            line: lineNum,
            column: 1,
            message: "Mismatched 'UNTIL' without corresponding 'REPEAT'",
            severity: 'error',
            ruleId: 'pseudocode/mismatched-block',
          });
        }
      }
    }

    // Check unclosed blocks at EOF (skip BEGIN if user simply wrote top-level statements)
    for (const b of blockStack) {
      if (b.type !== 'BEGIN') {
        const closeKw = b.type === 'FOR' ? 'NEXT' : b.type === 'REPEAT' ? 'UNTIL condition' : `END${b.type}`;
        const lastLineContent = lines[lines.length - 1] || '';
        diagnostics.push({
          line: b.line,
          column: 1,
          message: `Unclosed '${b.type}' block (missing ${closeKw})`,
          severity: 'error',
          ruleId: 'pseudocode/unclosed-block',
          suggestedFix: `${lastLineContent}\n${closeKw}`,
        });
      }
    }

    return diagnostics;
  }

  public async execute(stdinInput: string = ''): Promise<ExecutionResult> {
    const startTime = Date.now();
    this.variables.clear();
    this.stdout = '';
    this.executionSteps = [];
    this.stepIndex = 0;
    this.currentLine = 0;
    this.hadExplicitOutput = false;
    this.receivedInputs = [];

    if (stdinInput && stdinInput.trim()) {
      this.stdinQueue = stdinInput.trim().split(/\r?\n|\s+/).filter(Boolean);
    }

    try {
      const status = await this.runInterpreterLoop();

      if (status === 'waiting_for_input') {
        const sid = this.sessionId || (this.sessionId = `pseudo_${Date.now()}_${Math.random().toString(36).substring(7)}`);
        activeSessions.set(sid, {
          interpreter: this,
          startTime,
          lastActive: Date.now(),
        });

        const memorySnapshot = this.buildMemorySnapshot('waiting_for_input');
        return {
          stdout: this.stdout,
          stderr: '',
          exitCode: 0,
          executionTimeMs: Date.now() - startTime,
          diagnostics: [],
          memorySnapshot,
          engineUsed: 'pseudocode',
          sessionId: sid,
          status: 'waiting_for_input',
          executionSteps: this.executionSteps,
          peakMemoryKb: 2048,
        };
      }

      // Check auto-output on input rule:
      // If Auto-Output is ON or if program had input but NO explicit output statement
      if (this.receivedInputs.length > 0 && (this.options.autoOutputOnInput || !this.hadExplicitOutput)) {
        if (!this.hadExplicitOutput) {
          const autoLine = this.receivedInputs
            .map((item) => `[Auto-Display] ${item.name} = ${item.value}`)
            .join('\n');
          if (this.stdout && !this.stdout.endsWith('\n')) this.stdout += '\n';
          this.stdout += autoLine + '\n';
        }
      }

      const memorySnapshot = this.buildMemorySnapshot('terminated');
      return {
        stdout: this.stdout,
        stderr: '',
        exitCode: 0,
        executionTimeMs: Date.now() - startTime,
        diagnostics: [],
        memorySnapshot,
        engineUsed: 'pseudocode',
        status: 'terminated',
        executionSteps: this.executionSteps,
        peakMemoryKb: 2048,
      };
    } catch (err: any) {
      const memorySnapshot = this.buildMemorySnapshot('error', err.message);
      return {
        stdout: this.stdout,
        stderr: `Pseudocode Runtime Error (Line ${this.currentLine + 1}): ${err.message}`,
        exitCode: 1,
        executionTimeMs: Date.now() - startTime,
        diagnostics: [
          {
            severity: 'error',
            message: err.message,
            line: this.currentLine + 1,
            column: 1,
            ruleId: 'pseudocode/runtime',
          },
        ],
        memorySnapshot,
        engineUsed: 'pseudocode',
        status: 'error',
        executionSteps: this.executionSteps,
        peakMemoryKb: 2048,
      };
    }
  }

  public async resumeWithInput(input: string): Promise<ExecutionResult> {
    const startTime = Date.now();
    if (input) {
      const tokens = input.trim().split(/\r?\n|\s+/).filter(Boolean);
      this.stdinQueue.push(...tokens);
    }

    if (this.pendingInputVar) {
      const varName = this.pendingInputVar;
      this.pendingInputVar = null;
      this.pendingInputPrompt = null;

      const val = this.stdinQueue.shift() || input.trim();
      const parsedVal = this.parseLiteralValue(val);
      this.setVariable(varName, parsedVal);
      this.receivedInputs.push({ name: varName, value: parsedVal });

      // Record variable change snapshot
      this.recordStep(this.currentLine, `Received input for ${varName} = ${parsedVal}`, [
        { name: varName, oldValue: undefined, newValue: parsedVal },
      ]);
    }

    return this.executeRemaining();
  }

  private async executeRemaining(): Promise<ExecutionResult> {
    const startTime = Date.now();
    this.currentLine++; // advance past input line
    const status = await this.runInterpreterLoop();

    if (status === 'waiting_for_input') {
      const sid = this.sessionId || (this.sessionId = `pseudo_${Date.now()}_${Math.random().toString(36).substring(7)}`);
      const memorySnapshot = this.buildMemorySnapshot('waiting_for_input');
      return {
        stdout: this.stdout,
        stderr: '',
        exitCode: 0,
        executionTimeMs: Date.now() - startTime,
        diagnostics: [],
        memorySnapshot,
        engineUsed: 'pseudocode',
        sessionId: sid,
        status: 'waiting_for_input',
        executionSteps: this.executionSteps,
        peakMemoryKb: 2048,
      };
    }

    if (this.sessionId) {
      activeSessions.delete(this.sessionId);
    }

    if (this.receivedInputs.length > 0 && (this.options.autoOutputOnInput || !this.hadExplicitOutput)) {
      if (!this.hadExplicitOutput) {
        const autoLine = this.receivedInputs
          .map((item) => `[Auto-Display] ${item.name} = ${item.value}`)
          .join('\n');
        if (this.stdout && !this.stdout.endsWith('\n')) this.stdout += '\n';
        this.stdout += autoLine + '\n';
      }
    }

    const memorySnapshot = this.buildMemorySnapshot('terminated');
    return {
      stdout: this.stdout,
      stderr: '',
      exitCode: 0,
      executionTimeMs: Date.now() - startTime,
      diagnostics: [],
      memorySnapshot,
      engineUsed: 'pseudocode',
      status: 'terminated',
      executionSteps: this.executionSteps,
      peakMemoryKb: 2048,
    };
  }

  private async runInterpreterLoop(): Promise<'terminated' | 'waiting_for_input'> {
    const maxSteps = 10000;
    let loopGuard = 0;

    while (this.currentLine < this.lines.length) {
      if (++loopGuard > maxSteps) {
        throw new Error('Potential infinite loop detected (exceeded 10,000 steps)');
      }

      const rawLine = this.lines[this.currentLine];
      const trimmed = this.stripComments(rawLine).trim();

      if (!trimmed) {
        this.currentLine++;
        continue;
      }

      // Check program block boundaries
      if (this.isProgramBoundary(trimmed)) {
        this.currentLine++;
        continue;
      }

      // 1. INPUT Keywords: ACCEPT, INPUT, READ, GET, LIRE, SAISIR
      if (this.isInputStatement(trimmed)) {
        const waiting = this.handleInputStatement(trimmed, this.currentLine);
        if (waiting) {
          return 'waiting_for_input';
        }
        this.currentLine++;
        continue;
      }

      // 2. OUTPUT Keywords: DISPLAY, OUTPUT, PRINT, WRITE, SHOW, AFFICHER, ECRIRE, PUT
      if (this.isOutputStatement(trimmed)) {
        this.handleOutputStatement(trimmed, this.currentLine);
        this.currentLine++;
        continue;
      }

      // 3. VARIABLE DECLARATION: DECLARE x : INTEGER, Variables x : Reel, INT x
      if (this.isDeclarationStatement(trimmed)) {
        this.handleDeclaration(trimmed, this.currentLine);
        this.currentLine++;
        continue;
      }

      // 4. CONDITIONALS: IF ... THEN ... ELSE ... ENDIF
      if (this.isIfStatement(trimmed)) {
        this.handleIfStatement(trimmed);
        continue;
      }

      // 5. LOOPS: WHILE ... DO ... ENDWHILE, FOR ... NEXT, REPEAT ... UNTIL
      if (this.isWhileStatement(trimmed)) {
        this.handleWhileStatement(trimmed);
        continue;
      }

      if (this.isForStatement(trimmed)) {
        this.handleForStatement(trimmed);
        continue;
      }

      if (this.isRepeatStatement(trimmed)) {
        this.handleRepeatStatement(trimmed);
        continue;
      }

      // 6. ASSIGNMENTS: p = 4, p <- 4, p ← 4, p := 4, SET p TO 4, COMPUTE p = a + b
      if (this.isAssignmentStatement(trimmed)) {
        this.handleAssignment(trimmed, this.currentLine);
        this.currentLine++;
        continue;
      }

      // Fallback: Skip unknown statement gracefully without crashing
      this.currentLine++;
    }

    return 'terminated';
  }

  // --- Helpers for Statement Recognition ---

  private stripComments(line: string): string {
    // Strips //, #, and /* */
    let res = line.replace(/\/\/.*$/, '');
    res = res.replace(/#.*$/, '');
    return res;
  }

  private isProgramBoundary(line: string): boolean {
    const upper = line.toUpperCase();
    return (
      upper === 'BEGIN' ||
      upper === 'END' ||
      upper === 'START' ||
      upper === 'STOP' ||
      upper.startsWith('ALGORITHME') ||
      upper === 'DEBUT' ||
      upper === 'FIN' ||
      upper === 'VARIABLES' ||
      upper === 'VAR'
    );
  }

  private isInputStatement(line: string): boolean {
    return /^(ACCEPT|INPUT|READ|GET|OBTAIN|LIRE|SAISIR)\b/i.test(line);
  }

  private handleInputStatement(line: string, lineIndex: number): boolean {
    // Examples:
    // ACCEPT a
    // INPUT "Enter a: ", a
    // LIRE(x)
    // Accept 'n num1'
    let text = line.replace(/^(ACCEPT|INPUT|READ|GET|OBTAIN|LIRE|SAISIR)\s*/i, '').trim();
    if (text.startsWith('(') && text.endsWith(')')) {
      text = text.slice(1, -1).trim();
    }

    let prompt = '';
    // Check if there is a prompt string first: INPUT "Enter num: ", num
    const promptMatch = text.match(/^["']([^"']*)["']\s*[,:]?\s*(.*)$/);
    if (promptMatch) {
      prompt = promptMatch[1];
      text = promptMatch[2].trim();
      if (prompt) {
        this.stdout += prompt;
      }
    }

    // Now text has variable names: e.g. "a, b" or "num"
    const varNames = text.split(/[,;\s]+/).filter(Boolean);
    if (varNames.length === 0) return false;

    // We process the first var; if stdin has tokens, consume them
    for (let i = 0; i < varNames.length; i++) {
      const vName = varNames[i].replace(/[{}]/g, '').trim();
      if (!vName) continue;

      if (this.stdinQueue.length > 0) {
        const rawVal = this.stdinQueue.shift()!;
        const val = this.parseLiteralValue(rawVal);
        this.setVariable(vName, val);
        this.receivedInputs.push({ name: vName, value: val });
        // Echo to stdout
        this.stdout += String(val) + '\n';
        this.recordStep(lineIndex, `Read input: ${vName} = ${val}`, [
          { name: vName, oldValue: undefined, newValue: val },
        ]);
      } else {
        // Need live input from user!
        this.pendingInputVar = vName;
        this.pendingInputPrompt = prompt || `Enter ${vName}: `;
        this.recordStep(lineIndex, `Waiting for input for ${vName}...`);
        return true;
      }
    }

    return false;
  }

  private isOutputStatement(line: string): boolean {
    return /^(DISPLAY|OUTPUT|PRINT|WRITE|SHOW|PUT|AFFICHER|ECRIRE)\b/i.test(line);
  }

  private handleOutputStatement(line: string, lineIndex: number): void {
    this.hadExplicitOutput = true;
    let content = line.replace(/^(DISPLAY|OUTPUT|PRINT|WRITE|SHOW|PUT|AFFICHER|ECRIRE)\s*/i, '').trim();
    if (content.startsWith('(') && content.endsWith(')')) {
      content = content.slice(1, -1).trim();
    }

    const outputText = this.evaluateOutputExpression(content);
    this.stdout += outputText + '\n';

    this.recordStep(lineIndex, `Output: ${outputText}`);
  }

  /**
   * Resolves output statements with interpolation of {Variable} anywhere:
   * DISPLAY {P}
   * DISPLAY "{P}"
   * DISPLAY "Value is {P}"
   * DISPLAY "Sum =", a + b
   */
  public evaluateOutputExpression(exprStr: string): string {
    if (!exprStr.trim()) return '';

    // Split by comma or concatenation operator & or + (when outside quotes)
    const parts = this.splitOutputParts(exprStr);
    const results: string[] = [];

    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;

      // 1. Quoted string literal with possible {var} inside: "Result is {P}"
      if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        const unquoted = trimmed.slice(1, -1);
        results.push(this.interpolateBraces(unquoted));
      }
      // 2. Standalone braced variable: {P} or {p}
      else if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        const inner = trimmed.slice(1, -1).trim();
        const val = this.evaluateArithmeticOrValue(inner);
        results.push(val !== undefined ? String(val) : '');
      }
      // 3. Normal variable or expression: a + b, num, etc.
      else {
        // Also check if contains {var} inside unquoted string
        if (trimmed.includes('{') && trimmed.includes('}')) {
          results.push(this.interpolateBraces(trimmed));
        } else {
          const val = this.evaluateArithmeticOrValue(trimmed);
          results.push(val !== undefined ? String(val) : '');
        }
      }
    }

    return results.join('');
  }

  private splitOutputParts(str: string): string[] {
    const parts: string[] = [];
    let current = '';
    let inQuotes = false;
    let quoteChar = '';

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if ((ch === '"' || ch === "'") && (i === 0 || str[i - 1] !== '\\')) {
        if (!inQuotes) {
          inQuotes = true;
          quoteChar = ch;
        } else if (quoteChar === ch) {
          inQuotes = false;
        }
        current += ch;
      } else if (!inQuotes && (ch === ',' || ch === '&')) {
        parts.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    if (current) parts.push(current);
    return parts;
  }

  private interpolateBraces(text: string): string {
    return text.replace(/\{([^{}]+)\}/g, (_match, varName) => {
      const val = this.evaluateArithmeticOrValue(varName.trim());
      return val !== undefined ? String(val) : '';
    });
  }

  private isDeclarationStatement(line: string): boolean {
    return /^(DECLARE|VARIABLES?|INT|FLOAT|DOUBLE|STRING|BOOLEAN)\b/i.test(line);
  }

  private handleDeclaration(line: string, lineIndex: number): void {
    // DECLARE Count : INTEGER
    // DECLARE x AS INTEGER
    // Variables x : Entier
    const m = line.match(/^(?:DECLARE|VARIABLES?)\s+([a-zA-Z0-9_,\s]+)(?:\s*(?::|AS)\s*([a-zA-Z0-9_]+))?/i);
    if (m) {
      const names = m[1].split(',').map((s) => s.trim()).filter(Boolean);
      const type = (m[2] || 'ANY').toUpperCase();
      for (const name of names) {
        if (!this.hasVariable(name)) {
          this.setVariable(name, 0, type);
        }
      }
      this.recordStep(lineIndex, `Declared: ${names.join(', ')} of type ${type}`);
    }
  }

  private isAssignmentStatement(line: string): boolean {
    return (
      /^(?:SET\s+|COMPUTE\s+|CALCULATE\s+|INITIALIZE\s+)?([a-zA-Z0-9_]+)\s*(?:=|<-|←|:=|TO)\s*(.+)$/i.test(line)
    );
  }

  private handleAssignment(line: string, lineIndex: number): void {
    const match = line.match(
      /^(?:SET\s+|COMPUTE\s+|CALCULATE\s+|INITIALIZE\s+)?([a-zA-Z0-9_]+)\s*(?:=|<-|←|:=|TO)\s*(.+)$/i
    );
    if (!match) return;

    const varName = match[1].trim();
    const expr = match[2].trim();
    const oldVal = this.getVariable(varName);
    const newVal = this.evaluateArithmeticOrValue(expr);

    this.setVariable(varName, newVal);
    this.recordStep(lineIndex, `Assigned ${varName} = ${newVal}`, [
      { name: varName, oldValue: oldVal, newValue: newVal },
    ]);
  }

  // --- Control Flow: IF, WHILE, FOR, REPEAT ---

  private isIfStatement(line: string): boolean {
    return /^IF\b/i.test(line);
  }

  private handleIfStatement(line: string): void {
    const startLine = this.currentLine;
    let condStr = line.replace(/^IF\s+/i, '').replace(/\s+THEN$/i, '').trim();
    if (condStr.startsWith('(') && condStr.endsWith(')')) {
      condStr = condStr.slice(1, -1).trim();
    }

    const cond = Boolean(this.evaluateCondition(condStr));
    this.recordStep(startLine, `Evaluated IF (${condStr}) -> ${cond}`);

    // Find ELSE and ENDIF
    let elseLine = -1;
    let endIfLine = -1;
    let depth = 0;

    for (let i = startLine + 1; i < this.lines.length; i++) {
      const l = this.stripComments(this.lines[i]).trim();
      if (/^IF\b/i.test(l)) {
        depth++;
      } else if (/^(ENDIF|END\s+IF|FIN\s+SI)\b/i.test(l)) {
        if (depth === 0) {
          endIfLine = i;
          break;
        }
        depth--;
      } else if (/^(ELSE|SINON)\b/i.test(l) && depth === 0) {
        elseLine = i;
      }
    }

    if (endIfLine === -1) {
      endIfLine = this.lines.length; // fallback
    }

    if (cond) {
      // Execute from startLine + 1 to (elseLine > -1 ? elseLine : endIfLine)
      this.currentLine = startLine + 1;
    } else {
      // Jump to else or past endif
      this.currentLine = elseLine > -1 ? elseLine + 1 : endIfLine + 1;
    }
  }

  private isWhileStatement(line: string): boolean {
    return /^WHILE\b/i.test(line);
  }

  private handleWhileStatement(line: string): void {
    const startLine = this.currentLine;
    let condStr = line.replace(/^WHILE\s+/i, '').replace(/\s+DO$/i, '').trim();
    if (condStr.startsWith('(') && condStr.endsWith(')')) {
      condStr = condStr.slice(1, -1).trim();
    }

    const cond = Boolean(this.evaluateCondition(condStr));
    this.recordStep(startLine, `Evaluated WHILE (${condStr}) -> ${cond}`);

    // Find ENDWHILE
    let endWhileLine = -1;
    let depth = 0;
    for (let i = startLine + 1; i < this.lines.length; i++) {
      const l = this.stripComments(this.lines[i]).trim();
      if (/^WHILE\b/i.test(l)) depth++;
      else if (/^(ENDWHILE|END\s+WHILE|FIN\s+TANTQUE)\b/i.test(l)) {
        if (depth === 0) {
          endWhileLine = i;
          break;
        }
        depth--;
      }
    }

    if (endWhileLine === -1) endWhileLine = this.lines.length;

    if (cond) {
      this.currentLine = startLine + 1;
    } else {
      this.currentLine = endWhileLine + 1;
    }
  }

  private isForStatement(line: string): boolean {
    return /^FOR\b/i.test(line);
  }

  private handleForStatement(line: string): void {
    // FOR Count = 1 TO 5 [STEP 1]
    // FOR Count <- 1 TO 5
    const startLine = this.currentLine;
    const m = line.match(/^FOR\s+([a-zA-Z0-9_]+)\s*(?:=|<-|←|:=|TO)\s*(.+?)\s+TO\s+(.+?)(?:\s+STEP\s+(.+?))?$/i);
    if (!m) {
      this.currentLine++;
      return;
    }

    const varName = m[1].trim();
    const startVal = Number(this.evaluateArithmeticOrValue(m[2].trim())) || 1;
    const endVal = Number(this.evaluateArithmeticOrValue(m[3].trim())) || 10;
    const stepVal = m[4] ? Number(this.evaluateArithmeticOrValue(m[4].trim())) || 1 : 1;

    // Check if loop just starting
    if (!this.hasVariable(varName)) {
      this.setVariable(varName, startVal);
    } else {
      const currentVal = Number(this.getVariable(varName));
      if (currentVal >= endVal) {
        // Find NEXT / ENDFOR
        let endForLine = -1;
        for (let i = startLine + 1; i < this.lines.length; i++) {
          const l = this.stripComments(this.lines[i]).trim();
          if (/^(NEXT|ENDFOR|END\s+FOR)\b/i.test(l)) {
            endForLine = i;
            break;
          }
        }
        this.currentLine = endForLine > -1 ? endForLine + 1 : this.lines.length;
        return;
      }
    }

    this.recordStep(startLine, `FOR ${varName} = ${this.getVariable(varName)} TO ${endVal}`);
    this.currentLine = startLine + 1;
  }

  private isRepeatStatement(line: string): boolean {
    return /^REPEAT\b/i.test(line);
  }

  private handleRepeatStatement(_line: string): void {
    this.currentLine++;
  }

  // --- Expression Evaluator ---

  public evaluateArithmeticOrValue(expr: string): any {
    if (!expr) return 0;
    let s = expr.trim();

    // Check literal string
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return this.interpolateBraces(s.slice(1, -1));
    }

    // Check standalone brace {var}
    if (s.startsWith('{') && s.endsWith('}')) {
      s = s.slice(1, -1).trim();
    }

    // Number literal
    if (/^-?\d+(?:\.\d+)?$/.test(s)) {
      return Number(s);
    }

    // Boolean literal
    if (/^(TRUE|VRAI)$/i.test(s)) return true;
    if (/^(FALSE|FAUX)$/i.test(s)) return false;

    // Direct variable name lookup
    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s)) {
      const val = this.getVariable(s);
      return val !== undefined ? val : 0;
    }

    // Safe mathematical / variable substitution evaluation
    try {
      const sanitized = this.substituteVariablesInExpr(s);
      // Run math evaluator
      const fn = new Function(`"use strict"; return (${sanitized});`);
      return fn();
    } catch {
      return s;
    }
  }

  public evaluateCondition(condStr: string): boolean {
    let s = condStr.trim();
    // Replace pseudocode logical operators
    s = s.replace(/\bAND\b/gi, '&&');
    s = s.replace(/\bOR\b/gi, '||');
    s = s.replace(/\bNOT\b/gi, '!');
    s = s.replace(/<>/g, '!=');
    s = s.replace(/(?<![=<>!])=(?!=)/g, '===');

    try {
      const sanitized = this.substituteVariablesInExpr(s);
      const fn = new Function(`"use strict"; return Boolean(${sanitized});`);
      return Boolean(fn());
    } catch {
      return false;
    }
  }

  private substituteVariablesInExpr(expr: string): string {
    // Replace operators like MOD, DIV
    let res = expr.replace(/\bMOD\b/gi, '%').replace(/\bDIV\b/gi, '/');

    // Replace variable names with their values
    return res.replace(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g, (token) => {
      const upper = token.toUpperCase();
      if (
        upper === 'TRUE' ||
        upper === 'FALSE' ||
        upper === 'MATH' ||
        upper === 'NAN' ||
        upper === 'UNDEFINED'
      ) {
        return token;
      }
      if (this.hasVariable(token)) {
        const val = this.getVariable(token);
        if (typeof val === 'string') return JSON.stringify(val);
        if (val === undefined || val === null) return '0';
        return String(val);
      }
      return token;
    });
  }

  private parseLiteralValue(str: string): any {
    const s = str.trim();
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
    if (/^(true|vrai)$/i.test(s)) return true;
    if (/^(false|faux)$/i.test(s)) return false;
    return s;
  }

  // --- Variable Store (Case-Insensitive by Default) ---

  private normalizeKey(name: string): string {
    return this.options.caseInsensitive ? name.trim().toLowerCase() : name.trim();
  }

  public hasVariable(name: string): boolean {
    return this.variables.has(this.normalizeKey(name));
  }

  public getVariable(name: string): any {
    const v = this.variables.get(this.normalizeKey(name));
    return v ? v.value : undefined;
  }

  public setVariable(name: string, value: any, type?: string): void {
    const key = this.normalizeKey(name);
    const existing = this.variables.get(key);
    const inferredType = type || (typeof value === 'number' ? (Number.isInteger(value) ? 'INTEGER' : 'REAL') : typeof value === 'boolean' ? 'BOOLEAN' : 'STRING');

    if (existing) {
      existing.value = value;
      existing.type = type || existing.type;
    } else {
      const address = '0x' + (this.memoryAddressCounter += 4).toString(16);
      this.variables.set(key, {
        name,
        originalName: name,
        type: inferredType,
        value,
        address,
      });
    }
  }

  // --- Snapshot Builder for Step Visualizer ---

  private recordStep(lineIndex: number, explanation: string, changes?: VariableChange[]): void {
    if (this.executionSteps.length >= 500) return;

    const activeScopeVariables: VariableValue[] = Array.from(this.variables.values()).map((v) => ({
      name: v.originalName || v.name,
      type: v.type,
      value: v.value,
      address: v.address,
    }));

    const frame: StackFrame = {
      functionName: 'main_pseudocode',
      line: lineIndex + 1,
      variables: activeScopeVariables,
    };

    const snapshot: ExecutionStepSnapshot = {
      stepIndex: this.stepIndex++,
      line: lineIndex + 1,
      activeScopeVariables,
      callStackFrames: [frame],
      heapAllocations: [],
      stdoutSoFar: this.stdout,
      explanation,
      variableChanges: changes,
    };

    this.executionSteps.push(snapshot);
  }

  private buildMemorySnapshot(
    status: 'running' | 'waiting_for_input' | 'paused' | 'terminated' | 'error',
    errorMessage?: string
  ): MemorySnapshot {
    const activeScopeVariables: VariableValue[] = Array.from(this.variables.values()).map((v) => ({
      name: v.originalName || v.name,
      type: v.type,
      value: v.value,
      address: v.address,
    }));

    return {
      currentLine: this.currentLine + 1,
      callStack: [
        {
          functionName: 'main_pseudocode',
          line: this.currentLine + 1,
          variables: activeScopeVariables,
        },
      ],
      heap: [],
      stdout: this.stdout,
      status,
      errorMessage,
      executionSteps: this.executionSteps,
      pendingInputPrompt: this.pendingInputPrompt || undefined,
    };
  }
}
