import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { dbAdapter } from '../../services/databaseAdapter';
import { abuseProtectionService } from '../../services/abuseProtectionService';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import {
  computeOwnerExecutiveMetrics,
  OwnerDateRange,
} from '../../services/ownerAnalytics';
import { useAuthStore } from '../../store/authStore';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { RestoLogo } from '../../components/common/RestoLogo';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { OrderStatusBadge, PaymentStatusBadge } from '../../components/ui/Badge';
import { WebsiteBookingsAndOrdersPanel } from '../../components/common/WebsiteBookingsAndOrdersPanel';
import { QRAnalyticsAndSecurityPanel } from '../../components/common/QRAnalyticsAndSecurityPanel';
import { CouponManagerPanel } from '../../components/common/CouponManagerPanel';
import { PrintableInvoice } from '../../components/common/PrintableInvoice';
import { PDFInvoiceService } from '../../services/pdfService';
import { extractOnlineOrderId, isOnlineWebsiteOrderPayload } from '../../utils/orderSource';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/date';
import {
  CustomerAbuseRecord,
  Invoice,
  Order,
  OrderStatus,
  Payment,
  PaymentVerificationRequest,
} from '../../types';
import { OnlineOrder, TableReservation } from '../../types/website';
import {
  ShieldAlert,
  Users,
  CheckCircle2,
  Ban,
  RotateCcw,
  UserCheck,
  Clock,
  X,
  Globe,
  ExternalLink,
  ShoppingBag,
  QrCode,
  Package,
  Award,
  CreditCard,
  ChefHat,
  BarChart3,
  Tag,
  Receipt,
  Search,
  Edit3,
  Trash2,
  Eye,
  UtensilsCrossed,
  Settings,
  AlertTriangle,
  Stamp,
  RefreshCw,
  Download,
  Printer,
  Banknote,
  ShieldCheck,
  Check,
} from 'lucide-react';

const OwnerRevenueChart = React.lazy(() => import('./OwnerRevenueChart'));

type OwnerWorkspaceTab =
  | 'OVERVIEW'
  | 'CASHIER'
  | 'LIVE_ORDERS'
  | 'WEBSITE_ORDERS'
  | 'CUSTOMERS_COUPONS'
  | 'QR_SECURITY';

type OrderFilterMode = 'ALL' | 'PENDING_CONFIRMATION' | 'ACTIVE' | 'UNPAID' | 'PAID' | 'COMPLETED';

const EDITABLE_ORDER_STATUSES: OrderStatus[] = [
  'PENDING_CONFIRMATION',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'READY_FOR_HANDOVER',
  'PICKED_UP',
  'SERVED',
  'COMPLETED',
  'CANCELLED',
  'REJECTED',
];

export const OwnerDashboard: React.FC = () => {
  const { currentProfile, role } = useAuthStore();
  const restaurant = dbAdapter.getRestaurant();
  const restaurantId = currentProfile?.restaurant_id || restaurant?.id || 'rest-001-main';
  const isOwnerRole = role === 'owner';
  const ownerActor = {
    staffId: currentProfile?.staff_id || currentProfile?.id || 'owner-1',
    name: currentProfile?.full_name || 'Restaurant Owner',
    role: role || currentProfile?.role_id || 'owner',
  };

  // Core live operational state
  const [payments, setPayments] = useState(dbAdapter.getPayments());
  const [orders, setOrders] = useState(dbAdapter.getOrders());
  const [items, setItems] = useState(dbAdapter.getMenuItems());
  const [tables, setTables] = useState(dbAdapter.getTables());
  const [inventoryItems, setInventoryItems] = useState(dbAdapter.getInventoryItems());
  const [customers, setCustomers] = useState(dbAdapter.getCustomers());
  const [loyaltyAccounts, setLoyaltyAccounts] = useState(dbAdapter.getLoyaltyAccounts());
  const [loyaltyRewards, setLoyaltyRewards] = useState(dbAdapter.getLoyaltyRewards());
  const [settings, setSettings] = useState(dbAdapter.getSettings());
  const [waiterRoster, setWaiterRoster] = useState(dbAdapter.getWaiterAvailabilityRoster());
  const [abuseRecords, setAbuseRecords] = useState(dbAdapter.getCustomerAbuseRecords());
  const [abuseLogs, setAbuseLogs] = useState(dbAdapter.getAbuseAuditLogs());
  const [invoices, setInvoices] = useState<Invoice[]>(dbAdapter.getInvoices());
  const [verificationRequests, setVerificationRequests] = useState<PaymentVerificationRequest[]>(
    dbAdapter.getPaymentVerificationRequests()
  );
  const [onlineOrders, setOnlineOrders] = useState<OnlineOrder[]>([]);
  const [reservations, setReservations] = useState<TableReservation[]>([]);

  // Owner Cashier Desk State
  const [cashierInvoiceSearch, setCashierInvoiceSearch] = useState('');
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [selectedInvoiceOrder, setSelectedInvoiceOrder] = useState<Order | null>(null);
  const [selectedInvoiceOnlineOrder, setSelectedInvoiceOnlineOrder] = useState<OnlineOrder | null>(null);
  const [cashierRejectUpiReq, setCashierRejectUpiReq] = useState<PaymentVerificationRequest | null>(null);
  const [cashierRejectUpiReason, setCashierRejectUpiReason] = useState('UTR not found in bank statement.');
  const [cashierConfirmingPayment, setCashierConfirmingPayment] = useState<Payment | null>(null);
  const [cashierCashReceived, setCashierCashReceived] = useState(0);
  const [cashierCashBusy, setCashierCashBusy] = useState(false);
  const [cashierCashError, setCashierCashError] = useState<string | null>(null);
  const [cashierConfirmedResult, setCashierConfirmedResult] = useState<{ invoice: Invoice; stampAwarded: boolean } | null>(
    null
  );
  const [cashierSettlementOrder, setCashierSettlementOrder] = useState<Order | null>(null);
  const [cashierSettlementMethod, setCashierSettlementMethod] = useState<'CASH' | 'UPI' | 'CARD'>('CASH');
  const [cashierSettlementAmount, setCashierSettlementAmount] = useState(0);
  const [cashierSettlementCashTendered, setCashierSettlementCashTendered] = useState(0);
  const [cashierSettlementRef, setCashierSettlementRef] = useState('');
  const [cashierSettlementCloseSession, setCashierSettlementCloseSession] = useState(true);
  const [cashierSettlementKey, setCashierSettlementKey] = useState('');
  const [cashierSettlementBusy, setCashierSettlementBusy] = useState(false);
  const [cashierSettlementError, setCashierSettlementError] = useState<string | null>(null);
  const [cashierSettlementReceipt, setCashierSettlementReceipt] = useState<{
    invoice: Invoice;
    paymentStatus: string;
    balanceDue: number;
  } | null>(null);

  // Workspace navigation & filters
  const [ownerTab, setOwnerTab] = useState<OwnerWorkspaceTab>('OVERVIEW');
  const [dateRange, setDateRange] = useState<OwnerDateRange>('ALL');
  const [customerSubTab, setCustomerSubTab] = useState<'CUSTOMERS' | 'COUPONS'>('CUSTOMERS');
  const [customerSearch, setCustomerSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<OrderFilterMode>('ALL');
  const [refreshing, setRefreshing] = useState(false);

  // Feedback & action modals
  const [ownerFeedback, setOwnerFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [assignWaiterMap, setAssignWaiterMap] = useState<Record<string, string>>({});
  const [rejectingOrder, setRejectingOrder] = useState<Order | null>(null);
  const [rejectReason, setRejectReason] = useState('Unverified order rejected by Owner');

  // Order inspect / edit / delete modal state
  const [inspectingOrder, setInspectingOrder] = useState<Order | null>(null);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editOrderStatus, setEditOrderStatus] = useState<OrderStatus>('ACCEPTED');
  const [editOrderPaymentStatus, setEditOrderPaymentStatus] = useState<'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED'>('UNPAID');
  const [editCustomerName, setEditCustomerName] = useState('');
  const [editCustomerPhone, setEditCustomerPhone] = useState('');
  const [editSpecialNotes, setEditSpecialNotes] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState<Order | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Device moderation modal state
  const [moderatingRecord, setModeratingRecord] = useState<CustomerAbuseRecord | null>(null);
  const [moderationAction, setModerationAction] = useState<
    'REVIEWED' | 'TEMP_RESTRICTED' | 'PERMANENT_BLOCK' | 'UNBLOCKED' | 'FALSE_POSITIVE'
  >('TEMP_RESTRICTED');
  const [moderationReason, setModerationReason] = useState('Suspicious spam ordering activity reviewed by Owner');
  const [moderationMinutes, setModerationMinutes] = useState(30);
  const [moderationScope, setModerationScope] = useState<'RESTAURANT' | 'GLOBAL'>('RESTAURANT');

  const loadWebsiteData = async () => {
    try {
      const [fetchedOrders, fetchedReservations] = await Promise.all([
        websiteRepository.getOnlineOrdersForRestaurant(restaurantId),
        websiteRepository.getReservationsForRestaurant(restaurantId),
      ]);
      setOnlineOrders(fetchedOrders);
      setReservations(fetchedReservations);
    } catch {
      // Keep previous snapshot cleanly on transient read error
    }
  };

  useEffect(() => {
    const updateMetrics = () => {
      setPayments([...dbAdapter.getPayments()]);
      setOrders([...dbAdapter.getOrders()]);
      setItems([...dbAdapter.getMenuItems()]);
      setTables([...dbAdapter.getTables()]);
      setInventoryItems([...dbAdapter.getInventoryItems()]);
      setCustomers([...dbAdapter.getCustomers()]);
      setLoyaltyAccounts([...dbAdapter.getLoyaltyAccounts()]);
      setLoyaltyRewards([...dbAdapter.getLoyaltyRewards()]);
      setSettings(dbAdapter.getSettings());
      setWaiterRoster(dbAdapter.getWaiterAvailabilityRoster());
      setAbuseRecords([...dbAdapter.getCustomerAbuseRecords()]);
      setAbuseLogs([...dbAdapter.getAbuseAuditLogs()]);
      setInvoices([...dbAdapter.getInvoices()]);
      setVerificationRequests([...dbAdapter.getPaymentVerificationRequests()]);
    };

    updateMetrics();
    void loadWebsiteData();

    const unsubDb = dbAdapter.subscribe(updateMetrics);
    const unsubAbuse = abuseProtectionService.subscribe(updateMetrics);
    const unsubWeb = websiteRepository.subscribe(() => {
      void loadWebsiteData();
    });
    const routingInterval = setInterval(() => {
      dbAdapter.processPendingOrderRoutingTick();
    }, 5000);

    return () => {
      unsubDb();
      unsubAbuse();
      unsubWeb();
      clearInterval(routingInterval);
    };
  }, [restaurantId]);

  const totalTaxPct = Number(settings.cgst_rate || 0) + Number(settings.sgst_rate || 0);

  const metrics = useMemo(
    () =>
      computeOwnerExecutiveMetrics({
        payments,
        orders,
        onlineOrders,
        reservations,
        tables,
        inventoryItems,
        menuItems: items,
        abuseRecords,
        totalTaxPct,
        range: dateRange,
      }),
    [payments, orders, onlineOrders, reservations, tables, inventoryItems, items, abuseRecords, totalTaxPct, dateRange]
  );

  const pendingQrOrders = useMemo(
    () => orders.filter((o) => o.status === 'PENDING_CONFIRMATION'),
    [orders]
  );

  const pendingCashPayments = useMemo(
    () => payments.filter((p) => p.payment_method === 'CASH' && p.payment_status === 'PENDING'),
    [payments]
  );

  const pendingUpiVerifications = useMemo(
    () => verificationRequests.filter((r) => r.status === 'PENDING'),
    [verificationRequests]
  );

  const unpaidBillOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status !== 'PENDING_CONFIRMATION' &&
          o.status !== 'CANCELLED' &&
          o.status !== 'REJECTED' &&
          o.status !== 'EXPIRED' &&
          !isOnlineWebsiteOrderPayload(o) &&
          o.payment_status !== 'PAID'
      ),
    [orders]
  );

  const filteredCashierInvoices = useMemo(() => {
    const q = cashierInvoiceSearch.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        inv.invoice_number.toLowerCase().includes(q) ||
        (inv.customer_name || '').toLowerCase().includes(q) ||
        (inv.payment_method || '').toLowerCase().includes(q)
    );
  }, [invoices, cashierInvoiceSearch]);

  const flaggedOrBlockedRecords = useMemo(
    () =>
      abuseRecords.filter(
        (r) =>
          r.risk_level !== 'NORMAL' ||
          r.is_blocked ||
          r.rejected_orders_count > 0 ||
          r.abandoned_orders_count > 0 ||
          r.rapid_attempts_count > 0
      ),
    [abuseRecords]
  );

  const filteredLiveOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (orderFilter === 'PENDING_CONFIRMATION' && o.status !== 'PENDING_CONFIRMATION') return false;
      if (
        orderFilter === 'ACTIVE' &&
        !['NEW', 'PLACED', 'ACCEPTED', 'PREPARING', 'READY', 'READY_FOR_HANDOVER', 'PICKED_UP'].includes(o.status)
      ) {
        return false;
      }
      if (
        orderFilter === 'UNPAID' &&
        (o.payment_status === 'PAID' || ['CANCELLED', 'REJECTED', 'EXPIRED', 'PENDING_CONFIRMATION'].includes(o.status))
      ) {
        return false;
      }
      if (orderFilter === 'PAID' && o.payment_status !== 'PAID') return false;
      if (orderFilter === 'COMPLETED' && o.status !== 'COMPLETED' && o.status !== 'SERVED') return false;

      if (q) {
        const tbl = (o.table?.table_number || (o as any).table_number || '').toLowerCase();
        const num = (o.order_number || '').toLowerCase();
        const name = (o.customer_name || '').toLowerCase();
        const phone = (o.customer_phone || '').toLowerCase();
        if (!tbl.includes(q) && !num.includes(q) && !name.includes(q) && !phone.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [orders, orderFilter, orderSearch]);

  const customerDirectory = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    const accByCust = new Map(loyaltyAccounts.map((a) => [a.customer_id, a]));
    const rewardsByAcc = new Map<string, { unlocked: number; redeemed: number }>();
    loyaltyRewards.forEach((r) => {
      const cur = rewardsByAcc.get(r.loyalty_account_id) || { unlocked: 0, redeemed: 0 };
      cur.unlocked += 1;
      if (r.is_redeemed) cur.redeemed += 1;
      rewardsByAcc.set(r.loyalty_account_id, cur);
    });

    return customers
      .map((c) => {
        const account = accByCust.get(c.id);
        const rewardStats = account ? rewardsByAcc.get(account.id) : undefined;
        return {
          customer: c,
          activeStamps: account?.current_active_stamps ?? 0,
          totalStamps: account?.total_stamps_earned ?? 0,
          rewardsUnlocked: account?.total_rewards_unlocked ?? rewardStats?.unlocked ?? 0,
          rewardsRedeemed: account?.total_rewards_redeemed ?? rewardStats?.redeemed ?? 0,
        };
      })
      .filter((entry) => {
        if (!q) return true;
        return (
          entry.customer.full_name.toLowerCase().includes(q) ||
          entry.customer.phone.toLowerCase().includes(q) ||
          (entry.customer.email || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.totalStamps - a.totalStamps);
  }, [customers, loyaltyAccounts, loyaltyRewards, customerSearch]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await loadWebsiteData();
      setPayments([...dbAdapter.getPayments()]);
      setOrders([...dbAdapter.getOrders()]);
      setTables([...dbAdapter.getTables()]);
      setInventoryItems([...dbAdapter.getInventoryItems()]);
      setCustomers([...dbAdapter.getCustomers()]);
    } finally {
      setTimeout(() => setRefreshing(false), 300);
    }
  };

  const handleConfirmPendingOrder = async (order: Order) => {
    try {
      await dbAdapter.confirmPendingOrderAsync(order.id, ownerActor);
      setOwnerFeedback({
        type: 'success',
        message: `Confirmed QR order ${order.order_number} and dispatched to Kitchen.`,
      });
    } catch (err: unknown) {
      setOwnerFeedback({ type: 'error', message: (err as Error).message || 'Failed to confirm order.' });
    }
  };

  const handleRejectPendingOrder = async () => {
    if (!rejectingOrder || rejectReason.trim().length < 3) return;
    try {
      await dbAdapter.rejectPendingOrderAsync(rejectingOrder.id, rejectReason.trim(), ownerActor);
      setOwnerFeedback({
        type: 'success',
        message: `Rejected QR order ${rejectingOrder.order_number}.`,
      });
      setRejectingOrder(null);
    } catch (err: unknown) {
      setOwnerFeedback({ type: 'error', message: (err as Error).message || 'Failed to reject order.' });
    }
  };

  const handleAssignWaiter = (orderId: string) => {
    const waiterId = assignWaiterMap[orderId];
    if (!waiterId) return;
    try {
      dbAdapter.manualAssignPendingOrder(orderId, waiterId, ownerActor);
      setOwnerFeedback({ type: 'success', message: 'Pending order assigned to selected waiter.' });
    } catch (err: unknown) {
      setOwnerFeedback({ type: 'error', message: (err as Error).message || 'Assignment failed.' });
    }
  };

  const openEditOrderModal = (order: Order) => {
    setEditingOrder(order);
    setEditOrderStatus(order.status);
    setEditOrderPaymentStatus(
      order.payment_status === 'PAID' ||
        order.payment_status === 'PARTIALLY_PAID' ||
        order.payment_status === 'REFUNDED'
        ? order.payment_status
        : 'UNPAID'
    );
    setEditCustomerName(order.customer_name || '');
    setEditCustomerPhone(order.customer_phone || '');
    setEditSpecialNotes(order.special_notes || '');
  };

  const handleSaveOrderEdit = async () => {
    if (!editingOrder) return;
    setEditBusy(true);
    try {
      await dbAdapter.editOrderTransactionAsync(editingOrder.id, {
        status: editOrderStatus,
        payment_status: editOrderPaymentStatus,
        customer_name: editCustomerName,
        customer_phone: editCustomerPhone,
        special_notes: editSpecialNotes,
      });
      setOwnerFeedback({
        type: 'success',
        message: `Updated order ${editingOrder.order_number} successfully.`,
      });
      setEditingOrder(null);
    } catch (err: unknown) {
      setOwnerFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update order.',
      });
    } finally {
      setEditBusy(false);
    }
  };

  const handleConfirmDeleteOrder = async () => {
    if (!deletingOrder) return;
    setDeleteBusy(true);
    try {
      await dbAdapter.deleteOrderTransactionAsync(deletingOrder.id);
      setOwnerFeedback({
        type: 'success',
        message: `Order ${deletingOrder.order_number} permanently deleted.`,
      });
      setDeletingOrder(null);
    } catch (err: unknown) {
      setOwnerFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not delete order.',
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleAwardOwnerStamp = (customerId: string, customerName: string, customerPhone: string) => {
    try {
      const res = dbAdapter.awardStampForConfirmedOrder({
        orderId: `owner-manual-${Date.now()}`,
        customerId,
        customerPhone,
        customerName,
        confirmedByName: ownerActor.name,
      });
      if (res.awarded) {
        setOwnerFeedback({
          type: 'success',
          message: res.rewardUnlocked
            ? `Awarded +1 stamp to ${customerName} — reward voucher unlocked (${res.rewardUnlocked.voucher_code}).`
            : `Awarded +1 loyalty stamp to ${customerName}.`,
        });
      }
    } catch (err: unknown) {
      setOwnerFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to award loyalty stamp.',
      });
    }
  };

  const openModerationModal = (
    rec: CustomerAbuseRecord,
    action: 'REVIEWED' | 'TEMP_RESTRICTED' | 'PERMANENT_BLOCK' | 'UNBLOCKED' | 'FALSE_POSITIVE'
  ) => {
    setModeratingRecord(rec);
    setModerationAction(action);
    setModerationScope('RESTAURANT');
    setModerationMinutes(30);
    setModerationReason(
      action === 'FALSE_POSITIVE'
        ? 'Verified legitimate guest at dining table'
        : action === 'UNBLOCKED'
        ? 'Cleared by restaurant owner'
        : action === 'PERMANENT_BLOCK'
        ? 'Repeated fake or spam QR order submissions'
        : action === 'TEMP_RESTRICTED'
        ? 'Temporary cooldown for rapid unconfirmed submissions'
        : 'Reviewed by restaurant owner'
    );
  };

  const handleSubmitModeration = async () => {
    if (!moderatingRecord) return;
    try {
      await abuseProtectionService.applyModerationAction({
        restaurantId,
        deviceId: moderatingRecord.device_id,
        action: moderationAction,
        actor: ownerActor,
        reason: moderationReason.trim() || moderationAction,
        durationMinutes: moderationMinutes,
        scope: ownerActor.role === 'master_admin' ? moderationScope : 'RESTAURANT',
      });
      setOwnerFeedback({
        type: 'success',
        message: `Moderation action ${moderationAction} applied to ${moderatingRecord.masked_device_id}.`,
      });
      setModeratingRecord(null);
    } catch (err: unknown) {
      setOwnerFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to apply moderation action.',
      });
    }
  };

  const resolveOrderBillContext = (ord: Order) => {
    const extractedId = extractOnlineOrderId(ord.id);
    const linkedOnline =
      onlineOrders.find(
        (lo) =>
          (extractedId && lo.orderId === extractedId) ||
          (ord.order_number && lo.orderCode === ord.order_number)
      ) || undefined;
    const inv = dbAdapter.ensureInvoiceForOrder(ord, linkedOnline, ownerActor.staffId);
    return { inv, linkedOnline };
  };

  const resolveInvoiceContext = (inv: Invoice) => {
    const order = orders.find(
      (o) => (inv.order_id && o.id === inv.order_id) || o.table_session_id === inv.table_session_id
    );
    const onlineOrder = onlineOrders.find(
      (lo) =>
        (inv.order_id && extractOnlineOrderId(inv.order_id) === lo.orderId) ||
        `sess-web-${lo.orderId}` === inv.table_session_id
    );
    return { order, onlineOrder };
  };

  const handlePrintOrderBill = (ord: Order) => {
    const { inv, linkedOnline } = resolveOrderBillContext(ord);
    PDFInvoiceService.printInvoice(inv, restaurant, ord, linkedOnline);
  };

  const handleDownloadOrderBillPdf = (ord: Order) => {
    const { inv, linkedOnline } = resolveOrderBillContext(ord);
    void PDFInvoiceService.generateInvoicePDF(inv, restaurant, ord, linkedOnline);
  };

  const handlePrintInvoice = (inv: Invoice) => {
    const { order, onlineOrder } = resolveInvoiceContext(inv);
    PDFInvoiceService.printInvoice(inv, restaurant, order, onlineOrder);
  };

  const handleDownloadInvoicePdf = (inv: Invoice) => {
    const { order, onlineOrder } = resolveInvoiceContext(inv);
    void PDFInvoiceService.generateInvoicePDF(inv, restaurant, order, onlineOrder);
  };

  const handleOpenOwnerSettlement = (order: Order) => {
    const breakdown = dbAdapter.getOrderPaymentBreakdown(order.table_session_id, order.id);
    if (breakdown.balanceDue <= 0.01) {
      setOwnerFeedback({ type: 'error', message: 'Bill is already settled.' });
      return;
    }
    setCashierSettlementOrder(order);
    setCashierSettlementMethod(
      order.preferred_payment_mode === 'UPI_AT_COUNTER' || order.preferred_payment_mode === 'ONLINE_PREPAID'
        ? 'UPI'
        : 'CASH'
    );
    setCashierSettlementAmount(breakdown.balanceDue);
    setCashierSettlementCashTendered(Math.ceil(breakdown.balanceDue));
    setCashierSettlementRef('');
    setCashierSettlementCloseSession(
      !['PLACED', 'NEW', 'ACCEPTED', 'PREPARING', 'READY', 'READY_FOR_HANDOVER'].includes(order.status)
    );
    setCashierSettlementKey(`own-${order.table_session_id || order.id}-${Date.now()}`);
    setCashierSettlementError(null);
    setCashierSettlementReceipt(null);
  };

  const handleSubmitOwnerSettlement = async () => {
    if (!cashierSettlementOrder || cashierSettlementBusy) return;
    setCashierSettlementError(null);
    const breakdown = dbAdapter.getOrderPaymentBreakdown(
      cashierSettlementOrder.table_session_id,
      cashierSettlementOrder.id
    );
    if (cashierSettlementAmount <= 0 || cashierSettlementAmount > breakdown.balanceDue + 0.01) {
      setCashierSettlementError(`Enter an amount between ₹1 and ${formatCurrency(breakdown.balanceDue)}.`);
      return;
    }
    if (cashierSettlementMethod === 'CASH' && cashierSettlementCashTendered < cashierSettlementAmount) {
      setCashierSettlementError('Cash tendered is less than the payment amount.');
      return;
    }
    setCashierSettlementBusy(true);
    try {
      const res = await dbAdapter.recordOrderOrSessionPaymentAsync({
        restaurantId,
        tableSessionId: cashierSettlementOrder.table_session_id,
        orderId: cashierSettlementOrder.id,
        amount: cashierSettlementAmount,
        paymentMethod: cashierSettlementMethod,
        staffId: ownerActor.staffId,
        staffName: ownerActor.name,
        cashReceivedAmount: cashierSettlementMethod === 'CASH' ? cashierSettlementCashTendered : undefined,
        transactionRef: cashierSettlementRef.trim() || undefined,
        idempotencyKey: cashierSettlementKey,
        closeSessionOnFullSettlement: cashierSettlementCloseSession,
      });
      setCashierSettlementReceipt({
        invoice: res.invoice,
        paymentStatus: res.paymentStatus,
        balanceDue: res.balanceDue,
      });
      setOwnerFeedback({
        type: 'success',
        message: `Bill updated via ${cashierSettlementMethod} — Invoice #${res.invoice.invoice_number}.`,
      });
    } catch (err: unknown) {
      setCashierSettlementError((err as Error).message || 'Could not settle bill.');
    } finally {
      setCashierSettlementBusy(false);
    }
  };

  const handleOwnerConfirmPendingCash = async () => {
    if (!cashierConfirmingPayment || cashierCashBusy) return;
    setCashierCashError(null);
    if (cashierCashReceived < cashierConfirmingPayment.amount) {
      setCashierCashError('Received cash amount is less than bill total.');
      return;
    }
    setCashierCashBusy(true);
    try {
      const result = await dbAdapter.confirmPaymentAsync({
        restaurantId,
        paymentId: cashierConfirmingPayment.id,
        staffId: ownerActor.staffId,
        cashReceivedAmount: cashierCashReceived,
      });
      setCashierConfirmedResult(result);
      setOwnerFeedback({
        type: 'success',
        message: `Cash payment confirmed! Invoice #${result.invoice.invoice_number} generated.`,
      });
    } catch (err: unknown) {
      setCashierCashError((err as Error).message || 'Failed to confirm cash collection.');
    } finally {
      setCashierCashBusy(false);
    }
  };

  const handleOwnerApproveUpi = async (reqId: string) => {
    try {
      const result = await dbAdapter.approveUpiPaymentAsync(reqId, ownerActor.staffId);
      setOwnerFeedback({
        type: 'success',
        message: `UPI Payment approved! Invoice #${result.invoice.invoice_number} generated.`,
      });
      setSelectedInvoiceOrder(null);
      setSelectedInvoiceOnlineOrder(null);
      setSelectedInvoice(result.invoice);
    } catch (err: unknown) {
      setOwnerFeedback({ type: 'error', message: (err as Error).message || 'Failed to approve UPI payment.' });
    }
  };

  const handleOwnerRejectUpi = async () => {
    if (!cashierRejectUpiReq) return;
    try {
      await dbAdapter.rejectUpiPaymentAsync(cashierRejectUpiReq.id, ownerActor.staffId, cashierRejectUpiReason);
      setCashierRejectUpiReq(null);
      setOwnerFeedback({ type: 'success', message: 'UPI payment request rejected.' });
    } catch (err: unknown) {
      setOwnerFeedback({ type: 'error', message: (err as Error).message || 'Failed to reject UPI request.' });
    }
  };

  const totalWebsitePending = metrics.pendingWebsiteOrdersCount + metrics.pendingReservationsCount;
  const availableWaitersCount = waiterRoster.filter((w) => w.effectiveStatus === 'AVAILABLE').length;
  const stampsRequired = Number(settings.loyalty_stamps_for_reward || 5);

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Executive Header: Clean 3-Zone Hierarchy */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="min-w-0 flex items-center gap-3">
            <RestoLogo size="md" className="hidden sm:block border border-slate-200 shadow-sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
                <span>{restaurant?.name || 'RESTO OS'}</span>
                <span>·</span>
                <span>Owner Command Center</span>
                <span>·</span>
                <span className="text-slate-700 font-semibold">HackifyPro</span>
              </div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-0.5">
                Executive Operations & Revenue
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Date Range Segmented Control */}
            <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 border border-slate-200">
              {(
                [
                  { id: 'TODAY', label: 'Today' },
                  { id: '7D', label: '7 Days' },
                  { id: 'ALL', label: 'All Time' },
                ] as { id: OwnerDateRange; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateRange(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    dateRange === opt.id
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleManualRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              title="Refresh live data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => setOwnerTab('CASHIER')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                ownerTab === 'CASHIER'
                  ? 'bg-slate-900 text-white'
                  : 'bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100'
              }`}
            >
              <Banknote className="w-3.5 h-3.5" />
              <span>Cashier</span>
              {(pendingCashPayments.length + pendingUpiVerifications.length + unpaidBillOrders.length) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                  {pendingCashPayments.length + pendingUpiVerifications.length + unpaidBillOrders.length}
                </span>
              )}
            </button>

            <Link
              to="/owner/website"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-purple text-white text-xs font-semibold hover:opacity-95 transition-opacity whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Website CMS</span>
            </Link>

            <Link
              to="/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-800 text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Live Site</span>
            </Link>
          </div>
        </div>

        {/* Inline Feedback Alert */}
        {ownerFeedback && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between ${
              ownerFeedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            <span>{ownerFeedback.message}</span>
            <button
              type="button"
              onClick={() => setOwnerFeedback(null)}
              className="underline ml-4 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Primary Owner Workspace Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200">
          {(
            [
              { id: 'OVERVIEW', label: 'Overview & Financials', icon: BarChart3, count: 0 },
              {
                id: 'CASHIER',
                label: 'Cashier Desk',
                icon: Banknote,
                count: pendingCashPayments.length + pendingUpiVerifications.length + unpaidBillOrders.length,
              },
              {
                id: 'LIVE_ORDERS',
                label: 'Live Orders & Billing',
                icon: Receipt,
                count: metrics.pendingQrCount,
              },
              {
                id: 'WEBSITE_ORDERS',
                label: 'Website & Bookings',
                icon: ShoppingBag,
                count: totalWebsitePending,
              },
              {
                id: 'CUSTOMERS_COUPONS',
                label: 'Customers & Coupons',
                icon: Tag,
                count: 0,
              },
              {
                id: 'QR_SECURITY',
                label: 'QR & Device Security',
                icon: QrCode,
                count: metrics.flaggedDevicesCount,
              },
            ] as { id: OwnerWorkspaceTab; label: string; icon: React.ElementType; count: number }[]
          ).map((tab) => {
            const Icon = tab.icon;
            const active = ownerTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOwnerTab(tab.id)}
                className={`px-3.5 py-2.5 rounded-t-xl text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 border-b-2 -mb-[5px] ${
                  active
                    ? 'border-slate-900 text-slate-900 bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-100/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="tabular-nums text-[11px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded-md">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ============================================================ */}
        {/* TAB 1: OVERVIEW & FINANCIALS                                 */}
        {/* ============================================================ */}
        {ownerTab === 'OVERVIEW' && (
          <div className="space-y-6">
            {/* Actionable Operational Attention Strip (only renders real items needing attention) */}
            {(metrics.pendingQrCount > 0 ||
              totalWebsitePending > 0 ||
              metrics.lowStockItems.length > 0 ||
              metrics.unpaidBalanceTotal > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => setOwnerTab('LIVE_ORDERS')}
                  className="text-left p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Pending QR Approvals
                    </p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                      {metrics.pendingQrCount}
                    </p>
                  </div>
                  <UserCheck
                    className={`w-5 h-5 shrink-0 ${
                      metrics.pendingQrCount > 0 ? 'text-amber-600' : 'text-slate-300'
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setOwnerTab('WEBSITE_ORDERS')}
                  className="text-left p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Website Orders & Bookings
                    </p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                      {totalWebsitePending}
                    </p>
                  </div>
                  <ShoppingBag
                    className={`w-5 h-5 shrink-0 ${
                      totalWebsitePending > 0 ? 'text-brand-purple' : 'text-slate-300'
                    }`}
                  />
                </button>

                <Link
                  to={isOwnerRole ? '/owner/inventory' : '/admin/inventory'}
                  className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Low Stock Alerts
                    </p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                      {metrics.lowStockItems.length}
                    </p>
                  </div>
                  <AlertTriangle
                    className={`w-5 h-5 shrink-0 ${
                      metrics.lowStockItems.length > 0 ? 'text-red-600' : 'text-slate-300'
                    }`}
                  />
                </Link>

                <Link
                  to="/counter"
                  className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Open Unpaid Bills
                    </p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                      {formatCurrency(metrics.unpaidBalanceTotal)}
                    </p>
                  </div>
                  <CreditCard
                    className={`w-5 h-5 shrink-0 ${
                      metrics.unpaidBalanceTotal > 0 ? 'text-brand-orange' : 'text-slate-300'
                    }`}
                  />
                </Link>
              </div>
            )}

            {/* Primary 4-Card Executive Financial KPI Matrix */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Gross Revenue
                </span>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
                  {formatCurrency(metrics.grossSales)}
                </p>
                <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                  {metrics.paidTransactionsCount} settled payment{metrics.paidTransactionsCount === 1 ? '' : 's'} · Dine-in {formatCurrency(metrics.dineInRevenue)}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Est. Net Contribution
                </span>
                <p className="text-2xl font-bold text-brand-purple tabular-nums mt-1.5">
                  {formatCurrency(metrics.netProfit)}
                </p>
                <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                  Net sales {formatCurrency(metrics.netSales)} · 58% F&amp;B margin
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  GST Collected ({totalTaxPct}%)
                </span>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
                  {formatCurrency(metrics.totalTax)}
                </p>
                <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                  CGST {settings.cgst_rate || 0}% · SGST {settings.sgst_rate || 0}%
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Average Order Value
                </span>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
                  {formatCurrency(metrics.aov)}
                </p>
                <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
                  {metrics.completedOrdersCount} completed · {metrics.cancelledOrRejectedCount} cancelled/rejected
                </p>
              </div>
            </div>

            {/* Payment Channel Mix + Live Floor & Inventory Snapshot */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Payment Channel Breakdown */}
              <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Payment Channel Mix</h2>
                    <p className="text-xs text-slate-500">
                      Settled revenue split across Cash Desk, UPI, Card, and Website Online Checkout
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-slate-700 tabular-nums">
                    Total {formatCurrency(metrics.channels.total)}
                  </span>
                </div>

                {/* Single clean stacked proportion bar */}
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden flex">
                  {metrics.channels.cash.sharePct > 0 && (
                    <div
                      className="h-full bg-emerald-600"
                      style={{ width: `${metrics.channels.cash.sharePct}%` }}
                      title={`Cash: ${metrics.channels.cash.sharePct}%`}
                    />
                  )}
                  {metrics.channels.upi.sharePct > 0 && (
                    <div
                      className="h-full bg-brand-purple"
                      style={{ width: `${metrics.channels.upi.sharePct}%` }}
                      title={`UPI: ${metrics.channels.upi.sharePct}%`}
                    />
                  )}
                  {metrics.channels.card.sharePct > 0 && (
                    <div
                      className="h-full bg-blue-600"
                      style={{ width: `${metrics.channels.card.sharePct}%` }}
                      title={`Card: ${metrics.channels.card.sharePct}%`}
                    />
                  )}
                  {metrics.channels.online.sharePct > 0 && (
                    <div
                      className="h-full bg-brand-orange"
                      style={{ width: `${metrics.channels.online.sharePct}%` }}
                      title={`Online Website: ${metrics.channels.online.sharePct}%`}
                    />
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  {[
                    { label: 'Cash Desk', color: 'bg-emerald-600', data: metrics.channels.cash },
                    { label: 'UPI Verified', color: 'bg-brand-purple', data: metrics.channels.upi },
                    { label: 'Card POS', color: 'bg-blue-600', data: metrics.channels.card },
                    { label: 'Online Orders', color: 'bg-brand-orange', data: metrics.channels.online },
                  ].map((ch) => (
                    <div key={ch.label} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                        <span className={`w-2.5 h-2.5 rounded-sm ${ch.color} shrink-0`} />
                        <span>{ch.label}</span>
                      </div>
                      <p className="text-base font-bold text-slate-900 tabular-nums mt-1.5">
                        {formatCurrency(ch.data.amount)}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                        {ch.data.count} txn · {ch.data.sharePct}%
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Floor Occupancy & Business Readiness Summary */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col justify-between space-y-4">
                <div className="space-y-4">
                  <div className="pb-3 border-b border-slate-100">
                    <h2 className="text-sm font-bold text-slate-900">Floor & Resource Snapshot</h2>
                    <p className="text-xs text-slate-500">Live operational capacity across restaurant</p>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-slate-700">Dining Floor Occupancy</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                          {metrics.occupiedTablesCount} / {metrics.totalTablesCount} tables ({metrics.occupancyPct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-slate-900 rounded-full transition-all"
                          style={{ width: `${metrics.occupancyPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between py-2 border-t border-slate-100">
                      <span className="text-slate-600">Waiters Available On Floor</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {availableWaitersCount} / {waiterRoster.length}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-2 border-t border-slate-100">
                      <span className="text-slate-600">Registered Customers</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {customers.length}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-2 border-t border-slate-100">
                      <span className="text-slate-600">Active Menu Dishes</span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {items.filter((i) => i.is_available).length} / {items.length}
                      </span>
                    </div>

                    <div className="flex items-center justify-between py-2 border-t border-slate-100">
                      <span className="text-slate-600">Inventory Low-Stock Alerts</span>
                      <span
                        className={`font-bold tabular-nums ${
                          metrics.lowStockItems.length > 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {metrics.lowStockItems.length === 0
                          ? 'All healthy'
                          : `${metrics.lowStockItems.length} item${metrics.lowStockItems.length === 1 ? '' : 's'}`}
                      </span>
                    </div>
                  </div>
                </div>

                {metrics.lowStockItems.length > 0 && (
                  <Link
                    to={isOwnerRole ? '/owner/inventory' : '/admin/inventory'}
                    className="block text-center py-2 px-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-100 transition-colors"
                  >
                    Restock {metrics.lowStockItems[0].name}
                    {metrics.lowStockItems.length > 1 ? ` + ${metrics.lowStockItems.length - 1} more` : ''}
                  </Link>
                )}
              </div>
            </div>

            {/* Revenue Trend Chart + Top Performing Dishes */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-5 pb-3 border-b border-slate-100">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Hourly Order & Revenue Volume</h2>
                    <p className="text-xs text-slate-500">
                      Live distribution across dining and website orders
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-slate-700 tabular-nums">
                    Peak: {metrics.peakHourLabel}
                  </span>
                </div>

                <div className="h-64 w-full">
                  <Suspense
                    fallback={
                      <div className="h-full w-full flex items-center justify-center rounded-xl bg-slate-50 text-xs text-slate-400">
                        Loading revenue chart...
                      </div>
                    }
                  >
                    <OwnerRevenueChart data={metrics.hourlyData} />
                  </Suspense>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-6">
                <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100">
                  <h2 className="text-sm font-bold text-slate-900">Top Revenue Dishes</h2>
                  <Link
                    to={isOwnerRole ? '/owner/menu' : '/admin/menu'}
                    className="text-xs font-semibold text-brand-purple hover:underline"
                  >
                    Manage Menu
                  </Link>
                </div>

                {metrics.topDishes.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No dish sales recorded in the selected date range yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {metrics.topDishes.map((dish, idx) => (
                      <div
                        key={dish.name}
                        className="flex items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-600 font-bold flex items-center justify-center text-[11px] tabular-nums shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{dish.name}</p>
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              {dish.sales} sold
                            </p>
                          </div>
                        </div>
                        <span className="font-bold text-slate-900 tabular-nums shrink-0">
                          {formatCurrency(dish.revenue)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Live Waiter Floor Roster & Escalated QR Confirmations */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Waiter Floor Roster & Pending QR Confirmations
                  </h2>
                  <p className="text-xs text-slate-500">
                    {availableWaitersCount} available · {pendingQrOrders.length} awaiting confirmation
                  </p>
                </div>
                {!isOwnerRole && (
                  <Link
                    to="/admin/staff"
                    className="text-xs font-semibold text-brand-purple hover:underline whitespace-nowrap shrink-0"
                  >
                    Manage Staff & Custom Roles →
                  </Link>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {waiterRoster.length === 0 ? (
                  <p className="text-xs text-slate-500 col-span-full">
                    No floor waiter accounts configured yet.
                  </p>
                ) : (
                  waiterRoster.map((w) => (
                    <div
                      key={w.staffId}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-slate-900 truncate">{w.name}</strong>
                        <span
                          className={`text-[11px] font-bold uppercase ${
                            w.effectiveStatus === 'AVAILABLE'
                              ? 'text-emerald-700'
                              : w.effectiveStatus === 'BUSY'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {w.effectiveStatus}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        Pending {w.activePendingCount} · Tables {w.activeTableCount}
                        {w.isStaleHeartbeat ? ' · Stale signal' : ''}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {pendingQrOrders.length > 0 && (
                <div className="space-y-3 pt-3 border-t border-slate-100">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700">
                    Orders Awaiting Confirmation ({pendingQrOrders.length})
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {pendingQrOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className={`p-4 rounded-xl border space-y-3 text-xs ${
                          ord.escalated_to_owner
                            ? 'bg-red-50/50 border-red-200'
                            : 'bg-amber-50/40 border-amber-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">
                            Table {ord.table?.table_number || (ord as any).table_number || 'T-00'} · {ord.order_number}
                          </span>
                          <span
                            className={`text-[11px] font-bold uppercase ${
                              ord.escalated_to_owner ? 'text-red-700' : 'text-slate-600'
                            }`}
                          >
                            {ord.escalated_to_owner
                              ? 'Escalated'
                              : ord.assigned_waiter_name || 'Unassigned'}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          {ord.items.map((i) => `${i.quantity}x ${i.item_name}`).join(', ')} ·{' '}
                          <strong className="text-slate-900 tabular-nums">{formatCurrency(ord.total_amount)}</strong>
                        </p>
                        <div className="flex items-center gap-2">
                          <select
                            value={assignWaiterMap[ord.id] || ''}
                            onChange={(e) =>
                              setAssignWaiterMap((prev) => ({ ...prev, [ord.id]: e.target.value }))
                            }
                            className="flex-1 p-1.5 border border-slate-300 rounded-lg text-xs bg-white"
                          >
                            <option value="">Assign waiter...</option>
                            {waiterRoster.map((w) => (
                              <option key={w.staffId} value={w.staffId}>
                                {w.name} ({w.effectiveStatus})
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!assignWaiterMap[ord.id]}
                            onClick={() => handleAssignWaiter(ord.id)}
                          >
                            Assign
                          </Button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            size="sm"
                            variant="danger"
                            leftIcon={<X className="w-3.5 h-3.5" />}
                            onClick={() => {
                              setRejectingOrder(ord);
                              setRejectReason('Unverified order rejected by Owner');
                            }}
                          >
                            Reject
                          </Button>
                          <Button
                            size="sm"
                            variant="success"
                            leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                            onClick={() => handleConfirmPendingOrder(ord)}
                          >
                            Confirm &amp; Send
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Clean Quick-Jump Operations Dock */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-3">
                Direct Terminal &amp; Department Controls
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {(isOwnerRole
                  ? [
                      { to: '/counter', label: 'Cash Counter', icon: CreditCard },
                      { to: '/waiter', label: 'Waiter Desk', icon: UserCheck },
                      { to: '/kitchen', label: 'Kitchen KDS', icon: ChefHat },
                      { to: '/owner/menu', label: 'Menu Manager', icon: UtensilsCrossed },
                      { to: '/owner/inventory', label: 'Inventory Stock', icon: Package },
                      { to: '/owner/website', label: 'Website CMS', icon: Globe },
                    ]
                  : [
                      { to: '/counter', label: 'Cash Counter', icon: CreditCard },
                      { to: '/waiter', label: 'Waiter Desk', icon: UserCheck },
                      { to: '/kitchen', label: 'Kitchen KDS', icon: ChefHat },
                      { to: '/admin/menu', label: 'Menu Manager', icon: UtensilsCrossed },
                      { to: '/admin/staff', label: 'Staff & Roles', icon: Users },
                      { to: '/admin/inventory', label: 'Inventory CRUD', icon: Package },
                      { to: '/admin/settings', label: 'Settings', icon: Settings },
                    ]
                ).map((link) => {
                  const Icon = link.icon;
                  return (
                    <Link
                      key={link.to}
                      to={link.to}
                      className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 hover:border-slate-400 hover:bg-slate-50 transition-colors text-xs font-semibold text-slate-800 whitespace-nowrap"
                    >
                      <Icon className="w-4 h-4 text-slate-500 shrink-0" />
                      <span className="truncate">{link.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 2: OWNER CASHIER DESK (BILL SETTLEMENT, UPI & PRINT)     */}
        {/* ============================================================ */}
        {ownerTab === 'CASHIER' && (
          <div className="space-y-6">
            {/* Cashier Header & Full POS Terminal Link */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Banknote className="w-5 h-5 text-brand-orange" />
                  <span>Owner Cashier &amp; Settlement Desk</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Collect Cash / UPI / Card bills, verify UPI UTR requests, and print or download GST invoices in one click.
                </p>
              </div>
              <Link
                to="/counter"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Open Full Cash Counter Terminal</span>
              </Link>
            </div>

            {/* Cashier KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Cash Channel
                </span>
                <p className="text-xl font-bold text-slate-900 tabular-nums mt-1">
                  {formatCurrency(metrics.channels.cash.amount)}
                </p>
                <span className="text-[11px] text-emerald-700 font-medium">
                  {metrics.channels.cash.count} cash txns
                </span>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  UPI &amp; Online
                </span>
                <p className="text-xl font-bold text-brand-purple tabular-nums mt-1">
                  {formatCurrency(metrics.channels.upi.amount + metrics.channels.card.amount + metrics.channels.online.amount)}
                </p>
                <span className="text-[11px] text-slate-500 font-medium">
                  {pendingUpiVerifications.length} pending UTR checks
                </span>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                  Open Unpaid Bills
                </span>
                <p className="text-xl font-bold text-brand-orange tabular-nums mt-1">
                  {unpaidBillOrders.length}
                </p>
                <span className="text-[11px] text-slate-500 font-medium">
                  Due {formatCurrency(metrics.unpaidBalanceTotal)}
                </span>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Settled Invoices
                </span>
                <p className="text-xl font-bold text-slate-900 tabular-nums mt-1">
                  {invoices.length}
                </p>
                <span className="text-[11px] text-slate-500 font-medium">
                  1-Click Print &amp; PDF ready
                </span>
              </div>
            </div>

            {/* Pending UPI Verification Requests */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-brand-orange" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Pending UPI Payment Verifications ({pendingUpiVerifications.length})
                  </h3>
                </div>
                <span className="text-xs text-slate-500">Match UTR before approving</span>
              </div>
              {pendingUpiVerifications.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No pending UPI verification requests.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Table</th>
                        <th className="py-2 px-3">Order #</th>
                        <th className="py-2 px-3">Customer</th>
                        <th className="py-2 px-3">UTR / Ref</th>
                        <th className="py-2 px-3 text-right">Amount</th>
                        <th className="py-2 pl-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pendingUpiVerifications.map((req) => (
                        <tr key={req.id}>
                          <td className="py-2.5 pr-3 font-bold text-slate-900">Table {req.table_number}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">{req.order_number}</td>
                          <td className="py-2.5 px-3 text-slate-700">{req.customer_name || 'Guest'}</td>
                          <td className="py-2.5 px-3 font-mono font-bold text-brand-purple">{req.transaction_reference}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums">
                            {formatCurrency(req.submitted_amount)}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="success"
                                className="text-xs py-1 px-2.5"
                                leftIcon={<Check className="w-3.5 h-3.5" />}
                                onClick={() => handleOwnerApproveUpi(req.id)}
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                className="text-xs py-1 px-2.5"
                                onClick={() => {
                                  setCashierRejectUpiReq(req);
                                  setCashierRejectUpiReason('UTR could not be verified in bank statement.');
                                }}
                              >
                                Reject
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

            {/* Pending Cash Collections + Unpaid Dine-In Bills */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">
                  Pending Cash Desk Requests ({pendingCashPayments.length})
                </h3>
                {pendingCashPayments.length === 0 ? (
                  <p className="text-xs text-slate-500 py-5 text-center">No pending cash payment requests.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {pendingCashPayments.map((pay) => {
                      const tbl = tables.find((t) => t.id === pay.table_id);
                      return (
                        <div key={pay.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                          <div>
                            <p className="font-bold text-slate-900">
                              Table {tbl?.table_number || pay.table_id}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {formatDateTime(pay.created_at)}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <strong className="text-sm font-bold text-brand-orange tabular-nums">
                              {formatCurrency(pay.amount)}
                            </strong>
                            <Button
                              size="sm"
                              variant="orange"
                              leftIcon={<Banknote className="w-3.5 h-3.5" />}
                              onClick={() => {
                                setCashierConfirmingPayment(pay);
                                setCashierCashReceived(Math.ceil(pay.amount));
                                setCashierCashError(null);
                                setCashierConfirmedResult(null);
                              }}
                            >
                              Collect Cash
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">
                  Open Unpaid Dine-In Bills ({unpaidBillOrders.length})
                </h3>
                {unpaidBillOrders.length === 0 ? (
                  <p className="text-xs text-slate-500 py-5 text-center">All active dine-in orders are paid.</p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {unpaidBillOrders.map((ord) => (
                      <div key={ord.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">
                            Table {ord.table?.table_number || (ord as any).table_number || '—'} · {ord.order_number}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {ord.customer_name || 'Walk-in Guest'} · {ord.status.replace(/_/g, ' ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <strong className="text-sm font-bold text-slate-900 tabular-nums">
                            {formatCurrency(ord.balance_due ?? ord.total_amount)}
                          </strong>
                          <Button
                            size="sm"
                            variant="orange"
                            leftIcon={<Banknote className="w-3.5 h-3.5" />}
                            onClick={() => handleOpenOwnerSettlement(ord)}
                          >
                            Settle Bill
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Settled Tax Invoices with 1-Click Print & Single PDF Download */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Settled Tax Invoices ({filteredCashierInvoices.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Direct 1-click thermal print or single-file PDF invoice download
                  </p>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={cashierInvoiceSearch}
                    onChange={(e) => setCashierInvoiceSearch(e.target.value)}
                    placeholder="Search invoice #, guest, method..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-purple"
                  />
                </div>
              </div>

              {filteredCashierInvoices.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No settled invoices match your search.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2.5 pr-3">Invoice No</th>
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">Method</th>
                        <th className="py-2.5 px-3 text-right">Total</th>
                        <th className="py-2.5 px-3">Issued</th>
                        <th className="py-2.5 pl-3 text-right">1-Click Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCashierInvoices.slice(0, 30).map((inv) => (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pr-3 font-mono font-bold text-brand-purple">{inv.invoice_number}</td>
                          <td className="py-2.5 px-3 text-slate-800">{inv.customer_name || 'Walk-in Guest'}</td>
                          <td className="py-2.5 px-3 font-semibold text-emerald-700">{inv.payment_method}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums">
                            {formatCurrency(inv.total_amount)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 tabular-nums">{formatDateTime(inv.issued_at)}</td>
                          <td className="py-2.5 pl-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="primary"
                                className="text-xs py-1 px-2"
                                leftIcon={<Printer className="w-3 h-3" />}
                                onClick={() => handlePrintInvoice(inv)}
                              >
                                Print
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs py-1 px-2"
                                leftIcon={<Download className="w-3 h-3" />}
                                onClick={() => handleDownloadInvoicePdf(inv)}
                              >
                                PDF
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="text-xs py-1 px-2"
                                leftIcon={<Eye className="w-3 h-3" />}
                                onClick={() => {
                                  const ctx = resolveInvoiceContext(inv);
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
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 3: LIVE ORDERS & BILLING CONTROL                         */}
        {/* ============================================================ */}
        {ownerTab === 'LIVE_ORDERS' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Live Dine-In Orders &amp; Transaction Control ({filteredLiveOrders.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Inspect, confirm, edit status or payment state, or remove invalid transactions
                </p>
              </div>
              <div className="relative w-full md:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search order #, table, or guest..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-purple"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${orders.length})` },
                  { id: 'PENDING_CONFIRMATION', label: `Pending (${pendingQrOrders.length})` },
                  { id: 'ACTIVE', label: 'Active Kitchen' },
                  { id: 'UNPAID', label: 'Unpaid Bills' },
                  { id: 'PAID', label: 'Paid' },
                  { id: 'COMPLETED', label: 'Completed' },
                ] as { id: OrderFilterMode; label: string }[]
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOrderFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    orderFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredLiveOrders.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                No orders match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-3 pr-3">Order</th>
                      <th className="py-3 px-3">Table &amp; Guest</th>
                      <th className="py-3 px-3">Items</th>
                      <th className="py-3 px-3 text-right">Total</th>
                      <th className="py-3 px-3">Order Status</th>
                      <th className="py-3 px-3">Payment</th>
                      <th className="py-3 pl-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLiveOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-3">
                          <p className="font-bold text-slate-900">{ord.order_number}</p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {formatDateTime(ord.created_at)}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-slate-900">
                            Table {ord.table?.table_number || (ord as any).table_number || '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {ord.customer_name || 'Walk-in Guest'}
                            {ord.customer_phone ? ` · ${ord.customer_phone}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-3 max-w-[220px]">
                          <p className="truncate text-slate-700">
                            {(ord.items || []).map((i) => `${i.quantity}x ${i.item_name}`).join(', ') || '—'}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCurrency(ord.total_amount)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <OrderStatusBadge status={ord.status} />
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <PaymentStatusBadge status={ord.payment_status || 'UNPAID'} />
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {ord.status === 'PENDING_CONFIRMATION' && (
                              <button
                                type="button"
                                onClick={() => handleConfirmPendingOrder(ord)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                              >
                                Confirm
                              </button>
                            )}
                            {ord.payment_status !== 'PAID' &&
                              !isOnlineWebsiteOrderPayload(ord) &&
                              !['PENDING_CONFIRMATION', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(ord.status) && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenOwnerSettlement(ord)}
                                  className="px-2.5 py-1 rounded-lg bg-brand-orange text-white text-[11px] font-semibold hover:opacity-95"
                                >
                                  Settle
                                </button>
                              )}
                            {(ord.payment_status === 'PAID' || isOnlineWebsiteOrderPayload(ord)) &&
                              ord.status !== 'CANCELLED' &&
                              ord.status !== 'REJECTED' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handlePrintOrderBill(ord)}
                                    className="px-2 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800 inline-flex items-center gap-1"
                                    title="1-Click Print Bill"
                                  >
                                    <Printer className="w-3 h-3" />
                                    <span>Print</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadOrderBillPdf(ord)}
                                    className="px-2 py-1 rounded-lg border border-slate-200 text-slate-700 text-[11px] font-semibold hover:bg-slate-100 inline-flex items-center gap-1"
                                    title="Download Single PDF"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>PDF</span>
                                  </button>
                                </>
                              )}
                            <button
                              type="button"
                              onClick={() => setInspectingOrder(ord)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                              title="Inspect items"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditOrderModal(ord)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                              title="Edit / fix status"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingOrder(ord)}
                              className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                              title="Delete transaction"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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

        {/* ============================================================ */}
        {/* TAB 3: WEBSITE BOOKINGS & ONLINE ORDERS                      */}
        {/* ============================================================ */}
        {ownerTab === 'WEBSITE_ORDERS' && <WebsiteBookingsAndOrdersPanel theme="light" />}

        {/* ============================================================ */}
        {/* TAB 4: REGISTERED CUSTOMERS, LOYALTY & PROMO COUPONS         */}
        {/* ============================================================ */}
        {ownerTab === 'CUSTOMERS_COUPONS' && (
          <div className="space-y-5">
            <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-white border border-slate-200">
              <button
                type="button"
                onClick={() => setCustomerSubTab('CUSTOMERS')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                  customerSubTab === 'CUSTOMERS'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Award className="w-3.5 h-3.5" />
                <span>Registered Customers &amp; Stamps ({customers.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCustomerSubTab('COUPONS')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                  customerSubTab === 'COUPONS'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>Promo Coupons &amp; Limits</span>
              </button>
            </div>

            {customerSubTab === 'COUPONS' ? (
              <CouponManagerPanel
                theme="light"
                actorName={ownerActor.name}
                actorRole={ownerActor.role}
              />
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Registered Customer &amp; Loyalty Directory
                    </h2>
                    <p className="text-xs text-slate-500">
                      {stampsRequired} stamps unlock {settings.loyalty_reward_name || 'Complimentary Reward'} · Auto-stamped on confirmed orders
                    </p>
                  </div>
                  <div className="relative w-full sm:w-72">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Search name, phone, or email..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-purple"
                    />
                  </div>
                </div>

                {customerDirectory.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    No registered customers found yet. Customers appear automatically when they order or join loyalty.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          <th className="py-3 pr-3">Customer</th>
                          <th className="py-3 px-3">Phone</th>
                          <th className="py-3 px-3">Active Stamps</th>
                          <th className="py-3 px-3">Lifetime Stamps</th>
                          <th className="py-3 px-3">Rewards</th>
                          <th className="py-3 pl-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {customerDirectory.map((row) => (
                          <tr key={row.customer.id} className="hover:bg-slate-50/70">
                            <td className="py-3 pr-3">
                              <p className="font-semibold text-slate-900">{row.customer.full_name}</p>
                              {row.customer.email && (
                                <p className="text-[11px] text-slate-500">{row.customer.email}</p>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-700 tabular-nums">
                              {row.customer.phone || '—'}
                            </td>
                            <td className="py-3 px-3 font-bold text-brand-purple tabular-nums">
                              {row.activeStamps} / {stampsRequired}
                            </td>
                            <td className="py-3 px-3 text-slate-700 tabular-nums">
                              {row.totalStamps}
                            </td>
                            <td className="py-3 px-3 text-slate-700 tabular-nums">
                              {row.rewardsUnlocked} unlocked · {row.rewardsRedeemed} redeemed
                            </td>
                            <td className="py-3 pl-3 text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                leftIcon={<Stamp className="w-3.5 h-3.5" />}
                                onClick={() =>
                                  handleAwardOwnerStamp(
                                    row.customer.id,
                                    row.customer.full_name,
                                    row.customer.phone
                                  )
                                }
                              >
                                +1 Stamp
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 5: QR ANALYTICS & DEVICE SECURITY                        */}
        {/* ============================================================ */}
        {ownerTab === 'QR_SECURITY' && (
          <div className="space-y-6">
            <QRAnalyticsAndSecurityPanel />

            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5 text-brand-orange" />
                  <div>
                    <h2 className="font-bold text-slate-900 text-sm">
                      Fake Order Protection &amp; Device Moderation
                    </h2>
                    <p className="text-xs text-slate-500">
                      Review flagged devices, apply restrictions or blocks, and inspect moderation audit logs
                    </p>
                  </div>
                </div>
                <span className="text-xs text-slate-500 tabular-nums">
                  {flaggedOrBlockedRecords.length} monitored device{flaggedOrBlockedRecords.length === 1 ? '' : 's'}
                </span>
              </div>

              {flaggedOrBlockedRecords.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                  <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto mb-2 opacity-70" />
                  <p className="font-semibold text-slate-700">No suspicious or blocked devices recorded.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {flaggedOrBlockedRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{rec.masked_device_id}</span>
                          <span className="text-slate-400">·</span>
                          <span
                            className={`font-bold uppercase ${
                              rec.is_blocked || rec.risk_level === 'BLOCKED'
                                ? 'text-red-700'
                                : rec.risk_level === 'TEMPORARILY_RESTRICTED'
                                ? 'text-orange-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {rec.risk_level} ({rec.risk_score}/100)
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-600">Scope: {rec.block_scope}</span>
                        </div>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          Table {rec.last_table_number || rec.last_table_id || '—'} · {formatDateTime(rec.last_event_at)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-white p-2.5 rounded-lg border border-slate-200 tabular-nums">
                        <span>Rejected: <strong>{rec.rejected_orders_count}</strong></span>
                        <span>Abandoned: <strong>{rec.abandoned_orders_count}</strong></span>
                        <span>Cancelled: <strong>{rec.cancelled_orders_count}</strong></span>
                        <span>Rapid Bursts: <strong>{rec.rapid_attempts_count}</strong></span>
                      </div>

                      {rec.trigger_reason && (
                        <p className="text-[11px] text-slate-600">
                          <strong>Reason:</strong> {rec.trigger_reason}
                        </p>
                      )}

                      {rec.restricted_until && (
                        <p className="text-[11px] text-orange-700 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Cooldown until {formatDateTime(rec.restricted_until)}</span>
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button size="sm" variant="outline" onClick={() => openModerationModal(rec, 'REVIEWED')}>
                          Mark Reviewed
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => openModerationModal(rec, 'TEMP_RESTRICTED')}>
                          Temp Restrict
                        </Button>
                        {!rec.is_blocked ? (
                          <Button
                            size="sm"
                            variant="danger"
                            leftIcon={<Ban className="w-3.5 h-3.5" />}
                            onClick={() => openModerationModal(rec, 'PERMANENT_BLOCK')}
                          >
                            Block Device
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="success"
                            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                            onClick={() => openModerationModal(rec, 'UNBLOCKED')}
                          >
                            Unblock
                          </Button>
                        )}
                        <Button size="sm" variant="secondary" onClick={() => openModerationModal(rec, 'FALSE_POSITIVE')}>
                          False Positive
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {abuseLogs.length > 0 && (
                <div className="pt-4 border-t border-slate-100 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Recent Moderation Audit Log ({abuseLogs.length})
                  </h3>
                  <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50 text-[11px]">
                    {abuseLogs.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-slate-800 mr-2">{entry.masked_device_id}</span>
                          <span className="font-bold text-slate-700 mr-2">{entry.action}</span>
                          <span className="text-slate-600">{entry.reason}</span>
                        </div>
                        <span className="text-slate-500 tabular-nums">
                          {entry.actor_name ? `${entry.actor_name} · ` : ''}{formatDateTime(entry.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Inspect Order Modal */}
      <Modal
        isOpen={Boolean(inspectingOrder)}
        onClose={() => setInspectingOrder(null)}
        title={inspectingOrder ? `Order ${inspectingOrder.order_number}` : 'Order Details'}
        description={
          inspectingOrder
            ? `Table ${inspectingOrder.table?.table_number || (inspectingOrder as any).table_number || '—'} · ${formatDateTime(inspectingOrder.created_at)}`
            : undefined
        }
      >
        {inspectingOrder && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <p className="text-slate-500">Customer</p>
                <p className="font-semibold text-slate-900 mt-0.5">
                  {inspectingOrder.customer_name || 'Walk-in Guest'}
                </p>
                {inspectingOrder.customer_phone && (
                  <p className="text-slate-500 font-mono">{inspectingOrder.customer_phone}</p>
                )}
              </div>
              <div className="text-right">
                <p className="text-slate-500">Status</p>
                <div className="mt-1 flex justify-end gap-1.5">
                  <OrderStatusBadge status={inspectingOrder.status} />
                  <PaymentStatusBadge status={inspectingOrder.payment_status || 'UNPAID'} />
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {(inspectingOrder.items || []).map((item, idx) => (
                <div key={`${item.id}-${idx}`} className="p-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {item.quantity}x {item.item_name}
                    </p>
                    {item.special_instructions && (
                      <p className="text-[11px] text-slate-500">Note: {item.special_instructions}</p>
                    )}
                  </div>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {formatCurrency(item.total_price || item.unit_price * item.quantity)}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-sm font-bold text-slate-900 tabular-nums">
              <span>Grand Total</span>
              <span>{formatCurrency(inspectingOrder.total_amount)}</span>
            </div>

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setInspectingOrder(null)}>
                Close
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  const target = inspectingOrder;
                  setInspectingOrder(null);
                  openEditOrderModal(target);
                }}
              >
                Edit Order
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit / Fix Order Modal */}
      <Modal
        isOpen={Boolean(editingOrder)}
        onClose={() => setEditingOrder(null)}
        title={editingOrder ? `Edit Order ${editingOrder.order_number}` : 'Edit Order'}
        description="Update order fulfillment status, payment state, or guest details"
      >
        {editingOrder && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Order Status</label>
                <select
                  value={editOrderStatus}
                  onChange={(e) => setEditOrderStatus(e.target.value as OrderStatus)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white"
                >
                  {EDITABLE_ORDER_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Payment Status</label>
                <select
                  value={editOrderPaymentStatus}
                  onChange={(e) => setEditOrderPaymentStatus(e.target.value as any)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="UNPAID">UNPAID</option>
                  <option value="PARTIALLY_PAID">PARTIALLY PAID</option>
                  <option value="PAID">PAID</option>
                  <option value="REFUNDED">REFUNDED</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Guest Name</label>
                <input
                  type="text"
                  value={editCustomerName}
                  onChange={(e) => setEditCustomerName(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Guest Phone</label>
                <input
                  type="text"
                  value={editCustomerPhone}
                  onChange={(e) => setEditCustomerPhone(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Notes</label>
              <input
                type="text"
                value={editSpecialNotes}
                onChange={(e) => setEditSpecialNotes(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-xl"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => setEditingOrder(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" disabled={editBusy} onClick={handleSaveOrderEdit}>
                {editBusy ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Order Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingOrder)}
        onClose={() => setDeletingOrder(null)}
        title="Delete Order Transaction?"
        description="This permanently removes the order and linked kitchen tickets from Firestore."
      >
        {deletingOrder && (
          <div className="space-y-4 text-xs">
            <p className="text-slate-600">
              Permanently delete <strong>{deletingOrder.order_number}</strong> (
              <strong className="tabular-nums">{formatCurrency(deletingOrder.total_amount)}</strong>)?
            </p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDeletingOrder(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={deleteBusy}
                onClick={handleConfirmDeleteOrder}
              >
                {deleteBusy ? 'Deleting...' : 'Delete Permanently'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reject Pending Order Modal */}
      <Modal
        isOpen={Boolean(rejectingOrder)}
        onClose={() => setRejectingOrder(null)}
        title={rejectingOrder ? `Reject QR Order ${rejectingOrder.order_number}` : 'Reject Order'}
        description="Rejected orders never reach the Kitchen."
      >
        <div className="space-y-4 text-xs">
          <input
            type="text"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-xl"
            placeholder="Reason for rejecting..."
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setRejectingOrder(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={rejectReason.trim().length < 3}
              onClick={handleRejectPendingOrder}
            >
              Confirm Reject
            </Button>
          </div>
        </div>
      </Modal>

      {/* Device Moderation Action Modal */}
      <Modal
        isOpen={Boolean(moderatingRecord)}
        onClose={() => setModeratingRecord(null)}
        title={moderatingRecord ? `Moderate Device ${moderatingRecord.masked_device_id}` : 'Moderate Device'}
        description="Every moderation change writes an immutable audit log entry"
      >
        {moderatingRecord && (
          <div className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Action</label>
              <select
                value={moderationAction}
                onChange={(e) => setModerationAction(e.target.value as any)}
                className="w-full p-2.5 border border-slate-300 rounded-xl bg-white"
              >
                <option value="REVIEWED">Mark Reviewed</option>
                <option value="TEMP_RESTRICTED">Temporarily Restrict</option>
                <option value="PERMANENT_BLOCK">Permanently Block Device</option>
                <option value="UNBLOCKED">Unblock / Clear Restrictions</option>
                <option value="FALSE_POSITIVE">Mark False Positive &amp; Reset Score</option>
              </select>
            </div>

            {moderationAction === 'TEMP_RESTRICTED' && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cooldown Duration (Minutes)</label>
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={moderationMinutes}
                  onChange={(e) => setModerationMinutes(parseInt(e.target.value, 10) || 30)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl"
                />
              </div>
            )}

            {moderationAction === 'PERMANENT_BLOCK' && ownerActor.role === 'master_admin' && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Block Scope (Master Admin)</label>
                <select
                  value={moderationScope}
                  onChange={(e) => setModerationScope(e.target.value as 'RESTAURANT' | 'GLOBAL')}
                  className="w-full p-2.5 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="RESTAURANT">This Restaurant Only</option>
                  <option value="GLOBAL">Global Network Block</option>
                </select>
              </div>
            )}

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Audit Reason</label>
              <input
                type="text"
                value={moderationReason}
                onChange={(e) => setModerationReason(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-xl"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setModeratingRecord(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" onClick={handleSubmitModeration}>
                Apply &amp; Log Action
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Owner Cashier: Cash Collection Modal */}
      <Modal
        isOpen={Boolean(cashierConfirmingPayment)}
        onClose={() => setCashierConfirmingPayment(null)}
        maxWidth={cashierConfirmedResult ? 'lg' : 'md'}
        title="Collect & Confirm Cash Payment"
        description="Verify physical cash received from guest"
      >
        {cashierConfirmedResult ? (
          <div className="space-y-4 py-1">
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center text-xs text-emerald-800 font-semibold">
              Payment confirmed! Invoice #{cashierConfirmedResult.invoice.invoice_number} ready.
            </div>
            <PrintableInvoice invoice={cashierConfirmedResult.invoice} restaurant={restaurant} />
            <Button className="w-full" variant="outline" onClick={() => setCashierConfirmingPayment(null)}>
              Done
            </Button>
          </div>
        ) : (
          cashierConfirmingPayment && (
            <div className="space-y-4 text-xs">
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between">
                <span className="text-slate-600">Amount Due</span>
                <strong className="text-xl font-extrabold text-slate-900 tabular-nums">
                  {formatCurrency(cashierConfirmingPayment.amount)}
                </strong>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cash Received (₹)</label>
                <input
                  type="number"
                  step="1"
                  value={cashierCashReceived}
                  onChange={(e) => setCashierCashReceived(parseFloat(e.target.value) || 0)}
                  className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-900"
                />
              </div>
              <div className="p-3 rounded-xl bg-purple-50 border border-purple-100 flex items-center justify-between">
                <span className="font-semibold text-slate-700">Change Return</span>
                <strong
                  className={`font-extrabold ${
                    cashierCashReceived >= cashierConfirmingPayment.amount ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {cashierCashReceived >= cashierConfirmingPayment.amount
                    ? formatCurrency(cashierCashReceived - cashierConfirmingPayment.amount)
                    : 'Insufficient'}
                </strong>
              </div>
              {cashierCashError && (
                <p className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 font-semibold">
                  {cashierCashError}
                </p>
              )}
              <Button
                className="w-full"
                variant="orange"
                disabled={cashierCashBusy || cashierCashReceived < cashierConfirmingPayment.amount}
                onClick={handleOwnerConfirmPendingCash}
              >
                {cashierCashBusy ? 'Confirming...' : 'Confirm Cash & Emit Invoice'}
              </Button>
            </div>
          )
        )}
      </Modal>

      {/* Owner Cashier: Flexible Order Settlement Modal */}
      <Modal
        isOpen={Boolean(cashierSettlementOrder)}
        onClose={() => setCashierSettlementOrder(null)}
        maxWidth={cashierSettlementReceipt ? 'lg' : 'md'}
        title={
          cashierSettlementOrder
            ? `Settle Bill · ${cashierSettlementOrder.order_number}`
            : 'Settle Bill'
        }
        description="Record Cash, UPI, or Card payment from Owner Cashier Desk"
      >
        {cashierSettlementOrder &&
          (cashierSettlementReceipt ? (
            <div className="space-y-4 py-1">
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-center text-xs text-emerald-800 font-semibold">
                {cashierSettlementReceipt.paymentStatus === 'PAID'
                  ? 'Bill fully paid!'
                  : `Partial payment saved. Balance due: ${formatCurrency(cashierSettlementReceipt.balanceDue)}`}
              </div>
              <PrintableInvoice
                invoice={cashierSettlementReceipt.invoice}
                restaurant={restaurant}
                order={cashierSettlementOrder}
              />
              <Button className="w-full" variant="outline" onClick={() => setCashierSettlementOrder(null)}>
                Done
              </Button>
            </div>
          ) : (() => {
            const breakdown = dbAdapter.getOrderPaymentBreakdown(
              cashierSettlementOrder.table_session_id,
              cashierSettlementOrder.id
            );
            return (
              <div className="space-y-4 text-xs">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">Total</span>
                    <strong className="text-slate-900">{formatCurrency(breakdown.totalBilled)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">Paid</span>
                    <strong className="text-emerald-700">{formatCurrency(breakdown.paidAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">Due</span>
                    <strong className="text-brand-orange">{formatCurrency(breakdown.balanceDue)}</strong>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['CASH', 'UPI', 'CARD'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setCashierSettlementMethod(m)}
                      className={`py-2 rounded-xl border font-bold ${
                        cashierSettlementMethod === m
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Amount (₹)</label>
                  <input
                    type="number"
                    min="1"
                    max={breakdown.balanceDue}
                    step="0.01"
                    value={cashierSettlementAmount}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value) || 0;
                      setCashierSettlementAmount(val);
                      if (cashierSettlementMethod === 'CASH') setCashierSettlementCashTendered(Math.ceil(val));
                    }}
                    className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-900"
                  />
                </div>
                {cashierSettlementMethod === 'CASH' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Cash Tendered</label>
                      <input
                        type="number"
                        step="1"
                        value={cashierSettlementCashTendered}
                        onChange={(e) => setCashierSettlementCashTendered(parseFloat(e.target.value) || 0)}
                        className="w-full p-2.5 border border-slate-300 rounded-xl font-bold text-slate-900"
                      />
                    </div>
                    <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-100 flex flex-col justify-center">
                      <span className="text-[10px] text-slate-600">Change Return</span>
                      <strong className="text-purple-900 font-bold">
                        {cashierSettlementCashTendered >= cashierSettlementAmount
                          ? formatCurrency(cashierSettlementCashTendered - cashierSettlementAmount)
                          : 'Insufficient'}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">UTR / Reference (Optional)</label>
                    <input
                      type="text"
                      value={cashierSettlementRef}
                      onChange={(e) => setCashierSettlementRef(e.target.value)}
                      placeholder="e.g. 429103849201"
                      className="w-full p-2.5 border border-slate-300 rounded-xl font-mono text-slate-900"
                    />
                  </div>
                )}
                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cashierSettlementCloseSession}
                    onChange={(e) => setCashierSettlementCloseSession(e.target.checked)}
                    className="w-4 h-4 accent-brand-orange rounded"
                  />
                  <span className="text-slate-700">Close table session once fully paid</span>
                </label>
                {cashierSettlementError && (
                  <p className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 font-semibold">
                    {cashierSettlementError}
                  </p>
                )}
                <div className="flex gap-2">
                  <Button variant="outline" className="flex-1" onClick={() => setCashierSettlementOrder(null)}>
                    Cancel
                  </Button>
                  <Button
                    variant="orange"
                    className="flex-1"
                    disabled={cashierSettlementBusy}
                    onClick={handleSubmitOwnerSettlement}
                  >
                    {cashierSettlementBusy ? 'Saving...' : `Record ${cashierSettlementMethod}`}
                  </Button>
                </div>
              </div>
            );
          })())}
      </Modal>

      {/* Owner Cashier: Reject UPI Request Modal */}
      <Modal
        isOpen={Boolean(cashierRejectUpiReq)}
        onClose={() => setCashierRejectUpiReq(null)}
        title="Reject UPI Request"
        description={
          cashierRejectUpiReq
            ? `Table ${cashierRejectUpiReq.table_number} · UTR ${cashierRejectUpiReq.transaction_reference}`
            : undefined
        }
      >
        <div className="space-y-4 text-xs">
          <textarea
            rows={3}
            value={cashierRejectUpiReason}
            onChange={(e) => setCashierRejectUpiReason(e.target.value)}
            className="w-full p-2.5 border border-slate-300 rounded-xl text-slate-900"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setCashierRejectUpiReq(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" onClick={handleOwnerRejectUpi}>
              Confirm Reject
            </Button>
          </div>
        </div>
      </Modal>

      {/* Owner Cashier: Invoice Preview Modal */}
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
            order={selectedInvoiceOrder || resolveInvoiceContext(selectedInvoice).order}
            onlineOrder={selectedInvoiceOnlineOrder || resolveInvoiceContext(selectedInvoice).onlineOrder}
            onClose={() => {
              setSelectedInvoice(null);
              setSelectedInvoiceOrder(null);
              setSelectedInvoiceOnlineOrder(null);
            }}
          />
        )}
      </Modal>
    </AdminLayout>
  );
};
