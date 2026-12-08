import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { dbAdapter } from '../src/services/databaseAdapter';
import {
  couponService,
  validateCouponForCart,
  getCouponLifecycleStatus,
} from '../src/services/couponService';
import { abuseProtectionService } from '../src/services/abuseProtectionService';
import { PromoCoupon } from '../src/types';

describe('Auto-Stamp on Order Confirmation, Promo Coupons, Cross-Device Blocking & Rules Audit', () => {
  const restId = dbAdapter.getRestaurant().id;

  beforeEach(() => {
    couponService.resetForTesting();
  });

  it('auto-registers customer and awards +1 loyalty stamp immediately when a QR order is confirmed, without double-stamping on bill settlement', () => {
    const phone = '+91 9876501234';
    const orderId = `ord-autostamp-${Date.now()}`;

    const res1 = dbAdapter.awardStampForConfirmedOrder({
      orderId,
      customerPhone: phone,
      customerName: 'Aarav Sharma',
      totalAmount: 520,
      confirmedByName: 'Nilesh Barela',
    });

    expect(res1.awarded).toBe(true);
    expect(res1.customer).toBeDefined();
    expect(res1.customer?.full_name).toBe('Aarav Sharma');
    expect(res1.account?.current_active_stamps).toBeGreaterThanOrEqual(1);
    expect(res1.account?.stamped_order_ids).toContain(orderId);

    // Customer is now visible in registered customers list for Cash Counter
    const registered = dbAdapter.getCustomers();
    expect(
      registered.some((c) => dbAdapter.normalizePhoneNumber(c.phone) === dbAdapter.normalizePhoneNumber(phone))
    ).toBe(true);

    // Re-calling for the same orderId (e.g. during later payment settlement) must NOT double-stamp
    const stampsBefore = res1.account!.total_stamps_earned;
    const res2 = dbAdapter.awardStampForConfirmedOrder({
      orderId,
      customerPhone: phone,
      customerName: 'Aarav Sharma',
      totalAmount: 520,
      confirmedByName: 'Cash Counter Settlement',
    });

    expect(res2.awarded).toBe(false);
    expect(res2.account?.total_stamps_earned).toBe(stampsBefore);
  });

  it('validates promo coupons with percent cap, flat discount, usage limits, min order, and expiry dates', () => {
    const now = Date.now();
    const baseCoupon: PromoCoupon = {
      id: 'cpn-test-1',
      restaurant_id: restId,
      code: 'HACKIFY20',
      title: '20% Off Special',
      discount_type: 'PERCENT',
      discount_value: 20,
      min_order_amount: 300,
      max_discount_amount: 150,
      max_uses: 10,
      used_count: 2,
      valid_from: new Date(now - 3600_000).toISOString(),
      valid_until: new Date(now + 86400_000).toISOString(),
      is_active: true,
      created_at: new Date(now - 3600_000).toISOString(),
    };

    // Valid percentage coupon capped at ₹150
    const okCap = validateCouponForCart(baseCoupon, 1000, now);
    expect(okCap.valid).toBe(true);
    expect(okCap.discountAmount).toBe(150);

    // Valid percentage coupon below cap
    const okRegular = validateCouponForCart(baseCoupon, 500, now);
    expect(okRegular.valid).toBe(true);
    expect(okRegular.discountAmount).toBe(100);

    // Rejects below min_order_amount
    const tooSmall = validateCouponForCart(baseCoupon, 200, now);
    expect(tooSmall.valid).toBe(false);
    expect(tooSmall.discountAmount).toBe(0);

    // Rejects when usage limit reached
    const maxedOut: PromoCoupon = { ...baseCoupon, used_count: 10 };
    expect(getCouponLifecycleStatus(maxedOut, now)).toBe('LIMIT_REACHED');
    expect(validateCouponForCart(maxedOut, 500, now).valid).toBe(false);

    // Rejects expired coupon
    const expired: PromoCoupon = {
      ...baseCoupon,
      valid_until: new Date(now - 1000).toISOString(),
    };
    expect(getCouponLifecycleStatus(expired, now)).toBe('EXPIRED');
    expect(validateCouponForCart(expired, 500, now).valid).toBe(false);

    // Rejects scheduled (not yet active) coupon
    const scheduled: PromoCoupon = {
      ...baseCoupon,
      valid_from: new Date(now + 3600_000).toISOString(),
      valid_until: new Date(now + 86400_000).toISOString(),
    };
    expect(getCouponLifecycleStatus(scheduled, now)).toBe('SCHEDULED');
    expect(validateCouponForCart(scheduled, 500, now).valid).toBe(false);

    // Rejects paused coupon
    const paused: PromoCoupon = { ...baseCoupon, is_active: false };
    expect(getCouponLifecycleStatus(paused, now)).toBe('PAUSED');
    expect(validateCouponForCart(paused, 500, now).valid).toBe(false);

    // Flat coupon capped by subtotal
    const flatCoupon: PromoCoupon = {
      ...baseCoupon,
      code: 'FLAT100',
      discount_type: 'FLAT',
      discount_value: 100,
      min_order_amount: 100,
      max_discount_amount: null,
    };
    const flatRes = validateCouponForCart(flatCoupon, 450, now);
    expect(flatRes.valid).toBe(true);
    expect(flatRes.discountAmount).toBe(100);
  });

  it('enforces device block & temporary restriction and clears cleanly upon unblock', async () => {
    const testDeviceId = `dev-block-test-${Date.now()}`;
    const actor = { staffId: 'owner-1', name: 'Nilesh Barela', role: 'owner' };

    // Initially unrestricted
    const before = abuseProtectionService.getActiveRestriction(restId, testDeviceId);
    expect(before.blocked).toBe(false);
    expect(before.temporarilyRestricted).toBe(false);

    // Permanently block device
    await abuseProtectionService.applyModerationAction({
      restaurantId: restId,
      deviceId: testDeviceId,
      action: 'PERMANENT_BLOCK',
      reason: 'Fake spam QR orders detected',
      actor,
    });

    const blockedState = abuseProtectionService.getActiveRestriction(restId, testDeviceId);
    expect(blockedState.blocked).toBe(true);
    expect(blockedState.record?.risk_level).toBe('BLOCKED');

    // Unblock device
    await abuseProtectionService.applyModerationAction({
      restaurantId: restId,
      deviceId: testDeviceId,
      action: 'UNBLOCKED',
      reason: 'Verified genuine diner at counter',
      actor,
    });

    const clearedState = abuseProtectionService.getActiveRestriction(restId, testDeviceId);
    expect(clearedState.blocked).toBe(false);
    expect(clearedState.temporarilyRestricted).toBe(false);
  });

  it('verifies firestore.rules defines all required validators and staff permission fast-paths', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const content = fs.readFileSync(rulesPath, 'utf-8');

    expect(content).toContain('function isValidCustomerAbuseRecord(data)');
    expect(content).toContain('function isValidAbuseAuditLog(data)');
    expect(content).toContain('function isValidLoyaltyAccount(data)');
    expect(content).toContain('function isValidLoyaltyReward(data)');
    expect(content).toContain('function isValidCoupon(data)');
    expect(content).toContain("'confirmationStatus'");
    expect(content).toContain("'ORDER_REJECTED'");
    expect(content).toContain("'ORDER_ESCALATED'");
    expect(content).toContain('match /coupons/{couponId}');
    expect(content).toContain('match /loyaltyAccounts/{accountId}');
    expect(content).toContain('match /loyaltyRewards/{rewardId}');
  });
});
