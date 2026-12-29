import { useCallback, useEffect, useState } from 'react';
import {
  isAuthConfigured,
  isNativeCapacitor,
  mapAuthError,
  requestPasswordReset,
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
  loading: boolean;
  configured: boolean;
  isNative: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (email: string, password: string) => Promise<boolean>;
  signInGoogle: () => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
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

  const signIn = useCallback(async (email: string, password: string): Promise<boolean> => {
    setError(null);
    try {
      const next = await signInWithEmail(email, password);
      setUser(next);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const signUp = useCallback(async (email: string, password: string): Promise<boolean> => {
    setError(null);
    try {
      const next = await signUpWithEmail(email, password);
      setUser(next);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

  const signInGoogle = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      const next = await signInWithGoogle();
      setUser(next);
      return true;
    } catch (err) {
      setError(mapAuthError(err));
      return false;
    }
  }, []);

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
    loading,
    configured,
    isNative,
    error,
    signIn,
    signUp,
    signInGoogle,
    resetPassword,
    updateDisplayName,
    signOut,
    clearError,
  };
}
