import React, { useEffect, useState } from 'react';
import { CheckCircle2, Droplets, PhoneCall, QrCode, UtensilsCrossed, X } from 'lucide-react';
import { Restaurant, RestaurantTable } from '../../types';
import { AnimatedPrice } from '../ui/AnimatedPrice';

interface QRWelcomeOverlayProps {
  isOpen: boolean;
  restaurant: Restaurant;
  table: RestaurantTable | null;
  isTableVerified: boolean;
  availableDishCount: number;
  lowestDishPrice: number;
  liveSessionTotal: number;
  onDismiss: () => void;
  onInstantRequest?: (requestType: 'CALL_WAITER' | 'WATER') => Promise<void> | void;
}

export const QRWelcomeOverlay: React.FC<QRWelcomeOverlayProps> = ({
  isOpen,
  restaurant,
  table,
  isTableVerified,
  availableDishCount,
  lowestDishPrice,
  liveSessionTotal,
  onDismiss,
  onInstantRequest,
}) => {
  const [paused, setPaused] = useState(false);
  const [sendingType, setSendingType] = useState<'CALL_WAITER' | 'WATER' | null>(null);
  const [sentType, setSentType] = useState<'CALL_WAITER' | 'WATER' | null>(null);

  useEffect(() => {
    if (!isOpen || paused) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, 3600);
    return () => window.clearTimeout(timer);
  }, [isOpen, paused, onDismiss]);

  if (!isOpen) return null;

  const handleQuickService = async (type: 'CALL_WAITER' | 'WATER') => {
    if (!onInstantRequest) return;
    setPaused(true);
    setSendingType(type);
    try {
      await onInstantRequest(type);
      setSentType(type);
    } finally {
      setSendingType(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Welcome to ${restaurant.name}`}
      onMouseEnter={() => setPaused(true)}
      onTouchStart={() => setPaused(true)}
      className="qr-welcome-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md"
    >
      <div className="qr-welcome-card relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-orange-100 overflow-hidden text-slate-900">
        {/* Close button */}
        <button
          type="button"
          aria-label="Close welcome banner"
          onClick={onDismiss}
          className="absolute top-3.5 right-3.5 z-10 min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Top Emblem & Radiating Verification Ring */}
        <div className="pt-8 pb-5 px-6 text-center bg-gradient-to-b from-orange-50/90 via-amber-50/40 to-white">
          <div className="relative w-20 h-20 mx-auto flex items-center justify-center mb-4">
            <span
              aria-hidden="true"
              className="qr-welcome-ring absolute inset-0 rounded-3xl border-2 border-brand-orange/60"
            />
            <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-tr from-brand-orange to-amber-500 text-white flex items-center justify-center shadow-lg">
              {isTableVerified ? (
                <CheckCircle2 className="w-8 h-8" />
              ) : (
                <QrCode className="w-8 h-8" />
              )}
            </div>
          </div>

          <p className="text-xs font-semibold text-brand-orange tracking-wide">
            {isTableVerified && table
              ? `Table ${table.table_number} Connected`
              : 'Digital Menu Unlocked'}
          </p>

          <h2 className="mt-1 text-2xl sm:text-3xl font-black text-slate-900 tracking-tight text-balance leading-tight">
            Welcome to {restaurant.name}
          </h2>

          <p className="mt-2 text-xs sm:text-sm text-slate-600 leading-relaxed max-w-sm mx-auto">
            {isTableVerified && table
              ? `${table.floor_area} · ${table.seating_capacity} Seats · Order directly to your table`
              : restaurant.tagline || 'Browse fresh dishes with live table prices and instant service.'}
          </p>
        </div>

        {/* Live Dynamic Snapshot Row */}
        <div className="px-6 py-4 border-y border-slate-100 bg-slate-50/70 grid grid-cols-2 gap-3 text-left">
          <div>
            <p className="text-[11px] font-medium text-slate-500">Live Menu</p>
            <p className="text-sm font-extrabold text-slate-900 tabular-nums mt-0.5">
              {availableDishCount} Dishes
            </p>
            {lowestDishPrice > 0 && (
              <p className="text-[11px] text-slate-500 mt-0.5">
                From <AnimatedPrice amount={lowestDishPrice} className="font-bold text-slate-800" />
              </p>
            )}
          </div>

          <div className="text-right">
            <p className="text-[11px] font-medium text-slate-500">
              {liveSessionTotal > 0 ? 'Current Table Total' : 'Ordering Speed'}
            </p>
            <p className="text-sm font-extrabold text-brand-orange tabular-nums mt-0.5">
              {liveSessionTotal > 0 ? (
                <AnimatedPrice amount={liveSessionTotal} />
              ) : (
                'Instant Dispatch'
              )}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Live kitchen sync</p>
          </div>
        </div>

        {/* Instant Actions */}
        <div className="p-5 sm:p-6 space-y-3 bg-white">
          <button
            type="button"
            onClick={onDismiss}
            className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-brand-orange hover:bg-brand-orange-dark text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md active:scale-[0.99] transition-all whitespace-nowrap"
          >
            <UtensilsCrossed className="w-4 h-4 shrink-0" />
            <span>Explore Live Menu</span>
          </button>

          {isTableVerified && onInstantRequest && (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={sendingType !== null}
                onClick={() => handleQuickService('WATER')}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/60 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Droplets className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>
                  {sentType === 'WATER'
                    ? 'Water Sent'
                    : sendingType === 'WATER'
                    ? 'Sending...'
                    : 'Request Water'}
                </span>
              </button>

              <button
                type="button"
                disabled={sendingType !== null}
                onClick={() => handleQuickService('CALL_WAITER')}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 hover:border-orange-300 hover:bg-orange-50/60 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <PhoneCall className="w-3.5 h-3.5 text-brand-orange shrink-0" />
                <span>
                  {sentType === 'CALL_WAITER'
                    ? 'Waiter Notified'
                    : sendingType === 'CALL_WAITER'
                    ? 'Calling...'
                    : 'Call Waiter'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Auto-dismiss progress bar (only animates while active & unpaused) */}
        {!paused && (
          <div aria-hidden="true" className="h-1 w-full bg-slate-100 overflow-hidden">
            <div className="qr-welcome-progress h-full bg-brand-orange" />
          </div>
        )}
      </div>
    </div>
  );
};
