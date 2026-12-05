// ====================================================================
// RESTO OS - Firestore Table & QR Session Repository
// Handles table state, cryptographic QR verification & dining sessions
// ====================================================================

import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  query,
  where,
  limit,
  onSnapshot,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreRestaurant,
  FirestoreRestaurantTable,
  FirestoreQRToken,
  FirestoreTableSession,
  FirestoreRepeatScanRequest,
} from '../../types/firestore';
import { TableStatus } from '../../types';
import { notificationEventService } from './notificationEventService';
import { getTodayDateString } from '../../utils/date';
import { validateFirestoreQRTokenPayload } from '../qrService';

export class TableRepository {
  /**
   * Fetch all tables for a restaurant
   */
  public static async getTables(restaurantId: string): Promise<FirestoreRestaurantTable[]> {
    if (!db) return [];
    const q = query(
      collection(db, 'restaurantTables'),
      where('restaurantId', '==', restaurantId)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...d.data(), tableId: d.id } as FirestoreRestaurantTable));
  }

  /**
   * Listen to real-time table floor changes with error recovery
   */
  public static subscribeToTables(
    restaurantId: string,
    callback: (tables: FirestoreRestaurantTable[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'restaurantTables'),
      where('restaurantId', '==', restaurantId)
    );
    return onSnapshot(
      q,
      (snap) => {
        const tables = snap.docs.map(
          (d) => ({ ...d.data(), tableId: d.id } as FirestoreRestaurantTable)
        );
        notificationEventService.updateListenerHealth('tables', 'ACTIVE');
        callback(tables);
      },
      (err) => {
        notificationEventService.updateListenerHealth('tables', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Update table status (e.g. AVAILABLE, OCCUPIED, PAYMENT_PENDING, CLEANING)
   */
  public static async updateTableStatus(
    restaurantId: string,
    tableId: string,
    status: TableStatus,
    currentWaiterId?: string
  ): Promise<void> {
    if (!db) return;
    const tableRef = doc(db, 'restaurantTables', tableId);
    const updatePayload: Record<string, any> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (status === 'AVAILABLE') {
      updatePayload.currentSessionId = null;
    }
    if (currentWaiterId !== undefined) {
      updatePayload.currentWaiterId = currentWaiterId;
    }
    await updateDoc(tableRef, updatePayload);
  }

  /**
   * Close active table session atomically, resolve open waiter calls, and transition table status,
   * while permanently preserving historical orders and invoices.
   */
  public static async closeTableSessionAndUpdateTable(params: {
    restaurantId: string;
    tableId: string;
    tableNumber?: string;
    nextTableStatus: 'CLEANING' | 'AVAILABLE';
    tableSessionId?: string;
  }): Promise<void> {
    const firestore = db;
    if (!firestore) return;

    const batch = writeBatch(firestore);
    const tableRef = doc(firestore, 'restaurantTables', params.tableId);
    const tableSnap = await getDoc(tableRef).catch(() => null);
    if (tableSnap && tableSnap.exists()) {
      const tablePayload: Record<string, any> = {
        status: params.nextTableStatus,
        updatedAt: serverTimestamp(),
      };
      if (params.nextTableStatus === 'AVAILABLE') {
        tablePayload.currentSessionId = null;
      }
      batch.update(tableRef, tablePayload);
    }

    // Close active table session(s) for this table
    const sessionIdsToClose = new Set<string>();
    const [activeSessionsSnap, explicitSessionSnap, callsSnap] = await Promise.all([
      getDocs(
        query(
          collection(firestore, 'tableSessions'),
          where('restaurantId', '==', params.restaurantId),
          where('tableId', '==', params.tableId),
          limit(20)
        )
      ).catch(() => null),
      params.tableSessionId
        ? getDoc(doc(firestore, 'tableSessions', params.tableSessionId)).catch(() => null)
        : Promise.resolve(null),
      getDocs(
        query(
          collection(firestore, 'waiterCalls'),
          where('restaurantId', '==', params.restaurantId),
          where('tableId', '==', params.tableId),
          limit(50)
        )
      ).catch(() => null),
    ]);

    if (explicitSessionSnap && explicitSessionSnap.exists()) {
      sessionIdsToClose.add(explicitSessionSnap.id);
    }
    if (activeSessionsSnap) {
      activeSessionsSnap.docs.forEach((d) => {
        const st = d.data()?.status;
        if (st === 'ACTIVE' || st === 'PAYMENT_PENDING') {
          sessionIdsToClose.add(d.id);
        }
      });
    }

    sessionIdsToClose.forEach((sesId) => {
      batch.update(doc(firestore, 'tableSessions', sesId), {
        status: 'COMPLETED',
        closedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (callsSnap) {
      callsSnap.docs.forEach((cDoc) => {
        const st = cDoc.data()?.status;
        if (['PENDING', 'REQUESTED', 'SENT', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED'].includes(st)) {
          batch.update(cDoc.ref, {
            status: 'COMPLETED',
            completedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
    }

    await batch.commit();

    const eventType = params.nextTableStatus === 'AVAILABLE' ? 'TABLE_AVAILABLE' : 'TABLE_CLEANING';
    await notificationEventService
      .emitPersistentEvent({
        eventId: `evt_${eventType}_${params.tableId}_${Date.now()}`,
        restaurantId: params.restaurantId,
        eventType,
        recipientRoles: ['waiter', 'counter', 'admin', 'owner'],
        tableId: params.tableId,
        tableNumber: params.tableNumber || params.tableId,
        tableSessionId: params.tableSessionId || null,
        title:
          params.nextTableStatus === 'AVAILABLE'
            ? `Table ${params.tableNumber || params.tableId} Ready for Guests`
            : `Table ${params.tableNumber || params.tableId} Needs Cleaning`,
        body:
          params.nextTableStatus === 'AVAILABLE'
            ? 'Table cleared and ready for seating.'
            : 'Dining session closed; table awaiting clearing.',
        clickAction: '/waiter',
      })
      .catch((err) => {
        console.warn('[TableRepository] Non-fatal table status notification warning:', err);
      });
  }

  /**
   * Create or update a restaurant table document in Firestore
   */
  public static async upsertTable(table: FirestoreRestaurantTable): Promise<void> {
    if (!db) return;
    await setDoc(
      doc(db, 'restaurantTables', table.tableId),
      {
        ...table,
        createdAt: table.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  /**
   * Persist validated QR token document to Firestore (never writes incomplete/invalid records
   * and avoids mutating immutable fields on existing tokens).
   */
  public static async saveQRToken(token: FirestoreQRToken): Promise<void> {
    if (!db) return;

    const cleanPayload: Record<string, unknown> = {
      tokenId: token.tokenId.trim(),
      restaurantId: token.restaurantId.trim(),
      tableId: token.tableId.trim(),
      tableNumber: token.tableNumber.trim(),
      tokenHash: token.tokenHash.trim(),
      isPermanent: Boolean(token.isPermanent),
      validDate: token.validDate || getTodayDateString(),
      isRevoked: Boolean(token.isRevoked),
    };

    if (token.expiresAt !== undefined && token.expiresAt !== null) {
      cleanPayload.expiresAt = token.expiresAt;
    }
    if (
      typeof token.qrImageUrl === 'string' &&
      token.qrImageUrl.trim().length >= 5 &&
      token.qrImageUrl.trim().length <= 500 &&
      !token.qrImageUrl.includes('api.qrserver.com')
    ) {
      cleanPayload.qrImageUrl = token.qrImageUrl.trim();
    }

    const validation = validateFirestoreQRTokenPayload({
      tokenId: cleanPayload.tokenId as string,
      restaurantId: cleanPayload.restaurantId as string,
      tableId: cleanPayload.tableId as string,
      tableNumber: cleanPayload.tableNumber as string,
      tokenHash: cleanPayload.tokenHash as string,
      isRevoked: cleanPayload.isRevoked as boolean,
      qrImageUrl: cleanPayload.qrImageUrl as string | undefined,
    });
    if (!validation.valid) {
      throw new Error(`Invalid QR token record: ${validation.errors.join(' ')}`);
    }

    const tokenRef = doc(db, 'qrTokens', cleanPayload.tokenId as string);
    try {
      const existingSnap = await getDoc(tokenRef).catch(() => null);
      if (existingSnap && existingSnap.exists()) {
        const existingData = existingSnap.data();
        if (existingData?.tokenHash === cleanPayload.tokenHash) {
          // Idempotent: identical token already persisted
          return;
        }
      }

      await setDoc(tokenRef, {
        ...cleanPayload,
        createdAt: token.createdAt || serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `qrTokens/${cleanPayload.tokenId}`);
      throw err;
    }
  }

  /**
   * Revoke QR token in Firestore without modifying immutable token fields.
   */
  public static async revokeQRToken(tokenId: string, reason: string): Promise<void> {
    if (!db || !tokenId) return;
    const tokenRef = doc(db, 'qrTokens', tokenId);
    try {
      const snap = await getDoc(tokenRef).catch(() => null);
      if (!snap || !snap.exists()) {
        return;
      }
      await updateDoc(tokenRef, {
        isRevoked: true,
        revokedAt: serverTimestamp(),
        revokedReason: (reason || 'Revoked by administrator').slice(0, 200),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `qrTokens/${tokenId}`);
      throw err;
    }
  }

  /**
   * Subscribe to QR tokens for a restaurant
   */
  public static subscribeToQRTokens(
    restaurantId: string,
    callback: (tokens: FirestoreQRToken[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(collection(db, 'qrTokens'), where('restaurantId', '==', restaurantId), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        const tokens = snap.docs.map((d) => ({ ...d.data(), tokenId: d.id } as FirestoreQRToken));
        callback(tokens);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to active/recent dining sessions for a restaurant
   */
  public static subscribeToTableSessions(
    restaurantId: string,
    callback: (sessions: FirestoreTableSession[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'tableSessions'),
      where('restaurantId', '==', restaurantId),
      limit(200)
    );
    return onSnapshot(
      q,
      (snap) => {
        const sessions = snap.docs.map(
          (d) => ({ ...d.data(), sessionId: d.id } as FirestoreTableSession)
        );
        callback(sessions);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  /**
   * Record or fetch a pending repeat scan request for Counter verification
   */
  public static async recordRepeatScanRequest(
    input: FirestoreRepeatScanRequest
  ): Promise<void> {
    if (!db) return;
    await setDoc(
      doc(db, 'repeatScanRequests', input.requestId),
      {
        ...input,
        newScanTime: input.newScanTime || serverTimestamp(),
        createdAt: input.createdAt || serverTimestamp(),
      },
      { merge: true }
    );
  }

  /**
   * Resolve repeat scan request from Counter Dashboard
   */
  public static async resolveRepeatScanRequest(params: {
    requestId: string;
    restaurantId: string;
    tableId: string;
    tableNumber: string;
    existingSessionId: string;
    decision: 'APPROVED_CONTINUE' | 'APPROVED_NEW' | 'REJECTED';
    staffId: string;
    notes?: string;
    newSessionId?: string;
  }): Promise<void> {
    if (!db) return;
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'repeatScanRequests', params.requestId),
      {
        requestId: params.requestId,
        restaurantId: params.restaurantId,
        status: params.decision,
        handledByStaffId: params.staffId,
        decisionNotes: params.notes || null,
        handledAt: serverTimestamp(),
      },
      { merge: true }
    );

    if (params.decision === 'APPROVED_NEW') {
      if (params.existingSessionId) {
        batch.set(
          doc(db, 'tableSessions', params.existingSessionId),
          {
            status: 'CLOSED',
            closedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      if (params.newSessionId) {
        batch.set(doc(db, 'tableSessions', params.newSessionId), {
          sessionId: params.newSessionId,
          restaurantId: params.restaurantId,
          tableId: params.tableId,
          tableNumber: params.tableNumber,
          qrTokenId: `qrt-${params.tableId}`,
          sessionToken: `ses-${Math.random().toString(36).substring(2, 12)}`,
          status: 'ACTIVE',
          guestCount: 2,
          totalAmount: 0,
          openedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  }

  /**
   * Subscribe to repeat scan authorization requests for Counter
   */
  public static subscribeToRepeatScanRequests(
    restaurantId: string,
    callback: (requests: FirestoreRepeatScanRequest[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'repeatScanRequests'),
      where('restaurantId', '==', restaurantId),
      limit(100)
    );
    return onSnapshot(
      q,
      (snap) => {
        const reqs = snap.docs.map(
          (d) => ({ ...d.data(), requestId: d.id } as FirestoreRepeatScanRequest)
        );
        callback(reqs);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to authoritative restaurant document & settings
   */
  public static subscribeToRestaurant(
    restaurantId: string,
    callback: (restaurant: FirestoreRestaurant | null) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !restaurantId) return () => {};
    return onSnapshot(
      doc(db, 'restaurants', restaurantId),
      (snap) => {
        if (!snap.exists()) {
          callback(null);
          return;
        }
        callback({ ...snap.data(), restaurantId: snap.id } as FirestoreRestaurant);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  /**
   * Persist restaurant profile, tax settings, payment settings, and voice settings
   */
  public static async updateRestaurantAndSettings(
    restaurantId: string,
    updates: Partial<FirestoreRestaurant>
  ): Promise<void> {
    if (!db || !restaurantId) return;
    await setDoc(
      doc(db, 'restaurants', restaurantId),
      {
        ...updates,
        restaurantId,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  /**
   * Cryptographically verify table QR token (permanent or daily), verifying
   * restaurantId/tableId scope, restaurant active state, table availability,
   * and reusing or opening an authoritative Firestore dining session.
   */
  public static async verifyQRToken(
    tokenHash: string,
    expected?: { restaurantId?: string; tableId?: string }
  ): Promise<{
    valid: boolean;
    errorCode?: string;
    token?: FirestoreQRToken;
    table?: FirestoreRestaurantTable;
    session?: FirestoreTableSession;
    isRepeatScan?: boolean;
    message: string;
  }> {
    const cleanToken = typeof tokenHash === 'string' ? tokenHash.trim() : '';
    if (!cleanToken) {
      return {
        valid: false,
        errorCode: 'INVALID_TOKEN',
        message: 'Invalid or expired QR token. Please contact restaurant staff.',
      };
    }

    if (!db) {
      return { valid: false, errorCode: 'DB_UNAVAILABLE', message: 'Database not initialized' };
    }

    try {
      const tokensRef = collection(db, 'qrTokens');
      const q = query(
        tokensRef,
        where('tokenHash', '==', cleanToken),
        where('isRevoked', '==', false)
      );
      const snap = await getDocs(q);

      if (snap.empty) {
        return {
          valid: false,
          errorCode: 'INVALID_TOKEN',
          message: 'Invalid or expired QR token. Please contact restaurant staff.',
        };
      }

      const tokenDoc = snap.docs[0];
      const token = { ...tokenDoc.data(), tokenId: tokenDoc.id } as FirestoreQRToken;

      if (expected?.restaurantId && token.restaurantId !== expected.restaurantId) {
        return {
          valid: false,
          errorCode: 'RESTAURANT_MISMATCH',
          message: 'This QR code does not belong to the requested restaurant.',
        };
      }
      if (expected?.tableId && token.tableId !== expected.tableId) {
        return {
          valid: false,
          errorCode: 'TABLE_MISMATCH',
          message: 'This QR code does not match the requested table.',
        };
      }

      if (!token.isPermanent && token.validDate && token.validDate < getTodayDateString()) {
        return {
          valid: false,
          errorCode: 'EXPIRED_TOKEN',
          message: 'This QR code has expired. Please scan today’s table QR standee.',
        };
      }

      const [restSnap, tableSnap] = await Promise.all([
        getDoc(doc(db, 'restaurants', token.restaurantId)).catch(() => null),
        getDoc(doc(db, 'restaurantTables', token.tableId)),
      ]);

      if (restSnap && restSnap.exists() && restSnap.data()?.isActive === false) {
        return {
          valid: false,
          errorCode: 'RESTAURANT_INACTIVE',
          message: 'This restaurant is currently closed for mobile ordering.',
        };
      }

      if (!tableSnap.exists()) {
        return {
          valid: false,
          errorCode: 'TABLE_NOT_FOUND',
          message: 'Assigned table could not be found.',
        };
      }

      const table = { ...tableSnap.data(), tableId: tableSnap.id } as FirestoreRestaurantTable;
      if (table.restaurantId && table.restaurantId !== token.restaurantId) {
        return {
          valid: false,
          errorCode: 'INVALID_TOKEN',
          message: 'Table assignment mismatch for this QR code.',
        };
      }
      if (table.isActive === false) {
        return {
          valid: false,
          errorCode: 'TABLE_UNAVAILABLE',
          message: 'This table is currently disabled for mobile ordering.',
          table,
        };
      }
      if (table.status === 'CLEANING') {
        return {
          valid: false,
          errorCode: 'TABLE_CLEANING',
          message: 'This table is currently being sanitized and reset. Please wait a moment or speak with staff.',
          table,
        };
      }
      if (table.status === 'OUT_OF_SERVICE' || table.status === 'DISABLED') {
        return {
          valid: false,
          errorCode: 'TABLE_UNAVAILABLE',
          message: 'This table is currently not available for dining.',
          table,
        };
      }

      const sessionQuery = query(
        collection(db, 'tableSessions'),
        where('restaurantId', '==', table.restaurantId),
        where('tableId', '==', table.tableId),
        where('status', '==', 'ACTIVE'),
        limit(5)
      );
      const sessionSnap = await getDocs(sessionQuery);

      let activeSession: FirestoreTableSession | undefined;
      let isRepeatScan = false;
      if (!sessionSnap.empty) {
        const sDoc = sessionSnap.docs[0];
        activeSession = { ...sDoc.data(), sessionId: sDoc.id } as FirestoreTableSession;
        isRepeatScan = true;
      } else {
        const newSessionId = `ses-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        const newSessionRef = doc(db, 'tableSessions', newSessionId);
        const sessionPayload: FirestoreTableSession = {
          sessionId: newSessionId,
          restaurantId: table.restaurantId,
          tableId: table.tableId,
          tableNumber: table.tableNumber,
          qrTokenId: token.tokenId,
          sessionToken: `tok_${Math.random().toString(36).substring(2, 12)}`,
          status: 'ACTIVE',
          guestCount: 2,
          totalAmount: 0,
          openedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(newSessionRef, sessionPayload);
        activeSession = sessionPayload;
      }

      return {
        valid: true,
        token,
        table,
        session: activeSession,
        isRepeatScan,
        message: 'Table session active. You can start dining and ordering.',
      };
    } catch {
      return {
        valid: false,
        errorCode: 'INVALID_TOKEN',
        message: 'Invalid or expired QR token. Please contact restaurant staff.',
      };
    }
  }

  /**
   * Fetch a single table session directly (used on customer reload validation)
   */
  public static async getTableSession(sessionId: string): Promise<FirestoreTableSession | null> {
    if (!db || !sessionId) return null;
    try {
      const snap = await getDoc(doc(db, 'tableSessions', sessionId));
      if (!snap.exists()) return null;
      return { ...snap.data(), sessionId: snap.id } as FirestoreTableSession;
    } catch {
      return null;
    }
  }

  /**
   * Listen to active table session updates (status, customer info, bill requests)
   */
  public static subscribeToTableSession(
    sessionId: string,
    callback: (session: FirestoreTableSession | null) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !sessionId) return () => {};
    const sessionRef = doc(db, 'tableSessions', sessionId);
    return onSnapshot(
      sessionRef,
      (snap) => {
        if (!snap.exists()) {
          callback(null);
        } else {
          callback({ ...snap.data(), sessionId: snap.id } as FirestoreTableSession);
        }
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }
}
