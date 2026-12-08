import React, { useEffect, useMemo, useState } from 'react';
import {
  Armchair,
  Cake,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Minus,
  Plus,
  Search,
  Sparkles,
  Star,
  Users,
  Utensils,
} from 'lucide-react';
import { RestaurantTable } from '../../types';
import {
  PublicCustomerReview,
  RestaurantWebsiteContent,
  TableReservation,
} from '../../types/website';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import {
  buildCelebrationSpecialRequest,
  formatTime12Hour,
  getDayOfWeekFromDateString,
  parseTimeToMinutes,
} from '../../services/websiteLogic';

interface PublicReservationAndReviewsProps {
  restaurantId: string;
  content: RestaurantWebsiteContent;
  reviews: PublicCustomerReview[];
  tables?: RestaurantTable[];
  preselectedTableNumber?: string;
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  isDark: boolean;
}

const SEATING_OPTIONS = [
  'Indoor Dining',
  'Window Table',
  'Outdoor Courtyard',
  'Cafe Lounge',
] as const;

const OCCASION_OPTIONS = [
  'None',
  'Birthday',
  'Anniversary',
  'Candlelight Dinner',
  'Private Party / Event',
  'Family Dinner',
  'Business Meal',
] as const;

const CELEBRATION_EXTRAS = [
  'Birthday Cake Setup',
  'Balloons & Table Decor',
  'Candlelight Ambiance',
  'Special Song / Wishes',
] as const;

function getTodayIsoInTimezone(timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function addDaysIso(baseIso: string, days: number): string {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatDateChip(dateIso: string, offset: number): { top: string; dayNum: string; month: string } {
  const dt = new Date(`${dateIso}T00:00:00Z`);
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const month = dt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  const dayNum = String(dt.getUTCDate());
  const top = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : weekday;
  return { top, dayNum, month };
}

export const PublicReservationAndReviews: React.FC<PublicReservationAndReviewsProps> = ({
  restaurantId,
  content,
  reviews,
  tables = [],
  preselectedTableNumber,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
  isDark,
}) => {
  const minDate = useMemo(() => getTodayIsoInTimezone(content.timezone), [content.timezone]);
  const maxDate = useMemo(
    () => addDaysIso(minDate, Math.max(1, content.reservations.advanceBookingDays || 30)),
    [minDate, content.reservations.advanceBookingDays]
  );

  // Quick upcoming 6 days calendar strip with automatic closed-day detection
  const quickDates = useMemo(() => {
    return Array.from({ length: 6 }, (_, offset) => {
      const iso = addDaysIso(minDate, offset);
      const dayKey = getDayOfWeekFromDateString(iso);
      const holiday = (content.holidayHours || []).find((h) => h.date === iso);
      const slot = (content.openingHours || []).find((s) => s.day === dayKey);
      const isClosed = holiday ? holiday.isClosed : Boolean(slot?.isClosed);
      return {
        iso,
        offset,
        isClosed,
        holidayLabel: holiday?.label,
        ...formatDateChip(iso, offset),
      };
    });
  }, [minDate, content.openingHours, content.holidayHours]);

  const defaultOpenDate = useMemo(
    () => quickDates.find((d) => !d.isClosed)?.iso || minDate,
    [quickDates, minDate]
  );

  const timeSlots = useMemo(
    () =>
      content.reservations.timeSlots && content.reservations.timeSlots.length > 0
        ? content.reservations.timeSlots
        : ['12:00', '12:30', '13:00', '13:30', '14:00', '19:00', '19:30', '20:00', '20:30', '21:00', '21:30'],
    [content.reservations.timeSlots]
  );

  const lunchSlots = useMemo(
    () => timeSlots.filter((s) => (parseTimeToMinutes(s) ?? 0) < 16 * 60),
    [timeSlots]
  );
  const dinnerSlots = useMemo(
    () => timeSlots.filter((s) => (parseTimeToMinutes(s) ?? 0) >= 16 * 60),
    [timeSlots]
  );

  const maxGuests = Math.max(1, content.reservations.maxGuests || 12);
  const quickGuestCounts = useMemo(
    () => [2, 3, 4, 6, 8].filter((n) => n <= maxGuests),
    [maxGuests]
  );

  // Booking form state
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [reservationDate, setReservationDate] = useState(defaultOpenDate);
  const [reservationTime, setReservationTime] = useState(
    dinnerSlots[1] || dinnerSlots[0] || timeSlots[0] || '19:30'
  );
  const [guestCount, setGuestCount] = useState(2);
  const [seatingPref, setSeatingPref] = useState<string>('Indoor Dining');
  const [preferredTableNumber, setPreferredTableNumber] = useState<string>(preselectedTableNumber || '');
  const [occasion, setOccasion] = useState<string>('None');
  const [celebrationDate, setCelebrationDate] = useState<string>(defaultOpenDate);
  const [honoreeName, setHonoreeName] = useState<string>('');
  const [celebrationExtras, setCelebrationExtras] = useState<string[]>([]);
  const [specialRequest, setSpecialRequest] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedReservation, setSubmittedReservation] = useState<TableReservation | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Reservation status tracker (exact ID / code lookup — never exposes other guests)
  const [lookupCode, setLookupCode] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<TableReservation | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const availableTables = useMemo(
    () =>
      tables
        .filter((t) => t.is_active !== false && t.status === 'AVAILABLE')
        .sort((a, b) => a.table_number.localeCompare(b.table_number, undefined, { numeric: true })),
    [tables]
  );

  useEffect(() => {
    if (preselectedTableNumber) {
      setPreferredTableNumber(preselectedTableNumber);
      setSubmittedReservation(null);
    }
  }, [preselectedTableNumber]);

  const toggleCelebrationExtra = (extra: string) => {
    setCelebrationExtras((prev) =>
      prev.includes(extra) ? prev.filter((e) => e !== extra) : [...prev, extra]
    );
  };

  const handleSubmitReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);

    const activeCelebration = occasion !== 'None';
    const combinedRequest = buildCelebrationSpecialRequest({
      seatingPreference: seatingPref,
      preferredTableNumber: preferredTableNumber || undefined,
      occasion: activeCelebration ? occasion : undefined,
      celebrationDate: activeCelebration ? celebrationDate || reservationDate : undefined,
      honoreeName: activeCelebration ? honoreeName : undefined,
      celebrationExtras: activeCelebration ? celebrationExtras : undefined,
      specialRequest,
    });

    try {
      const created = await websiteRepository.createReservation(
        restaurantId,
        {
          fullName,
          mobileNumber,
          reservationDate,
          reservationTime,
          guestCount,
          seatingPreference: seatingPref,
          preferredTableNumber: preferredTableNumber || undefined,
          occasion: activeCelebration ? occasion : undefined,
          celebrationDate: activeCelebration ? celebrationDate || reservationDate : undefined,
          honoreeName: activeCelebration ? honoreeName : undefined,
          celebrationExtras: activeCelebration ? celebrationExtras : undefined,
          specialRequest: combinedRequest,
        },
        content
      );
      setSubmittedReservation(created);
      setLookupCode(created.reservationCode);
      setLookupResult(created);
      setFullName('');
      setMobileNumber('');
      setHonoreeName('');
      setCelebrationExtras([]);
      setSpecialRequest('');
    } catch (err: unknown) {
      setFormError((err as Error).message || 'Could not submit reservation request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    if (!lookupCode.trim()) {
      setLookupError('Enter your reservation code (for example RES-4K8M2P).');
      return;
    }
    setLookupLoading(true);
    try {
      const found = await websiteRepository.getReservationByCode(restaurantId, lookupCode.trim());
      if (!found) {
        setLookupResult(null);
        setLookupError('No reservation found matching that code.');
      } else {
        setLookupResult(found);
      }
    } catch {
      setLookupError('Unable to check reservation status right now.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleCopyReservationCode = (code: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => {});
    }
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const approvedReviews = useMemo(() => reviews.filter((r) => r.isApproved), [reviews]);
  const showReviews = content.visibility.reviews && approvedReviews.length > 0;
  const showReservations = content.visibility.reservations && content.reservations.enabled;

  if (!showReviews && !showReservations) return null;

  const renderStatusText = (status: TableReservation['status']) => {
    switch (status) {
      case 'CONFIRMED':
        return { label: 'Confirmed by restaurant', color: '#15803D' };
      case 'REJECTED':
        return { label: 'Declined by restaurant', color: '#B91C1C' };
      case 'CANCELLED':
        return { label: 'Cancelled', color: '#64748B' };
      case 'PENDING':
      default:
        return { label: 'Pending restaurant confirmation', color: '#B45309' };
    }
  };

  return (
    <>
      {/* Customer Reviews — Strictly Approved Genuine Reviews Only */}
      {showReviews && (
        <section
          id="reviews"
          className="py-20 lg:py-24"
          style={{
            backgroundColor: surfaceColor,
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                Guest Impressions
              </p>
              <h2
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
                style={{ color: textColor, fontFamily: headingFont }}
              >
                Verified Guest Reviews
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
              {approvedReviews.map((review) => (
                <article
                  key={review.reviewId}
                  className="pt-6 flex flex-col justify-between gap-4"
                  style={{ borderTop: `1px solid ${borderColor}` }}
                >
                  <div>
                    <div className="flex items-center gap-1 mb-3" aria-label={`Rated ${review.rating} out of 5`}>
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className="w-4 h-4"
                          style={{
                            color: i < review.rating ? primaryColor : borderColor,
                            fill: i < review.rating ? primaryColor : 'transparent',
                          }}
                        />
                      ))}
                    </div>
                    <p className="text-sm leading-relaxed" style={{ color: textColor }}>
                      “{review.reviewText}”
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-xs" style={{ color: mutedTextColor }}>
                    <span className="font-semibold" style={{ color: textColor }}>
                      {review.displayName}
                    </span>
                    <span>
                      {new Date(review.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Upgraded Premium Table Booking Section */}
      {showReservations && (
        <section
          id="reservations"
          className="py-20 lg:py-24"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
              {/* Left Column: Dining Guidelines + Live Booking Summary + Status Tracker */}
              <div className="lg:col-span-5 space-y-6">
                <div>
                  <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                    Table Booking
                  </p>
                  <h2
                    className="text-3xl sm:text-4xl font-semibold tracking-tight"
                    style={{ color: textColor, fontFamily: headingFont }}
                  >
                    Reserve Your Table
                  </h2>
                  <p className="mt-3 text-sm leading-relaxed" style={{ color: mutedTextColor }}>
                    {content.reservations.specialInstructions ||
                      'Pick your preferred date, dining time, party size, and seating atmosphere. Our host desk reviews and confirms every request.'}
                  </p>

                  <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5 text-xs" style={{ color: mutedTextColor }}>
                    <div
                      className="p-3 rounded-lg flex items-center gap-3"
                      style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
                    >
                      <Users className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                      <span>Instant booking requests for 1 to {maxGuests} guests</span>
                    </div>
                    <div
                      className="p-3 rounded-lg flex items-center gap-3"
                      style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
                    >
                      <Calendar className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                      <span>Book up to {content.reservations.advanceBookingDays} days in advance</span>
                    </div>
                    <div
                      className="p-3 rounded-lg flex items-center gap-3"
                      style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
                    >
                      <Utensils className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                      <span>Choose indoor, window, courtyard, or quiet seating</span>
                    </div>
                  </div>
                </div>

                {/* Track Reservation Status by Code */}
                <div
                  className="p-5 rounded-xl"
                  style={{
                    backgroundColor: surfaceColor,
                    border: `1px solid ${borderColor}`,
                  }}
                >
                  <h3 className="text-sm font-semibold mb-1" style={{ color: textColor }}>
                    Check Existing Booking Status
                  </h3>
                  <p className="text-xs mb-3.5" style={{ color: mutedTextColor }}>
                    Enter your reservation code to see live host confirmation updates.
                  </p>

                  <form onSubmit={handleLookupStatus} className="flex gap-2">
                    <input
                      type="text"
                      value={lookupCode}
                      onChange={(e) => setLookupCode(e.target.value)}
                      placeholder="e.g. RES-7K9P2M"
                      aria-label="Reservation code"
                      className="flex-1 px-3 py-2 text-xs font-mono uppercase rounded-md focus:outline-none"
                      style={{
                        backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                        border: `1px solid ${borderColor}`,
                        color: textColor,
                      }}
                    />
                    <button
                      type="submit"
                      disabled={lookupLoading}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white ${buttonRadiusClass}`}
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{lookupLoading ? 'Checking...' : 'Check'}</span>
                    </button>
                  </form>

                  {lookupError && (
                    <p className="mt-2.5 text-xs text-red-600 font-medium">{lookupError}</p>
                  )}

                  {lookupResult && (
                    <div
                      className="mt-4 pt-4 text-xs space-y-1.5"
                      style={{ borderTop: `1px solid ${borderColor}` }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold" style={{ color: textColor }}>
                          {lookupResult.reservationCode}
                        </span>
                        <span
                          className="font-semibold"
                          style={{ color: renderStatusText(lookupResult.status).color }}
                        >
                          {renderStatusText(lookupResult.status).label}
                        </span>
                      </div>
                      <p style={{ color: mutedTextColor }}>
                        {lookupResult.fullName} · {lookupResult.guestCount}{' '}
                        {lookupResult.guestCount === 1 ? 'guest' : 'guests'} ·{' '}
                        {lookupResult.reservationDate} at {formatTime12Hour(lookupResult.reservationTime)}
                      </p>
                      <p style={{ color: mutedTextColor }}>
                        Phone status: <span className="font-mono">{lookupResult.phoneVerificationStatus}</span>
                      </p>
                      {lookupResult.staffNote && (
                        <p className="pt-1 font-medium" style={{ color: textColor }}>
                          Restaurant note: {lookupResult.staffNote}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Interactive Visual Table Booking Composer */}
              <div
                className="lg:col-span-7 p-6 sm:p-8 rounded-xl shadow-xs"
                style={{
                  backgroundColor: surfaceColor,
                  border: `1px solid ${borderColor}`,
                }}
              >
                {submittedReservation ? (
                  <div className="space-y-5">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="w-7 h-7 shrink-0 mt-0.5" style={{ color: primaryColor }} />
                      <div>
                        <h3
                          className="text-2xl font-semibold"
                          style={{ color: textColor, fontFamily: headingFont }}
                        >
                          Table Request Received
                        </h3>
                        <p className="text-sm mt-1" style={{ color: mutedTextColor }}>
                          Your reservation is currently{' '}
                          <strong style={{ color: textColor }}>Pending Confirmation</strong>. Keep your booking code below to check status anytime.
                        </p>
                      </div>
                    </div>

                    <div
                      className="p-4 rounded-lg flex flex-wrap items-center justify-between gap-3"
                      style={{
                        backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                        border: `1px dashed ${borderColor}`,
                      }}
                    >
                      <div>
                        <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: mutedTextColor }}>
                          Reservation Pass Code
                        </p>
                        <p className="text-2xl font-mono font-bold mt-0.5" style={{ color: textColor }}>
                          {submittedReservation.reservationCode}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyReservationCode(submittedReservation.reservationCode)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border ${buttonRadiusClass}`}
                        style={{ borderColor, color: textColor, backgroundColor: surfaceColor }}
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                      </button>
                    </div>

                    <dl
                      className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 text-sm"
                      style={{
                        borderTop: `1px solid ${borderColor}`,
                        borderBottom: `1px solid ${borderColor}`,
                      }}
                    >
                      <div>
                        <dt className="text-xs" style={{ color: mutedTextColor }}>
                          Current Status
                        </dt>
                        <dd className="font-semibold mt-0.5 text-amber-700">
                          PENDING (Awaiting Staff Approval)
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs" style={{ color: mutedTextColor }}>
                          Date & Time
                        </dt>
                        <dd className="font-medium mt-0.5" style={{ color: textColor }}>
                          {submittedReservation.reservationDate} at{' '}
                          {formatTime12Hour(submittedReservation.reservationTime)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs" style={{ color: mutedTextColor }}>
                          Guest & Mobile
                        </dt>
                        <dd className="font-medium mt-0.5" style={{ color: textColor }}>
                          {submittedReservation.guestCount} guests · {submittedReservation.mobileNumber} (
                          {submittedReservation.phoneVerificationStatus})
                        </dd>
                      </div>
                      {submittedReservation.specialRequest && (
                        <div>
                          <dt className="text-xs" style={{ color: mutedTextColor }}>
                            Preferences
                          </dt>
                          <dd className="font-medium mt-0.5" style={{ color: textColor }}>
                            {submittedReservation.specialRequest}
                          </dd>
                        </div>
                      )}
                    </dl>

                    <button
                      type="button"
                      onClick={() => setSubmittedReservation(null)}
                      className={`px-5 py-2.5 text-xs font-semibold text-white ${buttonRadiusClass}`}
                      style={{ backgroundColor: primaryColor }}
                    >
                      Book Another Table
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitReservation} className="space-y-6">
                    {formError && (
                      <div
                        role="alert"
                        className="p-3.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
                      >
                        {formError}
                      </div>
                    )}

                    {/* 1. Visual Quick Date Picker + Custom Date */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <label
                          htmlFor="res-date"
                          className="text-xs font-semibold uppercase tracking-wider"
                          style={{ color: textColor }}
                        >
                          1. Choose Date
                        </label>
                        <input
                          id="res-date"
                          type="date"
                          required
                          min={minDate}
                          max={maxDate}
                          value={reservationDate}
                          onChange={(e) => setReservationDate(e.target.value)}
                          className="px-2.5 py-1 text-xs rounded-md focus:outline-none"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        />
                      </div>

                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {quickDates.map((d) => {
                          const active = reservationDate === d.iso;
                          return (
                            <button
                              key={d.iso}
                              type="button"
                              disabled={d.isClosed}
                              onClick={() => setReservationDate(d.iso)}
                              className="p-2.5 rounded-lg text-center transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                              style={{
                                backgroundColor: active
                                  ? primaryColor
                                  : isDark
                                  ? '#12100E'
                                  : '#FAF8F5',
                                border: `1px solid ${active ? primaryColor : borderColor}`,
                                color: active ? '#FFFFFF' : textColor,
                              }}
                            >
                              <span className="block text-[10px] font-semibold opacity-80">
                                {d.top}
                              </span>
                              <span className="block text-base font-bold leading-tight mt-0.5 tabular-nums">
                                {d.dayNum}
                              </span>
                              <span className="block text-[10px] opacity-80">
                                {d.isClosed ? 'Closed' : d.month}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 2. Party Size Quick Selector + Stepper */}
                    <div>
                      <span
                        className="block text-xs font-semibold uppercase tracking-wider mb-2.5"
                        style={{ color: textColor }}
                      >
                        2. Number of Guests
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {quickGuestCounts.map((n) => {
                          const active = guestCount === n;
                          return (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setGuestCount(n)}
                              className={`px-3.5 py-2 text-xs font-semibold transition-colors ${buttonRadiusClass}`}
                              style={{
                                backgroundColor: active
                                  ? primaryColor
                                  : isDark
                                  ? '#12100E'
                                  : '#FAF8F5',
                                border: `1px solid ${active ? primaryColor : borderColor}`,
                                color: active ? '#FFFFFF' : textColor,
                              }}
                            >
                              {n} Guests
                            </button>
                          );
                        })}

                        <div
                          className={`inline-flex items-center gap-2 px-2 py-1 ml-auto ${buttonRadiusClass}`}
                          style={{
                            border: `1px solid ${borderColor}`,
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => setGuestCount((g) => Math.max(1, g - 1))}
                            aria-label="Decrease guests"
                            className="w-7 h-7 rounded flex items-center justify-center hover:opacity-75"
                            style={{ color: textColor }}
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-xs font-bold tabular-nums min-w-[54px] text-center" style={{ color: textColor }}>
                            {guestCount} {guestCount === 1 ? 'Guest' : 'Guests'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setGuestCount((g) => Math.min(maxGuests, g + 1))}
                            aria-label="Increase guests"
                            className="w-7 h-7 rounded flex items-center justify-center text-white"
                            style={{ backgroundColor: primaryColor }}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* 3. Visual Lunch & Dinner Time Slots */}
                    <div className="space-y-3">
                      <span
                        className="block text-xs font-semibold uppercase tracking-wider"
                        style={{ color: textColor }}
                      >
                        3. Select Time Slot
                      </span>

                      {lunchSlots.length > 0 && (
                        <div>
                          <p className="text-[11px] font-medium mb-1.5 flex items-center gap-1" style={{ color: mutedTextColor }}>
                            <Clock className="w-3 h-3" /> Lunch Service
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {lunchSlots.map((slot) => {
                              const active = reservationTime === slot;
                              return (
                                <button
                                  key={slot}
                                  type="button"
                                  onClick={() => setReservationTime(slot)}
                                  className={`px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${buttonRadiusClass}`}
                                  style={{
                                    backgroundColor: active
                                      ? primaryColor
                                      : isDark
                                      ? '#12100E'
                                      : '#FAF8F5',
                                    border: `1px solid ${active ? primaryColor : borderColor}`,
                                    color: active ? '#FFFFFF' : textColor,
                                  }}
                                >
                                  {formatTime12Hour(slot)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {dinnerSlots.length > 0 && (
                        <div>
                          <p className="text-[11px] font-medium mb-1.5 flex items-center gap-1" style={{ color: mutedTextColor }}>
                            <Sparkles className="w-3 h-3" /> Dinner Service
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {dinnerSlots.map((slot) => {
                              const active = reservationTime === slot;
                              return (
                                <button
                                  key={slot}
                                  type="button"
                                  onClick={() => setReservationTime(slot)}
                                  className={`px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${buttonRadiusClass}`}
                                  style={{
                                    backgroundColor: active
                                      ? primaryColor
                                      : isDark
                                      ? '#12100E'
                                      : '#FAF8F5',
                                    border: `1px solid ${active ? primaryColor : borderColor}`,
                                    color: active ? '#FFFFFF' : textColor,
                                  }}
                                >
                                  {formatTime12Hour(slot)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 4. Seating, Available Table & Birthday/Celebration Details */}
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <span className="block text-xs font-semibold mb-1.5" style={{ color: textColor }}>
                            Seating Preference
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {SEATING_OPTIONS.map((seat) => {
                              const active = seatingPref === seat;
                              return (
                                <button
                                  key={seat}
                                  type="button"
                                  onClick={() => setSeatingPref(seat)}
                                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors"
                                  style={{
                                    backgroundColor: active
                                      ? primaryColor
                                      : isDark
                                      ? '#12100E'
                                      : '#FAF8F5',
                                    border: `1px solid ${active ? primaryColor : borderColor}`,
                                    color: active ? '#FFFFFF' : textColor,
                                  }}
                                >
                                  {seat}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <label htmlFor="res-table" className="block text-xs font-semibold mb-1.5 flex items-center gap-1" style={{ color: textColor }}>
                            <Armchair className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                            <span>Preferred Available Table</span>
                          </label>
                          <select
                            id="res-table"
                            value={preferredTableNumber}
                            onChange={(e) => setPreferredTableNumber(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded-md focus:outline-none"
                            style={{
                              backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                              border: `1px solid ${borderColor}`,
                              color: textColor,
                            }}
                          >
                            <option value="">Any Best Available Table ({availableTables.length} free)</option>
                            {availableTables.map((tbl) => (
                              <option key={tbl.id} value={tbl.table_number}>
                                Table {tbl.table_number} · {tbl.seating_capacity} Seats ({tbl.floor_area || 'Main Hall'})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="res-occasion" className="block text-xs font-semibold mb-1.5 flex items-center gap-1.5" style={{ color: textColor }}>
                          <Cake className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                          <span>Special Occasion / Birthday / Event</span>
                        </label>
                        <select
                          id="res-occasion"
                          value={occasion}
                          onChange={(e) => {
                            const val = e.target.value;
                            setOccasion(val);
                            if (val !== 'None' && !celebrationDate) {
                              setCelebrationDate(reservationDate);
                            }
                          }}
                          className="w-full px-3 py-2 text-xs rounded-md focus:outline-none"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        >
                          {OCCASION_OPTIONS.map((occ) => (
                            <option key={occ} value={occ}>
                              {occ === 'None' ? 'Standard Dining (No Special Event)' : occ}
                            </option>
                          ))}
                        </select>
                      </div>

                      {occasion !== 'None' && (
                        <div
                          className="p-4 rounded-xl space-y-3"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${primaryColor}55`,
                          }}
                        >
                          <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: primaryColor }}>
                            <Sparkles className="w-4 h-4" />
                            <span>{occasion} Celebration Details</span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label htmlFor="res-celeb-date" className="block text-[11px] font-semibold mb-1" style={{ color: textColor }}>
                                Celebration / Birthday Date
                              </label>
                              <input
                                id="res-celeb-date"
                                type="date"
                                value={celebrationDate || reservationDate}
                                onChange={(e) => setCelebrationDate(e.target.value)}
                                className="w-full px-3 py-1.5 text-xs rounded-md focus:outline-none"
                                style={{
                                  backgroundColor: surfaceColor,
                                  border: `1px solid ${borderColor}`,
                                  color: textColor,
                                }}
                              />
                            </div>
                            <div>
                              <label htmlFor="res-honoree" className="block text-[11px] font-semibold mb-1" style={{ color: textColor }}>
                                Honoree / Birthday Person Name
                              </label>
                              <input
                                id="res-honoree"
                                type="text"
                                maxLength={60}
                                value={honoreeName}
                                onChange={(e) => setHonoreeName(e.target.value)}
                                placeholder="e.g. Aarav / Mom & Dad"
                                className="w-full px-3 py-1.5 text-xs rounded-md focus:outline-none"
                                style={{
                                  backgroundColor: surfaceColor,
                                  border: `1px solid ${borderColor}`,
                                  color: textColor,
                                }}
                              />
                            </div>
                          </div>

                          <div>
                            <span className="block text-[11px] font-semibold mb-1.5" style={{ color: textColor }}>
                              Celebration Arrangements (Optional)
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {CELEBRATION_EXTRAS.map((extra) => {
                                const selected = celebrationExtras.includes(extra);
                                return (
                                  <button
                                    key={extra}
                                    type="button"
                                    onClick={() => toggleCelebrationExtra(extra)}
                                    className="px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors"
                                    style={{
                                      backgroundColor: selected ? primaryColor : surfaceColor,
                                      border: `1px solid ${selected ? primaryColor : borderColor}`,
                                      color: selected ? '#FFFFFF' : textColor,
                                    }}
                                  >
                                    {selected ? `✓ ${extra}` : extra}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 5. Guest Contact Details */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2" style={{ borderTop: `1px solid ${borderColor}` }}>
                      <div>
                        <label
                          htmlFor="res-name"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Full Name *
                        </label>
                        <input
                          id="res-name"
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Your full name"
                          className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="res-mobile"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Mobile Number *
                        </label>
                        <input
                          id="res-mobile"
                          type="tel"
                          required
                          value={mobileNumber}
                          onChange={(e) => setMobileNumber(e.target.value)}
                          placeholder="10-digit mobile number"
                          className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="res-request"
                        className="block text-xs font-semibold mb-1.5"
                        style={{ color: textColor }}
                      >
                        Special Note (Optional)
                      </label>
                      <input
                        id="res-request"
                        type="text"
                        maxLength={200}
                        value={specialRequest}
                        onChange={(e) => setSpecialRequest(e.target.value)}
                        placeholder="Allergies, baby high chair, cake arrangement..."
                        className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                        style={{
                          backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                          border: `1px solid ${borderColor}`,
                          color: textColor,
                        }}
                      />
                    </div>

                    {/* Live Booking Summary + Submit CTA */}
                    <div
                      className="p-4 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      style={{
                        backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                        border: `1px solid ${borderColor}`,
                      }}
                    >
                      <div className="text-xs space-y-0.5">
                        <p className="font-semibold" style={{ color: textColor }}>
                          {reservationDate} · {formatTime12Hour(reservationTime)} · {guestCount}{' '}
                          {guestCount === 1 ? 'Guest' : 'Guests'}
                        </p>
                        <p style={{ color: mutedTextColor }}>
                          {seatingPref}
                          {occasion !== 'None' ? ` · ${occasion}` : ''} · Pending host confirmation
                        </p>
                      </div>
                      <button
                        type="submit"
                        disabled={submitting}
                        className={`px-6 py-3 text-sm font-semibold text-white whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-60 ${buttonRadiusClass}`}
                        style={{ backgroundColor: primaryColor }}
                      >
                        {submitting ? 'Submitting...' : 'Request Table Reservation'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </>
  );
};
