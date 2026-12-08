import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  CreditCard,
  MapPin,
  PackageCheck,
  Search,
  ShoppingBag,
  Truck,
  XCircle,
} from 'lucide-react';
import { OnlineOrder, OnlineOrderStatus } from '../../types/website';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/date';
import { PostOrderStampAndReviewCard } from '../../components/common/PostOrderStampAndReviewCard';

interface PublicOrderTrackerSectionProps {
  restaurantId: string;
  initialOrderCode?: string;
  recentCodesVersion?: number;
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  isDark: boolean;
  onOpenOnlineOrder: () => void;
}

const PROGRESS_STEPS: { status: OnlineOrderStatus; label: string; pickupLabel?: string }[] = [
  { status: 'PENDING_VERIFICATION', label: 'Order Placed & UTR Submitted' },
  { status: 'CONFIRMED', label: 'Payment Verified by Cashier' },
  { status: 'PREPARING', label: 'Preparing in Kitchen' },
  { status: 'OUT_FOR_DELIVERY', label: 'Out for Delivery', pickupLabel: 'Ready for Pickup' },
  { status: 'COMPLETED', label: 'Delivered / Completed' },
];

export const PublicOrderTrackerSection: React.FC<PublicOrderTrackerSectionProps> = ({
  restaurantId,
  initialOrderCode,
  recentCodesVersion = 0,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
  isDark,
  onOpenOnlineOrder,
}) => {
  const [recentCodes, setRecentCodes] = useState<string[]>(() =>
    websiteRepository.getMyRecentOnlineOrderCodes()
  );
  const [searchCode, setSearchCode] = useState(initialOrderCode || '');
  const [activeCode, setActiveCode] = useState(initialOrderCode || '');
  const [trackedOrder, setTrackedOrder] = useState<OnlineOrder | null>(null);
  const [checking, setChecking] = useState(false);
  const [notFoundMsg, setNotFoundMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Sync recent codes whenever user places an order
  useEffect(() => {
    const latest = websiteRepository.getMyRecentOnlineOrderCodes();
    setRecentCodes(latest);
    if (!activeCode && latest.length > 0) {
      setSearchCode(latest[0]);
      setActiveCode(latest[0]);
    }
  }, [recentCodesVersion, activeCode]);

  // Sync explicit order code passed from OnlineOrderDrawer "Track Live on Page" CTA
  useEffect(() => {
    if (initialOrderCode && initialOrderCode.trim()) {
      const clean = initialOrderCode.trim().toUpperCase();
      setSearchCode(clean);
      setActiveCode(clean);
      setNotFoundMsg(null);
    }
  }, [initialOrderCode]);

  // Live Firestore + local listener on activeCode
  useEffect(() => {
    const clean = activeCode.trim().toUpperCase();
    if (!clean) {
      setTrackedOrder(null);
      return;
    }

    setChecking(true);
    let settled = false;
    const unsub = websiteRepository.subscribeToOnlineOrderByCode(restaurantId, clean, (found) => {
      setTrackedOrder(found);
      if (found) {
        setNotFoundMsg(null);
        settled = true;
        setChecking(false);
      }
    });

    // Ensure one-shot fallback lookup resolves if not in local cache
    websiteRepository
      .getOnlineOrderByCode(restaurantId, clean)
      .then((found) => {
        if (found) {
          setTrackedOrder(found);
          setNotFoundMsg(null);
        } else if (!settled) {
          setNotFoundMsg(`No online order found for code "${clean}". Please verify the ONL-XXXXXX code.`);
        }
      })
      .finally(() => setChecking(false));

    return () => unsub();
  }, [restaurantId, activeCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchCode.trim().toUpperCase();
    setNotFoundMsg(null);
    if (!clean) {
      setNotFoundMsg('Enter your online order code (e.g. ONL-7X2K9P).');
      return;
    }
    setActiveCode(clean);
  };

  const handleCopyCode = (code: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => {});
    }
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const activeStepIndex = trackedOrder
    ? PROGRESS_STEPS.findIndex((s) => s.status === trackedOrder.status)
    : -1;

  return (
    <section
      id="track-order"
      className="py-16 lg:py-20"
      style={{ borderBottom: `1px solid ${borderColor}` }}
    >
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div>
            <p
              className="text-xs font-semibold tracking-widest uppercase mb-2"
              style={{ color: primaryColor }}
            >
              Real-Time Order Code Tracking
            </p>
            <h2
              className="text-3xl sm:text-4xl font-semibold tracking-tight"
              style={{ color: textColor, fontFamily: headingFont }}
            >
              Track Your Online Order
            </h2>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: mutedTextColor }}>
              Every online order generates a unique tracking code (<span className="font-mono">ONL-XXXXXX</span>). Enter your code below to follow live kitchen &amp; payment updates.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenOnlineOrder}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white shrink-0 self-start md:self-auto ${buttonRadiusClass}`}
            style={{ backgroundColor: primaryColor }}
          >
            <ShoppingBag className="w-4 h-4" />
            <span>Place New Online Order</span>
          </button>
        </div>

        <div
          className="p-6 sm:p-8 rounded-xl space-y-6"
          style={{
            backgroundColor: surfaceColor,
            border: `1px solid ${borderColor}`,
          }}
        >
          {/* Search Bar */}
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: mutedTextColor }}
              />
              <input
                type="text"
                value={searchCode}
                onChange={(e) => setSearchCode(e.target.value.toUpperCase())}
                placeholder="Enter order code (e.g. ONL-7X2K9P)"
                aria-label="Online order tracking code"
                className="w-full pl-10 pr-4 py-2.5 text-sm font-mono uppercase rounded-lg focus:outline-none"
                style={{
                  backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                  border: `1px solid ${borderColor}`,
                  color: textColor,
                }}
              />
            </div>
            <button
              type="submit"
              disabled={checking}
              className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white ${buttonRadiusClass}`}
              style={{ backgroundColor: primaryColor }}
            >
              <Search className="w-4 h-4" />
              <span>{checking ? 'Checking...' : 'Track Order'}</span>
            </button>
          </form>

          {/* Recent Codes Placed on This Device */}
          {recentCodes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span style={{ color: mutedTextColor }}>Your recent codes:</span>
              {recentCodes.map((code) => {
                const selected = activeCode.toUpperCase() === code.toUpperCase();
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setSearchCode(code);
                      setActiveCode(code);
                      setNotFoundMsg(null);
                    }}
                    className="px-2.5 py-1 rounded-md font-mono font-semibold text-[11px] transition-colors"
                    style={{
                      backgroundColor: selected
                        ? primaryColor
                        : isDark
                        ? '#12100E'
                        : '#FAF8F5',
                      color: selected ? '#FFFFFF' : textColor,
                      border: `1px solid ${selected ? primaryColor : borderColor}`,
                    }}
                  >
                    {code}
                  </button>
                );
              })}
            </div>
          )}

          {notFoundMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {notFoundMsg}
            </div>
          )}

          {/* Tracked Live Result */}
          {trackedOrder && (
            <div className="pt-5 space-y-6" style={{ borderTop: `1px solid ${borderColor}` }}>
              {/* Top Code + Status Banner */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span
                      className="text-xl font-mono font-bold tracking-wide"
                      style={{ color: textColor }}
                    >
                      {trackedOrder.orderCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyCode(trackedOrder.orderCode)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold"
                      style={{
                        border: `1px solid ${borderColor}`,
                        color: textColor,
                      }}
                    >
                      {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                    </button>
                  </div>
                  <p className="text-xs mt-1 flex items-center gap-1.5" style={{ color: mutedTextColor }}>
                    <Clock className="w-3.5 h-3.5" />
                    <span>Placed {formatDateTime(trackedOrder.createdAt)}</span>
                  </p>
                </div>

                <div className="text-right">
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold"
                    style={{
                      backgroundColor:
                        trackedOrder.status === 'CANCELLED'
                          ? '#FEE2E2'
                          : trackedOrder.status === 'COMPLETED'
                          ? '#DCFCE7'
                          : '#FEF3C7',
                      color:
                        trackedOrder.status === 'CANCELLED'
                          ? '#991B1B'
                          : trackedOrder.status === 'COMPLETED'
                          ? '#166534'
                          : '#92400E',
                    }}
                  >
                    {trackedOrder.status === 'CANCELLED' ? (
                      <XCircle className="w-3.5 h-3.5" />
                    ) : trackedOrder.status === 'PREPARING' ? (
                      <ChefHat className="w-3.5 h-3.5" />
                    ) : trackedOrder.status === 'OUT_FOR_DELIVERY' ? (
                      <Truck className="w-3.5 h-3.5" />
                    ) : (
                      <PackageCheck className="w-3.5 h-3.5" />
                    )}
                    <span>{trackedOrder.status.replace(/_/g, ' ')}</span>
                  </span>
                </div>
              </div>

              {/* Live Stepper */}
              {trackedOrder.status !== 'CANCELLED' ? (
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                  {PROGRESS_STEPS.map((st, idx) => {
                    const completed = activeStepIndex >= idx;
                    const current = activeStepIndex === idx;
                    const stepLabel =
                      trackedOrder.fulfillmentType === 'PICKUP' && st.pickupLabel
                        ? st.pickupLabel
                        : st.label;

                    return (
                      <div
                        key={st.status}
                        className="p-3 rounded-lg text-xs transition-all"
                        style={{
                          backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                          border: `1px solid ${current ? primaryColor : borderColor}`,
                          opacity: completed ? 1 : 0.55,
                        }}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span
                            className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                            style={{
                              backgroundColor: completed ? primaryColor : borderColor,
                              color: completed ? '#FFFFFF' : textColor,
                            }}
                          >
                            {completed ? <Check className="w-3 h-3" /> : idx + 1}
                          </span>
                          <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: mutedTextColor }}>
                            Step {idx + 1}
                          </span>
                        </div>
                        <p className="font-semibold leading-snug" style={{ color: textColor }}>
                          {stepLabel}
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
                  This order was cancelled. {trackedOrder.staffNote ? `Note: ${trackedOrder.staffNote}` : ''}
                </div>
              )}

              {/* Payment & Order Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div
                  className="p-4 rounded-lg space-y-2"
                  style={{
                    backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                    border: `1px solid ${borderColor}`,
                  }}
                >
                  <p className="font-semibold flex items-center gap-1.5" style={{ color: textColor }}>
                    <CreditCard className="w-4 h-4" style={{ color: primaryColor }} />
                    <span>Payment Information</span>
                  </p>
                  <div className="flex justify-between" style={{ color: mutedTextColor }}>
                    <span>Method &amp; UTR Ref</span>
                    <span className="font-mono font-semibold" style={{ color: textColor }}>
                      {trackedOrder.paymentMethod} · {trackedOrder.paymentReference}
                    </span>
                  </div>
                  <div className="flex justify-between" style={{ color: mutedTextColor }}>
                    <span>Payment Status</span>
                    <span className="font-semibold text-emerald-700">
                      {trackedOrder.paymentStatus === 'VERIFIED_PAID'
                        ? 'Verified Paid'
                        : trackedOrder.paymentStatus.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t font-bold text-sm" style={{ borderColor, color: textColor }}>
                    <span>Total Amount</span>
                    <span style={{ color: primaryColor }}>{formatCurrency(trackedOrder.totalAmount)}</span>
                  </div>
                </div>

                <div
                  className="p-4 rounded-lg space-y-2"
                  style={{
                    backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                    border: `1px solid ${borderColor}`,
                  }}
                >
                  <p className="font-semibold flex items-center gap-1.5" style={{ color: textColor }}>
                    <MapPin className="w-4 h-4" style={{ color: primaryColor }} />
                    <span>
                      {trackedOrder.fulfillmentType === 'PICKUP' ? 'Self Pickup Details' : 'Delivery Details'}
                    </span>
                  </p>
                  <p className="font-medium" style={{ color: textColor }}>
                    {trackedOrder.customerName} ({trackedOrder.mobileNumber})
                  </p>
                  <p style={{ color: mutedTextColor }}>
                    {trackedOrder.deliveryAddress}
                    {trackedOrder.landmark ? ` (${trackedOrder.landmark})` : ''}
                    {trackedOrder.fulfillmentType === 'DELIVERY' ? `, ${trackedOrder.city} - ${trackedOrder.pincode}` : ''}
                  </p>
                  <p className="pt-1 border-t" style={{ borderColor, color: textColor }}>
                    {trackedOrder.items.map((it) => `${it.quantity}× ${it.name}`).join(', ')}
                  </p>
                </div>
              </div>

              {trackedOrder.staffNote && (
                <div
                  className="p-3.5 rounded-lg text-xs flex items-center gap-2"
                  style={{
                    backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                    border: `1px solid ${borderColor}`,
                    color: textColor,
                  }}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                  <span>
                    <strong>Counter / Kitchen Update:</strong> {trackedOrder.staffNote}
                  </span>
                </div>
              )}

              {(trackedOrder.status === 'COMPLETED' ||
                trackedOrder.paymentStatus === 'VERIFIED_PAID') && (
                <PostOrderStampAndReviewCard
                  orderId={trackedOrder.orderId}
                  orderNumber={trackedOrder.orderCode}
                  restaurantId={trackedOrder.restaurantId || restaurantId}
                  totalAmount={trackedOrder.totalAmount}
                  initialPhone={trackedOrder.mobileNumber}
                  initialName={trackedOrder.customerName}
                  isDark={isDark}
                  primaryColor={primaryColor}
                  surfaceColor={surfaceColor}
                  borderColor={borderColor}
                  textColor={textColor}
                  mutedTextColor={mutedTextColor}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
