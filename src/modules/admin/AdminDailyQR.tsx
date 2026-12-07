import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { RestaurantTable, TableQRToken, RepeatScanRequest } from '../../types';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { QRCard, DestinationQRCard } from '../../components/common/QRCard';
import { QRAnalyticsAndSecurityPanel } from '../../components/common/QRAnalyticsAndSecurityPanel';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import {
  QRService,
  buildRestaurantQRUrl,
  buildMenuQRUrl,
} from '../../services/qrService';
import { formatTime } from '../../utils/date';
import {
  Printer,
  RefreshCw,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Store,
  UtensilsCrossed,
  QrCode,
  ShieldAlert,
} from 'lucide-react';

interface BannerFeedback {
  type: 'success' | 'warning' | 'error';
  message: string;
}

export const AdminDailyQR: React.FC = () => {
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [qrTokens, setQrTokens] = useState<TableQRToken[]>([]);
  const [repeatScans, setRepeatScans] = useState<RepeatScanRequest[]>([]);
  const [revokingToken, setRevokingToken] = useState<TableQRToken | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [regeneratingTableIds, setRegeneratingTableIds] = useState<Record<string, boolean>>({});
  const [qrMode, setQrMode] = useState<'permanent' | 'daily'>('permanent');
  const [qrViewTab, setQrViewTab] = useState<'standees' | 'analytics'>('standees');
  const [feedback, setFeedback] = useState<BannerFeedback | null>(null);
  const [restaurant, setRestaurant] = useState(() => dbAdapter.getRestaurant());
  const [isHydrated, setIsHydrated] = useState(() => dbAdapter.isQRTokensHydratedFromFirestore());

  const autoEnsuredSignatureRef = useRef<string>('');
  const timeRemaining = QRService.getTimeUntilMidnight();

  useEffect(() => {
    const update = () => {
      setTables([...dbAdapter.getTables()]);
      setQrTokens([...dbAdapter.getQRTokens()]);
      setRepeatScans([...dbAdapter.getRepeatScanRequests()]);
      setRestaurant({ ...dbAdapter.getRestaurant() });
      setIsHydrated(dbAdapter.isQRTokensHydratedFromFirestore());
    };
    update();
    const unsub = dbAdapter.subscribe(update);

    // Fallback hydration release if Firestore snapshot hasn't arrived within 1200ms
    const timer = window.setTimeout(() => {
      setIsHydrated(true);
    }, 1200);

    return () => {
      unsub();
      window.clearTimeout(timer);
    };
  }, []);

  const activeTables = useMemo(
    () => tables.filter((t) => t.is_active !== false),
    [tables]
  );

  // Auto-provision missing permanent & daily tokens once after initial hydration
  // so table QR cards display immediately instead of getting stuck waiting.
  useEffect(() => {
    if (!isHydrated || activeTables.length === 0) return;

    const signature = `${restaurant.id}:${activeTables.map((t) => t.id).sort().join(',')}`;
    if (autoEnsuredSignatureRef.current === signature) return;

    const hasMissing = activeTables.some(
      (tbl) => !dbAdapter.getPermanentQRForTable(tbl.id) || !dbAdapter.getDailyQRForTable(tbl.id)
    );
    autoEnsuredSignatureRef.current = signature;

    if (!hasMissing) return;

    let cancelled = false;
    setIsGenerating(true);
    dbAdapter
      .ensureQRTokensAsync('both')
      .then((res) => {
        if (cancelled) return;
        if (res.warning) {
          setFeedback({ type: 'warning', message: res.warning });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to provision table QR tokens.',
        });
      })
      .finally(() => {
        if (!cancelled) {
          setIsGenerating(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isHydrated, activeTables, restaurant.id]);

  const restaurantQrUrl = useMemo(
    () => buildRestaurantQRUrl({ restaurantId: restaurant.id }),
    [restaurant.id]
  );

  const menuQrUrl = useMemo(
    () => buildMenuQRUrl({ restaurantId: restaurant.id }),
    [restaurant.id]
  );

  const handleBulkPrint = () => {
    window.print();
  };

  const handleSyncAndGenerateQRs = useCallback(async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setFeedback(null);
    try {
      const modeToSync = qrMode === 'permanent' ? 'permanent' : 'daily';
      const result = await dbAdapter.ensureQRTokensAsync(modeToSync);
      if (result.warning) {
        setFeedback({ type: 'warning', message: result.warning });
      } else if (result.created > 0) {
        setFeedback({
          type: 'success',
          message: `Generated and verified ${result.created} ${
            modeToSync === 'permanent' ? 'permanent' : 'daily'
          } table QR token${result.created === 1 ? '' : 's'}${
            result.syncedToFirestore ? ' (synced to Firestore)' : ''
          }.`,
        });
      } else {
        setFeedback({
          type: 'success',
          message: `All ${activeTables.length} active tables already have valid ${
            modeToSync === 'permanent' ? 'Permanent' : 'Daily'
          } QR codes ready to scan.`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to generate QR tokens. Please retry.',
      });
    } finally {
      setIsGenerating(false);
    }
  }, [isGenerating, qrMode, activeTables.length]);

  const handleRegenerateSingleTable = useCallback(
    async (tableId: string, mode: 'permanent' | 'daily') => {
      if (regeneratingTableIds[tableId]) return;
      setRegeneratingTableIds((prev) => ({ ...prev, [tableId]: true }));
      setFeedback(null);
      try {
        const res = await dbAdapter.regenerateTableQRAsync(tableId, mode);
        const tbl = tables.find((t) => t.id === tableId);
        if (res.warning) {
          setFeedback({ type: 'warning', message: res.warning });
        } else {
          setFeedback({
            type: 'success',
            message: `Fresh ${mode === 'permanent' ? 'Permanent' : 'Daily'} QR code generated for Table ${
              tbl?.table_number || tableId
            }${res.syncedToFirestore ? ' and saved to Firestore' : ''}.`,
          });
        }
      } catch (err: unknown) {
        setFeedback({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to regenerate QR token for this table.',
        });
      } finally {
        setRegeneratingTableIds((prev) => ({ ...prev, [tableId]: false }));
      }
    },
    [regeneratingTableIds, tables]
  );

  const handleConfirmRevoke = () => {
    if (!revokingToken || !revokeReason.trim()) return;
    dbAdapter.revokeQRToken(revokingToken.id, revokeReason.trim());
    setRevokingToken(null);
    setRevokeReason('');
    setFeedback({
      type: 'success',
      message: 'QR token revoked across all terminals. Click "Generate QR" on the table card to issue a replacement.',
    });
  };

  const activeTokens = qrTokens.filter(
    (t) => !t.is_revoked && (!t.restaurant_id || t.restaurant_id === restaurant.id)
  );
  const permanentActiveCount = activeTables.filter((tbl) =>
    Boolean(dbAdapter.getPermanentQRForTable(tbl.id))
  ).length;
  const dailyActiveCount = activeTables.filter((tbl) =>
    Boolean(dbAdapter.getDailyQRForTable(tbl.id))
  ).length;

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              QR Code Management & Standees
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Restaurant, digital menu, permanent acrylic table standees, and daily dynamic SHA-256 QR codes
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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
              leftIcon={<RefreshCw className="w-4 h-4" />}
              onClick={handleSyncAndGenerateQRs}
            >
              {qrMode === 'permanent' ? 'Sync Permanent QRs' : 'Sync Daily QRs'}
            </Button>
          </div>
        </div>

        {/* Workspace Tab Switcher: Standees vs Scan Analytics & Device Block */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2 no-print">
          <button
            type="button"
            onClick={() => setQrViewTab('standees')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              qrViewTab === 'standees'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Table QR Standees ({activeTables.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setQrViewTab('analytics')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              qrViewTab === 'analytics'
                ? 'bg-brand-orange text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>QR Scan Analytics & Device Blocklist</span>
          </button>
        </div>

        {qrViewTab === 'analytics' ? (
          <QRAnalyticsAndSecurityPanel />
        ) : (
        <>

        {/* Honest Status Feedback Banner */}
        {feedback && (
          <div
            role="status"
            className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-3 no-print ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : feedback.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 ${
                    feedback.type === 'warning' ? 'text-amber-600' : 'text-red-600'
                  }`}
                />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="underline font-bold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Daily Schedule & Coverage Banner */}
        <div className="bg-gradient-to-r from-slate-900 to-[#111827] text-white p-5 rounded-2xl border border-slate-800 shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-brand-purple/20 border border-brand-purple/40 text-brand-purple flex items-center justify-center font-bold shrink-0">
              <Clock className="w-6 h-6" />
            </div>
            <div>
              <span className="px-2 py-0.5 bg-green-900/60 text-green-300 text-[10px] font-bold uppercase rounded-full">
                Scheduler Active • Idempotent
              </span>
              <h3 className="font-extrabold text-base text-white mt-0.5">
                Daily Expiry Countdown:{' '}
                <span className="text-amber-400 font-mono">{timeRemaining}</span>
              </h3>
              <p className="text-xs text-slate-400">
                Daily tokens rotate automatically at 00:00:01 local time. Permanent QRs stay active until revoked.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-xs font-mono">
            <div className="px-3 py-2 bg-slate-800/80 rounded-xl border border-slate-700">
              <span className="text-slate-400 block text-[10px]">Active Tables</span>
              <strong className="text-white text-sm">{activeTables.length} Active</strong>
            </div>
            <div className="px-3 py-2 bg-slate-800/80 rounded-xl border border-slate-700">
              <span className="text-slate-400 block text-[10px]">Permanent QRs</span>
              <strong className="text-emerald-400 text-sm">
                {permanentActiveCount}/{activeTables.length} Ready
              </strong>
            </div>
            <div className="px-3 py-2 bg-slate-800/80 rounded-xl border border-slate-700">
              <span className="text-slate-400 block text-[10px]">Daily QRs</span>
              <strong className="text-brand-purple text-sm">
                {dailyActiveCount}/{activeTables.length} Ready
              </strong>
            </div>
          </div>
        </div>

        {/* Restaurant QR & Customer Digital Menu QR */}
        <section className="space-y-3">
          <div className="flex items-center justify-between no-print">
            <div>
              <h2 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                <Store className="w-4 h-4 text-brand-purple" />
                <span>Restaurant & Customer Digital Menu QR Codes</span>
              </h2>
              <p className="text-xs text-slate-500">
                Direct storefront check-in and public menu QR codes linked to{' '}
                <strong className="text-slate-700">{restaurant.name}</strong> ({restaurant.id})
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <DestinationQRCard
              testId="qr-card-restaurant"
              badgeLabel="RESTAURANT QR"
              title={`${restaurant.name} — Storefront QR`}
              subtitle="Opens the restaurant welcome & dining experience page for guests."
              restaurantName={restaurant.name}
              targetUrl={restaurantQrUrl.ok ? restaurantQrUrl.url : ''}
              urlError={restaurantQrUrl.ok ? undefined : restaurantQrUrl.error}
              fileNamePrefix={`QR-Restaurant-${restaurant.id}`}
              footerNote="Ideal for front desk signage, entrance posters, and takeaway packaging."
            />

            <DestinationQRCard
              testId="qr-card-menu"
              badgeLabel="CUSTOMER MENU QR"
              title={`${restaurant.name} — Digital Menu QR`}
              subtitle="Opens the live interactive customer menu directly for instant browsing."
              restaurantName={restaurant.name}
              targetUrl={menuQrUrl.ok ? menuQrUrl.url : ''}
              urlError={menuQrUrl.ok ? undefined : menuQrUrl.error}
              fileNamePrefix={`QR-Customer-Menu-${restaurant.id}`}
              footerNote="Ideal for lounge counters, waiting areas, and printed menu flyers."
            />
          </div>
        </section>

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
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        Table {req.table?.table_number}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 font-mono">
                        {formatTime(req.new_scan_time)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">
                        {req.customer_identifier || 'Mobile Browser'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            req.status === 'PENDING'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-green-100 text-green-800'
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
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 no-print">
            <div>
              <h2 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                <UtensilsCrossed className="w-4 h-4 text-brand-orange" />
                <span>
                  {qrMode === 'permanent'
                    ? 'Permanent Table QR Standees (Standard)'
                    : 'Today’s Dynamic QR Standees (Daily)'}
                </span>
              </h2>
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

          {activeTables.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">
              No active dining tables found for {restaurant.name}. Add tables in Table Management to generate Table QR codes.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {activeTables.map((table) => {
                const token =
                  qrMode === 'permanent'
                    ? dbAdapter.getPermanentQRForTable(table.id) ||
                      activeTokens.find((t) => t.table_id === table.id && t.is_permanent)
                    : dbAdapter.getDailyQRForTable(table.id) ||
                      activeTokens.find((t) => t.table_id === table.id && !t.is_permanent);

                return (
                  <div key={`${table.id}-${qrMode}`} className="print-break-inside-avoid">
                    <QRCard
                      table={table}
                      token={token}
                      expectedMode={qrMode}
                      restaurantName={restaurant.name}
                      isRegenerating={Boolean(regeneratingTableIds[table.id])}
                      onRegenerate={() => handleRegenerateSingleTable(table.id, qrMode)}
                      onRevoke={token ? () => setRevokingToken(token) : undefined}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>
        </>
        )}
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
            Revoking will reject any future scans with this token hash. You can immediately generate a fresh replacement token from the table QR card.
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
            <Button
              size="sm"
              variant="danger"
              disabled={!revokeReason.trim()}
              onClick={handleConfirmRevoke}
            >
              Confirm Invalidation
            </Button>
          </div>
        </div>
      </Modal>
    </AdminLayout>
  );
};
