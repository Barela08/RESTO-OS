// ====================================================================
// RESTO OS - Pure Online Ordering Business Logic & Validators
// Handles totals, UPI QR URI generation, payment reference validation,
// and delivery address validation cleanly with zero DOM dependencies.
// ====================================================================

import {
  OnlineOrderDeliveryAddress,
  OnlineOrderFulfillmentType,
  OnlineOrderItem,
  OnlinePaymentMethod,
} from '../types/website';
import { isValidMobileNumber } from './websiteLogic';

export interface OnlineOrderTotals {
  itemCount: number;
  subtotal: number;
  cgstAmount: number;
  sgstAmount: number;
  deliveryFee: number;
  totalAmount: number;
}

export function generateOnlineOrderCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `ONL-${suffix}`;
}

export function calculateOnlineOrderTotals(
  items: OnlineOrderItem[],
  cgstRate = 2.5,
  sgstRate = 2.5,
  fulfillmentType: OnlineOrderFulfillmentType = 'DELIVERY',
  baseDeliveryFee = 40,
  freeDeliveryThreshold = 600
): OnlineOrderTotals {
  const safeItems = (items || []).filter((i) => i.quantity > 0 && i.unitPrice >= 0);
  const itemCount = safeItems.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = Math.round(
    safeItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0) * 100
  ) / 100;

  const cgstAmount = Math.round(((subtotal * Math.max(0, cgstRate)) / 100) * 100) / 100;
  const sgstAmount = Math.round(((subtotal * Math.max(0, sgstRate)) / 100) * 100) / 100;

  const deliveryFee =
    fulfillmentType === 'PICKUP' || subtotal <= 0 || subtotal >= freeDeliveryThreshold
      ? 0
      : Math.max(0, baseDeliveryFee);

  const totalAmount = Math.round((subtotal + cgstAmount + sgstAmount + deliveryFee) * 100) / 100;

  return {
    itemCount,
    subtotal,
    cgstAmount,
    sgstAmount,
    deliveryFee,
    totalAmount,
  };
}

export function buildOnlineUpiUri(params: {
  upiId: string;
  merchantName: string;
  amount: number;
  orderNote: string;
}): string {
  const cleanUpi = (params.upiId || '').trim();
  if (!cleanUpi || !cleanUpi.includes('@')) return '';
  const safeAmount = Math.max(1, Number(params.amount) || 0).toFixed(2);
  const qs = new URLSearchParams({
    pa: cleanUpi,
    pn: (params.merchantName || 'Restaurant').slice(0, 40),
    am: safeAmount,
    cu: 'INR',
    tn: (params.orderNote || 'Online Food Order').slice(0, 50),
  });
  return `upi://pay?${qs.toString()}`;
}

export function validateOnlinePaymentInput(input: {
  paymentMethod: OnlinePaymentMethod;
  paymentReference: string;
  paymentConfirmed: boolean;
  totalAmount: number;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
    errors.push('Add at least one available dish before making payment.');
  }
  const ref = (input.paymentReference || '').trim();
  if (ref.length < 6 || ref.length > 48 || !/^[a-zA-Z0-9_-]+$/.test(ref)) {
    errors.push('Enter a valid 6–48 character UPI UTR / Transaction Reference ID.');
  }
  if (!input.paymentConfirmed) {
    errors.push('Please confirm that you have completed the online payment.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateOnlineOrderAddress(input: OnlineOrderDeliveryAddress): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  const name = (input.fullName || '').trim();
  if (name.length < 2 || name.length > 80) {
    errors.push('Enter your full name (2–80 characters).');
  }

  if (!isValidMobileNumber(input.mobileNumber)) {
    errors.push('Enter a valid 10–15 digit mobile number.');
  }

  if (input.fulfillmentType === 'DELIVERY') {
    const addr = (input.addressLine1 || '').trim();
    if (addr.length < 8 || addr.length > 240) {
      errors.push('Enter your complete flat/house number and street address (min 8 characters).');
    }
    const city = (input.city || '').trim();
    if (city.length < 2 || city.length > 60) {
      errors.push('Enter your city name.');
    }
    const pin = (input.pincode || '').trim();
    if (!/^\d{5,8}$/.test(pin)) {
      errors.push('Enter a valid 5–8 digit area pincode.');
    }
  }

  if (input.deliveryNotes && input.deliveryNotes.trim().length > 240) {
    errors.push('Delivery instructions must be 240 characters or fewer.');
  }

  return { valid: errors.length === 0, errors };
}
