import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getStoredTheme, applyTheme, toggleTheme, THEME_STORAGE_KEY } from '../src/utils/theme';

describe('Studio Theme Engine', () => {
  beforeEach(() => {
    // In-memory mock for headless Node Vitest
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

    const classList = new Set<string>();
    const attributes = new Map<string, string>();

    const docElement: any = {
      classList: {
        contains: (c: string) => classList.has(c),
        add: (c: string) => classList.add(c),
        remove: (c: string) => classList.delete(c),
        toggle: (c: string, force?: boolean) => {
          if (force === true) {
            classList.add(c);
            return true;
          } else if (force === false) {
            classList.delete(c);
            return false;
          }
          if (classList.has(c)) {
            classList.delete(c);
            return false;
          }
          classList.add(c);
          return true;
        },
      },
      setAttribute: (k: string, v: string) => attributes.set(k, v),
      getAttribute: (k: string) => attributes.get(k) ?? null,
      removeAttribute: (k: string) => attributes.delete(k),
      style: {},
    };

    (globalThis as any).document = {
      documentElement: docElement,
    };

    const listeners = new Map<string, ((e: any) => void)[]>();
    (globalThis as any).window = {
      addEventListener: (type: string, cb: any) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type)!.push(cb);
      },
      removeEventListener: (type: string, cb: any) => {
        const list = listeners.get(type) || [];
        listeners.set(type, list.filter((f) => f !== cb));
      },
      dispatchEvent: (evt: any) => {
        const list = listeners.get(evt.type) || [];
        list.forEach((cb) => cb(evt));
        return true;
      },
    };

    (globalThis as any).CustomEvent = class CustomEvent {
      type: string;
      detail: any;
      constructor(type: string, init?: any) {
        this.type = type;
        this.detail = init?.detail;
      }
    };
  });

  it('defaults to dark mode when no theme is saved', () => {
    expect(getStoredTheme()).toBe('dark');
  });

  it('retrieves saved light mode preference from localStorage', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(getStoredTheme()).toBe('light');
  });

  it('applies dark theme to documentElement with .dark class and data-theme="dark"', () => {
    const listener = vi.fn();
    window.addEventListener('cpp_studio_theme_changed', listener);

    applyTheme('dark');

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(listener).toHaveBeenCalled();

    window.removeEventListener('cpp_studio_theme_changed', listener);
  });

  it('applies light theme to documentElement removing .dark class and setting data-theme="light"', () => {
    // Start with dark
    applyTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    const listener = vi.fn();
    window.addEventListener('cpp_studio_theme_changed', listener);

    applyTheme('light');

    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(listener).toHaveBeenCalled();

    window.removeEventListener('cpp_studio_theme_changed', listener);
  });

  it('toggleTheme switches back and forth between light and dark', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');

    const t1 = toggleTheme();
    expect(t1).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    const t2 = toggleTheme();
    expect(t2).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
