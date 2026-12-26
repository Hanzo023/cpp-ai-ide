import initSqlJs, { type SqlJsStatic } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import type { CompilerDiagnostic, SqlCellValue, SqlResultSet } from '@shared/types';

export interface SqlWorkerRequest {
  id: string;
  sql: string;
}

export interface SqlWorkerResponse {
  id: string;
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  sqlResults: SqlResultSet[];
  diagnostics: CompilerDiagnostic[];
}

export const MAX_SQL_ROWS = 5000;

let sqlStaticPromise: Promise<SqlJsStatic> | null = null;

async function getSqlStatic(): Promise<SqlJsStatic> {
  if (!sqlStaticPromise) {
    const initFn =
      typeof initSqlJs === 'function'
        ? initSqlJs
        : (initSqlJs as unknown as { default: typeof initSqlJs }).default;
    sqlStaticPromise = initFn({
      locateFile: () => sqlWasmUrl,
    });
  }
  return sqlStaticPromise;
}

if (typeof self !== 'undefined') {
  self.onmessage = async (event: MessageEvent<SqlWorkerRequest>) => {
  const { id, sql } = event.data;
  const startedAt = performance.now();
  const sqlResults: SqlResultSet[] = [];
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  let stderr = '';
  let success = true;
  let exitCode = 0;

  let db: InstanceType<SqlJsStatic['Database']> | null = null;

  try {
    const SQL = await getSqlStatic();
    db = new SQL.Database();

    let statementIndex = 0;
    for (const stmt of db.iterateStatements(sql)) {
      statementIndex += 1;
      const stmtSql = stmt.getSQL().trim();
      if (!stmtSql) continue;

      const stmtStart = performance.now();
      const columns = stmt.getColumnNames();
      const rows: SqlCellValue[][] = [];
      let truncated = false;

      while (stmt.step()) {
        if (rows.length >= MAX_SQL_ROWS) {
          truncated = true;
          try {
            stmt.reset();
          } catch {
            // Ignore reset errors on truncated statements
          }
          break;
        }
        const rawRow = stmt.get();
        rows.push(
          rawRow.map((cell) => {
            if (cell instanceof Uint8Array) {
              return `[BLOB ${cell.byteLength} bytes]`;
            }
            if (cell === undefined) return null;
            return cell as SqlCellValue;
          })
        );
      }

      const stmtMs = Math.max(0.1, Math.round((performance.now() - stmtStart) * 10) / 10);

      if (columns.length > 0) {
        sqlResults.push({
          statementIndex,
          sql: stmtSql,
          columns,
          rows,
          executionTimeMs: stmtMs,
        });
        const truncationNote = truncated ? ` [truncated at ${MAX_SQL_ROWS} rows]` : '';
        stdoutLines.push(
          `Statement #${statementIndex}: ${rows.length} row(s) returned${truncationNote} (${stmtMs}ms)`
        );
        if (truncated) {
          const warning = `Statement #${statementIndex}: Result truncated at ${MAX_SQL_ROWS} rows to prevent excessive memory usage.`;
          stderrLines.push(warning);
          diagnostics.push({
            severity: 'warning',
            message: warning,
            line: 1,
            column: 1,
            source: 'sql',
          });
        }
      } else {
        const modified = db.getRowsModified();
        stdoutLines.push(
          `Statement #${statementIndex}: OK${modified > 0 ? ` (${modified} row(s) affected)` : ''}`
        );
      }
    }
    if (stderrLines.length > 0) {
      stderr = `${stderrLines.join('\n')}\n`;
    }
  } catch (err) {
    success = false;
    exitCode = 1;
    const message = err instanceof Error ? err.message : String(err);
    stderr = `${[...stderrLines, message].join('\n')}\n`;
    diagnostics.push({
      severity: 'error',
      message,
      line: 1,
      column: 1,
      source: 'sql',
    });
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore cleanup errors
    }
  }

  const response: SqlWorkerResponse = {
    id,
    success,
    stdout: stdoutLines.length > 0 ? `${stdoutLines.join('\n')}\n` : '',
    stderr,
    exitCode,
    executionTimeMs: Math.max(1, Math.round(performance.now() - startedAt)),
    sqlResults,
    diagnostics,
  };

    self.postMessage(response);
  };
}
