import path from 'node:path';
import type {
  CheckerCapability,
  CompilerDiagnostic,
  DiagnosticSeverity,
} from '../../shared/types';
import type { SyntaxCheckOutput } from '../../shared/serverContracts';
import {
  materializeFilesToTempDir,
  removeTempDir,
  runBoundedProcess,
} from '../runners/processHelpers';

export interface PythonRuntimeRef {
  available: boolean;
  binary?: string;
  version?: string;
}

export interface PythonCheckerCapabilities {
  pythonAst: CheckerCapability;
  ruff: CheckerCapability;
}

const CAP_TTL_MS = 60_000;
let cachedRuffProbe: { value: CheckerCapability; expiresAt: number } | null = null;

/**
 * Zero-dependency Python stdlib `ast` static linter.
 * Checks syntax errors (source: 'python') plus:
 * - Unused imports (`py/unused-import`)
 * - Unused local variables (`py/unused-variable`)
 * - Unreachable code after `return`/`raise`/`break`/`continue` (`py/unreachable-code`)
 * - Mutable default arguments `def f(x=[])` (`py/mutable-default`)
 * - Bare `except:` clauses (`py/bare-except`)
 * - Identity comparisons against `None` using `==` / `!=` (`py/compare-none`)
 */
const PYTHON_AST_LINT_SCRIPT = `
import ast, json, sys

src_path = sys.argv[1]
display_name = sys.argv[2]

with open(src_path, "r", encoding="utf-8") as f:
    source = f.read()

diagnostics = []

def emit(severity, rule_id, message, line, col=1, end_line=None, end_col=None):
    diagnostics.append({
        "fileName": display_name,
        "severity": severity,
        "ruleId": rule_id,
        "message": message,
        "line": max(1, int(line or 1)),
        "column": max(1, int(col or 1)),
        "endLine": max(1, int(end_line or line or 1)),
        "endColumn": max(1, int(end_col or (col or 1) + 1)),
        "source": "python",
    })

try:
    tree = ast.parse(source, filename=display_name)
except SyntaxError as e:
    emit(
        "error",
        "py/syntax-error",
        e.msg or "Syntax error",
        e.lineno or 1,
        e.offset or 1,
        getattr(e, "end_lineno", None) or e.lineno or 1,
        getattr(e, "end_offset", None) or (e.offset or 1) + 1,
    )
    print(json.dumps({"success": False, "diagnostics": diagnostics}))
    sys.exit(0)

# Track all loaded identifier names across the entire module for conservative unused-import checks
loaded_names = set()
class LoadCollector(ast.NodeVisitor):
    def visit_Name(self, node):
        if isinstance(node.ctx, ast.Load):
            loaded_names.add(node.id)
        self.generic_visit(node)

LoadCollector().visit(tree)

def is_mutable_default(node):
    if isinstance(node, (ast.List, ast.Dict, ast.Set)):
        return True
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ("list", "dict", "set"):
        return True
    return False

def check_unreachable(stmts):
    terminated = False
    for stmt in stmts:
        if terminated:
            emit(
                "warning",
                "py/unreachable-code",
                "Unreachable code detected after terminating statement.",
                stmt.lineno,
                getattr(stmt, "col_offset", 0) + 1,
            )
            break
        if isinstance(stmt, (ast.Return, ast.Raise, ast.Break, ast.Continue)):
            terminated = True
        for child_field in ("body", "orelse", "finalbody"):
            child_list = getattr(stmt, child_field, None)
            if isinstance(child_list, list) and child_list:
                check_unreachable(child_list)
        if isinstance(stmt, ast.Try):
            for h in stmt.handlers:
                check_unreachable(h.body)

check_unreachable(tree.body)

def check_function_locals(fn_node):
    assigned = {}
    used = set()
    params = set()
    for a in (fn_node.args.posonlyargs + fn_node.args.args + fn_node.args.kwonlyargs):
        params.add(a.arg)
    if fn_node.args.vararg:
        params.add(fn_node.args.vararg.arg)
    if fn_node.args.kwarg:
        params.add(fn_node.args.kwarg.arg)

    global_or_nonlocal = set()

    def walk_body(node):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node is not fn_node:
            # Nested scopes can capture outer locals; record their loads only
            for sub in ast.walk(node):
                if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
                    used.add(sub.id)
            return
        if isinstance(node, (ast.Global, ast.Nonlocal)):
            for name in node.names:
                global_or_nonlocal.add(name)
        elif isinstance(node, ast.Name):
            if isinstance(node.ctx, ast.Store):
                if node.id not in params and not node.id.startswith("_"):
                    assigned.setdefault(node.id, (node.lineno, getattr(node, "col_offset", 0) + 1))
            elif isinstance(node.ctx, ast.Load):
                used.add(node.id)
        for child in ast.iter_child_nodes(node):
            walk_body(child)

    for stmt in fn_node.body:
        walk_body(stmt)

    for name, (line, col) in assigned.items():
        if name not in used and name not in global_or_nonlocal:
            emit(
                "warning",
                "py/unused-variable",
                f"Local variable '{name}' is assigned but never used.",
                line,
                col,
            )

# Track unused imports at module level
imports = []
for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        for alias in node.names:
            bound = alias.asname or alias.name.split(".")[0]
            if not bound.startswith("_"):
                imports.append((bound, node.lineno, getattr(node, "col_offset", 0) + 1))
    elif isinstance(node, ast.ImportFrom):
        if node.module == "__future__":
            continue
        for alias in node.names:
            if alias.name == "*":
                continue
            bound = alias.asname or alias.name
            if not bound.startswith("_"):
                imports.append((bound, node.lineno, getattr(node, "col_offset", 0) + 1))
    elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        defaults = list(node.args.defaults) + [d for d in node.args.kw_defaults if d is not None]
        for default in defaults:
            if is_mutable_default(default):
                emit(
                    "warning",
                    "py/mutable-default",
                    f"Mutable default argument in function '{node.name}'; use None and initialize inside the function.",
                    default.lineno,
                    getattr(default, "col_offset", 0) + 1,
                )
        check_function_locals(node)
    elif isinstance(node, ast.ExceptHandler):
        if node.type is None:
            emit(
                "warning",
                "py/bare-except",
                "Bare 'except:' catches system exits and interrupts; specify an exception type (e.g. 'except Exception:').",
                node.lineno,
                getattr(node, "col_offset", 0) + 1,
            )
    elif isinstance(node, ast.Compare):
        for op, comparator in zip(node.ops, node.comparators):
            if isinstance(op, (ast.Eq, ast.NotEq)) and isinstance(comparator, ast.Constant) and comparator.value is None:
                suggestion = "is None" if isinstance(op, ast.Eq) else "is not None"
                emit(
                    "warning",
                    "py/compare-none",
                    f"Comparison to None should use '{suggestion}' instead of '{'==' if isinstance(op, ast.Eq) else '!='}'.",
                    node.lineno,
                    getattr(node, "col_offset", 0) + 1,
                )

seen_imports = set()
for bound, line, col in imports:
    if bound not in loaded_names and (bound, line) not in seen_imports:
        seen_imports.add((bound, line))
        emit(
            "warning",
            "py/unused-import",
            f"Import '{bound}' is never used.",
            line,
            col,
        )

has_errors = any(d["severity"] == "error" for d in diagnostics)
print(json.dumps({"success": not has_errors, "diagnostics": diagnostics}))
`.trim();

function sanitizePathString(raw: string, workDir: string): string {
  if (!raw || !workDir) return raw;
  const escaped = workDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedPosix = workDir.split(path.sep).join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw
    .replace(new RegExp(escaped + '[\\\\/]?', 'g'), '')
    .replace(new RegExp(escapedPosix + '/?', 'g'), '');
}

export async function probePythonCheckers(
  py: PythonRuntimeRef,
  forceRefresh = false
): Promise<PythonCheckerCapabilities> {
  const pythonAst: CheckerCapability = py.available
    ? {
        available: true,
        binary: py.binary,
        version: py.version,
        note: 'Zero-setup Python stdlib ast linter',
      }
    : {
        available: false,
        note: 'Python 3 runtime not detected on server',
      };

  let ruff: CheckerCapability;
  if (!forceRefresh && cachedRuffProbe && Date.now() < cachedRuffProbe.expiresAt) {
    ruff = cachedRuffProbe.value;
  } else {
    ruff = { available: false, note: 'ruff not installed' };
    try {
      const res = await runBoundedProcess({
        command: 'ruff',
        args: ['--version'],
        cwd: process.cwd(),
        timeoutMs: 3_000,
        maxOutputBytes: 32 * 1024,
      });
      if (res.exitCode === 0) {
        const m = /ruff\s+([^\s]+)/i.exec(res.stdout);
        ruff = {
          available: true,
          binary: 'ruff',
          version: m?.[1] ?? res.stdout.trim(),
          note: 'Ruff fast Python linter',
        };
      }
    } catch {
      // ruff optional
    }
    cachedRuffProbe = { value: ruff, expiresAt: Date.now() + CAP_TTL_MS };
  }

  return { pythonAst, ruff };
}

interface RuffJsonItem {
  code?: string;
  message?: string;
  filename?: string;
  location?: { row?: number; column?: number };
  end_location?: { row?: number; column?: number };
}

async function runRuffDiagnostics(
  entryAbsPath: string,
  entryFile: string,
  workDir: string,
  ruffBin: string
): Promise<CompilerDiagnostic[]> {
  try {
    const res = await runBoundedProcess({
      command: ruffBin,
      args: ['check', '--isolated', '--output-format', 'json', '--no-cache', '--', entryAbsPath],
      cwd: workDir,
      timeoutMs: 6_000,
      maxOutputBytes: 512 * 1024,
    });
    const parsed = JSON.parse(res.stdout || '[]') as RuffJsonItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const code = item.code ?? '';
      const severity: DiagnosticSeverity = code.startsWith('E9') || code === 'invalid-syntax'
        ? 'error'
        : 'warning';
      return {
        fileName: entryFile,
        severity,
        ruleId: code || undefined,
        message: sanitizePathString(item.message ?? 'Ruff diagnostic', workDir),
        line: Math.max(1, item.location?.row ?? 1),
        column: Math.max(1, item.location?.column ?? 1),
        endLine: item.end_location?.row,
        endColumn: item.end_location?.column,
        source: 'ruff',
      };
    });
  } catch {
    return [];
  }
}

/**
 * Runs zero-setup Python stdlib `ast` diagnostics and optionally augments with `ruff`
 * when installed and `deepCheck` is requested.
 */
export async function runPythonDiagnostics(params: {
  files: Array<{ name: string; content: string }>;
  entryFile: string;
  py: PythonRuntimeRef;
  deepCheck?: boolean;
}): Promise<SyntaxCheckOutput> {
  const start = performance.now();
  if (!params.py.available || !params.py.binary) {
    return {
      success: true,
      diagnostics: [],
      rawStderr: '',
      checkTimeMs: 0,
      checkersUsed: [],
    };
  }

  const { workDir, entryAbsPath, entryRelPath } = await materializeFilesToTempDir(
    params.files,
    params.entryFile,
    'cpp-studio-pycheck-'
  );

  try {
    const res = await runBoundedProcess({
      command: params.py.binary,
      args: ['-I', '-B', '-c', PYTHON_AST_LINT_SCRIPT, entryAbsPath, entryRelPath],
      cwd: workDir,
      timeoutMs: 5_000,
      maxOutputBytes: 512 * 1024,
    });

    const diagnostics: CompilerDiagnostic[] = [];
    const checkersUsed: string[] = ['pythonAst'];

    try {
      const payload = JSON.parse(res.stdout.trim()) as {
        success?: boolean;
        diagnostics?: CompilerDiagnostic[];
      };
      if (Array.isArray(payload.diagnostics)) {
        for (const d of payload.diagnostics) {
          diagnostics.push({
            ...d,
            fileName: params.entryFile,
            message: sanitizePathString(d.message, workDir),
            source: 'python',
          });
        }
      }
    } catch {
      const fallbackErr = sanitizePathString(res.stderr, workDir).trim();
      if (res.exitCode !== 0 && fallbackErr) {
        diagnostics.push({
          fileName: params.entryFile,
          severity: 'error',
          message: fallbackErr.split(/\r?\n/).pop() || 'Python syntax error',
          line: 1,
          column: 1,
          source: 'python',
        });
      }
    }

    if (params.deepCheck) {
      const caps = await probePythonCheckers(params.py);
      if (caps.ruff.available && caps.ruff.binary) {
        const ruffDiags = await runRuffDiagnostics(
          entryAbsPath,
          params.entryFile,
          workDir,
          caps.ruff.binary
        );
        if (ruffDiags.length > 0 || caps.ruff.available) {
          checkersUsed.push('ruff');
        }
        const existingKeys = new Set(diagnostics.map((d) => `${d.line}:${d.ruleId ?? d.message}`));
        for (const rd of ruffDiags) {
          const key = `${rd.line}:${rd.ruleId ?? rd.message}`;
          if (!existingKeys.has(key)) {
            diagnostics.push(rd);
          }
        }
      }
    }

    const hasErrors = diagnostics.some((d) => d.severity === 'error');
    return {
      success: !hasErrors,
      diagnostics,
      rawStderr: sanitizePathString(res.stderr, workDir),
      checkTimeMs: Math.round(performance.now() - start),
      checkersUsed,
    };
  } finally {
    await removeTempDir(workDir);
  }
}
