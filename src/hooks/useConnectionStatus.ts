import { useCallback, useEffect, useState } from 'react';

export interface ConnectionStatusState {
  isOnline: boolean;
  isSlowConnection: boolean;
  isSyncing: boolean;
  effectiveType: string | null;
  retrySync: () => Promise<void>;
}

const syncListeners = new Set<(syncing: boolean) => void>();
let activeSyncCount = 0;

export function notifyNetworkSyncStart(): () => void {
  activeSyncCount += 1;
  syncListeners.forEach((fn) => fn(activeSyncCount > 0));
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeSyncCount = Math.max(0, activeSyncCount - 1);
    syncListeners.forEach((fn) => fn(activeSyncCount > 0));
  };
}

function readNetworkConnectionInfo(): { isSlow: boolean; effectiveType: string | null } {
  if (typeof navigator === 'undefined') {
    return { isSlow: false, effectiveType: null };
  }
  const navConn = (
    navigator as Navigator & {
      connection?: {
        effectiveType?: string;
        downlink?: number;
        rtt?: number;
        saveData?: boolean;
        addEventListener?: (event: string, cb: () => void) => void;
        removeEventListener?: (event: string, cb: () => void) => void;
      };
    }
  ).connection;

  if (!navConn) return { isSlow: false, effectiveType: null };

  const eff = navConn.effectiveType || null;
  const isSlow =
    eff === 'slow-2g' ||
    eff === '2g' ||
    Boolean(navConn.saveData) ||
    (typeof navConn.rtt === 'number' && navConn.rtt > 650) ||
    (typeof navConn.downlink === 'number' && navConn.downlink > 0 && navConn.downlink < 0.65);

  return { isSlow, effectiveType: eff };
}

export function useConnectionStatus(): ConnectionStatusState {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [connMeta, setConnMeta] = useState(() => readNetworkConnectionInfo());
  const [isSyncing, setIsSyncing] = useState<boolean>(() => activeSyncCount > 0);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setConnMeta(readNetworkConnectionInfo());
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleConnChange = () => {
      setConnMeta(readNetworkConnectionInfo());
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const navConn = (
      navigator as Navigator & {
        connection?: {
          addEventListener?: (event: string, cb: () => void) => void;
          removeEventListener?: (event: string, cb: () => void) => void;
        };
      }
    ).connection;
    navConn?.addEventListener?.('change', handleConnChange);

    syncListeners.add(setIsSyncing);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      navConn?.removeEventListener?.('change', handleConnChange);
      syncListeners.delete(setIsSyncing);
    };
  }, []);

  const retrySync = useCallback(async () => {
    const finish = notifyNetworkSyncStart();
    try {
      setIsOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
      setConnMeta(readNetworkConnectionInfo());
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('resto:connection-retry'));
      }
      await new Promise((resolve) => setTimeout(resolve, 650));
    } finally {
      finish();
    }
  }, []);

  return {
    isOnline,
    isSlowConnection: connMeta.isSlow,
    isSyncing,
    effectiveType: connMeta.effectiveType,
    retrySync,
  };
}
