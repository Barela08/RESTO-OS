import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { dbAdapter } from '../../services/databaseAdapter';
import { useAuthStore } from '../../store/authStore';
import { KitchenStation, KitchenTicket, Order } from '../../types';
import { formatTime } from '../../utils/date';
import { StaffLayout } from '../../components/layout/StaffLayout';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { PaymentStatusBadge } from '../../components/ui/Badge';
import { audioService } from '../../services/audioService';
import { voiceAnnouncementService } from '../../services/voiceAnnouncementService';
import { notificationEventService } from '../../services/firebase/notificationEventService';
import {
  ChefHat,
  Clock,
  CheckCircle2,
  Flame,
  Filter,
  RotateCcw,
  AlertTriangle,
  Globe,
  History,
  User,
  Search,
} from 'lucide-react';
import { StaffProfilePanel } from '../../components/common/StaffProfilePanel';
import {
  formatOrderTargetLabel,
  isOnlineWebsiteOrderPayload,
  parseOnlineOrderTableTag,
} from '../../utils/orderSource';
type TicketStatus = KitchenTicket['status'];

export const KitchenDashboard: React.FC = () => {
  const { currentProfile } = useAuthStore();
  const [searchParams] = useSearchParams();
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [allTickets, setAllTickets] = useState<KitchenTicket[]>([]);
  const [ordersById, setOrdersById] = useState<Record<string, Order>>({});
  const [stations, setStations] = useState<KitchenStation[]>(() => dbAdapter.getKitchenStations());
  const [selectedStationId, setSelectedStationId] = useState<string>(() => {
    const fromUrl = searchParams.get('station');
    if (fromUrl) return fromUrl;
    const termId = searchParams.get('terminal') || currentProfile?.assigned_terminal_id;
    if (termId) {
      const matchedTerm = dbAdapter.getTerminals().find((t) => t.id === termId);
      if (matchedTerm?.station_id) return matchedTerm.station_id;
    }
    return 'all';
  });
  const [kitchenTab, setKitchenTab] = useState<'ACTIVE' | 'COMPLETED' | 'PROFILE'>('ACTIVE');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'HANDED_OVER' | 'SERVED' | 'REJECTED'>('ALL');
  const [historySearch, setHistorySearch] = useState('');
  const [mobileColumn, setMobileColumn] = useState<'ALL' | 'NEW' | 'PREPARING' | 'READY'>('ALL');
  const restaurant = dbAdapter.getRestaurant();
  const restaurantId = currentProfile?.restaurant_id || restaurant?.id || 'rest-001-main';

  useEffect(() => {
    const paramStation = searchParams.get('station');
    const paramTerminal = searchParams.get('terminal');
    if (paramStation) {
      setSelectedStationId(paramStation);
    } else if (paramTerminal) {
      const matchedTerm = dbAdapter.getTerminals().find((t) => t.id === paramTerminal);
      if (matchedTerm?.station_id) {
        setSelectedStationId(matchedTerm.station_id);
      }
    }
  }, [searchParams]);

  // Rejection modal state & action feedback
  const [rejectingTicketId, setRejectingTicketId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [kitchenFeedback, setKitchenFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Track ticket IDs already alerted with audio to prevent duplicate chimes on re-renders
  const notifiedTicketIdsRef = useRef<Set<string>>(new Set());
  const isInitialMountRef = useRef<boolean>(true);

  useEffect(() => {
    const syncTicketsFromAdapter = () => {
      const orderMap: Record<string, Order> = {};
      dbAdapter.getOrders().forEach((ord) => {
        orderMap[ord.id] = ord;
      });
      setOrdersById(orderMap);

      const rawTickets = [...dbAdapter.getKitchenTickets()];
      setAllTickets(rawTickets);

      // Hide tickets whose parent order is not yet confirmed or is rejected/expired/cancelled in active columns
      const currentTickets = rawTickets.filter((t) => {
        const linked = orderMap[t.order_id];
        if (
          linked &&
          ['PENDING_CONFIRMATION', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(linked.status)
        ) {
          return false;
        }
        return true;
      });
      setTickets(currentTickets);
      setStations([...dbAdapter.getKitchenStations()]);

      const incomingNew = currentTickets.filter((t) => t.status === 'NEW');
      if (isInitialMountRef.current) {
        incomingNew.forEach((t) => notifiedTicketIdsRef.current.add(t.id));
        isInitialMountRef.current = false;
      } else {
        const freshNewTickets = incomingNew.filter((t) => !notifiedTicketIdsRef.current.has(t.id));
        freshNewTickets.forEach((t) => {
          notifiedTicketIdsRef.current.add(t.id);
          const dedupKey = t.order_id ? `evt_NEW_ORDER_${t.order_id}` : `ev-kds-${t.id}`;
          if (voiceAnnouncementService.hasAnnounced(dedupKey)) return;
          voiceAnnouncementService.markAnnounced(dedupKey);
          const currentVoice = dbAdapter.getVoiceSettings();
          if (currentVoice.sound_enabled !== false) {
            audioService.playNewOrderChime();
          }
          voiceAnnouncementService.processNotificationEvent(
            {
              id: `ev-kds-${t.id}`,
              restaurant_id: t.restaurant_id,
              event_type: 'NEW_ORDER',
              reference_id: t.order_id || t.id,
              event_payload: {
                table_number: t.table_number,
                ticket_number: t.ticket_number,
                order_id: t.order_id,
                order_source: isOnlineWebsiteOrderPayload({
                  order_id: t.order_id,
                  table_number: t.table_number,
                })
                  ? 'ONLINE_WEBSITE'
                  : undefined,
                fulfillment_type: parseOnlineOrderTableTag(t.table_number).fulfillmentType || undefined,
                order_code: parseOnlineOrderTableTag(t.table_number).orderCode || undefined,
              },
              created_at: new Date().toISOString(),
            },
            { ...currentVoice, sound_enabled: false },
            'kitchen'
          );
        });
      }
    };

    syncTicketsFromAdapter();
    const unsubLocal = dbAdapter.subscribe(syncTicketsFromAdapter);

    return () => {
      unsubLocal();
    };
  }, [restaurantId, selectedStationId]);

  const filteredTickets = tickets.filter((t) => {
    if (selectedStationId !== 'all' && t.station_id !== selectedStationId) return false;
    return true;
  });

  const newTickets = filteredTickets.filter((t) => t.status === 'NEW');
  const preparingTickets = filteredTickets.filter((t) => t.status === 'ACCEPTED' || t.status === 'PREPARING');
  const readyTickets = filteredTickets.filter(
    (t) => t.status === 'READY' || (t.status as string) === 'READY_FOR_HANDOVER'
  );
  const activeCount = newTickets.length + preparingTickets.length + readyTickets.length;

  const pendingWaiterConfirmCount = Object.values(ordersById).filter(
    (o) => o.status === 'PENDING_CONFIRMATION'
  ).length;

  // All handed over, served, or rejected tickets moved into Completed Orders tab (with 1-click Undo / Fix)
  const completedTickets = allTickets
    .filter((t) => {
      if (selectedStationId !== 'all' && t.station_id !== selectedStationId) return false;
      const st = String(t.status);
      return ['PICKED_UP', 'HANDED_OVER', 'SERVED', 'REJECTED'].includes(st);
    })
    .sort((a, b) => new Date(b.updated_at || b.created_at).getTime() - new Date(a.updated_at || a.created_at).getTime());

  const runTicketAction = async (
    ticketId: string,
    targetStatus: TicketStatus,
    successMessage: string,
    reason?: string
  ) => {
    setBusyTicketId(ticketId);
    setKitchenFeedback(null);
    try {
      await dbAdapter.updateKitchenTicketStatusAsync(ticketId, targetStatus, reason);
      setKitchenFeedback({ type: 'success', message: successMessage });
    } catch (err: unknown) {
      setKitchenFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not save kitchen ticket update. Please retry.',
      });
    } finally {
      setBusyTicketId(null);
    }
  };

  const handleAccept = async (ticketId: string) => {
    const ticket = allTickets.find((t) => t.id === ticketId);
    await runTicketAction(
      ticketId,
      'ACCEPTED',
      `Ticket ${ticket?.ticket_number || ''} accepted into kitchen line.`
    );
    if (ticket?.order_id) {
      await notificationEventService.acknowledgeEvent(`evt_NEW_ORDER_${ticket.order_id}`).catch(() => {});
    }
  };

  const handleStartPrep = async (ticketId: string) => {
    const ticket = allTickets.find((t) => t.id === ticketId);
    await runTicketAction(
      ticketId,
      'PREPARING',
      `Cooking started for ${ticket?.ticket_number || 'ticket'}.`
    );
  };

  const handleMarkReady = async (ticketId: string) => {
    const ticket = allTickets.find((t) => t.id === ticketId);
    const isOnline = isOnlineWebsiteOrderPayload({
      order_id: ticket?.order_id,
      table_number: ticket?.table_number,
    });
    const label = formatOrderTargetLabel({
      order_id: ticket?.order_id,
      table_number: ticket?.table_number,
    });
    await runTicketAction(
      ticketId,
      'READY_FOR_HANDOVER',
      isOnline
        ? `Dishes marked ready at pass for ${label} — Cashier notified.`
        : `Dishes marked ready at pass for ${label}.`
    );
  };

  const handleHandover = async (ticketId: string) => {
    const ticket = allTickets.find((t) => t.id === ticketId);
    const isOnline = isOnlineWebsiteOrderPayload({
      order_id: ticket?.order_id,
      table_number: ticket?.table_number,
    });
    await runTicketAction(
      ticketId,
      'PICKED_UP',
      isOnline
        ? `Ticket ${ticket?.ticket_number || ''} handed over to Cashier & moved to Completed Orders.`
        : `Ticket ${ticket?.ticket_number || ''} handed over to waiter & moved to Completed Orders.`
    );
  };

  const handleConfirmReject = async () => {
    if (!rejectingTicketId) return;
    const tId = rejectingTicketId;
    const reason = rejectionReason.trim();
    const ticket = allTickets.find((t) => t.id === tId);
    setRejectingTicketId(null);
    setRejectionReason('');
    await runTicketAction(
      tId,
      'REJECTED',
      `Ticket ${ticket?.ticket_number || ''} rejected.`,
      reason
    );
  };

  const handleFixTicketStatus = async (ticketId: string, nextStatus: TicketStatus) => {
    const ticket = allTickets.find((t) => t.id === ticketId);
    await runTicketAction(
      ticketId,
      nextStatus,
      `Ticket ${ticket?.ticket_number || ''} moved to ${nextStatus.replace(/_/g, ' ')}.`
    );
  };

  return (
    <StaffLayout
      title="Kitchen Display System (KDS)"
      subtitle="Live Kitchen Line & Multi-Station Routing"
      activeRole="kitchen"
      onProfileClick={() => setKitchenTab('PROFILE')}
      actions={
        <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-xl p-1 text-xs">
          <Filter className="w-3.5 h-3.5 text-slate-400 ml-1.5" />
          <select
            value={selectedStationId}
            onChange={(e) => setSelectedStationId(e.target.value)}
            className="bg-transparent text-white border-none focus:outline-none text-xs pr-2 py-1 font-semibold"
          >
            <option value="all">All Kitchen Stations</option>
            {stations.map((stn) => (
              <option key={stn.id} value={stn.id} className="bg-slate-900 text-white">
                {stn.name}
              </option>
            ))}
          </select>
        </div>
      }
    >
      <div className="space-y-5">
        {kitchenFeedback && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
              kitchenFeedback.type === 'error'
                ? 'bg-red-950/60 border-red-700/60 text-red-200'
                : 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {kitchenFeedback.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span>{kitchenFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setKitchenFeedback(null)}
              className="text-[11px] opacity-80 hover:opacity-100 underline ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KDS Top Workspace Tabs: Active Kitchen Line vs Completed Orders */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setKitchenTab('ACTIVE')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                kitchenTab === 'ACTIVE'
                  ? 'bg-brand-orange text-white shadow-sm'
                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
              <span>Active Kitchen Line ({activeCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setKitchenTab('COMPLETED')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                kitchenTab === 'COMPLETED'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>History ({completedTickets.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setKitchenTab('PROFILE')}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                kitchenTab === 'PROFILE'
                  ? 'bg-brand-purple text-white shadow-sm'
                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>My Profile</span>
            </button>
          </div>

          {pendingWaiterConfirmCount > 0 && (
            <div className="px-3 py-1.5 rounded-xl bg-amber-950/50 border border-amber-600/40 text-amber-300 text-[11px] font-bold flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {pendingWaiterConfirmCount} customer {pendingWaiterConfirmCount === 1 ? 'order' : 'orders'} awaiting Waiter/Counter confirmation
              </span>
            </div>
          )}
        </div>

        {/* Three Main KDS Columns (NEW, PREPARING, READY) */}
        {kitchenTab === 'ACTIVE' && (
        <div className="space-y-4">
          {/* Mobile quick column switcher so staff don't scroll past 3 tall columns */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            {(
              [
                { id: 'ALL', label: `All (${activeCount})` },
                { id: 'NEW', label: `New (${newTickets.length})` },
                { id: 'PREPARING', label: `Cooking (${preparingTickets.length})` },
                { id: 'READY', label: `Ready (${readyTickets.length})` },
              ] as const
            ).map((col) => (
              <button
                key={col.id}
                type="button"
                onClick={() => setMobileColumn(col.id)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap border transition-colors ${
                  mobileColumn === col.id
                    ? 'bg-brand-orange text-white border-brand-orange'
                    : 'bg-slate-900 text-slate-300 border-slate-800'
                }`}
              >
                {col.label}
              </button>
            ))}
          </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-5">
          {/* COLUMN 1: NEW ORDERS */}
          <div className={`${mobileColumn !== 'ALL' && mobileColumn !== 'NEW' ? 'hidden md:flex' : 'flex'} flex-col bg-slate-900/80 rounded-2xl border border-slate-800 p-3.5 sm:p-4 min-h-[220px] md:min-h-[500px]`}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-amber-400 animate-ping" />
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-amber-400">
                  New Tickets ({newTickets.length})
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-400">Incoming</span>
            </div>

            <div className="space-y-3 flex-1 overflow-y-auto">
              {newTickets.length === 0 ? (
                <div className="h-36 md:h-48 flex flex-col items-center justify-center text-slate-600 text-xs">
                  <ChefHat className="w-8 h-8 mb-1.5 opacity-40" />
                  <span>No new pending tickets</span>
                </div>
              ) : (
                newTickets.map((ticket) => {
                  const isOnlineTicket = isOnlineWebsiteOrderPayload({
                    order_id: ticket.order_id,
                    table_number: ticket.table_number,
                    ...(ordersById[ticket.order_id] || {}),
                  });
                  return (
                  <div
                    key={ticket.id}
                    className={`bg-[#161F30] border rounded-xl p-3.5 shadow-md space-y-2.5 transition-all ${
                      isOnlineTicket ? 'border-indigo-500/50 hover:border-indigo-400' : 'border-amber-500/40 hover:border-amber-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded font-extrabold text-xs inline-flex items-center gap-1 ${
                          isOnlineTicket
                            ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                            : 'bg-amber-400/20 text-amber-300'
                        }`}
                      >
                        {isOnlineTicket && <Globe className="w-3 h-3" />}
                        {formatOrderTargetLabel({
                          order_id: ticket.order_id,
                          table_number: ticket.table_number,
                          ...(ordersById[ticket.order_id] || {}),
                        })}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <PaymentStatusBadge status={ordersById[ticket.order_id]?.payment_status || 'UNPAID'} />
                        <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {formatTime(ticket.created_at)}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs font-semibold text-slate-300">
                      <span className="text-[10px] text-slate-400 block font-mono">{ticket.station?.name}</span>
                      <span className="text-white font-mono text-[11px]">{ticket.ticket_number}</span>
                    </div>

                    {/* Items List */}
                    <div className="divide-y divide-slate-800 border-y border-slate-800 py-1 text-xs">
                      {ticket.items.map((item) => (
                        <div key={item.id} className="py-1 flex items-start justify-between">
                          <div>
                            <p className="font-bold text-white text-xs">
                              <span className="text-amber-400 font-extrabold mr-1.5">{item.quantity}x</span>
                              {item.item_name}
                            </p>
                            {item.special_instructions && (
                              <p className="text-[10px] text-amber-300/80 italic mt-0.5">
                                Note: {item.special_instructions}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Action Buttons */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="danger"
                        className="text-xs py-1"
                        disabled={busyTicketId === ticket.id}
                        onClick={() => setRejectingTicketId(ticket.id)}
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        variant="orange"
                        className="text-xs py-1"
                        disabled={busyTicketId === ticket.id}
                        onClick={() => handleAccept(ticket.id)}
                      >
                        {busyTicketId === ticket.id ? 'Saving...' : 'Accept Ticket'}
                      </Button>
                    </div>
                  </div>
                );
                })
              )}
            </div>
          </div>

          {/* COLUMN 2: PREPARING */}
          <div className={`${mobileColumn !== 'ALL' && mobileColumn !== 'PREPARING' ? 'hidden md:flex' : 'flex'} flex-col bg-slate-900/80 rounded-2xl border border-slate-800 p-3.5 sm:p-4 min-h-[220px] md:min-h-[500px]`}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-orange-400 animate-pulse" />
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-orange-400">
                  In Preparation ({preparingTickets.length})
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-400">Active Cooking</span>
            </div>

            <div className="space-y-3 flex-1 overflow-y-auto">
              {preparingTickets.length === 0 ? (
                <div className="h-36 md:h-48 flex flex-col items-center justify-center text-slate-600 text-xs">
                  <Flame className="w-8 h-8 mb-1.5 opacity-40" />
                  <span>No tickets cooking</span>
                </div>
              ) : (
                preparingTickets.map((ticket) => {
                  const isOnlineTicket = isOnlineWebsiteOrderPayload({
                    order_id: ticket.order_id,
                    table_number: ticket.table_number,
                    ...(ordersById[ticket.order_id] || {}),
                  });
                  return (
                  <div
                    key={ticket.id}
                    className={`bg-[#161F30] border rounded-xl p-3.5 shadow-md space-y-2.5 ${
                      isOnlineTicket ? 'border-indigo-500/45' : 'border-orange-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded font-extrabold text-xs inline-flex items-center gap-1 ${
                          isOnlineTicket
                            ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                            : 'bg-orange-400/20 text-orange-300'
                        }`}
                      >
                        {isOnlineTicket && <Globe className="w-3 h-3" />}
                        {formatOrderTargetLabel({
                          order_id: ticket.order_id,
                          table_number: ticket.table_number,
                          ...(ordersById[ticket.order_id] || {}),
                        })}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <PaymentStatusBadge status={ordersById[ticket.order_id]?.payment_status || 'UNPAID'} />
                        <span className="text-[11px] font-semibold text-orange-400 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {ticket.status === 'PREPARING' ? 'Cooking...' : 'Accepted'}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs">
                      <p className="text-[10px] text-slate-400 font-mono">{ticket.station?.name}</p>
                      <p className="text-white font-mono text-[11px]">{ticket.ticket_number}</p>
                    </div>

                    <div className="divide-y divide-slate-800 border-y border-slate-800 py-1 text-xs">
                      {ticket.items.map((item) => (
                        <div key={item.id} className="py-1">
                          <p className="font-bold text-white text-xs">
                            <span className="text-orange-400 font-extrabold mr-1.5">{item.quantity}x</span>
                            {item.item_name}
                          </p>
                          {item.special_instructions && (
                            <p className="text-[10px] text-amber-300/80 italic">{item.special_instructions}</p>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs px-2.5 text-slate-300 border-slate-700 hover:bg-slate-800 shrink-0"
                        disabled={busyTicketId === ticket.id}
                        title="Undo / Step Back"
                        onClick={() =>
                          handleFixTicketStatus(
                            ticket.id,
                            ticket.status === 'PREPARING' ? 'ACCEPTED' : 'NEW'
                          )
                        }
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                      {ticket.status === 'ACCEPTED' ? (
                        <Button
                          size="sm"
                          variant="orange"
                          className="flex-1 text-xs"
                          disabled={busyTicketId === ticket.id}
                          onClick={() => handleStartPrep(ticket.id)}
                        >
                          {busyTicketId === ticket.id ? 'Saving...' : 'Start Cooking'}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="success"
                          className="flex-1 text-xs"
                          disabled={busyTicketId === ticket.id}
                          leftIcon={<CheckCircle2 className="w-4 h-4" />}
                          onClick={() => handleMarkReady(ticket.id)}
                        >
                          {busyTicketId === ticket.id ? 'Saving...' : 'Mark Dishes Ready'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
                })
              )}
            </div>
          </div>

          {/* COLUMN 3: READY FOR PASS */}
          <div className={`${mobileColumn !== 'ALL' && mobileColumn !== 'READY' ? 'hidden md:flex' : 'flex'} flex-col bg-slate-900/80 rounded-2xl border border-slate-800 p-3.5 sm:p-4 min-h-[220px] md:min-h-[500px]`}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-green-400" />
                <h3 className="font-extrabold text-sm uppercase tracking-wider text-green-400">
                  Ready at Pass ({readyTickets.length})
                </h3>
              </div>
              <span className="text-[11px] font-mono text-slate-400">Pickup Pass</span>
            </div>

            <div className="space-y-3 flex-1 overflow-y-auto">
              {readyTickets.length === 0 ? (
                <div className="h-36 md:h-48 flex flex-col items-center justify-center text-slate-600 text-xs">
                  <CheckCircle2 className="w-8 h-8 mb-1.5 opacity-40" />
                  <span>No tickets waiting at the pass</span>
                </div>
              ) : (
                readyTickets.map((ticket) => {
                  const isOnlineTicket = isOnlineWebsiteOrderPayload({
                    order_id: ticket.order_id,
                    table_number: ticket.table_number,
                    ...(ordersById[ticket.order_id] || {}),
                  });
                  return (
                  <div
                    key={ticket.id}
                    className={`bg-[#161F30] border rounded-xl p-3.5 shadow-md space-y-2.5 animate-pulse-subtle ${
                      isOnlineTicket ? 'border-indigo-500/60' : 'border-green-500/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span
                        className={`px-2.5 py-1 rounded font-extrabold text-xs inline-flex items-center gap-1 ${
                          isOnlineTicket
                            ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                            : 'bg-green-500/20 text-green-300'
                        }`}
                      >
                        {isOnlineTicket && <Globe className="w-3 h-3" />}
                        {formatOrderTargetLabel({
                          order_id: ticket.order_id,
                          table_number: ticket.table_number,
                          ...(ordersById[ticket.order_id] || {}),
                        })}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <PaymentStatusBadge status={ordersById[ticket.order_id]?.payment_status || 'UNPAID'} />
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                            isOnlineTicket
                              ? 'bg-indigo-900/70 text-indigo-200 border border-indigo-500/40'
                              : 'bg-green-900/60 text-green-300'
                          }`}
                        >
                          {isOnlineTicket ? 'Cashier Notified' : 'Waiter Notified'}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs">
                      <p className="text-[10px] text-slate-400 font-mono">{ticket.station?.name}</p>
                      <p className="text-white font-mono text-[11px]">{ticket.ticket_number}</p>
                    </div>

                    <div className="divide-y divide-slate-800 border-y border-slate-800 py-1 text-xs">
                      {ticket.items.map((item) => (
                        <div key={item.id} className="py-1">
                          <p className="font-bold text-white text-xs">
                            <span className="text-green-400 font-extrabold mr-1.5">{item.quantity}x</span>
                            {item.item_name}
                          </p>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs px-2.5 text-slate-300 border-slate-700 hover:bg-slate-800 shrink-0"
                        disabled={busyTicketId === ticket.id}
                        title="Move Back to Preparing"
                        onClick={() => handleFixTicketStatus(ticket.id, 'PREPARING')}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant={isOnlineTicket ? 'orange' : 'outline'}
                        className={`flex-1 text-xs ${
                          isOnlineTicket
                            ? 'font-bold'
                            : 'text-slate-200 border-slate-700 hover:bg-slate-800'
                        }`}
                        disabled={busyTicketId === ticket.id}
                        onClick={() => handleHandover(ticket.id)}
                      >
                        {busyTicketId === ticket.id
                          ? 'Handing Over...'
                          : isOnlineTicket
                          ? 'Hand Over to Cashier'
                          : 'Hand Over to Waiter'}
                      </Button>
                    </div>
                  </div>
                );
                })
              )}
            </div>
          </div>
        </div>
        </div>
        )}

        {/* HISTORY TAB (HANDED OVER / SERVED / REJECTED) */}
        {kitchenTab === 'COMPLETED' && (() => {
          const q = historySearch.trim().toLowerCase();
          const filteredHistoryTickets = completedTickets.filter((ticket) => {
            const st = String(ticket.status);
            if (historyFilter === 'HANDED_OVER' && st !== 'PICKED_UP' && st !== 'HANDED_OVER') return false;
            if (historyFilter === 'SERVED' && st !== 'SERVED') return false;
            if (historyFilter === 'REJECTED' && st !== 'REJECTED') return false;
            if (q) {
              const target = formatOrderTargetLabel({
                order_id: ticket.order_id,
                table_number: ticket.table_number,
                ...(ordersById[ticket.order_id] || {}),
              }).toLowerCase();
              const itemStr = ticket.items.map((i) => i.item_name).join(' ').toLowerCase();
              if (
                !ticket.ticket_number.toLowerCase().includes(q) &&
                !target.includes(q) &&
                !itemStr.includes(q)
              ) {
                return false;
              }
            }
            return true;
          });

          return (
          <div className="bg-slate-900/80 rounded-2xl border border-slate-800 p-5 space-y-4 min-h-[460px]">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                  <History className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider text-emerald-300">
                    Kitchen Ticket History ({filteredHistoryTickets.length})
                  </h3>
                  <p className="text-xs text-slate-400">
                    Search past handed-over, served, and rejected tickets or restore a ticket in 1 click.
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
                    placeholder="Search KOT, table, dish..."
                    className="pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 w-48"
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-xs border-slate-700 text-slate-200"
                  onClick={() => setKitchenTab('ACTIVE')}
                >
                  Back to Active Line
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'ALL', label: `All (${completedTickets.length})` },
                  { id: 'HANDED_OVER', label: 'Handed Over' },
                  { id: 'SERVED', label: 'Served' },
                  { id: 'REJECTED', label: 'Rejected' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setHistoryFilter(pill.id)}
                  className={`px-3 py-1 rounded-lg font-bold transition-colors ${
                    historyFilter === pill.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {filteredHistoryTickets.length === 0 ? (
              <div className="py-16 text-center text-slate-500 text-xs">
                <CheckCircle2 className="w-10 h-10 mx-auto mb-2 opacity-30 text-emerald-400" />
                <p className="font-bold text-slate-300 text-sm">No Matching History Tickets</p>
                <p className="mt-1">Tickets handed over or rejected appear here with timestamps.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {filteredHistoryTickets.map((ticket) => (
                  <div
                    key={ticket.id}
                    className="bg-[#161F30] border border-slate-800 rounded-xl p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-white font-bold text-xs">
                            {formatOrderTargetLabel({
                              order_id: ticket.order_id,
                              table_number: ticket.table_number,
                              ...(ordersById[ticket.order_id] || {}),
                            })}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">{ticket.ticket_number}</span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            ticket.status === 'REJECTED'
                              ? 'bg-red-900/50 text-red-300'
                              : ticket.status === 'SERVED'
                              ? 'bg-emerald-900/50 text-emerald-300'
                              : 'bg-blue-900/50 text-blue-300'
                          }`}
                        >
                          {ticket.status === 'PICKED_UP' || (ticket.status as string) === 'HANDED_OVER'
                            ? 'HANDED OVER'
                            : String(ticket.status).replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                        <span>{ticket.station?.name || 'Main Kitchen'}</span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatTime(ticket.updated_at || ticket.created_at)}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-800 border-y border-slate-800 py-1 text-xs">
                        {ticket.items.map((item) => (
                          <div key={item.id} className="py-1 flex items-center justify-between">
                            <span className="font-semibold text-slate-200">
                              <span className="text-emerald-400 font-extrabold mr-1.5">{item.quantity}x</span>
                              {item.item_name}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 text-[11px] py-1 border-slate-700 text-slate-200 hover:bg-slate-800"
                        disabled={busyTicketId === ticket.id}
                        leftIcon={<RotateCcw className="w-3 h-3" />}
                        onClick={() => handleFixTicketStatus(ticket.id, 'READY_FOR_HANDOVER')}
                      >
                        Restore to Pass
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="flex-1 text-[11px] py-1 border-orange-800/60 text-orange-300 hover:bg-orange-950/40"
                        disabled={busyTicketId === ticket.id}
                        onClick={() => handleFixTicketStatus(ticket.id, 'PREPARING')}
                      >
                        Re-Cook
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          );
        })()}

        {/* STAFF PROFILE & STATION INFORMATION TAB */}
        {kitchenTab === 'PROFILE' && (
          <StaffProfilePanel
            role="kitchen"
            profile={currentProfile}
            restaurant={restaurant}
            stationLabel={
              selectedStationId === 'all'
                ? 'All Kitchen Stations'
                : stations.find((s) => s.id === selectedStationId)?.name || 'Kitchen KDS'
            }
            stats={[
              {
                label: 'New Queue',
                value: newTickets.length,
                sublabel: 'Awaiting acceptance',
                accentClass: 'text-amber-400',
              },
              {
                label: 'Cooking Active',
                value: preparingTickets.length,
                sublabel: 'In preparation now',
                accentClass: 'text-orange-400',
              },
              {
                label: 'Ready at Pass',
                value: readyTickets.length,
                sublabel: 'Waiting for pickup',
                accentClass: 'text-green-400',
              },
              {
                label: 'Tickets Completed',
                value: completedTickets.length,
                sublabel: 'Handed over / served',
                accentClass: 'text-emerald-400',
              },
            ]}
          />
        )}
      </div>

      {/* Ticket Rejection Reason Modal */}
      <Modal
        isOpen={Boolean(rejectingTicketId)}
        onClose={() => setRejectingTicketId(null)}
        title="Reject Kitchen Ticket"
        description="A mandatory reason is required to notify management and the guest"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Select or Type Rejection Reason:
            </label>
            <select
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs mb-2 bg-white"
            >
              <option value="">Select reason...</option>
              <option value="Ingredient out of stock in pantry">Ingredient out of stock in pantry</option>
              <option value="Tandoor / Oven preheating delay">Tandoor / Oven preheating delay</option>
              <option value="Special customization instruction cannot be fulfilled">Customization cannot be fulfilled</option>
              <option value="Kitchen station peak backlog">Kitchen station peak backlog</option>
            </select>
            <input
              type="text"
              placeholder="Or type custom reason..."
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button size="sm" variant="outline" onClick={() => setRejectingTicketId(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={!rejectionReason.trim()}
              onClick={handleConfirmReject}
            >
              Confirm Rejection
            </Button>
          </div>
        </div>
      </Modal>
    </StaffLayout>
  );
};
