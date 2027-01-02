import type {
  AssemblyResult,
  BuildMode,
  CapabilitiesResponse,
  CompilerDiagnostic,
  CppStandard,
  CStandard,
  DebugWsServerMessage,
  ExecutionResult,
  HostingMode,
  RunRequest,
  StepSnapshot,
  SupportedLanguageId,
  ToolchainCapability,
  WorkspaceFile,
  WorkspaceFileInput,
} from './types';

// =============================================================================
// Server & C++ Subsystem Contracts (Locked across backend-cpp & backend-api)
// =============================================================================

export interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: string;
  publicCloudMode: boolean;
  hostingMode: HostingMode;
  allowedOrigins: string[];
  allowLocalEndpoints: boolean;
  maxConcurrentCompiles: number;
  workspaceRoot: string;
  defaultGeminiModel: string;
  watchdogGeminiModel: string;
  adminUnlockPassword?: string;
  adminSessionSecret?: string;
  publicFreeGeminiKey?: boolean;
}

export interface CompileOptions {
  files: WorkspaceFileInput[];
  entryFile: string;
  standard?: CppStandard | CStandard;
  buildMode?: BuildMode;
  isC?: boolean;
  extraFlags?: string[];
  unbufferedStdout?: boolean;
  debugSymbols?: boolean;
}

export interface CompileOutput {
  success: boolean;
  binaryPath?: string;
  workDir: string;
  diagnostics: CompilerDiagnostic[];
  rawStderr: string;
  compileTimeMs: number;
  cached: boolean;
  cleanup: () => Promise<void>;
}

export interface SyntaxCheckOptions {
  files: WorkspaceFileInput[];
  entryFile: string;
  standard?: CppStandard | CStandard;
  buildMode?: BuildMode;
  isC?: boolean;
  deepCheck?: boolean;
  strictMode?: boolean;
}

export interface SyntaxCheckOutput {
  success: boolean;
  diagnostics: CompilerDiagnostic[];
  rawStderr: string;
  checkTimeMs: number;
  checkersUsed?: string[];
}

export interface AssemblyOptions {
  files: WorkspaceFileInput[];
  entryFile: string;
  standard?: CppStandard | CStandard;
  optimization?: 'O0' | 'O2';
  isC?: boolean;
}

export interface SandboxOptions {
  executablePath: string;
  args?: string[];
  cwd: string;
  stdin?: string;
  timeoutMs?: number;
  memoryLimitMb?: number;
  maxOutputBytes?: number;
  env?: Record<string, string>;
}

export interface SandboxRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  peakMemoryKb?: number;
  timedOut: boolean;
  killedBySandbox?: boolean;
  diagnostics?: CompilerDiagnostic[];
}

export interface InteractiveProcessHandle {
  sessionId: string;
  writeStdin: (data: string) => void;
  kill: () => void;
  onStdout: (listener: (chunk: string) => void) => () => void;
  onStderr: (listener: (chunk: string) => void) => () => void;
  onExit: (listener: (result: SandboxRunResult) => void) => () => void;
}

export interface InteractiveExecStartResult {
  started: boolean;
  compileTimeMs: number;
  cached: boolean;
  diagnostics: CompilerDiagnostic[];
  handle?: InteractiveProcessHandle;
  cleanup: () => Promise<void>;
}

export interface DebugSessionOptions {
  files: WorkspaceFileInput[];
  entryFile: string;
  standard?: CppStandard | CStandard;
  buildMode?: BuildMode;
  stdin?: string;
  breakpoints?: number[];
}

export interface GdbSessionHandle {
  sessionId: string;
  start: () => Promise<StepSnapshot | null>;
  stepOver: () => Promise<StepSnapshot | null>;
  stepInto: () => Promise<StepSnapshot | null>;
  stepOut: () => Promise<StepSnapshot | null>;
  continueExec: () => Promise<StepSnapshot | null>;
  setBreakpoints: (lines: number[]) => Promise<void>;
  sendStdin: (data: string) => void;
  stop: () => Promise<void>;
  onEvent: (listener: (event: DebugWsServerMessage) => void) => () => void;
}

export interface CppToolchainInfo {
  gppAvailable: boolean;
  gppVersion?: string;
  gccAvailable: boolean;
  gccVersion?: string;
  gdbAvailable: boolean;
  gdbVersion?: string;
  gdbProbeError?: string;
  sandboxAvailable: boolean;
  sandboxBinaryPath?: string;
  mingwBinDir?: string;
}

/**
 * Contract implemented by `server/cpp/sarifParser.ts`, `gccRunner.ts`,
 * `sandboxRunner.ts`, and `gdbMiSession.ts` for consumption by `server/runners/*`
 * and WebSocket handlers in `server/index.ts`.
 */
export interface CppEngineExports {
  parseSarifOutput: (rawOutput: string, workDir?: string) => CompilerDiagnostic[];
  detectCppToolchain: () => Promise<CppToolchainInfo>;
  compileCpp: (options: CompileOptions) => Promise<CompileOutput>;
  checkGccSyntax: (options: SyntaxCheckOptions) => Promise<SyntaxCheckOutput>;
  generateAssembly: (options: AssemblyOptions) => Promise<AssemblyResult>;
  runInSandbox: (options: SandboxOptions) => Promise<SandboxRunResult>;
  runBatchCpp: (request: RunRequest) => Promise<ExecutionResult>;
  startInteractiveExec: (request: RunRequest) => Promise<InteractiveExecStartResult>;
  startDebugSession: (options: DebugSessionOptions) => Promise<GdbSessionHandle>;
}

/**
 * Pluggable language runner interface implemented in `server/runners/`.
 */
export interface LanguageRunner {
  readonly id: SupportedLanguageId;
  detectCapability: () => Promise<ToolchainCapability>;
  runBatch: (request: RunRequest) => Promise<ExecutionResult>;
  checkSyntax?: (request: RunRequest) => Promise<SyntaxCheckOutput>;
}

export interface CapabilitiesServiceContract {
  probeCapabilities: (forceRefresh?: boolean) => Promise<CapabilitiesResponse>;
}

export interface WorkspaceServiceContract {
  listFiles: () => Promise<WorkspaceFile[]>;
  readFile: (relativePath: string) => Promise<WorkspaceFile>;
  writeFile: (relativePath: string, content: string) => Promise<WorkspaceFile>;
  renameFile: (oldRelativePath: string, newRelativePath: string) => Promise<WorkspaceFile>;
  deleteFile: (relativePath: string) => Promise<void>;
  ensureSafePath: (relativePath: string) => string;
}
