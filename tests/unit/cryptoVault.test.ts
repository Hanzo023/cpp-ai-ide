import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VAULT_KEY_ROTATION_INTERVAL_MS,
  decryptSecret,
  getActiveApiKey,
  getVaultMasterKeyInfo,
  listProviderKeys,
  rotateVaultMasterKey,
  saveProviderApiKey,
} from '../../src/storage/cryptoVault';
import {
  deleteVaultRecord,
  getAllVaultRecords,
  getVaultRecord,
  putVaultRecord,
  type VaultRecord,
} from '../../src/storage/idbStore';

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function clearVault(): Promise<void> {
  const all = await getAllVaultRecords();
  await Promise.all(all.map((record) => deleteVaultRecord(record.id)));
}

describe('cryptoVault master key rotation', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await clearVault();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await clearVault();
  });

  it('re-encrypts all stored provider keys with fresh IVs, preserves metadata, and invalidates old ciphertext', async () => {
    const emptyInfo = await getVaultMasterKeyInfo();
    expect(emptyInfo).toEqual({ createdAt: null, nextRotationAt: null, keyCount: 0 });

    const geminiEntry = await saveProviderApiKey('gemini', 'AIzaSyTestGeminiKeyValue12345', 'Main Gemini');
    const openaiEntry = await saveProviderApiKey('openai', 'sk-proj-TestOpenAiKeyValue67890', 'Work OpenAI');
    const geminiBackup = await saveProviderApiKey('gemini', 'AQ.TestGeminiBackupKeyValue9999', 'Backup Gemini');

    const beforeRecords = (await getAllVaultRecords()).filter(
      (r): r is Extract<VaultRecord, { kind: 'provider_key' }> => r.kind === 'provider_key'
    );
    const beforeById = new Map(beforeRecords.map((r) => [r.id, r]));

    const beforeMaster = await getVaultRecord('__master_aes_key__');
    expect(beforeMaster?.kind).toBe('master_key');
    if (!beforeMaster || beforeMaster.kind !== 'master_key') {
      throw new Error('Expected master key record');
    }
    expect(beforeMaster.key.extractable).toBe(false);

    const infoBefore = await getVaultMasterKeyInfo();
    expect(infoBefore.keyCount).toBe(3);
    expect(infoBefore.createdAt).toBe(Date.now());
    expect(infoBefore.nextRotationAt).toBe(Date.now() + VAULT_KEY_ROTATION_INTERVAL_MS);

    vi.advanceTimersByTime(60_000);
    const expectedRotatedAt = Date.now();
    const result = await rotateVaultMasterKey();
    expect(result).toEqual({ rotatedAt: expectedRotatedAt, reencryptedCount: 3 });

    const afterMaster = await getVaultRecord('__master_aes_key__');
    expect(afterMaster?.kind).toBe('master_key');
    if (!afterMaster || afterMaster.kind !== 'master_key') {
      throw new Error('Expected rotated master key record');
    }
    expect(afterMaster.key.extractable).toBe(false);
    expect(afterMaster.createdAt).toBe(expectedRotatedAt);

    const infoAfter = await getVaultMasterKeyInfo();
    expect(infoAfter).toEqual({
      createdAt: expectedRotatedAt,
      nextRotationAt: expectedRotatedAt + VAULT_KEY_ROTATION_INTERVAL_MS,
      keyCount: 3,
    });

    const afterRecords = (await getAllVaultRecords()).filter(
      (r): r is Extract<VaultRecord, { kind: 'provider_key' }> => r.kind === 'provider_key'
    );
    expect(afterRecords).toHaveLength(3);

    for (const updated of afterRecords) {
      const previous = beforeById.get(updated.id);
      expect(previous).toBeDefined();
      if (!previous) continue;

      // Fresh 12-byte IV on every re-encrypted record
      expect(updated.iv.byteLength).toBe(12);
      expect(bytesEqual(updated.iv, previous.iv)).toBe(false);

      // Metadata preserved
      expect(updated.provider).toBe(previous.provider);
      expect(updated.label).toBe(previous.label);
      expect(updated.maskedPreview).toBe(previous.maskedPreview);
      expect(updated.active).toBe(previous.active);

      // Old ciphertext cannot decrypt under the new master key
      await expect(
        decryptSecret(previous.iv, previous.ciphertext, afterMaster.key)
      ).rejects.toThrow();

      // New ciphertext decrypts cleanly under the new master key to the original secret
      const expectedPlaintext =
        updated.id === geminiEntry.id
          ? 'AIzaSyTestGeminiKeyValue12345'
          : updated.id === openaiEntry.id
            ? 'sk-proj-TestOpenAiKeyValue67890'
            : updated.id === geminiBackup.id
              ? 'AQ.TestGeminiBackupKeyValue9999'
              : '';
      expect(await decryptSecret(updated.iv, updated.ciphertext, afterMaster.key)).toBe(
        expectedPlaintext
      );
    }

    // Active keys and listing stay intact
    expect(await getActiveApiKey('gemini')).toBe('AQ.TestGeminiBackupKeyValue9999');
    expect(await getActiveApiKey('openai')).toBe('sk-proj-TestOpenAiKeyValue67890');
    const summaries = await listProviderKeys('gemini');
    expect(summaries.find((s) => s.id === geminiBackup.id)?.active).toBe(true);
    expect(summaries.find((s) => s.id === geminiEntry.id)?.active).toBe(false);
  });

  it('auto-rotates master key after 7 days inside getActiveApiKey and saveProviderApiKey', async () => {
    await saveProviderApiKey('gemini', 'AIzaSyInitialAutoRotateKey001', 'AutoRotate');
    const initialMaster = await getVaultRecord('__master_aes_key__');
    expect(initialMaster?.kind).toBe('master_key');
    if (!initialMaster || initialMaster.kind !== 'master_key') {
      throw new Error('Expected initial master key');
    }
    const t0 = initialMaster.createdAt;

    // Advance exactly to 7 days (not strictly > interval) -> no rotation yet
    vi.advanceTimersByTime(VAULT_KEY_ROTATION_INTERVAL_MS);
    expect(await getActiveApiKey('gemini')).toBe('AIzaSyInitialAutoRotateKey001');
    expect((await getVaultMasterKeyInfo()).createdAt).toBe(t0);

    // Advance 1ms past 7 days -> getActiveApiKey triggers rotation
    vi.advanceTimersByTime(1);
    const t1 = Date.now();
    expect(await getActiveApiKey('gemini')).toBe('AIzaSyInitialAutoRotateKey001');
    const rotatedAfterRead = await getVaultMasterKeyInfo();
    expect(rotatedAfterRead.createdAt).toBe(t1);
    expect(rotatedAfterRead.nextRotationAt).toBe(t1 + VAULT_KEY_ROTATION_INTERVAL_MS);

    // Backdate master key to simulate aging > 7 days, then saveProviderApiKey triggers rotation
    const currentMaster = await getVaultRecord('__master_aes_key__');
    if (!currentMaster || currentMaster.kind !== 'master_key') {
      throw new Error('Expected current master key');
    }
    const agedAt = t1 - VAULT_KEY_ROTATION_INTERVAL_MS - 5_000;
    await putVaultRecord({ ...currentMaster, createdAt: agedAt });

    await saveProviderApiKey('anthropic', 'sk-ant-AutoRotateSaveKey002', 'Anthropic');
    const rotatedAfterSave = await getVaultMasterKeyInfo();
    expect(rotatedAfterSave.createdAt).toBe(t1);
    expect(await getActiveApiKey('gemini')).toBe('AIzaSyInitialAutoRotateKey001');
    expect(await getActiveApiKey('anthropic')).toBe('sk-ant-AutoRotateSaveKey002');
  });
});
