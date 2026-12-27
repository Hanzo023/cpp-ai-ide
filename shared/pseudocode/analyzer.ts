import type { CompilerDiagnostic } from '../types';
import type { ExprNode, ProgramNode, StmtNode } from './parser';

type StaticType = 'INTEGER' | 'REAL' | 'STRING' | 'BOOLEAN' | 'ARRAY' | 'UNKNOWN';

interface VarInfo {
  name: string;
  key: string;
  declaredLine: number;
  declaredType: StaticType;
  initialized: boolean;
  used: boolean;
  isConst: boolean;
  isParam: boolean;
  isLoopVar: boolean;
}

interface SubInfo {
  name: string;
  key: string;
  line: number;
  isFunction: boolean;
}

const STRING_INTERPOLATION_RE = /\{([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?\}/g;

const BUILTIN_FUNCTIONS = new Set([
  'length',
  'len',
  'longueur',
  'upper',
  'ucase',
  'lower',
  'lcase',
  'substring',
  'mid',
  'left',
  'right',
  'int',
  'round',
  'floor',
  'ceil',
  'abs',
  'sqrt',
  'pow',
  'mod',
  'div',
  'max',
  'min',
  'random',
  'aleatoire',
  'str',
  'num',
  'real',
  'char',
  'chr',
  'asc',
]);

function normalizeDeclaredType(raw: string): StaticType {
  const upper = raw.toUpperCase().trim();
  if (upper.startsWith('ARRAY') || upper.startsWith('TABLEAU')) return 'ARRAY';
  if (upper === 'INTEGER' || upper === 'ENTIER' || upper === 'INT') return 'INTEGER';
  if (upper === 'REAL' || upper === 'REEL' || upper === 'FLOAT' || upper === 'DOUBLE' || upper === 'NUMBER') {
    return 'REAL';
  }
  if (upper === 'STRING' || upper === 'CHAINE' || upper === 'CHAR' || upper === 'CARACTERE') {
    return 'STRING';
  }
  if (upper === 'BOOLEAN' || upper === 'BOOLEEN' || upper === 'BOOL') return 'BOOLEAN';
  return 'UNKNOWN';
}

function isNumericType(t: StaticType): boolean {
  return t === 'INTEGER' || t === 'REAL';
}

function isTypeCompatible(declared: StaticType, assigned: StaticType): boolean {
  if (declared === 'UNKNOWN' || assigned === 'UNKNOWN') return true;
  if (declared === assigned) return true;
  // Allowing INTEGER -> REAL widening is standard across all pseudocode dialects
  if (declared === 'REAL' && assigned === 'INTEGER') return true;
  return false;
}

function inferExprType(
  expr: ExprNode,
  lookup: (name: string) => VarInfo | undefined
): StaticType {
  switch (expr.kind) {
    case 'number':
      return Number.isInteger(expr.value) ? 'INTEGER' : 'REAL';
    case 'string':
      return 'STRING';
    case 'boolean':
      return 'BOOLEAN';
    case 'array_literal':
      return 'ARRAY';
    case 'input_expr':
      return 'UNKNOWN';
    case 'ident': {
      const info = lookup(expr.name);
      return info?.declaredType ?? 'UNKNOWN';
    }
    case 'index':
      // Indexing an array yields an element of unknown static type
      return 'UNKNOWN';
    case 'call': {
      const fn = expr.callee.toLowerCase();
      if (fn === 'length' || fn === 'len' || fn === 'longueur' || fn === 'int' || fn === 'floor' || fn === 'ceil' || fn === 'div' || fn === 'mod' || fn === 'asc') {
        return 'INTEGER';
      }
      if (fn === 'sqrt' || fn === 'pow' || fn === 'real' || fn === 'round') {
        return 'REAL';
      }
      if (fn === 'upper' || fn === 'ucase' || fn === 'lower' || fn === 'lcase' || fn === 'substring' || fn === 'mid' || fn === 'left' || fn === 'right' || fn === 'str' || fn === 'char' || fn === 'chr') {
        return 'STRING';
      }
      return 'UNKNOWN';
    }
    case 'unary':
      if (expr.op === 'NOT') return 'BOOLEAN';
      return inferExprType(expr.operand, lookup);
    case 'binary': {
      const op = expr.op.toUpperCase();
      if (['AND', 'OR', 'ET', 'OU', '=', '==', '!=', '<>', '<', '<=', '>', '>='].includes(op)) {
        return 'BOOLEAN';
      }
      const leftType = inferExprType(expr.left, lookup);
      const rightType = inferExprType(expr.right, lookup);
      if (op === '+' && (leftType === 'STRING' || rightType === 'STRING')) {
        return 'STRING';
      }
      if (op === '&' || op === 'CONCAT') {
        return 'STRING';
      }
      if (op === '/' || op === '^') {
        return 'REAL';
      }
      if (isNumericType(leftType) && isNumericType(rightType)) {
        return leftType === 'REAL' || rightType === 'REAL' ? 'REAL' : 'INTEGER';
      }
      return 'UNKNOWN';
    }
  }
}

/**
 * Offline static analyzer for parsed Universal Pseudocode ASTs.
 * Detects:
 * - Uninitialized variable reads (`pseudocode/uninitialized-variable`)
 * - Unused declarations (`pseudocode/unused-variable`)
 * - Duplicate subroutine/label/variable declarations (`pseudocode/duplicate-label`, `pseudocode/duplicate-declaration`)
 * - Assignment type mismatches (`pseudocode/type-mismatch`)
 */
export function analyzePseudocode(
  program: ProgramNode,
  source?: string
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  const globalVars = new Map<string, VarInfo>();
  const subroutines = new Map<string, SubInfo>();

  const makeDiag = (
    severity: CompilerDiagnostic['severity'],
    ruleId: string,
    message: string,
    line: number
  ): void => {
    diagnostics.push({
      severity,
      source: 'pseudocode',
      ruleId,
      message,
      line: Math.max(1, line),
      column: 1,
    });
  };

  // Detect duplicate raw labels like `labelName:` outside comments/strings when source text is provided
  if (source) {
    const seenLabels = new Map<string, number>();
    const lines = source.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const stripped = lines[i].replace(/\/\/.*$/, '').trim();
      const labelMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*:$/.exec(stripped);
      if (!labelMatch) continue;
      const upper = labelMatch[1].toUpperCase();
      // Ignore section header keywords such as `VARIABLES:`
      if (['VARIABLES', 'VAR', 'BEGIN', 'START', 'DEBUT', 'ELSE', 'SINON', 'FIN', 'END'].includes(upper)) {
        continue;
      }
      const key = labelMatch[1].toLowerCase();
      const prevLine = seenLabels.get(key);
      if (prevLine !== undefined) {
        makeDiag(
          'error',
          'pseudocode/duplicate-label',
          `Duplicate label '${labelMatch[1]}' (already defined on line ${prevLine}).`,
          i + 1
        );
      } else {
        seenLabels.set(key, i + 1);
      }
    }
  }

  // First pass: collect top-level subroutines and flag duplicate names
  for (const stmt of program.statements) {
    if (stmt.kind !== 'subroutine') continue;
    const key = stmt.name.toLowerCase();
    const existing = subroutines.get(key);
    if (existing) {
      makeDiag(
        'error',
        'pseudocode/duplicate-label',
        `Duplicate ${stmt.isFunction ? 'function' : 'procedure'} '${stmt.name}' (already defined on line ${existing.line}).`,
        stmt.line
      );
    } else {
      subroutines.set(key, {
        name: stmt.name,
        key,
        line: stmt.line,
        isFunction: stmt.isFunction,
      });
    }
  }

  const cloneScope = (scope: Map<string, VarInfo>): Map<string, VarInfo> => {
    const next = new Map<string, VarInfo>();
    for (const [k, v] of scope) {
      next.set(k, { ...v });
    }
    return next;
  };

  const mergeUsage = (target: Map<string, VarInfo>, branch: Map<string, VarInfo>): void => {
    for (const [k, v] of branch) {
      const existing = target.get(k);
      if (existing && v.used) {
        existing.used = true;
      }
    }
  };

  const createLookup = (localScope: Map<string, VarInfo>) => (name: string): VarInfo | undefined => {
    const key = name.toLowerCase();
    return localScope.get(key) ?? (localScope !== globalVars ? globalVars.get(key) : undefined);
  };

  const checkExpr = (expr: ExprNode, scope: Map<string, VarInfo>, inOutput = false): void => {
    const lookup = createLookup(scope);
    switch (expr.kind) {
      case 'string': {
        STRING_INTERPOLATION_RE.lastIndex = 0;
        let match = STRING_INTERPOLATION_RE.exec(expr.value);
        while (match !== null) {
          const varName = match[1];
          const info = lookup(varName);
          if (info) {
            info.used = true;
            if (!info.initialized) {
              makeDiag(
                'warning',
                'pseudocode/uninitialized-variable',
                `Variable '${info.name}' is read before being assigned a value.`,
                expr.line
              );
              // Suppress repeat warnings for the same variable
              info.initialized = true;
            }
          }
          match = STRING_INTERPOLATION_RE.exec(expr.value);
        }
        return;
      }
      case 'ident': {
        const info = lookup(expr.name);
        if (info) {
          info.used = true;
          if (!info.initialized && !inOutput) {
            makeDiag(
              'warning',
              'pseudocode/uninitialized-variable',
              `Variable '${info.name}' is read before being assigned a value.`,
              expr.line
            );
            info.initialized = true;
          } else if (!info.initialized && inOutput) {
            makeDiag(
              'warning',
              'pseudocode/uninitialized-variable',
              `Variable '${info.name}' is output before being assigned a value.`,
              expr.line
            );
            info.initialized = true;
          }
        }
        return;
      }
      case 'index': {
        const info = lookup(expr.target);
        if (info) {
          info.used = true;
        }
        checkExpr(expr.index, scope);
        return;
      }
      case 'array_literal':
        for (const el of expr.elements) checkExpr(el, scope);
        return;
      case 'unary':
        checkExpr(expr.operand, scope);
        return;
      case 'binary':
        checkExpr(expr.left, scope);
        checkExpr(expr.right, scope);
        return;
      case 'call':
        if (!BUILTIN_FUNCTIONS.has(expr.callee.toLowerCase()) && !subroutines.has(expr.callee.toLowerCase())) {
          // Unknown external helper calls are not errors in pseudocode, so only check args
        }
        for (const arg of expr.args) checkExpr(arg, scope);
        return;
      case 'number':
      case 'boolean':
      case 'input_expr':
        return;
    }
  };

  const checkBlock = (stmts: StmtNode[], scope: Map<string, VarInfo>): void => {
    const lookup = createLookup(scope);

    for (const stmt of stmts) {
      switch (stmt.kind) {
        case 'declare': {
          const declaredType = normalizeDeclaredType(stmt.varType);
          for (const rawName of stmt.names) {
            const key = rawName.toLowerCase();
            const existing = scope.get(key);
            if (existing) {
              makeDiag(
                'warning',
                'pseudocode/duplicate-declaration',
                `Variable '${rawName}' is already declared on line ${existing.declaredLine}.`,
                stmt.line
              );
              continue;
            }
            scope.set(key, {
              name: rawName,
              key,
              declaredLine: stmt.line,
              declaredType,
              initialized: declaredType === 'ARRAY' || Boolean(stmt.arrayBounds),
              used: false,
              isConst: false,
              isParam: false,
              isLoopVar: false,
            });
          }
          break;
        }
        case 'const': {
          checkExpr(stmt.value, scope);
          const key = stmt.name.toLowerCase();
          const existing = scope.get(key);
          if (existing) {
            makeDiag(
              'warning',
              'pseudocode/duplicate-declaration',
              `Constant '${stmt.name}' conflicts with declaration on line ${existing.declaredLine}.`,
              stmt.line
            );
            continue;
          }
          const inferred = inferExprType(stmt.value, lookup);
          scope.set(key, {
            name: stmt.name,
            key,
            declaredLine: stmt.line,
            declaredType: inferred,
            initialized: true,
            used: false,
            isConst: true,
            isParam: false,
            isLoopVar: false,
          });
          break;
        }
        case 'assign': {
          checkExpr(stmt.value, scope);
          if (stmt.index) {
            checkExpr(stmt.index, scope);
          }
          const key = stmt.target.toLowerCase();
          const info = lookup(stmt.target);
          if (info) {
            if (info.isConst) {
              makeDiag(
                'error',
                'pseudocode/const-reassign',
                `Cannot reassign constant '${info.name}'.`,
                stmt.line
              );
            }
            if (!stmt.index) {
              const assignedType = inferExprType(stmt.value, lookup);
              if (!isTypeCompatible(info.declaredType, assignedType)) {
                makeDiag(
                  'warning',
                  'pseudocode/type-mismatch',
                  `Type mismatch assigning ${assignedType} value to '${info.name}' declared as ${info.declaredType}.`,
                  stmt.line
                );
              }
              if (info.declaredType === 'UNKNOWN' && assignedType !== 'UNKNOWN') {
                info.declaredType = assignedType;
              }
              info.initialized = true;
            } else {
              info.used = true;
              info.initialized = true;
            }
          } else {
            // Implicit variable creation (supported across universal/textbook/IB dialects)
            const inferred = inferExprType(stmt.value, lookup);
            scope.set(key, {
              name: stmt.target,
              key,
              declaredLine: stmt.line,
              declaredType: stmt.index ? 'ARRAY' : inferred,
              initialized: true,
              used: false,
              isConst: false,
              isParam: false,
              isLoopVar: false,
            });
          }
          break;
        }
        case 'input': {
          for (const target of stmt.targets) {
            if (target.index) checkExpr(target.index, scope);
            const key = target.name.toLowerCase();
            const info = lookup(target.name);
            if (info) {
              info.initialized = true;
              if (target.index) info.used = true;
            } else {
              scope.set(key, {
                name: target.name,
                key,
                declaredLine: stmt.line,
                declaredType: target.index ? 'ARRAY' : 'UNKNOWN',
                initialized: true,
                used: false,
                isConst: false,
                isParam: false,
                isLoopVar: false,
              });
            }
          }
          break;
        }
        case 'output': {
          for (const arg of stmt.args) {
            checkExpr(arg, scope, true);
          }
          break;
        }
        case 'if': {
          checkExpr(stmt.condition, scope);
          const branches: Map<string, VarInfo>[] = [];

          const thenScope = cloneScope(scope);
          checkBlock(stmt.thenBody, thenScope);
          mergeUsage(scope, thenScope);
          branches.push(thenScope);

          for (const ei of stmt.elseIfs) {
            checkExpr(ei.condition, scope);
            const eiScope = cloneScope(scope);
            checkBlock(ei.body, eiScope);
            mergeUsage(scope, eiScope);
            branches.push(eiScope);
          }

          if (stmt.elseBody.length > 0) {
            const elseScope = cloneScope(scope);
            checkBlock(stmt.elseBody, elseScope);
            mergeUsage(scope, elseScope);
            branches.push(elseScope);
          }

          // Mark a variable initialized in the outer scope if every branch (including ELSE) initialized it
          if (stmt.elseBody.length > 0) {
            for (const [k, outerVar] of scope) {
              if (!outerVar.initialized && branches.every((b) => b.get(k)?.initialized)) {
                outerVar.initialized = true;
              }
            }
          }
          break;
        }
        case 'for': {
          checkExpr(stmt.start, scope);
          checkExpr(stmt.end, scope);
          if (stmt.step) checkExpr(stmt.step, scope);
          const key = stmt.variable.toLowerCase();
          const existing = lookup(stmt.variable);
          if (existing) {
            existing.initialized = true;
            existing.used = true;
          } else {
            scope.set(key, {
              name: stmt.variable,
              key,
              declaredLine: stmt.line,
              declaredType: 'INTEGER',
              initialized: true,
              used: true,
              isConst: false,
              isParam: false,
              isLoopVar: true,
            });
          }
          checkBlock(stmt.body, scope);
          break;
        }
        case 'while': {
          checkExpr(stmt.condition, scope);
          const bodyScope = cloneScope(scope);
          checkBlock(stmt.body, bodyScope);
          mergeUsage(scope, bodyScope);
          break;
        }
        case 'repeat_until': {
          checkBlock(stmt.body, scope);
          checkExpr(stmt.condition, scope);
          break;
        }
        case 'repeat_times': {
          checkExpr(stmt.count, scope);
          const bodyScope = cloneScope(scope);
          checkBlock(stmt.body, bodyScope);
          mergeUsage(scope, bodyScope);
          break;
        }
        case 'return': {
          if (stmt.value) checkExpr(stmt.value, scope);
          break;
        }
        case 'call_stmt': {
          for (const arg of stmt.args) checkExpr(arg, scope);
          break;
        }
        case 'subroutine': {
          // Checked in a dedicated pass below
          break;
        }
      }
    }
  };

  // Analyze top-level executable statements first
  checkBlock(program.statements, globalVars);

  // Analyze each subroutine in its own scope (reading globals allowed)
  for (const stmt of program.statements) {
    if (stmt.kind !== 'subroutine') continue;
    const localScope = new Map<string, VarInfo>();
    for (const param of stmt.params) {
      const key = param.toLowerCase();
      if (localScope.has(key)) {
        makeDiag(
          'warning',
          'pseudocode/duplicate-declaration',
          `Duplicate parameter '${param}' in '${stmt.name}'.`,
          stmt.line
        );
        continue;
      }
      localScope.set(key, {
        name: param,
        key,
        declaredLine: stmt.line,
        declaredType: 'UNKNOWN',
        initialized: true,
        used: false,
        isConst: false,
        isParam: true,
        isLoopVar: false,
      });
    }
    checkBlock(stmt.body, localScope);

    // Emit unused variable diagnostics for explicitly declared local variables
    for (const v of localScope.values()) {
      if (!v.used && !v.isParam && !v.isLoopVar && !v.name.startsWith('_')) {
        makeDiag(
          'warning',
          'pseudocode/unused-variable',
          `Variable '${v.name}' is declared in '${stmt.name}' but never used.`,
          v.declaredLine
        );
      }
    }
  }

  // Flag explicitly declared top-level variables that were never read
  const declaredTopLevel = new Set<string>();
  for (const stmt of program.statements) {
    if (stmt.kind === 'declare') {
      for (const n of stmt.names) declaredTopLevel.add(n.toLowerCase());
    } else if (stmt.kind === 'const') {
      declaredTopLevel.add(stmt.name.toLowerCase());
    }
  }

  for (const v of globalVars.values()) {
    if (
      declaredTopLevel.has(v.key) &&
      !v.used &&
      !v.isLoopVar &&
      !v.name.startsWith('_')
    ) {
      makeDiag(
        'warning',
        'pseudocode/unused-variable',
        `Variable '${v.name}' is declared but never used.`,
        v.declaredLine
      );
    }
  }

  return diagnostics;
}
