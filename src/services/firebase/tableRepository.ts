// ====================================================================
// RESTO OS - Firestore Table & QR Session Repository
// Handles table state, cryptographic QR verification & dining sessions
// ====================================================================

import { db } from '../../lib/firebase';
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
  onSnapshot,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreRestaurantTable,
  FirestoreQRToken,
  FirestoreTableSession,
} from '../../types/firestore';
import { TableStatus } from '../../types';
import { notificationEventService } from './notificationEventService';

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
   * Cryptographically verify table permanent QR token
   */
  public static async verifyQRToken(tokenHash: string): Promise<{
    valid: boolean;
    token?: FirestoreQRToken;
    table?: FirestoreRestaurantTable;
    session?: FirestoreTableSession;
    message: string;
  }> {
    if (!tokenHash || typeof tokenHash !== 'string' || !tokenHash.trim()) {
      return {
        valid: false,
        message: 'Invalid or expired QR token. Please contact restaurant staff.',
      };
    }

    if (!db) {
      return { valid: false, message: 'Database not initialized' };
    }

    try {
      const tokensRef = collection(db, 'qrTokens');
      const q = query(
        tokensRef,
        where('tokenHash', '==', tokenHash),
        where('isRevoked', '==', false)
      );
      const snap = await getDocs(q);

      if (snap.empty) {
        return {
          valid: false,
          message: 'Invalid or expired QR token. Please contact restaurant staff.',
        };
      }

      const tokenDoc = snap.docs[0];
      const token = { ...tokenDoc.data(), tokenId: tokenDoc.id } as FirestoreQRToken;

      const tableSnap = await getDoc(doc(db, 'restaurantTables', token.tableId));
      if (!tableSnap.exists()) {
        return { valid: false, message: 'Assigned table could not be found.' };
      }
      const table = { ...tableSnap.data(), tableId: tableSnap.id } as FirestoreRestaurantTable;

      const sessionQuery = query(
        collection(db, 'tableSessions'),
        where('tableId', '==', table.tableId),
        where('status', '==', 'ACTIVE')
      );
      const sessionSnap = await getDocs(sessionQuery);

      let activeSession: FirestoreTableSession | undefined;
      if (!sessionSnap.empty) {
        const sDoc = sessionSnap.docs[0];
        activeSession = { ...sDoc.data(), sessionId: sDoc.id } as FirestoreTableSession;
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
        message: 'Table session active. You can start dining and ordering.',
      };
    } catch {
      return {
        valid: false,
        message: 'Invalid or expired QR token. Please contact restaurant staff.',
      };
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
