import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'yysnthm@gmail.com';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

const app = initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  try {
    return initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreClient();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory only cache for Google Workspace OAuth access token (never localStorage/sessionStorage)
let cachedSheetsAccessToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

function setCachedSheetsToken(token: string | null) {
  cachedSheetsAccessToken = token;
  for (const listener of tokenListeners) {
    listener(token);
  }
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    setCachedSheetsToken(null);
  }
});

export function getSheetsAccessToken(): string | null {
  return cachedSheetsAccessToken;
}

export function subscribeSheetsAccessToken(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function isAuthorizedAdminUser(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if ((user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function signInAdminWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  const ok = await isAuthorizedAdminUser(result.user);
  if (!ok) {
    setCachedSheetsToken(null);
    await signOut(auth);
    throw new Error(
      `Akun Google (${result.user.email || 'tidak dikenal'}) tidak terdaftar sebagai Admin PKBM Muzakki.`
    );
  }
  const credential = GoogleAuthProvider.credentialFromResult(result);
  setCachedSheetsToken(credential?.accessToken ?? null);
  return result.user;
}

export async function authorizeGoogleSheetsToken(): Promise<string> {
  const result = await signInWithPopup(auth, googleProvider);
  const ok = await isAuthorizedAdminUser(result.user);
  if (!ok) {
    setCachedSheetsToken(null);
    await signOut(auth);
    throw new Error(
      `Akun Google (${result.user.email || 'tidak dikenal'}) tidak terdaftar sebagai Admin PKBM Muzakki.`
    );
  }
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Izin akses Google Sheets belum diberikan. Silakan setujui akses Google Sheets saat masuk.');
  }
  setCachedSheetsToken(credential.accessToken);
  return credential.accessToken;
}

export async function signOutAdmin(): Promise<void> {
  setCachedSheetsToken(null);
  await signOut(auth);
}
