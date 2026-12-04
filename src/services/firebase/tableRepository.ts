// ====================================================================
// RESTO OS - Firestore Table & QR Session Repository
// Handles table state, cryptographic QR verification & dining sessions
// ====================================================================

import { auth, db, handleFirestoreError, isFirebaseConfigured, OperationType } from '../../lib/firebase';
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

  private static assertFirebaseSession(): void {
    if (isFirebaseConfigured() && !auth?.currentUser) {
      throw new Error(
        'Your admin Firebase session is not active. Please sign out and log in again with your Owner or Admin account.'
      );
    }
  }

  private static throwContextualWriteError(
    err: unknown,
    operationType: OperationType,
    path: string,
    restaurantId?: string
  ): never {
    handleFirestoreError(err, operationType, path);
    const code = (err as any)?.code || '';
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (code === 'permission-denied' || rawMsg.toLowerCase().includes('missing or insufficient permissions')) {
      const restNote = restaurantId ? ` for restaurant "${restaurantId}"` : '';
      throw new Error(
        `Permission denied writing ${path}${restNote}. Ensure your account is signed in with an active Owner or Admin role assigned to this restaurant.`
      );
    }
    if (code === 'unavailable' || rawMsg.toLowerCase().includes('offline')) {
      throw new Error('Network unavailable while saving QR data to Firebase. Check your connection and retry.');
    }
    throw err instanceof Error ? err : new Error(rawMsg);
  }

  /**
   * Ensure parent restaurant & physical table documents exist in Firestore before issuing QR tokens,
   * so cross-device QR scans never fail with TABLE_NOT_FOUND.
   */
  public static async ensureRestaurantAndTable(params: {
    restaurant: {
      restaurantId: string;
      name: string;
      address: string;
      city: string;
      phone: string;
      currency: string;
      tagline?: string;
    };
    table: FirestoreRestaurantTable;
  }): Promise<void> {
    if (!db) return;
    this.assertFirebaseSession();

    const restId = params.restaurant.restaurantId.trim().slice(0, 50);
    if (!restId) {
      throw new Error('Cannot persist table QR without a valid restaurant ID.');
    }

    try {
      const restRef = doc(db, 'restaurants', restId);
      const restSnap = await getDoc(restRef).catch(() => null);
      if (restSnap && !restSnap.exists()) {
        await setDoc(restRef, {
          restaurantId: restId,
          name: (params.restaurant.name || 'Restaurant').trim().slice(0, 100),
          address: (params.restaurant.address || 'Main Street').trim().slice(0, 200),
          city: (params.restaurant.city || 'Bengaluru').trim().slice(0, 100),
          phone: (params.restaurant.phone || '+91 00000 00000').trim().slice(0, 25),
          currency: (params.restaurant.currency || 'INR').trim().slice(0, 10),
          isActive: true,
          ...(params.restaurant.tagline ? { tagline: params.restaurant.tagline.trim().slice(0, 200) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {
          // Non-fatal if caller has 'admin' role (restaurants create requires 'owner' or 'master_admin')
        });
      }
    } catch {
      // Non-fatal baseline check
    }

    const tableRef = doc(db, 'restaurantTables', params.table.tableId);
    let tableExists = false;
    try {
      const tableSnap = await getDoc(tableRef);
      tableExists = tableSnap.exists();
    } catch {
      tableExists = false;
    }

    if (!tableExists) {
      await this.upsertTable({
        ...params.table,
        restaurantId: restId,
      });
    }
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
    try {
      await updateDoc(tableRef, updatePayload);
    } catch (err) {
      this.throwContextualWriteError(err, OperationType.UPDATE, `restaurantTables/${tableId}`, restaurantId);
    }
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
    if (params.tableSessionId) {
      sessionIdsToClose.add(params.tableSessionId);
    }
    const activeSessionsSnap = await getDocs(
      query(
        collection(firestore, 'tableSessions'),
        where('tableId', '==', params.tableId),
        where('status', 'in', ['ACTIVE', 'PAYMENT_PENDING'])
      )
    ).catch(() => null);

    if (activeSessionsSnap) {
      activeSessionsSnap.docs.forEach((d) => sessionIdsToClose.add(d.id));
    }

    sessionIdsToClose.forEach((sesId) => {
      batch.update(doc(firestore, 'tableSessions', sesId), {
        status: 'COMPLETED',
        closedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    // Mark open waiter calls for this table as COMPLETED
    const callsSnap = await getDocs(
      query(
        collection(firestore, 'waiterCalls'),
        where('restaurantId', '==', params.restaurantId),
        where('tableId', '==', params.tableId)
      )
    ).catch(() => null);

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
    await notificationEventService.emitPersistentEvent({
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
    });
  }

  /**
   * Create or update a restaurant table document in Firestore
   */
  public static async upsertTable(table: FirestoreRestaurantTable): Promise<void> {
    if (!db) return;
    this.assertFirebaseSession();
    const safeTableId = table.tableId.trim().slice(0, 50);
    const safeRestId = table.restaurantId.trim().slice(0, 50);
    const safeTableNum = table.tableNumber.trim().slice(0, 20);
    if (!safeTableId || !safeRestId || !safeTableNum) {
      throw new Error('Cannot save table: missing tableId, restaurantId, or tableNumber.');
    }

    const payload: Record<string, any> = {
      tableId: safeTableId,
      restaurantId: safeRestId,
      tableNumber: safeTableNum,
      seatingCapacity: Math.max(1, Math.min(100, Number(table.seatingCapacity) || 4)),
      status: table.status || 'AVAILABLE',
      isActive: table.isActive !== false,
      createdAt: table.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof table.floorArea === 'string' && table.floorArea.trim().length > 0) {
      payload.floorArea = table.floorArea.trim().slice(0, 50);
    }
    if (typeof table.currentWaiterId === 'string' && table.currentWaiterId.trim().length > 0) {
      payload.currentWaiterId = table.currentWaiterId.trim().slice(0, 50);
    }
    if (typeof table.currentSessionId === 'string' && table.currentSessionId.trim().length > 0) {
      payload.currentSessionId = table.currentSessionId.trim().slice(0, 50);
    }
    try {
      await setDoc(doc(db, 'restaurantTables', safeTableId), payload, { merge: true });
    } catch (err) {
      this.throwContextualWriteError(
        err,
        OperationType.WRITE,
        `restaurantTables/${safeTableId}`,
        safeRestId
      );
    }
  }

  /**
   * Persist QR token to Firestore cleanly within firestore.rules constraints
   */
  public static async saveQRToken(token: FirestoreQRToken): Promise<void> {
    if (!db) return;
    this.assertFirebaseSession();
    const safeTokenId = (token.tokenId || '').trim().slice(0, 50);
    const safeRestId = (token.restaurantId || '').trim().slice(0, 50);
    const safeTableId = (token.tableId || '').trim().slice(0, 50);
    const safeTableNumber = (token.tableNumber || '').trim().slice(0, 20);
    const safeTokenHash = (token.tokenHash || '').trim().slice(0, 128);

    if (!safeTokenId || !safeRestId || !safeTableId || !safeTableNumber || !safeTokenHash) {
      throw new Error('Cannot store incomplete QR token record: missing required QR fields.');
    }

    const payload: Record<string, any> = {
      tokenId: safeTokenId,
      restaurantId: safeRestId,
      tableId: safeTableId,
      tableNumber: safeTableNumber,
      tokenHash: safeTokenHash,
      isPermanent: Boolean(token.isPermanent),
      isRevoked: Boolean(token.isRevoked),
      createdAt: token.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof token.validDate === 'string' && token.validDate.trim().length > 0) {
      payload.validDate = token.validDate.trim();
    }
    if (token.expiresAt !== undefined && token.expiresAt !== null) {
      payload.expiresAt = token.expiresAt;
    }
    if (
      typeof token.qrImageUrl === 'string' &&
      token.qrImageUrl.trim().length >= 5 &&
      token.qrImageUrl.trim().length <= 500
    ) {
      payload.qrImageUrl = token.qrImageUrl.trim();
    }
    if (typeof token.revokedReason === 'string' && token.revokedReason.trim().length > 0) {
      payload.revokedReason = token.revokedReason.trim().slice(0, 200);
    }
    try {
      await setDoc(doc(db, 'qrTokens', safeTokenId), payload);
    } catch (err) {
      this.throwContextualWriteError(err, OperationType.CREATE, `qrTokens/${safeTokenId}`, safeRestId);
    }
  }

  /**
   * Revoke QR token in Firestore without touching immutable token fields
   */
  public static async revokeQRToken(tokenId: string, reason: string): Promise<void> {
    if (!db || !tokenId) return;
    this.assertFirebaseSession();
    try {
      await updateDoc(doc(db, 'qrTokens', tokenId), {
        isRevoked: true,
        revokedAt: serverTimestamp(),
        revokedReason: (reason || 'Revoked by administrator').trim().slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      this.throwContextualWriteError(err, OperationType.UPDATE, `qrTokens/${tokenId}`);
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
        handleFirestoreError(err, OperationType.LIST, 'qrTokens');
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
    this.assertFirebaseSession();
    try {
      await setDoc(
        doc(db, 'restaurants', restaurantId),
        {
          ...updates,
          restaurantId,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      this.throwContextualWriteError(err, OperationType.WRITE, `restaurants/${restaurantId}`, restaurantId);
    }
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
      const q = query(tokensRef, where('tokenHash', '==', cleanToken), limit(5));
      const snap = await getDocs(q);

      if (snap.empty) {
        return {
          valid: false,
          errorCode: 'INVALID_TOKEN',
          message: 'Invalid or expired QR token. Please contact restaurant staff.',
        };
      }

      const activeDoc = snap.docs.find((d) => d.data()?.isRevoked !== true);
      if (!activeDoc) {
        return {
          valid: false,
          errorCode: 'REVOKED_TOKEN',
          message: 'This QR code has been revoked by restaurant staff. Please scan the updated table QR standee.',
        };
      }

      const token = { ...activeDoc.data(), tokenId: activeDoc.id } as FirestoreQRToken;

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

      const todayStr = getTodayDateString();
      if (!token.isPermanent) {
        const isPastValidDate =
          typeof token.validDate === 'string' &&
          token.validDate.length >= 10 &&
          token.validDate !== 'PERMANENT' &&
          token.validDate < todayStr;

        let isPastExpiresAt = false;
        if (token.expiresAt) {
          const expMs =
            typeof (token.expiresAt as any)?.toMillis === 'function'
              ? (token.expiresAt as any).toMillis()
              : Date.parse(String(token.expiresAt));
          if (!Number.isNaN(expMs) && Date.now() > expMs) {
            isPastExpiresAt = true;
          }
        }

        if (isPastValidDate || isPastExpiresAt) {
          return {
            valid: false,
            errorCode: 'EXPIRED_TOKEN',
            message: 'This QR code has expired. Please scan today’s table QR standee.',
          };
        }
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

      let activeSession: FirestoreTableSession | undefined;
      let isRepeatScan = false;

      // 1. Try direct lookup via table.currentSessionId (zero index requirement)
      if (table.currentSessionId) {
        try {
          const directSnap = await getDoc(doc(db, 'tableSessions', table.currentSessionId));
          if (directSnap.exists()) {
            const dData = directSnap.data() as FirestoreTableSession;
            if (dData.status === 'ACTIVE') {
              activeSession = { ...dData, sessionId: directSnap.id };
              isRepeatScan = true;
            }
          }
        } catch {
          // Continue to query lookup
        }
      }

      // 2. Query existing active sessions for this table
      if (!activeSession) {
        try {
          const sessionQuery = query(
            collection(db, 'tableSessions'),
            where('restaurantId', '==', table.restaurantId),
            where('tableId', '==', table.tableId),
            where('status', '==', 'ACTIVE'),
            limit(5)
          );
          const sessionSnap = await getDocs(sessionQuery);
          if (!sessionSnap.empty) {
            const sDoc = sessionSnap.docs[0];
            activeSession = { ...sDoc.data(), sessionId: sDoc.id } as FirestoreTableSession;
            isRepeatScan = true;
          }
        } catch (sessionQueryErr: any) {
          // Fallback if composite index is not deployed yet
          if (sessionQueryErr?.code === 'failed-precondition') {
            try {
              const fallbackSnap = await getDocs(
                query(
                  collection(db, 'tableSessions'),
                  where('tableId', '==', table.tableId),
                  where('status', '==', 'ACTIVE'),
                  limit(5)
                )
              );
              const matched = fallbackSnap.docs.find(
                (d) => d.data()?.restaurantId === table.restaurantId
              );
              if (matched) {
                activeSession = { ...(matched.data() as FirestoreTableSession), sessionId: matched.id };
                isRepeatScan = true;
              }
            } catch {
              // Proceed to open a new session
            }
          }
        }
      }

      if (!activeSession) {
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
    } catch (err: any) {
      console.error('[TableRepository.verifyQRToken] Error:', err);
      const code = err?.code || '';
      if (code === 'unavailable' || err?.message?.includes('offline')) {
        return {
          valid: false,
          errorCode: 'DB_UNAVAILABLE',
          message: 'Unable to reach server to verify table QR. Please check your internet connection and retry.',
        };
      }
      if (code === 'permission-denied') {
        return {
          valid: false,
          errorCode: 'PERMISSION_DENIED',
          message: 'QR verification was blocked by server security rules. Please contact restaurant staff.',
        };
      }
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
