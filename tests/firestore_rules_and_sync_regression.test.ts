import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dbAdapter } from '../src/services/databaseAdapter';
import { FirebaseAuthService } from '../src/services/firebase/authService';
import { notificationEventService } from '../src/services/firebase/notificationEventService';

const ROOT = process.cwd();

describe('Firestore Rules, Named DB Config, and Sync Regression Guards', () => {
  it('firebase.json targets the named Firestore database ai-studio-restoos-252c6a24-de0f-4718-9c4e-97d3f9e95e00', () => {
    const firebaseJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
    const appletCfg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8')
    );

    expect(Array.isArray(firebaseJson.firestore)).toBe(true);
    const namedEntry = firebaseJson.firestore.find(
      (entry: { database?: string }) => entry.database === appletCfg.firestoreDatabaseId
    );
    expect(namedEntry).toBeDefined();
    expect(namedEntry.rules).toBe('firestore.rules');
    expect(namedEntry.indexes).toBe('firestore.indexes.json');
  });

  it('firestore.rules enforces email_verified on allowlist and handles manual user docs safely', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

    // Never weaken email verification on master admin email allowlist
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('function isBootstrapMasterAdmin()');

    // Single-read isActiveUserData allows manual docs without optional fields while rejecting deactivated values
    expect(rules).toContain("(!('isActive' in u) || u.isActive == null || u.isActive == true)");
    expect(rules).toContain("(!('status' in u) || u.status == null || u.status == '' || (u.status is string && !(u.status.lower() in ['inactive', 'deactivated', 'suspended', 'blocked'])))");

    // Guard map lookups for optional fields with single-read helpers (no repeated get() explosion)
    expect(rules).toContain("('role' in u) && u.role is string && u.role.lower() == 'master_admin'");
    expect(rules).toContain("('restaurantId' in u) && u.restaurantId == restaurantId");
  });

  it('databaseAdapter guards QR auto-provisioning behind persisted Firestore tables and scopes users/auditLogs queries', () => {
    const adapterSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/databaseAdapter.ts'),
      'utf8'
    );

    expect(adapterSrc).toContain('hasPersistedFirestoreTables');
    expect(adapterSrc).toContain(
      'if (!this.hasLoadedFirestoreTables || !this.hasPersistedFirestoreTables || !this.hasLoadedFirestoreQRTokens) return;'
    );
    expect(adapterSrc).toContain("existingSyncError.includes('permission')");
    expect(adapterSrc).toContain(
      "query(collection(db, 'users'), where('restaurantId', '==', restId), limit(200))"
    );
    expect(adapterSrc).toContain("collection(db, 'auditLogs'),");
    expect(adapterSrc).toContain("where('restaurantId', '==', restId),");
  });

  it('seedStarterTablesAsync is idempotent when tables exist and populates 8 starter tables when empty', async () => {
    const adapterAny = dbAdapter as any;
    const originalTables = [...adapterAny.tables];
    try {
      // Idempotent when tables exist
      const skipped = await dbAdapter.seedStarterTablesAsync();
      expect(skipped.created).toBe(0);

      // Seeds 8 tables when empty
      adapterAny.tables = [];
      const seeded = await dbAdapter.seedStarterTablesAsync();
      expect(seeded.created).toBe(8);
      expect(dbAdapter.getTables().length).toBe(8);
      expect(dbAdapter.getPermanentQRForTable(dbAdapter.getTables()[0].id)).toBeDefined();
    } finally {
      adapterAny.tables = originalTables;
    }
  });

  it('FirebaseAuthService exposes email verification and token/profile refresh helpers', () => {
    expect(typeof FirebaseAuthService.sendVerificationEmailToCurrentUser).toBe('function');
    expect(typeof FirebaseAuthService.refreshCurrentUserTokenAndProfile).toBe('function');
    expect(typeof notificationEventService.clearSyncError).toBe('function');
  });

  it('AdminDashboard derives Table QR Status count from synced qrTokens rather than tables.length', () => {
    const dashboardSrc = fs.readFileSync(
      path.join(ROOT, 'src/modules/admin/AdminDashboard.tsx'),
      'utf8'
    );
    expect(dashboardSrc).toContain('dbAdapter.getQRTokens()');
    expect(dashboardSrc).toContain('activeQrCount');
    expect(dashboardSrc).toContain('No active QR tokens synced');
  });

  it('BillingRepository and TableRepository scope all settlement queries safely without unindexed composite queries', () => {
    const billingSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/firebase/billingRepository.ts'),
      'utf8'
    );
    const tableSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/firebase/tableRepository.ts'),
      'utf8'
    );

    // Scoped session queries use querySessionDocs with automatic single-field index fallback
    expect(billingSrc).toContain('async function querySessionDocs(');
    expect(billingSrc).toContain("where('restaurantId', '==', restaurantId)");
    expect(billingSrc).toContain("where('tableSessionId', '==', tableSessionId)");
    expect(billingSrc).toContain("query(collection(db, collectionName), where('restaurantId', '==', restaurantId), limit(200))");
    expect(billingSrc).toContain("querySessionDocs('invoices', restaurantId, effectiveSessionId, 25)");
    expect(billingSrc).toContain("querySessionDocs('orders', restaurantId, effectiveSessionId, 100)");
    expect(billingSrc).toContain("querySessionDocs('payments', input.restaurantId, effectiveSessionId, 25)");
    // Must NEVER issue an unindexed composite query on (restaurantId, idempotencyKey)
    expect(billingSrc).not.toContain("where('idempotencyKey'");
    expect(billingSrc).toContain('stripUndefined');

    // closeTableSessionAndUpdateTable must scope tableSessions & waiterCalls by restaurantId + limit
    expect(tableSrc).toContain("collection(firestore, 'tableSessions'),\n          where('restaurantId', '==', params.restaurantId),\n          where('tableId', '==', params.tableId),\n          limit(20)");
    expect(tableSrc).toContain("collection(firestore, 'waiterCalls'),\n          where('restaurantId', '==', params.restaurantId),\n          where('tableId', '==', params.tableId),\n          limit(50)");
  });

  it('recordOrderOrSessionPaymentAsync avoids double Firestore writes, CashCounter surfaces inline modal errors, and firestore.rules permits legacy-safe settlement updates', () => {
    const adapterSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/databaseAdapter.ts'),
      'utf8'
    );
    const counterSrc = fs.readFileSync(
      path.join(ROOT, 'src/modules/counter/CashCounterDashboard.tsx'),
      'utf8'
    );
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

    expect(adapterSrc).toContain('if (this.isFirebaseMode() && !params.skipFirestoreSync)');
    expect(adapterSrc).toContain('skipFirestoreSync: true');

    // CashCounterDashboard must surface settlement and cash modal errors directly inside the modals
    expect(counterSrc).toContain('settlementError');
    expect(counterSrc).toContain('cashModalError');

    // Optional strings & IDs on settlement docs accept empty strings and longer generated IDs
    expect(rules).toContain("isValidOptionalString('transactionReference', 0, 128)");
    expect(rules).toContain("isValidOptionalString('verifiedByUserId', 0, 128)");
    expect(rules).toContain("isValidOptionalString('customerName', 0, 100)");
    expect(rules).toContain("isValidOptionalString('customerPhone', 0, 25)");
    expect(rules).toContain("isValidOptionalString('currentSessionId', 0, 128)");

    // Legacy-safe settlement & correction fast-paths on orders, invoices, tableSessions, and restaurantTables
    expect(rules).toContain("affectedKeys().hasOnly(['paymentStatus', 'paidAmount', 'balanceDue', 'paidAt', 'paymentMethod', 'loyaltyStampAwarded', 'confirmationStatus', 'confirmedByStaffId', 'confirmedByName', 'confirmedAt', 'status', 'specialNotes', 'customerName', 'customerPhone', 'rejectionReason', 'updatedAt'])");
    expect(rules).toContain("affectedKeys().hasOnly(['paidAmount', 'balanceDue', 'status', 'paidAt', 'paymentMethod', 'transactionReference', 'customerName', 'customerPhone', 'updatedAt'])");
    expect(rules).toContain("affectedKeys().hasOnly(['status', 'totalAmount', 'closedAt', 'customerId', 'customerName', 'customerPhone', 'updatedAt'])");
    expect(rules).toContain("affectedKeys().hasOnly(['status', 'currentSessionId', 'currentWaiterId', 'updatedAt'])");
  });

  it('firestore.rules and orderRepository prevent Kitchen handover and Waiter serve bounce-back and authorize Counter/Admin transaction delete & corrections', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    const orderRepoSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/firebase/orderRepository.ts'),
      'utf8'
    );

    // Kitchen & Waiter staff must be permitted to transition kitchenTickets across handover, served, and undo statuses
    expect(rules).toContain(
      "request.resource.data.status in ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'READY_FOR_HANDOVER', 'PICKED_UP', 'SERVED', 'HANDED_OVER', 'REJECTED', 'CANCELLED']"
    );
    expect(rules).toContain(
      "affectedKeys().hasOnly(['status', 'acceptedAt', 'prepStartedAt', 'readyAt', 'handedOverAt', 'rejectionReason', 'updatedAt'])"
    );
    // Staff order status & confirmation fast-path (Waiter Accept/Reject/Serve, Kitchen sync, Undo)
    expect(rules).toContain("'confirmationStatus'");
    expect(rules).toContain("'confirmedByStaffId'");
    expect(rules).toContain("'rejectionReason'");
    expect(rules).toContain("'assignedWaiterName'");
    // Counter/Owner/Admin delete permissions on financial & order collections
    expect(rules).toContain(
      'allow delete: if isCounterOf(resource.data.restaurantId) || isOwnerOrAdminOf(resource.data.restaurantId);'
    );

    // OrderRepository uses index-safe queryDocsByOrderId and syncs linked kitchen tickets on order status updates
    expect(orderRepoSrc).toContain('async function queryDocsByOrderId(');
    expect(orderRepoSrc).toContain('mapOrderStatusToTicketStatus(');
    expect(orderRepoSrc).toContain('editOrderTransaction(');
    expect(orderRepoSrc).toContain('deleteOrderTransaction(');
  });

  it('supports Kitchen handover + undo, Waiter mark served + ticket sync, order edit, payment edit/delete recalculation, and transaction delete', async () => {
    const adapterAny = dbAdapter as any;
    const origOrders = [...adapterAny.orders];
    const origTickets = [...adapterAny.kitchenTickets];
    const origPayments = [...adapterAny.payments];
    const origInvoices = [...adapterAny.invoices];
    const origVerifications = [...adapterAny.paymentVerificationRequests];
    const origIsFirebaseMode = adapterAny.isFirebaseMode;

    try {
      adapterAny.isFirebaseMode = () => false;
      const now = new Date().toISOString();
      const restId = dbAdapter.getRestaurant().id;

      const testOrder = {
        id: 'ord-kds-waiter-sync-1',
        restaurant_id: restId,
        table_id: 'tbl-1',
        table_session_id: 'sess-kds-sync-1',
        order_number: 'ORD-SYNC-777',
        status: 'READY_FOR_HANDOVER',
        payment_status: 'UNPAID',
        subtotal_amount: 500,
        cgst_amount: 12.5,
        sgst_amount: 12.5,
        discount_amount: 0,
        total_amount: 525,
        paid_amount: 0,
        balance_due: 525,
        created_at: now,
        updated_at: now,
        items: [],
      };
      const testTicket = {
        id: 'tkt-kds-sync-1',
        restaurant_id: restId,
        order_id: testOrder.id,
        station_id: 'stn-1',
        ticket_number: 'KOT-777',
        table_number: '1',
        status: 'READY_FOR_HANDOVER',
        items: [],
        created_at: now,
        updated_at: now,
      };
      const testUpi = {
        id: 'upi-req-sync-1',
        restaurant_id: restId,
        table_id: 'tbl-1',
        table_number: '1',
        table_session_id: testOrder.table_session_id,
        order_id: testOrder.id,
        order_number: testOrder.order_number,
        payment_id: 'pay-upi-1',
        submitted_amount: 525,
        transaction_reference: 'UTR9988776655',
        status: 'APPROVED',
        submitted_at: now,
      };

      adapterAny.orders = [testOrder, ...adapterAny.orders];
      adapterAny.kitchenTickets = [testTicket, ...adapterAny.kitchenTickets];
      adapterAny.paymentVerificationRequests = [testUpi, ...adapterAny.paymentVerificationRequests];

      // 1. Kitchen Handover -> PICKED_UP (no bounce-back) and Undo -> READY_FOR_HANDOVER
      await dbAdapter.updateKitchenTicketStatusAsync(testTicket.id, 'PICKED_UP');
      expect(dbAdapter.getKitchenTickets().find((t) => t.id === testTicket.id)?.status).toBe('PICKED_UP');
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)?.status).toBe('PICKED_UP');

      await dbAdapter.updateKitchenTicketStatusAsync(testTicket.id, 'READY_FOR_HANDOVER');
      expect(dbAdapter.getKitchenTickets().find((t) => t.id === testTicket.id)?.status).toBe('READY_FOR_HANDOVER');
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)?.status).toBe('READY_FOR_HANDOVER');

      // 2. Waiter Mark Served -> syncs BOTH order and linked kitchen ticket to SERVED
      await dbAdapter.markOrderServedAsync(testOrder.id);
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)?.status).toBe('SERVED');
      expect(dbAdapter.getKitchenTickets().find((t) => t.id === testTicket.id)?.status).toBe('SERVED');

      // 3. Edit / Fix Order status back to PREPARING -> syncs ticket back to PREPARING
      await dbAdapter.editOrderTransactionAsync(testOrder.id, {
        status: 'PREPARING',
        customer_name: 'Corrected Guest',
      });
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)?.status).toBe('PREPARING');
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)?.customer_name).toBe('Corrected Guest');
      expect(dbAdapter.getKitchenTickets().find((t) => t.id === testTicket.id)?.status).toBe('PREPARING');

      // 4. Record payment, edit it to partial, then delete it and verify order balance recalculates
      const settled = await dbAdapter.recordOrderOrSessionPaymentAsync({
        tableSessionId: testOrder.table_session_id,
        orderId: testOrder.id,
        amount: 525,
        paymentMethod: 'CASH',
        staffId: 'st-ctr-1',
        cashReceivedAmount: 525,
        idempotencyKey: 'idem-sync-test-1',
        closeSessionOnFullSettlement: false,
      });
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)?.payment_status).toBe('PAID');

      await dbAdapter.updatePaymentTransactionAsync(settled.payment.id, {
        amount: 200,
        payment_method: 'UPI',
        transaction_ref: 'UTR-FIXED-200',
      });
      const afterEditOrder = dbAdapter.getOrders().find((o) => o.id === testOrder.id);
      expect(afterEditOrder?.payment_status).toBe('PARTIALLY_PAID');
      expect(afterEditOrder?.paid_amount).toBe(200);
      expect(afterEditOrder?.balance_due).toBe(325);

      await dbAdapter.deletePaymentTransactionAsync(settled.payment.id);
      const afterDeletePayOrder = dbAdapter.getOrders().find((o) => o.id === testOrder.id);
      expect(afterDeletePayOrder?.payment_status).toBe('UNPAID');
      expect(afterDeletePayOrder?.paid_amount).toBe(0);
      expect(afterDeletePayOrder?.balance_due).toBe(525);

      // 5. Delete Invoice, Revert & Delete UPI request, and Delete Order (cascades ticket)
      await dbAdapter.deleteInvoiceTransactionAsync(settled.invoice.id);
      expect(dbAdapter.getInvoices().find((i) => i.id === settled.invoice.id)).toBeUndefined();

      await dbAdapter.updateUpiVerificationStatusAsync({
        requestId: testUpi.id,
        status: 'PENDING',
        staffId: 'st-ctr-1',
        staffName: 'Cash Counter',
      });
      expect(dbAdapter.getPaymentVerificationRequests().find((r) => r.id === testUpi.id)?.status).toBe('PENDING');

      await dbAdapter.deleteUpiVerificationAsync(testUpi.id);
      expect(dbAdapter.getPaymentVerificationRequests().find((r) => r.id === testUpi.id)).toBeUndefined();

      await dbAdapter.deleteOrderTransactionAsync(testOrder.id);
      expect(dbAdapter.getOrders().find((o) => o.id === testOrder.id)).toBeUndefined();
      expect(dbAdapter.getKitchenTickets().find((t) => t.id === testTicket.id)).toBeUndefined();
    } finally {
      adapterAny.orders = origOrders;
      adapterAny.kitchenTickets = origTickets;
      adapterAny.payments = origPayments;
      adapterAny.invoices = origInvoices;
      adapterAny.paymentVerificationRequests = origVerifications;
      adapterAny.isFirebaseMode = origIsFirebaseMode;
    }
  });

  it('settles partial and full counter payments cleanly even when an order has an empty table_session_id', async () => {
    const adapterAny = dbAdapter as any;
    const origOrders = [...adapterAny.orders];
    const origPayments = [...adapterAny.payments];
    const origInvoices = [...adapterAny.invoices];
    const origIsFirebaseMode = adapterAny.isFirebaseMode;
    try {
      adapterAny.isFirebaseMode = () => false;
      const testOrder = {
        id: 'ord-fallback-settle-test',
        restaurant_id: dbAdapter.getRestaurant().id,
        table_id: 'tbl-1',
        table_session_id: '',
        order_number: 'ORD-TEST-901',
        status: 'SERVED',
        payment_status: 'UNPAID',
        subtotal_amount: 400,
        cgst_amount: 10,
        sgst_amount: 10,
        discount_amount: 0,
        total_amount: 420,
        paid_amount: 0,
        balance_due: 420,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        items: [],
      };
      adapterAny.orders = [testOrder, ...adapterAny.orders];

      // Breakdown resolves via fallbackOrderId when table_session_id is empty
      const initial = dbAdapter.getOrderPaymentBreakdown('', testOrder.id);
      expect(initial.totalBilled).toBe(420);
      expect(initial.balanceDue).toBe(420);
      expect(initial.paymentStatus).toBe('UNPAID');

      // Partial CASH settlement
      const partial = await dbAdapter.recordOrderOrSessionPaymentAsync({
        tableSessionId: '',
        orderId: testOrder.id,
        amount: 200,
        paymentMethod: 'CASH',
        staffId: 'st-ctr-1',
        cashReceivedAmount: 200,
        idempotencyKey: 'idem-part-1',
        closeSessionOnFullSettlement: false,
      });
      expect(partial.paymentStatus).toBe('PARTIALLY_PAID');
      expect(partial.balanceDue).toBe(220);

      // Remaining UPI settlement
      const full = await dbAdapter.recordOrderOrSessionPaymentAsync({
        tableSessionId: '',
        orderId: testOrder.id,
        amount: 220,
        paymentMethod: 'UPI',
        staffId: 'st-ctr-1',
        transactionRef: 'UTR12345678',
        idempotencyKey: 'idem-full-2',
        closeSessionOnFullSettlement: true,
      });
      expect(full.paymentStatus).toBe('PAID');
      expect(full.balanceDue).toBe(0);
    } finally {
      adapterAny.orders = origOrders;
      adapterAny.payments = origPayments;
      adapterAny.invoices = origInvoices;
      adapterAny.isFirebaseMode = origIsFirebaseMode;
    }
  });
});
