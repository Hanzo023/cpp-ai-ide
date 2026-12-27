import { useCallback, useEffect, useState } from 'react';

const SOLID_MODE_KEY = 'cpp_studio_solid_mode';
const REDUCED_MOTION_KEY = 'cpp_studio_reduced_motion';
const AUDIO_ENABLED_KEY = 'cpp_studio_audio_enabled';
const DEEP_CHECK_KEY = 'cpp_studio_deep_check';
const STRICT_MODE_KEY = 'cpp_studio_strict_mode';

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw === 'true') return true;
      if (raw === 'false') return false;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return fallback;
}

function writeStoredBoolean(key: string, value: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value ? 'true' : 'false');
    }
  } catch {
    // Ignore storage write restrictions
  }
}

function readSystemReducedMotion(): boolean {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
  } catch {
    // Ignore environments without matchMedia
  }
  return false;
}

function applyUiClassesToDom(solidMode: boolean, reducedMotion: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('solid-mode', solidMode);
  document.documentElement.classList.toggle('reduced-motion', reducedMotion);
}

export interface UiPreferences {
  solidMode: boolean;
  reducedMotion: boolean;
  audioEnabled: boolean;
  deepCheck: boolean;
  strictMode: boolean;
}

export interface UseUiPreferencesResult extends UiPreferences {
  setSolidMode: (value: boolean) => void;
  toggleSolidMode: () => void;
  setReducedMotion: (value: boolean) => void;
  toggleReducedMotion: () => void;
  setAudioEnabled: (value: boolean) => void;
  toggleAudioEnabled: () => void;
  setDeepCheck: (value: boolean) => void;
  toggleDeepCheck: () => void;
  setStrictMode: (value: boolean) => void;
  toggleStrictMode: () => void;
}

export function useUiPreferences(): UseUiPreferencesResult {
  const [solidMode, setSolidModeState] = useState<boolean>(() =>
    readStoredBoolean(SOLID_MODE_KEY, false)
  );
  const [reducedMotion, setReducedMotionState] = useState<boolean>(() =>
    readStoredBoolean(REDUCED_MOTION_KEY, readSystemReducedMotion())
  );
  const [audioEnabled, setAudioEnabledState] = useState<boolean>(() =>
    readStoredBoolean(AUDIO_ENABLED_KEY, true)
  );
  const [deepCheck, setDeepCheckState] = useState<boolean>(() =>
    readStoredBoolean(DEEP_CHECK_KEY, true)
  );
  const [strictMode, setStrictModeState] = useState<boolean>(() =>
    readStoredBoolean(STRICT_MODE_KEY, false)
  );

  useEffect(() => {
    applyUiClassesToDom(solidMode, reducedMotion);
  }, [solidMode, reducedMotion]);

  const setSolidMode = useCallback((value: boolean) => {
    setSolidModeState(value);
    writeStoredBoolean(SOLID_MODE_KEY, value);
  }, []);

  const toggleSolidMode = useCallback(() => {
    setSolidModeState((prev) => {
      const next = !prev;
      writeStoredBoolean(SOLID_MODE_KEY, next);
      return next;
    });
  }, []);

  const setReducedMotion = useCallback((value: boolean) => {
    setReducedMotionState(value);
    writeStoredBoolean(REDUCED_MOTION_KEY, value);
  }, []);

  const toggleReducedMotion = useCallback(() => {
    setReducedMotionState((prev) => {
      const next = !prev;
      writeStoredBoolean(REDUCED_MOTION_KEY, next);
      return next;
    });
  }, []);

  const setAudioEnabled = useCallback((value: boolean) => {
    setAudioEnabledState(value);
    writeStoredBoolean(AUDIO_ENABLED_KEY, value);
  }, []);

  const toggleAudioEnabled = useCallback(() => {
    setAudioEnabledState((prev) => {
      const next = !prev;
      writeStoredBoolean(AUDIO_ENABLED_KEY, next);
      return next;
    });
  }, []);

  const setDeepCheck = useCallback((value: boolean) => {
    setDeepCheckState(value);
    writeStoredBoolean(DEEP_CHECK_KEY, value);
  }, []);

  const toggleDeepCheck = useCallback(() => {
    setDeepCheckState((prev) => {
      const next = !prev;
      writeStoredBoolean(DEEP_CHECK_KEY, next);
      return next;
    });
  }, []);

  const setStrictMode = useCallback((value: boolean) => {
    setStrictModeState(value);
    writeStoredBoolean(STRICT_MODE_KEY, value);
  }, []);

  const toggleStrictMode = useCallback(() => {
    setStrictModeState((prev) => {
      const next = !prev;
      writeStoredBoolean(STRICT_MODE_KEY, next);
      return next;
    });
  }, []);

  return {
    solidMode,
    reducedMotion,
    audioEnabled,
    deepCheck,
    strictMode,
    setSolidMode,
    toggleSolidMode,
    setReducedMotion,
    toggleReducedMotion,
    setAudioEnabled,
    toggleAudioEnabled,
    setDeepCheck,
    toggleDeepCheck,
    setStrictMode,
    toggleStrictMode,
  };
}
