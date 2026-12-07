import { describe, it, expect } from 'vitest';
import { dbAdapter } from '../src/services/databaseAdapter';
import { qrScanAnalyticsService } from '../src/services/qrScanAnalyticsService';
import { abuseProtectionService } from '../src/services/abuseProtectionService';

describe('Operations, Single Admin Lock, Inventory CRUD, Custom Roles & QR Security', () => {
  it('forces Customer QR orders into PENDING_CONFIRMATION before Kitchen until Waiter/Counter confirms', async () => {
    const tables = dbAdapter.getTables();
    const table = tables[0];
    expect(table).toBeTruthy();

    const menu = dbAdapter.getMenuItems();
    const dish = menu[0];
    expect(dish).toBeTruthy();

    const session = dbAdapter.getOrCreateActiveSession(table.id);

    const ticketsBefore = dbAdapter.getKitchenTickets().length;

    const placed = await dbAdapter.placeOrderAsync({
      tableSessionId: session.id,
      customerName: 'Aarav Test',
      items: [
        {
          menuItemId: dish.id,
          quantity: 2,
        },
      ],
      orderSource: 'CUSTOMER_QR',
      deviceId: 'dev-test-qr-confirm',
    });

    expect(placed.status).toBe('PENDING_CONFIRMATION');
    expect(dbAdapter.getKitchenTickets().length).toBe(ticketsBefore);

    const confirmed = await dbAdapter.confirmPendingOrderAsync(placed.id, {
      staffId: 'st-wtr-1',
      name: 'Test Waiter',
      role: 'waiter',
    });

    expect(confirmed?.status).toBe('ACCEPTED');
    expect(dbAdapter.getKitchenTickets().some((t) => t.order_id === placed.id)).toBe(true);
  });

  it('enforces Single Admin Account Lock against creating a 2nd admin or promoting another staff user', () => {
    expect(dbAdapter.hasExistingAdmin()).toBe(true);

    expect(() =>
      dbAdapter.createStaffAccount('owner', {
        fullName: 'Duplicate Admin',
        loginId: 'admin_dup_test',
        email: 'admin_dup_test@resto.os',
        password: 'password123',
        role: 'admin',
      })
    ).toThrow(/Single Admin Policy/i);

    const nonAdmin = dbAdapter.getProfiles().find((p) => p.role_id === 'waiter');
    expect(nonAdmin).toBeTruthy();

    expect(() => dbAdapter.updateStaffRole('owner', nonAdmin!.id, 'admin')).toThrow(
      /Single Admin Policy/i
    );
  });

  it('supports Inventory full CRUD (add, edit, adjust stock, delete)', async () => {
    const created = await dbAdapter.addInventoryItemAsync({
      name: 'Organic Saffron Threads',
      sku: 'INV-SAFF-01',
      unit: 'g',
      current_stock: 25,
      min_stock_alert: 5,
      cost_per_unit: 450,
    });

    expect(created.name).toBe('Organic Saffron Threads');
    expect(dbAdapter.getInventoryItems().some((i) => i.id === created.id)).toBe(true);

    const edited = await dbAdapter.updateInventoryItemAsync(created.id, {
      name: 'Kashmiri Saffron',
      min_stock_alert: 10,
    });
    expect(edited.name).toBe('Kashmiri Saffron');
    expect(edited.min_stock_alert).toBe(10);

    const adjusted = await dbAdapter.adjustInventoryStockAsync(created.id, -5);
    expect(adjusted.current_stock).toBe(20);

    await dbAdapter.deleteInventoryItemAsync(created.id);
    expect(dbAdapter.getInventoryItems().some((i) => i.id === created.id)).toBe(false);
  });

  it('supports Custom Roles & Granular Permissions creation, staff assignment, and deletion', async () => {
    const customRole = await dbAdapter.saveCustomRoleAsync({
      name: 'Floor Captain',
      description: 'Confirms orders and manages menu availability',
      base_role: 'waiter',
      permissions: ['CONFIRM_ORDERS', 'SERVE_TABLES', 'MANAGE_MENU', 'VIEW_CUSTOMERS_LOYALTY'],
      actorName: 'Owner',
    });

    expect(dbAdapter.getCustomRoles().some((r) => r.id === customRole.id)).toBe(true);

    const unique = Date.now();
    const created = dbAdapter.createStaffAccount('owner', {
      fullName: 'Vikram Captain',
      loginId: `captain_${unique}`,
      email: `captain_${unique}@resto.os`,
      password: 'password123',
      role: 'waiter',
      customRoleId: customRole.id,
      customRoleName: customRole.name,
      permissions: customRole.permissions,
    });

    expect(created.profile.custom_role_id).toBe(customRole.id);
    expect(created.profile.custom_role_name).toBe('Floor Captain');
    expect(created.profile.permissions).toEqual(customRole.permissions);

    await dbAdapter.deleteCustomRoleAsync(customRole.id);
    expect(dbAdapter.getCustomRoles().some((r) => r.id === customRole.id)).toBe(false);
  });

  it('tracks QR scan counts by table & location and enforces Device Suspend/Block/Unblock', async () => {
    const restaurantId = dbAdapter.getRestaurant().id;
    const spamDeviceId = `dev-spam-${Date.now()}`;

    await qrScanAnalyticsService.recordScan({
      restaurantId,
      tableId: 'tbl-01',
      tableNumber: 'T-01',
      floorArea: 'Main Dining Hall',
      deviceId: spamDeviceId,
      status: 'ALLOWED',
    });
    await qrScanAnalyticsService.recordScan({
      restaurantId,
      tableId: 'tbl-01',
      tableNumber: 'T-01',
      floorArea: 'Main Dining Hall',
      deviceId: spamDeviceId,
      status: 'ALLOWED',
    });

    const tableSummaries = qrScanAnalyticsService.getTableSummaries(restaurantId);
    const t01 = tableSummaries.find((s) => s.tableId === 'tbl-01');
    expect(t01 && t01.totalScans >= 2).toBe(true);

    const locationSummaries = qrScanAnalyticsService.getLocationSummaries(restaurantId);
    expect(
      locationSummaries.some((l) => l.floorArea === 'Main Dining Hall' && l.totalScans >= 2)
    ).toBe(true);

    await abuseProtectionService.applyModerationAction({
      restaurantId,
      deviceId: spamDeviceId,
      action: 'PERMANENT_BLOCK',
      actor: { staffId: 'owner-1', name: 'Owner', role: 'owner' },
      reason: 'Repeated fake orders',
    });
    expect(abuseProtectionService.getActiveRestriction(restaurantId, spamDeviceId).blocked).toBe(true);

    await abuseProtectionService.applyModerationAction({
      restaurantId,
      deviceId: spamDeviceId,
      action: 'UNBLOCKED',
      actor: { staffId: 'owner-1', name: 'Owner', role: 'owner' },
      reason: 'Verified guest',
    });
    expect(abuseProtectionService.getActiveRestriction(restaurantId, spamDeviceId).blocked).toBe(false);
  });

  it('allows Cash Counter manual loyalty stamp award', () => {
    const customers = dbAdapter.getCustomers();
    const cust = customers[0];
    expect(cust).toBeTruthy();

    const before =
      dbAdapter.getLoyaltyAccounts().find((a) => a.customer_id === cust.id)?.total_stamps_earned || 0;
    const res = dbAdapter.awardLoyaltyStampForCustomer(cust.id, 'Cashier Desk');
    expect(res.account.total_stamps_earned).toBe(before + 1);
  });
});
