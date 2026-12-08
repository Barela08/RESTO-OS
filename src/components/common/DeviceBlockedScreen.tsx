import React, { useEffect, useState } from 'react';
import { ShieldBan, Clock, RefreshCw, PhoneCall } from 'lucide-react';
import { abuseProtectionService } from '../../services/abuseProtectionService';
import { CustomerAbuseRecord } from '../../types';
import { RestoLogo } from './RestoLogo';

interface DeviceBlockedScreenProps {
  restaurantId: string;
  restaurantName?: string;
  restaurantPhone?: string;
  blocked: boolean;
  temporarilyRestricted: boolean;
  restrictedUntil?: string | null;
  message?: string;
  record?: CustomerAbuseRecord;
  onStatusRefreshed?: () => void;
}

export const DeviceBlockedScreen: React.FC<DeviceBlockedScreenProps> = ({
  restaurantId,
  restaurantName = 'Restaurant',
  restaurantPhone,
  blocked,
  temporarilyRestricted,
  restrictedUntil,
  message,
  record,
  onStatusRefreshed,
}) => {
  const [checking, setChecking] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const deviceId = abuseProtectionService.getOrCreateAppDeviceId();
  const maskedId = record?.masked_device_id || abuseProtectionService.maskDeviceId(deviceId);

  useEffect(() => {
    if (!temporarilyRestricted || !restrictedUntil) return;
    const timer = setInterval(() => {
      const nextNow = Date.now();
      setNowMs(nextNow);
      if (new Date(restrictedUntil).getTime() <= nextNow) {
        onStatusRefreshed?.();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [temporarilyRestricted, restrictedUntil, onStatusRefreshed]);

  if (!blocked && !temporarilyRestricted) return null;

  const remainingMs =
    temporarilyRestricted && restrictedUntil
      ? Math.max(0, new Date(restrictedUntil).getTime() - nowMs)
      : 0;
  const mins = Math.floor(remainingMs / 60000);
  const secs = Math.floor((remainingMs % 60000) / 1000);

  const handleRefreshStatus = async () => {
    setChecking(true);
    try {
      await abuseProtectionService.fetchRemoteRestrictionForCustomer(restaurantId, deviceId);
      onStatusRefreshed?.();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="device-blocked-heading"
      className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full bg-[#111827] border border-red-800/70 rounded-3xl p-7 text-center shadow-2xl space-y-5 text-white">
        <div
          className={`w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border ${
            blocked
              ? 'bg-red-500/15 border-red-500/40 text-red-400'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-400'
          }`}
        >
          {blocked ? <ShieldBan className="w-8 h-8" /> : <Clock className="w-8 h-8" />}
        </div>

        <div className="space-y-2">
          <span
            className={`inline-block px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider border ${
              blocked
                ? 'bg-red-950/80 border-red-700/60 text-red-300'
                : 'bg-amber-950/80 border-amber-700/60 text-amber-300'
            }`}
          >
            {blocked ? 'Device Permanently Blocked' : 'Device Temporarily Suspended'}
          </span>

          <h1 id="device-blocked-heading" className="text-xl font-black tracking-tight text-white">
            {blocked ? 'Ordering Disabled on This Device' : 'Ordering Temporarily Paused'}
          </h1>

          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {message ||
              (blocked
                ? `Restaurant management at ${restaurantName} has blocked mobile ordering and bookings from this device. Please contact staff at the counter if you believe this was a mistake.`
                : `Mobile ordering from this device has been temporarily suspended by ${restaurantName}. Please wait until the timer ends or ask a waiter for assistance.`)}
          </p>
        </div>

        {temporarilyRestricted && remainingMs > 0 && (
          <div className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-700/40">
            <p className="text-[11px] uppercase tracking-wider font-bold text-amber-300">
              Time Remaining
            </p>
            <p className="text-2xl font-black font-mono text-amber-200 mt-1">
              {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </p>
          </div>
        )}

        <div className="p-3.5 rounded-2xl bg-slate-900 border border-slate-800 text-left space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400 font-semibold">Device ID</span>
            <span className="font-mono font-bold text-slate-200">{maskedId}</span>
          </div>
          {record?.trigger_reason && (
            <div className="flex items-start justify-between gap-3 pt-1 border-t border-slate-800">
              <span className="text-slate-400 font-semibold shrink-0">Reason</span>
              <span className="text-right text-red-300 font-semibold">{record.trigger_reason}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={handleRefreshStatus}
            disabled={checking}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold border border-slate-700 transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Checking Status...' : 'Check Status Again'}</span>
          </button>

          {restaurantPhone && (
            <a
              href={`tel:${restaurantPhone}`}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-orange hover:bg-orange-600 text-white text-xs font-bold transition-colors"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Call Restaurant</span>
            </a>
          )}
        </div>

        <div className="flex items-center justify-center gap-2 text-[10px] text-slate-500 pt-1">
          <RestoLogo size="xs" />
          <span>Protected by RESTO OS — a product of HackifyPro</span>
        </div>
      </div>
    </div>
  );
};
