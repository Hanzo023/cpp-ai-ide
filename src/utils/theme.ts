export type StudioTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'cpp_studio_theme';

export function getStoredTheme(): StudioTheme {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark') {
        return stored;
      }
    }
  } catch {}
  return 'dark';
}

export function applyTheme(theme: StudioTheme): void {
  try {
    if (typeof document !== 'undefined') {
      const isDark = theme === 'dark';
      document.documentElement.classList.toggle('dark', isDark);
      document.documentElement.setAttribute('data-theme', theme);
      document.documentElement.style.colorScheme = theme;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('cpp_studio_theme_changed', { detail: theme })
      );
    }
  } catch {}
}

export function toggleTheme(): StudioTheme {
  const current = getStoredTheme();
  const next: StudioTheme = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}
