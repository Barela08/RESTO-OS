// ====================================================================
// RESTO OS - Centralized Firebase Configuration & Modular SDK Services
// Spark (₹0 Tier) Compatible | Safe Singleton Initialization
// ====================================================================

import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import { getFirestore, Firestore, doc, getDocFromServer } from 'firebase/firestore';
import { getDatabase, Database } from 'firebase/database';
import { getMessaging, Messaging, isSupported } from 'firebase/messaging';

export interface FirebaseConfigOptions {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  measurementId?: string;
  databaseURL?: string;
  vapidKey?: string;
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
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
    isAnonymous?: boolean;
    tenantId?: string | null;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

// Read strictly from Vite import.meta.env (zero hardcoded legacy project fallbacks)
const apiKey: string = ((import.meta.env.VITE_FIREBASE_API_KEY as string) || '').trim();
const authDomain: string = ((import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string) || '').trim();
const projectId: string = ((import.meta.env.VITE_FIREBASE_PROJECT_ID as string) || '').trim();
const storageBucket: string = ((import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string) || '').trim();
const messagingSenderId: string = ((import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string) || '').trim();
const appId: string = ((import.meta.env.VITE_FIREBASE_APP_ID as string) || '').trim();
const measurementId: string = ((import.meta.env.VITE_FIREBASE_MEASUREMENT_ID as string) || '').trim();
const explicitDatabaseUrl: string = ((import.meta.env.VITE_FIREBASE_DATABASE_URL as string) || '').trim();
const databaseURL: string =
  explicitDatabaseUrl ||
  (projectId ? `https://${projectId}-default-rtdb.firebaseio.com` : '');
const vapidKey: string = ((import.meta.env.VITE_FIREBASE_VAPID_KEY as string) || '').trim();

export const firebaseConfig: FirebaseConfigOptions = {
  apiKey,
  authDomain: authDomain || (projectId ? `${projectId}.firebaseapp.com` : ''),
  projectId,
  storageBucket: storageBucket || (projectId ? `${projectId}.firebasestorage.app` : ''),
  messagingSenderId,
  appId,
  measurementId: measurementId || undefined,
  databaseURL: databaseURL || undefined,
  vapidKey: vapidKey || undefined,
};

/**
 * Validates whether the minimum required Firebase configuration is present
 */
export const isFirebaseConfigured = (): boolean => {
  return (
    !!apiKey &&
    !apiKey.includes('placeholder') &&
    !apiKey.includes('your-') &&
    !!projectId &&
    !projectId.includes('your-project') &&
    !projectId.includes('placeholder') &&
    !!appId &&
    !appId.includes('placeholder')
  );
};

export const getFirebaseConfig = () => ({
  ...firebaseConfig,
  hasExplicitDatabaseUrl: Boolean(explicitDatabaseUrl),
  isLive: isFirebaseConfigured(),
});

// Singleton instances
let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let rtdb: Database | null = null;
let messagingPromise: Promise<Messaging | null> | null = null;

const isTestEnvironment =
  import.meta.env.MODE === 'test' ||
  (typeof process !== 'undefined' && Boolean(process.env?.VITEST));
const hasEmulatorHost =
  typeof process !== 'undefined' &&
  Boolean(process.env?.FIRESTORE_EMULATOR_HOST || process.env?.FIREBASE_DATABASE_EMULATOR_HOST);

if (isFirebaseConfigured()) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig as Record<string, unknown>);
    if (!isTestEnvironment || hasEmulatorHost) {
      auth = getAuth(app);
      db = getFirestore(app);
      if (databaseURL) {
        try {
          rtdb = getDatabase(app, databaseURL);
        } catch (rtdbErr) {
          rtdb = null;
          console.warn('[Firebase RTDB] Optional Realtime Database skipped:', rtdbErr);
        }
      }
    }
  } catch (err) {
    console.warn('[Firebase] Initialization error:', err);
  }
} else if (typeof window !== 'undefined' && !isTestEnvironment) {
  console.warn(
    '[Firebase] Configuration missing: set VITE_FIREBASE_* environment variables for cross-device Firestore synchronization.'
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
  };
  console.error('[Firestore Error]', JSON.stringify(errInfo));
  return errInfo;
}

export async function testConnection(): Promise<{ ok: boolean; error?: string }> {
  if (!db) {
    return { ok: false, error: 'Firestore client is not initialized.' };
  }
  try {
    await getDocFromServer(doc(db, 'restaurants', '_healthcheck_'));
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      return { ok: false, error: 'Firestore client is offline or unreachable.' };
    }
    // permission-denied or not-found still confirms live server connectivity
    return { ok: true };
  }
}

export const getFirebaseRuntimeInfo = () => ({
  configured: isFirebaseConfigured(),
  projectId: firebaseConfig.projectId || null,
  authDomain: firebaseConfig.authDomain || null,
  hasDatabaseUrl: Boolean(explicitDatabaseUrl),
  hasAuth: Boolean(auth),
  hasFirestore: Boolean(db),
  hasRtdb: Boolean(rtdb),
  currentAuthUid: auth?.currentUser?.uid || null,
});

/**
 * Safe FCM Messaging instance resolver with browser support detection
 */
export const getFCM = async (): Promise<Messaging | null> => {
  if (!app) return null;
  if (typeof window === 'undefined') return null;

  if (!messagingPromise) {
    messagingPromise = isSupported()
      .then((supported) => {
        if (supported && app) {
          return getMessaging(app);
        }
        return null;
      })
      .catch((err) => {
        console.warn('[Firebase FCM] Not supported in this environment:', err);
        return null;
      });
  }

  return messagingPromise;
};

// Export services
export { app, auth, db, rtdb };
