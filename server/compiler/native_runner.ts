import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { CompilerDiagnostic, ExecutionResult } from '../../src/types';

const execAsync = promisify(exec);

export class NativeRunner {
  private static detectedCompiler: string | null = null;
  private static detectionAttempted: boolean = false;

  public static async detectToolchain(): Promise<string | null> {
    if (this.detectionAttempted) {
      return this.detectedCompiler;
    }
    this.detectionAttempted = true;

    const candidates = ['g++', 'clang++', 'cl'];
    for (const cmd of candidates) {
      try {
        await execAsync(`${cmd} --version`);
        this.detectedCompiler = cmd;
        return cmd;
      } catch {
        // try next
      }
    }

    this.detectedCompiler = null;
    return null;
  }

  public static async compileAndRun(
    sourceCode: string,
    stdinInput: string = '',
    files: Array<{ name: string; content: string }> = []
  ): Promise<ExecutionResult> {
    const compiler = await this.detectToolchain();

    if (!compiler) {
      return {
        stdout: '',
        stderr: 'No native C++ compiler (g++, clang++, or cl) found in PATH. Switched to introspective C++ engine.',
        exitCode: 1,
        executionTimeMs: 0,
        diagnostics: [
          {
            severity: 'info',
            message: 'Native toolchain not detected. Running via built-in C++ engine.',
            line: 1,
            column: 1,
          },
        ],
        engineUsed: 'native',
      };
    }

    const tmpDir = path.join(os.tmpdir(), `cpp_ide_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(tmpDir, { recursive: true });

    // Write all project files into temp directory
    const writtenFiles = new Set<string>();
    for (const f of files) {
      if (!f.name) continue;
      const targetPath = path.join(tmpDir, f.name);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, f.content, 'utf8');
      writtenFiles.add(f.name);
    }

    // Ensure main entry file exists with sourceCode
    const srcFile = path.join(tmpDir, 'main.cpp');
    if (!writtenFiles.has('main.cpp')) {
      fs.writeFileSync(srcFile, sourceCode, 'utf8');
      writtenFiles.add('main.cpp');
    }

    // Collect all C/C++ translation units (.cpp, .cc, .cxx, .c)
    const translationUnits: string[] = [];
    for (const fileName of writtenFiles) {
      const lower = fileName.toLowerCase();
      if (
        lower.endsWith('.cpp') ||
        lower.endsWith('.cc') ||
        lower.endsWith('.cxx') ||
        lower.endsWith('.c')
      ) {
        translationUnits.push(`"${path.join(tmpDir, fileName)}"`);
      }
    }

    // If somehow empty, fallback to main.cpp
    if (translationUnits.length === 0) {
      translationUnits.push(`"${srcFile}"`);
    }

    const exeFile = path.join(tmpDir, process.platform === 'win32' ? 'main.exe' : 'main');
    const startTime = Date.now();

    try {
      // 1. Multi-File Compile & Link with Include Path -I.
      const compileCmd = `${compiler} -std=c++20 -O2 -Wall -I"${tmpDir}" ${translationUnits.join(' ')} -o "${exeFile}"`;
      try {
        await execAsync(compileCmd, { timeout: 15000 });
      } catch (compileErr: any) {
        const stderr = compileErr.stderr || compileErr.message;
        const diagnostics = this.parseCompilerOutput(stderr);
        return {
          stdout: '',
          stderr,
          exitCode: 1,
          executionTimeMs: Date.now() - startTime,
          diagnostics,
          engineUsed: 'native',
        };
      }

      // 2. Execute with input
      const runResult = await this.executeBinary(exeFile, stdinInput, 10000);
      const executionTime = Date.now() - startTime;

      return {
        stdout: runResult.stdout,
        stderr: runResult.stderr,
        exitCode: runResult.exitCode,
        executionTimeMs: executionTime,
        diagnostics: [],
        engineUsed: 'native',
        status: runResult.exitCode === 0 ? 'terminated' : 'error',
        peakMemoryKb: Math.round(process.memoryUsage().heapUsed / 1024),
      };
    } finally {
      // Cleanup temp directory
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    }
  }

  private static executeBinary(
    exePath: string,
    stdin: string,
    timeoutMs: number
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';

      const child = spawn(exePath, [], {
        windowsHide: true,
      });

      const timer = setTimeout(() => {
        child.kill();
        resolve({
          stdout,
          stderr: stderr + '\nExecution timed out (10s limit exceeded)',
          exitCode: 124,
        });
      }, timeoutMs);

      if (stdin) {
        child.stdin.write(stdin);
        child.stdin.end();
      }

      child.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr,
          exitCode: code ?? 0,
        });
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr: err.message,
          exitCode: 1,
        });
      });
    });
  }

  private static parseCompilerOutput(output: string): CompilerDiagnostic[] {
    const diagnostics: CompilerDiagnostic[] = [];
    const lines = output.split('\n');

    // Pattern: main.cpp:10:5: error: message
    const errorPattern = /^(?:.*[\\/])?([^:]+):(\d+):(\d+):\s+(error|warning|note):\s+(.*)$/;

    for (const line of lines) {
      const match = line.match(errorPattern);
      if (match) {
        const [, rawFileName, lineStr, colStr, severityStr, message] = match;
        const severity = severityStr === 'error' ? 'error' : severityStr === 'warning' ? 'warning' : 'info';
        diagnostics.push({
          fileName: path.basename(rawFileName),
          severity,
          message: message.trim(),
          line: parseInt(lineStr, 10),
          column: parseInt(colStr, 10),
          ruleId: `gcc/${severity}`,
        });
      }
    }

    return diagnostics;
  }
}
