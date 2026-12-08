// ====================================================================
// RESTO OS - Firestore Billing, Invoicing & Settlement Repository
// Handles invoice compilation, payment verification & daily collections
// ====================================================================

import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreInvoice,
  FirestorePayment,
  FirestorePaymentVerificationRequest,
  FirestoreOrder,
} from '../../types/firestore';
import { PaymentMethod } from '../../types';
import { TableRepository } from './tableRepository';
import { notificationEventService } from './notificationEventService';

export interface SettlePaymentInput {
  restaurantId: string;
  invoiceId: string;
  tableSessionId: string;
  tableId: string;
  tableNumber?: string;
  orderId?: string;
  amount: number;
  paymentMethod: PaymentMethod;
  transactionReference?: string;
  cashTenderedAmount?: number;
  verifiedByUserId: string;
  idempotencyKey?: string;
  closeSessionOnFullSettlement?: boolean;
}

const toMillis = (val: any): number => {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return new Date(val).getTime() || 0;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  if (val.seconds) return val.seconds * 1000;
  return 0;
};

const stripUndefined = <T extends Record<string, any>>(obj: T): T => {
  const cleaned: Record<string, any> = {};
  Object.keys(obj).forEach((k) => {
    if (obj[k] !== undefined) {
      cleaned[k] = obj[k];
    }
  });
  return cleaned as T;
};

const normalizeOptionalStr = (val?: string | null): string | null => {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * Query a collection scoped by restaurantId + tableSessionId, automatically
 * falling back to a single-field restaurantId query + JS filter if a composite
 * index is not provisioned on Firestore Enterprise Edition.
 */
async function querySessionDocs(
  collectionName: 'invoices' | 'payments' | 'orders',
  restaurantId: string,
  tableSessionId: string,
  maxDocs: number
) {
  if (!db) throw new Error('Database not initialized');
  try {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where('restaurantId', '==', restaurantId),
        where('tableSessionId', '==', tableSessionId),
        limit(maxDocs)
      )
    );
    return snap.docs;
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();
    const isIndexErr =
      code === 'failed-precondition' || msg.includes('index') || msg.includes('precondition');
    if (!isIndexErr) {
      handleFirestoreError(err, OperationType.LIST, `${collectionName} (restaurantId=${restaurantId})`);
      throw err;
    }
    const fallbackSnap = await getDocs(
      query(collection(db, collectionName), where('restaurantId', '==', restaurantId), limit(200))
    );
    return fallbackSnap.docs.filter((d) => d.data()?.tableSessionId === tableSessionId);
  }
}

export class BillingRepository {
  /**
   * Aggregate active orders for a table session into a formal GST tax invoice
   */
  public static async generateInvoiceForSession(
    restaurantId: string,
    tableSessionId: string,
    fallbackMeta?: {
      tableId?: string;
      tableNumber?: string;
      orderId?: string;
      fallbackTotalAmount?: number;
      customerId?: string | null;
      customerName?: string | null;
      customerPhone?: string | null;
    }
  ): Promise<FirestoreInvoice> {
    if (!db) {
      throw new Error('Database not initialized');
    }

    const effectiveSessionId = normalizeOptionalStr(tableSessionId) || `ses-pos-${fallbackMeta?.orderId || Date.now()}`;

    const existingDocs = await querySessionDocs('invoices', restaurantId, effectiveSessionId, 25);
    if (existingDocs.length > 0) {
      const d = existingDocs[0];
      return { ...d.data(), invoiceId: d.id } as FirestoreInvoice;
    }

    const [sessionSnap, restaurantSnap, orderDocs] = await Promise.all([
      getDoc(doc(db, 'tableSessions', effectiveSessionId)).catch(() => null),
      getDoc(doc(db, 'restaurants', restaurantId)).catch(() => null),
      querySessionDocs('orders', restaurantId, effectiveSessionId, 100),
    ]);

    const orders = orderDocs
      .map((d) => ({ ...d.data(), orderId: d.id } as FirestoreOrder))
      .filter(
        (o) =>
          o.status !== 'CANCELLED' &&
          o.status !== 'REJECTED' &&
          o.status !== 'EXPIRED' &&
          o.status !== 'PENDING_CONFIRMATION'
      );

    // If order wasn't matched by sessionId, try direct fetch by fallbackMeta.orderId
    if (orders.length === 0 && fallbackMeta?.orderId) {
      const directOrdSnap = await getDoc(doc(db, 'orders', fallbackMeta.orderId)).catch(() => null);
      if (directOrdSnap && directOrdSnap.exists()) {
        const directOrd = { ...directOrdSnap.data(), orderId: directOrdSnap.id } as FirestoreOrder;
        if (directOrd.restaurantId === restaurantId) {
          orders.push(directOrd);
        }
      }
    }

    const sessionData = sessionSnap && sessionSnap.exists() ? sessionSnap.data() : null;
    if (!sessionData && orders.length === 0 && !fallbackMeta?.tableId && !fallbackMeta?.fallbackTotalAmount) {
      throw new Error('Table session not found');
    }

    const firstOrder = orders[0];
    const resolvedTableId =
      normalizeOptionalStr(sessionData?.tableId) ||
      normalizeOptionalStr(firstOrder?.tableId) ||
      normalizeOptionalStr(fallbackMeta?.tableId) ||
      'tbl-pos';
    const resolvedTableNumber =
      normalizeOptionalStr(sessionData?.tableNumber) ||
      normalizeOptionalStr(firstOrder?.tableNumber) ||
      normalizeOptionalStr(fallbackMeta?.tableNumber) ||
      resolvedTableId;

    const rawSettings = restaurantSnap?.exists() ? restaurantSnap.data()?.settings : undefined;
    const rawCgst = Number(rawSettings?.cgstRate ?? 0.025);
    const rawSgst = Number(rawSettings?.sgstRate ?? 0.025);
    const cgstDecimal = rawCgst > 1 ? rawCgst / 100 : rawCgst;
    const sgstDecimal = rawSgst > 1 ? rawSgst / 100 : rawSgst;

    const orderIds = orders.map((o) => o.orderId);
    const subtotal = orders.reduce((sum, o) => sum + Number(o.subtotalAmount || 0), 0);
    const orderTotalSum = orders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
    const cgstAmount =
      subtotal > 0
        ? Math.round(subtotal * cgstDecimal * 100) / 100
        : orders.reduce((sum, o) => sum + Number(o.cgstAmount || 0), 0);
    const sgstAmount =
      subtotal > 0
        ? Math.round(subtotal * sgstDecimal * 100) / 100
        : orders.reduce((sum, o) => sum + Number(o.sgstAmount || 0), 0);
    const discountAmount = orders.reduce((sum, o) => sum + Number(o.discountAmount || 0), 0);
    const computedNet =
      subtotal > 0
        ? Math.max(0, Math.round((subtotal + cgstAmount + sgstAmount - discountAmount) * 100) / 100)
        : Math.max(0, Math.round(orderTotalSum * 100) / 100);
    const fallbackTotal =
      Number.isFinite(fallbackMeta?.fallbackTotalAmount) && (fallbackMeta?.fallbackTotalAmount || 0) > 0
        ? Math.round(Number(fallbackMeta!.fallbackTotalAmount) * 100) / 100
        : 0;
    const netAmount =
      computedNet > 0
        ? computedNet
        : orderTotalSum > 0
        ? Math.max(0, Math.round(orderTotalSum * 100) / 100)
        : fallbackTotal;

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const invoiceId = `inv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const invoiceNumber = `INV-${dateStr}-${Math.floor(1000 + Math.random() * 9000)}`;

    const boundStr = (val: string | undefined | null, maxLen: number): string | undefined => {
      const normalized = normalizeOptionalStr(val);
      return normalized ? normalized.slice(0, maxLen) : undefined;
    };

    const invoicePayload: FirestoreInvoice = stripUndefined({
      invoiceId: invoiceId.slice(0, 128),
      invoiceNumber: invoiceNumber.slice(0, 60),
      restaurantId: restaurantId.slice(0, 128),
      tableSessionId: effectiveSessionId.slice(0, 128),
      tableId: resolvedTableId.slice(0, 128),
      tableNumber: resolvedTableNumber.slice(0, 60),
      customerId: boundStr(sessionData?.customerId || fallbackMeta?.customerId, 128),
      customerName: boundStr(
        sessionData?.customerName || firstOrder?.customerName || fallbackMeta?.customerName,
        100
      ),
      customerPhone: boundStr(
        sessionData?.customerPhone || firstOrder?.customerPhone || fallbackMeta?.customerPhone,
        25
      ),
      orderIds,
      subtotalAmount: subtotal > 0 ? subtotal : netAmount,
      cgstAmount: Number.isFinite(cgstAmount) ? cgstAmount : 0,
      sgstAmount: Number.isFinite(sgstAmount) ? sgstAmount : 0,
      discountAmount: Number.isFinite(discountAmount) ? discountAmount : 0,
      netAmount,
      paidAmount: 0,
      balanceDue: netAmount,
      status: 'ISSUED',
      createdAt: serverTimestamp(),
    });

    try {
      await setDoc(doc(db, 'invoices', invoiceId), invoicePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `invoices/${invoiceId}`);
      throw err;
    }

    if (sessionSnap && sessionSnap.exists() && sessionSnap.data()?.restaurantId === restaurantId) {
      await updateDoc(doc(db, 'tableSessions', effectiveSessionId), {
        status: 'PAYMENT_PENDING',
        totalAmount: netAmount,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('[BillingRepository] Non-fatal tableSession PAYMENT_PENDING update warning:', err);
      });
    }

    return invoicePayload;
  }

  /**
   * Record a full or partial payment atomically with idempotency protection.
   * Keeps order fulfillment status strictly independent of payment settlement.
   */
  public static async settlePayment(input: SettlePaymentInput): Promise<FirestorePayment> {
    if (!db) {
      throw new Error('Database not initialized');
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }

    const effectiveSessionId = (
      normalizeOptionalStr(input.tableSessionId) || `ses-pos-${input.orderId || Date.now()}`
    ).slice(0, 128);
    const normalizedIdempKey = normalizeOptionalStr(input.idempotencyKey)?.slice(0, 128) ?? null;

    const invRef = doc(db, 'invoices', input.invoiceId);
    const [invSnap, sessionPaymentDocs, orderDocs, sessionSnap, directOrderSnap] = await Promise.all([
      getDoc(invRef).catch(() => null),
      querySessionDocs('payments', input.restaurantId, effectiveSessionId, 25),
      querySessionDocs('orders', input.restaurantId, effectiveSessionId, 100),
      getDoc(doc(db, 'tableSessions', effectiveSessionId)).catch(() => null),
      input.orderId
        ? getDoc(doc(db, 'orders', input.orderId)).catch(() => null)
        : Promise.resolve(null),
    ]);

    // 1. Idempotency check (in-memory over scoped session payments; requires zero composite index)
    if (normalizedIdempKey) {
      const duplicateDoc = sessionPaymentDocs.find(
        (d) => d.data()?.idempotencyKey === normalizedIdempKey && d.data()?.status === 'PAID'
      );
      if (duplicateDoc) {
        return { ...duplicateDoc.data(), paymentId: duplicateDoc.id } as FirestorePayment;
      }
    }

    // Merge session orders with direct orderId fallback if needed (strictly matching restaurantId)
    const orderDocMap = new Map<string, (typeof orderDocs)[number]>();
    orderDocs.forEach((d) => {
      if (d.data()?.restaurantId === input.restaurantId) {
        orderDocMap.set(d.id, d);
      }
    });
    if (directOrderSnap && directOrderSnap.exists() && !orderDocMap.has(directOrderSnap.id)) {
      const dData = directOrderSnap.data();
      if (dData?.restaurantId === input.restaurantId) {
        orderDocMap.set(directOrderSnap.id, directOrderSnap as any);
      }
    }
    const mergedOrderDocs = Array.from(orderDocMap.values());

    const invBelongsToRestaurant =
      Boolean(invSnap && invSnap.exists() && invSnap.data()?.restaurantId === input.restaurantId);

    const invoiceNet = invBelongsToRestaurant
      ? Number(invSnap!.data()?.netAmount || 0)
      : mergedOrderDocs
          .map((d) => d.data() as FirestoreOrder)
          .filter((o) => !['CANCELLED', 'REJECTED', 'EXPIRED'].includes(o.status))
          .reduce((s, o) => s + Number(o.totalAmount || 0), 0);

    const alreadyPaid = sessionPaymentDocs
      .filter((d) => d.data()?.status === 'PAID')
      .reduce((sum, d) => sum + Number(d.data()?.amount || 0), 0);
    const remainingDue = Math.max(0, Math.round((invoiceNet - alreadyPaid) * 100) / 100);

    if (invoiceNet > 0 && remainingDue <= 0.01) {
      throw new Error('This bill has already been paid in full. Duplicate payment blocked.');
    }

    const rawApplied =
      invoiceNet > 0
        ? Math.min(Math.round(input.amount * 100) / 100, remainingDue)
        : Math.round(input.amount * 100) / 100;
    const appliedAmount = Math.max(0.01, Number.isFinite(rawApplied) ? rawApplied : Math.round(input.amount * 100) / 100);
    const newTotalPaid = Math.max(0, Math.round((alreadyPaid + appliedAmount) * 100) / 100);
    const newBalanceDue = Math.max(0, Math.round((invoiceNet - newTotalPaid) * 100) / 100);
    const isFullyPaid = invoiceNet <= 0 || newBalanceDue <= 0.01;

    const paymentId = `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const cashChangeAmount =
      input.paymentMethod === 'CASH' && Number.isFinite(input.cashTenderedAmount)
        ? Math.max(0, Math.round((Number(input.cashTenderedAmount) - appliedAmount) * 100) / 100)
        : 0;

    const safeInvoiceId = (normalizeOptionalStr(input.invoiceId) || '').slice(0, 128);
    const paymentPayload: FirestorePayment = stripUndefined({
      paymentId: paymentId.slice(0, 128),
      restaurantId: input.restaurantId.slice(0, 128),
      invoiceId: safeInvoiceId,
      orderId: normalizeOptionalStr(input.orderId)?.slice(0, 128) ?? undefined,
      idempotencyKey: normalizedIdempKey ?? undefined,
      isPartial: !isFullyPaid,
      tableSessionId: effectiveSessionId,
      amount: appliedAmount,
      paymentMethod: input.paymentMethod,
      status: 'PAID',
      transactionReference: normalizeOptionalStr(input.transactionReference)?.slice(0, 128) ?? undefined,
      cashTenderedAmount:
        input.paymentMethod === 'CASH' && Number.isFinite(input.cashTenderedAmount)
          ? Number(input.cashTenderedAmount)
          : undefined,
      cashChangeAmount,
      verifiedByUserId: normalizeOptionalStr(input.verifiedByUserId)?.slice(0, 128) ?? undefined,
      createdAt: serverTimestamp(),
      completedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    batch.set(doc(db, 'payments', paymentId), paymentPayload);

    if (invBelongsToRestaurant) {
      batch.update(invRef, {
        paidAmount: newTotalPaid,
        balanceDue: newBalanceDue,
        status: isFullyPaid ? 'PAID' : 'PARTIALLY_PAID',
        ...(isFullyPaid ? { paidAt: serverTimestamp() } : {}),
      });
    }

    const updatedOrderIds: string[] = [];
    mergedOrderDocs.forEach((oDoc) => {
      const oData = oDoc.data() as FirestoreOrder;
      if (!oData || ['CANCELLED', 'REJECTED', 'EXPIRED'].includes(oData.status)) return;
      const rawTotal = Number(oData.totalAmount);
      const oTotal = Math.max(0, Number.isFinite(rawTotal) ? rawTotal : 0);
      batch.update(oDoc.ref, {
        paymentStatus: isFullyPaid ? 'PAID' : 'PARTIALLY_PAID',
        paidAmount: isFullyPaid ? oTotal : Math.min(oTotal, newTotalPaid),
        balanceDue: isFullyPaid ? 0 : Math.max(0, Math.round((oTotal - newTotalPaid) * 100) / 100),
        updatedAt: serverTimestamp(),
      });
      updatedOrderIds.push(oDoc.id);
    });

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `payments/${paymentId} (batch settle: inv=${invBelongsToRestaurant ? safeInvoiceId : 'none'}, orders=${updatedOrderIds.length})`
      );
      throw err;
    }

    // Update tableSession status cleanly after atomic payment/invoice/order settlement
    if (sessionSnap && sessionSnap.exists() && sessionSnap.data()?.restaurantId === input.restaurantId) {
      await updateDoc(doc(db, 'tableSessions', effectiveSessionId), {
        status: isFullyPaid && input.closeSessionOnFullSettlement !== false ? 'COMPLETED' : 'PAYMENT_PENDING',
        ...(isFullyPaid && input.closeSessionOnFullSettlement !== false ? { closedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('[BillingRepository] Post-settlement tableSession status update warning:', err);
      });
    }

    if (isFullyPaid && input.closeSessionOnFullSettlement !== false && input.tableId) {
      await TableRepository.closeTableSessionAndUpdateTable({
        restaurantId: input.restaurantId,
        tableId: input.tableId,
        tableNumber: input.tableNumber,
        nextTableStatus: 'CLEANING',
        tableSessionId: effectiveSessionId,
      }).catch((err) => {
        console.warn('[BillingRepository] Post-settlement table cleanup warning:', err);
      });
    }

    await notificationEventService
      .emitPersistentEvent(
        {
          eventId: `evt_PAYMENT_RECEIVED_${paymentId}`,
          restaurantId: input.restaurantId,
          eventType: 'PAYMENT_RECEIVED',
          recipientRoles: ['counter', 'waiter', 'admin', 'owner', 'customer'],
          tableSessionId: effectiveSessionId,
          tableId: input.tableId,
          tableNumber: input.tableNumber || input.tableId,
          title: `${isFullyPaid ? 'Payment Received' : 'Partial Payment Received'} — Table ${input.tableNumber || input.tableId}`,
          body: `₹${appliedAmount} paid via ${input.paymentMethod}${isFullyPaid ? '' : ` (Balance ₹${newBalanceDue})`}`,
          spokenText: `Payment received for Table ${input.tableNumber || input.tableId}.`,
          clickAction: '/counter',
        },
        { dispatchBackgroundPush: true }
      )
      .catch((err) => {
        console.warn('[BillingRepository] Post-settlement notification warning:', err);
      });

    return paymentPayload;
  }

  /**
   * Daily Collection metrics report calculation
   */
  public static async getDailyCollectionSummary(
    restaurantId: string
  ): Promise<{
    totalRevenue: number;
    cashRevenue: number;
    upiRevenue: number;
    cardRevenue: number;
    paidInvoicesCount: number;
  }> {
    if (!db) {
      return { totalRevenue: 0, cashRevenue: 0, upiRevenue: 0, cardRevenue: 0, paidInvoicesCount: 0 };
    }

    const q = query(
      collection(db, 'payments'),
      where('restaurantId', '==', restaurantId),
      limit(500)
    );
    const snap = await getDocs(q);

    let totalRevenue = 0;
    let cashRevenue = 0;
    let upiRevenue = 0;
    let cardRevenue = 0;
    let paidCount = 0;

    snap.docs.forEach((d) => {
      const p = d.data() as FirestorePayment;
      if (p.status !== 'PAID') return;
      paidCount++;
      totalRevenue += p.amount || 0;
      if (p.paymentMethod === 'CASH') cashRevenue += p.amount || 0;
      else if (p.paymentMethod === 'UPI') upiRevenue += p.amount || 0;
      else if (p.paymentMethod === 'CARD') cardRevenue += p.amount || 0;
    });

    return {
      totalRevenue,
      cashRevenue,
      upiRevenue,
      cardRevenue,
      paidInvoicesCount: paidCount,
    };
  }

  /**
   * Listen to invoices (permanent historical & live billing records)
   */
  public static subscribeToInvoices(
    restaurantId: string,
    callback: (invoices: FirestoreInvoice[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'invoices'),
      where('restaurantId', '==', restaurantId),
      limit(200)
    );
    return onSnapshot(
      q,
      (snap) => {
        const invoices = snap.docs
          .map((d) => ({ ...d.data(), invoiceId: d.id } as FirestoreInvoice))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        notificationEventService.updateListenerHealth('invoices', 'ACTIVE');
        callback(invoices);
      },
      (err) => {
        notificationEventService.updateListenerHealth('invoices', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Listen to payment settlements in real time
   */
  public static subscribeToPayments(
    restaurantId: string,
    callback: (payments: FirestorePayment[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'payments'),
      where('restaurantId', '==', restaurantId),
      limit(200)
    );
    return onSnapshot(
      q,
      (snap) => {
        const payments = snap.docs
          .map((d) => ({ ...d.data(), paymentId: d.id } as FirestorePayment))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        notificationEventService.updateListenerHealth('payments', 'ACTIVE');
        callback(payments);
      },
      (err) => {
        notificationEventService.updateListenerHealth('payments', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Persist customer cash/UPI payment initiation in Firestore as PENDING/PROCESSING
   */
  public static async initiateCustomerPayment(input: {
    paymentId?: string;
    restaurantId: string;
    tableSessionId: string;
    tableId: string;
    tableNumber?: string;
    amount: number;
    method: PaymentMethod;
    invoiceId?: string;
    transactionReference?: string;
  }): Promise<FirestorePayment> {
    if (!db) {
      throw new Error('Database not initialized');
    }
    const paymentId = input.paymentId || `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const status = input.method === 'CASH' ? 'PENDING' : 'PROCESSING';
    const paymentDoc: FirestorePayment = stripUndefined({
      paymentId,
      restaurantId: input.restaurantId,
      invoiceId: input.invoiceId || '',
      tableSessionId: input.tableSessionId,
      amount: input.amount,
      paymentMethod: input.method,
      status,
      transactionReference: normalizeOptionalStr(input.transactionReference) ?? undefined,
      createdAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    batch.set(doc(db, 'payments', paymentId), paymentDoc, { merge: true });
    if (input.tableId) {
      batch.set(
        doc(db, 'restaurantTables', input.tableId),
        { status: 'PAYMENT_PENDING', updatedAt: serverTimestamp() },
        { merge: true }
      );
    }
    await batch.commit();

    if (input.method === 'CASH') {
      await notificationEventService
        .emitPersistentEvent(
          {
            eventId: `evt_REQUEST_BILL_${paymentId}`,
            restaurantId: input.restaurantId,
            eventType: 'REQUEST_BILL',
            recipientRoles: ['counter', 'waiter', 'admin', 'owner', 'customer'],
            tableSessionId: input.tableSessionId,
            tableId: input.tableId,
            tableNumber: input.tableNumber || input.tableId,
            title: `Cash Payment Requested — Table ${input.tableNumber || input.tableId}`,
            body: `Customer selected Pay at Counter for ₹${input.amount.toFixed(2)}.`,
            clickAction: '/counter',
          },
          { dispatchBackgroundPush: true }
        )
        .catch(() => {});
    }

    return paymentDoc;
  }

  /**
   * Submit UPI UTR verification request to Counter via Firestore
   */
  public static async submitUpiVerification(
    input: Omit<FirestorePaymentVerificationRequest, 'submittedAt' | 'status'> & {
      status?: 'PENDING';
    }
  ): Promise<FirestorePaymentVerificationRequest> {
    if (!db) {
      throw new Error('Database not initialized');
    }

    const dupQ = query(
      collection(db, 'paymentVerificationRequests'),
      where('restaurantId', '==', input.restaurantId),
      where('transactionReference', '==', input.transactionReference),
      limit(5)
    );
    const dupSnap = await getDocs(dupQ).catch(() => null);
    if (
      dupSnap &&
      dupSnap.docs.some((d) => d.data()?.status !== 'REJECTED')
    ) {
      throw new Error(
        `Duplicate UPI transaction reference: "${input.transactionReference}" has already been submitted.`
      );
    }

    const payload: FirestorePaymentVerificationRequest = stripUndefined({
      ...input,
      status: 'PENDING',
      submittedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    batch.set(doc(db, 'paymentVerificationRequests', input.requestId), payload, { merge: true });
    batch.set(
      doc(db, 'payments', input.paymentId),
      stripUndefined({
        paymentId: input.paymentId,
        restaurantId: input.restaurantId,
        tableSessionId: input.tableSessionId,
        amount: input.submittedAmount,
        paymentMethod: 'UPI',
        status: 'PENDING',
        transactionReference: normalizeOptionalStr(input.transactionReference) ?? undefined,
        createdAt: serverTimestamp(),
      }),
      { merge: true }
    );
    if (input.tableId) {
      batch.set(
        doc(db, 'restaurantTables', input.tableId),
        { status: 'PAYMENT_PENDING', updatedAt: serverTimestamp() },
        { merge: true }
      );
    }
    await batch.commit();

    await notificationEventService
      .emitPersistentEvent(
        {
          eventId: `evt_REQUEST_BILL_${input.requestId}`,
          restaurantId: input.restaurantId,
          eventType: 'REQUEST_BILL',
          recipientRoles: ['counter', 'waiter', 'admin', 'owner', 'customer'],
          tableSessionId: input.tableSessionId,
          orderId: input.orderId || undefined,
          tableId: input.tableId,
          tableNumber: input.tableNumber,
          title: `UPI UTR Submitted — Table ${input.tableNumber}`,
          body: `UTR ${input.transactionReference} for ₹${input.submittedAmount.toFixed(2)} awaiting verification.`,
          clickAction: '/counter',
        },
        { dispatchBackgroundPush: true }
      )
      .catch(() => {});

    return payload;
  }

  /**
   * Counter approves a customer UPI UTR verification request and settles the session
   */
  public static async approveUpiVerification(params: {
    requestId: string;
    restaurantId: string;
    staffId: string;
    staffName: string;
  }): Promise<FirestorePayment> {
    if (!db) {
      throw new Error('Database not initialized');
    }
    const reqRef = doc(db, 'paymentVerificationRequests', params.requestId);
    const reqSnap = await getDoc(reqRef);
    if (!reqSnap.exists()) {
      throw new Error('Verification request not found in Firestore.');
    }
    const reqData = reqSnap.data() as FirestorePaymentVerificationRequest;
    if (reqData.status === 'APPROVED') {
      throw new Error('This request has already been approved.');
    }

    const effectiveRestaurantId = reqData.restaurantId || params.restaurantId;
    const invoice = await this.generateInvoiceForSession(effectiveRestaurantId, reqData.tableSessionId, {
      tableId: reqData.tableId,
      tableNumber: reqData.tableNumber,
      customerId: reqData.customerId || null,
      customerName: reqData.customerName || null,
      customerPhone: reqData.customerPhone || null,
    });
    const payment = await this.settlePayment({
      restaurantId: effectiveRestaurantId,
      invoiceId: invoice.invoiceId,
      tableSessionId: reqData.tableSessionId,
      tableId: reqData.tableId,
      tableNumber: reqData.tableNumber,
      amount: reqData.submittedAmount || invoice.netAmount,
      paymentMethod: 'UPI',
      transactionReference: reqData.transactionReference,
      verifiedByUserId: params.staffId,
    });

    await updateDoc(reqRef, {
      status: 'APPROVED',
      verifiedBy: params.staffId,
      verifierName: params.staffName,
      verifiedAt: serverTimestamp(),
    });

    return payment;
  }

  /**
   * Counter rejects a customer UPI verification request
   */
  public static async rejectUpiVerification(params: {
    requestId: string;
    staffId: string;
    staffName: string;
    reason: string;
  }): Promise<void> {
    if (!db) return;
    const reqRef = doc(db, 'paymentVerificationRequests', params.requestId);
    const reqSnap = await getDoc(reqRef);
    const batch = writeBatch(db);
    batch.set(
      reqRef,
      {
        status: 'REJECTED',
        rejectionReason: params.reason,
        verifiedBy: params.staffId,
        verifierName: params.staffName,
        verifiedAt: serverTimestamp(),
      },
      { merge: true }
    );
    if (reqSnap.exists()) {
      const paymentId = reqSnap.data()?.paymentId;
      if (paymentId) {
        batch.set(
          doc(db, 'payments', paymentId),
          { status: 'FAILED' },
          { merge: true }
        );
      }
    }
    await batch.commit();
  }

  /**
   * Subscribe to customer session invoices
   */
  public static subscribeToInvoicesBySession(
    restaurantId: string,
    tableSessionId: string,
    callback: (invoices: FirestoreInvoice[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !restaurantId || !tableSessionId) return () => {};
    const q = query(
      collection(db, 'invoices'),
      where('restaurantId', '==', restaurantId),
      where('tableSessionId', '==', tableSessionId),
      limit(25)
    );
    return onSnapshot(
      q,
      (snap) => {
        const invoices = snap.docs
          .map((d) => ({ ...d.data(), invoiceId: d.id } as FirestoreInvoice))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        notificationEventService.updateListenerHealth('invoices', 'ACTIVE');
        callback(invoices);
      },
      (err) => {
        notificationEventService.updateListenerHealth('invoices', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to UPI payment verification requests (Counter / Admin / Owner)
   */
  public static subscribeToPaymentVerifications(
    restaurantId: string,
    callback: (requests: FirestorePaymentVerificationRequest[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'paymentVerificationRequests'),
      where('restaurantId', '==', restaurantId),
      limit(150)
    );
    return onSnapshot(
      q,
      (snap) => {
        const reqs = snap.docs
          .map((d) => ({ ...d.data(), requestId: d.id } as FirestorePaymentVerificationRequest))
          .sort((a, b) => toMillis(b.submittedAt) - toMillis(a.submittedAt));
        callback(reqs);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to UPI verification requests for a specific customer table session
   */
  public static subscribeToPaymentVerificationsBySession(
    restaurantId: string,
    tableSessionId: string,
    callback: (requests: FirestorePaymentVerificationRequest[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !restaurantId || !tableSessionId) return () => {};
    const q = query(
      collection(db, 'paymentVerificationRequests'),
      where('restaurantId', '==', restaurantId),
      where('tableSessionId', '==', tableSessionId),
      limit(25)
    );
    return onSnapshot(
      q,
      (snap) => {
        const reqs = snap.docs
          .map((d) => ({ ...d.data(), requestId: d.id } as FirestorePaymentVerificationRequest))
          .sort((a, b) => toMillis(b.submittedAt) - toMillis(a.submittedAt));
        callback(reqs);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  }

  /**
   * Recalculate invoice and order paidAmount / balanceDue / paymentStatus after editing or deleting a payment
   */
  private static async recalculateSessionAfterPaymentChange(
    restaurantId: string,
    tableSessionId: string,
    orderId?: string
  ): Promise<void> {
    if (!db || !tableSessionId) return;
    const [paymentDocs, invoiceDocs, orderDocs] = await Promise.all([
      querySessionDocs('payments', restaurantId, tableSessionId, 50),
      querySessionDocs('invoices', restaurantId, tableSessionId, 25),
      querySessionDocs('orders', restaurantId, tableSessionId, 100),
    ]);

    const totalPaid = Math.round(
      paymentDocs
        .filter((d) => d.data()?.status === 'PAID')
        .reduce((sum, d) => sum + Number(d.data()?.amount || 0), 0) * 100
    ) / 100;

    const batch = writeBatch(db);
    let hasWrites = false;

    invoiceDocs.forEach((invDoc) => {
      const invNet = Number(invDoc.data()?.netAmount || 0);
      const balanceDue = Math.max(0, Math.round((invNet - totalPaid) * 100) / 100);
      const nextStatus =
        invNet > 0 && balanceDue <= 0.01
          ? 'PAID'
          : totalPaid > 0
          ? 'PARTIALLY_PAID'
          : 'ISSUED';
      batch.update(invDoc.ref, {
        paidAmount: totalPaid,
        balanceDue,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    });

    const targetOrders = [...orderDocs];
    if (orderId && !targetOrders.some((o) => o.id === orderId)) {
      const directSnap = await getDoc(doc(db, 'orders', orderId)).catch(() => null);
      if (directSnap && directSnap.exists() && directSnap.data()?.restaurantId === restaurantId) {
        targetOrders.push(directSnap as any);
      }
    }

    targetOrders.forEach((oDoc) => {
      const oData = oDoc.data() as FirestoreOrder;
      if (!oData || ['CANCELLED', 'REJECTED', 'EXPIRED'].includes(oData.status)) return;
      const oTotal = Number(oData.totalAmount || 0);
      const oBalance = Math.max(0, Math.round((oTotal - totalPaid) * 100) / 100);
      const nextPayStatus =
        oTotal > 0 && oBalance <= 0.01
          ? 'PAID'
          : totalPaid > 0
          ? 'PARTIALLY_PAID'
          : 'UNPAID';
      batch.update(oDoc.ref, {
        paymentStatus: nextPayStatus,
        paidAmount: Math.min(oTotal, totalPaid),
        balanceDue: oBalance,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    });

    if (hasWrites) {
      await batch.commit().catch((err) => {
        console.warn('[BillingRepository] Recalculation batch warning:', err);
      });
    }
  }

  /**
   * Edit / correct a payment transaction (amount, method, status, reference) and sync balances
   */
  public static async updatePaymentTransaction(
    restaurantId: string,
    paymentId: string,
    updates: {
      amount?: number;
      paymentMethod?: PaymentMethod;
      status?: 'PENDING' | 'PROCESSING' | 'PARTIALLY_PAID' | 'PAID' | 'FAILED' | 'REFUNDED' | 'CANCELLED';
      transactionReference?: string;
      notes?: string;
    }
  ): Promise<void> {
    if (!db) return;
    const payRef = doc(db, 'payments', paymentId);
    const paySnap = await getDoc(payRef);
    if (!paySnap.exists()) {
      throw new Error('Payment transaction not found in Firestore.');
    }
    const existing = paySnap.data() as FirestorePayment;
    const effectiveRestId = existing.restaurantId || restaurantId;

    const patch: Record<string, any> = { updatedAt: serverTimestamp() };
    if (updates.amount !== undefined && Number.isFinite(updates.amount) && updates.amount > 0) {
      patch.amount = Math.round(updates.amount * 100) / 100;
    }
    if (updates.paymentMethod !== undefined) patch.paymentMethod = updates.paymentMethod;
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.transactionReference !== undefined) {
      patch.transactionReference = normalizeOptionalStr(updates.transactionReference);
    }
    if (updates.notes !== undefined) patch.notes = updates.notes.trim() || null;

    try {
      await updateDoc(payRef, patch);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}`);
      throw err;
    }

    if (existing.tableSessionId) {
      await this.recalculateSessionAfterPaymentChange(
        effectiveRestId,
        existing.tableSessionId,
        existing.orderId || undefined
      );
    }
  }

  /**
   * Permanently delete a payment transaction and recalculate linked invoice/order balances
   */
  public static async deletePaymentTransaction(
    restaurantId: string,
    paymentId: string
  ): Promise<void> {
    if (!db) return;
    const payRef = doc(db, 'payments', paymentId);
    const paySnap = await getDoc(payRef).catch(() => null);
    const existing = paySnap?.exists() ? (paySnap.data() as FirestorePayment) : null;
    const effectiveRestId = existing?.restaurantId || restaurantId;

    try {
      await deleteDoc(payRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `payments/${paymentId}`);
      throw err;
    }

    if (existing?.tableSessionId) {
      await this.recalculateSessionAfterPaymentChange(
        effectiveRestId,
        existing.tableSessionId,
        existing.orderId || undefined
      );
    }
  }

  /**
   * Permanently delete an invoice transaction
   */
  public static async deleteInvoiceTransaction(invoiceId: string): Promise<void> {
    if (!db) return;
    try {
      await deleteDoc(doc(db, 'invoices', invoiceId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `invoices/${invoiceId}`);
      throw err;
    }
  }

  /**
   * Revert or correct a UPI verification request status
   */
  public static async updateUpiVerificationStatus(params: {
    requestId: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    staffId: string;
    staffName: string;
    reason?: string;
  }): Promise<void> {
    if (!db) return;
    try {
      await updateDoc(doc(db, 'paymentVerificationRequests', params.requestId), {
        status: params.status,
        verifiedBy: params.status === 'PENDING' ? null : params.staffId,
        verifierName: params.status === 'PENDING' ? null : params.staffName,
        verifiedAt: params.status === 'PENDING' ? null : serverTimestamp(),
        rejectionReason: params.status === 'REJECTED' ? params.reason || 'Rejected' : null,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `paymentVerificationRequests/${params.requestId}`);
      throw err;
    }
  }

  /**
   * Permanently delete a UPI verification request
   */
  public static async deleteUpiVerificationRequest(requestId: string): Promise<void> {
    if (!db) return;
    try {
      await deleteDoc(doc(db, 'paymentVerificationRequests', requestId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `paymentVerificationRequests/${requestId}`);
      throw err;
    }
  }
}
