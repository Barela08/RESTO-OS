import { describe, it, expect, afterEach } from 'vitest';
import { dbAdapter } from '../src/services/databaseAdapter';
import { abuseProtectionService } from '../src/services/abuseProtectionService';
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
            lineTotal: 320,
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
          lineTotal: 560,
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
});
