import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Droplets,
  MessageSquarePlus,
  PhoneCall,
  Receipt,
  Utensils,
  AlertCircle,
} from 'lucide-react';
import { dbAdapter } from '../../services/databaseAdapter';
import { WaiterCall } from '../../types';

export type InstantRequestType = 'CALL_WAITER' | 'WATER' | 'REQUEST_BILL' | 'CUTLERY';

interface InstantServiceBarProps {
  tableSessionId?: string | null;
  tableNumber?: string | null;
  activeCall?: WaiterCall;
  variant?: 'card' | 'compact';
  onRequireTable?: () => void;
  onOpenCustomModal?: () => void;
}

interface QuickActionConfig {
  type: InstantRequestType;
  label: string;
  compactLabel: string;
  notes?: string;
  sentLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClasses: string;
}

const QUICK_ACTIONS: QuickActionConfig[] = [
  {
    type: 'CALL_WAITER',
    label: 'Call Waiter',
    compactLabel: 'Waiter',
    sentLabel: 'Waiter Called',
    icon: PhoneCall,
    accentClasses: 'text-brand-orange border-orange-200 hover:bg-orange-50',
  },
  {
    type: 'WATER',
    label: 'Water Refill',
    compactLabel: 'Water',
    notes: 'Drinking water refill',
    sentLabel: 'Water Sent',
    icon: Droplets,
    accentClasses: 'text-blue-700 border-blue-200 hover:bg-blue-50',
  },
  {
    type: 'REQUEST_BILL',
    label: 'Request Bill',
    compactLabel: 'Bill',
    notes: 'Table ready for bill settlement',
    sentLabel: 'Bill Requested',
    icon: Receipt,
    accentClasses: 'text-amber-800 border-amber-200 hover:bg-amber-50',
  },
  {
    type: 'CUTLERY',
    label: 'Extra Cutlery',
    compactLabel: 'Cutlery',
    notes: 'Extra cutlery & napkins',
    sentLabel: 'Cutlery Sent',
    icon: Utensils,
    accentClasses: 'text-emerald-700 border-emerald-200 hover:bg-emerald-50',
  },
];

export const InstantServiceBar: React.FC<InstantServiceBarProps> = ({
  tableSessionId,
  tableNumber,
  activeCall,
  variant = 'card',
  onRequireTable,
  onOpenCustomModal,
}) => {
  const [sendingType, setSendingType] = useState<InstantRequestType | null>(null);
  const [recentSentType, setRecentSentType] = useState<InstantRequestType | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!recentSentType && !feedbackMessage) return;
    const timer = window.setTimeout(() => {
      setRecentSentType(null);
      setFeedbackMessage(null);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [recentSentType, feedbackMessage]);

  const handleDispatch = async (action: QuickActionConfig) => {
    setErrorMessage(null);
    if (!tableSessionId) {
      if (onRequireTable) {
        onRequireTable();
      } else {
        setErrorMessage('Please scan your table QR standee first to send instant requests.');
      }
      return;
    }

    if (action.type === 'CALL_WAITER' && activeCall) {
      setFeedbackMessage(
        `Waiter call is already active for Table ${tableNumber || ''} (${activeCall.status.replace(/_/g, ' ').toLowerCase()}).`
      );
      setRecentSentType('CALL_WAITER');
      return;
    }

    setSendingType(action.type);
    try {
      await dbAdapter.createServiceRequestAsync({
        tableSessionId,
        requestType: action.type,
        notes: action.notes,
      });
      setRecentSentType(action.type);
      setFeedbackMessage(
        `${action.label} request sent immediately to floor staff${tableNumber ? ` for Table ${tableNumber}` : ''}.`
      );
    } catch (err: unknown) {
      setErrorMessage(
        (err as Error)?.message || `Could not send ${action.label.toLowerCase()} request right now.`
      );
    } finally {
      setSendingType(null);
    }
  };

  if (variant === 'compact') {
    return (
      <div className="w-full sm:w-auto space-y-1.5">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            const isWaiterActive = action.type === 'CALL_WAITER' && Boolean(activeCall);
            const isSent = recentSentType === action.type || isWaiterActive;
            const isSending = sendingType === action.type;

            return (
              <button
                key={action.type}
                type="button"
                disabled={sendingType !== null}
                onClick={() => handleDispatch(action)}
                data-testid={`instant-req-${action.type}`}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all active:scale-95 whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  isSent
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                    : `bg-white ${action.accentClasses} shadow-2xs`
                }`}
              >
                {isSent ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {isSending
                    ? 'Sending...'
                    : isWaiterActive
                    ? activeCall?.status === 'ARRIVED'
                      ? 'Arrived'
                      : 'Called'
                    : isSent
                    ? action.sentLabel
                    : action.compactLabel}
                </span>
              </button>
            );
          })}
        </div>

        {feedbackMessage && (
          <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{feedbackMessage}</span>
          </p>
        )}
        {errorMessage && (
          <p className="text-[11px] font-bold text-red-600 flex items-center gap-1">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="bg-white rounded-3xl p-4 sm:p-5 border border-orange-100 shadow-sm space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
            Instant Table Requests
          </h3>
          <p className="text-xs text-slate-500">
            1-tap direct alert to your server{tableNumber ? ` for Table ${tableNumber}` : ''}
          </p>
        </div>
        {onOpenCustomModal && (
          <button
            type="button"
            onClick={onOpenCustomModal}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-brand-orange shrink-0" />
            <span>Custom Note</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {QUICK_ACTIONS.map((action) => {
          const Icon = action.icon;
          const isWaiterActive = action.type === 'CALL_WAITER' && Boolean(activeCall);
          const isSent = recentSentType === action.type || isWaiterActive;
          const isSending = sendingType === action.type;

          return (
            <button
              key={action.type}
              type="button"
              disabled={sendingType !== null}
              onClick={() => handleDispatch(action)}
              data-testid={`instant-req-${action.type}`}
              className={`min-h-[48px] px-3 py-2.5 rounded-2xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.98] whitespace-nowrap disabled:opacity-60 ${
                isSent
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                  : `bg-slate-50/70 ${action.accentClasses}`
              }`}
            >
              {isSent ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <Icon className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isSending
                  ? 'Sending...'
                  : isWaiterActive
                  ? activeCall?.status === 'ARRIVED'
                    ? 'Waiter Arrived'
                    : 'Waiter On Way'
                  : isSent
                  ? action.sentLabel
                  : action.label}
              </span>
            </button>
          );
        })}
      </div>

      {feedbackMessage && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{feedbackMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded-2xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
    </div>
  );
};
