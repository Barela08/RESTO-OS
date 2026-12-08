import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  Printer,
  QrCode,
  Search,
  ShoppingBag,
  Smartphone,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { MenuCategory, MenuItem, PromoCoupon } from '../../types';
import {
  OnlineOrder,
  OnlineOrderFulfillmentType,
  OnlineOrderItem,
  OnlinePaymentMethod,
  RestaurantWebsiteContent,
} from '../../types/website';
import { dbAdapter } from '../../services/databaseAdapter';
import { couponService } from '../../services/couponService';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { QRService } from '../../services/qrService';
import { PDFInvoiceService } from '../../services/pdfService';
import {
  buildOnlineUpiUri,
  calculateOnlineOrderTotals,
  validateOnlineOrderAddress,
  validateOnlinePaymentInput,
} from '../../services/onlineOrderLogic';
import { formatCurrency } from '../../utils/currency';
import { VegNonVegBadge } from '../../components/ui/Badge';
import { DishImage } from '../../components/ui/DishImage';
import { ThermalReceiptMachine } from '../../components/common/ThermalReceiptMachine';

type OnlineStep = 'MENU' | 'PAYMENT' | 'ADDRESS' | 'CONFIRMED' | 'TRACK';

interface OnlineOrderDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  restaurantId: string;
  content: RestaurantWebsiteContent;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  primaryColor: string;
  headingFont: string;
  buttonRadiusClass: string;
  onOrderPlaced?: (order: OnlineOrder) => void;
  onTrackOrderOnPage?: (orderCode: string) => void;
}

export const OnlineOrderDrawer: React.FC<OnlineOrderDrawerProps> = ({
  isOpen,
  onClose,
  restaurantId,
  content,
  categories,
  menuItems,
  primaryColor,
  headingFont,
  buttonRadiusClass,
  onOrderPlaced,
  onTrackOrderOnPage,
}) => {
  const settings = dbAdapter.getSettings();
  const paymentSettings = dbAdapter.getPaymentSettings();
  const cgstRate = settings.cgst_rate ?? 2.5;
  const sgstRate = settings.sgst_rate ?? 2.5;
  const merchantUpiId =
    paymentSettings.upi_id?.trim() ||
    `${content.restaurantName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'restaurant'}@upi`;

  const [step, setStep] = useState<OnlineStep>('MENU');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dietFilter, setDietFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');

  // Dedicated compact online cart (independent from dine-in table cart)
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  // Fulfillment & Payment Step state
  const [fulfillmentType, setFulfillmentType] = useState<OnlineOrderFulfillmentType>('DELIVERY');
  const [paymentMethod, setPaymentMethod] = useState<OnlinePaymentMethod>('UPI_QR');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Promo Coupon state
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<PromoCoupon | null>(null);
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [couponStatusMsg, setCouponStatusMsg] = useState<string | null>(null);
  const [applyingCoupon, setApplyingCoupon] = useState(false);

  // Delivery Address Step state
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [landmark, setLandmark] = useState('');
  const [city, setCity] = useState(content.city || '');
  const [pincode, setPincode] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<OnlineOrder | null>(null);

  // Track existing online order state
  const [trackCode, setTrackCode] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackedOrder, setTrackedOrder] = useState<OnlineOrder | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [recentOrderCodes, setRecentOrderCodes] = useState<string[]>(() =>
    websiteRepository.getMyRecentOnlineOrderCodes()
  );

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    setRecentOrderCodes(websiteRepository.getMyRecentOnlineOrderCodes());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Live subscription when tracking an order code inside drawer
  useEffect(() => {
    if (!isOpen || step !== 'TRACK' || !trackCode.trim()) return;
    return websiteRepository.subscribeToOnlineOrderByCode(restaurantId, trackCode.trim(), (found) => {
      if (found) {
        setTrackedOrder(found);
        setTrackError(null);
      }
    });
  }, [isOpen, step, restaurantId, trackCode]);

  const orderItems: OnlineOrderItem[] = useMemo(() => {
    const result: OnlineOrderItem[] = [];
    Object.entries(quantities).forEach(([id, qty]) => {
      if (qty <= 0) return;
      const item = menuItems.find((m) => m.id === id);
      if (!item || !item.is_available) return;
      result.push({
        menuItemId: item.id,
        name: item.name,
        isVeg: item.is_veg,
        quantity: qty,
        unitPrice: item.base_price,
        totalPrice: Math.round(item.base_price * qty * 100) / 100,
      });
    });
    return result;
  }, [quantities, menuItems]);

  const totals = useMemo(
    () => calculateOnlineOrderTotals(orderItems, cgstRate, sgstRate, fulfillmentType),
    [orderItems, cgstRate, sgstRate, fulfillmentType]
  );

  const safeCouponDiscount = useMemo(
    () => Math.max(0, Math.min(couponDiscount, Math.max(0, totals.totalAmount - 1))),
    [couponDiscount, totals.totalAmount]
  );

  const payableTotalAmount = useMemo(
    () => Math.round((totals.totalAmount - safeCouponDiscount) * 100) / 100,
    [totals.totalAmount, safeCouponDiscount]
  );

  const upiUri = useMemo(
    () =>
      buildOnlineUpiUri({
        upiId: merchantUpiId,
        merchantName: content.restaurantName,
        amount: payableTotalAmount,
        orderNote: `${content.restaurantName} Online Order`,
      }),
    [merchantUpiId, content.restaurantName, payableTotalAmount]
  );

  // Generate real scannable UPI QR whenever entering Payment step or amount changes
  useEffect(() => {
    let active = true;
    if (!isOpen || step !== 'PAYMENT' || !upiUri || payableTotalAmount <= 0) {
      return;
    }
    QRService.generateQRAssets(upiUri, { width: 280 })
      .then((res) => {
        if (active && res.ok && res.pngDataUrl) {
          setUpiQrDataUrl(res.pngDataUrl);
        }
      })
      .catch(() => {
        if (active) setUpiQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [isOpen, step, upiUri, payableTotalAmount]);

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategory !== 'all' && item.category_id !== selectedCategory) return false;
      if (dietFilter === 'VEG' && !item.is_veg) return false;
      if (dietFilter === 'NON_VEG' && item.is_veg) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          (item.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menuItems, selectedCategory, dietFilter, searchQuery]);

  if (!isOpen) return null;

  const updateQty = (item: MenuItem, delta: number) => {
    if (!item.is_available && delta > 0) return;
    setQuantities((prev) => {
      const nextQty = Math.max(0, (prev[item.id] || 0) + delta);
      const copy = { ...prev };
      if (nextQty === 0) delete copy[item.id];
      else copy[item.id] = nextQty;
      return copy;
    });
  };

  const handleCopy = (key: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleProceedToPayment = () => {
    setErrorMsg(null);
    if (orderItems.length === 0) {
      setErrorMsg('Please add at least one dish to continue.');
      return;
    }
    setStep('PAYMENT');
  };

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = couponInput.trim().toUpperCase();
    if (!clean) {
      setCouponStatusMsg('Enter a promo coupon code.');
      return;
    }
    setApplyingCoupon(true);
    try {
      const res = await couponService.validateAndLookupCouponAsync(
        restaurantId,
        clean,
        totals.subtotal
      );
      if (res.valid && res.coupon) {
        setAppliedCoupon(res.coupon);
        setCouponDiscount(res.discountAmount);
        setCouponStatusMsg(res.message);
      } else {
        setAppliedCoupon(null);
        setCouponDiscount(0);
        setCouponStatusMsg(res.message);
      }
    } catch {
      setAppliedCoupon(null);
      setCouponDiscount(0);
      setCouponStatusMsg('Unable to validate coupon right now.');
    } finally {
      setApplyingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponDiscount(0);
    setCouponInput('');
    setCouponStatusMsg(null);
  };

  const handleProceedToAddress = () => {
    setErrorMsg(null);
    const check = validateOnlinePaymentInput({
      paymentMethod,
      paymentReference,
      paymentConfirmed,
      totalAmount: payableTotalAmount,
    });
    if (!check.valid) {
      setErrorMsg(check.errors[0]);
      return;
    }
    setStep('ADDRESS');
  };

  const handlePlaceOnlineOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const addrCheck = validateOnlineOrderAddress({
      fullName,
      mobileNumber,
      fulfillmentType,
      addressLine1,
      landmark,
      city,
      pincode,
      deliveryNotes,
    });
    if (!addrCheck.valid) {
      setErrorMsg(addrCheck.errors[0]);
      return;
    }

    setSubmitting(true);
    try {
      let validatedDiscount = safeCouponDiscount;
      let validatedCoupon = appliedCoupon;
      if (appliedCoupon) {
        const recheck = await couponService.validateAndLookupCouponAsync(
          restaurantId,
          appliedCoupon.code,
          totals.subtotal
        );
        if (!recheck.valid) {
          setAppliedCoupon(null);
          setCouponDiscount(0);
          setCouponStatusMsg(recheck.message);
          setErrorMsg(recheck.message);
          setSubmitting(false);
          return;
        }
        validatedDiscount = recheck.discountAmount;
        validatedCoupon = recheck.coupon || appliedCoupon;
      }

      const created = await websiteRepository.createOnlineOrder({
        restaurantId,
        items: orderItems,
        paymentMethod,
        paymentReference,
        paymentConfirmed,
        cgstRate,
        sgstRate,
        couponCode: validatedCoupon?.code,
        discountAmount: validatedDiscount,
        address: {
          fullName,
          mobileNumber,
          fulfillmentType,
          addressLine1,
          landmark,
          city,
          pincode,
          deliveryNotes,
        },
      });
      if (validatedCoupon) {
        await couponService.incrementCouponUsageAsync(restaurantId, validatedCoupon.id).catch(() => {});
      }
      setPlacedOrder(created);
      setTrackCode(created.orderCode);
      setTrackedOrder(created);
      setRecentOrderCodes(websiteRepository.getMyRecentOnlineOrderCodes());
      if (onOrderPlaced) {
        onOrderPlaced(created);
      }
      setQuantities({});
      setAppliedCoupon(null);
      setCouponDiscount(0);
      setCouponInput('');
      setCouponStatusMsg(null);
      setPaymentReference('');
      setPaymentConfirmed(false);
      setStep('CONFIRMED');
    } catch (err: unknown) {
      setErrorMsg((err as Error).message || 'Could not place online order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError(null);
    if (!trackCode.trim()) {
      setTrackError('Enter your online order code (e.g. ONL-7X2K9P).');
      return;
    }
    setTrackLoading(true);
    try {
      const found = await websiteRepository.getOnlineOrderByCode(restaurantId, trackCode.trim());
      if (!found) {
        setTrackedOrder(null);
        setTrackError('No online order found matching that code.');
      } else {
        setTrackedOrder(found);
      }
    } catch {
      setTrackError('Unable to check order status right now.');
    } finally {
      setTrackLoading(false);
    }
  };

  const resetForNewOrder = () => {
    setPlacedOrder(null);
    setErrorMsg(null);
    setStep('MENU');
  };

  const stepsMeta: { key: OnlineStep; num: number; label: string }[] = [
    { key: 'MENU', num: 1, label: 'Select Dishes' },
    { key: 'PAYMENT', num: 2, label: 'Online Payment' },
    { key: 'ADDRESS', num: 3, label: 'Address & Order' },
  ];

  const activeStepIdx = stepsMeta.findIndex((s) => s.key === step);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-stone-950/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Online Food Order"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-xl bg-[#FAF8F5] text-stone-900 h-[100dvh] flex flex-col shadow-2xl overflow-hidden">
        {/* Drawer Header */}
        <div className="px-3.5 sm:px-5 py-3 sm:py-4 bg-white border-b border-stone-200 flex items-center justify-between gap-2.5 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
              <h2
                className="text-base sm:text-lg font-semibold truncate text-stone-900"
                style={{ fontFamily: headingFont }}
              >
                Order Online · {content.restaurantName}
              </h2>
            </div>
            <p className="text-[11px] text-stone-500 mt-0.5 truncate">
              Compact menu · Pay online · Enter address · Instant dispatch
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep(step === 'TRACK' ? 'MENU' : 'TRACK');
              }}
              className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md border border-stone-200 text-stone-700 hover:bg-stone-100 whitespace-nowrap"
            >
              {step === 'TRACK' ? 'Back to Menu' : 'Track Order'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close online order menu"
              className="p-1.5 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 3-Step Progress Strip (Menu -> Online Payment -> Address & Place Order) */}
        {step !== 'CONFIRMED' && step !== 'TRACK' && (
          <div className="px-3.5 sm:px-5 py-2 sm:py-2.5 bg-stone-100/90 border-b border-stone-200 flex items-center justify-between gap-1.5 sm:gap-2 shrink-0">
            {stepsMeta.map((s, idx) => {
              const isCurrent = step === s.key;
              const isDone = activeStepIdx > idx;
              const shortLabel = s.key === 'MENU' ? 'Dishes' : s.key === 'PAYMENT' ? 'Payment' : 'Address';
              return (
                <div key={s.key} className="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs min-w-0">
                  <span
                    className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                    style={{
                      backgroundColor: isCurrent || isDone ? primaryColor : '#E7E5E4',
                      color: isCurrent || isDone ? '#FFFFFF' : '#57534E',
                    }}
                  >
                    {isDone ? <Check className="w-3 h-3" /> : s.num}
                  </span>
                  <span
                    className={`font-semibold truncate ${
                      isCurrent ? 'text-stone-900' : 'text-stone-500'
                    }`}
                  >
                    <span className="sm:hidden">{shortLabel}</span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Error Banner */}
        {errorMsg && (
          <div
            role="alert"
            className="mx-5 mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center justify-between gap-2 shrink-0"
          >
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="text-red-500 hover:text-red-800">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ============================================================== */}
        {/* STEP 1: COMPACT FAST MENU                                      */}
        {/* ============================================================== */}
        {step === 'MENU' && (
          <>
            <div className="px-3.5 sm:px-5 pt-3 pb-2 bg-white border-b border-stone-200 space-y-2.5 shrink-0">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search dishes..."
                    className="w-full pl-8 pr-8 py-2 text-xs rounded-lg border border-stone-200 bg-stone-50 focus:outline-none focus:border-stone-400"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-stone-400 hover:text-stone-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="inline-flex p-0.5 rounded-lg border border-stone-200 bg-stone-50 self-start sm:self-auto">
                  {(['ALL', 'VEG', 'NON_VEG'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDietFilter(d)}
                      className="px-3 py-1.5 sm:py-1 text-[11px] font-semibold rounded-md transition-colors"
                      style={{
                        backgroundColor: dietFilter === d ? primaryColor : 'transparent',
                        color: dietFilter === d ? '#FFFFFF' : '#57534E',
                      }}
                    >
                      {d === 'ALL' ? 'All' : d === 'VEG' ? 'Veg' : 'Non-Veg'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className="px-3 py-1.5 sm:py-1 rounded-md text-[11px] font-semibold whitespace-nowrap border"
                  style={{
                    backgroundColor: selectedCategory === 'all' ? primaryColor : '#FFFFFF',
                    color: selectedCategory === 'all' ? '#FFFFFF' : '#44403C',
                    borderColor: selectedCategory === 'all' ? primaryColor : '#E7E5E4',
                  }}
                >
                  All ({menuItems.length})
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className="px-3 py-1.5 sm:py-1 rounded-md text-[11px] font-semibold whitespace-nowrap border"
                    style={{
                      backgroundColor: selectedCategory === cat.id ? primaryColor : '#FFFFFF',
                      color: selectedCategory === cat.id ? '#FFFFFF' : '#44403C',
                      borderColor: selectedCategory === cat.id ? primaryColor : '#E7E5E4',
                    }}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Compact Scrollable Dish List */}
            <div className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-3 space-y-2.5">
              {filteredMenu.length === 0 ? (
                <div className="py-12 text-center text-xs text-stone-500">
                  No dishes match your filter.
                </div>
              ) : (
                filteredMenu.map((item) => {
                  const qty = quantities[item.id] || 0;
                  const unavailable = !item.is_available;
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl bg-white border border-stone-200 flex items-center gap-3 ${
                        unavailable ? 'opacity-60' : ''
                      }`}
                    >
                      <DishImage
                        src={item.image_url}
                        alt={item.name}
                        loading="lazy"
                        className={`w-16 h-16 sm:w-14 sm:h-14 rounded-lg object-cover shrink-0 ${
                          unavailable ? 'grayscale' : ''
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <VegNonVegBadge isVeg={item.is_veg} />
                          <h3 className="text-sm font-semibold text-stone-900 truncate">
                            {item.name}
                          </h3>
                        </div>
                        {item.description && (
                          <p className="text-[11px] text-stone-500 line-clamp-1 mt-0.5">
                            {item.description}
                          </p>
                        )}
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs font-bold text-stone-900 tabular-nums">
                            {formatCurrency(item.base_price)}
                          </span>
                          {unavailable && (
                            <span className="text-[10px] font-semibold text-red-600">
                              Out of Stock
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {unavailable ? (
                          <span className="text-[11px] text-stone-400 font-medium">Unavailable</span>
                        ) : qty > 0 ? (
                          <div className="inline-flex items-center gap-1.5 border border-stone-300 rounded-lg p-1 bg-stone-50">
                            <button
                              type="button"
                              onClick={() => updateQty(item, -1)}
                              aria-label={`Remove one ${item.name}`}
                              className="w-8 h-8 flex items-center justify-center rounded-md bg-white border border-stone-200 hover:bg-stone-100 active:scale-95"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-xs font-bold tabular-nums min-w-[18px] text-center">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateQty(item, 1)}
                              aria-label={`Add one more ${item.name}`}
                              className="w-8 h-8 flex items-center justify-center rounded-md text-white active:scale-95"
                              style={{ backgroundColor: primaryColor }}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => updateQty(item, 1)}
                            className={`inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 active:scale-95 ${buttonRadiusClass}`}
                            style={{ backgroundColor: primaryColor }}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Sticky Bottom Bar */}
            <div className="px-3.5 sm:px-5 py-3.5 bg-white border-t border-stone-200 flex items-center justify-between gap-3 shrink-0">
              <div>
                <p className="text-xs text-stone-500">
                  {totals.itemCount} {totals.itemCount === 1 ? 'dish' : 'dishes'} selected
                </p>
                <p className="text-base font-bold text-stone-900 tabular-nums">
                  {formatCurrency(totals.subtotal)}
                  <span className="text-[11px] font-normal text-stone-500 ml-1">+ GST</span>
                </p>
              </div>
              <button
                type="button"
                disabled={totals.itemCount === 0}
                onClick={handleProceedToPayment}
                className={`inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 text-xs sm:text-sm font-semibold text-white disabled:opacity-45 hover:opacity-95 ${buttonRadiusClass}`}
                style={{ backgroundColor: primaryColor }}
              >
                <span>Next: Online Payment</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {/* ============================================================== */}
        {/* STEP 2: ONLINE PAYMENT (UPI QR / APPS / CARD REFERENCE)        */}
        {/* ============================================================== */}
        {step === 'PAYMENT' && (
          <>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Fulfillment Choice (affects delivery fee accurately before paying) */}
              <div className="bg-white border border-stone-200 rounded-lg p-4 space-y-2.5">
                <p className="text-xs font-semibold text-stone-800">Order Mode</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setFulfillmentType('DELIVERY')}
                    className="p-2.5 rounded-lg border text-left flex items-center gap-2.5 transition-colors"
                    style={{
                      borderColor: fulfillmentType === 'DELIVERY' ? primaryColor : '#E7E5E4',
                      backgroundColor: fulfillmentType === 'DELIVERY' ? '#FFF7F2' : '#FFFFFF',
                    }}
                  >
                    <Truck className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                    <div>
                      <p className="text-xs font-semibold text-stone-900">Home Delivery</p>
                      <p className="text-[10px] text-stone-500">
                        {totals.subtotal >= 600 ? 'Free above ₹600' : '₹40 delivery fee'}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFulfillmentType('PICKUP')}
                    className="p-2.5 rounded-lg border text-left flex items-center gap-2.5 transition-colors"
                    style={{
                      borderColor: fulfillmentType === 'PICKUP' ? primaryColor : '#E7E5E4',
                      backgroundColor: fulfillmentType === 'PICKUP' ? '#FFF7F2' : '#FFFFFF',
                    }}
                  >
                    <Store className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                    <div>
                      <p className="text-xs font-semibold text-stone-900">Self Pickup</p>
                      <p className="text-[10px] text-stone-500">Zero delivery fee</p>
                    </div>
                  </button>
                </div>
              </div>

              {/* Bill Summary */}
              <div className="bg-white border border-stone-200 rounded-lg p-4 space-y-2 text-xs">
                <p className="font-semibold text-stone-900 pb-1.5 border-b border-stone-100">
                  Bill Summary ({totals.itemCount} {totals.itemCount === 1 ? 'item' : 'items'})
                </p>
                <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                  {orderItems.map((it) => (
                    <div key={it.menuItemId} className="flex justify-between text-stone-600">
                      <span>
                        {it.quantity}× {it.name}
                      </span>
                      <span className="tabular-nums font-medium">{formatCurrency(it.totalPrice)}</span>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-stone-100 space-y-1 text-stone-600">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{formatCurrency(totals.subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>GST ({cgstRate + sgstRate}%)</span>
                    <span className="tabular-nums">
                      {formatCurrency(totals.cgstAmount + totals.sgstAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Delivery Fee</span>
                    <span className="tabular-nums">
                      {totals.deliveryFee === 0 ? 'FREE' : formatCurrency(totals.deliveryFee)}
                    </span>
                  </div>
                  {safeCouponDiscount > 0 && appliedCoupon && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>Coupon Discount ({appliedCoupon.code})</span>
                      <span className="tabular-nums">-{formatCurrency(safeCouponDiscount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-stone-200 text-sm font-bold text-stone-900">
                    <span>Total Payable Online</span>
                    <span className="tabular-nums" style={{ color: primaryColor }}>
                      {formatCurrency(payableTotalAmount)}
                    </span>
                  </div>
                </div>

                {/* Promo Coupon Code Form */}
                <form onSubmit={handleApplyCoupon} className="pt-2.5 border-t border-stone-100 space-y-1.5">
                  <label className="block text-[11px] font-semibold text-stone-700">
                    Have a Promo Coupon?
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Enter coupon code"
                      disabled={Boolean(appliedCoupon)}
                      className="flex-1 px-3 py-1.5 text-xs font-mono uppercase rounded-md border border-stone-300 bg-stone-50 text-stone-900 focus:outline-none focus:border-stone-500 disabled:opacity-70"
                    />
                    {appliedCoupon ? (
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        className="px-3 py-1.5 text-xs font-semibold rounded-md border border-stone-300 text-stone-700 hover:bg-stone-100"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={applyingCoupon}
                        className="px-3.5 py-1.5 text-xs font-semibold rounded-md text-white transition-opacity disabled:opacity-60"
                        style={{ backgroundColor: primaryColor }}
                      >
                        {applyingCoupon ? '...' : 'Apply'}
                      </button>
                    )}
                  </div>
                  {couponStatusMsg && (
                    <p
                      className={`text-[11px] font-medium ${
                        safeCouponDiscount > 0 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {couponStatusMsg}
                    </p>
                  )}
                </form>
              </div>

              {/* Payment Method Tabs */}
              <div className="bg-white border border-stone-200 rounded-lg p-4 space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { key: 'UPI_QR', label: 'UPI QR', icon: QrCode },
                      { key: 'UPI_APP', label: 'UPI Apps', icon: Smartphone },
                      { key: 'CARD_ONLINE', label: 'Card / Bank', icon: CreditCard },
                    ] as const
                  ).map(({ key, label, icon: Icon }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPaymentMethod(key)}
                      className="py-2 px-2 rounded-lg border text-xs font-semibold flex flex-col items-center gap-1"
                      style={{
                        borderColor: paymentMethod === key ? primaryColor : '#E7E5E4',
                        backgroundColor: paymentMethod === key ? primaryColor : '#FFFFFF',
                        color: paymentMethod === key ? '#FFFFFF' : '#44403C',
                      }}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {/* Live UPI QR & Details */}
                <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200 flex flex-col sm:flex-row items-center gap-4">
                  {upiQrDataUrl ? (
                    <img
                      src={upiQrDataUrl}
                      alt="Restaurant UPI Payment QR Code"
                      className="w-36 h-36 rounded-md border border-stone-200 bg-white p-1.5 shrink-0"
                    />
                  ) : (
                    <div className="w-36 h-36 rounded-md border border-stone-200 bg-white flex items-center justify-center text-[11px] text-stone-400 shrink-0">
                      Generating QR...
                    </div>
                  )}

                  <div className="space-y-2 text-xs flex-1 text-center sm:text-left">
                    <p className="font-semibold text-stone-900">
                      Scan & Pay {formatCurrency(payableTotalAmount)}
                    </p>
                    <p className="text-stone-600">
                      Pay directly to <strong>{content.restaurantName}</strong> using GPay, PhonePe, Paytm, or any UPI app.
                    </p>
                    <div className="flex items-center justify-center sm:justify-start gap-2">
                      <code className="px-2 py-1 rounded bg-white border border-stone-200 text-[11px] font-mono text-stone-800">
                        {merchantUpiId}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy('upi', merchantUpiId)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-stone-200 bg-white hover:bg-stone-100"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedKey === 'upi' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    {upiUri && (
                      <a
                        href={upiUri}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold underline"
                        style={{ color: primaryColor }}
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Open in UPI App</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* UTR / Transaction ID Input */}
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="online-pay-ref"
                      className="block text-xs font-semibold text-stone-800 mb-1"
                    >
                      UPI UTR / Payment Transaction Reference ID *
                    </label>
                    <input
                      id="online-pay-ref"
                      type="text"
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="e.g. UTR432198765412"
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                    />
                    <p className="text-[11px] text-stone-500 mt-1">
                      Enter the 12-digit UTR or transaction reference from your payment receipt so staff can verify it instantly.
                    </p>
                  </div>

                  <label className="flex items-start gap-2.5 text-xs text-stone-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={paymentConfirmed}
                      onChange={(e) => setPaymentConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-stone-300"
                    />
                    <span>
                      I have completed the online payment of{' '}
                      <strong>{formatCurrency(payableTotalAmount)}</strong> and entered the valid transaction reference above.
                    </span>
                  </label>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-white border-t border-stone-200 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep('MENU');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-stone-300 rounded-lg text-stone-700 hover:bg-stone-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Edit Dishes</span>
              </button>
              <button
                type="button"
                onClick={handleProceedToAddress}
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white hover:opacity-95 ${buttonRadiusClass}`}
                style={{ backgroundColor: primaryColor }}
              >
                <span>Next: Delivery Address</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}

        {/* ============================================================== */}
        {/* STEP 3: DELIVERY ADDRESS & FINAL PLACE ORDER                   */}
        {/* ============================================================== */}
        {step === 'ADDRESS' && (
          <form onSubmit={handlePlaceOnlineOrder} className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Payment Verified Pill */}
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Online Payment Ref: <strong className="font-mono">{paymentReference.trim().toUpperCase()}</strong>
                  </span>
                </div>
                <strong className="text-emerald-900 tabular-nums">
                  {formatCurrency(payableTotalAmount)}
                </strong>
              </div>

              <div className="bg-white border border-stone-200 rounded-lg p-4 space-y-3.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                  <MapPin className="w-4 h-4" style={{ color: primaryColor }} />
                  <span>
                    {fulfillmentType === 'PICKUP'
                      ? 'Contact Details for Self Pickup'
                      : 'Delivery Address & Contact Details'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="onl-name" className="block text-xs font-semibold text-stone-700 mb-1">
                      Full Name *
                    </label>
                    <input
                      id="onl-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="onl-mobile" className="block text-xs font-semibold text-stone-700 mb-1">
                      Mobile Number *
                    </label>
                    <input
                      id="onl-mobile"
                      type="tel"
                      required
                      value={mobileNumber}
                      onChange={(e) => setMobileNumber(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                    />
                  </div>
                </div>

                {fulfillmentType === 'DELIVERY' ? (
                  <>
                    <div>
                      <label htmlFor="onl-addr" className="block text-xs font-semibold text-stone-700 mb-1">
                        House / Flat No., Building & Street Address *
                      </label>
                      <textarea
                        id="onl-addr"
                        required
                        rows={2}
                        value={addressLine1}
                        onChange={(e) => setAddressLine1(e.target.value)}
                        placeholder="e.g. Flat 402, Green Park Residency, MG Road"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500 resize-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="onl-landmark" className="block text-xs font-semibold text-stone-700 mb-1">
                          Landmark
                        </label>
                        <input
                          id="onl-landmark"
                          type="text"
                          value={landmark}
                          onChange={(e) => setLandmark(e.target.value)}
                          placeholder="Near Metro / Mall"
                          className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                        />
                      </div>
                      <div>
                        <label htmlFor="onl-city" className="block text-xs font-semibold text-stone-700 mb-1">
                          City *
                        </label>
                        <input
                          id="onl-city"
                          type="text"
                          required
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          placeholder="City"
                          className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                        />
                      </div>
                      <div>
                        <label htmlFor="onl-pin" className="block text-xs font-semibold text-stone-700 mb-1">
                          Pincode *
                        </label>
                        <input
                          id="onl-pin"
                          type="text"
                          required
                          value={pincode}
                          onChange={(e) => setPincode(e.target.value)}
                          placeholder="e.g. 560038"
                          className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700">
                    <strong>Pickup Address:</strong> {content.publicAddress || content.restaurantName}
                    {content.city ? `, ${content.city}` : ''}
                  </div>
                )}

                <div>
                  <label htmlFor="onl-notes" className="block text-xs font-semibold text-stone-700 mb-1">
                    Cooking / Delivery Instructions (Optional)
                  </label>
                  <input
                    id="onl-notes"
                    type="text"
                    value={deliveryNotes}
                    onChange={(e) => setDeliveryNotes(e.target.value)}
                    placeholder="e.g. Ring doorbell once, less spicy, extra napkins"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:border-stone-500"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-white border-t border-stone-200 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep('PAYMENT');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-stone-300 rounded-lg text-stone-700 hover:bg-stone-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Payment</span>
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`inline-flex items-center gap-2 px-6 py-2.5 text-xs sm:text-sm font-semibold text-white disabled:opacity-60 hover:opacity-95 ${buttonRadiusClass}`}
                style={{ backgroundColor: primaryColor }}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submitting ? 'Placing Order...' : 'Confirm & Place Order'}</span>
              </button>
            </div>
          </form>
        )}

        {/* ============================================================== */}
        {/* STEP 4: ORDER PLACED CONFIRMATION RECEIPT (THERMAL MACHINE)    */}
        {/* ============================================================== */}
        {step === 'CONFIRMED' && placedOrder && (
          <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-5 space-y-4">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
                <div className="text-xs text-emerald-950 flex-1">
                  <p className="font-bold">Online Order Sent to Cashier!</p>
                  <p className="text-emerald-800 mt-0.5">
                    Save your unique order code <strong className="font-mono">{placedOrder.orderCode}</strong> to track live kitchen &amp; delivery updates anytime.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-lg px-3 py-2">
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-500">
                    Live Tracking Code
                  </span>
                  <span className="text-lg font-mono font-black text-stone-900">
                    {placedOrder.orderCode}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('code-banner', placedOrder.orderCode)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-stone-300 bg-stone-50 text-xs font-semibold text-stone-800 hover:bg-stone-100"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedKey === 'code-banner' ? 'Copied' : 'Copy Code'}</span>
                </button>
              </div>
            </div>

            <ThermalReceiptMachine
              receiptKey={placedOrder.orderCode}
              isPaid={Boolean(placedOrder.paymentReference)}
              stampLabel="RECEIVED"
              printerTitle="ONLINE ORDER RECEIPT"
              printerSubtitle={`Tracking ${placedOrder.orderCode}`}
              actions={
                <>
                  {onTrackOrderOnPage && (
                    <button
                      type="button"
                      onClick={() => {
                        onTrackOrderOnPage(placedOrder.orderCode);
                        onClose();
                      }}
                      className={`px-4 py-2 text-xs font-semibold text-white ${buttonRadiusClass}`}
                      style={{ backgroundColor: primaryColor }}
                    >
                      Track Live on Page
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      PDFInvoiceService.printOnlineOrderSummary({
                        onlineOrder: placedOrder,
                        restaurantName: content.restaurantName,
                        restaurantPhone: content.publicPhone,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-stone-300 bg-white rounded-lg text-stone-800 hover:bg-stone-50"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetForNewOrder}
                    className="px-3.5 py-2 text-xs font-semibold border border-stone-300 bg-white rounded-lg text-stone-700 hover:bg-stone-50"
                  >
                    New Order
                  </button>
                </>
              }
            >
              <div className="border-b border-dashed border-stone-300 pb-3 text-center pr-14 sm:pr-0">
                <h3
                  className="text-lg font-bold text-stone-900"
                  style={{ fontFamily: headingFont }}
                >
                  {content.restaurantName}
                </h3>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Online {placedOrder.fulfillmentType === 'PICKUP' ? 'Self Pickup' : 'Home Delivery'} Ticket
                </p>
              </div>

              <div className="my-3 p-2.5 rounded-lg bg-stone-100/80 border border-stone-200 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] text-stone-500 uppercase font-bold tracking-wider">
                    Order Tracking Code
                  </p>
                  <p className="text-base font-mono font-bold text-stone-900">{placedOrder.orderCode}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('code', placedOrder.orderCode)}
                  className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-stone-300 bg-white text-[11px] font-semibold hover:bg-stone-100"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedKey === 'code' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-[11px] pb-3 border-b border-dashed border-stone-300">
                <div>
                  <dt className="text-stone-500">Status</dt>
                  <dd className="font-semibold text-amber-700 mt-0.5">{placedOrder.status.replace(/_/g, ' ')}</dd>
                </div>
                <div className="text-right">
                  <dt className="text-stone-500">Payment Ref</dt>
                  <dd className="font-mono font-semibold text-stone-800 mt-0.5 truncate">
                    {placedOrder.paymentReference}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-stone-500">Customer &amp; Address</dt>
                  <dd className="font-medium text-stone-800 mt-0.5">
                    {placedOrder.customerName} ({placedOrder.mobileNumber}) · {placedOrder.deliveryAddress}
                    {placedOrder.landmark ? `, ${placedOrder.landmark}` : ''}
                    {placedOrder.fulfillmentType === 'DELIVERY' ? `, ${placedOrder.city} - ${placedOrder.pincode}` : ''}
                  </dd>
                </div>
              </dl>

              <div className="my-3 space-y-1.5 text-xs">
                <p className="font-bold text-stone-800 uppercase text-[10px] tracking-wider">Ordered Dishes</p>
                {placedOrder.items.map((it) => (
                  <div key={it.menuItemId} className="flex justify-between text-stone-700">
                    <span>
                      {it.quantity}× {it.name}
                    </span>
                    <span className="tabular-nums font-semibold">{formatCurrency(it.totalPrice)}</span>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-stone-300 pt-2.5 space-y-1 text-xs">
                <div className="flex justify-between text-sm font-extrabold text-stone-950">
                  <span>TOTAL AMOUNT</span>
                  <span className="tabular-nums">{formatCurrency(placedOrder.totalAmount)}</span>
                </div>
              </div>

              <div className="mt-4 pt-2.5 border-t border-dashed border-stone-300 text-center text-[10px] text-stone-500">
                <p className="font-semibold text-stone-700">Thank you for ordering with us!</p>
                <p className="font-mono text-stone-400 mt-0.5">Powered by RESTO OS • HackifyPro</p>
              </div>
            </ThermalReceiptMachine>
          </div>
        )}

        {/* ============================================================== */}
        {/* TRACK EXISTING ONLINE ORDER                                    */}
        {/* ============================================================== */}
        {step === 'TRACK' && (
          <div className="flex-1 overflow-y-auto px-5 py-6 space-y-4">
            <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-stone-900">Track Your Online Order</h3>
              <p className="text-xs text-stone-500">
                Enter the order code shown on your receipt (e.g. <span className="font-mono">ONL-7K9P2M</span>).
              </p>
              <form onSubmit={handleTrackOrder} className="flex gap-2">
                <input
                  type="text"
                  value={trackCode}
                  onChange={(e) => setTrackCode(e.target.value.toUpperCase())}
                  placeholder="ONL-XXXXXX"
                  className="flex-1 px-3 py-2 text-xs font-mono uppercase rounded-lg border border-stone-300 bg-stone-50 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={trackLoading}
                  className={`px-4 py-2 text-xs font-semibold text-white ${buttonRadiusClass}`}
                  style={{ backgroundColor: primaryColor }}
                >
                  {trackLoading ? 'Checking...' : 'Track'}
                </button>
              </form>
              {recentOrderCodes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-stone-500">Recent codes:</span>
                  {recentOrderCodes.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => {
                        setTrackCode(code);
                        setTrackError(null);
                      }}
                      className="px-2 py-0.5 rounded border border-stone-300 bg-stone-50 font-mono font-semibold text-stone-800 hover:bg-stone-100"
                    >
                      {code}
                    </button>
                  ))}
                </div>
              )}
              {trackError && <p className="text-xs text-red-600 font-medium">{trackError}</p>}

              {trackedOrder && (
                <div className="pt-3 mt-3 border-t border-stone-100 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-stone-900">{trackedOrder.orderCode}</span>
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                      {trackedOrder.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-stone-600">
                    {trackedOrder.customerName} · {trackedOrder.itemCount} items ·{' '}
                    <strong>{formatCurrency(trackedOrder.totalAmount)}</strong>
                  </p>
                  <p className="text-stone-500">
                    Payment: {trackedOrder.paymentMethod} · Ref:{' '}
                    <span className="font-mono">{trackedOrder.paymentReference}</span> ({trackedOrder.paymentStatus})
                  </p>
                  {trackedOrder.staffNote && (
                    <p className="p-2 rounded bg-stone-50 border border-stone-200 text-stone-800">
                      Kitchen Note: {trackedOrder.staffNote}
                    </p>
                  )}
                  {onTrackOrderOnPage && (
                    <button
                      type="button"
                      onClick={() => {
                        onTrackOrderOnPage(trackedOrder.orderCode);
                        onClose();
                      }}
                      className="text-xs font-semibold underline"
                      style={{ color: primaryColor }}
                    >
                      Open Full Live Tracker on Page
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
