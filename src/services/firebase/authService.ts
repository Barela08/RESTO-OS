// ====================================================================
// RESTO OS - Firebase Authentication Service
// Supports Email/Password Auth, Firestore users/{uid} & staff/{staffId}
// resolution, live revocation monitoring, and secondary-app staff provisioning.
// ====================================================================

import { initializeApp, deleteApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  firebaseConfig,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType,
} from '../../lib/firebase';
import { FirestoreStaff, FirestoreUser } from '../../types/firestore';
import { StaffRoleType } from '../../types';
import { rtdbPresenceService } from './rtdbPresenceService';

export interface StaffAuthResolution {
  profile: FirestoreUser;
  staffId: string;
  staffDoc?: FirestoreStaff;
}

const BOOTSTRAP_MASTER_ADMIN_EMAILS = new Set([
  'hackifypro@gmail.com',
  'nbgamer126@gmail.com',
]);

const DEFAULT_ROLE_PERMISSIONS: Record<StaffRoleType | 'customer', string[]> = {
  master_admin: ['*'],
  owner: ['restaurant:*', 'staff:*', 'menu:*', 'tables:*', 'orders:*', 'billing:*', 'audit:read'],
  admin: ['restaurant:read', 'restaurant:update', 'staff:*', 'menu:*', 'tables:*', 'orders:*', 'billing:*'],
  counter: ['orders:read', 'orders:update', 'billing:*', 'tables:read', 'tables:update'],
  waiter: ['orders:read', 'orders:update', 'waiter_calls:*', 'tables:read', 'tables:update'],
  kitchen: ['orders:read', 'kitchen_tickets:*'],
  customer: ['menu:read', 'orders:create', 'orders:read_own', 'waiter_calls:create'],
};

export function getDefaultPermissionsForRole(role: StaffRoleType | 'customer'): string[] {
  return DEFAULT_ROLE_PERMISSIONS[role] || [];
}

export class FirebaseAuthService {
  /**
   * Resolve authoritative Firestore users/{uid} and linked staff/{staffId} doc.
   * Bootstraps users/{uid} ONLY for verified master admin emails; never fabricates
   * profiles for unauthorized accounts.
   */
  public static async resolveFirebaseUserProfile(
    fbUser: FirebaseUser
  ): Promise<{ success: boolean; data?: StaffAuthResolution; error?: string }> {
    if (!db) {
      return { success: false, error: 'Firestore is not initialized.' };
    }

    const userDocRef = doc(db, 'users', fbUser.uid);
    let userDocSnap;
    try {
      userDocSnap = await getDoc(userDocRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
      return {
        success: false,
        error: 'Unable to verify user permissions in Firestore.',
      };
    }

    if (!userDocSnap.exists()) {
      const normalizedEmail = (fbUser.email || '').trim().toLowerCase();
      if (fbUser.emailVerified && BOOTSTRAP_MASTER_ADMIN_EMAILS.has(normalizedEmail)) {
        const displayName = fbUser.displayName || 'Master Administrator';
        const username = normalizedEmail.split('@')[0] || 'master_admin';
        const defaultRestId =
          ((import.meta.env.VITE_DEFAULT_RESTAURANT_ID as string) || '').trim() || 'rest-001-main';

        try {
          await setDoc(userDocRef, {
            uid: fbUser.uid,
            userId: fbUser.uid,
            restaurantId: defaultRestId,
            email: normalizedEmail,
            username,
            fullName: displayName,
            displayName,
            role: 'master_admin',
            employeeId: 'EMP-MADMIN-01',
            isActive: true,
            status: 'active',
            permissions: getDefaultPermissionsForRole('master_admin'),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            lastLoginAt: serverTimestamp(),
          });
          userDocSnap = await getDoc(userDocRef);
        } catch (bootstrapErr) {
          handleFirestoreError(bootstrapErr, OperationType.CREATE, `users/${fbUser.uid}`);
          return {
            success: false,
            error: 'Failed to initialize master admin profile in Firestore.',
          };
        }
      }
    }

    if (!userDocSnap.exists()) {
      return {
        success: false,
        error: `Staff profile users/${fbUser.uid} is not configured in Firestore. Ask an Administrator to provision this account.`,
      };
    }

    const tokenResult = await fbUser.getIdTokenResult().catch(() => null);
    const tokenRole =
      typeof tokenResult?.claims?.role === 'string'
        ? (tokenResult.claims.role as StaffRoleType)
        : undefined;
    const tokenRestaurantId =
      typeof tokenResult?.claims?.restaurantId === 'string'
        ? tokenResult.claims.restaurantId.trim()
        : '';

    const rawUser = userDocSnap.data() as FirestoreUser & { name?: string };
    const effectiveRole = (rawUser.role || tokenRole || 'customer') as FirestoreUser['role'];
    const isDeactivated =
      rawUser.isActive === false ||
      rawUser.status === 'inactive' ||
      rawUser.status === 'deactivated';

    const defaultRestId =
      ((import.meta.env.VITE_DEFAULT_RESTAURANT_ID as string) || '').trim() || 'rest-001-main';
    const isPrivilegedAdminRole =
      effectiveRole === 'master_admin' || effectiveRole === 'owner' || effectiveRole === 'admin';
    const resolvedRestaurantId =
      (rawUser.restaurantId || '').trim() ||
      tokenRestaurantId ||
      (isPrivilegedAdminRole ? defaultRestId : '');
    const resolvedName =
      rawUser.fullName || rawUser.displayName || rawUser.name || fbUser.displayName || 'Staff Member';

    const profile: FirestoreUser = {
      ...rawUser,
      uid: rawUser.uid || userDocSnap.id,
      userId: userDocSnap.id,
      restaurantId: resolvedRestaurantId,
      email: rawUser.email || fbUser.email || '',
      username: rawUser.username || (fbUser.email ? fbUser.email.split('@')[0] : fbUser.uid),
      fullName: resolvedName,
      displayName: rawUser.displayName || resolvedName,
      role: effectiveRole,
      isActive: !isDeactivated,
      status: isDeactivated ? 'deactivated' : 'active',
      permissions:
        Array.isArray(rawUser.permissions) && rawUser.permissions.length > 0
          ? rawUser.permissions
          : getDefaultPermissionsForRole(effectiveRole),
    };

    if (!profile.restaurantId && profile.role !== 'master_admin') {
      return {
        success: false,
        error: 'Staff profile is missing restaurantId binding in Firestore.',
      };
    }

    if (!profile.isActive) {
      return {
        success: false,
        error: 'Account is deactivated. Please contact your restaurant administrator.',
      };
    }

    // Self-heal missing required metadata on manually created admin/owner docs without altering privilege fields
    const needsMetadataHeal =
      !rawUser.restaurantId ||
      !rawUser.userId ||
      !rawUser.fullName ||
      !rawUser.email ||
      (rawUser.isActive === undefined && effectiveRole === 'master_admin');

    if (isPrivilegedAdminRole && !isDeactivated && profile.email && needsMetadataHeal) {
      try {
        const healPayload: Record<string, any> = {
          userId: userDocSnap.id,
          uid: userDocSnap.id,
          restaurantId: profile.restaurantId,
          email: profile.email,
          fullName: profile.fullName,
          displayName: profile.displayName,
          updatedAt: serverTimestamp(),
        };
        if (rawUser.isActive === undefined && effectiveRole === 'master_admin') {
          healPayload.isActive = true;
          healPayload.status = 'active';
        }
        await setDoc(userDocRef, healPayload, { merge: true });
      } catch (healErr) {
        console.warn('[Firebase Auth] Non-fatal profile normalization warning:', healErr);
      }
    }

    // Verify parent restaurant is active if document exists (master_admin can always inspect)
    if (profile.restaurantId && profile.role !== 'master_admin') {
      try {
        const restSnap = await getDoc(doc(db, 'restaurants', profile.restaurantId));
        if (restSnap.exists() && restSnap.data()?.isActive === false) {
          return {
            success: false,
            error: 'This restaurant account is currently inactive.',
          };
        }
      } catch {
        // Non-fatal if restaurants doc is absent during bootstrap
      }
    }

    // Resolve staff/{staffId} binding via userId
    let staffId = '';
    let staffDoc: FirestoreStaff | undefined;
    if (profile.restaurantId) {
      try {
        const staffSnap = await getDocs(
          query(
            collection(db, 'staff'),
            where('restaurantId', '==', profile.restaurantId),
            where('userId', '==', fbUser.uid)
          )
        );
        if (!staffSnap.empty) {
          const d = staffSnap.docs[0];
          staffDoc = { ...(d.data() as FirestoreStaff), staffId: d.id };
          staffId = d.id;
        }
      } catch (err) {
        console.warn('[Firebase Auth] Staff membership lookup warning:', err);
      }
    }

    if (!staffId) {
      staffId = profile.employeeId || fbUser.uid;
    }

    // Update lastLoginAt best-effort
    updateDoc(userDocRef, {
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    return {
      success: true,
      data: {
        profile,
        staffId,
        staffDoc,
      },
    };
  }

  /**
   * Watch the signed-in user's Firestore users/{uid} document in real time so
   * account deactivation or role updates immediately propagate across devices.
   */
  public static subscribeToCurrentUserDoc(
    uid: string,
    onUpdate: (user: FirestoreUser | null) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !uid) return () => {};
    return onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        onUpdate({ ...(snap.data() as FirestoreUser), userId: snap.id, uid: snap.id });
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `users/${uid}`);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Authenticate staff with username or email against Firebase Auth
   * and read verified role & restaurantId from Firestore users/{uid} + staff.
   */
  public static async signInStaff(
    loginId: string,
    password: string
  ): Promise<{
    success: boolean;
    user?: FirebaseUser;
    profile?: FirestoreUser;
    staffId?: string;
    error?: string;
  }> {
    if (!auth || !isFirebaseConfigured()) {
      return { success: false, error: 'Firebase Auth is not configured' };
    }

    try {
      const cleanLogin = loginId.trim().toLowerCase();
      const candidateEmails = cleanLogin.includes('@')
        ? [cleanLogin]
        : [`${cleanLogin}@resto.os`, `${cleanLogin}@thegrandbistro.in`];

      let credential: Awaited<ReturnType<typeof signInWithEmailAndPassword>> | null = null;
      let lastAuthError: any = null;

      for (const emailCandidate of candidateEmails) {
        try {
          credential = await signInWithEmailAndPassword(auth, emailCandidate, password);
          break;
        } catch (err: any) {
          lastAuthError = err;
          if (
            err?.code !== 'auth/user-not-found' &&
            err?.code !== 'auth/invalid-credential'
          ) {
            throw err;
          }
        }
      }

      if (!credential) {
        throw lastAuthError || new Error('Invalid username or password.');
      }

      const fbUser = credential.user;
      const resolution = await this.resolveFirebaseUserProfile(fbUser);

      if (!resolution.success || !resolution.data) {
        await signOut(auth).catch(() => {});
        return {
          success: false,
          error: resolution.error || 'Failed to resolve staff membership in Firestore.',
        };
      }

      const { profile, staffId } = resolution.data;

      if (profile.restaurantId) {
        rtdbPresenceService.registerPresence(
          profile.restaurantId,
          staffId,
          profile.role as StaffRoleType,
          profile.fullName
        );
      }

      return {
        success: true,
        user: fbUser,
        profile,
        staffId,
      };
    } catch (err: any) {
      console.warn('[Firebase Auth] Sign in error:', err);
      let errorMsg = 'Invalid username or password.';
      if (
        err?.code === 'auth/user-not-found' ||
        err?.code === 'auth/wrong-password' ||
        err?.code === 'auth/invalid-credential'
      ) {
        errorMsg = 'Invalid username or password.';
      } else if (err?.code === 'auth/operation-not-allowed') {
        errorMsg =
          'Email/Password sign-in is not enabled in Firebase Console yet. Enable it under Authentication > Sign-in method.';
      } else if (err?.code === 'auth/too-many-requests') {
        errorMsg = 'Too many failed attempts. Account temporarily locked for 15 minutes.';
      } else if (err?.message) {
        errorMsg = err.message;
      }
      return {
        success: false,
        error: errorMsg,
      };
    }
  }

  /**
   * Provision a staff account using a temporary secondary Firebase App
   * so the signed-in Administrator stays authenticated while writing users/{uid} + staff/{staffId}.
   */
  public static async provisionStaffAccount(params: {
    restaurantId: string;
    fullName: string;
    username: string;
    email: string;
    password: string;
    role: StaffRoleType | 'customer';
    phone?: string;
    designation?: string;
    employeeCode?: string;
    shiftPreference?: 'morning' | 'evening' | 'night';
  }): Promise<{ userId: string; staffId: string }> {
    if (!db || !isFirebaseConfigured()) {
      throw new Error('Firebase must be configured to provision cross-device staff accounts.');
    }

    const cleanEmail = params.email.trim().toLowerCase();
    const cleanUsername = params.username.trim().toLowerCase();
    const appName = `staff-provisioner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let secondaryApp: FirebaseApp | null = null;

    try {
      secondaryApp = initializeApp(firebaseConfig as Record<string, unknown>, appName);
      const secondaryAuth = getAuth(secondaryApp);
      const userCred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, params.password);
      const uid = userCred.user.uid;
      await signOut(secondaryAuth).catch(() => {});

      const employeeCode =
        params.employeeCode ||
        `EMP-${params.role.toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
      const staffId =
        params.role === 'customer' ? uid : `st-${params.role.slice(0, 3)}-${uid.slice(0, 8)}`;

      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid), {
        uid,
        userId: uid,
        restaurantId: params.restaurantId,
        email: cleanEmail,
        username: cleanUsername,
        fullName: params.fullName.trim(),
        displayName: params.fullName.trim(),
        phone: params.phone?.trim() || '',
        role: params.role,
        ...(params.role !== 'customer' ? { employeeId: employeeCode } : {}),
        isActive: true,
        status: 'active',
        permissions: getDefaultPermissionsForRole(params.role),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (params.role === 'customer') {
        batch.set(doc(db, 'customers', uid), {
          customerId: uid,
          restaurantId: params.restaurantId,
          phone: params.phone?.trim() || '+91 98000 00009',
          fullName: params.fullName.trim(),
          email: cleanEmail,
          totalVisits: 0,
          totalSpend: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (params.role !== 'master_admin') {
        batch.set(doc(db, 'staff', staffId), {
          staffId,
          restaurantId: params.restaurantId,
          userId: uid,
          name: params.fullName.trim(),
          role: params.role,
          employeeCode,
          designation: params.designation || params.role.toUpperCase(),
          shiftPreference: params.shiftPreference || 'morning',
          isOnDuty: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      return { userId: uid, staffId };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'users');
      throw err;
    } finally {
      if (secondaryApp) {
        await deleteApp(secondaryApp).catch(() => {});
      }
    }
  }

  /**
   * Update role in Firestore users/{uid} and linked staff doc
   */
  public static async updateStaffRoleInFirestore(params: {
    restaurantId: string;
    userId: string;
    newRole: StaffRoleType;
  }): Promise<void> {
    if (!db) return;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', params.userId), {
        role: params.newRole,
        permissions: getDefaultPermissionsForRole(params.newRole),
        updatedAt: serverTimestamp(),
      });

      const staffSnap = await getDocs(
        query(
          collection(db, 'staff'),
          where('restaurantId', '==', params.restaurantId),
          where('userId', '==', params.userId)
        )
      );
      staffSnap.docs.forEach((d) => {
        if (params.newRole !== 'master_admin') {
          batch.update(d.ref, {
            role: params.newRole,
            updatedAt: serverTimestamp(),
          });
        }
      });

      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${params.userId}`);
      throw err;
    }
  }

  /**
   * Update active/deactivated status in Firestore users/{uid} and linked staff doc
   */
  public static async updateStaffStatusInFirestore(params: {
    restaurantId: string;
    userId: string;
    isActive: boolean;
  }): Promise<void> {
    if (!db) return;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', params.userId), {
        isActive: params.isActive,
        status: params.isActive ? 'active' : 'deactivated',
        updatedAt: serverTimestamp(),
      });

      const staffSnap = await getDocs(
        query(
          collection(db, 'staff'),
          where('restaurantId', '==', params.restaurantId),
          where('userId', '==', params.userId)
        )
      );
      staffSnap.docs.forEach((d) => {
        batch.update(d.ref, {
          isOnDuty: params.isActive,
          updatedAt: serverTimestamp(),
        });
      });

      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${params.userId}`);
      throw err;
    }
  }

  /**
   * Send Firebase email verification link to the currently signed-in user
   */
  public static async sendVerificationEmailToCurrentUser(): Promise<{
    success: boolean;
    alreadyVerified?: boolean;
    message: string;
  }> {
    if (!auth || !auth.currentUser) {
      return {
        success: false,
        message: 'No active Firebase session found. Sign in first to verify your email.',
      };
    }

    try {
      await auth.currentUser.reload().catch(() => {});
      if (auth.currentUser.emailVerified) {
        return {
          success: true,
          alreadyVerified: true,
          message: 'Your email address is already verified. Click Refresh Permissions to sync.',
        };
      }

      await sendEmailVerification(auth.currentUser);
      return {
        success: true,
        alreadyVerified: false,
        message: `Verification link sent to ${auth.currentUser.email || 'your email'}. Open the link, then click Refresh Permissions.`,
      };
    } catch (err: any) {
      if (err?.code === 'auth/too-many-requests') {
        return {
          success: false,
          message: 'Verification email was already requested recently. Check your inbox/spam folder or wait a minute before retrying.',
        };
      }
      return {
        success: false,
        message: err?.message || 'Failed to send verification email.',
      };
    }
  }

  /**
   * Reload Firebase Auth user, force-refresh ID token claims, and re-resolve Firestore profile
   */
  public static async refreshCurrentUserTokenAndProfile(): Promise<{
    success: boolean;
    emailVerified: boolean;
    token?: string;
    profile?: FirestoreUser;
    staffId?: string;
    message: string;
  }> {
    if (!auth || !auth.currentUser) {
      return {
        success: false,
        emailVerified: false,
        message: 'No active Firebase session found.',
      };
    }

    try {
      await auth.currentUser.reload();
      const token = await auth.currentUser.getIdToken(true);
      const emailVerified = Boolean(auth.currentUser.emailVerified);
      const resolution = await this.resolveFirebaseUserProfile(auth.currentUser);

      if (!resolution.success || !resolution.data) {
        return {
          success: false,
          emailVerified,
          token,
          message: resolution.error || 'Could not resolve Firestore user profile after refresh.',
        };
      }

      return {
        success: true,
        emailVerified,
        token,
        profile: resolution.data.profile,
        staffId: resolution.data.staffId,
        message: emailVerified
          ? 'Email verified and Firestore session permissions refreshed.'
          : 'Session token refreshed, but email is still unverified in Firebase Auth.',
      };
    } catch (err: any) {
      return {
        success: false,
        emailVerified: Boolean(auth.currentUser?.emailVerified),
        message: err?.message || 'Failed to refresh Firebase session.',
      };
    }
  }

  /**
   * Log out from Firebase Auth
   */
  public static async signOutStaff(): Promise<void> {
    if (auth) {
      try {
        await signOut(auth);
      } catch (err) {
        console.warn('[Firebase Auth] Sign out error:', err);
      }
    }
  }

  /**
   * Listen to Firebase Auth state changes
   */
  public static onAuthStateChanged(
    callback: (user: FirebaseUser | null) => void
  ): () => void {
    if (!auth) return () => {};
    return onAuthStateChanged(auth, callback);
  }
}
