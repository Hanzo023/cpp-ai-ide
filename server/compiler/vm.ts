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
  NewExprNode,
  DeleteExprNode,
  IOStreamExprNode,
} from './ast';
import {
  MemorySnapshot,
  StackFrame,
  HeapBlock,
  VariableValue,
  ExecutionStepSnapshot,
  VariableChange,
} from '../../src/types';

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

  constructor(ast: ProgramNode, stdinInput: string = '') {
    this.ast = ast;
    if (stdinInput && stdinInput.trim()) {
      this.stdinQueue = stdinInput.trim().split(/\s+/).filter(Boolean);
    }
    this.init();
  }

  private init() {
    for (const decl of this.ast.declarations) {
      if (decl.type === 'FunctionDecl') {
        const fn = decl as FunctionDeclNode;
        this.functions.set(fn.name, fn);
      } else if (decl.type === 'VarDecl') {
        const v = decl as VarDeclNode;
        const val = v.initializer ? this.evaluateExpression(v.initializer) : 0;
        const addr = this.allocStackAddress();
        this.globalVars.set(v.name, {
          name: v.name,
          type: v.dataType.baseType,
          value: val,
          address: addr,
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
      const val = i < args.length ? args[i] : 0;
      frame.environment.set(p.name, {
        name: p.name,
        type: p.dataType.baseType,
        value: val,
        address: this.allocStackAddress(),
      });
    }

    this.callStack.push(frame);
    this.recordStep(fn.line, `Entered function ${fn.name}(${args.join(', ')})`);

    let returnValue: any = 0;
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

    return returnValue;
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
          yield* this.executeStatementGen(whileStmt.body);
        }
        break;
      }

      case 'ForStatement': {
        const forStmt = stmt as ForStatementNode;
        if (forStmt.init) yield* this.executeStatementGen(forStmt.init);
        while (!forStmt.condition || Boolean(this.evaluateExpression(forStmt.condition))) {
          this.checkStepLimit();
          yield* this.executeStatementGen(forStmt.body);
          if (forStmt.update) {
            this.evaluateExpression(forStmt.update);
          }
        }
        break;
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
              this.stdout += String(val);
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
                const parsedVal = isNaN(Number(nextInput)) ? nextInput : Number(nextInput);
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
    let val: any = 0;
    if (node.dataType.isArray) {
      const size = node.dataType.arraySize || 5;
      val = new Array(size).fill(0);
    } else if (node.initializer) {
      val = this.evaluateExpression(node.initializer);
    }

    const addr = this.allocStackAddress();
    const frame = this.currentFrame();
    const isPtr = node.dataType.isPointer;

    const varVal: VariableValue = {
      name: node.name,
      type: `${node.dataType.baseType}${isPtr ? '*' : ''}`,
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
        const v = this.lookupVariable(id);
        if (!v) {
          throw new Error(`Runtime Error (line ${expr.line}): Variable '${id}' not found in scope`);
        }
        return v.value;
      }

      case 'BinaryExpr': {
        const bin = expr as BinaryExprNode;
        const left = this.evaluateExpression(bin.left);
        const right = this.evaluateExpression(bin.right);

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

        if (un.operator === '!') return !this.evaluateExpression(un.argument) ? 1 : 0;
        if (un.operator === '-') return -this.evaluateExpression(un.argument);

        // Pre/post increment/decrement
        if (un.operator === '++' || un.operator === '--') {
          if (un.argument.type === 'IdentifierExpr') {
            const id = (un.argument as IdentifierExprNode).name;
            const v = this.lookupVariable(id);
            if (v) {
              const oldVal = v.value;
              v.value = un.operator === '++' ? oldVal + 1 : oldVal - 1;
              this.recordStep(un.line, `${un.operator === '++' ? 'Incremented' : 'Decremented'} ${id}: ${oldVal} → ${v.value}`, [
                { name: id, oldValue: oldVal, newValue: v.value },
              ]);
              return un.prefix ? v.value : oldVal;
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
                variable.value = val;
                break;
              case '+=':
                variable.value += val;
                break;
              case '-=':
                variable.value -= val;
                break;
              case '*=':
                variable.value *= val;
                break;
              case '/=':
                variable.value = Math.floor(variable.value / val);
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
              if (Array.isArray(variable.value)) {
                if (index < 0 || index >= variable.value.length) {
                  throw new Error(`Runtime Error (line ${assign.line}): Array index out of bounds: index ${index} on array of size ${variable.value.length}`);
                }
                const oldVal = variable.value[index];
                variable.value[index] = val;
                this.recordStep(assign.line, `Assigned ${id}[${index}] = ${val}`, [
                  { name: `${id}[${index}]`, oldValue: oldVal, newValue: val },
                ]);
                return val;
              } else if (typeof variable.value === 'string' && this.heap.has(variable.value)) {
                const block = this.heap.get(variable.value)!;
                if (Array.isArray(block.value)) {
                  if (index < 0 || index >= block.value.length) {
                    throw new Error(`Runtime Error (line ${assign.line}): Array index out of bounds: index ${index} on heap array of size ${block.value.length}`);
                  }
                  const oldVal = block.value[index];
                  block.value[index] = val;
                  this.recordStep(assign.line, `Assigned heap ${id}[${index}] = ${val}`, [
                    { name: `${id}[${index}]`, oldValue: oldVal, newValue: val },
                  ]);
                  return val;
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
            block.value = val;
            this.recordStep(assign.line, `Wrote to heap *(${ptrAddr}) = ${val}`);
            return val;
          }

          const stackVar = this.findVariableByAddress(ptrAddr);
          if (stackVar) {
            const oldVal = stackVar.value;
            stackVar.value = val;
            this.recordStep(assign.line, `Wrote through pointer *(${ptrAddr}) = ${val}`, [
              { name: stackVar.name, oldValue: oldVal, newValue: val },
            ]);
            return val;
          }
        }

        return val;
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

      case 'CallExpr': {
        const call = expr as CallExprNode;
        const fn = this.functions.get(call.callee);
        const evaluatedArgs = call.arguments.map((a) => this.evaluateExpression(a));

        if (call.callee === 'sqrt') return Math.sqrt(evaluatedArgs[0]);
        if (call.callee === 'pow') return Math.pow(evaluatedArgs[0], evaluatedArgs[1]);
        if (call.callee === 'abs') return Math.abs(evaluatedArgs[0]);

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
            this.stdout += String(val);
          }
        } else if (io.stream === 'cin') {
          for (const arg of io.args) {
            if (arg.type === 'IdentifierExpr') {
              const id = (arg as IdentifierExprNode).name;
              const variable = this.lookupVariable(id);
              if (variable) {
                const nextInput = this.stdinQueue.shift() || '0';
                variable.value = isNaN(Number(nextInput)) ? nextInput : Number(nextInput);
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
      const val = i < args.length ? args[i] : 0;
      frame.environment.set(p.name, {
        name: p.name,
        type: p.dataType.baseType,
        value: val,
        address: this.allocStackAddress(),
      });
    }

    this.callStack.push(frame);
    this.recordStep(fn.line, `Called ${fn.name}(${args.join(', ')})`);

    let returnValue: any = 0;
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

    return returnValue;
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
          this.executeStatementDirect(whileStmt.body);
        }
        break;
      }
      case 'ForStatement': {
        const forStmt = stmt as ForStatementNode;
        if (forStmt.init) this.executeStatementDirect(forStmt.init);
        while (!forStmt.condition || Boolean(this.evaluateExpression(forStmt.condition))) {
          this.checkStepLimit();
          this.executeStatementDirect(forStmt.body);
          if (forStmt.update) this.evaluateExpression(forStmt.update);
        }
        break;
      }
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
