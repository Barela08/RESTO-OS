// ====================================================================
// RESTO OS - Promo Coupon Management & Checkout Validation Service
// Managed by Owner, Admin & Cash Counter; redeemed by Customers on QR & Web
// ====================================================================

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from '../lib/firebase';
import { CouponValidationResult, PromoCoupon } from '../types';

const STORAGE_KEY = 'resto_os_promo_coupons_v1';

export type CouponLifecycleStatus =
  | 'ACTIVE'
  | 'SCHEDULED'
  | 'EXPIRED'
  | 'LIMIT_REACHED'
  | 'PAUSED';

export interface SaveCouponInput {
  id?: string;
  code: string;
  title: string;
  description?: string;
  discount_type: 'PERCENT' | 'FLAT';
  discount_value: number;
  min_order_amount: number;
  max_discount_amount?: number | null;
  max_uses: number;
  valid_from: string;
  valid_until: string;
  is_active: boolean;
}

export function normalizeCouponCode(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 40);
}

export function getCouponLifecycleStatus(
  coupon: PromoCoupon,
  nowMs: number = Date.now()
): CouponLifecycleStatus {
  if (!coupon.is_active) return 'PAUSED';
  const validFromMs = new Date(coupon.valid_from).getTime();
  const validUntilMs = new Date(coupon.valid_until).getTime();
  if (Number.isFinite(validUntilMs) && nowMs > validUntilMs) return 'EXPIRED';
  if (coupon.used_count >= coupon.max_uses) return 'LIMIT_REACHED';
  if (Number.isFinite(validFromMs) && nowMs < validFromMs) return 'SCHEDULED';
  return 'ACTIVE';
}

/**
 * Pure validation & discount computation used across QR Bag, Online Checkout, and tests.
 */
export function validateCouponForCart(
  coupon: PromoCoupon,
  subtotal: number,
  nowMs: number = Date.now()
): CouponValidationResult {
  if (!coupon.is_active) {
    return {
      valid: false,
      coupon,
      discountAmount: 0,
      message: 'This coupon is currently inactive.',
    };
  }

  const validFromMs = new Date(coupon.valid_from).getTime();
  const validUntilMs = new Date(coupon.valid_until).getTime();

  if (Number.isFinite(validFromMs) && nowMs < validFromMs) {
    return {
      valid: false,
      coupon,
      discountAmount: 0,
      message: `Coupon ${coupon.code} starts on ${new Date(validFromMs).toLocaleString()}.`,
    };
  }

  if (Number.isFinite(validUntilMs) && nowMs > validUntilMs) {
    return {
      valid: false,
      coupon,
      discountAmount: 0,
      message: `Coupon ${coupon.code} expired on ${new Date(validUntilMs).toLocaleDateString()}.`,
    };
  }

  if (coupon.used_count >= coupon.max_uses) {
    return {
      valid: false,
      coupon,
      discountAmount: 0,
      message: `Coupon ${coupon.code} has reached its maximum usage limit (${coupon.max_uses}/${coupon.max_uses}).`,
    };
  }

  const safeSubtotal = Math.max(0, Number(subtotal) || 0);
  if (safeSubtotal < coupon.min_order_amount) {
    return {
      valid: false,
      coupon,
      discountAmount: 0,
      message: `Minimum order of ₹${coupon.min_order_amount} required for ${coupon.code}.`,
    };
  }

  let discount = 0;
  if (coupon.discount_type === 'PERCENT') {
    discount = Math.round(((safeSubtotal * coupon.discount_value) / 100) * 100) / 100;
    if (coupon.max_discount_amount && coupon.max_discount_amount > 0) {
      discount = Math.min(discount, coupon.max_discount_amount);
    }
  } else {
    discount = coupon.discount_value;
  }

  discount = Math.max(0, Math.min(Math.round(discount * 100) / 100, safeSubtotal));

  return {
    valid: true,
    coupon,
    discountAmount: discount,
    message: `Coupon ${coupon.code} applied! You saved ₹${discount.toFixed(0)}.`,
  };
}

function mapDocToCoupon(id: string, data: Record<string, any>): PromoCoupon {
  return {
    id: String(data.couponId || id),
    restaurant_id: String(data.restaurantId || ''),
    code: String(data.code || '').toUpperCase(),
    title: String(data.title || data.code || 'Promo Offer'),
    description: data.description ? String(data.description) : undefined,
    discount_type: data.discountType === 'FLAT' ? 'FLAT' : 'PERCENT',
    discount_value: Number(data.discountValue || 0),
    min_order_amount: Math.max(0, Number(data.minOrderAmount || 0)),
    max_discount_amount:
      data.maxDiscountAmount !== undefined && data.maxDiscountAmount !== null
        ? Number(data.maxDiscountAmount)
        : null,
    max_uses: Math.max(1, Number(data.maxUses || 1)),
    used_count: Math.max(0, Number(data.usedCount || 0)),
    valid_from: String(data.validFrom || new Date().toISOString()),
    valid_until: String(data.validUntil || new Date(Date.now() + 7 * 86400000).toISOString()),
    is_active: data.isActive !== false,
    created_by: data.createdBy ? String(data.createdBy) : undefined,
    created_by_role: data.createdByRole ? String(data.createdByRole) : undefined,
    created_at: String(data.createdAt || new Date().toISOString()),
    updated_at: data.updatedAt ? String(data.updatedAt) : undefined,
  };
}

function mapCouponToDoc(coupon: PromoCoupon): Record<string, any> {
  const payload: Record<string, any> = {
    couponId: coupon.id,
    restaurantId: coupon.restaurant_id,
    code: coupon.code,
    title: coupon.title,
    discountType: coupon.discount_type,
    discountValue: coupon.discount_value,
    minOrderAmount: coupon.min_order_amount,
    maxDiscountAmount: coupon.max_discount_amount ?? null,
    maxUses: coupon.max_uses,
    usedCount: coupon.used_count,
    validFrom: coupon.valid_from,
    validUntil: coupon.valid_until,
    isActive: coupon.is_active,
    createdAt: coupon.created_at,
    updatedAt: coupon.updated_at || new Date().toISOString(),
  };
  if (coupon.description) payload.description = coupon.description;
  if (coupon.created_by) payload.createdBy = coupon.created_by;
  if (coupon.created_by_role) payload.createdByRole = coupon.created_by_role;
  return payload;
}

class CouponService {
  private memoryStore: PromoCoupon[] = [];
  private listeners = new Set<() => void>();

  constructor() {
    this.loadFromStorage();
  }

  private loadFromStorage(): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            this.memoryStore = parsed;
          }
        }
      }
    } catch {
      // Ignore malformed cache
    }
  }

  private saveToStorage(): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.memoryStore));
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  private notify(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber errors
      }
    });
  }

  public getCoupons(restaurantId: string): PromoCoupon[] {
    return this.memoryStore
      .filter((c) => c.restaurant_id === restaurantId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  public subscribeToCoupons(
    restaurantId: string,
    callback: (coupons: PromoCoupon[]) => void
  ): () => void {
    const emit = () => callback(this.getCoupons(restaurantId));
    this.listeners.add(emit);
    emit();

    let unsubFirestore: (() => void) | null = null;
    if (isFirebaseConfigured() && db && restaurantId) {
      try {
        const q = query(
          collection(db, 'coupons'),
          where('restaurantId', '==', restaurantId),
          limit(200)
        );
        unsubFirestore = onSnapshot(
          q,
          (snap) => {
            const remote = snap.docs.map((d) => mapDocToCoupon(d.id, d.data() as Record<string, any>));
            const others = this.memoryStore.filter((c) => c.restaurant_id !== restaurantId);
            this.memoryStore = [...remote, ...others];
            this.saveToStorage();
            this.notify();
          },
          () => {
            // Gracefully retain local coupons if offline or unauthenticated
          }
        );
      } catch {
        // Non-blocking fallback
      }
    }

    return () => {
      this.listeners.delete(emit);
      if (unsubFirestore) unsubFirestore();
    };
  }

  public async saveCouponAsync(
    restaurantId: string,
    input: SaveCouponInput,
    actor?: { name?: string; role?: string }
  ): Promise<PromoCoupon> {
    const code = normalizeCouponCode(input.code);
    if (code.length < 3) {
      throw new Error('Coupon code must be at least 3 alphanumeric characters (e.g. SAVE20).');
    }
    const title = (input.title || '').trim();
    if (title.length < 2) {
      throw new Error('Please enter a short coupon title.');
    }

    const discountValue = Number(input.discount_value);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      throw new Error('Discount value must be greater than 0.');
    }
    if (input.discount_type === 'PERCENT' && discountValue > 100) {
      throw new Error('Percentage discount cannot exceed 100%.');
    }

    const minOrderAmount = Math.max(0, Number(input.min_order_amount) || 0);
    const maxUses = Math.floor(Number(input.max_uses) || 0);
    if (maxUses < 1) {
      throw new Error('Usage limit must be at least 1.');
    }

    const validFromDate = new Date(input.valid_from);
    const validUntilDate = new Date(input.valid_until);
    if (Number.isNaN(validFromDate.getTime()) || Number.isNaN(validUntilDate.getTime())) {
      throw new Error('Please choose valid start and expiry dates.');
    }
    if (validUntilDate.getTime() <= validFromDate.getTime()) {
      throw new Error('Valid Until date/time must be after Valid From date/time.');
    }

    const existing = input.id
      ? this.memoryStore.find((c) => c.id === input.id)
      : undefined;

    const duplicateCode = this.memoryStore.find(
      (c) =>
        c.restaurant_id === restaurantId &&
        c.code.toUpperCase() === code &&
        c.id !== existing?.id
    );
    if (duplicateCode) {
      throw new Error(`Coupon code "${code}" already exists. Choose a different code or edit the existing one.`);
    }

    const nowIso = new Date().toISOString();
    const usedCount = existing ? Math.min(existing.used_count, maxUses) : 0;
    const couponId = existing?.id || `cpn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const coupon: PromoCoupon = {
      id: couponId,
      restaurant_id: restaurantId,
      code,
      title,
      description: (input.description || '').trim() || undefined,
      discount_type: input.discount_type,
      discount_value: discountValue,
      min_order_amount: minOrderAmount,
      max_discount_amount:
        input.discount_type === 'PERCENT' &&
        input.max_discount_amount !== undefined &&
        input.max_discount_amount !== null &&
        Number(input.max_discount_amount) > 0
          ? Number(input.max_discount_amount)
          : null,
      max_uses: maxUses,
      used_count: usedCount,
      valid_from: validFromDate.toISOString(),
      valid_until: validUntilDate.toISOString(),
      is_active: Boolean(input.is_active),
      created_by: existing?.created_by || actor?.name || 'Staff',
      created_by_role: existing?.created_by_role || actor?.role || 'counter',
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    if (isFirebaseConfigured() && db && auth?.currentUser) {
      await setDoc(doc(db, 'coupons', coupon.id), mapCouponToDoc(coupon), { merge: true });
    }

    this.memoryStore = [coupon, ...this.memoryStore.filter((c) => c.id !== coupon.id)];
    this.saveToStorage();
    this.notify();
    return coupon;
  }

  public async toggleCouponActiveAsync(
    restaurantId: string,
    couponId: string,
    isActive: boolean
  ): Promise<PromoCoupon> {
    const existing = this.memoryStore.find(
      (c) => c.id === couponId && c.restaurant_id === restaurantId
    );
    if (!existing) throw new Error('Coupon not found.');

    const updated: PromoCoupon = {
      ...existing,
      is_active: isActive,
      updated_at: new Date().toISOString(),
    };

    if (isFirebaseConfigured() && db && auth?.currentUser) {
      await setDoc(doc(db, 'coupons', updated.id), mapCouponToDoc(updated), { merge: true });
    }

    this.memoryStore = [updated, ...this.memoryStore.filter((c) => c.id !== updated.id)];
    this.saveToStorage();
    this.notify();
    return updated;
  }

  public async deleteCouponAsync(restaurantId: string, couponId: string): Promise<void> {
    if (isFirebaseConfigured() && db && auth?.currentUser) {
      await deleteDoc(doc(db, 'coupons', couponId));
    }
    this.memoryStore = this.memoryStore.filter(
      (c) => !(c.id === couponId && c.restaurant_id === restaurantId)
    );
    this.saveToStorage();
    this.notify();
  }

  public async validateAndLookupCouponAsync(
    restaurantId: string,
    rawCode: string,
    subtotal: number
  ): Promise<CouponValidationResult> {
    const code = normalizeCouponCode(rawCode);
    if (!code) {
      return {
        valid: false,
        discountAmount: 0,
        message: 'Please enter a coupon code.',
      };
    }

    let matched: PromoCoupon | undefined;

    if (isFirebaseConfigured() && db && restaurantId) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'coupons'),
            where('restaurantId', '==', restaurantId),
            where('code', '==', code),
            where('isActive', '==', true),
            limit(5)
          )
        );
        if (!snap.empty) {
          matched = mapDocToCoupon(snap.docs[0].id, snap.docs[0].data() as Record<string, any>);
          // Cache locally for immediate UI consistency
          this.memoryStore = [matched, ...this.memoryStore.filter((c) => c.id !== matched!.id)];
          this.saveToStorage();
        }
      } catch {
        // Fallback to local lookup
      }
    }

    if (!matched) {
      matched = this.memoryStore.find(
        (c) => c.restaurant_id === restaurantId && c.code.toUpperCase() === code
      );
    }

    if (!matched) {
      return {
        valid: false,
        discountAmount: 0,
        message: `Coupon "${code}" was not found or is inactive.`,
      };
    }

    return validateCouponForCart(matched, subtotal);
  }

  public async incrementCouponUsageAsync(restaurantId: string, couponId: string): Promise<void> {
    const nowIso = new Date().toISOString();
    const localIdx = this.memoryStore.findIndex(
      (c) => c.id === couponId && c.restaurant_id === restaurantId
    );

    if (isFirebaseConfigured() && db) {
      try {
        const ref = doc(db, 'coupons', couponId);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const data = snap.data() as Record<string, any>;
          const currentUsed = Number(data.usedCount || 0);
          const maxUses = Number(data.maxUses || 1);
          if (currentUsed < maxUses) {
            await updateDoc(ref, {
              usedCount: currentUsed + 1,
              updatedAt: nowIso,
            });
          }
        }
      } catch {
        // Non-blocking usage sync
      }
    }

    if (localIdx !== -1) {
      const existing = this.memoryStore[localIdx];
      this.memoryStore[localIdx] = {
        ...existing,
        used_count: Math.min(existing.max_uses, existing.used_count + 1),
        updated_at: nowIso,
      };
      this.saveToStorage();
      this.notify();
    }
  }

  /**
   * Used in unit tests to reset in-memory & localStorage coupon cache cleanly.
   */
  public resetForTesting(): void {
    this.memoryStore = [];
    this.saveToStorage();
    this.notify();
  }
}

export const couponService = new CouponService();
