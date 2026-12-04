// ====================================================================
// RESTO OS - Firestore Billing, Invoicing & Settlement Repository
// Handles invoice compilation, payment verification & daily collections
// ====================================================================

import { db } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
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

export class BillingRepository {
  /**
   * Aggregate active orders for a table session into a formal GST tax invoice
   */
  public static async generateInvoiceForSession(
    restaurantId: string,
    tableSessionId: string
  ): Promise<FirestoreInvoice> {
    if (!db) {
      throw new Error('Database not initialized');
    }

    const existingQ = query(
      collection(db, 'invoices'),
      where('tableSessionId', '==', tableSessionId)
    );
    const existingSnap = await getDocs(existingQ);
    if (!existingSnap.empty) {
      const d = existingSnap.docs[0];
      return { ...d.data(), invoiceId: d.id } as FirestoreInvoice;
    }

    const [sessionSnap, restaurantSnap] = await Promise.all([
      getDoc(doc(db, 'tableSessions', tableSessionId)),
      getDoc(doc(db, 'restaurants', restaurantId)).catch(() => null),
    ]);
    if (!sessionSnap.exists()) {
      throw new Error('Table session not found');
    }
    const sessionData = sessionSnap.data();
    const rawSettings = restaurantSnap?.exists() ? restaurantSnap.data()?.settings : undefined;
    const rawCgst = Number(rawSettings?.cgstRate ?? 0.025);
    const rawSgst = Number(rawSettings?.sgstRate ?? 0.025);
    const cgstDecimal = rawCgst > 1 ? rawCgst / 100 : rawCgst;
    const sgstDecimal = rawSgst > 1 ? rawSgst / 100 : rawSgst;

    const ordersQ = query(
      collection(db, 'orders'),
      where('tableSessionId', '==', tableSessionId)
    );
    const ordersSnap = await getDocs(ordersQ);
    const orders = ordersSnap.docs
      .map((d) => d.data() as FirestoreOrder)
      .filter(
        (o) =>
          o.status !== 'CANCELLED' &&
          o.status !== 'REJECTED' &&
          o.status !== 'EXPIRED' &&
          o.status !== 'PENDING_CONFIRMATION'
      );

    const orderIds = orders.map((o) => o.orderId);
    const subtotal = orders.reduce((sum, o) => sum + (o.subtotalAmount || 0), 0);
    const cgstAmount = Math.round(subtotal * cgstDecimal * 100) / 100;
    const sgstAmount = Math.round(subtotal * sgstDecimal * 100) / 100;
    const discountAmount = orders.reduce((sum, o) => sum + (o.discountAmount || 0), 0);
    const netAmount = Math.max(0, Math.round((subtotal + cgstAmount + sgstAmount - discountAmount) * 100) / 100);

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const invoiceId = `inv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const invoiceNumber = `INV-${dateStr}-${Math.floor(1000 + Math.random() * 9000)}`;

    const invoicePayload: FirestoreInvoice = {
      invoiceId,
      invoiceNumber,
      restaurantId,
      tableSessionId,
      tableId: sessionData.tableId,
      tableNumber: sessionData.tableNumber,
      customerId: sessionData.customerId || null,
      customerName: sessionData.customerName || null,
      customerPhone: sessionData.customerPhone || null,
      orderIds,
      subtotalAmount: subtotal,
      cgstAmount,
      sgstAmount,
      discountAmount,
      netAmount,
      paidAmount: 0,
      balanceDue: netAmount,
      status: 'ISSUED',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'invoices', invoiceId), invoicePayload);

    await updateDoc(doc(db, 'tableSessions', tableSessionId), {
      status: 'PAYMENT_PENDING',
      totalAmount: netAmount,
      updatedAt: serverTimestamp(),
    });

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

    // 1. Idempotency check (prevents double-click or retry duplicate payments)
    if (input.idempotencyKey) {
      const idempQ = query(
        collection(db, 'payments'),
        where('idempotencyKey', '==', input.idempotencyKey),
        limit(1)
      );
      const idempSnap = await getDocs(idempQ);
      if (!idempSnap.empty) {
        const d = idempSnap.docs[0];
        return { ...d.data(), paymentId: d.id } as FirestorePayment;
      }
    }

    const invRef = doc(db, 'invoices', input.invoiceId);
    const [invSnap, priorPaymentsSnap, ordersSnap, sessionSnap] = await Promise.all([
      getDoc(invRef).catch(() => null),
      getDocs(
        query(
          collection(db, 'payments'),
          where('tableSessionId', '==', input.tableSessionId),
          where('status', '==', 'PAID')
        )
      ),
      getDocs(query(collection(db, 'orders'), where('tableSessionId', '==', input.tableSessionId))),
      getDoc(doc(db, 'tableSessions', input.tableSessionId)).catch(() => null),
    ]);

    const invoiceNet = invSnap && invSnap.exists()
      ? Number(invSnap.data()?.netAmount || 0)
      : ordersSnap.docs
          .map((d) => d.data() as FirestoreOrder)
          .filter((o) => !['CANCELLED', 'REJECTED', 'EXPIRED'].includes(o.status))
          .reduce((s, o) => s + Number(o.totalAmount || 0), 0);

    const alreadyPaid = priorPaymentsSnap.docs.reduce(
      (sum, d) => sum + Number(d.data()?.amount || 0),
      0
    );
    const remainingDue = Math.max(0, Math.round((invoiceNet - alreadyPaid) * 100) / 100);

    if (invoiceNet > 0 && remainingDue <= 0.01) {
      throw new Error('This bill has already been paid in full. Duplicate payment blocked.');
    }

    const appliedAmount =
      invoiceNet > 0 ? Math.min(Math.round(input.amount * 100) / 100, remainingDue) : input.amount;
    const newTotalPaid = Math.round((alreadyPaid + appliedAmount) * 100) / 100;
    const newBalanceDue = Math.max(0, Math.round((invoiceNet - newTotalPaid) * 100) / 100);
    const isFullyPaid = invoiceNet <= 0 || newBalanceDue <= 0.01;

    const paymentId = `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const cashChangeAmount =
      input.paymentMethod === 'CASH' && input.cashTenderedAmount
        ? Math.max(0, input.cashTenderedAmount - appliedAmount)
        : 0;

    const paymentPayload: FirestorePayment = {
      paymentId,
      restaurantId: input.restaurantId,
      invoiceId: input.invoiceId,
      orderId: input.orderId,
      idempotencyKey: input.idempotencyKey,
      isPartial: !isFullyPaid,
      tableSessionId: input.tableSessionId,
      amount: appliedAmount,
      paymentMethod: input.paymentMethod,
      status: 'PAID',
      transactionReference: input.transactionReference,
      cashTenderedAmount: input.cashTenderedAmount,
      cashChangeAmount,
      verifiedByUserId: input.verifiedByUserId,
      createdAt: serverTimestamp(),
      completedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'payments', paymentId), paymentPayload);

    if (invSnap && invSnap.exists()) {
      batch.update(invRef, {
        paidAmount: newTotalPaid,
        balanceDue: newBalanceDue,
        status: isFullyPaid ? 'PAID' : 'PARTIALLY_PAID',
        ...(isFullyPaid ? { paidAt: serverTimestamp() } : {}),
      });
    }

    if (sessionSnap && sessionSnap.exists()) {
      batch.update(doc(db, 'tableSessions', input.tableSessionId), {
        status: isFullyPaid && input.closeSessionOnFullSettlement !== false ? 'COMPLETED' : 'PAYMENT_PENDING',
        ...(isFullyPaid && input.closeSessionOnFullSettlement !== false ? { closedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    ordersSnap.docs.forEach((oDoc) => {
      const oData = oDoc.data() as FirestoreOrder;
      if (['CANCELLED', 'REJECTED', 'EXPIRED'].includes(oData.status)) return;
      const oTotal = Number(oData.totalAmount || 0);
      batch.update(oDoc.ref, {
        paymentStatus: isFullyPaid ? 'PAID' : 'PARTIALLY_PAID',
        paidAmount: isFullyPaid ? oTotal : Math.min(oTotal, newTotalPaid),
        balanceDue: isFullyPaid ? 0 : Math.max(0, Math.round((oTotal - newTotalPaid) * 100) / 100),
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();

    if (isFullyPaid && input.closeSessionOnFullSettlement !== false) {
      await TableRepository.closeTableSessionAndUpdateTable({
        restaurantId: input.restaurantId,
        tableId: input.tableId,
        tableNumber: input.tableNumber,
        nextTableStatus: 'CLEANING',
        tableSessionId: input.tableSessionId,
      });
    }

    await notificationEventService.emitPersistentEvent(
      {
        eventId: `evt_PAYMENT_RECEIVED_${paymentId}`,
        restaurantId: input.restaurantId,
        eventType: 'PAYMENT_RECEIVED',
        recipientRoles: ['counter', 'waiter', 'admin', 'owner', 'customer'],
        tableSessionId: input.tableSessionId,
        tableId: input.tableId,
        tableNumber: input.tableNumber || input.tableId,
        title: `${isFullyPaid ? 'Payment Received' : 'Partial Payment Received'} — Table ${input.tableNumber || input.tableId}`,
        body: `₹${appliedAmount} paid via ${input.paymentMethod}${isFullyPaid ? '' : ` (Balance ₹${newBalanceDue})`}`,
        spokenText: `Payment received for Table ${input.tableNumber || input.tableId}.`,
        clickAction: '/counter',
      },
      { dispatchBackgroundPush: true }
    );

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
      where('status', '==', 'PAID')
    );
    const snap = await getDocs(q);

    let totalRevenue = 0;
    let cashRevenue = 0;
    let upiRevenue = 0;
    let cardRevenue = 0;

    snap.docs.forEach((d) => {
      const p = d.data() as FirestorePayment;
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
      paidInvoicesCount: snap.size,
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
      where('restaurantId', '==', restaurantId)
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
      where('restaurantId', '==', restaurantId)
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
    const paymentDoc: FirestorePayment = {
      paymentId,
      restaurantId: input.restaurantId,
      invoiceId: input.invoiceId || '',
      tableSessionId: input.tableSessionId,
      amount: input.amount,
      paymentMethod: input.method,
      status,
      transactionReference: input.transactionReference || undefined,
      createdAt: serverTimestamp(),
    };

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

    const payload: FirestorePaymentVerificationRequest = {
      ...input,
      status: 'PENDING',
      submittedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'paymentVerificationRequests', input.requestId), payload, { merge: true });
    batch.set(
      doc(db, 'payments', input.paymentId),
      {
        paymentId: input.paymentId,
        restaurantId: input.restaurantId,
        tableSessionId: input.tableSessionId,
        amount: input.submittedAmount,
        paymentMethod: 'UPI',
        status: 'PENDING',
        transactionReference: input.transactionReference,
        createdAt: serverTimestamp(),
      },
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

    const invoice = await this.generateInvoiceForSession(params.restaurantId, reqData.tableSessionId);
    const payment = await this.settlePayment({
      restaurantId: params.restaurantId,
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
}
