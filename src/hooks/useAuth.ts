import { useCallback, useEffect, useState } from 'react';
import {
  getAuthRememberMePreference,
  isAuthConfigured,
  isNativeCapacitor,
  mapAuthError,
  reauthenticateWithPasswordOrGoogle,
  reloadCurrentUser,
  requestPasswordReset,
  resendVerificationEmail,
  setAuthPersistenceMode,
  signInWithEmail,
  signInWithGoogle,
  signOutCurrentUser,
  signUpWithEmail,
  subscribeAuthState,
  updateUserDisplayName,
  type AuthUser,
} from '@/services/authService';

export interface UseAuthResult {
  user: AuthUser | null;
  isEmailVerified: boolean;
  loading: boolean;
  configured: boolean;
  isNative: boolean;
  error: string | null;
  rememberMe: boolean;
  setRememberMe: (next: boolean) => void;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (email: string, password: string) => Promise<boolean>;
  signInGoogle: () => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  resendVerification: () => Promise<boolean>;
  refreshVerification: () => Promise<boolean>;
  reauthenticate: (password?: string) => Promise<boolean>;
  updateDisplayName: (displayName: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

export function useAuth(): UseAuthResult {
  const configured = isAuthConfigured();
  const isNative = isNativeCapacitor();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(configured);
  const [error, setError] = useState<string | null>(null);
  const [rememberMe, setRememberMeState] = useState<boolean>(() => getAuthRememberMePreference());

  useEffect(() => {
    if (!configured) {
      setLoading(false);
      return;
    }
    const unsubscribe = subscribeAuthState((nextUser) => {
      setUser(nextUser);
      setLoading(false);
    });
    return unsubscribe;
  }, [configured]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const setRememberMe = useCallback((next: boolean) => {
    const normalized = Boolean(next);
    setRememberMeState(normalized);
    void setAuthPersistenceMode(normalized);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      setError(null);
      try {
        const next = await signInWithEmail(email, password, rememberMe);
        setUser(next);
        return true;
      } catch (err) {
        setError(mapAuthError(err));
        return false;
      }
    },
    [rememberMe]
  );

  const signUp = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      setError(null);
      try {
        const next = await signUpWithEmail(email, password, rememberMe);
        setUser(next);
        return true;
      } catch (err) {
        setError(mapAuthError(err));
        return false;
      }
    },
    [rememberMe]
  );

  const signInGoogle = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      const next = await signInWithGoogle(rememberMe);
      setUser(next);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, [rememberMe]);

  const resetPassword = useCallback(async (email: string): Promise<boolean> => {
    setError(null);
    try {
      await requestPasswordReset(email);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const resendVerification = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      await resendVerificationEmail();
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const refreshVerification = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      const refreshed = await reloadCurrentUser();
      setUser(refreshed);
      return Boolean(refreshed?.emailVerified);
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const reauthenticate = useCallback(async (password?: string): Promise<boolean> => {
    setError(null);
    try {
      const refreshed = await reauthenticateWithPasswordOrGoogle(password);
      setUser(refreshed);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const updateDisplayName = useCallback(async (displayName: string): Promise<boolean> => {
    setError(null);
    try {
      const updated = await updateUserDisplayName(displayName);
      if (updated) setUser(updated);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      await signOutCurrentUser();
      setUser(null);
    } catch (err) {
      setError(mapAuthError(err));
    }
  }, []);

  return {
    user,
    isEmailVerified: Boolean(user?.emailVerified),
    loading,
    configured,
    isNative,
    error,
    rememberMe,
    setRememberMe,
    signIn,
    signUp,
    signInGoogle,
    resetPassword,
    resendVerification,
    refreshVerification,
    reauthenticate,
    updateDisplayName,
    signOut,
    clearError,
  };
}
