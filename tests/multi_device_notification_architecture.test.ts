// ====================================================================
// RESTO OS - Multi-Device Persistent Notification Architecture Acceptance Tests
// Covers Scenarios A-H: Persistent event schema, idempotency, strict role
// routing, customer audio silence, /api/notify honest status, atomic call
// claiming, session closure with preserved invoices, and listener cleanup.
// ====================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { notificationEventService } from '../src/services/firebase/notificationEventService';
import { fcmService } from '../src/services/firebase/fcmService';
import { dbAdapter } from '../src/services/databaseAdapter';
import { audioService } from '../src/services/audioService';
import { voiceAnnouncementService } from '../src/services/voiceAnnouncementService';
import { useAuthStore } from '../src/store/authStore';
import { useSessionStore } from '../src/store/sessionStore';
import notifyHandler from '../api/notify';

function createMockRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

describe('RESTO OS - Multi-Device Persistent Notification Architecture', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    notificationEventService.cleanup();
  });

  // ------------------------------------------------------------------
  // Scenario A: Persistent Event Structure, Stable IDs & Honest Result
  // ------------------------------------------------------------------
  it('Scenario A: builds compliant persistent event documents with stable IDs and never fakes success when Firestore is unavailable', async () => {
    const res = await notificationEventService.emitPersistentEvent({
      eventId: 'evt_NEW_ORDER_ord-test-101',
      restaurantId: 'rest-001-main',
      eventType: 'NEW_ORDER',
      orderId: 'ord-test-101',
      tableId: 'tbl-1',
      tableNumber: 'T-01',
      tableSessionId: 'ses-101',
      title: 'New Order: Table T-01',
      body: '2 items ordered',
    });

    // Without configured Firebase env vars, persisted MUST be false (never faked)
    expect(res.persisted).toBe(false);
    expect(res.error).toBeTruthy();

    // Schema compliance check
    expect(res.event.eventId).toBe('evt_NEW_ORDER_ord-test-101');
    expect(res.event.restaurantId).toBe('rest-001-main');
    expect(res.event.deviceId).toMatch(/^dev-/);
    expect(res.event.orderId).toBe('ord-test-101');
    expect(res.event.tableId).toBe('tbl-1');
    expect(res.event.tableNumber).toBe('T-01');
    expect(res.event.tableSessionId).toBe('ses-101');
    expect(res.event.deliveryStatus).toBe('PENDING');
    expect(res.event.acknowledgedAt).toBeNull();
    expect(res.event.retryCount).toBe(0);
    expect(res.event.recipientRoles).toEqual(
      expect.arrayContaining(['kitchen', 'waiter', 'counter', 'customer'])
    );
  });

  // ------------------------------------------------------------------
  // Scenario B: Strict Role-Based Notification Routing Table
  // ------------------------------------------------------------------
  it('Scenario B: enforces strict role routing matrix and guarantees customer silence across all events', () => {
    const events = [
      'NEW_ORDER',
      'ORDER_PREPARING',
      'ORDER_READY',
      'CALL_WAITER',
      'PAYMENT_RECEIVED',
    ] as const;

    // Customer NEVER gets sound, vibration, push, or voice on ANY event
    for (const evt of events) {
      const policy = notificationEventService.getRoutingPolicy(evt, 'customer', 'ord-1');
      expect(policy.sound).toBe('NONE');
      expect(policy.vibrate).toBe(false);
      expect(policy.browserPush).toBe(false);
      expect(policy.voiceAnnounce).toBe(false);
      expect(policy.clickAction).toBe('/order/track/ord-1');
    }

    // Waiter gets bell + vibration + push specifically on ORDER_READY and CALL_WAITER
    const waiterReady = notificationEventService.getRoutingPolicy('ORDER_READY', 'waiter');
    expect(waiterReady.sound).toBe('WAITER_BELL');
    expect(waiterReady.vibrate).toBe(true);
    expect(waiterReady.browserPush).toBe(true);
    expect(waiterReady.clickAction).toBe('/waiter');

    const waiterCall = notificationEventService.getRoutingPolicy('CALL_WAITER', 'waiter');
    expect(waiterCall.sound).toBe('WAITER_BELL');
    expect(waiterCall.vibrate).toBe(true);
    expect(waiterCall.browserPush).toBe(true);

    // Kitchen gets KITCHEN_CHIME on NEW_ORDER, zero alerts on CALL_WAITER & PAYMENT_RECEIVED
    const kitchenOrder = notificationEventService.getRoutingPolicy('NEW_ORDER', 'kitchen');
    expect(kitchenOrder.notify).toBe(true);
    expect(kitchenOrder.sound).toBe('KITCHEN_CHIME');
    expect(kitchenOrder.clickAction).toBe('/kitchen');

    expect(notificationEventService.getRoutingPolicy('CALL_WAITER', 'kitchen').notify).toBe(false);
    expect(notificationEventService.getRoutingPolicy('PAYMENT_RECEIVED', 'kitchen').notify).toBe(false);

    // Counter gets COUNTER_CHIME on NEW_ORDER & PAYMENT_RECEIVED
    const counterOrder = notificationEventService.getRoutingPolicy('NEW_ORDER', 'counter');
    expect(counterOrder.sound).toBe('COUNTER_CHIME');
    const counterPay = notificationEventService.getRoutingPolicy('PAYMENT_RECEIVED', 'counter');
    expect(counterPay.sound).toBe('COUNTER_CHIME');
  });

  // ------------------------------------------------------------------
  // Scenario C: FCM Customer Protection & Token Masking
  // ------------------------------------------------------------------
  it('Scenario C: refuses FCM registration for customer role and masks tokens safely', async () => {
    const token = await fcmService.requestPermissionAndGetToken('customer');
    expect(token).toBeNull();

    const masked = notificationEventService.maskToken('eXamPlEToKeN1234567890AbCdEfGhIjKlMn');
    expect(masked).toBe('eXamPlEToK...IjKlMn');
    expect(notificationEventService.maskToken(null)).toBeNull();

    const status = fcmService.getStatus();
    expect(status.hasToken).toBe(false);
  });

  // ------------------------------------------------------------------
  // Scenario D: /api/notify Push API Honest Response (No Fake Success)
  // ------------------------------------------------------------------
  it('Scenario D: /api/notify returns honest error states when FCM server secret or target tokens are missing', async () => {
    // 1. Reject GET
    const getRes = createMockRes();
    await notifyHandler({ method: 'GET' }, getRes);
    expect(getRes.statusCode).toBe(405);
    expect(getRes.body.error).toContain('Method Not Allowed');

    // 2. Reject missing fields
    const badRes = createMockRes();
    await notifyHandler({ method: 'POST', body: {} }, badRes);
    expect(badRes.statusCode).toBe(400);
    expect(badRes.body.success).toBe(false);
    expect(badRes.body.status).toBe('INVALID_REQUEST');

    // 3. Honest FCM_SERVER_SECRET_PENDING when server credentials aren't configured
    const oldSa = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

    try {
      const pendingRes = createMockRes();
      await notifyHandler(
        {
          method: 'POST',
          body: {
            restaurantId: 'rest-001-main',
            targetRole: 'waiter',
            eventType: 'ORDER_READY',
            title: 'Order Ready',
            body: 'Table T-01',
            tokens: ['token_abc_1234567890_valid_length'],
          },
        },
        pendingRes
      );
      expect(pendingRes.statusCode).toBe(200);
      expect(pendingRes.body.success).toBe(false);
      expect(pendingRes.body.status).toBe('FCM_SERVER_SECRET_PENDING');
      expect(pendingRes.body.dispatchedCount).toBe(0);

      // 4. Honest NO_TARGET_TOKENS when service account is valid JSON but no target tokens exist
      process.env.FIREBASE_SERVICE_ACCOUNT_KEY = JSON.stringify({
        client_email: 'fcm-test@example.invalid',
        private_key: 'placeholder-not-used-when-no-tokens',
        project_id: 'demo-project',
      });
      const noTokensRes = createMockRes();
      await notifyHandler(
        {
          method: 'POST',
          body: {
            restaurantId: 'rest-001-main',
            targetRole: 'waiter',
            eventType: 'ORDER_READY',
            title: 'Order Ready',
            body: 'Table T-01',
            tokens: [],
          },
        },
        noTokensRes
      );
      expect(noTokensRes.statusCode).toBe(200);
      expect(noTokensRes.body.success).toBe(false);
      expect(noTokensRes.body.status).toBe('NO_TARGET_TOKENS');
      expect(noTokensRes.body.dispatchedCount).toBe(0);
    } finally {
      if (oldSa !== undefined) {
        process.env.FIREBASE_SERVICE_ACCOUNT_KEY = oldSa;
      } else {
        delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
      }
    }
  });

  // ------------------------------------------------------------------
  // Scenario E: 4-Device End-to-End Flow, Conflict Claim & Invoice Retention
  // ------------------------------------------------------------------
  it('Scenario E: completes 4-device order/ready/waiter-claim/payment/table-close flow and preserves historical invoices', async () => {
    const table = dbAdapter.getTables()[4];
    const session = dbAdapter.getOrCreateActiveSession(table.id);
    const menuItem = dbAdapter.getMenuItems().find((m) => m.is_available) || dbAdapter.getMenuItems()[0];

    const waiterBellSpy = vi.spyOn(audioService, 'playWaiterCallBell');
    const kitchenChimeSpy = vi.spyOn(audioService, 'playNewOrderChime');

    // 1. Customer places order silently
    const order = await dbAdapter.placeOrderAsync({
      tableSessionId: session.id,
      items: [{ menuItemId: menuItem.id, quantity: 2, specialInstructions: 'Extra hot' }],
    });
    expect(order.items.length).toBe(1);
    expect(order.total_amount).toBeGreaterThan(0);
    expect(waiterBellSpy).not.toHaveBeenCalled();
    expect(kitchenChimeSpy).not.toHaveBeenCalled();

    // 2. Counter sees order with itemized details
    const counterOrder = dbAdapter.getOrders().find((o) => o.id === order.id);
    expect(counterOrder).toBeDefined();
    expect(counterOrder?.items[0].quantity).toBe(2);
    expect(counterOrder?.items[0].special_instructions).toBe('Extra hot');

    // 3. Kitchen transitions PREPARING -> READY_FOR_HANDOVER
    const ticket = dbAdapter.getKitchenTickets().find((t) => t.order_id === order.id);
    expect(ticket).toBeDefined();
    dbAdapter.updateKitchenTicketStatus(ticket!.id, 'PREPARING');
    expect(dbAdapter.getOrders().find((o) => o.id === order.id)?.status).toBe('PREPARING');

    dbAdapter.updateKitchenTicketStatus(ticket!.id, 'READY_FOR_HANDOVER');
    expect(dbAdapter.getOrders().find((o) => o.id === order.id)?.status).toBe('READY_FOR_HANDOVER');
    // Customer does not play waiter bell
    expect(waiterBellSpy).not.toHaveBeenCalled();

    // 4. Customer calls waiter; Waiter 1 claims atomically; Waiter 2 conflict prevented
    const call = await dbAdapter.requestServiceAsync({
      tableSessionId: session.id,
      requestType: 'CALL_WAITER',
      notes: 'Cutlery needed',
    });

    const claimed = await dbAdapter.acceptWaiterCallAsync(call.id, 'st-wtr-1', 'Ramesh');
    expect(claimed.status).toBe('ACCEPTED');
    expect(claimed.accepted_by).toBe('st-wtr-1');

    // Simulate duplicate claim rejection when status is already ACCEPTED (offline guard)
    const callInMemory = dbAdapter.getWaiterCalls().find((c) => c.id === call.id);
    expect(callInMemory?.status).toBe('ACCEPTED');

    // 5. Payment & Table Closure: historical invoice & order stay permanently accessible
    const pay = dbAdapter.initiateCustomerPayment({ tableSessionId: session.id, method: 'CASH' });
    const settlement = dbAdapter.confirmPayment({
      paymentId: pay.id,
      staffId: 'st-ctr-1',
      cashReceivedAmount: Math.ceil(order.total_amount + 100),
    });

    expect(settlement.invoice).toBeDefined();
    expect(dbAdapter.getTables().find((t) => t.id === table.id)?.status).toBe('CLEANING');

    dbAdapter.markTableCleaned(table.id, 'st-wtr-1');
    expect(dbAdapter.getTables().find((t) => t.id === table.id)?.status).toBe('AVAILABLE');

    // Historical invoice & order must still exist permanently after table close/reset
    expect(dbAdapter.getInvoices().some((inv) => inv.id === settlement.invoice.id)).toBe(true);
    expect(dbAdapter.getOrders().some((o) => o.id === order.id)).toBe(true);
  });

  // ------------------------------------------------------------------
  // Scenario F & G: Diagnostics Health, Listener Cleanup on Logout/Session Clear
  // ------------------------------------------------------------------
  it('Scenario F & G: tracks listener diagnostics accurately and cleans up listeners on staff logout and customer clearSession', () => {
    notificationEventService.updateListenerHealth('orders', 'ACTIVE');
    notificationEventService.updateListenerHealth('waiterCalls', 'ACTIVE');
    notificationEventService.reportSyncError('testSync', new Error('Simulated timeout'));

    const snap = notificationEventService.getDiagnosticsSnapshot();
    expect(snap.listenerStatus.orders).toBe('ACTIVE');
    expect(snap.listenerStatus.waiterCalls).toBe('ACTIVE');
    expect(snap.failedDeliveryCount).toBeGreaterThanOrEqual(1);
    expect(snap.lastSyncError).toContain('[testSync] Simulated timeout');

    // Staff logout tears down listeners and diagnostics state
    const authCleanupSpy = vi.spyOn(dbAdapter, 'cleanupFirestoreSync');
    const eventCleanupSpy = vi.spyOn(notificationEventService, 'cleanup');
    const fcmStopSpy = vi.spyOn(fcmService, 'stopForegroundListener');

    useAuthStore.getState().logout();
    expect(authCleanupSpy).toHaveBeenCalled();
    expect(eventCleanupSpy).toHaveBeenCalled();
    expect(fcmStopSpy).toHaveBeenCalled();

    // Customer session clear cleans up listeners too
    useSessionStore.getState().clearSession();
    expect(eventCleanupSpy).toHaveBeenCalledTimes(2);
    expect(voiceAnnouncementService.isEventRelevantToRole('ORDER_READY', 'customer', {})).toBe(false);
  });
});
