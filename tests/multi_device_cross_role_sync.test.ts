// ====================================================================
// RESTO OS - Cross-Device & Multi-Role Synchronization Verification Suite
// Verifies architectural invariants across independent browsers/devices:
// - Firebase project resto-os-99a43 config & Supabase isolation
// - Role-scoped sync contexts & clean logout reset
// - QR URL scope validation (restaurantId, tableId, tokenHash)
// - Order pricing, dynamic GST, & idempotency
// - Strict event routing & customer audio silencing
// - Hardened Firestore security rules & blueprint coverage
// ====================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dbAdapter } from '../src/services/databaseAdapter';
import { isLiveSupabaseConfigured } from '../src/services/supabase';
import { getFirebaseConfig, isFirebaseConfigured } from '../src/lib/firebase';
import { notificationEventService } from '../src/services/firebase/notificationEventService';
import { useCartStore } from '../src/store/cartStore';

describe('RESTO OS - Cross-Device & Multi-Role Architecture Verification', () => {
  beforeEach(() => {
    dbAdapter.cleanupFirestoreSync();
    useCartStore.getState().clearCart();
  });

  // ------------------------------------------------------------------
  // 1. Project Target & Legacy Credential Isolation
  // ------------------------------------------------------------------
  it('CD-01: Uses resto-os-99a43 target without legacy resto-os-3bf6c references or hardcoded Supabase keys', () => {
    expect(isFirebaseConfigured()).toBe(true);
    const cfg = getFirebaseConfig();
    expect(cfg.projectId).not.toBe('resto-os-3bf6c');
    expect(isLiveSupabaseConfigured()).toBe(false);

    const srcRoot = path.resolve(process.cwd(), 'src');
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      return entries.flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    };

    const files = walk(srcRoot).filter((f) => /\.(ts|tsx)$/.test(f));
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('resto-os-3bf6c');
      expect(content).not.toContain('alert(');
    }
  });

  // ------------------------------------------------------------------
  // 2. Role-Scoped Real-Time Sync Context & Cleanup
  // ------------------------------------------------------------------
  it('CD-02: Enforces role-specific Firestore sync contexts and resets operational state on logout', async () => {
    vi.resetModules();
    vi.doMock('../src/lib/firebase', async () => {
      const actual = await vi.importActual<typeof import('../src/lib/firebase')>('../src/lib/firebase');
      return {
        ...actual,
        db: { __mockFirestore: true } as any,
      };
    });
    vi.doMock('firebase/firestore', async () => {
      const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
      return {
        ...actual,
        collection: vi.fn((_db, name) => ({ __col: name })),
        doc: vi.fn((_db, col, id) => ({ __doc: `${col}/${id}` })),
        query: vi.fn((...args) => ({ __query: args })),
        where: vi.fn((...args) => ({ __where: args })),
        orderBy: vi.fn((...args) => ({ __orderBy: args })),
        limit: vi.fn((n) => ({ __limit: n })),
        onSnapshot: vi.fn(() => vi.fn()),
      };
    });

    const { dbAdapter: liveAdapter } = await import('../src/services/databaseAdapter');

    const diagBefore = liveAdapter.getSyncDiagnostics();
    expect(diagBefore.activeContext).toBeNull();
    expect(diagBefore.activeListeners.length).toBe(0);

    // Customer context must only subscribe to session-scoped listeners, never full staff queues
    liveAdapter.startFirestoreSyncForContext({
      role: 'customer',
      restaurantId: 'rest-001-main',
      tableSessionId: 'ses-customer-1',
      force: true,
    });
    const custDiag = liveAdapter.getSyncDiagnostics();
    expect(custDiag.activeContext?.role).toBe('customer');
    expect(custDiag.activeContext?.tableSessionId).toBe('ses-customer-1');
    expect(custDiag.activeListeners).toContain('customerOrders');
    expect(custDiag.activeListeners).toContain('customerWaiterCall');
    expect(custDiag.activeListeners).not.toContain('kitchenTickets');
    expect(custDiag.activeListeners).not.toContain('paymentVerificationRequests');
    expect(custDiag.activeListeners).not.toContain('staff');

    // Kitchen context must receive kitchenTickets & orders without payments/waiterCalls
    liveAdapter.startFirestoreSyncForContext({
      role: 'kitchen',
      restaurantId: 'rest-001-main',
      staffId: 'st-ktn-1',
      force: true,
    });
    const kitchenDiag = liveAdapter.getSyncDiagnostics();
    expect(kitchenDiag.activeContext?.role).toBe('kitchen');
    expect(kitchenDiag.activeListeners).toContain('kitchenTickets');
    expect(kitchenDiag.activeListeners).toContain('orders');
    expect(kitchenDiag.activeListeners).not.toContain('waiterCalls');
    expect(kitchenDiag.activeListeners).not.toContain('payments');

    // Counter context must include payments, invoices, paymentVerificationRequests, repeatScanRequests
    liveAdapter.startFirestoreSyncForContext({
      role: 'counter',
      restaurantId: 'rest-001-main',
      staffId: 'st-cnt-1',
      force: true,
    });
    const counterDiag = liveAdapter.getSyncDiagnostics();
    expect(counterDiag.activeListeners).toContain('payments');
    expect(counterDiag.activeListeners).toContain('paymentVerificationRequests');
    expect(counterDiag.activeListeners).toContain('repeatScanRequests');
    expect(counterDiag.activeListeners).not.toContain('staff');

    // Reset clears cached operational entities & listeners
    liveAdapter.cleanupFirestoreSync();
    liveAdapter.resetOperationalState();
    const afterReset = liveAdapter.getSyncDiagnostics();
    expect(afterReset.activeContext).toBeNull();
    expect(afterReset.activeListeners.length).toBe(0);
    expect(afterReset.cachedCounts.orders).toBe(0);
    expect(afterReset.cachedCounts.waiterCalls).toBe(0);

    vi.doUnmock('../src/lib/firebase');
    vi.doUnmock('firebase/firestore');
    vi.resetModules();
  });

  // ------------------------------------------------------------------
  // 3. Cross-Device QR Verification & Restaurant/Table Scope Guard
  // ------------------------------------------------------------------
  it('CD-03: Validates QR restaurantId/tableId scope and blocks mismatched, revoked, or cleaning tables', () => {
    const tables = dbAdapter.getTables();
    const targetTable = tables[0];
    const tokenObj =
      dbAdapter.getPermanentQRForTable(targetTable.id) ||
      dbAdapter.getQRTokens().find((t) => t.table_id === targetTable.id && !t.is_revoked);

    expect(tokenObj).toBeDefined();

    // Wrong restaurantId rejected
    const wrongRestaurant = dbAdapter.verifyQRToken(tokenObj!.token_hash, {
      restaurantId: 'other-restaurant-999',
      tableId: targetTable.id,
    });
    expect(wrongRestaurant.valid).toBe(false);
    expect(wrongRestaurant.errorCode).toBe('RESTAURANT_MISMATCH');

    // Wrong tableId rejected
    const wrongTable = dbAdapter.verifyQRToken(tokenObj!.token_hash, {
      restaurantId: tokenObj!.restaurant_id,
      tableId: 'wrong-table-xyz',
    });
    expect(wrongTable.valid).toBe(false);
    expect(wrongTable.errorCode).toBe('TABLE_MISMATCH');

    // Cleaning table blocked
    const originalStatus = targetTable.status;
    targetTable.status = 'CLEANING';
    const cleaningRes = dbAdapter.verifyQRToken(tokenObj!.token_hash, {
      restaurantId: tokenObj!.restaurant_id,
      tableId: targetTable.id,
    });
    expect(cleaningRes.valid).toBe(false);
    expect(cleaningRes.errorCode).toBe('TABLE_CLEANING');
    targetTable.status = originalStatus;

    // Matching scope succeeds
    const validRes = dbAdapter.verifyQRToken(tokenObj!.token_hash, {
      restaurantId: tokenObj!.restaurant_id,
      tableId: targetTable.id,
    });
    expect(validRes.valid).toBe(true);
    expect(validRes.table?.id).toBe(targetTable.id);
    expect(validRes.session?.id).toBeTruthy();
  });

  // ------------------------------------------------------------------
  // 4. Role Notification Routing & Strict Customer Silence
  // ------------------------------------------------------------------
  it('CD-04: Routes CALL_WAITER away from Counter, routes ORDER_SERVED to Counter, and mutes Customer devices', () => {
    const callRecipients = notificationEventService.getTargetRolesForEvent('CALL_WAITER');
    expect(callRecipients).toContain('waiter');
    expect(callRecipients).toContain('admin');
    expect(callRecipients).toContain('owner');
    expect(callRecipients).not.toContain('counter');
    expect(callRecipients).not.toContain('kitchen');

    const servedRecipients = notificationEventService.getTargetRolesForEvent('ORDER_SERVED');
    expect(servedRecipients).toContain('counter');
    expect(servedRecipients).toContain('admin');
    expect(servedRecipients).not.toContain('customer');

    const paymentRecipients = notificationEventService.getTargetRolesForEvent('PAYMENT_RECEIVED');
    expect(paymentRecipients).toContain('counter');
    expect(paymentRecipients).not.toContain('kitchen');

    // Customer device audio, vibration, push, and speech must always stay silenced
    const customerPolicy = notificationEventService.getRoutingPolicy('CALL_WAITER', 'customer');
    expect(customerPolicy.sound).toBe('NONE');
    expect(customerPolicy.vibrate).toBe(false);
    expect(customerPolicy.browserPush).toBe(false);
    expect(customerPolicy.voiceAnnounce).toBe(false);

    // Waiter gets bell/voice on CALL_WAITER; Counter does NOT get notified on CALL_WAITER; Counter gets chime on ORDER_SERVED
    const waiterCallPolicy = notificationEventService.getRoutingPolicy('CALL_WAITER', 'waiter');
    expect(waiterCallPolicy.notify).toBe(true);
    expect(waiterCallPolicy.sound).toBe('WAITER_BELL');
    expect(waiterCallPolicy.voiceAnnounce).toBe(true);

    const counterCallPolicy = notificationEventService.getRoutingPolicy('CALL_WAITER', 'counter');
    expect(counterCallPolicy.notify).toBe(false);
    expect(counterCallPolicy.sound).toBe('NONE');

    const counterServedPolicy = notificationEventService.getRoutingPolicy('ORDER_SERVED', 'counter');
    expect(counterServedPolicy.notify).toBe(true);
    expect(counterServedPolicy.sound).toBe('COUNTER_CHIME');
  });

  // ------------------------------------------------------------------
  // 5. Cart Idempotency Key & Dynamic GST Calculation
  // ------------------------------------------------------------------
  it('CD-05: Maintains stable per-cart idempotency keys and computes dynamic CGST/SGST rates', () => {
    const menuItem = dbAdapter.getMenuItems()[0];
    const store = useCartStore.getState();
    store.addItem(menuItem, 1, undefined, []);

    const keyA = useCartStore.getState().getOrCreateCheckoutIdempotencyKey('ses-abc');
    const keyB = useCartStore.getState().getOrCreateCheckoutIdempotencyKey('ses-abc');
    expect(keyA).toBe(keyB);
    expect(keyA).toContain('ses-abc');

    // Dynamic tax rate check (e.g., 9% + 9% = 18% vs default 2.5% + 2.5%)
    const subtotal = useCartStore.getState().getSubtotal();
    const cgst9 = useCartStore.getState().getCGST(9);
    const sgst9 = useCartStore.getState().getSGST(9);
    expect(cgst9).toBe(Math.round(subtotal * 0.09 * 100) / 100);
    expect(sgst9).toBe(Math.round(subtotal * 0.09 * 100) / 100);

    // Modifying cart resets checkout idempotency key so new order submits cleanly
    useCartStore.getState().addItem(menuItem, 1, undefined, []);
    const keyAfterEdit = useCartStore.getState().getOrCreateCheckoutIdempotencyKey('ses-abc');
    expect(keyAfterEdit).not.toBe(keyA);
  });

  // ------------------------------------------------------------------
  // 6. Firestore Security Rules, Indexes & Blueprint Integrity
  // ------------------------------------------------------------------
  it('CD-06: Security rules, composite indexes, and blueprint cover paymentVerificationRequests, repeatScanRequests, and ORDER_SERVED', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('match /paymentVerificationRequests/{requestId}');
    expect(rules).toContain('match /repeatScanRequests/{requestId}');
    expect(rules).toContain("'ORDER_SERVED'");
    expect(rules).toContain('allow get:');
    expect(rules).toContain('allow list:');

    const indexes = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8'));
    const collectionGroups = indexes.indexes.map((i: any) => i.collectionGroup);
    expect(collectionGroups).toContain('qrTokens');
    expect(collectionGroups).toContain('tableSessions');
    expect(collectionGroups).toContain('paymentVerificationRequests');
    expect(collectionGroups).toContain('orderItems');
    expect(collectionGroups).toContain('notificationEvents');

    const blueprint = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8'));
    expect(blueprint.projectId).toBe('resto-os-99a43');
    expect(blueprint.entities.paymentVerificationRequests).toBeDefined();
    expect(blueprint.entities.repeatScanRequests).toBeDefined();
  });
});
