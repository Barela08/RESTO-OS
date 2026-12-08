import { describe, it, expect, afterEach } from 'vitest';
import { dbAdapter } from '../src/services/databaseAdapter';
import { abuseProtectionService } from '../src/services/abuseProtectionService';
import { voiceAnnouncementService } from '../src/services/voiceAnnouncementService';
import { notificationEventService } from '../src/services/firebase/notificationEventService';
import { buildOnlineOrderId, buildOnlineOrderTableTag } from '../src/utils/orderSource';
import {
  websiteRepository,
  buildDefaultWebsiteContent,
} from '../src/services/firebase/websiteRepository';

describe('Website Bookings & Online Orders + Device Blocking', () => {
  afterEach(() => {
    abuseProtectionService.resetMemoryStateForTests();
  });

  it('blocks suspended/blocked devices from creating website reservations or online orders', async () => {
    const restaurantId = dbAdapter.getRestaurant().id;
    const content = buildDefaultWebsiteContent(restaurantId);
    const deviceId = abuseProtectionService.getOrCreateAppDeviceId();

    await abuseProtectionService.applyModerationAction({
      restaurantId,
      deviceId,
      action: 'PERMANENT_BLOCK',
      actor: { staffId: 'owner-1', name: 'Owner', role: 'owner' },
      reason: 'Fake website spam bookings',
    });

    await expect(
      websiteRepository.createReservation(
        restaurantId,
        {
          fullName: 'Spam Guest',
          mobileNumber: '9876543210',
          reservationDate: '2026-12-20',
          reservationTime: '20:00',
          guestCount: 4,
        },
        content
      )
    ).rejects.toThrow(/restricted|blocked/i);

    await expect(
      websiteRepository.createOnlineOrder({
        restaurantId,
        items: [
          {
            menuItemId: 'm1',
            name: 'Paneer Tikka',
            quantity: 1,
            unitPrice: 320,
            totalPrice: 320,
            isVeg: true,
          },
        ],
        paymentMethod: 'UPI_QR',
        paymentReference: 'UTR123456789',
        paymentConfirmed: true,
        address: {
          fullName: 'Spam Guest',
          mobileNumber: '9876543210',
          fulfillmentType: 'DELIVERY',
          addressLine1: '123 Test St',
          city: 'Mumbai',
          pincode: '400001',
        },
      })
    ).rejects.toThrow(/restricted|blocked/i);
  });

  it('creates and deletes website bookings and online orders cleanly for unblocked devices', async () => {
    const restaurantId = dbAdapter.getRestaurant().id;
    const content = buildDefaultWebsiteContent(restaurantId);

    const booking = await websiteRepository.createReservation(
      restaurantId,
      {
        fullName: 'Meera Kapoor',
        mobileNumber: '9820011223',
        reservationDate: '2026-12-25',
        reservationTime: '19:30',
        guestCount: 3,
      },
      content
    );
    expect(booking.status).toBe('PENDING');

    const onlineOrder = await websiteRepository.createOnlineOrder({
      restaurantId,
      items: [
        {
          menuItemId: 'm1',
          name: 'Dal Makhani',
          quantity: 2,
          unitPrice: 280,
          totalPrice: 560,
          isVeg: true,
        },
      ],
      paymentMethod: 'UPI_QR',
      paymentReference: 'UTR9988776655',
      paymentConfirmed: true,
      address: {
        fullName: 'Meera Kapoor',
        mobileNumber: '9820011223',
        fulfillmentType: 'DELIVERY',
        addressLine1: '45 Marine Drive',
        city: 'Mumbai',
        pincode: '400020',
      },
    });
    expect(onlineOrder.status).toBe('PENDING_VERIFICATION');

    await websiteRepository.deleteReservation(booking.reservationId);
    await websiteRepository.deleteOnlineOrder(onlineOrder.orderId);

    const bookings = await websiteRepository.getReservationsForRestaurant(restaurantId);
    const orders = await websiteRepository.getOnlineOrdersForRestaurant(restaurantId);
    expect(bookings.some((b) => b.reservationId === booking.reservationId)).toBe(false);
    expect(orders.some((o) => o.orderId === onlineOrder.orderId)).toBe(false);
  });

  it('dispatches confirmed website orders to Kitchen idempotently and routes handover alerts to Cashier only (never Waiter)', async () => {
    const restaurantId = dbAdapter.getRestaurant().id;
    const menuItem = dbAdapter.getMenuItems()[0];

    const onlineOrder = await websiteRepository.createOnlineOrder({
      restaurantId,
      items: [
        {
          menuItemId: menuItem.id,
          name: menuItem.name,
          quantity: 1,
          unitPrice: menuItem.base_price,
          totalPrice: menuItem.base_price,
          isVeg: menuItem.is_veg,
        },
      ],
      paymentMethod: 'UPI_QR',
      paymentReference: 'UTR777888999',
      paymentConfirmed: true,
      address: {
        fullName: 'Rohan Sharma',
        mobileNumber: '9811122233',
        fulfillmentType: 'DELIVERY',
        addressLine1: '21 Park Street',
        city: 'Mumbai',
        pincode: '400010',
      },
    });

    await websiteRepository.updateOnlineOrderStatus(
      onlineOrder.orderId,
      'CONFIRMED',
      'Cash Counter'
    );
    // Re-confirming should stay idempotent without duplicating KDS tickets
    await websiteRepository.updateOnlineOrderStatus(
      onlineOrder.orderId,
      'CONFIRMED',
      'Cash Counter'
    );

    const kdsOrderId = buildOnlineOrderId(onlineOrder.orderId);
    const matchingOrders = dbAdapter.getOrders().filter((o) => o.id === kdsOrderId);
    const matchingTickets = dbAdapter.getKitchenTickets().filter((t) => t.order_id === kdsOrderId);

    expect(matchingOrders).toHaveLength(1);
    expect(matchingOrders[0].order_source).toBe('ONLINE_WEBSITE');
    expect(matchingOrders[0].fulfillment_type).toBe('DELIVERY');
    expect(matchingTickets).toHaveLength(1);
    expect(matchingTickets[0].status).toBe('NEW');

    // Kitchen handover / Ready event for online website order
    await dbAdapter.updateKitchenTicketStatusAsync(matchingTickets[0].id, 'READY');
    const updatedTicket = dbAdapter.getKitchenTickets().find((t) => t.id === matchingTickets[0].id);
    expect(updatedTicket?.status).toBe('READY');

    const onlinePayload = {
      order_id: kdsOrderId,
      table_number: buildOnlineOrderTableTag('DELIVERY', onlineOrder.orderCode),
      order_source: 'ONLINE_WEBSITE',
      fulfillment_type: 'DELIVERY',
      notify_counter: true,
    };

    // Cashier (counter) MUST receive notification + chime + voice announcement
    expect(voiceAnnouncementService.isEventRelevantToRole('ORDER_READY', 'counter', onlinePayload)).toBe(true);
    const counterPolicy = notificationEventService.getRoutingPolicy(
      'ORDER_READY',
      'counter',
      kdsOrderId,
      onlinePayload
    );
    expect(counterPolicy.notify).toBe(true);
    expect(counterPolicy.sound).toBe('COUNTER_CHIME');

    // Waiter MUST NOT receive online website order alerts or chimes
    expect(voiceAnnouncementService.isEventRelevantToRole('ORDER_READY', 'waiter', onlinePayload)).toBe(false);
    expect(voiceAnnouncementService.isEventRelevantToRole('NEW_ORDER', 'waiter', onlinePayload)).toBe(false);
    const waiterOnlinePolicy = notificationEventService.getRoutingPolicy(
      'ORDER_READY',
      'waiter',
      kdsOrderId,
      onlinePayload
    );
    expect(waiterOnlinePolicy.notify).toBe(false);
    expect(waiterOnlinePolicy.sound).toBe('NONE');

    // Dine-in restaurant orders STILL notify Waiter
    const dineInPayload = { table_number: 'T-04', order_id: 'ord-dine-1', order_source: 'CUSTOMER_QR' };
    expect(voiceAnnouncementService.isEventRelevantToRole('ORDER_READY', 'waiter', dineInPayload)).toBe(true);
    expect(
      notificationEventService.getRoutingPolicy('ORDER_READY', 'waiter', 'ord-dine-1', dineInPayload).notify
    ).toBe(true);

    // Cleanup
    await websiteRepository.deleteOnlineOrder(onlineOrder.orderId);
  });

  it('routes ONLINE_ORDER & TABLE_BOOKING alerts with chime/voice to Cashier (never Waiter/Kitchen) and tracks recent order codes live', async () => {
    const restaurantId = dbAdapter.getRestaurant().id;
    const content = buildDefaultWebsiteContent(restaurantId);

    const onlinePolicyCounter = notificationEventService.getRoutingPolicy('ONLINE_ORDER', 'counter', 'onl-1');
    const onlinePolicyWaiter = notificationEventService.getRoutingPolicy('ONLINE_ORDER', 'waiter', 'onl-1');
    const onlinePolicyKitchen = notificationEventService.getRoutingPolicy('ONLINE_ORDER', 'kitchen', 'onl-1');
    expect(onlinePolicyCounter.notify).toBe(true);
    expect(onlinePolicyCounter.sound).toBe('COUNTER_CHIME');
    expect(onlinePolicyCounter.voiceAnnounce).toBe(true);
    expect(onlinePolicyWaiter.notify).toBe(false);
    expect(onlinePolicyKitchen.notify).toBe(false);

    const bookingPolicyCounter = notificationEventService.getRoutingPolicy('TABLE_BOOKING', 'counter', 'res-1');
    const bookingPolicyWaiter = notificationEventService.getRoutingPolicy('TABLE_BOOKING', 'waiter', 'res-1');
    expect(bookingPolicyCounter.notify).toBe(true);
    expect(bookingPolicyCounter.sound).toBe('COUNTER_CHIME');
    expect(bookingPolicyWaiter.notify).toBe(false);

    expect(voiceAnnouncementService.isEventRelevantToRole('ONLINE_ORDER', 'counter')).toBe(true);
    expect(voiceAnnouncementService.isEventRelevantToRole('ONLINE_ORDER', 'waiter')).toBe(false);
    expect(voiceAnnouncementService.isEventRelevantToRole('TABLE_BOOKING', 'counter')).toBe(true);
    expect(voiceAnnouncementService.isEventRelevantToRole('TABLE_BOOKING', 'waiter')).toBe(false);

    const onlineVoiceHi = voiceAnnouncementService.formatAnnouncementText(
      'ONLINE_ORDER',
      {
        order_code: 'ONL-9K2M4P',
        fulfillment_type: 'DELIVERY',
        amount: 740,
        payment_method: 'UPI_QR',
        payment_reference: 'UTR5544332211',
      },
      'hi'
    );
    expect(onlineVoiceHi).toContain('ONL-9K2M4P');
    expect(onlineVoiceHi).toContain('740');

    const bookingVoiceEn = voiceAnnouncementService.formatAnnouncementText(
      'TABLE_BOOKING',
      {
        guest_name: 'Karan Singh',
        guest_count: 6,
        reservation_date: '2026-12-28',
        reservation_time: '20:00',
        occasion: 'Birthday',
      },
      'en'
    );
    expect(bookingVoiceEn).toContain('Karan Singh');
    expect(bookingVoiceEn).toContain('Birthday');

    const birthdayBooking = await websiteRepository.createReservation(
      restaurantId,
      {
        fullName: 'Karan Singh',
        mobileNumber: '9822233344',
        reservationDate: '2026-12-28',
        reservationTime: '20:00',
        guestCount: 6,
        occasion: 'Birthday',
        celebrationDate: '2026-12-28',
        honoreeName: 'Riya',
        celebrationExtras: ['Birthday Cake Setup', 'Balloons & Table Decor'],
        seatingPreference: 'Indoor Dining',
        preferredTableNumber: 'T-04',
      },
      content
    );
    expect(birthdayBooking.occasion).toBe('Birthday');
    expect(birthdayBooking.honoreeName).toBe('Riya');
    expect(birthdayBooking.preferredTableNumber).toBe('T-04');
    expect(birthdayBooking.specialRequest).toContain('Birthday');

    const onlineOrder = await websiteRepository.createOnlineOrder({
      restaurantId,
      items: [
        { menuItemId: 'm1', name: 'Paneer Tikka', isVeg: true, quantity: 2, unitPrice: 320, totalPrice: 640 },
      ],
      paymentMethod: 'UPI_QR',
      paymentReference: 'UTR1122334455',
      paymentConfirmed: true,
      address: {
        fullName: 'Karan Singh',
        mobileNumber: '9822233344',
        fulfillmentType: 'DELIVERY',
        addressLine1: '18 MG Road',
        city: 'Bengaluru',
        pincode: '560001',
      },
    });
    expect(websiteRepository.getMyRecentOnlineOrderCodes()).toContain(onlineOrder.orderCode);

    const seenStatuses: string[] = [];
    const unsub = websiteRepository.subscribeToOnlineOrderByCode(
      restaurantId,
      onlineOrder.orderCode,
      (found) => {
        if (found) seenStatuses.push(found.status);
      }
    );
    await websiteRepository.updateOnlineOrderStatus(onlineOrder.orderId, 'CONFIRMED', 'Verified UTR');
    unsub();
    expect(seenStatuses).toContain('PENDING_VERIFICATION');
    expect(seenStatuses).toContain('CONFIRMED');

    await websiteRepository.deleteReservation(birthdayBooking.reservationId);
    await websiteRepository.deleteOnlineOrder(onlineOrder.orderId);
  });

  it('auto-generates and heals invoices & payments for confirmed online orders so Cash Counter can view and print bills', async () => {
    const restaurantId = dbAdapter.getRestaurant().id;
    const menuItem = dbAdapter.getMenuItems()[0];

    const onlineOrder = await websiteRepository.createOnlineOrder({
      restaurantId,
      items: [
        {
          menuItemId: menuItem.id,
          name: menuItem.name,
          quantity: 2,
          unitPrice: menuItem.base_price,
          totalPrice: menuItem.base_price * 2,
          isVeg: menuItem.is_veg,
        },
      ],
      paymentMethod: 'UPI_QR',
      paymentReference: 'UTR4455667788',
      paymentConfirmed: true,
      address: {
        fullName: 'Nilesh Barela',
        mobileNumber: '08421507405',
        fulfillmentType: 'DELIVERY',
        addressLine1: '101 Residency Road',
        city: 'Indore',
        pincode: '452001',
      },
    });

    await websiteRepository.updateOnlineOrderStatus(
      onlineOrder.orderId,
      'CONFIRMED',
      'Cash Counter'
    );

    const kdsOrderId = buildOnlineOrderId(onlineOrder.orderId);
    const matchingOrder = dbAdapter.getOrders().find((o) => o.id === kdsOrderId);
    expect(matchingOrder).toBeDefined();
    expect(matchingOrder!.payment_status).toBe('PAID');

    const invoiceOnConfirm = dbAdapter
      .getInvoices()
      .find((inv) => inv.order_id === kdsOrderId);
    expect(invoiceOnConfirm).toBeDefined();
    expect(invoiceOnConfirm!.invoice_number).toContain(`INV-WEB-${onlineOrder.orderCode}`);
    expect(invoiceOnConfirm!.total_amount).toBe(onlineOrder.totalAmount);

    const paymentOnConfirm = dbAdapter
      .getPayments()
      .find((p) => p.order_id === kdsOrderId);
    expect(paymentOnConfirm).toBeDefined();
    expect(paymentOnConfirm!.payment_status).toBe('PAID');

    // Healing check: even if ensureInvoiceForOrder is called on a synthetic/unsynced online order, it creates/returns an invoice idempotently
    const syntheticOrder = dbAdapter.buildOrderFromOnlineOrder(onlineOrder);
    const ensured = dbAdapter.ensureInvoiceForOrder(syntheticOrder, onlineOrder);
    expect(ensured.order_id).toBe(kdsOrderId);
    expect(ensured.total_amount).toBe(onlineOrder.totalAmount);

    await websiteRepository.deleteOnlineOrder(onlineOrder.orderId);
  });

  it('allows a Waiter to select a floor table, start a staff session, and submit a table order straight to Kitchen', async () => {
    const tables = dbAdapter.getTables();
    const availableTable = tables.find((t) => t.status === 'AVAILABLE' && t.is_active) || tables[0];
    const menuItem = dbAdapter.getMenuItems().find((m) => m.is_available) || dbAdapter.getMenuItems()[0];
    expect(availableTable).toBeDefined();
    expect(menuItem).toBeDefined();

    const session = await dbAdapter.getOrCreateStaffTableSessionAsync({
      tableId: availableTable.id,
      guestCount: 3,
      customerName: 'Amit Patel',
      customerPhone: '9826012345',
    });
    expect(session.status).toBe('ACTIVE');
    expect(session.table_id).toBe(availableTable.id);

    const waiterOrder = await dbAdapter.placeOrderAsync({
      tableSessionId: session.id,
      items: [
        {
          menuItemId: menuItem.id,
          quantity: 2,
          specialInstructions: 'Less spicy',
        },
      ],
      notes: 'Serve starters first',
      paymentMethod: 'COUNTER_CASH',
      preAuthorizedStaff: true,
      orderSource: 'STAFF_POS',
    });

    expect(waiterOrder.status).toBe('PLACED');
    expect(waiterOrder.order_source).toBe('STAFF_POS');
    expect(waiterOrder.table_number).toBe(availableTable.table_number);

    const kdsTicket = dbAdapter.getKitchenTickets().find((t) => t.order_id === waiterOrder.id);
    expect(kdsTicket).toBeDefined();
    expect(kdsTicket!.status).toBe('NEW');
    expect(kdsTicket!.items[0].special_instructions).toBe('Less spicy');

    const refreshedTable = dbAdapter.getTables().find((t) => t.id === availableTable.id);
    expect(refreshedTable?.status).toBe('OCCUPIED');
  });
});

