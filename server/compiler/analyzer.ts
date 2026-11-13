import {
  ProgramNode,
  ASTNode,
  VarDeclNode,
  FunctionDeclNode,
  StructDeclNode,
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
import { CompilerDiagnostic, ScopeInfo, SymbolEntry } from '../../src/types';

class Scope {
  public id: string;
  public name: string;
  public depth: number;
  public parent: Scope | null;
  public symbols: Map<string, SymbolEntry> = new Map();
  public children: Scope[] = [];

  constructor(id: string, name: string, depth: number, parent: Scope | null = null) {
    this.id = id;
    this.name = name;
    this.depth = depth;
    this.parent = parent;
  }

  public define(symbol: SymbolEntry): boolean {
    if (this.symbols.has(symbol.name)) {
      return false; // Duplicate
    }
    this.symbols.set(symbol.name, symbol);
    return true;
  }

  public resolve(name: string): SymbolEntry | null {
    if (this.symbols.has(name)) {
      return this.symbols.get(name)!;
    }
    if (this.parent) {
      return this.parent.resolve(name);
    }
    return null;
  }
}

export class SemanticAnalyzer {
  private currentScope: Scope;
  private globalScope: Scope;
  private allScopes: Scope[] = [];
  private scopeCounter: number = 0;
  private diagnostics: CompilerDiagnostic[] = [];
  private currentFunction: FunctionDeclNode | null = null;
  private initializedVars: Set<string> = new Set();
  private allocatedPointers: Map<string, number> = new Map(); // pointer name -> line allocated
  private deletedPointers: Set<string> = new Set();

  constructor() {
    this.globalScope = new Scope('scope_0', 'Global', 0, null);
    this.currentScope = this.globalScope;
    this.allScopes.push(this.globalScope);

    // Register built-in symbols
    const builtins = [
      'endl',
      'std',
      'vector',
      'string',
      'cout',
      'cin',
      'printf',
      'scanf',
      'size_t',
      'pair',
      'map',
      'set',
      'max',
      'min',
      'sort',
      'fixed',
      'setprecision',
      'setw',
      'pow',
      'sqrt',
      'abs',
      'round',
      'ceil',
      'floor',
      'M_PI',
      'nullptr',
      'true',
      'false',
    ];
    for (const name of builtins) {
      this.globalScope.define({
        name,
        dataType: 'auto',
        kind: 'variable',
        scopeDepth: 0,
        lineDeclared: 0,
      });
    }
  }

  public analyze(ast: ProgramNode): {
    scopes: ScopeInfo[];
    diagnostics: CompilerDiagnostic[];
    symbolTable: SymbolEntry[];
  } {
    this.diagnostics = [];
    this.scopeCounter = 0;
    this.initializedVars.clear();
    this.allocatedPointers.clear();
    this.deletedPointers.clear();

    for (const decl of ast.declarations) {
      this.analyzeDeclaration(decl);
    }

    // Check for memory leaks (allocated pointers that were never deleted)
    for (const [ptrName, lineAlloc] of this.allocatedPointers.entries()) {
      if (!this.deletedPointers.has(ptrName)) {
        this.diagnostics.push({
          severity: 'warning',
          message: `Memory allocated with 'new' for pointer '${ptrName}' (line ${lineAlloc}) might not be freed with 'delete' (potential memory leak)`,
          line: lineAlloc,
          column: 1,
          ruleId: 'analyzer/potential-memory-leak',
          suggestedFix: `delete ${ptrName};`,
        });
      }
    }

    const flatSymbols: SymbolEntry[] = [];
    const scopeInfos: ScopeInfo[] = this.allScopes.map((s) => {
      const symList = Array.from(s.symbols.values());
      flatSymbols.push(...symList);
      return {
        id: s.id,
        name: s.name,
        depth: s.depth,
        parentId: s.parent ? s.parent.id : null,
        symbols: symList,
      };
    });

    return {
      scopes: scopeInfos,
      diagnostics: this.diagnostics,
      symbolTable: flatSymbols,
    };
  }

  private enterScope(name: string): Scope {
    this.scopeCounter++;
    const newScope = new Scope(
      `scope_${this.scopeCounter}`,
      name,
      this.currentScope.depth + 1,
      this.currentScope
    );
    this.currentScope.children.push(newScope);
    this.allScopes.push(newScope);
    this.currentScope = newScope;
    return newScope;
  }

  private exitScope() {
    if (this.currentScope.parent) {
      this.currentScope = this.currentScope.parent;
    }
  }

  private analyzeDeclaration(node: ASTNode) {
    switch (node.type) {
      case 'StructDecl':
        this.analyzeStructDecl(node as StructDeclNode);
        break;
      case 'FunctionDecl':
        this.analyzeFunctionDecl(node as FunctionDeclNode);
        break;
      case 'VarDecl':
        this.analyzeVarDecl(node as VarDeclNode);
        break;
      default:
        break;
    }
  }

  private analyzeStructDecl(node: StructDeclNode) {
    const defined = this.currentScope.define({
      name: node.name,
      dataType: 'struct',
      kind: 'struct',
      scopeDepth: this.currentScope.depth,
      lineDeclared: node.line,
    });

    if (!defined) {
      this.diagnostics.push({
        severity: 'error',
        message: `Redefinition of struct '${node.name}'`,
        line: node.line,
        column: node.column,
        ruleId: 'analyzer/duplicate-struct',
      });
    }

    this.enterScope(`Struct ${node.name}`);
    for (const member of node.members) {
      this.analyzeVarDecl(member);
    }
    this.exitScope();
  }

  private analyzeFunctionDecl(node: FunctionDeclNode) {
    const defined = this.currentScope.define({
      name: node.name,
      dataType: `${node.returnType.baseType}${node.returnType.isPointer ? '*' : ''}`,
      kind: 'function',
      scopeDepth: this.currentScope.depth,
      lineDeclared: node.line,
    });

    if (!defined && this.currentScope === this.globalScope) {
      // Prototype repetition or redefinition
    }

    this.enterScope(`Function ${node.name}`);
    this.currentFunction = node;

    // Register params
    for (const param of node.params) {
      if (param.name) {
        this.currentScope.define({
          name: param.name,
          dataType: `${param.dataType.baseType}${param.dataType.isPointer ? '*' : ''}`,
          kind: 'parameter',
          scopeDepth: this.currentScope.depth,
          lineDeclared: node.line,
          memoryAddress: `0x7ffe${Math.floor(Math.random() * 8999 + 1000).toString(16)}`,
        });
        this.initializedVars.add(param.name);
      }
    }

    if (node.body) {
      this.analyzeBlockStatement(node.body, false);

      // Check if non-void function returns
      if (node.returnType.baseType !== 'void' && node.name !== 'main') {
        const hasReturn = this.hasReturnStatement(node.body);
        if (!hasReturn) {
          this.diagnostics.push({
            severity: 'warning',
            message: `Function '${node.name}' has non-void return type '${node.returnType.baseType}', but control may reach end of non-void function without a return statement`,
            line: node.line,
            column: node.column,
            ruleId: 'analyzer/missing-return',
          });
        }
      }
    }

    this.currentFunction = null;
    this.exitScope();
  }

  private hasReturnStatement(block: BlockStatementNode): boolean {
    for (const stmt of block.statements) {
      if (stmt.type === 'ReturnStatement') return true;
      if (stmt.type === 'IfStatement') {
        const ifStmt = stmt as IfStatementNode;
        if (
          ifStmt.elseBranch &&
          ifStmt.thenBranch.type === 'BlockStatement' &&
          ifStmt.elseBranch.type === 'BlockStatement' &&
          this.hasReturnStatement(ifStmt.thenBranch as BlockStatementNode) &&
          this.hasReturnStatement(ifStmt.elseBranch as BlockStatementNode)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private analyzeVarDecl(node: VarDeclNode) {
    const isPtr = node.dataType.isPointer;
    const isArr = node.dataType.isArray;

    const sym: SymbolEntry = {
      name: node.name,
      dataType: `${node.dataType.baseType}${isPtr ? '*'.repeat(node.dataType.pointerDepth) : ''}`,
      kind: 'variable',
      scopeDepth: this.currentScope.depth,
      lineDeclared: node.line,
      isPointer: isPtr,
      isArray: isArr,
      arraySize: node.dataType.arraySize,
      memoryAddress: `0x7ffe${Math.floor(Math.random() * 8999 + 1000).toString(16)}`,
    };

    const defined = this.currentScope.define(sym);
    if (!defined) {
      this.diagnostics.push({
        severity: 'error',
        message: `Redeclaration of variable '${node.name}' with conflicting type in the same scope`,
        line: node.line,
        column: node.column,
        ruleId: 'analyzer/duplicate-var',
      });
    }

    if (node.initializer) {
      this.analyzeExpression(node.initializer);
      this.initializedVars.add(node.name);

      // Check for type mismatch: e.g. char g = "A";
      if (node.dataType.baseType === 'char' && !node.dataType.isPointer && !node.dataType.isArray) {
        if (node.initializer.type === 'LiteralExpr' && (node.initializer as LiteralExprNode).literalType === 'string') {
          this.diagnostics.push({
            severity: 'error',
            message: `invalid conversion from 'const char*' to 'char'`,
            line: node.initializer.line || node.line,
            column: node.initializer.column || node.column,
            ruleId: 'analyzer/type-mismatch',
          });
        }
      }

      // Check for new allocation
      if (node.initializer.type === 'NewExpr') {
        this.allocatedPointers.set(node.name, node.line);
      }
    }
  }

  private analyzeBlockStatement(node: BlockStatementNode, createNewScope: boolean = true) {
    if (createNewScope) {
      this.enterScope('Block');
    }

    for (const stmt of node.statements) {
      this.analyzeStatement(stmt);
    }

    if (createNewScope) {
      this.exitScope();
    }
  }

  private analyzeStatement(node: ASTNode) {
    switch (node.type) {
      case 'BlockStatement':
        this.analyzeBlockStatement(node as BlockStatementNode);
        break;
      case 'VarDecl':
        this.analyzeVarDecl(node as VarDeclNode);
        break;
      case 'IfStatement': {
        const ifStmt = node as IfStatementNode;
        this.analyzeExpression(ifStmt.condition);
        this.analyzeStatement(ifStmt.thenBranch);
        if (ifStmt.elseBranch) this.analyzeStatement(ifStmt.elseBranch);
        break;
      }
      case 'WhileStatement': {
        const whileStmt = node as WhileStatementNode;
        this.analyzeExpression(whileStmt.condition);
        this.analyzeStatement(whileStmt.body);
        break;
      }
      case 'DoWhileStatement': {
        const doWhile = node as DoWhileStatementNode;
        this.analyzeStatement(doWhile.body);
        this.analyzeExpression(doWhile.condition);
        break;
      }
      case 'SwitchStatement': {
        const sw = node as SwitchStatementNode;
        this.analyzeExpression(sw.discriminant);
        for (const c of sw.cases) {
          if (c.test) this.analyzeExpression(c.test);
          for (const s of c.consequent) {
            this.analyzeStatement(s);
          }
        }
        break;
      }
      case 'BreakStatement':
        break;
      case 'ForStatement': {
        const forStmt = node as ForStatementNode;
        this.enterScope('ForLoop');
        if (forStmt.init) this.analyzeStatement(forStmt.init);
        if (forStmt.condition) this.analyzeExpression(forStmt.condition);
        if (forStmt.update) this.analyzeExpression(forStmt.update);
        this.analyzeStatement(forStmt.body);
        this.exitScope();
        break;
      }
      case 'ReturnStatement': {
        const retStmt = node as ReturnStatementNode;
        if (retStmt.value) this.analyzeExpression(retStmt.value);
        break;
      }
      case 'DeleteExpr': {
        const delStmt = node as DeleteExprNode;
        if (delStmt.target.type === 'IdentifierExpr') {
          const ptrName = (delStmt.target as IdentifierExprNode).name;
          this.deletedPointers.add(ptrName);
        }
        break;
      }
      case 'ExpressionStatement': {
        const exprStmt = node as ExpressionStatementNode;
        this.analyzeExpression(exprStmt.expression);
        break;
      }
      default:
        break;
    }
  }

  private analyzeExpression(node: ASTNode) {
    if (!node) return;

    switch (node.type) {
      case 'IdentifierExpr': {
        const idExpr = node as IdentifierExprNode;
        const sym = this.currentScope.resolve(idExpr.name);
        if (!sym) {
          this.diagnostics.push({
            severity: 'error',
            message: `Use of undeclared identifier '${idExpr.name}'`,
            line: idExpr.line,
            column: idExpr.column,
            ruleId: 'analyzer/undeclared-identifier',
          });
        } else if (!this.initializedVars.has(idExpr.name) && sym.kind === 'variable') {
          this.diagnostics.push({
            severity: 'warning',
            message: `Variable '${idExpr.name}' may be uninitialized when used here`,
            line: idExpr.line,
            column: idExpr.column,
            ruleId: 'analyzer/uninitialized-variable',
          });
        }
        break;
      }
      case 'AssignmentExpr': {
        const assign = node as AssignmentExprNode;
        if (assign.target.type === 'IdentifierExpr') {
          const id = (assign.target as IdentifierExprNode).name;
          this.initializedVars.add(id);

          const sym = this.currentScope.resolve(id);
          if (sym && sym.dataType === 'char' && !sym.isPointer && !sym.isArray) {
            if (assign.value.type === 'LiteralExpr' && (assign.value as LiteralExprNode).literalType === 'string') {
              this.diagnostics.push({
                severity: 'error',
                message: `invalid conversion from 'const char*' to 'char'`,
                line: assign.value.line || assign.line,
                column: assign.value.column || assign.column,
                ruleId: 'analyzer/type-mismatch',
              });
            }
          }

          if (assign.value.type === 'NewExpr') {
            this.allocatedPointers.set(id, assign.line);
          }
        }
        this.analyzeExpression(assign.target);
        this.analyzeExpression(assign.value);
        break;
      }
      case 'BinaryExpr': {
        const bin = node as BinaryExprNode;
        this.analyzeExpression(bin.left);
        this.analyzeExpression(bin.right);

        // Division by zero static check
        if (bin.operator === '/' && bin.right.type === 'LiteralExpr') {
          const lit = bin.right as LiteralExprNode;
          if (lit.value === 0) {
            this.diagnostics.push({
              severity: 'error',
              message: 'Division by zero is undefined behavior',
              line: bin.line,
              column: bin.column,
              ruleId: 'analyzer/division-by-zero',
            });
          }
        }
        break;
      }
      case 'UnaryExpr': {
        const un = node as UnaryExprNode;
        this.analyzeExpression(un.argument);
        break;
      }
      case 'CastExpr': {
        const cast = node as CastExprNode;
        this.analyzeExpression(cast.expression);
        break;
      }
      case 'CallExpr': {
        const call = node as CallExprNode;
        const isMemberCall = Boolean(call.calleeExpr && call.calleeExpr.type === 'MemberAccessExpr');
        const fnSym = this.currentScope.resolve(call.callee);
        const builtins = [
          'printf',
          'scanf',
          'malloc',
          'free',
          'sqrt',
          'pow',
          'abs',
          'round',
          'ceil',
          'floor',
          'setprecision',
          'setw',
        ];
        if (!isMemberCall && !fnSym && !builtins.includes(call.callee)) {
          this.diagnostics.push({
            severity: 'warning',
            message: `Call to undeclared function '${call.callee}'`,
            line: call.line,
            column: call.column,
            ruleId: 'analyzer/undeclared-function',
          });
        }
        for (const arg of call.arguments) {
          this.analyzeExpression(arg);
        }
        break;
      }
      case 'IndexAccessExpr': {
        const idx = node as IndexAccessExprNode;
        this.analyzeExpression(idx.target);
        this.analyzeExpression(idx.index);

        // Static out-of-bounds check for array index
        if (idx.target.type === 'IdentifierExpr' && idx.index.type === 'LiteralExpr') {
          const id = (idx.target as IdentifierExprNode).name;
          const sym = this.currentScope.resolve(id);
          const lit = idx.index as LiteralExprNode;
          if (sym && sym.isArray && sym.arraySize !== undefined) {
            if (lit.value >= sym.arraySize || lit.value < 0) {
              this.diagnostics.push({
                severity: 'error',
                message: `Array index out of bounds: index ${lit.value} is outside bounds of '${id}[${sym.arraySize}]'`,
                line: idx.line,
                column: idx.column,
                ruleId: 'analyzer/array-out-of-bounds',
              });
            }
          }
        }
        break;
      }
      case 'MemberAccessExpr': {
        const mem = node as MemberAccessExprNode;
        this.analyzeExpression(mem.target);
        break;
      }
      case 'IOStreamExpr': {
        const io = node as IOStreamExprNode;
        for (const arg of io.args) {
          if (io.stream === 'cin' && arg.type === 'IdentifierExpr') {
            this.initializedVars.add((arg as IdentifierExprNode).name);
          }
          this.analyzeExpression(arg);
        }
        break;
      }
      case 'NewExpr': {
        const n = node as NewExprNode;
        if (n.sizeExpr) this.analyzeExpression(n.sizeExpr);
        break;
      }
      default:
        break;
    }
  }
}
