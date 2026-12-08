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
});

