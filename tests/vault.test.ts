import { describe, it, expect, beforeEach } from 'vitest';
import {
  encryptSecret,
  decryptSecret,
  saveVaultConfig,
  loadVaultConfig,
  getNextApiKey,
  markKeyRateLimited,
  maskApiKey,
  parseApiKeysInput,
  redactSecrets,
  resetKeyRotationState,
  VAULT_STORAGE_KEY,
  VaultConfig,
} from '../src/utils/cryptoVault';

describe('AES-256 Non-Extractable Hardware Crypto Vault & Key Manager', () => {
  beforeEach(() => {
    // Provide in-memory localStorage polyfill for Node test runner
    if (typeof globalThis.localStorage === 'undefined' || !globalThis.localStorage.getItem) {
      const store = new Map<string, string>();
      globalThis.localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        },
      } as Storage;
    } else {
      globalThis.localStorage.clear();
    }

    resetKeyRotationState();
  });

  it('encrypts and decrypts secrets with AES-GCM without plaintext leakage', async () => {
    const secret = 'AIzaSyDemoKeySecret1234567890abcdefg';
    const encrypted = await encryptSecret(secret);

    expect(encrypted).not.toBe(secret);
    expect(encrypted).not.toContain('AIzaSyDemo');

    const decrypted = await decryptSecret(encrypted);
    expect(decrypted).toBe(secret);
  });

  it('saves and loads encrypted vault configuration via localStorage without raw key leak', async () => {
    const config: VaultConfig = {
      apiKeys: ['AIzaSyKeyOne_11111111111111111111111', 'AIzaSyKeyTwo_22222222222222222222222'],
      customEndpoint: 'https://custom-proxy.internal/v1',
      selectedTier: 'ai-pro-trial',
      preferredModel: 'gemini-3.5-flash-lite',
      provider: 'gemini',
    };

    await saveVaultConfig(config);

    // Verify localStorage contains ONLY { iv, ciphertext } and zero plaintext keys
    const rawStored = localStorage.getItem(VAULT_STORAGE_KEY);
    expect(rawStored).toBeDefined();
    expect(rawStored).not.toContain('AIzaSyKeyOne');
    expect(rawStored).not.toContain('custom-proxy');

    const parsedStorage = JSON.parse(rawStored!);
    expect(parsedStorage).toHaveProperty('iv');
    expect(parsedStorage).toHaveProperty('ciphertext');

    // Decrypt and load
    const loaded = await loadVaultConfig();
    expect(loaded).toBeDefined();
    expect(loaded?.apiKeys).toEqual(config.apiKeys);
    expect(loaded?.customEndpoint).toBe('https://custom-proxy.internal/v1');
    expect(loaded?.selectedTier).toBe('ai-pro-trial');
    expect(loaded?.preferredModel).toBe('gemini-3.5-flash-lite');
  });

  it('rotates multiple API keys non-destructively without modifying or clearing original array', () => {
    const keys = [
      'key-alpha-123456789',
      'key-beta-987654321',
      'key-gamma-555555555',
    ];
    const originalLength = keys.length;

    const first = getNextApiKey(keys);
    const second = getNextApiKey(keys);
    const third = getNextApiKey(keys);
    const fourth = getNextApiKey(keys);

    // Round-robin cycling
    expect(first.key).toBe(keys[0]);
    expect(second.key).toBe(keys[1]);
    expect(third.key).toBe(keys[2]);
    expect(fourth.key).toBe(keys[0]); // Cycled back

    // Array is preserved non-destructively
    expect(keys.length).toBe(originalLength);
    expect(keys[0]).toBe('key-alpha-123456789');
    expect(keys[1]).toBe('key-beta-987654321');
  });

  it('bypasses rate-limited keys during 60-second cooldown without deleting them', () => {
    const keys = [
      'key-healthy-1',
      'key-rate-limited-2',
      'key-healthy-3',
    ];

    markKeyRateLimited('key-rate-limited-2', 60);

    const r1 = getNextApiKey(keys);
    expect(r1.key).toBe('key-healthy-1');

    // The rate-limited key should be bypassed
    const r2 = getNextApiKey(keys);
    expect(r2.key).toBe('key-healthy-3');

    // Array still intact
    expect(keys).toContain('key-rate-limited-2');
  });

  it('correctly masks API keys in UI to prevent optical shoulder-surfing', () => {
    const key = 'AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6';
    const masked = maskApiKey(key);
    expect(masked).toBe('AIzaSy•••••••O5P6');
    expect(masked).not.toContain('B2C3D4E5F6');
  });

  it('parses comma and newline-separated keys into trimmed clean arrays', () => {
    const input = `
      AIzaSyFirstKey_12345,
      AIzaSySecondKey_67890
      AIzaSyThirdKey_ABCDE
    `;
    const parsed = parseApiKeysInput(input);
    expect(parsed).toEqual([
      'AIzaSyFirstKey_12345',
      'AIzaSySecondKey_67890',
      'AIzaSyThirdKey_ABCDE',
    ]);
  });

  it('redacts sensitive API keys and Bearer tokens from logs and error messages', () => {
    const rawError = 'Error with key AIzaSyD9xK1234567890123456789012345: Bearer eyJhbGciOiJIUzI1NiJ9 and sk-ant-api03-abcdefghijklmnopqrstu';
    const redacted = redactSecrets(rawError);

    expect(redacted).not.toContain('AIzaSyD9xK');
    expect(redacted).not.toContain('eyJhbGci');
    expect(redacted).not.toContain('sk-ant-api03');
    expect(redacted).toContain('AIza[REDACTED]');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('sk-ant-[REDACTED]');
  });
});
