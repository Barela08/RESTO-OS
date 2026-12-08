// ====================================================================
// RESTO OS - Centralized Firebase Configuration & Modular SDK Services
// Loads live provisioned firebase-applet-config.json with env overrides
// and initializes Firestore against the exact provisioned database ID.
// ====================================================================

import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import { getDatabase, Database } from 'firebase/database';
import { getMessaging, Messaging, isSupported } from 'firebase/messaging';
import appletConfig from '../../firebase-applet-config.json';

export interface FirebaseConfigOptions {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  measurementId?: string;
  databaseURL?: string;
  firestoreDatabaseId?: string;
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

const isTestEnvironment =
  import.meta.env.MODE === 'test' ||
  (typeof process !== 'undefined' && Boolean(process.env?.VITEST));

const hasEmulatorHost =
  typeof process !== 'undefined' &&
  Boolean(process.env?.FIRESTORE_EMULATOR_HOST || process.env?.FIREBASE_DATABASE_EMULATOR_HOST);

const isPlaceholderValue = (val?: string): boolean => {
  if (!val) return true;
  const lower = val.trim().toLowerCase();
  return (
    !lower ||
    lower.includes('placeholder') ||
    lower.includes('your-') ||
    lower.includes('remixed-project-id') ||
    lower.includes('remixed-firestore-database-id')
  );
};

const pickConfig = (envValue: unknown, appletValue?: string): string => {
  const envStr = typeof envValue === 'string' ? envValue.trim() : '';
  if (envStr && !isPlaceholderValue(envStr)) return envStr;
  const appStr = typeof appletValue === 'string' ? appletValue.trim() : '';
  if (!isTestEnvironment && appStr && !isPlaceholderValue(appStr)) return appStr;
  return envStr || appStr;
};

const apiKey: string = pickConfig(import.meta.env.VITE_FIREBASE_API_KEY, appletConfig.apiKey);
const projectId: string = pickConfig(import.meta.env.VITE_FIREBASE_PROJECT_ID, appletConfig.projectId);
const authDomain: string = pickConfig(
  import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  appletConfig.authDomain || (projectId ? `${projectId}.firebaseapp.com` : '')
);
const storageBucket: string = pickConfig(
  import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  appletConfig.storageBucket || (projectId ? `${projectId}.firebasestorage.app` : '')
);
const messagingSenderId: string = pickConfig(
  import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appletConfig.messagingSenderId
);
const appId: string = pickConfig(import.meta.env.VITE_FIREBASE_APP_ID, appletConfig.appId);
const measurementId: string = pickConfig(
  import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  appletConfig.measurementId
);
const firestoreDatabaseId: string = pickConfig(
  import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID,
  appletConfig.firestoreDatabaseId
);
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
  firestoreDatabaseId: firestoreDatabaseId || undefined,
  vapidKey: vapidKey || undefined,
};

/**
 * Validates whether the minimum required Firebase configuration is present
 */
export const isFirebaseConfigured = (): boolean => {
  return (
    !isPlaceholderValue(apiKey) &&
    !isPlaceholderValue(projectId) &&
    !isPlaceholderValue(appId)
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

if (isFirebaseConfigured()) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig as Record<string, unknown>);
    if (!isTestEnvironment || hasEmulatorHost) {
      auth = getAuth(app);
      const targetDbId =
        firestoreDatabaseId && firestoreDatabaseId !== '(default)'
          ? firestoreDatabaseId
          : undefined;
      try {
        db =
          typeof window !== 'undefined' && typeof indexedDB !== 'undefined'
            ? initializeFirestore(
                app,
                {
                  localCache: persistentLocalCache({
                    tabManager: persistentMultipleTabManager(),
                  }),
                },
                targetDbId
              )
            : targetDbId
            ? getFirestore(app, targetDbId)
            : getFirestore(app);
      } catch {
        db = targetDbId ? getFirestore(app, targetDbId) : getFirestore(app);
      }

      if (explicitDatabaseUrl) {
        try {
          rtdb = getDatabase(app, explicitDatabaseUrl);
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
    '[Firebase] Configuration missing: ensure firebase-applet-config.json or VITE_FIREBASE_* variables are configured.'
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  options?: { rethrow?: boolean }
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
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  if (options?.rethrow) {
    throw new Error(JSON.stringify(errInfo));
  }
  return errInfo;
}

export async function testConnection(): Promise<{ ok: boolean; error?: string }> {
  if (!db) {
    return { ok: false, error: 'Firestore client is not initialized.' };
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { ok: false, error: 'Firestore client is offline or unreachable.' };
    }
    // permission-denied or not-found still confirms live server connectivity
    return { ok: true };
  }
}

// Validate Firestore connectivity once at browser startup
if (typeof window !== 'undefined' && !isTestEnvironment && db) {
  void testConnection();
}

export const getFirebaseRuntimeInfo = () => ({
  configured: isFirebaseConfigured(),
  projectId: firebaseConfig.projectId || null,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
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
