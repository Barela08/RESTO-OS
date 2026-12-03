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
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreInvoice,
  FirestorePayment,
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
  amount: number;
  paymentMethod: PaymentMethod;
  transactionReference?: string;
  cashTenderedAmount?: number;
  verifiedByUserId: string;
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

    const sessionSnap = await getDoc(doc(db, 'tableSessions', tableSessionId));
    if (!sessionSnap.exists()) {
      throw new Error('Table session not found');
    }
    const sessionData = sessionSnap.data();

    const ordersQ = query(
      collection(db, 'orders'),
      where('tableSessionId', '==', tableSessionId)
    );
    const ordersSnap = await getDocs(ordersQ);
    const orders = ordersSnap.docs.map((d) => d.data() as FirestoreOrder);

    const orderIds = ordersSnap.docs.map((d) => d.id);
    const subtotal = orders.reduce((sum, o) => sum + (o.subtotalAmount || 0), 0);
    const cgstAmount = Math.round(subtotal * 0.025 * 100) / 100;
    const sgstAmount = Math.round(subtotal * 0.025 * 100) / 100;
    const discountAmount = orders.reduce((sum, o) => sum + (o.discountAmount || 0), 0);
    const netAmount = Math.round((subtotal + cgstAmount + sgstAmount - discountAmount) * 100) / 100;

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
   * Settle invoice payment atomically, emit persistent PAYMENT_RECEIVED event,
   * close table session, and update table status to CLEANING while keeping invoices permanently.
   */
  public static async settlePayment(input: SettlePaymentInput): Promise<FirestorePayment> {
    if (!db) {
      throw new Error('Database not initialized');
    }

    const existingPaymentQ = query(
      collection(db, 'payments'),
      where('invoiceId', '==', input.invoiceId),
      where('status', '==', 'PAID')
    );
    const existingPaymentSnap = await getDocs(existingPaymentQ);
    if (!existingPaymentSnap.empty) {
      const d = existingPaymentSnap.docs[0];
      return { ...d.data(), paymentId: d.id } as FirestorePayment;
    }

    const paymentId = `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const cashChangeAmount =
      input.paymentMethod === 'CASH' && input.cashTenderedAmount
        ? Math.max(0, input.cashTenderedAmount - input.amount)
        : 0;

    const paymentPayload: FirestorePayment = {
      paymentId,
      restaurantId: input.restaurantId,
      invoiceId: input.invoiceId,
      tableSessionId: input.tableSessionId,
      amount: input.amount,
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

    const payRef = doc(db, 'payments', paymentId);
    batch.set(payRef, paymentPayload);

    const invRef = doc(db, 'invoices', input.invoiceId);
    const invSnap = await getDoc(invRef).catch(() => null);
    if (invSnap && invSnap.exists()) {
      batch.update(invRef, {
        status: 'PAID',
        paidAt: serverTimestamp(),
      });
    }

    const sessionRef = doc(db, 'tableSessions', input.tableSessionId);
    const sesSnap = await getDoc(sessionRef).catch(() => null);
    if (sesSnap && sesSnap.exists()) {
      batch.update(sessionRef, {
        status: 'COMPLETED',
        closedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const ordersQ = query(
      collection(db, 'orders'),
      where('tableSessionId', '==', input.tableSessionId)
    );
    const ordersSnap = await getDocs(ordersQ);
    ordersSnap.docs.forEach((oDoc) => {
      batch.update(oDoc.ref, {
        paymentStatus: 'PAID',
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();

    await TableRepository.closeTableSessionAndUpdateTable({
      restaurantId: input.restaurantId,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      nextTableStatus: 'CLEANING',
      tableSessionId: input.tableSessionId,
    });

    await notificationEventService.emitPersistentEvent(
      {
        eventId: `evt_PAYMENT_RECEIVED_${paymentId}`,
        restaurantId: input.restaurantId,
        eventType: 'PAYMENT_RECEIVED',
        recipientRoles: ['counter', 'waiter', 'admin', 'owner', 'customer'],
        tableSessionId: input.tableSessionId,
        tableId: input.tableId,
        tableNumber: input.tableNumber || input.tableId,
        title: `Payment Received — Table ${input.tableNumber || input.tableId}`,
        body: `₹${input.amount} paid via ${input.paymentMethod}`,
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
}
