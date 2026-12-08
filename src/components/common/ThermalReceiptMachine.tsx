import React, { useEffect, useState } from 'react';
import { Printer, RotateCcw, CheckCircle2 } from 'lucide-react';

interface ThermalReceiptMachineProps {
  /** Changing this value re-triggers the paper dispense animation from the printer slot */
  receiptKey: string | number;
  /** Shows the stamped PAID seal and dispensed indicator */
  isPaid?: boolean;
  /** Stamp text (default: PAID) */
  stampLabel?: string;
  /** Printer model/header label */
  printerTitle?: string;
  /** Optional subtitle right under printer header */
  printerSubtitle?: string;
  /** Whether to run the feed-out animation on mount / key change (default: true) */
  animate?: boolean;
  /** Optional action buttons rendered below the dispensed receipt */
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const ThermalReceiptMachine: React.FC<ThermalReceiptMachineProps> = ({
  receiptKey,
  isPaid = true,
  stampLabel = 'PAID',
  printerTitle = 'RESTO POS-80 THERMAL',
  printerSubtitle,
  animate = true,
  actions,
  children,
}) => {
  const [replayNonce, setReplayNonce] = useState(0);
  const [isPrinting, setIsPrinting] = useState(animate);

  const combinedKey = `${String(receiptKey)}-${replayNonce}`;

  useEffect(() => {
    if (!animate) {
      setIsPrinting(false);
      return;
    }
    setIsPrinting(true);
    const timer = window.setTimeout(() => {
      setIsPrinting(false);
    }, 1350);
    return () => window.clearTimeout(timer);
  }, [combinedKey, animate]);

  return (
    <div className="w-full max-w-md mx-auto select-text">
      {/* POS Thermal Printer Top Casing */}
      <div className="no-print relative rounded-t-2xl bg-gradient-to-b from-slate-900 via-slate-800 to-slate-900 px-3.5 sm:px-4 pt-3 pb-2.5 border border-slate-700/80 shadow-lg">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className={`w-2.5 h-2.5 rounded-full shrink-0 transition-colors duration-300 ${
                isPrinting
                  ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] animate-pulse'
                  : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
              }`}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider uppercase text-slate-100 truncate">
                <Printer className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                <span className="truncate">{printerTitle}</span>
              </div>
              <p className="text-[10px] text-slate-400 truncate">
                {isPrinting
                  ? 'Dispensing thermal receipt...'
                  : printerSubtitle || 'Receipt dispensed cleanly'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setReplayNonce((n) => n + 1)}
            title="Replay receipt dispense animation"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-700/70 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold border border-slate-600/70 transition-colors shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span className="hidden xs:inline sm:inline">Reprint</span>
          </button>
        </div>

        {/* Recessed Printer Paper Exit Slot */}
        <div className="mt-2.5 mx-0.5">
          <div className="h-2.5 rounded-full bg-slate-950 border-t border-slate-700/70 shadow-inner" />
          <div className="h-[2px] mx-2 rounded-full bg-gradient-to-r from-slate-600/30 via-slate-400/50 to-slate-600/30" />
        </div>
      </div>

      {/* Clipping Container Directly Below Printer Mouth */}
      <div className="overflow-hidden -mt-1.5 pt-1.5 px-1.5 sm:px-3 pb-3 print:overflow-visible print:p-0 print:m-0">
        <div
          key={combinedKey}
          className={`relative bg-[#FFFDF9] text-slate-900 border-x border-t border-slate-200/90 shadow-[0_14px_32px_-10px_rgba(15,23,42,0.24)] print:shadow-none print:border-none ${
            animate ? 'thermal-paper-feed' : ''
          }`}
        >
          {/* Subtle slot exit depth shadow along top of paper */}
          <div
            aria-hidden="true"
            className="no-print h-2.5 w-full bg-gradient-to-b from-slate-900/12 via-slate-900/5 to-transparent"
          />

          {/* Ink Paid Stamp */}
          {isPaid && (
            <div
              aria-label={`Receipt status: ${stampLabel}`}
              className="thermal-paid-stamp pointer-events-none absolute top-4 right-3 sm:top-5 sm:right-5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-md border-2 border-emerald-600/80 bg-emerald-50/90 text-emerald-700 font-black text-[11px] tracking-widest uppercase shadow-xs"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{stampLabel}</span>
            </div>
          )}

          <div className="px-3.5 sm:px-5 pb-4 pt-1">{children}</div>

          {/* Serrated Thermal Tear Bottom Edge */}
          <div aria-hidden="true" className="no-print thermal-serrated-edge w-full bg-transparent" />
        </div>
      </div>

      {/* Action Buttons Below Machine */}
      {actions && (
        <div className="no-print px-1.5 sm:px-3 pt-1 flex flex-wrap items-center justify-end gap-2">
          {actions}
        </div>
      )}
    </div>
  );
};
