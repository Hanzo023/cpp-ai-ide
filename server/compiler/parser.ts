import { TokenType, CompilerToken } from './tokens';
import {
  ASTNode,
  ProgramNode,
  TypeInfo,
  VarDeclNode,
  FunctionDeclNode,
  FunctionParam,
  StructDeclNode,
  BlockStatementNode,
  IfStatementNode,
  WhileStatementNode,
  ForStatementNode,
  ReturnStatementNode,
  ExpressionStatementNode,
  IOStreamExprNode,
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
  CastExprNode,
  DoWhileStatementNode,
  SwitchStatementNode,
  SwitchCaseNode,
  BreakStatementNode,
} from './ast';
import { CompilerDiagnostic } from '../../src/types';

export class Parser {
  private tokens: CompilerToken[];
  private current: number = 0;
  private diagnostics: CompilerDiagnostic[] = [];

  constructor(tokens: CompilerToken[]) {
    // Filter out preprocessor tokens for AST generation, but track them
    this.tokens = tokens;
  }

  public parse(): { ast: ProgramNode; diagnostics: CompilerDiagnostic[] } {
    this.current = 0;
    this.diagnostics = [];
    const declarations: ASTNode[] = [];

    while (!this.isAtEnd()) {
      // Skip preprocessor tokens or 'using namespace std;'
      if (this.match(TokenType.PREPROCESSOR)) {
        continue;
      }

      if (this.check(TokenType.USING)) {
        this.parseUsingDirective();
        continue;
      }

      try {
        const decl = this.parseTopLevelDeclaration();
        if (decl) {
          declarations.push(decl);
        }
      } catch (err: any) {
        this.synchronize();
      }
    }

    const ast: ProgramNode = {
      type: 'Program',
      line: 1,
      column: 1,
      declarations,
    };

    return { ast, diagnostics: this.diagnostics };
  }

  private parseUsingDirective() {
    this.advance(); // consume 'using'
    if (this.match(TokenType.NAMESPACE)) {
      if (this.match(TokenType.STD)) {
        this.consume(TokenType.SEMICOLON, "Expected ';' after using namespace std");
      }
    }
  }

  private parseTopLevelDeclaration(): ASTNode | null {
    if (this.check(TokenType.STRUCT) || this.check(TokenType.CLASS)) {
      return this.parseStructDeclaration();
    }

    // Type definition or function or global variable
    if (this.isTypeStart()) {
      const typeInfo = this.parseType();
      const nameToken = this.consume(TokenType.IDENTIFIER, 'Expected identifier after type');

      // Function declaration/definition
      if (this.check(TokenType.LPAREN)) {
        return this.parseFunctionDeclaration(typeInfo, nameToken);
      }

      // Global variable
      return this.parseVariableDeclarationRest(typeInfo, nameToken);
    }

    const token = this.peek();
    this.error(token, `Unexpected token '${token.value}' at top level`);
    this.advance();
    return null;
  }

  private parseStructDeclaration(): StructDeclNode {
    const structToken = this.advance(); // consume 'struct' or 'class'
    const nameToken = this.consume(TokenType.IDENTIFIER, 'Expected struct name');
    this.consume(TokenType.LBRACE, "Expected '{' after struct name");

    const members: VarDeclNode[] = [];
    while (!this.check(TokenType.RBRACE) && !this.isAtEnd()) {
      // Skip public: / private: labels
      if (this.check(TokenType.PUBLIC) || this.check(TokenType.PRIVATE)) {
        this.advance();
        this.consume(TokenType.COLON, "Expected ':' after access specifier");
        continue;
      }

      const memberType = this.parseType();
      const memberName = this.consume(TokenType.IDENTIFIER, 'Expected member name');
      const varDecl = this.parseVariableDeclarationRest(memberType, memberName);
      if (varDecl.type === 'VarDecl') {
        members.push(varDecl as VarDeclNode);
      }
    }

    this.consume(TokenType.RBRACE, "Expected '}' after struct body");
    this.consume(TokenType.SEMICOLON, "Expected ';' after struct declaration");

    return {
      type: 'StructDecl',
      line: structToken.line,
      column: structToken.column,
      name: nameToken.value,
      members,
    };
  }

  private parseFunctionDeclaration(returnType: TypeInfo, nameToken: CompilerToken): FunctionDeclNode {
    this.consume(TokenType.LPAREN, "Expected '(' after function name");
    const params: FunctionParam[] = [];

    if (!this.check(TokenType.RPAREN)) {
      do {
        if (this.check(TokenType.VOID) && this.peekNext().type === TokenType.RPAREN) {
          this.advance();
          break;
        }

        const paramType = this.parseType();
        let paramName = '';
        if (this.check(TokenType.IDENTIFIER)) {
          paramName = this.advance().value;
        }
        params.push({ dataType: paramType, name: paramName });
      } while (this.match(TokenType.COMMA));
    }

    this.consume(TokenType.RPAREN, "Expected ')' after parameters");

    // Function prototype vs definition
    let body: BlockStatementNode | undefined = undefined;
    if (this.match(TokenType.SEMICOLON)) {
      // prototype
    } else if (this.check(TokenType.LBRACE)) {
      body = this.parseBlockStatement();
    } else {
      this.error(this.peek(), "Expected '{' or ';' for function declaration");
    }

    return {
      type: 'FunctionDecl',
      line: nameToken.line,
      column: nameToken.column,
      returnType,
      name: nameToken.value,
      params,
      body,
    };
  }

  private parseVariableDeclarationRest(typeInfo: TypeInfo, nameToken: CompilerToken): ASTNode {
    // Array declaration: int arr[10];
    if (this.match(TokenType.LBRACKET)) {
      let size = 0;
      if (this.check(TokenType.NUMBER)) {
        size = parseInt(this.advance().value, 10);
      }
      this.consume(TokenType.RBRACKET, "Expected ']' after array size");
      typeInfo.isArray = true;
      typeInfo.arraySize = size;
    }

    let initializer: ASTNode | undefined = undefined;
    if (this.match(TokenType.ASSIGN)) {
      initializer = this.parseExpression();
    } else if (this.check(TokenType.LBRACE)) {
      initializer = this.parseExpression();
    } else if (this.match(TokenType.LPAREN)) {
      // Constructor initialization: int a(5);
      if (!this.check(TokenType.RPAREN)) {
        initializer = this.parseExpression();
      }
      this.consume(TokenType.RPAREN, "Expected ')' after constructor initializer");
    }

    // If scalar variable is brace-initialized with single element {5.0} or empty {}, unwrap it
    if (
      initializer &&
      initializer.type === 'LiteralExpr' &&
      (initializer as any).literalType === 'array' &&
      !typeInfo.isArray &&
      !typeInfo.baseType.includes('vector')
    ) {
      const arr = (initializer as any).value as any[];
      if (arr.length === 0) {
        (initializer as any).value = typeInfo.baseType === 'char' ? '\0' : (typeInfo.baseType === 'bool' ? false : 0);
        (initializer as any).literalType =
          typeInfo.baseType === 'char'
            ? 'char'
            : typeInfo.baseType === 'bool'
            ? 'bool'
            : typeInfo.baseType === 'float' || typeInfo.baseType === 'double'
            ? 'float'
            : 'int';
      } else if (arr.length === 1) {
        (initializer as any).value = arr[0];
        (initializer as any).literalType =
          typeof arr[0] === 'number'
            ? typeInfo.baseType === 'float' || typeInfo.baseType === 'double'
              ? 'float'
              : 'int'
            : typeof arr[0] === 'string'
            ? typeInfo.baseType === 'char'
              ? 'char'
              : 'string'
            : 'int';
      }
    }

    this.consume(TokenType.SEMICOLON, "Expected ';' after variable declaration");

    return {
      type: 'VarDecl',
      line: nameToken.line,
      column: nameToken.column,
      dataType: typeInfo,
      name: nameToken.value,
      initializer,
    } as VarDeclNode;
  }

  private parseBlockStatement(): BlockStatementNode {
    const lbrace = this.consume(TokenType.LBRACE, "Expected '{'");
    const statements: ASTNode[] = [];

    while (!this.check(TokenType.RBRACE) && !this.isAtEnd()) {
      const stmt = this.parseStatement();
      if (stmt) {
        statements.push(stmt);
      }
    }

    this.consume(TokenType.RBRACE, "Expected '}'");

    return {
      type: 'BlockStatement',
      line: lbrace.line,
      column: lbrace.column,
      statements,
    };
  }

  private parseStatement(): ASTNode | null {
    if (this.check(TokenType.LBRACE)) {
      return this.parseBlockStatement();
    }
    if (this.match(TokenType.IF)) {
      return this.parseIfStatement();
    }
    if (this.match(TokenType.WHILE)) {
      return this.parseWhileStatement();
    }
    if (this.match(TokenType.DO)) {
      return this.parseDoWhileStatement();
    }
    if (this.match(TokenType.FOR)) {
      return this.parseForStatement();
    }
    if (this.match(TokenType.SWITCH)) {
      return this.parseSwitchStatement();
    }
    if (this.match(TokenType.RETURN)) {
      return this.parseReturnStatement();
    }
    if (this.match(TokenType.DELETE)) {
      return this.parseDeleteStatement();
    }
    if (this.check(TokenType.IDENTIFIER) && this.peek().value === 'break') {
      const tok = this.advance();
      this.consume(TokenType.SEMICOLON, "Expected ';' after 'break'");
      return {
        type: 'BreakStatement',
        line: tok.line,
        column: tok.column,
      } as BreakStatementNode;
    }

    // Local variable declaration
    if (this.isTypeStart()) {
      const typeInfo = this.parseType();
      const nameToken = this.consume(TokenType.IDENTIFIER, 'Expected identifier after type');
      return this.parseVariableDeclarationRest(typeInfo, nameToken);
    }

    // Expression statement
    return this.parseExpressionStatement();
  }

  private parseDoWhileStatement(): DoWhileStatementNode {
    const doToken = this.previous();
    const body = this.parseStatement()!;
    this.consume(TokenType.WHILE, "Expected 'while' after do body");
    this.consume(TokenType.LPAREN, "Expected '(' after 'while'");
    const condition = this.parseExpression();
    this.consume(TokenType.RPAREN, "Expected ')' after condition");
    this.consume(TokenType.SEMICOLON, "Expected ';' after do-while statement");

    return {
      type: 'DoWhileStatement',
      line: doToken.line,
      column: doToken.column,
      body,
      condition,
    };
  }

  private parseSwitchStatement(): SwitchStatementNode {
    const switchToken = this.previous();
    this.consume(TokenType.LPAREN, "Expected '(' after 'switch'");
    const discriminant = this.parseExpression();
    this.consume(TokenType.RPAREN, "Expected ')' after switch condition");
    this.consume(TokenType.LBRACE, "Expected '{' to start switch body");

    const cases: SwitchCaseNode[] = [];
    while (!this.check(TokenType.RBRACE) && !this.isAtEnd()) {
      if (this.match(TokenType.CASE)) {
        const caseTok = this.previous();
        const test = this.parseExpression();
        this.consume(TokenType.COLON, "Expected ':' after case value");
        const consequent: ASTNode[] = [];
        while (!this.check(TokenType.CASE) && !this.check(TokenType.DEFAULT) && !this.check(TokenType.RBRACE) && !this.isAtEnd()) {
          const s = this.parseStatement();
          if (s) consequent.push(s);
        }
        cases.push({
          type: 'SwitchCase',
          line: caseTok.line,
          column: caseTok.column,
          test,
          consequent,
        });
      } else if (this.match(TokenType.DEFAULT)) {
        const defTok = this.previous();
        this.consume(TokenType.COLON, "Expected ':' after default");
        const consequent: ASTNode[] = [];
        while (!this.check(TokenType.CASE) && !this.check(TokenType.DEFAULT) && !this.check(TokenType.RBRACE) && !this.isAtEnd()) {
          const s = this.parseStatement();
          if (s) consequent.push(s);
        }
        cases.push({
          type: 'SwitchCase',
          line: defTok.line,
          column: defTok.column,
          consequent,
        });
      } else {
        const s = this.parseStatement();
        if (cases.length > 0 && s) {
          cases[cases.length - 1].consequent.push(s);
        }
      }
    }

    this.consume(TokenType.RBRACE, "Expected '}' after switch body");

    return {
      type: 'SwitchStatement',
      line: switchToken.line,
      column: switchToken.column,
      discriminant,
      cases,
    };
  }

  private parseIfStatement(): IfStatementNode {
    const ifToken = this.previous();
    this.consume(TokenType.LPAREN, "Expected '(' after 'if'");
    const condition = this.parseExpression();
    this.consume(TokenType.RPAREN, "Expected ')' after condition");

    const thenBranch = this.parseStatement()!;
    let elseBranch: ASTNode | undefined = undefined;

    if (this.match(TokenType.ELSE)) {
      elseBranch = this.parseStatement()!;
    }

    return {
      type: 'IfStatement',
      line: ifToken.line,
      column: ifToken.column,
      condition,
      thenBranch,
      elseBranch,
    };
  }

  private parseWhileStatement(): WhileStatementNode {
    const whileToken = this.previous();
    this.consume(TokenType.LPAREN, "Expected '(' after 'while'");
    const condition = this.parseExpression();
    this.consume(TokenType.RPAREN, "Expected ')' after condition");

    const body = this.parseStatement()!;

    return {
      type: 'WhileStatement',
      line: whileToken.line,
      column: whileToken.column,
      condition,
      body,
    };
  }

  private parseForStatement(): ForStatementNode {
    const forToken = this.previous();
    this.consume(TokenType.LPAREN, "Expected '(' after 'for'");

    let init: ASTNode | undefined = undefined;
    if (!this.match(TokenType.SEMICOLON)) {
      if (this.isTypeStart()) {
        const typeInfo = this.parseType();
        const nameToken = this.consume(TokenType.IDENTIFIER, 'Expected variable name in for-loop');

        // Check for range-based for: for (const auto& item : items)
        if (this.match(TokenType.COLON)) {
          const rangeExpr = this.parseExpression();
          this.consume(TokenType.RPAREN, "Expected ')' after for range");
          const body = this.parseStatement()!;
          return {
            type: 'ForStatement',
            line: forToken.line,
            column: forToken.column,
            init: {
              type: 'VarDecl',
              line: nameToken.line,
              column: nameToken.column,
              dataType: typeInfo,
              name: nameToken.value,
            } as VarDeclNode,
            condition: rangeExpr,
            body,
            isRangeFor: true,
          };
        }

        init = this.parseVariableDeclarationRest(typeInfo, nameToken);
      } else {
        init = this.parseExpressionStatement();
      }
    }

    let condition: ASTNode | undefined = undefined;
    if (!this.check(TokenType.SEMICOLON)) {
      condition = this.parseExpression();
    }
    this.consume(TokenType.SEMICOLON, "Expected ';' after loop condition");

    let update: ASTNode | undefined = undefined;
    if (!this.check(TokenType.RPAREN)) {
      update = this.parseExpression();
    }
    this.consume(TokenType.RPAREN, "Expected ')' after for clauses");

    const body = this.parseStatement()!;

    return {
      type: 'ForStatement',
      line: forToken.line,
      column: forToken.column,
      init,
      condition,
      update,
      body,
    };
  }

  private parseReturnStatement(): ReturnStatementNode {
    const retToken = this.previous();
    let value: ASTNode | undefined = undefined;

    if (!this.check(TokenType.SEMICOLON)) {
      value = this.parseExpression();
    }

    this.consume(TokenType.SEMICOLON, "Expected ';' after return value");

    return {
      type: 'ReturnStatement',
      line: retToken.line,
      column: retToken.column,
      value,
    };
  }

  private parseDeleteStatement(): DeleteExprNode {
    const delToken = this.previous();
    let isArray = false;

    if (this.match(TokenType.LBRACKET)) {
      this.consume(TokenType.RBRACKET, "Expected ']' after '[' for delete[]");
      isArray = true;
    }

    const target = this.parsePrimary();
    this.consume(TokenType.SEMICOLON, "Expected ';' after delete statement");

    return {
      type: 'DeleteExpr',
      line: delToken.line,
      column: delToken.column,
      target,
      isArray,
    };
  }

  private parseExpressionStatement(): ExpressionStatementNode {
    const expr = this.parseExpression();
    this.consume(TokenType.SEMICOLON, "Expected ';' after expression");
    return {
      type: 'ExpressionStatement',
      line: expr.line,
      column: expr.column,
      expression: expr,
    };
  }

  // Expression Parsing with Operator Precedence
  public parseExpression(): ASTNode {
    return this.parseAssignment();
  }

  private parseAssignment(): ASTNode {
    const expr = this.parseIOStream();

    if (
      this.match(TokenType.ASSIGN) ||
      this.match(TokenType.PLUS_ASSIGN) ||
      this.match(TokenType.MINUS_ASSIGN) ||
      this.match(TokenType.MULT_ASSIGN) ||
      this.match(TokenType.DIV_ASSIGN)
    ) {
      const opToken = this.previous();
      const value = this.parseAssignment();
      return {
        type: 'AssignmentExpr',
        line: opToken.line,
        column: opToken.column,
        operator: opToken.value,
        target: expr,
        value,
      } as AssignmentExprNode;
    }

    return expr;
  }

  private parseIOStream(): ASTNode {
    // Handle: cout << a << b << endl; or std::cout << ...
    // Handle: cin >> a >> b;
    if (
      this.check(TokenType.COUT) ||
      this.check(TokenType.CIN) ||
      (this.check(TokenType.STD) && this.peekNext().type === TokenType.SCOPE_RES)
    ) {
      let isStd = false;
      if (this.match(TokenType.STD)) {
        this.consume(TokenType.SCOPE_RES, "Expected '::' after std");
        isStd = true;
      }

      if (this.check(TokenType.COUT) || this.check(TokenType.CIN)) {
        const streamToken = this.advance();
        const stream = streamToken.type === TokenType.COUT ? 'cout' : 'cin';
        const expectedOp = stream === 'cout' ? TokenType.STREAM_INSERT : TokenType.STREAM_EXTRACT;
        const opSymbol = stream === 'cout' ? '<<' : '>>';
        const args: ASTNode[] = [];

        while (this.match(expectedOp)) {
          // Check for endl or std::endl
          if (this.match(TokenType.ENDL)) {
            args.push({
              type: 'LiteralExpr',
              line: this.previous().line,
              column: this.previous().column,
              value: '\n',
              literalType: 'string',
            });
            continue;
          }
          if (this.check(TokenType.STD) && this.peekNext().type === TokenType.SCOPE_RES) {
            this.advance(); // std
            this.advance(); // ::
            if (this.match(TokenType.ENDL)) {
              args.push({
                type: 'LiteralExpr',
                line: this.previous().line,
                column: this.previous().column,
                value: '\n',
                literalType: 'string',
              });
              continue;
            }
          }

          args.push(this.parseLogicalOr());
        }

        return {
          type: 'IOStreamExpr',
          line: streamToken.line,
          column: streamToken.column,
          stream,
          op: opSymbol,
          args,
        } as IOStreamExprNode;
      }
    }

    return this.parseLogicalOr();
  }

  private parseLogicalOr(): ASTNode {
    let expr = this.parseLogicalAnd();

    while (this.match(TokenType.LOGICAL_OR)) {
      const op = this.previous();
      const right = this.parseLogicalAnd();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: '||',
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseLogicalAnd(): ASTNode {
    let expr = this.parseBitwiseOr();

    while (this.match(TokenType.LOGICAL_AND)) {
      const op = this.previous();
      const right = this.parseBitwiseOr();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: '&&',
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseBitwiseOr(): ASTNode {
    let expr = this.parseBitwiseXor();

    while (this.match(TokenType.BIT_OR)) {
      const op = this.previous();
      const right = this.parseBitwiseXor();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: '|',
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseBitwiseXor(): ASTNode {
    let expr = this.parseBitwiseAnd();

    while (this.match(TokenType.BIT_XOR)) {
      const op = this.previous();
      const right = this.parseBitwiseAnd();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: '^',
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseBitwiseAnd(): ASTNode {
    let expr = this.parseEquality();

    while (this.match(TokenType.BIT_AND)) {
      const op = this.previous();
      const right = this.parseEquality();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: '&',
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseEquality(): ASTNode {
    let expr = this.parseRelational();

    while (this.match(TokenType.EQUAL) || this.match(TokenType.NOT_EQUAL)) {
      const op = this.previous();
      const right = this.parseRelational();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: op.value,
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseRelational(): ASTNode {
    let expr = this.parseAdditive();

    while (
      this.match(TokenType.LESS) ||
      this.match(TokenType.LESS_EQUAL) ||
      this.match(TokenType.GREATER) ||
      this.match(TokenType.GREATER_EQUAL)
    ) {
      const op = this.previous();
      const right = this.parseAdditive();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: op.value,
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseAdditive(): ASTNode {
    let expr = this.parseMultiplicative();

    while (this.match(TokenType.PLUS) || this.match(TokenType.MINUS)) {
      const op = this.previous();
      const right = this.parseMultiplicative();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: op.value,
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseMultiplicative(): ASTNode {
    let expr = this.parseUnary();

    while (this.match(TokenType.MULTIPLY) || this.match(TokenType.DIVIDE) || this.match(TokenType.MODULO)) {
      const op = this.previous();
      const right = this.parseUnary();
      expr = {
        type: 'BinaryExpr',
        line: op.line,
        column: op.column,
        operator: op.value,
        left: expr,
        right,
      } as BinaryExprNode;
    }

    return expr;
  }

  private parseUnary(): ASTNode {
    // C++ named casts: static_cast<type>(expr), reinterpret_cast<type>(expr), etc.
    if (
      this.match(TokenType.STATIC_CAST) ||
      this.match(TokenType.REINTERPRET_CAST) ||
      this.match(TokenType.CONST_CAST) ||
      this.match(TokenType.DYNAMIC_CAST)
    ) {
      const castTok = this.previous();
      this.consume(TokenType.LESS, "Expected '<' after cast operator");
      const targetType = this.parseType();
      this.consume(TokenType.GREATER, "Expected '>' after cast target type");
      this.consume(TokenType.LPAREN, "Expected '(' after cast type");
      const expr = this.parseExpression();
      this.consume(TokenType.RPAREN, "Expected ')' after cast expression");
      return {
        type: 'CastExpr',
        line: castTok.line,
        column: castTok.column,
        targetType,
        expression: expr,
        castKind: castTok.value as any,
      } as CastExprNode;
    }

    // C-style cast: (type)expr
    if (this.isCastAhead()) {
      const lparen = this.consume(TokenType.LPAREN, "Expected '(' in cast");
      const targetType = this.parseType();
      this.consume(TokenType.RPAREN, "Expected ')' after cast type");
      const expr = this.parseUnary();
      return {
        type: 'CastExpr',
        line: lparen.line,
        column: lparen.column,
        targetType,
        expression: expr,
        castKind: 'c-style',
      } as CastExprNode;
    }

    if (
      this.match(TokenType.LOGICAL_NOT) ||
      this.match(TokenType.MINUS) ||
      this.match(TokenType.PLUS) ||
      this.match(TokenType.INCREMENT) ||
      this.match(TokenType.DECREMENT) ||
      this.match(TokenType.MULTIPLY) || // Pointer dereference *ptr
      this.match(TokenType.BIT_AND) // Address-of &var
    ) {
      const op = this.previous();
      const argument = this.parseUnary();
      return {
        type: 'UnaryExpr',
        line: op.line,
        column: op.column,
        operator: op.value,
        argument,
        prefix: true,
      } as UnaryExprNode;
    }

    if (this.match(TokenType.NEW)) {
      const newTok = this.previous();
      const typeInfo = this.parseType();
      let sizeExpr: ASTNode | undefined = undefined;
      if (this.match(TokenType.LBRACKET)) {
        sizeExpr = this.parseExpression();
        this.consume(TokenType.RBRACKET, "Expected ']' after array size in new expression");
      }
      return {
        type: 'NewExpr',
        line: newTok.line,
        column: newTok.column,
        dataType: typeInfo,
        sizeExpr,
      } as NewExprNode;
    }

    return this.parsePostfix();
  }

  private parsePostfix(): ASTNode {
    let expr = this.parsePrimary();

    while (true) {
      // Function call: expr(arg1, arg2)
      if (this.match(TokenType.LPAREN)) {
        const lparen = this.previous();
        const args: ASTNode[] = [];
        if (!this.check(TokenType.RPAREN)) {
          do {
            args.push(this.parseExpression());
          } while (this.match(TokenType.COMMA));
        }
        this.consume(TokenType.RPAREN, "Expected ')' after function arguments");
        const calleeName =
          expr.type === 'IdentifierExpr'
            ? (expr as IdentifierExprNode).name
            : expr.type === 'MemberAccessExpr'
            ? (expr as MemberAccessExprNode).member
            : 'unknown';
        expr = {
          type: 'CallExpr',
          line: lparen.line,
          column: lparen.column,
          callee: calleeName,
          calleeExpr: expr,
          arguments: args,
        } as CallExprNode;
        continue;
      }

      // Array indexing: expr[index]
      if (this.match(TokenType.LBRACKET)) {
        const lbracket = this.previous();
        const index = this.parseExpression();
        this.consume(TokenType.RBRACKET, "Expected ']' after index");
        expr = {
          type: 'IndexAccessExpr',
          line: lbracket.line,
          column: lbracket.column,
          target: expr,
          index,
        } as IndexAccessExprNode;
        continue;
      }

      // Member access: expr.member or expr->member
      if (this.match(TokenType.DOT) || this.match(TokenType.ARROW)) {
        const op = this.previous();
        const member = this.consume(TokenType.IDENTIFIER, 'Expected member identifier');
        expr = {
          type: 'MemberAccessExpr',
          line: op.line,
          column: op.column,
          target: expr,
          member: member.value,
          isArrow: op.type === TokenType.ARROW,
        } as MemberAccessExprNode;
        continue;
      }

      // Postfix ++ or --
      if (this.match(TokenType.INCREMENT) || this.match(TokenType.DECREMENT)) {
        const op = this.previous();
        expr = {
          type: 'UnaryExpr',
          line: op.line,
          column: op.column,
          operator: op.value,
          argument: expr,
          prefix: false,
        } as UnaryExprNode;
        continue;
      }

      break;
    }

    return expr;
  }

  private parsePrimary(): ASTNode {
    // Functional cast support: int('a'), char(65), etc.
    if (
      (this.check(TokenType.INT) ||
        this.check(TokenType.CHAR) ||
        this.check(TokenType.SHORT) ||
        this.check(TokenType.LONG) ||
        this.check(TokenType.FLOAT) ||
        this.check(TokenType.DOUBLE) ||
        this.check(TokenType.BOOL)) &&
      this.tokens[this.current + 1]?.type === TokenType.LPAREN
    ) {
      const typeTok = this.peek();
      const targetType = this.parseType();
      this.consume(TokenType.LPAREN, "Expected '(' after type name in functional cast");
      const expr = this.parseExpression();
      this.consume(TokenType.RPAREN, "Expected ')' after expression in functional cast");
      return {
        type: 'CastExpr',
        line: typeTok.line,
        column: typeTok.column,
        targetType,
        expression: expr,
        castKind: 'functional',
      } as CastExprNode;
    }

    if (this.match(TokenType.NUMBER)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: parseInt(tok.value, 10),
        literalType: 'int',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.FLOAT_LITERAL)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: parseFloat(tok.value),
        literalType: 'float',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.STRING_LITERAL)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: tok.value,
        literalType: 'string',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.CHAR_LITERAL)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: tok.value,
        literalType: 'char',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.TRUE)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: true,
        literalType: 'bool',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.FALSE)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: false,
        literalType: 'bool',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.NULLPTR)) {
      const tok = this.previous();
      return {
        type: 'LiteralExpr',
        line: tok.line,
        column: tok.column,
        value: null,
        literalType: 'nullptr',
      } as LiteralExprNode;
    }

    if (this.match(TokenType.IDENTIFIER)) {
      const tok = this.previous();
      return {
        type: 'IdentifierExpr',
        line: tok.line,
        column: tok.column,
        name: tok.value,
      } as IdentifierExprNode;
    }

    if (this.match(TokenType.LPAREN)) {
      const expr = this.parseExpression();
      this.consume(TokenType.RPAREN, "Expected ')' after expression");
      return expr;
    }

    // Initializer list support: {"item1", "item2"} or {1, 2, 3}
    if (this.match(TokenType.LBRACE)) {
      const lbrace = this.previous();
      const elements: ASTNode[] = [];
      if (!this.check(TokenType.RBRACE)) {
        do {
          if (this.check(TokenType.RBRACE)) break;
          elements.push(this.parseExpression());
        } while (this.match(TokenType.COMMA));
      }
      this.consume(TokenType.RBRACE, "Expected '}' after initializer list");
      return {
        type: 'LiteralExpr',
        line: lbrace.line,
        column: lbrace.column,
        value: elements.map((e: any) => e.value ?? 0),
        literalType: 'array',
      } as any;
    }

    const tok = this.peek();
    this.error(tok, `Expected expression, found '${tok.value}'`);
    this.advance();
    return {
      type: 'LiteralExpr',
      line: tok.line,
      column: tok.column,
      value: 0,
      literalType: 'int',
    };
  }

  // Type Parsing Helpers
  private isTypeStart(): boolean {
    const t = this.peek().type;
    if (
      t === TokenType.INT ||
      t === TokenType.FLOAT ||
      t === TokenType.DOUBLE ||
      t === TokenType.CHAR ||
      t === TokenType.SHORT ||
      t === TokenType.LONG ||
      t === TokenType.BOOL ||
      t === TokenType.VOID ||
      t === TokenType.AUTO ||
      t === TokenType.CONST ||
      t === TokenType.CONSTEXPR
    ) {
      return true;
    }
    if (t === TokenType.STD && this.peekNext().type === TokenType.SCOPE_RES) {
      const third = this.tokens[this.current + 2];
      if (third && (third.type === TokenType.IDENTIFIER || this.isKnownTypeName(third.value))) {
        return true;
      }
      return false;
    }
    return t === TokenType.IDENTIFIER && this.isKnownTypeName(this.peek().value);
  }

  private isKnownTypeName(name: string): boolean {
    // Treat capitalized identifiers or common type names as types
    return (
      /^[A-Z]/.test(name) ||
      ['string', 'size_t', 'vector', 'pair', 'map', 'set', 'auto', 'short', 'long', 'unsigned', 'signed', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t'].includes(name)
    );
  }

  private isCastAhead(): boolean {
    if (!this.check(TokenType.LPAREN)) return false;
    let idx = this.current + 1;
    if (idx >= this.tokens.length) return false;

    // Optional const
    if (this.tokens[idx].type === TokenType.CONST) {
      idx++;
    }

    if (idx >= this.tokens.length) return false;

    // Check if token at idx is a type
    const tok = this.tokens[idx];
    const isBuiltinType =
      tok.type === TokenType.INT ||
      tok.type === TokenType.CHAR ||
      tok.type === TokenType.SHORT ||
      tok.type === TokenType.LONG ||
      tok.type === TokenType.FLOAT ||
      tok.type === TokenType.DOUBLE ||
      tok.type === TokenType.BOOL ||
      tok.type === TokenType.VOID;

    const isStdType =
      tok.type === TokenType.STD &&
      idx + 2 < this.tokens.length &&
      this.tokens[idx + 1].type === TokenType.SCOPE_RES;

    const isNamedType =
      tok.type === TokenType.IDENTIFIER && this.isKnownTypeName(tok.value);

    if (!isBuiltinType && !isStdType && !isNamedType) {
      return false;
    }

    if (isStdType) {
      idx += 3;
    } else {
      idx++;
    }

    // Optional second word for compound types like "long long" or "unsigned int"
    if (idx < this.tokens.length) {
      const nextTok = this.tokens[idx];
      if (
        nextTok.type === TokenType.INT ||
        nextTok.type === TokenType.CHAR ||
        nextTok.type === TokenType.SHORT ||
        nextTok.type === TokenType.LONG
      ) {
        idx++;
      }
    }

    // Optional pointer asterisks or reference
    while (
      idx < this.tokens.length &&
      (this.tokens[idx].type === TokenType.MULTIPLY || this.tokens[idx].type === TokenType.BIT_AND)
    ) {
      idx++;
    }

    // Must be closed by RPAREN
    if (idx >= this.tokens.length || this.tokens[idx].type !== TokenType.RPAREN) {
      return false;
    }

    // The token after RPAREN must NOT be a delimiter where expression cannot follow
    const afterRparen = this.tokens[idx + 1];
    if (
      afterRparen &&
      (afterRparen.type === TokenType.SEMICOLON ||
        afterRparen.type === TokenType.COMMA ||
        afterRparen.type === TokenType.RPAREN ||
        afterRparen.type === TokenType.RBRACKET ||
        afterRparen.type === TokenType.RBRACE ||
        afterRparen.type === TokenType.EOF)
    ) {
      return false;
    }

    return true;
  }

  private parseType(): TypeInfo {
    let isConst = false;
    let isConstexpr = false;
    if (this.match(TokenType.CONSTEXPR)) {
      isConst = true;
      isConstexpr = true;
    } else if (this.match(TokenType.CONST)) {
      isConst = true;
    }

    let baseType = '';
    if (this.match(TokenType.STD)) {
      if (this.match(TokenType.SCOPE_RES)) {
        const typeToken = this.consume(TokenType.IDENTIFIER, 'Expected type identifier after std::');
        baseType = `std::${typeToken.value}`;
      } else {
        baseType = 'std';
      }
    } else {
      const baseToken = this.advance();
      baseType = baseToken.value;
      if (
        (baseType === 'unsigned' || baseType === 'signed' || baseType === 'long') &&
        (this.check(TokenType.INT) ||
          this.check(TokenType.CHAR) ||
          this.check(TokenType.SHORT) ||
          this.check(TokenType.LONG))
      ) {
        baseType += ' ' + this.advance().value;
      }
    }

    // Skip template argument list if present: <std::string>, <int>, etc.
    if (this.match(TokenType.LESS)) {
      let depth = 1;
      while (depth > 0 && !this.isAtEnd()) {
        if (this.check(TokenType.LESS)) depth++;
        else if (this.check(TokenType.GREATER)) depth--;
        this.advance();
      }
    }

    let isPointer = false;
    let pointerDepth = 0;
    while (this.match(TokenType.MULTIPLY)) {
      isPointer = true;
      pointerDepth++;
    }

    let isReference = false;
    if (this.match(TokenType.BIT_AND)) {
      isReference = true;
    }

    return {
      baseType,
      isPointer,
      pointerDepth,
      isReference,
      isConst,
      isConstexpr,
      isArray: false,
    };
  }

  // Utility Parsing Methods
  private match(type: TokenType): boolean {
    if (this.check(type)) {
      this.advance();
      return true;
    }
    return false;
  }

  private check(type: TokenType): boolean {
    if (this.isAtEnd()) return false;
    return this.peek().type === type;
  }

  private advance(): CompilerToken {
    if (!this.isAtEnd()) this.current++;
    return this.previous();
  }

  private isAtEnd(): boolean {
    return this.peek().type === TokenType.EOF;
  }

  private peek(): CompilerToken {
    return this.tokens[this.current] || { type: TokenType.EOF, value: '', line: 1, column: 1, length: 0 };
  }

  private peekNext(): CompilerToken {
    return this.tokens[this.current + 1] || { type: TokenType.EOF, value: '', line: 1, column: 1, length: 0 };
  }

  private previous(): CompilerToken {
    return this.tokens[this.current - 1];
  }

  private consume(type: TokenType, message: string): CompilerToken {
    if (this.check(type)) return this.advance();
    this.error(this.peek(), message);
    if (!this.isAtEnd()) {
      return this.advance();
    }
    return this.peek();
  }

  private error(token: CompilerToken, message: string) {
    if (this.diagnostics.filter((d) => d.severity === 'error').length >= 10) {
      return; // Cap error cascading like GCC/Clang -fmax-errors=10
    }
    this.diagnostics.push({
      severity: 'error',
      message,
      line: token.line,
      column: token.column,
      ruleId: 'parser/syntax-error',
    });
  }

  private synchronize() {
    this.advance();

    while (!this.isAtEnd()) {
      if (this.previous().type === TokenType.SEMICOLON) return;

      switch (this.peek().type) {
        case TokenType.INT:
        case TokenType.FLOAT:
        case TokenType.DOUBLE:
        case TokenType.CHAR:
        case TokenType.BOOL:
        case TokenType.VOID:
        case TokenType.IF:
        case TokenType.WHILE:
        case TokenType.FOR:
        case TokenType.RETURN:
        case TokenType.STRUCT:
        case TokenType.CLASS:
          return;
      }

      this.advance();
    }
  }
}
