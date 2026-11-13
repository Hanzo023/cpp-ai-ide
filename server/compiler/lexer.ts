import { TokenType, CompilerToken } from './tokens';
import { CompilerDiagnostic } from '../../src/types';

export class Lexer {
  private source: string;
  private cursor: number = 0;
  private line: number = 1;
  private column: number = 1;
  private tokens: CompilerToken[] = [];
  private diagnostics: CompilerDiagnostic[] = [];

  constructor(source: string) {
    this.source = source;
  }

  public tokenize(): { tokens: CompilerToken[]; diagnostics: CompilerDiagnostic[] } {
    this.tokens = [];
    this.diagnostics = [];
    this.cursor = 0;
    this.line = 1;
    this.column = 1;

    while (!this.isAtEnd()) {
      const char = this.peek();

      // Whitespace
      if (char === ' ' || char === '\t' || char === '\r') {
        this.advance();
        continue;
      }

      // Newlines
      if (char === '\n') {
        this.line++;
        this.column = 1;
        this.cursor++;
        continue;
      }

      // Preprocessor directives (#include, #define, etc.)
      if (char === '#') {
        this.tokenizePreprocessor();
        continue;
      }

      // Comments: // or /* */
      if (char === '/' && this.peekNext() === '/') {
        this.skipLineComment();
        continue;
      }
      if (char === '/' && this.peekNext() === '*') {
        this.skipBlockComment();
        continue;
      }

      // String literals
      if (char === '"') {
        this.tokenizeString();
        continue;
      }

      // Character literals
      if (char === "'") {
        this.tokenizeChar();
        continue;
      }

      // Numbers
      if (this.isDigit(char) || (char === '.' && this.isDigit(this.peekNext()))) {
        this.tokenizeNumber();
        continue;
      }

      // Identifiers and Keywords
      if (this.isAlpha(char) || char === '_') {
        this.tokenizeIdentifierOrKeyword();
        continue;
      }

      // Operators and Delimiters
      this.tokenizeOperatorOrDelimiter();
    }

    this.tokens.push({
      type: TokenType.EOF,
      value: '',
      line: this.line,
      column: this.column,
      length: 0,
    });

    return { tokens: this.tokens, diagnostics: this.diagnostics };
  }

  private isAtEnd(): boolean {
    return this.cursor >= this.source.length;
  }

  private peek(): string {
    if (this.isAtEnd()) return '\0';
    return this.source[this.cursor];
  }

  private peekNext(): string {
    if (this.cursor + 1 >= this.source.length) return '\0';
    return this.source[this.cursor + 1];
  }

  private advance(): string {
    const char = this.peek();
    this.cursor++;
    this.column++;
    return char;
  }

  private match(expected: string): boolean {
    if (this.isAtEnd() || this.source[this.cursor] !== expected) {
      return false;
    }
    this.cursor++;
    this.column++;
    return true;
  }

  private isDigit(char: string): boolean {
    return char >= '0' && char <= '9';
  }

  private isAlpha(char: string): boolean {
    return (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');
  }

  private isAlphaNumeric(char: string): boolean {
    return this.isAlpha(char) || this.isDigit(char) || char === '_';
  }

  private addToken(type: TokenType, value: string, startCol: number, startLine: number) {
    this.tokens.push({
      type,
      value,
      line: startLine,
      column: startCol,
      length: value.length,
    });
  }

  private skipLineComment() {
    while (!this.isAtEnd() && this.peek() !== '\n') {
      this.advance();
    }
  }

  private skipBlockComment() {
    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // consume '/'
    this.advance(); // consume '*'

    while (!this.isAtEnd()) {
      if (this.peek() === '*' && this.peekNext() === '/') {
        this.advance(); // consume '*'
        this.advance(); // consume '/'
        return;
      }
      if (this.peek() === '\n') {
        this.line++;
        this.column = 1;
        this.cursor++;
      } else {
        this.advance();
      }
    }

    this.diagnostics.push({
      severity: 'error',
      message: 'Unterminated block comment',
      line: startLine,
      column: startCol,
      ruleId: 'lexer/unterminated-comment',
    });
  }

  private tokenizePreprocessor() {
    const startLine = this.line;
    const startCol = this.column;
    let value = '';

    while (!this.isAtEnd() && this.peek() !== '\n') {
      value += this.advance();
    }

    this.addToken(TokenType.PREPROCESSOR, value, startCol, startLine);
  }

  private tokenizeString() {
    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // consume opening quote
    let value = '';

    while (!this.isAtEnd() && this.peek() !== '"') {
      if (this.peek() === '\n') {
        this.diagnostics.push({
          severity: 'error',
          message: 'Newline in string constant',
          line: this.line,
          column: this.column,
          ruleId: 'lexer/newline-in-string',
        });
        break;
      }

      if (this.peek() === '\\') {
        this.advance();
        const esc = this.peek();
        if (esc === 'n') value += '\n';
        else if (esc === 't') value += '\t';
        else if (esc === 'r') value += '\r';
        else if (esc === '\\') value += '\\';
        else if (esc === '"') value += '"';
        else if (esc === '0') value += '\0';
        else value += esc;
        this.advance();
      } else {
        value += this.advance();
      }
    }

    if (this.isAtEnd() || this.peek() !== '"') {
      this.diagnostics.push({
        severity: 'error',
        message: 'Unterminated string literal',
        line: startLine,
        column: startCol,
        ruleId: 'lexer/unterminated-string',
      });
      return;
    }

    this.advance(); // consume closing quote
    this.addToken(TokenType.STRING_LITERAL, value, startCol, startLine);
  }

  private tokenizeChar() {
    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // consume opening single quote
    let charVal = '';

    if (this.peek() === '\\') {
      this.advance();
      const esc = this.peek();
      if (esc === 'n') charVal = '\n';
      else if (esc === 't') charVal = '\t';
      else if (esc === 'r') charVal = '\r';
      else if (esc === '\\') charVal = '\\';
      else if (esc === "'") charVal = "'";
      else if (esc === '0') charVal = '\0';
      else charVal = esc;
      this.advance();
    } else if (this.peek() !== "'") {
      charVal = this.advance();
    }

    if (this.isAtEnd() || this.peek() !== "'") {
      this.diagnostics.push({
        severity: 'error',
        message: 'Unterminated character literal',
        line: startLine,
        column: startCol,
        ruleId: 'lexer/unterminated-char',
      });
      return;
    }

    this.advance(); // consume closing single quote
    this.addToken(TokenType.CHAR_LITERAL, charVal, startCol, startLine);
  }

  private tokenizeNumber() {
    const startLine = this.line;
    const startCol = this.column;
    let numStr = '';
    let isFloat = false;

    while (this.isDigit(this.peek())) {
      numStr += this.advance();
    }

    if (this.peek() === '.' && this.isDigit(this.peekNext())) {
      isFloat = true;
      numStr += this.advance(); // consume '.'
      while (this.isDigit(this.peek())) {
        numStr += this.advance();
      }
    }

    // Optional exponent (e.g. 1e5 or 2.5e-3)
    if (this.peek() === 'e' || this.peek() === 'E') {
      isFloat = true;
      numStr += this.advance();
      if (this.peek() === '+' || this.peek() === '-') {
        numStr += this.advance();
      }
      while (this.isDigit(this.peek())) {
        numStr += this.advance();
      }
    }

    // Optional 'f' suffix (float literal)
    if (this.peek() === 'f' || this.peek() === 'F') {
      isFloat = true;
      numStr += this.advance();
    }

    this.addToken(
      isFloat ? TokenType.FLOAT_LITERAL : TokenType.NUMBER,
      numStr,
      startCol,
      startLine
    );
  }

  private tokenizeIdentifierOrKeyword() {
    const startLine = this.line;
    const startCol = this.column;
    let ident = '';

    while (this.isAlphaNumeric(this.peek())) {
      ident += this.advance();
    }

    const keywords: Record<string, TokenType> = {
      int: TokenType.INT,
      float: TokenType.FLOAT,
      double: TokenType.DOUBLE,
      char: TokenType.CHAR,
      short: TokenType.SHORT,
      long: TokenType.LONG,
      bool: TokenType.BOOL,
      void: TokenType.VOID,
      auto: TokenType.AUTO,
      const: TokenType.CONST,
      constexpr: TokenType.CONSTEXPR,
      static_cast: TokenType.STATIC_CAST,
      reinterpret_cast: TokenType.REINTERPRET_CAST,
      const_cast: TokenType.CONST_CAST,
      dynamic_cast: TokenType.DYNAMIC_CAST,
      if: TokenType.IF,
      else: TokenType.ELSE,
      while: TokenType.WHILE,
      do: TokenType.DO,
      for: TokenType.FOR,
      switch: TokenType.SWITCH,
      case: TokenType.CASE,
      default: TokenType.DEFAULT,
      return: TokenType.RETURN,
      struct: TokenType.STRUCT,
      class: TokenType.CLASS,
      public: TokenType.PUBLIC,
      private: TokenType.PRIVATE,
      new: TokenType.NEW,
      delete: TokenType.DELETE,
      nullptr: TokenType.NULLPTR,
      true: TokenType.TRUE,
      false: TokenType.FALSE,
      using: TokenType.USING,
      namespace: TokenType.NAMESPACE,
      std: TokenType.STD,
      cout: TokenType.COUT,
      cin: TokenType.CIN,
      endl: TokenType.ENDL,
    };

    const tokenType = keywords[ident] || TokenType.IDENTIFIER;
    this.addToken(tokenType, ident, startCol, startLine);
  }

  private tokenizeOperatorOrDelimiter() {
    const startLine = this.line;
    const startCol = this.column;
    const char = this.advance();

    switch (char) {
      case '(':
        this.addToken(TokenType.LPAREN, '(', startCol, startLine);
        break;
      case ')':
        this.addToken(TokenType.RPAREN, ')', startCol, startLine);
        break;
      case '{':
        this.addToken(TokenType.LBRACE, '{', startCol, startLine);
        break;
      case '}':
        this.addToken(TokenType.RBRACE, '}', startCol, startLine);
        break;
      case '[':
        this.addToken(TokenType.LBRACKET, '[', startCol, startLine);
        break;
      case ']':
        this.addToken(TokenType.RBRACKET, ']', startCol, startLine);
        break;
      case ';':
        this.addToken(TokenType.SEMICOLON, ';', startCol, startLine);
        break;
      case ',':
        this.addToken(TokenType.COMMA, ',', startCol, startLine);
        break;
      case ':':
        if (this.match(':')) {
          this.addToken(TokenType.SCOPE_RES, '::', startCol, startLine);
        } else {
          this.addToken(TokenType.COLON, ':', startCol, startLine);
        }
        break;
      case '+':
        if (this.match('+')) {
          this.addToken(TokenType.INCREMENT, '++', startCol, startLine);
        } else if (this.match('=')) {
          this.addToken(TokenType.PLUS_ASSIGN, '+=', startCol, startLine);
        } else {
          this.addToken(TokenType.PLUS, '+', startCol, startLine);
        }
        break;
      case '-':
        if (this.match('-')) {
          this.addToken(TokenType.DECREMENT, '--', startCol, startLine);
        } else if (this.match('>')) {
          this.addToken(TokenType.ARROW, '->', startCol, startLine);
        } else if (this.match('=')) {
          this.addToken(TokenType.MINUS_ASSIGN, '-=', startCol, startLine);
        } else {
          this.addToken(TokenType.MINUS, '-', startCol, startLine);
        }
        break;
      case '*':
        if (this.match('=')) {
          this.addToken(TokenType.MULT_ASSIGN, '*=', startCol, startLine);
        } else {
          this.addToken(TokenType.MULTIPLY, '*', startCol, startLine);
        }
        break;
      case '/':
        if (this.match('=')) {
          this.addToken(TokenType.DIV_ASSIGN, '/=', startCol, startLine);
        } else {
          this.addToken(TokenType.DIVIDE, '/', startCol, startLine);
        }
        break;
      case '%':
        this.addToken(TokenType.MODULO, '%', startCol, startLine);
        break;
      case '=':
        if (this.match('=')) {
          this.addToken(TokenType.EQUAL, '==', startCol, startLine);
        } else {
          this.addToken(TokenType.ASSIGN, '=', startCol, startLine);
        }
        break;
      case '!':
        if (this.match('=')) {
          this.addToken(TokenType.NOT_EQUAL, '!=', startCol, startLine);
        } else {
          this.addToken(TokenType.LOGICAL_NOT, '!', startCol, startLine);
        }
        break;
      case '<':
        if (this.match('<')) {
          this.addToken(TokenType.STREAM_INSERT, '<<', startCol, startLine);
        } else if (this.match('=')) {
          this.addToken(TokenType.LESS_EQUAL, '<=', startCol, startLine);
        } else {
          this.addToken(TokenType.LESS, '<', startCol, startLine);
        }
        break;
      case '>':
        if (this.match('>')) {
          this.addToken(TokenType.STREAM_EXTRACT, '>>', startCol, startLine);
        } else if (this.match('=')) {
          this.addToken(TokenType.GREATER_EQUAL, '>=', startCol, startLine);
        } else {
          this.addToken(TokenType.GREATER, '>', startCol, startLine);
        }
        break;
      case '&':
        if (this.match('&')) {
          this.addToken(TokenType.LOGICAL_AND, '&&', startCol, startLine);
        } else {
          this.addToken(TokenType.BIT_AND, '&', startCol, startLine);
        }
        break;
      case '|':
        if (this.match('|')) {
          this.addToken(TokenType.LOGICAL_OR, '||', startCol, startLine);
        } else {
          this.addToken(TokenType.BIT_OR, '|', startCol, startLine);
        }
        break;
      case '^':
        this.addToken(TokenType.BIT_XOR, '^', startCol, startLine);
        break;
      case '~':
        this.addToken(TokenType.BIT_NOT, '~', startCol, startLine);
        break;
      case '.':
        this.addToken(TokenType.DOT, '.', startCol, startLine);
        break;
      default:
        this.diagnostics.push({
          severity: 'error',
          message: `Unexpected character '${char}'`,
          line: startLine,
          column: startCol,
          ruleId: 'lexer/unexpected-char',
        });
        this.addToken(TokenType.UNKNOWN, char, startCol, startLine);
        break;
    }
  }
}
