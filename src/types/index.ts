export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface CompilerDiagnostic {
  fileName?: string;
  severity: DiagnosticSeverity;
  message: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  codeSnippet?: string;
  ruleId?: string;
  suggestedFix?: string;
}

export interface Token {
  type: string;
  value: string;
  line: number;
  column: number;
  length: number;
}

export type ASTNodeType =
  | 'Program'
  | 'FunctionDecl'
  | 'VarDecl'
  | 'StructDecl'
  | 'BlockStatement'
  | 'IfStatement'
  | 'WhileStatement'
  | 'ForStatement'
  | 'ReturnStatement'
  | 'ExpressionStatement'
  | 'BinaryExpr'
  | 'UnaryExpr'
  | 'LiteralExpr'
  | 'IdentifierExpr'
  | 'CallExpr'
  | 'AssignmentExpr'
  | 'IndexAccessExpr'
  | 'MemberAccessExpr'
  | 'IOStreamExpr'
  | 'NewExpr'
  | 'DeleteExpr';

export interface ASTNode {
  type: ASTNodeType;
  line: number;
  column: number;
  [key: string]: any;
}

export interface SymbolEntry {
  name: string;
  dataType: string;
  kind: 'variable' | 'function' | 'parameter' | 'struct';
  scopeDepth: number;
  lineDeclared: number;
  memoryAddress?: string;
  isPointer?: boolean;
  isArray?: boolean;
  arraySize?: number;
}

export interface ScopeInfo {
  id: string;
  name: string;
  depth: number;
  parentId: string | null;
  symbols: SymbolEntry[];
}

export interface VariableValue {
  name: string;
  type: string;
  value: any;
  address: string;
  isPointer?: boolean;
  pointsTo?: string | null;
}

export interface StackFrame {
  functionName: string;
  line: number;
  variables: VariableValue[];
}

export interface HeapBlock {
  address: string;
  type: string;
  size: number;
  value: any;
  allocatedAtLine: number;
  freed: boolean;
}

export interface VariableChange {
  name: string;
  oldValue: any;
  newValue: any;
}

export interface ExecutionStepSnapshot {
  stepIndex: number;
  line: number;
  activeScopeVariables: VariableValue[];
  callStackFrames: StackFrame[];
  heapAllocations: HeapBlock[];
  stdoutSoFar: string;
  explanation?: string;
  variableChanges?: VariableChange[];
}

export interface MemorySnapshot {
  currentLine: number;
  callStack: StackFrame[];
  heap: HeapBlock[];
  stdout: string;
  status: 'running' | 'waiting_for_input' | 'paused' | 'terminated' | 'error';
  errorMessage?: string;
  executionSteps?: ExecutionStepSnapshot[];
  pendingInputPrompt?: string;
}

export interface ProjectFile {
  id: string;
  name: string;
  content: string;
  isDirty?: boolean;
  isReadOnly?: boolean;
  fileHandle?: any;
  source?: 'cloud' | 'local_fs' | 'bridge';
}

export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  diagnostics: CompilerDiagnostic[];
  memorySnapshot?: MemorySnapshot;
  engineUsed: 'native' | 'introspective' | 'polyglot' | 'pseudocode' | 'cloud' | string;
  sessionId?: string;
  status?: 'running' | 'waiting_for_input' | 'paused' | 'terminated' | 'error';
  executionSteps?: ExecutionStepSnapshot[];
  peakMemoryKb?: number;
  language?: string;
}

export interface AIBugReport {
  id: string;
  title: string;
  severity: 'critical' | 'warning' | 'suggestion';
  lineStart: number;
  lineEnd: number;
  explanation: string;
  suggestion: string;
  replacementCode?: string;
  originalCode?: string;
}

export interface ChatAttachment {
  name: string;
  type: string; // 'image/png' | 'text/plain'
  dataUrl: string; // base64
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  bugReport?: AIBugReport;
  attachments?: ChatAttachment[];
  toolCall?: {
    name: string;
    args: any;
    result?: any;
  };
}

export type LLMProvider = 'gemini' | 'anthropic' | 'openai' | 'ollama';

export type UserAITier = 'auto' | 'free' | 'ai-pro-trial' | 'paid' | 'custom';

export interface AgentSettings {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
  apiKeys?: string[];
  customEndpoint?: string;
  selectedTier?: UserAITier;
  watchMode: boolean; // Continuous debounced analysis
  debounceMs: number;
  remoteControlEnabled?: boolean;
}

export type RemoteControlAction =
  | {
      type: 'edit';
      fileName: string;
      startLine: number;
      endLine: number;
      replacementCode: string;
      explanation: string;
    }
  | {
      type: 'compile';
      engineMode?: 'native' | 'introspective';
      stdinInput?: string;
    }
  | {
      type: 'switch_view';
      panelName: 'terminal' | 'tokens' | 'ast' | 'memory';
    }
  | {
      type: 'snapshot';
    };

export type SupportedLanguageId =
  | 'cpp'
  | 'c'
  | 'rust'
  | 'go'
  | 'pseudocode'
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'sql'
  | 'r'
  | 'bash'
  | 'php'
  | 'ruby'
  | 'java'
  | 'csharp'
  | 'kotlin'
  | 'swift';

export type PseudocodeDialectId =
  | 'universal'
  | 'textbook'
  | 'cambridge'
  | 'french'
  | 'ib_ap';

export interface LanguageDefinition {
  id: SupportedLanguageId;
  name: string;
  runtime: string;
  category: 'core' | 'algorithms' | 'scripting' | 'enterprise';
  extensions: string[];
  defaultFileName: string;
  monacoLang: string;
  dialect?: PseudocodeDialectId;
}

