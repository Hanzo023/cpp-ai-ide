import type { CppEngineExports } from '../../shared/serverContracts';
import {
  parseSarifOutput,
  sanitizeCompilerStderr,
  sanitizeDiagnosticPath,
  sanitizeDiagnosticText,
  sanitizeSarifObject,
} from './sarifParser';
import {
  checkGccSyntax,
  clearCompileCache,
  compileCpp,
  detectCppToolchain,
  generateAssembly,
  getLastToolchainProbeErrors,
  REPO_ROOT,
  resolveTranslationUnits,
  warmCppToolchain,
  withToolchainPath,
} from './gccRunner';
import {
  runBatchCpp,
  runInSandbox,
  startInteractiveExec,
} from './sandboxRunner';
import { startDebugSession } from './gdbMiSession';

export {
  parseSarifOutput,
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
