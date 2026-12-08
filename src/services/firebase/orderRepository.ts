// ====================================================================
// RESTO OS - Firestore Order & Kitchen Fulfillment Repository
// Atomic transaction order placement, price recalculation & lifecycle tracking
// ====================================================================

import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  updateDoc,
  writeBatch,
  runTransaction,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  FirestoreOrder,
  FirestoreOrderItem,
  FirestoreKitchenTicket,
  FirestoreOrderStatusHistory,
} from '../../types/firestore';
import {
  AbuseRiskLevel,
  Order,
  OrderReassignmentRecord,
  OrderStatus,
  KitchenTicketStatus,
  KitchenTicket,
  StaffRoleType,
} from '../../types';
import { rtdbPresenceService } from './rtdbPresenceService';
import { notificationEventService } from './notificationEventService';
import { deviceRegistrationService } from './deviceRegistrationService';
import { abuseProtectionService } from '../abuseProtectionService';
import {
  waiterRoutingService,
  DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS,
} from '../waiterRoutingService';
import {
  extractOnlineOrderId,
  isOnlineWebsiteOrderPayload,
  parseOnlineOrderTableTag,
} from '../../utils/orderSource';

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
  preferredPaymentMode?: 'PAY_AT_COUNTER' | 'CASH' | 'UPI_AT_COUNTER' | 'ONLINE_PREPAID';
  deviceId?: string;
  riskLevel?: AbuseRiskLevel;
  riskScore?: number;
  riskFlags?: string[];
  assignedWaiterId?: string | null;
  assignedWaiterName?: string | null;
  escalatedToOwner?: boolean;
  escalationReason?: string | null;
  requireWaiterConfirmation?: boolean;
  waiterConfirmTimeoutSeconds?: number;
  preAuthorizedStaff?: boolean;
  actorRole?: StaffRoleType | 'customer';
  orderSource?: 'CUSTOMER_QR' | 'STAFF_POS' | 'ONLINE_WEBSITE';
  fulfillmentType?: 'DELIVERY' | 'PICKUP';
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

/**
 * Query kitchenTickets or orderItems by (restaurantId, orderId) with automatic
 * fallback to single-field restaurantId query + JS filter when no composite index exists.
 */
async function queryDocsByOrderId(
  collectionName: 'kitchenTickets' | 'orderItems',
  restaurantId: string,
  orderId: string,
  maxDocs = 50
) {
  if (!db) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where('restaurantId', '==', restaurantId),
        where('orderId', '==', orderId),
        limit(maxDocs)
      )
    );
    return snap.docs;
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();
    const isIndexErr =
      code === 'failed-precondition' || msg.includes('index') || msg.includes('precondition');
    if (!isIndexErr) {
      return [];
    }
    const fallbackSnap = await getDocs(
      query(collection(db, collectionName), where('restaurantId', '==', restaurantId), limit(250))
    ).catch(() => null);
    if (!fallbackSnap) return [];
    return fallbackSnap.docs.filter((d) => d.data()?.orderId === orderId);
  }
}

function mapOrderStatusToTicketStatus(orderStatus: OrderStatus): KitchenTicketStatus | null {
  switch (orderStatus) {
    case 'NEW':
    case 'PLACED':
      return 'NEW';
    case 'ACCEPTED':
      return 'ACCEPTED';
    case 'PREPARING':
      return 'PREPARING';
    case 'READY':
      return 'READY';
    case 'READY_FOR_HANDOVER':
      return 'READY_FOR_HANDOVER';
    case 'PICKED_UP':
      return 'PICKED_UP';
    case 'SERVED':
    case 'COMPLETED':
      return 'SERVED';
    case 'REJECTED':
    case 'CANCELLED':
    case 'EXPIRED':
      return 'REJECTED';
    default:
      return null;
  }
}

export class OrderRepository {
  /**
   * Place an order atomically with trusted server-style price calculation.
   * By default for QR customer orders, enters PENDING_CONFIRMATION without creating
   * KitchenTickets until an authorized waiter/counter/owner confirms it.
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
    if (input.orderId) {
      const existingDoc = await getDoc(doc(firestore, 'orders', input.orderId)).catch(() => null);
      if (existingDoc && existingDoc.exists()) {
        return { ...existingDoc.data(), orderId: existingDoc.id } as FirestoreOrder;
      }
    }
    if (input.idempotencyKey) {
      const existingQuery = query(
        collection(firestore, 'orders'),
        where('restaurantId', '==', input.restaurantId),
        where('tableSessionId', '==', input.tableSessionId),
        where('idempotencyKey', '==', input.idempotencyKey),
        limit(1)
      );
      const existingSnap = await getDocs(existingQuery).catch(() => null);
      if (existingSnap && !existingSnap.empty) {
        const d = existingSnap.docs[0];
        return { ...d.data(), orderId: d.id } as FirestoreOrder;
      }
    }

    // 2. Remote device block check (prevents simple localStorage reload bypass if already flagged/blocked remotely)
    const appDeviceId = input.deviceId || abuseProtectionService.getOrCreateAppDeviceId();
    if (!input.preAuthorizedStaff && appDeviceId) {
      await abuseProtectionService
        .fetchRemoteRestrictionForCustomer(input.restaurantId, appDeviceId)
        .catch(() => null);
      const activeRestriction = abuseProtectionService.getActiveRestriction(
        input.restaurantId,
        appDeviceId
      );
      if (activeRestriction.blocked || activeRestriction.temporarilyRestricted) {
        throw new Error(
          activeRestriction.message ||
            'Ordering from this device is temporarily unavailable. Please speak with restaurant staff.'
        );
      }
    }

    // 3. Fetch referenced menu items, addons, restaurant settings, table & session from Firestore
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

    // 4. Compute trusted prices and prepare order items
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

    // 5. Calculate Taxes & Confirmation Policy from restaurant settings
    const rawSettings = restaurantSnap?.exists() ? restaurantSnap.data()?.settings : undefined;
    const rawCgst = Number(rawSettings?.cgstRate ?? 0.025);
    const rawSgst = Number(rawSettings?.sgstRate ?? 0.025);
    const cgstDecimal = rawCgst > 1 ? rawCgst / 100 : rawCgst;
    const sgstDecimal = rawSgst > 1 ? rawSgst / 100 : rawSgst;
    const cgstAmount = Math.round(subtotal * cgstDecimal * 100) / 100;
    const sgstAmount = Math.round(subtotal * sgstDecimal * 100) / 100;
    const discountAmount = Math.max(0, Number(input.discountAmount || 0));
    const totalAmount = Math.max(0, Math.round((subtotal + cgstAmount + sgstAmount - discountAmount) * 100) / 100);

    const requiresWaiterConfirm =
      input.preAuthorizedStaff === true
        ? false
        : input.requireWaiterConfirmation !== undefined
        ? input.requireWaiterConfirmation
        : rawSettings?.requireWaiterConfirmation !== undefined
        ? Boolean(rawSettings.requireWaiterConfirmation)
        : rawSettings?.autoAcceptOrders === true
        ? false
        : true;

    const timeoutSeconds = Math.max(
      5,
      Number(
        input.waiterConfirmTimeoutSeconds ??
          rawSettings?.waiterConfirmTimeoutSeconds ??
          DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS
      )
    );

    // 6. Smart Waiter Auto-Assignment for Pending Confirmation orders
    let assignedWaiterId = input.assignedWaiterId ?? null;
    let assignedWaiterName = input.assignedWaiterName ?? null;
    let escalatedToOwner = Boolean(input.escalatedToOwner);
    let escalationReason = input.escalationReason ?? null;

    if (requiresWaiterConfirm && assignedWaiterId === null && !escalatedToOwner) {
      try {
        const [presenceList, pendingSnap, tablesSnap] = await Promise.all([
          waiterRoutingService.fetchWaiterAvailability(input.restaurantId),
          getDocs(
            query(
              collection(firestore, 'orders'),
              where('restaurantId', '==', input.restaurantId),
              where('status', '==', 'PENDING_CONFIRMATION'),
              limit(50)
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(firestore, 'restaurantTables'),
              where('restaurantId', '==', input.restaurantId),
              limit(100)
            )
          ).catch(() => null),
        ]);

        const liveOrders: Order[] = (pendingSnap?.docs || []).map((d) => {
          const od = d.data();
          return {
            id: d.id,
            restaurant_id: od.restaurantId,
            table_id: od.tableId,
            status: od.status,
            assigned_waiter_id: od.assignedWaiterId || null,
          } as Order;
        });

        const liveTables = (tablesSnap?.docs || []).map((d) => {
          const td = d.data();
          return {
            id: d.id,
            restaurant_id: td.restaurantId,
            status: td.status,
            current_waiter_id: td.currentWaiterId,
          } as any;
        });

        const selection = waiterRoutingService.selectWaiterForOrder({
          restaurantId: input.restaurantId,
          staffList: [],
          waiterPresenceList: presenceList,
          orders: liveOrders,
          tables: liveTables,
        });

        assignedWaiterId = selection.assignedWaiterId;
        assignedWaiterName = selection.assignedWaiterName;
        escalatedToOwner = selection.escalatedToOwner;
        escalationReason = selection.escalationReason || null;
      } catch {
        // Fallback safely to escalated queue so Owner/Counter can accept if presence lookup fails
        escalatedToOwner = true;
        escalationReason = 'Waiter availability lookup unavailable; escalated to Owner & Counter.';
      }
    }

    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + timeoutSeconds * 1000).toISOString();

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

    const initialStatus: OrderStatus = requiresWaiterConfirm ? 'PENDING_CONFIRMATION' : 'PLACED';

    const orderPayload: FirestoreOrder = {
      orderId,
      orderNumber,
      restaurantId: input.restaurantId,
      tableSessionId: input.tableSessionId,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      customerPhone: input.customerPhone || null,
      customerName: input.customerName || null,
      status: initialStatus,
      paymentStatus: 'UNPAID',
      paidAmount: 0,
      balanceDue: totalAmount,
      confirmationStatus: requiresWaiterConfirm ? 'PENDING' : 'CONFIRMED',
      assignedWaiterId: requiresWaiterConfirm ? assignedWaiterId : null,
      assignedWaiterName: requiresWaiterConfirm ? assignedWaiterName : null,
      assignmentAttempts: requiresWaiterConfirm && assignedWaiterId ? 1 : 0,
      assignmentStartedAt: requiresWaiterConfirm && assignedWaiterId ? nowIso : null,
      assignmentExpiresAt: requiresWaiterConfirm && assignedWaiterId ? expiresIso : null,
      reassignmentHistory: [],
      escalatedToOwner: requiresWaiterConfirm ? escalatedToOwner : false,
      escalatedAt: requiresWaiterConfirm && escalatedToOwner ? nowIso : null,
      escalationReason: requiresWaiterConfirm ? escalationReason : null,
      deviceId: appDeviceId || null,
      riskLevel: input.riskLevel || 'NORMAL',
      riskScore: input.riskScore || 0,
      riskFlags: input.riskFlags || [],
      preferredPaymentMode: input.preferredPaymentMode || 'PAY_AT_COUNTER',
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

    // 7. Execute atomic write batch
    const batch = writeBatch(firestore);

    const orderDocRef = doc(firestore, 'orders', orderId);
    batch.set(orderDocRef, orderPayload);

    orderItems.forEach((oi) => {
      const oiDocRef = doc(firestore, 'orderItems', oi.orderItemId);
      batch.set(oiDocRef, oi);
    });

    if (!requiresWaiterConfirm) {
      // Direct staff/auto-accept path: dispatch KitchenTickets & occupy table immediately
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
        batch.set(doc(firestore, 'kitchenTickets', ticketId), ticketPayload);
      });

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
    }

    const historyId = `osh-${orderId}-new`;
    const historyPayload: FirestoreOrderStatusHistory = {
      historyId,
      orderId,
      restaurantId: input.restaurantId,
      previousStatus: initialStatus,
      newStatus: initialStatus,
      changedByRole: input.preAuthorizedStaff ? input.actorRole || 'staff' : 'customer',
      reason: requiresWaiterConfirm
        ? escalatedToOwner
          ? 'Customer submitted QR order; escalated to Owner & Counter (no waiter available)'
          : `Customer submitted QR order; assigned to waiter ${assignedWaiterName || assignedWaiterId}`
        : 'Order placed directly for kitchen preparation',
      timestamp: serverTimestamp(),
    };
    batch.set(doc(firestore, 'orderStatusHistory', historyId), historyPayload);

    // Emit appropriate notification event (Waiter confirmation vs Kitchen NEW_ORDER)
    const isOnlineOrder = isOnlineWebsiteOrderPayload({
      orderId,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      orderSource: input.orderSource,
      fulfillmentType: input.fulfillmentType,
      specialNotes: input.specialNotes,
    });
    const parsedOnlineTag = parseOnlineOrderTableTag(input.tableNumber);
    const resolvedFulfillment = input.fulfillmentType || parsedOnlineTag.fulfillmentType || 'DELIVERY';

    const eventType = !requiresWaiterConfirm
      ? 'NEW_ORDER'
      : escalatedToOwner
      ? 'ORDER_ESCALATED'
      : 'ORDER_CONFIRMATION_NEEDED';

    const eventId = `evt_${eventType}_${orderId}`;
    const directRecipientRoles: StaffRoleType[] | ('kitchen' | 'waiter' | 'counter' | 'admin' | 'owner' | 'customer')[] = isOnlineOrder
      ? ['kitchen', 'counter', 'admin', 'owner', 'customer']
      : ['kitchen', 'waiter', 'counter', 'admin', 'owner', 'customer'];

    batch.set(doc(firestore, 'notificationEvents', eventId), {
      eventId,
      restaurantId: input.restaurantId,
      recipientRole: !requiresWaiterConfirm
        ? isOnlineOrder
          ? 'kitchen'
          : 'all'
        : escalatedToOwner
        ? 'counter'
        : 'waiter',
      recipientRoles: !requiresWaiterConfirm
        ? directRecipientRoles
        : escalatedToOwner
        ? ['counter', 'admin', 'owner', 'customer']
        : ['waiter', 'counter', 'admin', 'owner', 'customer'],
      recipientUserId: assignedWaiterId || null,
      deviceId: deviceRegistrationService.getOrCreateDeviceId(),
      tableSessionId: input.tableSessionId,
      eventType,
      orderId,
      callId: null,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      title: !requiresWaiterConfirm
        ? isOnlineOrder
          ? `New Online ${resolvedFulfillment === 'PICKUP' ? 'Pickup' : 'Delivery'} Order ${orderNumber}`
          : `New Order ${orderNumber} — Table ${input.tableNumber}`
        : escalatedToOwner
        ? `Escalated QR Order ${orderNumber} — Table ${input.tableNumber}`
        : `Confirm QR Order ${orderNumber} — Table ${input.tableNumber}`,
      body: `${orderPayload.itemCount} item(s) • ₹${totalAmount}`,
      clickAction: !requiresWaiterConfirm ? '/kitchen' : escalatedToOwner ? '/counter' : '/waiter',
      eventPayload: {
        order_id: orderId,
        order_number: orderNumber,
        table_id: input.tableId,
        table_number: input.tableNumber,
        total_amount: totalAmount,
        assigned_waiter_id: assignedWaiterId,
        assigned_waiter_name: assignedWaiterName,
        ...(isOnlineOrder
          ? {
              order_source: 'ONLINE_WEBSITE',
              fulfillment_type: resolvedFulfillment,
              order_code: parsedOnlineTag.orderCode || orderNumber,
            }
          : {}),
      },
      spokenText: !requiresWaiterConfirm
        ? isOnlineOrder
          ? `New online ${resolvedFulfillment.toLowerCase()} order ${orderNumber} sent to Kitchen.`
          : `New order received from Table ${input.tableNumber}.`
        : escalatedToOwner
        ? `Order from Table ${input.tableNumber} requires manual confirmation.`
        : `New QR order confirmation needed for Table ${input.tableNumber}.`,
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

    // 8. Dispatch optional Web Push to assigned role (never Kitchen while unconfirmed!)
    const targetPushRole = !requiresWaiterConfirm ? 'kitchen' : escalatedToOwner ? 'counter' : 'waiter';
    notificationEventService
      .dispatchServerPush(input.restaurantId, targetPushRole, {
        eventId,
        restaurantId: input.restaurantId,
        recipientRole: targetPushRole,
        eventType,
        orderId,
        tableId: input.tableId,
        tableNumber: input.tableNumber,
        title: isOnlineOrder
          ? `Online Order ${orderNumber}`
          : `Order ${orderNumber} — Table ${input.tableNumber}`,
        body: `${orderPayload.itemCount} item(s) • ₹${totalAmount}`,
        clickAction: targetPushRole === 'kitchen' ? '/kitchen' : '/waiter',
        eventPayload: {
          order_id: orderId,
          table_number: input.tableNumber,
          ...(isOnlineOrder ? { order_source: 'ONLINE_WEBSITE', fulfillment_type: resolvedFulfillment } : {}),
        },
        deliveryStatus: 'PENDING',
        retryCount: 0,
        createdAt: new Date().toISOString(),
      })
      .catch(() => {});

    rtdbPresenceService.emitLiveSignal(input.restaurantId, {
      eventType,
      tableNumber: input.tableNumber,
      payload: {
        orderId,
        orderNumber,
        totalAmount,
        assignedWaiterId,
      },
    });

    return orderPayload;
  }

  /**
   * One-Tap Atomic Waiter / Counter / Owner Approval for PENDING_CONFIRMATION orders.
   * Prevents duplicate acceptance or duplicate KitchenTicket dispatch via Firestore transaction.
   */
  public static async confirmPendingOrder(params: {
    restaurantId: string;
    orderId: string;
    staffId: string;
    staffName: string;
    staffRole: StaffRoleType | string;
  }): Promise<void> {
    if (!['waiter', 'counter', 'owner', 'admin', 'master_admin'].includes(params.staffRole)) {
      throw new Error('Unauthorized: only floor waiters, cashiers, or owners can confirm orders.');
    }
    const firestore = db;
    if (!firestore) return;

    const orderRef = doc(firestore, 'orders', params.orderId);
    const txResult = await runTransaction(firestore, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order not found.');
      }
      const orderData = orderSnap.data() as FirestoreOrder;
      if (orderData.restaurantId !== params.restaurantId) {
        throw new Error('Restaurant mismatch.');
      }
      if (orderData.status !== 'PENDING_CONFIRMATION') {
        throw new Error(`Order is already ${orderData.status} and cannot be confirmed again.`);
      }

      const hasSessionId = Boolean(orderData.tableSessionId && orderData.tableSessionId.trim().length > 0);
      const sessionRef = hasSessionId ? doc(firestore, 'tableSessions', orderData.tableSessionId) : null;
      const sessionSnap = sessionRef ? await tx.get(sessionRef) : null;
      if (sessionSnap && sessionSnap.exists()) {
        const sesStatus = sessionSnap.data()?.status;
        if (sesStatus && !['ACTIVE', 'PAYMENT_PENDING'].includes(sesStatus)) {
          throw new Error('Table session has closed. Order cannot be confirmed.');
        }
      }

      const hasTableId = Boolean(orderData.tableId && orderData.tableId.trim().length > 0);
      const tableRef = hasTableId ? doc(firestore, 'restaurantTables', orderData.tableId) : null;
      const tableSnap = tableRef ? await tx.get(tableRef) : null;

      tx.update(orderRef, {
        status: 'ACCEPTED',
        confirmationStatus: 'CONFIRMED',
        confirmedByStaffId: params.staffId,
        confirmedByName: params.staffName,
        confirmedAt: serverTimestamp(),
        assignedWaiterId: orderData.assignedWaiterId || params.staffId,
        assignedWaiterName: orderData.assignedWaiterName || params.staffName,
        escalatedToOwner: false,
        updatedAt: serverTimestamp(),
      });

      const items = orderData.items || [];
      const stationMap: Record<string, typeof items> = {};
      items.forEach((it) => {
        const stId = it.kitchenStationId || 'stn-1';
        if (!stationMap[stId]) stationMap[stId] = [];
        stationMap[stId].push(it);
      });
      if (Object.keys(stationMap).length === 0) {
        stationMap['stn-1'] = [];
      }

      Object.keys(stationMap).forEach((stId) => {
        const ticketId = `tkt-${params.orderId}-${stId}`.slice(0, 128);
        const ticketPayload: FirestoreKitchenTicket = {
          ticketId,
          ticketNumber: `KOT-${Math.floor(100 + Math.random() * 900)}`,
          restaurantId: params.restaurantId,
          orderId: params.orderId,
          stationId: stId,
          stationName: stId.toUpperCase(),
          tableNumber: orderData.tableNumber || 'T-00',
          status: 'NEW',
          items: stationMap[stId].map((item) => ({
            orderItemId: item.orderItemId,
            itemName: item.itemName,
            quantity: item.quantity,
            specialInstructions: item.specialInstructions || '',
          })),
          createdAt: serverTimestamp(),
        };
        tx.set(doc(firestore, 'kitchenTickets', ticketId), ticketPayload);
      });

      const historyId = `osh-${params.orderId.slice(-24)}-confirm-${Date.now()}`.slice(0, 128);
      tx.set(doc(firestore, 'orderStatusHistory', historyId), {
        historyId,
        orderId: params.orderId,
        restaurantId: params.restaurantId,
        previousStatus: 'PENDING_CONFIRMATION',
        newStatus: 'ACCEPTED',
        changedByUserId: params.staffId,
        changedByRole: params.staffRole,
        reason: `Confirmed by ${params.staffName} (${params.staffRole})`.slice(0, 300),
        timestamp: serverTimestamp(),
      });

      if (tableRef && tableSnap && tableSnap.exists() && tableSnap.data()?.restaurantId === params.restaurantId) {
        const td = tableSnap.data();
        tx.update(tableRef, {
          status: 'OCCUPIED',
          currentSessionId: orderData.tableSessionId || null,
          currentWaiterId: td?.currentWaiterId || params.staffId,
          updatedAt: serverTimestamp(),
        });
      }

      if (sessionRef && sessionSnap && sessionSnap.exists() && sessionSnap.data()?.restaurantId === params.restaurantId) {
        const curTotal = Number(sessionSnap.data()?.totalAmount || 0);
        tx.update(sessionRef, {
          totalAmount: Math.round((curTotal + Number(orderData.totalAmount || 0)) * 100) / 100,
          updatedAt: serverTimestamp(),
        });
      }

      return orderData;
    });

    await notificationEventService.emitPersistentEvent(
      {
        eventId: `evt_NEW_ORDER_${params.orderId}`,
        restaurantId: params.restaurantId,
        eventType: 'NEW_ORDER',
        recipientRoles: ['kitchen', 'waiter', 'counter', 'admin', 'owner', 'customer'],
        tableSessionId: txResult.tableSessionId,
        orderId: params.orderId,
        tableId: txResult.tableId,
        tableNumber: txResult.tableNumber,
        title: `Order Confirmed ${txResult.orderNumber} — Table ${txResult.tableNumber}`,
        body: `Confirmed by ${params.staffName} • ${txResult.itemCount} item(s) • ₹${txResult.totalAmount}`,
        spokenText: `New confirmed order for Table ${txResult.tableNumber}.`,
        clickAction: '/kitchen',
      },
      { dispatchBackgroundPush: true }
    );
  }

  /**
   * One-Tap Rejection by Waiter / Counter / Owner with mandatory reason.
   * Rejected orders NEVER reach Kitchen.
   */
  public static async rejectPendingOrder(params: {
    restaurantId: string;
    orderId: string;
    staffId: string;
    staffName: string;
    staffRole: StaffRoleType | string;
    reason: string;
  }): Promise<void> {
    if (!['waiter', 'counter', 'owner', 'admin', 'master_admin'].includes(params.staffRole)) {
      throw new Error('Unauthorized: only staff can reject orders.');
    }
    const cleanReason = (params.reason || '').trim();
    if (!cleanReason) {
      throw new Error('A rejection reason is required.');
    }
    const firestore = db;
    if (!firestore) return;

    const orderRef = doc(firestore, 'orders', params.orderId);
    const txOrder = await runTransaction(firestore, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) throw new Error('Order not found.');
      const data = snap.data() as FirestoreOrder;
      if (data.status !== 'PENDING_CONFIRMATION') {
        throw new Error(`Order is already ${data.status}.`);
      }

      tx.update(orderRef, {
        status: 'REJECTED',
        confirmationStatus: 'REJECTED',
        rejectedByStaffId: params.staffId,
        rejectedAt: serverTimestamp(),
        rejectionReason: cleanReason.slice(0, 300),
        escalatedToOwner: false,
        updatedAt: serverTimestamp(),
      });

      const historyId = `osh-${params.orderId}-reject-${Date.now()}`;
      tx.set(doc(firestore, 'orderStatusHistory', historyId), {
        historyId,
        orderId: params.orderId,
        restaurantId: params.restaurantId,
        previousStatus: 'PENDING_CONFIRMATION',
        newStatus: 'REJECTED',
        changedByUserId: params.staffId,
        changedByRole: params.staffRole,
        reason: cleanReason.slice(0, 300),
        timestamp: serverTimestamp(),
      });

      return data;
    });

    if (txOrder.deviceId) {
      abuseProtectionService.recordOutcomeSignal({
        restaurantId: params.restaurantId,
        deviceId: txOrder.deviceId,
        outcome: 'REJECTED',
        tableId: txOrder.tableId,
        tableNumber: txOrder.tableNumber,
        reason: cleanReason,
      });
    }

    await notificationEventService.emitPersistentEvent({
      eventId: `evt_ORDER_REJECTED_${params.orderId}`,
      restaurantId: params.restaurantId,
      eventType: 'ORDER_REJECTED',
      recipientRoles: ['waiter', 'counter', 'admin', 'owner', 'customer'],
      tableSessionId: txOrder.tableSessionId,
      orderId: params.orderId,
      tableId: txOrder.tableId,
      tableNumber: txOrder.tableNumber,
      title: `Order Rejected — Table ${txOrder.tableNumber}`,
      body: `Reason: ${cleanReason}`,
      clickAction: `/order/track/${params.orderId}`,
    });
  }

  /**
   * Reassign a timed-out/busy pending order to another AVAILABLE waiter or escalate to Owner & Counter.
   */
  public static async reassignOrEscalatePendingOrder(params: {
    restaurantId: string;
    orderId: string;
    newWaiterId: string | null;
    newWaiterName: string | null;
    assignmentExpiresAt: string | null;
    attempts: number;
    historyEntry?: OrderReassignmentRecord;
    escalateToOwner: boolean;
    escalationReason?: string;
  }): Promise<void> {
    const firestore = db;
    if (!firestore) return;

    const orderRef = doc(firestore, 'orders', params.orderId);
    const updatedOrder = await runTransaction(firestore, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) return null;
      const data = snap.data() as FirestoreOrder;
      if (data.status !== 'PENDING_CONFIRMATION') return null;

      const nextHistory = [
        ...(Array.isArray(data.reassignmentHistory) ? data.reassignmentHistory : []),
        ...(params.historyEntry ? [params.historyEntry] : []),
      ].slice(-25);

      tx.update(orderRef, {
        assignedWaiterId: params.newWaiterId,
        assignedWaiterName: params.newWaiterName,
        assignmentAttempts: params.attempts,
        assignmentStartedAt: params.newWaiterId ? new Date().toISOString() : null,
        assignmentExpiresAt: params.assignmentExpiresAt,
        reassignmentHistory: nextHistory,
        escalatedToOwner: params.escalateToOwner,
        escalatedAt: params.escalateToOwner ? new Date().toISOString() : null,
        escalationReason: params.escalationReason || null,
        updatedAt: serverTimestamp(),
      });

      return data;
    });

    if (!updatedOrder) return;

    if (params.escalateToOwner) {
      await notificationEventService
        .emitPersistentEvent(
          {
            eventId: `evt_ORDER_ESCALATED_${params.orderId}_${params.attempts}`,
            restaurantId: params.restaurantId,
            eventType: 'ORDER_ESCALATED',
            recipientRoles: ['counter', 'admin', 'owner', 'customer'],
            tableSessionId: updatedOrder.tableSessionId,
            orderId: params.orderId,
            tableId: updatedOrder.tableId,
            tableNumber: updatedOrder.tableNumber,
            title: `Escalated Order ${updatedOrder.orderNumber} — Table ${updatedOrder.tableNumber}`,
            body: params.escalationReason || 'All waiters busy/offline. Manual approval required.',
            spokenText: `Escalated order from Table ${updatedOrder.tableNumber} needs confirmation.`,
            clickAction: '/counter',
          },
          { dispatchBackgroundPush: true }
        )
        .catch(() => {});
    } else if (params.newWaiterId) {
      await notificationEventService
        .emitPersistentEvent({
          eventId: `evt_ORDER_REASSIGN_${params.orderId}_${params.attempts}`,
          restaurantId: params.restaurantId,
          eventType: 'ORDER_CONFIRMATION_NEEDED',
          recipientRoles: ['waiter', 'counter', 'admin', 'owner'],
          recipientUserId: params.newWaiterId,
          tableSessionId: updatedOrder.tableSessionId,
          orderId: params.orderId,
          tableId: updatedOrder.tableId,
          tableNumber: updatedOrder.tableNumber,
          title: `Reassigned Order ${updatedOrder.orderNumber} — Table ${updatedOrder.tableNumber}`,
          body: `Assigned to ${params.newWaiterName || params.newWaiterId}. Please confirm.`,
          spokenText: `Reassigned order confirmation for Table ${updatedOrder.tableNumber}.`,
          clickAction: '/waiter',
          eventPayload: {
            assigned_waiter_id: params.newWaiterId,
            assigned_waiter_name: params.newWaiterName,
          },
        })
        .catch(() => {});
    }
  }

  /**
   * Auto-expire an abandoned PENDING_CONFIRMATION order without sending it to Kitchen.
   */
  public static async expirePendingOrder(params: {
    restaurantId: string;
    orderId: string;
    reason: string;
  }): Promise<void> {
    const firestore = db;
    if (!firestore) return;

    const orderRef = doc(firestore, 'orders', params.orderId);
    const expiredOrder = await runTransaction(firestore, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) return null;
      const data = snap.data() as FirestoreOrder;
      if (data.status !== 'PENDING_CONFIRMATION') return null;

      tx.update(orderRef, {
        status: 'EXPIRED',
        confirmationStatus: 'EXPIRED',
        rejectionReason: params.reason.slice(0, 300),
        escalatedToOwner: false,
        updatedAt: serverTimestamp(),
      });

      const historyId = `osh-${params.orderId}-expire-${Date.now()}`;
      tx.set(doc(firestore, 'orderStatusHistory', historyId), {
        historyId,
        orderId: params.orderId,
        restaurantId: params.restaurantId,
        previousStatus: 'PENDING_CONFIRMATION',
        newStatus: 'EXPIRED',
        changedByRole: 'system',
        reason: params.reason.slice(0, 300),
        timestamp: serverTimestamp(),
      });

      return data;
    });

    if (!expiredOrder) return;

    // Waiter timeout does NOT penalize customer unless no waiter ever got assigned/abandoned pattern tracked separately;
    // keep EXPIRED clean and notify customer/counter
    await notificationEventService
      .emitPersistentEvent({
        eventId: `evt_ORDER_EXPIRED_${params.orderId}`,
        restaurantId: params.restaurantId,
        eventType: 'ORDER_EXPIRED',
        recipientRoles: ['waiter', 'counter', 'admin', 'owner', 'customer'],
        tableSessionId: expiredOrder.tableSessionId,
        orderId: params.orderId,
        tableId: expiredOrder.tableId,
        tableNumber: expiredOrder.tableNumber,
        title: `Order Expired — Table ${expiredOrder.tableNumber}`,
        body: params.reason,
        clickAction: `/order/track/${params.orderId}`,
      })
      .catch(() => {});
  }

  /**
   * Update order status with validation, linked kitchen ticket synchronization, and persistent event emission
   */
  public static async updateOrderStatus(
    restaurantId: string,
    orderId: string,
    newStatus: OrderStatus,
    changedByUserId?: string,
    changedByRole?: string,
    reason?: string,
    options?: { syncTickets?: boolean }
  ): Promise<void> {
    if (!db) return;

    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('Order not found');
    }

    const orderData = orderSnap.data();
    const effectiveRestId = orderData.restaurantId || restaurantId;
    const previousStatus = orderData.status as OrderStatus;
    const tableNumber = orderData.tableNumber;
    const tableId = orderData.tableId;
    const tableSessionId = orderData.tableSessionId;

    const batch = writeBatch(db);
    batch.update(orderRef, {
      status: newStatus,
      updatedAt: serverTimestamp(),
    });

    // Sync linked kitchen tickets so Waiter Serve & Staff Undo/Fix never snap back from stale ticket docs
    if (options?.syncTickets !== false) {
      const targetTicketStatus = mapOrderStatusToTicketStatus(newStatus);
      if (targetTicketStatus) {
        const linkedTickets = await queryDocsByOrderId('kitchenTickets', effectiveRestId, orderId, 30);
        linkedTickets.forEach((tDoc) => {
          batch.update(tDoc.ref, {
            status: targetTicketStatus,
            updatedAt: serverTimestamp(),
          });
        });
      }
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
      throw err;
    }

    // Best-effort status history entry (never aborts primary status update)
    const shortOrderKey = orderId.slice(-24);
    const historyId = `osh-${shortOrderKey}-${Date.now()}`;
    setDoc(doc(db, 'orderStatusHistory', historyId), {
      historyId,
      orderId,
      restaurantId: effectiveRestId,
      previousStatus: String(previousStatus || 'UNKNOWN').slice(0, 40),
      newStatus: String(newStatus).slice(0, 40),
      changedByUserId: changedByUserId && changedByUserId.trim() ? changedByUserId.trim() : null,
      changedByRole: (changedByRole && changedByRole.trim()) || 'staff',
      reason: (reason || `Status changed to ${newStatus}`).slice(0, 300),
      timestamp: serverTimestamp(),
    }).catch(() => {});

    const isOnlineOrder = isOnlineWebsiteOrderPayload({
      orderId,
      tableId,
      tableNumber,
      specialNotes: orderData.specialNotes,
    });
    const parsedOnlineTag = parseOnlineOrderTableTag(tableNumber);
    const linkedOnlineOrderId = extractOnlineOrderId(orderId);
    const onlineOrderDisplay = parsedOnlineTag.orderCode || orderData.orderNumber || orderId;

    // Sync parent onlineOrders document in Firestore when Kitchen/Staff moves an online order forward
    if (isOnlineOrder && linkedOnlineOrderId) {
      let targetOnlineStatus: string | null = null;
      if (newStatus === 'PREPARING') targetOnlineStatus = 'PREPARING';
      else if (newStatus === 'PICKED_UP') targetOnlineStatus = 'OUT_FOR_DELIVERY';
      else if (newStatus === 'SERVED' || newStatus === 'COMPLETED') targetOnlineStatus = 'COMPLETED';
      else if (newStatus === 'REJECTED' || newStatus === 'CANCELLED') targetOnlineStatus = 'CANCELLED';

      if (targetOnlineStatus) {
        updateDoc(doc(db, 'onlineOrders', linkedOnlineOrderId), {
          status: targetOnlineStatus,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }

    if (newStatus === 'PREPARING') {
      await notificationEventService
        .emitPersistentEvent({
          eventId: `evt_ORDER_PREPARING_${orderId}`,
          restaurantId: effectiveRestId,
          eventType: 'ORDER_PREPARING',
          recipientRoles: isOnlineOrder
            ? ['kitchen', 'counter', 'customer', 'admin', 'owner']
            : ['waiter', 'kitchen', 'counter', 'customer', 'admin', 'owner'],
          tableSessionId,
          orderId,
          tableId,
          tableNumber,
          title: isOnlineOrder
            ? `Preparing Online Order — ${onlineOrderDisplay}`
            : `Preparing Order — Table ${tableNumber}`,
          body: `Kitchen started preparing order ${orderData.orderNumber || orderId}.`,
          clickAction: isOnlineOrder ? '/counter' : `/order/track/${orderId}`,
          eventPayload: isOnlineOrder
            ? {
                order_source: 'ONLINE_WEBSITE',
                fulfillment_type: parsedOnlineTag.fulfillmentType || 'DELIVERY',
                order_code: onlineOrderDisplay,
              }
            : undefined,
        })
        .catch(() => {});
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      await notificationEventService
        .emitPersistentEvent(
          {
            eventId: `evt_ORDER_READY_${orderId}`,
            restaurantId: effectiveRestId,
            eventType: 'ORDER_READY',
            recipientRole: isOnlineOrder ? 'counter' : undefined,
            recipientRoles: isOnlineOrder
              ? ['counter', 'kitchen', 'customer', 'admin', 'owner']
              : ['waiter', 'kitchen', 'counter', 'customer', 'admin', 'owner'],
            tableSessionId,
            orderId,
            tableId,
            tableNumber,
            title: isOnlineOrder
              ? `Online Order Ready for Cashier — ${onlineOrderDisplay}`
              : `Order Ready — Table ${tableNumber}`,
            body: isOnlineOrder
              ? `Online ${parsedOnlineTag.fulfillmentType === 'PICKUP' ? 'pickup' : 'delivery'} order ${onlineOrderDisplay} is ready at Kitchen for Counter handover.`
              : `Order ${orderData.orderNumber || orderId} is ready for pickup and serving.`,
            spokenText: isOnlineOrder
              ? `Attention Cashier! Online order ${onlineOrderDisplay} is ready for handover.`
              : `Table ${tableNumber} order is ready for handover.`,
            clickAction: isOnlineOrder ? '/counter' : '/waiter',
            eventPayload: isOnlineOrder
              ? {
                  order_source: 'ONLINE_WEBSITE',
                  fulfillment_type: parsedOnlineTag.fulfillmentType || 'DELIVERY',
                  order_code: onlineOrderDisplay,
                  notify_counter: true,
                }
              : undefined,
          },
          { dispatchBackgroundPush: true }
        )
        .catch(() => {});

      rtdbPresenceService.emitLiveSignal(effectiveRestId, {
        eventType: 'ORDER_READY',
        tableNumber,
        payload: { orderId, newStatus, ...(isOnlineOrder ? { orderSource: 'ONLINE_WEBSITE', targetRole: 'counter' } : {}) },
      });
    } else if (newStatus === 'PICKED_UP' && isOnlineOrder) {
      await notificationEventService
        .emitPersistentEvent(
          {
            eventId: `evt_ONLINE_HANDOVER_${orderId}`,
            restaurantId: effectiveRestId,
            eventType: 'ORDER_READY',
            recipientRole: 'counter',
            recipientRoles: ['counter', 'admin', 'owner'],
            tableSessionId,
            orderId,
            tableId,
            tableNumber,
            title: `Online Order Handed Over to Counter — ${onlineOrderDisplay}`,
            body: `Kitchen handed over online order ${onlineOrderDisplay} (${parsedOnlineTag.fulfillmentType === 'PICKUP' ? 'Customer Pickup' : 'Delivery Dispatch'}).`,
            spokenText: `Attention Cashier! Online order ${onlineOrderDisplay} handed over for dispatch.`,
            clickAction: '/counter',
            eventPayload: {
              order_source: 'ONLINE_WEBSITE',
              fulfillment_type: parsedOnlineTag.fulfillmentType || 'DELIVERY',
              order_code: onlineOrderDisplay,
              notify_counter: true,
            },
          },
          { dispatchBackgroundPush: true }
        )
        .catch(() => {});
    } else if (newStatus === 'SERVED') {
      await notificationEventService
        .emitPersistentEvent({
          eventId: `evt_ORDER_SERVED_${orderId}`,
          restaurantId: effectiveRestId,
          eventType: 'ORDER_SERVED',
          recipientRoles: ['counter', 'admin', 'owner'],
          tableSessionId,
          orderId,
          tableId,
          tableNumber,
          title: isOnlineOrder
            ? `Online Order Completed — ${onlineOrderDisplay}`
            : `Food Served — Table ${tableNumber}`,
          body: isOnlineOrder
            ? `Online order ${onlineOrderDisplay} completed.`
            : `Order ${orderData.orderNumber || orderId} has been served to Table ${tableNumber}.`,
          clickAction: '/counter',
        })
        .catch(() => {});
    }
  }

  /**
   * Edit / correct an order transaction (status, payment status, customer details, or notes)
   */
  public static async editOrderTransaction(
    restaurantId: string,
    orderId: string,
    updates: {
      status?: OrderStatus;
      paymentStatus?: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED' | 'FAILED';
      paidAmount?: number;
      balanceDue?: number;
      customerName?: string;
      customerPhone?: string;
      specialNotes?: string;
    }
  ): Promise<void> {
    if (!db) return;

    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('Order not found in Firestore.');
    }
    const orderData = orderSnap.data();
    const effectiveRestId = orderData.restaurantId || restaurantId;

    const patch: Record<string, any> = { updatedAt: serverTimestamp() };
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.paymentStatus !== undefined) patch.paymentStatus = updates.paymentStatus;
    if (updates.paidAmount !== undefined && Number.isFinite(updates.paidAmount)) {
      patch.paidAmount = Math.max(0, Math.round(updates.paidAmount * 100) / 100);
    }
    if (updates.balanceDue !== undefined && Number.isFinite(updates.balanceDue)) {
      patch.balanceDue = Math.max(0, Math.round(updates.balanceDue * 100) / 100);
    }
    if (updates.customerName !== undefined) patch.customerName = updates.customerName.trim() || null;
    if (updates.customerPhone !== undefined) patch.customerPhone = updates.customerPhone.trim() || null;
    if (updates.specialNotes !== undefined) patch.specialNotes = updates.specialNotes.trim() || null;

    const batch = writeBatch(db);
    batch.update(orderRef, patch);

    if (updates.status !== undefined) {
      const targetTicketStatus = mapOrderStatusToTicketStatus(updates.status);
      if (targetTicketStatus) {
        const linkedTickets = await queryDocsByOrderId('kitchenTickets', effectiveRestId, orderId, 30);
        linkedTickets.forEach((tDoc) => {
          batch.update(tDoc.ref, {
            status: targetTicketStatus,
            updatedAt: serverTimestamp(),
          });
        });
      }
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
      throw err;
    }
  }

  /**
   * Permanently delete an order transaction along with its linked kitchen tickets and order items
   */
  public static async deleteOrderTransaction(
    restaurantId: string,
    orderId: string
  ): Promise<void> {
    if (!db) return;

    const orderRef = doc(db, 'orders', orderId);
    const orderSnap = await getDoc(orderRef).catch(() => null);
    const effectiveRestId = orderSnap?.exists() ? orderSnap.data()?.restaurantId || restaurantId : restaurantId;

    const [linkedTickets, linkedItems] = await Promise.all([
      queryDocsByOrderId('kitchenTickets', effectiveRestId, orderId, 30),
      queryDocsByOrderId('orderItems', effectiveRestId, orderId, 100),
    ]);

    const batch = writeBatch(db);
    batch.delete(orderRef);
    linkedTickets.forEach((tDoc) => batch.delete(tDoc.ref));
    linkedItems.forEach((iDoc) => batch.delete(iDoc.ref));

    try {
      await batch.commit();
    } catch (err) {
      // Fallback: at least delete the order doc if a sub-item delete fails
      try {
        await deleteDoc(orderRef);
      } catch (innerErr) {
        handleFirestoreError(innerErr, OperationType.DELETE, `orders/${orderId}`);
        throw innerErr;
      }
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
      query(collection(db, 'orderItems'), where('orderId', '==', orderId), limit(200)),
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
   * Update a kitchen ticket status (forward or undo/step-back) and automatically sync parent order lifecycle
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
    if (!ticketSnap.exists()) {
      throw new Error('Kitchen ticket not found in Firestore.');
    }

    const ticketData = ticketSnap.data();
    const effectiveRestId = ticketData.restaurantId || restaurantId;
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
    } else if (newStatus === 'HANDED_OVER' || newStatus === 'PICKED_UP' || newStatus === 'SERVED') {
      updatePayload.handedOverAt = serverTimestamp();
    } else if (newStatus === 'REJECTED' || newStatus === 'CANCELLED') {
      updatePayload.rejectionReason = rejectionReason || 'Cancelled';
    } else if (newStatus === 'NEW') {
      updatePayload.rejectionReason = null;
    }

    try {
      await updateDoc(ticketRef, updatePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `kitchenTickets/${ticketId}`);
      throw err;
    }

    // Check sibling tickets (with index fallback) to update parent order status & emit persistent event
    if (orderId) {
      try {
        const siblingDocs = await queryDocsByOrderId('kitchenTickets', effectiveRestId, orderId, 30);
        const statuses =
          siblingDocs.length > 0
            ? siblingDocs.map((d) => (d.id === ticketId ? newStatus : d.data().status))
            : [newStatus];

        let parentOrderStatus: OrderStatus | undefined;
        if (statuses.every((s) => s === 'SERVED')) {
          parentOrderStatus = 'SERVED';
        } else if (statuses.every((s) => s === 'HANDED_OVER' || s === 'PICKED_UP' || s === 'SERVED')) {
          parentOrderStatus = 'PICKED_UP';
        } else if (statuses.every((s) => s === 'READY' || s === 'READY_FOR_HANDOVER' || s === 'HANDED_OVER' || s === 'PICKED_UP' || s === 'SERVED')) {
          parentOrderStatus = 'READY_FOR_HANDOVER';
        } else if (statuses.some((s) => s === 'PREPARING' || s === 'READY' || s === 'READY_FOR_HANDOVER')) {
          parentOrderStatus = 'PREPARING';
        } else if (statuses.some((s) => s === 'ACCEPTED')) {
          parentOrderStatus = 'ACCEPTED';
        } else if (statuses.every((s) => s === 'NEW')) {
          parentOrderStatus = 'PLACED';
        } else if (statuses.every((s) => s === 'REJECTED' || s === 'CANCELLED')) {
          parentOrderStatus = 'REJECTED';
        }

        if (parentOrderStatus) {
          await this.updateOrderStatus(
            effectiveRestId,
            orderId,
            parentOrderStatus,
            undefined,
            'kitchen',
            `Kitchen ticket transitioned to ${newStatus}`,
            { syncTickets: false }
          );
        }
      } catch (err) {
        console.warn('[OrderRepository] Failed to sync parent order status:', err);
      }
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      const isOnlineTicket = isOnlineWebsiteOrderPayload({ orderId, tableNumber });
      await notificationEventService
        .emitPersistentEvent(
          {
            eventId: `evt_ORDER_READY_${ticketId}`,
            restaurantId: effectiveRestId,
            eventType: 'ORDER_READY',
            recipientRole: isOnlineTicket ? 'counter' : undefined,
            recipientRoles: isOnlineTicket
              ? ['counter', 'kitchen', 'admin', 'owner']
              : ['waiter', 'kitchen', 'counter', 'admin', 'owner'],
            tableNumber,
            title: isOnlineTicket ? `Online Order Ready — ${tableNumber}` : `Order Ready — Table ${tableNumber}`,
            body: `Kitchen ticket ${ticketId} is ready.`,
            clickAction: isOnlineTicket ? '/counter' : '/waiter',
            eventPayload: isOnlineTicket
              ? { order_source: 'ONLINE_WEBSITE', notify_counter: true }
              : undefined,
          },
          { dispatchBackgroundPush: true }
        )
        .catch(() => {});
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
