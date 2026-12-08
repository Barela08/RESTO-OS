import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeOwnerExecutiveMetrics,
  formatHourWindow,
  isWithinDateRange,
} from '../src/services/ownerAnalytics';
import { Order, Payment, RestaurantTable, InventoryItem } from '../src/types';
import { OnlineOrder, TableReservation } from '../src/types/website';

describe('Owner Executive Analytics Engine', () => {
  const fixedNow = new Date('2026-12-07T18:00:00.000Z').getTime();
  const todayIso = '2026-12-07T14:30:00.000Z';
  const fiveDaysAgoIso = '2026-12-02T19:15:00.000Z';
  const thirtyDaysAgoIso = '2026-11-05T13:00:00.000Z';

  const samplePayments: Payment[] = [
    {
      id: 'pay-1',
      restaurant_id: 'rest-001-main',
      table_session_id: 'ses-1',
      table_id: 'tbl-1',
      amount: 504,
      payment_method: 'CASH',
      payment_status: 'PAID',
      confirmed_at: todayIso,
      created_at: todayIso,
    },
    {
      id: 'pay-2',
      restaurant_id: 'rest-001-main',
      table_session_id: 'ses-2',
      table_id: 'tbl-2',
      amount: 1000,
      payment_method: 'UPI',
      payment_status: 'PAID',
      confirmed_at: fiveDaysAgoIso,
      created_at: fiveDaysAgoIso,
    },
    {
      id: 'pay-3',
      restaurant_id: 'rest-001-main',
      table_session_id: 'ses-3',
      table_id: 'tbl-3',
      amount: 800,
      payment_method: 'CARD',
      payment_status: 'PAID',
      confirmed_at: thirtyDaysAgoIso,
      created_at: thirtyDaysAgoIso,
    },
  ];

  const sampleOrders: Order[] = [
    {
      id: 'ord-1',
      restaurant_id: 'rest-001-main',
      table_session_id: 'ses-1',
      table_id: 'tbl-1',
      order_number: 'ORD-101',
      status: 'COMPLETED',
      payment_status: 'PAID',
      subtotal_amount: 480,
      cgst_amount: 12,
      sgst_amount: 12,
      service_charge_amount: 0,
      discount_amount: 0,
      total_amount: 504,
      paid_amount: 504,
      balance_due: 0,
      items: [
        {
          id: 'oi-1',
          order_id: 'ord-1',
          menu_item_id: 'm-1',
          item_name: 'Old Delhi Butter Chicken',
          unit_price: 480,
          quantity: 1,
          total_price: 480,
          status: 'SERVED',
        },
      ],
      created_at: todayIso,
      updated_at: todayIso,
    },
    {
      id: 'ord-2',
      restaurant_id: 'rest-001-main',
      table_session_id: 'ses-4',
      table_id: 'tbl-4',
      order_number: 'ORD-102',
      status: 'PENDING_CONFIRMATION',
      payment_status: 'UNPAID',
      subtotal_amount: 300,
      cgst_amount: 7.5,
      sgst_amount: 7.5,
      service_charge_amount: 0,
      discount_amount: 0,
      total_amount: 315,
      paid_amount: 0,
      balance_due: 315,
      items: [],
      created_at: todayIso,
      updated_at: todayIso,
    },
  ];

  const sampleOnlineOrders: OnlineOrder[] = [
    {
      orderId: 'rest-001-main_WEB01',
      orderCode: 'WEB01',
      restaurantId: 'rest-001-main',
      items: [
        {
          menuItemId: 'm-2',
          name: 'Paneer Tikka Masala',
          isVeg: true,
          unitPrice: 350,
          quantity: 2,
          totalPrice: 700,
        },
      ],
      itemCount: 2,
      subtotal: 700,
      cgstAmount: 17.5,
      sgstAmount: 17.5,
      deliveryFee: 40,
      totalAmount: 775,
      paymentMethod: 'UPI_QR',
      paymentReference: 'UTR123456789',
      paymentStatus: 'VERIFIED_PAID',
      customerName: 'Aarav',
      mobileNumber: '9876543210',
      fulfillmentType: 'DELIVERY',
      deliveryAddress: 'MG Road',
      city: 'Pune',
      pincode: '411001',
      status: 'COMPLETED',
      createdAt: todayIso,
      updatedAt: todayIso,
    },
  ];

  const sampleTables: RestaurantTable[] = [
    {
      id: 'tbl-1',
      restaurant_id: 'rest-001-main',
      table_number: 'T-01',
      capacity: 4,
      status: 'OCCUPIED',
      is_active: true,
    } as RestaurantTable,
    {
      id: 'tbl-2',
      restaurant_id: 'rest-001-main',
      table_number: 'T-02',
      capacity: 4,
      status: 'AVAILABLE',
      is_active: true,
    } as RestaurantTable,
  ];

  const sampleInventory: InventoryItem[] = [
    {
      id: 'inv-1',
      restaurant_id: 'rest-001-main',
      name: 'Basmati Rice',
      sku: 'RICE-01',
      unit: 'kg',
      current_stock: 2,
      min_stock_alert: 5,
      cost_per_unit: 90,
      is_active: true,
    },
  ];

  const sampleReservations: TableReservation[] = [
    {
      reservationId: 'rest-001-main_RES01',
      reservationCode: 'RES01',
      restaurantId: 'rest-001-main',
      fullName: 'Priya',
      mobileNumber: '9123456780',
      phoneVerificationStatus: 'UNVERIFIED',
      reservationDate: '2026-12-08',
      reservationTime: '20:00',
      guestCount: 4,
      status: 'PENDING',
      createdAt: todayIso,
      updatedAt: todayIso,
    },
  ];

  it('aggregates dine-in and verified online website revenue accurately across date ranges', () => {
    const allMetrics = computeOwnerExecutiveMetrics({
      payments: samplePayments,
      orders: sampleOrders,
      onlineOrders: sampleOnlineOrders,
      reservations: sampleReservations,
      tables: sampleTables,
      inventoryItems: sampleInventory,
      menuItems: [],
      abuseRecords: [],
      totalTaxPct: 5,
      range: 'ALL',
      nowMs: fixedNow,
    });

    expect(allMetrics.dineInRevenue).toBe(2304);
    expect(allMetrics.onlineRevenue).toBe(775);
    expect(allMetrics.grossSales).toBe(3079);
    expect(allMetrics.channels.cash.amount).toBe(504);
    expect(allMetrics.channels.upi.amount).toBe(1000);
    expect(allMetrics.channels.card.amount).toBe(800);
    expect(allMetrics.channels.online.amount).toBe(775);
    expect(allMetrics.occupiedTablesCount).toBe(1);
    expect(allMetrics.occupancyPct).toBe(50);
    expect(allMetrics.lowStockItems).toHaveLength(1);
    expect(allMetrics.pendingQrCount).toBe(1);
    expect(allMetrics.pendingReservationsCount).toBe(1);
    expect(allMetrics.topDishes[0].name).toBe('Paneer Tikka Masala');
    expect(allMetrics.topDishes[0].revenue).toBe(700);

    const todayMetrics = computeOwnerExecutiveMetrics({
      payments: samplePayments,
      orders: sampleOrders,
      onlineOrders: sampleOnlineOrders,
      reservations: sampleReservations,
      tables: sampleTables,
      inventoryItems: sampleInventory,
      menuItems: [],
      abuseRecords: [],
      totalTaxPct: 5,
      range: 'TODAY',
      nowMs: fixedNow,
    });

    expect(todayMetrics.dineInRevenue).toBe(504);
    expect(todayMetrics.onlineRevenue).toBe(775);
    expect(todayMetrics.grossSales).toBe(1279);
  });

  it('handles empty restaurant data gracefully without fabricated values', () => {
    const empty = computeOwnerExecutiveMetrics({
      payments: [],
      orders: [],
      onlineOrders: [],
      reservations: [],
      tables: [],
      inventoryItems: [],
      menuItems: [],
      abuseRecords: [],
      totalTaxPct: 5,
      range: 'TODAY',
      nowMs: fixedNow,
    });

    expect(empty.grossSales).toBe(0);
    expect(empty.netProfit).toBe(0);
    expect(empty.aov).toBe(0);
    expect(empty.peakHourLabel).toBe('No orders in selected period');
    expect(empty.topDishes).toHaveLength(0);
  });

  it('formats hour windows and date ranges cleanly', () => {
    expect(formatHourWindow(0)).toBe('12 AM – 1 AM');
    expect(formatHourWindow(12)).toBe('12 PM – 1 PM');
    expect(formatHourWindow(20)).toBe('8 PM – 9 PM');
    expect(isWithinDateRange(todayIso, 'TODAY', fixedNow)).toBe(true);
    expect(isWithinDateRange(thirtyDaysAgoIso, '7D', fixedNow)).toBe(false);
    expect(isWithinDateRange(fiveDaysAgoIso, '7D', fixedNow)).toBe(true);
  });
});

describe('Firestore Security Rules & Scoped Query Regression Guards', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const adapterText = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/databaseAdapter.ts'),
    'utf8'
  );

  it('guards request.auth.token email claims and null status in firestore.rules', () => {
    expect(rulesText).toContain("'email_verified' in request.auth.token");
    expect(rulesText).toContain("'email' in request.auth.token");
    expect(rulesText).toContain('function matchesRestaurant(restaurantId)');
    expect(rulesText).toContain('u.status == null');
    expect(rulesText).toContain('function isBootstrapMasterAdmin()');
  });

  it('allows null-safe transactional getDoc checks and ORDER_ESCALATED events in firestore.rules', () => {
    expect(rulesText).toContain("'ORDER_ESCALATED'");
    expect(rulesText).toContain("match /tableSessions/{sessionId} {\n      // Diners can read their specific session doc by ID or query bounded active sessions; staff inspect all\n      allow get: if resource == null ||");
    expect(rulesText).toContain("match /invoices/{invoiceId} {\n      allow get: if resource == null ||");
    expect(rulesText).toContain("request.resource.data.totalAmount == null");
  });

  it('scopes non-master_admin registered customer user queries by restaurantId', () => {
    expect(adapterText).toContain("where('restaurantId', '==', restId),\n                  where('role', '==', 'customer')");
  });
});
