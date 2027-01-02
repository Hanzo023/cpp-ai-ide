// =============================================================================
// Shared Domain & Protocol Contracts (Client + Server + Workers + Tests)
// =============================================================================

export type HostingMode = 'local' | 'docker' | 'browser-only';
export type StorageMode = 'disk' | 'indexeddb';

export type SupportedLanguageId =
  // Executable languages (Local / Docker / Browser Workers)
  | 'cpp'
  | 'c'
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'sql'
  | 'html'
  | 'pseudocode'
  // Capability-detected server/Docker toolchains
  | 'java'
  | 'go'
  | 'rust'
  | 'csharp'
  // Syntax-highlighted languages (Monaco built-in grammars)
  | 'kotlin'
  | 'swift'
  | 'r'
  | 'bash'
  | 'php'
  | 'ruby'
  | 'scala'
  | 'dart'
  | 'lua'
  | 'perl'
  | 'julia'
  | 'elixir'
  | 'clojure'
  | 'fsharp'
  | 'pascal'
  | 'objective-c'
  | 'mips'
  | 'solidity'
  | 'wgsl'
  | 'systemverilog'
  | 'css'
  | 'scss'
  | 'less'
  | 'json'
  | 'yaml'
  | 'xml'
  | 'markdown'
  | 'graphql'
  | 'dockerfile'
  | 'powershell'
  | 'bat'
  | 'ini'
  | 'tcl'
  | 'scheme'
  | 'abap'
  | 'apex';

export type LanguageCategory =
  | 'core'
  | 'algorithms'
  | 'scripting'
  | 'web'
  | 'enterprise'
  | 'highlight';

export type PseudocodeDialectId =
  | 'universal'
  | 'textbook'
  | 'cambridge'
  | 'french'
  | 'ib_ap';

export type CppStandard = 'c++17' | 'c++20' | 'c++23' | 'c++26';
export type CStandard = 'c11' | 'c17' | 'c23';
export type BuildMode = 'single' | 'multi';
export type CppOptimizationLevel = 'O0' | 'O2' | 'O3';
export type CppSanitizerMode = 'none' | 'ubsan' | 'asan_ubsan';

export interface LanguageDefinition {
  id: SupportedLanguageId;
  name: string;
  runtime: string;
  category: LanguageCategory;
  executable: boolean;
  requiresServerToolchain?: boolean;
  extensions: string[];
  defaultFileName: string;
  monacoLang: string;
  supportsDebug?: boolean;
  supportsAssembly?: boolean;
  defaultDialect?: PseudocodeDialectId;
}

export interface DialectDefinition {
  id: PseudocodeDialectId;
  name: string;
  description: string;
  badge: string;
  sampleCode: string;
}

// -----------------------------------------------------------------------------
// Diagnostics (SARIF 2.1.0 + LSP-Compatible + Foreign Language Detector)
// -----------------------------------------------------------------------------

export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint';

export interface DiagnosticFix {
  title: string;
  replacement: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export type DiagnosticSource =
  | 'gcc'
  | 'sarif'
  | 'clangd'
  | 'asan'
  | 'ubsan'
  | 'python'
  | 'ts'
  | 'sql'
  | 'pseudocode'
  | 'runner'
  | 'cppcheck'
  | 'fanalyzer'
  | 'ruff'
  | 'tsc'
  | 'biome'
  | 'html'
  | 'dotnet'
  | 'java'
  | 'go'
  | 'rust'
  | 'shellcheck';

export interface CompilerDiagnostic {
  fileName?: string;
  severity: DiagnosticSeverity;
  message: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  ruleId?: string;
  source?: DiagnosticSource;
  codeSnippet?: string;
  fixes?: DiagnosticFix[];
}

export type ForeignSyntaxAction =
  | { type: 'switch_language'; label: string; targetLanguage: SupportedLanguageId }
  | {
      type: 'convert_with_ai';
      label: string;
      sourceLanguage: SupportedLanguageId;
      targetLanguage: SupportedLanguageId;
    };

export interface ForeignSyntaxDiagnostic {
  category: 'foreign_syntax';
  line: number;
  column: number;
  endColumn: number;
  selectedLanguage: SupportedLanguageId;
  detectedLanguage: SupportedLanguageId;
  matchedConstruct: string;
  message: string;
  actions: [
    { type: 'switch_language'; label: string; targetLanguage: SupportedLanguageId },
    {
      type: 'convert_with_ai';
      label: string;
      sourceLanguage: SupportedLanguageId;
      targetLanguage: SupportedLanguageId;
    }
  ];
}

// -----------------------------------------------------------------------------
// Debugger, Stepper & Intel Assembly
// -----------------------------------------------------------------------------

export interface DebugVariable {
  name: string;
  type: string;
  value: string;
  address?: string;
  isPointer?: boolean;
  pointsTo?: string | null;
  changed?: boolean;
  previousValue?: string;
}

export interface DebugFrame {
  level: number;
  functionName: string;
  fileName?: string;
  line: number;
  arguments: DebugVariable[];
  locals: DebugVariable[];
}

export interface HeapBlock {
  address: string;
  type: string;
  size: number;
  value: string;
  allocatedAtLine: number;
  freed: boolean;
}

export interface StepSnapshot {
  stepIndex: number;
  fileName?: string;
  line: number;
  reason?: string;
  callStack: DebugFrame[];
  heap: HeapBlock[];
  stdoutSoFar: string;
  changedVariables: string[];
  explanation?: string;
}

export interface AsmLine {
  text: string;
  sourceLine?: number;
  sourceFile?: string;
  address?: string;
  isDirective?: boolean;
}

export interface AssemblyResult {
  success: boolean;
  asmLines: AsmLine[];
  rawAsm: string;
  standard: CppStandard | CStandard;
  optimization: 'O0' | 'O2';
  error?: string;
}

// -----------------------------------------------------------------------------
// Execution, SQL Results & Interactive WebSocket Protocol
// -----------------------------------------------------------------------------

export type SqlCellValue = string | number | boolean | null;

export interface SqlResultSet {
  statementIndex: number;
  sql: string;
  columns: string[];
  rows: SqlCellValue[][];
  rowsAffected?: number;
  executionTimeMs?: number;
}

export type ExecutionEngineId =
  | 'g++'
  | 'gcc'
  | 'python'
  | 'node'
  | 'tsx'
  | 'sqlite3'
  | 'sql.js'
  | 'worker'
  | 'pseudocode'
  | 'iframe'
  | 'toolchain';

export interface WorkspaceFileInput {
  name: string;
  content: string;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  path: string;
  content: string;
  language: SupportedLanguageId;
  isDirty?: boolean;
  isReadOnly?: boolean;
  updatedAt: number;
}

export interface RunRequest {
  language: SupportedLanguageId;
  files: WorkspaceFileInput[];
  entryFile: string;
  stdin?: string;
  standard?: CppStandard | CStandard;
  buildMode?: BuildMode;
  dialect?: PseudocodeDialectId;
  unbufferedStdout?: boolean;
  deepCheck?: boolean;
  strictMode?: boolean;
  optimization?: CppOptimizationLevel;
  sanitizer?: CppSanitizerMode;
  warningsAsErrors?: boolean;
  extraFlags?: string[];
}

export interface ExecutionResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  peakMemoryKb?: number;
  timedOut?: boolean;
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics?: ForeignSyntaxDiagnostic[];
  sqlResults?: SqlResultSet[];
  steps?: StepSnapshot[];
  language: SupportedLanguageId;
  engine: ExecutionEngineId;
  cached?: boolean;
}

export type ExecWsClientMessage =
  | { type: 'start'; request: RunRequest }
  | { type: 'stdin'; data: string }
  | { type: 'kill' };

export type ExecWsServerMessage =
  | { type: 'compiling'; message: string }
  | {
      type: 'compiled';
      cached: boolean;
      compileTimeMs: number;
      diagnostics: CompilerDiagnostic[];
    }
  | { type: 'started'; sessionId: string }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | {
      type: 'exit';
      exitCode: number;
      executionTimeMs: number;
      timedOut?: boolean;
      peakMemoryKb?: number;
      diagnostics?: CompilerDiagnostic[];
    }
  | { type: 'error'; message: string; diagnostics?: CompilerDiagnostic[] };

export type DebugWsClientMessage =
  | {
      type: 'start';
      files: WorkspaceFileInput[];
      entryFile: string;
      standard?: CppStandard | CStandard;
      buildMode?: BuildMode;
      stdin?: string;
      breakpoints?: number[];
    }
  | { type: 'step_over' | 'step_into' | 'step_out' | 'continue' | 'stop' }
  | { type: 'set_breakpoints'; lines: number[] }
  | { type: 'stdin'; data: string };

export type DebugWsServerMessage =
  | { type: 'started'; sessionId: string }
  | { type: 'snapshot'; snapshot: StepSnapshot }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | { type: 'waiting_stdin'; prompt?: string }
  | { type: 'exited'; exitCode: number; message?: string }
  | { type: 'error'; message: string; diagnostics?: CompilerDiagnostic[] };

// -----------------------------------------------------------------------------
// Server Capabilities
// -----------------------------------------------------------------------------

export type LLMProvider = 'gemini' | 'anthropic' | 'openai' | 'ollama';

export interface ToolchainCapability {
  id: SupportedLanguageId;
  available: boolean;
  version?: string;
  binary?: string;
  executionMode: 'native' | 'worker' | 'iframe' | 'highlight-only';
  supportsDebug?: boolean;
  supportsAssembly?: boolean;
  note?: string;
}

export type CheckerId =
  | 'cppcheck'
  | 'fanalyzer'
  | 'ccache'
  | 'asan'
  | 'ubsan'
  | 'tsan'
  | 'pythonAst'
  | 'ruff'
  | 'tsc'
  | 'biome'
  | 'html'
  | 'sqlite'
  | 'pseudocode'
  | 'dotnet'
  | 'java'
  | 'go'
  | 'rust'
  | 'shellcheck';

export interface CheckerCapability {
  available: boolean;
  version?: string;
  binary?: string;
  note?: string;
}

export type CheckersCapabilitiesMap = Record<CheckerId, CheckerCapability>;

export interface DocumentVaultCapabilities {
  available: boolean;
  mode: StorageMode;
  maxFileBytes: number;
  maxVaultBytes: number;
  allowedExtensions: string[];
}

export interface WorkspaceDocumentMeta {
  id: string;
  name: string;
  mime: string;
  ext: string;
  size: number;
  pageCount?: number;
  sha256: string;
  createdAt: number;
  updatedAt: number;
  storage: StorageMode;
  folder?: string;
}

export interface DocumentPageText {
  page: number;
  text: string;
  charCount: number;
  ocrUsed?: boolean;
}

export interface DocumentOutlineItem {
  title: string;
  page: number;
}

export interface DocumentChunk {
  id: string;
  pageStart: number;
  pageEnd: number;
  text: string;
  estTokens: number;
}

export interface DocumentCachedSummary {
  text: string;
  coveredPages: string;
  model: string;
  generatedAt: number;
}

export interface DocumentTextIndex {
  docId: string;
  title: string;
  sha256: string;
  pageCount: number;
  totalChars: number;
  pages: DocumentPageText[];
  outline: DocumentOutlineItem[];
  chunks: DocumentChunk[];
  cachedSummary?: DocumentCachedSummary;
  lastPage?: number;
  indexedAt: number;
}

export interface DocumentContextExcerpt {
  docId: string;
  title: string;
  totalPages: number;
  selection?: { page: number; text: string };
  outline?: DocumentOutlineItem[];
  chunks: Array<{ pageStart: number; pageEnd: number; text: string }>;
  truncated: boolean;
  coveredPageLabel?: string;
  estTokens?: number;
}

export type AiTaskIntent = 'code_chat' | 'doc_qa' | 'code_vs_doc';

export interface CapabilitiesResponse {
  hostingMode: HostingMode;
  publicCloudMode: boolean;
  dockerEnvDetected?: boolean;
  diskWorkspaceAvailable: boolean;
  sandboxAvailable: boolean;
  platform: string;
  cppStandards: CppStandard[];
  defaultCppStandard: CppStandard;
  languages: ToolchainCapability[];
  checkers?: Partial<CheckersCapabilitiesMap>;
  aiServerKeysConfigured: Record<LLMProvider, boolean>;
  aiDefaults?: {
    geminiModel: string;
    geminiWatchdogModel: string;
  };
  adminKeyLock?: {
    required: boolean;
    unlocked: boolean;
    publicFreeGemini?: boolean;
  };
  documentVault?: DocumentVaultCapabilities;
}

export interface AdminUnlockStatusResponse {
  ok: boolean;
  unlocked: boolean;
  required: boolean;
  expiresAt?: number;
  error?: string;
}

// -----------------------------------------------------------------------------
// AI Assistant, SSE Streaming & Hash-Verified SEARCH/REPLACE Diffs
// -----------------------------------------------------------------------------

export type ThinkingLevel = 'auto' | 'low' | 'medium' | 'high';

export type AgentMode = 'chat' | 'agent_repair' | 'socratic_tutor';
export type ExplanationLanguage = 'en' | 'km';
export type AgentStepType = 'compile' | 'run' | 'diagnose' | 'patch' | 'verify';

export interface AgentTraceStep {
  id: string;
  iteration: number;
  type: AgentStepType;
  status: 'running' | 'passed' | 'failed';
  summary: string;
  details?: string;
  durationMs?: number;
}

export interface AgentRepairRequest {
  fileName: string;
  code: string;
  language: 'cpp' | 'c';
  stdin?: string;
  expectedOutput?: string;
  userGoal?: string;
  maxIterations?: number;
  provider?: LLMProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  customEndpoint?: string;
}

export type AgentRepairEvent =
  | { type: 'trace_step'; step: AgentTraceStep }
  | { type: 'text'; delta: string }
  | {
      type: 'verified_patch';
      patch: ProposedPatch;
      verifiedCode: string;
      iterationsUsed: number;
      compilePassed: boolean;
      runtimePassed: boolean;
    }
  | { type: 'error'; message: string; code?: string }
  | { type: 'done'; model: string; iterationsUsed: number; verified: boolean };

export interface ProposedPatch {
  id: string;
  fileName: string;
  baseHash: string;
  searchBlock: string;
  replaceBlock: string;
  startLine?: number;
  endLine?: number;
  explanation?: string;
  status: 'pending' | 'accepted' | 'rejected' | 'stale';
}

export interface SearchReplaceBlock {
  search: string;
  replace: string;
  fileName?: string;
  explanation?: string;
}

export interface SearchReplaceApplyResult {
  success: boolean;
  updatedContent?: string;
  startLine?: number;
  endLine?: number;
  error?: string;
  reason?: 'hash_mismatch' | 'not_found' | 'ambiguous_match' | 'empty_search';
}

export type AIStreamEvent =
  | { type: 'thought'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'patch'; patch: ProposedPatch }
  | { type: 'error'; message: string; code?: string; retryAfterSeconds?: number }
  | { type: 'done'; model: string; usage?: { inputTokens?: number; outputTokens?: number } };

export interface AIAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
  textPreview?: string;
}

export interface EditorSelectionRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface AIContextEnvelope {
  fileName: string;
  baseHash: string;
  totalLines: number;
  cursorLine: number;
  selectionRange?: EditorSelectionRange;
  activeLanguage: SupportedLanguageId;
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics: ForeignSyntaxDiagnostic[];
  numberedCodeWindow: string;
  attachedFiles?: WorkspaceFileInput[];
  terminalOutput?: string;
  includeActiveCode?: boolean;
  documentSources?: DocumentContextExcerpt[];
}

export interface AIConversationTurn {
  role: 'user' | 'assistant';
  content: string;
  attachments?: AIAttachment[];
}

export interface AIStreamRequest {
  provider: LLMProvider;
  model: string;
  thinkingLevel?: ThinkingLevel;
  messages: AIConversationTurn[];
  context: AIContextEnvelope;
  customEndpoint?: string;
  agentMode?: AgentMode;
  explanationLanguage?: ExplanationLanguage;
  taskIntent?: AiTaskIntent;
}

export interface WatchdogRequest {
  fileName: string;
  code: string;
  language: SupportedLanguageId;
  cursorLine: number;
  diagnostics: CompilerDiagnostic[];
  provider?: LLMProvider;
  model?: string;
}

export interface WatchdogAlert {
  id: string;
  line: number;
  severity: 'warning' | 'info' | 'error';
  title: string;
  explanation: string;
  suggestedPatch?: ProposedPatch;
}

export interface WatchdogResponse {
  status: 'clean' | 'alert' | 'skipped';
  alert?: WatchdogAlert;
  cached?: boolean;
}

export interface InlinePredictRequest {
  fileName: string;
  language: SupportedLanguageId;
  prefix: string;
  suffix: string;
  cursorLine: number;
  cursorColumn: number;
  localSymbols?: string[];
  includes?: string[];
  diagnostics?: CompilerDiagnostic[];
  provider?: LLMProvider;
  model?: string;
}

export interface InlinePredictResponse {
  completion: string;
  multiLine: boolean;
  source: 'gemini' | 'local';
  cached?: boolean;
  latencyMs?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thought?: string;
  patches?: ProposedPatch[];
  attachments?: AIAttachment[];
  contextLabels?: string[];
  timestamp: number;
  isStreaming?: boolean;
  error?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  agentTrace?: AgentTraceStep[];
  verifiedRepair?: {
    iterationsUsed: number;
    compilePassed: boolean;
    runtimePassed: boolean;
  };
}

export interface ChatThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  activeFileName?: string;
  pinnedDocIds?: string[];
  messages: ChatMessage[];
}

// -----------------------------------------------------------------------------
// Unified Export Contracts (PDF, DOCX, ZIP, Raw)
// -----------------------------------------------------------------------------

export type ExportFormat = 'pdf' | 'docx' | 'zip' | 'raw';

export interface ExportOptions {
  format: ExportFormat;
  fileName: string;
  includeLineNumbers: boolean;
  includeCompilerOutput: boolean;
  forceLightTheme: boolean;
}
