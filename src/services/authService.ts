import { Capacitor } from '@capacitor/core';
import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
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

export interface EmailValidationResult {
  valid: boolean;
  reason?: string;
}

export interface PasswordValidationResult {
  valid: boolean;
  reason?: string;
}

export const AUTH_PASSWORD_MIN_LENGTH = 8;
export const AUTH_PASSWORD_MAX_LENGTH = 128;

const AUTH_REMEMBER_ME_KEY = 'cpp_studio_auth_remember_me';

export const DISPOSABLE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamail.biz',
  'guerrillamail.de',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'temp-mail.net',
  'tmpmail.org',
  'tmpmail.net',
  'tempail.com',
  '10minutemail.com',
  '10minutemail.net',
  '10minutemail.org',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'trashmail.com',
  'trashmail.me',
  'trashmail.net',
  'trash-mail.com',
  'mytrashmail.com',
  'throwaway.email',
  'getnada.com',
  'nada.email',
  'nada.ltd',
  'dispostable.com',
  'fakeinbox.com',
  'mintemail.com',
  'maildrop.cc',
  'mohmal.com',
  'mailnesia.com',
  'tempinbox.com',
  'tempr.email',
  'discard.email',
  'burnermail.io',
  'emailondeck.com',
  'mytemp.email',
  'mailcatch.com',
  'dropmail.me',
  'moakt.com',
  'inboxkitten.com',
  'harakirimail.com',
  'spamgourmet.com',
  'getairmail.com',
  'anonbox.net',
  'crazymailing.com',
  'dayrep.com',
  'einrot.com',
  'fleckens.hu',
  'gustr.com',
  'jourrapide.com',
  'rhyta.com',
  'superrito.com',
  'teleworm.us',
  'armyspy.com',
  'cuvox.de',
  'incognitomail.org',
  'jetable.org',
  'meltmail.com',
  'spambox.us',
  'spamfree24.org',
  'wegwerfmail.de',
  'wegwerfmail.net',
  'wegwerfmail.org',
  'mail-temporaire.fr',
  'mailtemp.info',
  'tempmailo.com',
  'mailsac.com',
]);

const RESERVED_NON_ROUTABLE_TLDS = new Set(['local', 'localhost', 'invalid', 'internal', 'lan']);

const LOCAL_PART_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const TLD_PATTERN = /^[a-z]{2,63}$/i;

class CodedAuthError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'CodedAuthError';
    this.code = code;
  }
}

function isDisposableDomain(domain: string): boolean {
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return true;
  }
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i += 1) {
    const parent = parts.slice(i).join('.');
    if (DISPOSABLE_EMAIL_DOMAINS.has(parent)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that an email address uses strict RFC-safe syntax and does not
 * belong to a known temporary/disposable email provider.
 */
export function validateLoginEmail(email: string): EmailValidationResult {
  const trimmed = typeof email === 'string' ? email.trim() : '';
  if (!trimmed || trimmed.length > 254) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  if (/\s/.test(trimmed)) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  const atParts = trimmed.split('@');
  if (atParts.length !== 2) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  const [localPart, rawDomain] = atParts;
  if (
    !localPart ||
    localPart.length > 64 ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    !LOCAL_PART_PATTERN.test(localPart)
  ) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  const domain = rawDomain.toLowerCase();
  if (!domain || domain.length > 253 || !domain.includes('.') || domain.includes('..')) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  const labels = domain.split('.');
  if (labels.length < 2) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  for (const label of labels) {
    if (!DOMAIN_LABEL_PATTERN.test(label)) {
      return { valid: false, reason: 'Enter a valid email address.' };
    }
  }

  const tld = labels[labels.length - 1];
  if (!TLD_PATTERN.test(tld) || RESERVED_NON_ROUTABLE_TLDS.has(tld)) {
    return { valid: false, reason: 'Enter a valid email address.' };
  }

  if (isDisposableDomain(domain)) {
    return {
      valid: false,
      reason:
        'Temporary or disposable email addresses are not allowed. Use a real, verifiable email address.',
    };
  }

  return { valid: true };
}

export function validateAccountPassword(
  email: string,
  password: string
): PasswordValidationResult {
  if (!password || password.length < AUTH_PASSWORD_MIN_LENGTH) {
    return {
      valid: false,
      reason: `Password must be at least ${AUTH_PASSWORD_MIN_LENGTH} characters long.`,
    };
  }
  if (password.length > AUTH_PASSWORD_MAX_LENGTH) {
    return {
      valid: false,
      reason: `Password must be ${AUTH_PASSWORD_MAX_LENGTH} characters or fewer.`,
    };
  }
  const trimmedEmail = email.trim().toLowerCase();
  if (trimmedEmail && password.trim().toLowerCase() === trimmedEmail) {
    return {
      valid: false,
      reason: 'Password cannot be the same as your email address.',
    };
  }
  return { valid: true };
}

export function isVerifiedAuthSession(configured: boolean, user: AuthUser | null): boolean {
  if (!configured) return true;
  return Boolean(user && user.emailVerified);
}

export function shouldGateUnverifiedSession(configured: boolean, user: AuthUser | null): boolean {
  return configured && (!user || !user.emailVerified);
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

export function getAuthRememberMePreference(): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(AUTH_REMEMBER_ME_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    }
  } catch {
    // Ignore storage restrictions
  }
  return true;
}

let cachedAuth: Auth | null = null;
let persistenceConfigured = false;
let currentRememberMe = getAuthRememberMePreference();

export function getFirebaseAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const config = getFirebaseConfig();
  if (!config) return null;

  const app = getApps().length > 0 ? getApp() : initializeApp(config);
  const auth = getAuth(app);
  if (!persistenceConfigured) {
    persistenceConfigured = true;
    const mode = currentRememberMe ? browserLocalPersistence : browserSessionPersistence;
    void setPersistence(auth, mode).catch(() => {
      // Fall back to Firebase default persistence if browser storage is restricted
    });
  }
  cachedAuth = auth;
  return auth;
}

export async function setAuthPersistenceMode(rememberMe: boolean): Promise<void> {
  currentRememberMe = Boolean(rememberMe);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTH_REMEMBER_ME_KEY, currentRememberMe ? 'true' : 'false');
    }
  } catch {
    // Ignore storage restrictions
  }
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await setPersistence(
      auth,
      currentRememberMe ? browserLocalPersistence : browserSessionPersistence
    );
  } catch {
    // Fall back to Firebase default persistence when browser storage is restricted
  }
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
    case 'auth/disposable-email':
      return 'Temporary or disposable email addresses are not allowed. Use a real, verifiable email address.';
    case 'auth/password-equals-email':
      return 'Password cannot be the same as your email address.';
    case 'auth/password-too-long':
      return `Password must be ${AUTH_PASSWORD_MAX_LENGTH} characters or fewer.`;
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return `Password is too weak. Use at least ${AUTH_PASSWORD_MIN_LENGTH} characters.`;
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
      return 'This domain is not authorized for sign-in.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is currently unavailable.';
    case 'auth/requires-recent-login':
      return 'Please re-authenticate to confirm this security change.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/missing-password':
      return 'Enter your password to verify your identity.';
    case 'auth/no-current-user':
      return 'Sign in first to continue.';
    case 'auth/native-google-unavailable':
      return 'Google popup sign-in is unavailable inside the Android APK WebView. Use Email & Password here, or open the app in your mobile browser.';
    case 'auth/not-configured':
      return 'Authentication is not configured for this workspace.';
    default:
      // Never echo raw internal Firebase/network error messages to users.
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
    throw new CodedAuthError('auth/not-configured');
  }
  return auth;
}

function assertValidEmailOrThrow(email: string): string {
  const trimmed = email.trim();
  const check = validateLoginEmail(trimmed);
  if (!check.valid) {
    const isDisposable = Boolean(check.reason && /disposable/i.test(check.reason));
    throw new CodedAuthError(isDisposable ? 'auth/disposable-email' : 'auth/invalid-email');
  }
  return trimmed;
}

function assertValidPasswordOrThrow(email: string, password: string): void {
  const check = validateAccountPassword(email, password);
  if (!check.valid) {
    if (password.length > AUTH_PASSWORD_MAX_LENGTH) {
      throw new CodedAuthError('auth/password-too-long');
    }
    if (email.trim() && password.trim().toLowerCase() === email.trim().toLowerCase()) {
      throw new CodedAuthError('auth/password-equals-email');
    }
    throw new CodedAuthError('auth/weak-password');
  }
}

export async function signInWithEmail(
  email: string,
  password: string,
  rememberMe?: boolean
): Promise<AuthUser> {
  const trimmed = assertValidEmailOrThrow(email);
  assertValidPasswordOrThrow(trimmed, password);
  if (typeof rememberMe === 'boolean') {
    await setAuthPersistenceMode(rememberMe);
  }
  const auth = requireAuth();
  const credential = await signInWithEmailAndPassword(auth, trimmed, password);
  return toAuthUser(credential.user);
}

export async function signUpWithEmail(
  email: string,
  password: string,
  rememberMe?: boolean
): Promise<AuthUser> {
  const trimmed = assertValidEmailOrThrow(email);
  assertValidPasswordOrThrow(trimmed, password);
  if (typeof rememberMe === 'boolean') {
    await setAuthPersistenceMode(rememberMe);
  }
  const auth = requireAuth();
  const credential = await createUserWithEmailAndPassword(auth, trimmed, password);
  try {
    await sendEmailVerification(credential.user);
  } catch {
    // User can retry verification delivery from the Verification Required gate.
  }
  return toAuthUser(credential.user);
}

export async function signInWithGoogle(rememberMe?: boolean): Promise<AuthUser> {
  if (isNativeCapacitor()) {
    throw new CodedAuthError('auth/native-google-unavailable');
  }
  if (typeof rememberMe === 'boolean') {
    await setAuthPersistenceMode(rememberMe);
  }
  const auth = requireAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(auth, provider);
  return toAuthUser(credential.user);
}

export async function resendVerificationEmail(): Promise<void> {
  const auth = requireAuth();
  const current = auth.currentUser;
  if (!current) {
    throw new CodedAuthError('auth/no-current-user');
  }
  if (current.emailVerified) {
    return;
  }
  await sendEmailVerification(current);
}

export async function reloadCurrentUser(): Promise<AuthUser | null> {
  const auth = requireAuth();
  const current = auth.currentUser;
  if (!current) return null;
  await current.reload();
  await current.getIdToken(true);
  return toAuthUser(auth.currentUser ?? current);
}

export async function reauthenticateWithPasswordOrGoogle(password?: string): Promise<AuthUser> {
  const auth = requireAuth();
  const current = auth.currentUser;
  if (!current) {
    throw new CodedAuthError('auth/no-current-user');
  }

  const providerIds = current.providerData.map((p) => p.providerId);
  const trimmedPassword = typeof password === 'string' ? password : '';

  if (trimmedPassword.length > 0 && current.email) {
    const credential = EmailAuthProvider.credential(current.email, trimmedPassword);
    const result = await reauthenticateWithCredential(current, credential);
    return toAuthUser(result.user);
  }

  if (providerIds.includes('google.com')) {
    if (isNativeCapacitor()) {
      throw new CodedAuthError('auth/native-google-unavailable');
    }
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await reauthenticateWithPopup(current, provider);
    return toAuthUser(result.user);
  }

  throw new CodedAuthError('auth/missing-password');
}

export async function requestPasswordReset(email: string): Promise<void> {
  const trimmed = assertValidEmailOrThrow(email);
  const auth = requireAuth();
  await sendPasswordResetEmail(auth, trimmed);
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
