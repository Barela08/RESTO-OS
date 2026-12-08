import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import { PromoCoupon } from '../../types';
import {
  couponService,
  getCouponLifecycleStatus,
  normalizeCouponCode,
} from '../../services/couponService';
import { dbAdapter } from '../../services/databaseAdapter';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/date';

interface CouponManagerPanelProps {
  theme?: 'dark' | 'light';
  actorName?: string;
  actorRole?: string;
}

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const CouponManagerPanel: React.FC<CouponManagerPanelProps> = ({
  theme = 'light',
  actorName = 'Staff',
  actorRole = 'counter',
}) => {
  const isDark = theme === 'dark';
  const restaurantId = dbAdapter.getRestaurant().id;

  const [coupons, setCoupons] = useState<PromoCoupon[]>(() =>
    couponService.getCoupons(restaurantId)
  );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED' | 'EXPIRED'>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Create / Edit Modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<PromoCoupon | null>(null);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [discountType, setDiscountType] = useState<'PERCENT' | 'FLAT'>('PERCENT');
  const [discountValue, setDiscountValue] = useState<string>('15');
  const [minOrderAmount, setMinOrderAmount] = useState<string>('299');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState<string>('150');
  const [maxUses, setMaxUses] = useState<string>('50');
  const [validFrom, setValidFrom] = useState<string>('');
  const [validUntil, setValidUntil] = useState<string>('');
  const [isActive, setIsActive] = useState<boolean>(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<PromoCoupon | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    return couponService.subscribeToCoupons(restaurantId, (list) => {
      setCoupons(list);
    });
  }, [restaurantId]);

  const openCreateModal = () => {
    const now = new Date();
    const inSevenDays = new Date(Date.now() + 7 * 86400000);
    setEditingCoupon(null);
    setCode('');
    setTitle('');
    setDescription('');
    setDiscountType('PERCENT');
    setDiscountValue('15');
    setMinOrderAmount('299');
    setMaxDiscountAmount('150');
    setMaxUses('50');
    setValidFrom(toDatetimeLocalValue(now.toISOString()));
    setValidUntil(toDatetimeLocalValue(inSevenDays.toISOString()));
    setIsActive(true);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const openEditModal = (c: PromoCoupon) => {
    setEditingCoupon(c);
    setCode(c.code);
    setTitle(c.title);
    setDescription(c.description || '');
    setDiscountType(c.discount_type);
    setDiscountValue(String(c.discount_value));
    setMinOrderAmount(String(c.min_order_amount));
    setMaxDiscountAmount(c.max_discount_amount ? String(c.max_discount_amount) : '');
    setMaxUses(String(c.max_uses));
    setValidFrom(toDatetimeLocalValue(c.valid_from));
    setValidUntil(toDatetimeLocalValue(c.valid_until));
    setIsActive(c.is_active);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const saved = await couponService.saveCouponAsync(
        restaurantId,
        {
          id: editingCoupon?.id,
          code,
          title,
          description,
          discount_type: discountType,
          discount_value: Number(discountValue),
          min_order_amount: Number(minOrderAmount) || 0,
          max_discount_amount:
            discountType === 'PERCENT' && maxDiscountAmount.trim() !== ''
              ? Number(maxDiscountAmount)
              : null,
          max_uses: Number(maxUses),
          valid_from: new Date(validFrom).toISOString(),
          valid_until: new Date(validUntil).toISOString(),
          is_active: isActive,
        },
        { name: actorName, role: actorRole }
      );
      setIsEditorOpen(false);
      setFeedback({
        type: 'success',
        message: editingCoupon
          ? `Coupon ${saved.code} updated.`
          : `Coupon ${saved.code} created and live for customer checkout.`,
      });
    } catch (err: unknown) {
      setFormError((err as Error).message || 'Could not save coupon.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (c: PromoCoupon) => {
    try {
      await couponService.toggleCouponActiveAsync(restaurantId, c.id, !c.is_active);
      setFeedback({
        type: 'success',
        message: `Coupon ${c.code} ${!c.is_active ? 'activated' : 'paused'}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to update coupon status.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await couponService.deleteCouponAsync(restaurantId, deleteTarget.id);
      setFeedback({ type: 'success', message: `Coupon ${deleteTarget.code} deleted.` });
      setDeleteTarget(null);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to delete coupon.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyCode = (c: PromoCoupon) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(c.code).catch(() => {});
    }
    setCopiedId(c.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const stats = useMemo(() => {
    let active = 0;
    let expiredOrLimit = 0;
    let totalRedemptions = 0;
    coupons.forEach((c) => {
      const st = getCouponLifecycleStatus(c);
      if (st === 'ACTIVE') active += 1;
      if (st === 'EXPIRED' || st === 'LIMIT_REACHED') expiredOrLimit += 1;
      totalRedemptions += c.used_count;
    });
    return { total: coupons.length, active, expiredOrLimit, totalRedemptions };
  }, [coupons]);

  const filteredCoupons = useMemo(() => {
    const q = search.trim().toLowerCase();
    return coupons.filter((c) => {
      const st = getCouponLifecycleStatus(c);
      if (statusFilter === 'ACTIVE' && st !== 'ACTIVE' && st !== 'SCHEDULED') return false;
      if (statusFilter === 'PAUSED' && st !== 'PAUSED') return false;
      if (statusFilter === 'EXPIRED' && st !== 'EXPIRED' && st !== 'LIMIT_REACHED') return false;
      if (q) {
        return (
          c.code.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          (c.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [coupons, search, statusFilter]);

  const cardSurface = isDark
    ? 'bg-slate-900 border-slate-800 text-white'
    : 'bg-white border-slate-200 text-slate-900';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const inputSurface = isDark
    ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
    : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400';

  const statusBadge = (c: PromoCoupon) => {
    const st = getCouponLifecycleStatus(c);
    if (st === 'ACTIVE') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
          ACTIVE
        </span>
      );
    }
    if (st === 'SCHEDULED') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-500/15 text-blue-500 border border-blue-500/30">
          SCHEDULED
        </span>
      );
    }
    if (st === 'LIMIT_REACHED') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500/15 text-amber-500 border border-amber-500/30">
          LIMIT REACHED
        </span>
      );
    }
    if (st === 'EXPIRED') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-red-500/15 text-red-500 border border-red-500/30">
          EXPIRED
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-500/15 text-slate-400 border border-slate-500/30">
        PAUSED
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & CTA */}
      <div className={`p-5 rounded-2xl border ${cardSurface} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0">
            <Tag className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight">
              Promo Coupons & Discount Codes
            </h2>
            <p className={`text-xs ${mutedText}`}>
              Create coupons with exact usage limits & expiry dates — redeemable on QR Table Bag and Website Online Orders.
            </p>
          </div>
        </div>
        <Button
          variant="orange"
          size="sm"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={openCreateModal}
        >
          Create Coupon
        </Button>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'error'
              ? isDark
                ? 'bg-red-950/60 border-red-700 text-red-200'
                : 'bg-red-50 border-red-200 text-red-700'
              : isDark
              ? 'bg-emerald-950/60 border-emerald-700 text-emerald-200'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline text-[11px] ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className={`p-4 rounded-2xl border ${cardSurface}`}>
          <span className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>
            Total Coupons
          </span>
          <p className="text-xl font-extrabold mt-1">{stats.total}</p>
        </div>
        <div className={`p-4 rounded-2xl border ${cardSurface}`}>
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">
            Active Now
          </span>
          <p className="text-xl font-extrabold text-emerald-500 mt-1">{stats.active}</p>
        </div>
        <div className={`p-4 rounded-2xl border ${cardSurface}`}>
          <span className="text-[10px] font-bold uppercase tracking-wider text-brand-orange">
            Total Uses Redeemed
          </span>
          <p className="text-xl font-extrabold text-brand-orange mt-1">{stats.totalRedemptions}</p>
        </div>
        <div className={`p-4 rounded-2xl border ${cardSurface}`}>
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-500">
            Expired / Maxed Out
          </span>
          <p className="text-xl font-extrabold text-amber-500 mt-1">{stats.expiredOrLimit}</p>
        </div>
      </div>

      {/* Filters */}
      <div className={`p-4 rounded-2xl border ${cardSurface} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
        <div className="relative flex-1 max-w-md">
          <Search className={`w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 ${mutedText}`} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by coupon code or title..."
            className={`w-full pl-9 pr-3 py-2 rounded-xl border text-xs focus:outline-none focus:border-brand-orange ${inputSurface}`}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['ALL', 'ACTIVE', 'PAUSED', 'EXPIRED'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-colors ${
                statusFilter === tab
                  ? 'bg-brand-orange text-white'
                  : isDark
                  ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab === 'ALL' ? 'All' : tab === 'ACTIVE' ? 'Active' : tab === 'PAUSED' ? 'Paused' : 'Expired / Limit'}
            </button>
          ))}
        </div>
      </div>

      {/* Coupons List */}
      {filteredCoupons.length === 0 ? (
        <div className={`p-10 rounded-2xl border border-dashed text-center space-y-3 ${cardSurface}`}>
          <Sparkles className="w-8 h-8 text-brand-orange mx-auto opacity-80" />
          <div>
            <p className="text-sm font-bold">No promo coupons yet</p>
            <p className={`text-xs mt-0.5 ${mutedText}`}>
              Create your first coupon code with custom discount, usage limit, and validity date.
            </p>
          </div>
          <Button variant="orange" size="sm" leftIcon={<Plus className="w-4 h-4" />} onClick={openCreateModal}>
            Create First Coupon
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCoupons.map((c) => {
            const pctUsed = Math.min(100, Math.round((c.used_count / Math.max(1, c.max_uses)) * 100));
            const remaining = Math.max(0, c.max_uses - c.used_count);
            return (
              <div
                key={c.id}
                className={`p-5 rounded-2xl border space-y-3.5 transition-all ${cardSurface}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-brand-orange/15 text-brand-orange font-mono font-black text-xs tracking-wider border border-brand-orange/30">
                        {c.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyCode(c)}
                        className={`p-1 rounded-lg border text-[10px] inline-flex items-center gap-1 ${
                          isDark
                            ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                        title="Copy coupon code"
                      >
                        {copiedId === c.id ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                      {statusBadge(c)}
                    </div>
                    <h3 className="font-extrabold text-sm truncate">{c.title}</h3>
                    {c.description && (
                      <p className={`text-[11px] line-clamp-2 ${mutedText}`}>{c.description}</p>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-base font-black text-emerald-500 block">
                      {c.discount_type === 'PERCENT'
                        ? `${c.discount_value}% OFF`
                        : `${formatCurrency(c.discount_value)} OFF`}
                    </span>
                    <span className={`text-[10px] block ${mutedText}`}>
                      Min order {formatCurrency(c.min_order_amount)}
                    </span>
                    {c.discount_type === 'PERCENT' && c.max_discount_amount ? (
                      <span className={`text-[10px] block ${mutedText}`}>
                        Max cap {formatCurrency(c.max_discount_amount)}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Usage Progress Bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span className={mutedText}>
                      Uses: <strong className={isDark ? 'text-white' : 'text-slate-900'}>{c.used_count}</strong> / {c.max_uses}
                    </span>
                    <span className={remaining === 0 ? 'text-red-500 font-bold' : 'text-emerald-500 font-bold'}>
                      {remaining} left
                    </span>
                  </div>
                  <div className={`w-full h-2 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                    <div
                      className={`h-full rounded-full transition-all ${
                        pctUsed >= 100 ? 'bg-red-500' : pctUsed >= 75 ? 'bg-amber-500' : 'bg-brand-orange'
                      }`}
                      style={{ width: `${pctUsed}%` }}
                    />
                  </div>
                </div>

                {/* Validity Window */}
                <div
                  className={`p-2.5 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                    isDark ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50 border-slate-200/80'
                  }`}
                >
                  <span className={`flex items-center gap-1.5 ${mutedText}`}>
                    <Clock className="w-3.5 h-3.5 text-brand-orange shrink-0" />
                    <span>
                      Valid: <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{formatDateTime(c.valid_from)}</strong> →{' '}
                      <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{formatDateTime(c.valid_until)}</strong>
                    </span>
                  </span>
                  {c.created_by && (
                    <span className={`text-[10px] ${mutedText}`}>
                      By {c.created_by} ({c.created_by_role || 'staff'})
                    </span>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className={isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : ''}
                    leftIcon={
                      c.is_active ? (
                        <PauseCircle className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <PlayCircle className="w-3.5 h-3.5 text-emerald-500" />
                      )
                    }
                    onClick={() => handleToggleActive(c)}
                  >
                    {c.is_active ? 'Pause' : 'Activate'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className={isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : ''}
                    leftIcon={<Pencil className="w-3.5 h-3.5" />}
                    onClick={() => openEditModal(c)}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                    onClick={() => setDeleteTarget(c)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Coupon Modal */}
      <Modal
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        title={editingCoupon ? `Edit Coupon ${editingCoupon.code}` : 'Create Promo Coupon'}
        description="Set discount value, usage limit (max uses), and validity window."
      >
        <form onSubmit={handleSaveCoupon} className="space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Coupon Code <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(normalizeCouponCode(e.target.value))}
                placeholder="e.g. FESTIVE20"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-mono font-bold uppercase text-slate-900 focus:outline-none focus:border-brand-orange"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Coupon Title <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Weekend 20% Off"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-brand-orange"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Description (Optional)</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Valid on dine-in & online orders above ₹299"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-brand-orange"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Discount Type</label>
              <select
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value as 'PERCENT' | 'FLAT')}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900 focus:outline-none focus:border-brand-orange"
              >
                <option value="PERCENT">Percentage (%)</option>
                <option value="FLAT">Flat Amount (₹)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Discount {discountType === 'PERCENT' ? '(%)' : '(₹)'} <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min={1}
                max={discountType === 'PERCENT' ? 100 : 50000}
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 focus:outline-none focus:border-brand-orange"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Min Order (₹)</label>
              <input
                type="number"
                min={0}
                value={minOrderAmount}
                onChange={(e) => setMinOrderAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 focus:outline-none focus:border-brand-orange"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Max Uses Allowed (Usage Limit) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min={1}
                max={1000000}
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
                placeholder="e.g. 50"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 focus:outline-none focus:border-brand-orange"
              />
              <span className="text-[10px] text-slate-500">
                Total number of times customers can redeem this coupon.
              </span>
            </div>

            {discountType === 'PERCENT' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Max Discount Cap (₹, optional)
                </label>
                <input
                  type="number"
                  min={0}
                  value={maxDiscountAmount}
                  onChange={(e) => setMaxDiscountAmount(e.target.value)}
                  placeholder="e.g. 150"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900 focus:outline-none focus:border-brand-orange"
                />
                <span className="text-[10px] text-slate-500">Leave blank for uncapped percentage.</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Valid From <span className="text-red-500">*</span>
              </label>
              <input
                type="datetime-local"
                required
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-brand-orange"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Valid Until (Expiry) <span className="text-red-500">*</span>
              </label>
              <input
                type="datetime-local"
                required
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-brand-orange"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300 text-brand-orange focus:ring-brand-orange"
            />
            <span>Active immediately (customers can apply at checkout)</span>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsEditorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="orange" size="sm" isLoading={saving}>
              {editingCoupon ? 'Save Changes' : 'Create Coupon'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Promo Coupon?"
        description="This immediately stops customers from redeeming this code."
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              Are you sure you want to permanently delete coupon{' '}
              <strong className="font-mono text-slate-900">{deleteTarget.code}</strong> ({deleteTarget.title})?
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" isLoading={deleting} onClick={handleConfirmDelete}>
                Delete Permanently
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
