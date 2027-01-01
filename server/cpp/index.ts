import type { CppEngineExports } from '../../shared/serverContracts';
import {
  parseSarifOutput,
  sanitizeCompilerStderr,
  sanitizeDiagnosticPath,
  sanitizeDiagnosticText,
  sanitizeSarifObject,
} from './sarifParser';
import {
  ALLOWED_EXTRA_FLAGS,
  checkGccSyntax,
  clearCompileCache,
  compileCpp,
  detectCppToolchain,
  generateAssembly,
  getLastToolchainProbeErrors,
  REPO_ROOT,
  resolveTranslationUnits,
  validateExtraFlags,
  warmCppToolchain,
  withToolchainPath,
} from './gccRunner';
import { parseSanitizerDiagnostics } from './sanitizerParser';
import {
  runBatchCpp,
  runInSandbox,
  startInteractiveExec,
} from './sandboxRunner';
import { startDebugSession } from './gdbMiSession';

export {
  ALLOWED_EXTRA_FLAGS,
  parseSarifOutput,
  parseSanitizerDiagnostics,
  sanitizeCompilerStderr,
  sanitizeDiagnosticPath,
  sanitizeDiagnosticText,
  sanitizeSarifObject,
  detectCppToolchain,
  getLastToolchainProbeErrors,
  compileCpp,
  checkGccSyntax,
  generateAssembly,
  resolveTranslationUnits,
  validateExtraFlags,
  clearCompileCache,
  warmCppToolchain,
  withToolchainPath,
  REPO_ROOT,
  runInSandbox,
  runBatchCpp,
  startInteractiveExec,
  startDebugSession,
};

export const cppEngine: CppEngineExports = {
  parseSarifOutput,
  detectCppToolchain,
  compileCpp,
  checkGccSyntax,
  generateAssembly,
  runInSandbox,
  runBatchCpp,
  startInteractiveExec,
  startDebugSession,
};
