import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { CompilerDiagnostic, ExecutionResult, SupportedLanguageId } from '../../src/types';

const execAsync = promisify(exec);

export interface WorkspaceFilePayload {
  name: string;
  content: string;
  path?: string;
}

export class PolyglotRunner {
  private static localToolchains: Map<string, string | null> = new Map();

  /**
   * Check if a CLI command is available on host PATH
   */
  public static async isCommandAvailable(cmd: string): Promise<boolean> {
    if (this.localToolchains.has(cmd)) {
      return Boolean(this.localToolchains.get(cmd));
    }

    try {
      const checkCmd = process.platform === 'win32' ? `where ${cmd}` : `which ${cmd}`;
      await execAsync(checkCmd);
      this.localToolchains.set(cmd, cmd);
      return true;
    } catch {
      this.localToolchains.set(cmd, null);
      return false;
    }
  }

  /**
   * Main dispatch entry point for polyglot execution
   */
  public static async run(
    language: SupportedLanguageId,
    activeCode: string,
    files: WorkspaceFilePayload[] = [],
    stdinInput: string = ''
  ): Promise<ExecutionResult> {
    const startTime = Date.now();

    // Ensure active file is represented in files list
    const allFiles = [...files];
    const defaultFileName = this.getDefaultFileName(language);
    const hasActive = allFiles.some((f) => f.name === defaultFileName || f.content === activeCode);
    if (!hasActive) {
      allFiles.unshift({ name: defaultFileName, content: activeCode });
    }

    // Try Local Execution First
    const localResult = await this.tryLocalExecution(language, activeCode, allFiles, stdinInput, startTime);
    if (localResult) {
      return localResult;
    }

    // Cloud Sandbox Fallback (Piston v2 API)
    return this.runCloudSandbox(language, allFiles, stdinInput, startTime);
  }

  private static getDefaultFileName(lang: SupportedLanguageId): string {
    switch (lang) {
      case 'cpp':
        return 'main.cpp';
      case 'c':
        return 'main.c';
      case 'rust':
        return 'main.rs';
      case 'go':
        return 'main.go';
      case 'python':
        return 'main.py';
      case 'javascript':
        return 'index.js';
      case 'typescript':
        return 'index.ts';
      case 'java':
        return 'Main.java';
      case 'csharp':
        return 'Program.cs';
      case 'kotlin':
        return 'Main.kt';
      case 'swift':
        return 'main.swift';
      case 'sql':
        return 'queries.sql';
      case 'r':
        return 'analysis.r';
      case 'bash':
        return 'script.sh';
      case 'php':
        return 'index.php';
      case 'ruby':
        return 'main.rb';
      case 'pseudocode':
        return 'algorithm.pseudo';
      default:
        return 'main.txt';
    }
  }

  /**
   * Attempts local toolchain execution if installed on system
   */
  private static async tryLocalExecution(
    lang: SupportedLanguageId,
    activeCode: string,
    files: WorkspaceFilePayload[],
    stdinInput: string,
    startTime: number
  ): Promise<ExecutionResult | null> {
    // 1. Python
    if (lang === 'python') {
      const pythonCmd = (await this.isCommandAvailable('python3'))
        ? 'python3'
        : (await this.isCommandAvailable('python'))
        ? 'python'
        : null;
      if (pythonCmd) {
        return this.runInterpretedLocal(pythonCmd, ['main.py'], files, activeCode, stdinInput, startTime, 'python');
      }
    }

    // 2. JavaScript / Node.js
    if (lang === 'javascript') {
      if (await this.isCommandAvailable('node')) {
        return this.runInterpretedLocal('node', ['index.js'], files, activeCode, stdinInput, startTime, 'javascript');
      }
    }

    // 3. TypeScript
    if (lang === 'typescript') {
      if (await this.isCommandAvailable('npx')) {
        return this.runInterpretedLocal('npx', ['tsx', 'index.ts'], files, activeCode, stdinInput, startTime, 'typescript');
      }
    }

    // 4. SQL (execute via local python sqlite3 runner if python available)
    if (lang === 'sql') {
      const pythonCmd = (await this.isCommandAvailable('python3'))
        ? 'python3'
        : (await this.isCommandAvailable('python'))
        ? 'python'
        : null;
      if (pythonCmd) {
        return this.runSqlViaPython(pythonCmd, activeCode, startTime);
      }
    }

    // 5. Bash
    if (lang === 'bash') {
      if (await this.isCommandAvailable('bash')) {
        return this.runInterpretedLocal('bash', ['script.sh'], files, activeCode, stdinInput, startTime, 'bash');
      }
    }

    // 6. Java (javac + java)
    if (lang === 'java') {
      if ((await this.isCommandAvailable('javac')) && (await this.isCommandAvailable('java'))) {
        return this.runJavaLocal(files, activeCode, stdinInput, startTime);
      }
    }

    return null;
  }

  private static async runInterpretedLocal(
    cmd: string,
    args: string[],
    files: WorkspaceFilePayload[],
    activeCode: string,
    stdinInput: string,
    startTime: number,
    langName: string
  ): Promise<ExecutionResult> {
    const tmpDir = path.join(os.tmpdir(), `ide_${langName}_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    const resolvedTmpDir = path.resolve(tmpDir);

    try {
      // Write workspace files with path traversal boundary check
      for (const file of files) {
        if (!file.name) continue;
        const cleanName = path.normalize(file.name).replace(/^(\.\.[\/\\])+/, '');
        const filePath = path.resolve(tmpDir, cleanName);
        if (!filePath.startsWith(resolvedTmpDir + path.sep)) {
          continue; // Block directory traversal
        }
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, file.content, 'utf8');
      }

      // If main entry file doesn't exist, write activeCode
      const entryFile = path.join(tmpDir, args[args.length - 1]);
      if (!fs.existsSync(entryFile)) {
        fs.writeFileSync(entryFile, activeCode, 'utf8');
      }

      const res = await this.spawnProcess(cmd, args, tmpDir, stdinInput, 10000);
      const executionTime = Date.now() - startTime;
      const diagnostics = this.extractDiagnostics(res.stderr, langName);

      return {
        stdout: res.stdout,
        stderr: res.stderr,
        exitCode: res.exitCode,
        executionTimeMs: executionTime,
        diagnostics,
        engineUsed: 'polyglot',
        language: langName,
        status: res.exitCode === 0 ? 'terminated' : 'error',
        peakMemoryKb: Math.round(process.memoryUsage().heapUsed / 1024),
      };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  private static async runJavaLocal(
    files: WorkspaceFilePayload[],
    activeCode: string,
    stdinInput: string,
    startTime: number
  ): Promise<ExecutionResult> {
    const tmpDir = path.join(os.tmpdir(), `ide_java_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    const resolvedTmpDir = path.resolve(tmpDir);

    try {
      for (const file of files) {
        if (!file.name) continue;
        const cleanName = path.normalize(file.name).replace(/^(\.\.[\/\\])+/, '');
        const filePath = path.resolve(tmpDir, cleanName);
        if (!filePath.startsWith(resolvedTmpDir + path.sep)) {
          continue; // Block directory traversal
        }
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, file.content, 'utf8');
      }

      const mainFile = path.join(tmpDir, 'Main.java');
      if (!fs.existsSync(mainFile)) {
        fs.writeFileSync(mainFile, activeCode, 'utf8');
      }

      // Compile: javac *.java
      const compileRes = await this.spawnProcess('javac', ['Main.java'], tmpDir, '', 10000);
      if (compileRes.exitCode !== 0) {
        return {
          stdout: '',
          stderr: compileRes.stderr || 'Compilation failed',
          exitCode: compileRes.exitCode,
          executionTimeMs: Date.now() - startTime,
          diagnostics: this.extractDiagnostics(compileRes.stderr, 'java'),
          engineUsed: 'polyglot',
          language: 'java',
          status: 'error',
        };
      }

      // Run: java Main
      const runRes = await this.spawnProcess('java', ['Main'], tmpDir, stdinInput, 10000);
      return {
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        exitCode: runRes.exitCode,
        executionTimeMs: Date.now() - startTime,
        diagnostics: this.extractDiagnostics(runRes.stderr, 'java'),
        engineUsed: 'polyglot',
        language: 'java',
        status: runRes.exitCode === 0 ? 'terminated' : 'error',
        peakMemoryKb: Math.round(process.memoryUsage().heapUsed / 1024),
      };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  private static async runSqlViaPython(pythonCmd: string, sqlCode: string, startTime: number): Promise<ExecutionResult> {
    const tmpDir = path.join(os.tmpdir(), `ide_sql_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(tmpDir, { recursive: true });

    // Safely write SQL script to a separate file to prevent Python string escaping/code injection
    const sqlFilePath = path.join(tmpDir, 'script.sql');
    fs.writeFileSync(sqlFilePath, sqlCode, 'utf8');

    const script = `
import sqlite3
import sys

con = sqlite3.connect(":memory:")
cur = con.cursor()

try:
    with open("script.sql", "r", encoding="utf-8") as f:
        sql_script = f.read()

    for statement in sql_script.split(";"):
        stmt = statement.strip()
        if not stmt:
            continue
        cur.execute(stmt)
        if cur.description:
            cols = [d[0] for d in cur.description]
            rows = cur.fetchall()
            print(" | ".join(cols))
            print("-" * (len(" | ".join(cols)) + 4))
            for row in rows:
                print(" | ".join(str(val) for val in row))
            print()
    con.commit()
except Exception as e:
    sys.stderr.write(f"SQLite Error: {e}\\n")
    sys.exit(1)
`;
    const scriptPath = path.join(tmpDir, 'run_sql.py');
    fs.writeFileSync(scriptPath, script, 'utf8');

    try {
      const res = await this.spawnProcess(pythonCmd, ['run_sql.py'], tmpDir, '', 5000);
      return {
        stdout: res.stdout,
        stderr: res.stderr,
        exitCode: res.exitCode,
        executionTimeMs: Date.now() - startTime,
        diagnostics: [],
        engineUsed: 'polyglot',
        language: 'sql',
        status: res.exitCode === 0 ? 'terminated' : 'error',
      };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  /**
   * Polyglot Cloud Sandbox Fallback via Piston v2 API
   */
  private static async runCloudSandbox(
    lang: SupportedLanguageId,
    files: WorkspaceFilePayload[],
    stdinInput: string,
    startTime: number
  ): Promise<ExecutionResult> {
    const pistonLang = this.mapToPistonLanguage(lang);
    const payloadFiles = files.map((f) => ({
      name: f.name,
      content: f.content,
    }));

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      const res = await fetch('https://emkc.org/api/v2/piston/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: pistonLang,
          version: '*',
          files: payloadFiles,
          stdin: stdinInput,
          run_timeout: 10000,
          compile_timeout: 10000,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        throw new Error(`Cloud Sandbox responded with HTTP ${res.status}: ${res.statusText}`);
      }

      const data = await res.json();
      const compile = data.compile;
      const run = data.run;

      const stdout = (run?.stdout || '') + (data.message || '');
      const stderr = (compile?.stderr ? `Compile Error:\n${compile.stderr}\n` : '') + (run?.stderr || '');
      const exitCode = compile?.code !== 0 && compile?.code !== undefined ? compile.code : run?.code ?? 0;

      const diagnostics = this.extractDiagnostics(stderr, lang);

      return {
        stdout,
        stderr,
        exitCode,
        executionTimeMs: Date.now() - startTime,
        diagnostics,
        engineUsed: 'cloud',
        language: lang,
        status: exitCode === 0 ? 'terminated' : 'error',
        peakMemoryKb: 4096,
      };
    } catch (err: any) {
      return {
        stdout: '',
        stderr: `Cloud execution fallback error for ${lang}: ${err.message || String(err)}\n(Local toolchain not detected and cloud sandbox unreachable)`,
        exitCode: 1,
        executionTimeMs: Date.now() - startTime,
        diagnostics: [],
        engineUsed: 'cloud',
        language: lang,
        status: 'error',
      };
    }
  }

  private static mapToPistonLanguage(lang: SupportedLanguageId): string {
    switch (lang) {
      case 'cpp':
        return 'c++';
      case 'c':
        return 'c';
      case 'rust':
        return 'rust';
      case 'go':
        return 'go';
      case 'python':
        return 'python';
      case 'javascript':
        return 'javascript';
      case 'typescript':
        return 'typescript';
      case 'java':
        return 'java';
      case 'csharp':
        return 'csharp.net';
      case 'kotlin':
        return 'kotlin';
      case 'swift':
        return 'swift';
      case 'sql':
        return 'sqlite3';
      case 'r':
        return 'r';
      case 'bash':
        return 'bash';
      case 'php':
        return 'php';
      case 'ruby':
        return 'ruby';
      default:
        return 'python';
    }
  }

  private static spawnProcess(
    cmd: string,
    args: string[],
    cwd: string,
    stdin: string,
    timeoutMs: number
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';

      const child = spawn(cmd, args, { cwd, windowsHide: true });

      const timer = setTimeout(() => {
        child.kill();
        resolve({
          stdout,
          stderr: stderr + '\nExecution timed out (limit exceeded)',
          exitCode: 124,
        });
      }, timeoutMs);

      if (stdin) {
        child.stdin.write(stdin);
        child.stdin.end();
      }

      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stderr += d.toString()));

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout, stderr, exitCode: code ?? 0 });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ stdout, stderr: err.message, exitCode: 1 });
      });
    });
  }

  private static extractDiagnostics(output: string, _lang: string): CompilerDiagnostic[] {
    const diagnostics: CompilerDiagnostic[] = [];
    if (!output) return diagnostics;

    const lines = output.split('\n');
    // Common pattern: filename:line:column: severity: message
    // e.g., main.cpp:12:5: error: expected ';'
    // e.g., index.ts:4:10 - error TS2304: Cannot find name 'foo'
    // e.g., File "main.py", line 4, in <module>
    const standardPattern = /^(?:.*[\\/])?([^:]+):(\d+):(\d+):\s+(error|warning|note):\s+(.*)$/i;
    const pythonPattern = /File "([^"]+)", line (\d+)(?:, in .*)?/i;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(standardPattern);
      if (match) {
        const [, fileName, lineStr, colStr, severityStr, msg] = match;
        const sev = severityStr.toLowerCase() === 'warning' ? 'warning' : 'error';
        diagnostics.push({
          fileName,
          line: parseInt(lineStr, 10),
          column: parseInt(colStr, 10),
          severity: sev,
          message: msg.trim(),
          ruleId: 'compiler',
        });
        continue;
      }

      const pyMatch = line.match(pythonPattern);
      if (pyMatch && i + 1 < lines.length) {
        const [, fileName, lineStr] = pyMatch;
        const nextLine = lines[i + 1] || '';
        diagnostics.push({
          fileName,
          line: parseInt(lineStr, 10),
          column: 1,
          severity: 'error',
          message: nextLine.trim() || 'Python runtime error',
          ruleId: 'python/runtime',
        });
      }
    }

    return diagnostics;
  }
}
