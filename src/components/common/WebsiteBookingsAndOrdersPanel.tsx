import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Armchair,
  Cake,
  Calendar,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  CreditCard,
  Download,
  Globe,
  MapPin,
  PackageCheck,
  Phone,
  Printer,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Trash2,
  Truck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { dbAdapter } from '../../services/databaseAdapter';
import { useAuthStore } from '../../store/authStore';
import { Invoice, Order } from '../../types';
import {
  OnlineOrder,
  OnlineOrderStatus,
  TableReservation,
} from '../../types/website';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { PrintableInvoice } from './PrintableInvoice';
import { PDFInvoiceService } from '../../services/pdfService';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/date';

interface WebsiteBookingsAndOrdersPanelProps {
  theme?: 'light' | 'dark';
  defaultSubTab?: 'orders' | 'bookings';
}

export const WebsiteBookingsAndOrdersPanel: React.FC<WebsiteBookingsAndOrdersPanelProps> = ({
  theme = 'light',
  defaultSubTab = 'orders',
}) => {
  const { currentProfile } = useAuthStore();
  const restaurant = dbAdapter.getRestaurant();
  const restaurantId = currentProfile?.restaurant_id || restaurant.id || 'rest-001-main';
  const reviewerName = currentProfile?.full_name || 'Staff';

  const [subTab, setSubTab] = useState<'orders' | 'bookings'>(defaultSubTab);
  const [onlineOrders, setOnlineOrders] = useState<OnlineOrder[]>([]);
  const [reservations, setReservations] = useState<TableReservation[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'ALL' | 'PENDING' | 'ACTIVE' | 'COMPLETED'>('ALL');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<'ALL' | 'PENDING' | 'CONFIRMED' | 'CLOSED'>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [copiedUtrId, setCopiedUtrId] = useState<string | null>(null);
  const [billPreview, setBillPreview] = useState<{
    invoice: Invoice;
    order: Order;
    onlineOrder: OnlineOrder;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'ONLINE_ORDER' | 'RESERVATION';
    id: string;
    label: string;
  } | null>(null);

  const buildOnlineBillPayload = (onlineOrder: OnlineOrder) => {
    const order = dbAdapter.buildOrderFromOnlineOrder(onlineOrder);
    const invoice = dbAdapter.ensureInvoiceForOrder(
      order,
      onlineOrder,
      currentProfile?.staff_id || currentProfile?.id
    );
    return { invoice, order, onlineOrder };
  };

  const handleOpenOnlineOrderBill = (onlineOrder: OnlineOrder) => {
    setBillPreview(buildOnlineBillPayload(onlineOrder));
  };

  const handlePrintOnlineOrderNow = (onlineOrder: OnlineOrder) => {
    const { invoice, order } = buildOnlineBillPayload(onlineOrder);
    PDFInvoiceService.printInvoice(invoice, restaurant, order, onlineOrder);
  };

  const handleDownloadOnlineOrderPdf = (onlineOrder: OnlineOrder) => {
    const { invoice, order } = buildOnlineBillPayload(onlineOrder);
    void PDFInvoiceService.generateInvoicePDF(invoice, restaurant, order, onlineOrder);
  };

  const handleCopyRef = (orderId: string, ref: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && ref) {
      navigator.clipboard.writeText(ref).catch(() => {});
    }
    setCopiedUtrId(orderId);
    setTimeout(() => setCopiedUtrId(null), 1800);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ords, resv] = await Promise.all([
        websiteRepository.getOnlineOrdersForRestaurant(restaurantId),
        websiteRepository.getReservationsForRestaurant(restaurantId),
      ]);
      setOnlineOrders(ords);
      setReservations(resv);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not refresh website bookings & orders.',
      });
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    let loadedOrders = false;
    let loadedReservations = false;
    const markReady = () => {
      if (loadedOrders && loadedReservations) {
        setLoading(false);
      }
    };

    const unsubOrders = websiteRepository.subscribeToOnlineOrders(
      restaurantId,
      (ords) => {
        setOnlineOrders(ords);
        loadedOrders = true;
        markReady();
      },
      () => {
        loadedOrders = true;
        markReady();
      }
    );
    const unsubReservations = websiteRepository.subscribeToReservations(
      restaurantId,
      (resv) => {
        setReservations(resv);
        loadedReservations = true;
        markReady();
      },
      () => {
        loadedReservations = true;
        markReady();
      }
    );

    return () => {
      unsubOrders();
      unsubReservations();
    };
  }, [restaurantId]);

  const pendingOrdersCount = useMemo(
    () => onlineOrders.filter((o) => o.status === 'PENDING_VERIFICATION').length,
    [onlineOrders]
  );
  const pendingBookingsCount = useMemo(
    () => reservations.filter((r) => r.status === 'PENDING').length,
    [reservations]
  );

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return onlineOrders.filter((o) => {
      if (orderStatusFilter === 'PENDING' && o.status !== 'PENDING_VERIFICATION') return false;
      if (
        orderStatusFilter === 'ACTIVE' &&
        !['CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(o.status)
      ) {
        return false;
      }
      if (
        orderStatusFilter === 'COMPLETED' &&
        !['COMPLETED', 'CANCELLED'].includes(o.status)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        o.orderCode.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.mobileNumber.toLowerCase().includes(q) ||
        o.paymentReference.toLowerCase().includes(q) ||
        o.deliveryAddress.toLowerCase().includes(q)
      );
    });
  }, [onlineOrders, searchQuery, orderStatusFilter]);

  const filteredReservations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reservations.filter((r) => {
      if (bookingStatusFilter === 'PENDING' && r.status !== 'PENDING') return false;
      if (bookingStatusFilter === 'CONFIRMED' && r.status !== 'CONFIRMED') return false;
      if (
        bookingStatusFilter === 'CLOSED' &&
        !['REJECTED', 'CANCELLED'].includes(r.status)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.reservationCode.toLowerCase().includes(q) ||
        r.fullName.toLowerCase().includes(q) ||
        r.mobileNumber.toLowerCase().includes(q) ||
        r.reservationDate.toLowerCase().includes(q)
      );
    });
  }, [reservations, searchQuery, bookingStatusFilter]);

  const handleUpdateOrderStatus = async (order: OnlineOrder, nextStatus: OnlineOrderStatus) => {
    setBusyId(order.orderId);
    setFeedback(null);
    try {
      await websiteRepository.updateOnlineOrderStatus(
        order.orderId,
        nextStatus,
        `Updated to ${nextStatus.replace(/_/g, ' ')} by ${reviewerName}`
      );
      setFeedback({
        type: 'success',
        message: `Online order ${order.orderCode} marked as ${nextStatus.replace(/_/g, ' ')}.`,
      });
      await loadData();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update online order status.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateReservation = async (
    reservation: TableReservation,
    nextStatus: 'CONFIRMED' | 'REJECTED' | 'CANCELLED'
  ) => {
    setBusyId(reservation.reservationId);
    setFeedback(null);
    try {
      await websiteRepository.updateReservationStatus(
        reservation.reservationId,
        nextStatus,
        `${nextStatus} by ${reviewerName}`,
        reviewerName
      );
      setFeedback({
        type: 'success',
        message: `Reservation ${reservation.reservationCode} (${reservation.fullName}) updated to ${nextStatus}.`,
      });
      await loadData();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update reservation status.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setFeedback(null);
    try {
      if (deleteTarget.kind === 'ONLINE_ORDER') {
        await websiteRepository.deleteOnlineOrder(deleteTarget.id);
        setFeedback({ type: 'success', message: `Deleted online order ${deleteTarget.label}.` });
      } else {
        await websiteRepository.deleteReservation(deleteTarget.id);
        setFeedback({ type: 'success', message: `Deleted reservation ${deleteTarget.label}.` });
      }
      setDeleteTarget(null);
      await loadData();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to delete record. Check permissions.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const isDark = theme === 'dark';
  const cardBg = isDark
    ? 'bg-slate-900 border-slate-800 text-white'
    : 'bg-white border-slate-100 text-slate-900 shadow-card';
  const innerCardBg = isDark
    ? 'bg-slate-950/70 border-slate-800 text-slate-100'
    : 'bg-slate-50/70 border-slate-200/80 text-slate-900';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const inputBg = isDark
    ? 'bg-slate-950 border-slate-700 text-white placeholder:text-slate-500'
    : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400';

  const getOrderBadgeStyle = (status: OnlineOrderStatus) => {
    switch (status) {
      case 'PENDING_VERIFICATION':
        return 'bg-amber-500/20 text-amber-500 border-amber-500/30';
      case 'CONFIRMED':
        return 'bg-blue-500/20 text-blue-500 border-blue-500/30';
      case 'PREPARING':
        return 'bg-orange-500/20 text-orange-500 border-orange-500/30';
      case 'OUT_FOR_DELIVERY':
        return 'bg-purple-500/20 text-purple-500 border-purple-500/30';
      case 'COMPLETED':
        return 'bg-emerald-500/20 text-emerald-500 border-emerald-500/30';
      default:
        return 'bg-red-500/20 text-red-500 border-red-500/30';
    }
  };

  const getReservationBadgeStyle = (status: TableReservation['status']) => {
    switch (status) {
      case 'PENDING':
        return 'bg-amber-500/20 text-amber-500 border-amber-500/30';
      case 'CONFIRMED':
        return 'bg-emerald-500/20 text-emerald-500 border-emerald-500/30';
      default:
        return 'bg-red-500/20 text-red-500 border-red-500/30';
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className={`p-4 rounded-2xl border ${cardBg}`}>
          <span className={`text-[10px] font-black uppercase tracking-wider ${mutedText}`}>
            Pending Online Orders
          </span>
          <p className="text-2xl font-black text-amber-500 mt-1">{pendingOrdersCount}</p>
          <p className={`text-[11px] mt-0.5 ${mutedText}`}>Awaiting counter confirmation</p>
        </div>
        <div className={`p-4 rounded-2xl border ${cardBg}`}>
          <span className={`text-[10px] font-black uppercase tracking-wider ${mutedText}`}>
            Total Online Orders
          </span>
          <p className="text-2xl font-black text-brand-orange mt-1">{onlineOrders.length}</p>
          <p className={`text-[11px] mt-0.5 ${mutedText}`}>
            {formatCurrency(
              onlineOrders
                .filter((o) => o.status !== 'CANCELLED')
                .reduce((sum, o) => sum + o.totalAmount, 0)
            )}{' '}
            gross volume
          </p>
        </div>
        <div className={`p-4 rounded-2xl border ${cardBg}`}>
          <span className={`text-[10px] font-black uppercase tracking-wider ${mutedText}`}>
            Pending Table Bookings
          </span>
          <p className="text-2xl font-black text-purple-500 mt-1">{pendingBookingsCount}</p>
          <p className={`text-[11px] mt-0.5 ${mutedText}`}>Needs host confirmation</p>
        </div>
        <div className={`p-4 rounded-2xl border ${cardBg}`}>
          <span className={`text-[10px] font-black uppercase tracking-wider ${mutedText}`}>
            Confirmed Reservations
          </span>
          <p className="text-2xl font-black text-emerald-500 mt-1">
            {reservations.filter((r) => r.status === 'CONFIRMED').length}
          </p>
          <p className={`text-[11px] mt-0.5 ${mutedText}`}>Total bookings: {reservations.length}</p>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs font-bold flex items-center justify-between ${
            feedback.type === 'error'
              ? 'bg-red-500/15 border-red-500/30 text-red-500'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-500'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <XCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            {feedback.message}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Card */}
      <div className={`rounded-3xl border p-3.5 sm:p-6 space-y-4 sm:space-y-5 ${cardBg}`}>
        {/* Top Controls & Sub-tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setSubTab('orders')}
              className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition-all border ${
                subTab === 'orders'
                  ? 'bg-brand-orange text-white border-brand-orange shadow-sm'
                  : isDark
                  ? 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/70'
              }`}
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>Website Online Orders ({onlineOrders.length})</span>
              {pendingOrdersCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white text-brand-orange text-[10px] font-black">
                  {pendingOrdersCount} NEW
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSubTab('bookings')}
              className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition-all border ${
                subTab === 'bookings'
                  ? 'bg-brand-orange text-white border-brand-orange shadow-sm'
                  : isDark
                  ? 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/70'
              }`}
            >
              <Calendar className="w-4 h-4 shrink-0" />
              <span>Website Table Bookings ({reservations.length})</span>
              {pendingBookingsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white text-brand-orange text-[10px] font-black">
                  {pendingBookingsCount} NEW
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative flex-1 min-w-[200px] sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search code, name, phone, UTR..."
                className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs focus:outline-none focus:border-brand-orange ${inputBg}`}
              />
            </div>

            <Button
              variant={isDark ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => loadData()}
              isLoading={loading}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Refresh
            </Button>
          </div>
        </div>

        {/* ============================================================ */}
        {/* SUB-TAB 1: WEBSITE ONLINE ORDERS                             */}
        {/* ============================================================ */}
        {subTab === 'orders' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 flex-wrap">
              {(
                [
                  { id: 'ALL', label: `All (${onlineOrders.length})` },
                  { id: 'PENDING', label: `Pending Verification (${pendingOrdersCount})` },
                  {
                    id: 'ACTIVE',
                    label: `In Progress (${onlineOrders.filter((o) => ['CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(o.status)).length})`,
                  },
                  {
                    id: 'COMPLETED',
                    label: `Completed / Cancelled (${onlineOrders.filter((o) => ['COMPLETED', 'CANCELLED'].includes(o.status)).length})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOrderStatusFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors border ${
                    orderStatusFilter === f.id
                      ? 'bg-orange-500/20 text-brand-orange border-brand-orange/40'
                      : isDark
                      ? 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredOrders.length === 0 ? (
              <div className={`text-center py-12 rounded-2xl border border-dashed ${innerCardBg}`}>
                <Globe className="w-10 h-10 mx-auto text-slate-400 opacity-40 mb-2" />
                <p className="text-sm font-bold">No website online orders found</p>
                <p className={`text-xs mt-1 ${mutedText}`}>
                  When guests order online from your public restaurant website, they appear here for verification before kitchen prep.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {filteredOrders.map((order) => (
                  <div
                    key={order.orderId}
                    className={`p-4 rounded-2xl border space-y-3 ${innerCardBg}`}
                  >
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-sm text-brand-orange">
                            {order.orderCode}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${getOrderBadgeStyle(
                              order.status
                            )}`}
                          >
                            {order.status.replace(/_/g, ' ')}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                            {order.fulfillmentType}
                          </span>
                        </div>
                        <p className={`text-[11px] mt-1 flex items-center gap-1.5 ${mutedText}`}>
                          <Clock className="w-3 h-3" />
                          <span>{formatDateTime(order.createdAt)}</span>
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-base font-black text-emerald-500">
                          {formatCurrency(order.totalAmount)}
                        </p>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black border mt-0.5 ${
                            order.paymentStatus === 'VERIFIED_PAID'
                              ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                              : order.paymentStatus === 'REFUNDED'
                              ? 'bg-red-500/15 text-red-500 border-red-500/30'
                              : 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                          }`}
                        >
                          {order.paymentStatus === 'VERIFIED_PAID'
                            ? 'PAID VERIFIED'
                            : order.paymentStatus === 'REFUNDED'
                            ? 'REFUNDED'
                            : 'SUBMITTED ONLINE · VERIFY UTR'}
                        </span>
                      </div>
                    </div>

                    {/* Payment Details Card */}
                    <div
                      className={`p-3 rounded-xl border text-xs space-y-2 ${
                        isDark
                          ? 'bg-slate-900/90 border-slate-700/80'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-extrabold">
                          <CreditCard className="w-3.5 h-3.5 text-brand-orange" />
                          <span>
                            Payment:{' '}
                            {order.paymentMethod === 'UPI_QR'
                              ? 'UPI QR Scan'
                              : order.paymentMethod === 'UPI_APP'
                              ? 'UPI App'
                              : 'Card / Bank Online'}
                          </span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[11px] font-mono ${mutedText}`}>
                            UTR/Ref: <strong className={isDark ? 'text-white' : 'text-slate-900'}>{order.paymentReference || 'N/A'}</strong>
                          </span>
                          {order.paymentReference && (
                            <button
                              type="button"
                              onClick={() => handleCopyRef(order.orderId, order.paymentReference)}
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold inline-flex items-center gap-1 ${
                                isDark
                                  ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                              }`}
                              title="Copy payment reference"
                            >
                              {copiedUtrId === order.orderId ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-500" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className={`grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 border-t border-slate-500/15 text-[11px] ${mutedText}`}>
                        <div>
                          <span className="block text-[10px] uppercase">Subtotal</span>
                          <span className="font-semibold">{formatCurrency(order.subtotal)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase">CGST + SGST</span>
                          <span className="font-semibold">
                            {formatCurrency((order.cgstAmount || 0) + (order.sgstAmount || 0))}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase">Delivery</span>
                          <span className="font-semibold">
                            {order.deliveryFee > 0 ? formatCurrency(order.deliveryFee) : 'FREE'}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase">
                            {order.discountAmount && order.discountAmount > 0
                              ? `Promo (${order.couponCode || 'DISC'})`
                              : 'Grand Total'}
                          </span>
                          <span className="font-black text-emerald-500">
                            {order.discountAmount && order.discountAmount > 0
                              ? `-${formatCurrency(order.discountAmount)} · ${formatCurrency(order.totalAmount)}`
                              : formatCurrency(order.totalAmount)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Customer & Address */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-500/20">
                      <div className="space-y-0.5">
                        <p className="font-bold">{order.customerName}</p>
                        <p className={`font-mono text-[11px] flex items-center gap-1 ${mutedText}`}>
                          <Phone className="w-3 h-3" />
                          {order.mobileNumber}
                        </p>
                      </div>
                      <div className="space-y-0.5">
                        <p className="font-semibold flex items-start gap-1 text-[11px]">
                          <MapPin className="w-3.5 h-3.5 text-brand-orange shrink-0 mt-0.5" />
                          <span>
                            {order.deliveryAddress}
                            {order.landmark ? ` (${order.landmark})` : ''}, {order.city} - {order.pincode}
                          </span>
                        </p>
                        {order.deliveryNotes && (
                          <p className="text-[11px] text-amber-500 italic">
                            Note: {order.deliveryNotes}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Items */}
                    <div className="space-y-1 pt-2 border-t border-slate-500/20">
                      {order.items.map((item, idx) => (
                        <div key={`${order.orderId}-it-${idx}`} className="flex items-center justify-between text-xs">
                          <span className="font-semibold">
                            <span className="text-brand-orange font-black mr-1.5">{item.quantity}x</span>
                            {item.name}
                          </span>
                          <span className={`font-mono ${mutedText}`}>
                            {formatCurrency(item.totalPrice)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-500/20">
                      {order.status === 'PENDING_VERIFICATION' && (
                        <Button
                          variant="orange"
                          size="sm"
                          isLoading={busyId === order.orderId}
                          leftIcon={<Check className="w-3.5 h-3.5" />}
                          onClick={() => handleUpdateOrderStatus(order, 'CONFIRMED')}
                        >
                          Verify Paid &amp; Send to Kitchen
                        </Button>
                      )}
                      {order.status === 'CONFIRMED' && (
                        <Button
                          variant="orange"
                          size="sm"
                          isLoading={busyId === order.orderId}
                          leftIcon={<ChefHat className="w-3.5 h-3.5" />}
                          onClick={() => handleUpdateOrderStatus(order, 'PREPARING')}
                        >
                          Start Kitchen Prep
                        </Button>
                      )}
                      {order.status === 'PREPARING' && (
                        <Button
                          variant="primary"
                          size="sm"
                          isLoading={busyId === order.orderId}
                          leftIcon={<Truck className="w-3.5 h-3.5" />}
                          onClick={() => handleUpdateOrderStatus(order, 'OUT_FOR_DELIVERY')}
                        >
                          {order.fulfillmentType === 'PICKUP'
                            ? 'Handover to Cashier • Pickup Ready'
                            : 'Handover to Cashier • Out for Delivery'}
                        </Button>
                      )}
                      {['CONFIRMED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(order.status) && (
                        <Button
                          variant="outline"
                          size="sm"
                          isLoading={busyId === order.orderId}
                          leftIcon={<PackageCheck className="w-3.5 h-3.5 text-emerald-500" />}
                          onClick={() => handleUpdateOrderStatus(order, 'COMPLETED')}
                        >
                          Mark Completed
                        </Button>
                      )}
                      {order.status !== 'CANCELLED' && (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            leftIcon={<Printer className="w-3.5 h-3.5" />}
                            onClick={() => handlePrintOnlineOrderNow(order)}
                          >
                            Print
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            leftIcon={<Download className="w-3.5 h-3.5" />}
                            onClick={() => handleDownloadOnlineOrderPdf(order)}
                          >
                            PDF
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenOnlineOrderBill(order)}
                          >
                            View Bill
                          </Button>
                        </>
                      )}
                      {order.status !== 'CANCELLED' && order.status !== 'COMPLETED' && (
                        <Button
                          variant="danger"
                          size="sm"
                          isLoading={busyId === order.orderId}
                          leftIcon={<X className="w-3.5 h-3.5" />}
                          onClick={() => handleUpdateOrderStatus(order, 'CANCELLED')}
                        >
                          Cancel
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            kind: 'ONLINE_ORDER',
                            id: order.orderId,
                            label: `${order.orderCode} (${order.customerName})`,
                          })
                        }
                        className="ml-auto p-1.5 rounded-lg text-red-500 hover:bg-red-500/15 transition-colors"
                        title="Delete online order"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* SUB-TAB 2: WEBSITE TABLE BOOKINGS                            */}
        {/* ============================================================ */}
        {subTab === 'bookings' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 flex-wrap">
              {(
                [
                  { id: 'ALL', label: `All (${reservations.length})` },
                  { id: 'PENDING', label: `Pending (${pendingBookingsCount})` },
                  {
                    id: 'CONFIRMED',
                    label: `Confirmed (${reservations.filter((r) => r.status === 'CONFIRMED').length})`,
                  },
                  {
                    id: 'CLOSED',
                    label: `Rejected / Cancelled (${reservations.filter((r) => ['REJECTED', 'CANCELLED'].includes(r.status)).length})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setBookingStatusFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors border ${
                    bookingStatusFilter === f.id
                      ? 'bg-orange-500/20 text-brand-orange border-brand-orange/40'
                      : isDark
                      ? 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredReservations.length === 0 ? (
              <div className={`text-center py-12 rounded-2xl border border-dashed ${innerCardBg}`}>
                <Calendar className="w-10 h-10 mx-auto text-slate-400 opacity-40 mb-2" />
                <p className="text-sm font-bold">No website table bookings found</p>
                <p className={`text-xs mt-1 ${mutedText}`}>
                  Guest table reservation requests submitted on your public website will appear here in real time.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredReservations.map((resv) => (
                  <div
                    key={resv.reservationId}
                    className={`p-4 rounded-2xl border space-y-3 ${innerCardBg}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-sm text-brand-orange">
                            {resv.reservationCode}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${getReservationBadgeStyle(
                              resv.status
                            )}`}
                          >
                            {resv.status}
                          </span>
                        </div>
                        <p className="text-sm font-extrabold mt-1">{resv.fullName}</p>
                        <p className={`text-xs font-mono flex items-center gap-1 ${mutedText}`}>
                          <Phone className="w-3 h-3" />
                          {resv.mobileNumber}
                        </p>
                      </div>

                      <div className="text-right text-xs">
                        <p className="font-extrabold flex items-center justify-end gap-1">
                          <Calendar className="w-3.5 h-3.5 text-brand-orange" />
                          {resv.reservationDate} • {resv.reservationTime}
                        </p>
                        <p className={`font-bold flex items-center justify-end gap-1 mt-0.5 ${mutedText}`}>
                          <Users className="w-3.5 h-3.5" />
                          {resv.guestCount} Guest{resv.guestCount === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>

                    {(resv.occasion ||
                      resv.preferredTableNumber ||
                      resv.seatingPreference ||
                      resv.celebrationDate ||
                      resv.honoreeName ||
                      (resv.celebrationExtras && resv.celebrationExtras.length > 0)) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        {resv.preferredTableNumber && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 font-bold">
                            <Armchair className="w-3 h-3" />
                            Table {resv.preferredTableNumber}
                          </span>
                        )}
                        {resv.seatingPreference && (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 font-semibold">
                            {resv.seatingPreference}
                          </span>
                        )}
                        {resv.occasion && resv.occasion !== 'None' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-400 border border-pink-500/30 font-bold">
                            <Cake className="w-3 h-3" />
                            {resv.occasion}
                            {resv.honoreeName ? ` · ${resv.honoreeName}` : ''}
                          </span>
                        )}
                        {resv.celebrationDate && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-400 border border-purple-500/30 font-semibold">
                            <Sparkles className="w-3 h-3" />
                            Celebration Date: {resv.celebrationDate}
                          </span>
                        )}
                        {resv.celebrationExtras &&
                          resv.celebrationExtras.map((extra) => (
                            <span
                              key={extra}
                              className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 font-semibold"
                            >
                              {extra}
                            </span>
                          ))}
                      </div>
                    )}

                    {resv.specialRequest && (
                      <p className="text-xs text-amber-500 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                        Request: {resv.specialRequest}
                      </p>
                    )}

                    {resv.reviewedBy && (
                      <p className={`text-[11px] ${mutedText}`}>
                        Updated by {resv.reviewedBy} {resv.reviewedAt ? `• ${formatDateTime(resv.reviewedAt)}` : ''}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-500/20">
                      {resv.status !== 'CONFIRMED' && (
                        <Button
                          variant="orange"
                          size="sm"
                          isLoading={busyId === resv.reservationId}
                          leftIcon={<Check className="w-3.5 h-3.5" />}
                          onClick={() => handleUpdateReservation(resv, 'CONFIRMED')}
                        >
                          Confirm Table
                        </Button>
                      )}
                      {resv.status === 'PENDING' && (
                        <Button
                          variant="danger"
                          size="sm"
                          isLoading={busyId === resv.reservationId}
                          leftIcon={<X className="w-3.5 h-3.5" />}
                          onClick={() => handleUpdateReservation(resv, 'REJECTED')}
                        >
                          Reject
                        </Button>
                      )}
                      {resv.status === 'CONFIRMED' && (
                        <Button
                          variant="outline"
                          size="sm"
                          isLoading={busyId === resv.reservationId}
                          onClick={() => handleUpdateReservation(resv, 'CANCELLED')}
                        >
                          Cancel Booking
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            kind: 'RESERVATION',
                            id: resv.reservationId,
                            label: `${resv.reservationCode} (${resv.fullName})`,
                          })
                        }
                        className="ml-auto p-1.5 rounded-lg text-red-500 hover:bg-red-500/15 transition-colors"
                        title="Delete booking"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Website Record"
        description="This action permanently removes the selected website booking or online order."
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-700">
            Are you sure you want to delete{' '}
            <strong className="font-extrabold text-slate-900">{deleteTarget?.label}</strong>?
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              isLoading={Boolean(deleteTarget && busyId === deleteTarget.id)}
              onClick={handleConfirmDelete}
            >
              Confirm Delete
            </Button>
          </div>
        </div>
      </Modal>
      {/* Online Order Bill & Thermal Print Modal */}
      <Modal
        isOpen={Boolean(billPreview)}
        onClose={() => setBillPreview(null)}
        maxWidth="lg"
      >
        {billPreview && (
          <PrintableInvoice
            invoice={billPreview.invoice}
            restaurant={restaurant}
            order={billPreview.order}
            onlineOrder={billPreview.onlineOrder}
            onClose={() => setBillPreview(null)}
          />
        )}
      </Modal>
    </div>
  );
};
