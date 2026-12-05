// ====================================================================
// RESTO OS - Firestore Menu & Catalog Repository
// Handles categories, menu items, variants, add-ons & availability
// ====================================================================

import { db } from '../../lib/firebase';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreMenuCategory,
  FirestoreMenuItem,
  FirestoreMenuAddon,
  FirestoreKitchenStation,
} from '../../types/firestore';
import { notificationEventService } from './notificationEventService';

export class MenuRepository {
  /**
   * Fetch active categories ordered by displayOrder
   */
  public static async getCategories(restaurantId: string): Promise<FirestoreMenuCategory[]> {
    if (!db) return [];
    const q = query(
      collection(db, 'menuCategories'),
      where('restaurantId', '==', restaurantId),
      orderBy('displayOrder', 'asc')
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...d.data(), categoryId: d.id } as FirestoreMenuCategory));
  }

  /**
   * Fetch all menu items for a restaurant, optionally filtered by category
   */
  public static async getMenuItems(
    restaurantId: string,
    categoryId?: string
  ): Promise<FirestoreMenuItem[]> {
    if (!db) return [];
    let q = query(
      collection(db, 'menuItems'),
      where('restaurantId', '==', restaurantId)
    );
    if (categoryId) {
      q = query(q, where('categoryId', '==', categoryId));
    }
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...d.data(), itemId: d.id } as FirestoreMenuItem));
  }

  /**
   * Fetch all add-ons for the restaurant
   */
  public static async getMenuAddons(restaurantId: string): Promise<FirestoreMenuAddon[]> {
    if (!db) return [];
    const q = query(
      collection(db, 'menuAddons'),
      where('restaurantId', '==', restaurantId)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...d.data(), addonId: d.id } as FirestoreMenuAddon));
  }

  /**
   * Real-time subscription to full restaurant menu
   */
  public static subscribeToMenu(
    restaurantId: string,
    callback: (data: {
      categories: FirestoreMenuCategory[];
      items: FirestoreMenuItem[];
      addons: FirestoreMenuAddon[];
    }) => void
  ): () => void {
    if (!db) return () => {};

    const catQuery = query(
      collection(db, 'menuCategories'),
      where('restaurantId', '==', restaurantId)
    );
    const itemQuery = query(
      collection(db, 'menuItems'),
      where('restaurantId', '==', restaurantId)
    );
    const addonQuery = query(
      collection(db, 'menuAddons'),
      where('restaurantId', '==', restaurantId)
    );

    let categories: FirestoreMenuCategory[] = [];
    let items: FirestoreMenuItem[] = [];
    let addons: FirestoreMenuAddon[] = [];

    const unsubCats = onSnapshot(catQuery, (snap) => {
      categories = snap.docs.map(
        (d) => ({ ...d.data(), categoryId: d.id } as FirestoreMenuCategory)
      );
      callback({ categories, items, addons });
    });

    const unsubItems = onSnapshot(itemQuery, (snap) => {
      items = snap.docs.map((d) => ({ ...d.data(), itemId: d.id } as FirestoreMenuItem));
      callback({ categories, items, addons });
    });

    const unsubAddons = onSnapshot(addonQuery, (snap) => {
      addons = snap.docs.map((d) => ({ ...d.data(), addonId: d.id } as FirestoreMenuAddon));
      callback({ categories, items, addons });
    });

    return () => {
      unsubCats();
      unsubItems();
      unsubAddons();
    };
  }

  /**
   * Toggle item 86 / availability state
   */
  public static async updateItemAvailability(
    restaurantId: string,
    itemId: string,
    isAvailable: boolean
  ): Promise<void> {
    if (!db) return;
    const itemRef = doc(db, 'menuItems', itemId);
    await setDoc(
      itemRef,
      {
        itemId,
        restaurantId,
        isAvailable,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  /**
   * Create or update a menu item in Firestore
   */
  public static async upsertMenuItem(item: FirestoreMenuItem): Promise<void> {
    if (!db) return;
    const itemRef = doc(db, 'menuItems', item.itemId);
    await setDoc(
      itemRef,
      {
        ...item,
        createdAt: item.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  /**
   * Permanently delete a menu item from Firestore
   */
  public static async deleteMenuItem(itemId: string): Promise<void> {
    if (!db) return;
    await deleteDoc(doc(db, 'menuItems', itemId));
  }

  /**
   * Create or update a menu category in Firestore
   */
  public static async upsertMenuCategory(category: FirestoreMenuCategory): Promise<void> {
    if (!db) return;
    const catRef = doc(db, 'menuCategories', category.categoryId);
    await setDoc(
      catRef,
      {
        ...category,
        createdAt: category.createdAt || serverTimestamp(),
      },
      { merge: true }
    );
  }

  /**
   * Subscribe to active kitchen stations
   */
  public static subscribeToKitchenStations(
    restaurantId: string,
    callback: (stations: FirestoreKitchenStation[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'kitchenStations'),
      where('restaurantId', '==', restaurantId)
    );
    return onSnapshot(
      q,
      (snap) => {
        const stations = snap.docs
          .map((d) => ({ ...d.data(), stationId: d.id } as FirestoreKitchenStation))
          .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
        callback(stations);
      },
      (err) => {
        notificationEventService.reportSyncError('subscribeToKitchenStations', err);
        if (onError) onError(err);
      }
    );
  }
}
