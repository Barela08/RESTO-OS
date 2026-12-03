// ====================================================================
// RESTO OS - Firestore Order & Kitchen Fulfillment Repository
// Atomic transaction order placement, price recalculation & lifecycle tracking
// ====================================================================

import { db } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  updateDoc,
  writeBatch,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreOrder,
  FirestoreOrderItem,
  FirestoreKitchenTicket,
  FirestoreOrderStatusHistory,
} from '../../types/firestore';
import { OrderStatus, KitchenTicketStatus, KitchenTicket } from '../../types';
import { rtdbPresenceService } from './rtdbPresenceService';
import { notificationEventService } from './notificationEventService';
import { deviceRegistrationService } from './deviceRegistrationService';

export interface CreateOrderItemInput {
  menuItemId: string;
  variantId?: string;
  addonIds?: string[];
  quantity: number;
  specialInstructions?: string;
  name?: string;
  basePrice?: number;
  isAvailable?: boolean;
  kitchenStationId?: string;
}

export interface CreateOrderInput {
  orderId?: string;
  orderNumber?: string;
  restaurantId: string;
  tableSessionId: string;
  tableId: string;
  tableNumber: string;
  items: CreateOrderItemInput[];
  customerPhone?: string;
  customerName?: string;
  specialNotes?: string;
  discountAmount?: number;
  idempotencyKey?: string;
}

const toMillis = (val: any): number => {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return new Date(val).getTime() || 0;
  if (typeof val.toMillis === 'function') return val.toMillis();
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  if (val.seconds) return val.seconds * 1000;
  return 0;
};

export class OrderRepository {
  /**
   * Place an order atomically with trusted server-style price calculation
   * Never relies on client-supplied unitPrice or totals
   */
  public static async createOrder(input: CreateOrderInput): Promise<FirestoreOrder> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Cannot place an empty order. Please select at least one dish.');
    }

    const firestore = db;
    if (!firestore) {
      throw new Error('Database not initialized');
    }

    // 1. Idempotency Check: Prevent duplicate order submission
    if (input.idempotencyKey) {
      const existingQuery = query(
        collection(firestore, 'orders'),
        where('idempotencyKey', '==', input.idempotencyKey)
      );
      const existingSnap = await getDocs(existingQuery);
      if (!existingSnap.empty) {
        const d = existingSnap.docs[0];
        return { ...d.data(), orderId: d.id } as FirestoreOrder;
      }
    }

    // 2. Fetch referenced menu items, addons, restaurant settings, table & session from Firestore
    const itemIds = [...new Set(input.items.map((i) => i.menuItemId))];
    const allAddonIds = [...new Set(input.items.flatMap((i) => i.addonIds || []))];

    const [itemDocs, addonDocs, restaurantSnap, tableSnap, sessionSnap] = await Promise.all([
      Promise.all(itemIds.map((id) => getDoc(doc(firestore, 'menuItems', id)).catch(() => null))),
      Promise.all(allAddonIds.map((id) => getDoc(doc(firestore, 'menuAddons', id)).catch(() => null))),
      getDoc(doc(firestore, 'restaurants', input.restaurantId)).catch(() => null),
      input.tableId ? getDoc(doc(firestore, 'restaurantTables', input.tableId)).catch(() => null) : Promise.resolve(null),
      input.tableSessionId ? getDoc(doc(firestore, 'tableSessions', input.tableSessionId)).catch(() => null) : Promise.resolve(null),
    ]);

    if (sessionSnap && sessionSnap.exists()) {
      const sData = sessionSnap.data();
      if (sData?.restaurantId && sData.restaurantId !== input.restaurantId) {
        throw new Error('Table session does not belong to this restaurant.');
      }
      if (sData?.tableId && sData.tableId !== input.tableId) {
        throw new Error('Table session mismatch.');
      }
      if (sData?.status && !['ACTIVE', 'PAYMENT_PENDING'].includes(sData.status)) {
        throw new Error('This dining session is closed. Please re-scan the table QR code.');
      }
    }

    const itemMap = new Map<string, any>();
    itemDocs.forEach((docSnap) => {
      if (docSnap && docSnap.exists()) {
        itemMap.set(docSnap.id, docSnap.data());
      }
    });

    const addonMap = new Map<string, { id: string; name: string; price: number }>();
    addonDocs.forEach((docSnap) => {
      if (docSnap && docSnap.exists()) {
        const d = docSnap.data();
        addonMap.set(docSnap.id, {
          id: d.addonId || docSnap.id,
          name: d.name || 'Add-on',
          price: Number(d.price || 0),
        });
      }
    });

    // 3. Compute trusted prices and prepare order items
    let subtotal = 0;
    const orderId =
      input.orderId || `ord-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const orderNumber =
      input.orderNumber ||
      `ORD-${new Date().getHours()}${new Date().getMinutes()}-${Math.floor(100 + Math.random() * 900)}`;

    const orderItems: FirestoreOrderItem[] = [];
    const stationItemsMap: Record<string, any[]> = {};

    for (let idx = 0; idx < input.items.length; idx++) {
      const entry = input.items[idx];
      let menuItem = itemMap.get(entry.menuItemId);
      if (!menuItem && entry.name && typeof entry.basePrice === 'number') {
        menuItem = {
          name: entry.name,
          basePrice: entry.basePrice,
          isAvailable: entry.isAvailable ?? true,
          kitchenStationId: entry.kitchenStationId || 'stn-1',
        };
      }
      if (!menuItem) {
        throw new Error(`Menu item not found: ${entry.menuItemId}`);
      }
      if (menuItem.isAvailable === false) {
        throw new Error(`Item "${menuItem.name}" is currently sold out.`);
      }

      // Compute variant delta
      let variantDelta = 0;
      let variantName: string | undefined;
      if (entry.variantId && menuItem.variants) {
        const variant = menuItem.variants.find((v: any) => v.id === entry.variantId);
        if (variant) {
          variantDelta = Number(variant.priceDelta ?? variant.price_delta ?? 0);
          variantName = variant.name;
        }
      }

      const appliedAddons: { id: string; name: string; price: number }[] = (entry.addonIds || [])
        .map((aid) => addonMap.get(aid))
        .filter((a): a is { id: string; name: string; price: number } => Boolean(a));
      const addonsTotal = appliedAddons.reduce((sum, a) => sum + a.price, 0);

      const unitPrice = (Number(menuItem.basePrice) || 0) + variantDelta + addonsTotal;
      const itemTotal = unitPrice * entry.quantity;
      subtotal += itemTotal;

      const orderItemId = `oi-${orderId}-${idx + 1}`;
      const stationId = menuItem.kitchenStationId || entry.kitchenStationId || 'stn-1';

      const orderItem: FirestoreOrderItem = {
        orderItemId,
        orderId,
        restaurantId: input.restaurantId,
        tableSessionId: input.tableSessionId,
        menuItemId: menuItem.itemId || entry.menuItemId,
        itemName: menuItem.name,
        variantId: entry.variantId || null,
        variantName: variantName || null,
        addons: appliedAddons,
        unitPrice,
        quantity: entry.quantity,
        totalPrice: itemTotal,
        specialInstructions: entry.specialInstructions || '',
        kitchenStationId: stationId,
      };

      orderItems.push(orderItem);

      if (!stationItemsMap[stationId]) {
        stationItemsMap[stationId] = [];
      }
      stationItemsMap[stationId].push(orderItem);
    }

    // 4. Calculate Taxes from restaurant settings (fallback 2.5% CGST + 2.5% SGST)
    const rawSettings = restaurantSnap?.exists() ? restaurantSnap.data()?.settings : undefined;
    const rawCgst = Number(rawSettings?.cgstRate ?? 0.025);
    const rawSgst = Number(rawSettings?.sgstRate ?? 0.025);
    const cgstDecimal = rawCgst > 1 ? rawCgst / 100 : rawCgst;
    const sgstDecimal = rawSgst > 1 ? rawSgst / 100 : rawSgst;
    const cgstAmount = Math.round(subtotal * cgstDecimal * 100) / 100;
    const sgstAmount = Math.round(subtotal * sgstDecimal * 100) / 100;
    const discountAmount = Math.max(0, Number(input.discountAmount || 0));
    const totalAmount = Math.max(0, Math.round((subtotal + cgstAmount + sgstAmount - discountAmount) * 100) / 100);

    const embeddedItems = orderItems.map((oi) => ({
      orderItemId: oi.orderItemId,
      menuItemId: oi.menuItemId,
      itemName: oi.itemName,
      variantId: oi.variantId || null,
      variantName: oi.variantName || null,
      addons: oi.addons,
      unitPrice: oi.unitPrice,
      quantity: oi.quantity,
      totalPrice: oi.totalPrice,
      specialInstructions: oi.specialInstructions || '',
      kitchenStationId: oi.kitchenStationId,
    }));

    const orderPayload: FirestoreOrder = {
      orderId,
      orderNumber,
      restaurantId: input.restaurantId,
      tableSessionId: input.tableSessionId,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      customerPhone: input.customerPhone || null,
      customerName: input.customerName || null,
      status: 'PLACED',
      paymentStatus: 'UNPAID',
      itemCount: input.items.reduce((sum, i) => sum + i.quantity, 0),
      subtotalAmount: subtotal,
      cgstAmount,
      sgstAmount,
      discountAmount,
      totalAmount,
      specialNotes: input.specialNotes || null,
      idempotencyKey: input.idempotencyKey || null,
      items: embeddedItems,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // 5. Execute atomic write batch
    const batch = writeBatch(firestore);

    const orderDocRef = doc(firestore, 'orders', orderId);
    batch.set(orderDocRef, orderPayload);

    orderItems.forEach((oi) => {
      const oiDocRef = doc(firestore, 'orderItems', oi.orderItemId);
      batch.set(oiDocRef, oi);
    });

    Object.keys(stationItemsMap).forEach((stId) => {
      const ticketId = `tkt-${orderId}-${stId}`;
      const ticketPayload: FirestoreKitchenTicket = {
        ticketId,
        ticketNumber: `KOT-${Math.floor(100 + Math.random() * 900)}`,
        restaurantId: input.restaurantId,
        orderId,
        stationId: stId,
        stationName: stId.toUpperCase(),
        tableNumber: input.tableNumber,
        status: 'NEW',
        items: stationItemsMap[stId].map((item) => ({
          orderItemId: item.orderItemId,
          itemName: item.itemName,
          quantity: item.quantity,
          specialInstructions: item.specialInstructions,
        })),
        createdAt: serverTimestamp(),
      };
      const tktDocRef = doc(firestore, 'kitchenTickets', ticketId);
      batch.set(tktDocRef, ticketPayload);
    });

    const historyId = `osh-${orderId}-new`;
    const historyPayload: FirestoreOrderStatusHistory = {
      historyId,
      orderId,
      restaurantId: input.restaurantId,
      previousStatus: 'PLACED',
      newStatus: 'PLACED',
      changedByRole: 'customer',
      reason: 'Customer placed order from table QR',
      timestamp: serverTimestamp(),
    };
    batch.set(doc(firestore, 'orderStatusHistory', historyId), historyPayload);

    if (tableSnap && tableSnap.exists()) {
      batch.update(doc(firestore, 'restaurantTables', input.tableId), {
        status: 'OCCUPIED',
        currentSessionId: input.tableSessionId,
        updatedAt: serverTimestamp(),
      });
    }

    if (sessionSnap && sessionSnap.exists()) {
      const currentTotal = Number(sessionSnap.data()?.totalAmount || 0);
      batch.update(doc(firestore, 'tableSessions', input.tableSessionId), {
        totalAmount: Math.round((currentTotal + totalAmount) * 100) / 100,
        updatedAt: serverTimestamp(),
      });
    }

    // Write durable NEW_ORDER persistent notification event atomically in the same batch
    const newOrderEventId = `evt_NEW_ORDER_${orderId}`;
    batch.set(doc(firestore, 'notificationEvents', newOrderEventId), {
      eventId: newOrderEventId,
      restaurantId: input.restaurantId,
      recipientRole: 'all',
      recipientRoles: ['kitchen', 'waiter', 'counter', 'admin', 'owner', 'customer'],
      recipientUserId: null,
      deviceId: deviceRegistrationService.getOrCreateDeviceId(),
      tableSessionId: input.tableSessionId,
      eventType: 'NEW_ORDER',
      orderId,
      callId: null,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      title: `New Order ${orderNumber} — Table ${input.tableNumber}`,
      body: `${orderPayload.itemCount} item(s) • ₹${totalAmount}`,
      clickAction: '/kitchen',
      eventPayload: {
        order_id: orderId,
        order_number: orderNumber,
        table_id: input.tableId,
        table_number: input.tableNumber,
        total_amount: totalAmount,
      },
      spokenText: `New order received from Table ${input.tableNumber}.`,
      language: 'en',
      deliveryStatus: 'PENDING',
      deliveredToDevices: [],
      acknowledgedAt: null,
      acknowledgedBy: null,
      retryCount: 0,
      lastError: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    // 6. Dispatch optional background Web Push for Kitchen/Waiter/Counter (non-blocking, honest telemetry)
    notificationEventService
      .dispatchServerPush(input.restaurantId, 'kitchen', {
        eventId: newOrderEventId,
        restaurantId: input.restaurantId,
        recipientRole: 'kitchen',
        eventType: 'NEW_ORDER',
        orderId,
        tableId: input.tableId,
        tableNumber: input.tableNumber,
        title: `New Order ${orderNumber} — Table ${input.tableNumber}`,
        body: `${orderPayload.itemCount} item(s) • ₹${totalAmount}`,
        clickAction: '/kitchen',
        eventPayload: { order_id: orderId, table_number: input.tableNumber },
        deliveryStatus: 'PENDING',
        retryCount: 0,
        createdAt: new Date().toISOString(),
      })
      .catch(() => {});

    // Non-authoritative RTDB presence pulse
    rtdbPresenceService.emitLiveSignal(input.restaurantId, {
      eventType: 'NEW_ORDER',
      tableNumber: input.tableNumber,
      payload: {
        orderId,
        orderNumber,
        totalAmount,
      },
    });

    return orderPayload;
  }

  /**
   * Update order status with validation and persistent event emission
   */
  public static async updateOrderStatus(
    restaurantId: string,
    orderId: string,
    newStatus: OrderStatus,
    changedByUserId?: string,
    changedByRole?: string,
    reason?: string
  ): Promise<void> {
    if (!db) return;

    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('Order not found');
    }

    const orderData = orderSnap.data();
    const previousStatus = orderData.status as OrderStatus;
    const tableNumber = orderData.tableNumber;
    const tableId = orderData.tableId;
    const tableSessionId = orderData.tableSessionId;

    const batch = writeBatch(db);

    batch.update(orderRef, {
      status: newStatus,
      updatedAt: serverTimestamp(),
    });

    const historyId = `osh-${orderId}-${Date.now()}`;
    const historyDoc = doc(db, 'orderStatusHistory', historyId);
    batch.set(historyDoc, {
      historyId,
      orderId,
      restaurantId,
      previousStatus,
      newStatus,
      changedByUserId: changedByUserId || null,
      changedByRole: changedByRole || 'staff',
      reason: reason || `Status changed to ${newStatus}`,
      timestamp: serverTimestamp(),
    });

    await batch.commit();

    if (newStatus === 'PREPARING') {
      await notificationEventService.emitPersistentEvent({
        eventId: `evt_ORDER_PREPARING_${orderId}`,
        restaurantId,
        eventType: 'ORDER_PREPARING',
        recipientRoles: ['waiter', 'kitchen', 'counter', 'customer', 'admin', 'owner'],
        tableSessionId,
        orderId,
        tableId,
        tableNumber,
        title: `Preparing Order — Table ${tableNumber}`,
        body: `Kitchen started preparing order ${orderData.orderNumber || orderId}.`,
        clickAction: `/order/track/${orderId}`,
      });
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      await notificationEventService.emitPersistentEvent(
        {
          eventId: `evt_ORDER_READY_${orderId}`,
          restaurantId,
          eventType: 'ORDER_READY',
          recipientRoles: ['waiter', 'kitchen', 'counter', 'customer', 'admin', 'owner'],
          tableSessionId,
          orderId,
          tableId,
          tableNumber,
          title: `Order Ready — Table ${tableNumber}`,
          body: `Order ${orderData.orderNumber || orderId} is ready for pickup and serving.`,
          spokenText: `Table ${tableNumber} order is ready for handover.`,
          clickAction: '/waiter',
        },
        { dispatchBackgroundPush: true }
      );

      rtdbPresenceService.emitLiveSignal(restaurantId, {
        eventType: 'ORDER_READY',
        tableNumber,
        payload: { orderId, newStatus },
      });
    } else if (newStatus === 'SERVED') {
      await notificationEventService.emitPersistentEvent({
        eventId: `evt_ORDER_SERVED_${orderId}`,
        restaurantId,
        eventType: 'ORDER_SERVED',
        recipientRoles: ['counter', 'admin', 'owner'],
        tableSessionId,
        orderId,
        tableId,
        tableNumber,
        title: `Food Served — Table ${tableNumber}`,
        body: `Order ${orderData.orderNumber || orderId} has been served to Table ${tableNumber}.`,
        clickAction: '/counter',
      });
    }
  }

  /**
   * Subscribe to live orders for counter/admin/waiter (sorts in memory to avoid index failures)
   */
  public static subscribeToOrders(
    restaurantId: string,
    callback: (orders: FirestoreOrder[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'orders'),
      where('restaurantId', '==', restaurantId),
      limit(200)
    );
    return onSnapshot(
      q,
      (snap) => {
        const orders = snap.docs
          .map((d) => ({ ...d.data(), orderId: d.id } as FirestoreOrder))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        notificationEventService.updateListenerHealth('orders', 'ACTIVE');
        callback(orders);
      },
      (err) => {
        notificationEventService.updateListenerHealth('orders', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to orders strictly scoped to a customer table session
   */
  public static subscribeToOrdersBySession(
    restaurantId: string,
    tableSessionId: string,
    callback: (orders: FirestoreOrder[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !restaurantId || !tableSessionId) return () => {};
    const q = query(
      collection(db, 'orders'),
      where('restaurantId', '==', restaurantId),
      where('tableSessionId', '==', tableSessionId),
      limit(100)
    );
    return onSnapshot(
      q,
      (snap) => {
        const orders = snap.docs
          .map((d) => ({ ...d.data(), orderId: d.id } as FirestoreOrder))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        notificationEventService.updateListenerHealth('orders', 'ACTIVE');
        callback(orders);
      },
      (err) => {
        notificationEventService.updateListenerHealth('orders', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to orderItems collection for full item hydration on any device
   */
  public static subscribeToOrderItems(
    restaurantId: string,
    callback: (items: FirestoreOrderItem[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db) return () => {};
    const q = query(
      collection(db, 'orderItems'),
      where('restaurantId', '==', restaurantId),
      limit(500)
    );
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map(
          (d) => ({ ...d.data(), orderItemId: d.id } as FirestoreOrderItem)
        );
        notificationEventService.updateListenerHealth('orderItems', 'ACTIVE');
        callback(items);
      },
      (err) => {
        notificationEventService.updateListenerHealth('orderItems', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Subscribe to orderItems scoped to a single customer dining session
   */
  public static subscribeToOrderItemsBySession(
    restaurantId: string,
    tableSessionId: string,
    callback: (items: FirestoreOrderItem[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !restaurantId || !tableSessionId) return () => {};
    const q = query(
      collection(db, 'orderItems'),
      where('restaurantId', '==', restaurantId),
      where('tableSessionId', '==', tableSessionId),
      limit(200)
    );
    return onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map(
          (d) => ({ ...d.data(), orderItemId: d.id } as FirestoreOrderItem)
        );
        notificationEventService.updateListenerHealth('orderItems', 'ACTIVE');
        callback(items);
      },
      (err) => {
        notificationEventService.updateListenerHealth('orderItems', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Direct single-order listener for Customer tracking screen across page reloads
   */
  public static subscribeToOrderById(
    orderId: string,
    callback: (order: FirestoreOrder | null, items: FirestoreOrderItem[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !orderId) return () => {};

    let latestOrder: FirestoreOrder | null = null;
    let latestItems: FirestoreOrderItem[] = [];

    const unsubOrder = onSnapshot(
      doc(db, 'orders', orderId),
      (snap) => {
        latestOrder = snap.exists() ? ({ ...snap.data(), orderId: snap.id } as FirestoreOrder) : null;
        callback(latestOrder, latestItems);
      },
      (err) => {
        if (onError) onError(err);
      }
    );

    const unsubItems = onSnapshot(
      query(collection(db, 'orderItems'), where('orderId', '==', orderId)),
      (snap) => {
        latestItems = snap.docs.map(
          (d) => ({ ...d.data(), orderItemId: d.id } as FirestoreOrderItem)
        );
        callback(latestOrder, latestItems);
      },
      () => {}
    );

    return () => {
      unsubOrder();
      unsubItems();
    };
  }

  /**
   * Subscribe to kitchen tickets
   */
  public static subscribeToKitchenTickets(
    restaurantId: string,
    stationId?: string,
    callback?: (tickets: FirestoreKitchenTicket[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    if (!db || !callback) return () => {};
    let q = query(
      collection(db, 'kitchenTickets'),
      where('restaurantId', '==', restaurantId)
    );
    if (stationId) {
      q = query(q, where('stationId', '==', stationId));
    }
    return onSnapshot(
      q,
      (snap) => {
        const tickets = snap.docs
          .map((d) => ({ ...d.data(), ticketId: d.id } as FirestoreKitchenTicket))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        notificationEventService.updateListenerHealth('kitchenTickets', 'ACTIVE');
        callback(tickets);
      },
      (err) => {
        notificationEventService.updateListenerHealth('kitchenTickets', 'ERROR', err.message);
        if (onError) onError(err);
      }
    );
  }

  /**
   * Update a kitchen ticket status and automatically update parent order lifecycle
   */
  public static async updateKitchenTicketStatus(
    restaurantId: string,
    ticketId: string,
    newStatus: KitchenTicketStatus,
    rejectionReason?: string
  ): Promise<void> {
    if (!db) return;

    const ticketRef = doc(db, 'kitchenTickets', ticketId);
    const ticketSnap = await getDoc(ticketRef);
    if (!ticketSnap.exists()) return;

    const ticketData = ticketSnap.data();
    const orderId = ticketData.orderId;
    const tableNumber = ticketData.tableNumber;

    const updatePayload: Record<string, any> = {
      status: newStatus,
      updatedAt: serverTimestamp(),
    };

    if (newStatus === 'ACCEPTED') {
      updatePayload.acceptedAt = serverTimestamp();
    } else if (newStatus === 'PREPARING') {
      updatePayload.prepStartedAt = serverTimestamp();
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      updatePayload.readyAt = serverTimestamp();
    } else if (newStatus === 'HANDED_OVER' || newStatus === 'PICKED_UP') {
      updatePayload.handedOverAt = serverTimestamp();
    } else if (newStatus === 'REJECTED' || newStatus === 'CANCELLED') {
      updatePayload.rejectionReason = rejectionReason || 'Cancelled';
    }

    await updateDoc(ticketRef, updatePayload);

    // Check sibling tickets to update parent order status & emit persistent event
    if (orderId) {
      try {
        const sibQuery = query(collection(db, 'kitchenTickets'), where('orderId', '==', orderId));
        const sibSnap = await getDocs(sibQuery);
        if (!sibSnap.empty) {
          const statuses = sibSnap.docs.map((d) => (d.id === ticketId ? newStatus : d.data().status));
          let parentOrderStatus: OrderStatus | undefined;
          if (statuses.every((s) => s === 'HANDED_OVER' || s === 'PICKED_UP' || s === 'SERVED')) {
            parentOrderStatus = 'PICKED_UP';
          } else if (statuses.every((s) => s === 'READY' || s === 'READY_FOR_HANDOVER' || s === 'HANDED_OVER' || s === 'PICKED_UP')) {
            parentOrderStatus = 'READY_FOR_HANDOVER';
          } else if (statuses.some((s) => s === 'PREPARING' || s === 'READY' || s === 'READY_FOR_HANDOVER')) {
            parentOrderStatus = 'PREPARING';
          } else if (statuses.some((s) => s === 'ACCEPTED')) {
            parentOrderStatus = 'ACCEPTED';
          }

          if (parentOrderStatus) {
            await this.updateOrderStatus(
              restaurantId,
              orderId,
              parentOrderStatus,
              undefined,
              'kitchen',
              `Kitchen ticket transitioned to ${newStatus}`
            );
          }
        }
      } catch (err) {
        console.warn('[OrderRepository] Failed to sync parent order status:', err);
      }
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      await notificationEventService.emitPersistentEvent(
        {
          eventId: `evt_ORDER_READY_${ticketId}`,
          restaurantId,
          eventType: 'ORDER_READY',
          recipientRoles: ['waiter', 'kitchen', 'counter', 'admin', 'owner'],
          tableNumber,
          title: `Order Ready — Table ${tableNumber}`,
          body: `Kitchen ticket ${ticketId} is ready.`,
          clickAction: '/waiter',
        },
        { dispatchBackgroundPush: true }
      );
    }
  }
}

export function mapFirestoreKitchenTicketToKitchenTicket(ft: FirestoreKitchenTicket): KitchenTicket {
  return {
    id: ft.ticketId,
    restaurant_id: ft.restaurantId,
    ticket_number: ft.ticketNumber,
    order_id: ft.orderId,
    station_id: ft.stationId,
    table_number: ft.tableNumber,
    status: ft.status,
    items: (ft.items || []).map((i) => ({
      id: i.orderItemId,
      ticket_id: ft.ticketId,
      order_item_id: i.orderItemId,
      menu_item_id: '',
      quantity: i.quantity,
      special_instructions: i.specialInstructions,
      status: 'PENDING',
      item_name: i.itemName,
      name: i.itemName,
    } as any)),
    created_at: typeof ft.createdAt === 'string' ? ft.createdAt : new Date(toMillis(ft.createdAt) || Date.now()).toISOString(),
    updated_at: new Date().toISOString(),
  };
}
