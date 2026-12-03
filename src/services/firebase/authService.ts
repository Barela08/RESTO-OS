// ====================================================================
// RESTO OS - Firebase Authentication Service (Spark ₹0 Compatible)
// Email/Password Staff Auth, Firestore users/{uid} & staff/{staffId}
// resolution, and secondary-app staff provisioning
// ====================================================================

import { initializeApp, deleteApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, firebaseConfig, isFirebaseConfigured } from '../../lib/firebase';
import { FirestoreStaff, FirestoreUser } from '../../types/firestore';
import { StaffRoleType } from '../../types';
import { rtdbPresenceService } from './rtdbPresenceService';

export interface StaffAuthResolution {
  profile: FirestoreUser;
  staffId: string;
  staffDoc?: FirestoreStaff;
}

export class FirebaseAuthService {
  /**
   * Resolve authoritative Firestore users/{uid} and linked staff/{staffId} doc.
   * Never fabricates in-memory profiles when users/{uid} is missing.
   */
  public static async resolveFirebaseUserProfile(
    fbUser: FirebaseUser
  ): Promise<{ success: boolean; data?: StaffAuthResolution; error?: string }> {
    if (!db) {
      return { success: false, error: 'Firestore is not initialized.' };
    }

    const userDocRef = doc(db, 'users', fbUser.uid);
    const userDocSnap = await getDoc(userDocRef);

    if (!userDocSnap.exists()) {
      return {
        success: false,
        error: `Staff profile users/${fbUser.uid} is not configured in Firestore. Ask an Administrator to provision this account.`,
      };
    }

    const rawUser = userDocSnap.data() as FirestoreUser;
    const profile: FirestoreUser = {
      ...rawUser,
      userId: userDocSnap.id,
      restaurantId: rawUser.restaurantId || '',
      email: rawUser.email || fbUser.email || '',
      username: rawUser.username || (fbUser.email ? fbUser.email.split('@')[0] : fbUser.uid),
      fullName: rawUser.fullName || fbUser.displayName || 'Staff Member',
      role: rawUser.role,
      isActive: rawUser.isActive !== false,
    };

    if (!profile.restaurantId) {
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

    // Verify parent restaurant is active if document exists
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

    // Resolve staff/{staffId} binding via userId
    let staffId = '';
    let staffDoc: FirestoreStaff | undefined;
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

      // Register presence on Realtime Database (optional non-blocking layer)
      rtdbPresenceService.registerPresence(
        profile.restaurantId,
        staffId,
        profile.role as StaffRoleType,
        profile.fullName
      );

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
   * Spark-compatible staff provisioning using a temporary secondary Firebase App
   * so the signed-in Administrator stays authenticated while creating another staff account
   * and atomically writing users/{uid} + staff/{staffId}.
   */
  public static async provisionStaffAccount(params: {
    restaurantId: string;
    fullName: string;
    username: string;
    email: string;
    password: string;
    role: StaffRoleType;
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
      const staffId = `st-${params.role.slice(0, 3)}-${uid.slice(0, 8)}`;

      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid), {
        userId: uid,
        restaurantId: params.restaurantId,
        email: cleanEmail,
        username: cleanUsername,
        fullName: params.fullName.trim(),
        phone: params.phone?.trim() || '',
        role: params.role,
        employeeId: employeeCode,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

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

      await batch.commit();
      return { userId: uid, staffId };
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

    const batch = writeBatch(db);
    batch.update(doc(db, 'users', params.userId), {
      role: params.newRole,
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
        role: params.newRole,
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();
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

    const batch = writeBatch(db);
    batch.update(doc(db, 'users', params.userId), {
      isActive: params.isActive,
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
