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
} from './ast';
import { MemorySnapshot, StackFrame, HeapBlock, VariableValue } from '../../src/types';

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
  private isTerminated: boolean = false;
  private currentLine: number = 1;
  private maxExecutionSteps: number = 10000;
  private stepCount: number = 0;
  private errorMessage?: string;

  constructor(ast: ProgramNode, stdinInput: string = '') {
    this.ast = ast;
    if (stdinInput.trim()) {
      // Split input by whitespace tokens for cin >>
      this.stdinQueue = stdinInput.trim().split(/\s+/);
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

  public run(): MemorySnapshot {
    const mainFn = this.functions.get('main');
    if (!mainFn || !mainFn.body) {
      return {
        currentLine: 1,
        callStack: [],
        heap: [],
        stdout: this.stdout,
        status: 'error',
        errorMessage: "Error: No 'main' function found in program",
      };
    }

    try {
      this.executeFunction(mainFn, []);
    } catch (err: any) {
      this.isTerminated = true;
      this.errorMessage = err.message || String(err);
    }

    // Check for memory leaks on exit
    const unfreedHeap = Array.from(this.heap.values()).filter((h) => !h.freed);
    if (unfreedHeap.length > 0 && !this.errorMessage) {
      this.stdout += `\n[Memory Watcher] Warning: Program exited with ${unfreedHeap.length} unfreed heap allocation(s) (Memory Leak).`;
    }

    return this.getSnapshot();
  }

  private allocStackAddress(): string {
    this.stackAddressCounter -= 4;
    return `0x${this.stackAddressCounter.toString(16)}`;
  }

  private allocHeapAddress(): string {
    this.heapAddressCounter += 16;
    return `0x${this.heapAddressCounter.toString(16)}`;
  }

  private executeFunction(fn: FunctionDeclNode, args: any[]): any {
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

    let returnValue: any = 0;
    try {
      if (fn.body) {
        returnValue = this.executeBlock(fn.body);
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

  private executeBlock(block: BlockStatementNode): any {
    for (const stmt of block.statements) {
      this.checkStepLimit();
      this.currentLine = stmt.line;
      if (this.callStack.length > 0) {
        this.callStack[this.callStack.length - 1].line = stmt.line;
      }
      this.executeStatement(stmt);
    }
  }

  private executeStatement(stmt: ASTNode) {
    switch (stmt.type) {
      case 'BlockStatement':
        this.executeBlock(stmt as BlockStatementNode);
        break;
      case 'VarDecl':
        this.executeVarDecl(stmt as VarDeclNode);
        break;
      case 'IfStatement': {
        const ifStmt = stmt as IfStatementNode;
        const cond = this.evaluateExpression(ifStmt.condition);
        if (Boolean(cond)) {
          this.executeStatement(ifStmt.thenBranch);
        } else if (ifStmt.elseBranch) {
          this.executeStatement(ifStmt.elseBranch);
        }
        break;
      }
      case 'WhileStatement': {
        const whileStmt = stmt as WhileStatementNode;
        while (Boolean(this.evaluateExpression(whileStmt.condition))) {
          this.checkStepLimit();
          this.executeStatement(whileStmt.body);
        }
        break;
      }
      case 'ForStatement': {
        const forStmt = stmt as ForStatementNode;
        if (forStmt.init) this.executeStatement(forStmt.init);
        while (!forStmt.condition || Boolean(this.evaluateExpression(forStmt.condition))) {
          this.checkStepLimit();
          this.executeStatement(forStmt.body);
          if (forStmt.update) this.evaluateExpression(forStmt.update);
        }
        break;
      }
      case 'ReturnStatement': {
        const ret = stmt as ReturnStatementNode;
        const val = ret.value ? this.evaluateExpression(ret.value) : 0;
        throw { __isReturn: true, value: val };
      }
      case 'DeleteExpr': {
        const del = stmt as DeleteExprNode;
        this.executeDelete(del);
        break;
      }
      case 'ExpressionStatement': {
        const expr = stmt as ExpressionStatementNode;
        this.evaluateExpression(expr.expression);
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

          // Check if address is in heap
          if (typeof ptrVal === 'string' && this.heap.has(ptrVal)) {
            const block = this.heap.get(ptrVal)!;
            if (block.freed) {
              throw new Error(`Runtime Error (line ${un.line}): Use-after-free! Pointer accesses freed memory at ${ptrVal}`);
            }
            return Array.isArray(block.value) ? block.value[0] : block.value;
          }

          // Check if address is in stack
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
                variable.value[index] = val;
                return val;
              } else if (typeof variable.value === 'string' && this.heap.has(variable.value)) {
                const block = this.heap.get(variable.value)!;
                if (Array.isArray(block.value)) {
                  if (index < 0 || index >= block.value.length) {
                    throw new Error(`Runtime Error (line ${assign.line}): Array index out of bounds: index ${index} on heap array of size ${block.value.length}`);
                  }
                  block.value[index] = val;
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
            return val;
          }

          const stackVar = this.findVariableByAddress(ptrAddr);
          if (stackVar) {
            stackVar.value = val;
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

        // Built-in functions
        if (call.callee === 'sqrt') return Math.sqrt(evaluatedArgs[0]);
        if (call.callee === 'pow') return Math.pow(evaluatedArgs[0], evaluatedArgs[1]);
        if (call.callee === 'abs') return Math.abs(evaluatedArgs[0]);

        if (fn) {
          return this.executeFunction(fn, evaluatedArgs);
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

        return heapAddr;
      }
      default:
        return 0;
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

  public getSnapshot(): MemorySnapshot {
    const stackFrames: StackFrame[] = this.callStack.map((f) => ({
      functionName: f.functionName,
      line: f.line,
      variables: Array.from(f.environment.values()),
    }));

    // If global variables exist, add them as a virtual base frame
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
      status: this.errorMessage ? 'error' : 'terminated',
      errorMessage: this.errorMessage,
    };
  }
}
