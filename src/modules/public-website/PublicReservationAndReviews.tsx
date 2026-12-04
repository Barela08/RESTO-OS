import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Search, Star, Users } from 'lucide-react';
import {
  PublicCustomerReview,
  RestaurantWebsiteContent,
  TableReservation,
} from '../../types/website';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { formatTime12Hour } from '../../services/websiteLogic';

interface PublicReservationAndReviewsProps {
  restaurantId: string;
  content: RestaurantWebsiteContent;
  reviews: PublicCustomerReview[];
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  isDark: boolean;
}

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

export const PublicReservationAndReviews: React.FC<PublicReservationAndReviewsProps> = ({
  restaurantId,
  content,
  reviews,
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
  const maxDate = useMemo(() => {
    const dt = new Date(`${minDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + Math.max(1, content.reservations.advanceBookingDays || 30));
    return dt.toISOString().slice(0, 10);
  }, [minDate, content.reservations.advanceBookingDays]);

  const timeSlots = useMemo(
    () =>
      content.reservations.timeSlots && content.reservations.timeSlots.length > 0
        ? content.reservations.timeSlots
        : ['12:30', '13:30', '19:00', '20:00', '21:00'],
    [content.reservations.timeSlots]
  );

  // Booking form state
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [reservationDate, setReservationDate] = useState(minDate);
  const [reservationTime, setReservationTime] = useState(timeSlots[0] || '19:30');
  const [guestCount, setGuestCount] = useState(2);
  const [specialRequest, setSpecialRequest] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedReservation, setSubmittedReservation] = useState<TableReservation | null>(null);

  // Reservation status tracker (exact ID / code lookup — never exposes other guests)
  const [lookupCode, setLookupCode] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<TableReservation | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const handleSubmitReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const created = await websiteRepository.createReservation(
        restaurantId,
        {
          fullName,
          mobileNumber,
          reservationDate,
          reservationTime,
          guestCount,
          specialRequest,
        },
        content
      );
      setSubmittedReservation(created);
      setLookupCode(created.reservationCode);
      setLookupResult(created);
      setFullName('');
      setMobileNumber('');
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

      {/* Table Reservation Section */}
      {showReservations && (
        <section
          id="reservations"
          className="py-20 lg:py-24"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
              {/* Left Column: Reservation Guidelines & Status Tracker */}
              <div className="lg:col-span-5 space-y-8">
                <div>
                  <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                    Reservations
                  </p>
                  <h2
                    className="text-3xl sm:text-4xl font-semibold tracking-tight"
                    style={{ color: textColor, fontFamily: headingFont }}
                  >
                    Reserve Your Table
                  </h2>
                  <p className="mt-4 text-sm leading-relaxed" style={{ color: mutedTextColor }}>
                    {content.reservations.specialInstructions ||
                      'Submit your preferred date, time, and party size. Our team will review availability and confirm your booking.'}
                  </p>

                  <div className="mt-6 space-y-2 text-xs" style={{ color: mutedTextColor }}>
                    <p className="flex items-center gap-2">
                      <Users className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                      <span>Up to {content.reservations.maxGuests} guests per online reservation</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                      <span>Book up to {content.reservations.advanceBookingDays} days in advance</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <Clock className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                      <span>Requests begin as Pending until confirmed by restaurant staff</span>
                    </p>
                  </div>
                </div>

                {/* Track Reservation Status by Code */}
                <div
                  className="p-5 rounded-lg"
                  style={{
                    backgroundColor: surfaceColor,
                    border: `1px solid ${borderColor}`,
                  }}
                >
                  <h3 className="text-sm font-semibold mb-1.5" style={{ color: textColor }}>
                    Check Existing Reservation Status
                  </h3>
                  <p className="text-xs mb-4" style={{ color: mutedTextColor }}>
                    Enter the reservation code given after submitting your booking request.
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

              {/* Right Column: Reservation Submission Form */}
              <div
                className="lg:col-span-7 p-6 sm:p-8 rounded-lg"
                style={{
                  backgroundColor: surfaceColor,
                  border: `1px solid ${borderColor}`,
                }}
              >
                {submittedReservation ? (
                  <div className="space-y-4">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5" style={{ color: primaryColor }} />
                      <div>
                        <h3
                          className="text-xl font-semibold"
                          style={{ color: textColor, fontFamily: headingFont }}
                        >
                          Reservation Request Received
                        </h3>
                        <p className="text-sm mt-1" style={{ color: mutedTextColor }}>
                          Your request is currently{' '}
                          <strong style={{ color: textColor }}>Pending Confirmation</strong>. A member
                          of our team will review and confirm your booking shortly.
                        </p>
                      </div>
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
                          Reservation ID
                        </dt>
                        <dd className="font-mono font-semibold mt-0.5" style={{ color: textColor }}>
                          {submittedReservation.reservationCode}
                        </dd>
                      </div>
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
                          Party & Contact
                        </dt>
                        <dd className="font-medium mt-0.5" style={{ color: textColor }}>
                          {submittedReservation.guestCount} guests · {submittedReservation.mobileNumber} (
                          {submittedReservation.phoneVerificationStatus})
                        </dd>
                      </div>
                    </dl>

                    <button
                      type="button"
                      onClick={() => setSubmittedReservation(null)}
                      className={`px-5 py-2.5 text-xs font-semibold text-white ${buttonRadiusClass}`}
                      style={{ backgroundColor: primaryColor }}
                    >
                      Submit Another Request
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitReservation} className="space-y-5">
                    {formError && (
                      <div
                        role="alert"
                        className="p-3.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
                      >
                        {formError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label
                          htmlFor="res-date"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Date *
                        </label>
                        <input
                          id="res-date"
                          type="date"
                          required
                          min={minDate}
                          max={maxDate}
                          value={reservationDate}
                          onChange={(e) => setReservationDate(e.target.value)}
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
                          htmlFor="res-time"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Time Slot *
                        </label>
                        <select
                          id="res-time"
                          required
                          value={reservationTime}
                          onChange={(e) => setReservationTime(e.target.value)}
                          className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        >
                          {timeSlots.map((slot) => (
                            <option key={slot} value={slot}>
                              {formatTime12Hour(slot)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="res-guests"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Guests *
                        </label>
                        <select
                          id="res-guests"
                          value={guestCount}
                          onChange={(e) => setGuestCount(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                          style={{
                            backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        >
                          {Array.from(
                            { length: Math.max(1, content.reservations.maxGuests || 12) },
                            (_, idx) => idx + 1
                          ).map((n) => (
                            <option key={n} value={n}>
                              {n} {n === 1 ? 'Guest' : 'Guests'}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="res-request"
                        className="block text-xs font-semibold mb-1.5"
                        style={{ color: textColor }}
                      >
                        Special Request (Optional)
                      </label>
                      <textarea
                        id="res-request"
                        rows={3}
                        maxLength={300}
                        value={specialRequest}
                        onChange={(e) => setSpecialRequest(e.target.value)}
                        placeholder="Allergies, celebration table, high chair, or seating preference..."
                        className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none resize-none"
                        style={{
                          backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                          border: `1px solid ${borderColor}`,
                          color: textColor,
                        }}
                      />
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                      <p className="text-xs" style={{ color: mutedTextColor }}>
                        No email or OTP required. Requests await confirmation from restaurant staff.
                      </p>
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
