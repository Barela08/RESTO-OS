import React, { useState, useEffect, useRef } from 'react';
import { useAuthStore } from '../../store/authStore';
import { dbAdapter } from '../../services/databaseAdapter';
import { audioService } from '../../services/audioService';
import { voiceAnnouncementService } from '../../services/voiceAnnouncementService';
import {
  RestaurantTable,
  Order,
  WaiterCall,
  KitchenTicket,
  LoyaltyReward,
  Customer,
  MenuCategory,
  MenuItem,
  TableStatus,
  OrderStatus,
  WaiterAvailabilityStatus,
} from '../../types';
import { StaffLayout } from '../../components/layout/StaffLayout';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { TableStatusBadge, OrderStatusBadge, PaymentStatusBadge } from '../../components/ui/Badge';
import { formatTime, formatDate, formatDateTime } from '../../utils/date';
import { formatCurrency } from '../../utils/currency';
import { isOnlineWebsiteOrderPayload } from '../../utils/orderSource';
import {
  Bell,
  UtensilsCrossed,
  CheckCircle2,
  Clock,
  Gift,
  Eye,
  User,
  Filter,
  Check,
  Phone,
  Layers,
  Sparkles,
  AlertCircle,
  Brush,
  Volume2,
  VolumeX,
  Mic,
  Settings,
  Radio,
  Sliders,
  Shield,
  ShieldAlert,
  UserCheck,
  X,
  RotateCcw,
  ClipboardList,
  Plus,
  Minus,
  Search,
  ShoppingBag,
  Send,
  Armchair,
  History,
} from 'lucide-react';
import { notificationEventService } from '../../services/firebase/notificationEventService';
import { StaffProfilePanel } from '../../components/common/StaffProfilePanel';

export const WaiterDashboard: React.FC = () => {
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [waiterCalls, setWaiterCalls] = useState<WaiterCall[]>([]);
  const [readyTickets, setReadyTickets] = useState<KitchenTicket[]>([]);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Current authenticated waiter identity and supervisory role check
  const { currentProfile, role } = useAuthStore();
  const isAdminOrSupervisor =
    role === 'admin' ||
    role === 'owner' ||
    currentProfile?.role_id === 'admin' ||
    currentProfile?.role_id === 'owner' ||
    (currentProfile?.id?.startsWith('adm') ?? false) ||
    (currentProfile?.id?.startsWith('p-adm') ?? false);

  const currentWaiterId = currentProfile?.staff_id || currentProfile?.id || 'st-wtr-1';
  const currentWaiterName = currentProfile?.full_name || (isAdminOrSupervisor ? 'Floor Supervisor' : 'Assigned Waiter');

  // Navigation & Filtering State - Supervisors default to ALL tables and ALL calls
  const [activeTab, setActiveTab] = useState<
    'ALL' | 'FOOD_TABLES' | 'TAKE_ORDER' | 'READY_AT_PASS' | 'COMPLETED_ORDERS' | 'SERVICE_CALLS' | 'REWARDS' | 'PROFILE'
  >('ALL');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'ORDERS' | 'CALLS'>('ALL');
  const [historySearch, setHistorySearch] = useState<string>('');
  const [tableFilter, setTableFilter] = useState<'MY_ASSIGNED' | 'ALL'>(
    isAdminOrSupervisor ? 'ALL' : 'MY_ASSIGNED'
  );
  const [callFilter, setCallFilter] = useState<'MY_CALLS' | 'ALL_CALLS'>(
    isAdminOrSupervisor ? 'ALL_CALLS' : 'MY_CALLS'
  );

  // Waiter Table-Select & Order Taking State
  const [menuCategories, setMenuCategories] = useState<MenuCategory[]>(() => dbAdapter.getCategories());
  const [menuItems, setMenuItems] = useState<MenuItem[]>(() => dbAdapter.getMenuItems());
  const [selectedOrderTableId, setSelectedOrderTableId] = useState<string>('');
  const [orderTableStatusFilter, setOrderTableStatusFilter] = useState<'ALL' | 'AVAILABLE' | 'OCCUPIED'>('ALL');
  const [orderMenuSearch, setOrderMenuSearch] = useState<string>('');
  const [orderMenuCategoryId, setOrderMenuCategoryId] = useState<string>('ALL');
  const [orderVegOnly, setOrderVegOnly] = useState<boolean>(false);
  const [waiterCart, setWaiterCart] = useState<
    Array<{
      menuItemId: string;
      itemName: string;
      unitPrice: number;
      quantity: number;
      specialInstructions: string;
    }>
  >([]);
  const [waiterGuestName, setWaiterGuestName] = useState<string>('');
  const [waiterGuestPhone, setWaiterGuestPhone] = useState<string>('');
  const [waiterOrderNotes, setWaiterOrderNotes] = useState<string>('');
  const [waiterPaymentMode, setWaiterPaymentMode] = useState<'PAY_AT_COUNTER' | 'CASH' | 'UPI_AT_COUNTER'>('PAY_AT_COUNTER');
  const [submittingWaiterOrder, setSubmittingWaiterOrder] = useState<boolean>(false);

  // Interactive Table Action Modal
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);

  // Sound and Voice Settings Modal
  const [isAlertSettingsOpen, setIsAlertSettingsOpen] = useState(false);
  const [voiceSettings, setVoiceSettings] = useState(dbAdapter.getVoiceSettings());
  const [soundVolume, setSoundVolume] = useState(audioService.getVolume());
  const [isMuted, setIsMuted] = useState(audioService.getIsMuted());

  // Reward code verification state
  const [rewardCodeInput, setRewardCodeInput] = useState<string>('');
  const [verifiedReward, setVerifiedReward] = useState<{
    valid: boolean;
    reward?: LoyaltyReward;
    customer?: Customer;
    message: string;
  } | null>(null);
  const [redemptionSuccessMsg, setRedemptionSuccessMsg] = useState<string | null>(null);

  // Waiter incoming order acknowledgement and detail modal state (Module 4)
  const [acknowledgedOrderIds, setAcknowledgedOrderIds] = useState<Set<string>>(new Set());
  const [selectedOrderForModal, setSelectedOrderForModal] = useState<Order | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Live availability, one-tap QR confirmation & rejection modal state
  const [waiterAvailability, setWaiterAvailability] = useState<WaiterAvailabilityStatus>('AVAILABLE');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirmBusyId, setConfirmBusyId] = useState<string | null>(null);
  const [rejectingOrder, setRejectingOrder] = useState<Order | null>(null);
  const [rejectionReason, setRejectionReason] = useState<string>('Guest requested table/order cancellation');

  // Set of call IDs already announced to prevent duplicate audio/voice on re-renders
  const notifiedCallIdsRef = useRef<Set<string>>(new Set());
  const notifiedReadyTicketIdsRef = useRef<Set<string>>(new Set());
  const isInitialTicketMountRef = useRef<boolean>(true);

  useEffect(() => {
    const updateState = () => {
      const dineInOrders = dbAdapter
        .getOrders()
        .filter((o) => !isOnlineWebsiteOrderPayload(o));
      setTables([...dbAdapter.getTables()]);
      setOrders([...dineInOrders]);
      setWaiterCalls([...dbAdapter.getWaiterCalls()]);
      setMenuCategories([...dbAdapter.getCategories()]);
      setMenuItems([...dbAdapter.getMenuItems()]);
      const rosterEntry = dbAdapter
        .getWaiterAvailabilityRoster()
        .find((w) => w.staffId === currentWaiterId);
      if (rosterEntry) {
        setWaiterAvailability(rosterEntry.availabilityStatus);
      }
      const readyList = dbAdapter
        .getKitchenTickets()
        .filter(
          (t) =>
            !isOnlineWebsiteOrderPayload({
              order_id: t.order_id,
              table_number: t.table_number,
            }) &&
            (t.status === 'READY' || (t.status as any) === 'READY_FOR_HANDOVER')
        );
      setReadyTickets(readyList);
      setVoiceSettings(dbAdapter.getVoiceSettings());

      if (isInitialTicketMountRef.current) {
        readyList.forEach((t) => notifiedReadyTicketIdsRef.current.add(t.id));
        isInitialTicketMountRef.current = false;
      } else {
        const freshReadyTickets = readyList.filter((t) => !notifiedReadyTicketIdsRef.current.has(t.id));
        freshReadyTickets.forEach((t) => {
          notifiedReadyTicketIdsRef.current.add(t.id);
          const dedupKey = t.order_id ? `evt_ORDER_READY_${t.order_id}` : `ev-ready-${t.id}`;
          if (voiceAnnouncementService.hasAnnounced(dedupKey)) return;
          voiceAnnouncementService.markAnnounced(dedupKey);
          const currentVoice = dbAdapter.getVoiceSettings();
          if (currentVoice.sound_enabled !== false) {
            audioService.playWaiterCallBell();
            audioService.vibrate([250, 100, 250]);
          }
          voiceAnnouncementService.processNotificationEvent(
            {
              id: `ev-ready-${t.id}`,
              restaurant_id: t.restaurant_id,
              event_type: 'ORDER_READY',
              reference_id: t.order_id || t.id,
              event_payload: {
                table_number: t.table_number,
                ticket_number: t.ticket_number,
                order_id: t.order_id,
              },
              created_at: new Date().toISOString(),
            },
            { ...currentVoice, sound_enabled: false },
            isAdminOrSupervisor ? 'admin' : 'waiter'
          );
        });
      }
    };
    updateState();
    const unsubLocal = dbAdapter.subscribe(updateState);

    return () => {
      unsubLocal();
    };
  }, [currentProfile?.restaurant_id, isAdminOrSupervisor, currentWaiterId]);

  // Periodic automatic escalation & smart pending-order routing checks
  useEffect(() => {
    dbAdapter.sendWaiterHeartbeat(currentWaiterId, currentWaiterName);
    const callInterval = setInterval(() => {
      dbAdapter.checkAndEscalateWaiterCalls();
    }, 15000);
    const heartbeatInterval = setInterval(() => {
      dbAdapter.sendWaiterHeartbeat(currentWaiterId, currentWaiterName);
    }, 25000);
    const routingInterval = setInterval(() => {
      dbAdapter.processPendingOrderRoutingTick();
    }, 5000);
    return () => {
      clearInterval(callInterval);
      clearInterval(heartbeatInterval);
      clearInterval(routingInterval);
    };
  }, [currentWaiterId, currentWaiterName]);

  // Realtime audio chime and voice announcement listener (never drops pending calls on mount)
  useEffect(() => {
    const myNewCalls = waiterCalls.filter((c) => {
      const isMyCall = isAdminOrSupervisor || c.assigned_waiter_id === currentWaiterId || !c.assigned_waiter_id;
      const isNew = ['REQUESTED', 'SENT', 'PENDING'].includes(c.status);
      const isNotNotified = !notifiedCallIdsRef.current.has(c.id);
      return isMyCall && isNew && isNotNotified;
    });

    if (myNewCalls.length > 0) {
      const callToAnnounce = myNewCalls.find((call) => {
        notifiedCallIdsRef.current.add(call.id);
        const dedupKey = `evt_${call.request_type === 'REQUEST_BILL' ? 'REQUEST_BILL' : 'CALL_WAITER'}_${call.id}`;
        return !voiceAnnouncementService.hasAnnounced(dedupKey);
      });

      myNewCalls.forEach((call) => notifiedCallIdsRef.current.add(call.id));

      if (callToAnnounce) {
        const evtType = callToAnnounce.request_type === 'REQUEST_BILL' ? 'REQUEST_BILL' : 'CALL_WAITER';
        const dedupKey = `evt_${evtType}_${callToAnnounce.id}`;
        voiceAnnouncementService.markAnnounced(dedupKey);

        const currentVoice = dbAdapter.getVoiceSettings();
        if (currentVoice.sound_enabled !== false) {
          audioService.playWaiterCallBell();
          audioService.vibrate([250, 100, 250]);
        }

        voiceAnnouncementService.processNotificationEvent(
          {
            id: `ev-${callToAnnounce.id}`,
            restaurant_id: callToAnnounce.restaurant_id,
            event_type: evtType,
            reference_id: callToAnnounce.id,
            event_payload: {
              table_number: callToAnnounce.table_number,
              table_id: callToAnnounce.table_id,
              waiter_id: callToAnnounce.assigned_waiter_id,
              call_id: callToAnnounce.id,
              notes: callToAnnounce.notes,
            },
            created_at: new Date().toISOString(),
          },
          { ...currentVoice, sound_enabled: false },
          isAdminOrSupervisor ? 'admin' : 'waiter',
          isAdminOrSupervisor ? undefined : currentWaiterId
        );
      }
    }
  }, [waiterCalls, currentWaiterId, isAdminOrSupervisor]);

  const displayedCalls = waiterCalls.filter((c) => {
    if (c.status === 'COMPLETED' || c.status === 'CANCELLED') return false;
    if (callFilter === 'MY_CALLS' && !isAdminOrSupervisor) {
      return c.assigned_waiter_id === currentWaiterId || !c.assigned_waiter_id;
    }
    return true;
  });

  const activeOrders = orders.filter(
    (o) =>
      !isOnlineWebsiteOrderPayload(o) &&
      o.status !== 'SERVED' &&
      o.status !== 'COMPLETED' &&
      o.status !== 'CANCELLED' &&
      o.status !== 'REJECTED' &&
      o.status !== 'EXPIRED'
  );

  const completedOrders = orders
    .filter(
      (o) =>
        !isOnlineWebsiteOrderPayload(o) &&
        (o.status === 'SERVED' || o.status === 'COMPLETED' || o.status === 'CANCELLED' || o.status === 'REJECTED')
    )
    .sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());

  const completedCallsHistory = waiterCalls
    .filter((c) => {
      const isMineOrAll = isAdminOrSupervisor || c.assigned_waiter_id === currentWaiterId || !c.assigned_waiter_id;
      return isMineOrAll && (c.status === 'COMPLETED' || c.status === 'CANCELLED');
    })
    .sort((a, b) => new Date(b.completed_at || b.updated_at || b.created_at).getTime() - new Date(a.completed_at || a.updated_at || a.created_at).getTime());

  // Incoming unverified QR orders waiting for one-tap Waiter/Counter Accept/Reject (visible to all active waiters, assigned-to-me first)
  const pendingConfirmOrders = orders
    .filter((o) => !isOnlineWebsiteOrderPayload(o) && o.status === 'PENDING_CONFIRMATION')
    .sort((a, b) => {
      const aMine = a.assigned_waiter_id === currentWaiterId ? 0 : 1;
      const bMine = b.assigned_waiter_id === currentWaiterId ? 0 : 1;
      if (aMine !== bMine) return aMine - bMine;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  useEffect(() => {
    if (pendingConfirmOrders.length === 0) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pendingConfirmOrders.length]);

  // Filter incoming new orders for waiter acknowledgement (Module 4)
  const newPlacedOrders = orders.filter((o) => {
    if (isOnlineWebsiteOrderPayload(o)) return false;
    const isNew = o.status === 'PLACED' || o.status === 'NEW';
    const notAcked = !acknowledgedOrderIds.has(o.id);
    const isMyTable = isAdminOrSupervisor || !o.waiter_id || o.waiter_id === currentWaiterId;
    return isNew && notAcked && isMyTable;
  });

  // Filtered tables by assignment
  const displayedTables = tables.filter((t) => {
    if (tableFilter === 'MY_ASSIGNED') {
      return t.current_waiter_id === currentWaiterId;
    }
    return true;
  });

  const handleSetAvailability = (status: WaiterAvailabilityStatus) => {
    setWaiterAvailability(status);
    dbAdapter.setWaiterAvailability(currentWaiterId, status, currentWaiterName);
    setActionFeedback({
      type: 'success',
      message:
        status === 'AVAILABLE'
          ? 'Your status is AVAILABLE — eligible for new QR table orders.'
          : status === 'BUSY'
          ? 'Your status is BUSY — incoming QR orders are routed to available colleagues.'
          : 'Your status is OFFLINE — pending orders have been reassigned.',
    });
  };

  // Waiter Table-Select & Order Taking Helpers
  const selectedOrderTable = tables.find((t) => t.id === selectedOrderTableId) || null;
  const activeOrderTables = tables.filter((t) => {
    if (t.is_active === false) return false;
    if (orderTableStatusFilter === 'AVAILABLE') return t.status === 'AVAILABLE';
    if (orderTableStatusFilter === 'OCCUPIED') return t.status === 'OCCUPIED' || t.status === 'PAYMENT_PENDING';
    return t.status !== 'OUT_OF_SERVICE' && t.status !== 'DISABLED';
  });

  const filteredOrderMenuItems = menuItems.filter((item) => {
    if (item.is_available === false) return false;
    if (orderMenuCategoryId !== 'ALL' && item.category_id !== orderMenuCategoryId) return false;
    if (orderVegOnly && !item.is_veg) return false;
    const q = orderMenuSearch.trim().toLowerCase();
    if (q) {
      return (
        item.name.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const waiterCartSubtotal = waiterCart.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
  const currentTaxSettings = dbAdapter.getSettings();
  const waiterCgstRate = Number(currentTaxSettings?.cgst_rate ?? 2.5);
  const waiterSgstRate = Number(currentTaxSettings?.sgst_rate ?? 2.5);
  const waiterCartCgst = Math.round(waiterCartSubtotal * (waiterCgstRate / 100) * 100) / 100;
  const waiterCartSgst = Math.round(waiterCartSubtotal * (waiterSgstRate / 100) * 100) / 100;
  const waiterCartTotal = Math.round((waiterCartSubtotal + waiterCartCgst + waiterCartSgst) * 100) / 100;

  const openTakeOrderForTable = (table: RestaurantTable) => {
    setSelectedOrderTableId(table.id);
    setSelectedTable(null);
    setActiveTab('TAKE_ORDER');
    setActionFeedback(null);
  };

  const addToWaiterCart = (item: MenuItem) => {
    setWaiterCart((prev) => {
      const idx = prev.findIndex((c) => c.menuItemId === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          itemName: item.name,
          unitPrice: item.base_price,
          quantity: 1,
          specialInstructions: '',
        },
      ];
    });
  };

  const updateWaiterCartQty = (menuItemId: string, delta: number) => {
    setWaiterCart((prev) =>
      prev
        .map((c) =>
          c.menuItemId === menuItemId ? { ...c, quantity: c.quantity + delta } : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const updateWaiterCartItemNote = (menuItemId: string, note: string) => {
    setWaiterCart((prev) =>
      prev.map((c) =>
        c.menuItemId === menuItemId ? { ...c, specialInstructions: note } : c
      )
    );
  };

  const handleSubmitWaiterOrder = async () => {
    if (submittingWaiterOrder) return;
    if (!selectedOrderTable) {
      setActionFeedback({
        type: 'error',
        message: 'Please select a floor table first before taking an order.',
      });
      return;
    }
    if (waiterCart.length === 0) {
      setActionFeedback({
        type: 'error',
        message: 'Add at least one dish to place an order.',
      });
      return;
    }

    setSubmittingWaiterOrder(true);
    setActionFeedback(null);
    try {
      const session = await dbAdapter.getOrCreateStaffTableSessionAsync({
        tableId: selectedOrderTable.id,
        customerName: waiterGuestName.trim() || undefined,
        customerPhone: waiterGuestPhone.trim() || undefined,
      });

      const placedOrder = await dbAdapter.placeOrderAsync({
        tableSessionId: session.id,
        items: waiterCart.map((c) => ({
          menuItemId: c.menuItemId,
          quantity: c.quantity,
          specialInstructions: c.specialInstructions.trim() || undefined,
        })),
        customerName: waiterGuestName.trim() || undefined,
        customerPhone: waiterGuestPhone.trim() || undefined,
        specialNotes:
          waiterOrderNotes.trim() ||
          `Taken at Table ${selectedOrderTable.table_number} by ${currentWaiterName}`,
        preferredPaymentMode: waiterPaymentMode,
        orderSource: 'STAFF_POS',
        preAuthorizedStaff: true,
        idempotencyKey: `wtr-${selectedOrderTable.id}-${Date.now()}`,
      });

      audioService.playCounterChime();
      setWaiterCart([]);
      setWaiterGuestName('');
      setWaiterGuestPhone('');
      setWaiterOrderNotes('');
      setActionFeedback({
        type: 'success',
        message: `Order ${placedOrder.order_number} for Table ${selectedOrderTable.table_number} sent directly to Kitchen!`,
      });
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not submit table order.',
      });
    } finally {
      setSubmittingWaiterOrder(false);
    }
  };

  const handleAcceptPendingOrder = async (order: Order) => {
    setConfirmBusyId(order.id);
    setActionFeedback(null);
    try {
      await dbAdapter.confirmPendingOrderAsync(order.id, {
        staffId: currentWaiterId,
        name: currentWaiterName,
        role: isAdminOrSupervisor ? 'admin' : 'waiter',
      });
      setActionFeedback({
        type: 'success',
        message: `Order ${order.order_number} confirmed & dispatched to Kitchen!`,
      });
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not confirm order.',
      });
    } finally {
      setConfirmBusyId(null);
    }
  };

  const handleConfirmRejectPendingOrder = async () => {
    if (!rejectingOrder) return;
    const reason = rejectionReason.trim();
    if (reason.length < 3) {
      setActionFeedback({
        type: 'error',
        message: 'Please provide a clear rejection reason (at least 3 characters).',
      });
      return;
    }
    setConfirmBusyId(rejectingOrder.id);
    try {
      await dbAdapter.rejectPendingOrderAsync(rejectingOrder.id, reason, {
        staffId: currentWaiterId,
        name: currentWaiterName,
        role: isAdminOrSupervisor ? 'admin' : 'waiter',
      });
      setActionFeedback({
        type: 'success',
        message: `Order ${rejectingOrder.order_number} rejected (kitchen not notified).`,
      });
      setRejectingOrder(null);
      setRejectionReason('Guest requested table/order cancellation');
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not reject order.',
      });
    } finally {
      setConfirmBusyId(null);
    }
  };

  const handleAcknowledgeOrder = (orderId: string) => {
    setAcknowledgedOrderIds((prev) => new Set([...prev, orderId]));
    notificationEventService.acknowledgeEvent(`evt_NEW_ORDER_${orderId}`, currentWaiterId).catch(() => {});
  };

  const handleAcknowledgePickup = async (ticketId: string) => {
    const ticket = readyTickets.find((t) => t.id === ticketId);
    setBusyActionId(ticketId);
    setActionFeedback(null);
    try {
      await dbAdapter.updateKitchenTicketStatusAsync(ticketId, 'PICKED_UP');
      if (ticket?.order_id) {
        notificationEventService.acknowledgeEvent(`evt_ORDER_READY_${ticket.order_id}`, currentWaiterId).catch(() => {});
      }
      setActionFeedback({
        type: 'success',
        message: `Pickup confirmed for Table ${ticket?.table_number || ''}. Ready to serve at table.`,
      });
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not confirm pickup. Please try again.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCompleteTableService = (tableId: string) => {
    const res = dbAdapter.completeTableService(tableId, currentWaiterId);
    if (selectedTable && selectedTable.id === tableId) {
      setSelectedTable({ ...selectedTable, status: 'CLEANING' });
    }
    return res;
  };

  const handleMarkTableCleanedAction = (tableId: string) => {
    const res = dbAdapter.markTableCleaned(tableId, currentWaiterId);
    if (selectedTable && selectedTable.id === tableId) {
      setSelectedTable({ ...selectedTable, status: 'AVAILABLE' });
    }
    return res;
  };

  const handleAcceptCall = async (callId: string) => {
    setActionFeedback(null);
    try {
      await dbAdapter.acceptWaiterCallAsync(callId, currentWaiterId, currentWaiterName);
      setActionFeedback({ type: 'success', message: 'Waiter call claimed successfully.' });
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Call was already accepted by another waiter.',
      });
    }
  };

  const handleOnTheWayCall = (callId: string) => {
    dbAdapter.markWaiterCallOnTheWay(callId, currentWaiterId);
  };

  const handleArrivedCall = (callId: string) => {
    dbAdapter.markWaiterCallArrived(callId, currentWaiterId);
  };

  const handleCompleteCall = (callId: string) => {
    dbAdapter.completeWaiterCall(callId, currentWaiterId);
  };

  const handleMarkServed = async (orderId: string) => {
    setBusyActionId(orderId);
    setActionFeedback(null);
    try {
      await dbAdapter.markOrderServedAsync(orderId);
      notificationEventService.acknowledgeEvent(`evt_ORDER_READY_${orderId}`, currentWaiterId).catch(() => {});
      setActionFeedback({
        type: 'success',
        message: 'Order marked as Served & moved to Completed Orders.',
      });
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not mark order as Served. Please retry.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleFixOrderStatus = async (orderId: string, nextStatus: OrderStatus) => {
    setBusyActionId(orderId);
    setActionFeedback(null);
    try {
      await dbAdapter.updateOrderStatusAsync(
        orderId,
        nextStatus,
        'Waiter status correction',
        isAdminOrSupervisor ? 'admin' : 'waiter'
      );
      setActionFeedback({
        type: 'success',
        message: `Order status updated to ${nextStatus.replace(/_/g, ' ')}.`,
      });
    } catch (err: unknown) {
      setActionFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update order status.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleClaimTableAssignment = (tableId: string) => {
    dbAdapter.updateTable(tableId, { current_waiter_id: currentWaiterId });
    if (selectedTable && selectedTable.id === tableId) {
      setSelectedTable({ ...selectedTable, current_waiter_id: currentWaiterId });
    }
  };

  const handleUpdateTableStatus = (tableId: string, status: TableStatus) => {
    dbAdapter.updateTable(tableId, { status });
    if (selectedTable && selectedTable.id === tableId) {
      setSelectedTable({ ...selectedTable, status });
    }
  };

  const handleToggleSound = () => {
    const next = !isMuted;
    audioService.setMuted(next);
    if (!next) {
      voiceAnnouncementService.unlockAudio(true);
    }
    setIsMuted(next);
  };

  const handleToggleVoice = () => {
    const next = !voiceSettings.voice_enabled;
    const updated = dbAdapter.updateVoiceSettings({ voice_enabled: next });
    setVoiceSettings(updated);
  };

  const handleChangeLanguage = (lang: 'hi' | 'en') => {
    const updated = dbAdapter.updateVoiceSettings({ language: lang });
    setVoiceSettings(updated);
  };

  const handleChangeVolume = (vol: number) => {
    audioService.setVolume(vol);
    setSoundVolume(vol);
    const updated = dbAdapter.updateVoiceSettings({ volume: vol });
    setVoiceSettings(updated);
  };

  const handleChangeSpeechRate = (rate: number) => {
    const updated = dbAdapter.updateVoiceSettings({ speech_rate: rate });
    setVoiceSettings(updated);
  };

  const handleTestAlertSound = () => {
    voiceAnnouncementService.unlockAudio(false);
    audioService.playWaiterCallBell();
  };

  const handleTestVoice = () => {
    voiceAnnouncementService.testSpeech(undefined, voiceSettings.language, voiceSettings.volume, voiceSettings.speech_rate);
  };

  const handleVerifyReward = () => {
    if (!rewardCodeInput.trim()) return;
    const res = dbAdapter.verifyRewardCode(rewardCodeInput.trim());
    setVerifiedReward(res);
    setRedemptionSuccessMsg(null);
  };

  const handleRedeemReward = () => {
    if (!rewardCodeInput.trim()) return;
    try {
      const res = dbAdapter.redeemRewardCode({
        redemptionCode: rewardCodeInput.trim(),
        staffId: currentWaiterId,
      });
      setRedemptionSuccessMsg(`Reward "${res.reward.title}" successfully redeemed!`);
      setVerifiedReward(null);
      setRewardCodeInput('');
    } catch (err: unknown) {
      setActionFeedback({ type: 'error', message: (err as Error).message || 'Failed to redeem reward.' });
    }
  };

  // Selected table helper variables
  const tableSession = selectedTable
    ? dbAdapter.getSessions().find((s) => s.table_id === selectedTable.id && s.status === 'ACTIVE')
    : null;

  const tableOrders = tableSession
    ? orders.filter((o) => o.table_session_id === tableSession.id && o.status !== 'CANCELLED' && o.status !== 'REJECTED')
    : [];

  const tableCalls = selectedTable
    ? waiterCalls.filter((c) => c.table_id === selectedTable.id && c.status !== 'COMPLETED')
    : [];

  return (
    <StaffLayout
      title="Waiter Station & Captain Desk"
      subtitle={
        isAdminOrSupervisor
          ? `Supervisor Oversight (${currentProfile?.full_name || 'Admin'}) • All Floor Tables & Service Calls`
          : "Floor Service, Table Assistance & Food Orders"
      }
      activeRole="waiter"
      onProfileClick={() => setActiveTab('PROFILE')}
      actions={
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {/* Live Waiter Availability Status Switcher */}
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-xl p-1 text-[11px] font-bold">
            {(['AVAILABLE', 'BUSY', 'OFFLINE'] as WaiterAvailabilityStatus[]).map((statusOption) => (
              <button
                key={statusOption}
                type="button"
                onClick={() => handleSetAvailability(statusOption)}
                className={`px-2 py-1 rounded-lg transition-all ${
                  waiterAvailability === statusOption
                    ? statusOption === 'AVAILABLE'
                      ? 'bg-emerald-600 text-white'
                      : statusOption === 'BUSY'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {statusOption === 'AVAILABLE' ? 'Available' : statusOption === 'BUSY' ? 'Busy' : 'Offline'}
              </button>
            ))}
          </div>

          {isAdminOrSupervisor && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
              <Shield className="w-3.5 h-3.5 text-amber-400" />
              <span>Supervisor Mode ({currentProfile?.id || 'adm-1'})</span>
            </span>
          )}
          <button
            onClick={() => setIsAlertSettingsOpen(true)}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 transition-colors border border-slate-700"
            title="Notification & Sound Alert Settings"
          >
            <Sliders className="w-3.5 h-3.5 text-brand-orange" />
            <span className="hidden sm:inline font-semibold text-[11px]">Alert Settings</span>
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {actionFeedback && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
              actionFeedback.type === 'error'
                ? 'bg-red-950/60 border-red-700/60 text-red-200'
                : 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
            }`}
          >
            <span>{actionFeedback.message}</span>
            <button
              onClick={() => setActionFeedback(null)}
              className="text-[11px] opacity-80 hover:opacity-100 underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Navigation Tabs Bar */}
        <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-slate-800 text-xs font-semibold no-scrollbar">
          <button
            onClick={() => setActiveTab('ALL')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'ALL'
                ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>All Station Feed</span>
          </button>

          <button
            onClick={() => setActiveTab('FOOD_TABLES')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'FOOD_TABLES'
                ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5" />
            <span>Food Tables ({displayedTables.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('TAKE_ORDER')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'TAKE_ORDER'
                ? 'bg-emerald-600 text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-emerald-300 hover:text-white border border-emerald-700/50'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span>
              Take Table Order
              {waiterCart.length > 0 ? ` (${waiterCart.reduce((s, i) => s + i.quantity, 0)})` : ''}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('READY_AT_PASS')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'READY_AT_PASS'
                ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-green-400" />
            <span>Ready at Pass ({readyTickets.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('COMPLETED_ORDERS')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'COMPLETED_ORDERS'
                ? 'bg-emerald-600 text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5 text-emerald-400" />
            <span>History ({completedOrders.length + completedCallsHistory.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('SERVICE_CALLS')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'SERVICE_CALLS'
                ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Bell className="w-3.5 h-3.5 text-amber-400" />
            <span>Service Calls ({displayedCalls.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('REWARDS')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'REWARDS'
                ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Gift className="w-3.5 h-3.5 text-purple-400" />
            <span>Reward Verification</span>
          </button>

          <button
            onClick={() => setActiveTab('PROFILE')}
            className={`px-3.5 py-2 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'PROFILE'
                ? 'bg-brand-purple text-white font-extrabold shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <User className="w-3.5 h-3.5 text-amber-300" />
            <span>My Profile</span>
          </button>
        </div>

        {/* ============================================================== */}
        {/* ONE-TAP QR ORDER APPROVAL QUEUE (PENDING_CONFIRMATION)         */}
        {/* ============================================================== */}
        {pendingConfirmOrders.length > 0 && (
          <div className="bg-amber-950/50 border-2 border-amber-500/70 rounded-3xl p-5 shadow-elevated space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-amber-500/30">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                  <UserCheck className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <h3 className="font-black text-base uppercase tracking-wider text-amber-300">
                    Pending QR Order Approvals ({pendingConfirmOrders.length})
                  </h3>
                  <p className="text-xs text-amber-200/80">
                    One-tap Accept dispatches directly to Kitchen & marks table occupied. Unconfirmed orders reassign automatically on timeout.
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-amber-300 font-bold bg-amber-500/20 px-2.5 py-1 rounded-lg self-start sm:self-auto">
                No Kitchen Ticket Until Accepted
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {pendingConfirmOrders.map((ord) => {
                const summary = ord.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ');
                const expiresMs = ord.assignment_expires_at ? new Date(ord.assignment_expires_at).getTime() : 0;
                const secondsLeft = expiresMs > 0 ? Math.max(0, Math.ceil((expiresMs - nowMs) / 1000)) : null;
                const isFlagged = ord.risk_level && ord.risk_level !== 'NORMAL';

                return (
                  <div
                    key={ord.id}
                    className={`bg-slate-900 rounded-2xl p-4 space-y-3 border-2 shadow-md ${
                      isFlagged ? 'border-red-500/70' : 'border-amber-500/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded bg-amber-500/20 text-amber-300 font-black text-xs">
                        Table {ord.table?.table_number || (ord as any).table_number || 'T-00'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {ord.escalated_to_owner ? (
                          <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-black uppercase">
                            Escalated
                          </span>
                        ) : secondsLeft !== null ? (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 text-[10px] font-mono font-bold">
                            {secondsLeft > 0 ? `${secondsLeft}s left` : 'Reassigning...'}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {isFlagged && (
                      <div className="p-2 rounded-xl bg-red-950/60 border border-red-700/60 text-red-200 text-[11px] flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        <span>Flagged Device ({ord.risk_level}) — Verify table guest before accepting</span>
                      </div>
                    )}

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-white font-bold">{ord.order_number}</span>
                        <span className="text-green-400 font-extrabold">{formatCurrency(ord.total_amount)}</span>
                      </div>
                      <p className="text-xs text-slate-300 line-clamp-2">
                        <span className="font-semibold text-slate-400">Items: </span>
                        {summary}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                        <span>
                          Pay Mode:{' '}
                          <strong className="text-slate-200">
                            {(ord.preferred_payment_mode || 'PAY_AT_COUNTER').replace(/_/g, ' ')}
                          </strong>
                        </span>
                        <span>
                          Assigned:{' '}
                          <strong className="text-amber-300">
                            {ord.assigned_waiter_name || ord.assigned_waiter_id || 'Escalated Desk'}
                          </strong>
                        </span>
                      </div>
                      {ord.special_notes && (
                        <p className="text-[10px] text-amber-300/90 italic mt-1 bg-amber-950/30 p-1.5 rounded">
                          Note: {ord.special_notes}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800">
                      <Button
                        size="sm"
                        variant="danger"
                        className="text-xs py-1.5"
                        disabled={confirmBusyId === ord.id}
                        leftIcon={<X className="w-3.5 h-3.5" />}
                        onClick={() => {
                          setRejectingOrder(ord);
                          setRejectionReason('Guest not at table / unconfirmed order');
                        }}
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="success"
                        className="text-xs py-1.5 font-extrabold"
                        disabled={confirmBusyId === ord.id}
                        leftIcon={<Check className="w-3.5 h-3.5" />}
                        onClick={() => handleAcceptPendingOrder(ord)}
                      >
                        Accept Order
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* NEW CUSTOMER ORDER ALERT CARD (MODULE 4)                       */}
        {/* ============================================================== */}
        {newPlacedOrders.length > 0 && (
          <div className="bg-orange-950/40 border-2 border-brand-orange/60 rounded-3xl p-5 shadow-elevated animate-pulse-subtle">
            <div className="flex items-center justify-between pb-3 border-b border-brand-orange/30 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-brand-orange/20 text-brand-orange flex items-center justify-center font-bold shrink-0">
                  <UtensilsCrossed className="w-4 h-4 animate-bounce" />
                </div>
                <div>
                  <h3 className="font-black text-base uppercase tracking-wider text-orange-300">
                    New Customer Orders ({newPlacedOrders.length})
                  </h3>
                  <p className="text-xs text-orange-200/80">Table order placed • Acknowledge order and review dishes</p>
                </div>
              </div>
              <span className="text-xs font-mono text-brand-orange font-extrabold uppercase bg-brand-orange/20 px-2.5 py-1 rounded-lg">
                Action Required
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {newPlacedOrders.map((ord) => {
                const summary = ord.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ');
                return (
                  <div
                    key={ord.id}
                    className="bg-slate-900 border border-brand-orange/40 rounded-2xl p-4 space-y-3 shadow-md"
                  >
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-1 rounded bg-brand-orange/20 text-brand-orange font-black text-xs">
                        Table {ord.table?.table_number || (ord as any).table_number || 'T-00'}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        {formatTime(ord.created_at)}
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-white font-bold">{ord.order_number}</span>
                        <span className="text-green-400 font-extrabold">{formatCurrency(ord.total_amount)}</span>
                      </div>
                      <p className="text-xs text-slate-300 mt-1 line-clamp-2">
                        <span className="font-semibold text-slate-400">Items: </span>
                        {summary}
                      </p>
                      {ord.special_notes && (
                        <p className="text-[10px] text-amber-300/90 italic mt-1 bg-amber-950/30 p-1.5 rounded">
                          Note: {ord.special_notes}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="text-xs py-1"
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                        onClick={() => setSelectedOrderForModal(ord)}
                      >
                        Full Details
                      </Button>
                      <Button
                        size="sm"
                        variant="orange"
                        className="text-xs py-1"
                        leftIcon={<Check className="w-3.5 h-3.5" />}
                        onClick={() => handleAcknowledgeOrder(ord.id)}
                      >
                        Acknowledge
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 1. URGENT SERVICE CALLS FROM CUSTOMERS */}
        {activeTab === 'SERVICE_CALLS' && displayedCalls.length === 0 && (
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-12 text-center text-slate-500">
            <Bell className="w-10 h-10 mx-auto mb-3 opacity-30 text-amber-400" />
            <h4 className="text-slate-300 font-bold text-sm">No Pending Service Calls</h4>
            <p className="text-xs text-slate-500 mt-1">All table assistance requests have been attended to or completed.</p>
          </div>
        )}

        {(activeTab === 'ALL' || activeTab === 'SERVICE_CALLS') && displayedCalls.length > 0 && (
          <div className="bg-amber-950/40 border-2 border-amber-500/60 rounded-3xl p-5 shadow-elevated animate-pulse-subtle">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-amber-500/30">
              <div className="flex items-center gap-2.5">
                <Bell className="w-6 h-6 text-amber-400 animate-bounce" />
                <div>
                  <h3 className="font-black text-base uppercase tracking-wider text-amber-300">
                    Active Table Service Calls ({displayedCalls.length})
                  </h3>
                  <p className="text-xs text-amber-200/80">Real-time alerts with sound chime and voice announcements</p>
                </div>
              </div>

              {/* Calls Filter Toggle */}
              <div className="flex items-center gap-1.5 bg-slate-900/90 p-1 rounded-xl border border-amber-500/30 text-xs">
                <button
                  onClick={() => setCallFilter('MY_CALLS')}
                  className={`px-3 py-1 rounded-lg font-bold transition-all ${
                    callFilter === 'MY_CALLS'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  My Tables
                </button>
                <button
                  onClick={() => setCallFilter('ALL_CALLS')}
                  className={`px-3 py-1 rounded-lg font-bold transition-all ${
                    callFilter === 'ALL_CALLS'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  All Tables ({waiterCalls.filter(c => c.status !== 'COMPLETED' && c.status !== 'CANCELLED').length})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {displayedCalls.map((call) => {
                const cleanTableNumber = call.table_number.replace(/^T-?/i, '');
                return (
                  <div
                    key={call.id}
                    className="bg-slate-900 border-2 border-amber-500/60 rounded-2xl p-4 sm:p-5 shadow-card space-y-3"
                  >
                    {/* Header */}
                    <div className="flex items-start justify-between gap-3 pb-2.5 border-b border-slate-800">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold shrink-0">
                          <Bell className="w-4 h-4 animate-bounce" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black uppercase tracking-widest bg-amber-400 text-slate-950 px-2 py-0.5 rounded font-mono">
                              NEW WAITER CALL
                            </span>
                            {call.priority === 'URGENT' && (
                              <span className="text-[10px] font-black uppercase tracking-widest bg-red-600 text-white px-2 py-0.5 rounded animate-pulse">
                                URGENT
                              </span>
                            )}
                            {call.is_escalated && (
                              <span className="text-[10px] font-black uppercase tracking-widest bg-orange-600 text-white px-2 py-0.5 rounded">
                                ESCALATED
                              </span>
                            )}
                          </div>
                          <h4 className="text-base font-black text-white mt-1">
                            Table Number: {cleanTableNumber}
                          </h4>
                        </div>
                      </div>

                      <span
                        className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-1 rounded-lg border ${
                          call.status === 'ARRIVED'
                            ? 'bg-green-500/20 text-green-300 border-green-500/30'
                            : call.status === 'ON_THE_WAY' || call.status === 'IN_PROGRESS'
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                            : call.status === 'ACCEPTED' || call.status === 'ACKNOWLEDGED'
                            ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/30 animate-pulse'
                        }`}
                      >
                        {call.status === 'IN_PROGRESS'
                          ? 'ON THE WAY'
                          : call.status === 'ACKNOWLEDGED'
                          ? 'ACCEPTED'
                          : call.status.replace('_', ' ')}
                      </span>
                    </div>

                    {/* Notification Message */}
                    <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs">
                      <p className="text-amber-300 font-bold">
                        "A customer at Table Number {cleanTableNumber} is requesting assistance."
                      </p>
                      {call.notes && (
                        <p className="text-slate-300 mt-1.5 text-[11px] bg-slate-900 p-2 rounded border border-slate-800">
                          <strong className="text-slate-400">Customer Request:</strong> "{call.notes}"
                        </p>
                      )}
                    </div>

                    {/* Metadata Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-slate-950/40 p-2.5 rounded-xl border border-slate-800/80">
                      <div>
                        <span className="text-[9px] text-slate-500 font-semibold block uppercase">Call ID</span>
                        <span className="font-mono text-slate-300 text-[10px] font-bold">{call.id.slice(0, 14)}...</span>
                      </div>
                      <div>
                        <span className="text-[9px] text-slate-500 font-semibold block uppercase">Call Time</span>
                        <span className="text-slate-300 font-medium">{formatTime(call.created_at)}</span>
                      </div>
                      <div>
                        <span className="text-[9px] text-slate-500 font-semibold block uppercase">Customer</span>
                        <span className="text-slate-300 font-bold">{call.customer_name || 'Dining Guest'}</span>
                      </div>
                      <div>
                        <span className="text-[9px] text-slate-500 font-semibold block uppercase">Assigned Waiter</span>
                        <span className="text-brand-orange font-bold">{call.assigned_waiter_name || call.assigned_waiter_id || 'Server'}</span>
                      </div>
                    </div>

                    {/* Action Workflow Buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
                      {['REQUESTED', 'SENT', 'PENDING'].includes(call.status) && (
                        <Button
                          size="sm"
                          variant="orange"
                          className="text-xs py-1.5 px-3.5 font-bold"
                          onClick={() => handleAcceptCall(call.id)}
                        >
                          Accept Call
                        </Button>
                      )}
                      {['ACCEPTED', 'ACKNOWLEDGED'].includes(call.status) && (
                        <Button
                          size="sm"
                          className="text-xs py-1.5 px-3.5 font-bold bg-blue-600 hover:bg-blue-700 text-white"
                          onClick={() => handleOnTheWayCall(call.id)}
                        >
                          On The Way
                        </Button>
                      )}
                      {['ON_THE_WAY', 'IN_PROGRESS'].includes(call.status) && (
                        <Button
                          size="sm"
                          className="text-xs py-1.5 px-3.5 font-bold bg-purple-600 hover:bg-purple-700 text-white"
                          onClick={() => handleArrivedCall(call.id)}
                        >
                          Arrived at Table
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="success"
                        className="text-xs py-1.5 px-3.5 font-bold"
                        onClick={() => handleCompleteCall(call.id)}
                      >
                        Complete Request
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 2. READY TO SERVE FROM KITCHEN */}
        {(activeTab === 'ALL' || activeTab === 'READY_AT_PASS') && (
          <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-green-400" />
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-green-400">
                  Dishes Ready to Serve at Pass ({readyTickets.length})
                </h3>
              </div>
              <span className="text-xs text-slate-400 font-mono">Deliver to Dining Table</span>
            </div>

            {readyTickets.length === 0 ? (
              <div className="text-center py-6 text-slate-500 text-xs">
                <UtensilsCrossed className="w-8 h-8 mx-auto mb-1 opacity-30" />
                <span>No food currently waiting at kitchen pass.</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {readyTickets.map((ticket) => (
                  <div
                    key={ticket.id}
                    className="bg-[#161F30] border border-green-500/40 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-1 rounded bg-green-500/20 text-green-300 font-extrabold text-xs">
                        Table {ticket.table_number}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {ticket.station?.name}
                      </span>
                    </div>

                    <div className="space-y-1 text-xs">
                      {ticket.items.map((i) => (
                        <p key={i.id} className="font-bold text-white">
                          <span className="text-green-400 font-extrabold mr-1">{i.quantity}x</span>
                          {i.item_name}
                        </p>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        variant="orange"
                        className="text-xs py-1.5 font-bold"
                        disabled={busyActionId === ticket.id || busyActionId === ticket.order_id}
                        onClick={() => handleAcknowledgePickup(ticket.id)}
                      >
                        {busyActionId === ticket.id ? 'Saving...' : 'Acknowledge Pickup'}
                      </Button>
                      <Button
                        size="sm"
                        variant="success"
                        className="text-xs py-1.5 font-bold"
                        disabled={busyActionId === ticket.id || busyActionId === ticket.order_id}
                        onClick={() => handleMarkServed(ticket.order_id)}
                      >
                        {busyActionId === ticket.order_id ? 'Saving...' : 'Mark Served'}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* In-Transit Picked Up Orders (still awaiting Mark Served; once served, moves to Completed Orders tab) */}
            {(() => {
              const inTransitOrders = orders
                .filter((o) => o.status === 'PICKED_UP' && !isOnlineWebsiteOrderPayload(o))
                .slice(0, 8);
              if (inTransitOrders.length === 0) return null;
              return (
                <div className="mt-5 pt-4 border-t border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-300 flex items-center gap-1.5">
                      <UtensilsCrossed className="w-3.5 h-3.5 text-blue-400" />
                      Picked Up — Delivering to Table ({inTransitOrders.length})
                    </span>
                    <span className="text-[10px] text-slate-400">Mark Served to move to Completed Orders</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {inTransitOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="bg-slate-950/70 border border-blue-500/30 rounded-xl p-3 flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 font-bold text-[11px]">
                              Table {ord.table?.table_number || (ord as any).table_number || '—'}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">{ord.order_number}</span>
                          </div>
                          <OrderStatusBadge status={ord.status} />
                        </div>
                        <p className="text-[11px] text-slate-300 truncate">
                          {ord.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ')}
                        </p>
                        <div className="flex items-center gap-1.5 pt-1 border-t border-slate-800">
                          <Button
                            size="sm"
                            variant="success"
                            className="flex-1 text-[11px] py-1 font-bold"
                            disabled={busyActionId === ord.id}
                            onClick={() => handleMarkServed(ord.id)}
                          >
                            {busyActionId === ord.id ? 'Saving...' : 'Mark Served'}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-[11px] py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                            disabled={busyActionId === ord.id}
                            title="Return to Pass"
                            onClick={() => handleFixOrderStatus(ord.id, 'READY_FOR_HANDOVER')}
                          >
                            <RotateCcw className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* 2B. WAITER STATION HISTORY (COMPLETED / SERVED / CANCELLED ORDERS + RESOLVED CALLS) */}
        {activeTab === 'COMPLETED_ORDERS' && (() => {
          const q = historySearch.trim().toLowerCase();
          const filteredOrdersHistory = completedOrders.filter((ord) => {
            if (!q) return true;
            const tbl = (ord.table?.table_number || (ord as any).table_number || '').toLowerCase();
            return (
              ord.order_number.toLowerCase().includes(q) ||
              tbl.includes(q) ||
              (ord.customer_name || '').toLowerCase().includes(q)
            );
          });
          const filteredCallsHistory = completedCallsHistory.filter((call) => {
            if (!q) return true;
            return (
              call.table_number.toLowerCase().includes(q) ||
              (call.customer_name || '').toLowerCase().includes(q) ||
              (call.notes || '').toLowerCase().includes(q)
            );
          });

          return (
          <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                  <History className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-emerald-300">
                    Waiter Service &amp; Order History ({filteredOrdersHistory.length + filteredCallsHistory.length})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Complete history of served/completed/cancelled table orders and resolved service calls.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Search table, order #..."
                    className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 w-48"
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-xs border-slate-700 text-slate-200"
                  onClick={() => setActiveTab('ALL')}
                >
                  Back to Live Feed
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(
                [
                  { id: 'ALL', label: `All Activity (${filteredOrdersHistory.length + filteredCallsHistory.length})` },
                  { id: 'ORDERS', label: `Table Orders (${filteredOrdersHistory.length})` },
                  { id: 'CALLS', label: `Service Calls (${filteredCallsHistory.length})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setHistoryFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-colors ${
                    historyFilter === pill.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {(historyFilter === 'ALL' || historyFilter === 'ORDERS') && (
              <div className="space-y-3">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                  Served &amp; Closed Table Orders ({filteredOrdersHistory.length})
                </h4>
                {filteredOrdersHistory.length === 0 ? (
                  <div className="py-10 text-center text-slate-500 text-xs border border-dashed border-slate-800 rounded-xl">
                    No completed or closed orders found.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {filteredOrdersHistory.map((ord) => (
                      <div
                        key={ord.id}
                        className="bg-[#161F30] border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-extrabold text-xs">
                                Table {ord.table?.table_number || (ord as any).table_number || '—'}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400">{ord.order_number}</span>
                            </div>
                            <OrderStatusBadge status={ord.status} />
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatDateTime(ord.updated_at || ord.created_at)}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <PaymentStatusBadge status={ord.payment_status || 'UNPAID'} />
                              <span className="font-mono font-bold text-white">{formatCurrency(ord.total_amount)}</span>
                            </div>
                          </div>

                          <div className="divide-y divide-slate-800 border-y border-slate-800 py-1 text-xs">
                            {ord.items.map((item) => (
                              <div key={item.id} className="py-1 flex justify-between gap-2">
                                <span className="text-slate-200 font-medium">
                                  <span className="text-emerald-400 font-bold mr-1">{item.quantity}x</span>
                                  {item.item_name}
                                </span>
                                <span className="font-mono text-slate-400">{formatCurrency(item.total_price)}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          {(ord.status === 'SERVED' || ord.status === 'COMPLETED') && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1 text-[11px] py-1 border-slate-700 text-slate-200 hover:bg-slate-800"
                              disabled={busyActionId === ord.id}
                              leftIcon={<RotateCcw className="w-3 h-3" />}
                              onClick={() => handleFixOrderStatus(ord.id, 'READY_FOR_HANDOVER')}
                            >
                              Undo to Pass
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="secondary"
                            className="text-[11px] py-1 px-2.5 flex-1"
                            onClick={() => setSelectedOrderForModal(ord)}
                          >
                            Details
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(historyFilter === 'ALL' || historyFilter === 'CALLS') && (
              <div className="space-y-3 pt-2 border-t border-slate-800">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                  Resolved Table Service Calls History ({filteredCallsHistory.length})
                </h4>
                {filteredCallsHistory.length === 0 ? (
                  <div className="py-8 text-center text-slate-500 text-xs border border-dashed border-slate-800 rounded-xl">
                    No resolved waiter service calls logged yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {filteredCallsHistory.map((call) => (
                      <div
                        key={call.id}
                        className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold">
                            Table {call.table_number.replace(/^T-?/i, '')}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-bold uppercase">
                            {call.status}
                          </span>
                        </div>
                        <p className="font-semibold text-slate-200">
                          {call.request_type.replace(/_/g, ' ')} {call.customer_name ? `• ${call.customer_name}` : ''}
                        </p>
                        {call.notes && <p className="text-[11px] text-slate-400 italic">"{call.notes}"</p>}
                        <p className="text-[10px] font-mono text-slate-500">
                          Resolved: {formatDateTime(call.completed_at || call.updated_at || call.created_at)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          );
        })()}

        {/* STAFF PROFILE & DUTY INFORMATION TAB */}
        {activeTab === 'PROFILE' && (
          <StaffProfilePanel
            role="waiter"
            profile={currentProfile}
            restaurant={dbAdapter.getRestaurant()}
            stationLabel={`Waiter Station (${currentWaiterId})`}
            stats={[
              {
                label: 'Assigned Tables',
                value: tables.filter((t) => t.current_waiter_id === currentWaiterId).length,
                sublabel: `${tables.length} total floor tables`,
                accentClass: 'text-amber-400',
              },
              {
                label: 'Orders Served',
                value: completedOrders.filter((o) => o.status === 'SERVED' || o.status === 'COMPLETED').length,
                sublabel: 'Completed & closed',
                accentClass: 'text-emerald-400',
              },
              {
                label: 'Calls Resolved',
                value: completedCallsHistory.length,
                sublabel: 'Service requests attended',
                accentClass: 'text-brand-orange',
              },
              {
                label: 'Duty Status',
                value: waiterAvailability,
                sublabel: 'QR order routing state',
                accentClass:
                  waiterAvailability === 'AVAILABLE'
                    ? 'text-emerald-400'
                    : waiterAvailability === 'BUSY'
                    ? 'text-amber-400'
                    : 'text-slate-400',
              },
            ]}
            extraActions={
              <div className="flex items-center gap-1 bg-slate-950 border border-slate-700 rounded-xl p-1 text-xs font-bold">
                {(['AVAILABLE', 'BUSY', 'OFFLINE'] as WaiterAvailabilityStatus[]).map((statusOption) => (
                  <button
                    key={statusOption}
                    type="button"
                    onClick={() => handleSetAvailability(statusOption)}
                    className={`px-3 py-1.5 rounded-lg transition-all ${
                      waiterAvailability === statusOption
                        ? statusOption === 'AVAILABLE'
                          ? 'bg-emerald-600 text-white'
                          : statusOption === 'BUSY'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {statusOption === 'AVAILABLE' ? 'Available' : statusOption === 'BUSY' ? 'Busy' : 'Offline'}
                  </button>
                ))}
              </div>
            }
          />
        )}

        {/* 3. FOOD TABLES & FLOOR MANAGEMENT (PRIMARY TABLE ACTION SECTION) */}
        {(activeTab === 'ALL' || activeTab === 'FOOD_TABLES') && (
          <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  <UtensilsCrossed className="w-4 h-4 text-brand-orange" />
                  <span>Food Tables & Assigned Floor Overview</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Click any table card to inspect active orders, customer details, or mark service completed.
                </p>
              </div>

              {/* Table Scope Filter */}
              <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-semibold self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setTableFilter('MY_ASSIGNED')}
                  className={`px-3 py-1.5 rounded-lg transition-all ${
                    tableFilter === 'MY_ASSIGNED'
                      ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  My Assigned Tables
                </button>
                <button
                  type="button"
                  onClick={() => setTableFilter('ALL')}
                  className={`px-3 py-1.5 rounded-lg transition-all ${
                    tableFilter === 'ALL'
                      ? 'bg-brand-orange text-white font-extrabold shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  All Tables ({tables.length})
                </button>
              </div>
            </div>

            {displayedTables.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-xs">
                <UtensilsCrossed className="w-8 h-8 mx-auto mb-2 opacity-30" />
                {isAdminOrSupervisor ? (
                  <>
                    <p className="font-bold text-amber-400">
                      Supervisor Oversight Mode ({currentProfile?.id || 'adm-1'})
                    </p>
                    <p className="text-slate-400 mt-1">Floor tables are assigned to individual waitstaff. Switch to All Tables to oversee floor operations.</p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-3 text-xs border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                      onClick={() => setTableFilter('ALL')}
                    >
                      View All Floor Tables ({tables.length})
                    </Button>
                  </>
                ) : (
                  <>
                    <p>No tables currently assigned to your waiter ID ({currentWaiterId}).</p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-3 text-xs"
                      onClick={() => setTableFilter('ALL')}
                    >
                      View All Floor Tables to Claim
                    </Button>
                  </>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
                {displayedTables.map((table) => {
                  const tableSession = dbAdapter.getSessions().find(
                    (s) => s.table_id === table.id && s.status === 'ACTIVE'
                  );
                  const activeTableOrders = tableSession
                    ? orders.filter(
                        (o) =>
                          o.table_session_id === tableSession.id &&
                          o.status !== 'COMPLETED' &&
                          o.status !== 'CANCELLED' &&
                          o.status !== 'REJECTED'
                      )
                    : [];
                  const latestOrder = activeTableOrders[0];
                  const isAssignedToMe = table.current_waiter_id === currentWaiterId;

                  return (
                    <div
                      key={table.id}
                      onClick={() => setSelectedTable(table)}
                      className={`group relative p-4 rounded-2xl border transition-all cursor-pointer select-none space-y-3 ${
                        table.status === 'OCCUPIED'
                          ? 'bg-amber-950/20 border-amber-600/40 hover:border-amber-500 hover:bg-amber-950/30'
                          : table.status === 'PAYMENT_PENDING'
                          ? 'bg-orange-950/30 border-orange-500/60 hover:border-orange-400 hover:bg-orange-950/40'
                          : table.status === 'CLEANING'
                          ? 'bg-purple-950/20 border-purple-600/40 hover:border-purple-500 hover:bg-purple-950/30'
                          : 'bg-[#161F30] border-slate-800 hover:border-slate-700 hover:bg-[#1a253a]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-black text-white text-base">
                            Table {table.table_number}
                          </span>
                          {isAssignedToMe ? (
                            <span className="px-1.5 py-0.5 rounded bg-brand-orange/20 text-brand-orange text-[9px] font-extrabold uppercase">
                              My Table
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9px] font-mono">
                              Other
                            </span>
                          )}
                        </div>
                        <TableStatusBadge status={table.status} />
                      </div>

                      <div className="text-[11px] text-slate-400 space-y-0.5">
                        <p>{table.floor_area}</p>
                        <p>{table.seating_capacity} Seater Capacity</p>
                      </div>

                      {latestOrder ? (
                        <div className="pt-2 border-t border-slate-800 text-[10px] space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">Order:</span>
                            <strong className="text-brand-orange font-mono">
                              {latestOrder.order_number}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-400">Status:</span>
                            <OrderStatusBadge status={latestOrder.status} />
                          </div>
                          <p className="text-slate-400 text-[10px] truncate">
                            {latestOrder.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ')}
                          </p>
                        </div>
                      ) : (
                        <div className="pt-2 border-t border-slate-800 text-[10px] text-slate-500">
                          {table.status === 'AVAILABLE' ? 'Table Ready for Guests' : 'No Active Food Orders'}
                        </div>
                      )}

                      <div className="pt-2 flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="flex-1 text-xs py-1.5 border-slate-700 text-slate-200 group-hover:border-brand-orange group-hover:text-white"
                          leftIcon={<Eye className="w-3.5 h-3.5 text-brand-orange" />}
                        >
                          View
                        </Button>
                        <Button
                          size="sm"
                          variant="success"
                          className="flex-1 text-xs py-1.5 font-bold"
                          leftIcon={<ClipboardList className="w-3.5 h-3.5" />}
                          onClick={(e) => {
                            e.stopPropagation();
                            openTakeOrderForTable(table);
                          }}
                        >
                          Take Order
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 3B. WAITER TABLE-SELECT & ORDER TAKING DESK */}
        {activeTab === 'TAKE_ORDER' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Side: Table Picker + Menu Browser */}
            <div className="lg:col-span-7 space-y-5">
              {/* Step 1: Select Floor Table */}
              <div className="bg-slate-900 rounded-2xl border border-slate-800 p-4 sm:p-5 space-y-3.5 shadow-card">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                  <div>
                    <h3 className="font-extrabold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                      <Armchair className="w-4 h-4 text-emerald-400" />
                      <span>Step 1 · Select Table</span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Choose any floor table to start a dining session or add dishes to an occupied table.
                    </p>
                  </div>
                  <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px] font-bold self-start">
                    {(['ALL', 'AVAILABLE', 'OCCUPIED'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setOrderTableStatusFilter(st)}
                        className={`px-2.5 py-1 rounded-lg transition-all ${
                          orderTableStatusFilter === st
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {st === 'ALL' ? 'All' : st === 'AVAILABLE' ? 'Available' : 'Occupied'}
                      </button>
                    ))}
                  </div>
                </div>

                {activeOrderTables.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    No floor tables match this status filter.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                    {activeOrderTables.map((t) => {
                      const isSelected = selectedOrderTableId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedOrderTableId(t.id)}
                          className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                            isSelected
                              ? 'bg-emerald-950/60 border-2 border-emerald-400 shadow-sm'
                              : 'bg-slate-950 border-slate-800 hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-black text-xs text-white">
                              Table {t.table_number}
                            </span>
                            <span
                              className={`w-2 h-2 rounded-full ${
                                t.status === 'AVAILABLE'
                                  ? 'bg-emerald-400'
                                  : t.status === 'OCCUPIED'
                                  ? 'bg-amber-400'
                                  : 'bg-purple-400'
                              }`}
                            />
                          </div>
                          <p className="text-[10px] text-slate-400 truncate">
                            {t.floor_area} · {t.seating_capacity} Seats
                          </p>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                            {t.status.replace('_', ' ')}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 2: Menu Selection */}
              <div className="bg-slate-900 rounded-2xl border border-slate-800 p-4 sm:p-5 space-y-4 shadow-card">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                  <div>
                    <h3 className="font-extrabold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                      <UtensilsCrossed className="w-4 h-4 text-brand-orange" />
                      <span>Step 2 · Pick Dishes &amp; Drinks</span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Tap + to add dishes for{' '}
                      <strong className="text-white">
                        {selectedOrderTable ? `Table ${selectedOrderTable.table_number}` : 'the selected table'}
                      </strong>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={orderMenuSearch}
                        onChange={(e) => setOrderMenuSearch(e.target.value)}
                        placeholder="Search dish..."
                        className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-500 w-40 sm:w-48 focus:outline-none focus:border-brand-orange"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setOrderVegOnly((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all ${
                        orderVegOnly
                          ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/50'
                          : 'bg-slate-950 text-slate-400 border-slate-700 hover:text-white'
                      }`}
                    >
                      Veg Only
                    </button>
                  </div>
                </div>

                {/* Category Filter */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setOrderMenuCategoryId('ALL')}
                    className={`px-3 py-1.5 rounded-xl whitespace-nowrap border ${
                      orderMenuCategoryId === 'ALL'
                        ? 'bg-brand-orange text-white border-brand-orange'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                    }`}
                  >
                    All Menu ({menuItems.filter((m) => m.is_available !== false).length})
                  </button>
                  {menuCategories
                    .filter((c) => c.is_active !== false)
                    .map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setOrderMenuCategoryId(cat.id)}
                        className={`px-3 py-1.5 rounded-xl whitespace-nowrap border ${
                          orderMenuCategoryId === cat.id
                            ? 'bg-brand-orange text-white border-brand-orange'
                            : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                        }`}
                      >
                        {cat.name}
                      </button>
                    ))}
                </div>

                {/* Menu Grid */}
                {filteredOrderMenuItems.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No available menu items match your filter.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[520px] overflow-y-auto pr-1">
                    {filteredOrderMenuItems.map((item) => {
                      const inCart = waiterCart.find((c) => c.menuItemId === item.id);
                      return (
                        <div
                          key={item.id}
                          className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                            inCart
                              ? 'bg-emerald-950/25 border-emerald-600/50'
                              : 'bg-slate-950 border-slate-800'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  item.is_veg ? 'bg-emerald-400' : 'bg-red-400'
                                }`}
                              />
                              <p className="font-bold text-xs text-white truncate">{item.name}</p>
                            </div>
                            <p className="text-xs font-mono font-extrabold text-brand-orange mt-1">
                              {formatCurrency(item.base_price)}
                            </p>
                          </div>

                          {inCart ? (
                            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl p-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => updateWaiterCartQty(item.id, -1)}
                                className="p-1 rounded-lg hover:bg-slate-800 text-slate-200"
                                aria-label={`Decrease ${item.name}`}
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="font-mono font-black text-xs text-white px-1.5">
                                {inCart.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateWaiterCartQty(item.id, 1)}
                                className="p-1 rounded-lg hover:bg-slate-800 text-emerald-400"
                                aria-label={`Increase ${item.name}`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs py-1 px-2.5 border-slate-700 text-slate-200 hover:border-emerald-500 hover:text-emerald-300 shrink-0"
                              leftIcon={<Plus className="w-3.5 h-3.5" />}
                              onClick={() => addToWaiterCart(item)}
                            >
                              Add
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Side: Live Table Order Ticket & Kitchen Dispatch */}
            <div className="lg:col-span-5 bg-slate-900 rounded-2xl border border-slate-800 p-4 sm:p-5 space-y-4 shadow-card lg:sticky lg:top-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-emerald-400" />
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                    Step 3 · Review &amp; Send KOT
                  </h3>
                </div>
                {selectedOrderTable ? (
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-black text-xs">
                    Table {selectedOrderTable.table_number}
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold text-[11px]">
                    Pick a Table
                  </span>
                )}
              </div>

              {/* Guest Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Guest Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={waiterGuestName}
                    onChange={(e) => setWaiterGuestName(e.target.value)}
                    placeholder="e.g. Rahul Verma"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Guest Mobile (Optional)
                  </label>
                  <input
                    type="tel"
                    value={waiterGuestPhone}
                    onChange={(e) => setWaiterGuestPhone(e.target.value)}
                    placeholder="10-digit phone"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Cart Items */}
              {waiterCart.length === 0 ? (
                <div className="py-8 text-center bg-slate-950 rounded-xl border border-dashed border-slate-800 text-xs text-slate-500 space-y-1">
                  <ShoppingBag className="w-7 h-7 mx-auto opacity-30" />
                  <p>No dishes added yet.</p>
                  <p className="text-[11px]">Tap + Add on dishes from the menu to build the order.</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {waiterCart.map((c) => (
                    <div
                      key={c.menuItemId}
                      className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white truncate">{c.itemName}</span>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded-lg px-1 py-0.5">
                            <button
                              type="button"
                              onClick={() => updateWaiterCartQty(c.menuItemId, -1)}
                              className="p-0.5 text-slate-300 hover:text-white"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-mono font-bold px-1 text-white">{c.quantity}</span>
                            <button
                              type="button"
                              onClick={() => updateWaiterCartQty(c.menuItemId, 1)}
                              className="p-0.5 text-emerald-400 hover:text-emerald-300"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <span className="font-mono font-bold text-emerald-400 min-w-[54px] text-right">
                            {formatCurrency(c.unitPrice * c.quantity)}
                          </span>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={c.specialInstructions}
                        onChange={(e) => updateWaiterCartItemNote(c.menuItemId, e.target.value)}
                        placeholder="Item note (e.g. less spicy, no onion)..."
                        className="w-full px-2.5 py-1 bg-slate-900 border border-slate-800 rounded-lg text-[11px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-brand-orange"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Order Note & Payment Preference */}
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Kitchen / Table Note
                  </label>
                  <input
                    type="text"
                    value={waiterOrderNotes}
                    onChange={(e) => setWaiterOrderNotes(e.target.value)}
                    placeholder="Optional cooking instructions or serve sequence..."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Preferred Bill Payment
                  </label>
                  <select
                    value={waiterPaymentMode}
                    onChange={(e) =>
                      setWaiterPaymentMode(
                        e.target.value as 'PAY_AT_COUNTER' | 'CASH' | 'UPI_AT_COUNTER'
                      )
                    }
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs font-semibold focus:outline-none focus:border-emerald-500"
                  >
                    <option value="PAY_AT_COUNTER">Pay at Counter</option>
                    <option value="CASH">Cash Payment</option>
                    <option value="UPI_AT_COUNTER">UPI at Counter</option>
                  </select>
                </div>
              </div>

              {/* Financial Summary */}
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-1 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono text-slate-200">{formatCurrency(waiterCartSubtotal)}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>CGST ({waiterCgstRate}%) + SGST ({waiterSgstRate}%)</span>
                  <span className="font-mono text-slate-200">
                    {formatCurrency(waiterCartCgst + waiterCartSgst)}
                  </span>
                </div>
                <div className="flex justify-between items-center pt-1.5 border-t border-slate-800 font-extrabold text-sm text-white">
                  <span>Order Total</span>
                  <span className="font-mono text-emerald-400 text-base">
                    {formatCurrency(waiterCartTotal)}
                  </span>
                </div>
              </div>

              <Button
                variant="success"
                size="md"
                className="w-full font-extrabold"
                isLoading={submittingWaiterOrder}
                disabled={!selectedOrderTable || waiterCart.length === 0 || submittingWaiterOrder}
                leftIcon={<Send className="w-4 h-4" />}
                onClick={handleSubmitWaiterOrder}
              >
                {selectedOrderTable
                  ? `Send Order for Table ${selectedOrderTable.table_number} to Kitchen`
                  : 'Select a Table to Place Order'}
              </Button>
            </div>
          </div>
        )}

        {/* 4. REWARD REDEMPTION DESK */}
        {(activeTab === 'ALL' || activeTab === 'REWARDS') && (
          <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <Gift className="w-5 h-5 text-brand-orange" />
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                  Table Reward Verification
                </h3>
              </div>
              <span className="text-xs text-slate-400 font-mono">Verify Customer Vouchers</span>
            </div>

            <div className="flex items-center gap-2 max-w-lg">
              <input
                type="text"
                placeholder="e.g. CLM-8492-KW39"
                value={rewardCodeInput}
                onChange={(e) => setRewardCodeInput(e.target.value.toUpperCase())}
                className="p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono font-bold text-xs flex-1 uppercase focus:outline-none focus:border-brand-orange"
              />
              <Button size="sm" variant="orange" onClick={handleVerifyReward}>
                Verify
              </Button>
            </div>

            {verifiedReward && (
              <div className="mt-3 p-3.5 bg-slate-950 border border-slate-800 rounded-xl text-xs space-y-2 max-w-lg">
                {verifiedReward.valid ? (
                  <>
                    <div className="flex items-center justify-between">
                      <strong className="text-white text-sm">{verifiedReward.reward?.title}</strong>
                      <span className="px-2 py-0.5 rounded bg-green-500/20 text-green-400 font-bold text-[10px]">
                        ELIGIBLE
                      </span>
                    </div>
                    <p className="text-slate-400 text-xs">
                      Customer: <strong className="text-white">{verifiedReward.customer?.full_name}</strong>
                    </p>
                    <Button size="sm" variant="success" className="w-full text-xs" onClick={handleRedeemReward}>
                      Confirm Voucher Redemption
                    </Button>
                  </>
                ) : (
                  <p className="text-red-400">{verifiedReward.message}</p>
                )}
              </div>
            )}

            {redemptionSuccessMsg && (
              <p className="mt-2 text-xs font-bold text-green-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-green-400" />
                <span>{redemptionSuccessMsg}</span>
              </p>
            )}
          </div>
        )}
      </div>

      {/* ============================================================== */}
      {/* INTERACTIVE TABLE ACTION & SERVICE MODAL                       */}
      {/* ============================================================== */}
      <Modal
        isOpen={Boolean(selectedTable)}
        onClose={() => setSelectedTable(null)}
        title={selectedTable ? `Table ${selectedTable.table_number} Service Details` : ''}
        description={selectedTable ? `${selectedTable.floor_area} • ${selectedTable.seating_capacity} Seater` : ''}
      >
        {selectedTable && (
          <div className="space-y-4 text-xs">
            {/* Table Meta Bar */}
            <div className="flex items-center justify-between p-3 bg-slate-950 rounded-2xl border border-slate-800">
              <div className="flex items-center gap-2">
                <TableStatusBadge status={selectedTable.status} />
                <span className="text-slate-400">
                  Waiter:{' '}
                  <strong className="text-white">
                    {selectedTable.current_waiter_id === currentWaiterId
                      ? 'Assigned to You'
                      : selectedTable.current_waiter_id || 'Unassigned'}
                  </strong>
                </span>
              </div>
              {selectedTable.current_waiter_id !== currentWaiterId && (
                <Button
                  size="sm"
                  variant="outline"
                  className="text-[11px] py-1 border-brand-orange text-brand-orange"
                  onClick={() => handleClaimTableAssignment(selectedTable.id)}
                >
                  Assign to Me
                </Button>
              )}
            </div>

            {/* Active Table Session */}
            {tableSession ? (
              <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-brand-orange" />
                    <span>Customer Session Active</span>
                  </span>
                  <span className="font-mono text-[10px]">
                    Opened {formatTime(tableSession.opened_at)}
                  </span>
                </div>
                {tableSession.customer_name && (
                  <p className="text-slate-300">
                    Guest Name: <strong className="text-white">{tableSession.customer_name}</strong>
                    {tableSession.customer_phone && ` (${tableSession.customer_phone})`}
                  </p>
                )}
              </div>
            ) : (
              <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 text-slate-500 text-center">
                No active dining session established on Table {selectedTable.table_number}.
              </div>
            )}

            {/* Orders for this Table */}
            <div className="space-y-2">
              <h5 className="font-bold text-slate-200 uppercase tracking-wider text-[11px]">
                Orders on Table ({tableOrders.length})
              </h5>

              {tableOrders.length === 0 ? (
                <p className="text-slate-500 italic p-3 bg-slate-950 rounded-xl border border-slate-800">
                  No food orders placed on this table yet.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {tableOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <strong className="text-brand-orange font-mono">{ord.order_number}</strong>
                        <div className="flex items-center gap-1.5">
                          <PaymentStatusBadge status={ord.payment_status || 'UNPAID'} />
                          <OrderStatusBadge status={ord.status} />
                        </div>
                      </div>
                      <div className="space-y-1">
                        {ord.items.map((i) => (
                          <div key={i.id} className="flex justify-between text-slate-300">
                            <span>
                              {i.quantity}x {i.item_name}
                            </span>
                            <span className="font-mono">{formatCurrency(i.total_price)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between pt-1.5 border-t border-slate-800 font-bold gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="text-slate-400">Total:</span>
                          <span className="text-green-400 font-mono">
                            {formatCurrency(ord.total_amount)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-400 font-semibold">Fix Status:</span>
                          <select
                            value={ord.status}
                            disabled={busyActionId === ord.id}
                            onChange={(e) => handleFixOrderStatus(ord.id, e.target.value as OrderStatus)}
                            className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-white font-semibold"
                          >
                            <option value="PLACED">Placed</option>
                            <option value="ACCEPTED">Accepted</option>
                            <option value="PREPARING">Preparing</option>
                            <option value="READY_FOR_HANDOVER">Ready at Pass</option>
                            <option value="PICKED_UP">Picked Up</option>
                            <option value="SERVED">Served</option>
                            <option value="COMPLETED">Completed</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Active Service Requests for this Table */}
            {tableCalls.length > 0 && (
              <div className="p-3 bg-amber-950/30 rounded-2xl border border-amber-600/40 space-y-2">
                <h5 className="font-bold text-amber-300 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5" />
                  <span>Pending Customer Requests</span>
                </h5>
                {tableCalls.map((call) => (
                  <div key={call.id} className="flex items-center justify-between text-xs">
                    <div>
                      <strong className="text-white">{call.request_type.replace('_', ' ')}</strong>
                      {call.notes && <span className="text-slate-400 block text-[10px]">"{call.notes}"</span>}
                    </div>
                    <Button
                      size="sm"
                      variant="success"
                      className="py-1 text-[11px]"
                      onClick={() => handleCompleteCall(call.id)}
                    >
                      Mark Resolved
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {/* Waiter Quick Actions */}
            <div className="pt-2 border-t border-slate-800 space-y-2">
              <h5 className="font-bold text-slate-400 uppercase tracking-wider text-[10px]">
                Waiter Table Operations
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant="success"
                  className="text-xs font-bold sm:col-span-2"
                  leftIcon={<ClipboardList className="w-3.5 h-3.5" />}
                  onClick={() => openTakeOrderForTable(selectedTable)}
                >
                  Take Order on Table {selectedTable.table_number}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  className="text-xs"
                  onClick={async () => {
                    const targets = tableOrders.filter(
                      (o) =>
                        o.status === 'READY' ||
                        (o.status as string) === 'READY_FOR_HANDOVER' ||
                        o.status === 'PICKED_UP'
                    );
                    for (const o of targets) {
                      await handleMarkServed(o.id);
                    }
                    if (targets.length === 0) {
                      setActionFeedback({
                        type: 'success',
                        message: `No pending ready orders on Table ${selectedTable.table_number}. Use "Fix Status" above to adjust any order.`,
                      });
                    }
                  }}
                >
                  Mark Food Delivered
                </Button>

                {selectedTable.status === 'OCCUPIED' && (
                  <Button
                    size="sm"
                    variant="orange"
                    className="text-xs font-bold"
                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    onClick={() => {
                      handleCompleteTableService(selectedTable.id);
                      setActionFeedback({
                        type: 'success',
                        message: `Service completed for Table ${selectedTable.table_number}. Table moved to CLEANING.`,
                      });
                    }}
                  >
                    Complete Service (Move to Cleaning)
                  </Button>
                )}

                {selectedTable.status === 'CLEANING' && (
                  <>
                    <Button
                      size="sm"
                      variant="success"
                      className="text-xs font-bold"
                      leftIcon={<Brush className="w-3.5 h-3.5" />}
                      onClick={() => {
                        handleMarkTableCleanedAction(selectedTable.id);
                        setActionFeedback({
                          type: 'success',
                          message: `Table ${selectedTable.table_number} is now Cleaned & Available for new guests.`,
                        });
                      }}
                    >
                      Confirm Cleaned & Ready (Available)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs border-amber-700 text-amber-300 hover:bg-amber-950/40"
                      leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                      onClick={() => {
                        handleUpdateTableStatus(selectedTable.id, 'OCCUPIED');
                        setActionFeedback({
                          type: 'success',
                          message: `Table ${selectedTable.table_number} reverted to OCCUPIED.`,
                        });
                      }}
                    >
                      Undo: Revert to Occupied
                    </Button>
                  </>
                )}

                {selectedTable.status !== 'OCCUPIED' && selectedTable.status !== 'CLEANING' && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs border-purple-800 text-purple-300 hover:bg-purple-950/60"
                      leftIcon={<Brush className="w-3 h-3" />}
                      onClick={() => {
                        handleMarkTableCleanedAction(selectedTable.id);
                        setActionFeedback({
                          type: 'success',
                          message: `Table ${selectedTable.table_number} is now marked Available.`,
                        });
                      }}
                    >
                      Reset to Available
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs border-amber-700 text-amber-300 hover:bg-amber-950/40"
                      leftIcon={<RotateCcw className="w-3 h-3" />}
                      onClick={() => {
                        handleUpdateTableStatus(selectedTable.id, 'OCCUPIED');
                        setActionFeedback({
                          type: 'success',
                          message: `Table ${selectedTable.table_number} set to OCCUPIED.`,
                        });
                      }}
                    >
                      Set Table Occupied
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Sound & Voice Alert Settings Modal */}
      <Modal
        isOpen={isAlertSettingsOpen}
        onClose={() => setIsAlertSettingsOpen(false)}
        title={
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-amber-400" />
            <span>Sound Alert & Voice Settings</span>
          </div>
        }
        maxWidth="lg"
      >
        <div className="space-y-5 text-sm">
          {/* Sound Notification Alert Section */}
          <div className="bg-slate-900/80 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {isMuted ? (
                  <VolumeX className="w-5 h-5 text-red-400" />
                ) : (
                  <Volume2 className="w-5 h-5 text-green-400" />
                )}
                <div>
                  <h4 className="font-bold text-white text-sm">Instant Sound Chime</h4>
                  <p className="text-xs text-slate-400">Harmonic dual-tone alert on new waiter calls</p>
                </div>
              </div>
              <button
                onClick={handleToggleSound}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  isMuted
                    ? 'bg-red-500/20 text-red-300 border border-red-500/30 hover:bg-red-500/30'
                    : 'bg-green-500/20 text-green-300 border border-green-500/30 hover:bg-green-500/30'
                }`}
              >
                {isMuted ? 'Muted (Click to Unmute)' : 'Active (Audible)'}
              </button>
            </div>

            <div>
              <div className="flex justify-between text-xs text-slate-300 mb-1 font-semibold">
                <span>Chime Volume</span>
                <span>{Math.round(soundVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min="0.1"
                max="1"
                step="0.05"
                value={soundVolume}
                disabled={isMuted}
                onChange={(e) => handleChangeVolume(parseFloat(e.target.value))}
                className="w-full accent-amber-500 bg-slate-800 h-2 rounded-lg cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <Button
                size="sm"
                variant="outline"
                className="text-xs border-amber-600/40 text-amber-300 hover:bg-amber-950/40"
                onClick={handleTestAlertSound}
              >
                <Bell className="w-3.5 h-3.5 mr-1" />
                Test Alert Sound
              </Button>
              {isMuted && (
                <span className="text-[11px] text-amber-400 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Visual alerts still active when muted
                </span>
              )}
            </div>
          </div>

          {/* Voice Announcement Section */}
          <div className="bg-slate-900/80 p-4 rounded-xl border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Mic className="w-5 h-5 text-indigo-400" />
                <div>
                  <h4 className="font-bold text-white text-sm">Spoken Voice Announcement</h4>
                  <p className="text-xs text-slate-400">Natural SpeechSynthesis identifying exact table number</p>
                </div>
              </div>
              <button
                onClick={handleToggleVoice}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  voiceSettings.voice_enabled
                    ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700 hover:text-white'
                }`}
              >
                {voiceSettings.voice_enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            {voiceSettings.voice_enabled && (
              <>
                {/* Language Selection */}
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Announcement Language
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleChangeLanguage('hi')}
                      className={`p-2 rounded-lg text-xs font-bold text-center border transition-all ${
                        voiceSettings.language === 'hi'
                          ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                          : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      हिंदी (Hindi)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeLanguage('en')}
                      className={`p-2 rounded-lg text-xs font-bold text-center border transition-all ${
                        voiceSettings.language === 'en'
                          ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                          : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      English
                    </button>
                  </div>
                </div>

                {/* Speech Rate Slider */}
                <div>
                  <div className="flex justify-between text-xs text-slate-300 mb-1 font-semibold">
                    <span>Speech Rate (Pacing)</span>
                    <span>{voiceSettings.speech_rate || 1.0}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.7"
                    max="1.4"
                    step="0.05"
                    value={voiceSettings.speech_rate || 1.0}
                    onChange={(e) => handleChangeSpeechRate(parseFloat(e.target.value))}
                    className="w-full accent-indigo-500 bg-slate-800 h-2 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Numerical Table Identification Note */}
                <div className="p-2.5 rounded-lg bg-indigo-950/40 border border-indigo-800/40 text-[11px] text-indigo-200">
                  <span className="font-bold">Natural Table Pronunciation:</span> Table prefixes are automatically cleaned (e.g. "Table Number 10") so the voice engine announces clearly in natural numerals.
                </div>

                {/* Test Voice Button */}
                <div className="pt-1 flex items-center justify-between">
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs border-indigo-600/40 text-indigo-300 hover:bg-indigo-950/40"
                    onClick={handleTestVoice}
                  >
                    <Mic className="w-3.5 h-3.5 mr-1" />
                    Test Voice Announcement
                  </Button>
                </div>
              </>
            )}
          </div>

          <div className="pt-2 flex justify-end">
            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsAlertSettingsOpen(false)}
            >
              Done & Save
            </Button>
          </div>
        </div>
      </Modal>

      {/* Order Full Details Modal for Waiter (Module 4) */}
      <Modal
        isOpen={Boolean(selectedOrderForModal)}
        onClose={() => setSelectedOrderForModal(null)}
        title={
          selectedOrderForModal
            ? `Order #${selectedOrderForModal.order_number} • Table ${selectedOrderForModal.table?.table_number || (selectedOrderForModal as any).table_number || 'T-00'}`
            : 'Order Details'
        }
        description="Customer order details & special instructions"
      >
        {selectedOrderForModal && (
          <div className="space-y-4 text-xs">
            <div className="p-3 bg-slate-900 rounded-xl border border-slate-800 flex justify-between items-center">
              <div>
                <span className="text-slate-400 block text-[10px]">Order Time:</span>
                <strong className="text-white">{formatDateTime(selectedOrderForModal.created_at)}</strong>
              </div>
              <OrderStatusBadge status={selectedOrderForModal.status} />
            </div>

            {selectedOrderForModal.special_notes && (
              <div className="p-2.5 bg-amber-950/40 border border-amber-800/40 rounded-xl text-amber-200">
                <span className="font-bold text-amber-400">Order Note: </span>
                {selectedOrderForModal.special_notes}
              </div>
            )}

            <div className="space-y-2 border border-slate-800 rounded-xl divide-y divide-slate-800 p-3 bg-slate-950">
              {selectedOrderForModal.items.map((it) => (
                <div key={it.id} className="py-2 first:pt-0 last:pb-0">
                  <div className="flex justify-between items-start">
                    <p className="font-bold text-white text-xs">
                      <span className="text-brand-orange font-extrabold mr-1.5">{it.quantity}x</span>
                      {it.item_name}
                    </p>
                    <span className="font-mono text-slate-300 font-semibold">{formatCurrency(it.total_price)}</span>
                  </div>
                  {it.addons && it.addons.length > 0 && (
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      + {it.addons.map((a) => `${a.addon_name} (${formatCurrency(a.unit_price)})`).join(', ')}
                    </p>
                  )}
                  {it.special_instructions && (
                    <p className="text-[10px] text-amber-300/90 italic mt-0.5">
                      Note: {it.special_instructions}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-between items-center p-3 bg-slate-900 rounded-xl border border-slate-800 text-sm font-extrabold">
              <span className="text-slate-300">Total Amount:</span>
              <span className="text-green-400 font-mono">{formatCurrency(selectedOrderForModal.total_amount)}</span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                className="text-xs"
                onClick={() => setSelectedOrderForModal(null)}
              >
                Close
              </Button>
              <Button
                variant="orange"
                className="text-xs font-bold"
                onClick={() => {
                  handleAcknowledgeOrder(selectedOrderForModal.id);
                  setSelectedOrderForModal(null);
                }}
              >
                Acknowledge Order
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reject Pending QR Order Modal */}
      <Modal
        isOpen={Boolean(rejectingOrder)}
        onClose={() => setRejectingOrder(null)}
        title={rejectingOrder ? `Reject QR Order ${rejectingOrder.order_number}` : 'Reject Order'}
        description="Rejected orders never reach the Kitchen. Provide a brief reason for the customer."
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="block font-bold text-slate-300 mb-1.5">Rejection Reason (required)</label>
            <select
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-white text-xs mb-2"
            >
              <option value="Guest not at table / unconfirmed order">Guest not at table / unconfirmed order</option>
              <option value="Item temporarily unavailable in kitchen">Item temporarily unavailable in kitchen</option>
              <option value="Duplicate order request from same table">Duplicate order request from same table</option>
              <option value="Guest asked waiter to cancel request">Guest asked waiter to cancel request</option>
            </select>
            <input
              type="text"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Or type custom reason..."
              className="w-full p-2.5 bg-slate-900 border border-slate-700 rounded-xl text-white text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setRejectingOrder(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={rejectionReason.trim().length < 3 || Boolean(confirmBusyId)}
              onClick={handleConfirmRejectPendingOrder}
            >
              Confirm Rejection
            </Button>
          </div>
        </div>
      </Modal>
    </StaffLayout>
  );
};
