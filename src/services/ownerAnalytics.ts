import {
  InventoryItem,
  MenuItem,
  Order,
  Payment,
  RestaurantTable,
  CustomerAbuseRecord,
} from '../types';
import { OnlineOrder, TableReservation } from '../types/website';

export type OwnerDateRange = 'TODAY' | '7D' | 'ALL';

export interface HourlyAnalyticsPoint {
  hour: number;
  time: string;
  orders: number;
  sales: number;
}

export interface PaymentChannelBreakdown {
  cash: { amount: number; count: number; sharePct: number };
  upi: { amount: number; count: number; sharePct: number };
  card: { amount: number; count: number; sharePct: number };
  online: { amount: number; count: number; sharePct: number };
  total: number;
}

export interface TopDishMetric {
  name: string;
  sales: number;
  revenue: number;
}

export interface OwnerExecutiveMetrics {
  dineInRevenue: number;
  onlineRevenue: number;
  grossSales: number;
  totalTax: number;
  netSales: number;
  netProfit: number;
  aov: number;
  paidTransactionsCount: number;
  completedOrdersCount: number;
  cancelledOrRejectedCount: number;
  unpaidBalanceTotal: number;
  channels: PaymentChannelBreakdown;
  hourlyData: HourlyAnalyticsPoint[];
  peakHourLabel: string;
  topDishes: TopDishMetric[];
  occupiedTablesCount: number;
  totalTablesCount: number;
  occupancyPct: number;
  lowStockItems: InventoryItem[];
  pendingQrCount: number;
  pendingWebsiteOrdersCount: number;
  pendingReservationsCount: number;
  flaggedDevicesCount: number;
}

const SERVICE_HOUR_SLOTS: { hour: number; label: string }[] = [
  { hour: 10, label: '10 AM' },
  { hour: 11, label: '11 AM' },
  { hour: 12, label: '12 PM' },
  { hour: 13, label: '1 PM' },
  { hour: 14, label: '2 PM' },
  { hour: 15, label: '3 PM' },
  { hour: 16, label: '4 PM' },
  { hour: 17, label: '5 PM' },
  { hour: 18, label: '6 PM' },
  { hour: 19, label: '7 PM' },
  { hour: 20, label: '8 PM' },
  { hour: 21, label: '9 PM' },
  { hour: 22, label: '10 PM' },
  { hour: 23, label: '11 PM' },
];

export function isWithinDateRange(
  isoDate: string | undefined,
  range: OwnerDateRange,
  nowMs: number = Date.now()
): boolean {
  if (range === 'ALL') return true;
  if (!isoDate) return false;
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return false;

  if (range === 'TODAY') {
    const startOfToday = new Date(nowMs);
    startOfToday.setHours(0, 0, 0, 0);
    return ts >= startOfToday.getTime();
  }

  // LAST 7 DAYS
  const sevenDaysAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
  return ts >= sevenDaysAgo;
}

export function formatHourWindow(hour: number): string {
  const formatSingle = (h: number) => {
    const normalized = ((h % 24) + 24) % 24;
    if (normalized === 0) return '12 AM';
    if (normalized === 12) return '12 PM';
    return normalized < 12 ? `${normalized} AM` : `${normalized - 12} PM`;
  };
  return `${formatSingle(hour)} – ${formatSingle(hour + 1)}`;
}

export function computeOwnerExecutiveMetrics(params: {
  payments: Payment[];
  orders: Order[];
  onlineOrders: OnlineOrder[];
  reservations: TableReservation[];
  tables: RestaurantTable[];
  inventoryItems: InventoryItem[];
  menuItems: MenuItem[];
  abuseRecords: CustomerAbuseRecord[];
  totalTaxPct: number;
  range: OwnerDateRange;
  nowMs?: number;
}): OwnerExecutiveMetrics {
  const nowMs = params.nowMs ?? Date.now();
  const rangePayments = params.payments.filter((p) =>
    isWithinDateRange(p.confirmed_at || p.created_at, params.range, nowMs)
  );
  const rangeOrders = params.orders.filter((o) =>
    isWithinDateRange(o.created_at, params.range, nowMs)
  );
  const rangeOnlineOrders = params.onlineOrders.filter((o) =>
    isWithinDateRange(o.createdAt, params.range, nowMs)
  );

  // Payment channel aggregation from paid dine-in payments + verified/completed online orders
  let cashAmt = 0;
  let cashCnt = 0;
  let upiAmt = 0;
  let upiCnt = 0;
  let cardAmt = 0;
  let cardCnt = 0;
  let onlineAmt = 0;
  let onlineCnt = 0;

  rangePayments.forEach((p) => {
    if (p.payment_status !== 'PAID') return;
    const amt = Number(p.amount || 0);
    if (p.payment_method === 'CASH') {
      cashAmt += amt;
      cashCnt += 1;
    } else if (p.payment_method === 'UPI') {
      upiAmt += amt;
      upiCnt += 1;
    } else if (p.payment_method === 'CARD') {
      cardAmt += amt;
      cardCnt += 1;
    } else {
      onlineAmt += amt;
      onlineCnt += 1;
    }
  });

  const paidOnlineOrders = rangeOnlineOrders.filter(
    (o) =>
      o.status !== 'CANCELLED' &&
      (o.paymentStatus === 'VERIFIED_PAID' || o.status === 'COMPLETED')
  );
  let websiteOnlineRevenue = 0;
  paidOnlineOrders.forEach((o) => {
    const amt = Number(o.totalAmount || 0);
    websiteOnlineRevenue += amt;
    onlineAmt += amt;
    onlineCnt += 1;
  });

  const dineInRevenue = Math.round((cashAmt + upiAmt + cardAmt + (onlineAmt - websiteOnlineRevenue)) * 100) / 100;
  const onlineRevenue = Math.round(websiteOnlineRevenue * 100) / 100;
  const grossSales = Math.round((dineInRevenue + onlineRevenue) * 100) / 100;

  const taxPct = Math.max(0, Number(params.totalTaxPct || 0));
  const taxMultiplier = 1 + taxPct / 100;
  const totalTax = taxMultiplier > 1 ? Math.round((grossSales - grossSales / taxMultiplier) * 100) / 100 : 0;
  const netSales = Math.round((grossSales - totalTax) * 100) / 100;
  // Standard restaurant contribution margin estimate (58% after ~42% COGS + direct labor)
  const netProfit = Math.round(netSales * 0.58 * 100) / 100;

  const validOrders = rangeOrders.filter(
    (o) => !['CANCELLED', 'REJECTED', 'EXPIRED'].includes(o.status)
  );
  const cancelledOrRejectedCount = rangeOrders.length - validOrders.length;
  const completedOrdersCount =
    validOrders.filter((o) => o.status === 'COMPLETED' || o.status === 'SERVED').length +
    paidOnlineOrders.length;
  const paidTransactionsCount = cashCnt + upiCnt + cardCnt + onlineCnt;

  const orderDenominator = Math.max(paidTransactionsCount, completedOrdersCount, validOrders.length);
  const aov = orderDenominator > 0 ? Math.round((grossSales / orderDenominator) * 100) / 100 : 0;

  const unpaidBalanceTotal = Math.round(
    params.orders
      .filter(
        (o) =>
          o.status !== 'PENDING_CONFIRMATION' &&
          o.status !== 'CANCELLED' &&
          o.status !== 'REJECTED' &&
          o.status !== 'EXPIRED' &&
          o.payment_status !== 'PAID'
      )
      .reduce((sum, o) => sum + Math.max(0, Number(o.balance_due ?? o.total_amount ?? 0)), 0) * 100
  ) / 100;

  const pct = (part: number) => (grossSales > 0 ? Math.round((part / grossSales) * 1000) / 10 : 0);
  const channels: PaymentChannelBreakdown = {
    cash: { amount: Math.round(cashAmt * 100) / 100, count: cashCnt, sharePct: pct(cashAmt) },
    upi: { amount: Math.round(upiAmt * 100) / 100, count: upiCnt, sharePct: pct(upiAmt) },
    card: { amount: Math.round(cardAmt * 100) / 100, count: cardCnt, sharePct: pct(cardAmt) },
    online: { amount: Math.round(onlineAmt * 100) / 100, count: onlineCnt, sharePct: pct(onlineAmt) },
    total: grossSales,
  };

  // Real hourly distribution across dine-in + online orders
  const hourBuckets = new Map<number, { orders: number; sales: number }>();
  validOrders.forEach((o) => {
    const dt = new Date(o.created_at);
    if (Number.isNaN(dt.getTime())) return;
    const h = dt.getHours();
    const cur = hourBuckets.get(h) || { orders: 0, sales: 0 };
    cur.orders += 1;
    cur.sales += Number(o.total_amount || 0);
    hourBuckets.set(h, cur);
  });
  rangeOnlineOrders
    .filter((o) => o.status !== 'CANCELLED')
    .forEach((o) => {
      const dt = new Date(o.createdAt);
      if (Number.isNaN(dt.getTime())) return;
      const h = dt.getHours();
      const cur = hourBuckets.get(h) || { orders: 0, sales: 0 };
      cur.orders += 1;
      cur.sales += Number(o.totalAmount || 0);
      hourBuckets.set(h, cur);
    });

  let peakHour: number | null = null;
  let peakSales = 0;
  let peakOrders = 0;
  hourBuckets.forEach((bucket, h) => {
    if (bucket.sales > peakSales || (bucket.sales === peakSales && bucket.orders > peakOrders)) {
      peakSales = bucket.sales;
      peakOrders = bucket.orders;
      peakHour = h;
    }
  });

  const hourlyData: HourlyAnalyticsPoint[] = SERVICE_HOUR_SLOTS.map((slot) => {
    const bucket = hourBuckets.get(slot.hour) || { orders: 0, sales: 0 };
    return {
      hour: slot.hour,
      time: slot.label,
      orders: bucket.orders,
      sales: Math.round(bucket.sales),
    };
  });

  const peakHourLabel =
    peakHour !== null ? formatHourWindow(peakHour) : 'No orders in selected period';

  // Top dishes combined across dine-in + website orders
  const dishMap = new Map<string, TopDishMetric>();
  validOrders.forEach((order) => {
    (order.items || []).forEach((item) => {
      const existing = dishMap.get(item.item_name) || { name: item.item_name, sales: 0, revenue: 0 };
      existing.sales += Number(item.quantity || 0);
      existing.revenue += Number(item.total_price || item.unit_price * item.quantity || 0);
      dishMap.set(item.item_name, existing);
    });
  });
  rangeOnlineOrders
    .filter((o) => o.status !== 'CANCELLED')
    .forEach((order) => {
      (order.items || []).forEach((item) => {
        const existing = dishMap.get(item.name) || { name: item.name, sales: 0, revenue: 0 };
        existing.sales += Number(item.quantity || 0);
        existing.revenue += Number(item.totalPrice || item.unitPrice * item.quantity || 0);
        dishMap.set(item.name, existing);
      });
    });

  const topDishes = Array.from(dishMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);

  // Live operational counters (always real-time, independent of date range)
  const activeTables = params.tables.filter((t) => t.is_active !== false);
  const occupiedTablesCount = activeTables.filter(
    (t) => t.status === 'OCCUPIED' || t.status === 'PAYMENT_PENDING'
  ).length;
  const totalTablesCount = activeTables.length;
  const occupancyPct =
    totalTablesCount > 0 ? Math.round((occupiedTablesCount / totalTablesCount) * 100) : 0;

  const lowStockItems = params.inventoryItems.filter(
    (inv) => inv.is_active !== false && Number(inv.current_stock) <= Number(inv.min_stock_alert)
  );

  const pendingQrCount = params.orders.filter((o) => o.status === 'PENDING_CONFIRMATION').length;
  const pendingWebsiteOrdersCount = params.onlineOrders.filter(
    (o) => o.status === 'PENDING_VERIFICATION' || o.status === 'CONFIRMED' || o.status === 'PREPARING'
  ).length;
  const pendingReservationsCount = params.reservations.filter((r) => r.status === 'PENDING').length;
  const flaggedDevicesCount = params.abuseRecords.filter(
    (r) => r.is_blocked || r.risk_level !== 'NORMAL'
  ).length;

  return {
    dineInRevenue,
    onlineRevenue,
    grossSales,
    totalTax,
    netSales,
    netProfit,
    aov,
    paidTransactionsCount,
    completedOrdersCount,
    cancelledOrRejectedCount,
    unpaidBalanceTotal,
    channels,
    hourlyData,
    peakHourLabel,
    topDishes,
    occupiedTablesCount,
    totalTablesCount,
    occupancyPct,
    lowStockItems,
    pendingQrCount,
    pendingWebsiteOrdersCount,
    pendingReservationsCount,
    flaggedDevicesCount,
  };
}
