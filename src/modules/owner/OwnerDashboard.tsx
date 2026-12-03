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
  const [waiterCalls, setWaiterCalls] = useState(dbAdapter.getWaiterCalls());
  const [sessions, setSessions] = useState(dbAdapter.getSessions());
  const [settings, setSettings] = useState(dbAdapter.getSettings());

  useEffect(() => {
    const updateMetrics = () => {
      setPayments([...dbAdapter.getPayments()]);
      setOrders([...dbAdapter.getOrders()]);
      setTickets([...dbAdapter.getKitchenTickets()]);
      setWaiterCalls([...dbAdapter.getWaiterCalls()]);
      setSessions([...dbAdapter.getSessions()]);
      setSettings(dbAdapter.getSettings());
    };
    updateMetrics();
    return dbAdapter.subscribe(updateMetrics);
  }, []);

  const totalTaxPct = Number(settings.cgst_rate || 0) + Number(settings.sgst_rate || 0);

  const { grossSales, netRevenue, totalTax, aov, paidCount } = useMemo(() => {
    const paidPayments = payments.filter((p) => p.payment_status === 'PAID');
    const gross = paidPayments.reduce((sum, p) => sum + p.amount, 0);
    const taxMultiplier = 1 + totalTaxPct / 100;
    const tax = taxMultiplier > 1 ? gross - gross / taxMultiplier : 0;
    const net = gross - tax;
    const completed = orders.filter((o) => o.status === 'COMPLETED' || o.status === 'SERVED').length;
    const avg = completed > 0 ? gross / completed : gross > 0 && orders.length > 0 ? gross / orders.length : 0;
    return {
      grossSales: gross,
      netRevenue: net,
      totalTax: tax,
      aov: avg,
      paidCount: paidPayments.length,
    };
  }, [payments, orders, totalTaxPct]);

  // Authoritative hourly ordering data derived from live orders
  const { hourlyData, peakSlotLabel } = useMemo(() => {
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
      (best, cur) => (cur.sales > best.sales || (cur.sales === best.sales && cur.orders > best.orders) ? cur : best),
      { time: '', orders: 0, sales: 0 }
    );

    return {
      hourlyData: series,
      peakSlotLabel: peak.orders > 0 ? `Peak: ${peak.time} (${peak.orders} orders)` : 'No orders recorded',
    };
  }, [orders]);

  // Authoritative top selling dishes derived solely from actual order items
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

  // Real operational turnaround durations from kitchen tickets, waiter calls, and closed sessions
  const turnaroundMetrics = useMemo(() => {
    const prepDurationsMin: number[] = [];
    tickets.forEach((t) => {
      const endTs = t.ready_at || t.handed_over_at;
      if (t.created_at && endTs) {
        const diffMin = (new Date(endTs).getTime() - new Date(t.created_at).getTime()) / 60000;
        if (diffMin >= 0 && diffMin <= 240) prepDurationsMin.push(diffMin);
      }
    });

    const waiterResponseMin: number[] = [];
    waiterCalls.forEach((c) => {
      if (typeof c.response_time_seconds === 'number' && c.response_time_seconds >= 0) {
        waiterResponseMin.push(c.response_time_seconds / 60);
      } else if (c.created_at && (c.acknowledged_at || c.accepted_at || c.completed_at)) {
        const ackTs = c.acknowledged_at || c.accepted_at || c.completed_at!;
        const diffMin = (new Date(ackTs).getTime() - new Date(c.created_at).getTime()) / 60000;
        if (diffMin >= 0 && diffMin <= 120) waiterResponseMin.push(diffMin);
      }
    });

    const sessionDurationsMin: number[] = [];
    sessions.forEach((s) => {
      if (s.opened_at && s.closed_at) {
        const diffMin = (new Date(s.closed_at).getTime() - new Date(s.opened_at).getTime()) / 60000;
        if (diffMin >= 0 && diffMin <= 480) sessionDurationsMin.push(diffMin);
      }
    });

    const avgOf = (arr: number[]) => (arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
    const prepAvg = avgOf(prepDurationsMin);
    const waiterAvg = avgOf(waiterResponseMin);
    const sessionAvg = avgOf(sessionDurationsMin);

    return {
      prepAvg,
      prepCount: prepDurationsMin.length,
      prepPct: prepAvg !== null ? Math.min(100, Math.round((prepAvg / 20) * 100)) : 0,
      waiterAvg,
      waiterCount: waiterResponseMin.length,
      waiterPct: waiterAvg !== null ? Math.min(100, Math.round((waiterAvg / 5) * 100)) : 0,
      sessionAvg,
      sessionCount: sessionDurationsMin.length,
      sessionPct: sessionAvg !== null ? Math.min(100, Math.round((sessionAvg / 90) * 100)) : 0,
    };
  }, [tickets, waiterCalls, sessions]);

  return (
    <AdminLayout>
      <div className="space-y-6 tabular-nums">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Executive Analytics</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live revenue, tax totals, hourly volume, and turnaround times from recorded transactions
          </p>
        </div>

        {/* Financial KPI Matrix */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Gross Sales</span>
            <p className="text-2xl font-bold text-slate-900 mt-1">{formatCurrency(grossSales)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">
              {paidCount} paid {paidCount === 1 ? 'transaction' : 'transactions'}
            </span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Net Revenue (Excl. Tax)</span>
            <p className="text-2xl font-bold text-brand-purple mt-1">{formatCurrency(netRevenue)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">
              After {totalTaxPct}% combined tax
            </span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">GST Collected ({totalTaxPct}%)</span>
            <p className="text-2xl font-bold text-slate-900 mt-1">{formatCurrency(totalTax)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">
              CGST {settings.cgst_rate || 0}% + SGST {settings.sgst_rate || 0}%
            </span>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Average Order Value</span>
            <p className="text-2xl font-bold text-brand-orange mt-1">{formatCurrency(aov)}</p>
            <span className="text-[11px] text-slate-500 mt-1 block">
              Across {orders.length} recorded {orders.length === 1 ? 'order' : 'orders'}
            </span>
          </div>
        </div>

        {/* Peak Ordering Hours Chart */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-6 pb-3 border-b border-slate-100">
            <div>
              <h3 className="font-semibold text-slate-900 text-sm">Hourly Ordering & Sales Volume</h3>
              <p className="text-xs text-slate-500">Order revenue distribution across dining service hours</p>
            </div>
            <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold">
              {peakSlotLabel}
            </span>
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

        {/* Top Selling Items & Turnaround */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Top Selling Dishes */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <h3 className="font-semibold text-slate-900 text-sm mb-4">Top Revenue Generating Dishes</h3>
            {topDishes.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                <UtensilsCrossed className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                <p className="text-xs font-semibold text-slate-600">No dish sales recorded yet</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Top-performing menu items appear automatically once orders are placed.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {topDishes.map((dish, idx) => (
                  <div key={dish.name} className="flex items-center justify-between text-xs p-2.5 rounded-lg hover:bg-slate-50">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-700 font-bold flex items-center justify-center text-[10px] shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{dish.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {dish.sales} {dish.sales === 1 ? 'portion' : 'portions'} ordered
                        </p>
                      </div>
                    </div>
                    <strong className="text-slate-900 font-bold shrink-0">{formatCurrency(dish.revenue)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Service & Operational Turnaround */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4">
            <h3 className="font-semibold text-slate-900 text-sm">Kitchen & Service Turnaround</h3>

            <div className="space-y-4 text-xs">
              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="font-medium text-slate-700">
                    Average Kitchen Prep Time ({turnaroundMetrics.prepCount} {turnaroundMetrics.prepCount === 1 ? 'ticket' : 'tickets'})
                  </span>
                  <strong className="text-slate-900">
                    {turnaroundMetrics.prepAvg !== null ? `${turnaroundMetrics.prepAvg.toFixed(1)} min` : 'No data yet'}
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all"
                    style={{ width: `${turnaroundMetrics.prepPct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="font-medium text-slate-700">
                    Waiter Call Response Time ({turnaroundMetrics.waiterCount} {turnaroundMetrics.waiterCount === 1 ? 'call' : 'calls'})
                  </span>
                  <strong className="text-slate-900">
                    {turnaroundMetrics.waiterAvg !== null ? `${turnaroundMetrics.waiterAvg.toFixed(1)} min` : 'No data yet'}
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-brand-purple rounded-full transition-all"
                    style={{ width: `${turnaroundMetrics.waiterPct}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <span className="font-medium text-slate-700">
                    Average Table Session Duration ({turnaroundMetrics.sessionCount} {turnaroundMetrics.sessionCount === 1 ? 'session' : 'sessions'})
                  </span>
                  <strong className="text-slate-900">
                    {turnaroundMetrics.sessionAvg !== null ? `${Math.round(turnaroundMetrics.sessionAvg)} min` : 'No data yet'}
                  </strong>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-brand-orange rounded-full transition-all"
                    style={{ width: `${turnaroundMetrics.sessionPct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600">
              <p className="font-semibold text-slate-900">Data Source</p>
              <p className="text-[11px] leading-relaxed text-slate-500 mt-0.5">
                All figures above are calculated strictly from recorded orders, payments, kitchen tickets, waiter calls, and table sessions.
              </p>
            </div>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
};
