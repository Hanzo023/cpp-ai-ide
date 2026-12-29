import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAnnouncementExpired, type AnnouncementPayload } from '@shared/announcements';

const nativeState = vi.hoisted(() => ({ isNative: false }));

vi.mock('@/services/authService', () => ({
  isNativeCapacitor: () => nativeState.isNative,
}));

import {
  isAnnouncementsRuntimeEnabled,
  parseAnnouncementSseData,
  subscribeAnnouncements,
} from '@/services/announcementClient';
import {
  DISMISSED_ANNOUNCEMENT_STORAGE_KEY,
  isEligibleOwnerCandidate,
  readDismissedAnnouncementIds,
  writeDismissedAnnouncementIds,
} from '@/hooks/useAnnouncements';
import { formatRemainingTime } from '@/components/layout/AnnouncementBanner';

const ROOT = resolve(process.cwd());

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|css|html)$/i.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('Announcement runtime guard & UI safety', () => {
  const originalFlag = (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__;
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;

  beforeEach(() => {
    nativeState.isNative = false;
    (globalThis as Record<string, unknown>).localStorage = makeMemoryStorage();
  });

  afterEach(() => {
    if (originalFlag === undefined) {
      delete (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__;
    } else {
      (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__ = originalFlag;
    }
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  });

  it('enforces dual runtime guard (build flag AND !isNativeCapacitor)', () => {
    (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__ = false;
    nativeState.isNative = false;
    expect(isAnnouncementsRuntimeEnabled()).toBe(false);

    (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__ = true;
    nativeState.isNative = true;
    expect(isAnnouncementsRuntimeEnabled()).toBe(false);

    (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__ = true;
    nativeState.isNative = false;
    expect(isAnnouncementsRuntimeEnabled()).toBe(true);

    delete (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__;
    nativeState.isNative = false;
    expect(isAnnouncementsRuntimeEnabled()).toBe(false);
  });

  it('persists and clears dismissed announcement IDs via localStorage', () => {
    expect(readDismissedAnnouncementIds()).toEqual([]);
    writeDismissedAnnouncementIds(['ann-1', 'ann-2', 'ann-1']);
    expect(readDismissedAnnouncementIds()).toEqual(['ann-1', 'ann-2']);
    expect(
      JSON.parse(globalThis.localStorage.getItem(DISMISSED_ANNOUNCEMENT_STORAGE_KEY) ?? '[]')
    ).toEqual(['ann-1', 'ann-2']);
    writeDismissedAnnouncementIds([]);
    expect(readDismissedAnnouncementIds()).toEqual([]);
  });

  it('gates owner capability probes to verified Google sign-in accounts', () => {
    expect(isEligibleOwnerCandidate(null)).toBe(false);
    expect(
      isEligibleOwnerCandidate({
        uid: 'u1',
        email: 'user@example.com',
        displayName: 'User',
        photoURL: null,
        emailVerified: false,
        providerIds: ['google.com'],
      })
    ).toBe(false);
    expect(
      isEligibleOwnerCandidate({
        uid: 'u2',
        email: 'user@example.com',
        displayName: 'User',
        photoURL: null,
        emailVerified: true,
        providerIds: ['password'],
      })
    ).toBe(false);
    expect(
      isEligibleOwnerCandidate({
        uid: 'u3',
        email: 'user@example.com',
        displayName: 'User',
        photoURL: null,
        emailVerified: true,
        providerIds: ['google.com'],
      })
    ).toBe(true);
  });

  it('handles expiry and remaining countdown formatting', () => {
    const now = 1_700_000_000_000;
    const base: AnnouncementPayload = {
      id: 'test-1',
      message: 'Deploying update',
      severity: 'update',
      dismissible: true,
      createdAt: now - 60_000,
      expiresAt: null,
    };
    expect(isAnnouncementExpired(base, now)).toBe(false);
    expect(formatRemainingTime(null, now)).toBeNull();

    expect(isAnnouncementExpired({ ...base, expiresAt: now - 1 }, now)).toBe(true);
    expect(isAnnouncementExpired({ ...base, expiresAt: now + 1000 }, now)).toBe(false);
    expect(formatRemainingTime(now - 500, now)).toBe('Ending now');
    expect(formatRemainingTime(now + 12 * 60_000, now)).toBe('12m left');
    expect(formatRemainingTime(now + 60 * 60_000, now)).toBe('1h left');
    expect(formatRemainingTime(now + 95 * 60_000, now)).toBe('1h 35m left');
  });

  it('keeps AnnouncementBanner opaque, plain-text, and free of banned patterns', () => {
    const bannerSource = readFileSync(
      join(ROOT, 'src', 'components', 'layout', 'AnnouncementBanner.tsx'),
      'utf8'
    );
    expect(bannerSource).not.toMatch(/backdrop-filter|backdrop-blur/i);
    expect(bannerSource).not.toContain('v3-glass-chrome');
    expect(bannerSource).not.toContain('dangerouslySetInnerHTML');
    expect(bannerSource).not.toContain('--diag-foreign');
    expect(bannerSource).not.toContain('animate-ping');
    expect(bannerSource).not.toContain('animate-bounce');
    expect(bannerSource).not.toMatch(/rounded-2xl|rounded-3xl/);
    expect(bannerSource).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('parses raw SSE announcement arrays, empty clears, drops expired/invalid items, and caps at 3', () => {
    const now = Date.now();
    const makeItem = (id: string, expiresAt: number | null = now + 60_000): AnnouncementPayload => ({
      id,
      message: `Notice ${id}`,
      severity: 'maintenance',
      dismissible: true,
      createdAt: now - 10_000,
      expiresAt,
    });

    const a1 = makeItem('sse-1');
    const a2 = makeItem('sse-2');
    const a3 = makeItem('sse-3');
    const a4 = makeItem('sse-4');
    const expired = makeItem('sse-exp', now - 1000);

    expect(parseAnnouncementSseData(JSON.stringify([a1, a2]))).toEqual({
      valid: true,
      announcements: [a1, a2],
    });
    expect(parseAnnouncementSseData('[]')).toEqual({
      valid: true,
      announcements: [],
    });
    // Drops expired & invalid items, caps at 3
    expect(
      parseAnnouncementSseData(JSON.stringify([expired, { bad: true }, a1, a2, a3, a4]))
    ).toEqual({
      valid: true,
      announcements: [a1, a2, a3],
    });

    // Reject malformed JSON and non-array frames
    expect(parseAnnouncementSseData('{bad json')).toEqual({
      valid: false,
      announcements: [],
    });
    expect(parseAnnouncementSseData(JSON.stringify(a1))).toEqual({
      valid: false,
      announcements: [],
    });
    expect(parseAnnouncementSseData(JSON.stringify({ announcements: [a1] }))).toEqual({
      valid: false,
      announcements: [],
    });
    expect(parseAnnouncementSseData('null')).toEqual({
      valid: false,
      announcements: [],
    });
  });

  it('delivers valid raw SSE arrays and ignores invalid frames in subscribeAnnouncements', () => {
    (globalThis as Record<string, unknown>).__ENABLE_ANNOUNCEMENTS__ = true;
    nativeState.isNative = false;

    const listeners = new Map<string, EventListener[]>();
    let closed = false;
    const originalEventSource = (globalThis as Record<string, unknown>).EventSource;
    (globalThis as Record<string, unknown>).EventSource = class {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener(type: string, cb: EventListener) {
        listeners.set(type, [...(listeners.get(type) ?? []), cb]);
      }
      removeEventListener(type: string, cb: EventListener) {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((fn) => fn !== cb)
        );
      }
      close() {
        closed = true;
      }
    };

    try {
      const received: AnnouncementPayload[][] = [];
      const unsubscribe = subscribeAnnouncements((payload) => {
        received.push(payload);
      });
      const emit = (data: string) => {
        for (const cb of listeners.get('announcement') ?? []) {
          cb({ data } as MessageEvent<string>);
        }
      };

      const now = Date.now();
      const valid: AnnouncementPayload = {
        id: 'sse-live-1',
        message: 'Hotfix live',
        severity: 'update',
        dismissible: true,
        createdAt: now - 1000,
        expiresAt: now + 60_000,
      };

      emit(JSON.stringify([valid]));
      emit('{malformed');
      emit(JSON.stringify({ id: 'missing-fields' }));
      emit('[]');

      expect(received).toEqual([[valid], []]);

      unsubscribe();
      expect(closed).toBe(true);
    } finally {
      if (originalEventSource === undefined) {
        delete (globalThis as Record<string, unknown>).EventSource;
      } else {
        (globalThis as Record<string, unknown>).EventSource = originalEventSource;
      }
    }
  });

  it('contains zero hardcoded personal gmail addresses in src/, shared/, or server/', () => {
    const gmailRegex = /[a-z0-9._%+-]+@gmail\.com/i;
    const files = [
      ...collectSourceFiles(join(ROOT, 'src')),
      ...collectSourceFiles(join(ROOT, 'shared')),
      ...collectSourceFiles(join(ROOT, 'server')),
    ];
    const offending: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      if (gmailRegex.test(content)) {
        offending.push(file.slice(ROOT.length + 1));
      }
    }
    expect(offending).toEqual([]);
  });
});
