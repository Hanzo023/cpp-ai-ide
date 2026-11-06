/**
 * Persistent Non-Extractable Web Crypto Vault (v2)
 *
 * 1. Persistent Non-Extractable Web Crypto Vault:
 *    Stores an AES-GCM (256-bit) master CryptoKey with extractable: false inside
 *    IndexedDB ('cpp_ide_keystore' -> store 'master_key').
 *    Because the key is non-extractable, raw key bytes can never be exported
 *    via crypto.subtle.exportKey, preventing key leakage while surviving refreshes.
 *
 * 2. Encrypted Vault Storage:
 *    Stores only { iv, ciphertext } in localStorage under 'cpp_studio_vault_v2'.
 *
 * 3. Rotating Key Manager & Rate Limiting:
 *    Non-destructive round-robin key rotation across requests, 60s cooldown on HTTP 429,
 *    and exponential backoff for single-key setups.
 */

import { UserAITier } from '../types';

export interface VaultConfig {
  apiKeys: string[];
  customEndpoint: string;
  selectedTier: UserAITier;
  preferredModel: string;
  provider?: string;
  activeKeyIndex?: number;
}

const DB_NAME = 'cpp_ide_keystore';
const STORE_NAME = 'master_key';
const KEY_RECORD_ID = 'master_key';
export const VAULT_STORAGE_KEY = 'cpp_studio_vault_v2';

// In-memory fallback for environments without IndexedDB (e.g. SSR or unit tests)
let memoryMasterKey: CryptoKey | null = null;

// Round-robin rotation pointer and cooldown tracking
let currentRotatedIndex = 0;
const keyCooldowns = new Map<string, number>();

export function resetKeyRotationState(): void {
  currentRotatedIndex = 0;
  keyCooldowns.clear();
}

/**
 * Returns the Web Crypto Subtle API interface
 */
function getCryptoSubtle(): SubtleCrypto {
  if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
    return window.crypto.subtle;
  }
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  throw new Error('Web Cryptography API (crypto.subtle) is unavailable in this environment.');
}

/**
 * Opens or initializes the IndexedDB keystore for the master CryptoKey
 */
function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is not supported in this environment.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Retrieves the persistent AES-GCM 256-bit CryptoKey with extractable: false.
 * Only generates a new key if none exists in IndexedDB.
 */
export async function getMasterKey(): Promise<CryptoKey> {
  const subtle = getCryptoSubtle();

  try {
    const db = await openKeyDatabase();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    const existingKey: CryptoKey | undefined = await new Promise((resolve, reject) => {
      const req = store.get(KEY_RECORD_ID);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    if (existingKey) {
      db.close();
      return existingKey;
    }

    // Generate new non-extractable 256-bit AES-GCM key
    const newKey = await subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable
      ['encrypt', 'decrypt']
    );

    await new Promise<void>((resolve, reject) => {
      const putReq = store.put(newKey, KEY_RECORD_ID);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });

    db.close();
    return newKey;
  } catch (err) {
    // Graceful fallback for non-IndexedDB test runners
    if (!memoryMasterKey) {
      memoryMasterKey = await subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    }
    return memoryMasterKey;
  }
}

/**
 * Encrypts arbitrary text using AES-GCM and the non-extractable master key.
 * Returns base64 encoded IV (12 bytes) + ciphertext.
 */
export async function encryptSecret(rawSecret: string): Promise<string> {
  if (!rawSecret || !rawSecret.trim()) return '';

  const subtle = getCryptoSubtle();
  const key = await getMasterKey();
  const iv = (typeof window !== 'undefined' ? window.crypto : globalThis.crypto).getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(rawSecret.trim());

  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.length);

  return uint8ArrayToBase64(combined);
}

/**
 * Decrypts base64 encoded IV + ciphertext using the non-extractable master key.
 */
export async function decryptSecret(encryptedBase64: string): Promise<string> {
  if (!encryptedBase64 || !encryptedBase64.trim()) return '';

  try {
    const bytes = base64ToUint8Array(encryptedBase64.trim());
    if (bytes.length <= 12) return '';

    const iv = bytes.slice(0, 12);
    const ciphertext = bytes.slice(12);

    const subtle = getCryptoSubtle();
    const key = await getMasterKey();

    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );

    return new TextDecoder().decode(decrypted);
  } catch {
    // If decryption fails, attempt legacy PBKDF2 decryption for backwards compatibility
    try {
      return await decryptLegacySecret(encryptedBase64);
    } catch {
      return '';
    }
  }
}

/**
 * Saves user configuration into localStorage under 'cpp_studio_vault_v2'.
 * Stores ONLY { iv, ciphertext } in JSON format.
 */
export async function saveVaultConfig(config: VaultConfig): Promise<void> {
  const subtle = getCryptoSubtle();
  const key = await getMasterKey();
  const iv = (typeof window !== 'undefined' ? window.crypto : globalThis.crypto).getRandomValues(new Uint8Array(12));

  const jsonString = JSON.stringify({
    apiKeys: config.apiKeys || [],
    customEndpoint: config.customEndpoint || '',
    selectedTier: config.selectedTier || 'auto',
    preferredModel: config.preferredModel || 'gemini-3.5-flash-lite',
    provider: config.provider || 'gemini',
    activeKeyIndex: config.activeKeyIndex ?? 0,
  });

  const encoded = new TextEncoder().encode(jsonString);
  const ciphertextBuffer = await subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  const payload = {
    iv: uint8ArrayToBase64(iv),
    ciphertext: uint8ArrayToBase64(new Uint8Array(ciphertextBuffer)),
  };

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(payload));
  }
}

/**
 * Loads and decrypts user configuration from 'cpp_studio_vault_v2'.
 */
export async function loadVaultConfig(): Promise<VaultConfig | null> {
  if (typeof localStorage === 'undefined') return null;

  const rawPayload = localStorage.getItem(VAULT_STORAGE_KEY);
  if (!rawPayload) {
    // Attempt migration from legacy single-key local storage
    return migrateLegacyStorage();
  }

  try {
    const { iv: ivB64, ciphertext: cipherB64 } = JSON.parse(rawPayload);
    if (!ivB64 || !cipherB64) return null;

    const iv = base64ToUint8Array(ivB64);
    const ciphertext = base64ToUint8Array(cipherB64);

    const subtle = getCryptoSubtle();
    const key = await getMasterKey();

    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );

    const text = new TextDecoder().decode(decrypted);
    const parsed = JSON.parse(text);

    return {
      apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
      customEndpoint: parsed.customEndpoint || '',
      selectedTier: parsed.selectedTier || 'auto',
      preferredModel: parsed.preferredModel || 'gemini-3.5-flash-lite',
      provider: parsed.provider || 'gemini',
      activeKeyIndex: parsed.activeKeyIndex ?? 0,
    };
  } catch (err) {
    console.warn('[CryptoVault] Failed to load v2 vault config:', err);
    return null;
  }
}

/**
 * Migrates legacy local storage keys to v2 vault
 */
async function migrateLegacyStorage(): Promise<VaultConfig | null> {
  if (typeof localStorage === 'undefined') return null;

  try {
    const legacyKeyEnc = localStorage.getItem('cpp_studio_key_gemini');
    const legacyEndpointEnc = localStorage.getItem('cpp_studio_endpoint_gemini');

    let apiKey = '';
    let customEndpoint = '';

    if (legacyKeyEnc) {
      apiKey = await decryptSecret(legacyKeyEnc);
    }
    if (legacyEndpointEnc) {
      customEndpoint = await decryptSecret(legacyEndpointEnc);
    }

    if (apiKey || customEndpoint) {
      const config: VaultConfig = {
        apiKeys: apiKey ? [apiKey] : [],
        customEndpoint: customEndpoint || '',
        selectedTier: 'auto',
        preferredModel: 'gemini-3.5-flash-lite',
        provider: 'gemini',
      };
      await saveVaultConfig(config);
      return config;
    }
  } catch {
    // ignore migration error
  }
  return null;
}

// -------------------------------------------------------------
// Non-Destructive Key Rotation & Rate Limiting Manager
// -------------------------------------------------------------

/**
 * Marks a specific key on a cooldown (default 60s) after receiving HTTP 429
 */
export function markKeyRateLimited(key: string, cooldownMs: number = 60000): void {
  if (!key) return;
  const trimmed = key.trim();
  keyCooldowns.set(trimmed, Date.now() + cooldownMs);
}

/**
 * Checks if a specific key is currently on cooldown
 */
export function isKeyCoolingDown(key: string): boolean {
  if (!key) return false;
  const expiry = keyCooldowns.get(key.trim());
  if (!expiry) return false;
  if (Date.now() >= expiry) {
    keyCooldowns.delete(key.trim());
    return false;
  }
  return true;
}

/**
 * Retrieves the next non-cooling key in a non-destructive round-robin cycle.
 * Does not remove, shift, or clear keys.
 */
export function getNextApiKey(apiKeys: string[]): {
  key: string;
  index: number;
  totalKeys: number;
  isCooldown: boolean;
} {
  const cleanKeys = (apiKeys || []).map((k) => k.trim()).filter(Boolean);
  if (cleanKeys.length === 0) {
    return { key: '', index: 0, totalKeys: 0, isCooldown: false };
  }

  const now = Date.now();

  // Try finding an active non-cooling key
  for (let i = 0; i < cleanKeys.length; i++) {
    const idx = (currentRotatedIndex + i) % cleanKeys.length;
    const candidate = cleanKeys[idx];
    const expiry = keyCooldowns.get(candidate);

    if (!expiry || now >= expiry) {
      if (expiry) keyCooldowns.delete(candidate);
      currentRotatedIndex = (idx + 1) % cleanKeys.length;
      return { key: candidate, index: idx, totalKeys: cleanKeys.length, isCooldown: false };
    }
  }

  // All keys are currently cooling down: choose the one that expires soonest
  let bestIdx = currentRotatedIndex % cleanKeys.length;
  let minExpiry = Infinity;

  for (let i = 0; i < cleanKeys.length; i++) {
    const candidate = cleanKeys[i];
    const exp = keyCooldowns.get(candidate) || 0;
    if (exp < minExpiry) {
      minExpiry = exp;
      bestIdx = i;
    }
  }

  currentRotatedIndex = (bestIdx + 1) % cleanKeys.length;
  return { key: cleanKeys[bestIdx], index: bestIdx, totalKeys: cleanKeys.length, isCooldown: true };
}

/**
 * Masks raw key string for zero-leak DOM rendering (e.g. AIzaSy•••••••9x2A)
 */
export function maskApiKey(key: string): string {
  if (!key || key.length < 8) return '••••••••';
  const prefix = key.slice(0, 6);
  const suffix = key.slice(-4);
  return `${prefix}•••••••${suffix}`;
}

/**
 * Parses user input containing single key or multiple newline/comma-separated keys
 */
export function parseApiKeysInput(input: string): string[] {
  if (!input) return [];
  return input
    .split(/[\n,]+/)
    .map((k) => k.trim())
    .filter(Boolean);
}

/**
 * Redacts API keys and bearer tokens from logs and error messages
 */
export function redactSecrets(text: string): string {
  if (!text || typeof text !== 'string') return text;
  return text
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, 'AIza[REDACTED]')
    .replace(/sk-ant-[0-9a-zA-Z_-]{20,}/g, 'sk-ant-[REDACTED]')
    .replace(/sk-[0-9a-zA-Z_-]{20,}/g, 'sk-[REDACTED]')
    .replace(/Bearer\s+[0-9a-zA-Z._-]+/gi, 'Bearer [REDACTED]');
}

// -------------------------------------------------------------
// Legacy PBKDF2 Fallback Helpers
// -------------------------------------------------------------

const VAULT_SALT = new Uint8Array([78, 66, 76, 77, 105, 109, 105, 99, 67, 112, 112, 73, 68, 69, 50, 48]);
const DEVICE_SEED = 'cpp-studio-vault-device-key-v1';

async function deriveLegacyKey(): Promise<CryptoKey> {
  const subtle = getCryptoSubtle();
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    enc.encode(DEVICE_SEED),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: VAULT_SALT,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function decryptLegacySecret(encryptedBase64: string): Promise<string> {
  const bytes = base64ToUint8Array(encryptedBase64);
  if (bytes.length <= 12) return '';

  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);

  const subtle = getCryptoSubtle();
  const key = await deriveLegacyKey();
  const decrypted = await subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );

  return new TextDecoder().decode(decrypted);
}

// -------------------------------------------------------------
// Utilities: Base64 <-> Uint8Array
// -------------------------------------------------------------

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    const ab = new ArrayBuffer(buf.byteLength);
    const view = new Uint8Array(ab);
    for (let i = 0; i < buf.byteLength; i++) {
      view[i] = buf[i];
    }
    return view;
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Aliases for compatibility
export const encryptApiKey = encryptSecret;
export const decryptApiKey = decryptSecret;
export const encryptEndpoint = encryptSecret;
export const decryptEndpoint = decryptSecret;
