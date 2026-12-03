import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { formatCurrency } from '../../utils/currency';
import { UtensilsCrossed } from 'lucide-react';

const OwnerRevenueChart = React.lazy(() => import('./OwnerRevenueChart'));

const HOURLY_SLOTS = [
  { label: '12 PM', hour: 12 },
  { label: '1 PM', hour: 13 },
  { label: '2 PM', hour: 14 },
  { label: '3 PM', hour: 15 },
  { label: '4 PM', hour: 16 },
  { label: '7 PM', hour: 19 },
  { label: '8 PM', hour: 20 },
  { label: '9 PM', hour: 21 },
  { label: '10 PM', hour: 22 },
];

export const OwnerDashboard: React.FC = () => {
  const [payments, setPayments] = useState(dbAdapter.getPayments());
  const [orders, setOrders] = useState(dbAdapter.getOrders());
  const [tickets, setTickets] = useState(dbAdapter.getKitchenTickets());
  const [tables, setTables] = useState(dbAdapter.getTables());

  useEffect(() => {
    const updateMetrics = () => {
      setPayments([...dbAdapter.getPayments()]);
      setOrders([...dbAdapter.getOrders()]);
      setTickets([...dbAdapter.getKitchenTickets()]);
      setTables([...dbAdapter.getTables()]);
    };
    updateMetrics();
    return dbAdapter.subscribe(updateMetrics);
  }, []);

  const { grossSales, netSales, totalTax, aov, paidCount } = useMemo(() => {
    const paidPayments = payments.filter((p) => p.payment_status === 'PAID');
    const gross = paidPayments.reduce((sum, p) => sum + p.amount, 0);
    const tax = gross - gross / 1.05;
    const net = gross - tax;
    const completed = orders.filter((o) => o.status === 'COMPLETED' || o.status === 'SERVED').length;
    const avg = completed > 0 ? gross / completed : gross > 0 && orders.length > 0 ? gross / orders.length : 0;
    return {
      grossSales: gross,
      netSales: net,
      totalTax: tax,
      aov: avg,
      paidCount: paidPayments.length,
    };
  }, [payments, orders]);

  // Authoritative hourly ordering data derived from live orders (single-pass O(N))
  const { hourlyData, peakSlot } = useMemo(() => {
    const hourBuckets = new Map<number, { orders: number; sales: number }>();
    orders.forEach((o) => {
      const hour = new Date(o.created_at).getHours();
      const bucket = hourBuckets.get(hour) || { orders: 0, sales: 0 };
      bucket.orders += 1;
      bucket.sales += o.total_amount;
      hourBuckets.set(hour, bucket);
    });
    const series = HOURLY_SLOTS.map((slot) => {
      const bucket = hourBuckets.get(slot.hour) || { orders: 0, sales: 0 };
      return {
        time: slot.label,
        orders: bucket.orders,
        sales: Math.round(bucket.sales),
      };
    });
    const peak = series.reduce(
      (best, cur) => (cur.sales > best.sales ? cur : best),
      { time: '', orders: 0, sales: 0 }
    );
    return { hourlyData: series, peakSlot: peak.sales > 0 ? peak : null };
  }, [orders]);

  // Authoritative top selling dishes derived strictly from actual order items
  const topDishes = useMemo(() => {
    const dishSalesMap = new Map<string, { name: string; sales: number; revenue: number }>();
    orders.forEach((order) => {
      (order.items || []).forEach((item) => {
        const existing = dishSalesMap.get(item.item_name) || { name: item.item_name, sales: 0, revenue: 0 };
        existing.sales += item.quantity;
        existing.revenue += item.total_price || item.unit_price * item.quantity;
        dishSalesMap.set(item.item_name, existing);
      });
    });

    return Array.from(dishSalesMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [orders]);

  // Real operational turnaround & utilization computed from live tickets, waiter calls, and tables
  const operationalMetrics = useMemo(() => {
    const totalTickets = tickets.length;
    const completedTickets = tickets.filter((t) =>
      ['READY', 'READY_FOR_HANDOVER', 'PICKED_UP'].includes(t.status)
    ).length;
    const ticketCompletionPct = totalTickets > 0 ? Math.round((completedTickets / totalTickets) * 100) : 0;

    const waiterAnalytics = dbAdapter.getWaiterCallAnalytics();
    const callCompletionPct =
      waiterAnalytics.totalCallsToday > 0
        ? Math.round((waiterAnalytics.completedCalls / waiterAnalytics.totalCallsToday) * 100)
        : 0;

    const activeTables = tables.filter((t) => t.status === 'OCCUPIED' || t.status === 'PAYMENT_PENDING').length;
    const tableUtilizationPct = tables.length > 0 ? Math.round((activeTables / tables.length) * 100) : 0;

    return {
      totalTickets,
      completedTickets,
      ticketCompletionPct,
      waiterAnalytics,
      callCompletionPct,
      activeTables,
      totalTables: tables.length,
      tableUtilizationPct,
    };
  }, [tickets, tables]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Executive Business Analytics</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live revenue, taxation, ordering volume, and floor service performance
          </p>
        </div>

        {/* Financial KPI Matrix */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Gross Sales (Paid)</span>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">{formatCurrency(grossSales)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">
              {paidCount} {paidCount === 1 ? 'settled payment' : 'settled payments'}
            </span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Net Sales (Excl. GST)</span>
            <p className="text-2xl font-extrabold text-brand-purple mt-1">{formatCurrency(netSales)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">Pre-tax dining revenue</span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">GST Collected (5%)</span>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">{formatCurrency(totalTax)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">CGST 2.5% + SGST 2.5%</span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Average Order Value</span>
            <p className="text-2xl font-extrabold text-brand-orange mt-1">{formatCurrency(aov)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">
              {orders.length > 0 ? `Across ${orders.length} dine-in orders` : 'No orders recorded yet'}
            </span>
          </div>
        </div>

        {/* Peak Ordering Hours Chart */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
          <div className="flex items-center justify-between mb-6 pb-2 border-b border-slate-100">
            <div>
              <h3 className="font-extrabold text-slate-900 text-sm">Hourly Ordering & Revenue</h3>
              <p className="text-xs text-slate-500">Order volume across lunch and dinner services</p>
            </div>
            {peakSlot ? (
              <span className="px-2.5 py-1 bg-purple-50 text-brand-purple border border-purple-200 rounded-full text-xs font-bold tabular-nums">
                Peak Slot: {peakSlot.time} ({formatCurrency(peakSlot.sales)})
              </span>
            ) : (
              <span className="px-2.5 py-1 bg-slate-100 text-slate-500 rounded-full text-xs font-semibold">
                No sales recorded today
              </span>
            )}
          </div>

          <div className="h-64 w-full">
            <Suspense
              fallback={
                <div className="h-full w-full flex items-center justify-center rounded-xl bg-slate-50 text-xs text-slate-400 font-medium">
                  Loading revenue chart...
                </div>
              }
            >
              <OwnerRevenueChart data={hourlyData} />
            </Suspense>
          </div>
        </div>

        {/* Top Selling Items & Operational Metrics */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Top Selling Dishes */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 tabular-nums">
            <h3 className="font-extrabold text-slate-900 text-sm mb-4">Top Revenue Generating Dishes</h3>
            {topDishes.length === 0 ? (
              <div className="py-10 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                <UtensilsCrossed className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                <p className="text-xs font-bold text-slate-700">No dish sales recorded yet</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Rankings update automatically once dine-in orders are placed.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {topDishes.map((dish, idx) => (
                  <div key={dish.name} className="flex items-center justify-between text-xs p-2 rounded-xl hover:bg-slate-50">
                    <div className="flex items-center gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 font-extrabold flex items-center justify-center text-[10px]">
                        {idx + 1}
                      </span>
                      <div>
                        <p className="font-bold text-slate-900">{dish.name}</p>
                        <p className="text-[10px] text-slate-400">{dish.sales} portions ordered</p>
                      </div>
                    </div>
                    <strong className="text-slate-900 font-extrabold">{formatCurrency(dish.revenue)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live Kitchen, Floor & Table Summary */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4 tabular-nums">
            <h3 className="font-extrabold text-slate-900 text-sm">Kitchen & Floor Service Summary</h3>

            <div className="space-y-3 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-slate-700">Kitchen Ticket Completion</span>
                  <strong className="text-green-700">
                    {operationalMetrics.totalTickets > 0
                      ? `${operationalMetrics.completedTickets} / ${operationalMetrics.totalTickets} (${operationalMetrics.ticketCompletionPct}%)`
                      : 'No tickets yet'}
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-green-600 rounded-full transition-all"
                    style={{ width: `${operationalMetrics.ticketCompletionPct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-slate-700">Waiter Assistance Resolution</span>
                  <strong className="text-brand-purple">
                    {operationalMetrics.waiterAnalytics.totalCallsToday > 0
                      ? `${operationalMetrics.waiterAnalytics.completedCalls} / ${operationalMetrics.waiterAnalytics.totalCallsToday}${
                          operationalMetrics.waiterAnalytics.avgResponseTimeSeconds > 0
                            ? ` • Avg ${operationalMetrics.waiterAnalytics.avgResponseTimeSeconds}s`
                            : ''
                        }`
                      : 'No calls today'}
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-brand-purple rounded-full transition-all"
                    style={{ width: `${operationalMetrics.callCompletionPct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <span className="font-semibold text-slate-700">Current Table Utilization</span>
                  <strong className="text-brand-orange">
                    {operationalMetrics.activeTables} / {operationalMetrics.totalTables} tables ({operationalMetrics.tableUtilizationPct}%)
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-brand-orange rounded-full transition-all"
                    style={{ width: `${operationalMetrics.tableUtilizationPct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600 space-y-1">
              <p className="font-bold text-slate-900">Ledger Data Integrity</p>
              <p className="text-[11px] leading-relaxed text-slate-500">
                All figures above are calculated directly from live orders, kitchen tickets, assistance calls, and settled payment records.
              </p>
            </div>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
};
