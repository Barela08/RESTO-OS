// ====================================================================
// RESTO OS - Customer Shopping Cart Store
// Calculates exact subtotal, CGST, SGST and item snapshots
// ====================================================================

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { CartItem, MenuAddon, MenuItem, MenuVariant } from '../types';

interface CartState {
  items: CartItem[];
  specialInstructions: string;
  checkoutIdempotencyKey: string | null;
  addItem: (item: MenuItem, quantity?: number, variant?: MenuVariant, addons?: MenuAddon[], instructions?: string) => void;
  updateQuantity: (cartItemId: string, delta: number) => void;
  removeItem: (cartItemId: string) => void;
  setSpecialInstructions: (instructions: string) => void;
  getOrCreateCheckoutIdempotencyKey: (sessionId: string) => string;
  clearCart: () => void;
  getSubtotal: () => number;
  getCGST: (ratePct?: number) => number;
  getSGST: (ratePct?: number) => number;
  getTotal: (cgstRatePct?: number, sgstRatePct?: number) => number;
  getItemCount: () => number;
}

const memoryStorageFallback: Storage = {
  length: 0,
  clear: () => {},
  getItem: () => null,
  key: () => null,
  removeItem: () => {},
  setItem: () => {},
};

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      specialInstructions: '',
      checkoutIdempotencyKey: null,

      addItem: (menuItem, quantity = 1, variant, addons = [], instructions = '') => {
        const addonIds = addons.map(a => a.id).sort().join(',');
        const cartItemId = `${menuItem.id}-${variant?.id || 'base'}-${addonIds}`;

        set((state) => {
          const existingIdx = state.items.findIndex(i => i.id === cartItemId);
          const addonsTotal = addons.reduce((sum, a) => sum + a.price, 0);
          const unitPrice = (menuItem.base_price + (variant?.price_delta || 0)) + addonsTotal;

          if (existingIdx > -1) {
            const updated = [...state.items];
            const newQty = updated[existingIdx].quantity + quantity;
            updated[existingIdx] = {
              ...updated[existingIdx],
              quantity: newQty,
              total_price: unitPrice * newQty,
            };
            return { items: updated, checkoutIdempotencyKey: null };
          } else {
            const newItem: CartItem = {
              id: cartItemId,
              menu_item: menuItem,
              variant,
              selected_addons: addons,
              quantity,
              special_instructions: instructions,
              unit_price: unitPrice,
              total_price: unitPrice * quantity,
            };
            return { items: [...state.items, newItem], checkoutIdempotencyKey: null };
          }
        });
      },

      updateQuantity: (cartItemId, delta) => {
        set((state) => {
          const updated = state.items
            .map(item => {
              if (item.id === cartItemId) {
                const newQty = item.quantity + delta;
                if (newQty <= 0) return null;
                return {
                  ...item,
                  quantity: newQty,
                  total_price: item.unit_price * newQty,
                };
              }
              return item;
            })
            .filter((i): i is CartItem => i !== null);

          return { items: updated, checkoutIdempotencyKey: null };
        });
      },

      removeItem: (cartItemId) => {
        set((state) => ({
          items: state.items.filter(i => i.id !== cartItemId),
          checkoutIdempotencyKey: null,
        }));
      },

      setSpecialInstructions: (instructions) => set({ specialInstructions: instructions }),

      getOrCreateCheckoutIdempotencyKey: (sessionId: string) => {
        const existing = get().checkoutIdempotencyKey;
        if (existing && existing.includes(sessionId)) return existing;
        const generated = `idem-${sessionId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        set({ checkoutIdempotencyKey: generated });
        return generated;
      },

      clearCart: () => set({ items: [], specialInstructions: '', checkoutIdempotencyKey: null }),

      getSubtotal: () => {
        return get().items.reduce((sum, item) => sum + item.total_price, 0);
      },

      getCGST: (ratePct = 2.5) => {
        return Math.round(get().getSubtotal() * (ratePct / 100) * 100) / 100;
      },

      getSGST: (ratePct = 2.5) => {
        return Math.round(get().getSubtotal() * (ratePct / 100) * 100) / 100;
      },

      getTotal: (cgstRatePct = 2.5, sgstRatePct = 2.5) => {
        const sub = get().getSubtotal();
        return Math.round((sub + get().getCGST(cgstRatePct) + get().getSGST(sgstRatePct)) * 100) / 100;
      },

      getItemCount: () => {
        return get().items.reduce((sum, item) => sum + item.quantity, 0);
      },
    }),
    {
      name: 'resto-os-cart-v1',
      storage: createJSONStorage(() =>
        typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : memoryStorageFallback
      ),
      partialize: (state) => ({
        items: state.items,
        specialInstructions: state.specialInstructions,
      }),
    }
  )
);
