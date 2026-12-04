import React, { useState, useEffect } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { RestaurantTable, TableQRToken, RepeatScanRequest } from '../../types';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { QRCard, EntryQRCard } from '../../components/common/QRCard';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { QRService } from '../../services/qrService';
import { formatTime, getTodayDateString } from '../../utils/date';
import {
  Printer,
  RefreshCw,
  AlertTriangle,
  Clock,
  CheckCircle2,
  QrCode,
} from 'lucide-react';
import { notificationEventService } from '../../services/firebase/notificationEventService';

export const AdminDailyQR: React.FC = () => {
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [qrTokens, setQrTokens] = useState<TableQRToken[]>([]);
  const [repeatScans, setRepeatScans] = useState<RepeatScanRequest[]>([]);
  const [revokingToken, setRevokingToken] = useState<TableQRToken | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [busyTableId, setBusyTableId] = useState<string | null>(null);
  const [qrMode, setQrMode] = useState<'permanent' | 'daily'>('permanent');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastFailedTableId, setLastFailedTableId] = useState<string | null>(null);
  const [restaurant, setRestaurant] = useState(() => dbAdapter.getRestaurant());

  const timeRemaining = QRService.getTimeUntilMidnight();
  const today = getTodayDateString();

  useEffect(() => {
    const update = () => {
      setTables([...dbAdapter.getTables()]);
      setQrTokens([...dbAdapter.getQRTokens()]);
      setRepeatScans([...dbAdapter.getRepeatScanRequests()]);
      setRestaurant({ ...dbAdapter.getRestaurant() });
    };
    update();
    const unsubDb = dbAdapter.subscribe(update);
    const unsubDiag = notificationEventService.subscribeDiagnostics((snap) => {
      const err = snap.lastSyncError;
      if (err && (err.includes('QR') || err.includes('Tables') || err.toLowerCase().includes('permission'))) {
        setErrorMessage((prev) => prev || err);
      }
    });
    return () => {
      unsubDb();
      unsubDiag();
    };
  }, []);

  const handleBulkPrint = () => {
    window.print();
  };

  const handleBatchGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setStatusMessage(null);
    setErrorMessage(null);
    setLastFailedTableId(null);
    try {
      if (qrMode === 'permanent') {
        const res = await dbAdapter.ensurePermanentQRsAsync(false);
        if (res.generated > 0) {
          setStatusMessage(
            `Generated and synced permanent QR tokens for ${res.generated} table(s).`
          );
        } else {
          setStatusMessage('All active tables already have active permanent QR tokens synced.');
        }
      } else {
        const res = await dbAdapter.ensureTodayQRsAsync(true);
        setStatusMessage(
          `Generated and synced ${res.generated} fresh daily QR token(s) expiring at 11:59:59 PM.`
        );
      }
    } catch (err: any) {
      setErrorMessage(
        err?.message ||
          'Failed to generate QR tokens in Firebase. Verify your Admin/Owner sign-in and Firestore permissions.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRegenerateTableQR = async (tableId: string) => {
    if (busyTableId === tableId) return;
    setBusyTableId(tableId);
    setStatusMessage(null);
    setErrorMessage(null);
    setLastFailedTableId(null);
    try {
      await dbAdapter.regenerateQRForTableAsync(tableId, qrMode);
      const tbl = tables.find((t) => t.id === tableId);
      setStatusMessage(
        `New ${qrMode} QR token generated for Table ${tbl?.table_number || tableId}. Previous token revoked.`
      );
    } catch (err: any) {
      setLastFailedTableId(tableId);
      setErrorMessage(
        err?.message ||
          'Unable to regenerate QR token for this table. Please verify permissions and retry.'
      );
    } finally {
      setBusyTableId(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokingToken || !revokeReason.trim()) return;
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await dbAdapter.revokeQRTokenAsync(revokingToken.id, revokeReason.trim());
      setRevokingToken(null);
      setRevokeReason('');
      setStatusMessage('QR token revoked across all devices. Generate a replacement QR when ready.');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to revoke QR token.');
    }
  };

  const activeTokens = qrTokens.filter((t) => !t.is_revoked);
  const permanentActiveCount = activeTokens.filter((t) => t.is_permanent).length;
  const dailyActiveCount = activeTokens.filter(
    (t) => !t.is_permanent && (t.valid_date === today || !t.valid_date)
  ).length;
  const restaurantQrUrl = QRService.buildRestaurantQrUrl({ restaurantId: restaurant.id });
  const menuQrUrl = QRService.buildMenuQrUrl({ restaurantId: restaurant.id });

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Table QR Management</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Permanent table standees and rotating daily SHA-256 QR tokens synced across devices
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              leftIcon={<Printer className="w-4 h-4" />}
              onClick={handleBulkPrint}
            >
              Bulk Print Table Cards
            </Button>
            <Button
              variant="primary"
              isLoading={isGenerating}
              disabled={isGenerating}
              leftIcon={qrMode === 'permanent' ? <QrCode className="w-4 h-4" /> : <RefreshCw className="w-4 h-4" />}
              onClick={handleBatchGenerate}
            >
              {qrMode === 'permanent' ? 'Sync Missing Permanent QRs' : 'Generate / Rotate Daily QRs'}
            </Button>
          </div>
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="danger"
                isLoading={isGenerating || Boolean(busyTableId)}
                onClick={() =>
                  lastFailedTableId ? handleRegenerateTableQR(lastFailedTableId) : handleBatchGenerate()
                }
              >
                Retry Generation
              </Button>
              <button onClick={() => setErrorMessage(null)} className="underline font-bold px-1">
                Dismiss
              </button>
            </div>
          </div>
        )}

        {statusMessage && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 flex items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{statusMessage}</span>
            </div>
            <button onClick={() => setStatusMessage(null)} className="underline font-bold shrink-0">
              Dismiss
            </button>
          </div>
        )}

        {/* QR Status Banner */}
        <div className="bg-slate-900 text-white p-5 rounded-2xl border border-slate-800 shadow-md flex flex-col sm:flex-row items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-brand-purple/20 border border-brand-purple/40 text-brand-purple flex items-center justify-center font-bold">
              <Clock className="w-6 h-6" />
            </div>
            <div>
              <span className="px-2 py-0.5 bg-green-900/60 text-green-300 text-[10px] font-bold uppercase rounded-full">
                Cryptographic Verification Active
              </span>
              <h3 className="font-extrabold text-base text-white mt-0.5">
                Daily Expiry Countdown:{' '}
                <span className="text-amber-400 font-mono tabular-nums">{timeRemaining}</span>
              </h3>
              <p className="text-xs text-slate-400">
                Permanent QRs remain valid across days unless revoked; daily QRs reset at midnight.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
            <div className="px-3 py-2 bg-slate-800/80 rounded-xl border border-slate-700">
              <span className="text-slate-400 block text-[10px]">Tables:</span>
              <strong className="text-white text-sm">{tables.length} Active</strong>
            </div>
            <div className="px-3 py-2 bg-slate-800/80 rounded-xl border border-slate-700">
              <span className="text-slate-400 block text-[10px]">
                {qrMode === 'permanent' ? 'Permanent QRs:' : 'Daily QRs Today:'}
              </span>
              <strong className="text-brand-purple text-sm">
                {qrMode === 'permanent' ? permanentActiveCount : dailyActiveCount} Issued
              </strong>
            </div>
          </div>
        </div>

        {/* Restaurant & Customer Menu Entry QRs */}
        <div className="space-y-3">
          <div className="no-print">
            <h3 className="font-extrabold text-slate-900 text-sm">
              Restaurant Entrance & Digital Menu QRs
            </h3>
            <p className="text-xs text-slate-500">
              Place at host stands or flyers so guests can inspect the restaurant page or browse the full menu immediately.
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <EntryQRCard
              badgeText="Restaurant QR"
              title="Restaurant Entrance QR"
              subtitle="Opens your restaurant storefront with specials, reviews, and quick ordering"
              targetUrl={restaurantQrUrl}
              restaurantName={restaurant.name}
              downloadFilename={`QR-${restaurant.id}-RESTAURANT.png`}
            />
            <EntryQRCard
              badgeText="Customer Menu QR"
              title="Digital Menu QR"
              subtitle="Opens the live digital menu directly for walk-in and takeaway guests"
              targetUrl={menuQrUrl}
              restaurantName={restaurant.name}
              downloadFilename={`QR-${restaurant.id}-MENU.png`}
            />
          </div>
        </div>

        {/* Repeat Scan Alert Section */}
        {repeatScans.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 no-print">
            <h3 className="font-extrabold text-slate-900 text-sm mb-3 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <span>Repeat QR Scan Logs & Activity</span>
            </h3>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Table</th>
                    <th className="py-2.5 px-3">Scan Time</th>
                    <th className="py-2.5 px-3">Device Reference</th>
                    <th className="py-2.5 px-3">Counter Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {repeatScans.slice(0, 6).map((req) => (
                    <tr key={req.id}>
                      <td className="py-2.5 px-3 font-bold text-slate-900">Table {req.table?.table_number}</td>
                      <td className="py-2.5 px-3 text-slate-500 font-mono tabular-nums">{formatTime(req.new_scan_time)}</td>
                      <td className="py-2.5 px-3 text-slate-500">{req.customer_identifier || 'Mobile Browser'}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            req.status === 'PENDING' ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'
                          }`}
                        >
                          {req.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Printable All Table QR Cards Grid */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print">
            <div>
              <h3 className="font-extrabold text-slate-900 text-sm">
                {qrMode === 'permanent' ? 'Permanent Table QR Standees (Standard)' : 'Today’s Dynamic QR Standees (Daily)'}
              </h3>
              <p className="text-xs text-slate-500">
                {qrMode === 'permanent'
                  ? 'Cryptographically linked permanent table QR codes. Print once for acrylic table stands.'
                  : 'Rotating daily dynamic QR tokens that expire tonight at 11:59:59 PM.'}
              </p>
            </div>
            <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setQrMode('permanent')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  qrMode === 'permanent'
                    ? 'bg-white text-slate-900 shadow-sm font-bold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Permanent QR (Acrylic Stands)
              </button>
              <button
                type="button"
                onClick={() => setQrMode('daily')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  qrMode === 'daily'
                    ? 'bg-white text-slate-900 shadow-sm font-bold'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Daily Dynamic QR
              </button>
            </div>
          </div>

          {tables.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2 no-print">
              <p className="text-sm font-bold text-slate-900">No dining tables synced from Firestore yet</p>
              <p className="text-xs text-slate-500">
                Add tables in Live Floor & Tables first to generate table standee QR codes.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {tables.map((table) => {
                const token =
                  qrMode === 'permanent'
                    ? activeTokens.find((t) => t.table_id === table.id && t.is_permanent)
                    : activeTokens.find(
                        (t) => t.table_id === table.id && !t.is_permanent && t.valid_date === today
                      ) || activeTokens.find((t) => t.table_id === table.id && !t.is_permanent);

                return (
                  <div key={table.id} className="print-break-inside-avoid">
                    <QRCard
                      table={table}
                      token={token}
                      restaurantName={restaurant.name}
                      isLoading={busyTableId === table.id}
                      onRegenerate={() => handleRegenerateTableQR(table.id)}
                      onRevoke={token ? () => setRevokingToken(token) : undefined}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Revoke Token Modal */}
      <Modal
        isOpen={Boolean(revokingToken)}
        onClose={() => setRevokingToken(null)}
        title="Revoke Compromised QR Token"
        description="Immediate invalidation preventing further table session creation"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            Revoking will immediately reject any future scans using this token hash. After revocation, use Generate QR on the table card to issue a replacement.
          </p>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Mandatory Reason for Revocation:
            </label>
            <input
              type="text"
              placeholder="e.g. Compromised photo shared online / table relocated"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button size="sm" variant="outline" onClick={() => setRevokingToken(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" disabled={!revokeReason.trim()} onClick={handleConfirmRevoke}>
              Confirm Invalidation
            </Button>
          </div>
        </div>
      </Modal>
    </AdminLayout>
  );
};
