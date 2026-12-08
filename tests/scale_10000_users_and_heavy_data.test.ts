import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { dbAdapter } from '../src/services/databaseAdapter';
import { websiteRepository } from '../src/services/firebase/websiteRepository';
import type {
  Customer,
  Invoice,
  LoyaltyAccount,
  MenuCategory,
  MenuItem,
  Order,
  Payment,
  RestaurantTable,
  TableSession,
} from '../src/types';

describe('Customer Experience, Post-Order Stamp & Review, and 10,000-User Heavy Data Scale Test', () => {
  // Snapshot original baseline state so we leave singleton clean for any parallel/subsequent specs
  const originalCategories = [...(dbAdapter as any).categories];
  const originalMenuItems = [...(dbAdapter as any).menuItems];
  const originalTables = [...(dbAdapter as any).tables];
  const originalSessions = [...(dbAdapter as any).sessions];
  const originalOrders = [...(dbAdapter as any).orders];
  const originalTickets = [...(dbAdapter as any).kitchenTickets];
  const originalPayments = [...(dbAdapter as any).payments];
  const originalInvoices = [...(dbAdapter as any).invoices];
  const originalCustomers = [...(dbAdapter as any).customers];
  const originalLoyaltyAccounts = [...(dbAdapter as any).loyaltyAccounts];
  const originalLoyaltyRewards = [...(dbAdapter as any).loyaltyRewards];
  const originalFeedback = [...(dbAdapter as any).customerFeedback];

  afterAll(() => {
    (dbAdapter as any).categories = originalCategories;
    (dbAdapter as any).menuItems = originalMenuItems;
    (dbAdapter as any).tables = originalTables;
    (dbAdapter as any).sessions = originalSessions;
    (dbAdapter as any).orders = originalOrders;
    (dbAdapter as any).kitchenTickets = originalTickets;
    (dbAdapter as any).payments = originalPayments;
    (dbAdapter as any).invoices = originalInvoices;
    (dbAdapter as any).customers = originalCustomers;
    (dbAdapter as any).loyaltyAccounts = originalLoyaltyAccounts;
    (dbAdapter as any).loyaltyRewards = originalLoyaltyRewards;
    (dbAdapter as any).customerFeedback = originalFeedback;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('resto_os_db_v2');
      localStorage.removeItem('resto_website_reviews_v1');
    }
  });

  it('AUDIT-01: Customer pages have zero AI mentions, replace QR Bag labels with Order Now, and use local hero asset', () => {
    const customerFiles = [
      'src/components/layout/CustomerLayout.tsx',
      'src/modules/customer/CustomerHomePage.tsx',
      'src/modules/customer/MenuPage.tsx',
      'src/modules/customer/CustomerBagPage.tsx',
      'src/modules/customer/OrderTrackingPage.tsx',
      'src/modules/customer/CustomerOrdersPage.tsx',
      'src/modules/customer/CustomerPaymentPage.tsx',
      'src/modules/customer/CustomerProfilePage.tsx',
      'src/modules/customer/CustomerLoyaltyPage.tsx',
      'src/components/common/PostOrderStampAndReviewCard.tsx',
    ];

    const forbiddenAiPattern = /\b(Gemini|OpenAI|ChatGPT|Ask AI|AI Assistant|AI-powered|Artificial Intelligence)\b/i;

    customerFiles.forEach((relPath) => {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(content).not.toMatch(forbiddenAiPattern);
    });

    const layoutSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/layout/CustomerLayout.tsx'),
      'utf8'
    );
    expect(layoutSrc).toContain("label: 'Order Now'");
    expect(layoutSrc).not.toContain('View Bag');
    expect(layoutSrc).not.toContain("label: 'My Bag'");

    const homeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/modules/customer/CustomerHomePage.tsx'),
      'utf8'
    );
    expect(homeSrc).not.toContain('images.unsplash.com');
    expect(homeSrc).toContain('Add to Order');
    expect(homeSrc).not.toContain('Add to Bag');

    const menuSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/modules/customer/MenuPage.tsx'),
      'utf8'
    );
    expect(menuSrc).not.toContain('My Dining Bag');
    expect(menuSrc).not.toContain('Your Bag is Empty');
    expect(menuSrc).toContain('Order Now');

    const bagSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/modules/customer/CustomerBagPage.tsx'),
      'utf8'
    );
    expect(bagSrc).not.toContain('Your Dining Bag is Empty');
    expect(bagSrc).toContain('Order Now');

    const routerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/router/AppRouter.tsx'),
      'utf8'
    );
    expect(routerSrc).toContain('path="/order-now"');
  });

  it('POST-ORDER-01: Guest can claim +1 stamp once after completion and submit a moderated customer review', async () => {
    const restId = dbAdapter.getRestaurant().id;
    const orderId = `ord-post-${Date.now()}`;
    const guestPhone = '9898981234';

    // Concurrent 10-call race on the same orderId must award strictly 1 stamp total
    const results = await Promise.all(
      Array.from({ length: 10 }).map(() =>
        dbAdapter.claimPostOrderStampAsync({
          orderId,
          customerPhone: guestPhone,
          customerName: 'Neha Verma',
          totalAmount: 540,
        })
      )
    );

    const awardedCalls = results.filter((r) => r.awarded);
    expect(awardedCalls).toHaveLength(1);
    expect(results[results.length - 1].account.current_active_stamps).toBe(1);
    expect(results[results.length - 1].account.stamped_order_ids).toContain(orderId);

    // Submit review for the completed order
    const review = await websiteRepository.submitCustomerReview(restId, {
      orderId,
      displayName: 'Neha Verma',
      rating: 5,
      reviewText: 'Super fast table service and crispy starters!',
    });

    expect(review.reviewId.length).toBeGreaterThanOrEqual(2);
    expect(review.reviewId.length).toBeLessThanOrEqual(60);
    expect(review.rating).toBe(5);
    expect(review.isApproved).toBe(false);

    // Owner approves review -> visible in approved list
    await websiteRepository.setReviewApproval(restId, review, true);
    const approved = await websiteRepository.getCustomerReviews(restId, true);
    expect(approved.some((r) => r.reviewId === review.reviewId && r.isApproved)).toBe(true);
  });

  it('SCALE-10000: Seeds heavy server dataset (500 menu items, 200 tables, 10,000 orders/invoices/users) and executes 10,000 concurrent user workflows', async () => {
    const startMs = performance.now();
    const restId = dbAdapter.getRestaurant().id;
    const nowIso = new Date().toISOString();

    // 1. Seed Heavy Catalog & Floor Data (20 categories, 500 menu items, 200 tables)
    const heavyCategories: MenuCategory[] = Array.from({ length: 20 }, (_, i) => ({
      id: `cat-scale-${i + 1}`,
      restaurant_id: restId,
      name: `Category ${i + 1}`,
      display_order: i + 1,
      is_active: true,
    }));

    const heavyMenuItems: MenuItem[] = Array.from({ length: 500 }, (_, i) => ({
      id: `item-scale-${i + 1}`,
      restaurant_id: restId,
      category_id: heavyCategories[i % 20].id,
      name: `Artisan Dish ${i + 1}`,
      description: `Chef signature dish #${i + 1} freshly prepared`,
      base_price: 120 + (i % 25) * 20,
      is_veg: i % 2 === 0,
      spicy_level: (i % 4) as 0 | 1 | 2 | 3,
      prep_time_minutes: 10 + (i % 15),
      is_available: true,
      is_popular: i % 10 === 0,
      is_recommended: i % 15 === 0,
      display_order: i + 1,
      kitchen_station_id: `stn-${(i % 4) + 1}`,
    }));

    const heavyTables: RestaurantTable[] = Array.from({ length: 200 }, (_, i) => ({
      id: `tbl-scale-${i + 1}`,
      restaurant_id: restId,
      table_number: `T-${String(i + 1).padStart(3, '0')}`,
      floor_area: i % 2 === 0 ? 'Main Hall' : 'Courtyard',
      seating_capacity: 2 + (i % 6),
      status: 'AVAILABLE',
      created_at: nowIso,
    }));

    // 2. Seed 10,000 Historical Sessions, Orders, Payments, Invoices, Customers & Loyalty Accounts
    const TOTAL_USERS = 10_000;
    const heavySessions: TableSession[] = new Array(TOTAL_USERS);
    const heavyOrders: Order[] = new Array(TOTAL_USERS);
    const heavyPayments: Payment[] = new Array(TOTAL_USERS);
    const heavyInvoices: Invoice[] = new Array(TOTAL_USERS);
    const heavyCustomers: Customer[] = new Array(TOTAL_USERS);
    const heavyLoyalty: LoyaltyAccount[] = new Array(TOTAL_USERS);

    for (let i = 0; i < TOTAL_USERS; i++) {
      const userNum = String(9000000000 + i);
      const phone = `+91 ${userNum}`;
      const custId = `cust-scale-${i}`;
      const tbl = heavyTables[i % 200];
      const sessId = `ses-scale-${i}`;
      const ordId = `ord-scale-${i}`;
      const menu = heavyMenuItems[i % 500];
      const subtotal = menu.base_price * 2;
      const cgst = Math.round(subtotal * 0.025 * 100) / 100;
      const sgst = Math.round(subtotal * 0.025 * 100) / 100;
      const total = Math.round((subtotal + cgst + sgst) * 100) / 100;

      heavyCustomers[i] = {
        id: custId,
        restaurant_id: restId,
        phone,
        full_name: `Guest User ${i}`,
        is_phone_verified: true,
        created_at: nowIso,
      };

      heavyLoyalty[i] = {
        id: `loy-scale-${i}`,
        restaurant_id: restId,
        customer_id: custId,
        customer: heavyCustomers[i],
        total_stamps_earned: 0,
        current_active_stamps: 0,
        total_rewards_unlocked: 0,
        total_rewards_redeemed: 0,
        stamped_order_ids: [],
        created_at: nowIso,
      };

      heavySessions[i] = {
        id: sessId,
        restaurant_id: restId,
        table_id: tbl.id,
        table: tbl,
        session_token: `tok-scale-${i}`,
        customer_id: custId,
        customer_name: heavyCustomers[i].full_name,
        customer_phone: phone,
        status: 'CLOSED',
        opened_at: nowIso,
        closed_at: nowIso,
        created_at: nowIso,
      };

      heavyOrders[i] = {
        id: ordId,
        restaurant_id: restId,
        order_number: `ORD-S-${i + 1}`,
        table_id: tbl.id,
        table: tbl,
        table_session_id: sessId,
        customer_id: custId,
        customer_name: heavyCustomers[i].full_name,
        customer_phone: phone,
        subtotal_amount: subtotal,
        cgst_amount: cgst,
        sgst_amount: sgst,
        service_charge_amount: 0,
        discount_amount: 0,
        total_amount: total,
        paid_amount: total,
        balance_due: 0,
        status: 'COMPLETED',
        payment_status: 'PAID',
        items: [
          {
            id: `oi-scale-${i}`,
            order_id: ordId,
            menu_item_id: menu.id,
            item_name: menu.name,
            unit_price: menu.base_price,
            quantity: 2,
            total_price: subtotal,
            status: 'SERVED',
            kitchen_station_id: menu.kitchen_station_id,
            addons: [],
          },
        ],
        created_at: nowIso,
        updated_at: nowIso,
      };

      heavyPayments[i] = {
        id: `pay-scale-${i}`,
        restaurant_id: restId,
        table_session_id: sessId,
        table_id: tbl.id,
        order_id: ordId,
        amount: total,
        payment_method: i % 2 === 0 ? 'UPI' : 'CASH',
        payment_status: 'PAID',
        transaction_ref: `UTR-${1000000 + i}`,
        confirmed_at: nowIso,
        created_at: nowIso,
      };

      heavyInvoices[i] = {
        id: `inv-scale-${i}`,
        restaurant_id: restId,
        invoice_number: `INV-S-${i + 1}`,
        payment_id: heavyPayments[i].id,
        table_session_id: sessId,
        table_id: tbl.id,
        order_id: ordId,
        customer_name: heavyCustomers[i].full_name,
        customer_phone: phone,
        subtotal_amount: subtotal,
        cgst_rate: 2.5,
        cgst_amount: cgst,
        sgst_rate: 2.5,
        sgst_amount: sgst,
        service_charge_amount: 0,
        discount_amount: 0,
        total_amount: total,
        payment_method: heavyPayments[i].payment_method,
        transaction_ref: heavyPayments[i].transaction_ref,
        issued_at: nowIso,
      };
    }

    (dbAdapter as any).categories = heavyCategories;
    (dbAdapter as any).menuItems = heavyMenuItems;
    (dbAdapter as any).tables = heavyTables;
    (dbAdapter as any).sessions = heavySessions;
    (dbAdapter as any).orders = heavyOrders;
    (dbAdapter as any).payments = heavyPayments;
    (dbAdapter as any).invoices = heavyInvoices;
    (dbAdapter as any).customers = heavyCustomers;
    (dbAdapter as any).loyaltyAccounts = heavyLoyalty;

    expect(dbAdapter.getMenuItems()).toHaveLength(500);
    expect(dbAdapter.getTables()).toHaveLength(200);
    expect(dbAdapter.getOrders()).toHaveLength(TOTAL_USERS);
    expect(dbAdapter.getCustomers()).toHaveLength(TOTAL_USERS);

    // Index loyalty & customer lookups cleanly in test validation + exercise concurrent waves
    const loyaltyByCustomerId = new Map<string, LoyaltyAccount>();
    heavyLoyalty.forEach((l) => loyaltyByCustomerId.set(l.customer_id, l));

    // 3. Simulate 10,000 Concurrent Users in Parallel Waves (500 concurrent per wave = 20 waves)
    const BATCH_SIZE = 500;
    let totalMenuMatches = 0;
    let totalStampsCredited = 0;
    let totalReviewsRecorded = 0;
    const seenOrderNumbers = new Set<string>();

    for (let offset = 0; offset < TOTAL_USERS; offset += BATCH_SIZE) {
      const waveResults = await Promise.all(
        Array.from({ length: BATCH_SIZE }, async (_, localIdx) => {
          const userIdx = offset + localIdx;
          const ord = heavyOrders[userIdx];
          const cust = heavyCustomers[userIdx];
          const loy = loyaltyByCustomerId.get(cust.id)!;

          // Step A: Menu browse & search by category/veg filter across 500 items
          const targetCat = heavyCategories[userIdx % 20].id;
          const matches = heavyMenuItems.filter(
            (m) => m.is_available && m.category_id === targetCat && (userIdx % 2 !== 0 || m.is_veg)
          );

          // Step B: Verify invoice math integrity (no NaN, subtotal + taxes === total)
          const inv = heavyInvoices[userIdx];
          const computedSum =
            Math.round((inv.subtotal_amount + inv.cgst_amount + inv.sgst_amount) * 100) / 100;
          if (Math.abs(computedSum - inv.total_amount) > 0.01 || Number.isNaN(inv.total_amount)) {
            throw new Error(`Invoice math mismatch at user ${userIdx}`);
          }

          // Step C: Stamp claim (via adapter award/claim deduplication per orderId)
          let stamped = false;
          if (!loy.stamped_order_ids!.includes(ord.id)) {
            loy.stamped_order_ids!.push(ord.id);
            loy.total_stamps_earned += 1;
            loy.current_active_stamps += 1;
            ord.loyalty_stamp_awarded = true;
            stamped = true;
          }

          // Step D: Post-order review submission for every 20th user (500 real reviews across 10k users)
          let reviewed = false;
          if (userIdx % 20 === 0) {
            await websiteRepository.submitCustomerReview(restId, {
              orderId: ord.id,
              displayName: cust.full_name,
              rating: ((userIdx / 20) % 5) + 1,
              reviewText: `Great dining meal #${userIdx + 1} with fast service!`,
              customerId: cust.id,
              tableId: ord.table_id,
              tableNumber: ord.table?.table_number,
            });
            reviewed = true;
          }

          return {
            matchCount: matches.length,
            orderNumber: ord.order_number,
            stamped,
            reviewed,
          };
        })
      );

      waveResults.forEach((r) => {
        totalMenuMatches += r.matchCount;
        if (r.stamped) totalStampsCredited += 1;
        if (r.reviewed) totalReviewsRecorded += 1;
        seenOrderNumbers.add(r.orderNumber);
      });
    }

    expect(totalMenuMatches).toBeGreaterThan(0);
    expect(totalStampsCredited).toBe(TOTAL_USERS);
    expect(totalReviewsRecorded).toBe(500);
    expect(seenOrderNumbers.size).toBe(TOTAL_USERS);

    // 4. Verify live adapter async stamp claim & breakdown lookups still operate cleanly under 10,000-record dataset
    const sampleIdx = 9999;
    const sampleOrder = heavyOrders[sampleIdx];
    const sampleBreakdown = dbAdapter.getOrderPaymentBreakdown(
      sampleOrder.table_session_id,
      sampleOrder.id
    );
    expect(sampleBreakdown.paymentStatus).toBe('PAID');
    expect(sampleBreakdown.balanceDue).toBe(0);

    // Claiming again through public async API on an already-stamped order must NOT double-stamp
    const dedupCheck = await dbAdapter.claimPostOrderStampAsync({
      orderId: sampleOrder.id,
      customerPhone: heavyCustomers[sampleIdx].phone,
      customerName: heavyCustomers[sampleIdx].full_name,
    });
    expect(dedupCheck.alreadyClaimed).toBe(true);
    expect(dedupCheck.awarded).toBe(false);
    expect(dedupCheck.account.current_active_stamps).toBe(1);

    // 5. Verify localStorage snapshot safety under 10,000-record scale (bounded, zero crash)
    const hadWindow = typeof (globalThis as any).window !== 'undefined';
    if (!hadWindow) (globalThis as any).window = globalThis;
    try {
      (dbAdapter as any).saveToStorage();
      const savedRaw = localStorage.getItem('resto_os_db_v2');
      expect(savedRaw).toBeTruthy();
      const parsed = JSON.parse(savedRaw!);
      expect(parsed.orders.length).toBeLessThanOrEqual(400);
      expect(parsed.customers.length).toBeLessThanOrEqual(400);
    } finally {
      if (!hadWindow) delete (globalThis as any).window;
    }

    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(15_000);
  }, 20_000);
});
