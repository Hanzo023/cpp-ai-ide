import vm from 'node:vm';
import type { CompilerDiagnostic } from '../../shared/types';
import type { SyntaxCheckOutput } from '../../shared/serverContracts';
import {
  getUnixSandboxScriptPath,
  materializeFilesToTempDir,
  removeTempDir,
  runBoundedProcess,
} from '../runners/processHelpers';

const HTML_VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const HTML_RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(starts: number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const idx = Math.max(0, hi);
  return { line: idx + 1, column: Math.max(1, offset - starts[idx] + 1) };
}

function parseAttributes(attrText: string): Array<{ name: string; value: string | null }> {
  const attrs: Array<{ name: string; value: string | null }> = [];
  const re = /([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match = re.exec(attrText);
  while (match !== null) {
    attrs.push({
      name: match[1].toLowerCase(),
      value: match[2] ?? match[3] ?? match[4] ?? null,
    });
    match = re.exec(attrText);
  }
  return attrs;
}

function isJavaScriptScriptTag(attrs: Array<{ name: string; value: string | null }>): boolean {
  if (attrs.some((a) => a.name === 'src')) return false;
  const typeAttr = attrs.find((a) => a.name === 'type');
  if (!typeAttr?.value) return true;
  const t = typeAttr.value.trim().toLowerCase();
  return (
    t === 'text/javascript' ||
    t === 'application/javascript' ||
    t === 'module'
  );
}

/**
 * Pure structural HTML validator (zero external dependencies):
 * - Unclosed and mismatched tags
 * - Duplicate `id` attributes
 * - Missing `alt` attribute on `<img>` elements
 * - Inline `<script>` syntax validation with line-offset accuracy
 */
export function checkHtmlSyntax(source: string, fileName = 'index.html'): SyntaxCheckOutput {
  const start = performance.now();
  const diagnostics: CompilerDiagnostic[] = [];
  const lineStarts = buildLineStarts(source);
  const stack: Array<{ tag: string; line: number; column: number }> = [];
  const seenIds = new Map<string, number>();

  const len = source.length;
  let pos = 0;

  while (pos < len) {
    const lt = source.indexOf('<', pos);
    if (lt === -1) break;

    // HTML comment <!-- ... -->
    if (source.startsWith('<!--', lt)) {
      const endComment = source.indexOf('-->', lt + 4);
      if (endComment === -1) {
        const loc = offsetToLineCol(lineStarts, lt);
        diagnostics.push({
          fileName,
          severity: 'error',
          ruleId: 'html/unclosed-comment',
          message: 'Unclosed HTML comment (missing "-->").',
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
        break;
      }
      pos = endComment + 3;
      continue;
    }

    // Doctype / declarations / processing instructions
    if (source[lt + 1] === '!' || source[lt + 1] === '?') {
      const gt = source.indexOf('>', lt + 2);
      if (gt === -1) break;
      pos = gt + 1;
      continue;
    }

    // Closing tag </tag>
    if (source[lt + 1] === '/') {
      const gt = source.indexOf('>', lt + 2);
      if (gt === -1) {
        const loc = offsetToLineCol(lineStarts, lt);
        diagnostics.push({
          fileName,
          severity: 'error',
          ruleId: 'html/malformed-tag',
          message: 'Unclosed closing tag (missing ">").',
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
        break;
      }
      const closeName = source.slice(lt + 2, gt).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      const loc = offsetToLineCol(lineStarts, lt);
      if (!closeName) {
        pos = gt + 1;
        continue;
      }
      if (HTML_VOID_ELEMENTS.has(closeName)) {
        diagnostics.push({
          fileName,
          severity: 'warning',
          ruleId: 'html/void-closing-tag',
          message: `Void element <${closeName}> should not have a closing </${closeName}> tag.`,
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
        pos = gt + 1;
        continue;
      }

      const matchIdx = (() => {
        for (let i = stack.length - 1; i >= 0; i--) {
          if (stack[i].tag === closeName) return i;
        }
        return -1;
      })();

      if (matchIdx === -1) {
        diagnostics.push({
          fileName,
          severity: 'error',
          ruleId: 'html/mismatched-tag',
          message: `Unexpected closing tag </${closeName}> with no matching opening <${closeName}>.`,
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
      } else {
        // Any intermediate unclosed tags are reported as mismatched/unclosed
        while (stack.length - 1 > matchIdx) {
          const orphan = stack.pop()!;
          diagnostics.push({
            fileName,
            severity: 'error',
            ruleId: 'html/unclosed-tag',
            message: `Unclosed tag <${orphan.tag}> before </${closeName}>.`,
            line: orphan.line,
            column: orphan.column,
            source: 'html',
          });
        }
        stack.pop();
      }
      pos = gt + 1;
      continue;
    }

    // Opening tag <tag ...> (respect quotes inside attributes)
    let cursor = lt + 1;
    let inQuote: '"' | "'" | null = null;
    while (cursor < len) {
      const ch = source[cursor];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      cursor += 1;
    }
    if (cursor >= len) {
      const loc = offsetToLineCol(lineStarts, lt);
      diagnostics.push({
        fileName,
        severity: 'error',
        ruleId: 'html/malformed-tag',
        message: 'Unclosed opening tag (missing ">").',
        line: loc.line,
        column: loc.column,
        source: 'html',
      });
      break;
    }

    const inside = source.slice(lt + 1, cursor);
    const selfClosing = /\/\s*$/.test(inside);
    const trimmedInside = inside.replace(/\/\s*$/, '').trim();
    const nameMatch = /^([A-Za-z][A-Za-z0-9-]*)/.exec(trimmedInside);
    if (!nameMatch) {
      pos = cursor + 1;
      continue;
    }
    const tagName = nameMatch[1].toLowerCase();
    const attrText = trimmedInside.slice(nameMatch[1].length);
    const attrs = parseAttributes(attrText);
    const loc = offsetToLineCol(lineStarts, lt);

    // Duplicate id check
    const idAttr = attrs.find((a) => a.name === 'id' && a.value && a.value.trim().length > 0);
    if (idAttr?.value) {
      const idVal = idAttr.value.trim();
      const prevLine = seenIds.get(idVal);
      if (prevLine !== undefined) {
        diagnostics.push({
          fileName,
          severity: 'warning',
          ruleId: 'html/duplicate-id',
          message: `Duplicate id="${idVal}" (first used on line ${prevLine}).`,
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
      } else {
        seenIds.set(idVal, loc.line);
      }
    }

    // Missing alt attribute on <img>
    if (tagName === 'img') {
      const hasAlt = attrs.some((a) => a.name === 'alt');
      if (!hasAlt) {
        diagnostics.push({
          fileName,
          severity: 'warning',
          ruleId: 'html/missing-alt',
          message: '<img> element is missing an "alt" attribute for accessibility.',
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
      }
    }

    if (HTML_RAW_TEXT_ELEMENTS.has(tagName) && !selfClosing) {
      const contentStart = cursor + 1;
      const closeRe = new RegExp(`<\\/\\s*${tagName}\\s*>`, 'i');
      const rest = source.slice(contentStart);
      const closeMatch = closeRe.exec(rest);
      if (!closeMatch) {
        diagnostics.push({
          fileName,
          severity: 'error',
          ruleId: 'html/unclosed-tag',
          message: `Unclosed <${tagName}> element (missing </${tagName}>).`,
          line: loc.line,
          column: loc.column,
          source: 'html',
        });
        break;
      }

      if (tagName === 'script' && isJavaScriptScriptTag(attrs)) {
        const scriptBody = rest.slice(0, closeMatch.index);
        if (scriptBody.trim().length > 0) {
          const scriptLoc = offsetToLineCol(lineStarts, contentStart);
          try {
            // `vm.Script` compiles without executing any user code!
            new vm.Script(scriptBody, {
              filename: fileName,
              lineOffset: scriptLoc.line - 1,
            });
          } catch (err) {
            const e = err as Error & { stack?: string };
            const stackLineMatch = new RegExp(`${fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+)`).exec(
              e.stack ?? ''
            );
            const errLine = stackLineMatch
              ? Math.max(1, Number.parseInt(stackLineMatch[1], 10) || scriptLoc.line)
              : scriptLoc.line;
            diagnostics.push({
              fileName,
              severity: 'error',
              ruleId: 'html/inline-script-syntax',
              message: `Inline <script> syntax error: ${e.message}`,
              line: errLine,
              column: 1,
              source: 'html',
            });
          }
        }
      }

      pos = contentStart + closeMatch.index + closeMatch[0].length;
      continue;
    }

    if (!HTML_VOID_ELEMENTS.has(tagName) && !selfClosing) {
      stack.push({ tag: tagName, line: loc.line, column: loc.column });
    }
    pos = cursor + 1;
  }

  for (const unclosed of stack.reverse()) {
    diagnostics.push({
      fileName,
      severity: 'error',
      ruleId: 'html/unclosed-tag',
      message: `Unclosed tag <${unclosed.tag}>.`,
      line: unclosed.line,
      column: unclosed.column,
      source: 'html',
    });
  }

  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  return {
    success: !hasErrors,
    diagnostics,
    rawStderr: '',
    checkTimeMs: Math.round(performance.now() - start),
    checkersUsed: ['html'],
  };
}

const PYTHON_SQL_DRY_RUN_SCRIPT = `
import json, re, sqlite3, sys

sql_path = sys.argv[1]
with open(sql_path, "r", encoding="utf-8") as f:
    script = f.read()

def split_statements(src):
    statements = []
    buf = []
    stmt_start_line = 1
    cur_line = 1
    i = 0
    n = len(src)
    in_single = False
    in_double = False
    in_line_comment = False
    in_block_comment = False

    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""

        if not buf and ch in (" ", "\\t", "\\r", "\\n"):
            if ch == "\\n":
                cur_line += 1
            stmt_start_line = cur_line
            i += 1
            continue

        buf.append(ch)
        if ch == "\\n":
            cur_line += 1

        if in_line_comment:
            if ch == "\\n":
                in_line_comment = False
        elif in_block_comment:
            if ch == "*" and nxt == "/":
                buf.append(nxt)
                i += 1
                in_block_comment = False
        elif in_single:
            if ch == "'" and nxt == "'":
                buf.append(nxt)
                i += 1
            elif ch == "'":
                in_single = False
        elif in_double:
            if ch == '"' and nxt == '"':
                buf.append(nxt)
                i += 1
            elif ch == '"':
                in_double = False
        else:
            if ch == "-" and nxt == "-":
                buf.append(nxt)
                i += 1
                in_line_comment = True
            elif ch == "/" and nxt == "*":
                buf.append(nxt)
                i += 1
                in_block_comment = True
            elif ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == ";":
                candidate = "".join(buf)
                if sqlite3.complete_statement(candidate):
                    cleaned = candidate.strip()
                    if cleaned:
                        statements.append((stmt_start_line, cleaned))
                    buf = []
                    stmt_start_line = cur_line
        i += 1

    trailing = "".join(buf).strip()
    if trailing:
        statements.append((stmt_start_line, trailing))
    return statements

def locate_error_position(base_line, stmt, err_msg):
    # SQLite errors often quote the offending token: near "XYZ": syntax error
    m = re.search(r'near "([^"]+)"', err_msg)
    if m:
        token = m.group(1)
        idx = stmt.find(token)
        if idx != -1:
            prefix = stmt[:idx]
            line_off = prefix.count("\\n")
            last_nl = prefix.rfind("\\n")
            col = idx - last_nl if last_nl != -1 else idx + 1
            return base_line + line_off, max(1, col)
    m2 = re.search(r'no such (?:table|column):\\s*([A-Za-z0-9_."]+)', err_msg)
    if m2:
        token = m2.group(1).strip('"')
        idx = stmt.find(token)
        if idx != -1:
            prefix = stmt[:idx]
            line_off = prefix.count("\\n")
            last_nl = prefix.rfind("\\n")
            col = idx - last_nl if last_nl != -1 else idx + 1
            return base_line + line_off, max(1, col)
    return base_line, 1

conn = sqlite3.connect(":memory:")
conn.execute("PRAGMA max_page_count = 4096")

SAFE_READONLY_PRAGMAS = {
    "table_info",
    "table_xinfo",
    "table_list",
    "index_list",
    "index_info",
    "index_xinfo",
    "foreign_key_list",
    "database_list",
    "collation_list",
    "compile_options",
}

def sql_authorizer(action, arg1, arg2, dbname, source):
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_PRAGMA:
        if (arg1 or "").lower() in SAFE_READONLY_PRAGMAS:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and (arg2 or "").lower() == "load_extension":
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK

conn.set_authorizer(sql_authorizer)

MAX_PROGRESS_TICKS = 500
progress_ticks = [0]

def progress_handler():
    progress_ticks[0] += 1
    return 1 if progress_ticks[0] > MAX_PROGRESS_TICKS else 0

conn.set_progress_handler(progress_handler, 10000)

cur = conn.cursor()
diagnostics = []

for base_line, stmt in split_statements(script):
    try:
        cur.execute(stmt)
    except sqlite3.Error as err:
        msg = str(err)
        line_no, col_no = locate_error_position(base_line, stmt, msg)
        diagnostics.append({
            "severity": "error",
            "ruleId": "sql/sqlite-error",
            "message": msg,
            "line": max(1, line_no),
            "column": max(1, col_no),
            "source": "sql",
        })

conn.close()
print(json.dumps({"success": len(diagnostics) == 0, "diagnostics": diagnostics}))
`.trim();

/**
 * Dry-runs SQL statements inside an isolated SQLite `:memory:` database using Python `sqlite3`,
 * mapping syntax and schema errors to accurate line/column positions.
 */
export async function checkSqlSyntax(params: {
  files: Array<{ name: string; content: string }>;
  entryFile: string;
  pythonBinary?: string;
}): Promise<SyntaxCheckOutput> {
  const start = performance.now();
  if (!params.pythonBinary) {
    return {
      success: true,
      diagnostics: [],
      rawStderr: '',
      checkTimeMs: 0,
      checkersUsed: [],
    };
  }

  const { workDir, entryAbsPath } = await materializeFilesToTempDir(
    params.files,
    params.entryFile || 'script.sql',
    'cpp-studio-sqlcheck-'
  );

  try {
    const unixSandbox = getUnixSandboxScriptPath();
    const res = unixSandbox
      ? await runBoundedProcess({
          command: 'bash',
          args: [
            unixSandbox,
            '--timeout-ms',
            '5000',
            '--memory-mb',
            '256',
            '--cwd',
            workDir,
            '--',
            params.pythonBinary,
            '-I',
            '-B',
            '-c',
            PYTHON_SQL_DRY_RUN_SCRIPT,
            entryAbsPath,
          ],
          cwd: workDir,
          timeoutMs: 6_500,
          maxOutputBytes: 512 * 1024,
        })
      : await runBoundedProcess({
          command: params.pythonBinary,
          args: ['-I', '-B', '-c', PYTHON_SQL_DRY_RUN_SCRIPT, entryAbsPath],
          cwd: workDir,
          timeoutMs: 5_000,
          maxOutputBytes: 512 * 1024,
        });

    try {
      const payload = JSON.parse(res.stdout.trim()) as {
        success?: boolean;
        diagnostics?: CompilerDiagnostic[];
      };
      const diagnostics = (payload.diagnostics ?? []).map((d) => ({
        ...d,
        fileName: params.entryFile,
        source: 'sql' as const,
      }));
      return {
        success: diagnostics.every((d) => d.severity !== 'error'),
        diagnostics,
        rawStderr: '',
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['sqlite'],
      };
    } catch {
      return {
        success: true,
        diagnostics: [],
        rawStderr: res.stderr.replaceAll(workDir, ''),
        checkTimeMs: Math.round(performance.now() - start),
        checkersUsed: ['sqlite'],
      };
    }
  } finally {
    await removeTempDir(workDir);
  }
}
