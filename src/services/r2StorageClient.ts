import type { SupportedLanguageId, WorkspaceFile } from '@shared/types';
import { resolveTrustedAppApiUrl } from './apiClient';
import { getFirebaseIdToken } from './authService';

// =============================================================================
// Cloud Backup Storage Client Helper (Backblaze B2 / S3-Compatible Free Tier)
// =============================================================================
// Always targets the trusted app origin (`resolveTrustedAppApiUrl`) and sends
// the verified user's Firebase Bearer token. Never touches storage credentials or
// CryptoVault API keys.

export interface R2StorageStatusDto {
  configured: boolean;
  provider: 'backblaze-b2' | 'cloudflare-r2';
  freeTierProtected: boolean;
  totalCapacityBytes: number;
  freeTierSafeCapBytes: number;
  userQuotaBytes: number;
  usedBytes: number;
  remainingBytes: number;
  backupCount: number;
  maxBackupsPerUser: number;
  maxBackupCompressedBytes: number;
}

export interface R2BackupSummaryDto {
  id: string;
  label: string;
  createdAt: number;
  fileCount: number;
  rawBytes: number;
  compressedBytes: number;
}

export interface R2BackupFileDto {
  id: string;
  name: string;
  path: string;
  content: string;
  language: SupportedLanguageId;
  updatedAt?: number;
}

export interface R2BackupPayloadDto extends R2BackupSummaryDto {
  version: 1;
  files: R2BackupFileDto[];
}

async function getAuthHeaders(includeJson = false): Promise<Record<string, string>> {
  const token = await getFirebaseIdToken();
  if (!token) {
    throw new Error('Sign in with a verified email to access cloud workspace backups.');
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function parseError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // ignore parse failure
  }
  return `Cloud backup request failed (HTTP ${res.status}).`;
}

export function formatStorageBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function fetchR2Backups(
  signal?: AbortSignal
): Promise<{ status: R2StorageStatusDto; backups: R2BackupSummaryDto[] }> {
  const headers = await getAuthHeaders(false);
  const res = await fetch(resolveTrustedAppApiUrl('/api/storage/r2/backups'), {
    method: 'GET',
    headers,
    cache: 'no-store',
    signal,
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as { status: R2StorageStatusDto; backups: R2BackupSummaryDto[] };
}

export async function createR2WorkspaceBackup(
  files: WorkspaceFile[],
  label?: string
): Promise<{
  backup: R2BackupSummaryDto;
  status: R2StorageStatusDto;
  skippedSensitiveCount: number;
}> {
  const headers = await getAuthHeaders(true);
  const payload = {
    label: label?.trim() || undefined,
    files: files.map((file) => ({
      id: file.id,
      name: file.name,
      path: file.path,
      content: file.content,
      language: file.language,
      updatedAt: file.updatedAt,
    })),
  };
  const res = await fetch(resolveTrustedAppApiUrl('/api/storage/r2/backups'), {
    method: 'POST',
    headers,
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as {
    backup: R2BackupSummaryDto;
    status: R2StorageStatusDto;
    skippedSensitiveCount: number;
  };
}

export async function fetchR2BackupPayload(backupId: string): Promise<R2BackupPayloadDto> {
  const headers = await getAuthHeaders(false);
  const res = await fetch(
    resolveTrustedAppApiUrl(`/api/storage/r2/backups/${encodeURIComponent(backupId)}`),
    {
      method: 'GET',
      headers,
      cache: 'no-store',
    }
  );
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  const data = (await res.json()) as { backup: R2BackupPayloadDto };
  return data.backup;
}

export async function deleteR2Backup(
  backupId: string
): Promise<{ deleted: boolean; status: R2StorageStatusDto }> {
  const headers = await getAuthHeaders(false);
  const res = await fetch(
    resolveTrustedAppApiUrl(`/api/storage/r2/backups/${encodeURIComponent(backupId)}`),
    {
      method: 'DELETE',
      headers,
      cache: 'no-store',
    }
  );
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as { deleted: boolean; status: R2StorageStatusDto };
}
