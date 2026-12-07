// ====================================================================
// RESTO OS - Customer Table Session Store
// Enforces cryptographic verification and Firestore-backed table sessions
// ====================================================================

import { create } from 'zustand';
import { RestaurantTable, TableSession } from '../types';
import { dbAdapter } from '../services/databaseAdapter';
import { EdgeFunctionsClient } from '../services/edgeFunctionsClient';
import { isLiveSupabaseConfigured } from '../services/supabase';
import { isFirebaseConfigured } from '../lib/firebase';
import { TableRepository } from '../services/firebase/tableRepository';
import { notificationEventService } from '../services/firebase/notificationEventService';
import { deviceRegistrationService } from '../services/firebase/deviceRegistrationService';
import { abuseProtectionService } from '../services/abuseProtectionService';
import { qrScanAnalyticsService } from '../services/qrScanAnalyticsService';

interface SessionState {
  currentSession: TableSession | null;
  table: RestaurantTable | null;
  isVerified: boolean;
  qrTokenHash: string | null;
  isRepeatScanPending: boolean;
  repeatRequestId: string | null;
  customerName: string;
  customerPhone: string;
  setCustomerInfo: (name: string, phone: string) => void;
  verifyAndSetToken: (
    tokenHash: string,
    expected?: { restaurantId?: string; tableId?: string }
  ) => {
    valid: boolean;
    errorCode?: string;
    message: string;
    isRepeatScan?: boolean;
  };
  verifyAndSetTokenAsync: (
    tokenHash: string,
    expected?: { restaurantId?: string; tableId?: string }
  ) => Promise<{
    valid: boolean;
    errorCode?: string;
    message: string;
    isRepeatScan?: boolean;
  }>;
  clearSession: () => void;
}

const safeSessionStorage = {
  get: (key: string): string | null => {
    if (typeof window !== 'undefined' && typeof sessionStorage !== 'undefined') {
      try { return sessionStorage.getItem(key); } catch { return null; }
    }
    return null;
  },
  set: (key: string, value: string): void => {
    if (typeof window !== 'undefined' && typeof sessionStorage !== 'undefined') {
      try { sessionStorage.setItem(key, value); } catch {}
    }
  },
  remove: (key: string): void => {
    if (typeof window !== 'undefined' && typeof sessionStorage !== 'undefined') {
      try { sessionStorage.removeItem(key); } catch {}
    }
  },
};

export const useSessionStore = create<SessionState>((set, get) => {
  let activeSessionUnsub: (() => void) | null = null;

  const activateCustomerSessionRuntime = (table: RestaurantTable, session: TableSession) => {
    dbAdapter.registerExternalSession(table, session);

    if (activeSessionUnsub) {
      activeSessionUnsub();
      activeSessionUnsub = null;
    }

    if (isFirebaseConfigured()) {
      const restaurantId = table.restaurant_id || 'rest-001-main';
      dbAdapter.startFirestoreSyncForContext({
        role: 'customer',
        restaurantId,
        tableSessionId: session.id,
        force: true,
      });

      // Customer listens silently (notificationEventService strictly disables bells & vibration for 'customer')
      notificationEventService.startListening({
        restaurantId,
        role: 'customer',
        tableSessionId: session.id,
      });

      deviceRegistrationService
        .registerDevice({
          userId: session.id,
          restaurantId,
          role: 'customer',
          fcmToken: null,
        })
        .catch(() => {});

      activeSessionUnsub = TableRepository.subscribeToTableSession(
        session.id,
        (fsSession) => {
          if (!fsSession || fsSession.status === 'COMPLETED' || fsSession.status === 'CLOSED') {
            set((state) => ({
              currentSession: state.currentSession
                ? { ...state.currentSession, status: 'COMPLETED' }
                : null,
            }));
          }
        },
        (err) => {
          notificationEventService.reportSyncError('subscribeToTableSession', err);
        }
      );
    }
  };

  // Check if session token stored in sessionStorage
  const savedSessionToken = safeSessionStorage.get('resto_customer_session');
  let restoredSession: TableSession | null = null;
  let restoredTable: RestaurantTable | null = null;

  if (savedSessionToken) {
    try {
      const parsed = JSON.parse(savedSessionToken);
      const liveSession = dbAdapter.getSessions().find(s => s.id === parsed.id && s.status === 'ACTIVE');
      if (liveSession) {
        restoredSession = liveSession;
        restoredTable = dbAdapter.getTables().find(t => t.id === liveSession.table_id) || null;
      } else if (parsed.id && parsed.session_token) {
        restoredSession = parsed as TableSession;
        restoredTable = dbAdapter.getTables().find(t => t.id === parsed.table_id) || parsed.table || null;
      }
    } catch {
      // Ignored
    }
  }

  if (restoredSession && restoredTable && typeof window !== 'undefined') {
    const s = restoredSession;
    const t = restoredTable;
    setTimeout(async () => {
      if (isFirebaseConfigured()) {
        try {
          const remote = await TableRepository.getTableSession(s.id);
          if (!remote || remote.status === 'COMPLETED' || remote.status === 'CLOSED') {
            get().clearSession();
            return;
          }
        } catch {
          // If session validation fails temporarily, still allow subscription check
        }
      }
      if (get().currentSession?.id === s.id) {
        activateCustomerSessionRuntime(t, s);
      }
    }, 0);
  }

  return {
    currentSession: restoredSession,
    table: restoredTable,
    isVerified: !!restoredSession,
    qrTokenHash: null,
    isRepeatScanPending: false,
    repeatRequestId: null,
    customerName: restoredSession?.customer_name || '',
    customerPhone: restoredSession?.customer_phone || '',

    setCustomerInfo: (name: string, phone: string) => {
      set({ customerName: name, customerPhone: phone });
      const current = get().currentSession;
      if (current) {
        current.customer_name = name;
        current.customer_phone = phone;
      }
    },

    // Production-ready server-side async verification (Firestore primary)
    verifyAndSetTokenAsync: async (
      tokenHash: string,
      expected?: { restaurantId?: string; tableId?: string }
    ) => {
      if (isFirebaseConfigured()) {
        const fbRes = await TableRepository.verifyQRToken(tokenHash, expected);
        if (fbRes.valid && fbRes.table && fbRes.session) {
          const ft = fbRes.table;
          const fs = fbRes.session;

          const liveTable: RestaurantTable = {
            id: ft.tableId,
            restaurant_id: ft.restaurantId,
            table_number: ft.tableNumber,
            seating_capacity: ft.seatingCapacity || 4,
            floor_area: ft.floorArea || 'MAIN_FLOOR',
            status: (ft.status as any) || 'AVAILABLE',
            current_waiter_id: ft.currentWaiterId || undefined,
            is_active: ft.isActive !== false,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };

          const deviceId = abuseProtectionService.getOrCreateAppDeviceId();
          await abuseProtectionService
            .fetchRemoteRestrictionForCustomer(liveTable.restaurant_id, deviceId)
            .catch(() => null);
          const restriction = abuseProtectionService.getActiveRestriction(liveTable.restaurant_id, deviceId);

          qrScanAnalyticsService
            .recordScan({
              restaurantId: liveTable.restaurant_id,
              tableId: liveTable.id,
              tableNumber: liveTable.table_number,
              floorArea: liveTable.floor_area,
              tokenHash,
              deviceId,
              status: restriction.blocked
                ? 'BLOCKED'
                : restriction.temporarilyRestricted
                ? 'SUSPENDED'
                : 'ALLOWED',
            })
            .catch(() => {});

          if (restriction.blocked || restriction.temporarilyRestricted) {
            return {
              valid: false,
              errorCode: restriction.blocked ? 'DEVICE_BLOCKED' : 'DEVICE_SUSPENDED',
              message:
                restriction.message ||
                'This device has been suspended or blocked from ordering at this restaurant. Please speak with staff at the counter.',
            };
          }

          if (liveTable.status === 'CLEANING') {
            return {
              valid: false,
              errorCode: 'TABLE_CLEANING',
              message: 'This table is currently being sanitized and reset. Please wait a moment or speak with staff.',
            };
          }

          if (liveTable.status === 'OUT_OF_SERVICE' || liveTable.status === 'DISABLED') {
            return {
              valid: false,
              errorCode: 'TABLE_UNAVAILABLE',
              message: 'This table is currently not available for dining.',
            };
          }

          const sessionObj: TableSession = {
            id: fs.sessionId,
            restaurant_id: fs.restaurantId,
            table_id: fs.tableId,
            table: liveTable,
            qr_token_id: fs.qrTokenId || fbRes.token?.tokenId || `qrt-${ft.tableId}`,
            session_token: fs.sessionToken,
            status: 'ACTIVE',
            opened_at: new Date().toISOString(),
            guest_count: fs.guestCount || 2,
            customer_name: fs.customerName || undefined,
            customer_phone: fs.customerPhone || undefined,
            created_at: new Date().toISOString(),
          };

          safeSessionStorage.set('resto_customer_session', JSON.stringify(sessionObj));

          set({
            currentSession: sessionObj,
            table: liveTable,
            isVerified: true,
            qrTokenHash: tokenHash,
            isRepeatScanPending: false,
            repeatRequestId: null,
          });

          activateCustomerSessionRuntime(liveTable, sessionObj);

          return {
            valid: true,
            isRepeatScan: false,
            message: fbRes.message || 'Table session verified successfully.',
          };
        }

        return {
          valid: false,
          errorCode: fbRes.errorCode || 'INVALID_TOKEN',
          message: fbRes.message || 'Invalid or expired QR token.',
        };
      }

      if (isLiveSupabaseConfigured()) {
        const edgeRes = await EdgeFunctionsClient.verifyTableQR({ tokenHash });
        if (edgeRes.success && edgeRes.data) {
          const d = edgeRes.data;

          const liveTable = dbAdapter.getTables().find(t => t.id === d.table_id) || {
            id: d.table_id,
            restaurant_id: d.restaurant_id,
            table_number: d.table_number,
            seating_capacity: 4,
            floor_area: 'MAIN_FLOOR',
            status: 'AVAILABLE' as any,
            is_active: true,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };

          const sessionObj: TableSession = {
            id: d.session_id,
            restaurant_id: d.restaurant_id,
            table_id: d.table_id,
            qr_token_id: (d as any).qr_token_id || `qrt-${d.table_id}`,
            session_token: d.session_token,
            status: 'ACTIVE',
            opened_at: new Date().toISOString(),
            guest_count: 1,
            created_at: new Date().toISOString(),
          };

          safeSessionStorage.set('resto_customer_session', JSON.stringify(sessionObj));

          set({
            currentSession: sessionObj,
            table: liveTable,
            isVerified: true,
            qrTokenHash: tokenHash,
            isRepeatScanPending: false,
            repeatRequestId: null,
          });

          activateCustomerSessionRuntime(liveTable, sessionObj);

          return {
            valid: true,
            isRepeatScan: d.is_resumed,
            message: d.message || 'Table session verified successfully.',
          };
        } else if (edgeRes.error && edgeRes.errorCode !== 'SUPABASE_NOT_CONFIGURED') {
          return {
            valid: false,
            errorCode: edgeRes.errorCode,
            message: edgeRes.error,
          };
        }
      }

      // Fallback to synchronous adapter (offline/unit-test mode)
      return get().verifyAndSetToken(tokenHash, expected);
    },

    verifyAndSetToken: (
      tokenHash: string,
      expected?: { restaurantId?: string; tableId?: string }
    ) => {
      const result = dbAdapter.verifyQRToken(tokenHash, expected);

      if (!result.valid) {
        return {
          valid: false,
          errorCode: result.errorCode,
          message: result.message,
        };
      }

      if (result.table) {
        const deviceId = abuseProtectionService.getOrCreateAppDeviceId();
        const restriction = abuseProtectionService.getActiveRestriction(
          result.table.restaurant_id,
          deviceId
        );
        qrScanAnalyticsService
          .recordScan({
            restaurantId: result.table.restaurant_id,
            tableId: result.table.id,
            tableNumber: result.table.table_number,
            floorArea: result.table.floor_area,
            tokenHash,
            deviceId,
            status: restriction.blocked
              ? 'BLOCKED'
              : restriction.temporarilyRestricted
              ? 'SUSPENDED'
              : 'ALLOWED',
          })
          .catch(() => {});

        if (restriction.blocked || restriction.temporarilyRestricted) {
          return {
            valid: false,
            errorCode: restriction.blocked ? 'DEVICE_BLOCKED' : 'DEVICE_SUSPENDED',
            message:
              restriction.message ||
              'This device has been suspended or blocked from ordering at this restaurant. Please speak with staff at the counter.',
          };
        }
      }

      if (result.isRepeatScan && result.session) {
        safeSessionStorage.set('resto_customer_session', JSON.stringify(result.session));
        set({
          isRepeatScanPending: false,
          repeatRequestId: null,
          currentSession: result.session,
          table: result.table || null,
          isVerified: true,
          qrTokenHash: tokenHash,
        });
        if (result.table) {
          activateCustomerSessionRuntime(result.table, result.session);
        }
        return {
          valid: true,
          isRepeatScan: true,
          message: result.message,
        };
      }

      if (result.session && result.table) {
        safeSessionStorage.set('resto_customer_session', JSON.stringify(result.session));
        set({
          currentSession: result.session,
          table: result.table,
          isVerified: true,
          qrTokenHash: tokenHash,
          isRepeatScanPending: false,
        });
        activateCustomerSessionRuntime(result.table, result.session);
      }

      return {
        valid: true,
        isRepeatScan: false,
        message: result.message,
      };
    },

    clearSession: () => {
      if (activeSessionUnsub) {
        activeSessionUnsub();
        activeSessionUnsub = null;
      }
      notificationEventService.cleanup();
      dbAdapter.resetOperationalState();
      dbAdapter.cleanupFirestoreSync();
      safeSessionStorage.remove('resto_customer_session');
      set({
        currentSession: null,
        table: null,
        isVerified: false,
        qrTokenHash: null,
        isRepeatScanPending: false,
        repeatRequestId: null,
      });
    },
  };
});
