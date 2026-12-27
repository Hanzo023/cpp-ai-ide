import type {
  CompilerDiagnostic,
  DebugFrame,
  DebugVariable,
  ExecutionResult,
  PseudocodeDialectId,
  StepSnapshot,
} from '../types';
import { analyzePseudocode } from './analyzer';
import { parsePseudocode, type ExprNode, type ProgramNode, type StmtNode } from './parser';

export interface PseudoArray {
  kind: 'array';
  lowBound: number;
  items: PseudoValue[];
}

export type PseudoValue = number | string | boolean | PseudoArray;

interface VarEntry {
  key: string;
  displayName: string;
  type: string;
  value: PseudoValue;
  isConst?: boolean;
  isParam?: boolean;
}

interface ExecFrame {
  id: number;
  name: string;
  callSiteLine: number;
  vars: Map<string, VarEntry>;
}

interface SubroutineDef {
  isFunction: boolean;
  name: string;
  params: string[];
  body: StmtNode[];
  line: number;
}

class ReturnSignal {
  public readonly value: PseudoValue | undefined;
  constructor(value?: PseudoValue) {
    this.value = value;
  }
}

class RuntimeHaltError extends Error {
  public readonly line: number;
  public readonly timedOut: boolean;
  constructor(message: string, line: number, timedOut = false) {
    super(message);
    this.line = line;
    this.timedOut = timedOut;
  }
}

function isPseudoArray(val: PseudoValue): val is PseudoArray {
  return typeof val === 'object' && val !== null && val.kind === 'array';
}

function formatPseudoValue(val: PseudoValue): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return Number.isInteger(val) ? String(val) : String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (isPseudoArray(val)) {
    return `[${val.items.map((item) => formatPseudoValue(item)).join(', ')}]`;
  }
  return String(val);
}

function inferTypeName(val: PseudoValue): string {
  if (typeof val === 'number') return Number.isInteger(val) ? 'INTEGER' : 'REAL';
  if (typeof val === 'string') return 'STRING';
  if (typeof val === 'boolean') return 'BOOLEAN';
  if (isPseudoArray(val)) return 'ARRAY';
  return 'VARIANT';
}

function defaultForDeclaredType(typeName: string): PseudoValue {
  const upper = typeName.toUpperCase();
  if (upper === 'INTEGER' || upper === 'ENTIER' || upper === 'INT' || upper === 'REAL' || upper === 'REEL' || upper === 'FLOAT' || upper === 'NUMBER') {
    return 0;
  }
  if (upper === 'BOOLEAN' || upper === 'BOOLEEN' || upper === 'BOOL') {
    return false;
  }
  if (upper === 'STRING' || upper === 'CHAINE' || upper === 'CHAR' || upper === 'CARACTERE') {
    return '';
  }
  return '';
}

function toBoolean(val: PseudoValue): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') return val.length > 0 && val.toUpperCase() !== 'FALSE';
  return val.items.length > 0;
}

function parseStdinLines(stdin?: string): string[] {
  if (!stdin) return [];
  const normalized = stdin.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

class PseudocodeInterpreter {
  private readonly program: ProgramNode;
  private readonly maxSteps: number;
  private readonly stdinQueue: string[];
  private readonly subroutines = new Map<string, SubroutineDef>();
  private readonly frames: ExecFrame[] = [];
  private readonly steps: StepSnapshot[] = [];
  private readonly prevSnapshotValues = new Map<string, string>();
  private nextFrameId = 1;
  private stepCount = 0;
  private stdout = '';

  constructor(program: ProgramNode, stdin?: string, maxSteps = 5000) {
    this.program = program;
    this.stdinQueue = parseStdinLines(stdin);
    this.maxSteps = Math.max(1, maxSteps);
    this.frames.push({
      id: this.nextFrameId++,
      name: program.algorithmName || 'main',
      callSiteLine: 1,
      vars: new Map(),
    });
  }

  public execute(): {
    stdout: string;
    steps: StepSnapshot[];
    error?: { message: string; line: number; timedOut: boolean };
  } {
    // Hoist top-level FUNCTION / PROCEDURE definitions
    for (const stmt of this.program.statements) {
      if (stmt.kind === 'subroutine') {
        this.subroutines.set(stmt.name.toLowerCase(), {
          isFunction: stmt.isFunction,
          name: stmt.name,
          params: stmt.params,
          body: stmt.body,
          line: stmt.line,
        });
      }
    }

    try {
      this.execStatements(this.program.statements);
      return { stdout: this.stdout, steps: this.steps };
    } catch (err) {
      if (err instanceof RuntimeHaltError) {
        return {
          stdout: this.stdout,
          steps: this.steps,
          error: { message: err.message, line: err.line, timedOut: err.timedOut },
        };
      }
      if (err instanceof ReturnSignal) {
        return { stdout: this.stdout, steps: this.steps };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        stdout: this.stdout,
        steps: this.steps,
        error: { message: msg, line: 1, timedOut: false },
      };
    }
  }

  private topFrame(): ExecFrame {
    return this.frames[this.frames.length - 1];
  }

  private globalFrame(): ExecFrame {
    return this.frames[0];
  }

  private lookupVar(name: string): VarEntry | undefined {
    const key = name.toLowerCase();
    const top = this.topFrame();
    const localHit = top.vars.get(key);
    if (localHit) return localHit;
    if (this.frames.length > 1) {
      return this.globalFrame().vars.get(key);
    }
    return undefined;
  }

  private setVar(name: string, value: PseudoValue, declaredType?: string, isConst?: boolean): void {
    const key = name.toLowerCase();
    const top = this.topFrame();
    const existing = top.vars.get(key);
    if (existing) {
      if (existing.isConst) {
        throw new RuntimeHaltError(`Cannot reassign constant '${existing.displayName}'`, 1);
      }
      existing.value = value;
      if (!existing.type || existing.type === 'VARIANT') {
        existing.type = declaredType ?? inferTypeName(value);
      }
      return;
    }

    top.vars.set(key, {
      key,
      displayName: name,
      type: declaredType ?? inferTypeName(value),
      value,
      isConst,
    });
  }

  private tickStep(line: number, explanation: string): void {
    this.stepCount += 1;
    if (this.stepCount > this.maxSteps) {
      throw new RuntimeHaltError(
        `Execution stopped: exceeded maximum step limit (${this.maxSteps}). Possible infinite loop.`,
        line,
        true
      );
    }

    const changedVariables: string[] = [];
    const callStack: DebugFrame[] = [];

    for (let idx = this.frames.length - 1, level = 0; idx >= 0; idx--, level++) {
      const frame = this.frames[idx];
      const isActiveFrame = idx === this.frames.length - 1;
      const args: DebugVariable[] = [];
      const locals: DebugVariable[] = [];

      for (const entry of frame.vars.values()) {
        const snapshotKey = `${frame.id}:${entry.key}`;
        const formatted = formatPseudoValue(entry.value);
        const prev = this.prevSnapshotValues.get(snapshotKey);
        const changed = prev === undefined || prev !== formatted;

        if (changed) {
          this.prevSnapshotValues.set(snapshotKey, formatted);
          if (isActiveFrame) {
            changedVariables.push(entry.displayName);
          }
        }

        const debugVar: DebugVariable = {
          name: entry.displayName,
          type: entry.type,
          value: formatted,
          changed,
          ...(changed && prev !== undefined ? { previousValue: prev } : {}),
        };

        if (entry.isParam) {
          args.push(debugVar);
        } else {
          locals.push(debugVar);
        }
      }

      callStack.push({
        level,
        functionName: frame.name,
        line: isActiveFrame ? line : frame.callSiteLine,
        arguments: args,
        locals,
      });
    }

    this.steps.push({
      stepIndex: this.steps.length,
      line,
      callStack,
      heap: [],
      stdoutSoFar: this.stdout,
      changedVariables,
      explanation,
    });
  }

  private execStatements(stmts: StmtNode[]): void {
    for (const stmt of stmts) {
      this.execStatement(stmt);
    }
  }

  private execStatement(stmt: StmtNode): void {
    switch (stmt.kind) {
      case 'subroutine':
        // Hoisted before execution starts
        return;

      case 'declare': {
        for (const name of stmt.names) {
          if (stmt.arrayBounds) {
            const { low, high } = stmt.arrayBounds;
            const len = Math.max(0, high - low + 1);
            const innerMatch = stmt.varType.match(/^ARRAY<(.+)>$/);
            const elemDefault = defaultForDeclaredType(innerMatch ? innerMatch[1] : 'INTEGER');
            const items = Array.from({ length: len }, () => elemDefault);
            this.setVar(name, { kind: 'array', lowBound: low, items }, stmt.varType);
          } else {
            this.setVar(name, defaultForDeclaredType(stmt.varType), stmt.varType);
          }
        }
        this.tickStep(stmt.line, `Declared ${stmt.names.join(', ')} : ${stmt.varType}`);
        return;
      }

      case 'const': {
        const val = this.evalExpr(stmt.value);
        this.setVar(stmt.name, val, inferTypeName(val), true);
        this.tickStep(stmt.line, `Defined constant ${stmt.name} = ${formatPseudoValue(val)}`);
        return;
      }

      case 'assign': {
        const val = this.evalExpr(stmt.value);
        if (stmt.index) {
          const idxRaw = this.evalExpr(stmt.index);
          const idx = Math.trunc(Number(idxRaw));
          if (!Number.isFinite(idx)) {
            throw new RuntimeHaltError(`Invalid array index '${formatPseudoValue(idxRaw)}'`, stmt.line);
          }
          let arrEntry = this.lookupVar(stmt.target);
          if (!arrEntry) {
            const created: PseudoArray = { kind: 'array', lowBound: 0, items: [] };
            this.setVar(stmt.target, created, 'ARRAY');
            arrEntry = this.lookupVar(stmt.target)!;
          }
          if (!isPseudoArray(arrEntry.value)) {
            throw new RuntimeHaltError(`Variable '${stmt.target}' is not an array`, stmt.line);
          }
          const offset = idx - arrEntry.value.lowBound;
          if (offset < 0) {
            throw new RuntimeHaltError(
              `Array index ${idx} out of bounds for '${stmt.target}' (lower bound ${arrEntry.value.lowBound})`,
              stmt.line
            );
          }
          while (arrEntry.value.items.length <= offset) {
            arrEntry.value.items.push(0);
          }
          arrEntry.value.items[offset] = val;
          this.tickStep(stmt.line, `Set ${stmt.target}[${idx}] = ${formatPseudoValue(val)}`);
        } else {
          const existing = this.topFrame().vars.get(stmt.target.toLowerCase());
          if (existing?.isConst) {
            throw new RuntimeHaltError(`Cannot reassign constant '${existing.displayName}'`, stmt.line);
          }
          this.setVar(stmt.target, val);
          this.tickStep(stmt.line, `Assigned ${stmt.target} = ${formatPseudoValue(val)}`);
        }
        return;
      }

      case 'output': {
        const rendered = stmt.args.map((arg) => formatPseudoValue(this.evalExpr(arg))).join('');
        this.stdout += `${rendered}\n`;
        this.tickStep(stmt.line, `Output: ${rendered}`);
        return;
      }

      case 'input': {
        for (const target of stmt.targets) {
          const val = this.readNextStdinValue(target.name, stmt.line);
          if (target.index) {
            const idx = Math.trunc(Number(this.evalExpr(target.index)));
            const arrEntry = this.lookupVar(target.name);
            if (!arrEntry || !isPseudoArray(arrEntry.value)) {
              throw new RuntimeHaltError(`Variable '${target.name}' is not an array`, stmt.line);
            }
            const offset = idx - arrEntry.value.lowBound;
            if (offset < 0 || offset >= arrEntry.value.items.length) {
              throw new RuntimeHaltError(`Array index ${idx} out of bounds for '${target.name}'`, stmt.line);
            }
            arrEntry.value.items[offset] = val;
          } else {
            this.setVar(target.name, val);
          }
        }
        this.tickStep(
          stmt.line,
          `Read input into ${stmt.targets.map((t) => t.name).join(', ')}`
        );
        return;
      }

      case 'if': {
        const cond = toBoolean(this.evalExpr(stmt.condition));
        this.tickStep(stmt.line, `IF condition evaluated to ${cond ? 'TRUE' : 'FALSE'}`);
        if (cond) {
          this.execStatements(stmt.thenBody);
          return;
        }
        for (const branch of stmt.elseIfs) {
          const bCond = toBoolean(this.evalExpr(branch.condition));
          this.tickStep(branch.line, `ELSE IF condition evaluated to ${bCond ? 'TRUE' : 'FALSE'}`);
          if (bCond) {
            this.execStatements(branch.body);
            return;
          }
        }
        if (stmt.elseBody.length > 0) {
          this.execStatements(stmt.elseBody);
        }
        return;
      }

      case 'for': {
        const startVal = Number(this.evalExpr(stmt.start));
        const endVal = Number(this.evalExpr(stmt.end));
        const stepVal = stmt.step ? Number(this.evalExpr(stmt.step)) : 1;

        if (!Number.isFinite(startVal) || !Number.isFinite(endVal) || !Number.isFinite(stepVal)) {
          throw new RuntimeHaltError('FOR loop bounds and step must be numeric', stmt.line);
        }
        if (stepVal === 0) {
          throw new RuntimeHaltError('FOR loop STEP cannot be 0', stmt.line);
        }

        for (
          let cur = startVal;
          stepVal > 0 ? cur <= endVal : cur >= endVal;
          cur += stepVal
        ) {
          this.setVar(stmt.variable, cur, Number.isInteger(cur) ? 'INTEGER' : 'REAL');
          this.tickStep(stmt.line, `FOR ${stmt.variable} = ${cur}`);
          this.execStatements(stmt.body);
        }
        return;
      }

      case 'while': {
        while (true) {
          const cond = toBoolean(this.evalExpr(stmt.condition));
          this.tickStep(stmt.line, `WHILE condition is ${cond ? 'TRUE' : 'FALSE'}`);
          if (!cond) break;
          this.execStatements(stmt.body);
        }
        return;
      }

      case 'repeat_until': {
        while (true) {
          this.execStatements(stmt.body);
          const cond = toBoolean(this.evalExpr(stmt.condition));
          this.tickStep(stmt.line, `UNTIL condition is ${cond ? 'TRUE' : 'FALSE'}`);
          if (cond) break;
        }
        return;
      }

      case 'repeat_times': {
        const count = Math.trunc(Number(this.evalExpr(stmt.count)));
        if (!Number.isFinite(count) || count < 0) {
          throw new RuntimeHaltError('REPEAT count must be a non-negative integer', stmt.line);
        }
        for (let iter = 0; iter < count; iter++) {
          this.tickStep(stmt.line, `REPEAT iteration ${iter + 1} of ${count}`);
          this.execStatements(stmt.body);
        }
        return;
      }

      case 'call_stmt': {
        this.invokeCallable(stmt.callee, stmt.args, stmt.line);
        return;
      }

      case 'return': {
        const val = stmt.value ? this.evalExpr(stmt.value) : undefined;
        this.tickStep(
          stmt.line,
          val !== undefined ? `Return ${formatPseudoValue(val)}` : 'Return from subroutine'
        );
        throw new ReturnSignal(val);
      }
    }
  }

  private readNextStdinValue(varName: string, line: number): PseudoValue {
    if (this.stdinQueue.length === 0) {
      throw new RuntimeHaltError(
        `Runtime error on line ${line}: End of input reached while reading '${varName}'. Provide input via stdin.`,
        line
      );
    }

    const raw = this.stdinQueue.shift() ?? '';
    const existing = this.lookupVar(varName);
    const declaredType = existing?.type.toUpperCase() ?? '';

    // Respect explicit STRING/CHAR declaration
    if (
      declaredType === 'STRING' ||
      declaredType === 'CHAINE' ||
      declaredType === 'CHAR' ||
      declaredType === 'CARACTERE'
    ) {
      return raw;
    }

    const trimmed = raw.trim();
    if (trimmed !== '' && /^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }
    if (trimmed.toUpperCase() === 'TRUE' || trimmed.toUpperCase() === 'VRAI') {
      return true;
    }
    if (trimmed.toUpperCase() === 'FALSE' || trimmed.toUpperCase() === 'FAUX') {
      return false;
    }

    return raw;
  }

  private interpolateString(template: string, line: number): string {
    return template.replace(/\{([^{}]+)\}/g, (full, innerRaw: string) => {
      const inner = innerRaw.trim();
      if (!inner) return full;

      // Support `{varName}` and `{arrName[idx]}` interpolation
      const arrMatch = inner.match(/^([A-Za-z_\u00C0-\u024F][A-Za-z0-9_\u00C0-\u024F]*)\[([^\]]+)\]$/);
      if (arrMatch) {
        const arrEntry = this.lookupVar(arrMatch[1]);
        if (!arrEntry || !isPseudoArray(arrEntry.value)) {
          return full;
        }
        const idxText = arrMatch[2].trim();
        let idxNum: number;
        if (/^-?\d+$/.test(idxText)) {
          idxNum = Number(idxText);
        } else {
          const idxEntry = this.lookupVar(idxText);
          if (!idxEntry) return full;
          idxNum = Math.trunc(Number(idxEntry.value));
        }
        const offset = idxNum - arrEntry.value.lowBound;
        if (offset < 0 || offset >= arrEntry.value.items.length) {
          throw new RuntimeHaltError(`Array index ${idxNum} out of bounds in interpolation '${inner}'`, line);
        }
        return formatPseudoValue(arrEntry.value.items[offset]);
      }

      if (/^[A-Za-z_\u00C0-\u024F][A-Za-z0-9_\u00C0-\u024F]*$/.test(inner)) {
        const entry = this.lookupVar(inner);
        if (!entry) return full;
        return formatPseudoValue(entry.value);
      }

      return full;
    });
  }

  private evalExpr(expr: ExprNode): PseudoValue {
    switch (expr.kind) {
      case 'number':
        return expr.value;
      case 'boolean':
        return expr.value;
      case 'string':
        return this.interpolateString(expr.value, expr.line);
      case 'array_literal':
        return {
          kind: 'array',
          lowBound: 0,
          items: expr.elements.map((el) => this.evalExpr(el)),
        };
      case 'input_expr':
        return this.readNextStdinValue('INPUT()', expr.line);
      case 'ident': {
        const entry = this.lookupVar(expr.name);
        if (!entry) {
          throw new RuntimeHaltError(`Undefined variable '${expr.name}'`, expr.line);
        }
        return entry.value;
      }
      case 'index': {
        const entry = this.lookupVar(expr.target);
        if (!entry) {
          throw new RuntimeHaltError(`Undefined array '${expr.target}'`, expr.line);
        }
        const idx = Math.trunc(Number(this.evalExpr(expr.index)));
        if (typeof entry.value === 'string') {
          if (idx < 0 || idx >= entry.value.length) {
            throw new RuntimeHaltError(`String index ${idx} out of bounds for '${expr.target}'`, expr.line);
          }
          return entry.value[idx];
        }
        if (!isPseudoArray(entry.value)) {
          throw new RuntimeHaltError(`Variable '${expr.target}' is not indexable`, expr.line);
        }
        const offset = idx - entry.value.lowBound;
        if (offset < 0 || offset >= entry.value.items.length) {
          throw new RuntimeHaltError(`Array index ${idx} out of bounds for '${expr.target}'`, expr.line);
        }
        return entry.value.items[offset];
      }
      case 'call':
        return this.invokeCallable(expr.callee, expr.args, expr.line);
      case 'unary': {
        const val = this.evalExpr(expr.operand);
        if (expr.op === 'NOT') return !toBoolean(val);
        if (expr.op === '-') return -Number(val);
        return +Number(val);
      }
      case 'binary': {
        if (expr.op === 'AND') {
          return toBoolean(this.evalExpr(expr.left)) && toBoolean(this.evalExpr(expr.right));
        }
        if (expr.op === 'OR') {
          return toBoolean(this.evalExpr(expr.left)) || toBoolean(this.evalExpr(expr.right));
        }

        const left = this.evalExpr(expr.left);
        const right = this.evalExpr(expr.right);

        switch (expr.op) {
          case '+':
            if (typeof left === 'string' || typeof right === 'string') {
              return `${formatPseudoValue(left)}${formatPseudoValue(right)}`;
            }
            return Number(left) + Number(right);
          case '-':
            return Number(left) - Number(right);
          case '*':
            return Number(left) * Number(right);
          case '/': {
            const denom = Number(right);
            if (denom === 0) throw new RuntimeHaltError('Division by zero', expr.line);
            return Number(left) / denom;
          }
          case 'DIV': {
            const denom = Number(right);
            if (denom === 0) throw new RuntimeHaltError('Integer division (DIV) by zero', expr.line);
            return Math.trunc(Number(left) / denom);
          }
          case 'MOD': {
            const denom = Number(right);
            if (denom === 0) throw new RuntimeHaltError('Modulo (MOD) by zero', expr.line);
            return Number(left) % denom;
          }
          case '^':
            return Math.pow(Number(left), Number(right));
          case '==':
            if (isPseudoArray(left) || isPseudoArray(right)) {
              return formatPseudoValue(left) === formatPseudoValue(right);
            }
            return left === right;
          case '!=':
            if (isPseudoArray(left) || isPseudoArray(right)) {
              return formatPseudoValue(left) !== formatPseudoValue(right);
            }
            return left !== right;
          case '<':
          case '<=':
          case '>':
          case '>=': {
            if (isPseudoArray(left) || isPseudoArray(right)) {
              throw new RuntimeHaltError(`Cannot compare arrays with '${expr.op}'`, expr.line);
            }
            const l = typeof left === 'string' && typeof right === 'string' ? left : Number(left);
            const r = typeof left === 'string' && typeof right === 'string' ? right : Number(right);
            if (expr.op === '<') return l < r;
            if (expr.op === '<=') return l <= r;
            if (expr.op === '>') return l > r;
            return l >= r;
          }
          default:
            throw new RuntimeHaltError(`Unsupported operator '${expr.op}'`, expr.line);
        }
      }
    }
  }

  private invokeCallable(callee: string, argExprs: ExprNode[], line: number): PseudoValue {
    const key = callee.toLowerCase();
    const args = argExprs.map((a) => this.evalExpr(a));

    // Built-in functions
    const builtin = this.tryCallBuiltin(key, args, line);
    if (builtin !== undefined) {
      return builtin;
    }

    const sub = this.subroutines.get(key);
    if (!sub) {
      throw new RuntimeHaltError(`Undefined function or procedure '${callee}'`, line);
    }

    if (this.frames.length >= 128) {
      throw new RuntimeHaltError(`Maximum call stack depth (128) exceeded calling '${sub.name}'`, line);
    }

    const vars = new Map<string, VarEntry>();
    for (let i = 0; i < sub.params.length; i++) {
      const pName = sub.params[i];
      const pVal = i < args.length ? args[i] : 0;
      vars.set(pName.toLowerCase(), {
        key: pName.toLowerCase(),
        displayName: pName,
        type: inferTypeName(pVal),
        value: pVal,
        isParam: true,
      });
    }

    // Record caller line on current frame before pushing new frame
    this.topFrame().callSiteLine = line;
    this.frames.push({
      id: this.nextFrameId++,
      name: sub.name,
      callSiteLine: sub.line,
      vars,
    });

    this.tickStep(sub.line, `Called ${sub.name}(${args.map((a) => formatPseudoValue(a)).join(', ')})`);

    let returnVal: PseudoValue = 0;
    try {
      this.execStatements(sub.body);
    } catch (signal) {
      if (signal instanceof ReturnSignal) {
        if (signal.value !== undefined) {
          returnVal = signal.value;
        }
      } else {
        this.frames.pop();
        throw signal;
      }
    }

    this.frames.pop();
    this.tickStep(line, `Returned from ${sub.name} -> ${formatPseudoValue(returnVal)}`);
    return returnVal;
  }

  private tryCallBuiltin(key: string, args: PseudoValue[], line: number): PseudoValue | undefined {
    switch (key) {
      case 'length':
      case 'len':
      case 'longueur': {
        const target = args[0] ?? '';
        if (isPseudoArray(target)) return target.items.length;
        return String(target).length;
      }
      case 'ucase':
      case 'upper':
      case 'majuscule':
        return String(args[0] ?? '').toUpperCase();
      case 'lcase':
      case 'lower':
      case 'minuscule':
        return String(args[0] ?? '').toLowerCase();
      case 'substring': {
        const str = String(args[0] ?? '');
        const start = Math.trunc(Number(args[1] ?? 0));
        const count = args[2] !== undefined ? Math.trunc(Number(args[2])) : str.length;
        return str.slice(Math.max(0, start), Math.max(0, start + count));
      }
      case 'mid': {
        const str = String(args[0] ?? '');
        const start = Math.max(1, Math.trunc(Number(args[1] ?? 1)));
        const count = args[2] !== undefined ? Math.trunc(Number(args[2])) : str.length;
        return str.slice(start - 1, start - 1 + Math.max(0, count));
      }
      case 'int':
      case 'ent':
        return Math.trunc(Number(args[0] ?? 0));
      case 'real':
      case 'float':
      case 'num':
        return Number(args[0] ?? 0);
      case 'str':
      case 'string':
        return formatPseudoValue(args[0] ?? '');
      case 'abs':
        return Math.abs(Number(args[0] ?? 0));
      case 'sqrt':
      case 'racine':
        return Math.sqrt(Number(args[0] ?? 0));
      case 'round':
      case 'arrondi':
        return Math.round(Number(args[0] ?? 0));
      case 'floor':
        return Math.floor(Number(args[0] ?? 0));
      case 'ceil':
        return Math.ceil(Number(args[0] ?? 0));
      case 'pow':
        return Math.pow(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case 'mod': {
        const denom = Number(args[1] ?? 1);
        if (denom === 0) throw new RuntimeHaltError('MOD by zero', line);
        return Number(args[0] ?? 0) % denom;
      }
      case 'div': {
        const denom = Number(args[1] ?? 1);
        if (denom === 0) throw new RuntimeHaltError('DIV by zero', line);
        return Math.trunc(Number(args[0] ?? 0) / denom);
      }
      case 'max':
        return args.length > 0 ? Math.max(...args.map((v) => Number(v))) : 0;
      case 'min':
        return args.length > 0 ? Math.min(...args.map((v) => Number(v))) : 0;
      case 'random':
      case 'aleatoire': {
        const n = Number(args[0] ?? 1);
        return Math.floor(Math.random() * n);
      }
      default:
        return undefined;
    }
  }
}

export function checkPseudocodeSyntax(
  code: string,
  dialect: PseudocodeDialectId = 'universal'
): CompilerDiagnostic[] {
  const { program, diagnostics } = parsePseudocode(code, dialect);
  // Only run semantic static analysis when the AST parsed cleanly (or keep parse errors prominent)
  if (diagnostics.some((d) => d.severity === 'error')) {
    return diagnostics;
  }
  return [...diagnostics, ...analyzePseudocode(program, code)];
}

export function runPseudocode(
  code: string,
  opts?: { dialect?: PseudocodeDialectId; stdin?: string; maxSteps?: number }
): ExecutionResult {
  const startMs = Date.now();
  const dialect = opts?.dialect ?? 'universal';
  const { program, diagnostics } = parsePseudocode(code, dialect);

  if (diagnostics.some((d) => d.severity === 'error')) {
    const stderr = diagnostics.map((d) => `Line ${d.line}:${d.column} — ${d.message}`).join('\n');
    return {
      success: false,
      stdout: '',
      stderr,
      exitCode: 1,
      executionTimeMs: Date.now() - startMs,
      diagnostics,
      steps: [],
      language: 'pseudocode',
      engine: 'pseudocode',
    };
  }

  const interpreter = new PseudocodeInterpreter(program, opts?.stdin, opts?.maxSteps ?? 5000);
  const res = interpreter.execute();

  if (res.error) {
    const runtimeDiag: CompilerDiagnostic = {
      severity: 'error',
      source: 'pseudocode',
      ruleId: res.error.timedOut ? 'pseudocode/step-limit' : 'pseudocode/runtime-error',
      message: res.error.message,
      line: res.error.line,
      column: 1,
    };
    return {
      success: false,
      stdout: res.stdout,
      stderr: res.error.message,
      exitCode: 1,
      executionTimeMs: Date.now() - startMs,
      timedOut: res.error.timedOut || undefined,
      diagnostics: [runtimeDiag],
      steps: res.steps,
      language: 'pseudocode',
      engine: 'pseudocode',
    };
  }

  return {
    success: true,
    stdout: res.stdout,
    stderr: '',
    exitCode: 0,
    executionTimeMs: Date.now() - startMs,
    diagnostics: [],
    steps: res.steps,
    language: 'pseudocode',
    engine: 'pseudocode',
  };
}
