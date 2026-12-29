import { Capacitor } from '@capacitor/core';
import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  providerIds: string[];
}

function readEnv(key: string): string {
  try {
    const env = import.meta.env as Record<string, string | undefined>;
    return (env?.[key] ?? '').trim();
  } catch {
    return '';
  }
}

function getFirebaseConfig(): FirebaseOptions | null {
  const apiKey = readEnv('VITE_FIREBASE_API_KEY');
  const authDomain = readEnv('VITE_FIREBASE_AUTH_DOMAIN');
  const projectId = readEnv('VITE_FIREBASE_PROJECT_ID');
  const appId = readEnv('VITE_FIREBASE_APP_ID');

  if (!apiKey || !authDomain || !projectId) {
    return null;
  }

  return appId ? { apiKey, authDomain, projectId, appId } : { apiKey, authDomain, projectId };
}

export function isAuthConfigured(): boolean {
  return getFirebaseConfig() !== null;
}

export function isNativeCapacitor(): boolean {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

let cachedAuth: Auth | null = null;
let persistenceConfigured = false;

export function getFirebaseAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const config = getFirebaseConfig();
  if (!config) return null;

  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  const auth = getAuth(app);
  if (!persistenceConfigured) {
    persistenceConfigured = true;
    void setPersistence(auth, browserLocalPersistence).catch(() => {
      // Fall back to Firebase default persistence if browser storage is restricted
    });
  }
  cachedAuth = auth;
  return auth;
}

function toAuthUser(user: User): AuthUser {
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
    emailVerified: user.emailVerified,
    providerIds: user.providerData.map((p) => p.providerId),
  };
}

export function mapAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Check your internet connection and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in request was cancelled.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Allow popups for this site and retry.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for sign-in in Firebase Console.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Authentication.';
    default:
      if (err instanceof Error && err.message.trim()) {
        return err.message;
      }
      return 'Authentication failed. Please try again.';
  }
}

export function subscribeAuthState(callback: (user: AuthUser | null) => void): () => void {
  const auth = getFirebaseAuth();
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (fbUser) => {
    callback(fbUser ? toAuthUser(fbUser) : null);
  });
}

function requireAuth(): Auth {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Authentication is not configured. Set VITE_FIREBASE_* environment variables.');
  }
  return auth;
}

export async function signInWithEmail(email: string, password: string): Promise<AuthUser> {
  const auth = requireAuth();
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return toAuthUser(credential.user);
}

export async function signUpWithEmail(email: string, password: string): Promise<AuthUser> {
  const auth = requireAuth();
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  return toAuthUser(credential.user);
}

export async function signInWithGoogle(): Promise<AuthUser> {
  if (isNativeCapacitor()) {
    throw new Error(
      'Google popup sign-in is unavailable inside the Android APK WebView. Use Email & Password here, or open the app in your mobile browser.'
    );
  }
  const auth = requireAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(auth, provider);
  return toAuthUser(credential.user);
}

export async function requestPasswordReset(email: string): Promise<void> {
  const auth = requireAuth();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signOutCurrentUser(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  await signOut(auth);
}

export async function updateUserDisplayName(displayName: string): Promise<AuthUser | null> {
  const auth = requireAuth();
  const current = auth.currentUser;
  if (!current) return null;
  const trimmed = displayName.trim().slice(0, 80);
  await updateProfile(current, { displayName: trimmed || null });
  return toAuthUser(current);
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  try {
    const user = getFirebaseAuth()?.currentUser;
    if (!user) return null;
    const token = await user.getIdToken(forceRefresh);
    return token?.trim() ? token : null;
  } catch {
    return null;
  }
}
