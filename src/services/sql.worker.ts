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
export const MAX_SQL_STATEMENTS = 100;
export const MAX_SQL_CELL_LENGTH = 16 * 1024; // 16 KB
export const MAX_SQL_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

const sqlUtf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function measureSqlUtf8Bytes(text: string): number {
  return sqlUtf8Encoder ? sqlUtf8Encoder.encode(text).byteLength : text.length;
}

export function truncateSqlCellValue(
  cell: unknown,
  maxLength = MAX_SQL_CELL_LENGTH
): { value: SqlCellValue; truncated: boolean } {
  if (cell instanceof Uint8Array) {
    return { value: `[BLOB ${cell.byteLength} bytes]`, truncated: false };
  }
  if (cell === undefined || cell === null) {
    return { value: null, truncated: false };
  }
  if (typeof cell === 'string' && cell.length > maxLength) {
    return {
      value: `${cell.slice(0, maxLength)}… [truncated]`,
      truncated: true,
    };
  }
  return { value: cell as SqlCellValue, truncated: false };
}

export function estimateSqlCellBytes(value: SqlCellValue): number {
  if (value === null) return 4;
  if (typeof value === 'number') return 16;
  return measureSqlUtf8Bytes(String(value)) + 4;
}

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
      let totalPayloadBytes = 0;
      let payloadLimitReached = false;

      for (const stmt of db.iterateStatements(sql)) {
        const stmtSql = stmt.getSQL().trim();
        if (!stmtSql) continue;

        if (statementIndex >= MAX_SQL_STATEMENTS) {
          const warning = `SQL execution stopped at ${MAX_SQL_STATEMENTS} statements limit; remaining statements were skipped.`;
          stderrLines.push(warning);
          diagnostics.push({
            severity: 'warning',
            message: warning,
            line: 1,
            column: 1,
            source: 'sql',
          });
          try {
            stmt.reset();
          } catch {
            // Ignore reset errors
          }
          break;
        }

        statementIndex += 1;

        const stmtStart = performance.now();
        const columns = stmt.getColumnNames();
        const rows: SqlCellValue[][] = [];
        let rowTruncated = false;
        let cellTruncated = false;
        let stmtPayloadTruncated = false;

        const boundedStmtSql =
          stmtSql.length > MAX_SQL_CELL_LENGTH
            ? `${stmtSql.slice(0, MAX_SQL_CELL_LENGTH)}…`
            : stmtSql;

        if (columns.length > 0 && !payloadLimitReached) {
          const headerBytes =
            measureSqlUtf8Bytes(boundedStmtSql) +
            columns.reduce((sum, col) => sum + measureSqlUtf8Bytes(col) + 4, 32);
          if (totalPayloadBytes + headerBytes > MAX_SQL_PAYLOAD_BYTES) {
            payloadLimitReached = true;
            stmtPayloadTruncated = true;
          } else {
            totalPayloadBytes += headerBytes;
          }
        }

        while (stmt.step()) {
          if (columns.length === 0) {
            // Side-effecting statement without result columns
            continue;
          }
          if (payloadLimitReached) {
            stmtPayloadTruncated = true;
            try {
              stmt.reset();
            } catch {
              // Ignore reset errors
            }
            break;
          }
          if (rows.length >= MAX_SQL_ROWS) {
            rowTruncated = true;
            try {
              stmt.reset();
            } catch {
              // Ignore reset errors on truncated statements
            }
            break;
          }
          const rawRow = stmt.get();
          let rowBytes = 8;
          const mappedRow: SqlCellValue[] = rawRow.map((cell) => {
            const { value, truncated } = truncateSqlCellValue(cell, MAX_SQL_CELL_LENGTH);
            if (truncated) cellTruncated = true;
            rowBytes += estimateSqlCellBytes(value);
            return value;
          });

          if (totalPayloadBytes + rowBytes > MAX_SQL_PAYLOAD_BYTES) {
            payloadLimitReached = true;
            stmtPayloadTruncated = true;
            try {
              stmt.reset();
            } catch {
              // Ignore reset errors on truncated statements
            }
            break;
          }

          totalPayloadBytes += rowBytes;
          rows.push(mappedRow);
        }

        const stmtMs = Math.max(0.1, Math.round((performance.now() - stmtStart) * 10) / 10);

        if (columns.length > 0) {
          sqlResults.push({
            statementIndex,
            sql: boundedStmtSql,
            columns,
            rows,
            executionTimeMs: stmtMs,
          });
          const notes: string[] = [];
          if (rowTruncated) notes.push(`truncated at ${MAX_SQL_ROWS} rows`);
          if (stmtPayloadTruncated) notes.push('truncated at 2 MB payload limit');
          if (cellTruncated) notes.push('long cell(s) truncated at 16 KB');
          const truncationNote = notes.length > 0 ? ` [${notes.join('; ')}]` : '';
          stdoutLines.push(
            `Statement #${statementIndex}: ${rows.length} row(s) returned${truncationNote} (${stmtMs}ms)`
          );
          if (rowTruncated) {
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
          if (cellTruncated) {
            const warning = `Statement #${statementIndex}: One or more cells exceeded the 16 KB length limit and were truncated.`;
            stderrLines.push(warning);
            diagnostics.push({
              severity: 'warning',
              message: warning,
              line: 1,
              column: 1,
              source: 'sql',
            });
          }
          if (stmtPayloadTruncated) {
            const warning = `Statement #${statementIndex}: Result truncated because total SQL output exceeded the 2 MB payload limit.`;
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

        if (payloadLimitReached) {
          break;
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
