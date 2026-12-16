import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { validateFirebaseClientConfig } from '@/src/utils/configValidation';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;
export const TARGET_GOOGLE_ACCOUNT_EMAIL = 'avijit.connectify@gmail.com';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

const configValidation = validateFirebaseClientConfig(firebaseConfig);
const app =
  configValidation.valid
    ? getApps().length > 0
      ? getApp()
      : initializeApp(firebaseConfig)
    : null;
const auth = app ? getAuth(app) : null;

export function getGoogleAuthConfigValidation(): { valid: boolean; errors: string[] } {
  return configValidation;
}

export function isTargetGoogleAccount(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === TARGET_GOOGLE_ACCOUNT_EMAIL.toLowerCase();
}

function buildGoogleDriveProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {
    prompt: 'consent select_account',
  };
  const trimmedHint = loginHint?.trim();
  if (trimmedHint) {
    params.login_hint = trimmedHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

function mapGoogleAuthError(err: unknown): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error(
      `Google sign-in was cancelled. Select ${TARGET_GOOGLE_ACCOUNT_EMAIL} when signing in to connect your Bank folder.`
    );
  }
  if (code === 'auth/popup-blocked') {
    return new Error(
      'Sign-in popup was blocked by your browser. Allow popups for this site and try again.'
    );
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      'This domain is not authorized in Firebase Authentication. Add your hosted domain under Firebase Console -> Authentication -> Settings -> Authorized domains.'
    );
  }
  if (
    rawMessage.toLowerCase().includes('access_denied') ||
    code === 'auth/operation-not-allowed'
  ) {
    return new Error(
      `Access denied for ${TARGET_GOOGLE_ACCOUNT_EMAIL}. If your Google Cloud OAuth consent screen is in Testing mode, add ${TARGET_GOOGLE_ACCOUNT_EMAIL} under Test users in Google Cloud Console.`
    );
  }

  return err instanceof Error ? err : new Error('Failed to authenticate with Google Drive');
}

let isSigningIn = false;
// Access token lives strictly in memory — never persisted to localStorage or sessionStorage
let cachedAccessToken: string | null = null;
let cachedUserEmail: string | null = null;
let cachedUserUid: string | null = null;

export interface AuthSessionState {
  isAuthenticated: boolean;
  userEmail: string | null;
  userUid?: string | null;
  accessToken: string | null;
}

export interface DisconnectDriveResult {
  revoked: boolean;
  revocationError?: string;
}

export function initGoogleAuth(
  onAuthChange: (state: AuthSessionState) => void
): () => void {
  if (!auth || !configValidation.valid) {
    onAuthChange({
      isAuthenticated: false,
      userEmail: null,
      userUid: null,
      accessToken: null,
    });
    return () => {};
  }

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      cachedUserEmail = user.email ?? null;
      cachedUserUid = user.uid ?? null;
      if (cachedAccessToken) {
        onAuthChange({
          isAuthenticated: true,
          userEmail: cachedUserEmail,
          userUid: cachedUserUid,
          accessToken: cachedAccessToken,
        });
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthChange({
          isAuthenticated: false,
          userEmail: cachedUserEmail,
          userUid: cachedUserUid,
          accessToken: null,
        });
      }
    } else {
      cachedAccessToken = null;
      cachedUserEmail = null;
      cachedUserUid = null;
      onAuthChange({
        isAuthenticated: false,
        userEmail: null,
        userUid: null,
        accessToken: null,
      });
    }
  });
}

export async function signInWithGoogleDrive(
  loginHint: string = TARGET_GOOGLE_ACCOUNT_EMAIL
): Promise<{
  userEmail: string | null;
  userUid?: string | null;
  accessToken: string;
}> {
  if (!auth || !configValidation.valid) {
    throw new Error(
      configValidation.errors[0] ??
        'Google authentication configuration is invalid. Verify your Firebase web client configuration.'
    );
  }

  try {
    isSigningIn = true;
    const activeProvider = buildGoogleDriveProvider(loginHint);
    const result = await signInWithPopup(auth, activeProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in did not return a Google Drive access token');
    }
    cachedAccessToken = credential.accessToken;
    cachedUserEmail = result.user.email ?? null;
    cachedUserUid = result.user.uid ?? null;
    return {
      userEmail: cachedUserEmail,
      userUid: cachedUserUid,
      accessToken: cachedAccessToken,
    };
  } catch (err) {
    throw mapGoogleAuthError(err);
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getAuthUserEmail(): string | null {
  return cachedUserEmail;
}

export function getAuthUserUid(): string | null {
  return cachedUserUid;
}

export function invalidateAccessToken(): void {
  cachedAccessToken = null;
}

export async function disconnectGoogleDrive(): Promise<DisconnectDriveResult> {
  const tokenToRevoke = cachedAccessToken;
  cachedAccessToken = null;
  cachedUserEmail = null;
  cachedUserUid = null;

  let revoked = false;
  let revocationError: string | undefined;

  if (tokenToRevoke && typeof fetch === 'function') {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      const response = await fetch(GOOGLE_REVOKE_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ token: tokenToRevoke }).toString(),
        signal: controller?.signal,
      });
      if (response.ok) {
        revoked = true;
      } else {
        revocationError = `Google OAuth token revocation returned HTTP ${response.status}.`;
      }
    } catch {
      revocationError =
        'Unable to reach Google OAuth revocation endpoint; local access token was cleared.';
    } finally {
      if (timer) clearTimeout(timer);
    }
  } else if (!tokenToRevoke) {
    revocationError = 'No in-memory OAuth access token was present to revoke remotely.';
  }

  if (auth) {
    await auth.signOut();
  }

  return {
    revoked,
    revocationError,
  };
}
