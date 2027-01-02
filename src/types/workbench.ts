import type {
  AIAttachment,
  AdminUnlockStatusResponse,
  AgentMode,
  AssemblyResult,
  BuildMode,
  CapabilitiesResponse,
  ChatThread,
  CompilerDiagnostic,
  CppOptimizationLevel,
  CppSanitizerMode,
  CppStandard,
  EditorSelectionRange,
  ExplanationLanguage,
  ExportOptions,
  ForeignSyntaxDiagnostic,
  LLMProvider,
  PseudocodeDialectId,
  SqlResultSet,
  StepSnapshot,
  StorageMode,
  SupportedLanguageId,
  ThinkingLevel,
  WatchdogAlert,
  WorkspaceFile,
  WorkspaceFileInput,
} from '@shared/types';

// =============================================================================
// Frontend Workbench Hook & Component Contracts
// =============================================================================

export type ThemeMode = 'dark' | 'light';
export type MonacoThemeName = 'workbench-dark' | 'workbench-light';

export type DockTabId = 'console' | 'tests' | 'problems' | 'step' | 'assembly' | 'sql' | 'preview';
export type MobileNavTab = 'code' | 'console' | 'ai' | 'files';

export type CompilerStatus =
  | 'idle'
  | 'compiling'
  | 'running'
  | 'waiting_stdin'
  | 'done'
  | 'error';

export type DebugStatus =
  | 'idle'
  | 'starting'
  | 'paused'
  | 'running'
  | 'waiting_stdin'
  | 'ended'
  | 'error';

export interface EditorJumpTarget {
  fileName?: string;
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  nonce: number;
}

export interface PanelLayoutState {
  leftRailOpen: boolean;
  leftRailWidth: number;
  bottomDockOpen: boolean;
  bottomDockHeight: number;
  activeDockTab: DockTabId;
  aiRailOpen: boolean;
  aiRailWidth: number;
  focusMode: boolean;
  mobileTab: MobileNavTab;
}

export interface UseThemeResult {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  monacoTheme: MonacoThemeName;
}

export interface UseWorkspaceResult {
  files: WorkspaceFile[];
  openTabIds: string[];
  activeFileId: string | null;
  activeFile: WorkspaceFile | null;
  storageMode: StorageMode;
  diskAvailable: boolean;
  isLoading: boolean;
  setStorageMode: (mode: StorageMode) => void;
  selectFile: (id: string) => void;
  closeTab: (id: string) => void;
  createFile: (
    name: string,
    content?: string,
    language?: SupportedLanguageId
  ) => Promise<WorkspaceFile>;
  renameFile: (id: string, newName: string) => Promise<void>;
  deleteFile: (id: string) => Promise<void>;
  updateFileContent: (id: string, content: string) => void;
  updateFileLanguage: (id: string, language: SupportedLanguageId) => void;
  saveFile: (id: string) => Promise<void>;
  saveAllDirty: () => Promise<void>;
  importFiles: (files: WorkspaceFileInput[]) => Promise<void>;
  applySyncedFiles: (incomingFiles: WorkspaceFile[]) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
}

export interface UseCompilerResult {
  status: CompilerStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  executionTimeMs: number | null;
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics: ForeignSyntaxDiagnostic[];
  sqlResults: SqlResultSet[];
  assembly: AssemblyResult | null;
  cppStandard: CppStandard;
  setCppStandard: (std: CppStandard) => void;
  cppOptimization: CppOptimizationLevel;
  setCppOptimization: (opt: CppOptimizationLevel) => void;
  cppSanitizer: CppSanitizerMode;
  setCppSanitizer: (san: CppSanitizerMode) => void;
  warningsAsErrors: boolean;
  setWarningsAsErrors: (enabled: boolean) => void;
  buildMode: BuildMode;
  setBuildMode: (mode: BuildMode) => void;
  pseudocodeDialect: PseudocodeDialectId;
  setPseudocodeDialect: (dialect: PseudocodeDialectId) => void;
  batchStdin: string;
  setBatchStdin: (stdin: string) => void;
  waitingForStdin: boolean;
  runActiveFile: () => Promise<void>;
  stopExecution: () => void;
  sendInteractiveStdin: (data: string) => void;
  fetchAssembly: (optimization?: 'O0' | 'O2') => Promise<void>;
  clearOutput: () => void;
}

export interface UseDebuggerResult {
  status: DebugStatus;
  snapshots: StepSnapshot[];
  currentStepIndex: number;
  currentSnapshot: StepSnapshot | null;
  breakpoints: number[];
  isPlaying: boolean;
  error: string | null;
  diagnostics: CompilerDiagnostic[];
  exitMessage: string | null;
  stdout: string;
  stderr: string;
  startDebug: (stdin?: string) => Promise<void>;
  stepOver: () => Promise<void>;
  stepInto: () => Promise<void>;
  stepOut: () => Promise<void>;
  continueExec: () => Promise<void>;
  jumpToStep: (index: number) => void;
  togglePlay: () => void;
  toggleBreakpoint: (line: number) => void;
  sendDebugStdin: (data: string) => void;
  stopDebug: () => Promise<void>;
  resetDebug: () => void;
}

export interface AISettings {
  provider: LLMProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
  agentMode: AgentMode;
  explanationLanguage: ExplanationLanguage;
  keySource?: 'env' | 'vault';
  modelCustomized?: boolean;
  customEndpoint?: string;
  backendUrl?: string;
  watchdogEnabled: boolean;
}

export interface RunAgentRepairOptions {
  userGoal?: string;
  stdin?: string;
  expectedOutput?: string;
  maxIterations?: number;
}

export interface SendMessageOptions {
  includeFile?: boolean;
  selection?: EditorSelectionRange;
  includeDiagnostics?: boolean;
  attachments?: AIAttachment[];
  extraFiles?: WorkspaceFileInput[];
  terminalOutput?: string;
}

export interface AdminKeyLockState {
  required: boolean;
  unlocked: boolean;
  publicFreeGemini?: boolean;
}

export interface UseAiAssistantResult {
  threads: ChatThread[];
  activeThreadId: string | null;
  activeThread: ChatThread | null;
  isStreaming: boolean;
  watchdogAlert: WatchdogAlert | null;
  watchdogStatus: 'idle' | 'checking' | 'clean' | 'alert';
  rateLimitRetrySeconds: number | null;
  adminKeyLock: AdminKeyLockState | null;
  unlockAdminKey: (password: string) => Promise<AdminUnlockStatusResponse>;
  lockAdminKey: () => Promise<AdminUnlockStatusResponse>;
  settings: AISettings;
  updateSettings: (partial: Partial<AISettings>) => void;
  createThread: () => Promise<ChatThread>;
  selectThread: (id: string) => void;
  renameThread: (id: string, title: string) => Promise<void>;
  deleteThread: (id: string) => Promise<void>;
  sendMessage: (text: string, options?: SendMessageOptions) => Promise<void>;
  runAgentRepair: (options?: RunAgentRepairOptions) => Promise<void>;
  stopStream: () => void;
  triggerConvertWithAi: (
    fromLang: SupportedLanguageId,
    toLang: SupportedLanguageId
  ) => Promise<void>;
  triggerFixWithAi: (diagnostic: CompilerDiagnostic) => Promise<void>;
  triggerExplainError: (stderr: string) => Promise<void>;
  acceptPatch: (
    messageId: string,
    patchId: string
  ) => Promise<{ applied: boolean; reason?: string }>;
  rejectPatch: (messageId: string, patchId: string) => void;
  dismissWatchdog: () => void;
}

export interface ExportServiceContract {
  exportFile: (
    options: ExportOptions,
    file: WorkspaceFile,
    compilerOutput?: { stdout: string; stderr: string; exitCode?: number | null }
  ) => Promise<void>;
  exportBatch: (
    options: ExportOptions,
    files: WorkspaceFile[],
    compilerOutput?: { stdout: string; stderr: string; exitCode?: number | null }
  ) => Promise<void>;
  exportWorkspaceZip: (files: WorkspaceFile[], archiveName?: string) => Promise<void>;
}

export interface WorkbenchContextSummary {
  capabilities: CapabilitiesResponse | null;
  editorCursorLine: number;
  editorSelection?: EditorSelectionRange;
  highlightedSourceLine: number | null;
}
