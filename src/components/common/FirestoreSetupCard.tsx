import React, { useEffect, useState } from 'react';
import {
  Database,
  CheckCircle2,
  AlertCircle,
  Loader2,
  UserPlus,
  Copy,
  Check,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { isFirebaseConfigured } from '../../lib/firebase';
import { useAuthStore } from '../../store/authStore';
import { dbAdapter } from '../../services/databaseAdapter';
import { AuditLogRepository } from '../../services/firebase/auditLogRepository';
import {
  BaselineFirestoreSeeder,
  BaselineStatus,
  CollectionSeedSummary,
  ProvisionedAccountOutput,
} from '../../services/firebase/baselineSeeder';
import { Button } from '../ui/Button';

interface FirestoreSetupCardProps {
  alwaysShow?: boolean;
}

export const FirestoreSetupCard: React.FC<FirestoreSetupCardProps> = ({
  alwaysShow = false,
}) => {
  const { currentProfile, role } = useAuthStore();
  const restaurantId = currentProfile?.restaurant_id || 'rest-001-main';
  const canManageDatabase =
    role === 'admin' || role === 'owner' || role === 'master_admin';

  const [status, setStatus] = useState<BaselineStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [provisioningAccounts, setProvisioningAccounts] = useState(false);
  const [seedSummary, setSeedSummary] = useState<CollectionSeedSummary[] | null>(null);
  const [accountResults, setAccountResults] = useState<ProvisionedAccountOutput[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const firebaseLive = isFirebaseConfigured();

  const refreshStatus = async () => {
    if (!firebaseLive || !canManageDatabase) return;
    setChecking(true);
    try {
      const next = await BaselineFirestoreSeeder.checkStatus(restaurantId);
      setStatus(next);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, [firebaseLive, canManageDatabase, restaurantId]);

  if (!firebaseLive || !canManageDatabase) {
    return null;
  }

  const hasResults = Boolean(seedSummary || accountResults);
  if (!alwaysShow && !hasResults && (!status || !status.needsSetup)) {
    return null;
  }

  const handleSeedDatabase = async () => {
    setErrorMessage(null);
    setSeeding(true);
    try {
      const results = await BaselineFirestoreSeeder.seedBaselineData(
        restaurantId,
        currentProfile?.id
      );
      setSeedSummary(results);
      const nextStatus = await BaselineFirestoreSeeder.checkStatus(restaurantId);
      setStatus(nextStatus);
      dbAdapter.reinitializeFirestoreSync(restaurantId, true);
      void AuditLogRepository.recordEvent({
        restaurantId,
        eventType: 'BASELINE_DATABASE_INITIALIZED',
        userId: currentProfile?.id,
        username: currentProfile?.username || currentProfile?.email,
        role: role || undefined,
        details: {
          collections: results.map((r) => `${r.collection}:${r.created}/${r.created + r.skipped}`),
        },
      });
    } catch (err: any) {
      setErrorMessage(
        err?.message ||
          'Failed to write baseline collections to Firestore. Confirm your account has admin permissions.'
      );
    } finally {
      setSeeding(false);
    }
  };

  const handleProvisionAccounts = async () => {
    setErrorMessage(null);
    setProvisioningAccounts(true);
    try {
      const results = await BaselineFirestoreSeeder.provisionDefaultRoleAccounts(restaurantId);
      setAccountResults(results);
      dbAdapter.reinitializeFirestoreSync(restaurantId, true);
      void AuditLogRepository.recordEvent({
        restaurantId,
        eventType: 'ROLE_ACCOUNTS_PROVISIONED',
        userId: currentProfile?.id,
        username: currentProfile?.username || currentProfile?.email,
        role: role || undefined,
        details: {
          createdCount: results.filter((r) => r.status === 'CREATED').length,
          existingCount: results.filter((r) => r.status === 'ALREADY_EXISTS').length,
        },
      });
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'Failed to provision staff role accounts in Firebase Auth & Firestore.'
      );
    } finally {
      setProvisioningAccounts(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const totalCreated = seedSummary?.reduce((sum, item) => sum + item.created, 0) ?? 0;
  const totalSkipped = seedSummary?.reduce((sum, item) => sum + item.skipped, 0) ?? 0;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-6 space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-brand-purple flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-extrabold text-slate-900 text-sm">
                Firestore Database Initialization
              </h3>
              {status && !status.needsSetup ? (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-green-100 text-green-800">
                  Initialized
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800">
                  Setup Required
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Populate restaurant settings, staff RBAC roles, kitchen stations, menu catalog, floor tables, and QR tokens into Firestore without overwriting existing records or adding fake orders.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refreshStatus()}
          disabled={checking}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors self-start md:self-center"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>Recheck</span>
        </button>
      </div>

      {/* Checklist Status */}
      {status && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
            <span className="font-semibold text-slate-700">Restaurant Profile</span>
            {status.hasRestaurant ? (
              <span className="text-green-700 font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Ready
              </span>
            ) : (
              <span className="text-amber-700 font-bold">Missing</span>
            )}
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
            <span className="font-semibold text-slate-700">Menu & Stations</span>
            {status.hasMenuItems ? (
              <span className="text-green-700 font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Ready
              </span>
            ) : (
              <span className="text-amber-700 font-bold">Missing</span>
            )}
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between">
            <span className="font-semibold text-slate-700">Tables & QR Tokens</span>
            {status.hasTables ? (
              <span className="text-green-700 font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Ready
              </span>
            ) : (
              <span className="text-amber-700 font-bold">Missing</span>
            )}
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="primary"
          size="md"
          disabled={seeding || provisioningAccounts}
          onClick={() => void handleSeedDatabase()}
          leftIcon={
            seeding ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Database className="w-4 h-4" />
            )
          }
        >
          {seeding ? 'Populating Firestore...' : 'Initialize Restaurant Database'}
        </Button>

        <Button
          type="button"
          variant="outline"
          size="md"
          disabled={seeding || provisioningAccounts}
          onClick={() => void handleProvisionAccounts()}
          leftIcon={
            provisioningAccounts ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <UserPlus className="w-4 h-4" />
            )
          }
        >
          {provisioningAccounts
            ? 'Creating Role Accounts...'
            : 'Create Missing Role Accounts'}
        </Button>
      </div>

      {/* Seed Results Table */}
      {seedSummary && (
        <div className="p-4 rounded-xl bg-green-50/60 border border-green-200 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <p className="text-xs font-extrabold text-green-900 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-green-600" />
              <span>
                Firestore Sync Complete: {totalCreated} created, {totalSkipped} already existed
              </span>
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-[11px]">
            {seedSummary.map((item) => (
              <div
                key={item.collection}
                className="bg-white rounded-lg border border-green-200/80 px-2.5 py-2"
              >
                <p className="font-mono font-bold text-slate-800 truncate">{item.collection}</p>
                <p className="text-slate-500 mt-0.5">
                  <span className="text-green-700 font-bold">+{item.created}</span> created •{' '}
                  {item.skipped} kept
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Provisioned Role Accounts One-Time Password Display */}
      {accountResults && (
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <p className="text-xs font-extrabold text-slate-900">
                Role Account Provisioning Report
              </p>
              <p className="text-[11px] text-amber-800 font-semibold flex items-center gap-1 mt-0.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  Save newly generated passwords immediately. They are never stored in Firestore or shown again after refresh.
                </span>
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="py-2 px-2">Role</th>
                  <th className="py-2 px-2">Email</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Initial Password (One-Time)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70">
                {accountResults.map((acc) => (
                  <tr key={acc.email}>
                    <td className="py-2 px-2 font-bold uppercase text-slate-900">{acc.role}</td>
                    <td className="py-2 px-2 font-mono text-slate-700">{acc.email}</td>
                    <td className="py-2 px-2">
                      {acc.status === 'CREATED' && (
                        <span className="px-2 py-0.5 rounded bg-green-100 text-green-800 font-bold text-[10px]">
                          CREATED
                        </span>
                      )}
                      {acc.status === 'ALREADY_EXISTS' && (
                        <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-bold text-[10px]">
                          ALREADY EXISTS
                        </span>
                      )}
                      {acc.status === 'FAILED' && (
                        <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[10px]">
                          FAILED
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      {acc.initialPassword ? (
                        <div className="flex items-center gap-2">
                          <code className="px-2 py-1 rounded bg-white border border-slate-300 font-mono text-[11px] font-bold text-slate-900">
                            {acc.initialPassword}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(
                                acc.email,
                                `${acc.role.toUpperCase()} | ${acc.email} | ${acc.initialPassword}`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold hover:bg-slate-800"
                          >
                            {copiedKey === acc.email ? (
                              <>
                                <Check className="w-3 h-3" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" /> Copy
                              </>
                            )}
                          </button>
                        </div>
                      ) : acc.error ? (
                        <span className="text-[11px] text-red-600">{acc.error}</span>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Existing account preserved
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
