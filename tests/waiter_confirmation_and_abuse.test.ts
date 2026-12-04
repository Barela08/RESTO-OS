import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { dbAdapter } from '../src/services/databaseAdapter';
import { abuseProtectionService } from '../src/services/abuseProtectionService';

describe('Waiter confirmation workflow and abuse protection', () => {
  beforeEach(() => {
    abuseProtectionService.resetMemoryStateForTests();
    dbAdapter.updateSettings({ require_waiter_confirmation: false });
  });

  afterEach(() => {
    dbAdapter.updateSettings({ require_waiter_confirmation: false });
  });

  it('queues orders as PENDING_CONFIRMATION when require_waiter_confirmation is enabled and dispatches to kitchen only after waiter confirmation', () => {
    dbAdapter.updateSettings({ require_waiter_confirmation: true });

    const table = dbAdapter.getTables()[0];
    const session = dbAdapter.getOrCreateActiveSession(table.id);
    const dish = dbAdapter.getMenuItems()[0];
    const waiter = dbAdapter.getStaff().find((s) => s.role_id === 'waiter') || dbAdapter.getStaff()[0];

    const order = dbAdapter.placeOrder({
      tableSessionId: session.id,
      customerName: 'Aarav Guest',
      items: [{ menuItemId: dish.id, quantity: 1 }],
    });

    expect(order.status).toBe('PENDING_CONFIRMATION');
    expect(order.confirmation_status).toBe('PENDING');
    expect(dbAdapter.getKitchenTickets().some((t) => t.order_id === order.id)).toBe(false);

    const confirmed = dbAdapter.confirmPendingOrder(order.id, {
      staffId: waiter.id,
      name: waiter.full_name,
      role: 'waiter',
    });
    expect(confirmed).not.toBeNull();
    expect(confirmed?.status).toBe('ACCEPTED');
    expect(confirmed?.confirmation_status).toBe('CONFIRMED');
    expect(confirmed?.confirmed_by_name).toBe(waiter.full_name);
    expect(confirmed?.confirmed_by_staff_name).toBe(waiter.full_name);
    expect(dbAdapter.getKitchenTickets().some((t) => t.order_id === order.id)).toBe(true);
    expect(dbAdapter.getTables().find((t) => t.id === table.id)?.status).toBe('OCCUPIED');
  });

  it('cancels unconfirmed orders cleanly when rejected by a waiter', () => {
    dbAdapter.updateSettings({ require_waiter_confirmation: true });
    const table = dbAdapter.getTables()[1] || dbAdapter.getTables()[0];
    const session = dbAdapter.getOrCreateActiveSession(table.id);
    const dish = dbAdapter.getMenuItems()[0];
    const waiter = dbAdapter.getStaff().find((s) => s.role_id === 'waiter') || dbAdapter.getStaff()[0];

    const order = dbAdapter.placeOrder({
      tableSessionId: session.id,
      customerName: 'Unverified Guest',
      items: [{ menuItemId: dish.id, quantity: 2 }],
    });

    expect(order.status).toBe('PENDING_CONFIRMATION');

    const rejected = dbAdapter.rejectPendingOrder(order.id, 'Guest not at table', {
      staffId: waiter.id,
      name: waiter.full_name,
      role: 'waiter',
    });
    expect(rejected).not.toBeNull();
    expect(rejected?.status).toBe('REJECTED');
    expect(rejected?.confirmation_status).toBe('REJECTED');
    expect(rejected?.rejection_reason).toBe('Guest not at table');
    expect(dbAdapter.getKitchenTickets().some((t) => t.order_id === order.id)).toBe(false);
  });

  it('blocks rapid fake-order burst spam while allowing legitimate orders after reset', () => {
    const restId = dbAdapter.getRestaurant().id;
    const baseNow = Date.now();

    const first = abuseProtectionService.evaluateOrderAttempt({
      restaurantId: restId,
      deviceId: 'dev-spam-test-01',
      tableId: 'tbl-1',
      tableSessionId: 'sess-spam-1',
      nowMs: baseNow,
    });
    expect(first.allowed).toBe(true);

    // Simulate rapid robotic burst submissions across multiple tables within 500ms intervals
    let latest = first;
    for (let i = 1; i <= 6; i++) {
      latest = abuseProtectionService.evaluateOrderAttempt({
        restaurantId: restId,
        deviceId: 'dev-spam-test-01',
        tableId: `tbl-${(i % 4) + 1}`,
        tableSessionId: `sess-spam-${i}`,
        nowMs: baseNow + i * 300,
      });
    }

    expect(latest.allowed).toBe(false);
    expect(latest.riskLevel === 'TEMPORARILY_RESTRICTED' || latest.riskLevel === 'BLOCKED').toBe(true);

    abuseProtectionService.resetMemoryStateForTests();
    const afterReset = abuseProtectionService.evaluateOrderAttempt({
      restaurantId: restId,
      deviceId: 'dev-spam-test-01',
      tableId: 'tbl-1',
      tableSessionId: 'sess-spam-clean',
      nowMs: baseNow + 10_000,
    });
    expect(afterReset.allowed).toBe(true);
  });
});
