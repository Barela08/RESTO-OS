import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  Laptop,
  MapPin,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Unlock,
  X,
} from 'lucide-react';
import { dbAdapter } from '../../services/databaseAdapter';
import { useAuthStore } from '../../store/authStore';
import { abuseProtectionService } from '../../services/abuseProtectionService';
import { qrScanAnalyticsService } from '../../services/qrScanAnalyticsService';
import { CustomerAbuseRecord, QRScanLog } from '../../types';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { formatDateTime } from '../../utils/date';

export const QRAnalyticsAndSecurityPanel: React.FC = () => {
  const { currentProfile, role } = useAuthStore();
  const restaurant = dbAdapter.getRestaurant();
  const restaurantId = currentProfile?.restaurant_id || restaurant.id || 'rest-001-main';

  const [scanLogs, setScanLogs] = useState<QRScanLog[]>([]);
  const [abuseRecords, setAbuseRecords] = useState<CustomerAbuseRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [tableFilter, setTableFilter] = useState<string>('ALL');
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Manual Block Modal
  const [isManualBlockOpen, setIsManualBlockOpen] = useState(false);
  const [manualDeviceId, setManualDeviceId] = useState('');
  const [manualAction, setManualAction] = useState<'TEMP_RESTRICTED' | 'PERMANENT_BLOCK'>('PERMANENT_BLOCK');
  const [manualDuration, setManualDuration] = useState(60);
  const [manualReason, setManualReason] = useState('Repeated fake/prank orders from this device');

  useEffect(() => {
    const refresh = () => {
      setScanLogs(qrScanAnalyticsService.getLogsForRestaurant(restaurantId));
      setAbuseRecords(abuseProtectionService.getRecordsForRestaurant(restaurantId));
    };
    refresh();
    qrScanAnalyticsService.fetchRemoteScanLogs(restaurantId).catch(() => {});
    abuseProtectionService.fetchRemoteAbuseRecords(restaurantId).catch(() => {});

    const unsubScans = qrScanAnalyticsService.subscribe(refresh);
    const unsubAbuse = abuseProtectionService.subscribe(refresh);
    const unsubRemoteScans = qrScanAnalyticsService.subscribeToRestaurantScanLogs(restaurantId, refresh);
    const unsubRemoteAbuse = abuseProtectionService.subscribeToRestaurantAbuseRecords(restaurantId, refresh);
    return () => {
      unsubScans();
      unsubAbuse();
      unsubRemoteScans();
      unsubRemoteAbuse();
    };
  }, [restaurantId]);

  const tableSummaries = useMemo(
    () => qrScanAnalyticsService.getTableSummaries(restaurantId),
    [restaurantId, scanLogs]
  );
  const locationSummaries = useMemo(
    () => qrScanAnalyticsService.getLocationSummaries(restaurantId),
    [restaurantId, scanLogs]
  );

  const uniqueDevicesCount = useMemo(
    () => new Set(scanLogs.map((l) => l.device_id)).size,
    [scanLogs]
  );
  const blockedAttemptsCount = useMemo(
    () => scanLogs.filter((l) => l.status !== 'ALLOWED').length,
    [scanLogs]
  );
  const activeBlockedDevices = useMemo(
    () =>
      abuseRecords.filter(
        (r) =>
          r.is_blocked ||
          r.risk_level === 'BLOCKED' ||
          (r.restricted_until && new Date(r.restricted_until).getTime() > Date.now())
      ),
    [abuseRecords]
  );

  const abuseByDeviceId = useMemo(
    () => new Map(abuseRecords.map((r) => [r.device_id, r])),
    [abuseRecords]
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scanLogs.filter((log) => {
      if (tableFilter !== 'ALL' && log.table_number !== tableFilter) return false;
      if (!q) return true;
      return (
        log.table_number.toLowerCase().includes(q) ||
        log.floor_area.toLowerCase().includes(q) ||
        log.location_label.toLowerCase().includes(q) ||
        log.device_id.toLowerCase().includes(q) ||
        log.browser_info.toLowerCase().includes(q)
      );
    });
  }, [scanLogs, searchQuery, tableFilter]);

  const handleModerateDevice = async (
    deviceId: string,
    action: 'TEMP_RESTRICTED' | 'PERMANENT_BLOCK' | 'UNBLOCKED',
    reason: string,
    durationMinutes = 30
  ) => {
    setBusyDeviceId(deviceId);
    setFeedback(null);
    try {
      await abuseProtectionService.applyModerationAction({
        restaurantId,
        deviceId,
        action,
        durationMinutes,
        reason,
        actor: {
          staffId: currentProfile?.id || 'admin',
          name: currentProfile?.full_name || 'Management',
          role: role || currentProfile?.role_id || 'admin',
        },
      });
      setFeedback({
        type: 'success',
        message:
          action === 'PERMANENT_BLOCK'
            ? `Device ${abuseProtectionService.maskDeviceId(deviceId)} permanently blocked from QR & website ordering.`
            : action === 'TEMP_RESTRICTED'
            ? `Device ${abuseProtectionService.maskDeviceId(deviceId)} suspended for ${durationMinutes} minutes.`
            : `Device ${abuseProtectionService.maskDeviceId(deviceId)} unblocked and restored.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not update device restriction.',
      });
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleManualBlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualDeviceId.trim();
    if (!clean) {
      setFeedback({ type: 'error', message: 'Please enter a valid Device ID.' });
      return;
    }
    await handleModerateDevice(clean, manualAction, manualReason.trim() || 'Blocked by admin', manualDuration);
    setManualDeviceId('');
    setIsManualBlockOpen(false);
  };

  const getDeviceIcon = (type: QRScanLog['device_type']) => {
    if (type === 'tablet') return <Tablet className="w-3.5 h-3.5 text-indigo-500" />;
    if (type === 'desktop') return <Laptop className="w-3.5 h-3.5 text-slate-500" />;
    return <Smartphone className="w-3.5 h-3.5 text-brand-orange" />;
  };

  return (
    <div className="space-y-6">
      {/* Header Action Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <QrCode className="w-5 h-5 text-brand-orange" />
            <span>QR Scan Analytics & Device Block Control</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track how many times and where each table QR was scanned, and suspend or block fake-order devices instantly.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => {
              qrScanAnalyticsService.fetchRemoteScanLogs(restaurantId).catch(() => {});
              abuseProtectionService.fetchRemoteAbuseRecords(restaurantId).catch(() => {});
            }}
          >
            Refresh
          </Button>
          <Button
            variant="danger"
            size="sm"
            leftIcon={<Ban className="w-3.5 h-3.5" />}
            onClick={() => setIsManualBlockOpen(true)}
          >
            Suspend / Block Device
          </Button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs font-bold flex items-center justify-between ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <ShieldAlert className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            {feedback.message}
          </span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-card">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total QR Scans</span>
          <p className="text-2xl font-black text-slate-900 mt-1">{scanLogs.length}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Across {tableSummaries.length} tables</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-card">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Unique Devices</span>
          <p className="text-2xl font-black text-indigo-600 mt-1">{uniqueDevicesCount}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Distinct guest browsers</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-card">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Suspended / Blocked Devices</span>
          <p className="text-2xl font-black text-red-600 mt-1">{activeBlockedDevices.length}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Prevented from fake ordering</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-card">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Blocked Scan Attempts</span>
          <p className="text-2xl font-black text-amber-600 mt-1">{blockedAttemptsCount}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Stopped at QR entry gate</p>
        </div>
      </div>

      {/* Location & Per-Table Scan Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Scans by Floor Area / Location */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-brand-orange" />
              <span>Scans by Floor Area / Location</span>
            </h3>
            <span className="text-[11px] font-bold text-slate-400">{locationSummaries.length} zones</span>
          </div>

          {locationSummaries.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No QR scans recorded yet. Scans appear immediately as guests scan table standees.
            </p>
          ) : (
            <div className="space-y-2.5">
              {locationSummaries.map((loc) => {
                const maxScans = Math.max(1, locationSummaries[0].totalScans);
                const pct = Math.max(8, Math.round((loc.totalScans / maxScans) * 100));
                return (
                  <div key={loc.floorArea} className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-slate-900">
                        {loc.floorArea.replace(/_/g, ' ')}
                      </span>
                      <span className="font-black text-brand-orange">
                        {loc.totalScans} scan{loc.totalScans === 1 ? '' : 's'} • {loc.uniqueDevices} device{loc.uniqueDevices === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full bg-brand-orange rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>{loc.tablesCount} active table(s) scanned</span>
                      {loc.blockedScans > 0 && (
                        <span className="text-red-600 font-bold">{loc.blockedScans} blocked</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Scans by Table */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-indigo-600" />
              <span>Scans by Table</span>
            </h3>
            {tableFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setTableFilter('ALL')}
                className="text-[11px] font-bold text-brand-orange hover:underline"
              >
                Clear Filter ({tableFilter})
              </button>
            )}
          </div>

          {tableSummaries.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              Per-table QR scan counts will populate automatically when diners scan table QR codes.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
              {tableSummaries.map((t) => (
                <button
                  key={t.tableId}
                  type="button"
                  onClick={() =>
                    setTableFilter((prev) => (prev === t.tableNumber ? 'ALL' : t.tableNumber))
                  }
                  className={`p-3 rounded-xl border text-left transition-all ${
                    tableFilter === t.tableNumber
                      ? 'bg-orange-50 border-brand-orange ring-1 ring-brand-orange/30'
                      : 'bg-slate-50 border-slate-100 hover:border-orange-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-xs text-slate-900">Table {t.tableNumber}</span>
                    <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-black text-[10px]">
                      {t.totalScans} scans
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">{t.floorArea.replace(/_/g, ' ')}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {t.uniqueDevices} device(s) • Last: {formatDateTime(t.lastScannedAt)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Active Blocked & Suspended Devices */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600" />
            <span>Suspended & Blocked Devices ({activeBlockedDevices.length})</span>
          </h3>
        </div>

        {activeBlockedDevices.length === 0 ? (
          <div className="p-5 rounded-xl bg-emerald-50/70 border border-emerald-100 text-xs text-emerald-800 flex items-center gap-2 font-semibold">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>No devices are currently suspended or blocked. You can block any suspicious device below or manually.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-bold">
                  <th className="py-2.5 px-3">Device ID</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Last Table</th>
                  <th className="py-2.5 px-3">Reason</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeBlockedDevices.map((rec) => {
                  const isPerm = rec.is_blocked || rec.risk_level === 'BLOCKED';
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-3 font-mono font-bold text-slate-900" title={rec.device_id}>
                        {rec.masked_device_id}
                        <span className="block text-[10px] text-slate-400 font-normal">
                          {rec.device_id}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            isPerm ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isPerm ? 'PERMANENTLY BLOCKED' : 'TEMPORARILY SUSPENDED'}
                        </span>
                        {!isPerm && rec.restricted_until && (
                          <span className="block text-[10px] text-slate-400 mt-0.5">
                            Until {formatDateTime(rec.restricted_until)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-700">
                        {rec.last_table_number ? `Table ${rec.last_table_number}` : '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-600 max-w-xs truncate">
                        {rec.trigger_reason || 'Restricted by management'}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          isLoading={busyDeviceId === rec.device_id}
                          leftIcon={<Unlock className="w-3.5 h-3.5 text-emerald-600" />}
                          onClick={() =>
                            handleModerateDevice(rec.device_id, 'UNBLOCKED', 'Unblocked by management')
                          }
                        >
                          Unblock
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live QR Scan Log Table with 1-Click Suspend/Block */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-brand-orange" />
            <span>Recent QR Scan Activity ({filteredLogs.length})</span>
          </h3>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search table, floor, device ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:outline-none focus:border-brand-orange"
            />
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-8">
            No QR scans match your current filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-bold">
                  <th className="py-2.5 px-3">Scanned At</th>
                  <th className="py-2.5 px-3">Table & Location</th>
                  <th className="py-2.5 px-3">Device ID</th>
                  <th className="py-2.5 px-3">Device / Browser</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Device Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.slice(0, 80).map((log) => {
                  const rec = abuseByDeviceId.get(log.device_id);
                  const isCurrentlyBlocked = Boolean(rec?.is_blocked || rec?.risk_level === 'BLOCKED');
                  const isCurrentlySuspended = Boolean(
                    !isCurrentlyBlocked &&
                      rec?.restricted_until &&
                      new Date(rec.restricted_until).getTime() > Date.now()
                  );
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3 font-mono text-slate-500 whitespace-nowrap">
                        {formatDateTime(log.scanned_at)}
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-extrabold text-slate-900">Table {log.table_number}</span>
                        <span className="block text-[11px] text-slate-500">
                          {log.floor_area.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-800" title={log.device_id}>
                        <span className="font-bold">{log.masked_device_id}</span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                          {getDeviceIcon(log.device_type)}
                          {log.browser_info}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                            log.status === 'BLOCKED'
                              ? 'bg-red-100 text-red-700'
                              : log.status === 'SUSPENDED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {isCurrentlyBlocked || isCurrentlySuspended ? (
                            <Button
                              variant="outline"
                              size="sm"
                              isLoading={busyDeviceId === log.device_id}
                              onClick={() =>
                                handleModerateDevice(
                                  log.device_id,
                                  'UNBLOCKED',
                                  'Unblocked from QR Scan Log'
                                )
                              }
                            >
                              Unblock
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                isLoading={busyDeviceId === log.device_id}
                                onClick={() =>
                                  handleModerateDevice(
                                    log.device_id,
                                    'TEMP_RESTRICTED',
                                    `Suspended from Table ${log.table_number} scan log`,
                                    30
                                  )
                                }
                              >
                                Suspend 30m
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                isLoading={busyDeviceId === log.device_id}
                                onClick={() =>
                                  handleModerateDevice(
                                    log.device_id,
                                    'PERMANENT_BLOCK',
                                    `Blocked from Table ${log.table_number} scan log to stop fake orders`
                                  )
                                }
                              >
                                Block
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Manual Block / Suspend Device Modal */}
      <Modal
        isOpen={isManualBlockOpen}
        onClose={() => setIsManualBlockOpen(false)}
        title="Suspend or Block Device"
        description="Prevent a specific device ID from scanning QR menus, placing dine-in orders, or submitting online orders."
      >
        <form onSubmit={handleManualBlockSubmit} className="space-y-4 text-xs">
          <div>
            <label className="font-bold text-slate-700 block mb-1">Device ID:</label>
            <input
              type="text"
              value={manualDeviceId}
              onChange={(e) => setManualDeviceId(e.target.value)}
              placeholder="e.g. dev-8f2a91c34b..."
              className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono focus:outline-none focus:border-brand-orange"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Restriction Type:</label>
              <select
                value={manualAction}
                onChange={(e) => setManualAction(e.target.value as 'TEMP_RESTRICTED' | 'PERMANENT_BLOCK')}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 font-bold text-slate-800 focus:outline-none focus:border-brand-orange"
              >
                <option value="PERMANENT_BLOCK">Permanent Block</option>
                <option value="TEMP_RESTRICTED">Temporary Suspend</option>
              </select>
            </div>
            {manualAction === 'TEMP_RESTRICTED' && (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Duration (Minutes):</label>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={manualDuration}
                  onChange={(e) => setManualDuration(Math.max(5, Number(e.target.value) || 30))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-brand-orange"
                />
              </div>
            )}
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">Reason:</label>
            <input
              type="text"
              value={manualReason}
              onChange={(e) => setManualReason(e.target.value)}
              placeholder="e.g. Fake order spam from table QR"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-brand-orange"
              required
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsManualBlockOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" size="sm" isLoading={Boolean(busyDeviceId)}>
              Apply Restriction
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
