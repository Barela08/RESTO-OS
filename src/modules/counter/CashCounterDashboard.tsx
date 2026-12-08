import React, { useState, useEffect, useRef, useMemo } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { audioService } from '../../services/audioService';
import { voiceAnnouncementService } from '../../services/voiceAnnouncementService';
import { useAuthStore } from '../../store/authStore';
import { notificationEventService } from '../../services/firebase/notificationEventService';
import {
  Order,
  Payment,
  Invoice,
  RepeatScanRequest,
  PaymentVerificationRequest,
  LoyaltyReward,
  Customer,
  RestaurantTable,
  TableStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  KitchenTicket,
} from '../../types';
import {
  extractOnlineOrderId,
  isOnlineWebsiteOrderPayload,
  formatOrderTargetLabel,
  parseOnlineOrderTableTag,
} from '../../utils/orderSource';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime, formatTime, formatDate } from '../../utils/date';
import { StaffLayout } from '../../components/layout/StaffLayout';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { PaymentStatusBadge, OrderStatusBadge, TableStatusBadge } from '../../components/ui/Badge';
import { PrintableInvoice } from '../../components/common/PrintableInvoice';
import { StaffProfilePanel } from '../../components/common/StaffProfilePanel';
import { TableDetailModal } from '../../components/common/TableDetailModal';
import { WebsiteBookingsAndOrdersPanel } from '../../components/common/WebsiteBookingsAndOrdersPanel';
import { CounterCustomersAndStampsPanel } from '../../components/common/CounterCustomersAndStampsPanel';
import { CouponManagerPanel } from '../../components/common/CouponManagerPanel';
import { PDFInvoiceService } from '../../services/pdfService';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { OnlineOrder, TableReservation } from '../../types/website';
import {
  Armchair,
  BellRing,
  Cake,
  Copy,
  CreditCard,
  Banknote,
  Receipt,
  QrCode,
  CheckCircle2,
  AlertTriangle,
  Printer,
  Clock,
  Search,
  Check,
  X,
  FileText,
  ShieldCheck,
  Gift,
  Sparkles,
  Tag,
  Users,
  Calendar,
  Eye,
  UtensilsCrossed,
  ChefHat,
  Flame,
  ArrowRight,
  ShoppingBag,
  ShieldAlert,
  UserCheck,
  Pencil,
  Trash2,
  RotateCcw,
  Globe,
  Phone,
  MapPin,
  Download,
  History,
  User,
} from 'lucide-react';

export const CashCounterDashboard: React.FC = () => {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [kitchenTickets, setKitchenTickets] = useState<KitchenTicket[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [repeatScanRequests, setRepeatScanRequests] = useState<RepeatScanRequest[]>([]);
  const [verificationRequests, setVerificationRequests] = useState<PaymentVerificationRequest[]>([]);
  const [selectedDetailTable, setSelectedDetailTable] = useState<RestaurantTable | null>(null);
  const [counterWorkspaceTab, setCounterWorkspaceTab] = useState<
    'POS' | 'CUSTOMERS_LOYALTY' | 'COUPONS' | 'WEBSITE_ORDERS' | 'HISTORY' | 'PROFILE'
  >('POS');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'INVOICES' | 'ORDERS' | 'PAYMENTS' | 'UPI'>('ALL');
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyDate, setHistoryDate] = useState<string>('');
  const [customersCount, setCustomersCount] = useState<number>(() => dbAdapter.getCustomers().length);
  const [liveWebsiteOnlineOrders, setLiveWebsiteOnlineOrders] = useState<OnlineOrder[]>([]);
  const [liveWebsiteReservations, setLiveWebsiteReservations] = useState<TableReservation[]>([]);
  const [liveWebsiteAlertBanner, setLiveWebsiteAlertBanner] = useState<{
    id: string;
    kind: 'ONLINE_ORDER' | 'TABLE_BOOKING';
    title: string;
    subtitle: string;
    code: string;
  } | null>(null);
  const [websiteActionBusyId, setWebsiteActionBusyId] = useState<string | null>(null);
  const [copiedWebsiteUtrId, setCopiedWebsiteUtrId] = useState<string | null>(null);
  const [onlineDispatchBusyId, setOnlineDispatchBusyId] = useState<string | null>(null);

  // Table Collection Summary Filter State
  const [collectionDate, setCollectionDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [tableSearchQuery, setTableSearchQuery] = useState<string>('');

  // Cash Confirmation Modal State
  const [confirmingPayment, setConfirmingPayment] = useState<Payment | null>(null);
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [cashNotes, setCashNotes] = useState<string>('');
  const [cashConfirmSubmitting, setCashConfirmSubmitting] = useState<boolean>(false);
  const [cashModalError, setCashModalError] = useState<string | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<{ invoice: Invoice; stampAwarded: boolean } | null>(null);

  // UPI Rejection Modal State
  const [rejectingUpiReq, setRejectingUpiReq] = useState<PaymentVerificationRequest | null>(null);
  const [upiRejectionReason, setUpiRejectionReason] = useState<string>('UTR not found in merchant bank account statement.');

  // Reward Redemption Tool State
  const [rewardCodeInput, setRewardCodeInput] = useState<string>('');
  const [verifiedRewardData, setVerifiedRewardData] = useState<{
    valid: boolean;
    reward?: LoyaltyReward;
    customer?: Customer;
    message: string;
  } | null>(null);
  const [rewardRedemptionSuccess, setRewardRedemptionSuccess] = useState<string | null>(null);

  // Invoice Preview Modal
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [selectedInvoiceOrder, setSelectedInvoiceOrder] = useState<Order | null>(null);
  const [selectedInvoiceOnlineOrder, setSelectedInvoiceOnlineOrder] = useState<OnlineOrder | null>(null);

  // Live Order Register State (Module 5)
  const [selectedOrderForDetail, setSelectedOrderForDetail] = useState<Order | null>(null);
  const [orderRegisterFilter, setOrderRegisterFilter] = useState<'ALL' | 'NEW' | 'PREPARING' | 'READY' | 'UNPAID' | 'PAID'>('ALL');
  const [orderRegisterSearch, setOrderRegisterSearch] = useState<string>('');
  const [registerLimit, setRegisterLimit] = useState<number>(30);
  const [invoicesLimit, setInvoicesLimit] = useState<number>(10);
  const [counterFeedback, setCounterFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Pending QR Order Escalation & Flexible Partial Settlement State
  const [waiterRoster, setWaiterRoster] = useState(() => dbAdapter.getWaiterAvailabilityRoster());
  const [assignWaiterMap, setAssignWaiterMap] = useState<Record<string, string>>({});
  const [rejectingPendingOrder, setRejectingPendingOrder] = useState<Order | null>(null);
  const [pendingOrderRejectReason, setPendingOrderRejectReason] = useState<string>('Guest did not confirm table order at counter');
  const [settlementOrder, setSettlementOrder] = useState<Order | null>(null);
  const [settlementMethod, setSettlementMethod] = useState<'CASH' | 'UPI' | 'CARD'>('CASH');
  const [settlementAmount, setSettlementAmount] = useState<number>(0);
  const [settlementCashTendered, setSettlementCashTendered] = useState<number>(0);
  const [settlementRef, setSettlementRef] = useState<string>('');
  const [settlementCloseSession, setSettlementCloseSession] = useState<boolean>(true);
  const [settlementIdempotencyKey, setSettlementIdempotencyKey] = useState<string>('');
  const [settlementSubmitting, setSettlementSubmitting] = useState<boolean>(false);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [settlementReceipt, setSettlementReceipt] = useState<{
    invoice: Invoice;
    paymentStatus: string;
    balanceDue: number;
  } | null>(null);

  // Transaction Edit / Fix & Delete state
  const [paymentsLimit, setPaymentsLimit] = useState<number>(15);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editOrderStatus, setEditOrderStatus] = useState<OrderStatus>('PLACED');
  const [editOrderPaymentStatus, setEditOrderPaymentStatus] = useState<'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED'>('UNPAID');
  const [editOrderCustomerName, setEditOrderCustomerName] = useState<string>('');
  const [editOrderCustomerPhone, setEditOrderCustomerPhone] = useState<string>('');
  const [editOrderNotes, setEditOrderNotes] = useState<string>('');
  const [editOrderBusy, setEditOrderBusy] = useState<boolean>(false);

  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [editPayAmount, setEditPayAmount] = useState<number>(0);
  const [editPayMethod, setEditPayMethod] = useState<PaymentMethod>('CASH');
  const [editPayStatus, setEditPayStatus] = useState<'PAID' | 'PENDING' | 'PARTIALLY_PAID' | 'REFUNDED' | 'FAILED'>('PAID');
  const [editPayRef, setEditPayRef] = useState<string>('');
  const [editPayBusy, setEditPayBusy] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'ORDER' | 'PAYMENT' | 'INVOICE' | 'UPI';
    id: string;
    label: string;
    detail?: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState<boolean>(false);

  const { currentProfile } = useAuthStore();
  const activeCounterId = currentProfile?.staff_id || currentProfile?.id || 'st-ctr-1';
  const restaurant = dbAdapter.getRestaurant();
  const restaurantId = currentProfile?.restaurant_id || restaurant?.id || 'rest-001-main';

  const notifiedCounterOrderIdsRef = useRef<Set<string>>(new Set());
  const notifiedCounterOnlineReadyRef = useRef<Set<string>>(new Set());
  const isInitialCounterMountRef = useRef<boolean>(true);
  const seenWebsiteOnlineOrderIdsRef = useRef<Set<string>>(new Set());
  const seenWebsiteReservationIdsRef = useRef<Set<string>>(new Set());
  const initialWebsiteOrdersLoadedRef = useRef<boolean>(false);
  const initialWebsiteReservationsLoadedRef = useRef<boolean>(false);

  useEffect(() => {
    const updateData = () => {
      const currentOrders = [...dbAdapter.getOrders()];
      const currentTickets = [...dbAdapter.getKitchenTickets()];
      setPayments([...dbAdapter.getPayments()]);
      setOrders(currentOrders);
      setKitchenTickets(currentTickets);
      setInvoices([...dbAdapter.getInvoices()]);
      setTables([...dbAdapter.getTables()]);
      setRepeatScanRequests([...dbAdapter.getRepeatScanRequests()]);
      setVerificationRequests([...dbAdapter.getPaymentVerificationRequests()]);
      setWaiterRoster(dbAdapter.getWaiterAvailabilityRoster());
      setCustomersCount(dbAdapter.getCustomers().length);

      if (isInitialCounterMountRef.current) {
        currentOrders.forEach((o) => notifiedCounterOrderIdsRef.current.add(o.id));
        currentTickets.forEach((t) => {
          const linked = t.order || currentOrders.find((o) => o.id === t.order_id);
          if (
            isOnlineWebsiteOrderPayload({
              order_id: t.order_id,
              table_number: t.table_number,
              order_source: linked?.order_source,
            }) &&
            (t.status === 'READY' ||
              t.status === 'READY_FOR_HANDOVER' ||
              t.status === 'HANDED_OVER' ||
              t.status === 'PICKED_UP')
          ) {
            notifiedCounterOnlineReadyRef.current.add(t.id);
          }
        });
        isInitialCounterMountRef.current = false;
      } else {
        const freshOrders = currentOrders.filter((o) => !notifiedCounterOrderIdsRef.current.has(o.id));
        freshOrders.forEach((o) => {
          notifiedCounterOrderIdsRef.current.add(o.id);
          const dedupKey = `evt_NEW_ORDER_${o.id}`;
          if (voiceAnnouncementService.hasAnnounced(dedupKey)) return;
          voiceAnnouncementService.markAnnounced(dedupKey);
          const currentVoice = dbAdapter.getVoiceSettings();
          if (currentVoice.sound_enabled !== false) {
            audioService.playCounterChime();
          }
          voiceAnnouncementService.processNotificationEvent(
            {
              id: `ev-ctr-${o.id}`,
              restaurant_id: o.restaurant_id,
              event_type: 'NEW_ORDER',
              reference_id: o.id,
              event_payload: {
                table_number: o.table?.table_number || o.table_id,
                order_id: o.id,
                order_source: o.order_source,
                fulfillment_type: o.fulfillment_type,
                notify_counter: true,
              },
              created_at: new Date().toISOString(),
            },
            { ...currentVoice, sound_enabled: false },
            'counter'
          );
        });

        const freshOnlineHandovers = currentTickets.filter((t) => {
          const linked = t.order || currentOrders.find((o) => o.id === t.order_id);
          return (
            isOnlineWebsiteOrderPayload({
              order_id: t.order_id,
              table_number: t.table_number,
              order_source: linked?.order_source,
            }) &&
            (t.status === 'READY' ||
              t.status === 'READY_FOR_HANDOVER' ||
              t.status === 'HANDED_OVER' ||
              t.status === 'PICKED_UP') &&
            !notifiedCounterOnlineReadyRef.current.has(t.id)
          );
        });
        freshOnlineHandovers.forEach((t) => {
          notifiedCounterOnlineReadyRef.current.add(t.id);
          const dedupKey = `evt_ONLINE_HANDOVER_${t.order_id}`;
          if (voiceAnnouncementService.hasAnnounced(dedupKey)) return;
          voiceAnnouncementService.markAnnounced(dedupKey);
          const linked = t.order || currentOrders.find((o) => o.id === t.order_id);
          const parsedTag = parseOnlineOrderTableTag(t.table_number);
          const currentVoice = dbAdapter.getVoiceSettings();
          if (currentVoice.sound_enabled !== false) {
            audioService.playCounterChime();
          }
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([200, 100, 200]);
          }
          voiceAnnouncementService.processNotificationEvent(
            {
              id: `ev-ctr-handover-${t.order_id}-${Date.now()}`,
              restaurant_id: t.restaurant_id,
              event_type: 'ORDER_READY',
              reference_id: t.order_id,
              event_payload: {
                order_id: t.order_id,
                table_number: t.table_number,
                order_source: 'ONLINE_WEBSITE',
                fulfillment_type: linked?.fulfillment_type || parsedTag.fulfillmentType || undefined,
                notify_counter: true,
                customer_name: linked?.customer_name,
              },
              created_at: new Date().toISOString(),
            },
            { ...currentVoice, sound_enabled: false },
            'counter'
          );
        });
      }
    };
    updateData();
    const unsubLocal = dbAdapter.subscribe(updateData);

    const unsubWebsiteOrders = websiteRepository.subscribeToOnlineOrders(restaurantId, (onlineOrders) => {
      setLiveWebsiteOnlineOrders(onlineOrders);
      if (!initialWebsiteOrdersLoadedRef.current) {
        onlineOrders.forEach((o) => seenWebsiteOnlineOrderIdsRef.current.add(o.orderId));
        initialWebsiteOrdersLoadedRef.current = true;
      } else {
        const freshPending = onlineOrders.filter(
          (o) => o.status === 'PENDING_VERIFICATION' && !seenWebsiteOnlineOrderIdsRef.current.has(o.orderId)
        );
        onlineOrders.forEach((o) => seenWebsiteOnlineOrderIdsRef.current.add(o.orderId));
        freshPending.forEach((ord) => {
          const dedupKey = `evt_ONLINE_ORDER_${ord.orderId}`;
          if (voiceAnnouncementService.hasAnnounced(dedupKey)) return;
          voiceAnnouncementService.markAnnounced(dedupKey);
          const currentVoice = dbAdapter.getVoiceSettings();
          if (currentVoice.sound_enabled !== false) {
            audioService.playCounterChime();
          }
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([200, 100, 200]);
          }
          voiceAnnouncementService.processNotificationEvent(
            {
              id: `ev-ctr-online-${ord.orderId}`,
              restaurant_id: ord.restaurantId,
              event_type: 'ONLINE_ORDER',
              reference_id: ord.orderId,
              event_payload: {
                order_id: ord.orderId,
                order_code: ord.orderCode,
                order_source: 'ONLINE_WEBSITE',
                fulfillment_type: ord.fulfillmentType,
                amount: ord.totalAmount,
                payment_method: ord.paymentMethod,
                payment_reference: ord.paymentReference,
                customer_name: ord.customerName,
                notify_counter: true,
              },
              created_at: new Date().toISOString(),
            },
            { ...currentVoice, sound_enabled: false },
            'counter'
          );
          setLiveWebsiteAlertBanner({
            id: ord.orderId,
            kind: 'ONLINE_ORDER',
            code: ord.orderCode,
            title: `New Online ${ord.fulfillmentType === 'PICKUP' ? 'Pickup' : 'Delivery'} Order • ${ord.orderCode}`,
            subtitle: `${ord.customerName} (${ord.mobileNumber}) • ${formatCurrency(ord.totalAmount)} paid via ${ord.paymentMethod} (UTR: ${ord.paymentReference})`,
          });
        });
      }
    });

    const unsubWebsiteReservations = websiteRepository.subscribeToReservations(restaurantId, (reservations) => {
      setLiveWebsiteReservations(reservations);
      if (!initialWebsiteReservationsLoadedRef.current) {
        reservations.forEach((r) => seenWebsiteReservationIdsRef.current.add(r.reservationId));
        initialWebsiteReservationsLoadedRef.current = true;
      } else {
        const freshPendingRes = reservations.filter(
          (r) => r.status === 'PENDING' && !seenWebsiteReservationIdsRef.current.has(r.reservationId)
        );
        reservations.forEach((r) => seenWebsiteReservationIdsRef.current.add(r.reservationId));
        freshPendingRes.forEach((resv) => {
          const dedupKey = `evt_TABLE_BOOKING_${resv.reservationId}`;
          if (voiceAnnouncementService.hasAnnounced(dedupKey)) return;
          voiceAnnouncementService.markAnnounced(dedupKey);
          const currentVoice = dbAdapter.getVoiceSettings();
          if (currentVoice.sound_enabled !== false) {
            audioService.playCounterChime();
          }
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([200, 100, 200]);
          }
          voiceAnnouncementService.processNotificationEvent(
            {
              id: `ev-ctr-booking-${resv.reservationId}`,
              restaurant_id: resv.restaurantId,
              event_type: 'TABLE_BOOKING',
              reference_id: resv.reservationId,
              event_payload: {
                reservation_id: resv.reservationId,
                reservation_code: resv.reservationCode,
                guest_name: resv.fullName,
                guest_count: resv.guestCount,
                reservation_date: resv.reservationDate,
                reservation_time: resv.reservationTime,
                occasion: resv.occasion || '',
                preferred_table: resv.preferredTableNumber || '',
                notify_counter: true,
              },
              created_at: new Date().toISOString(),
            },
            { ...currentVoice, sound_enabled: false },
            'counter'
          );
          setLiveWebsiteAlertBanner({
            id: resv.reservationId,
            kind: 'TABLE_BOOKING',
            code: resv.reservationCode,
            title: `New Table Booking Request • ${resv.reservationCode}`,
            subtitle: `${resv.fullName} • ${resv.guestCount} guests on ${resv.reservationDate} at ${resv.reservationTime}${resv.occasion ? ` (${resv.occasion})` : ''}${resv.preferredTableNumber ? ` • Table ${resv.preferredTableNumber}` : ''}`,
          });
        });
      }
    });

    const routingInterval = setInterval(() => {
      dbAdapter.processPendingOrderRoutingTick();
    }, 5000);

    return () => {
      unsubLocal();
      unsubWebsiteOrders();
      unsubWebsiteReservations();
      clearInterval(routingInterval);
    };
  }, [restaurantId]);

  const handleTableStatusChange = (tableId: string, status: TableStatus) => {
    dbAdapter.updateTable(tableId, { status });
    setSelectedDetailTable((prev) => (prev && prev.id === tableId ? { ...prev, status } : prev));
  };

  const tableSummaries = useMemo(() => {
    void orders;
    void payments;
    void invoices;
    void tables;
    return dbAdapter.getTableDailyCollectionSummary(collectionDate).filter((s) => {
      if (!tableSearchQuery.trim()) return true;
      return s.tableNumber.toLowerCase().includes(tableSearchQuery.toLowerCase());
    });
  }, [collectionDate, tableSearchQuery, orders, payments, invoices, tables]);

  const tableByIdMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);

  const activeSessionByTableId = useMemo(() => {
    void tables;
    void orders;
    const map = new Map<string, ReturnType<typeof dbAdapter.getSessions>[number]>();
    dbAdapter.getSessions().forEach((s) => {
      if (s.status === 'ACTIVE' && !map.has(s.table_id)) {
        map.set(s.table_id, s);
      }
    });
    return map;
  }, [tables, orders]);

  const activeOrdersBySessionId = useMemo(() => {
    const map = new Map<string, Order[]>();
    orders.forEach((o) => {
      if (o.status === 'CANCELLED' || o.status === 'REJECTED' || !o.table_session_id) return;
      const list = map.get(o.table_session_id) || [];
      list.push(o);
      map.set(o.table_session_id, list);
    });
    return map;
  }, [orders]);

  const {
    pendingCashPayments,
    totalCashCollected,
    totalOnlineCollected,
    totalPendingAmount,
  } = useMemo(() => {
    const pendingCash: Payment[] = [];
    let cashTotal = 0;
    let onlineTotal = 0;
    let pendingTotal = 0;
    const paidOrderOrSessionKeys = new Set<string>();

    payments.forEach((p) => {
      if (p.payment_method === 'CASH' && p.payment_status === 'PENDING') {
        pendingCash.push(p);
        pendingTotal += p.amount;
      } else if (p.payment_status === 'PAID') {
        if (p.order_id) paidOrderOrSessionKeys.add(p.order_id);
        if (p.table_session_id) paidOrderOrSessionKeys.add(p.table_session_id);
        if (p.payment_method === 'CASH') cashTotal += p.amount;
        else if (
          p.payment_method === 'UPI' ||
          p.payment_method === 'RAZORPAY' ||
          p.payment_method === 'CARD' ||
          p.payment_method === 'ONLINE'
        ) {
          onlineTotal += p.amount;
        }
      }
    });

    // Include paid online website orders that may not yet have a separate payment doc in Firestore
    orders.forEach((o) => {
      if (
        isOnlineWebsiteOrderPayload(o) &&
        o.payment_status === 'PAID' &&
        !['CANCELLED', 'REJECTED', 'EXPIRED'].includes(o.status) &&
        !paidOrderOrSessionKeys.has(o.id) &&
        (!o.table_session_id || !paidOrderOrSessionKeys.has(o.table_session_id))
      ) {
        onlineTotal += Number(o.paid_amount || o.total_amount || 0);
      }
    });

    return {
      pendingCashPayments: pendingCash,
      totalCashCollected: cashTotal,
      totalOnlineCollected: onlineTotal,
      totalPendingAmount: pendingTotal,
    };
  }, [payments, orders]);

  const pendingUpiVerifications = useMemo(
    () => verificationRequests.filter((r) => r.status === 'PENDING'),
    [verificationRequests]
  );

  const pendingRepeatScans = useMemo(
    () => repeatScanRequests.filter((r) => r.status === 'PENDING'),
    [repeatScanRequests]
  );

  const pendingConfirmOrders = useMemo(
    () => orders.filter((o) => o.status === 'PENDING_CONFIRMATION'),
    [orders]
  );

  const readyOnlineWebsiteTickets = useMemo(
    () =>
      kitchenTickets.filter((t) => {
        const linked = t.order || orders.find((o) => o.id === t.order_id);
        return (
          isOnlineWebsiteOrderPayload({
            order_id: t.order_id,
            table_number: t.table_number,
            order_source: linked?.order_source,
          }) &&
          (t.status === 'READY' ||
            t.status === 'READY_FOR_HANDOVER' ||
            t.status === 'HANDED_OVER' ||
            t.status === 'PICKED_UP')
        );
      }),
    [kitchenTickets, orders]
  );

  const pendingWebsiteOnlineOrders = useMemo(
    () => liveWebsiteOnlineOrders.filter((o) => o.status === 'PENDING_VERIFICATION'),
    [liveWebsiteOnlineOrders]
  );

  const pendingWebsiteReservations = useMemo(
    () => liveWebsiteReservations.filter((r) => r.status === 'PENDING'),
    [liveWebsiteReservations]
  );

  const pendingWebsiteCount = useMemo(() => {
    const activeOrders = liveWebsiteOnlineOrders.filter(
      (o) =>
        o.status === 'PENDING_VERIFICATION' ||
        o.status === 'CONFIRMED' ||
        o.status === 'PREPARING' ||
        o.status === 'OUT_FOR_DELIVERY'
    ).length;
    return activeOrders + pendingWebsiteReservations.length;
  }, [liveWebsiteOnlineOrders, pendingWebsiteReservations]);

  const handleCopyWebsiteUtr = (orderId: string, ref: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && ref) {
      navigator.clipboard.writeText(ref).catch(() => {});
    }
    setCopiedWebsiteUtrId(orderId);
    setTimeout(() => setCopiedWebsiteUtrId(null), 1800);
  };

  const handleConfirmOnlineOrderAtCounter = async (order: OnlineOrder) => {
    setWebsiteActionBusyId(order.orderId);
    setCounterFeedback(null);
    try {
      await websiteRepository.updateOnlineOrderStatus(
        order.orderId,
        'CONFIRMED',
        `Payment UTR verified & dispatched to Kitchen by ${currentProfile?.full_name || 'Cash Counter'}`
      );
      setCounterFeedback({
        type: 'success',
        message: `Online order ${order.orderCode} payment verified & sent to Kitchen!`,
      });
      if (liveWebsiteAlertBanner?.id === order.orderId) {
        setLiveWebsiteAlertBanner(null);
      }
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not confirm online order.',
      });
    } finally {
      setWebsiteActionBusyId(null);
    }
  };

  const handleCancelOnlineOrderAtCounter = async (order: OnlineOrder) => {
    setWebsiteActionBusyId(order.orderId);
    setCounterFeedback(null);
    try {
      await websiteRepository.updateOnlineOrderStatus(
        order.orderId,
        'CANCELLED',
        `Cancelled by ${currentProfile?.full_name || 'Cash Counter'}`
      );
      setCounterFeedback({
        type: 'success',
        message: `Online order ${order.orderCode} cancelled.`,
      });
      if (liveWebsiteAlertBanner?.id === order.orderId) {
        setLiveWebsiteAlertBanner(null);
      }
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not cancel online order.',
      });
    } finally {
      setWebsiteActionBusyId(null);
    }
  };

  const handleConfirmReservationAtCounter = async (resv: TableReservation) => {
    setWebsiteActionBusyId(resv.reservationId);
    setCounterFeedback(null);
    try {
      await websiteRepository.updateReservationStatus(
        resv.reservationId,
        'CONFIRMED',
        `Table confirmed by ${currentProfile?.full_name || 'Cash Counter'}`,
        currentProfile?.full_name || 'Cash Counter'
      );
      setCounterFeedback({
        type: 'success',
        message: `Table booking ${resv.reservationCode} (${resv.fullName}) confirmed!`,
      });
      if (liveWebsiteAlertBanner?.id === resv.reservationId) {
        setLiveWebsiteAlertBanner(null);
      }
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not confirm table booking.',
      });
    } finally {
      setWebsiteActionBusyId(null);
    }
  };

  const handleRejectReservationAtCounter = async (resv: TableReservation) => {
    setWebsiteActionBusyId(resv.reservationId);
    setCounterFeedback(null);
    try {
      await websiteRepository.updateReservationStatus(
        resv.reservationId,
        'REJECTED',
        `Rejected at counter by ${currentProfile?.full_name || 'Cash Counter'}`,
        currentProfile?.full_name || 'Cash Counter'
      );
      setCounterFeedback({
        type: 'success',
        message: `Table booking ${resv.reservationCode} marked as rejected.`,
      });
      if (liveWebsiteAlertBanner?.id === resv.reservationId) {
        setLiveWebsiteAlertBanner(null);
      }
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not reject table booking.',
      });
    } finally {
      setWebsiteActionBusyId(null);
    }
  };

  const handleCompleteOnlineHandoverAtCounter = async (ticket: KitchenTicket) => {
    setOnlineDispatchBusyId(ticket.id);
    setCounterFeedback(null);
    const linked = ticket.order || orders.find((o) => o.id === ticket.order_id);
    const parsedTag = parseOnlineOrderTableTag(ticket.table_number);
    try {
      await dbAdapter.updateKitchenTicketStatusAsync(ticket.id, 'SERVED');
      setCounterFeedback({
        type: 'success',
        message: `Online order ${formatOrderTargetLabel({
          order_id: ticket.order_id,
          table_number: ticket.table_number,
          order_source: linked?.order_source || 'ONLINE_WEBSITE',
          fulfillment_type: linked?.fulfillment_type || parsedTag.fulfillmentType || undefined,
        })} marked as completed & dispatched.`,
      });
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update online handover status.',
      });
    } finally {
      setOnlineDispatchBusyId(null);
    }
  };

  // 5 Real-Time Status Counters for Cash Counter Live Order Register (single-pass O(N))
  const {
    liveNewOrdersCount,
    livePreparingOrdersCount,
    liveReadyOrdersCount,
    livePendingBillsCount,
    livePaidBillsCount,
  } = useMemo(() => {
    let newCount = 0;
    let prepCount = 0;
    let readyCount = 0;
    let pendingBills = 0;
    let paidBills = 0;
    orders.forEach((o) => {
      if (o.status === 'REJECTED' || o.status === 'EXPIRED' || o.status === 'CANCELLED') return;
      if (o.status === 'PLACED' || o.status === 'NEW' || o.status === 'PENDING_CONFIRMATION') newCount++;
      else if (o.status === 'ACCEPTED' || o.status === 'PREPARING') prepCount++;
      else if (o.status === 'READY' || o.status === 'READY_FOR_HANDOVER') readyCount++;
      if (
        o.status !== 'PENDING_CONFIRMATION' &&
        (o.payment_status === 'UNPAID' || o.payment_status === 'PARTIALLY_PAID' || o.payment_status === 'PENDING')
      ) {
        pendingBills++;
      } else if (o.payment_status === 'PAID') {
        paidBills++;
      }
    });
    return {
      liveNewOrdersCount: newCount,
      livePreparingOrdersCount: prepCount,
      liveReadyOrdersCount: readyCount,
      livePendingBillsCount: pendingBills,
      livePaidBillsCount: paidBills,
    };
  }, [orders]);

  const filteredRegisterOrders = useMemo(() => {
    const q = orderRegisterSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderRegisterFilter === 'NEW' && o.status !== 'PLACED' && o.status !== 'NEW' && o.status !== 'PENDING_CONFIRMATION') return false;
      if (orderRegisterFilter === 'PREPARING' && o.status !== 'ACCEPTED' && o.status !== 'PREPARING') return false;
      if (orderRegisterFilter === 'READY' && o.status !== 'READY' && o.status !== 'READY_FOR_HANDOVER') return false;
      if (
        orderRegisterFilter === 'UNPAID' &&
        (o.status === 'PENDING_CONFIRMATION' ||
          o.status === 'REJECTED' ||
          o.status === 'EXPIRED' ||
          o.status === 'CANCELLED' ||
          (o.payment_status !== 'UNPAID' &&
            o.payment_status !== 'PARTIALLY_PAID' &&
            o.payment_status !== 'PENDING'))
      ) {
        return false;
      }
      if (orderRegisterFilter === 'PAID' && o.payment_status !== 'PAID') return false;

      if (q) {
        const matchTable = (o.table?.table_number || (o as any).table_number || '').toLowerCase().includes(q);
        const matchOrderNum = (o.order_number || '').toLowerCase().includes(q);
        const matchId = (o.id || '').toLowerCase().includes(q);
        const matchCust = (o.customer_name || '').toLowerCase().includes(q);
        if (!matchTable && !matchOrderNum && !matchId && !matchCust) return false;
      }
      return true;
    });
  }, [orders, orderRegisterFilter, orderRegisterSearch]);

  const handleAcceptPendingOrderAtCounter = async (order: Order) => {
    try {
      await dbAdapter.confirmPendingOrderAsync(order.id, {
        staffId: activeCounterId,
        name: currentProfile?.full_name || 'Cashier Desk',
        role: currentProfile?.role_id || 'counter',
      });
      setCounterFeedback({
        type: 'success',
        message: `QR Order ${order.order_number} confirmed & sent to Kitchen.`,
      });
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not confirm QR order.',
      });
    }
  };

  const handleRejectPendingOrderAtCounter = async () => {
    if (!rejectingPendingOrder) return;
    const reason = pendingOrderRejectReason.trim();
    if (reason.length < 3) {
      setCounterFeedback({ type: 'error', message: 'Enter at least 3 characters for rejection reason.' });
      return;
    }
    try {
      await dbAdapter.rejectPendingOrderAsync(rejectingPendingOrder.id, reason, {
        staffId: activeCounterId,
        name: currentProfile?.full_name || 'Cashier Desk',
        role: currentProfile?.role_id || 'counter',
      });
      setCounterFeedback({
        type: 'success',
        message: `QR Order ${rejectingPendingOrder.order_number} rejected (never sent to Kitchen).`,
      });
      setRejectingPendingOrder(null);
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to reject QR order.',
      });
    }
  };

  const handleManualAssignWaiter = (orderId: string) => {
    const chosenWaiterId = assignWaiterMap[orderId];
    if (!chosenWaiterId) return;
    try {
      dbAdapter.manualAssignPendingOrder(orderId, chosenWaiterId, {
        staffId: activeCounterId,
        name: currentProfile?.full_name || 'Cashier Desk',
        role: currentProfile?.role_id || 'counter',
      });
      setCounterFeedback({ type: 'success', message: 'Order assigned to selected waiter.' });
    } catch (err: unknown) {
      setCounterFeedback({ type: 'error', message: (err as Error).message || 'Failed to assign waiter.' });
    }
  };

  const handleCollectCashForOrder = async (order: Order) => {
    if (order.status === 'PENDING_CONFIRMATION') {
      setCounterFeedback({
        type: 'error',
        message: 'Confirm this QR order first before billing at the counter.',
      });
      return;
    }
    const breakdown = dbAdapter.getOrderPaymentBreakdown(order.table_session_id, order.id);
    if (breakdown.balanceDue <= 0.01) {
      setCounterFeedback({
        type: 'error',
        message: 'Bill is already fully paid. Duplicate payment is blocked.',
      });
      return;
    }
    setSelectedOrderForDetail(null);
    setSettlementError(null);
    setSettlementOrder(order);
    setSettlementMethod(
      order.preferred_payment_mode === 'UPI_AT_COUNTER' || order.preferred_payment_mode === 'ONLINE_PREPAID'
        ? 'UPI'
        : 'CASH'
    );
    setSettlementAmount(breakdown.balanceDue);
    setSettlementCashTendered(Math.ceil(breakdown.balanceDue));
    setSettlementRef('');
    setSettlementCloseSession(
      !['PLACED', 'NEW', 'ACCEPTED', 'PREPARING', 'READY', 'READY_FOR_HANDOVER'].includes(order.status)
    );
    setSettlementIdempotencyKey(`ctr-${order.table_session_id || order.id}-${Date.now()}`);
    setSettlementReceipt(null);
  };

  const handleSubmitFlexibleSettlement = async () => {
    if (!settlementOrder || settlementSubmitting) return;
    setSettlementError(null);
    const breakdown = dbAdapter.getOrderPaymentBreakdown(settlementOrder.table_session_id, settlementOrder.id);
    if (breakdown.balanceDue <= 0.01) {
      const msg = 'Bill is already settled.';
      setSettlementError(msg);
      setCounterFeedback({ type: 'error', message: msg });
      return;
    }
    if (settlementAmount <= 0 || settlementAmount > breakdown.balanceDue + 0.01) {
      const msg = `Enter a payment between ₹1 and ${formatCurrency(breakdown.balanceDue)}.`;
      setSettlementError(msg);
      setCounterFeedback({ type: 'error', message: msg });
      return;
    }
    if (settlementMethod === 'CASH' && settlementCashTendered < settlementAmount) {
      const msg = 'Cash tendered is less than the payment amount.';
      setSettlementError(msg);
      setCounterFeedback({ type: 'error', message: msg });
      return;
    }

    setSettlementSubmitting(true);
    try {
      const res = await dbAdapter.recordOrderOrSessionPaymentAsync({
        restaurantId,
        tableSessionId: settlementOrder.table_session_id,
        orderId: settlementOrder.id,
        amount: settlementAmount,
        paymentMethod: settlementMethod,
        staffId: activeCounterId,
        staffName: currentProfile?.full_name || 'Cashier Desk',
        cashReceivedAmount: settlementMethod === 'CASH' ? settlementCashTendered : undefined,
        transactionRef: settlementRef.trim() || undefined,
        idempotencyKey: settlementIdempotencyKey,
        closeSessionOnFullSettlement: settlementCloseSession,
      });
      audioService.playCounterChime();
      setSettlementReceipt({
        invoice: res.invoice,
        paymentStatus: res.paymentStatus,
        balanceDue: res.balanceDue,
      });
      setCounterFeedback({
        type: 'success',
        message:
          res.paymentStatus === 'PAID'
            ? `Full payment confirmed! Invoice #${res.invoice.invoice_number} updated.`
            : `Partial payment of ${formatCurrency(settlementAmount)} recorded. Balance remaining: ${formatCurrency(res.balanceDue)}.`,
      });
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Unable to record counter payment.';
      setSettlementError(msg);
      setCounterFeedback({
        type: 'error',
        message: msg,
      });
    } finally {
      setSettlementSubmitting(false);
    }
  };

  // ------------------------------------------------------------------
  // Cash Handlers
  // ------------------------------------------------------------------
  const handleOpenCashModal = (pay: Payment) => {
    setConfirmingPayment(pay);
    setCashReceived(Math.ceil(pay.amount));
    setCashNotes('');
    setCashModalError(null);
    setConfirmedResult(null);
  };

  const handleConfirmCashCollection = async () => {
    if (!confirmingPayment || cashConfirmSubmitting) return;
    setCashModalError(null);
    if (cashReceived < confirmingPayment.amount) {
      const msg = 'Received cash amount is less than the bill total.';
      setCashModalError(msg);
      setCounterFeedback({ type: 'error', message: msg });
      return;
    }

    setCashConfirmSubmitting(true);
    try {
      const result = await dbAdapter.confirmPaymentAsync({
        restaurantId,
        paymentId: confirmingPayment.id,
        staffId: activeCounterId,
        cashReceivedAmount: cashReceived,
      });

      if (confirmingPayment.order_id) {
        notificationEventService.acknowledgeEvent(`evt_NEW_ORDER_${confirmingPayment.order_id}`, activeCounterId).catch(() => {});
      }
      audioService.playCounterChime();
      setConfirmedResult(result);
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to confirm cash payment.';
      setCashModalError(msg);
      setCounterFeedback({
        type: 'error',
        message: msg,
      });
    } finally {
      setCashConfirmSubmitting(false);
    }
  };

  // ------------------------------------------------------------------
  // UPI QR Handlers (Module 2.4 & 2.5)
  // ------------------------------------------------------------------
  const handleApproveUpi = async (reqId: string) => {
    try {
      const result = await dbAdapter.approveUpiPaymentAsync(reqId, activeCounterId);
      audioService.playCounterChime();
      setCounterFeedback({
        type: 'success',
        message: `Payment Approved! Invoice #${result.invoice.invoice_number} generated.`,
      });
      setSelectedInvoice(result.invoice);
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to approve UPI payment.',
      });
    }
  };

  const handleRejectUpi = async () => {
    if (!rejectingUpiReq) return;
    try {
      await dbAdapter.rejectUpiPaymentAsync(rejectingUpiReq.id, activeCounterId, upiRejectionReason);
      setRejectingUpiReq(null);
      setCounterFeedback({ type: 'success', message: 'UPI payment request has been rejected.' });
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to reject payment.',
      });
    }
  };

  // ------------------------------------------------------------------
  // Reward Redemption Tool Handlers (Module 4.3)
  // ------------------------------------------------------------------
  const handleVerifyRewardCode = () => {
    if (!rewardCodeInput.trim()) return;
    const res = dbAdapter.verifyRewardCode(rewardCodeInput.trim());
    setVerifiedRewardData(res);
    setRewardRedemptionSuccess(null);
  };

  const handleConfirmRedeemReward = () => {
    if (!rewardCodeInput.trim()) return;
    try {
      const res = dbAdapter.redeemRewardCode({
        redemptionCode: rewardCodeInput.trim(),
        staffId: activeCounterId,
      });
      setRewardRedemptionSuccess(`Reward "${res.reward.title}" redeemed successfully for customer!`);
      setVerifiedRewardData(null);
      setRewardCodeInput('');
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to redeem reward.',
      });
    }
  };

  const handleRepeatScanDecision = async (
    reqId: string,
    decision: 'APPROVED_CONTINUE' | 'APPROVED_NEW' | 'REJECTED'
  ) => {
    try {
      await dbAdapter.handleRepeatScanApprovalAsync(reqId, decision, activeCounterId);
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to record repeat-scan decision.',
      });
    }
  };

  const getBillContextForOrder = (ord: Order) => {
    const extractedId = extractOnlineOrderId(ord.id);
    const linkedOnline =
      liveWebsiteOnlineOrders.find(
        (lo) =>
          (extractedId && lo.orderId === extractedId) ||
          (ord.order_number && lo.orderCode === ord.order_number)
      ) || undefined;
    const inv = dbAdapter.ensureInvoiceForOrder(ord, linkedOnline, activeCounterId);
    return { inv, linkedOnline };
  };

  const getBillContextForInvoice = (inv: Invoice) => {
    const order = orders.find(
      (o) =>
        (inv.order_id && o.id === inv.order_id) ||
        o.table_session_id === inv.table_session_id
    );
    const onlineOrder = liveWebsiteOnlineOrders.find(
      (lo) =>
        (inv.order_id && extractOnlineOrderId(inv.order_id) === lo.orderId) ||
        `sess-web-${lo.orderId}` === inv.table_session_id
    );
    return { order, onlineOrder };
  };

  const handleOpenBillForOrder = (ord: Order) => {
    const { inv, linkedOnline } = getBillContextForOrder(ord);
    setSelectedOrderForDetail(null);
    setSelectedInvoiceOrder(ord);
    setSelectedInvoiceOnlineOrder(linkedOnline || null);
    setSelectedInvoice(inv);
  };

  const handleOneClickPrintOrder = (ord: Order) => {
    const { inv, linkedOnline } = getBillContextForOrder(ord);
    PDFInvoiceService.printInvoice(inv, restaurant, ord, linkedOnline);
  };

  const handleOneClickDownloadOrder = (ord: Order) => {
    const { inv, linkedOnline } = getBillContextForOrder(ord);
    void PDFInvoiceService.generateInvoicePDF(inv, restaurant, ord, linkedOnline);
  };

  const handleOneClickPrintInvoice = (inv: Invoice) => {
    const { order, onlineOrder } = getBillContextForInvoice(inv);
    PDFInvoiceService.printInvoice(inv, restaurant, order, onlineOrder);
  };

  const handleOneClickDownloadInvoice = (inv: Invoice) => {
    const { order, onlineOrder } = getBillContextForInvoice(inv);
    void PDFInvoiceService.generateInvoicePDF(inv, restaurant, order, onlineOrder);
  };

  const historyInvoices = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (historyDate && !(inv.issued_at || '').startsWith(historyDate)) return false;
      if (!q) return true;
      return (
        inv.invoice_number.toLowerCase().includes(q) ||
        (inv.customer_name || '').toLowerCase().includes(q) ||
        (inv.payment_method || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, historySearch, historyDate]);

  const historyOrders = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return orders.filter((ord) => {
      const isHistorical =
        ord.payment_status === 'PAID' ||
        ['SERVED', 'COMPLETED', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(ord.status);
      if (!isHistorical) return false;
      if (historyDate && !(ord.created_at || '').startsWith(historyDate)) return false;
      if (!q) return true;
      return (
        (ord.order_number || '').toLowerCase().includes(q) ||
        (ord.customer_name || '').toLowerCase().includes(q) ||
        (ord.table?.table_number || (ord as any).table_number || '').toLowerCase().includes(q)
      );
    });
  }, [orders, historySearch, historyDate]);

  const historyPayments = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return payments.filter((pay) => {
      if (historyDate && !(pay.created_at || '').startsWith(historyDate)) return false;
      if (!q) return true;
      const tbl = tableByIdMap.get(pay.table_id);
      return (
        (pay.transaction_ref || '').toLowerCase().includes(q) ||
        (pay.payment_method || '').toLowerCase().includes(q) ||
        (pay.payment_status || '').toLowerCase().includes(q) ||
        (tbl?.table_number || '').toLowerCase().includes(q)
      );
    });
  }, [payments, historySearch, historyDate, tableByIdMap]);

  const historyUpiLogs = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return verificationRequests.filter((req) => {
      if (req.status === 'PENDING') return false;
      if (historyDate && !(req.submitted_at || '').startsWith(historyDate)) return false;
      if (!q) return true;
      return (
        (req.order_number || '').toLowerCase().includes(q) ||
        (req.transaction_reference || '').toLowerCase().includes(q) ||
        (req.customer_name || '').toLowerCase().includes(q) ||
        (req.table_number || '').toLowerCase().includes(q)
      );
    });
  }, [verificationRequests, historySearch, historyDate]);

  // ------------------------------------------------------------------
  // Transaction Correction (Edit/Fix) & Permanent Delete Handlers
  // ------------------------------------------------------------------
  const openEditOrderModal = (ord: Order) => {
    setEditingOrder(ord);
    setEditOrderStatus(ord.status);
    const normalizedOrderPay: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED' =
      ord.payment_status === 'PARTIALLY_PAID' ||
      ord.payment_status === 'PAID' ||
      ord.payment_status === 'REFUNDED'
        ? ord.payment_status
        : 'UNPAID';
    setEditOrderPaymentStatus(normalizedOrderPay);
    setEditOrderCustomerName(ord.customer_name || '');
    setEditOrderCustomerPhone(ord.customer_phone || '');
    setEditOrderNotes(ord.special_notes || '');
  };

  const handleSaveEditOrder = async () => {
    if (!editingOrder) return;
    setEditOrderBusy(true);
    setCounterFeedback(null);
    try {
      await dbAdapter.editOrderTransactionAsync(editingOrder.id, {
        status: editOrderStatus,
        payment_status: editOrderPaymentStatus,
        customer_name: editOrderCustomerName.trim() || undefined,
        customer_phone: editOrderCustomerPhone.trim() || undefined,
        special_notes: editOrderNotes.trim(),
      });
      setCounterFeedback({
        type: 'success',
        message: `Order ${editingOrder.order_number} updated successfully.`,
      });
      if (selectedOrderForDetail?.id === editingOrder.id) {
        setSelectedOrderForDetail(null);
      }
      setEditingOrder(null);
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update order.',
      });
    } finally {
      setEditOrderBusy(false);
    }
  };

  const openEditPaymentModal = (pay: Payment) => {
    setEditingPayment(pay);
    setEditPayAmount(pay.amount);
    setEditPayMethod(pay.payment_method);
    const normalizedPayStatus: 'PAID' | 'PENDING' | 'PARTIALLY_PAID' | 'REFUNDED' | 'FAILED' =
      pay.payment_status === 'PENDING' ||
      pay.payment_status === 'PARTIALLY_PAID' ||
      pay.payment_status === 'REFUNDED' ||
      pay.payment_status === 'FAILED'
        ? pay.payment_status
        : 'PAID';
    setEditPayStatus(normalizedPayStatus);
    setEditPayRef(pay.transaction_ref || pay.notes || '');
  };

  const handleSaveEditPayment = async () => {
    if (!editingPayment) return;
    if (editPayAmount <= 0) {
      setCounterFeedback({ type: 'error', message: 'Payment amount must be greater than zero.' });
      return;
    }
    setEditPayBusy(true);
    setCounterFeedback(null);
    try {
      await dbAdapter.updatePaymentTransactionAsync(editingPayment.id, {
        amount: editPayAmount,
        payment_method: editPayMethod,
        payment_status: editPayStatus,
        transaction_ref: editPayRef.trim() || undefined,
      });
      setCounterFeedback({
        type: 'success',
        message: 'Payment transaction corrected and order balances recalculated.',
      });
      setEditingPayment(null);
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update payment transaction.',
      });
    } finally {
      setEditPayBusy(false);
    }
  };

  const handleRevertUpiToPending = async (reqId: string) => {
    setCounterFeedback(null);
    try {
      await dbAdapter.updateUpiVerificationStatusAsync({
        requestId: reqId,
        status: 'PENDING',
        staffId: activeCounterId,
        staffName: currentProfile?.full_name || 'Cash Counter',
      });
      setCounterFeedback({
        type: 'success',
        message: 'UPI verification request reverted to PENDING for re-review.',
      });
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not revert UPI verification request.',
      });
    }
  };

  const handleConfirmDeleteTarget = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setCounterFeedback(null);
    try {
      if (deleteTarget.kind === 'ORDER') {
        await dbAdapter.deleteOrderTransactionAsync(deleteTarget.id);
        if (selectedOrderForDetail?.id === deleteTarget.id) {
          setSelectedOrderForDetail(null);
        }
      } else if (deleteTarget.kind === 'PAYMENT') {
        await dbAdapter.deletePaymentTransactionAsync(deleteTarget.id);
      } else if (deleteTarget.kind === 'INVOICE') {
        await dbAdapter.deleteInvoiceTransactionAsync(deleteTarget.id);
      } else if (deleteTarget.kind === 'UPI') {
        await dbAdapter.deleteUpiVerificationAsync(deleteTarget.id);
      }
      setCounterFeedback({
        type: 'success',
        message: `${deleteTarget.label} deleted permanently.`,
      });
      setDeleteTarget(null);
    } catch (err: unknown) {
      setCounterFeedback({
        type: 'error',
        message: (err as Error).message || `Could not delete ${deleteTarget.label}.`,
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <StaffLayout
      title="Cash Counter & Front Desk POS"
      subtitle="Bill Settlement, Manual UPI Verification, Cash Desk & Reward Redemption"
      activeRole="counter"
      onProfileClick={() => setCounterWorkspaceTab('PROFILE')}
    >
      <div className="space-y-6">
        {counterFeedback && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
              counterFeedback.type === 'error'
                ? 'bg-red-950/60 border-red-700/60 text-red-200'
                : 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
            }`}
          >
            <span>{counterFeedback.message}</span>
            <button
              onClick={() => setCounterFeedback(null)}
              className="text-[11px] opacity-80 hover:opacity-100 underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Real-Time Incoming Website Online Order / Booking Alert Banner */}
        {liveWebsiteAlertBanner && (
          <div
            role="status"
            className={`px-4 py-3.5 rounded-2xl border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg ${
              liveWebsiteAlertBanner.kind === 'ONLINE_ORDER'
                ? 'bg-emerald-950/75 border-emerald-400/70 text-emerald-100'
                : 'bg-purple-950/75 border-purple-400/70 text-purple-100'
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-white/10 shrink-0 mt-0.5">
                <BellRing className="w-5 h-5 text-amber-300 animate-bounce" />
              </div>
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-amber-300">
                  {liveWebsiteAlertBanner.title}
                </p>
                <p className="text-xs mt-0.5 text-slate-200">
                  {liveWebsiteAlertBanner.subtitle}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="orange"
                onClick={() => {
                  setCounterWorkspaceTab('POS');
                  setLiveWebsiteAlertBanner(null);
                }}
              >
                Review &amp; Verify Now
              </Button>
              <button
                type="button"
                onClick={() => setLiveWebsiteAlertBanner(null)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Cash Counter Top Workspace Switcher */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
          <button
            type="button"
            onClick={() => setCounterWorkspaceTab('POS')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
              counterWorkspaceTab === 'POS'
                ? 'bg-brand-orange text-white shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>POS & Live Orders</span>
            {pendingConfirmOrders.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                {pendingConfirmOrders.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCounterWorkspaceTab('CUSTOMERS_LOYALTY')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
              counterWorkspaceTab === 'CUSTOMERS_LOYALTY'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Customers & Loyalty Stamps ({customersCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setCounterWorkspaceTab('COUPONS')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
              counterWorkspaceTab === 'COUPONS'
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Coupons & Promos</span>
          </button>

          <button
            type="button"
            onClick={() => setCounterWorkspaceTab('WEBSITE_ORDERS')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
              counterWorkspaceTab === 'WEBSITE_ORDERS'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Website Bookings & Online Orders</span>
            {pendingWebsiteCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                {pendingWebsiteCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCounterWorkspaceTab('HISTORY')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
              counterWorkspaceTab === 'HISTORY'
                ? 'bg-sky-500 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>History ({invoices.length + payments.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setCounterWorkspaceTab('PROFILE')}
            className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
              counterWorkspaceTab === 'PROFILE'
                ? 'bg-slate-100 text-slate-950 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>My Profile</span>
          </button>
        </div>

        {counterWorkspaceTab === 'CUSTOMERS_LOYALTY' && (
          <CounterCustomersAndStampsPanel
            staffId={activeCounterId}
            staffName={currentProfile?.full_name || 'Cash Counter'}
          />
        )}

        {counterWorkspaceTab === 'COUPONS' && (
          <CouponManagerPanel
            theme="dark"
            actorName={currentProfile?.full_name || 'Cash Counter'}
            actorRole={currentProfile?.role_id || 'counter'}
          />
        )}

        {counterWorkspaceTab === 'WEBSITE_ORDERS' && (
          <WebsiteBookingsAndOrdersPanel theme="dark" />
        )}

        {counterWorkspaceTab === 'HISTORY' && (
          <div className="space-y-5">
            <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                    <History className="w-4 h-4 text-sky-400" />
                    Cashier Billing &amp; Settlement History
                  </h3>
                  <p className="text-xs text-slate-400">
                    Complete searchable archive of tax invoices, settled/completed orders, payments, and UPI verifications
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <input
                      type="date"
                      value={historyDate}
                      onChange={(e) => setHistoryDate(e.target.value)}
                      className="bg-transparent text-xs text-white focus:outline-none"
                    />
                    {historyDate && (
                      <button
                        type="button"
                        onClick={() => setHistoryDate('')}
                        className="text-[10px] text-slate-400 hover:text-white underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      placeholder="Search invoice, order, UTR, guest..."
                      className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 w-56"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { id: 'ALL', label: `All Records` },
                    { id: 'INVOICES', label: `Bills & Invoices (${historyInvoices.length})` },
                    { id: 'ORDERS', label: `Order History (${historyOrders.length})` },
                    { id: 'PAYMENTS', label: `Payment Ledger (${historyPayments.length})` },
                    { id: 'UPI', label: `UPI Verifications (${historyUpiLogs.length})` },
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setHistoryFilter(sub.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      historyFilter === sub.id
                        ? 'bg-sky-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
            </div>

            {(historyFilter === 'ALL' || historyFilter === 'INVOICES') && (
              <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-3">
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-brand-purple">
                  Tax Invoice History ({historyInvoices.length})
                </h4>
                {historyInvoices.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No invoices match the current filter.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2 px-3">Invoice No</th>
                          <th className="py-2 px-3">Customer</th>
                          <th className="py-2 px-3">Method</th>
                          <th className="py-2 px-3 text-right">Amount</th>
                          <th className="py-2 px-3">Issued</th>
                          <th className="py-2 px-3 text-right">1-Click Print &amp; PDF</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {historyInvoices.slice(0, 50).map((inv) => (
                          <tr key={inv.id} className="hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-mono font-bold text-brand-purple">{inv.invoice_number}</td>
                            <td className="py-2.5 px-3 text-slate-200">{inv.customer_name || 'Walk-in Guest'}</td>
                            <td className="py-2.5 px-3 font-semibold text-emerald-400">{inv.payment_method}</td>
                            <td className="py-2.5 px-3 text-right font-mono font-extrabold text-white">
                              {formatCurrency(inv.total_amount)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-400 font-mono">{formatDateTime(inv.issued_at)}</td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  size="sm"
                                  variant="primary"
                                  className="text-xs py-1 px-2"
                                  leftIcon={<Printer className="w-3 h-3" />}
                                  onClick={() => handleOneClickPrintInvoice(inv)}
                                >
                                  Print
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="text-xs py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                                  leftIcon={<Download className="w-3 h-3" />}
                                  onClick={() => handleOneClickDownloadInvoice(inv)}
                                >
                                  PDF
                                </Button>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="text-xs py-1 px-2"
                                  leftIcon={<Eye className="w-3 h-3" />}
                                  onClick={() => {
                                    const ctx = getBillContextForInvoice(inv);
                                    setSelectedInvoiceOrder(ctx.order || null);
                                    setSelectedInvoiceOnlineOrder(ctx.onlineOrder || null);
                                    setSelectedInvoice(inv);
                                  }}
                                >
                                  View
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {(historyFilter === 'ALL' || historyFilter === 'ORDERS') && (
              <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-3">
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-amber-400">
                  Completed &amp; Paid Orders History ({historyOrders.length})
                </h4>
                {historyOrders.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No historical orders match the current filter.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2 px-3">Order #</th>
                          <th className="py-2 px-3">Target</th>
                          <th className="py-2 px-3">Customer</th>
                          <th className="py-2 px-3 text-right">Total</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3">Time</th>
                          <th className="py-2 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {historyOrders.slice(0, 50).map((ord) => (
                          <tr key={ord.id} className="hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-mono font-bold text-amber-300">{ord.order_number}</td>
                            <td className="py-2.5 px-3 text-slate-200 font-semibold">
                              {formatOrderTargetLabel({
                                order_id: ord.id,
                                table_number: ord.table?.table_number || (ord as any).table_number,
                                order_source: ord.order_source,
                                fulfillment_type: ord.fulfillment_type,
                              })}
                            </td>
                            <td className="py-2.5 px-3 text-slate-300">{ord.customer_name || 'Walk-in Guest'}</td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-white">
                              {formatCurrency(ord.total_amount)}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                <OrderStatusBadge status={ord.status} />
                                <PaymentStatusBadge status={ord.payment_status || 'UNPAID'} />
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-slate-400 font-mono">{formatDateTime(ord.created_at)}</td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {ord.status !== 'CANCELLED' && ord.status !== 'REJECTED' && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      className="text-xs py-1 px-2"
                                      leftIcon={<Printer className="w-3 h-3" />}
                                      onClick={() => handleOneClickPrintOrder(ord)}
                                    >
                                      Print
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="text-xs py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                                      leftIcon={<Download className="w-3 h-3" />}
                                      onClick={() => handleOneClickDownloadOrder(ord)}
                                    >
                                      PDF
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="text-xs py-1 px-2"
                                  leftIcon={<Eye className="w-3 h-3" />}
                                  onClick={() => setSelectedOrderForDetail(ord)}
                                >
                                  Inspect
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {(historyFilter === 'ALL' || historyFilter === 'PAYMENTS') && (
              <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-3">
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-emerald-400">
                  Payment Transaction History ({historyPayments.length})
                </h4>
                {historyPayments.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No payment transactions match the current filter.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-2 px-3">Date &amp; Time</th>
                          <th className="py-2 px-3">Table</th>
                          <th className="py-2 px-3">Method</th>
                          <th className="py-2 px-3">Ref / UTR</th>
                          <th className="py-2 px-3 text-right">Amount</th>
                          <th className="py-2 px-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {historyPayments.slice(0, 50).map((pay) => {
                          const tbl = tableByIdMap.get(pay.table_id);
                          return (
                            <tr key={pay.id} className="hover:bg-slate-800/40">
                              <td className="py-2 px-3 font-mono text-slate-400">{formatDateTime(pay.created_at)}</td>
                              <td className="py-2 px-3 font-semibold text-white">
                                {tbl ? `Table ${tbl.table_number}` : pay.table_session_id.substring(0, 10)}
                              </td>
                              <td className="py-2 px-3 font-bold text-amber-300">{pay.payment_method}</td>
                              <td className="py-2 px-3 font-mono text-slate-400">{pay.transaction_ref || pay.notes || '—'}</td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-white">
                                {formatCurrency(pay.amount)}
                              </td>
                              <td className="py-2 px-3 text-center">
                                <PaymentStatusBadge status={pay.payment_status} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {(historyFilter === 'ALL' || historyFilter === 'UPI') && (
              <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-3">
                <h4 className="font-extrabold text-xs uppercase tracking-wider text-indigo-400">
                  UPI Verification History ({historyUpiLogs.length})
                </h4>
                {historyUpiLogs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">No processed UPI verifications match the current filter.</p>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {historyUpiLogs.slice(0, 40).map((req) => (
                      <div key={req.id} className="py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white">Table {req.table_number}</span>
                          <span className="font-mono text-slate-400">{req.order_number}</span>
                          <span className="font-mono text-amber-300">{req.transaction_reference}</span>
                          <span className="font-bold text-emerald-400">{formatCurrency(req.submitted_amount)}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              req.status === 'APPROVED'
                                ? 'bg-emerald-900/50 text-emerald-300'
                                : 'bg-red-900/50 text-red-300'
                            }`}
                          >
                            {req.status}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">{formatDateTime(req.submitted_at)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {counterWorkspaceTab === 'PROFILE' && (
          <StaffProfilePanel
            role="counter"
            profile={currentProfile}
            restaurant={restaurant}
            stationLabel="Front Desk Billing & Cash Counter"
            stats={[
              {
                label: 'Cash Register',
                value: formatCurrency(totalCashCollected),
                sublabel: `${pendingCashPayments.length} pending cash bills`,
                accentClass: 'text-emerald-400',
              },
              {
                label: 'Online / UPI Verified',
                value: formatCurrency(totalOnlineCollected),
                sublabel: `${pendingUpiVerifications.length} pending UTR checks`,
                accentClass: 'text-brand-purple',
              },
              {
                label: 'Settled Invoices',
                value: invoices.length,
                sublabel: `${livePaidBillsCount} paid orders`,
                accentClass: 'text-amber-300',
              },
              {
                label: 'Total Orders',
                value: orders.length,
                sublabel: `${livePendingBillsCount} open unpaid bills`,
                accentClass: 'text-sky-400',
              },
            ]}
          />
        )}

        {counterWorkspaceTab === 'POS' && (
        <>
        {/* Metric Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-sm">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Cash Register</span>
            <p className="text-xl font-extrabold text-white mt-1">{formatCurrency(totalCashCollected)}</p>
            <span className="text-[10px] text-green-400 font-semibold">Physical Cash Handed</span>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-sm">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Online UPI Verified</span>
            <p className="text-xl font-extrabold text-white mt-1">{formatCurrency(totalOnlineCollected)}</p>
            <span className="text-[10px] text-brand-purple font-semibold">UTR Confirmed</span>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-sm">
            <span className="text-[11px] font-bold text-amber-400 uppercase tracking-wider">Pending UPI Requests</span>
            <p className="text-xl font-extrabold text-amber-400 mt-1">{pendingUpiVerifications.length}</p>
            <span className="text-[10px] text-amber-400 font-semibold">Requires Bank Verification</span>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-sm">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Repeat Scan Alerts</span>
            <p className="text-xl font-extrabold text-white mt-1">{pendingRepeatScans.length}</p>
            <span className="text-[10px] text-orange-400 font-semibold">Session Authorizations</span>
          </div>
        </div>

        {/* ============================================================== */}
        {/* INCOMING WEBSITE ONLINE ORDERS & TABLE BOOKINGS (LIVE DESK)    */}
        {/* ============================================================== */}
        {(pendingWebsiteOnlineOrders.length > 0 || pendingWebsiteReservations.length > 0) && (
          <div className="bg-slate-900 border-2 border-emerald-500/60 rounded-2xl p-4 sm:p-5 shadow-card space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <BellRing className="w-5 h-5 text-emerald-400 animate-pulse shrink-0" />
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                    Live Incoming Website Orders &amp; Bookings ({pendingWebsiteOnlineOrders.length + pendingWebsiteReservations.length})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Verify customer online payment UTR before sending to Kitchen, or confirm pending table bookings.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="text-xs border-slate-700 text-slate-200 hover:bg-slate-800 self-start sm:self-auto"
                onClick={() => setCounterWorkspaceTab('WEBSITE_ORDERS')}
              >
                Full Website Desk ({pendingWebsiteCount})
              </Button>
            </div>

            {/* Pending Online Orders with Full Payment Details */}
            {pendingWebsiteOnlineOrders.length > 0 && (
              <div className="space-y-2.5">
                <p className="text-[11px] font-black uppercase tracking-wider text-emerald-400">
                  Online Orders Awaiting Payment Verification ({pendingWebsiteOnlineOrders.length})
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {pendingWebsiteOnlineOrders.map((ord) => {
                    const isBusy = websiteActionBusyId === ord.orderId;
                    return (
                      <div
                        key={ord.orderId}
                        className="bg-slate-950/90 border border-emerald-500/40 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-black text-sm text-brand-orange">
                                {ord.orderCode}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                                {ord.fulfillmentType}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                VERIFY PAYMENT
                              </span>
                            </div>
                            <p className="text-xs font-bold text-white mt-1">
                              {ord.customerName} · <span className="font-mono text-slate-300">{ord.mobileNumber}</span>
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-lg font-black text-emerald-400">
                              {formatCurrency(ord.totalAmount)}
                            </p>
                            <p className="text-[10px] text-slate-400">{formatDateTime(ord.createdAt)}</p>
                          </div>
                        </div>

                        {/* Complete Payment Details Box */}
                        <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-300">
                              <CreditCard className="w-3.5 h-3.5" />
                              {ord.paymentMethod === 'UPI_QR'
                                ? 'UPI QR Payment'
                                : ord.paymentMethod === 'UPI_APP'
                                ? 'UPI App Transfer'
                                : 'Card / Bank Online'}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-bold">
                              {ord.paymentStatus}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 bg-slate-950 px-2.5 py-1.5 rounded-lg border border-slate-800">
                            <span className="text-[11px] text-slate-400">
                              UTR / Txn Ref:{' '}
                              <strong className="font-mono text-white">{ord.paymentReference || 'N/A'}</strong>
                            </span>
                            {ord.paymentReference && (
                              <button
                                type="button"
                                onClick={() => handleCopyWebsiteUtr(ord.orderId, ord.paymentReference)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-slate-200"
                              >
                                {copiedWebsiteUtrId === ord.orderId ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy UTR</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-4 gap-2 text-[11px] text-slate-400 pt-1">
                            <div>
                              <span className="block text-[10px]">Subtotal</span>
                              <span className="font-semibold text-slate-200">{formatCurrency(ord.subtotal)}</span>
                            </div>
                            <div>
                              <span className="block text-[10px]">Tax</span>
                              <span className="font-semibold text-slate-200">
                                {formatCurrency((ord.cgstAmount || 0) + (ord.sgstAmount || 0))}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px]">Delivery</span>
                              <span className="font-semibold text-slate-200">
                                {ord.deliveryFee > 0 ? formatCurrency(ord.deliveryFee) : 'FREE'}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[10px]">
                                {ord.discountAmount && ord.discountAmount > 0
                                  ? `Promo (${ord.couponCode || 'DISC'})`
                                  : 'Paid'}
                              </span>
                              <span className="font-bold text-emerald-400">
                                {ord.discountAmount && ord.discountAmount > 0
                                  ? `-${formatCurrency(ord.discountAmount)}`
                                  : formatCurrency(ord.totalAmount)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-300 flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-brand-orange shrink-0 mt-0.5" />
                          <span>
                            {ord.deliveryAddress}
                            {ord.landmark ? ` (${ord.landmark})` : ''}, {ord.city} - {ord.pincode}
                          </span>
                        </p>

                        <p className="text-[11px] text-slate-300 bg-slate-900/70 rounded-lg px-2.5 py-1.5 border border-slate-800">
                          {ord.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                        </p>

                        <div className="flex items-center gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="orange"
                            className="flex-1 text-xs font-extrabold"
                            isLoading={isBusy}
                            disabled={isBusy}
                            leftIcon={<Check className="w-3.5 h-3.5" />}
                            onClick={() => handleConfirmOnlineOrderAtCounter(ord)}
                          >
                            Verify Payment &amp; Send to Kitchen
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            className="text-xs"
                            disabled={isBusy}
                            onClick={() => handleCancelOnlineOrderAtCounter(ord)}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Pending Table Bookings with Celebration & Table Preferences */}
            {pendingWebsiteReservations.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-slate-800">
                <p className="text-[11px] font-black uppercase tracking-wider text-purple-400">
                  Pending Website Table Bookings ({pendingWebsiteReservations.length})
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {pendingWebsiteReservations.map((resv) => {
                    const isBusy = websiteActionBusyId === resv.reservationId;
                    return (
                      <div
                        key={resv.reservationId}
                        className="bg-slate-950/90 border border-purple-500/40 rounded-xl p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono font-black text-xs text-brand-orange">
                              {resv.reservationCode}
                            </span>
                            <p className="text-xs font-extrabold text-white mt-0.5">{resv.fullName}</p>
                            <p className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                              <Phone className="w-3 h-3" />
                              {resv.mobileNumber}
                            </p>
                          </div>
                          <div className="text-right text-[11px]">
                            <p className="font-bold text-purple-300">
                              {resv.reservationDate} · {resv.reservationTime}
                            </p>
                            <p className="text-slate-300 font-semibold">
                              {resv.guestCount} Guest{resv.guestCount === 1 ? '' : 's'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          {resv.preferredTableNumber && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold">
                              <Armchair className="w-3 h-3" />
                              Table {resv.preferredTableNumber}
                            </span>
                          )}
                          {resv.occasion && resv.occasion !== 'None' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-300 border border-pink-500/30 font-bold">
                              <Cake className="w-3 h-3" />
                              {resv.occasion}
                              {resv.honoreeName ? ` · ${resv.honoreeName}` : ''}
                            </span>
                          )}
                          {resv.celebrationDate && (
                            <span className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30 font-semibold">
                              Date: {resv.celebrationDate}
                            </span>
                          )}
                        </div>

                        {resv.specialRequest && (
                          <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                            {resv.specialRequest}
                          </p>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <Button
                            size="sm"
                            variant="success"
                            className="text-xs font-bold"
                            isLoading={isBusy}
                            disabled={isBusy}
                            leftIcon={<Check className="w-3.5 h-3.5" />}
                            onClick={() => handleConfirmReservationAtCounter(resv)}
                          >
                            Confirm Table
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            className="text-xs"
                            disabled={isBusy}
                            onClick={() => handleRejectReservationAtCounter(resv)}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ============================================================== */}
        {/* ONLINE WEBSITE ORDERS READY FOR COUNTER HANDOVER / DISPATCH    */}
        {/* ============================================================== */}
        {readyOnlineWebsiteTickets.length > 0 && (
          <div className="bg-indigo-950/50 border-2 border-indigo-500/60 rounded-2xl p-4 sm:p-5 shadow-card space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-indigo-500/30">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-indigo-300 animate-pulse shrink-0" />
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-indigo-200">
                    Online Website Handovers Ready ({readyOnlineWebsiteTickets.length})
                  </h3>
                  <p className="text-[11px] text-indigo-200/80">
                    Kitchen marked these online Delivery/Pickup orders ready. Hand over to rider or pickup customer.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="text-xs border-indigo-400/50 text-indigo-100 hover:bg-indigo-900/60 self-start sm:self-auto"
                onClick={() => setCounterWorkspaceTab('WEBSITE_ORDERS')}
              >
                Open Website Desk
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {readyOnlineWebsiteTickets.map((ticket) => {
                const linked = ticket.order || orders.find((o) => o.id === ticket.order_id);
                const parsedTag = parseOnlineOrderTableTag(ticket.table_number);
                const targetLabel = formatOrderTargetLabel({
                  order_id: ticket.order_id,
                  table_number: ticket.table_number,
                  order_source: linked?.order_source || 'ONLINE_WEBSITE',
                  fulfillment_type: linked?.fulfillment_type || parsedTag.fulfillmentType || undefined,
                });
                const isBusy = onlineDispatchBusyId === ticket.id;
                return (
                  <div
                    key={ticket.id}
                    className="bg-slate-900 rounded-xl p-3.5 border border-indigo-500/40 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-200 font-extrabold text-xs">
                        {targetLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-black uppercase">
                        {ticket.status === 'READY' || ticket.status === 'READY_FOR_HANDOVER'
                          ? 'Ready for Handover'
                          : 'Out / Handed Over'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs font-mono">
                      <strong className="text-white">
                        {linked?.order_number || parsedTag.orderCode || ticket.ticket_number}
                      </strong>
                      <span className="text-slate-300 truncate max-w-[140px]">
                        {linked?.customer_name || 'Online Guest'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 line-clamp-2">
                      {ticket.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ')}
                    </p>
                    <Button
                      size="sm"
                      variant="success"
                      className="w-full text-xs py-1.5 font-bold"
                      isLoading={isBusy}
                      disabled={isBusy}
                      leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                      onClick={() => handleCompleteOnlineHandoverAtCounter(ticket)}
                    >
                      Mark Completed / Delivered
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* PENDING & ESCALATED QR ORDER APPROVALS (COUNTER / OWNER DESK)  */}
        {/* ============================================================== */}
        {pendingConfirmOrders.length > 0 && (
          <div className="bg-amber-950/40 border-2 border-amber-500/60 rounded-2xl p-5 shadow-card space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-amber-500/30">
              <div className="flex items-center gap-2.5">
                <UserCheck className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-amber-300">
                    Pending & Escalated QR Order Approvals ({pendingConfirmOrders.length})
                  </h3>
                  <p className="text-[11px] text-amber-200/80">
                    Orders wait here until Waiter or Counter confirms. Escalated orders appear when waiters are busy/offline.
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono text-amber-200/70 bg-amber-900/40 px-2.5 py-1 rounded-lg">
                Spark timers tick while Waiter / Counter / Owner tabs stay open
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {pendingConfirmOrders.map((ord) => {
                const eligibleWaiters = waiterRoster.filter((w) => w.effectiveStatus === 'AVAILABLE');
                return (
                  <div
                    key={ord.id}
                    className={`bg-slate-900 rounded-xl p-4 space-y-2.5 border ${
                      ord.escalated_to_owner ? 'border-red-500/70' : 'border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-extrabold text-xs">
                        {formatOrderTargetLabel({
                          order_id: ord.id,
                          table_number: ord.table?.table_number || (ord as any).table_number,
                          order_source: ord.order_source,
                          fulfillment_type: ord.fulfillment_type,
                        })}
                      </span>
                      {ord.escalated_to_owner ? (
                        <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-black uppercase">
                          Escalated
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-slate-400">
                          Waiter: {ord.assigned_waiter_name || 'Unassigned'}
                        </span>
                      )}
                    </div>

                    {ord.risk_level && ord.risk_level !== 'NORMAL' && (
                      <div className="p-2 rounded-lg bg-red-950/50 border border-red-700/50 text-red-200 text-[10px] flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        <span>Risk Alert: {ord.risk_level}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between text-xs font-mono">
                      <strong className="text-white">{ord.order_number}</strong>
                      <strong className="text-green-400">{formatCurrency(ord.total_amount)}</strong>
                    </div>
                    <p className="text-[11px] text-slate-300 line-clamp-2">
                      {ord.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ')}
                    </p>

                    {/* Manual Waiter Reassignment */}
                    {waiterRoster.length > 0 && (
                      <div className="flex items-center gap-1.5 pt-1">
                        <select
                          value={assignWaiterMap[ord.id] || ''}
                          onChange={(e) =>
                            setAssignWaiterMap((prev) => ({ ...prev, [ord.id]: e.target.value }))
                          }
                          className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200"
                        >
                          <option value="">Assign to waiter...</option>
                          {waiterRoster.map((w) => (
                            <option key={w.staffId} value={w.staffId}>
                              {w.name} ({w.effectiveStatus} • {w.activePendingCount} pending)
                            </option>
                          ))}
                        </select>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="text-[11px] py-1 px-2"
                          disabled={!assignWaiterMap[ord.id] || eligibleWaiters.length === 0 && !assignWaiterMap[ord.id]}
                          onClick={() => handleManualAssignWaiter(ord.id)}
                        >
                          Assign
                        </Button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800">
                      <Button
                        size="sm"
                        variant="danger"
                        className="text-xs py-1"
                        onClick={() => {
                          setRejectingPendingOrder(ord);
                          setPendingOrderRejectReason('Rejected at counter desk');
                        }}
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="success"
                        className="text-xs py-1 font-bold"
                        onClick={() => handleAcceptPendingOrderAtCounter(ord)}
                      >
                        Accept
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* LIVE ORDER REGISTER & REAL-TIME DISPATCH DESK (MODULE 5)       */}
        {/* ============================================================== */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-800 gap-3">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-brand-orange animate-pulse" />
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white flex items-center gap-2">
                  Live Order Register ({orders.length})
                  <span className="w-2 h-2 rounded-full bg-green-400 animate-ping" />
                </h3>
                <p className="text-xs text-slate-400">
                  Authoritative multi-table real-time register • Click any order to inspect itemized pricing, taxes, and status history
                </p>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-auto">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Search table, order #..."
                value={orderRegisterSearch}
                onChange={(e) => setOrderRegisterSearch(e.target.value)}
                className="pl-8 pr-3 py-2 sm:py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-brand-orange w-full sm:w-56"
              />
            </div>
          </div>

          {/* 5 Real-Time Status Metric Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <button
              onClick={() => setOrderRegisterFilter(orderRegisterFilter === 'NEW' ? 'ALL' : 'NEW')}
              className={`p-3 rounded-xl border text-left transition-all ${
                orderRegisterFilter === 'NEW'
                  ? 'bg-amber-950/40 border-amber-500 ring-1 ring-amber-500'
                  : 'bg-slate-800/40 border-slate-700/60 hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-amber-400 uppercase tracking-wider">New Orders</span>
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              </div>
              <p className="text-xl font-black text-amber-300 mt-1">{liveNewOrdersCount}</p>
              <span className="text-[10px] text-slate-400">Incoming dispatch</span>
            </button>

            <button
              onClick={() => setOrderRegisterFilter(orderRegisterFilter === 'PREPARING' ? 'ALL' : 'PREPARING')}
              className={`p-3 rounded-xl border text-left transition-all ${
                orderRegisterFilter === 'PREPARING'
                  ? 'bg-orange-950/40 border-orange-500 ring-1 ring-orange-500'
                  : 'bg-slate-800/40 border-slate-700/60 hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-orange-400 uppercase tracking-wider">Preparing</span>
                <Flame className="w-3.5 h-3.5 text-orange-400 animate-pulse" />
              </div>
              <p className="text-xl font-black text-orange-300 mt-1">{livePreparingOrdersCount}</p>
              <span className="text-[10px] text-slate-400">Cooking in kitchen</span>
            </button>

            <button
              onClick={() => setOrderRegisterFilter(orderRegisterFilter === 'READY' ? 'ALL' : 'READY')}
              className={`p-3 rounded-xl border text-left transition-all ${
                orderRegisterFilter === 'READY'
                  ? 'bg-green-950/40 border-green-500 ring-1 ring-green-500'
                  : 'bg-slate-800/40 border-slate-700/60 hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-green-400 uppercase tracking-wider">Ready at Pass</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-green-400" />
              </div>
              <p className="text-xl font-black text-green-300 mt-1">{liveReadyOrdersCount}</p>
              <span className="text-[10px] text-slate-400">Ready for pickup</span>
            </button>

            <button
              onClick={() => setOrderRegisterFilter(orderRegisterFilter === 'UNPAID' ? 'ALL' : 'UNPAID')}
              className={`p-3 rounded-xl border text-left transition-all ${
                orderRegisterFilter === 'UNPAID'
                  ? 'bg-red-950/40 border-red-500 ring-1 ring-red-500'
                  : 'bg-slate-800/40 border-slate-700/60 hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-red-400 uppercase tracking-wider">Pending Bills</span>
                <Clock className="w-3.5 h-3.5 text-red-400" />
              </div>
              <p className="text-xl font-black text-red-300 mt-1">{livePendingBillsCount}</p>
              <span className="text-[10px] text-slate-400">Unsettled accounts</span>
            </button>

            <button
              onClick={() => setOrderRegisterFilter(orderRegisterFilter === 'PAID' ? 'ALL' : 'PAID')}
              className={`p-3 rounded-xl border text-left transition-all col-span-2 sm:col-span-1 ${
                orderRegisterFilter === 'PAID'
                  ? 'bg-purple-950/40 border-purple-500 ring-1 ring-purple-500'
                  : 'bg-slate-800/40 border-slate-700/60 hover:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-purple-400 uppercase tracking-wider">Paid Bills</span>
                <Receipt className="w-3.5 h-3.5 text-purple-400" />
              </div>
              <p className="text-xl font-black text-purple-300 mt-1">{livePaidBillsCount}</p>
              <span className="text-[10px] text-slate-400">Settled invoices</span>
            </button>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 flex-wrap text-xs pt-1">
            <span className="text-[11px] font-semibold text-slate-400 mr-1">Filter:</span>
            {(['ALL', 'NEW', 'PREPARING', 'READY', 'UNPAID', 'PAID'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setOrderRegisterFilter(mode)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                  orderRegisterFilter === mode
                    ? 'bg-brand-orange text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {mode === 'ALL'
                  ? `All Orders (${orders.length})`
                  : mode === 'NEW'
                  ? `New (${liveNewOrdersCount})`
                  : mode === 'PREPARING'
                  ? `Preparing (${livePreparingOrdersCount})`
                  : mode === 'READY'
                  ? `Ready (${liveReadyOrdersCount})`
                  : mode === 'UNPAID'
                  ? `Pending Bills (${livePendingBillsCount})`
                  : `Paid (${livePaidBillsCount})`}
              </button>
            ))}
          </div>

          {/* Live Order Register Table */}
          {filteredRegisterOrders.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-xs border border-dashed border-slate-800 rounded-xl">
              <ShoppingBag className="w-8 h-8 mx-auto mb-2 opacity-30 text-slate-400" />
              <span>No orders found matching the selected filter or search term.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Order # / ID</th>
                    <th className="py-2.5 px-3">Table</th>
                    <th className="py-2.5 px-3">Guest / Session</th>
                    <th className="py-2.5 px-3 text-center">Items</th>
                    <th className="py-2.5 px-3 text-right">Grand Total</th>
                    <th className="py-2.5 px-3">Order Time</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-center">Payment</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredRegisterOrders.slice(0, registerLimit).map((ord) => {
                    const itemCount = ord.items.reduce((s, it) => s + it.quantity, 0);
                    return (
                      <tr
                        key={ord.id}
                        className="hover:bg-slate-800/40 cursor-pointer transition-colors"
                        onClick={() => setSelectedOrderForDetail(ord)}
                      >
                        <td className="py-3 px-3 font-mono font-bold text-white">
                          <span className="text-amber-300 font-extrabold">{ord.order_number}</span>
                          <span className="block text-[10px] text-slate-500">{ord.id}</span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-extrabold text-white text-xs bg-slate-800 px-2 py-0.5 rounded border border-slate-700 whitespace-nowrap">
                            {formatOrderTargetLabel({
                              order_id: ord.id,
                              table_number: ord.table?.table_number || (ord as any).table_number,
                              order_source: ord.order_source,
                              fulfillment_type: ord.fulfillment_type,
                            })}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-300">
                          <span className="font-semibold block">{ord.customer_name || 'Dine-in Guest'}</span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            {ord.customer_phone || ord.table_session_id?.substring(0, 10)}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center font-bold text-slate-200">
                          {itemCount} {itemCount === 1 ? 'dish' : 'dishes'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-black text-sm text-green-400">
                          <span>{formatCurrency(ord.total_amount)}</span>
                          {(ord.paid_amount ?? 0) > 0 && ord.payment_status !== 'PAID' && (
                            <span className="block text-[10px] text-amber-300 font-semibold">
                              Paid {formatCurrency(ord.paid_amount || 0)} • Due {formatCurrency(ord.balance_due ?? Math.max(0, ord.total_amount - (ord.paid_amount || 0)))}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-400 font-mono text-[11px]">
                          {formatTime(ord.created_at)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <OrderStatusBadge status={ord.status} />
                        </td>
                        <td className="py-3 px-3 text-center">
                          <PaymentStatusBadge status={ord.payment_status || 'UNPAID'} />
                        </td>
                        <td className="py-3 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              className="text-xs py-1 px-2"
                              leftIcon={<Eye className="w-3 h-3" />}
                              onClick={() => setSelectedOrderForDetail(ord)}
                            >
                              Inspect
                            </Button>
                            {(ord.payment_status === 'PAID' || isOnlineWebsiteOrderPayload(ord)) &&
                              ord.status !== 'CANCELLED' &&
                              ord.status !== 'REJECTED' && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    className="text-xs py-1 px-2"
                                    leftIcon={<Printer className="w-3 h-3" />}
                                    title="1-Click Print Tax Invoice"
                                    onClick={() => handleOneClickPrintOrder(ord)}
                                  >
                                    Print
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-xs py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                                    leftIcon={<Download className="w-3 h-3" />}
                                    title="Download Single PDF Invoice"
                                    onClick={() => handleOneClickDownloadOrder(ord)}
                                  >
                                    PDF
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="text-xs py-1 px-2"
                                    title="Preview Invoice"
                                    onClick={() => handleOpenBillForOrder(ord)}
                                  >
                                    Bill
                                  </Button>
                                </>
                              )}
                            {ord.payment_status !== 'PAID' &&
                              ord.status !== 'PENDING_CONFIRMATION' &&
                              ord.status !== 'REJECTED' &&
                              ord.status !== 'EXPIRED' &&
                              ord.status !== 'CANCELLED' && (
                                <Button
                                  size="sm"
                                  variant="orange"
                                  className="text-xs py-1 px-2"
                                  leftIcon={<Banknote className="w-3 h-3" />}
                                  onClick={() => handleCollectCashForOrder(ord)}
                                >
                                  Settle Bill
                                </Button>
                              )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs py-1 px-2 border-slate-700 text-slate-300 hover:bg-slate-800"
                              title="Edit / Fix Order Status or Details"
                              onClick={() => openEditOrderModal(ord)}
                            >
                              <Pencil className="w-3 h-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              className="text-xs py-1 px-2"
                              title="Delete Order Transaction"
                              onClick={() =>
                                setDeleteTarget({
                                  kind: 'ORDER',
                                  id: ord.id,
                                  label: `Order ${ord.order_number}`,
                                  detail: `${formatOrderTargetLabel({
                                    order_id: ord.id,
                                    table_number: ord.table?.table_number || (ord as any).table_number,
                                    order_source: ord.order_source,
                                    fulfillment_type: ord.fulfillment_type,
                                  })} • ${formatCurrency(ord.total_amount)}. Linked kitchen tickets and order items will also be deleted.`,
                                })
                              }
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredRegisterOrders.length > registerLimit && (
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>Showing {registerLimit} of {filteredRegisterOrders.length} orders</span>
                  <Button size="sm" variant="secondary" onClick={() => setRegisterLimit((prev) => prev + 30)}>
                    Load More Orders
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ============================================================== */}
        {/* LIVE FLOOR & DINING TABLES (CLICK TO VIEW FULL DETAILS & MENU) */}
        {/* ============================================================== */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-brand-orange" />
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                  Live Floor & Dining Tables ({tables.length})
                </h3>
                <p className="text-xs text-slate-400">
                  Click any table card to inspect active orders, session duration, bill totals, or browse live menu
                </p>
              </div>
            </div>
            <span className="text-xs text-slate-400 font-mono hidden sm:inline">
              Realtime Floor Status
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {tables.map((tbl) => {
              const activeSession = activeSessionByTableId.get(tbl.id);
              const activeOrders = activeSession ? activeOrdersBySessionId.get(activeSession.id) || [] : [];
              const sessionTotal = activeOrders.reduce((sum, o) => sum + o.total_amount, 0);

              return (
                <div
                  key={tbl.id}
                  onClick={() => setSelectedDetailTable(tbl)}
                  className={`group relative p-3.5 rounded-2xl border transition-all cursor-pointer select-none ${
                    tbl.status === 'OCCUPIED'
                      ? 'bg-amber-950/20 border-amber-600/40 hover:border-amber-500 hover:bg-amber-950/30'
                      : tbl.status === 'PAYMENT_PENDING'
                      ? 'bg-orange-950/30 border-orange-500/60 hover:border-orange-400 hover:bg-orange-950/40 ring-1 ring-orange-500/30'
                      : tbl.status === 'CLEANING'
                      ? 'bg-purple-950/20 border-purple-600/40 hover:border-purple-500 hover:bg-purple-950/30'
                      : tbl.status === 'RESERVED'
                      ? 'bg-blue-950/20 border-blue-600/40 hover:border-blue-500 hover:bg-blue-950/30'
                      : 'bg-slate-800/40 border-slate-700/60 hover:border-slate-600 hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <span className="text-lg font-black text-white group-hover:text-brand-orange transition-colors">
                      {tbl.table_number}
                    </span>
                    <TableStatusBadge status={tbl.status} />
                  </div>

                  <div className="mt-2 text-[11px] text-slate-400 space-y-0.5">
                    <div className="flex items-center gap-1">
                      <Users className="w-3 h-3 text-slate-500" />
                      <span>{tbl.seating_capacity} Seats</span>
                    </div>

                    {activeSession ? (
                      <div className="pt-1.5 border-t border-slate-800/60">
                        <p className="font-bold text-white truncate text-xs">
                          {activeSession.customer_name || 'Guest Customer'}
                        </p>
                        <p className="text-[10px] text-amber-400 font-extrabold">
                          {activeOrders.length} {activeOrders.length === 1 ? 'Order' : 'Orders'} • {formatCurrency(sessionTotal)}
                        </p>
                      </div>
                    ) : (
                      <p className="text-[10px] text-slate-500 pt-1">
                        {tbl.status === 'AVAILABLE' ? 'Ready for Guests' : tbl.status}
                      </p>
                    )}
                  </div>

                  <div className="mt-2 pt-2 border-t border-slate-800/40 flex items-center justify-between text-[10px] text-slate-400 group-hover:text-white transition-colors">
                    <span className="flex items-center gap-1">
                      <Eye className="w-3 h-3 text-brand-orange" />
                      <span>Details & Menu</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ============================================================== */}
        {/* HIGH PRIORITY: PENDING UPI QR VERIFICATION REQUESTS (MODULE 2) */}
        {/* ============================================================== */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-brand-orange animate-pulse" />
              <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                Pending UPI Payment Verification Requests ({pendingUpiVerifications.length})
              </h3>
            </div>
            <span className="text-xs text-amber-400 font-mono">Verify in Bank Statement before Approving</span>
          </div>

          {pendingUpiVerifications.length === 0 ? (
            <div className="text-center py-6 text-slate-500 text-xs">
              <CheckCircle2 className="w-8 h-8 mx-auto mb-1 opacity-30 text-green-400" />
              <span>No pending UPI payment verification requests.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Table</th>
                    <th className="py-2.5 px-3">Order #</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Customer UPI UTR / Ref</th>
                    <th className="py-2.5 px-3">Amount Due</th>
                    <th className="py-2.5 px-3">Submitted At</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {pendingUpiVerifications.map((req) => (
                    <tr key={req.id} className="hover:bg-slate-800/40">
                      <td className="py-3 px-3">
                        <span className="font-extrabold text-white text-sm bg-orange-500/20 px-2 py-0.5 rounded text-orange-300">
                          Table {req.table_number}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-300 font-bold">
                        {req.order_number}
                      </td>
                      <td className="py-3 px-3 text-slate-300">
                        {req.customer_name || 'Guest'}
                        {req.customer_phone && <span className="block text-[10px] text-slate-500 font-mono">{req.customer_phone}</span>}
                      </td>
                      <td className="py-3 px-3">
                        <span className="px-2.5 py-1 bg-amber-400/20 text-amber-300 font-mono font-extrabold rounded-md text-xs tracking-wider border border-amber-500/30">
                          {req.transaction_reference}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <strong className="text-green-400 text-sm font-extrabold">
                          {formatCurrency(req.submitted_amount)}
                        </strong>
                      </td>
                      <td className="py-3 px-3 text-slate-400 font-mono">
                        {formatTime(req.submitted_at)}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="success"
                            className="text-xs py-1"
                            leftIcon={<Check className="w-3.5 h-3.5" />}
                            onClick={() => handleApproveUpi(req.id)}
                          >
                            Approve (Mark Paid)
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs py-1 border-red-800 text-red-400 hover:bg-red-950/60"
                            leftIcon={<X className="w-3.5 h-3.5" />}
                            onClick={() => {
                              setRejectingUpiReq(req);
                              setUpiRejectionReason('UTR could not be matched with bank statement.');
                            }}
                          >
                            Reject
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            className="text-xs py-1 px-2"
                            title="Delete UPI Request"
                            onClick={() =>
                              setDeleteTarget({
                                kind: 'UPI',
                                id: req.id,
                                label: `UPI Request ${req.transaction_reference}`,
                                detail: `Table ${req.table_number} • ${formatCurrency(req.submitted_amount)}`,
                              })
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Recent Processed UPI Requests — Undo / Fix or Delete */}
          {(() => {
            const processedUpi = verificationRequests.filter((r) => r.status !== 'PENDING').slice(0, 6);
            if (processedUpi.length === 0) return null;
            return (
              <div className="mt-4 pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-bold uppercase tracking-wider">
                    Recent Approved / Rejected UPI Verifications ({processedUpi.length})
                  </span>
                  <span>Revert to Pending or Delete if recorded by mistake</span>
                </div>
                <div className="divide-y divide-slate-800 bg-slate-950/60 rounded-xl border border-slate-800 px-3">
                  {processedUpi.map((req) => (
                    <div key={req.id} className="py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-white">Table {req.table_number}</span>
                        <span className="font-mono text-amber-300">{req.transaction_reference}</span>
                        <span className="font-bold text-green-400">{formatCurrency(req.submitted_amount)}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            req.status === 'APPROVED'
                              ? 'bg-emerald-900/50 text-emerald-300'
                              : 'bg-red-900/50 text-red-300'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-[11px] py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                          leftIcon={<RotateCcw className="w-3 h-3" />}
                          onClick={() => handleRevertUpiToPending(req.id)}
                        >
                          Revert Pending
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          className="text-[11px] py-1 px-2"
                          title="Delete UPI Request"
                          onClick={() =>
                            setDeleteTarget({
                              kind: 'UPI',
                              id: req.id,
                              label: `UPI Request ${req.transaction_reference}`,
                              detail: `Table ${req.table_number} • ${formatCurrency(req.submitted_amount)}`,
                            })
                          }
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>

        {/* ============================================================== */}
        {/* DIGITAL REWARD CODE REDEMPTION DESK (MODULE 4.3)               */}
        {/* ============================================================== */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
            <div className="flex items-center gap-2">
              <Gift className="w-5 h-5 text-green-400" />
              <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                Customer Reward Redemption Desk
              </h3>
            </div>
            <span className="text-xs text-slate-400 font-mono">Verify 8-Stamp Vouchers</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            <div className="md:col-span-2 space-y-3">
              <p className="text-xs text-slate-400">
                Enter the unique 8-character reward claim code presented on customer's "My Rewards" page:
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="e.g. CLM-8492-KW39 or RW-DELIGHT-88"
                  value={rewardCodeInput}
                  onChange={(e) => setRewardCodeInput(e.target.value.toUpperCase())}
                  className="p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono font-bold text-sm flex-1 focus:outline-none focus:border-green-500 uppercase"
                />
                <Button
                  variant="primary"
                  size="md"
                  leftIcon={<Search className="w-4 h-4" />}
                  onClick={handleVerifyRewardCode}
                >
                  Verify Code
                </Button>
              </div>

              {rewardRedemptionSuccess && (
                <div className="p-3 bg-green-950/60 border border-green-700/60 rounded-xl text-green-300 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-green-400 shrink-0" />
                  <span>{rewardRedemptionSuccess}</span>
                </div>
              )}
            </div>

            {/* Verification Result Box */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 min-h-[110px]">
              {verifiedRewardData ? (
                verifiedRewardData.valid ? (
                  <div className="space-y-2">
                    <span className="px-2 py-0.5 rounded bg-green-500/20 text-green-400 font-extrabold text-[10px] uppercase">
                      Valid Voucher Unlocked
                    </span>
                    <h5 className="font-bold text-white text-xs mt-1">
                      {verifiedRewardData.reward?.title}
                    </h5>
                    <p className="text-[11px] text-slate-400">
                      Member: <strong className="text-slate-200">{verifiedRewardData.customer?.full_name}</strong>
                    </p>
                    <p className="text-[10px] text-slate-500 font-mono">
                      Expires: {verifiedRewardData.reward ? formatDate(verifiedRewardData.reward.expires_at) : '—'}
                    </p>
                    <Button
                      size="sm"
                      variant="success"
                      className="w-full text-xs mt-2 py-1.5"
                      leftIcon={<Gift className="w-3.5 h-3.5" />}
                      onClick={handleConfirmRedeemReward}
                    >
                      Confirm Reward Redemption
                    </Button>
                  </div>
                ) : (
                  <div className="text-red-400 text-xs space-y-1">
                    <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-400 font-bold text-[10px] uppercase">
                      Invalid / Already Redeemed
                    </span>
                    <p className="mt-1 font-semibold">{verifiedRewardData.message}</p>
                  </div>
                )
              ) : (
                <div className="text-slate-500 text-xs text-center py-4">
                  <span>Enter reward voucher code above to verify eligibility.</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* REPEAT SCAN CONFIRMATION ALERTS (High Priority Counter Task) */}
        {pendingRepeatScans.length > 0 && (
          <div className="bg-amber-950/40 border border-amber-500/50 rounded-2xl p-4 shadow-lg">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 animate-bounce" />
              <h3 className="font-extrabold text-sm uppercase tracking-wider text-amber-300">
                Repeat QR Scan Detected ({pendingRepeatScans.length})
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {pendingRepeatScans.map((req) => (
                <div
                  key={req.id}
                  className="bg-slate-900 border border-amber-500/40 rounded-xl p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 font-extrabold text-xs">
                      Table {req.table?.table_number}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      Scanned at {formatTime(req.new_scan_time)}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300">
                    Existing active session is ongoing. Confirm whether to continue current session or open new party session.
                  </p>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <Button
                      size="sm"
                      variant="orange"
                      className="text-xs py-1"
                      onClick={() => handleRepeatScanDecision(req.id, 'APPROVED_CONTINUE')}
                    >
                      Continue Session
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs py-1 border-slate-700 text-slate-300 hover:bg-slate-800"
                      onClick={() => handleRepeatScanDecision(req.id, 'APPROVED_NEW')}
                    >
                      New Party
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* PENDING CASH BILLS TABLE */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
            <div className="flex items-center gap-2">
              <Banknote className="w-5 h-5 text-amber-400" />
              <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                Pending Cash Collections ({pendingCashPayments.length})
              </h3>
            </div>
            <span className="text-xs text-slate-400 font-mono">Verify Cash In Hand</span>
          </div>

          {pendingCashPayments.length === 0 ? (
            <div className="text-center py-6 text-slate-500 text-xs">
              <CheckCircle2 className="w-8 h-8 mx-auto mb-1 opacity-30 text-green-400" />
              <span>No pending cash collections at this time.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Table</th>
                    <th className="py-2.5 px-3">Session Ref</th>
                    <th className="py-2.5 px-3">Amount Due</th>
                    <th className="py-2.5 px-3">Requested At</th>
                    <th className="py-2.5 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {pendingCashPayments.map((pay) => {
                    const table = tableByIdMap.get(pay.table_id);
                    return (
                      <tr key={pay.id} className="hover:bg-slate-800/40">
                        <td className="py-3 px-3">
                          <span className="font-extrabold text-white text-sm">
                            Table {table?.table_number}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-400">
                          {pay.table_session_id.substring(0, 12)}...
                        </td>
                        <td className="py-3 px-3">
                          <strong className="text-amber-400 text-sm">
                            {formatCurrency(pay.amount)}
                          </strong>
                        </td>
                        <td className="py-3 px-3 text-slate-400 font-mono">
                          {formatTime(pay.created_at)}
                        </td>
                        <td className="py-3 px-3">
                          <Button
                            size="sm"
                            variant="orange"
                            leftIcon={<Banknote className="w-3.5 h-3.5" />}
                            onClick={() => handleOpenCashModal(pay)}
                          >
                            Collect Cash
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* ALL PAYMENT TRANSACTIONS LEDGER — EDIT / FIX & DELETE */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
            <div className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-emerald-400" />
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                  Payment Transactions Ledger ({payments.length})
                </h3>
                <p className="text-[11px] text-slate-400">
                  Edit / fix wrong payment method, amount, or status, or permanently delete a duplicate transaction.
                </p>
              </div>
            </div>
            <span className="text-xs text-slate-400 font-mono">Auto-Recalculates Due</span>
          </div>

          {payments.length === 0 ? (
            <div className="text-center py-6 text-slate-500 text-xs">
              <span>No payment transactions recorded yet.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Date & Time</th>
                    <th className="py-2.5 px-3">Session / Table</th>
                    <th className="py-2.5 px-3">Method</th>
                    <th className="py-2.5 px-3">Ref / UTR</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {payments.slice(0, paymentsLimit).map((pay) => {
                    const tbl = tableByIdMap.get(pay.table_id);
                    return (
                      <tr key={pay.id} className="hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-mono text-slate-400">
                          {formatDateTime(pay.created_at)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-200 font-semibold">
                          {tbl ? `Table ${tbl.table_number}` : pay.table_session_id.substring(0, 10)}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-amber-300">
                          {pay.payment_method}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-400">
                          {pay.transaction_ref || pay.notes || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-extrabold text-white">
                          {formatCurrency(pay.amount)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <PaymentStatusBadge status={pay.payment_status} />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                              title="Edit / Fix Payment"
                              onClick={() => openEditPaymentModal(pay)}
                            >
                              <Pencil className="w-3 h-3" />
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              className="text-xs py-1 px-2"
                              title="Delete Payment Transaction"
                              onClick={() =>
                                setDeleteTarget({
                                  kind: 'PAYMENT',
                                  id: pay.id,
                                  label: `Payment ${formatCurrency(pay.amount)} (${pay.payment_method})`,
                                  detail: 'Order & invoice paid balances will automatically recalculate after deletion.',
                                })
                              }
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {payments.length > paymentsLimit && (
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>Showing {paymentsLimit} of {payments.length} payments</span>
                  <Button size="sm" variant="secondary" onClick={() => setPaymentsLimit((prev) => prev + 15)}>
                    Load More Payments
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* RECENT SETTLED INVOICES TABLE */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
            <div className="flex items-center gap-2">
              <Receipt className="w-5 h-5 text-brand-purple" />
              <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                Settled Tax Invoices ({invoices.length})
              </h3>
            </div>
            <span className="text-xs text-slate-400 font-mono">GST Compliant</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                  <th className="py-2.5 px-3">Invoice No</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Payment Method</th>
                  <th className="py-2.5 px-3">Total Amount</th>
                  <th className="py-2.5 px-3">Issued Time</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {invoices.slice(0, invoicesLimit).map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono font-bold text-brand-purple">
                      {inv.invoice_number}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {inv.customer_name || 'Walk-in Guest'}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-green-400">
                      {inv.payment_method}
                    </td>
                    <td className="py-2.5 px-3 font-extrabold text-white">
                      {formatCurrency(inv.total_amount)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 font-mono">
                      {formatDateTime(inv.issued_at)}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="primary"
                          className="text-xs py-1 px-2"
                          leftIcon={<Printer className="w-3.5 h-3.5" />}
                          title="1-Click Print Bill"
                          onClick={() => handleOneClickPrintInvoice(inv)}
                        >
                          Print
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-xs py-1 px-2 border-slate-700 text-slate-200 hover:bg-slate-800"
                          leftIcon={<Download className="w-3.5 h-3.5" />}
                          title="Download Single PDF Bill"
                          onClick={() => handleOneClickDownloadInvoice(inv)}
                        >
                          PDF
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="text-xs py-1 px-2"
                          leftIcon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() => {
                            const ctx = getBillContextForInvoice(inv);
                            setSelectedInvoiceOrder(ctx.order || null);
                            setSelectedInvoiceOnlineOrder(ctx.onlineOrder || null);
                            setSelectedInvoice(inv);
                          }}
                        >
                          View
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          className="text-xs py-1 px-2"
                          title="Delete Tax Invoice"
                          onClick={() =>
                            setDeleteTarget({
                              kind: 'INVOICE',
                              id: inv.id,
                              label: `Invoice ${inv.invoice_number}`,
                              detail: `${inv.customer_name || 'Walk-in Guest'} • ${formatCurrency(inv.total_amount)}`,
                            })
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {invoices.length > invoicesLimit && (
              <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                <span>Showing {invoicesLimit} of {invoices.length} invoices</span>
                <Button size="sm" variant="secondary" onClick={() => setInvoicesLimit((prev) => prev + 15)}>
                  Load More Invoices
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* ============================================================== */}
        {/* TABLE-WISE DAILY COLLECTION & BILLING LEDGER */}
        {/* ============================================================== */}
        <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 shadow-card">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-800 gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Receipt className="w-5 h-5 text-brand-orange" />
              <div>
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-white">
                  Table-Wise Collections & Billing Ledger
                </h3>
                <p className="text-xs text-slate-400">
                  Daily financial breakdown by table: orders, settled bills, cash vs. UPI collection & pending dues
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-700">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="date"
                  value={collectionDate}
                  onChange={(e) => setCollectionDate(e.target.value)}
                  className="bg-transparent text-xs text-white focus:outline-none"
                />
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Filter table..."
                  value={tableSearchQuery}
                  onChange={(e) => setTableSearchQuery(e.target.value)}
                  className="pl-8 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-brand-orange w-32 sm:w-40"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                  <th className="py-2.5 px-3">Table</th>
                  <th className="py-2.5 px-3">Capacity</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-center">Today's Orders</th>
                  <th className="py-2.5 px-3 text-center">Settled Bills</th>
                  <th className="py-2.5 px-3 text-right">Cash Received</th>
                  <th className="py-2.5 px-3 text-right">UPI Received</th>
                  <th className="py-2.5 px-3 text-right">Total Billed</th>
                  <th className="py-2.5 px-3 text-right">Pending Due</th>
                  <th className="py-2.5 px-3">Last Settlement</th>
                  <th className="py-2.5 px-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {tableSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-6 text-center text-slate-500 text-xs">
                      No tables match the selected date or search filter.
                    </td>
                  </tr>
                ) : (
                  tableSummaries.map((s) => {
                    const originalTable = tableByIdMap.get(s.tableId);
                    return (
                      <tr key={s.tableId} className="hover:bg-slate-800/40">
                        <td className="py-2.5 px-3">
                          <span className="font-extrabold text-white text-sm">
                            {s.tableNumber}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          {s.capacity} Seats
                        </td>
                        <td className="py-2.5 px-3">
                          <TableStatusBadge status={s.currentStatus} />
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-white">
                          {s.todayOrdersCount}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-green-400">
                          {s.completedBillsCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-amber-300">
                          {formatCurrency(s.cashCollection)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-brand-purple">
                          {formatCurrency(s.upiCollection)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-black text-white">
                          {formatCurrency(s.totalBilledAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-extrabold text-orange-400">
                          {s.pendingAmount > 0 ? formatCurrency(s.pendingAmount) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400 font-mono text-[11px]">
                          {s.lastTransactionTime ? formatTime(s.lastTransactionTime) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {originalTable && (
                            <Button
                              size="sm"
                              variant="secondary"
                              className="text-xs py-1 px-2.5"
                              leftIcon={<Eye className="w-3 h-3" />}
                              onClick={() => setSelectedDetailTable(originalTable)}
                            >
                              Inspect
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {tableSummaries.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-700 bg-slate-800/30 font-bold text-white text-xs">
                    <td colSpan={3} className="py-3 px-3">
                      Total ({tableSummaries.length} Tables)
                    </td>
                    <td className="py-3 px-3 text-center">
                      {tableSummaries.reduce((sum, s) => sum + s.todayOrdersCount, 0)}
                    </td>
                    <td className="py-3 px-3 text-center text-green-400">
                      {tableSummaries.reduce((sum, s) => sum + s.completedBillsCount, 0)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-amber-300">
                      {formatCurrency(tableSummaries.reduce((sum, s) => sum + s.cashCollection, 0))}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-brand-purple">
                      {formatCurrency(tableSummaries.reduce((sum, s) => sum + s.upiCollection, 0))}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-white font-black">
                      {formatCurrency(tableSummaries.reduce((sum, s) => sum + s.totalBilledAmount, 0))}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-orange-400 font-black">
                      {formatCurrency(tableSummaries.reduce((sum, s) => sum + s.pendingAmount, 0))}
                    </td>
                    <td colSpan={2} className="py-3 px-3 text-slate-500 font-normal">
                      As of {collectionDate}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
        </>
        )}
      </div>

      {/* Cash Collection Modal */}
      <Modal
        isOpen={Boolean(confirmingPayment)}
        onClose={() => setConfirmingPayment(null)}
        maxWidth={confirmedResult ? 'lg' : 'md'}
        title="Collect & Confirm Cash Payment"
        description="Verify physical cash note received from customer before confirming"
      >
        {confirmedResult ? (
          <div className="space-y-4 py-1">
            <div className="p-3.5 bg-green-50 border border-green-200 rounded-2xl text-center space-y-1">
              <div className="flex items-center justify-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" />
                <h4 className="font-extrabold text-green-950 text-sm sm:text-base">
                  Payment Confirmed as PAID!
                </h4>
              </div>
              <p className="text-xs text-green-800">
                Invoice #{confirmedResult.invoice.invoice_number} dispensed. Table marked for cleaning.
              </p>
              {confirmedResult.stampAwarded && (
                <p className="text-[11px] font-bold text-amber-700 bg-amber-100 px-2.5 py-1 rounded-full inline-block mt-1">
                  +1 Loyalty Stamp awarded to registered customer!
                </p>
              )}
            </div>

            <PrintableInvoice
              invoice={confirmedResult.invoice}
              restaurant={restaurant}
              order={
                orders.find(
                  (o) =>
                    o.id === confirmingPayment?.order_id ||
                    o.table_session_id === confirmedResult.invoice.table_session_id
                )
              }
            />

            <Button
              className="w-full"
              variant="outline"
              onClick={() => setConfirmingPayment(null)}
            >
              Done
            </Button>
          </div>
        ) : (
          confirmingPayment && (
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-500">Bill Amount Due:</p>
                  <p className="text-2xl font-extrabold text-slate-900">
                    {formatCurrency(confirmingPayment.amount)}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-bold">
                  Cash Collection
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Enter Cash Received from Customer:
                </label>
                <input
                  type="number"
                  step="1"
                  value={cashReceived}
                  onChange={(e) => setCashReceived(parseFloat(e.target.value) || 0)}
                  className="w-full p-3 border border-slate-300 rounded-xl text-base font-extrabold focus:outline-none focus:border-brand-purple"
                />
              </div>

              {/* Change Calculator */}
              <div className="p-3 bg-purple-50 border border-purple-100 rounded-xl flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Change to Return Customer:</span>
                <strong
                  className={`text-base font-extrabold ${
                    cashReceived >= confirmingPayment.amount ? 'text-green-600' : 'text-red-500'
                  }`}
                >
                  {cashReceived >= confirmingPayment.amount
                    ? formatCurrency(cashReceived - confirmingPayment.amount)
                    : 'Insufficient Cash'}
                </strong>
              </div>

              {cashModalError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{cashModalError}</span>
                </div>
              )}

              <Button
                className="w-full mt-2"
                variant="orange"
                size="lg"
                disabled={cashConfirmSubmitting || cashReceived < confirmingPayment.amount}
                onClick={handleConfirmCashCollection}
              >
                {cashConfirmSubmitting ? 'Confirming...' : 'Confirm Cash Collection & Emit Invoice'}
              </Button>
            </div>
          )
        )}
      </Modal>

      {/* Reject UPI Request Modal */}
      <Modal
        isOpen={Boolean(rejectingUpiReq)}
        onClose={() => setRejectingUpiReq(null)}
        title="Reject UPI Payment Request"
        description={
          rejectingUpiReq
            ? `Table ${rejectingUpiReq.table_number} • UTR: ${rejectingUpiReq.transaction_reference}`
            : ''
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            Specify the reason for rejection. This reason will be displayed on the customer's payment screen:
          </p>

          <textarea
            rows={3}
            value={upiRejectionReason}
            onChange={(e) => setUpiRejectionReason(e.target.value)}
            className="w-full p-3 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-brand-purple"
            placeholder="e.g. UTR not found in merchant bank account statement."
          />

          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => setRejectingUpiReq(null)}
            >
              Cancel
            </Button>
            <Button
              variant="orange"
              className="flex-1 bg-red-600 hover:bg-red-700 text-white"
              onClick={handleRejectUpi}
            >
              Confirm Rejection
            </Button>
          </div>
        </div>
      </Modal>

      {/* Invoice Preview Modal */}
      <Modal
        isOpen={Boolean(selectedInvoice)}
        onClose={() => {
          setSelectedInvoice(null);
          setSelectedInvoiceOrder(null);
          setSelectedInvoiceOnlineOrder(null);
        }}
        maxWidth="lg"
      >
        {selectedInvoice && (
          <PrintableInvoice
            invoice={selectedInvoice}
            restaurant={restaurant}
            order={
              selectedInvoiceOrder ||
              orders.find(
                (o) =>
                  (selectedInvoice.order_id && o.id === selectedInvoice.order_id) ||
                  o.table_session_id === selectedInvoice.table_session_id
              )
            }
            onlineOrder={
              selectedInvoiceOnlineOrder ||
              liveWebsiteOnlineOrders.find(
                (lo) =>
                  (selectedInvoice.order_id &&
                    extractOnlineOrderId(selectedInvoice.order_id) === lo.orderId) ||
                  `sess-web-${lo.orderId}` === selectedInvoice.table_session_id
              )
            }
            onClose={() => {
              setSelectedInvoice(null);
              setSelectedInvoiceOrder(null);
              setSelectedInvoiceOnlineOrder(null);
            }}
          />
        )}
      </Modal>

      {/* Complete Table Details & Live Menu Modal */}
      <TableDetailModal
        table={selectedDetailTable}
        isOpen={Boolean(selectedDetailTable)}
        onClose={() => setSelectedDetailTable(null)}
        onStatusChange={handleTableStatusChange}
      />

      {/* ============================================================== */}
      {/* AUTHORITATIVE ORDER DETAIL MODAL (MODULE 5)                    */}
      {/* ============================================================== */}
      <Modal
        isOpen={Boolean(selectedOrderForDetail)}
        onClose={() => setSelectedOrderForDetail(null)}
        maxWidth="2xl"
        title={
          selectedOrderForDetail
            ? `Order #${selectedOrderForDetail.order_number} • ${formatOrderTargetLabel({
                order_id: selectedOrderForDetail.id,
                table_number: selectedOrderForDetail.table?.table_number || (selectedOrderForDetail as any).table_number,
                order_source: selectedOrderForDetail.order_source,
                fulfillment_type: selectedOrderForDetail.fulfillment_type,
              })}`
            : 'Order Details'
        }
        description="Authoritative database order record with complete itemization & tax calculations"
      >
        {selectedOrderForDetail && (
          <div className="space-y-4">
            {/* Meta Info Bar */}
            <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div>
                <span className="text-[10px] text-slate-500 uppercase tracking-wider block">Order ID</span>
                <strong className="text-white font-mono text-xs">{selectedOrderForDetail.id}</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 uppercase tracking-wider block">Session Ref</span>
                <strong className="text-slate-300 font-mono text-xs">{selectedOrderForDetail.table_session_id?.substring(0, 12)}...</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 uppercase tracking-wider block">Order Time</span>
                <strong className="text-slate-300 text-xs">{formatDateTime(selectedOrderForDetail.created_at)}</strong>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 uppercase tracking-wider block">Customer</span>
                <strong className="text-white text-xs">{selectedOrderForDetail.customer_name || 'Walk-in Guest'}</strong>
              </div>
            </div>

            {/* Special Order Notes */}
            {selectedOrderForDetail.special_notes && (
              <div className="p-2.5 bg-amber-950/30 border border-amber-800/40 rounded-xl text-xs text-amber-200">
                <span className="font-bold text-amber-400">Order Note: </span>
                {selectedOrderForDetail.special_notes}
              </div>
            )}

            {/* Itemized Order Table */}
            <div>
              <h4 className="font-bold text-xs uppercase tracking-wider text-slate-400 mb-2">
                Ordered Dishes & Items ({selectedOrderForDetail.items.length})
              </h4>
              <div className="border border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-900 border-b border-slate-800 text-slate-400 font-semibold">
                    <tr>
                      <th className="py-2 px-3">Item Description</th>
                      <th className="py-2 px-3 text-center">Qty</th>
                      <th className="py-2 px-3 text-right">Unit Price</th>
                      <th className="py-2 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-950/60">
                    {selectedOrderForDetail.items.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2 px-3">
                          <p className="font-bold text-white text-xs">{it.item_name}</p>
                          {it.addons && it.addons.length > 0 && (
                            <p className="text-[10px] text-slate-400">
                              + {it.addons.map((a) => `${a.addon_name} (${formatCurrency(a.unit_price)})`).join(', ')}
                            </p>
                          )}
                          {it.special_instructions && (
                            <p className="text-[10px] text-amber-300/80 italic">Note: {it.special_instructions}</p>
                          )}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-amber-400">
                          {it.quantity}x
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-slate-300">
                          {formatCurrency(it.unit_price)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-white">
                          {formatCurrency(it.total_price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Authoritative Financial Breakdown */}
            <div className="p-3.5 bg-slate-900 rounded-xl border border-slate-800 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-400">
                <span>Subtotal (Net of Taxes):</span>
                <span className="font-mono text-slate-200">{formatCurrency(selectedOrderForDetail.subtotal_amount)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>CGST (2.5%):</span>
                <span className="font-mono text-slate-200">{formatCurrency(selectedOrderForDetail.cgst_amount)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>SGST (2.5%):</span>
                <span className="font-mono text-slate-200">{formatCurrency(selectedOrderForDetail.sgst_amount)}</span>
              </div>
              {selectedOrderForDetail.discount_amount > 0 && (
                <div className="flex justify-between text-green-400">
                  <span>Discount:</span>
                  <span className="font-mono">-{formatCurrency(selectedOrderForDetail.discount_amount)}</span>
                </div>
              )}
              <div className="pt-2 border-t border-slate-800 flex justify-between items-center text-sm font-extrabold text-white">
                <span>Grand Total (Authoritative):</span>
                <span className="font-mono text-lg text-green-400">{formatCurrency(selectedOrderForDetail.total_amount)}</span>
              </div>
            </div>

            {/* Status & Lifecycle Timeline */}
            <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800 text-xs flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Order Progress:</span>
                <OrderStatusBadge status={selectedOrderForDetail.status} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Payment Status:</span>
                <PaymentStatusBadge status={selectedOrderForDetail.payment_status || 'UNPAID'} />
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center justify-between gap-2 pt-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  className="text-xs"
                  leftIcon={<Pencil className="w-3.5 h-3.5" />}
                  onClick={() => openEditOrderModal(selectedOrderForDetail)}
                >
                  Edit / Fix Order
                </Button>
                <Button
                  variant="danger"
                  className="text-xs"
                  leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                  onClick={() =>
                    setDeleteTarget({
                      kind: 'ORDER',
                      id: selectedOrderForDetail.id,
                      label: `Order ${selectedOrderForDetail.order_number}`,
                      detail: `Table ${selectedOrderForDetail.table?.table_number || (selectedOrderForDetail as any).table_number || '—'} • ${formatCurrency(selectedOrderForDetail.total_amount)}. Linked kitchen tickets and items will also be removed.`,
                    })
                  }
                >
                  Delete Order
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  className="text-xs"
                  onClick={() => setSelectedOrderForDetail(null)}
                >
                  Close
                </Button>
              {selectedOrderForDetail.payment_status !== 'PAID' &&
              !isOnlineWebsiteOrderPayload(selectedOrderForDetail) &&
              selectedOrderForDetail.status !== 'PENDING_CONFIRMATION' &&
              selectedOrderForDetail.status !== 'REJECTED' &&
              selectedOrderForDetail.status !== 'EXPIRED' &&
              selectedOrderForDetail.status !== 'CANCELLED' ? (
                <Button
                  variant="orange"
                  className="text-xs"
                  leftIcon={<Banknote className="w-4 h-4" />}
                  onClick={() => handleCollectCashForOrder(selectedOrderForDetail)}
                >
                  Open Bill & Settle ({formatCurrency(selectedOrderForDetail.balance_due ?? selectedOrderForDetail.total_amount)})
                </Button>
              ) : selectedOrderForDetail.payment_status === 'PAID' ||
                isOnlineWebsiteOrderPayload(selectedOrderForDetail) ? (
                <Button
                  variant="primary"
                  className="text-xs"
                  leftIcon={<Printer className="w-4 h-4" />}
                  onClick={() => handleOpenBillForOrder(selectedOrderForDetail)}
                >
                  View / Print Tax Invoice
                </Button>
              ) : null}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Flexible Counter Bill Settlement Modal (Full or Partial Cash / UPI / Card) */}
      <Modal
        isOpen={Boolean(settlementOrder)}
        onClose={() => setSettlementOrder(null)}
        maxWidth={settlementReceipt ? 'lg' : 'md'}
        title={
          settlementOrder
            ? `Settle Bill • ${formatOrderTargetLabel({
                order_id: settlementOrder.id,
                table_number: settlementOrder.table?.table_number || (settlementOrder as any).table_number,
                order_source: settlementOrder.order_source,
                fulfillment_type: settlementOrder.fulfillment_type,
              })}`
            : 'Settle Bill'
        }
        description="Record full or partial Cash, UPI, or Card payments without halting kitchen preparation"
      >
        {settlementOrder && (
          settlementReceipt ? (
            <div className="space-y-4 py-1">
              <div className="p-3.5 bg-green-50 border border-green-200 rounded-2xl text-center space-y-1">
                <div className="flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" />
                  <h4 className="font-extrabold text-green-950 text-sm sm:text-base">
                    {settlementReceipt.paymentStatus === 'PAID'
                      ? 'Bill Fully Paid!'
                      : 'Partial Payment Recorded'}
                  </h4>
                </div>
                <p className="text-xs text-green-800">
                  Receipt #{settlementReceipt.invoice.invoice_number} dispensed.
                  {settlementReceipt.balanceDue > 0
                    ? ` Remaining balance due: ${formatCurrency(settlementReceipt.balanceDue)}.`
                    : ' No remaining balance due.'}
                </p>
              </div>

              <PrintableInvoice
                invoice={settlementReceipt.invoice}
                restaurant={restaurant}
                order={settlementOrder}
              />

              <Button
                className="w-full"
                variant="outline"
                onClick={() => setSettlementOrder(null)}
              >
                Done
              </Button>
            </div>
          ) : (() => {
            const breakdown = dbAdapter.getOrderPaymentBreakdown(
              settlementOrder.table_session_id,
              settlementOrder.id
            );
            return (
              <div className="space-y-4 text-xs">
                {settlementError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{settlementError}</span>
                  </div>
                )}

                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-bold block">Session Total</span>
                    <strong className="text-sm font-black text-slate-900">{formatCurrency(breakdown.totalBilled)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-bold block">Already Paid</span>
                    <strong className="text-sm font-black text-emerald-700">{formatCurrency(breakdown.paidAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-bold block">Balance Due</span>
                    <strong className="text-sm font-black text-brand-orange">{formatCurrency(breakdown.balanceDue)}</strong>
                  </div>
                </div>

                {/* Method Picker */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">Payment Method</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['CASH', 'UPI', 'CARD'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setSettlementMethod(m);
                          setSettlementError(null);
                          if (m === 'CASH') {
                            setSettlementCashTendered((prev) =>
                              prev < settlementAmount ? Math.ceil(settlementAmount) : prev
                            );
                          }
                        }}
                        className={`py-2 px-3 rounded-xl font-bold border text-xs transition-all ${
                          settlementMethod === m
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Payment Amount (Partial or Full) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">Payment Amount (supports partial payments)</label>
                    <button
                      type="button"
                      onClick={() => {
                        setSettlementAmount(breakdown.balanceDue);
                        setSettlementCashTendered(Math.ceil(breakdown.balanceDue));
                      }}
                      className="text-[11px] font-bold text-brand-orange underline"
                    >
                      Pay Full ({formatCurrency(breakdown.balanceDue)})
                    </button>
                  </div>
                  <input
                    type="number"
                    min="1"
                    max={breakdown.balanceDue}
                    step="0.01"
                    value={settlementAmount}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value) || 0;
                      setSettlementAmount(val);
                      if (settlementMethod === 'CASH') setSettlementCashTendered(Math.ceil(val));
                    }}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-extrabold text-sm text-slate-900"
                  />
                </div>

                {settlementMethod === 'CASH' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Cash Tendered</label>
                      <input
                        type="number"
                        step="1"
                        value={settlementCashTendered}
                        onChange={(e) => setSettlementCashTendered(parseFloat(e.target.value) || 0)}
                        className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-sm text-slate-900"
                      />
                    </div>
                    <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-100 flex flex-col justify-center">
                      <span className="text-[10px] text-slate-600 font-semibold">Change Return</span>
                      <strong className="text-sm font-black text-purple-900">
                        {settlementCashTendered >= settlementAmount
                          ? formatCurrency(settlementCashTendered - settlementAmount)
                          : 'Insufficient'}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Transaction / UTR Reference (optional)
                    </label>
                    <input
                      type="text"
                      value={settlementRef}
                      onChange={(e) => setSettlementRef(e.target.value)}
                      placeholder="e.g. 429103849201"
                      className="w-full p-2.5 border border-slate-300 rounded-xl text-xs font-mono text-slate-900"
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settlementCloseSession}
                    onChange={(e) => setSettlementCloseSession(e.target.checked)}
                    className="w-4 h-4 accent-brand-orange rounded"
                  />
                  <span className="text-slate-700 font-medium">
                    Close dining session & mark table for cleaning once balance hits ₹0
                  </span>
                </label>

                <div className="flex gap-2 pt-1">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => setSettlementOrder(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="orange"
                    className="flex-1 font-extrabold"
                    disabled={
                      settlementSubmitting ||
                      settlementAmount <= 0 ||
                      settlementAmount > breakdown.balanceDue + 0.01 ||
                      (settlementMethod === 'CASH' && settlementCashTendered < settlementAmount)
                    }
                    onClick={handleSubmitFlexibleSettlement}
                  >
                    {settlementSubmitting ? 'Recording...' : `Record ${settlementMethod} Payment`}
                  </Button>
                </div>
              </div>
            );
          })()
        )}
      </Modal>

      {/* Reject Pending QR Order Modal (Counter) */}
      <Modal
        isOpen={Boolean(rejectingPendingOrder)}
        onClose={() => setRejectingPendingOrder(null)}
        title={rejectingPendingOrder ? `Reject QR Order ${rejectingPendingOrder.order_number}` : 'Reject Order'}
        description="Provide a mandatory reason. Rejected orders are blocked from Kitchen dispatch."
      >
        <div className="space-y-4 text-xs">
          <input
            type="text"
            value={pendingOrderRejectReason}
            onChange={(e) => setPendingOrderRejectReason(e.target.value)}
            placeholder="Reason for rejecting..."
            className="w-full p-3 border border-slate-300 rounded-xl text-slate-900"
          />
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setRejectingPendingOrder(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              disabled={pendingOrderRejectReason.trim().length < 3}
              onClick={handleRejectPendingOrderAtCounter}
            >
              Confirm Rejection
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit / Fix Order Modal */}
      <Modal
        isOpen={Boolean(editingOrder)}
        onClose={() => !editOrderBusy && setEditingOrder(null)}
        title={editingOrder ? `Edit / Fix Order ${editingOrder.order_number}` : 'Edit Order'}
        description="Correct order progress, payment status, guest details, or notes. Linked kitchen tickets sync automatically."
      >
        {editingOrder && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Order Status</label>
                <select
                  value={editOrderStatus}
                  onChange={(e) => setEditOrderStatus(e.target.value as OrderStatus)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-slate-900 font-semibold"
                >
                  <option value="PLACED">PLACED</option>
                  <option value="ACCEPTED">ACCEPTED</option>
                  <option value="PREPARING">PREPARING</option>
                  <option value="READY_FOR_HANDOVER">READY AT PASS</option>
                  <option value="PICKED_UP">PICKED UP</option>
                  <option value="SERVED">SERVED</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Payment Status</label>
                <select
                  value={editOrderPaymentStatus}
                  onChange={(e) => setEditOrderPaymentStatus(e.target.value as 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED')}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-slate-900 font-semibold"
                >
                  <option value="UNPAID">UNPAID</option>
                  <option value="PARTIALLY_PAID">PARTIALLY PAID</option>
                  <option value="PAID">PAID</option>
                  <option value="REFUNDED">REFUNDED</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Customer Name</label>
                <input
                  type="text"
                  value={editOrderCustomerName}
                  onChange={(e) => setEditOrderCustomerName(e.target.value)}
                  placeholder="Guest name"
                  className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Customer Phone</label>
                <input
                  type="text"
                  value={editOrderCustomerPhone}
                  onChange={(e) => setEditOrderCustomerPhone(e.target.value)}
                  placeholder="Phone number"
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Special Notes</label>
              <input
                type="text"
                value={editOrderNotes}
                onChange={(e) => setEditOrderNotes(e.target.value)}
                placeholder="Order notes or correction reason"
                className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="outline" disabled={editOrderBusy} onClick={() => setEditingOrder(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="orange" disabled={editOrderBusy} onClick={handleSaveEditOrder}>
                {editOrderBusy ? 'Saving...' : 'Save Order Changes'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit / Fix Payment Transaction Modal */}
      <Modal
        isOpen={Boolean(editingPayment)}
        onClose={() => !editPayBusy && setEditingPayment(null)}
        title="Edit / Fix Payment Transaction"
        description="Correct payment amount, method, status, or UTR reference. Session & order balances recalculate automatically."
      >
        {editingPayment && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Amount (₹)</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  value={editPayAmount}
                  onChange={(e) => setEditPayAmount(parseFloat(e.target.value) || 0)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Method</label>
                <select
                  value={editPayMethod}
                  onChange={(e) => setEditPayMethod(e.target.value as PaymentMethod)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-slate-900 font-semibold"
                >
                  <option value="CASH">CASH</option>
                  <option value="UPI">UPI</option>
                  <option value="CARD">CARD</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Payment Status</label>
                <select
                  value={editPayStatus}
                  onChange={(e) => setEditPayStatus(e.target.value as 'PAID' | 'PENDING' | 'PARTIALLY_PAID' | 'REFUNDED' | 'FAILED')}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white text-slate-900 font-semibold"
                >
                  <option value="PAID">PAID</option>
                  <option value="PENDING">PENDING</option>
                  <option value="PARTIALLY_PAID">PARTIALLY PAID</option>
                  <option value="REFUNDED">REFUNDED</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">UTR / Reference</label>
                <input
                  type="text"
                  value={editPayRef}
                  onChange={(e) => setEditPayRef(e.target.value)}
                  placeholder="Optional ref / note"
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="outline" disabled={editPayBusy} onClick={() => setEditingPayment(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="orange"
                disabled={editPayBusy || editPayAmount <= 0}
                onClick={handleSaveEditPayment}
              >
                {editPayBusy ? 'Saving...' : 'Save Payment Fix'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Permanent Delete Transaction Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title="Delete Transaction Permanently"
        description="This removes the selected record from Firestore immediately."
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 space-y-1">
              <p className="font-extrabold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>Delete {deleteTarget.label}?</span>
              </p>
              {deleteTarget.detail && <p className="text-red-700/90">{deleteTarget.detail}</p>}
            </div>

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="danger" disabled={deleteBusy} onClick={handleConfirmDeleteTarget}>
                {deleteBusy ? 'Deleting...' : 'Confirm Permanent Delete'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </StaffLayout>
  );
};
