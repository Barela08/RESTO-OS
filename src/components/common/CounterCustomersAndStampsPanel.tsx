import React, { useEffect, useMemo, useState } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { Customer, LoyaltyAccount, LoyaltyReward } from '../../types';
import { formatCurrency } from '../../utils/currency';
import { formatDate } from '../../utils/date';
import { Button } from '../ui/Button';
import {
  Users,
  Search,
  Sparkles,
  Gift,
  Plus,
  CheckCircle2,
  Phone,
  Ticket,
  Award,
  AlertTriangle,
} from 'lucide-react';

interface CounterCustomersAndStampsPanelProps {
  staffId: string;
  staffName: string;
}

export const CounterCustomersAndStampsPanel: React.FC<CounterCustomersAndStampsPanelProps> = ({
  staffId,
  staffName,
}) => {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loyaltyAccounts, setLoyaltyAccounts] = useState<LoyaltyAccount[]>([]);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'WITH_VOUCHERS' | 'NEAR_REWARD'>('ALL');
  const [rewardCodeInput, setRewardCodeInput] = useState('');
  const [verifiedReward, setVerifiedReward] = useState<{
    valid: boolean;
    reward?: LoyaltyReward;
    customer?: Customer;
    message: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const program = dbAdapter.getLoyaltyPrograms()[0];
  const stampsRequired = program?.stamps_required || 8;

  useEffect(() => {
    const sync = () => {
      setCustomers([...dbAdapter.getCustomers()]);
      setLoyaltyAccounts([...dbAdapter.getLoyaltyAccounts()]);
      setRewards([...dbAdapter.getLoyaltyRewards()]);
    };
    sync();
    return dbAdapter.subscribe(sync);
  }, []);

  const orders = dbAdapter.getOrders();

  const customerRows = useMemo(() => {
    const spendByCustomer = new Map<string, number>();
    const orderCountByCustomer = new Map<string, number>();
    orders.forEach((o) => {
      if (!o.customer_id || ['CANCELLED', 'REJECTED', 'EXPIRED'].includes(o.status)) return;
      spendByCustomer.set(o.customer_id, (spendByCustomer.get(o.customer_id) || 0) + Number(o.total_amount || 0));
      orderCountByCustomer.set(o.customer_id, (orderCountByCustomer.get(o.customer_id) || 0) + 1);
    });

    const loyaltyByCustomer = new Map(loyaltyAccounts.map((a) => [a.customer_id, a]));
    const activeRewardsByAccount = new Map<string, LoyaltyReward[]>();
    rewards.forEach((r) => {
      if (!r.is_redeemed) {
        const list = activeRewardsByAccount.get(r.loyalty_account_id) || [];
        list.push(r);
        activeRewardsByAccount.set(r.loyalty_account_id, list);
      }
    });

    const q = searchQuery.trim().toLowerCase();

    return customers
      .map((c) => {
        const account = loyaltyByCustomer.get(c.id);
        const activeVouchers = account ? activeRewardsByAccount.get(account.id) || [] : [];
        const currentStamps = account?.current_active_stamps || 0;
        const totalStamps = account?.total_stamps_earned || 0;
        const totalSpend = spendByCustomer.get(c.id) || 0;
        const totalOrders = orderCountByCustomer.get(c.id) || 0;
        return {
          customer: c,
          currentStamps,
          totalStamps,
          totalVisits: Math.max(totalOrders, totalStamps),
          totalSpend,
          activeVouchers,
        };
      })
      .filter((row) => {
        if (filterMode === 'WITH_VOUCHERS' && row.activeVouchers.length === 0) return false;
        if (filterMode === 'NEAR_REWARD' && row.currentStamps < Math.max(1, stampsRequired - 2)) return false;
        if (q) {
          const matchName = (row.customer.full_name || '').toLowerCase().includes(q);
          const matchPhone = (row.customer.phone || '').toLowerCase().includes(q);
          const matchEmail = (row.customer.email || '').toLowerCase().includes(q);
          return matchName || matchPhone || matchEmail;
        }
        return true;
      })
      .sort((a, b) => b.totalStamps - a.totalStamps || b.totalSpend - a.totalSpend);
  }, [customers, loyaltyAccounts, rewards, orders, searchQuery, filterMode, stampsRequired]);

  const totalActiveVouchers = rewards.filter((r) => !r.is_redeemed).length;
  const totalStampsIssued = loyaltyAccounts.reduce((acc, l) => acc + (l.total_stamps_earned || 0), 0);

  const handleAwardStamp = (customerId: string, customerName: string) => {
    setFeedback(null);
    try {
      const res = dbAdapter.awardLoyaltyStampForCustomer(customerId, staffName);
      setFeedback({
        type: 'success',
        message: res.rewardUnlocked
          ? `+1 Stamp awarded to ${customerName}! Reward unlocked: ${res.rewardUnlocked.title} (Code: ${res.rewardUnlocked.redemption_code || res.rewardUnlocked.voucher_code})`
          : `+1 Stamp awarded to ${customerName} (${res.account.current_active_stamps}/${stampsRequired} stamps).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not award loyalty stamp.',
      });
    }
  };

  const handleVerifyVoucher = () => {
    setFeedback(null);
    if (!rewardCodeInput.trim()) return;
    const res = dbAdapter.verifyRewardCode(rewardCodeInput.trim().toUpperCase());
    setVerifiedReward(res);
  };

  const handleRedeemVoucher = (codeToRedeem?: string) => {
    const code = (codeToRedeem || rewardCodeInput).trim().toUpperCase();
    if (!code) return;
    setFeedback(null);
    try {
      const res = dbAdapter.redeemRewardCode({
        redemptionCode: code,
        staffId,
      });
      setFeedback({
        type: 'success',
        message: `Voucher ${code} (${res.reward.title}) redeemed successfully!`,
      });
      setVerifiedReward(null);
      setRewardCodeInput('');
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not redeem voucher code.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'error'
              ? 'bg-red-950/60 border-red-700/60 text-red-200'
              : 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] opacity-80 hover:opacity-100 underline ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Registered Guests
            </span>
            <p className="text-2xl font-black text-white mt-1">{customers.length}</p>
            <span className="text-[10px] text-slate-400">Dining & loyalty directory</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-brand-orange/15 border border-brand-orange/30 flex items-center justify-center">
            <Users className="w-5 h-5 text-brand-orange" />
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
              Total Stamps Issued
            </span>
            <p className="text-2xl font-black text-amber-300 mt-1">{totalStampsIssued}</p>
            <span className="text-[10px] text-slate-400">{stampsRequired} stamps unlock reward</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-amber-400" />
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              Active Reward Vouchers
            </span>
            <p className="text-2xl font-black text-emerald-300 mt-1">{totalActiveVouchers}</p>
            <span className="text-[10px] text-slate-400">Ready to redeem at counter</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
            <Gift className="w-5 h-5 text-emerald-400" />
          </div>
        </div>
      </div>

      {/* Quick Voucher Verification Box */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Ticket className="w-4 h-4 text-brand-orange" />
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
              Verify & Redeem Loyalty Voucher
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">
            Program: <strong className="text-amber-300">{program?.program_name || 'Royal Stamp Card'}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-xl">
          <input
            type="text"
            value={rewardCodeInput}
            onChange={(e) => setRewardCodeInput(e.target.value.toUpperCase())}
            placeholder="Enter Voucher Code (e.g. CLM-8492-KW39)"
            className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs font-mono font-bold text-white uppercase focus:outline-none focus:border-brand-orange"
          />
          <Button size="sm" variant="orange" onClick={handleVerifyVoucher}>
            Verify Code
          </Button>
        </div>

        {verifiedReward && (
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 max-w-xl text-xs space-y-2">
            {verifiedReward.valid ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-white text-sm">{verifiedReward.reward?.title}</strong>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px]">
                    VALID VOUCHER
                  </span>
                </div>
                <p className="text-slate-400">
                  Customer: <strong className="text-white">{verifiedReward.customer?.full_name || 'Guest'}</strong>
                  {verifiedReward.customer?.phone ? ` • ${verifiedReward.customer.phone}` : ''}
                </p>
                <Button size="sm" variant="success" onClick={() => handleRedeemVoucher()}>
                  Confirm Redemption
                </Button>
              </>
            ) : (
              <p className="text-red-400 font-semibold">{verifiedReward.message}</p>
            )}
          </div>
        )}
      </div>

      {/* Customer Directory & Stamp Progress Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-400" />
              <span>Customers List & Loyalty Stamp Cards ({customerRows.length})</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Inspect visits, spending, stamp progress, award manual stamps, or redeem unlocked vouchers directly.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or phone..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-brand-orange w-48 sm:w-56"
              />
            </div>

            <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px] font-bold">
              {(
                [
                  { id: 'ALL', label: 'All Guests' },
                  { id: 'WITH_VOUCHERS', label: 'Has Voucher' },
                  { id: 'NEAR_REWARD', label: 'Near Reward' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`px-2.5 py-1 rounded-lg transition-colors ${
                    filterMode === f.id
                      ? 'bg-brand-orange text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {customerRows.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-xs">
            <Users className="w-9 h-9 mx-auto mb-2 opacity-30" />
            <p className="font-semibold text-slate-300">No customers match this filter.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {customerRows.map((row) => {
              const pct = Math.min(100, Math.round((row.currentStamps / stampsRequired) * 100));
              return (
                <div
                  key={row.customer.id}
                  className="bg-[#161F30] border border-slate-800 rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-extrabold text-white">{row.customer.full_name}</h4>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                        {row.customer.phone && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Phone className="w-3 h-3 text-slate-500" />
                            {row.customer.phone}
                          </span>
                        )}
                        <span>• {row.totalVisits} visits</span>
                        <span>• Spend: <strong className="text-emerald-400 font-mono">{formatCurrency(row.totalSpend)}</strong></span>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant="orange"
                      className="text-[11px] py-1 px-2.5 shrink-0"
                      leftIcon={<Plus className="w-3 h-3" />}
                      onClick={() => handleAwardStamp(row.customer.id, row.customer.full_name)}
                    >
                      +1 Stamp
                    </Button>
                  </div>

                  {/* Stamp Card Visual Bar */}
                  <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-amber-300 flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5" />
                        Stamp Progress: {row.currentStamps} / {stampsRequired}
                      </span>
                      <span className="text-slate-400 font-mono text-[10px]">
                        Lifetime: {row.totalStamps} stamps
                      </span>
                    </div>

                    <div className="grid grid-cols-8 gap-1.5">
                      {Array.from({ length: stampsRequired }).map((_, idx) => {
                        const filled = idx < row.currentStamps;
                        return (
                          <div
                            key={idx}
                            className={`h-5 rounded-md border flex items-center justify-center text-[10px] font-black ${
                              filled
                                ? 'bg-amber-500 border-amber-400 text-slate-950'
                                : 'bg-slate-900 border-slate-800 text-slate-600'
                            }`}
                          >
                            {filled ? '★' : idx + 1}
                          </div>
                        );
                      })}
                    </div>

                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-400 to-brand-orange rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Active Vouchers for this customer */}
                  {row.activeVouchers.length > 0 && (
                    <div className="space-y-1.5">
                      {row.activeVouchers.map((voucher) => {
                        const code = voucher.redemption_code || voucher.voucher_code;
                        return (
                          <div
                            key={voucher.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-950/40 border border-emerald-700/40 text-xs"
                          >
                            <div>
                              <p className="font-bold text-emerald-300">{voucher.title}</p>
                              <p className="text-[10px] font-mono text-emerald-200/70">
                                Code: {code} • Issued {formatDate(voucher.created_at)}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="success"
                              className="text-[11px] py-1 px-2.5 shrink-0"
                              onClick={() => handleRedeemVoucher(code)}
                            >
                              Redeem
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
