/**
 * Client-Side Encrypted AI Key & Endpoint Vault
 * Uses W3C Web Cryptography API (AES-GCM 256-bit with PBKDF2) to encrypt user API keys
 * and custom endpoints before storing them in browser localStorage.
 */

const VAULT_SALT = new Uint8Array([78, 66, 76, 77, 105, 109, 105, 99, 67, 112, 112, 73, 68, 69, 50, 48]);
const DEVICE_SEED = 'cpp-studio-vault-device-key-v1';

async function deriveKey(): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(DEVICE_SEED),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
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

export async function encryptSecret(rawSecret: string): Promise<string> {
  if (!rawSecret || !rawSecret.trim()) return '';
  try {
    const key = await deriveKey();
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const enc = new TextEncoder();
    const encodedData = enc.encode(rawSecret.trim());

    const ciphertext = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encodedData
    );

    const combined = new Uint8Array(iv.length + ciphertext.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(ciphertext), iv.length);

    // Convert to Base64
    let binary = '';
    for (let i = 0; i < combined.length; i++) {
      binary += String.fromCharCode(combined[i]);
    }
    return btoa(binary);
  } catch (err) {
    console.warn('[CryptoVault] Fallback encryption error:', err);
    return rawSecret;
  }
}

export async function decryptSecret(encryptedBase64: string): Promise<string> {
  if (!encryptedBase64 || !encryptedBase64.trim()) return '';
  try {
    const binary = atob(encryptedBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    if (bytes.length <= 12) return '';

    const iv = bytes.slice(0, 12);
    const ciphertext = bytes.slice(12);

    const key = await deriveKey();
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );

    const dec = new TextDecoder();
    return dec.decode(decrypted);
  } catch (err) {
    console.warn('[CryptoVault] Decryption failed, returning empty or raw:', err);
    return '';
  }
}

// Aliases for compatibility
export const encryptApiKey = encryptSecret;
export const decryptApiKey = decryptSecret;
export const encryptEndpoint = encryptSecret;
export const decryptEndpoint = decryptSecret;
