import type { CompilerDiagnostic, PseudocodeDialectId } from '../types';
import { tokenizePseudocode, type Token } from './lexer';

export type ExprNode =
  | { kind: 'number'; value: number; line: number }
  | { kind: 'string'; value: string; line: number }
  | { kind: 'boolean'; value: boolean; line: number }
  | { kind: 'ident'; name: string; line: number }
  | { kind: 'array_literal'; elements: ExprNode[]; line: number }
  | { kind: 'index'; target: string; index: ExprNode; line: number }
  | { kind: 'call'; callee: string; args: ExprNode[]; line: number }
  | { kind: 'input_expr'; line: number }
  | { kind: 'unary'; op: '-' | '+' | 'NOT'; operand: ExprNode; line: number }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode; line: number };

export interface ElseIfBranch {
  condition: ExprNode;
  body: StmtNode[];
  line: number;
}

export type StmtNode =
  | {
      kind: 'declare';
      names: string[];
      varType: string;
      arrayBounds?: { low: number; high: number };
      line: number;
    }
  | { kind: 'const'; name: string; value: ExprNode; line: number }
  | { kind: 'assign'; target: string; index?: ExprNode; value: ExprNode; line: number }
  | { kind: 'output'; args: ExprNode[]; line: number }
  | { kind: 'input'; targets: Array<{ name: string; index?: ExprNode }>; line: number }
  | {
      kind: 'if';
      condition: ExprNode;
      thenBody: StmtNode[];
      elseIfs: ElseIfBranch[];
      elseBody: StmtNode[];
      line: number;
    }
  | {
      kind: 'for';
      variable: string;
      start: ExprNode;
      end: ExprNode;
      step?: ExprNode;
      body: StmtNode[];
      line: number;
    }
  | { kind: 'while'; condition: ExprNode; body: StmtNode[]; line: number }
  | { kind: 'repeat_until'; body: StmtNode[]; condition: ExprNode; line: number }
  | { kind: 'repeat_times'; count: ExprNode; body: StmtNode[]; line: number }
  | {
      kind: 'subroutine';
      isFunction: boolean;
      name: string;
      params: string[];
      body: StmtNode[];
      line: number;
    }
  | { kind: 'return'; value?: ExprNode; line: number }
  | { kind: 'call_stmt'; callee: string; args: ExprNode[]; line: number };

export interface ProgramNode {
  algorithmName?: string;
  statements: StmtNode[];
}

export interface ParseResult {
  program: ProgramNode;
  diagnostics: CompilerDiagnostic[];
}

class PseudocodeParser {
  private readonly tokens: Token[];
  private readonly diagnostics: CompilerDiagnostic[];
  private pos = 0;
  private algorithmName: string | undefined;
  private inVariablesSection = false;
  private openProgramBlocks = 0;

  constructor(tokens: Token[], initialDiagnostics: CompilerDiagnostic[], _dialect: PseudocodeDialectId) {
    this.tokens = tokens;
    this.diagnostics = [...initialDiagnostics];
  }

  public parse(): ParseResult {
    const statements = this.parseBlock([]);
    return {
      program: {
        algorithmName: this.algorithmName,
        statements,
      },
      diagnostics: this.diagnostics,
    };
  }

  private peek(offset = 0): Token {
    const idx = Math.min(this.pos + offset, this.tokens.length - 1);
    return this.tokens[idx];
  }

  private isAtEnd(): boolean {
    return this.peek().type === 'EOF';
  }

  private advance(): Token {
    const tok = this.peek();
    if (!this.isAtEnd()) {
      this.pos += 1;
    }
    return tok;
  }

  private skipSeparators(): void {
    while (this.peek().type === 'NEWLINE' || this.peek().type === 'SEMI') {
      this.advance();
    }
  }

  private consumeLineRemainder(): void {
    while (!this.isAtEnd() && this.peek().type !== 'NEWLINE' && this.peek().type !== 'EOF') {
      this.advance();
    }
  }

  private isEndOfLine(): boolean {
    const t = this.peek().type;
    return t === 'NEWLINE' || t === 'SEMI' || t === 'EOF';
  }

  private matchWord(upperWord: string): boolean {
    const tok = this.peek();
    if (tok.type === 'IDENT' && tok.upper === upperWord) {
      this.advance();
      return true;
    }
    return false;
  }

  private peekPhrase(words: string[]): boolean {
    for (let i = 0; i < words.length; i++) {
      const tok = this.peek(i);
      if (tok.type !== 'IDENT' || tok.upper !== words[i]) {
        return false;
      }
    }
    return true;
  }

  private matchPhrase(words: string[]): boolean {
    if (!this.peekPhrase(words)) return false;
    for (let i = 0; i < words.length; i++) {
      this.advance();
    }
    return true;
  }

  private addError(
    ruleId: string,
    message: string,
    tok: Token,
    fixes?: CompilerDiagnostic['fixes']
  ): void {
    this.diagnostics.push({
      severity: 'error',
      source: 'pseudocode',
      ruleId,
      message,
      line: tok.line,
      column: tok.column,
      endLine: tok.line,
      endColumn: tok.endColumn,
      ...(fixes ? { fixes } : {}),
    });
  }

  private isBlockCloser(stopSet: ReadonlySet<string>): boolean {
    const tok = this.peek();
    if (tok.type === 'EOF') return true;
    if (stopSet.has('RBRACE') && tok.type === 'RBRACE') return true;
    if (tok.type !== 'IDENT') return false;

    if (stopSet.has('ENDIF')) {
      if (
        tok.upper === 'ENDIF' ||
        tok.upper === 'FINSI' ||
        tok.upper === 'ELSE' ||
        tok.upper === 'SINON' ||
        tok.upper === 'ELSEIF' ||
        tok.upper === 'ELIF' ||
        this.peekPhrase(['END', 'IF']) ||
        this.peekPhrase(['FIN', 'SI']) ||
        this.peekPhrase(['ELSE', 'IF']) ||
        this.peekPhrase(['SINON', 'SI'])
      ) {
        return true;
      }
    }
    if (stopSet.has('ENDFOR')) {
      if (
        tok.upper === 'NEXT' ||
        tok.upper === 'ENDFOR' ||
        tok.upper === 'FINPOUR' ||
        this.peekPhrase(['END', 'FOR']) ||
        this.peekPhrase(['FIN', 'POUR'])
      ) {
        return true;
      }
    }
    if (stopSet.has('ENDWHILE')) {
      if (
        tok.upper === 'ENDWHILE' ||
        tok.upper === 'FINTANTQUE' ||
        tok.upper === 'WEND' ||
        this.peekPhrase(['END', 'WHILE']) ||
        this.peekPhrase(['FIN', 'TANT', 'QUE'])
      ) {
        return true;
      }
    }
    if (stopSet.has('UNTIL')) {
      if (tok.upper === 'UNTIL' || tok.upper === 'JUSQUA') {
        return true;
      }
    }
    if (stopSet.has('ENDREPEAT')) {
      if (tok.upper === 'ENDREPEAT' || this.peekPhrase(['END', 'REPEAT'])) {
        return true;
      }
    }
    if (stopSet.has('ENDFUNCTION')) {
      if (
        tok.upper === 'ENDFUNCTION' ||
        tok.upper === 'FINFONCTION' ||
        this.peekPhrase(['END', 'FUNCTION']) ||
        this.peekPhrase(['FIN', 'FONCTION'])
      ) {
        return true;
      }
    }
    if (stopSet.has('ENDPROCEDURE')) {
      if (
        tok.upper === 'ENDPROCEDURE' ||
        tok.upper === 'FINPROCEDURE' ||
        this.peekPhrase(['END', 'PROCEDURE']) ||
        this.peekPhrase(['FIN', 'PROCEDURE'])
      ) {
        return true;
      }
    }
    return false;
  }

  private parseBlock(stopTokens: string[]): StmtNode[] {
    const stopSet = new Set(stopTokens);
    const statements: StmtNode[] = [];

    while (!this.isAtEnd()) {
      this.skipSeparators();
      if (this.isAtEnd() || this.isBlockCloser(stopSet)) {
        break;
      }

      const tok = this.peek();

      // Stray top-level closers when stopSet does NOT expect them
      if (tok.type === 'RBRACE' && !stopSet.has('RBRACE')) {
        this.addError('pseudocode/mismatched-block', "Unexpected '}' with no matching opening '{'", tok);
        this.advance();
        continue;
      }

      if (tok.type === 'IDENT') {
        const u = tok.upper;

        // Top-level header / delimiter keywords
        if (u === 'ALGORITHME' || u === 'ALGORITHM' || u === 'PROGRAM') {
          this.advance();
          if (this.peek().type === 'IDENT') {
            this.algorithmName = this.advance().value;
          }
          continue;
        }

        if (u === 'VARIABLES' || u === 'VAR') {
          this.advance();
          this.inVariablesSection = true;
          continue;
        }

        if (u === 'BEGIN' || u === 'START' || u === 'DEBUT') {
          this.advance();
          this.inVariablesSection = false;
          this.openProgramBlocks += 1;
          continue;
        }

        if (u === 'END' || u === 'STOP' || u === 'FIN' || u === 'ENDPROGRAM') {
          // Check multi-word END IF / FIN SI / etc. when NOT inside a block (mismatched)
          if (
            this.peekPhrase(['END', 'IF']) ||
            this.peekPhrase(['FIN', 'SI'])
          ) {
            this.addError('pseudocode/mismatched-block', "Mismatched 'END IF' without corresponding 'IF'", tok);
            this.advance();
            this.advance();
            continue;
          }
          if (
            this.peekPhrase(['END', 'WHILE']) ||
            this.peekPhrase(['FIN', 'TANT', 'QUE'])
          ) {
            this.addError('pseudocode/mismatched-block', "Mismatched 'END WHILE' without corresponding 'WHILE'", tok);
            this.consumeLineRemainder();
            continue;
          }
          if (
            this.peekPhrase(['END', 'FOR']) ||
            this.peekPhrase(['FIN', 'POUR'])
          ) {
            this.addError('pseudocode/mismatched-block', "Mismatched 'END FOR' without corresponding 'FOR'", tok);
            this.advance();
            this.advance();
            continue;
          }
          if (
            this.peekPhrase(['END', 'FUNCTION']) ||
            this.peekPhrase(['FIN', 'FONCTION']) ||
            this.peekPhrase(['END', 'PROCEDURE']) ||
            this.peekPhrase(['FIN', 'PROCEDURE'])
          ) {
            this.addError('pseudocode/mismatched-block', `Mismatched '${tok.value}' without opening declaration`, tok);
            this.advance();
            this.advance();
            continue;
          }

          // If we are inside an unclosed IF/FOR/WHILE/REPEAT/SUBROUTINE and hit END/FIN/STOP, break so the block reports unclosed!
          if (stopSet.size > 0 && this.openProgramBlocks > 0) {
            break;
          }

          this.advance();
          if (this.openProgramBlocks > 0) {
            this.openProgramBlocks -= 1;
          }
          continue;
        }

        if (
          u === 'ENDIF' ||
          u === 'FINSI' ||
          u === 'ENDWHILE' ||
          u === 'FINTANTQUE' ||
          u === 'WEND' ||
          u === 'NEXT' ||
          u === 'ENDFOR' ||
          u === 'FINPOUR' ||
          u === 'UNTIL' ||
          u === 'JUSQUA' ||
          u === 'ENDREPEAT' ||
          u === 'ENDFUNCTION' ||
          u === 'FINFONCTION' ||
          u === 'ENDPROCEDURE' ||
          u === 'FINPROCEDURE' ||
          u === 'ELSE' ||
          u === 'SINON' ||
          u === 'ELSEIF' ||
          u === 'ELIF'
        ) {
          this.addError(
            'pseudocode/mismatched-block',
            `Mismatched '${tok.value}' without corresponding opening block`,
            tok
          );
          this.consumeLineRemainder();
          continue;
        }
      }

      const stmt = this.parseStatement();
      if (stmt) {
        statements.push(stmt);
      }
    }

    return statements;
  }

  private parseStatement(): StmtNode | null {
    const tok = this.peek();

    if (tok.type === 'HASH_DIRECTIVE') {
      this.addError(
        'pseudocode/invalid-cpp-header',
        `C/C++ directive '${tok.value.trim()}' is not valid in Pseudocode`,
        tok
      );
      this.advance();
      return null;
    }

    if (tok.type !== 'IDENT') {
      this.addError('pseudocode/syntax-error', `Unexpected token '${tok.value}' at start of statement`, tok);
      this.consumeLineRemainder();
      return null;
    }

    const u = tok.upper;

    if (u === 'DECLARE') {
      return this.parseDeclare(true);
    }

    if (u === 'CONSTANT' || u === 'CONST') {
      return this.parseConstant();
    }

    if (u === 'SET') {
      return this.parseSet();
    }

    if (u === 'COMPUTE') {
      return this.parseCompute();
    }

    if (
      u === 'OUTPUT' ||
      u === 'PRINT' ||
      u === 'DISPLAY' ||
      u === 'WRITE' ||
      u === 'WRITELN' ||
      u === 'AFFICHER' ||
      u === 'ECRIRE'
    ) {
      return this.parseOutput();
    }

    if (u === 'INPUT' || u === 'READ' || u === 'ACCEPT' || u === 'LIRE' || u === 'GET') {
      return this.parseInput();
    }

    if (u === 'IF' || u === 'SI') {
      return this.parseIf();
    }

    if (u === 'FOR' || u === 'POUR') {
      return this.parseFor();
    }

    if (u === 'WHILE' || this.peekPhrase(['TANT', 'QUE']) || u === 'TANTQUE') {
      return this.parseWhile();
    }

    if (u === 'REPEAT' || u === 'REPETER') {
      return this.parseRepeat();
    }

    if (u === 'FUNCTION' || u === 'FONCTION') {
      return this.parseSubroutine(true);
    }

    if (u === 'PROCEDURE') {
      return this.parseSubroutine(false);
    }

    if (u === 'RETURN' || u === 'RETOURNER') {
      this.advance();
      if (this.isEndOfLine()) {
        return { kind: 'return', line: tok.line };
      }
      const value = this.parseExpression();
      this.expectEndOfStatement();
      return { kind: 'return', value, line: tok.line };
    }

    if (u === 'CALL') {
      this.advance();
      const nameTok = this.peek();
      if (nameTok.type !== 'IDENT') {
        this.addError('pseudocode/syntax-error', 'Expected procedure name after CALL', nameTok);
        this.consumeLineRemainder();
        return null;
      }
      this.advance();
      const args = this.peek().type === 'LPAREN' ? this.parseArgList() : [];
      this.expectEndOfStatement();
      return { kind: 'call_stmt', callee: nameTok.value, args, line: tok.line };
    }

    // French `VARIABLES` section `name : Type`
    if (this.inVariablesSection && this.isDeclarationLineLookahead()) {
      return this.parseDeclare(false);
    }

    // Assignment or standalone procedure call or C++ cout artifact
    if (this.peek(1).type === 'LT' && this.peek(2).type === 'LT') {
      this.addError(
        'pseudocode/invalid-cpp-stream',
        "C++ stream operator '<<' is not valid in Pseudocode; use DISPLAY or OUTPUT",
        tok
      );
      this.consumeLineRemainder();
      return null;
    }

    if (this.peek(1).type === 'LPAREN') {
      const nameTok = this.advance();
      const args = this.parseArgList();
      this.expectEndOfStatement();
      return { kind: 'call_stmt', callee: nameTok.value, args, line: nameTok.line };
    }

    // Check assignment: ident <- expr | ident[idx] <- expr | ident = expr | ident[idx] = expr
    const targetTok = this.advance();
    let indexExpr: ExprNode | undefined;
    if (this.peek().type === 'LBRACKET') {
      this.advance();
      indexExpr = this.parseExpression();
      if (this.peek().type === 'RBRACKET') {
        this.advance();
      } else {
        this.addError('pseudocode/syntax-error', "Expected closing ']' in array assignment", this.peek());
      }
    }

    const op = this.peek();
    if (op.type === 'ASSIGN' || op.type === 'EQ') {
      this.advance();
      const value = this.parseExpression();
      this.expectEndOfStatement();
      return {
        kind: 'assign',
        target: targetTok.value,
        ...(indexExpr ? { index: indexExpr } : {}),
        value,
        line: targetTok.line,
      };
    }

    // Declaration without DECLARE keyword if `x : INTEGER`
    if (op.type === 'COLON' && !indexExpr) {
      this.pos -= 1; // step back to targetTok
      return this.parseDeclare(false);
    }

    this.addError(
      'pseudocode/syntax-error',
      `Unexpected statement starting with '${targetTok.value}'`,
      targetTok
    );
    this.consumeLineRemainder();
    return null;
  }

  private isDeclarationLineLookahead(): boolean {
    let i = 0;
    while (this.peek(i).type === 'IDENT') {
      i += 1;
      if (this.peek(i).type === 'COMMA') {
        i += 1;
        continue;
      }
      return this.peek(i).type === 'COLON';
    }
    return false;
  }

  private parseDeclare(hasKeyword: boolean): StmtNode | null {
    const startTok = this.peek();
    if (hasKeyword) {
      this.advance();
    }

    const names: string[] = [];
    while (this.peek().type === 'IDENT') {
      names.push(this.advance().value);
      if (this.peek().type === 'COMMA') {
        this.advance();
      } else {
        break;
      }
    }

    if (names.length === 0) {
      this.addError('pseudocode/syntax-error', 'Expected variable name in declaration', this.peek());
      this.consumeLineRemainder();
      return null;
    }

    // Support `DECLARE arr[5] : INTEGER`
    let arrayBounds: { low: number; high: number } | undefined;
    if (this.peek().type === 'LBRACKET') {
      this.advance();
      const first = this.peek();
      if (first.type === 'NUMBER') {
        this.advance();
        const n = Math.trunc(Number(first.value));
        if (this.peek().type === 'COLON') {
          this.advance();
          const second = this.peek();
          if (second.type === 'NUMBER') {
            this.advance();
            arrayBounds = { low: n, high: Math.trunc(Number(second.value)) };
          }
        } else {
          arrayBounds = { low: 0, high: Math.max(0, n - 1) };
        }
      }
      while (!this.isEndOfLine() && this.peek().type !== 'RBRACKET') {
        this.advance();
      }
      if (this.peek().type === 'RBRACKET') this.advance();
    }

    let varType = 'VARIANT';
    if (this.peek().type === 'COLON') {
      this.advance();
      if (this.peek().type === 'IDENT') {
        const typeTok = this.advance();
        varType = typeTok.upper;
        if (varType === 'ARRAY' || varType === 'TABLEAU') {
          if (this.peek().type === 'LBRACKET') {
            this.advance();
            const lowTok = this.peek();
            let low = 0;
            let high = 0;
            if (lowTok.type === 'NUMBER') {
              this.advance();
              low = Math.trunc(Number(lowTok.value));
              if (this.peek().type === 'COLON') {
                this.advance();
                const highTok = this.peek();
                if (highTok.type === 'NUMBER') {
                  this.advance();
                  high = Math.trunc(Number(highTok.value));
                }
              } else {
                high = Math.max(0, low - 1);
                low = 0;
              }
            }
            arrayBounds = { low, high };
            while (!this.isEndOfLine() && this.peek().type !== 'RBRACKET') {
              this.advance();
            }
            if (this.peek().type === 'RBRACKET') this.advance();
          }
          if (this.matchWord('OF') || this.matchWord('DE')) {
            if (this.peek().type === 'IDENT') {
              varType = `ARRAY<${this.advance().upper}>`;
            }
          }
        }
      }
    }

    this.expectEndOfStatement();
    return {
      kind: 'declare',
      names,
      varType,
      ...(arrayBounds ? { arrayBounds } : {}),
      line: startTok.line,
    };
  }

  private parseConstant(): StmtNode | null {
    const startTok = this.advance();
    const nameTok = this.peek();
    if (nameTok.type !== 'IDENT') {
      this.addError('pseudocode/syntax-error', 'Expected constant name', nameTok);
      this.consumeLineRemainder();
      return null;
    }
    this.advance();
    if (this.peek().type !== 'EQ' && this.peek().type !== 'ASSIGN') {
      this.addError('pseudocode/syntax-error', "Expected '=' or '<-' in CONSTANT declaration", this.peek());
      this.consumeLineRemainder();
      return null;
    }
    this.advance();
    const value = this.parseExpression();
    this.expectEndOfStatement();
    return { kind: 'const', name: nameTok.value, value, line: startTok.line };
  }

  private parseSet(): StmtNode | null {
    const startTok = this.advance();
    const targetTok = this.peek();
    if (targetTok.type !== 'IDENT') {
      this.addError('pseudocode/syntax-error', 'Expected variable name after SET', targetTok);
      this.consumeLineRemainder();
      return null;
    }
    this.advance();

    let indexExpr: ExprNode | undefined;
    if (this.peek().type === 'LBRACKET') {
      this.advance();
      indexExpr = this.parseExpression();
      if (this.peek().type === 'RBRACKET') this.advance();
    }

    if (!this.matchWord('TO') && this.peek().type !== 'ASSIGN' && this.peek().type !== 'EQ') {
      this.addError('pseudocode/syntax-error', "Expected 'TO' or '=' in SET statement", this.peek());
      this.consumeLineRemainder();
      return null;
    }
    if (this.peek().type === 'ASSIGN' || this.peek().type === 'EQ') {
      this.advance();
    }

    const value = this.parseExpression();
    this.expectEndOfStatement();
    return {
      kind: 'assign',
      target: targetTok.value,
      ...(indexExpr ? { index: indexExpr } : {}),
      value,
      line: startTok.line,
    };
  }

  private parseCompute(): StmtNode | null {
    const startTok = this.advance();
    const targetTok = this.peek();
    if (targetTok.type !== 'IDENT') {
      this.addError('pseudocode/syntax-error', 'Expected variable name after COMPUTE', targetTok);
      this.consumeLineRemainder();
      return null;
    }
    this.advance();

    if (this.peek().type !== 'EQ' && this.peek().type !== 'ASSIGN') {
      this.addError('pseudocode/syntax-error', "Expected '=' or '<-' in COMPUTE statement", this.peek());
      this.consumeLineRemainder();
      return null;
    }
    this.advance();

    const value = this.parseExpression();
    this.expectEndOfStatement();
    return {
      kind: 'assign',
      target: targetTok.value,
      value,
      line: startTok.line,
    };
  }

  private parseOutput(): StmtNode {
    const startTok = this.advance();
    const args: ExprNode[] = [];

    if (this.isEndOfLine()) {
      return { kind: 'output', args, line: startTok.line };
    }

    // Handle parenthesized DISPLAY("msg", x) when the closing ')' ends the statement
    if (this.peek().type === 'LPAREN') {
      const savedPos = this.pos;
      const savedDiagLen = this.diagnostics.length;
      this.advance(); // consume '('
      const parenArgs: ExprNode[] = [];
      if (this.peek().type !== 'RPAREN') {
        parenArgs.push(this.parseExpression());
        while (this.peek().type === 'COMMA') {
          this.advance();
          parenArgs.push(this.parseExpression());
        }
      }
      if (this.peek().type === 'RPAREN') {
        this.advance();
        if (this.isEndOfLine()) {
          this.expectEndOfStatement();
          return { kind: 'output', args: parenArgs, line: startTok.line };
        }
      }
      // Otherwise backtrack (e.g. DISPLAY (a + b) * 2)
      this.pos = savedPos;
      this.diagnostics.length = savedDiagLen;
    }

    args.push(this.parseExpression());
    while (this.peek().type === 'COMMA') {
      this.advance();
      if (this.isEndOfLine()) break;
      args.push(this.parseExpression());
    }
    this.expectEndOfStatement();
    return { kind: 'output', args, line: startTok.line };
  }

  private parseInput(): StmtNode | null {
    const startTok = this.advance();
    const targets: Array<{ name: string; index?: ExprNode }> = [];

    const hasParen = this.peek().type === 'LPAREN';
    if (hasParen) this.advance();

    while (this.peek().type === 'IDENT') {
      const nameTok = this.advance();
      let indexExpr: ExprNode | undefined;
      if (this.peek().type === 'LBRACKET') {
        this.advance();
        indexExpr = this.parseExpression();
        if (this.peek().type === 'RBRACKET') this.advance();
      }
      targets.push({ name: nameTok.value, ...(indexExpr ? { index: indexExpr } : {}) });
      if (this.peek().type === 'COMMA') {
        this.advance();
      } else {
        break;
      }
    }

    if (hasParen && this.peek().type === 'RPAREN') {
      this.advance();
    }

    if (targets.length === 0) {
      this.addError('pseudocode/syntax-error', `Expected variable name after '${startTok.value}'`, this.peek());
      this.consumeLineRemainder();
      return null;
    }

    this.expectEndOfStatement();
    return { kind: 'input', targets, line: startTok.line };
  }

  private parseIf(): StmtNode {
    const startTok = this.advance(); // IF / SI
    const condition = this.parseExpression();

    let usesBrace = false;
    const hasThen = this.matchWord('THEN') || this.matchWord('ALORS');
    if (this.peek().type === 'LBRACE') {
      this.advance();
      usesBrace = true;
    } else if (!hasThen && this.isEndOfLine()) {
      this.addError('pseudocode/syntax-error', "Expected 'THEN' (or 'ALORS') after IF condition", this.peek());
    }

    // Single-line IF: IF cond THEN stmt
    if (!usesBrace && hasThen && !this.isEndOfLine()) {
      const singleStmt = this.parseStatement();
      return {
        kind: 'if',
        condition,
        thenBody: singleStmt ? [singleStmt] : [],
        elseIfs: [],
        elseBody: [],
        line: startTok.line,
      };
    }

    const stopSet = usesBrace ? ['RBRACE', 'ENDIF'] : ['ENDIF'];
    const thenBody = this.parseBlock(stopSet);
    const elseIfs: ElseIfBranch[] = [];
    let elseBody: StmtNode[] = [];

    if (usesBrace && this.peek().type === 'RBRACE') {
      this.advance();
    }

    // Handle ELSE IF / ELSEIF / ELIF / SINON SI
    while (
      this.peek().upper === 'ELSEIF' ||
      this.peek().upper === 'ELIF' ||
      this.peekPhrase(['ELSE', 'IF']) ||
      this.peekPhrase(['SINON', 'SI'])
    ) {
      const branchTok = this.peek();
      if (this.peek().upper === 'ELSEIF' || this.peek().upper === 'ELIF') {
        this.advance();
      } else {
        this.advance();
        this.advance();
      }
      const branchCond = this.parseExpression();
      const branchThen = this.matchWord('THEN') || this.matchWord('ALORS');
      let branchBrace = false;
      if (this.peek().type === 'LBRACE') {
        this.advance();
        branchBrace = true;
      } else if (!branchThen && this.isEndOfLine()) {
        this.addError('pseudocode/syntax-error', "Expected 'THEN' after ELSE IF condition", this.peek());
      }
      const branchBody = this.parseBlock(branchBrace ? ['RBRACE', 'ENDIF'] : ['ENDIF']);
      if (branchBrace && this.peek().type === 'RBRACE') {
        this.advance();
      }
      elseIfs.push({ condition: branchCond, body: branchBody, line: branchTok.line });
    }

    // Handle ELSE / SINON
    if (this.matchWord('ELSE') || this.matchWord('SINON')) {
      let elseBrace = false;
      if (this.peek().type === 'LBRACE') {
        this.advance();
        elseBrace = true;
      }
      elseBody = this.parseBlock(elseBrace ? ['RBRACE', 'ENDIF'] : ['ENDIF']);
      if (elseBrace && this.peek().type === 'RBRACE') {
        this.advance();
      }
    }

    if (usesBrace) {
      // Brace-delimited IF block closed cleanly if we consumed '}'
      return { kind: 'if', condition, thenBody, elseIfs, elseBody, line: startTok.line };
    }

    if (
      this.matchWord('ENDIF') ||
      this.matchWord('FINSI') ||
      this.matchPhrase(['END', 'IF']) ||
      this.matchPhrase(['FIN', 'SI'])
    ) {
      this.expectEndOfStatement();
    } else {
      this.addError(
        'pseudocode/unclosed-block',
        "Unclosed 'IF' block (missing ENDIF)",
        startTok
      );
    }

    return { kind: 'if', condition, thenBody, elseIfs, elseBody, line: startTok.line };
  }

  private parseFor(): StmtNode | null {
    const startTok = this.advance(); // FOR / POUR
    const varTok = this.peek();
    if (varTok.type !== 'IDENT') {
      this.addError('pseudocode/syntax-error', 'Expected loop variable after FOR', varTok);
      this.consumeLineRemainder();
      return null;
    }
    this.advance();

    if (this.peek().type !== 'ASSIGN' && this.peek().type !== 'EQ') {
      this.addError('pseudocode/syntax-error', "Expected '<-' or '=' in FOR loop", this.peek());
      this.consumeLineRemainder();
      return null;
    }
    this.advance();

    const start = this.parseExpression();
    if (!this.matchWord('TO') && !this.matchWord('A')) {
      this.addError('pseudocode/syntax-error', "Expected 'TO' (or 'A') in FOR loop", this.peek());
      this.consumeLineRemainder();
      return null;
    }

    const end = this.parseExpression();
    let step: ExprNode | undefined;
    if (this.matchWord('STEP') || this.matchWord('PAS')) {
      step = this.parseExpression();
    }

    this.matchWord('DO') || this.matchWord('FAIRE');
    let usesBrace = false;
    if (this.peek().type === 'LBRACE') {
      this.advance();
      usesBrace = true;
    }

    const body = this.parseBlock(usesBrace ? ['RBRACE', 'ENDFOR'] : ['ENDFOR']);

    if (usesBrace && this.peek().type === 'RBRACE') {
      this.advance();
      return { kind: 'for', variable: varTok.value, start, end, step, body, line: startTok.line };
    }

    if (this.matchWord('NEXT')) {
      if (this.peek().type === 'IDENT') {
        this.advance(); // optional loop var name after NEXT
      }
      this.expectEndOfStatement();
    } else if (
      this.matchWord('ENDFOR') ||
      this.matchWord('FINPOUR') ||
      this.matchPhrase(['END', 'FOR']) ||
      this.matchPhrase(['FIN', 'POUR'])
    ) {
      this.expectEndOfStatement();
    } else {
      this.addError(
        'pseudocode/unclosed-block',
        "Unclosed 'FOR' block (missing NEXT or ENDFOR)",
        startTok
      );
    }

    return { kind: 'for', variable: varTok.value, start, end, step, body, line: startTok.line };
  }

  private parseWhile(): StmtNode {
    const startTok = this.peek();
    if (this.peekPhrase(['TANT', 'QUE'])) {
      this.advance();
      this.advance();
    } else {
      this.advance();
    }

    const condition = this.parseExpression();
    this.matchWord('DO') || this.matchWord('FAIRE');
    let usesBrace = false;
    if (this.peek().type === 'LBRACE') {
      this.advance();
      usesBrace = true;
    }

    const body = this.parseBlock(usesBrace ? ['RBRACE', 'ENDWHILE'] : ['ENDWHILE']);

    if (usesBrace && this.peek().type === 'RBRACE') {
      this.advance();
      return { kind: 'while', condition, body, line: startTok.line };
    }

    if (
      this.matchWord('ENDWHILE') ||
      this.matchWord('FINTANTQUE') ||
      this.matchWord('WEND') ||
      this.matchPhrase(['END', 'WHILE']) ||
      this.matchPhrase(['FIN', 'TANT', 'QUE'])
    ) {
      this.expectEndOfStatement();
    } else {
      this.addError(
        'pseudocode/unclosed-block',
        "Unclosed 'WHILE' block (missing ENDWHILE)",
        startTok
      );
    }

    return { kind: 'while', condition, body, line: startTok.line };
  }

  private parseRepeat(): StmtNode {
    const startTok = this.advance(); // REPEAT / REPETER

    // Check IB/AP `REPEAT n TIMES`
    if (!this.isEndOfLine() && !this.matchWord('UNTIL') && !this.matchWord('JUSQUA')) {
      const savedPos = this.pos;
      const savedDiagLen = this.diagnostics.length;
      const countExpr = this.parseExpression();
      if (this.matchWord('TIMES')) {
        let usesBrace = false;
        if (this.peek().type === 'LBRACE') {
          this.advance();
          usesBrace = true;
        }
        const body = this.parseBlock(usesBrace ? ['RBRACE', 'ENDREPEAT'] : ['ENDREPEAT']);
        if (usesBrace && this.peek().type === 'RBRACE') {
          this.advance();
        } else if (this.matchWord('ENDREPEAT') || this.matchPhrase(['END', 'REPEAT'])) {
          this.expectEndOfStatement();
        } else {
          this.addError(
            'pseudocode/unclosed-block',
            "Unclosed 'REPEAT ... TIMES' block (missing ENDREPEAT)",
            startTok
          );
        }
        return { kind: 'repeat_times', count: countExpr, body, line: startTok.line };
      }
      this.pos = savedPos;
      this.diagnostics.length = savedDiagLen;
    }

    const body = this.parseBlock(['UNTIL']);
    if (this.matchWord('UNTIL') || this.matchWord('JUSQUA')) {
      const condition = this.parseExpression();
      this.expectEndOfStatement();
      return { kind: 'repeat_until', body, condition, line: startTok.line };
    }

    this.addError(
      'pseudocode/unclosed-block',
      "Unclosed 'REPEAT' block (missing UNTIL condition)",
      startTok
    );
    return {
      kind: 'repeat_until',
      body,
      condition: { kind: 'boolean', value: true, line: startTok.line },
      line: startTok.line,
    };
  }

  private parseSubroutine(isFunction: boolean): StmtNode | null {
    const startTok = this.advance();
    const nameTok = this.peek();
    if (nameTok.type !== 'IDENT') {
      this.addError('pseudocode/syntax-error', `Expected name after ${startTok.value}`, nameTok);
      this.consumeLineRemainder();
      return null;
    }
    this.advance();

    const params: string[] = [];
    if (this.peek().type === 'LPAREN') {
      this.advance();
      while (this.peek().type !== 'RPAREN' && !this.isEndOfLine()) {
        if (this.matchWord('BYVAL') || this.matchWord('BYREF')) {
          // Optional parameter passing modifier
        }
        if (this.peek().type === 'IDENT') {
          params.push(this.advance().value);
          // Optional `: TYPE`
          if (this.peek().type === 'COLON') {
            this.advance();
            if (this.peek().type === 'IDENT') this.advance();
          }
        }
        if (this.peek().type === 'COMMA') {
          this.advance();
        } else {
          break;
        }
      }
      if (this.peek().type === 'RPAREN') {
        this.advance();
      }
    }

    // Optional RETURNS Type
    if (this.matchWord('RETURNS') || this.matchWord('RETURN')) {
      if (this.peek().type === 'IDENT') this.advance();
    }

    let usesBrace = false;
    if (this.peek().type === 'LBRACE') {
      this.advance();
      usesBrace = true;
    }

    const stopKey = isFunction ? 'ENDFUNCTION' : 'ENDPROCEDURE';
    const body = this.parseBlock(usesBrace ? ['RBRACE', stopKey] : [stopKey]);

    if (usesBrace && this.peek().type === 'RBRACE') {
      this.advance();
      return {
        kind: 'subroutine',
        isFunction,
        name: nameTok.value,
        params,
        body,
        line: startTok.line,
      };
    }

    const closed = isFunction
      ? this.matchWord('ENDFUNCTION') ||
        this.matchWord('FINFONCTION') ||
        this.matchPhrase(['END', 'FUNCTION']) ||
        this.matchPhrase(['FIN', 'FONCTION'])
      : this.matchWord('ENDPROCEDURE') ||
        this.matchWord('FINPROCEDURE') ||
        this.matchPhrase(['END', 'PROCEDURE']) ||
        this.matchPhrase(['FIN', 'PROCEDURE']);

    if (closed) {
      this.expectEndOfStatement();
    } else {
      this.addError(
        'pseudocode/unclosed-block',
        `Unclosed '${startTok.upper}' block (missing ${stopKey})`,
        startTok
      );
    }

    return {
      kind: 'subroutine',
      isFunction,
      name: nameTok.value,
      params,
      body,
      line: startTok.line,
    };
  }

  private parseArgList(): ExprNode[] {
    const args: ExprNode[] = [];
    this.advance(); // '('
    if (this.peek().type !== 'RPAREN') {
      args.push(this.parseExpression());
      while (this.peek().type === 'COMMA') {
        this.advance();
        args.push(this.parseExpression());
      }
    }
    if (this.peek().type === 'RPAREN') {
      this.advance();
    } else {
      this.addError('pseudocode/syntax-error', "Expected closing ')' in argument list", this.peek());
    }
    return args;
  }

  private expectEndOfStatement(): void {
    if (this.isEndOfLine()) {
      return;
    }
    const tok = this.peek();
    // Allow THEN/DO/RBRACE if nested, otherwise flag trailing garbage
    if (
      tok.type === 'IDENT' &&
      (tok.upper === 'THEN' || tok.upper === 'DO' || tok.upper === 'ALORS' || tok.upper === 'FAIRE')
    ) {
      return;
    }
    this.addError(
      'pseudocode/syntax-error',
      `Unexpected token '${tok.value}' after end of statement`,
      tok
    );
    this.consumeLineRemainder();
  }

  // ---- Expression Parsing ----

  private parseExpression(): ExprNode {
    return this.parseOr();
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (
      this.peek().type === 'OR_OP' ||
      (this.peek().type === 'IDENT' && (this.peek().upper === 'OR' || this.peek().upper === 'OU'))
    ) {
      const op = this.advance();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'OR', left, right, line: op.line };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseNot();
    while (
      this.peek().type === 'AND_OP' ||
      (this.peek().type === 'IDENT' && (this.peek().upper === 'AND' || this.peek().upper === 'ET'))
    ) {
      const op = this.advance();
      const right = this.parseNot();
      left = { kind: 'binary', op: 'AND', left, right, line: op.line };
    }
    return left;
  }

  private parseNot(): ExprNode {
    const tok = this.peek();
    if (
      tok.type === 'BANG' ||
      (tok.type === 'IDENT' && (tok.upper === 'NOT' || tok.upper === 'NON'))
    ) {
      this.advance();
      const operand = this.parseNot();
      return { kind: 'unary', op: 'NOT', operand, line: tok.line };
    }
    return this.parseComparison();
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (true) {
      const tok = this.peek();
      if (
        tok.type === 'EQ' ||
        tok.type === 'EQEQ' ||
        tok.type === 'NEQ' ||
        tok.type === 'LT' ||
        tok.type === 'LTE' ||
        tok.type === 'GT' ||
        tok.type === 'GTE'
      ) {
        this.advance();
        const opMap: Record<string, string> = {
          EQ: '==',
          EQEQ: '==',
          NEQ: '!=',
          LT: '<',
          LTE: '<=',
          GT: '>',
          GTE: '>=',
        };
        const right = this.parseAdditive();
        left = { kind: 'binary', op: opMap[tok.type], left, right, line: tok.line };
      } else {
        break;
      }
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'PLUS' || this.peek().type === 'MINUS') {
      const op = this.advance();
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op: op.value, left, right, line: op.line };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parsePower();
    while (true) {
      const tok = this.peek();
      if (
        tok.type === 'STAR' ||
        tok.type === 'SLASH' ||
        tok.type === 'PERCENT' ||
        (tok.type === 'IDENT' && (tok.upper === 'DIV' || tok.upper === 'MOD'))
      ) {
        this.advance();
        const op = tok.type === 'PERCENT' ? 'MOD' : tok.type === 'IDENT' ? tok.upper : tok.value;
        const right = this.parsePower();
        left = { kind: 'binary', op, left, right, line: tok.line };
      } else {
        break;
      }
    }
    return left;
  }

  private parsePower(): ExprNode {
    const left = this.parseUnary();
    if (this.peek().type === 'CARET') {
      const op = this.advance();
      const right = this.parsePower();
      return { kind: 'binary', op: '^', left, right, line: op.line };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const tok = this.peek();
    if (tok.type === 'MINUS' || tok.type === 'PLUS') {
      this.advance();
      const operand = this.parseUnary();
      return { kind: 'unary', op: tok.type === 'MINUS' ? '-' : '+', operand, line: tok.line };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();

    if (tok.type === 'NUMBER') {
      this.advance();
      return { kind: 'number', value: Number(tok.value), line: tok.line };
    }

    if (tok.type === 'STRING') {
      this.advance();
      return { kind: 'string', value: tok.value, line: tok.line };
    }

    if (tok.type === 'LPAREN') {
      this.advance();
      const inner = this.parseExpression();
      if (this.peek().type === 'RPAREN') {
        this.advance();
      } else {
        this.addError('pseudocode/syntax-error', "Expected closing ')'", this.peek());
      }
      return inner;
    }

    // Standalone `{var}` or `{arr[i]}` interpolation in expression position (e.g., `DISPLAY {sum}`)
    if (tok.type === 'LBRACE') {
      this.advance();
      const inner = this.parseExpression();
      if (this.peek().type === 'RBRACE') {
        this.advance();
      } else {
        this.addError('pseudocode/syntax-error', "Expected closing '}'", this.peek());
      }
      return inner;
    }

    // Array literal `[1, 2, 3]`
    if (tok.type === 'LBRACKET') {
      this.advance();
      const elements: ExprNode[] = [];
      if (this.peek().type !== 'RBRACKET') {
        elements.push(this.parseExpression());
        while (this.peek().type === 'COMMA') {
          this.advance();
          elements.push(this.parseExpression());
        }
      }
      if (this.peek().type === 'RBRACKET') {
        this.advance();
      } else {
        this.addError('pseudocode/syntax-error', "Expected closing ']' in array literal", this.peek());
      }
      return { kind: 'array_literal', elements, line: tok.line };
    }

    if (tok.type === 'IDENT') {
      this.advance();
      if (tok.upper === 'TRUE' || tok.upper === 'VRAI') {
        return { kind: 'boolean', value: true, line: tok.line };
      }
      if (tok.upper === 'FALSE' || tok.upper === 'FAUX') {
        return { kind: 'boolean', value: false, line: tok.line };
      }
      if (tok.upper === 'INPUT' && this.peek().type === 'LPAREN' && this.peek(1).type === 'RPAREN') {
        this.advance();
        this.advance();
        return { kind: 'input_expr', line: tok.line };
      }
      if (this.peek().type === 'LPAREN') {
        const args = this.parseArgList();
        return { kind: 'call', callee: tok.value, args, line: tok.line };
      }
      if (this.peek().type === 'LBRACKET') {
        this.advance();
        const index = this.parseExpression();
        if (this.peek().type === 'RBRACKET') {
          this.advance();
        } else {
          this.addError('pseudocode/syntax-error', "Expected closing ']' in array access", this.peek());
        }
        return { kind: 'index', target: tok.value, index, line: tok.line };
      }
      return { kind: 'ident', name: tok.value, line: tok.line };
    }

    this.addError(
      'pseudocode/syntax-error',
      `Expected expression, found '${tok.value || 'end of line'}'`,
      tok
    );
    return { kind: 'number', value: 0, line: tok.line };
  }
}

export function parsePseudocode(
  source: string,
  dialect: PseudocodeDialectId = 'universal'
): ParseResult {
  const { tokens, diagnostics } = tokenizePseudocode(source);
  const parser = new PseudocodeParser(tokens, diagnostics, dialect);
  return parser.parse();
}
