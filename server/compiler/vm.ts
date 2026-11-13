import {
  ProgramNode,
  ASTNode,
  FunctionDeclNode,
  VarDeclNode,
  BlockStatementNode,
  IfStatementNode,
  WhileStatementNode,
  ForStatementNode,
  ReturnStatementNode,
  ExpressionStatementNode,
  BinaryExprNode,
  UnaryExprNode,
  AssignmentExprNode,
  LiteralExprNode,
  IdentifierExprNode,
  CallExprNode,
  IndexAccessExprNode,
  MemberAccessExprNode,
  NewExprNode,
  DeleteExprNode,
  IOStreamExprNode,
  CastExprNode,
  DoWhileStatementNode,
  SwitchStatementNode,
  SwitchCaseNode,
  BreakStatementNode,
} from './ast';
import {
  MemorySnapshot,
  StackFrame,
  HeapBlock,
  VariableValue,
  ExecutionStepSnapshot,
  VariableChange,
} from '../../src/types';

export function isIntegerType(typeStr: string): boolean {
  if (!typeStr) return false;
  if (typeStr.includes('*')) return false;
  const clean = typeStr.trim().toLowerCase();
  return (
    clean === 'int' ||
    clean === 'short' ||
    clean === 'long' ||
    clean === 'long long' ||
    clean === 'unsigned' ||
    clean === 'signed' ||
    clean === 'unsigned int' ||
    clean === 'unsigned short' ||
    clean === 'unsigned long' ||
    clean === 'size_t' ||
    clean.startsWith('int') ||
    clean.startsWith('uint') ||
    clean.startsWith('short') ||
    clean.startsWith('long')
  );
}

export function isCharType(typeStr: string): boolean {
  if (!typeStr) return false;
  if (typeStr.includes('*')) return false;
  const clean = typeStr.trim().toLowerCase();
  return clean === 'char' || clean === 'unsigned char' || clean === 'signed char';
}

interface VMStackFrame {
  functionName: string;
  line: number;
  environment: Map<string, VariableValue>;
}

export class VirtualMachine {
  private ast: ProgramNode;
  private functions: Map<string, FunctionDeclNode> = new Map();
  private globalVars: Map<string, VariableValue> = new Map();
  private callStack: VMStackFrame[] = [];
  private heap: Map<string, HeapBlock> = new Map();
  private stdout: string = '';
  private stdinQueue: string[] = [];
  private heapAddressCounter: number = 0x1000;
  private stackAddressCounter: number = 0x7ffe000;
  private currentLine: number = 1;
  private maxExecutionSteps: number = 15000;
  private stepCount: number = 0;
  private errorMessage?: string;
  private status: 'running' | 'waiting_for_input' | 'paused' | 'terminated' | 'error' = 'running';

  // Time-travel step recording
  private executionSteps: ExecutionStepSnapshot[] = [];
  private readonly maxRecordedSteps = 500;

  // Interactive generator
  private executionGenerator: Generator<any, void, any> | null = null;

  // Stream formatting manipulators (fixed, setprecision, setw)
  private isFixedMode: boolean = false;
  private streamPrecision: number = -1;
  private streamWidth: number = 0;

  constructor(ast: ProgramNode, stdinInput: string = '') {
    this.ast = ast;
    if (stdinInput && stdinInput.trim()) {
      this.stdinQueue = stdinInput.trim().split(/\s+/).filter(Boolean);
    }
    this.init();
  }

  public coerceType(val: any, targetType: string): any {
    if (!targetType) return val;
    const cleanType = targetType.trim();

    // 1. Char-to-Int promotion or general conversion to integer types
    if (isIntegerType(cleanType)) {
      if (typeof val === 'string') {
        return val.length > 0 ? val.charCodeAt(0) : 0;
      }
      if (typeof val === 'boolean') {
        return val ? 1 : 0;
      }
      const n = Number(val);
      return isNaN(n) ? 0 : Math.trunc(n);
    }

    // 2. Int-to-Char conversion or general conversion to char type
    if (isCharType(cleanType)) {
      if (typeof val === 'number') {
        return String.fromCharCode(Math.trunc(val));
      }
      if (typeof val === 'boolean') {
        return String.fromCharCode(val ? 1 : 0);
      }
      if (typeof val === 'string') {
        return val.length > 0 ? val[0] : '\0';
      }
      return '\0';
    }

    if (cleanType === 'float' || cleanType === 'double') {
      if (typeof val === 'string') {
        return val.length === 1 ? val.charCodeAt(0) : (parseFloat(val) || 0);
      }
      const n = Number(val);
      return isNaN(n) ? 0.0 : n;
    }

    if (cleanType === 'bool') {
      if (typeof val === 'string') {
        return val.length > 0 && val.charCodeAt(0) !== 0 ? 1 : 0;
      }
      return val ? 1 : 0;
    }

    return val;
  }

  public formatOutputValue(val: any): string {
    if (val === null || val === undefined) return '';

    // Handle manipulators
    if (typeof val === 'object' && val.__isManipulator) {
      if (val.type === 'fixed') this.isFixedMode = true;
      if (val.type === 'setprecision') this.streamPrecision = Number(val.value);
      if (val.type === 'setw') this.streamWidth = Number(val.value);
      return '';
    }

    if (val === 'fixed') {
      this.isFixedMode = true;
      return '';
    }

    let outStr = '';
    if (typeof val === 'number') {
      if (this.isFixedMode && this.streamPrecision >= 0) {
        outStr = val.toFixed(this.streamPrecision);
      } else if (this.streamPrecision >= 0 && !Number.isInteger(val)) {
        outStr = val.toFixed(this.streamPrecision);
      } else {
        outStr = String(val);
      }
    } else {
      outStr = String(val);
    }

    if (this.streamWidth > 0) {
      outStr = outStr.padStart(this.streamWidth, ' ');
      this.streamWidth = 0;
    }

    return outStr;
  }

  private init() {
    for (const decl of this.ast.declarations) {
      if (decl.type === 'FunctionDecl') {
        const fn = decl as FunctionDeclNode;
        this.functions.set(fn.name, fn);
      } else if (decl.type === 'VarDecl') {
        const v = decl as VarDeclNode;
        const isPtr = v.dataType.isPointer;
        let val: any = isPtr ? null : (isCharType(v.dataType.baseType) ? '\0' : 0);
        if (v.dataType.isArray) {
          const size = v.dataType.arraySize || 5;
          val = new Array(size).fill(isCharType(v.dataType.baseType) ? '\0' : 0);
        } else if (v.initializer) {
          val = this.evaluateExpression(v.initializer);
          if (!isPtr) {
            val = this.coerceType(val, v.dataType.baseType);
          }
        }
        let deducedType = v.dataType.baseType;
        if (deducedType === 'auto') {
          if (typeof val === 'number') {
            deducedType = Number.isInteger(val) ? 'int' : 'double';
          } else if (typeof val === 'boolean') {
            deducedType = 'bool';
          } else if (typeof val === 'string') {
            deducedType = val.length === 1 ? 'char' : 'std::string';
          } else if (Array.isArray(val)) {
            deducedType = 'std::vector';
          } else {
            deducedType = 'int';
          }
        }
        const addr = this.allocStackAddress();
        this.globalVars.set(v.name, {
          name: v.name,
          type: `${deducedType}${isPtr ? '*' : ''}`,
          value: val,
          address: addr,
          isPointer: isPtr,
          pointsTo: isPtr && typeof val === 'string' ? val : null,
        });
      }
    }
  }

  /**
   * Main entrypoint for execution.
   * If code pauses on cin waiting for input, returns snapshot with status: 'waiting_for_input'.
   */
  public run(): MemorySnapshot {
    this.executionGenerator = this.runGenerator();
    const result = this.executionGenerator.next();

    if (result.value && result.value.status === 'waiting_for_input') {
      this.status = 'waiting_for_input';
      return this.getSnapshot();
    }

    return this.getSnapshot();
  }

  /**
   * Resumes execution after the user types input in the interactive terminal.
   */
  public resumeWithInput(input: string): MemorySnapshot {
    if (!this.executionGenerator || this.status === 'terminated' || this.status === 'error') {
      return this.run();
    }

    const tokens = input.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      this.stdinQueue.push(...tokens);
    } else {
      this.stdinQueue.push('');
    }

    this.status = 'running';
    const result = this.executionGenerator.next();

    if (result.value && result.value.status === 'waiting_for_input') {
      this.status = 'waiting_for_input';
      return this.getSnapshot();
    }

    return this.getSnapshot();
  }

  private *runGenerator(): Generator<any, void, any> {
    const mainFn = this.functions.get('main');
    if (!mainFn || !mainFn.body) {
      this.status = 'error';
      this.errorMessage = "Error: No 'main' function found in program";
      return;
    }

    try {
      yield* this.executeFunctionGen(mainFn, []);
      this.status = 'terminated';
    } catch (err: any) {
      this.status = 'error';
      this.errorMessage = err.message || String(err);
    }

    // Check for memory leaks on exit
    const unfreedHeap = Array.from(this.heap.values()).filter((h) => !h.freed);
    if (unfreedHeap.length > 0 && !this.errorMessage) {
      this.stdout += `\n[Memory Watcher] Warning: Program exited with ${unfreedHeap.length} unfreed heap allocation(s) (Memory Leak).`;
    }

    // Final snapshot recorded at completion
    this.recordStep(this.currentLine, 'Program terminated cleanly');
  }

  private allocStackAddress(): string {
    this.stackAddressCounter -= 4;
    return `0x${this.stackAddressCounter.toString(16)}`;
  }

  private allocHeapAddress(): string {
    this.heapAddressCounter += 16;
    return `0x${this.heapAddressCounter.toString(16)}`;
  }

  private *executeFunctionGen(fn: FunctionDeclNode, args: any[]): Generator<any, any, any> {
    const frame: VMStackFrame = {
      functionName: fn.name,
      line: fn.line,
      environment: new Map(),
    };

    // Bind parameters
    for (let i = 0; i < fn.params.length; i++) {
      const p = fn.params[i];
      let val = i < args.length ? args[i] : (isCharType(p.dataType.baseType) ? '\0' : 0);
      val = this.coerceType(val, p.dataType.baseType);
      frame.environment.set(p.name, {
        name: p.name,
        type: p.dataType.baseType,
        value: val,
        address: this.allocStackAddress(),
      });
    }

    this.callStack.push(frame);
    this.recordStep(fn.line, `Entered function ${fn.name}(${args.join(', ')})`);

    let returnValue: any = isCharType(fn.returnType.baseType) ? '\0' : 0;
    try {
      if (fn.body) {
        returnValue = yield* this.executeBlockGen(fn.body);
      }
    } catch (signal: any) {
      if (signal && signal.__isReturn) {
        returnValue = signal.value;
      } else {
        throw signal;
      }
    } finally {
      this.callStack.pop();
    }

    return this.coerceType(returnValue, fn.returnType.baseType);
  }

  private *executeBlockGen(block: BlockStatementNode): Generator<any, any, any> {
    for (const stmt of block.statements) {
      this.checkStepLimit();
      this.currentLine = stmt.line;
      if (this.callStack.length > 0) {
        this.callStack[this.callStack.length - 1].line = stmt.line;
      }
      yield* this.executeStatementGen(stmt);
    }
  }

  private *executeStatementGen(stmt: ASTNode): Generator<any, void, any> {
    switch (stmt.type) {
      case 'BlockStatement':
        yield* this.executeBlockGen(stmt as BlockStatementNode);
        break;

      case 'VarDecl':
        this.executeVarDecl(stmt as VarDeclNode);
        break;

      case 'IfStatement': {
        const ifStmt = stmt as IfStatementNode;
        const cond = this.evaluateExpression(ifStmt.condition);
        this.recordStep(ifStmt.line, `Evaluated condition: ${Boolean(cond)}`);
        if (Boolean(cond)) {
          yield* this.executeStatementGen(ifStmt.thenBranch);
        } else if (ifStmt.elseBranch) {
          yield* this.executeStatementGen(ifStmt.elseBranch);
        }
        break;
      }

      case 'WhileStatement': {
        const whileStmt = stmt as WhileStatementNode;
        while (Boolean(this.evaluateExpression(whileStmt.condition))) {
          this.checkStepLimit();
          try {
            yield* this.executeStatementGen(whileStmt.body);
          } catch (err: any) {
            if (err && err.__isBreak) break;
            throw err;
          }
        }
        break;
      }

      case 'DoWhileStatement': {
        const doWhile = stmt as DoWhileStatementNode;
        do {
          this.checkStepLimit();
          try {
            yield* this.executeStatementGen(doWhile.body);
          } catch (err: any) {
            if (err && err.__isBreak) break;
            throw err;
          }
        } while (Boolean(this.evaluateExpression(doWhile.condition)));
        break;
      }

      case 'ForStatement': {
        const forStmt = stmt as ForStatementNode;
        if (forStmt.isRangeFor && forStmt.init && forStmt.condition) {
          const varDecl = forStmt.init as VarDeclNode;
          const collection = this.evaluateExpression(forStmt.condition);
          let items: any[] = [];
          if (Array.isArray(collection)) {
            items = collection;
          } else if (typeof collection === 'string') {
            items = collection.split('');
          }

          for (let i = 0; i < items.length; i++) {
            this.checkStepLimit();
            const loopVal = items[i];
            const frame = this.currentFrame();
            const varVal: VariableValue = {
              name: varDecl.name,
              type:
                varDecl.dataType.baseType === 'auto'
                  ? typeof loopVal === 'string'
                    ? loopVal.length === 1
                      ? 'char'
                      : 'string'
                    : 'int'
                  : varDecl.dataType.baseType,
              value: loopVal,
              address: this.allocStackAddress(),
              isPointer: varDecl.dataType.isPointer,
              pointsTo: null,
            };
            if (frame) {
              frame.environment.set(varDecl.name, varVal);
            } else {
              this.globalVars.set(varDecl.name, varVal);
            }
            try {
              yield* this.executeStatementGen(forStmt.body);
            } catch (err: any) {
              if (err && err.__isBreak) break;
              throw err;
            }
            if (varDecl.dataType.isReference && Array.isArray(collection)) {
              collection[i] = varVal.value;
            }
          }
          break;
        }

        if (forStmt.init) yield* this.executeStatementGen(forStmt.init);
        while (!forStmt.condition || Boolean(this.evaluateExpression(forStmt.condition))) {
          this.checkStepLimit();
          try {
            yield* this.executeStatementGen(forStmt.body);
          } catch (err: any) {
            if (err && err.__isBreak) break;
            throw err;
          }
          if (forStmt.update) {
            this.evaluateExpression(forStmt.update);
          }
        }
        break;
      }

      case 'SwitchStatement': {
        const sw = stmt as SwitchStatementNode;
        const discVal = this.evaluateExpression(sw.discriminant);
        let matched = false;
        let defaultCase: SwitchCaseNode | undefined;

        try {
          for (const c of sw.cases) {
            if (c.test) {
              const testVal = this.evaluateExpression(c.test);
              if (!matched && testVal === discVal) {
                matched = true;
              }
            } else {
              defaultCase = c;
            }

            if (matched) {
              for (const s of c.consequent) {
                yield* this.executeStatementGen(s);
              }
            }
          }

          if (!matched && defaultCase) {
            for (const s of defaultCase.consequent) {
              yield* this.executeStatementGen(s);
            }
          }
        } catch (err: any) {
          if (err && err.__isBreak) break;
          throw err;
        }
        break;
      }

      case 'BreakStatement': {
        throw { __isBreak: true };
      }

      case 'ReturnStatement': {
        const ret = stmt as ReturnStatementNode;
        const val = ret.value ? this.evaluateExpression(ret.value) : 0;
        this.recordStep(ret.line, `Return value: ${val}`);
        throw { __isReturn: true, value: val };
      }

      case 'DeleteExpr': {
        const del = stmt as DeleteExprNode;
        this.executeDelete(del);
        break;
      }

      case 'ExpressionStatement': {
        const exprStmt = stmt as ExpressionStatementNode;
        const expr = exprStmt.expression;

        // Check if expression is an interactive IOStreamExpr (cin / cout)
        if (expr.type === 'IOStreamExpr') {
          const io = expr as IOStreamExprNode;
          if (io.stream === 'cout') {
            for (const arg of io.args) {
              const val = this.evaluateExpression(arg);
              this.stdout += this.formatOutputValue(val);
            }
            this.recordStep(expr.line, `Printed to stdout: "${this.stdout.slice(-40)}"`);
          } else if (io.stream === 'cin') {
            for (const arg of io.args) {
              if (arg.type === 'IdentifierExpr') {
                const id = (arg as IdentifierExprNode).name;
                const variable = this.lookupVariable(id);

                // If stdin queue is empty, pause and yield for interactive input
                while (this.stdinQueue.length === 0) {
                  this.recordStep(expr.line, `Pausing at std::cin >> ${id} (waiting for input)`);
                  yield { status: 'waiting_for_input' };
                }

                const nextInput = this.stdinQueue.shift() || '0';
                let parsedVal: any;
                if (variable && isCharType(variable.type)) {
                  parsedVal = nextInput.length > 0 ? nextInput[0] : '\0';
                } else if (variable && isIntegerType(variable.type)) {
                  parsedVal = isNaN(Number(nextInput)) ? (nextInput.charCodeAt(0) || 0) : Math.trunc(Number(nextInput));
                } else {
                  parsedVal = isNaN(Number(nextInput)) ? nextInput : Number(nextInput);
                }
                if (variable) {
                  const oldVal = variable.value;
                  variable.value = parsedVal;
                  this.recordStep(expr.line, `Read input: ${id} = ${parsedVal}`, [
                    { name: id, oldValue: oldVal, newValue: parsedVal },
                  ]);
                }
              }
            }
          }
        } else if (expr.type === 'CallExpr' && (expr as CallExprNode).callee === 'getline') {
          // std::getline(std::cin, str)
          const call = expr as CallExprNode;
          const targetArg = call.arguments.length > 1 ? call.arguments[1] : call.arguments[0];
          if (targetArg && targetArg.type === 'IdentifierExpr') {
            const id = (targetArg as IdentifierExprNode).name;
            const variable = this.lookupVariable(id);

            while (this.stdinQueue.length === 0) {
              this.recordStep(expr.line, `Pausing at getline(cin, ${id})`);
              yield { status: 'waiting_for_input' };
            }

            const nextInput = this.stdinQueue.shift() || '';
            if (variable) {
              const oldVal = variable.value;
              variable.value = nextInput;
              this.recordStep(expr.line, `Read line: ${id} = "${nextInput}"`, [
                { name: id, oldValue: oldVal, newValue: nextInput },
              ]);
            }
          }
        } else {
          this.evaluateExpression(expr);
        }
        break;
      }

      default:
        break;
    }
  }

  private executeVarDecl(node: VarDeclNode) {
    const isPtr = node.dataType.isPointer;
    let val: any = isPtr ? null : (isCharType(node.dataType.baseType) ? '\0' : 0);
    if (node.dataType.isArray) {
      const size = node.dataType.arraySize || 5;
      val = new Array(size).fill(isCharType(node.dataType.baseType) ? '\0' : 0);
    } else if (node.initializer) {
      val = this.evaluateExpression(node.initializer);
      if (!isPtr) {
        val = this.coerceType(val, node.dataType.baseType);
      }
    }

    const addr = this.allocStackAddress();
    const frame = this.currentFrame();

    let deducedType = node.dataType.baseType;
    if (deducedType === 'auto') {
      if (typeof val === 'number') {
        deducedType = Number.isInteger(val) ? 'int' : 'double';
      } else if (typeof val === 'boolean') {
        deducedType = 'bool';
      } else if (typeof val === 'string') {
        deducedType = val.length === 1 ? 'char' : 'std::string';
      } else if (Array.isArray(val)) {
        deducedType = 'std::vector';
      } else {
        deducedType = 'int';
      }
    }

    const varVal: VariableValue = {
      name: node.name,
      type: `${deducedType}${isPtr ? '*' : ''}`,
      value: val,
      address: addr,
      isPointer: isPtr,
      pointsTo: isPtr && typeof val === 'string' ? val : null,
    };

    if (frame) {
      frame.environment.set(node.name, varVal);
    } else {
      this.globalVars.set(node.name, varVal);
    }

    this.recordStep(node.line, `Declared ${node.name} = ${JSON.stringify(val)}`, [
      { name: node.name, oldValue: undefined, newValue: val },
    ]);
  }

  private executeDelete(node: DeleteExprNode) {
    if (node.target.type === 'IdentifierExpr') {
      const id = (node.target as IdentifierExprNode).name;
      const variable = this.lookupVariable(id);
      if (!variable || !variable.isPointer || !variable.pointsTo) {
        return;
      }

      const heapAddr = variable.pointsTo;
      const heapBlock = this.heap.get(heapAddr);
      if (!heapBlock) {
        throw new Error(`Runtime Error (line ${node.line}): Invalid pointer deletion at address ${heapAddr}`);
      }
      if (heapBlock.freed) {
        throw new Error(`Runtime Error (line ${node.line}): Double free detected for address ${heapAddr}`);
      }

      heapBlock.freed = true;
      variable.pointsTo = null;
      variable.value = 0;

      this.recordStep(node.line, `Freed heap allocation at ${heapAddr}`);
    }
  }

  private evaluateExpression(expr: ASTNode): any {
    this.checkStepLimit();

    switch (expr.type) {
      case 'LiteralExpr': {
        const lit = expr as LiteralExprNode;
        return lit.value;
      }

      case 'IdentifierExpr': {
        const id = (expr as IdentifierExprNode).name;
        if (id === 'endl' || id === 'std::endl') return '\n';
        if (id === 'fixed' || id === 'std::fixed') return { __isManipulator: true, type: 'fixed' };
        if (id === 'M_PI') return Math.PI;
        if (id === 'nullptr' || id === 'NULL') return 0;
        if (id === 'true') return 1;
        if (id === 'false') return 0;
        const v = this.lookupVariable(id);
        if (!v) {
          throw new Error(`Runtime Error (line ${expr.line}): Variable '${id}' not found in scope`);
        }
        return v.value;
      }

      case 'BinaryExpr': {
        const bin = expr as BinaryExprNode;
        let left = this.evaluateExpression(bin.left);
        let right = this.evaluateExpression(bin.right);

        const isStringOperand = (node: ASTNode, val: any): boolean => {
          if (node.type === 'LiteralExpr' && (node as LiteralExprNode).literalType === 'string') {
            return true;
          }
          if (node.type === 'IdentifierExpr') {
            const v = this.lookupVariable((node as IdentifierExprNode).name);
            if (v && (v.type === 'string' || v.type === 'std::string')) return true;
          }
          return typeof val === 'string' && val.length > 1;
        };

        const hasString = isStringOperand(bin.left, left) || isStringOperand(bin.right, right);

        // If one operand is a string and operator is +, concatenate strings
        if (bin.operator === '+' && hasString) {
          return String(left) + String(right);
        }

        // Convert char operands to numeric ASCII values for arithmetic and relational operations
        const toNumeric = (operandNode: ASTNode, val: any): any => {
          if (typeof val === 'string') {
            if (
              (operandNode.type === 'LiteralExpr' && (operandNode as LiteralExprNode).literalType === 'char') ||
              (operandNode.type === 'IdentifierExpr' && isCharType(this.lookupVariable((operandNode as IdentifierExprNode).name)?.type || '')) ||
              (operandNode.type === 'CastExpr' && isCharType((operandNode as CastExprNode).targetType.baseType)) ||
              val.length === 1
            ) {
              return val.charCodeAt(0);
            }
          }
          return val;
        };

        left = toNumeric(bin.left, left);
        right = toNumeric(bin.right, right);

        switch (bin.operator) {
          case '+':
            return left + right;
          case '-':
            return left - right;
          case '*':
            return left * right;
          case '/':
            if (right === 0) {
              throw new Error(`Runtime Error (line ${bin.line}): Division by zero!`);
            }
            return Math.floor(left / right);
          case '%':
            if (right === 0) {
              throw new Error(`Runtime Error (line ${bin.line}): Modulo by zero!`);
            }
            return left % right;
          case '==':
            return left === right ? 1 : 0;
          case '!=':
            return left !== right ? 1 : 0;
          case '<':
            return left < right ? 1 : 0;
          case '<=':
            return left <= right ? 1 : 0;
          case '>':
            return left > right ? 1 : 0;
          case '>=':
            return left >= right ? 1 : 0;
          case '&&':
            return Boolean(left) && Boolean(right) ? 1 : 0;
          case '||':
            return Boolean(left) || Boolean(right) ? 1 : 0;
          case '&':
            return left & right;
          case '|':
            return left | right;
          case '^':
            return left ^ right;
          default:
            return 0;
        }
      }

      case 'UnaryExpr': {
        const un = expr as UnaryExprNode;
        // Address-of &var
        if (un.operator === '&') {
          if (un.argument.type === 'IdentifierExpr') {
            const id = (un.argument as IdentifierExprNode).name;
            const variable = this.lookupVariable(id);
            if (variable) return variable.address;
          }
          return '0x7ffee00';
        }

        // Pointer dereference *ptr
        if (un.operator === '*') {
          const ptrVal = this.evaluateExpression(un.argument);
          if (ptrVal === 0 || ptrVal === null || ptrVal === '0x0') {
            throw new Error(`Runtime Error (line ${un.line}): Null pointer dereference (segmentation fault)!`);
          }

          if (typeof ptrVal === 'string' && this.heap.has(ptrVal)) {
            const block = this.heap.get(ptrVal)!;
            if (block.freed) {
              throw new Error(`Runtime Error (line ${un.line}): Use-after-free! Pointer accesses freed memory at ${ptrVal}`);
            }
            return Array.isArray(block.value) ? block.value[0] : block.value;
          }

          const stackVar = this.findVariableByAddress(ptrVal);
          if (stackVar) {
            return stackVar.value;
          }

          return 0;
        }

        if (un.operator === '!') {
          let val = this.evaluateExpression(un.argument);
          if (typeof val === 'string') val = val.length > 0 ? val.charCodeAt(0) : 0;
          return !val ? 1 : 0;
        }
        if (un.operator === '-') {
          let val = this.evaluateExpression(un.argument);
          if (typeof val === 'string') val = val.length > 0 ? val.charCodeAt(0) : 0;
          return -val;
        }
        if (un.operator === '+') {
          let val = this.evaluateExpression(un.argument);
          if (typeof val === 'string') val = val.length > 0 ? val.charCodeAt(0) : 0;
          return +val;
        }
        if (un.operator === '~') {
          let val = this.evaluateExpression(un.argument);
          if (typeof val === 'string') val = val.length > 0 ? val.charCodeAt(0) : 0;
          return ~val;
        }

        // Pre/post increment/decrement
        if (un.operator === '++' || un.operator === '--') {
          if (un.argument.type === 'IdentifierExpr') {
            const id = (un.argument as IdentifierExprNode).name;
            const v = this.lookupVariable(id);
            if (v) {
              const oldVal = v.value;
              if (isCharType(v.type)) {
                const code = typeof oldVal === 'string' ? (oldVal.charCodeAt(0) || 0) : Number(oldVal);
                const nextCode = un.operator === '++' ? code + 1 : code - 1;
                v.value = String.fromCharCode(nextCode);
                this.recordStep(un.line, `${un.operator === '++' ? 'Incremented' : 'Decremented'} ${id}: '${oldVal}' → '${v.value}'`, [
                  { name: id, oldValue: oldVal, newValue: v.value },
                ]);
                return un.prefix ? v.value : oldVal;
              } else {
                v.value = un.operator === '++' ? oldVal + 1 : oldVal - 1;
                this.recordStep(un.line, `${un.operator === '++' ? 'Incremented' : 'Decremented'} ${id}: ${oldVal} → ${v.value}`, [
                  { name: id, oldValue: oldVal, newValue: v.value },
                ]);
                return un.prefix ? v.value : oldVal;
              }
            }
          }
        }

        return this.evaluateExpression(un.argument);
      }

      case 'AssignmentExpr': {
        const assign = expr as AssignmentExprNode;
        const val = this.evaluateExpression(assign.value);

        // Variable assignment: x = val
        if (assign.target.type === 'IdentifierExpr') {
          const id = (assign.target as IdentifierExprNode).name;
          const variable = this.lookupVariable(id);
          if (variable) {
            const oldVal = variable.value;
            switch (assign.operator) {
              case '=':
                if (variable.isPointer) {
                  variable.value = val;
                } else {
                  variable.value = this.coerceType(val, variable.type);
                }
                break;
              case '+=':
                if (isCharType(variable.type)) {
                  const oldCode = typeof variable.value === 'string' ? (variable.value.charCodeAt(0) || 0) : Number(variable.value);
                  const rhs = typeof val === 'string' ? (val.charCodeAt(0) || 0) : Number(val);
                  variable.value = String.fromCharCode(oldCode + rhs);
                } else {
                  variable.value += typeof val === 'string' ? (val.charCodeAt(0) || 0) : val;
                  variable.value = this.coerceType(variable.value, variable.type);
                }
                break;
              case '-=':
                if (isCharType(variable.type)) {
                  const oldCode = typeof variable.value === 'string' ? (variable.value.charCodeAt(0) || 0) : Number(variable.value);
                  const rhs = typeof val === 'string' ? (val.charCodeAt(0) || 0) : Number(val);
                  variable.value = String.fromCharCode(oldCode - rhs);
                } else {
                  variable.value -= typeof val === 'string' ? (val.charCodeAt(0) || 0) : val;
                  variable.value = this.coerceType(variable.value, variable.type);
                }
                break;
              case '*=':
                if (isCharType(variable.type)) {
                  const oldCode = typeof variable.value === 'string' ? (variable.value.charCodeAt(0) || 0) : Number(variable.value);
                  const rhs = typeof val === 'string' ? (val.charCodeAt(0) || 0) : Number(val);
                  variable.value = String.fromCharCode(oldCode * rhs);
                } else {
                  variable.value *= typeof val === 'string' ? (val.charCodeAt(0) || 0) : val;
                  variable.value = this.coerceType(variable.value, variable.type);
                }
                break;
              case '/=':
                if (isCharType(variable.type)) {
                  const oldCode = typeof variable.value === 'string' ? (variable.value.charCodeAt(0) || 0) : Number(variable.value);
                  const rhs = typeof val === 'string' ? (val.charCodeAt(0) || 0) : Number(val);
                  variable.value = String.fromCharCode(Math.floor(oldCode / rhs));
                } else {
                  const divisor = typeof val === 'string' ? (val.charCodeAt(0) || 0) : val;
                  variable.value = Math.floor(variable.value / divisor);
                  variable.value = this.coerceType(variable.value, variable.type);
                }
                break;
            }
            if (variable.isPointer && typeof val === 'string') {
              variable.pointsTo = val;
            }

            this.recordStep(assign.line, `Assigned ${id} = ${variable.value}`, [
              { name: id, oldValue: oldVal, newValue: variable.value },
            ]);
            return variable.value;
          }
        }

        // Array index assignment: arr[i] = val
        if (assign.target.type === 'IndexAccessExpr') {
          const idxExpr = assign.target as IndexAccessExprNode;
          if (idxExpr.target.type === 'IdentifierExpr') {
            const id = (idxExpr.target as IdentifierExprNode).name;
            const variable = this.lookupVariable(id);
            const index = this.evaluateExpression(idxExpr.index);
            if (variable) {
              const baseType = variable.type.replace(/\*|\[.*?\]/g, '').trim();
              const elemType = isCharType(baseType) ? 'char' : (isIntegerType(baseType) ? 'int' : baseType);
              const coercedVal = this.coerceType(val, elemType);
              if (Array.isArray(variable.value)) {
                if (index < 0 || index >= variable.value.length) {
                  throw new Error(`Runtime Error (line ${assign.line}): Array index out of bounds: index ${index} on array of size ${variable.value.length}`);
                }
                const oldVal = variable.value[index];
                variable.value[index] = coercedVal;
                this.recordStep(assign.line, `Assigned ${id}[${index}] = ${coercedVal}`, [
                  { name: `${id}[${index}]`, oldValue: oldVal, newValue: coercedVal },
                ]);
                return coercedVal;
              } else if (typeof variable.value === 'string' && this.heap.has(variable.value)) {
                const block = this.heap.get(variable.value)!;
                if (Array.isArray(block.value)) {
                  if (index < 0 || index >= block.value.length) {
                    throw new Error(`Runtime Error (line ${assign.line}): Array index out of bounds: index ${index} on heap array of size ${block.value.length}`);
                  }
                  const oldVal = block.value[index];
                  block.value[index] = coercedVal;
                  this.recordStep(assign.line, `Assigned heap ${id}[${index}] = ${coercedVal}`, [
                    { name: `${id}[${index}]`, oldValue: oldVal, newValue: coercedVal },
                  ]);
                  return coercedVal;
                }
              }
            }
          }
        }

        // Pointer dereference assignment: *p = val
        if (assign.target.type === 'UnaryExpr' && (assign.target as UnaryExprNode).operator === '*') {
          const ptrExpr = (assign.target as UnaryExprNode).argument;
          const ptrAddr = this.evaluateExpression(ptrExpr);

          if (ptrAddr === 0 || ptrAddr === null || ptrAddr === '0x0') {
            throw new Error(`Runtime Error (line ${assign.line}): Null pointer dereference on assignment!`);
          }

          if (typeof ptrAddr === 'string' && this.heap.has(ptrAddr)) {
            const block = this.heap.get(ptrAddr)!;
            if (block.freed) {
              throw new Error(`Runtime Error (line ${assign.line}): Writing to freed memory at ${ptrAddr}`);
            }
            const baseType = isCharType(block.type) ? 'char' : (isIntegerType(block.type) ? 'int' : block.type);
            const coercedVal = this.coerceType(val, baseType);
            block.value = coercedVal;
            this.recordStep(assign.line, `Wrote to heap *(${ptrAddr}) = ${coercedVal}`);
            return coercedVal;
          }

          const stackVar = this.findVariableByAddress(ptrAddr);
          if (stackVar) {
            const baseType = stackVar.type.replace(/\*|\[.*?\]/g, '').trim();
            const elemType = isCharType(baseType) ? 'char' : (isIntegerType(baseType) ? 'int' : baseType);
            const coercedVal = this.coerceType(val, elemType);
            const oldVal = stackVar.value;
            stackVar.value = coercedVal;
            this.recordStep(assign.line, `Wrote through pointer *(${ptrAddr}) = ${coercedVal}`, [
              { name: stackVar.name, oldValue: oldVal, newValue: coercedVal },
            ]);
            return coercedVal;
          }
        }

        return val;
      }

      case 'CastExpr': {
        const cast = expr as CastExprNode;
        const val = this.evaluateExpression(cast.expression);
        return this.coerceType(val, cast.targetType.baseType);
      }

      case 'IndexAccessExpr': {
        const idxExpr = expr as IndexAccessExprNode;
        const target = this.evaluateExpression(idxExpr.target);
        const index = this.evaluateExpression(idxExpr.index);

        if (Array.isArray(target)) {
          if (index < 0 || index >= target.length) {
            throw new Error(`Runtime Error (line ${idxExpr.line}): Array out of bounds access at index ${index}`);
          }
          return target[index];
        }

        if (typeof target === 'string' && this.heap.has(target)) {
          const block = this.heap.get(target)!;
          if (Array.isArray(block.value)) {
            if (index < 0 || index >= block.value.length) {
              throw new Error(`Runtime Error (line ${idxExpr.line}): Array out of bounds access at index ${index}`);
            }
            return block.value[index];
          }
        }

        return 0;
      }

      case 'MemberAccessExpr': {
        const mem = expr as MemberAccessExprNode;
        const targetVal = this.evaluateExpression(mem.target);
        if (typeof targetVal === 'string') {
          if (mem.member === 'length' || mem.member === 'size') return targetVal.length;
        }
        if (Array.isArray(targetVal)) {
          if (mem.member === 'length' || mem.member === 'size') return targetVal.length;
        }
        if (typeof targetVal === 'object' && targetVal !== null) {
          return targetVal[mem.member];
        }
        return 0;
      }

      case 'CallExpr': {
        const call = expr as CallExprNode;
        const evaluatedArgs = call.arguments.map((a) => this.evaluateExpression(a));

        // Method calls on object / string / vector: s.length(), vec.size(), etc.
        if (call.calleeExpr && call.calleeExpr.type === 'MemberAccessExpr') {
          const mem = call.calleeExpr as MemberAccessExprNode;
          let targetVal = this.evaluateExpression(mem.target);
          if (typeof targetVal === 'string') {
            if (mem.member === 'length' || mem.member === 'size') return targetVal.length;
            if (mem.member === 'substr') {
              const start = evaluatedArgs[0] || 0;
              const len = evaluatedArgs.length > 1 ? evaluatedArgs[1] : undefined;
              return len !== undefined ? targetVal.substring(start, start + len) : targetVal.substring(start);
            }
          }
          if (Array.isArray(targetVal)) {
            if (mem.member === 'length' || mem.member === 'size') return targetVal.length;
            if (mem.member === 'push_back') {
              targetVal.push(evaluatedArgs[0]);
              return 0;
            }
            if (mem.member === 'pop_back') {
              targetVal.pop();
              return 0;
            }
            if (mem.member === 'empty') return targetVal.length === 0 ? 1 : 0;
          }
        }

        // Built-in math functions & stream manipulators
        if (call.callee === 'sqrt' || call.callee === 'std::sqrt') return Math.sqrt(evaluatedArgs[0]);
        if (call.callee === 'pow' || call.callee === 'std::pow') return Math.pow(evaluatedArgs[0], evaluatedArgs[1]);
        if (call.callee === 'abs' || call.callee === 'std::abs') return Math.abs(evaluatedArgs[0]);
        if (call.callee === 'round' || call.callee === 'std::round') return Math.round(evaluatedArgs[0]);
        if (call.callee === 'ceil' || call.callee === 'std::ceil') return Math.ceil(evaluatedArgs[0]);
        if (call.callee === 'floor' || call.callee === 'std::floor') return Math.floor(evaluatedArgs[0]);
        if (call.callee === 'setprecision' || call.callee === 'std::setprecision') {
          return { __isManipulator: true, type: 'setprecision', value: evaluatedArgs[0] };
        }
        if (call.callee === 'setw' || call.callee === 'std::setw') {
          return { __isManipulator: true, type: 'setw', value: evaluatedArgs[0] };
        }

        // C-style printf
        if (call.callee === 'printf' || call.callee === 'std::printf') {
          const fmt = evaluatedArgs[0];
          const rest = evaluatedArgs.slice(1);
          let str = String(fmt);
          let argIdx = 0;
          str = str.replace(/%[0-9]*\.?[0-9]*[dfsScx%]/g, (match) => {
            if (match === '%%') return '%';
            if (argIdx >= rest.length) return match;
            const v = rest[argIdx++];
            if (match.endsWith('d') || match.endsWith('i')) return String(Math.trunc(Number(v)));
            if (match.endsWith('f')) {
              const precMatch = match.match(/\.([0-9]+)/);
              if (precMatch) return Number(v).toFixed(parseInt(precMatch[1], 10));
              return Number(v).toFixed(6);
            }
            if (match.endsWith('c')) return typeof v === 'number' ? String.fromCharCode(v) : String(v)[0];
            if (match.endsWith('s')) return String(v);
            return String(v);
          });
          this.stdout += str;
          return str.length;
        }

        // C-style scanf
        if (call.callee === 'scanf' || call.callee === 'std::scanf') {
          const rest = evaluatedArgs.slice(1);
          for (const ptrAddr of rest) {
            const nextInput = this.stdinQueue.shift() || '0';
            const stackVar = this.findVariableByAddress(ptrAddr);
            if (stackVar) {
              const baseType = stackVar.type.replace(/\*|\[.*?\]/g, '').trim();
              if (isCharType(baseType)) {
                stackVar.value = nextInput.length > 0 ? nextInput[0] : '\0';
              } else if (isIntegerType(baseType)) {
                stackVar.value = isNaN(Number(nextInput)) ? (nextInput.charCodeAt(0) || 0) : Math.trunc(Number(nextInput));
              } else {
                stackVar.value = isNaN(Number(nextInput)) ? nextInput : Number(nextInput);
              }
            }
          }
          return rest.length;
        }

        const fn = this.functions.get(call.callee);
        if (fn) {
          return this.executeFunctionDirect(fn, evaluatedArgs);
        }
        return 0;
      }

      case 'IOStreamExpr': {
        const io = expr as IOStreamExprNode;
        if (io.stream === 'cout') {
          for (const arg of io.args) {
            const val = this.evaluateExpression(arg);
            this.stdout += this.formatOutputValue(val);
          }
        } else if (io.stream === 'cin') {
          for (const arg of io.args) {
            if (arg.type === 'IdentifierExpr') {
              const id = (arg as IdentifierExprNode).name;
              const variable = this.lookupVariable(id);
              if (variable) {
                const nextInput = this.stdinQueue.shift() || '0';
                if (isCharType(variable.type)) {
                  variable.value = nextInput.length > 0 ? nextInput[0] : '\0';
                } else if (isIntegerType(variable.type)) {
                  variable.value = isNaN(Number(nextInput)) ? (nextInput.charCodeAt(0) || 0) : Math.trunc(Number(nextInput));
                } else {
                  variable.value = isNaN(Number(nextInput)) ? nextInput : Number(nextInput);
                }
              }
            }
          }
        }
        return 0;
      }

      case 'NewExpr': {
        const n = expr as NewExprNode;
        const heapAddr = this.allocHeapAddress();
        let size = 1;
        let initialVal: any = 0;

        if (n.sizeExpr) {
          size = this.evaluateExpression(n.sizeExpr);
          initialVal = new Array(size).fill(0);
        }

        this.heap.set(heapAddr, {
          address: heapAddr,
          type: n.dataType.baseType,
          size,
          value: initialVal,
          allocatedAtLine: n.line,
          freed: false,
        });

        this.recordStep(n.line, `Allocated ${size} ${n.dataType.baseType} on heap at ${heapAddr}`);
        return heapAddr;
      }

      default:
        return 0;
    }
  }

  // Direct synchronous helper for sub-calls if not yielded
  private executeFunctionDirect(fn: FunctionDeclNode, args: any[]): any {
    const frame: VMStackFrame = {
      functionName: fn.name,
      line: fn.line,
      environment: new Map(),
    };

    for (let i = 0; i < fn.params.length; i++) {
      const p = fn.params[i];
      let val = i < args.length ? args[i] : (isCharType(p.dataType.baseType) ? '\0' : 0);
      val = this.coerceType(val, p.dataType.baseType);
      frame.environment.set(p.name, {
        name: p.name,
        type: p.dataType.baseType,
        value: val,
        address: this.allocStackAddress(),
      });
    }

    this.callStack.push(frame);
    this.recordStep(fn.line, `Called ${fn.name}(${args.join(', ')})`);

    let returnValue: any = isCharType(fn.returnType.baseType) ? '\0' : 0;
    try {
      if (fn.body) {
        for (const stmt of fn.body.statements) {
          this.checkStepLimit();
          this.currentLine = stmt.line;
          if (this.callStack.length > 0) {
            this.callStack[this.callStack.length - 1].line = stmt.line;
          }
          this.executeStatementDirect(stmt);
        }
      }
    } catch (signal: any) {
      if (signal && signal.__isReturn) {
        returnValue = signal.value;
      } else {
        throw signal;
      }
    } finally {
      this.callStack.pop();
    }

    return this.coerceType(returnValue, fn.returnType.baseType);
  }

  private executeStatementDirect(stmt: ASTNode) {
    switch (stmt.type) {
      case 'BlockStatement':
        for (const s of (stmt as BlockStatementNode).statements) {
          this.executeStatementDirect(s);
        }
        break;
      case 'VarDecl':
        this.executeVarDecl(stmt as VarDeclNode);
        break;
      case 'IfStatement': {
        const ifStmt = stmt as IfStatementNode;
        const cond = this.evaluateExpression(ifStmt.condition);
        if (Boolean(cond)) {
          this.executeStatementDirect(ifStmt.thenBranch);
        } else if (ifStmt.elseBranch) {
          this.executeStatementDirect(ifStmt.elseBranch);
        }
        break;
      }
      case 'WhileStatement': {
        const whileStmt = stmt as WhileStatementNode;
        while (Boolean(this.evaluateExpression(whileStmt.condition))) {
          this.checkStepLimit();
          try {
            this.executeStatementDirect(whileStmt.body);
          } catch (err: any) {
            if (err && err.__isBreak) break;
            throw err;
          }
        }
        break;
      }
      case 'DoWhileStatement': {
        const doWhile = stmt as DoWhileStatementNode;
        do {
          this.checkStepLimit();
          try {
            this.executeStatementDirect(doWhile.body);
          } catch (err: any) {
            if (err && err.__isBreak) break;
            throw err;
          }
        } while (Boolean(this.evaluateExpression(doWhile.condition)));
        break;
      }
      case 'ForStatement': {
        const forStmt = stmt as ForStatementNode;
        if (forStmt.isRangeFor && forStmt.init && forStmt.condition) {
          const varDecl = forStmt.init as VarDeclNode;
          const collection = this.evaluateExpression(forStmt.condition);
          let items: any[] = [];
          if (Array.isArray(collection)) {
            items = collection;
          } else if (typeof collection === 'string') {
            items = collection.split('');
          }
          for (let i = 0; i < items.length; i++) {
            this.checkStepLimit();
            const loopVal = items[i];
            const frame = this.currentFrame();
            const varVal: VariableValue = {
              name: varDecl.name,
              type:
                varDecl.dataType.baseType === 'auto'
                  ? typeof loopVal === 'string'
                    ? loopVal.length === 1
                      ? 'char'
                      : 'string'
                    : 'int'
                  : varDecl.dataType.baseType,
              value: loopVal,
              address: this.allocStackAddress(),
              isPointer: varDecl.dataType.isPointer,
              pointsTo: null,
            };
            if (frame) {
              frame.environment.set(varDecl.name, varVal);
            } else {
              this.globalVars.set(varDecl.name, varVal);
            }
            try {
              this.executeStatementDirect(forStmt.body);
            } catch (err: any) {
              if (err && err.__isBreak) break;
              throw err;
            }
            if (varDecl.dataType.isReference && Array.isArray(collection)) {
              collection[i] = varVal.value;
            }
          }
          break;
        }

        if (forStmt.init) this.executeStatementDirect(forStmt.init);
        while (!forStmt.condition || Boolean(this.evaluateExpression(forStmt.condition))) {
          this.checkStepLimit();
          try {
            this.executeStatementDirect(forStmt.body);
          } catch (err: any) {
            if (err && err.__isBreak) break;
            throw err;
          }
          if (forStmt.update) this.evaluateExpression(forStmt.update);
        }
        break;
      }
      case 'SwitchStatement': {
        const sw = stmt as SwitchStatementNode;
        const discVal = this.evaluateExpression(sw.discriminant);
        let matched = false;
        let defaultCase: SwitchCaseNode | undefined;
        try {
          for (const c of sw.cases) {
            if (c.test) {
              const testVal = this.evaluateExpression(c.test);
              if (!matched && testVal === discVal) {
                matched = true;
              }
            } else {
              defaultCase = c;
            }
            if (matched) {
              for (const s of c.consequent) {
                this.executeStatementDirect(s);
              }
            }
          }
          if (!matched && defaultCase) {
            for (const s of defaultCase.consequent) {
              this.executeStatementDirect(s);
            }
          }
        } catch (err: any) {
          if (err && err.__isBreak) break;
          throw err;
        }
        break;
      }
      case 'BreakStatement':
        throw { __isBreak: true };
      case 'ReturnStatement': {
        const ret = stmt as ReturnStatementNode;
        const val = ret.value ? this.evaluateExpression(ret.value) : 0;
        throw { __isReturn: true, value: val };
      }
      case 'DeleteExpr':
        this.executeDelete(stmt as DeleteExprNode);
        break;
      case 'ExpressionStatement':
        this.evaluateExpression((stmt as ExpressionStatementNode).expression);
        break;
      default:
        break;
    }
  }

  private currentFrame(): VMStackFrame | null {
    return this.callStack.length > 0 ? this.callStack[this.callStack.length - 1] : null;
  }

  private lookupVariable(name: string): VariableValue | null {
    const frame = this.currentFrame();
    if (frame && frame.environment.has(name)) {
      return frame.environment.get(name)!;
    }
    if (this.globalVars.has(name)) {
      return this.globalVars.get(name)!;
    }
    return null;
  }

  private findVariableByAddress(address: string): VariableValue | null {
    for (const frame of this.callStack) {
      for (const v of frame.environment.values()) {
        if (v.address === address) return v;
      }
    }
    for (const v of this.globalVars.values()) {
      if (v.address === address) return v;
    }
    return null;
  }

  private checkStepLimit() {
    this.stepCount++;
    if (this.stepCount > this.maxExecutionSteps) {
      throw new Error(`Runtime Error: Execution step limit (${this.maxExecutionSteps}) exceeded. Infinite loop detected!`);
    }
  }

  private recordStep(line: number, explanation?: string, changes?: VariableChange[]) {
    if (this.executionSteps.length >= this.maxRecordedSteps) return;

    const stackFrames: StackFrame[] = this.callStack.map((f) => ({
      functionName: f.functionName,
      line: f.line,
      variables: Array.from(f.environment.values()).map((v) => ({
        ...v,
        value: Array.isArray(v.value) ? [...v.value] : v.value,
      })),
    }));

    if (this.globalVars.size > 0) {
      stackFrames.unshift({
        functionName: '<Global Scope>',
        line: 1,
        variables: Array.from(this.globalVars.values()).map((v) => ({
          ...v,
          value: Array.isArray(v.value) ? [...v.value] : v.value,
        })),
      });
    }

    const activeVars: VariableValue[] = [];
    const currentF = this.currentFrame();
    if (currentF) {
      for (const v of currentF.environment.values()) {
        activeVars.push({
          ...v,
          value: Array.isArray(v.value) ? [...v.value] : v.value,
        });
      }
    }
    for (const v of this.globalVars.values()) {
      if (!activeVars.some((av) => av.name === v.name)) {
        activeVars.push({
          ...v,
          value: Array.isArray(v.value) ? [...v.value] : v.value,
        });
      }
    }

    const heapBlocks: HeapBlock[] = Array.from(this.heap.values()).map((h) => ({
      ...h,
      value: Array.isArray(h.value) ? [...h.value] : h.value,
    }));

    this.executionSteps.push({
      stepIndex: this.executionSteps.length,
      line,
      activeScopeVariables: activeVars,
      callStackFrames: stackFrames,
      heapAllocations: heapBlocks,
      stdoutSoFar: this.stdout,
      explanation: explanation || `Line ${line}`,
      variableChanges: changes,
    });
  }

  public getSnapshot(): MemorySnapshot {
    const stackFrames: StackFrame[] = this.callStack.map((f) => ({
      functionName: f.functionName,
      line: f.line,
      variables: Array.from(f.environment.values()),
    }));

    if (this.globalVars.size > 0) {
      stackFrames.unshift({
        functionName: '<Global Scope>',
        line: 1,
        variables: Array.from(this.globalVars.values()),
      });
    }

    return {
      currentLine: this.currentLine,
      callStack: stackFrames,
      heap: Array.from(this.heap.values()),
      stdout: this.stdout,
      status: this.errorMessage ? 'error' : this.status,
      errorMessage: this.errorMessage,
      executionSteps: this.executionSteps,
    };
  }
}
