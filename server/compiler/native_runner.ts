import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { CompilerDiagnostic, ExecutionResult } from '../../src/types';

export interface NativeRunnerOptions {
  activeFileName?: string;
  buildMode?: 'single' | 'multi';
  cppStandard?: string;
}

interface CacheEntry {
  key: string;
  exePath: string;
  lastUsed: number;
}

export class NativeRunner {
  private static detectedCompiler: string | null = null;
  private static detectionAttempted: boolean = false;
  private static supportedStd: string = 'gnu++20';
  private static stdDetectionAttempted: boolean = false;
  private static pchReady: boolean = false;
  private static pchDir: string = path.join(os.tmpdir(), 'cpp_pch');
  private static cacheDir: string = path.join(os.tmpdir(), 'cpp_cache');
  private static binaryCache: CacheEntry[] = [];
  private static readonly MAX_CACHE_ENTRIES = 20;

  /**
   * Detect available C++ compiler binary (g++, clang++, or cl)
   */
  public static async detectToolchain(): Promise<string | null> {
    if (this.detectionAttempted) {
      return this.detectedCompiler;
    }
    this.detectionAttempted = true;

    const candidates = ['g++', 'clang++', 'cl'];
    for (const cmd of candidates) {
      const isAvailable = await this.testCompilerCommand(cmd);
      if (isAvailable) {
        this.detectedCompiler = cmd;
        await this.detectSupportedStandard(cmd);
        return cmd;
      }
    }

    this.detectedCompiler = null;
    return null;
  }

  /**
   * Auto-detect highest supported GNU standard at server startup
   */
  public static async detectSupportedStandard(compiler: string): Promise<string> {
    if (this.stdDetectionAttempted) {
      return this.supportedStd;
    }
    this.stdDetectionAttempted = true;

    for (const std of ['gnu++20', 'gnu++17', 'gnu++14']) {
      const ok = await this.testCompileFlag(compiler, `-std=${std}`);
      if (ok) {
        this.supportedStd = std;
        console.log(`[NativeRunner] Auto-detected highest C++ standard: -std=${std}`);
        return std;
      }
    }
    this.supportedStd = 'gnu++14';
    return 'gnu++14';
  }

  private static testCompileFlag(compiler: string, flag: string): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const child = spawn(compiler, [flag, '-E', '-x', 'c++', os.devNull || 'NUL'], { windowsHide: true });
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          resolve(false);
        }, 2000);
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve(code === 0);
        });
        child.on('error', () => {
          clearTimeout(timer);
          resolve(false);
        });
      } catch {
        resolve(false);
      }
    });
  }

  private static testCompilerCommand(cmd: string): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const child = spawn(cmd, ['--version'], { windowsHide: true });
        const timer = setTimeout(() => {
          try { child.kill(); } catch {}
          resolve(false);
        }, 3000);

        child.on('close', (code) => {
          clearTimeout(timer);
          resolve(code === 0);
        });
        child.on('error', () => {
          clearTimeout(timer);
          resolve(false);
        });
      } catch {
        resolve(false);
      }
    });
  }

  /**
   * Precompile Standard Headers (.gch) at Server Startup
   * Precompiles <iostream>, <string>, <cmath>, <iomanip>, <vector>, <algorithm>, etc.
   * Drops C++20 header parsing time from several seconds down to ~100ms.
   */
  public static async initPrecompiledHeaders(): Promise<void> {
    const compiler = await this.detectToolchain();
    if (!compiler || compiler !== 'g++') {
      // PCH .gch format is specific to g++
      return;
    }

    try {
      if (!fs.existsSync(this.pchDir)) {
        fs.mkdirSync(this.pchDir, { recursive: true });
      }

      const headerPath = path.join(this.pchDir, 'std_headers.h');
      const gchPath = path.join(this.pchDir, 'std_headers.h.gch');

      const pchContent = `#pragma once
#include <iostream>
#include <string>
#include <cmath>
#include <iomanip>
#include <vector>
#include <algorithm>
#include <map>
#include <set>
#include <memory>
#include <utility>
#include <sstream>
#include <numeric>
`;

      let needsRecompile = true;
      if (fs.existsSync(gchPath) && fs.existsSync(headerPath)) {
        const existingContent = fs.readFileSync(headerPath, 'utf8');
        if (existingContent === pchContent) {
          needsRecompile = false;
          this.pchReady = true;
        }
      }

      if (needsRecompile) {
        fs.writeFileSync(headerPath, pchContent, 'utf8');
        const defaultStd = await this.detectSupportedStandard(compiler);
        const pchArgs = [
          `-std=${defaultStd}`,
          '-O0',
          '-pipe',
          '-x',
          'c++-header',
          'std_headers.h',
          '-o',
          'std_headers.h.gch',
        ];

        const res = await this.runProcess(compiler, pchArgs, this.pchDir, 25000);
        if (res.exitCode === 0 && fs.existsSync(gchPath)) {
          this.pchReady = true;
          console.log(`[NativeRunner] Precompiled standard header (.gch) ready at ${gchPath}`);
        } else {
          this.pchReady = false;
          console.warn('[NativeRunner] PCH compilation failed, falling back to standard headers:', res.stderr);
        }
      }
    } catch (err: any) {
      this.pchReady = false;
      console.warn('[NativeRunner] Could not initialize PCH:', err.message);
    }
  }

  /**
   * Helper to detect whether a C++ source code string defines an entry point (int main)
   */
  public static containsMain(code: string): boolean {
    if (!code || typeof code !== 'string') return false;
    // Strip block and line comments to avoid false matches
    const stripped = code
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    return /\b(?:int|auto|void)?\s*main\s*\(/m.test(stripped);
  }

  /**
   * Smart Translation Unit Resolution:
   * 1. If buildMode === 'single' OR multiple files contain `int main()`,
   *    compiles ONLY the active file (plus companion files without main() if referenced by header).
   * 2. If buildMode === 'multi' and at most one file has main(),
   *    links all .cpp translation units in the workspace.
   */
  public static resolveTranslationUnits(
    tmpDir: string,
    fileMap: Map<string, string>,
    activeFileName: string,
    activeCode: string,
    buildMode: 'single' | 'multi' = 'single'
  ): { translationUnits: string[]; resolvedFiles: string[]; companionLinked: string[] } {
    const cleanActiveName = path.basename(activeFileName || 'main.cpp');

    // Collect all C/C++ source files (.cpp, .cc, .cxx, .c)
    const cppFiles: string[] = [];
    const filesWithMain: string[] = [];

    for (const [name, content] of fileMap.entries()) {
      const lower = name.toLowerCase();
      if (
        lower.endsWith('.cpp') ||
        lower.endsWith('.cc') ||
        lower.endsWith('.cxx') ||
        lower.endsWith('.c')
      ) {
        cppFiles.push(name);
        const codeToCheck = name === cleanActiveName ? activeCode : content;
        if (this.containsMain(codeToCheck)) {
          filesWithMain.push(name);
        }
      }
    }

    // Determine if single-file mode must be enforced
    // (Default is single-file; also enforced if multiple files contain int main() to prevent linker collision)
    const shouldCompileSingle = buildMode === 'single' || filesWithMain.length > 1;

    if (shouldCompileSingle) {
      // Find local headers referenced in the active file: #include "header.h"
      const localHeaders = new Set<string>();
      const includeRegex = /^[ \t]*#[ \t]*include[ \t]*["']([^"']+)["']/gm;
      let match: RegExpExecArray | null;
      while ((match = includeRegex.exec(activeCode)) !== null) {
        const headerName = match[1].trim();
        localHeaders.add(headerName.toLowerCase());
        localHeaders.add(path.parse(headerName).name.toLowerCase());
      }

      const selectedFiles = [cleanActiveName];
      const companionLinked: string[] = [];

      // Only include companion .cpp files that:
      // 1) Do NOT contain `int main()`
      // 2) Are referenced by a local #include or match the header's base name
      for (const cppName of cppFiles) {
        if (cppName === cleanActiveName) continue;
        const cppContent = fileMap.get(cppName) || '';
        if (this.containsMain(cppContent)) {
          // Strictly exclude any other file that has int main()
          continue;
        }

        const baseName = path.parse(cppName).name.toLowerCase();
        if (localHeaders.has(baseName)) {
          selectedFiles.push(cppName);
          companionLinked.push(cppName);
        }
      }

      const translationUnits = selectedFiles.map((f) => path.resolve(tmpDir, f));
      return { translationUnits, resolvedFiles: selectedFiles, companionLinked };
    }

    // Multi-File Project Mode (at most 1 file has main)
    const translationUnits = cppFiles.map((f) => path.resolve(tmpDir, f));
    return { translationUnits, resolvedFiles: cppFiles, companionLinked: [] };
  }

  /**
   * Sanitizes compiler stderr:
   * 1. Strips Node's "Command failed: ..." header
   * 2. Strips temporary directory prefix so the user sees "6.cpp:8:10: error: ..."
   */
  public static sanitizeStderr(rawStderr: string, tmpDir?: string): string {
    if (!rawStderr || typeof rawStderr !== 'string') return '';
    let cleaned = rawStderr;

    // 1. Remove Node.js exec "Command failed: ..." line
    cleaned = cleaned.replace(/^Command failed:.*?(?:\r?\n)/gm, '');

    // 2. Strip specific tmpDir paths
    if (tmpDir) {
      const normalized = path.normalize(tmpDir);
      const resolved = path.resolve(tmpDir);
      const escaped1 = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escaped2 = resolved.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escaped3 = tmpDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned.replace(new RegExp(`(?:${escaped1}|${escaped2}|${escaped3})[/\\\\]?`, 'g'), '');
    }

    // 3. Strip any generic temporary directories matching cpp_ide_*
    cleaned = cleaned.replace(/(?:[a-zA-Z]:)?[\/\\](?:[^\s:\/\\]+[\/\\])*cpp_ide_[^\s:\/\\]+[\/\\]/g, '');
    cleaned = cleaned.replace(/(?:\/tmp\/|\\tmp\\|AppData[\\\/]Local[\\\/]Temp[\\\/])cpp_ide_[^\s:\/\\]+[\/\\]/g, '');

    return cleaned.trim();
  }

  /**
   * Calculate SHA-256 cache key for source code + compiler flags
   */
  public static computeSourceHash(
    activeCode: string,
    activeFileName: string,
    compilerArgs: string[],
    companionContents: Array<{ name: string; content: string }> = []
  ): string {
    const hash = crypto.createHash('sha256');
    hash.update(`ENTRY:${activeFileName}\n${activeCode}\n`);
    hash.update(`FLAGS:${compilerArgs.join(' ')}\n`);
    for (const comp of companionContents) {
      hash.update(`COMP:${comp.name}\n${comp.content}\n`);
    }
    return hash.digest('hex');
  }

  /**
   * LRU Binary Cache management (Keep last 20 compiled binaries)
   */
  private static getCachedBinary(hashKey: string): string | null {
    if (!fs.existsSync(this.cacheDir)) return null;
    const isWin = process.platform === 'win32';
    const binaryPath = path.join(this.cacheDir, `bin_${hashKey}${isWin ? '.exe' : ''}`);

    if (fs.existsSync(binaryPath)) {
      // Touch lastUsed timestamp
      const entry = this.binaryCache.find((e) => e.key === hashKey);
      if (entry) {
        entry.lastUsed = Date.now();
      } else {
        this.binaryCache.push({ key: hashKey, exePath: binaryPath, lastUsed: Date.now() });
      }
      return binaryPath;
    }
    return null;
  }

  private static storeCachedBinary(hashKey: string, sourceExePath: string): string {
    try {
      if (!fs.existsSync(this.cacheDir)) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      }
      const isWin = process.platform === 'win32';
      const targetPath = path.join(this.cacheDir, `bin_${hashKey}${isWin ? '.exe' : ''}`);
      fs.copyFileSync(sourceExePath, targetPath);

      if (!isWin) {
        try { fs.chmodSync(targetPath, 0o755); } catch {}
      }

      this.binaryCache.push({ key: hashKey, exePath: targetPath, lastUsed: Date.now() });

      // Evict oldest entries if cache exceeds limit
      if (this.binaryCache.length > this.MAX_CACHE_ENTRIES) {
        this.binaryCache.sort((a, b) => a.lastUsed - b.lastUsed);
        while (this.binaryCache.length > this.MAX_CACHE_ENTRIES) {
          const oldest = this.binaryCache.shift();
          if (oldest && fs.existsSync(oldest.exePath)) {
            try { fs.unlinkSync(oldest.exePath); } catch {}
          }
        }
      }

      return targetPath;
    } catch {
      return sourceExePath;
    }
  }

  /**
   * Main Compile & Run Entrypoint
   */
  public static async compileAndRun(
    sourceCode: string,
    stdinInput: string = '',
    files: Array<{ name: string; content: string }> = [],
    options?: NativeRunnerOptions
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

    const activeFileName = options?.activeFileName || 'main.cpp';
    const buildMode = options?.buildMode || 'single';

    // 1. Prepare isolated build directory
    const tmpDir = path.join(os.tmpdir(), `cpp_ide_${Date.now()}_${Math.random().toString(36).substring(7)}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    const resolvedTmpDir = path.resolve(tmpDir);

    const fileMap = new Map<string, string>();
    for (const f of files) {
      if (f.name) {
        const clean = path.normalize(f.name).replace(/^(\.\.[\/\\])+/, '');
        fileMap.set(clean, f.content);
      }
    }
    // Ensure active file content is current
    fileMap.set(path.basename(activeFileName), sourceCode);

    // Write workspace files into tmpDir with path traversal guard
    for (const [cleanName, content] of fileMap.entries()) {
      const targetPath = path.resolve(tmpDir, cleanName);
      if (!targetPath.startsWith(resolvedTmpDir + path.sep)) {
        continue;
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, content, 'utf8');
    }

    // 2. Smart Single vs. Multi file detection
    const { translationUnits, companionLinked } = this.resolveTranslationUnits(
      tmpDir,
      fileMap,
      activeFileName,
      sourceCode,
      buildMode
    );

    const isWin = process.platform === 'win32';
    const exeFile = path.join(tmpDir, isWin ? 'program.exe' : 'program');
    const startTime = Date.now();

    // 3. Fast Optimization Flags: -O0 -pipe instead of -O2, universal GNU++20 standard
    const defaultStd = await this.detectSupportedStandard(compiler);
    const chosenStd = options?.cppStandard || defaultStd || 'gnu++20';
    const baseFlags = [`-std=${chosenStd}`, '-O0', '-pipe', '-Wall'];

    // Check PCH availability
    const pchHeader = path.join(this.pchDir, 'std_headers.h');
    const pchGch = path.join(this.pchDir, 'std_headers.h.gch');
    const usePch = this.pchReady && compiler === 'g++' && fs.existsSync(pchGch);

    const pchFlags = usePch
      ? [`-I${this.pchDir}`, '-include', pchHeader, '-Winvalid-pch']
      : [];

    const compileArgs = [
      ...baseFlags,
      ...pchFlags,
      `-I${tmpDir}`,
      ...translationUnits,
      '-o',
      exeFile,
    ];

    // 4. Binary Caching by SHA-256 Source Hash
    const companionList = companionLinked.map((name) => ({
      name,
      content: fileMap.get(name) || '',
    }));
    const cacheKey = this.computeSourceHash(sourceCode, activeFileName, compileArgs, companionList);
    const cachedBinary = this.getCachedBinary(cacheKey);

    if (cachedBinary) {
      // ⚡ 0ms Compile Cache Hit: Execute immediately!
      const runResult = await this.executeBinary(cachedBinary, stdinInput, 10000);
      const executionTime = Date.now() - startTime;

      // Clean up tmpDir
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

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
    }

    try {
      // 5. Invoke Compiler with direct child process capture (Never Node's Command failed)
      const compileProcess = await this.runProcess(compiler, compileArgs, tmpDir, 15000);

      if (compileProcess.exitCode !== 0) {
        const rawStderr = compileProcess.stderr || compileProcess.stdout;
        const cleanedStderr = this.sanitizeStderr(rawStderr, tmpDir);
        const diagnostics = this.parseCompilerOutput(cleanedStderr);

        return {
          stdout: '',
          stderr: cleanedStderr,
          exitCode: compileProcess.exitCode,
          executionTimeMs: Date.now() - startTime,
          diagnostics,
          engineUsed: 'native',
          status: 'error',
        };
      }

      // Store in LRU binary cache
      const storedBinary = this.storeCachedBinary(cacheKey, exeFile);

      // 6. Execute binary with input
      const runBinary = fs.existsSync(storedBinary) ? storedBinary : exeFile;
      const runResult = await this.executeBinary(runBinary, stdinInput, 10000);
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
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  /**
   * Run process with raw stdout / stderr capture without shell wrapping
   */
  private static runProcess(
    bin: string,
    args: string[],
    cwd: string,
    timeoutMs: number
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';

      const child = spawn(bin, args, { cwd, windowsHide: true });

      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        resolve({
          stdout,
          stderr: stderr + '\nProcess timed out (limit exceeded)',
          exitCode: 124,
        });
      }, timeoutMs);

      child.stdout?.on('data', (d) => { stdout += d.toString(); });
      child.stderr?.on('data', (d) => { stderr += d.toString(); });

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
        try { child.kill(); } catch {}
        resolve({
          stdout,
          stderr: stderr + '\nExecution timed out (10s limit exceeded)',
          exitCode: 124,
        });
      }, timeoutMs);

      if (stdin) {
        try {
          child.stdin.write(stdin);
          child.stdin.end();
        } catch {}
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

  public static parseCompilerOutput(output: string): CompilerDiagnostic[] {
    const diagnostics: CompilerDiagnostic[] = [];
    const lines = output.split('\n');

    // Pattern: 6.cpp:10:5: error: message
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
