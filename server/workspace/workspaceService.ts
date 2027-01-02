import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SUPPORTED_LANGUAGES } from '../../shared/languages';
import type { SupportedLanguageId, WorkspaceFile } from '../../shared/types';
import type { WorkspaceServiceContract } from '../../shared/serverContracts';

export class WorkspaceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string
  ) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

export class WorkspacePathError extends WorkspaceError {
  constructor(message: string) {
    super(message, 403, 'WORKSPACE_PATH_FORBIDDEN');
    this.name = 'WorkspacePathError';
  }
}

export class WorkspaceNotFoundError extends WorkspaceError {
  constructor(message: string) {
    super(message, 404, 'WORKSPACE_NOT_FOUND');
    this.name = 'WorkspaceNotFoundError';
  }
}

export class WorkspaceReadOnlyError extends WorkspaceError {
  constructor(message = 'Workspace is read-only in public cloud mode') {
    super(message, 403, 'WORKSPACE_READ_ONLY');
    this.name = 'WorkspaceReadOnlyError';
  }
}

export class WorkspaceConflictError extends WorkspaceError {
  constructor(message: string) {
    super(message, 409, 'WORKSPACE_CONFLICT');
    this.name = 'WorkspaceConflictError';
  }
}

const EXTENSION_LANGUAGE_MAP = new Map<string, SupportedLanguageId>();
for (const lang of SUPPORTED_LANGUAGES) {
  for (const ext of lang.extensions) {
    EXTENSION_LANGUAGE_MAP.set(ext.toLowerCase(), lang.id);
  }
}

export function inferLanguageFromPath(filePath: string): SupportedLanguageId {
  const baseName = path.basename(filePath).toLowerCase();
  if (baseName === 'dockerfile') return 'dockerfile';
  const ext = path.extname(baseName);
  return EXTENSION_LANGUAGE_MAP.get(ext) ?? 'cpp';
}

function normalizeRelativeInput(rawPath: string): string {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new WorkspacePathError('File path is required');
  }
  if (rawPath.includes('\0')) {
    throw new WorkspacePathError('Invalid null byte in path');
  }

  const trimmed = rawPath.trim().replace(/\\/g, '/');
  if (!trimmed) {
    throw new WorkspacePathError('File path cannot be empty');
  }
  if (
    trimmed.startsWith('/') ||
    /^[a-zA-Z]:/.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    throw new WorkspacePathError('Absolute paths are not allowed');
  }

  const stripped = trimmed.replace(/^\.\/+/, '');
  const segments = stripped.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0) {
    throw new WorkspacePathError('File path must reference a file inside workspace');
  }

  for (const seg of segments) {
    if (seg === '..' || seg.includes('\0')) {
      throw new WorkspacePathError('Path traversal is not allowed');
    }
    if (seg.startsWith('.')) {
      throw new WorkspacePathError('Hidden dotfiles and dot-directories are not allowed');
    }
  }

  return segments.join('/');
}

export interface WorkspaceServiceOptions {
  workspaceRoot: string;
  publicCloudMode?: boolean;
}

export class WorkspaceService implements WorkspaceServiceContract {
  private readonly workspaceRoot: string;
  private readonly publicCloudMode: boolean;

  constructor(options: WorkspaceServiceOptions) {
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.publicCloudMode = Boolean(options.publicCloudMode);
  }

  private getRealRoot(): string {
    if (!fs.existsSync(this.workspaceRoot)) {
      fs.mkdirSync(this.workspaceRoot, { recursive: true });
    }
    return fs.realpathSync(this.workspaceRoot);
  }

  private isInsideRoot(targetRealPath: string, realRoot: string): boolean {
    if (process.platform === 'win32') {
      const targetLower = targetRealPath.toLowerCase();
      const rootLower = realRoot.toLowerCase();
      return (
        targetLower === rootLower ||
        targetLower.startsWith(rootLower + path.sep.toLowerCase())
      );
    }
    return targetRealPath === realRoot || targetRealPath.startsWith(realRoot + path.sep);
  }

  private isStrictlyInsideRoot(targetRealPath: string, realRoot: string): boolean {
    if (process.platform === 'win32') {
      return targetRealPath.toLowerCase().startsWith(realRoot.toLowerCase() + path.sep.toLowerCase());
    }
    return targetRealPath.startsWith(realRoot + path.sep);
  }

  ensureSafePath(relativePath: string): string {
    const normalized = normalizeRelativeInput(relativePath);
    const realRoot = this.getRealRoot();
    const resolvedTarget = path.resolve(realRoot, normalized);

    if (!this.isStrictlyInsideRoot(resolvedTarget, realRoot)) {
      throw new WorkspacePathError('Path escapes workspace root');
    }

    // Reject any symlink (including dangling symlinks) at every path segment via lstatSync.
    const segments = normalized.split('/');
    let walkPath = realRoot;
    for (const seg of segments) {
      walkPath = path.join(walkPath, seg);
      try {
        const lstat = fs.lstatSync(walkPath);
        if (lstat.isSymbolicLink()) {
          throw new WorkspacePathError('Symlinks are not allowed inside workspace');
        }
      } catch (err) {
        if (err instanceof WorkspacePathError) {
          throw err;
        }
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'ENOENT') {
          break;
        }
        throw new WorkspacePathError('Unable to validate workspace path safely');
      }
    }

    // Defense-in-depth: verify existing target or nearest existing ancestor via realpathSync.
    let probe = resolvedTarget;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }

    if (fs.existsSync(probe)) {
      const realProbe = fs.realpathSync(probe);
      if (!this.isInsideRoot(realProbe, realRoot)) {
        throw new WorkspacePathError('Symlink path escapes workspace root');
      }
      if (probe === resolvedTarget && !this.isStrictlyInsideRoot(realProbe, realRoot)) {
        throw new WorkspacePathError('Path cannot resolve to workspace root itself');
      }
    }

    return resolvedTarget;
  }

  private toRelativePosix(absPath: string, realRoot: string): string {
    return path.relative(realRoot, absPath).split(path.sep).join('/');
  }

  private buildWorkspaceFile(
    relPosixPath: string,
    content: string,
    mtimeMs: number
  ): WorkspaceFile {
    return {
      id: relPosixPath,
      name: path.posix.basename(relPosixPath),
      path: relPosixPath,
      content,
      language: inferLanguageFromPath(relPosixPath),
      isReadOnly: this.publicCloudMode,
      updatedAt: Math.round(mtimeMs),
    };
  }

  private static readonly MAX_LIST_FILE_BYTES = 1024 * 1024; // 1 MB per file in listFiles()
  private static readonly MAX_LIST_TOTAL_BYTES = 8 * 1024 * 1024; // 8 MB total across listFiles()
  private static readonly MAX_READ_FILE_BYTES = 2 * 1024 * 1024; // 2 MB max in readFile()
  private static readonly MAX_WALK_DEPTH = 32;
  private static readonly BINARY_SNIFF_BYTES = 8192;

  private async readUtf8IfSafe(
    filePath: string,
    maxBytes: number
  ): Promise<{ content: string; byteLength: number } | null> {
    const handle = await fsp.open(filePath, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes) {
        return null;
      }
      if (stat.size === 0) {
        return { content: '', byteLength: 0 };
      }
      const sniffLen = Math.min(stat.size, WorkspaceService.BINARY_SNIFF_BYTES);
      const sniffBuf = Buffer.allocUnsafe(sniffLen);
      const { bytesRead: sniffRead } = await handle.read(sniffBuf, 0, sniffLen, 0);
      const sniffSlice = sniffBuf.subarray(0, sniffRead);
      if (sniffSlice.includes(0)) {
        return null;
      }
      if (sniffRead === stat.size) {
        return { content: sniffSlice.toString('utf8'), byteLength: sniffRead };
      }
      const restBuf = Buffer.allocUnsafe(stat.size - sniffRead);
      const { bytesRead: restRead } = await handle.read(restBuf, 0, restBuf.length, sniffRead);
      const restSlice = restBuf.subarray(0, restRead);
      if (restSlice.includes(0)) {
        return null;
      }
      const full = Buffer.concat([sniffSlice, restSlice]);
      return { content: full.toString('utf8'), byteLength: full.length };
    } finally {
      await handle.close();
    }
  }

  async listFiles(): Promise<WorkspaceFile[]> {
    const realRoot = this.getRealRoot();
    const collected: WorkspaceFile[] = [];
    const visitedDirs = new Set<string>([realRoot]);
    let totalBytes = 0;

    const walk = async (dirPath: string, depth: number): Promise<void> => {
      if (depth > WorkspaceService.MAX_WALK_DEPTH) {
        return;
      }
      const entries = await fsp.readdir(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        // Exclude top-level native document vault directory (workspace/docs/)
        // so binary PDFs and manifest metadata never enter C++ builds or Firestore sync.
        if (depth === 0 && entry.name.toLowerCase() === 'docs') continue;
        if (entry.isSymbolicLink()) continue;
        const fullPath = path.join(dirPath, entry.name);
        let lstat: fs.Stats;
        try {
          lstat = await fsp.lstat(fullPath);
        } catch {
          continue;
        }
        if (lstat.isSymbolicLink()) continue;
        let realEntry: string;
        try {
          realEntry = fs.realpathSync(fullPath);
        } catch {
          continue;
        }
        if (!this.isStrictlyInsideRoot(realEntry, realRoot)) {
          continue;
        }
        const stat = await fsp.stat(realEntry);
        if (stat.isDirectory()) {
          if (visitedDirs.has(realEntry)) {
            continue;
          }
          visitedDirs.add(realEntry);
          await walk(realEntry, depth + 1);
        } else if (stat.isFile()) {
          if (stat.size > WorkspaceService.MAX_LIST_FILE_BYTES) {
            continue;
          }
          if (totalBytes + stat.size > WorkspaceService.MAX_LIST_TOTAL_BYTES) {
            continue;
          }
          const loaded = await this.readUtf8IfSafe(
            realEntry,
            Math.min(
              WorkspaceService.MAX_LIST_FILE_BYTES,
              WorkspaceService.MAX_LIST_TOTAL_BYTES - totalBytes
            )
          );
          if (!loaded) {
            continue;
          }
          totalBytes += loaded.byteLength;
          const relPosix = this.toRelativePosix(realEntry, realRoot);
          collected.push(this.buildWorkspaceFile(relPosix, loaded.content, stat.mtimeMs));
        }
      }
    };

    await walk(realRoot, 0);

    collected.sort((a, b) =>
      a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' })
    );
    return collected;
  }

  async readFile(relativePath: string): Promise<WorkspaceFile> {
    const absPath = this.ensureSafePath(relativePath);
    if (!fs.existsSync(absPath)) {
      throw new WorkspaceNotFoundError(`File not found: ${relativePath}`);
    }
    const lstat = await fsp.lstat(absPath);
    if (lstat.isSymbolicLink()) {
      throw new WorkspacePathError('Symlinks are not allowed inside workspace');
    }
    const stat = await fsp.stat(absPath);
    if (!stat.isFile()) {
      throw new WorkspacePathError(`Target is not a file: ${relativePath}`);
    }
    if (stat.size > WorkspaceService.MAX_READ_FILE_BYTES) {
      throw new WorkspaceError(
        'File exceeds maximum readable size of 2 MB',
        413,
        'WORKSPACE_FILE_TOO_LARGE'
      );
    }
    const realRoot = this.getRealRoot();
    const realFile = fs.realpathSync(absPath);
    if (!this.isStrictlyInsideRoot(realFile, realRoot)) {
      throw new WorkspacePathError('Symlink escapes workspace root');
    }
    const content = await fsp.readFile(realFile, 'utf8');
    return this.buildWorkspaceFile(
      this.toRelativePosix(realFile, realRoot),
      content,
      stat.mtimeMs
    );
  }

  async writeFile(relativePath: string, content: string): Promise<WorkspaceFile> {
    if (this.publicCloudMode) {
      throw new WorkspaceReadOnlyError();
    }
    if (typeof content !== 'string') {
      throw new WorkspaceError('File content must be a string', 400, 'INVALID_CONTENT');
    }
    const absPath = this.ensureSafePath(relativePath);
    await fsp.mkdir(path.dirname(absPath), { recursive: true });
    // Re-verify post-mkdir containment before writing
    const verifiedAbs = this.ensureSafePath(relativePath);
    await fsp.writeFile(verifiedAbs, content, 'utf8');
    const stat = await fsp.stat(verifiedAbs);
    const realRoot = this.getRealRoot();
    const realFile = fs.realpathSync(verifiedAbs);
    return this.buildWorkspaceFile(
      this.toRelativePosix(realFile, realRoot),
      content,
      stat.mtimeMs
    );
  }

  async renameFile(oldRelativePath: string, newRelativePath: string): Promise<WorkspaceFile> {
    if (this.publicCloudMode) {
      throw new WorkspaceReadOnlyError();
    }
    const oldAbs = this.ensureSafePath(oldRelativePath);
    const newAbs = this.ensureSafePath(newRelativePath);

    if (!fs.existsSync(oldAbs)) {
      throw new WorkspaceNotFoundError(`Source file not found: ${oldRelativePath}`);
    }
    const sameCaseInsensitiveTarget =
      process.platform === 'win32' && oldAbs.toLowerCase() === newAbs.toLowerCase();
    if (oldAbs !== newAbs && !sameCaseInsensitiveTarget && fs.existsSync(newAbs)) {
      throw new WorkspaceConflictError(`Target file already exists: ${newRelativePath}`);
    }

    await fsp.mkdir(path.dirname(newAbs), { recursive: true });
    const verifiedNew = this.ensureSafePath(newRelativePath);
    await fsp.rename(oldAbs, verifiedNew);
    return this.readFile(newRelativePath);
  }

  async deleteFile(relativePath: string): Promise<void> {
    if (this.publicCloudMode) {
      throw new WorkspaceReadOnlyError();
    }
    const absPath = this.ensureSafePath(relativePath);
    if (!fs.existsSync(absPath)) {
      throw new WorkspaceNotFoundError(`File not found: ${relativePath}`);
    }
    const stat = await fsp.stat(absPath);
    if (!stat.isFile()) {
      throw new WorkspacePathError(`Target is not a file: ${relativePath}`);
    }
    await fsp.unlink(absPath);
  }
}

export function createWorkspaceService(options: WorkspaceServiceOptions): WorkspaceService {
  return new WorkspaceService(options);
}
