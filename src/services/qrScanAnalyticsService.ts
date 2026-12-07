// ====================================================================
// RESTO OS (by HackifyPro) - QR Scan Analytics & Location Tracking Service
// Tracks every table/menu QR scan (count, table, floor/location, device)
// ====================================================================

import { db, isFirebaseConfigured } from '../lib/firebase';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import { QRScanLog } from '../types';
import { abuseProtectionService } from './abuseProtectionService';

const QR_SCANS_STORAGE_KEY = 'resto_os_qr_scan_logs_v1';

export interface QRTableScanSummary {
  tableId: string;
  tableNumber: string;
  floorArea: string;
  locationLabel: string;
  totalScans: number;
  blockedScans: number;
  uniqueDevices: number;
  lastScannedAt: string;
}

export interface QRLocationScanSummary {
  floorArea: string;
  totalScans: number;
  blockedScans: number;
  uniqueDevices: number;
  tablesCount: number;
}

function detectDeviceMeta(): { deviceType: 'mobile' | 'tablet' | 'desktop'; browserInfo: string } {
  if (typeof navigator === 'undefined') {
    return { deviceType: 'desktop', browserInfo: 'Server/Test Runtime' };
  }
  const ua = navigator.userAgent || '';
  const isTablet = /iPad|Tablet|PlayBook|Silk/i.test(ua);
  const isMobile = !isTablet && /Mobi|Android|iPhone|iPod/i.test(ua);
  const deviceType: 'mobile' | 'tablet' | 'desktop' = isTablet
    ? 'tablet'
    : isMobile
    ? 'mobile'
    : 'desktop';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  let os = 'Web';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return { deviceType, browserInfo: `${browser} on ${os}` };
}

class QRScanAnalyticsServiceImpl {
  private logs: QRScanLog[] = [];
  private listeners = new Set<() => void>();
  private hydrated = false;

  private hydrate() {
    if (this.hydrated) return;
    this.hydrated = true;
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(QR_SCANS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as QRScanLog[];
          if (Array.isArray(parsed)) {
            this.logs = parsed;
          }
        }
      }
    } catch {
      // Ignore storage deserialization errors
    }
  }

  private persist() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(QR_SCANS_STORAGE_KEY, JSON.stringify(this.logs.slice(0, 500)));
      }
    } catch {
      // Ignore quota errors
    }
  }

  private notify() {
    this.persist();
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore listener error
      }
    });
  }

  public subscribe(fn: () => void): () => void {
    this.hydrate();
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public resetMemoryStateForTests() {
    this.logs = [];
    this.hydrated = true;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(QR_SCANS_STORAGE_KEY);
      }
    } catch {
      // Ignore
    }
  }

  public async recordScan(params: {
    restaurantId: string;
    tableId: string;
    tableNumber: string;
    floorArea?: string;
    tokenHash?: string;
    deviceId?: string;
    status?: 'ALLOWED' | 'SUSPENDED' | 'BLOCKED';
  }): Promise<QRScanLog> {
    this.hydrate();
    const deviceId = params.deviceId || abuseProtectionService.getOrCreateAppDeviceId();
    const restriction = abuseProtectionService.getActiveRestriction(params.restaurantId, deviceId);
    const resolvedStatus: QRScanLog['status'] =
      params.status ||
      (restriction.blocked
        ? 'BLOCKED'
        : restriction.temporarilyRestricted
        ? 'SUSPENDED'
        : 'ALLOWED');

    const floorArea = (params.floorArea || 'MAIN_FLOOR').trim() || 'MAIN_FLOOR';
    const locationLabel = `Table ${params.tableNumber} • ${floorArea.replace(/_/g, ' ')}`;
    const meta = detectDeviceMeta();
    const nowIso = new Date().toISOString();
    const id = `qrs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const entry: QRScanLog = {
      id,
      restaurant_id: params.restaurantId,
      table_id: params.tableId,
      table_number: params.tableNumber,
      floor_area: floorArea,
      location_label: locationLabel,
      device_id: deviceId,
      masked_device_id: abuseProtectionService.maskDeviceId(deviceId),
      device_type: meta.deviceType,
      browser_info: meta.browserInfo,
      status: resolvedStatus,
      token_hash_prefix: params.tokenHash ? params.tokenHash.slice(0, 12) : undefined,
      scanned_at: nowIso,
    };

    this.logs.unshift(entry);
    if (this.logs.length > 500) {
      this.logs = this.logs.slice(0, 500);
    }
    this.notify();

    if (db && isFirebaseConfigured()) {
      try {
        await setDoc(doc(db, 'qrScanLogs', id), {
          scanId: id,
          restaurantId: entry.restaurant_id,
          tableId: entry.table_id,
          tableNumber: entry.table_number,
          floorArea: entry.floor_area,
          locationLabel: entry.location_label,
          deviceId: entry.device_id,
          maskedDeviceId: entry.masked_device_id,
          deviceType: entry.device_type,
          browserInfo: entry.browser_info,
          status: entry.status,
          tokenHashPrefix: entry.token_hash_prefix || '',
          scannedAt: nowIso,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('[QRScanAnalytics] Could not sync scan log to Firestore:', err);
      }
    }

    return entry;
  }

  public getLogsForRestaurant(restaurantId: string): QRScanLog[] {
    this.hydrate();
    return this.logs
      .filter((l) => l.restaurant_id === restaurantId)
      .sort((a, b) => new Date(b.scanned_at).getTime() - new Date(a.scanned_at).getTime());
  }

  public getTableSummaries(restaurantId: string): QRTableScanSummary[] {
    const logs = this.getLogsForRestaurant(restaurantId);
    const map = new Map<
      string,
      {
        tableId: string;
        tableNumber: string;
        floorArea: string;
        locationLabel: string;
        totalScans: number;
        blockedScans: number;
        devices: Set<string>;
        lastScannedAt: string;
      }
    >();

    logs.forEach((log) => {
      const key = log.table_id || log.table_number;
      const existing = map.get(key) || {
        tableId: log.table_id,
        tableNumber: log.table_number,
        floorArea: log.floor_area,
        locationLabel: log.location_label,
        totalScans: 0,
        blockedScans: 0,
        devices: new Set<string>(),
        lastScannedAt: log.scanned_at,
      };
      existing.totalScans += 1;
      if (log.status !== 'ALLOWED') existing.blockedScans += 1;
      existing.devices.add(log.device_id);
      if (new Date(log.scanned_at).getTime() > new Date(existing.lastScannedAt).getTime()) {
        existing.lastScannedAt = log.scanned_at;
      }
      map.set(key, existing);
    });

    return Array.from(map.values())
      .map((s) => ({
        tableId: s.tableId,
        tableNumber: s.tableNumber,
        floorArea: s.floorArea,
        locationLabel: s.locationLabel,
        totalScans: s.totalScans,
        blockedScans: s.blockedScans,
        uniqueDevices: s.devices.size,
        lastScannedAt: s.lastScannedAt,
      }))
      .sort((a, b) => b.totalScans - a.totalScans);
  }

  public getLocationSummaries(restaurantId: string): QRLocationScanSummary[] {
    const logs = this.getLogsForRestaurant(restaurantId);
    const map = new Map<
      string,
      {
        floorArea: string;
        totalScans: number;
        blockedScans: number;
        devices: Set<string>;
        tables: Set<string>;
      }
    >();

    logs.forEach((log) => {
      const area = log.floor_area || 'MAIN_FLOOR';
      const existing = map.get(area) || {
        floorArea: area,
        totalScans: 0,
        blockedScans: 0,
        devices: new Set<string>(),
        tables: new Set<string>(),
      };
      existing.totalScans += 1;
      if (log.status !== 'ALLOWED') existing.blockedScans += 1;
      existing.devices.add(log.device_id);
      existing.tables.add(log.table_id || log.table_number);
      map.set(area, existing);
    });

    return Array.from(map.values())
      .map((l) => ({
        floorArea: l.floorArea,
        totalScans: l.totalScans,
        blockedScans: l.blockedScans,
        uniqueDevices: l.devices.size,
        tablesCount: l.tables.size,
      }))
      .sort((a, b) => b.totalScans - a.totalScans);
  }

  public async deleteScanLog(scanId: string): Promise<void> {
    this.hydrate();
    this.logs = this.logs.filter((l) => l.id !== scanId);
    this.notify();
    if (db && isFirebaseConfigured()) {
      try {
        await deleteDoc(doc(db, 'qrScanLogs', scanId));
      } catch (err) {
        console.warn('[QRScanAnalytics] Could not delete scan log:', err);
      }
    }
  }

  private mapDoc(d: any, id: string): QRScanLog {
    const scannedAt =
      typeof d.scannedAt === 'string'
        ? d.scannedAt
        : d.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString();
    return {
      id: d.scanId || id,
      restaurant_id: d.restaurantId,
      table_id: d.tableId || 'unknown',
      table_number: d.tableNumber || 'QR',
      floor_area: d.floorArea || 'MAIN_FLOOR',
      location_label: d.locationLabel || `Table ${d.tableNumber || 'QR'}`,
      device_id: d.deviceId || 'dev-unknown',
      masked_device_id: d.maskedDeviceId || abuseProtectionService.maskDeviceId(d.deviceId || ''),
      device_type: d.deviceType || 'mobile',
      browser_info: d.browserInfo || 'Web Browser',
      status: d.status || 'ALLOWED',
      token_hash_prefix: d.tokenHashPrefix || undefined,
      scanned_at: scannedAt,
    };
  }

  public subscribeToRestaurantScanLogs(
    restaurantId: string,
    callback?: (logs: QRScanLog[]) => void
  ): Unsubscribe {
    this.hydrate();
    if (!db || !isFirebaseConfigured() || !restaurantId) return () => {};
    const q = query(
      collection(db, 'qrScanLogs'),
      where('restaurantId', '==', restaurantId),
      limit(300)
    );
    return onSnapshot(
      q,
      (snap) => {
        const remote = snap.docs.map((docSnap) => this.mapDoc(docSnap.data(), docSnap.id));
        const remoteIds = new Set(remote.map((r) => r.id));
        const merged = [
          ...remote,
          ...this.logs.filter((l) => l.restaurant_id !== restaurantId || !remoteIds.has(l.id)),
        ]
          .sort((a, b) => new Date(b.scanned_at).getTime() - new Date(a.scanned_at).getTime())
          .slice(0, 500);
        this.logs = merged;
        this.notify();
        if (callback) callback(this.getLogsForRestaurant(restaurantId));
      },
      () => {}
    );
  }

  public async fetchRemoteScanLogs(restaurantId: string): Promise<QRScanLog[]> {
    this.hydrate();
    if (!db || !isFirebaseConfigured() || !restaurantId) {
      return this.getLogsForRestaurant(restaurantId);
    }
    try {
      const snap = await getDocs(
        query(collection(db, 'qrScanLogs'), where('restaurantId', '==', restaurantId), limit(300))
      );
      const remote = snap.docs.map((docSnap) => this.mapDoc(docSnap.data(), docSnap.id));
      const remoteIds = new Set(remote.map((r) => r.id));
      this.logs = [
        ...remote,
        ...this.logs.filter((l) => l.restaurant_id !== restaurantId || !remoteIds.has(l.id)),
      ]
        .sort((a, b) => new Date(b.scanned_at).getTime() - new Date(a.scanned_at).getTime())
        .slice(0, 500);
      this.notify();
    } catch {
      // Non-fatal fallback to local cache
    }
    return this.getLogsForRestaurant(restaurantId);
  }
}

export const qrScanAnalyticsService = new QRScanAnalyticsServiceImpl();
