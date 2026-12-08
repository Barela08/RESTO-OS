// ====================================================================
// RESTO OS - Centralized Persistent Notification & Event Service
// Handles Firestore event persistence, strict role-based routing,
// idempotent delivery/acknowledgment tracking & live diagnostics
// ====================================================================

import { db, rtdb, isFirebaseConfigured } from '../../lib/firebase';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  limit,
  serverTimestamp,
  arrayUnion,
  increment,
  Unsubscribe,
  getDocs,
} from 'firebase/firestore';
import { ref, onValue } from 'firebase/database';
import {
  FirestoreNotificationEvent,
  PersistentNotificationEventType,
  NotificationDeliveryStatus,
} from '../../types/firestore';
import { StaffRoleType, VoiceSettings } from '../../types';
import { audioService } from '../audioService';
import { voiceAnnouncementService } from '../voiceAnnouncementService';
import { deviceRegistrationService } from './deviceRegistrationService';
import { isOnlineWebsiteOrderPayload } from '../../utils/orderSource';

export type DeviceRoleContext = StaffRoleType | 'customer';

export type ListenerKey =
  | 'orders'
  | 'orderItems'
  | 'kitchenTickets'
  | 'tables'
  | 'waiterCalls'
  | 'invoices'
  | 'payments'
  | 'notificationEvents';

export type ListenerHealthStatus = 'ACTIVE' | 'IDLE' | 'ERROR';

export interface NotificationDiagnosticsSnapshot {
  firebaseConfigured: boolean;
  firestoreConnected: 'CONNECTED' | 'CONNECTING' | 'DISCONNECTED' | 'ERROR';
  rtdbConnected: 'CONNECTED' | 'CONNECTING' | 'DISCONNECTED';
  userId: string | null;
  role: DeviceRoleContext | null;
  restaurantId: string | null;
  deviceId: string;
  deviceType: 'desktop' | 'mobile' | 'tablet';
  deviceRegistered: boolean;
  notificationPermission: 'default' | 'granted' | 'denied' | 'unsupported';
  fcmTokenRegistered: boolean;
  fcmTokenMasked: string | null;
  lastPushServerStatus: string | null;
  listenerStatus: Record<ListenerKey, ListenerHealthStatus>;
  lastReceivedEventAt: string | null;
  pendingEventCount: number;
  failedDeliveryCount: number;
  lastSyncError: string | null;
  recentEvents: FirestoreNotificationEvent[];
}

export interface RoleRouteDirective {
  notify: boolean;
  sound: 'NONE' | 'KITCHEN_CHIME' | 'WAITER_BELL' | 'COUNTER_CHIME';
  vibrate: boolean;
  browserPush: boolean;
  voiceAnnounce: boolean;
  clickAction: string;
}

export interface EmitPersistentEventInput {
  eventId?: string;
  restaurantId: string;
  eventType: PersistentNotificationEventType;
  recipientRole?: StaffRoleType | 'customer' | 'all';
  recipientRoles?: DeviceRoleContext[];
  recipientUserId?: string | null;
  tableSessionId?: string | null;
  orderId?: string | null;
  callId?: string | null;
  tableId?: string | null;
  tableNumber?: string | null;
  title: string;
  body: string;
  spokenText?: string;
  language?: 'hi' | 'en';
  clickAction?: string;
  eventPayload?: Record<string, any>;
}

const DEFAULT_LISTENER_STATUS: Record<ListenerKey, ListenerHealthStatus> = {
  orders: 'IDLE',
  orderItems: 'IDLE',
  kitchenTickets: 'IDLE',
  tables: 'IDLE',
  waiterCalls: 'IDLE',
  invoices: 'IDLE',
  payments: 'IDLE',
  notificationEvents: 'IDLE',
};

export class NotificationEventService {
  private static instance: NotificationEventService;

  private eventsUnsub: Unsubscribe | null = null;
  private rtdbConnUnsub: (() => void) | null = null;
  private diagnosticsListeners = new Set<(snap: NotificationDiagnosticsSnapshot) => void>();
  private eventListeners = new Set<(event: FirestoreNotificationEvent) => void>();
  private processedEventIds = new Set<string>();
  private recentEvents: FirestoreNotificationEvent[] = [];

  private activeRole: DeviceRoleContext | null = null;
  private activeStationRole: 'waiter' | 'kitchen' | 'counter' | null = null;
  private activeUserId: string | null = null;
  private activeRestaurantId: string | null = null;
  private activeSessionId: string | null = null;

  private diagnostics: NotificationDiagnosticsSnapshot = {
    firebaseConfigured: isFirebaseConfigured(),
    firestoreConnected: isFirebaseConfigured() ? 'CONNECTING' : 'DISCONNECTED',
    rtdbConnected: rtdb ? 'CONNECTING' : 'DISCONNECTED',
    userId: null,
    role: null,
    restaurantId: null,
    deviceId: deviceRegistrationService.getOrCreateDeviceId(),
    deviceType: deviceRegistrationService.detectDeviceType(),
    deviceRegistered: false,
    notificationPermission:
      typeof window !== 'undefined' && 'Notification' in window
        ? (Notification.permission as 'default' | 'granted' | 'denied')
        : 'unsupported',
    fcmTokenRegistered: false,
    fcmTokenMasked: null,
    lastPushServerStatus: null,
    listenerStatus: { ...DEFAULT_LISTENER_STATUS },
    lastReceivedEventAt: null,
    pendingEventCount: 0,
    failedDeliveryCount: 0,
    lastSyncError: null,
    recentEvents: [],
  };

  public static getInstance(): NotificationEventService {
    if (!NotificationEventService.instance) {
      NotificationEventService.instance = new NotificationEventService();
    }
    return NotificationEventService.instance;
  }

  /**
   * Strict Role-Based Notification Routing Table (Section 4)
   * Customer devices NEVER play waiter bells, kitchen chimes, or counter alerts.
   */
  public getRoutingPolicy(
    eventType: PersistentNotificationEventType | string,
    role: DeviceRoleContext,
    orderId?: string | null,
    eventPayload?: Record<string, any> | null
  ): RoleRouteDirective {
    const isOnlineOrder = isOnlineWebsiteOrderPayload({
      orderId,
      ...(eventPayload || {}),
    });

    if (role === 'customer') {
      // Customer devices only receive silent UI status updates — NEVER staff sounds or vibration
      const trackPath = orderId ? `/order/track/${orderId}` : '/orders';
      return {
        notify: [
          'NEW_ORDER',
          'ORDER_CONFIRMATION_NEEDED',
          'ORDER_CONFIRMED',
          'ORDER_REJECTED',
          'ORDER_EXPIRED',
          'ORDER_PREPARING',
          'ORDER_READY',
          'CALL_WAITER',
          'PAYMENT_RECEIVED',
        ].includes(eventType),
        sound: 'NONE',
        vibrate: false,
        browserPush: false,
        voiceAnnounce: false,
        clickAction: trackPath,
      };
    }

    if (role === 'kitchen') {
      switch (eventType) {
        case 'NEW_ORDER':
        case 'ORDER_CONFIRMED':
          return {
            notify: true,
            sound: 'KITCHEN_CHIME',
            vibrate: false,
            browserPush: true,
            voiceAnnounce: true,
            clickAction: '/kitchen',
          };
        case 'ORDER_PREPARING':
        case 'ORDER_READY':
        case 'URGENT_ASSISTANCE':
          return {
            notify: true,
            sound: 'NONE',
            vibrate: false,
            browserPush: false,
            voiceAnnounce: false,
            clickAction: '/kitchen',
          };
        case 'ORDER_CONFIRMATION_NEEDED':
        case 'ORDER_REJECTED':
        case 'ORDER_EXPIRED':
        case 'ORDER_ESCALATED':
        case 'ONLINE_ORDER':
        case 'TABLE_BOOKING':
        case 'CALL_WAITER':
        case 'PAYMENT_RECEIVED':
        case 'REQUEST_BILL':
        default:
          // Kitchen must NOT receive unconfirmed pending orders, bookings, waiter calls, or payment alerts
          return {
            notify: false,
            sound: 'NONE',
            vibrate: false,
            browserPush: false,
            voiceAnnounce: false,
            clickAction: '/kitchen',
          };
      }
    }

    if (role === 'waiter') {
      // Waiter strictly handles restaurant dine-in table orders/calls — NEVER online website orders or website table bookings
      if (isOnlineOrder || eventType === 'ONLINE_ORDER' || eventType === 'TABLE_BOOKING') {
        return {
          notify: false,
          sound: 'NONE',
          vibrate: false,
          browserPush: false,
          voiceAnnounce: false,
          clickAction: '/waiter',
        };
      }

      switch (eventType) {
        case 'ORDER_CONFIRMATION_NEEDED':
        case 'ORDER_READY':
        case 'CALL_WAITER':
        case 'URGENT_ASSISTANCE':
          return {
            notify: true,
            sound: 'WAITER_BELL',
            vibrate: true,
            browserPush: true,
            voiceAnnounce: true,
            clickAction: '/waiter',
          };
        case 'NEW_ORDER':
        case 'ORDER_CONFIRMED':
        case 'ORDER_REJECTED':
        case 'ORDER_EXPIRED':
        case 'ORDER_ESCALATED':
        case 'ORDER_PREPARING':
        case 'PAYMENT_RECEIVED':
        case 'REQUEST_BILL':
        case 'TABLE_CLEANING':
        case 'TABLE_AVAILABLE':
          return {
            notify: true,
            sound: 'NONE',
            vibrate: false,
            browserPush: eventType === 'NEW_ORDER',
            voiceAnnounce: eventType === 'NEW_ORDER',
            clickAction: '/waiter',
          };
        default:
          return {
            notify: false,
            sound: 'NONE',
            vibrate: false,
            browserPush: false,
            voiceAnnounce: false,
            clickAction: '/waiter',
          };
      }
    }

    if (role === 'counter') {
      if (
        eventType === 'ONLINE_ORDER' ||
        eventType === 'TABLE_BOOKING' ||
        (eventType === 'ORDER_CONFIRMATION_NEEDED' && isOnlineOrder) ||
        ((eventType === 'ORDER_READY' || eventType === 'ORDER_SERVED') &&
          (isOnlineOrder || eventPayload?.notify_counter === true))
      ) {
        return {
          notify: true,
          sound: 'COUNTER_CHIME',
          vibrate: true,
          browserPush: true,
          voiceAnnounce: true,
          clickAction: '/counter',
        };
      }

      switch (eventType) {
        case 'NEW_ORDER':
        case 'ORDER_CONFIRMED':
        case 'ORDER_ESCALATED':
        case 'REQUEST_BILL':
        case 'PAYMENT_RECEIVED':
        case 'ORDER_SERVED':
          return {
            notify: true,
            sound: 'COUNTER_CHIME',
            vibrate: false,
            browserPush: true,
            voiceAnnounce: true,
            clickAction: '/counter',
          };
        case 'ORDER_CONFIRMATION_NEEDED':
        case 'ORDER_REJECTED':
        case 'ORDER_EXPIRED':
        case 'ORDER_PREPARING':
        case 'ORDER_READY':
        case 'TABLE_CLEANING':
        case 'TABLE_AVAILABLE':
          return {
            notify: true,
            sound: 'NONE',
            vibrate: false,
            browserPush: false,
            voiceAnnounce: false,
            clickAction: '/counter',
          };
        case 'CALL_WAITER':
        default:
          return {
            notify: false,
            sound: 'NONE',
            vibrate: false,
            browserPush: false,
            voiceAnnounce: false,
            clickAction: '/counter',
          };
      }
    }

    // Admin / Owner supervisory console
    const isUrgentOrWaiter =
      eventType === 'CALL_WAITER' ||
      eventType === 'ORDER_READY' ||
      eventType === 'URGENT_ASSISTANCE' ||
      eventType === 'ORDER_CONFIRMATION_NEEDED';
    const isOrderEvent = eventType === 'NEW_ORDER' || eventType === 'ORDER_CONFIRMED';
    const isCounterEvent =
      eventType === 'ONLINE_ORDER' ||
      eventType === 'TABLE_BOOKING' ||
      eventType === 'REQUEST_BILL' ||
      eventType === 'PAYMENT_RECEIVED' ||
      eventType === 'ORDER_ESCALATED';

    return {
      notify: true,
      sound: isUrgentOrWaiter
        ? 'WAITER_BELL'
        : isOrderEvent
        ? 'KITCHEN_CHIME'
        : isCounterEvent
        ? 'COUNTER_CHIME'
        : 'NONE',
      vibrate: isUrgentOrWaiter,
      browserPush: isUrgentOrWaiter || isOrderEvent || isCounterEvent,
      voiceAnnounce: isUrgentOrWaiter || isOrderEvent || isCounterEvent,
      clickAction: role === 'owner' ? '/owner' : '/admin',
    };
  }

  public getTargetRolesForEvent(eventType: PersistentNotificationEventType): DeviceRoleContext[] {
    switch (eventType) {
      case 'ONLINE_ORDER':
      case 'TABLE_BOOKING':
        return ['counter', 'owner', 'admin'];
      case 'ORDER_CONFIRMATION_NEEDED':
        return ['waiter', 'counter', 'admin', 'owner', 'customer'];
      case 'ORDER_ESCALATED':
        return ['counter', 'admin', 'owner', 'customer'];
      case 'ORDER_REJECTED':
      case 'ORDER_EXPIRED':
        return ['waiter', 'counter', 'admin', 'owner', 'customer'];
      case 'ORDER_CONFIRMED':
      case 'NEW_ORDER':
        return ['kitchen', 'waiter', 'counter', 'admin', 'owner', 'customer'];
      case 'ORDER_PREPARING':
        return ['waiter', 'kitchen', 'counter', 'customer', 'admin', 'owner'];
      case 'ORDER_READY':
        return ['waiter', 'kitchen', 'counter', 'customer', 'admin', 'owner'];
      case 'ORDER_SERVED':
        return ['counter', 'admin', 'owner'];
      case 'CALL_WAITER':
        return ['waiter', 'admin', 'owner', 'customer'];
      case 'URGENT_ASSISTANCE':
        return ['waiter', 'counter', 'admin', 'owner', 'customer'];
      case 'REQUEST_BILL':
      case 'PAYMENT_RECEIVED':
        return ['counter', 'waiter', 'admin', 'owner', 'customer'];
      case 'TABLE_CLEANING':
      case 'TABLE_AVAILABLE':
        return ['waiter', 'counter', 'admin', 'owner'];
      default:
        return ['admin', 'owner'];
    }
  }

  public maskToken(token: string | null): string | null {
    if (!token) return null;
    if (token.length <= 16) return `${token.slice(0, 4)}...`;
    return `${token.slice(0, 10)}...${token.slice(-6)}`;
  }

  public setActiveStationRole(stationRole: 'waiter' | 'kitchen' | 'counter' | null) {
    this.activeStationRole = stationRole;
  }

  public setDeviceContext(params: {
    userId: string | null;
    role: DeviceRoleContext | null;
    restaurantId: string | null;
    tableSessionId?: string | null;
    deviceRegistered?: boolean;
  }) {
    this.activeUserId = params.userId;
    this.activeRole = params.role;
    this.activeRestaurantId = params.restaurantId;
    this.activeSessionId = params.tableSessionId || null;

    this.diagnostics = {
      ...this.diagnostics,
      firebaseConfigured: isFirebaseConfigured(),
      userId: params.userId,
      role: params.role,
      restaurantId: params.restaurantId,
      deviceId: deviceRegistrationService.getOrCreateDeviceId(),
      deviceType: deviceRegistrationService.detectDeviceType(),
      deviceRegistered: params.deviceRegistered ?? this.diagnostics.deviceRegistered,
      notificationPermission:
        typeof window !== 'undefined' && 'Notification' in window
          ? (Notification.permission as 'default' | 'granted' | 'denied')
          : 'unsupported',
    };
    this.emitDiagnostics();
  }

  public updateTokenDiagnostics(token: string | null, serverStatus?: string | null) {
    this.diagnostics = {
      ...this.diagnostics,
      fcmTokenRegistered: Boolean(token),
      fcmTokenMasked: this.maskToken(token),
      notificationPermission:
        typeof window !== 'undefined' && 'Notification' in window
          ? (Notification.permission as 'default' | 'granted' | 'denied')
          : 'unsupported',
      lastPushServerStatus:
        serverStatus !== undefined ? serverStatus : this.diagnostics.lastPushServerStatus,
    };
    this.emitDiagnostics();
  }

  public updateListenerHealth(key: ListenerKey, status: ListenerHealthStatus, errorMsg?: string) {
    const nextListenerStatus = {
      ...this.diagnostics.listenerStatus,
      [key]: status,
    };
    const anyActive = Object.values(nextListenerStatus).some((s) => s === 'ACTIVE');
    const anyError = Object.values(nextListenerStatus).some((s) => s === 'ERROR');

    this.diagnostics = {
      ...this.diagnostics,
      listenerStatus: nextListenerStatus,
      firestoreConnected: !isFirebaseConfigured()
        ? 'DISCONNECTED'
        : errorMsg
        ? 'ERROR'
        : anyActive
        ? 'CONNECTED'
        : anyError
        ? 'ERROR'
        : 'CONNECTING',
      lastSyncError: errorMsg !== undefined ? errorMsg : status === 'ACTIVE' ? null : this.diagnostics.lastSyncError,
    };
    this.emitDiagnostics();
  }

  public reportSyncError(context: string, err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    this.diagnostics = {
      ...this.diagnostics,
      failedDeliveryCount: this.diagnostics.failedDeliveryCount + 1,
      lastSyncError: `[${context}] ${message}`,
      firestoreConnected: 'ERROR',
    };
    this.emitDiagnostics();
  }

  public clearSyncError() {
    const anyActive = Object.values(this.diagnostics.listenerStatus).some((s) => s === 'ACTIVE');
    this.diagnostics = {
      ...this.diagnostics,
      lastSyncError: null,
      firestoreConnected: !this.diagnostics.firebaseConfigured
        ? 'DISCONNECTED'
        : anyActive
        ? 'CONNECTED'
        : 'CONNECTING',
    };
    this.emitDiagnostics();
  }

  public getDiagnosticsSnapshot(): NotificationDiagnosticsSnapshot {
    return {
      ...this.diagnostics,
      listenerStatus: { ...this.diagnostics.listenerStatus },
      recentEvents: [...this.recentEvents],
    };
  }

  public subscribeDiagnostics(
    callback: (snap: NotificationDiagnosticsSnapshot) => void
  ): () => void {
    this.diagnosticsListeners.add(callback);
    callback(this.getDiagnosticsSnapshot());
    return () => {
      this.diagnosticsListeners.delete(callback);
    };
  }

  public onEvent(callback: (event: FirestoreNotificationEvent) => void): () => void {
    this.eventListeners.add(callback);
    return () => {
      this.eventListeners.delete(callback);
    };
  }

  private emitDiagnostics() {
    const snap = this.getDiagnosticsSnapshot();
    this.diagnosticsListeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber error
      }
    });
  }

  /**
   * Persist a durable, idempotent notification event in Firestore.
   * Does NOT fake "sent" success if Firestore write fails.
   */
  public async emitPersistentEvent(
    input: EmitPersistentEventInput,
    options: { dispatchBackgroundPush?: boolean } = {}
  ): Promise<{ persisted: boolean; event: FirestoreNotificationEvent; error?: string }> {
    const isOnlineOrder = isOnlineWebsiteOrderPayload({
      orderId: input.orderId,
      tableId: input.tableId,
      tableNumber: input.tableNumber,
      ...(input.eventPayload || {}),
    });

    let targetRoles = input.recipientRoles || this.getTargetRolesForEvent(input.eventType);
    if (isOnlineOrder) {
      targetRoles = targetRoles.filter((r) => r !== 'waiter');
      if ((input.eventType === 'ORDER_READY' || input.eventType === 'ORDER_SERVED') && !targetRoles.includes('counter')) {
        targetRoles = ['counter', ...targetRoles];
      }
    }

    const rawPrimaryRole =
      input.recipientRole || (targetRoles.length === 1 ? (targetRoles[0] as StaffRoleType | 'customer') : 'all');
    const primaryRecipientRole =
      isOnlineOrder && rawPrimaryRole === 'waiter'
        ? targetRoles.includes('counter')
          ? 'counter'
          : ((targetRoles[0] as StaffRoleType | 'customer') || 'counter')
        : rawPrimaryRole;

    const referenceKey = input.orderId || input.callId || input.tableId || Date.now();
    const stableEventId =
      input.eventId || `evt_${input.eventType}_${referenceKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');

    const defaultClickAction =
      input.clickAction ||
      (isOnlineOrder && (input.eventType === 'ORDER_READY' || input.eventType === 'ORDER_SERVED')
        ? '/counter'
        : input.eventType === 'NEW_ORDER'
        ? '/kitchen'
        : input.eventType === 'ORDER_READY' || input.eventType === 'CALL_WAITER'
        ? '/waiter'
        : input.eventType === 'PAYMENT_RECEIVED' || input.eventType === 'REQUEST_BILL'
        ? '/counter'
        : '/');

    const eventDoc: FirestoreNotificationEvent = {
      eventId: stableEventId,
      restaurantId: input.restaurantId,
      recipientRole: primaryRecipientRole,
      recipientRoles: targetRoles,
      recipientUserId: input.recipientUserId || null,
      deviceId: deviceRegistrationService.getOrCreateDeviceId(),
      tableSessionId: input.tableSessionId || null,
      eventType: input.eventType,
      orderId: input.orderId || null,
      callId: input.callId || null,
      tableId: input.tableId || null,
      tableNumber: input.tableNumber || null,
      title: input.title,
      body: input.body,
      clickAction: defaultClickAction,
      eventPayload: {
        ...(input.eventPayload || {}),
        table_id: input.tableId,
        table_number: input.tableNumber,
        order_id: input.orderId,
        call_id: input.callId,
        ...(isOnlineOrder ? { order_source: 'ONLINE_WEBSITE', notify_counter: true } : {}),
      },
      spokenText: input.spokenText || input.body,
      language: input.language || 'en',
      deliveryStatus: 'PENDING',
      deliveredToDevices: [],
      acknowledgedAt: null,
      acknowledgedBy: null,
      retryCount: 0,
      lastError: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (!db || !isFirebaseConfigured()) {
      return {
        persisted: false,
        event: { ...eventDoc, createdAt: new Date().toISOString() },
        error: 'Firebase Firestore is not configured.',
      };
    }

    try {
      await setDoc(doc(db, 'notificationEvents', stableEventId), eventDoc, { merge: true });

      // Optional trusted server-side background Web Push dispatch (never fake success)
      if (options.dispatchBackgroundPush && typeof window !== 'undefined') {
        const pushRoles = targetRoles.filter((r) => r !== 'customer') as StaffRoleType[];
        if (pushRoles.length > 0) {
          const preferredRole =
            isOnlineOrder && (input.eventType === 'ORDER_READY' || input.eventType === 'ORDER_SERVED')
              ? 'counter'
              : pushRoles[0];
          this.dispatchServerPush(input.restaurantId, preferredRole, eventDoc).catch(() => {});
        }
      }

      return { persisted: true, event: eventDoc };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to persist notification event';
      this.reportSyncError('emitPersistentEvent', err);
      return {
        persisted: false,
        event: { ...eventDoc, deliveryStatus: 'FAILED', lastError: msg },
        error: msg,
      };
    }
  }

  /**
   * Call server endpoint /api/notify for background Web Push (Spark ₹0 safe).
   * Explicitly records if server credentials are pending instead of faking delivery.
   */
  public async dispatchServerPush(
    restaurantId: string,
    targetRole: StaffRoleType,
    event: FirestoreNotificationEvent
  ): Promise<{ success: boolean; status: string; message?: string }> {
    if (typeof fetch === 'undefined') {
      return { success: false, status: 'NO_FETCH' };
    }

    try {
      // Collect active device FCM tokens for targetRole if staff is querying
      let tokens: string[] = [];
      if (this.activeRole && this.activeRole !== 'customer') {
        const activeDevices = await deviceRegistrationService.getActiveDevicesForRole(
          restaurantId,
          targetRole
        );
        tokens = activeDevices
          .map((d) => d.fcmToken)
          .filter((t): t is string => Boolean(t && t.length > 20));
      }

      const resp = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId,
          targetRole,
          title: event.title || 'RESTO OS Alert',
          body: event.body || '',
          eventType: event.eventType,
          tableNumber: event.tableNumber || undefined,
          orderId: event.orderId || undefined,
          callId: event.callId || undefined,
          clickAction: event.clickAction || '/',
          spokenText: event.spokenText,
          tokens,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      const status = data?.status || (resp.ok ? 'UNKNOWN' : `HTTP_${resp.status}`);
      this.diagnostics.lastPushServerStatus = status;
      this.emitDiagnostics();

      return {
        success: Boolean(data?.success),
        status,
        message: data?.message || data?.error,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Push dispatch request failed';
      this.diagnostics.lastPushServerStatus = `ERROR: ${msg}`;
      this.emitDiagnostics();
      return { success: false, status: 'PUSH_REQUEST_FAILED', message: msg };
    }
  }

  /**
   * Mark a persistent event delivered to this device ONLY after handling succeeds
   */
  public async markDelivered(eventId: string): Promise<void> {
    if (!db || !isFirebaseConfigured()) return;
    const deviceId = deviceRegistrationService.getOrCreateDeviceId();
    try {
      await updateDoc(doc(db, 'notificationEvents', eventId), {
        deliveryStatus: 'DELIVERED',
        deliveredToDevices: arrayUnion(deviceId),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if customer doesn't have update permission on staff event
    }
  }

  /**
   * Acknowledge an event after staff performs or confirms the corresponding action
   */
  public async acknowledgeEvent(eventId: string, actorId?: string): Promise<void> {
    if (!db || !isFirebaseConfigured()) return;
    const by = actorId || this.activeUserId || deviceRegistrationService.getOrCreateDeviceId();
    try {
      await updateDoc(doc(db, 'notificationEvents', eventId), {
        deliveryStatus: 'ACKNOWLEDGED',
        acknowledgedAt: serverTimestamp(),
        acknowledgedBy: by,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      this.reportSyncError('acknowledgeEvent', err);
    }
  }

  /**
   * Retry a failed or pending event manually from Admin Diagnostics
   */
  public async retryEvent(eventId: string): Promise<{ success: boolean; message: string }> {
    if (!db || !isFirebaseConfigured()) {
      return { success: false, message: 'Firebase is not configured.' };
    }
    try {
      await updateDoc(doc(db, 'notificationEvents', eventId), {
        deliveryStatus: 'PENDING',
        retryCount: increment(1),
        lastError: null,
        updatedAt: serverTimestamp(),
      });
      return { success: true, message: `Event ${eventId} queued for retry.` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Retry failed';
      this.reportSyncError('retryEvent', err);
      return { success: false, message: msg };
    }
  }

  /**
   * Subscribe to Firestore notificationEvents scoped to restaurantId, role, and session.
   * Recovers pending/unacknowledged events after reload or reconnection.
   */
  public startListening(params: {
    restaurantId: string;
    role: DeviceRoleContext;
    userId?: string | null;
    tableSessionId?: string | null;
    getVoiceSettings?: () => VoiceSettings;
  }): () => void {
    this.cleanup();
    this.setDeviceContext({
      userId: params.userId || null,
      role: params.role,
      restaurantId: params.restaurantId,
      tableSessionId: params.tableSessionId || null,
    });

    if (!isFirebaseConfigured()) {
      this.updateListenerHealth('notificationEvents', 'IDLE');
      return () => {};
    }

    // Monitor RTDB .info/connected if RTDB is available
    if (rtdb) {
      try {
        const connectedRef = ref(rtdb, '.info/connected');
        this.rtdbConnUnsub = onValue(connectedRef, (snap) => {
          this.diagnostics.rtdbConnected = snap.val() === true ? 'CONNECTED' : 'DISCONNECTED';
          this.emitDiagnostics();
        });
      } catch {
        this.diagnostics.rtdbConnected = 'DISCONNECTED';
      }
    }

    if (!db) {
      this.updateListenerHealth('notificationEvents', 'ERROR', 'Firestore instance unavailable');
      return () => {};
    }

    const q =
      params.role === 'customer' && params.tableSessionId
        ? query(
            collection(db, 'notificationEvents'),
            where('restaurantId', '==', params.restaurantId),
            where('tableSessionId', '==', params.tableSessionId),
            limit(50)
          )
        : query(
            collection(db, 'notificationEvents'),
            where('restaurantId', '==', params.restaurantId)
          );

    this.updateListenerHealth('notificationEvents', 'ACTIVE');

    this.eventsUnsub = onSnapshot(
      q,
      (snap) => {
        const deviceId = deviceRegistrationService.getOrCreateDeviceId();
        const events = snap.docs
          .map((d) => ({ ...d.data(), eventId: d.id } as FirestoreNotificationEvent))
          .sort((a, b) => {
            const ta = (a.createdAt as any)?.toMillis?.() || new Date(a.createdAt as any).getTime() || 0;
            const tb = (b.createdAt as any)?.toMillis?.() || new Date(b.createdAt as any).getTime() || 0;
            return tb - ta;
          });

        this.recentEvents = events.slice(0, 50);
        this.diagnostics.pendingEventCount = events.filter((e) => e.deliveryStatus === 'PENDING').length;
        this.diagnostics.failedDeliveryCount = events.filter((e) => e.deliveryStatus === 'FAILED').length;
        this.updateListenerHealth('notificationEvents', 'ACTIVE');

        // Process newly arrived or unacknowledged events relevant to this device's role
        events.forEach((evt) => {
          const isOnlineEvt = isOnlineWebsiteOrderPayload({
            orderId: evt.orderId,
            tableId: evt.tableId,
            tableNumber: evt.tableNumber,
            ...(evt.eventPayload || {}),
          });

          // Waiter strictly NEVER receives online website order notifications
          if (params.role === 'waiter' && isOnlineEvt) return;

          const hasExplicitRoles = Array.isArray(evt.recipientRoles) && evt.recipientRoles.length > 0;
          const isForThisRole =
            (hasExplicitRoles && evt.recipientRoles!.includes(params.role)) ||
            (!hasExplicitRoles && evt.recipientRole === 'all') ||
            evt.recipientRole === params.role ||
            params.role === 'admin' ||
            params.role === 'owner';

          if (!isForThisRole) return;
          if (evt.deliveryStatus === 'ACKNOWLEDGED') return;
          if (this.processedEventIds.has(evt.eventId)) return;

          const alreadyDeliveredHere =
            Array.isArray(evt.deliveredToDevices) && evt.deliveredToDevices.includes(deviceId);

          this.processedEventIds.add(evt.eventId);
          this.diagnostics.lastReceivedEventAt = new Date().toISOString();

          this.eventListeners.forEach((fn) => {
            try {
              fn(evt);
            } catch {
              // Ignore listener error
            }
          });

          // Only play real-time audio/vibration/push if not already delivered to this exact device
          if (!alreadyDeliveredHere) {
            this.executeRoleDelivery(evt, params.role, params.getVoiceSettings?.());
            if (params.role !== 'customer') {
              this.markDelivered(evt.eventId).catch(() => {});
            }
          }
        });

        this.emitDiagnostics();
      },
      (err) => {
        this.updateListenerHealth('notificationEvents', 'ERROR', err.message);
      }
    );

    return () => this.cleanup();
  }

  private executeRoleDelivery(
    evt: FirestoreNotificationEvent,
    role: DeviceRoleContext,
    voiceSettings?: VoiceSettings
  ) {
    const effectiveRole: DeviceRoleContext =
      (role === 'admin' || role === 'owner' || role === 'master_admin') && this.activeStationRole
        ? this.activeStationRole
        : role;

    const mergedPayload = {
      ...(evt.eventPayload || {}),
      orderId: evt.orderId,
      tableId: evt.tableId,
      tableNumber: evt.tableNumber,
    };
    const directive = this.getRoutingPolicy(evt.eventType, effectiveRole, evt.orderId, mergedPayload);
    if (!directive.notify) return;

    // Customer devices strictly NEVER play audio bells, speech, or vibration
    if (role === 'customer') return;

    // Avoid duplicate bell/voice if station collection listener already announced this event
    if (voiceAnnouncementService.hasAnnounced(evt.eventId)) {
      return;
    }

    const soundEnabled = voiceSettings ? voiceSettings.sound_enabled !== false : true;
    if (soundEnabled) {
      if (directive.sound === 'KITCHEN_CHIME') {
        audioService.playNewOrderChime();
      } else if (directive.sound === 'WAITER_BELL') {
        audioService.playWaiterCallBell();
      } else if (directive.sound === 'COUNTER_CHIME') {
        audioService.playCounterChime();
      }
    }

    if (directive.vibrate) {
      audioService.vibrate([250, 100, 250]);
    }

    if (directive.voiceAnnounce && voiceSettings) {
      voiceAnnouncementService.processNotificationEvent(
        {
          id: evt.eventId,
          restaurant_id: evt.restaurantId,
          event_type: evt.eventType as any,
          reference_id: evt.orderId || evt.callId || undefined,
          event_payload: evt.eventPayload || {},
          created_at: new Date().toISOString(),
        },
        // Sound already played above according to directive.sound
        { ...voiceSettings, sound_enabled: false },
        effectiveRole
      );
    } else {
      voiceAnnouncementService.markAnnounced(evt.eventId);
    }

    if (
      directive.browserPush &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted' &&
      document.visibilityState === 'hidden'
    ) {
      try {
        const notif = new Notification(evt.title || 'RESTO OS Alert', {
          body: evt.body || `Table ${evt.tableNumber || ''}`,
          tag: evt.eventId,
        });
        notif.onclick = () => {
          window.focus();
          if (directive.clickAction) {
            window.location.assign(directive.clickAction);
          }
        };
      } catch {
        // Fallback if window Notification constructor is restricted in mobile browsers (SW handles it)
      }
    }
  }

  /**
   * Recover unacknowledged pending events for a restaurant on demand (reconnect/reload)
   */
  public async recoverPendingEvents(restaurantId: string): Promise<FirestoreNotificationEvent[]> {
    if (!db || !isFirebaseConfigured()) return [];
    try {
      const q = query(
        collection(db, 'notificationEvents'),
        where('restaurantId', '==', restaurantId),
        where('deliveryStatus', 'in', ['PENDING', 'FAILED'])
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => ({ ...d.data(), eventId: d.id } as FirestoreNotificationEvent));
    } catch (err) {
      this.reportSyncError('recoverPendingEvents', err);
      return [];
    }
  }

  public cleanup(): void {
    if (this.eventsUnsub) {
      this.eventsUnsub();
      this.eventsUnsub = null;
    }
    if (this.rtdbConnUnsub) {
      this.rtdbConnUnsub();
      this.rtdbConnUnsub = null;
    }
    this.processedEventIds.clear();
    this.diagnostics.listenerStatus = { ...DEFAULT_LISTENER_STATUS };
    this.emitDiagnostics();
  }
}

export const notificationEventService = NotificationEventService.getInstance();
