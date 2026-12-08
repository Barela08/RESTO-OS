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
  signOut,
  onAuthStateChanged,
  sendEmailVerification,
  reload,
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

    const rawUser = userDocSnap.data() as FirestoreUser & { name?: string };
    const isDeactivated =
      rawUser.isActive === false ||
      rawUser.status === 'inactive' ||
      rawUser.status === 'deactivated';

    const defaultRestId =
      ((import.meta.env.VITE_DEFAULT_RESTAURANT_ID as string) || '').trim() || 'rest-001-main';
    const isPrivilegedAdminRole =
      rawUser.role === 'master_admin' || rawUser.role === 'owner' || rawUser.role === 'admin';
    const resolvedRestaurantId =
      (rawUser.restaurantId || '').trim() || (isPrivilegedAdminRole ? defaultRestId : '');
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
      role: rawUser.role,
      terminalId: rawUser.terminalId || undefined,
      terminalName: rawUser.terminalName || undefined,
      isActive: !isDeactivated,
      status: isDeactivated ? 'deactivated' : 'active',
      permissions:
        Array.isArray(rawUser.permissions) && rawUser.permissions.length > 0
          ? rawUser.permissions
          : getDefaultPermissionsForRole(rawUser.role),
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

    // Self-heal missing required metadata on manually created admin/owner docs (never touches role/isActive)
    if (
      isPrivilegedAdminRole &&
      (!rawUser.restaurantId || !rawUser.userId || !rawUser.fullName)
    ) {
      try {
        await setDoc(
          userDocRef,
          {
            userId: userDocSnap.id,
            uid: userDocSnap.id,
            restaurantId: profile.restaurantId,
            fullName: profile.fullName,
            displayName: profile.displayName,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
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
   * Check whether an active admin account already exists for this restaurant (Single Admin Policy)
   */
  public static async hasExistingAdminInFirestore(
    restaurantId: string,
    excludeUserId?: string
  ): Promise<boolean> {
    if (!db || !isFirebaseConfigured()) return false;
    try {
      const snap = await getDocs(
        query(
          collection(db, 'users'),
          where('restaurantId', '==', restaurantId),
          where('role', '==', 'admin')
        )
      );
      return snap.docs.some((d) => d.id !== excludeUserId);
    } catch {
      return false;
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
    customRoleId?: string;
    customRoleName?: string;
    terminalId?: string;
    terminalName?: string;
    permissions?: string[];
  }): Promise<{ userId: string; staffId: string }> {
    if (!db || !isFirebaseConfigured()) {
      throw new Error('Firebase must be configured to provision cross-device staff accounts.');
    }

    if (params.role === 'admin') {
      const adminExists = await this.hasExistingAdminInFirestore(params.restaurantId);
      if (adminExists) {
        throw new Error(
          'Single Admin Policy: An Admin account already exists for this restaurant. Only one Admin login is allowed — please create a Custom Role with tailored permissions instead.'
        );
      }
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

      const resolvedPermissions =
        Array.isArray(params.permissions) && params.permissions.length > 0
          ? params.permissions.slice(0, 50)
          : getDefaultPermissionsForRole(params.role);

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
        ...(params.customRoleId ? { customRoleId: params.customRoleId } : {}),
        ...(params.customRoleName ? { customRoleName: params.customRoleName } : {}),
        ...(params.terminalId ? { terminalId: params.terminalId } : {}),
        ...(params.terminalName ? { terminalName: params.terminalName } : {}),
        ...(params.role !== 'customer' ? { employeeId: employeeCode } : {}),
        isActive: true,
        status: 'active',
        permissions: resolvedPermissions,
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
          designation: params.customRoleName || params.designation || params.role.toUpperCase(),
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
   * Update role & granular permissions in Firestore users/{uid} and linked staff doc
   */
  public static async updateStaffRoleInFirestore(params: {
    restaurantId: string;
    userId: string;
    newRole: StaffRoleType;
    customRoleId?: string | null;
    customRoleName?: string | null;
    terminalId?: string | null;
    terminalName?: string | null;
    permissions?: string[];
  }): Promise<void> {
    if (!db) return;

    if (params.newRole === 'admin') {
      const adminExists = await this.hasExistingAdminInFirestore(params.restaurantId, params.userId);
      if (adminExists) {
        throw new Error(
          'Single Admin Policy: An Admin account already exists for this restaurant. Only one Admin login is permitted.'
        );
      }
    }

    try {
      const resolvedPermissions =
        Array.isArray(params.permissions) && params.permissions.length > 0
          ? params.permissions.slice(0, 50)
          : getDefaultPermissionsForRole(params.newRole);

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', params.userId), {
        role: params.newRole,
        customRoleId: params.customRoleId ?? null,
        customRoleName: params.customRoleName ?? null,
        ...(params.terminalId !== undefined ? { terminalId: params.terminalId } : {}),
        ...(params.terminalName !== undefined ? { terminalName: params.terminalName } : {}),
        permissions: resolvedPermissions,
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
            ...(params.customRoleName ? { designation: params.customRoleName } : {}),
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
   * Send Firebase verification email to the currently signed-in user
   */
  public static async sendVerificationEmailToCurrentUser(): Promise<{
    success: boolean;
    error?: string;
  }> {
    if (!auth?.currentUser) {
      return { success: false, error: 'No signed-in user available for email verification.' };
    }
    try {
      await sendEmailVerification(auth.currentUser);
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Failed to send verification email.',
      };
    }
  }

  /**
   * Force reload of the Firebase Auth user, refresh ID token claims, and re-resolve Firestore profile
   */
  public static async refreshCurrentUserTokenAndProfile(): Promise<{
    success: boolean;
    data?: StaffAuthResolution;
    token?: string;
    emailVerified?: boolean;
    error?: string;
  }> {
    if (!auth?.currentUser) {
      return { success: false, error: 'No signed-in Firebase user.' };
    }
    try {
      await reload(auth.currentUser);
      const token = await auth.currentUser.getIdToken(true);
      const resolution = await this.resolveFirebaseUserProfile(auth.currentUser);
      return {
        success: resolution.success,
        data: resolution.data,
        token,
        emailVerified: auth.currentUser.emailVerified,
        error: resolution.error,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Failed to refresh user token and profile.',
      };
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
