import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  CheckCircle2,
  Gift,
  MessageSquarePlus,
  Sparkles,
  Star,
} from 'lucide-react';
import { dbAdapter } from '../../services/databaseAdapter';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { useCustomerAuthStore } from '../../store/customerAuthStore';
import { Button } from '../ui/Button';

interface PostOrderStampAndReviewCardProps {
  orderId: string;
  orderNumber?: string;
  restaurantId: string;
  totalAmount?: number;
  initialPhone?: string;
  initialName?: string;
  tableId?: string;
  tableNumber?: string;
  isDark?: boolean;
  primaryColor?: string;
  surfaceColor?: string;
  borderColor?: string;
  textColor?: string;
  mutedTextColor?: string;
  showRewardsLink?: boolean;
}

const REVIEWED_ORDERS_STORAGE_KEY = 'resto_reviewed_order_ids_v1';

function hasLocalReviewForOrder(orderId: string): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(REVIEWED_ORDERS_STORAGE_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.includes(orderId);
  } catch {
    return false;
  }
}

function markLocalReviewForOrder(orderId: string) {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(REVIEWED_ORDERS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const next = Array.isArray(list)
      ? [orderId, ...list.filter((id: string) => id !== orderId)].slice(0, 200)
      : [orderId];
    localStorage.setItem(REVIEWED_ORDERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
}

export const PostOrderStampAndReviewCard: React.FC<PostOrderStampAndReviewCardProps> = ({
  orderId,
  orderNumber,
  restaurantId,
  totalAmount,
  initialPhone,
  initialName,
  tableId,
  tableNumber,
  isDark = false,
  primaryColor = '#F97316',
  surfaceColor,
  borderColor,
  textColor,
  mutedTextColor,
  showRewardsLink = true,
}) => {
  const { customer: authCustomer, syncAuthenticatedCustomer } = useCustomerAuthStore();
  const settings = dbAdapter.getSettings();
  const requiredStamps = Math.max(1, Number(settings.loyalty_stamps_for_reward || 8));

  const [phone, setPhone] = useState(
    () => (initialPhone || authCustomer?.phone || '').trim()
  );
  const [guestName, setGuestName] = useState(
    () => (initialName || authCustomer?.full_name || '').trim()
  );

  const [claimingStamp, setClaimingStamp] = useState(false);
  const [stampError, setStampError] = useState<string | null>(null);
  const [stampSuccessMsg, setStampSuccessMsg] = useState<string | null>(null);
  const [claimedCount, setClaimedCount] = useState<number | null>(null);
  const [alreadyStamped, setAlreadyStamped] = useState(false);

  // Review state
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [reviewSubmitted, setReviewSubmitted] = useState(() => hasLocalReviewForOrder(orderId));
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Sync existing stamped state & initial inputs whenever customer/order changes
  useEffect(() => {
    const candidatePhone = (initialPhone || authCustomer?.phone || phone || '').trim();
    if (!phone && candidatePhone) setPhone(candidatePhone);
    if (!guestName && (initialName || authCustomer?.full_name)) {
      setGuestName((initialName || authCustomer?.full_name || '').trim());
    }

    const normalized = candidatePhone ? dbAdapter.normalizePhoneNumber(candidatePhone) : '';
    const cust = normalized
      ? dbAdapter
          .getCustomers()
          .find((c) => dbAdapter.normalizePhoneNumber(c.phone) === normalized)
      : authCustomer;

    const loy = cust
      ? dbAdapter.getLoyaltyAccounts().find((a) => a.customer_id === cust.id)
      : undefined;

    if (loy && (loy.stamped_order_ids || []).includes(orderId)) {
      setAlreadyStamped(true);
      setClaimedCount(loy.current_active_stamps);
    }
    setReviewSubmitted(hasLocalReviewForOrder(orderId));
  }, [orderId, initialPhone, initialName, authCustomer, phone, guestName]);

  const handleClaimStamp = async (e: React.FormEvent) => {
    e.preventDefault();
    setStampError(null);
    setStampSuccessMsg(null);
    setClaimingStamp(true);
    try {
      const res = await dbAdapter.claimPostOrderStampAsync({
        orderId,
        customerPhone: phone,
        customerName: guestName || 'Valued Guest',
        totalAmount,
      });

      syncAuthenticatedCustomer(res.customer);
      setAlreadyStamped(true);
      setClaimedCount(res.account.current_active_stamps);
      if (res.alreadyClaimed) {
        setStampSuccessMsg(
          `Loyalty stamp for ${orderNumber || 'this order'} is already added (${res.account.current_active_stamps}/${res.requiredStamps} stamps).`
        );
      } else {
        setStampSuccessMsg(
          `+1 Loyalty Stamp claimed! You now have ${res.account.current_active_stamps} of ${res.requiredStamps} stamps.`
        );
      }
    } catch (err: unknown) {
      setStampError((err as Error).message || 'Unable to claim loyalty stamp right now.');
    } finally {
      setClaimingStamp(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError(null);
    const cleanName = (guestName || authCustomer?.full_name || 'Verified Diner').trim();
    const cleanReview = reviewText.trim();
    if (cleanReview.length < 4) {
      setReviewError('Please write a brief review (at least 4 characters).');
      return;
    }

    setSubmittingReview(true);
    try {
      await websiteRepository.submitCustomerReview(restaurantId, {
        orderId,
        displayName: cleanName.length >= 2 ? cleanName : 'Verified Diner',
        rating,
        reviewText: cleanReview,
        customerId: authCustomer?.id,
        tableId,
        tableNumber,
      });
      markLocalReviewForOrder(orderId);
      setReviewSubmitted(true);
      setReviewText('');
    } catch (err: unknown) {
      setReviewError((err as Error).message || 'Could not submit review right now.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const cardBg = surfaceColor || (isDark ? '#1A1614' : '#FFFFFF');
  const innerBg = isDark ? '#12100E' : '#FAF8F5';
  const cardBorder = borderColor || (isDark ? '#2E2724' : '#F1E8DF');
  const titleColor = textColor || (isDark ? '#FAF8F5' : '#0F172A');
  const bodyMuted = mutedTextColor || (isDark ? '#A89F98' : '#64748B');
  const activeStamps = claimedCount ?? 0;
  const milestoneReady = activeStamps >= requiredStamps;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="post-order-stamp-review">
      {/* ================================================================ */}
      {/* 1. POST-ORDER LOYALTY STAMP CLAIM CARD                           */}
      {/* ================================================================ */}
      <div
        className="rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm"
        style={{ backgroundColor: cardBg, border: `1px solid ${cardBorder}` }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-2xl flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: primaryColor }}
            >
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-extrabold" style={{ color: titleColor }}>
                Claim Your Order Stamp
              </h3>
              <p className="text-xs" style={{ color: bodyMuted }}>
                Collect {requiredStamps} stamps to unlock {settings.loyalty_reward_name || 'a complimentary reward'}
              </p>
            </div>
          </div>
          {alreadyStamped && (
            <span className="px-2.5 py-1 rounded-full bg-green-100 text-green-800 text-[10px] font-extrabold uppercase shrink-0">
              Stamped
            </span>
          )}
        </div>

        {alreadyStamped ? (
          <div className="space-y-3">
            <div
              className="p-3.5 rounded-2xl border border-green-200 bg-green-50 text-green-900 text-xs flex items-start gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {stampSuccessMsg ||
                    `Stamp Added! (${activeStamps}/${requiredStamps} stamps active)`}
                </p>
                <p className="text-[11px] text-green-800 mt-0.5">
                  {milestoneReady
                    ? 'Milestone reached! Open your rewards card to generate your complimentary voucher code.'
                    : `${requiredStamps - activeStamps} more order(s) to unlock your next reward.`}
                </p>
              </div>
            </div>

            {/* Stamp progress bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-bold" style={{ color: titleColor }}>
                <span>Stamp Progress</span>
                <span style={{ color: primaryColor }}>
                  {activeStamps} / {requiredStamps} Stamps
                </span>
              </div>
              <div className="w-full h-2.5 bg-slate-200/70 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.min(100, Math.round((activeStamps / requiredStamps) * 100))}%`,
                    backgroundColor: primaryColor,
                  }}
                />
              </div>
            </div>

            {showRewardsLink && (
              <Link to="/my-rewards" className="block">
                <Button variant="orange" size="sm" className="w-full font-extrabold">
                  {milestoneReady ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Gift className="w-4 h-4" />
                      <span>Claim Reward Voucher Now</span>
                    </span>
                  ) : (
                    <span>View My Stamp Card</span>
                  )}
                </Button>
              </Link>
            )}
          </div>
        ) : (
          <form onSubmit={handleClaimStamp} className="space-y-3">
            <div>
              <label
                className="block text-[11px] font-bold mb-1"
                style={{ color: bodyMuted }}
              >
                Mobile Number (to credit +1 stamp)
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className="w-full px-3 py-2.5 rounded-xl text-xs focus:outline-none"
                style={{
                  backgroundColor: innerBg,
                  border: `1px solid ${cardBorder}`,
                  color: titleColor,
                }}
              />
            </div>

            {!authCustomer && (
              <div>
                <label
                  className="block text-[11px] font-bold mb-1"
                  style={{ color: bodyMuted }}
                >
                  Your Name
                </label>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full px-3 py-2.5 rounded-xl text-xs focus:outline-none"
                  style={{
                    backgroundColor: innerBg,
                    border: `1px solid ${cardBorder}`,
                    color: titleColor,
                  }}
                />
              </div>
            )}

            {stampError && (
              <p className="text-xs font-semibold text-red-600">{stampError}</p>
            )}

            <button
              type="submit"
              disabled={claimingStamp}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-extrabold text-white transition-opacity hover:opacity-95 disabled:opacity-60 flex items-center justify-center gap-1.5"
              style={{ backgroundColor: primaryColor }}
            >
              <Sparkles className="w-4 h-4" />
              <span>{claimingStamp ? 'Crediting Stamp...' : 'Claim +1 Loyalty Stamp'}</span>
            </button>
          </form>
        )}
      </div>

      {/* ================================================================ */}
      {/* 2. POST-ORDER GUEST RATING & REVIEW CARD                         */}
      {/* ================================================================ */}
      <div
        className="rounded-3xl p-5 sm:p-6 space-y-4 shadow-sm"
        style={{ backgroundColor: cardBg, border: `1px solid ${cardBorder}` }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: isDark ? '#2B2118' : '#FEF3C7', color: '#D97706' }}
          >
            <MessageSquarePlus className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold" style={{ color: titleColor }}>
              Rate Your Order &amp; Write a Review
            </h3>
            <p className="text-xs" style={{ color: bodyMuted }}>
              Share how the food and service were for {orderNumber || 'your order'}
            </p>
          </div>
        </div>

        {reviewSubmitted ? (
          <div className="p-4 rounded-2xl border border-green-200 bg-green-50 text-green-900 text-xs flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold">Thank you for your review!</p>
              <p className="text-[11px] text-green-800 mt-0.5">
                Your feedback has been recorded for our culinary and hospitality team.
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitReview} className="space-y-3">
            {/* Star Selector */}
            <div>
              <span
                className="block text-[11px] font-bold mb-1.5"
                style={{ color: bodyMuted }}
              >
                Your Rating ({rating} / 5)
              </span>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                    onClick={() => setRating(star)}
                    className="w-10 h-10 rounded-xl flex items-center justify-center transition-colors"
                    style={{
                      backgroundColor: rating >= star ? '#FEF3C7' : innerBg,
                      border: `1px solid ${rating >= star ? '#F59E0B' : cardBorder}`,
                    }}
                  >
                    <Star
                      className="w-5 h-5"
                      style={{
                        color: rating >= star ? '#F59E0B' : bodyMuted,
                        fill: rating >= star ? '#F59E0B' : 'transparent',
                      }}
                    />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                className="block text-[11px] font-bold mb-1"
                style={{ color: bodyMuted }}
              >
                Your Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Display name for review"
                className="w-full px-3 py-2 rounded-xl text-xs focus:outline-none"
                style={{
                  backgroundColor: innerBg,
                  border: `1px solid ${cardBorder}`,
                  color: titleColor,
                }}
              />
            </div>

            <div>
              <label
                className="block text-[11px] font-bold mb-1"
                style={{ color: bodyMuted }}
              >
                Review Comments
              </label>
              <textarea
                required
                minLength={4}
                maxLength={1000}
                rows={2}
                value={reviewText}
                onChange={(e) => setReviewText(e.target.value)}
                placeholder="Tell us what you loved about the dishes or service..."
                className="w-full px-3 py-2 rounded-xl text-xs resize-none focus:outline-none"
                style={{
                  backgroundColor: innerBg,
                  border: `1px solid ${cardBorder}`,
                  color: titleColor,
                }}
              />
            </div>

            {reviewError && (
              <p className="text-xs font-semibold text-red-600">{reviewError}</p>
            )}

            <button
              type="submit"
              disabled={submittingReview}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl text-xs font-extrabold text-white bg-slate-900 hover:bg-slate-800 transition-colors disabled:opacity-60"
            >
              {submittingReview ? 'Submitting Review...' : 'Submit Order Review'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
