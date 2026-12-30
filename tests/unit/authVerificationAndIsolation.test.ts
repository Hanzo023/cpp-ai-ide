import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatThread, WorkspaceFile } from '@shared/types';
import {
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
  isVerifiedAuthSession,
  mapAuthError,
  shouldGateUnverifiedSession,
  validateAccountPassword,
  validateLoginEmail,
  type AuthUser,
} from '@/services/authService';
import {
  getOrCreateLocalDeviceId,
  isSensitiveSecretFilePath,
  toFirestoreDocId,
  type SyncFileRecord,
} from '@/services/syncService';
import { mergeIncomingRemoteFiles } from '@/hooks/useCloudSync';
import {
  clearProviderKeys,
  getActiveApiKey,
  listProviderKeys,
  rotateVaultMasterKey,
  saveProviderApiKey,
} from '@/storage/cryptoVault';
import * as idbStore from '@/storage/idbStore';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeWorkspaceFile(overrides: Partial<WorkspaceFile> = {}): WorkspaceFile {
  return {
    id: 'sandbox:main.cpp',
    name: 'main.cpp',
    path: 'main.cpp',
    content: 'int main() { return 0; }',
    language: 'cpp',
    updatedAt: 1000,
    isDirty: false,
    ...overrides,
  };
}

function makeThread(id: string, title: string): ChatThread {
  return {
    id,
    title,
    messages: [],
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('auth verification, disposable email rejection, and error hygiene', () => {
  it('accepts valid real email addresses and rejects malformed or disposable domains', () => {
    expect(validateLoginEmail('developer@example.com')).toEqual({ valid: true });
    expect(validateLoginEmail('student.name+cpp@university.edu')).toEqual({ valid: true });
    expect(validateLoginEmail('  alice@company.co.uk  ')).toEqual({ valid: true });

    // Syntax failures
    expect(validateLoginEmail('').valid).toBe(false);
    expect(validateLoginEmail('not-an-email').valid).toBe(false);
    expect(validateLoginEmail('a..b@example.com').valid).toBe(false);
    expect(validateLoginEmail('.leading@example.com').valid).toBe(false);
    expect(validateLoginEmail('trailing.@example.com').valid).toBe(false);
    expect(validateLoginEmail('user@localhost').valid).toBe(false);
    expect(validateLoginEmail('user@host.local').valid).toBe(false);
    expect(validateLoginEmail('user@bad..domain.com').valid).toBe(false);

    // Disposable / throwaway domains (direct & subdomain)
    const disposableSamples = [
      'temp@mailinator.com',
      'foo@sub.mailinator.com',
      'anon@guerrillamail.com',
      'test@tempmail.com',
      'user@10minutemail.com',
      'check@yopmail.com',
      'burn@trashmail.com',
      'bot@sharklasers.com',
      'x@throwaway.email',
      'y@temp-mail.org',
      'z@getnada.com',
      'a@dispostable.com',
      'b@fakeinbox.com',
      'c@mintemail.com',
      'd@maildrop.cc',
      'e@mohmal.com',
    ];
    for (const addr of disposableSamples) {
      const res = validateLoginEmail(addr);
      expect(res.valid, `Expected ${addr} to be blocked`).toBe(false);
      expect(res.reason).toMatch(/disposable/i);
    }
  });

  it('enforces password length 8..128 and rejects password equal to email', () => {
    expect(validateAccountPassword('dev@example.com', 'short7').valid).toBe(false);
    expect(
      validateAccountPassword('dev@example.com', 'a'.repeat(AUTH_PASSWORD_MIN_LENGTH - 1)).valid
    ).toBe(false);
    expect(
      validateAccountPassword('dev@example.com', 'a'.repeat(AUTH_PASSWORD_MAX_LENGTH + 1)).valid
    ).toBe(false);
    expect(validateAccountPassword('dev@example.com', 'DEV@example.com').valid).toBe(false);
    expect(validateAccountPassword('dev@example.com', 'UniqueStudioPass!42')).toEqual({
      valid: true,
    });
  });

  it('gates access on verified email when Firebase Auth is configured', () => {
    const unverifiedUser: AuthUser = {
      uid: 'u-unverified',
      email: 'alice@example.com',
      displayName: 'Alice',
      photoURL: null,
      emailVerified: false,
      providerIds: ['password'],
    };
    const verifiedUser: AuthUser = {
      ...unverifiedUser,
      uid: 'u-verified',
      emailVerified: true,
    };

    // Auth not configured -> local mode allowed
    expect(isVerifiedAuthSession(false, null)).toBe(true);
    expect(shouldGateUnverifiedSession(false, null)).toBe(false);

    // Auth configured -> signed-out or unverified user MUST be gated
    expect(isVerifiedAuthSession(true, null)).toBe(false);
    expect(shouldGateUnverifiedSession(true, null)).toBe(true);

    expect(isVerifiedAuthSession(true, unverifiedUser)).toBe(false);
    expect(shouldGateUnverifiedSession(true, unverifiedUser)).toBe(true);

    // Verified user passes gate
    expect(isVerifiedAuthSession(true, verifiedUser)).toBe(true);
    expect(shouldGateUnverifiedSession(true, verifiedUser)).toBe(false);
  });

  it('never echoes raw internal error messages in mapAuthError default fallback', () => {
    const leaked = mapAuthError(
      new Error('Firebase: INTERNAL_SECRET_TOKEN_XYZ stack trace from backend')
    );
    expect(leaked).toBe('Authentication failed. Please try again.');
    expect(leaked).not.toContain('INTERNAL_SECRET_TOKEN_XYZ');

    expect(mapAuthError({ code: 'auth/disposable-email' })).toMatch(/disposable/i);
    expect(mapAuthError({ code: 'auth/requires-recent-login' })).toMatch(/re-authenticate/i);
  });
});

describe('per-UID IndexedDB isolation, device ID partitioning, and atomic vault rotation', () => {
  const originalLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  beforeEach(() => {
    idbStore.setStorageScopeUid(null);
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(async () => {
    idbStore.setStorageScopeUid('uid-alice');
    await idbStore.clearSandboxFiles();
    await clearProviderKeys();
    idbStore.setStorageScopeUid('uid-bob');
    await idbStore.clearSandboxFiles();
    await clearProviderKeys();
    idbStore.setStorageScopeUid(null);

    if (originalLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLocalStorage,
        configurable: true,
        writable: true,
      });
    }
  });

  it('isolates IndexedDB database name, sandbox files, threads, and vault keys per UID', async () => {
    idbStore.setStorageScopeUid('uid-alice');
    expect(idbStore.getActiveIdbName()).toBe(`${idbStore.IDB_NAME}:uid-alice`);

    await idbStore.saveSandboxFile(
      makeWorkspaceFile({ id: 'sandbox:alice.cpp', name: 'alice.cpp', path: 'alice.cpp', content: '// alice' })
    );
    await idbStore.saveThread(makeThread('t-alice', 'Alice Thread'));
    await saveProviderApiKey('gemini', 'AIzaSyAliceSecretKey123456', 'Alice Key');

    // Switch to Bob -> must NOT see any of Alice's files, threads, or API keys
    idbStore.setStorageScopeUid('uid-bob');
    expect(idbStore.getActiveIdbName()).toBe(`${idbStore.IDB_NAME}:uid-bob`);
    expect(await idbStore.getAllSandboxFiles()).toEqual([]);
    expect(await idbStore.getAllThreads()).toEqual([]);
    expect(await listProviderKeys()).toEqual([]);
    expect(await getActiveApiKey('gemini')).toBeNull();

    // Save Bob's own isolated data
    await idbStore.saveSandboxFile(
      makeWorkspaceFile({ id: 'sandbox:bob.cpp', name: 'bob.cpp', path: 'bob.cpp', content: '// bob' })
    );
    await saveProviderApiKey('openai', 'sk-proj-BobSecretKey987654', 'Bob Key');

    // Switch back to Alice -> Alice's data is still intact and Bob's is invisible
    idbStore.setStorageScopeUid('uid-alice');
    const aliceFiles = await idbStore.getAllSandboxFiles();
    expect(aliceFiles.map((f) => f.name)).toEqual(['alice.cpp']);
    expect((await idbStore.getAllThreads()).map((t) => t.id)).toEqual(['t-alice']);
    expect(await getActiveApiKey('gemini')).toBe('AIzaSyAliceSecretKey123456');
    expect(await getActiveApiKey('openai')).toBeNull();
  });

  it('partitions localDeviceId per UID so two users on one browser never collide', () => {
    const devAlice = getOrCreateLocalDeviceId('uid-alice');
    const devBob = getOrCreateLocalDeviceId('uid-bob');
    expect(devAlice).not.toBe(devBob);
    expect(getOrCreateLocalDeviceId('uid-alice')).toBe(devAlice);
    expect(getOrCreateLocalDeviceId('uid-bob')).toBe(devBob);
  });

  it('rotates vault master key atomically via putVaultRecordsAtomic and wipes all keys on clearProviderKeys()', async () => {
    idbStore.setStorageScopeUid('uid-alice');
    await saveProviderApiKey('gemini', 'AIzaSyAtomicGeminiKey11111', 'G1');
    await saveProviderApiKey('openai', 'sk-proj-AtomicOpenAiKey22222', 'O1');

    const atomicSpy = vi.spyOn(idbStore, 'putVaultRecordsAtomic');
    const putSingleSpy = vi.spyOn(idbStore, 'putVaultRecord');
    putSingleSpy.mockClear();

    const rotation = await rotateVaultMasterKey();
    expect(rotation.reencryptedCount).toBe(2);
    expect(atomicSpy).toHaveBeenCalledTimes(1);
    // 2 re-encrypted provider records + 1 new master key record committed in one atomic batch
    expect(atomicSpy.mock.calls[0]?.[0]).toHaveLength(3);
    expect(putSingleSpy).not.toHaveBeenCalled();

    expect(await getActiveApiKey('gemini')).toBe('AIzaSyAtomicGeminiKey11111');
    expect(await getActiveApiKey('openai')).toBe('sk-proj-AtomicOpenAiKey22222');

    // Forced remote revocation wipes ALL provider keys when called with no argument
    await clearProviderKeys();
    expect(await listProviderKeys()).toEqual([]);
    expect(await getActiveApiKey('gemini')).toBeNull();
    expect(await getActiveApiKey('openai')).toBeNull();

    atomicSpy.mockRestore();
    putSingleSpy.mockRestore();
  });
});

describe('cloud sync integrity: collision-free doc IDs, secret-file exclusion, and dirty-file protection', () => {
  it('generates collision-free deterministic Firestore doc IDs <= 512 chars', () => {
    // Clean IDs stay readable
    expect(toFirestoreDocId('a_b.cpp')).toBe('a_b.cpp');

    // Sanitized IDs get deterministic hash suffix -> never collide with underscore equivalents
    const slashId = toFirestoreDocId('a/b.cpp');
    const backslashId = toFirestoreDocId('a\\b.cpp');
    const underscoreId = toFirestoreDocId('a_b.cpp');

    expect(slashId).toBe(toFirestoreDocId('a/b.cpp'));
    expect(slashId).not.toBe(underscoreId);
    expect(slashId).not.toBe(backslashId);
    expect(backslashId).not.toBe(underscoreId);
    expect(slashId.length).toBeLessThanOrEqual(512);

    // Reserved dot / dunder segments are made safe and distinct
    const dot1 = toFirestoreDocId('.');
    const dot2 = toFirestoreDocId('..');
    const dunder = toFirestoreDocId('__reserved__');
    expect(dot1).not.toBe('.');
    expect(dot2).not.toBe('..');
    expect(dot1).not.toBe(dot2);
    expect(dunder).not.toMatch(/^__.*__$/);

    // Very long IDs sharing a 300-char prefix stay distinct and <= 512 chars
    const prefix = 'x'.repeat(300);
    const longA = toFirestoreDocId(`${prefix}_alpha.cpp`);
    const longB = toFirestoreDocId(`${prefix}_beta.cpp`);
    expect(longA).not.toBe(longB);
    expect(longA.length).toBeLessThanOrEqual(512);
    expect(longB.length).toBeLessThanOrEqual(512);
  });

  it('identifies dot-env and private key files for automatic cloud sync exclusion', () => {
    expect(isSensitiveSecretFilePath('.env')).toBe(true);
    expect(isSensitiveSecretFilePath('.env.local')).toBe(true);
    expect(isSensitiveSecretFilePath('config/.env.production')).toBe(true);
    expect(isSensitiveSecretFilePath('certs/server.key')).toBe(true);
    expect(isSensitiveSecretFilePath('private.PEM')).toBe(true);
    expect(isSensitiveSecretFilePath('bundle.p12')).toBe(true);
    expect(isSensitiveSecretFilePath('cert.pfx')).toBe(true);

    expect(isSensitiveSecretFilePath('main.cpp')).toBe(false);
    expect(isSensitiveSecretFilePath('src/env_config.cpp')).toBe(false);
    expect(isSensitiveSecretFilePath('key_manager.hpp')).toBe(false);
    expect(isSensitiveSecretFilePath('algorithm.pseudo')).toBe(false);
  });

  it('preserves locally isDirty files during incoming remote sync while pulling clean newer files', () => {
    const localFiles: WorkspaceFile[] = [
      makeWorkspaceFile({
        id: 'sandbox:main.cpp',
        name: 'main.cpp',
        path: 'main.cpp',
        content: '// unsaved local edits in progress',
        updatedAt: 1000,
        isDirty: true,
      }),
      makeWorkspaceFile({
        id: 'sandbox:util.cpp',
        name: 'util.cpp',
        path: 'src/util.cpp',
        content: '// old clean version',
        updatedAt: 1000,
        isDirty: false,
      }),
    ];

    const remoteFiles: SyncFileRecord[] = [
      {
        id: 'remote:main.cpp',
        name: 'main.cpp',
        path: '/main.cpp',
        content: '// remote overwrite attempt',
        language: 'cpp',
        updatedAt: 5000,
        updatedByDeviceId: 'dev-other',
        originDeviceLabel: 'Laptop',
        deleted: false,
      },
      {
        id: 'remote:util.cpp',
        name: 'util.cpp',
        path: '.\\src\\util.cpp',
        content: '// newer remote version',
        language: 'cpp',
        updatedAt: 5000,
        updatedByDeviceId: 'dev-other',
        originDeviceLabel: 'Laptop',
        deleted: false,
      },
    ];

    const merged = mergeIncomingRemoteFiles(localFiles, remoteFiles, 'dev-this');
    expect(merged.changedCount).toBe(1);
    expect(merged.skippedDirtyPaths).toEqual(['main.cpp']);

    const mainFile = merged.mergedFiles.find((f) => f.name === 'main.cpp');
    const utilFile = merged.mergedFiles.find((f) => f.name === 'util.cpp');

    expect(mainFile?.content).toBe('// unsaved local edits in progress');
    expect(mainFile?.isDirty).toBe(true);
    expect(utilFile?.content).toBe('// newer remote version');
  });
});
