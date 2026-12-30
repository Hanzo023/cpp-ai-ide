import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  CheckerCapability,
  CompilerDiagnostic,
  DiagnosticSeverity,
  WorkspaceFileInput,
} from '../../shared/types';
import type { SyntaxCheckOutput } from '../../shared/serverContracts';
import {
  materializeFilesToTempDir,
  removeTempDir,
  runBoundedProcess,
} from '../runners/processHelpers';

const require = createRequire(import.meta.url);

export interface JsTsCheckerCapabilities {
  tsc: CheckerCapability;
  biome: CheckerCapability;
}

type TypeScriptModule = typeof import('typescript');

let cachedTsMod: TypeScriptModule | null | undefined;
let cachedBiomeCap: { value: CheckerCapability; expiresAt: number } | null = null;
let cachedBiomeScriptPath: string | null | undefined;
const libFileCache = new Map<string, string>();

const CAP_TTL_MS = 60_000;

function loadTypeScript(): TypeScriptModule | null {
  if (cachedTsMod !== undefined) return cachedTsMod;
  try {
    cachedTsMod = require('typescript') as TypeScriptModule;
  } catch {
    cachedTsMod = null;
  }
  return cachedTsMod;
}

function resolveBiomeCliScript(): string | null {
  if (cachedBiomeScriptPath !== undefined) return cachedBiomeScriptPath;
  try {
    cachedBiomeScriptPath = require.resolve('@biomejs/biome/bin/biome');
  } catch {
    cachedBiomeScriptPath = null;
  }
  return cachedBiomeScriptPath;
}

function readLibFileCached(fileName: string): string | undefined {
  const cached = libFileCache.get(fileName);
  if (cached !== undefined) return cached;
  try {
    const tsDir = path.dirname(require.resolve('typescript'));
    const fullPath = path.join(tsDir, path.basename(fileName));
    if (!fs.existsSync(fullPath)) return undefined;
    const content = fs.readFileSync(fullPath, 'utf8');
    libFileCache.set(fileName, content);
    return content;
  } catch {
    return undefined;
  }
}

export async function probeJsTsCheckers(forceRefresh = false): Promise<JsTsCheckerCapabilities> {
  const ts = loadTypeScript();
  const tsc: CheckerCapability = ts
    ? {
        available: true,
        version: ts.version,
        binary: 'typescript (in-process)',
        note: 'Programmatic virtual CompilerHost',
      }
    : {
        available: false,
        note: 'typescript package not available in runtime environment',
      };

  let biome: CheckerCapability;
  if (!forceRefresh && cachedBiomeCap && Date.now() < cachedBiomeCap.expiresAt) {
    biome = cachedBiomeCap.value;
  } else {
    const scriptPath = resolveBiomeCliScript();
    if (!scriptPath) {
      biome = { available: false, note: 'Local @biomejs/biome CLI not installed' };
    } else {
      try {
        const res = await runBoundedProcess({
          command: process.execPath,
          args: [scriptPath, '--version'],
          cwd: process.cwd(),
          timeoutMs: 4_000,
          maxOutputBytes: 32 * 1024,
        });
        if (res.exitCode === 0) {
          const m = /Version:\s*([^\s]+)/i.exec(res.stdout);
          biome = {
            available: true,
            binary: scriptPath,
            version: m?.[1] ?? res.stdout.trim(),
            note: 'Local Biome linter',
          };
        } else {
          biome = { available: false, note: `biome exited with code ${res.exitCode}` };
        }
      } catch {
        biome = { available: false, note: 'Failed to invoke local Biome CLI' };
      }
    }
    cachedBiomeCap = { value: biome, expiresAt: Date.now() + CAP_TTL_MS };
  }

  return { tsc, biome };
}

const MAX_VIRTUAL_TS_BYTES = 256 * 1024; // 256 KB cap to prevent event-loop DoS
const SAFE_BIOME_CONFIG_JSON = JSON.stringify({
  linter: { enabled: true },
  vcs: { enabled: false },
});

function isUserBiomeConfigFile(fileName: string): boolean {
  const base = path.posix.basename(fileName.trim().replace(/\\/g, '/')).toLowerCase();
  return base === 'biome.json' || base === 'biome.jsonc' || base === '.biomerc' || base === '.biomerc.json';
}

function normalizeVirtualName(raw: string): string {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  const normalized = path.posix.normalize(`/${cleaned}`).replace(/^\/+/, '');
  if (!normalized || normalized === '..' || normalized.startsWith('../')) {
    return '/virtual/index.ts';
  }
  return `/virtual/${normalized}`;
}

function stripVirtualPrefix(raw: string, fallback: string): string {
  if (!raw) return fallback;
  const normalized = raw.replace(/\\/g, '/');
  if (normalized.startsWith('/virtual/')) {
    return normalized.slice('/virtual/'.length);
  }
  return path.posix.basename(normalized) || fallback;
}

function mapTsCategory(ts: TypeScriptModule, category: number): DiagnosticSeverity {
  if (category === ts.DiagnosticCategory.Error) return 'error';
  if (category === ts.DiagnosticCategory.Warning) return 'warning';
  if (category === ts.DiagnosticCategory.Suggestion) return 'hint';
  return 'info';
}

function runVirtualTypeScriptCheck(params: {
  files: WorkspaceFileInput[];
  entryFile: string;
  isJs: boolean;
  strictMode?: boolean;
}): CompilerDiagnostic[] {
  const ts = loadTypeScript();
  if (!ts) return [];

  const fileMap = new Map<string, string>();
  let totalSourceBytes = 0;
  for (const file of params.files) {
    const ext = path.posix.extname(file.name).toLowerCase();
    if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.d.ts'].includes(ext)) {
      const content = file.content ?? '';
      totalSourceBytes += Buffer.byteLength(content, 'utf8');
      fileMap.set(normalizeVirtualName(file.name), content);
    }
  }

  const entryVirtual = normalizeVirtualName(params.entryFile);
  if (!fileMap.has(entryVirtual)) {
    const entryObj = params.files.find((f) => f.name === params.entryFile) ?? params.files[0];
    if (!entryObj) return [];
    const content = entryObj.content ?? '';
    totalSourceBytes += Buffer.byteLength(content, 'utf8');
    fileMap.set(entryVirtual, content);
  }

  if (totalSourceBytes > MAX_VIRTUAL_TS_BYTES) {
    return [
      {
        fileName: params.entryFile,
        severity: 'error',
        ruleId: 'ts/source-size-limit',
        message: `TypeScript check rejected: total source size (${Math.ceil(totalSourceBytes / 1024)} KB) exceeds the ${MAX_VIRTUAL_TS_BYTES / 1024} KB limit.`,
        line: 1,
        column: 1,
        source: 'tsc',
      },
    ];
  }

  const virtualDirs = new Set<string>(['/virtual']);
  for (const vPath of fileMap.keys()) {
    let dir = path.posix.dirname(vPath);
    while (dir && dir.startsWith('/virtual')) {
      virtualDirs.add(dir);
      const parent = path.posix.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }

  const strict = Boolean(params.strictMode);
  const compilerOptions: import('typescript').CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    allowJs: true,
    checkJs: params.isJs,
    strict,
    noUnusedLocals: strict,
    noUnusedParameters: strict,
    noImplicitReturns: strict,
    skipLibCheck: true,
    noEmit: true,
    isolatedModules: true,
    esModuleInterop: true,
  };

  const defaultHost = ts.createCompilerHost(compilerOptions, true);
  const host: import('typescript').CompilerHost = {
    ...defaultHost,
    fileExists(fileName: string): boolean {
      const norm = path.posix.normalize(fileName.replace(/\\/g, '/'));
      if (fileMap.has(norm)) return true;
      const base = path.posix.basename(norm);
      if (base.startsWith('lib.') && base.endsWith('.d.ts')) {
        return readLibFileCached(base) !== undefined;
      }
      return false;
    },
    readFile(fileName: string): string | undefined {
      const norm = path.posix.normalize(fileName.replace(/\\/g, '/'));
      if (fileMap.has(norm)) return fileMap.get(norm);
      const base = path.posix.basename(norm);
      if (base.startsWith('lib.') && base.endsWith('.d.ts')) {
        return readLibFileCached(base);
      }
      return undefined;
    },
    directoryExists(directoryName: string): boolean {
      const norm = path.posix.normalize(directoryName.replace(/\\/g, '/')).replace(/\/+$/, '');
      return virtualDirs.has(norm);
    },
    getDirectories(directoryName: string): string[] {
      const norm = path.posix.normalize(directoryName.replace(/\\/g, '/')).replace(/\/+$/, '');
      if (!virtualDirs.has(norm)) return [];
      const prefix = `${norm}/`;
      const children = new Set<string>();
      for (const dir of virtualDirs) {
        if (!dir.startsWith(prefix)) continue;
        const rest = dir.slice(prefix.length);
        const child = rest.split('/')[0];
        if (child) children.add(child);
      }
      return Array.from(children);
    },
    readDirectory(rootDir: string): string[] {
      const norm = path.posix.normalize(rootDir.replace(/\\/g, '/')).replace(/\/+$/, '');
      const prefix = `${norm}/`;
      return Array.from(fileMap.keys()).filter((p) => p.startsWith(prefix));
    },
    realpath(fileName: string): string {
      return path.posix.normalize(fileName.replace(/\\/g, '/'));
    },
    getSourceFile(fileName: string, languageVersion: import('typescript').ScriptTarget) {
      const text = this.readFile(fileName);
      if (text === undefined) return undefined;
      return ts.createSourceFile(fileName, text, languageVersion, true);
    },
    writeFile() {
      // Virtual in-memory check never writes output files
    },
    getCurrentDirectory() {
      return '/virtual';
    },
    getCanonicalFileName(fileName: string) {
      return fileName.replace(/\\/g, '/');
    },
    useCaseSensitiveFileNames() {
      return true;
    },
    getNewLine() {
      return '\n';
    },
  };

  const rootNames = Array.from(fileMap.keys());
  const program = ts.createProgram(rootNames, compilerOptions, host);
  const allDiagnostics = [
    ...program.getSyntacticDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ];

  // For plain JS without strictMode, keep diagnostics focused on syntax + clear type/reference errors
  // without overwhelming users with implicit-any noise.
  const filtered = params.isJs && !strict
    ? allDiagnostics.filter((d) => {
        if (d.category !== ts.DiagnosticCategory.Error) return false;
        // Skip TS7006/TS7005/TS7034 implicit any complaints for non-strict JS
        if (d.code === 7005 || d.code === 7006 || d.code === 7034 || d.code === 7044) return false;
        return true;
      })
    : allDiagnostics;

  const out: CompilerDiagnostic[] = [];
  for (const diag of filtered) {
    const message = ts.flattenDiagnosticMessageText(diag.messageText, '\n');
    let line = 1;
    let column = 1;
    let endLine: number | undefined;
    let endColumn: number | undefined;
    let fileName = params.entryFile;

    if (diag.file && diag.start !== undefined) {
      fileName = stripVirtualPrefix(diag.file.fileName, params.entryFile);
      const startPos = diag.file.getLineAndCharacterOfPosition(diag.start);
      line = startPos.line + 1;
      column = startPos.character + 1;
      if (diag.length !== undefined) {
        const endPos = diag.file.getLineAndCharacterOfPosition(diag.start + diag.length);
        endLine = endPos.line + 1;
        endColumn = endPos.character + 1;
      }
    }

    out.push({
      fileName,
      severity: mapTsCategory(ts, diag.category),
      ruleId: `TS${diag.code}`,
      message,
      line,
      column,
      ...(endLine !== undefined ? { endLine } : {}),
      ...(endColumn !== undefined ? { endColumn } : {}),
      source: 'tsc',
    });
  }

  return out;
}

interface BiomeDiagnosticJson {
  category?: string;
  severity?: string;
  description?: string;
  message?: Array<{ content?: string }>;
  location?: {
    path?: { file?: string };
    start?: { line?: number; column?: number };
    end?: { line?: number; column?: number };
  };
}

function lineColFromByteOffset(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let col = 1;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
  return { line, column: col };
}

async function runBiomeLint(params: {
  files: WorkspaceFileInput[];
  entryFile: string;
}): Promise<CompilerDiagnostic[]> {
  const caps = await probeJsTsCheckers();
  if (!caps.biome.available || !caps.biome.binary) {
    return [];
  }

  // Never materialize user-supplied biome.json / biome.jsonc configs; always pass explicit safe server config.
  const filteredFiles = params.files.filter((f) => !isUserBiomeConfigFile(f.name));
  if (filteredFiles.length === 0) {
    return [];
  }

  const { workDir, entryAbsPath } = await materializeFilesToTempDir(
    filteredFiles,
    params.entryFile,
    'cpp-studio-biome-'
  );
  try {
    const safeConfigPath = path.join(workDir, '.studio-biome.json');
    await fs.promises.writeFile(safeConfigPath, SAFE_BIOME_CONFIG_JSON, 'utf8');
    const entryContent = await fs.promises.readFile(entryAbsPath, 'utf8');
    const res = await runBoundedProcess({
      command: process.execPath,
      args: [
        caps.biome.binary,
        'lint',
        `--config-path=${safeConfigPath}`,
        '--reporter=json',
        '--',
        entryAbsPath,
      ],
      cwd: workDir,
      timeoutMs: 6_000,
      maxOutputBytes: 512 * 1024,
    });

    const raw = res.stdout.trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      diagnostics?: Array<
        BiomeDiagnosticJson & {
          location?: {
            path?: { file?: string };
            span?: [number, number];
            start?: { line?: number; column?: number };
            end?: { line?: number; column?: number };
          };
        }
      >;
    };
    const items = parsed.diagnostics ?? [];
    const out: CompilerDiagnostic[] = [];
    for (const item of items) {
      const sevRaw = (item.severity ?? 'warning').toLowerCase();
      const severity: DiagnosticSeverity =
        sevRaw === 'error' || sevRaw === 'fatal'
          ? 'error'
          : sevRaw === 'information'
            ? 'info'
            : 'warning';
      let line = item.location?.start?.line ?? 1;
      let column = item.location?.start?.column ?? 1;
      let endLine = item.location?.end?.line;
      let endColumn = item.location?.end?.column;
      if (item.location?.span && item.location.start === undefined) {
        const startPos = lineColFromByteOffset(entryContent, item.location.span[0]);
        const endPos = lineColFromByteOffset(entryContent, item.location.span[1]);
        line = startPos.line;
        column = startPos.column;
        endLine = endPos.line;
        endColumn = endPos.column;
      }
      const message =
        item.description ||
        item.message?.map((m) => m.content ?? '').join('') ||
        'Biome lint issue';

      out.push({
        fileName: params.entryFile,
        severity,
        ruleId: item.category,
        message: message.replaceAll(workDir, '').replace(/cpp-studio-biome-[^\\/\s]+[\\/]?/gi, ''),
        line: Math.max(1, line),
        column: Math.max(1, column),
        ...(endLine !== undefined ? { endLine } : {}),
        ...(endColumn !== undefined ? { endColumn } : {}),
        source: 'biome',
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    await removeTempDir(workDir);
  }
}

/**
 * Checks JavaScript / TypeScript files using an in-process virtual TypeScript `CompilerHost`.
 * Supports `strictMode` and optional local `biome` linting when `deepCheck` is true.
 */
export async function checkJsTsSyntax(params: {
  files: WorkspaceFileInput[];
  entryFile: string;
  isJs: boolean;
  strictMode?: boolean;
  deepCheck?: boolean;
}): Promise<SyntaxCheckOutput> {
  const start = performance.now();
  const checkersUsed: string[] = [];
  const diagnostics: CompilerDiagnostic[] = [];

  const ts = loadTypeScript();
  if (ts) {
    checkersUsed.push('tsc');
    diagnostics.push(
      ...runVirtualTypeScriptCheck({
        files: params.files,
        entryFile: params.entryFile,
        isJs: params.isJs,
        strictMode: params.strictMode,
      })
    );
  } else if (params.isJs) {
    // Graceful fallback when `typescript` devDependency is absent in a slim production image
    const { workDir, entryAbsPath } = await materializeFilesToTempDir(
      params.files,
      params.entryFile,
      'cpp-studio-jscheck-'
    );
    try {
      const res = await runBoundedProcess({
        command: process.execPath,
        args: ['--check', entryAbsPath],
        cwd: workDir,
        timeoutMs: 5_000,
      });
      if (res.exitCode !== 0) {
        const lineMatch = /:(\d+)(?::(\d+))?/.exec(res.stderr);
        diagnostics.push({
          fileName: params.entryFile,
          severity: 'error',
          message:
            res.stderr
              .split(/\r?\n/)
              .find((l) => /SyntaxError|Error:/.test(l))
              ?.trim() || 'JavaScript syntax error',
          line: Math.max(1, Number.parseInt(lineMatch?.[1] ?? '1', 10) || 1),
          column: Math.max(1, Number.parseInt(lineMatch?.[2] ?? '1', 10) || 1),
          source: 'runner',
        });
      }
      checkersUsed.push('node');
    } finally {
      await removeTempDir(workDir);
    }
  }

  if (params.deepCheck) {
    const biomeDiags = await runBiomeLint({
      files: params.files,
      entryFile: params.entryFile,
    });
    if (biomeDiags.length > 0) {
      checkersUsed.push('biome');
      diagnostics.push(...biomeDiags);
    } else {
      const caps = await probeJsTsCheckers();
      if (caps.biome.available) checkersUsed.push('biome');
    }
  }

  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  return {
    success: !hasErrors,
    diagnostics,
    rawStderr: '',
    checkTimeMs: Math.round(performance.now() - start),
    checkersUsed,
  };
}
