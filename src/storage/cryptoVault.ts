import type { LLMProvider } from '@shared/types';
import {
  deleteVaultRecord,
  getAllVaultRecords,
  getVaultRecord,
  putVaultRecord,
  type VaultRecord,
} from './idbStore';

const MASTER_KEY_ID = '__master_aes_key__' as const;
const AES_ALGO = 'AES-GCM';
const KEY_LENGTH_BITS = 256;

export interface StoredApiKeyEntry {
  id: string;
  provider: LLMProvider;
  label: string;
  maskedPreview: string;
  active: boolean;
  updatedAt: number;
}

type ProviderKeyRecord = Extract<VaultRecord, { kind: 'provider_key' }>;

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this environment.');
  }
  return subtle;
}

function createId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `key_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Retrieves or generates a non-extractable AES-GCM-256 CryptoKey stored directly
 * inside IndexedDB (`extractable: false`), preventing raw key export via JS.
 */
export async function getOrCreateVaultMasterKey(): Promise<CryptoKey> {
  const existing = await getVaultRecord(MASTER_KEY_ID);
  if (existing && existing.kind === 'master_key' && existing.key) {
    return existing.key;
  }

  const subtle = getSubtle();
  const masterKey = await subtle.generateKey(
    { name: AES_ALGO, length: KEY_LENGTH_BITS },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );

  await putVaultRecord({
    id: MASTER_KEY_ID,
    kind: 'master_key',
    key: masterKey,
    createdAt: Date.now(),
  });

  return masterKey;
}

export async function encryptSecret(
  plaintext: string,
  key?: CryptoKey
): Promise<{ iv: Uint8Array; ciphertext: ArrayBuffer }> {
  const subtle = getSubtle();
  const masterKey = key ?? (await getOrCreateVaultMasterKey());
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await subtle.encrypt({ name: AES_ALGO, iv }, masterKey, encoded);
  return { iv, ciphertext };
}

export async function decryptSecret(
  iv: Uint8Array,
  ciphertext: ArrayBuffer,
  key?: CryptoKey
): Promise<string> {
  const subtle = getSubtle();
  const masterKey = key ?? (await getOrCreateVaultMasterKey());
  const ivCopy = new Uint8Array(iv);
  const decrypted = await subtle.decrypt({ name: AES_ALGO, iv: ivCopy }, masterKey, ciphertext);
  return new TextDecoder().decode(decrypted);
}

function toEntrySummary(record: ProviderKeyRecord): StoredApiKeyEntry {
  return {
    id: record.id,
    provider: record.provider,
    label: record.label,
    maskedPreview: record.maskedPreview,
    active: record.active,
    updatedAt: record.updatedAt,
  };
}

async function getProviderRecords(provider?: LLMProvider): Promise<ProviderKeyRecord[]> {
  const all = await getAllVaultRecords();
  return all
    .filter((r): r is ProviderKeyRecord => r.kind === 'provider_key')
    .filter((r) => !provider || r.provider === provider)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Encrypts and stores an API key for a provider in IndexedDB.
 * Marks the newly saved key as active for that provider.
 */
export async function saveProviderApiKey(
  provider: LLMProvider,
  rawKey: string,
  label = 'Primary'
): Promise<StoredApiKeyEntry> {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new Error('API key cannot be empty.');
  }

  const existing = await getProviderRecords(provider);
  for (const prev of existing) {
    if (prev.active) {
      await putVaultRecord({ ...prev, active: false });
    }
  }

  const { iv, ciphertext } = await encryptSecret(trimmed);
  const record: ProviderKeyRecord = {
    id: createId(),
    kind: 'provider_key',
    provider,
    label: label.trim() || `Key ${existing.length + 1}`,
    iv,
    ciphertext,
    maskedPreview: maskApiKey(trimmed),
    active: true,
    updatedAt: Date.now(),
  };

  await putVaultRecord(record);
  return toEntrySummary(record);
}

export async function listProviderKeys(provider?: LLMProvider): Promise<StoredApiKeyEntry[]> {
  const records = await getProviderRecords(provider);
  return records.map(toEntrySummary);
}

export async function getActiveApiKey(provider: LLMProvider): Promise<string | null> {
  const records = await getProviderRecords(provider);
  if (records.length === 0) return null;
  const active = records.find((r) => r.active) ?? records[0];
  try {
    return await decryptSecret(active.iv, active.ciphertext);
  } catch {
    return null;
  }
}

export async function setActiveProviderKey(provider: LLMProvider, keyId: string): Promise<void> {
  const records = await getProviderRecords(provider);
  await Promise.all(
    records.map((rec) =>
      putVaultRecord({
        ...rec,
        active: rec.id === keyId,
      })
    )
  );
}

export async function rotateProviderKey(provider: LLMProvider): Promise<StoredApiKeyEntry | null> {
  const records = await getProviderRecords(provider);
  if (records.length <= 1) return records[0] ? toEntrySummary(records[0]) : null;
  const activeIdx = records.findIndex((r) => r.active);
  const nextIdx = activeIdx >= 0 ? (activeIdx + 1) % records.length : 0;
  const nextRecord = records[nextIdx];
  await setActiveProviderKey(provider, nextRecord.id);
  return { ...toEntrySummary(nextRecord), active: true };
}

export async function deleteProviderKey(keyId: string): Promise<void> {
  const target = await getVaultRecord(keyId);
  await deleteVaultRecord(keyId);
  if (target && target.kind === 'provider_key' && target.active) {
    const remaining = await getProviderRecords(target.provider);
    if (remaining.length > 0) {
      await putVaultRecord({ ...remaining[0], active: true });
    }
  }
}

export async function clearProviderKeys(provider: LLMProvider): Promise<void> {
  const records = await getProviderRecords(provider);
  await Promise.all(records.map((r) => deleteVaultRecord(r.id)));
}
