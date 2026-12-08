import React, { useState } from 'react';
import { RefreshCw, WifiOff, CheckCircle2 } from 'lucide-react';
import { useConnectionStatus } from '../../hooks/useConnectionStatus';

export const ConnectionStatusBanner: React.FC = () => {
  const { isOnline, isSlowConnection, isSyncing, retrySync } = useConnectionStatus();
  const [justSynced, setJustSynced] = useState(false);

  const shouldShow = !isOnline || isSlowConnection || isSyncing || justSynced;
  if (!shouldShow) return null;

  const handleRetry = async () => {
    await retrySync();
    if (typeof navigator === 'undefined' || navigator.onLine) {
      setJustSynced(true);
      setTimeout(() => setJustSynced(false), 2000);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 max-w-[calc(100vw-2rem)] sm:max-w-sm no-print pointer-events-auto"
    >
      <div
        className={`flex items-center gap-2.5 px-3.5 py-2 rounded-full shadow-lg border backdrop-blur-md text-xs font-semibold transition-all ${
          !isOnline
            ? 'bg-slate-900/95 text-amber-100 border-amber-500/40'
            : justSynced && !isSyncing
            ? 'bg-emerald-950/95 text-emerald-100 border-emerald-500/40'
            : 'bg-slate-900/90 text-slate-100 border-slate-700/80'
        }`}
      >
        {!isOnline ? (
          <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        ) : justSynced && !isSyncing ? (
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        ) : (
          <RefreshCw className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
        )}

        <span className="truncate">
          {!isOnline
            ? 'Offline mode · Showing cached data'
            : isSyncing
            ? 'Syncing latest data...'
            : justSynced
            ? 'Connected & synced'
            : 'Slow connection · Cached mode active'}
        </span>

        {(!isOnline || isSlowConnection) && (
          <button
            type="button"
            onClick={handleRetry}
            disabled={isSyncing}
            className="ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold transition-colors disabled:opacity-60 shrink-0"
            aria-label="Retry network sync"
          >
            <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Retry</span>
          </button>
        )}
      </div>
    </div>
  );
};
