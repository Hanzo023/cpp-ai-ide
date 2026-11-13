export enum TokenType {
  // Keywords
  INT = 'INT',
  FLOAT = 'FLOAT',
  DOUBLE = 'DOUBLE',
  CHAR = 'CHAR',
  SHORT = 'SHORT',
  LONG = 'LONG',
  BOOL = 'BOOL',
  VOID = 'VOID',
  AUTO = 'AUTO',
  CONST = 'CONST',
  CONSTEXPR = 'CONSTEXPR',
  STATIC_CAST = 'STATIC_CAST',
  REINTERPRET_CAST = 'REINTERPRET_CAST',
  CONST_CAST = 'CONST_CAST',
  DYNAMIC_CAST = 'DYNAMIC_CAST',
  IF = 'IF',
  ELSE = 'ELSE',
  WHILE = 'WHILE',
  DO = 'DO',
  FOR = 'FOR',
  SWITCH = 'SWITCH',
  CASE = 'CASE',
  DEFAULT = 'DEFAULT',
  RETURN = 'RETURN',
  STRUCT = 'STRUCT',
  CLASS = 'CLASS',
  PUBLIC = 'PUBLIC',
  PRIVATE = 'PRIVATE',
  NEW = 'NEW',
  DELETE = 'DELETE',
  NULLPTR = 'NULLPTR',
  TRUE = 'TRUE',
  FALSE = 'FALSE',
  USING = 'USING',
  NAMESPACE = 'NAMESPACE',
  STD = 'STD',
  COUT = 'COUT',
  CIN = 'CIN',
  ENDL = 'ENDL',

  // Preprocessor
  PREPROCESSOR = 'PREPROCESSOR',

  // Literals
  NUMBER = 'NUMBER',
  FLOAT_LITERAL = 'FLOAT_LITERAL',
  STRING_LITERAL = 'STRING_LITERAL',
  CHAR_LITERAL = 'CHAR_LITERAL',

  // Identifiers
  IDENTIFIER = 'IDENTIFIER',

  // Operators
  PLUS = 'PLUS', // +
  MINUS = 'MINUS', // -
  MULTIPLY = 'MULTIPLY', // *
  DIVIDE = 'DIVIDE', // /
  MODULO = 'MODULO', // %
  INCREMENT = 'INCREMENT', // ++
  DECREMENT = 'DECREMENT', // --
  ASSIGN = 'ASSIGN', // =
  PLUS_ASSIGN = 'PLUS_ASSIGN', // +=
  MINUS_ASSIGN = 'MINUS_ASSIGN', // -=
  MULT_ASSIGN = 'MULT_ASSIGN', // *=
  DIV_ASSIGN = 'DIV_ASSIGN', // /=
  EQUAL = 'EQUAL', // ==
  NOT_EQUAL = 'NOT_EQUAL', // !=
  LESS = 'LESS', // <
  LESS_EQUAL = 'LESS_EQUAL', // <=
  GREATER = 'GREATER', // >
  GREATER_EQUAL = 'GREATER_EQUAL', // >=
  LOGICAL_AND = 'LOGICAL_AND', // &&
  LOGICAL_OR = 'LOGICAL_OR', // ||
  LOGICAL_NOT = 'LOGICAL_NOT', // !
  BIT_AND = 'BIT_AND', // & (also address-of / reference)
  BIT_OR = 'BIT_OR', // |
  BIT_XOR = 'BIT_XOR', // ^
  BIT_NOT = 'BIT_NOT', // ~
  STREAM_INSERT = 'STREAM_INSERT', // <<
  STREAM_EXTRACT = 'STREAM_EXTRACT', // >>
  ARROW = 'ARROW', // ->
  DOT = 'DOT', // .
  SCOPE_RES = 'SCOPE_RES', // ::

  // Delimiters
  SEMICOLON = 'SEMICOLON', // ;
  COMMA = 'COMMA', // ,
  COLON = 'COLON', // :
  LPAREN = 'LPAREN', // (
  RPAREN = 'RPAREN', // )
  LBRACE = 'LBRACE', // {
  RBRACE = 'RBRACE', // }
  LBRACKET = 'LBRACKET', // [
  RBRACKET = 'RBRACKET', // ]

  EOF = 'EOF',
  UNKNOWN = 'UNKNOWN',
}

export interface CompilerToken {
  type: TokenType;
  value: string;
  line: number;
  column: number;
  length: number;
}
