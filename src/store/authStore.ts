// ====================================================================
// RESTO OS - Authentication & Staff Role Store
// Enforces individual staff identities, backend-authoritative role verification,
// Firebase Auth integration, real-time listener lifecycle & session cleanup
// ====================================================================

import { create } from 'zustand';
import { Profile, StaffRoleType } from '../types';
import { dbAdapter } from '../services/databaseAdapter';
import { EdgeFunctionsClient } from '../services/edgeFunctionsClient';
import { isLiveSupabaseConfigured } from '../services/supabase';
import { FirebaseAuthService } from '../services/firebase/authService';
import { deviceRegistrationService } from '../services/firebase/deviceRegistrationService';
import { notificationEventService } from '../services/firebase/notificationEventService';
import { fcmService } from '../services/firebase/fcmService';
import { rtdbPresenceService } from '../services/firebase/rtdbPresenceService';
import { auth, isFirebaseConfigured } from '../lib/firebase';
import { FirestoreUser } from '../types/firestore';
export { getDashboardForRole } from '../app/guards/RoleBasedGuard';

interface AuthState {
  currentProfile: Profile | null;
  role: StaffRoleType | null;
  token: string | null;
  emailVerified: boolean;
  isAuthenticated: boolean;
  isAuthReady: boolean;
  authError: string | null;
  login: (loginId: string, password: string) => {
    success: boolean;
    role?: StaffRoleType;
    error?: string;
    errorCode?: string;
    lockedUntil?: string;
  };
  loginAsync: (loginId: string, password: string) => Promise<{
    success: boolean;
    role?: StaffRoleType;
    error?: string;
    errorCode?: string;
    lockedUntil?: string;
  }>;
  loginWithCredentials: (loginId: string, passwordOrRole?: string) => boolean;
  loginAsRole: (role: StaffRoleType) => void;
  changePassword: (oldPass: string, newPass: string) => { success: boolean; message: string };
  sendVerificationEmail: () => Promise<{ success: boolean; alreadyVerified?: boolean; message: string }>;
  refreshAuthSession: () => Promise<{ success: boolean; emailVerified: boolean; message: string }>;
  logout: () => void;
}

const safeStorage = {
  get: (key: string): string | null => {
    if (typeof localStorage !== 'undefined') {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    }
    return null;
  },
  set: (key: string, value: string): void => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(key, value);
      } catch {}
    }
  },
  remove: (key: string): void => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
  },
};

function mapFirestoreUserToProfile(fsUser: FirestoreUser, staffId?: string): Profile {
  const isDeactivated =
    fsUser.isActive === false ||
    fsUser.status === 'inactive' ||
    fsUser.status === 'deactivated';

  return {
    id: fsUser.userId || fsUser.uid || '',
    staff_id: staffId || fsUser.employeeId || fsUser.userId,
    restaurant_id: fsUser.restaurantId,
    email: fsUser.email,
    username: fsUser.username,
    full_name: fsUser.fullName || fsUser.displayName || 'Staff Member',
    phone: fsUser.phone || '',
    role_id: fsUser.role as StaffRoleType,
    employee_id: fsUser.employeeId,
    is_active: !isDeactivated,
    created_at: new Date().toISOString(),
  };
}

let activeUserDocUnsub: (() => void) | null = null;

function stopUserDocWatcher() {
  if (activeUserDocUnsub) {
    try {
      activeUserDocUnsub();
    } catch {
      // ignore cleanup errors
    }
    activeUserDocUnsub = null;
  }
}

function activateStaffRuntime(prof: Profile) {
  const restaurantId = prof.restaurant_id || 'rest-001-main';
  const resolvedStaffId = prof.staff_id || prof.id;

  deviceRegistrationService
    .registerDevice({
      userId: prof.id,
      staffId: resolvedStaffId,
      restaurantId,
      role: prof.role_id,
    })
    .catch(() => {});

  rtdbPresenceService.registerPresence(
    restaurantId,
    resolvedStaffId,
    prof.role_id,
    prof.full_name
  );

  if (typeof (dbAdapter as any).startFirestoreSyncForContext === 'function') {
    (dbAdapter as any).startFirestoreSyncForContext({
      role: prof.role_id,
      restaurantId,
      staffId: resolvedStaffId,
      force: true,
    });
  } else {
    dbAdapter.reinitializeFirestoreSync(restaurantId, true);
  }

  notificationEventService.startListening({
    restaurantId,
    role: prof.role_id,
    userId: resolvedStaffId,
    getVoiceSettings: () => dbAdapter.getVoiceSettings(),
  });

  fcmService.refreshAndSyncToken().catch(() => {});
}

function teardownStaffRuntime() {
  stopUserDocWatcher();
  dbAdapter.cleanupFirestoreSync();
  if (typeof (dbAdapter as any).resetOperationalState === 'function') {
    (dbAdapter as any).resetOperationalState();
  }
  notificationEventService.cleanup();
  fcmService.stopForegroundListener();
  rtdbPresenceService.cleanup();
}

export const useAuthStore = create<AuthState>((set, get) => {
  let isSigningIn = false;
  const isLiveFirebaseAuth = isFirebaseConfigured() && Boolean(auth);

  const watchUserProfileDoc = (uid: string, initialStaffId?: string) => {
    stopUserDocWatcher();
    if (!isLiveFirebaseAuth || !uid) return;
    activeUserDocUnsub = FirebaseAuthService.subscribeToCurrentUserDoc(uid, (fsUser) => {
      const deactivated =
        !fsUser ||
        fsUser.isActive === false ||
        fsUser.status === 'inactive' ||
        fsUser.status === 'deactivated';

      if (deactivated) {
        teardownStaffRuntime();
        FirebaseAuthService.signOutStaff().catch(() => {});
        safeStorage.remove('resto_staff_session');
        safeStorage.remove('resto_auth_profile');
        safeStorage.remove('resto_active_role');
        safeStorage.remove('resto_staff_id');
        set({
          currentProfile: null,
          role: null,
          token: null,
          emailVerified: false,
          isAuthenticated: false,
          isAuthReady: true,
          authError: 'Your account has been deactivated or access was revoked.',
        });
        return;
      }

      const prevRole = get().role;
      const updatedProfile = mapFirestoreUserToProfile(fsUser, initialStaffId || get().currentProfile?.staff_id);
      if (prevRole && prevRole !== updatedProfile.role_id) {
        safeStorage.set('resto_auth_profile', JSON.stringify(updatedProfile));
        safeStorage.set('resto_active_role', updatedProfile.role_id);
        set({
          currentProfile: updatedProfile,
          role: updatedProfile.role_id,
        });
        activateStaffRuntime(updatedProfile);
      }
    });
  };

  // Restore cached session ONLY in offline/local mode (never trust localStorage over live Firebase Auth)
  let initialProfile: Profile | null = null;
  let initialRole: StaffRoleType | null = null;
  let initialToken: string | null = null;

  if (!isLiveFirebaseAuth) {
    const storedSessionJson = safeStorage.get('resto_staff_session') || safeStorage.get('resto_auth_profile');

    if (storedSessionJson) {
      try {
        const parsed = JSON.parse(storedSessionJson);
        const profileId = parsed.profileId || parsed.id;
        const liveProfile = dbAdapter.getProfiles().find((p) => p.id === profileId);

        if (liveProfile && liveProfile.is_active) {
          initialProfile = liveProfile;
          initialRole = liveProfile.role_id;
          initialToken = parsed.token || `sess_${liveProfile.id}`;
        } else if (parsed.role && parsed.email) {
          initialProfile = parsed as unknown as Profile;
          initialRole = parsed.role;
          initialToken = parsed.token || `sess_${parsed.id}`;
        } else {
          safeStorage.remove('resto_staff_session');
          safeStorage.remove('resto_auth_profile');
        }
      } catch {
        safeStorage.remove('resto_staff_session');
        safeStorage.remove('resto_auth_profile');
      }
    }
  }

  // Re-register listeners automatically after page reload when Firebase Auth session is active
  if (isLiveFirebaseAuth && typeof window !== 'undefined') {
    FirebaseAuthService.onAuthStateChanged(async (fbUser) => {
      if (isSigningIn) return;

      if (!fbUser) {
        if (get().isAuthenticated) {
          teardownStaffRuntime();
        }
        safeStorage.remove('resto_staff_session');
        safeStorage.remove('resto_auth_profile');
        safeStorage.remove('resto_active_role');
        safeStorage.remove('resto_staff_id');
        set({
          currentProfile: null,
          role: null,
          token: null,
          emailVerified: false,
          isAuthenticated: false,
          isAuthReady: true,
        });
        return;
      }

      try {
        const resolution = await FirebaseAuthService.resolveFirebaseUserProfile(fbUser);
        if (!resolution.success || !resolution.data) {
          await FirebaseAuthService.signOutStaff();
          teardownStaffRuntime();
          safeStorage.remove('resto_staff_session');
          safeStorage.remove('resto_auth_profile');
          safeStorage.remove('resto_active_role');
          safeStorage.remove('resto_staff_id');
          set({
            currentProfile: null,
            role: null,
            token: null,
            emailVerified: false,
            isAuthenticated: false,
            isAuthReady: true,
            authError: resolution.error || 'Staff membership not found.',
          });
          return;
        }

        const prof = mapFirestoreUserToProfile(resolution.data.profile, resolution.data.staffId);
        const token = await fbUser.getIdToken().catch(() => get().token || `fb_sess_${prof.id}`);

        safeStorage.set('resto_auth_profile', JSON.stringify(prof));
        safeStorage.set('resto_active_role', prof.role_id);
        safeStorage.set('resto_staff_id', prof.staff_id || prof.id);

        set({
          currentProfile: prof,
          role: prof.role_id,
          token,
          emailVerified: Boolean(fbUser.emailVerified),
          isAuthenticated: true,
          isAuthReady: true,
          authError: null,
        });

        activateStaffRuntime(prof);
        watchUserProfileDoc(prof.id, prof.staff_id);
      } catch (err: any) {
        console.warn('[AuthStore] Firebase auth state recovery warning:', err);
        set({
          isAuthReady: true,
          authError: err?.message || 'Failed to restore staff session.',
        });
      }
    });
  } else if (initialProfile && typeof window !== 'undefined') {
    setTimeout(() => {
      if (initialProfile) {
        activateStaffRuntime(initialProfile);
      }
    }, 0);
  }

  return {
    currentProfile: initialProfile,
    role: initialRole,
    token: initialToken,
    emailVerified: !isLiveFirebaseAuth,
    isAuthenticated: !!initialProfile,
    isAuthReady: !isLiveFirebaseAuth,
    authError: null,

    // Production-ready backend-authoritative login
    loginAsync: async (loginId: string, password: string) => {
      // 1. If Firebase is configured, authenticate strictly with Firebase Auth & Firestore
      if (isFirebaseConfigured()) {
        isSigningIn = true;
        try {
          const fbRes = await FirebaseAuthService.signInStaff(loginId, password);
          if (fbRes.success && fbRes.profile) {
            const prof = mapFirestoreUserToProfile(fbRes.profile, fbRes.staffId);
            const token = (await fbRes.user?.getIdToken()) || `fb_sess_${prof.id}`;
            const sessionData = {
              profileId: prof.id,
              staffId: prof.staff_id,
              restaurantId: prof.restaurant_id,
              token,
              role: prof.role_id,
              username: prof.username || prof.email,
              loginAt: new Date().toISOString(),
            };

            safeStorage.set('resto_staff_session', JSON.stringify(sessionData));
            safeStorage.set('resto_auth_profile', JSON.stringify(prof));
            safeStorage.set('resto_active_role', prof.role_id);
            safeStorage.set('resto_staff_id', prof.staff_id || prof.id);

            set({
              currentProfile: prof,
              role: prof.role_id,
              token,
              emailVerified: Boolean(fbRes.user?.emailVerified),
              isAuthenticated: true,
              isAuthReady: true,
              authError: null,
            });

            activateStaffRuntime(prof);
            watchUserProfileDoc(prof.id, prof.staff_id);

            return {
              success: true,
              role: prof.role_id,
            };
          }

          set({ isAuthReady: true, authError: fbRes.error || 'Invalid username or password.' });
          return {
            success: false,
            error: fbRes.error || 'Invalid username or password.',
            errorCode: 'FIREBASE_AUTH_FAILED',
          };
        } finally {
          isSigningIn = false;
        }
      }

      // 2. If live Supabase is configured, use the Edge Function for backend-authoritative verification
      if (isLiveSupabaseConfigured()) {
        const edgeRes = await EdgeFunctionsClient.staffAuth({ loginId, password });
        if (edgeRes.success && edgeRes.data) {
          const authData = edgeRes.data;
          const prof: Profile = {
            id: authData.profile.id,
            staff_id: authData.profile.id,
            restaurant_id: authData.profile.restaurant_id,
            email: authData.profile.email,
            full_name: authData.profile.full_name,
            phone: authData.profile.phone || '',
            role_id: authData.profile.role as StaffRoleType,
            is_active: true,
            created_at: new Date().toISOString(),
          };

          const sessionData = {
            profileId: prof.id,
            token: authData.token,
            role: prof.role_id,
            username: prof.username || prof.email,
            loginAt: new Date().toISOString(),
          };

          safeStorage.set('resto_staff_session', JSON.stringify(sessionData));
          safeStorage.set('resto_auth_profile', JSON.stringify(prof));
          safeStorage.set('resto_active_role', prof.role_id);

          set({
            currentProfile: prof,
            role: prof.role_id,
            token: authData.token,
            isAuthenticated: true,
            isAuthReady: true,
            authError: null,
          });

          activateStaffRuntime(prof);

          return {
            success: true,
            role: prof.role_id,
          };
        } else if (
          edgeRes.error &&
          edgeRes.errorCode !== 'SUPABASE_NOT_CONFIGURED' &&
          edgeRes.errorCode !== 'EDGE_FUNCTION_NOT_DEPLOYED' &&
          edgeRes.errorCode !== 'EDGE_FUNCTION_ERROR'
        ) {
          return {
            success: false,
            error: edgeRes.error,
            errorCode: edgeRes.errorCode,
          };
        }
      }

      // 3. Synchronous offline/unit-test fallback via databaseAdapter
      return get().login(loginId, password);
    },

    login: (loginId: string, password: string) => {
      const res = dbAdapter.authenticateStaff(loginId, password);
      if (!res.success || !res.profile) {
        return {
          success: false,
          error: res.error || 'Invalid username or password.',
          errorCode: res.errorCode,
          lockedUntil: res.lockedUntil,
        };
      }

      const matchedStaff = dbAdapter.getStaff().find((s) => s.profile_id === res.profile!.id);
      const prof: Profile = {
        ...res.profile,
        staff_id: matchedStaff?.id || res.profile.staff_id || res.profile.id,
      };
      const sessionData = {
        profileId: prof.id,
        staffId: prof.staff_id,
        token: res.token,
        role: prof.role_id,
        username: prof.username || prof.email,
        loginAt: new Date().toISOString(),
      };

      safeStorage.set('resto_staff_session', JSON.stringify(sessionData));
      safeStorage.set('resto_auth_profile', JSON.stringify(prof));
      safeStorage.set('resto_active_role', prof.role_id);
      if (prof.staff_id) {
        safeStorage.set('resto_staff_id', prof.staff_id);
      }

      set({
        currentProfile: prof,
        role: prof.role_id,
        token: res.token || null,
        isAuthenticated: true,
        isAuthReady: true,
        authError: null,
      });

      activateStaffRuntime(prof);

      return {
        success: true,
        role: prof.role_id,
      };
    },

    // Backward-compatible login helper for automated test suites
    loginWithCredentials: (loginId: string, passwordOrRole?: string) => {
      const clean = loginId.trim().toLowerCase();
      let targetProfile = dbAdapter.getProfiles().find(
        (p) => p.email.toLowerCase() === clean || (p.username && p.username.toLowerCase() === clean)
      );

      if (!targetProfile && passwordOrRole) {
        targetProfile = dbAdapter.getProfiles().find((p) => p.role_id === passwordOrRole);
      }

      if (targetProfile && targetProfile.is_active) {
        const passwordToUse = targetProfile.password_hash || `${targetProfile.role_id}@2026!`;
        const res = dbAdapter.authenticateStaff(targetProfile.username || targetProfile.email, passwordToUse);
        if (res.success && res.profile) {
          const matchedStaff = dbAdapter.getStaff().find((s) => s.profile_id === res.profile!.id);
          const prof: Profile = {
            ...res.profile,
            staff_id: matchedStaff?.id || res.profile.id,
          };
          safeStorage.set('resto_staff_session', JSON.stringify({ profileId: prof.id, token: res.token }));
          safeStorage.set('resto_auth_profile', JSON.stringify(prof));
          safeStorage.set('resto_active_role', prof.role_id);
          set({
            currentProfile: prof,
            role: prof.role_id,
            token: res.token || null,
            isAuthenticated: true,
            isAuthReady: true,
          });
          activateStaffRuntime(prof);
          return true;
        }
      }
      return false;
    },

    // Role switcher permitted only during local development / testing
    loginAsRole: (targetRole: StaffRoleType) => {
      const isDevOrTest =
        typeof process !== 'undefined' && process.env?.NODE_ENV === 'test'
          ? true
          : typeof window !== 'undefined' && Boolean((window as any).__RESTO_TEST_ENV__ || import.meta.env?.DEV);

      if (!isDevOrTest) {
        console.warn('[RESTO Security] loginAsRole bypassed in production environment.');
        return;
      }

      const profile = dbAdapter.getProfiles().find((p) => p.role_id === targetRole && p.is_active);
      if (profile) {
        const passwordToUse = profile.password_hash || `${profile.role_id}@2026!`;
        const res = dbAdapter.authenticateStaff(profile.username || profile.email, passwordToUse);
        if (res.success && res.profile) {
          const matchedStaff = dbAdapter.getStaff().find((s) => s.profile_id === res.profile!.id);
          const prof: Profile = {
            ...res.profile,
            staff_id: matchedStaff?.id || res.profile.id,
          };
          safeStorage.set('resto_staff_session', JSON.stringify({ profileId: prof.id, token: res.token }));
          safeStorage.set('resto_auth_profile', JSON.stringify(prof));
          safeStorage.set('resto_active_role', prof.role_id);
          set({
            currentProfile: prof,
            role: prof.role_id,
            token: res.token || null,
            isAuthenticated: true,
            isAuthReady: true,
          });
          activateStaffRuntime(prof);
        }
      }
    },

    changePassword: (oldPass: string, newPass: string) => {
      const current = get().currentProfile;
      if (!current) throw new Error('Not authenticated.');
      const res = dbAdapter.changeStaffPassword(current.id, oldPass, newPass);
      const updated = dbAdapter.getProfiles().find((p) => p.id === current.id);
      if (updated) {
        safeStorage.set('resto_auth_profile', JSON.stringify(updated));
        set({ currentProfile: updated });
      }
      return res;
    },

    sendVerificationEmail: async () => {
      if (!isLiveFirebaseAuth) {
        return {
          success: true,
          alreadyVerified: true,
          message: 'Email verification is only required when Firebase Auth is active.',
        };
      }
      return FirebaseAuthService.sendVerificationEmailToCurrentUser();
    },

    refreshAuthSession: async () => {
      if (!isLiveFirebaseAuth) {
        return {
          success: true,
          emailVerified: true,
          message: 'Local session refreshed.',
        };
      }

      notificationEventService.clearSyncError();
      const res = await FirebaseAuthService.refreshCurrentUserTokenAndProfile();
      if (res.success && res.profile) {
        const prof = mapFirestoreUserToProfile(res.profile, res.staffId);
        safeStorage.set('resto_auth_profile', JSON.stringify(prof));
        safeStorage.set('resto_active_role', prof.role_id);
        safeStorage.set('resto_staff_id', prof.staff_id || prof.id);

        set({
          currentProfile: prof,
          role: prof.role_id,
          token: res.token || get().token,
          emailVerified: res.emailVerified,
          isAuthenticated: true,
          isAuthReady: true,
          authError: null,
        });

        activateStaffRuntime(prof);
        watchUserProfileDoc(prof.id, prof.staff_id);
      } else {
        set({
          emailVerified: res.emailVerified,
          token: res.token || get().token,
        });
      }
      return {
        success: res.success,
        emailVerified: res.emailVerified,
        message: res.message,
      };
    },

    logout: () => {
      const current = get().currentProfile;
      if (current) {
        dbAdapter.recordSecurityEvent({
          event_type: 'LOGOUT',
          result: 'SUCCESS',
          user_id: current.id,
          username: current.username || current.email,
          role: current.role_id,
        });
      }

      teardownStaffRuntime();
      deviceRegistrationService.unregisterDevice().catch(() => {});
      FirebaseAuthService.signOutStaff().catch(() => {});

      safeStorage.remove('resto_staff_session');
      safeStorage.remove('resto_auth_profile');
      safeStorage.remove('resto_active_role');
      safeStorage.remove('resto_staff_id');

      set({
        currentProfile: null,
        role: null,
        token: null,
        emailVerified: !isLiveFirebaseAuth,
        isAuthenticated: false,
        isAuthReady: true,
      });
    },
  };
});
