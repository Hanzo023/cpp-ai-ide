import type { ASTNode } from '../../src/types';
export type { ASTNode };

export interface TypeInfo {
  baseType: string;
  isPointer: boolean;
  pointerDepth: number;
  isReference: boolean;
  isConst: boolean;
  isConstexpr?: boolean;
  isArray: boolean;
  arraySize?: number;
}

export interface ProgramNode extends ASTNode {
  type: 'Program';
  declarations: ASTNode[];
}

export interface VarDeclNode extends ASTNode {
  type: 'VarDecl';
  dataType: TypeInfo;
  name: string;
  initializer?: ASTNode;
}

export interface FunctionParam {
  dataType: TypeInfo;
  name: string;
}

export interface FunctionDeclNode extends ASTNode {
  type: 'FunctionDecl';
  returnType: TypeInfo;
  name: string;
  params: FunctionParam[];
  body?: BlockStatementNode;
}

export interface StructDeclNode extends ASTNode {
  type: 'StructDecl';
  name: string;
  members: VarDeclNode[];
}

export interface BlockStatementNode extends ASTNode {
  type: 'BlockStatement';
  statements: ASTNode[];
}

export interface IfStatementNode extends ASTNode {
  type: 'IfStatement';
  condition: ASTNode;
  thenBranch: ASTNode;
  elseBranch?: ASTNode;
}

export interface WhileStatementNode extends ASTNode {
  type: 'WhileStatement';
  condition: ASTNode;
  body: ASTNode;
}

export interface DoWhileStatementNode extends ASTNode {
  type: 'DoWhileStatement';
  body: ASTNode;
  condition: ASTNode;
}

export interface SwitchCaseNode extends ASTNode {
  type: 'SwitchCase';
  test?: ASTNode; // undefined for default
  consequent: ASTNode[];
}

export interface SwitchStatementNode extends ASTNode {
  type: 'SwitchStatement';
  discriminant: ASTNode;
  cases: SwitchCaseNode[];
}

export interface BreakStatementNode extends ASTNode {
  type: 'BreakStatement';
}

export interface ForStatementNode extends ASTNode {
  type: 'ForStatement';
  init?: ASTNode;
  condition?: ASTNode;
  update?: ASTNode;
  body: ASTNode;
  isRangeFor?: boolean;
}

export interface ReturnStatementNode extends ASTNode {
  type: 'ReturnStatement';
  value?: ASTNode;
}

export interface ExpressionStatementNode extends ASTNode {
  type: 'ExpressionStatement';
  expression: ASTNode;
}

export interface IOStreamExprNode extends ASTNode {
  type: 'IOStreamExpr';
  stream: 'cout' | 'cin';
  op: '<<' | '>>';
  args: ASTNode[];
}

export interface BinaryExprNode extends ASTNode {
  type: 'BinaryExpr';
  operator: string;
  left: ASTNode;
  right: ASTNode;
}

export interface UnaryExprNode extends ASTNode {
  type: 'UnaryExpr';
  operator: string;
  argument: ASTNode;
  prefix: boolean;
}

export interface AssignmentExprNode extends ASTNode {
  type: 'AssignmentExpr';
  operator: string;
  target: ASTNode;
  value: ASTNode;
}

export interface LiteralExprNode extends ASTNode {
  type: 'LiteralExpr';
  value: any;
  literalType: 'int' | 'float' | 'string' | 'char' | 'bool' | 'nullptr';
}

export interface IdentifierExprNode extends ASTNode {
  type: 'IdentifierExpr';
  name: string;
}

export interface CallExprNode extends ASTNode {
  type: 'CallExpr';
  callee: string;
  calleeExpr?: ASTNode;
  arguments: ASTNode[];
}

export interface IndexAccessExprNode extends ASTNode {
  type: 'IndexAccessExpr';
  target: ASTNode;
  index: ASTNode;
}

export interface MemberAccessExprNode extends ASTNode {
  type: 'MemberAccessExpr';
  target: ASTNode;
  member: string;
  isArrow: boolean; // true for ->, false for .
}

export interface NewExprNode extends ASTNode {
  type: 'NewExpr';
  dataType: TypeInfo;
  sizeExpr?: ASTNode; // For array new: new int[10]
}

export interface DeleteExprNode extends ASTNode {
  type: 'DeleteExpr';
  target: ASTNode;
  isArray: boolean; // delete vs delete[]
}

export interface CastExprNode extends ASTNode {
  type: 'CastExpr';
  targetType: TypeInfo;
  expression: ASTNode;
  castKind: 'c-style' | 'static_cast' | 'reinterpret_cast' | 'const_cast' | 'dynamic_cast' | 'functional';
}
