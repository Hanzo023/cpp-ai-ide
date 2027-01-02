import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  DocumentVaultCapabilities,
  StorageMode,
  WorkspaceDocumentMeta,
} from '../../shared/types';

export const DOCUMENT_VAULT_DIRNAME = 'docs';
export const DOCUMENT_MANIFEST_FILENAME = 'manifest.json';
export const MAX_DOCUMENT_FILE_BYTES = 100 * 1024 * 1024; // 100 MB per file
export const MAX_DOCUMENT_VAULT_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB local disk cap
export const DOCUMENT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export const ALLOWED_DOCUMENT_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.docx',
  '.md',
  '.txt',
] as const;

const ALLOWED_EXTENSION_SET = new Set<string>(ALLOWED_DOCUMENT_EXTENSIONS);

const EXTENSION_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const MAX_NAME_LENGTH = 160;
const MAX_FOLDER_LENGTH = 120;

export class DocumentVaultError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string
  ) {
    super(message);
    this.name = 'DocumentVaultError';
  }
}

interface StoredDocumentRecord extends WorkspaceDocumentMeta {
  storedFileName: string;
}

interface DocumentVaultManifest {
  version: 1;
  documents: Record<string, StoredDocumentRecord>;
}

export interface DocumentVaultServiceOptions {
  workspaceRoot: string;
  readOnly?: boolean;
  publicCloudMode?: boolean;
  maxFileBytes?: number;
  maxVaultBytes?: number;
}

export interface DocumentListResult {
  documents: WorkspaceDocumentMeta[];
  totalBytes: number;
  maxBytes: number;
  mode: StorageMode;
}

export interface DocumentSaveOptions {
  folder?: string;
  pageCount?: number;
}

export interface DocumentUpdatePatch {
  name?: string;
  folder?: string | null;
  pageCount?: number;
}

export interface DocumentStreamResult {
  meta: WorkspaceDocumentMeta;
  stream: fs.ReadStream;
  contentType: string;
  contentLength: number;
  safeFileName: string;
}

export function isValidDocumentId(id: string): boolean {
  return typeof id === 'string' && DOCUMENT_ID_REGEX.test(id);
}

export function sanitizeDocumentName(rawName: string): string {
  if (typeof rawName !== 'string') {
    throw new DocumentVaultError('Document name is required.', 400, 'DOCUMENT_INVALID_NAME');
  }
  if (rawName.includes('\0')) {
    throw new DocumentVaultError('Invalid null byte in document name.', 400, 'DOCUMENT_INVALID_NAME');
  }

  // Extract basename so any directory components or traversal segments are stripped
  const normalizedSeparators = rawName.replace(/\\/g, '/').trim();
  const baseSegment = normalizedSeparators.split('/').filter(Boolean).pop() ?? '';

  // Strip ASCII control characters and Windows-forbidden filename characters
  const cleaned = baseSegment
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) {
    throw new DocumentVaultError('Invalid document filename.', 400, 'DOCUMENT_INVALID_NAME');
  }

  if (cleaned.length <= MAX_NAME_LENGTH) {
    return cleaned;
  }

  const ext = path.extname(cleaned);
  const stemMax = Math.max(1, MAX_NAME_LENGTH - ext.length);
  return `${cleaned.slice(0, stemMax).trim()}${ext}`;
}

export function sanitizeDocumentFolder(rawFolder: string | null | undefined): string | undefined {
  if (rawFolder === undefined || rawFolder === null) {
    return undefined;
  }
  if (typeof rawFolder !== 'string') {
    throw new DocumentVaultError('Folder must be a string.', 400, 'DOCUMENT_INVALID_FOLDER');
  }
  if (rawFolder.includes('\0')) {
    throw new DocumentVaultError('Invalid null byte in folder path.', 400, 'DOCUMENT_INVALID_FOLDER');
  }
  const trimmed = rawFolder.trim().replace(/\\/g, '/');
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) {
    throw new DocumentVaultError('Absolute folder paths are not allowed.', 400, 'DOCUMENT_INVALID_FOLDER');
  }
  const segments = trimmed.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..' || seg.startsWith('.')) {
      throw new DocumentVaultError('Invalid folder segment.', 400, 'DOCUMENT_INVALID_FOLDER');
    }
    if (/[\u0000-\u001f\u007f<>:"|?*]/.test(seg)) {
      throw new DocumentVaultError('Folder contains forbidden characters.', 400, 'DOCUMENT_INVALID_FOLDER');
    }
  }
  const normalized = segments.join('/');
  if (normalized.length > MAX_FOLDER_LENGTH) {
    throw new DocumentVaultError(
      `Folder path exceeds ${MAX_FOLDER_LENGTH} characters.`,
      400,
      'DOCUMENT_INVALID_FOLDER'
    );
  }
  return normalized;
}

export function resolveAllowedDocumentExtensionAndMime(fileName: string): {
  ext: string;
  mime: string;
} {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.html' || ext === '.htm' || ext === '.xhtml' || ext === '.svg') {
    throw new DocumentVaultError(
      `Executable or active document type "${ext}" is not allowed in the document vault.`,
      415,
      'DOCUMENT_UNSUPPORTED_TYPE'
    );
  }
  if (!ext || !ALLOWED_EXTENSION_SET.has(ext)) {
    throw new DocumentVaultError(
      `Unsupported document type "${ext || 'unknown'}". Allowed types: ${ALLOWED_DOCUMENT_EXTENSIONS.join(', ')}.`,
      415,
      'DOCUMENT_UNSUPPORTED_TYPE'
    );
  }
  return {
    ext,
    mime: EXTENSION_TO_MIME[ext] ?? 'application/octet-stream',
  };
}

/**
 * Defense-in-depth MIME sanitizer for raw file streaming: even if a manifest
 * entry was tampered with on disk, never serve HTML/XHTML/SVG as active types.
 */
export function getSafeServeContentType(mime: string | undefined, ext: string | undefined): string {
  const normalizedExt = (ext ?? '').toLowerCase();
  const normalizedMime = (mime ?? '').trim().toLowerCase();

  if (
    normalizedExt === '.html' ||
    normalizedExt === '.htm' ||
    normalizedExt === '.xhtml' ||
    normalizedExt === '.svg' ||
    normalizedMime.includes('html') ||
    normalizedMime.includes('svg') ||
    normalizedMime.includes('javascript')
  ) {
    return 'text/plain; charset=utf-8';
  }

  return EXTENSION_TO_MIME[normalizedExt] ?? 'application/octet-stream';
}

function stripInternalFields(record: StoredDocumentRecord): WorkspaceDocumentMeta {
  const meta: WorkspaceDocumentMeta = {
    id: record.id,
    name: record.name,
    mime: record.mime,
    ext: record.ext,
    size: record.size,
    sha256: record.sha256,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    storage: record.storage,
  };
  if (typeof record.pageCount === 'number' && Number.isInteger(record.pageCount) && record.pageCount > 0) {
    meta.pageCount = record.pageCount;
  }
  if (typeof record.folder === 'string' && record.folder.length > 0) {
    meta.folder = record.folder;
  }
  return meta;
}

export class DocumentVaultService {
  private readonly workspaceRoot: string;
  private readonly docsRoot: string;
  private readonly readOnly: boolean;
  private readonly publicCloudMode: boolean;
  private readonly maxFileBytes: number;
  private readonly maxVaultBytes: number;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: DocumentVaultServiceOptions) {
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.docsRoot = path.join(this.workspaceRoot, DOCUMENT_VAULT_DIRNAME);
    this.publicCloudMode = Boolean(options.publicCloudMode);
    this.readOnly = Boolean(options.readOnly || options.publicCloudMode);
    this.maxFileBytes = options.maxFileBytes ?? MAX_DOCUMENT_FILE_BYTES;
    this.maxVaultBytes = options.maxVaultBytes ?? MAX_DOCUMENT_VAULT_BYTES;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getCapabilities(): DocumentVaultCapabilities {
    return {
      available: !this.readOnly,
      mode: this.readOnly ? 'indexeddb' : 'disk',
      maxFileBytes: this.maxFileBytes,
      maxVaultBytes: this.maxVaultBytes,
      allowedExtensions: [...ALLOWED_DOCUMENT_EXTENSIONS],
    };
  }

  private assertWritable(): void {
    if (this.readOnly) {
      throw new DocumentVaultError(
        'Document vault is read-only in this environment. Use browser IndexedDB storage instead.',
        403,
        'DOCUMENT_VAULT_READ_ONLY'
      );
    }
  }

  private isStrictlyInside(targetRealPath: string, realBase: string): boolean {
    if (process.platform === 'win32') {
      return targetRealPath
        .toLowerCase()
        .startsWith(realBase.toLowerCase() + path.sep.toLowerCase());
    }
    return targetRealPath.startsWith(realBase + path.sep);
  }

  private getRealDocsRoot(createIfMissing: boolean): string | null {
    if (!fs.existsSync(this.docsRoot)) {
      if (!createIfMissing) {
        return null;
      }
      fs.mkdirSync(this.docsRoot, { recursive: true });
    }
    const lstat = fs.lstatSync(this.docsRoot);
    if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
      throw new DocumentVaultError(
        'Document vault directory is invalid or a symbolic link.',
        403,
        'DOCUMENT_PATH_FORBIDDEN'
      );
    }
    return fs.realpathSync(this.docsRoot);
  }

  /**
   * Resolves a single vault-local filename strictly inside `<workspaceRoot>/docs/`.
   * Rejects path traversal, separators, hidden dotfiles, and symbolic links.
   */
  ensureSafePath(relativeFileName: string, createDocsDir = true): string {
    if (!relativeFileName || typeof relativeFileName !== 'string') {
      throw new DocumentVaultError('Vault filename is required.', 403, 'DOCUMENT_PATH_FORBIDDEN');
    }
    if (
      relativeFileName.includes('\0') ||
      relativeFileName.includes('/') ||
      relativeFileName.includes('\\') ||
      relativeFileName === '.' ||
      relativeFileName === '..' ||
      relativeFileName.startsWith('.') ||
      /^[a-zA-Z]:/.test(relativeFileName) ||
      path.isAbsolute(relativeFileName)
    ) {
      throw new DocumentVaultError(
        'Path traversal or nested paths are not allowed in the document vault.',
        403,
        'DOCUMENT_PATH_FORBIDDEN'
      );
    }

    const realDocsRoot = this.getRealDocsRoot(createDocsDir);
    if (!realDocsRoot) {
      throw new DocumentVaultError('Document vault is not initialized.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const resolved = path.resolve(realDocsRoot, relativeFileName);
    if (!this.isStrictlyInside(resolved, realDocsRoot)) {
      throw new DocumentVaultError(
        'Target path escapes document vault directory.',
        403,
        'DOCUMENT_PATH_FORBIDDEN'
      );
    }

    try {
      const lstat = fs.lstatSync(resolved);
      if (lstat.isSymbolicLink()) {
        throw new DocumentVaultError(
          'Symbolic links are not allowed inside the document vault.',
          403,
          'DOCUMENT_PATH_FORBIDDEN'
        );
      }
      const realTarget = fs.realpathSync(resolved);
      if (!this.isStrictlyInside(realTarget, realDocsRoot)) {
        throw new DocumentVaultError(
          'Resolved path escapes document vault directory.',
          403,
          'DOCUMENT_PATH_FORBIDDEN'
        );
      }
    } catch (err) {
      if (err instanceof DocumentVaultError) {
        throw err;
      }
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== 'ENOENT') {
        throw new DocumentVaultError(
          'Unable to validate document vault path.',
          403,
          'DOCUMENT_PATH_FORBIDDEN'
        );
      }
    }

    return resolved;
  }

  private withWriteLock<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private readManifestSync(createDocsDir = false): DocumentVaultManifest {
    const realDocsRoot = this.getRealDocsRoot(createDocsDir);
    if (!realDocsRoot) {
      return { version: 1, documents: {} };
    }
    const manifestPath = this.ensureSafePath(DOCUMENT_MANIFEST_FILENAME, createDocsDir);
    if (!fs.existsSync(manifestPath)) {
      return { version: 1, documents: {} };
    }
    try {
      const raw = fs.readFileSync(manifestPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DocumentVaultManifest> | null;
      if (!parsed || typeof parsed !== 'object' || !parsed.documents || typeof parsed.documents !== 'object') {
        return { version: 1, documents: {} };
      }
      return {
        version: 1,
        documents: parsed.documents as Record<string, StoredDocumentRecord>,
      };
    } catch {
      return { version: 1, documents: {} };
    }
  }

  private writeManifestAtomicSync(manifest: DocumentVaultManifest): void {
    const manifestPath = this.ensureSafePath(DOCUMENT_MANIFEST_FILENAME, true);
    const tmpName = `${DOCUMENT_MANIFEST_FILENAME}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const tmpPath = this.ensureSafePath(tmpName, true);
    const payload = JSON.stringify(manifest, null, 2);

    try {
      fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, manifestPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore temp cleanup failure
      }
      throw err;
    }
  }

  private computeTotalBytes(manifest: DocumentVaultManifest): number {
    let total = 0;
    for (const record of Object.values(manifest.documents)) {
      if (typeof record.size === 'number' && Number.isFinite(record.size) && record.size > 0) {
        total += record.size;
      }
    }
    return total;
  }

  async listDocuments(): Promise<DocumentListResult> {
    if (this.publicCloudMode) {
      return {
        documents: [],
        totalBytes: 0,
        maxBytes: this.maxVaultBytes,
        mode: 'indexeddb',
      };
    }

    const manifest = this.readManifestSync(false);
    const docs = Object.values(manifest.documents)
      .map(stripInternalFields)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    return {
      documents: docs,
      totalBytes: this.computeTotalBytes(manifest),
      maxBytes: this.maxVaultBytes,
      mode: this.readOnly ? 'indexeddb' : 'disk',
    };
  }

  async saveDocument(
    buffer: Buffer,
    rawName: string,
    options?: DocumentSaveOptions
  ): Promise<WorkspaceDocumentMeta> {
    this.assertWritable();

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new DocumentVaultError('Document payload cannot be empty.', 400, 'DOCUMENT_EMPTY');
    }

    if (buffer.length > this.maxFileBytes) {
      throw new DocumentVaultError(
        `Document exceeds the maximum allowed file size of ${Math.round(this.maxFileBytes / (1024 * 1024))} MB.`,
        413,
        'DOCUMENT_TOO_LARGE'
      );
    }

    const sanitizedName = sanitizeDocumentName(rawName);
    const { ext, mime } = resolveAllowedDocumentExtensionAndMime(sanitizedName);
    const folder = sanitizeDocumentFolder(options?.folder);

    return this.withWriteLock(async () => {
      const manifest = this.readManifestSync(true);
      const currentTotal = this.computeTotalBytes(manifest);

      if (currentTotal + buffer.length > this.maxVaultBytes) {
        throw new DocumentVaultError(
          `Document vault capacity limit (${Math.round(this.maxVaultBytes / (1024 * 1024))} MB) exceeded. Delete unused documents to free space.`,
          413,
          'DOCUMENT_VAULT_QUOTA_EXCEEDED'
        );
      }

      const id = `doc_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
      const storedFileName = `${id}${ext}`;
      const targetPath = this.ensureSafePath(storedFileName, true);
      const tmpFileName = `${storedFileName}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      const tmpPath = this.ensureSafePath(tmpFileName, true);

      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const now = Date.now();

      try {
        await fsp.writeFile(tmpPath, buffer);
        await fsp.rename(tmpPath, targetPath);
      } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
      }

      const record: StoredDocumentRecord = {
        id,
        name: sanitizedName,
        mime,
        ext,
        size: buffer.length,
        ...(typeof options?.pageCount === 'number' &&
        Number.isInteger(options.pageCount) &&
        options.pageCount > 0
          ? { pageCount: options.pageCount }
          : {}),
        sha256,
        createdAt: now,
        updatedAt: now,
        storage: 'disk',
        ...(folder ? { folder } : {}),
        storedFileName,
      };

      manifest.documents[id] = record;
      try {
        this.writeManifestAtomicSync(manifest);
      } catch (err) {
        await fsp.unlink(targetPath).catch(() => {});
        throw err;
      }

      return stripInternalFields(record);
    });
  }

  async getDocumentStream(id: string): Promise<DocumentStreamResult> {
    if (this.publicCloudMode) {
      throw new DocumentVaultError(
        'Disk document vault is unavailable in public cloud mode.',
        404,
        'DOCUMENT_NOT_FOUND'
      );
    }
    if (!isValidDocumentId(id)) {
      throw new DocumentVaultError('Invalid document ID.', 400, 'DOCUMENT_INVALID_ID');
    }

    const manifest = this.readManifestSync(false);
    const record = manifest.documents[id];
    if (!record) {
      throw new DocumentVaultError(`Document not found: ${id}`, 404, 'DOCUMENT_NOT_FOUND');
    }

    const filePath = this.ensureSafePath(record.storedFileName, false);
    if (!fs.existsSync(filePath)) {
      throw new DocumentVaultError(`Document file missing on disk: ${id}`, 404, 'DOCUMENT_NOT_FOUND');
    }
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) {
      throw new DocumentVaultError('Document target is not a regular file.', 403, 'DOCUMENT_PATH_FORBIDDEN');
    }

    const contentType = getSafeServeContentType(record.mime, record.ext);
    const stream = fs.createReadStream(filePath);

    return {
      meta: stripInternalFields(record),
      stream,
      contentType,
      contentLength: stat.size,
      safeFileName: record.name,
    };
  }

  async updateDocumentMeta(id: string, patch: DocumentUpdatePatch): Promise<WorkspaceDocumentMeta> {
    this.assertWritable();
    if (!isValidDocumentId(id)) {
      throw new DocumentVaultError('Invalid document ID.', 400, 'DOCUMENT_INVALID_ID');
    }

    return this.withWriteLock(async () => {
      const manifest = this.readManifestSync(false);
      const record = manifest.documents[id];
      if (!record) {
        throw new DocumentVaultError(`Document not found: ${id}`, 404, 'DOCUMENT_NOT_FOUND');
      }

      if (patch.name !== undefined) {
        let nextName = sanitizeDocumentName(patch.name);
        const nextExt = path.extname(nextName).toLowerCase();
        if (!nextExt) {
          nextName = `${nextName}${record.ext}`;
        } else if (nextExt !== record.ext) {
          // Validate any requested extension change against the strict allowlist
          resolveAllowedDocumentExtensionAndMime(nextName);
        }
        record.name = nextName;
      }

      if (patch.folder !== undefined) {
        const sanitizedFolder = sanitizeDocumentFolder(patch.folder);
        if (sanitizedFolder) {
          record.folder = sanitizedFolder;
        } else {
          delete record.folder;
        }
      }

      if (patch.pageCount !== undefined) {
        if (
          typeof patch.pageCount !== 'number' ||
          !Number.isInteger(patch.pageCount) ||
          patch.pageCount < 1 ||
          patch.pageCount > 100_000
        ) {
          throw new DocumentVaultError('Invalid pageCount value.', 400, 'DOCUMENT_INVALID_META');
        }
        record.pageCount = patch.pageCount;
      }

      record.updatedAt = Date.now();
      manifest.documents[id] = record;
      this.writeManifestAtomicSync(manifest);

      return stripInternalFields(record);
    });
  }

  async deleteDocument(id: string): Promise<{ deleted: true; id: string }> {
    this.assertWritable();
    if (!isValidDocumentId(id)) {
      throw new DocumentVaultError('Invalid document ID.', 400, 'DOCUMENT_INVALID_ID');
    }

    return this.withWriteLock(async () => {
      const manifest = this.readManifestSync(false);
      const record = manifest.documents[id];
      if (!record) {
        throw new DocumentVaultError(`Document not found: ${id}`, 404, 'DOCUMENT_NOT_FOUND');
      }

      const storedFileName = record.storedFileName;
      delete manifest.documents[id];
      this.writeManifestAtomicSync(manifest);

      try {
        const filePath = this.ensureSafePath(storedFileName, false);
        await fsp.unlink(filePath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code !== 'ENOENT' && !(err instanceof DocumentVaultError && err.statusCode === 404)) {
          throw err;
        }
      }

      return { deleted: true, id };
    });
  }
}

export function createDocumentVaultService(
  options: DocumentVaultServiceOptions
): DocumentVaultService {
  return new DocumentVaultService(options);
}
