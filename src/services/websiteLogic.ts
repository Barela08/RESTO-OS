// ====================================================================
// RESTO OS - Pure Public Website Business Logic & Validators
// Zero React/DOM runtime dependencies so every rule is unit-testable.
// ====================================================================

import {
  DayOfWeek,
  GalleryCategory,
  OpeningHourSlot,
  OpeningStatusResult,
  RestaurantOffer,
  RestaurantWebsiteContent,
  TableReservation,
  WebsiteButtonStyle,
  WebsiteFontPairing,
  WebsiteThemePreset,
} from '../types/website';

export const DAY_ORDER: { key: DayOfWeek; label: string; schemaDay: string }[] = [
  { key: 'monday', label: 'Monday', schemaDay: 'Monday' },
  { key: 'tuesday', label: 'Tuesday', schemaDay: 'Tuesday' },
  { key: 'wednesday', label: 'Wednesday', schemaDay: 'Wednesday' },
  { key: 'thursday', label: 'Thursday', schemaDay: 'Thursday' },
  { key: 'friday', label: 'Friday', schemaDay: 'Friday' },
  { key: 'saturday', label: 'Saturday', schemaDay: 'Saturday' },
  { key: 'sunday', label: 'Sunday', schemaDay: 'Sunday' },
];

export const DEFAULT_OPENING_HOURS: OpeningHourSlot[] = DAY_ORDER.map(({ key, label }) => ({
  day: key,
  label,
  isClosed: false,
  openTime: '11:30',
  closeTime: key === 'friday' || key === 'saturday' ? '23:30' : '22:30',
}));

export const DEFAULT_RESERVATION_SLOTS = [
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
  '18:30',
  '19:00',
  '19:30',
  '20:00',
  '20:30',
  '21:00',
  '21:30',
];

export function sanitizeRestaurantSlug(input: string, fallback = 'restaurant'): string {
  const cleaned = (input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

export function isValidHexColor(color: string): boolean {
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test((color || '').trim());
}

export function resolveFontPairing(pairing: WebsiteFontPairing): {
  headingFont: string;
  bodyFont: string;
  label: string;
} {
  switch (pairing) {
    case 'FRAUNCES_DM':
      return {
        headingFont: '"Fraunces", Georgia, serif',
        bodyFont: '"DM Sans", system-ui, sans-serif',
        label: 'Fraunces + DM Sans (Modern Editorial)',
      };
    case 'CORMORANT_MANROPE':
      return {
        headingFont: '"Cormorant Garamond", Georgia, serif',
        bodyFont: '"Manrope", system-ui, sans-serif',
        label: 'Cormorant Garamond + Manrope (Fine Dining)',
      };
    case 'BRICOLAGE_JAKARTA':
      return {
        headingFont: '"Bricolage Grotesque", system-ui, sans-serif',
        bodyFont: '"Plus Jakarta Sans", system-ui, sans-serif',
        label: 'Bricolage Grotesque + Plus Jakarta Sans (Contemporary Cafe)',
      };
    case 'PLAYFAIR_JAKARTA':
    default:
      return {
        headingFont: '"Playfair Display", Georgia, serif',
        bodyFont: '"Plus Jakarta Sans", system-ui, sans-serif',
        label: 'Playfair Display + Plus Jakarta Sans (Classic Bistro)',
      };
  }
}

export function resolveButtonRadiusClass(style: WebsiteButtonStyle): string {
  switch (style) {
    case 'SHARP':
      return 'rounded-none';
    case 'PILL':
      return 'rounded-full';
    case 'ROUNDED':
    default:
      return 'rounded-lg';
  }
}

export function resolveThemePresetColors(preset: WebsiteThemePreset): {
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  isDark: boolean;
} {
  switch (preset) {
    case 'DARK_EMBER':
      return {
        primaryColor: '#D97736',
        secondaryColor: '#F2C18D',
        backgroundColor: '#12100E',
        surfaceColor: '#1B1815',
        textColor: '#F5EFE6',
        mutedTextColor: '#B8ADA0',
        borderColor: 'rgba(245, 239, 230, 0.12)',
        isDark: true,
      };
    case 'BISTRO_CLASSIC':
      return {
        primaryColor: '#8B2635',
        secondaryColor: '#2E3A2F',
        backgroundColor: '#FAF6F0',
        surfaceColor: '#FFFFFF',
        textColor: '#1C1917',
        mutedTextColor: '#57534E',
        borderColor: '#E7E0D6',
        isDark: false,
      };
    case 'BOTANICAL_MINIMAL':
      return {
        primaryColor: '#2F5233',
        secondaryColor: '#B5651D',
        backgroundColor: '#F7F8F4',
        surfaceColor: '#FFFFFF',
        textColor: '#1A241B',
        mutedTextColor: '#526053',
        borderColor: '#DFE5DC',
        isDark: false,
      };
    case 'WARM_EDITORIAL':
    default:
      return {
        primaryColor: '#B44B1E',
        secondaryColor: '#26211D',
        backgroundColor: '#FBF8F3',
        surfaceColor: '#FFFFFF',
        textColor: '#1F1A17',
        mutedTextColor: '#62584F',
        borderColor: '#E9E1D6',
        isDark: false,
      };
  }
}

// ====================================================================
// Business Hours & Timezone Calculation (Never invents Open Now)
// ====================================================================

export function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((hhmm || '').trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatTime12Hour(hhmm: string): string {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return hhmm;
  const hours24 = Math.floor(mins / 60);
  const minutes = mins % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, '0')} ${period}`;
}

function getLocalPartsInTimezone(
  now: Date,
  timezone: string
): {
  dateIso: string;
  dayKey: DayOfWeek;
  minutesOfDay: number;
  resolvedTz: string;
} {
  let resolvedTz = timezone || 'Asia/Kolkata';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: resolvedTz }).format(now);
  } catch {
    resolvedTz = 'Asia/Kolkata';
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: resolvedTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || '';

  const year = get('year');
  const month = get('month');
  const day = get('day');
  const weekdayRaw = get('weekday').toLowerCase() as DayOfWeek;
  const hourRaw = Number(get('hour'));
  const minuteRaw = Number(get('minute'));
  const normalizedHour = hourRaw === 24 ? 0 : hourRaw;

  const validDays: DayOfWeek[] = [
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
  ];
  const dayKey: DayOfWeek = validDays.includes(weekdayRaw) ? weekdayRaw : 'monday';

  return {
    dateIso: `${year}-${month}-${day}`,
    dayKey,
    minutesOfDay: normalizedHour * 60 + minuteRaw,
    resolvedTz,
  };
}

function isMinutesWithinSpan(currentMins: number, openMins: number, closeMins: number): boolean {
  if (closeMins === openMins) return false;
  if (closeMins > openMins) {
    return currentMins >= openMins && currentMins < closeMins;
  }
  // Overnight shift (e.g., 18:00 to 01:00)
  return currentMins >= openMins || currentMins < closeMins;
}

export function computeOpeningStatus(
  openingHours: OpeningHourSlot[],
  timezone: string,
  holidayHours: { date: string; label: string; isClosed: boolean; openTime?: string; closeTime?: string }[] = [],
  now: Date = new Date()
): OpeningStatusResult {
  const { dateIso, dayKey, minutesOfDay, resolvedTz } = getLocalPartsInTimezone(now, timezone);

  if (!openingHours || openingHours.length === 0) {
    return {
      isOpen: false,
      statusLabel: 'Hours unavailable',
      detailLabel: 'Contact restaurant for opening hours',
      currentDay: dayKey,
      isHoliday: false,
      timezone: resolvedTz,
    };
  }

  // Check special holiday override first
  const holiday = holidayHours.find((h) => h.date === dateIso);
  if (holiday) {
    if (holiday.isClosed) {
      return {
        isOpen: false,
        statusLabel: 'Closed today',
        detailLabel: `${holiday.label} (Holiday hours)`,
        currentDay: dayKey,
        isHoliday: true,
        holidayLabel: holiday.label,
        timezone: resolvedTz,
      };
    }
    const openMins = parseTimeToMinutes(holiday.openTime || '');
    const closeMins = parseTimeToMinutes(holiday.closeTime || '');
    if (openMins !== null && closeMins !== null) {
      const openNow = isMinutesWithinSpan(minutesOfDay, openMins, closeMins);
      return {
        isOpen: openNow,
        statusLabel: openNow ? 'Open now' : 'Closed now',
        detailLabel: openNow
          ? `${holiday.label} · Closes at ${formatTime12Hour(holiday.closeTime!)}`
          : `${holiday.label} · ${formatTime12Hour(holiday.openTime!)} – ${formatTime12Hour(holiday.closeTime!)}`,
        currentDay: dayKey,
        isHoliday: true,
        holidayLabel: holiday.label,
        timezone: resolvedTz,
      };
    }
  }

  const todaySlot = openingHours.find((s) => s.day === dayKey);
  if (!todaySlot || todaySlot.isClosed) {
    // Find next open day
    const todayIdx = DAY_ORDER.findIndex((d) => d.key === dayKey);
    let nextLabel = 'Closed today';
    for (let offset = 1; offset <= 7; offset++) {
      const nextDay = DAY_ORDER[(todayIdx + offset) % 7];
      const nextSlot = openingHours.find((s) => s.day === nextDay.key);
      if (nextSlot && !nextSlot.isClosed && parseTimeToMinutes(nextSlot.openTime) !== null) {
        nextLabel = `Opens ${offset === 1 ? 'tomorrow' : nextDay.label} at ${formatTime12Hour(nextSlot.openTime)}`;
        break;
      }
    }
    return {
      isOpen: false,
      statusLabel: 'Closed today',
      detailLabel: nextLabel,
      currentDay: dayKey,
      isHoliday: false,
      timezone: resolvedTz,
    };
  }

  const openMins = parseTimeToMinutes(todaySlot.openTime);
  const closeMins = parseTimeToMinutes(todaySlot.closeTime);
  if (openMins === null || closeMins === null) {
    return {
      isOpen: false,
      statusLabel: 'Hours unavailable',
      detailLabel: 'Schedule not configured',
      currentDay: dayKey,
      isHoliday: false,
      timezone: resolvedTz,
    };
  }

  const openNow = isMinutesWithinSpan(minutesOfDay, openMins, closeMins);
  if (openNow) {
    return {
      isOpen: true,
      statusLabel: 'Open now',
      detailLabel: `Until ${formatTime12Hour(todaySlot.closeTime)}`,
      currentDay: dayKey,
      isHoliday: false,
      timezone: resolvedTz,
    };
  }

  // Closed right now: check if opens later today or next open day
  if (minutesOfDay < openMins) {
    return {
      isOpen: false,
      statusLabel: 'Closed now',
      detailLabel: `Opens today at ${formatTime12Hour(todaySlot.openTime)}`,
      currentDay: dayKey,
      isHoliday: false,
      timezone: resolvedTz,
    };
  }

  const todayIdx = DAY_ORDER.findIndex((d) => d.key === dayKey);
  let nextDetail = `Hours: ${formatTime12Hour(todaySlot.openTime)} – ${formatTime12Hour(todaySlot.closeTime)}`;
  for (let offset = 1; offset <= 7; offset++) {
    const nextDay = DAY_ORDER[(todayIdx + offset) % 7];
    const nextSlot = openingHours.find((s) => s.day === nextDay.key);
    if (nextSlot && !nextSlot.isClosed && parseTimeToMinutes(nextSlot.openTime) !== null) {
      nextDetail = `Opens ${offset === 1 ? 'tomorrow' : nextDay.label} at ${formatTime12Hour(nextSlot.openTime)}`;
      break;
    }
  }

  return {
    isOpen: false,
    statusLabel: 'Closed now',
    detailLabel: nextDetail,
    currentDay: dayKey,
    isHoliday: false,
    timezone: resolvedTz,
  };
}

// ====================================================================
// Special Offers Visibility & Bill Condition Validation
// ====================================================================

export function isOfferCurrentlyActive(offer: RestaurantOffer, now: Date = new Date()): boolean {
  if (!offer || !offer.isActive) return false;
  const nowMs = now.getTime();
  const startMs = new Date(offer.startsAt).getTime();
  const endMs = new Date(offer.endsAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false;
  if (endMs <= startMs) return false;
  // Never activate future offers early; hide expired offers immediately
  return nowMs >= startMs && nowMs <= endMs;
}

export function getActivePublicOffers(
  offers: RestaurantOffer[],
  now: Date = new Date()
): RestaurantOffer[] {
  return (offers || []).filter((offer) => isOfferCurrentlyActive(offer, now));
}

export function validateOfferConditions(
  offer: RestaurantOffer,
  orderSubtotal: number,
  now: Date = new Date()
): { valid: boolean; discountAmount: number; reason?: string } {
  if (!isOfferCurrentlyActive(offer, now)) {
    return { valid: false, discountAmount: 0, reason: 'This offer is not currently active.' };
  }
  const safeSubtotal = Number(orderSubtotal);
  if (!Number.isFinite(safeSubtotal) || safeSubtotal <= 0) {
    return { valid: false, discountAmount: 0, reason: 'Add items to your order first.' };
  }
  if (offer.minOrderAmount > 0 && safeSubtotal < offer.minOrderAmount) {
    return {
      valid: false,
      discountAmount: 0,
      reason: `Minimum order of ₹${offer.minOrderAmount} required for this offer.`,
    };
  }

  let discount = 0;
  if (offer.discountType === 'PERCENT') {
    const pct = Math.max(0, Math.min(100, Number(offer.discountValue) || 0));
    discount = Math.round(((safeSubtotal * pct) / 100) * 100) / 100;
    if (offer.maxDiscountAmount && offer.maxDiscountAmount > 0) {
      discount = Math.min(discount, offer.maxDiscountAmount);
    }
  } else if (offer.discountType === 'FLAT') {
    discount = Math.max(0, Math.min(safeSubtotal, Number(offer.discountValue) || 0));
  } else {
    // Complimentary item offer — does not directly subtract rupees unless configured
    discount = 0;
  }

  return { valid: true, discountAmount: discount };
}

// ====================================================================
// Table Reservation Validation, Conflict Check & Code Generation
// ====================================================================

export interface ReservationInput {
  fullName: string;
  mobileNumber: string;
  reservationDate: string; // YYYY-MM-DD
  reservationTime: string; // HH:mm
  guestCount: number;
  occasion?: string;
  celebrationDate?: string;
  honoreeName?: string;
  celebrationExtras?: string[];
  seatingPreference?: string;
  preferredTableNumber?: string;
  specialRequest?: string;
}

export function buildCelebrationSpecialRequest(input: {
  seatingPreference?: string;
  preferredTableNumber?: string;
  occasion?: string;
  celebrationDate?: string;
  honoreeName?: string;
  celebrationExtras?: string[];
  specialRequest?: string;
}): string {
  const parts: string[] = [];
  if (input.preferredTableNumber && input.preferredTableNumber.trim()) {
    parts.push(`Table ${input.preferredTableNumber.trim()}`);
  }
  if (input.seatingPreference && input.seatingPreference.trim()) {
    parts.push(`Seating: ${input.seatingPreference.trim()}`);
  }
  const occasion = (input.occasion || '').trim();
  if (occasion && occasion !== 'None' && occasion !== 'Standard Dining') {
    const celebMeta: string[] = [];
    if (input.celebrationDate && input.celebrationDate.trim()) {
      celebMeta.push(`Date: ${input.celebrationDate.trim()}`);
    }
    if (input.honoreeName && input.honoreeName.trim()) {
      celebMeta.push(`For: ${input.honoreeName.trim()}`);
    }
    if (input.celebrationExtras && input.celebrationExtras.length > 0) {
      celebMeta.push(input.celebrationExtras.join(', '));
    }
    parts.push(
      celebMeta.length > 0 ? `${occasion} (${celebMeta.join(' · ')})` : `Occasion: ${occasion}`
    );
  }
  if (input.specialRequest && input.specialRequest.trim()) {
    parts.push(input.specialRequest.trim());
  }
  return parts.join(' · ').slice(0, 300);
}

export interface FloorAvailabilitySummary {
  totalTables: number;
  availableTables: number;
  occupiedTables: number;
  reservedTables: number;
  cleaningTables: number;
  availableSeats: number;
}

export function summarizeFloorTables(
  tables: Array<{ status?: string; seating_capacity?: number; seatingCapacity?: number; is_active?: boolean; isActive?: boolean }>
): FloorAvailabilitySummary {
  const active = (tables || []).filter(
    (t) => t.is_active !== false && t.isActive !== false && t.status !== 'DISABLED' && t.status !== 'OUT_OF_SERVICE'
  );
  let availableTables = 0;
  let occupiedTables = 0;
  let reservedTables = 0;
  let cleaningTables = 0;
  let availableSeats = 0;

  active.forEach((t) => {
    const seats = Number(t.seating_capacity ?? t.seatingCapacity ?? 4) || 4;
    if (t.status === 'AVAILABLE') {
      availableTables += 1;
      availableSeats += seats;
    } else if (t.status === 'RESERVED') {
      reservedTables += 1;
    } else if (t.status === 'CLEANING') {
      cleaningTables += 1;
    } else {
      occupiedTables += 1;
    }
  });

  return {
    totalTables: active.length,
    availableTables,
    occupiedTables,
    reservedTables,
    cleaningTables,
    availableSeats,
  };
}

export function normalizeMobileNumber(raw: string): string {
  return (raw || '').replace(/[^\d+]/g, '').trim();
}

export function isValidMobileNumber(raw: string): boolean {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function generateReservationCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `RES-${suffix}`;
}

export function hasSlotConflict(
  existingReservations: TableReservation[],
  reservationDate: string,
  reservationTime: string,
  maxBookingsPerSlot: number
): boolean {
  const cap = Math.max(1, Number(maxBookingsPerSlot) || 4);
  const activeCount = (existingReservations || []).filter(
    (r) =>
      r.reservationDate === reservationDate &&
      r.reservationTime === reservationTime &&
      (r.status === 'PENDING' || r.status === 'CONFIRMED')
  ).length;
  return activeCount >= cap;
}

export function getDayOfWeekFromDateString(dateStr: string): DayOfWeek | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!match) return null;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(dt.getTime())) return null;
  const jsDay = dt.getUTCDay(); // 0 = Sun, 1 = Mon ...
  const map: DayOfWeek[] = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ];
  return map[jsDay];
}

export function validateReservationInput(
  input: ReservationInput,
  content: Pick<
    RestaurantWebsiteContent,
    'timezone' | 'openingHours' | 'holidayHours' | 'reservations'
  >,
  existingReservations: TableReservation[] = [],
  now: Date = new Date()
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!content.reservations.enabled) {
    return { valid: false, errors: ['Table reservations are currently disabled for this restaurant.'] };
  }

  const name = (input.fullName || '').trim();
  if (name.length < 2 || name.length > 80) {
    errors.push('Please enter your full name (2–80 characters).');
  }

  if (!isValidMobileNumber(input.mobileNumber)) {
    errors.push('Please enter a valid 10–15 digit mobile number.');
  }

  const guests = Number(input.guestCount);
  const maxGuests = Math.max(1, Number(content.reservations.maxGuests) || 12);
  if (!Number.isInteger(guests) || guests < 1 || guests > maxGuests) {
    errors.push(`Guest count must be between 1 and ${maxGuests}.`);
  }

  const dateStr = (input.reservationDate || '').trim();
  const timeStr = (input.reservationTime || '').trim();
  const requestedDay = getDayOfWeekFromDateString(dateStr);
  const requestedMins = parseTimeToMinutes(timeStr);

  if (!requestedDay) {
    errors.push('Please choose a valid reservation date.');
  }
  if (requestedMins === null) {
    errors.push('Please choose a valid reservation time.');
  }

  if (requestedDay && requestedMins !== null) {
    const localNow = getLocalPartsInTimezone(now, content.timezone);

    // Prevent past dates
    if (dateStr < localNow.dateIso) {
      errors.push('Reservation date cannot be in the past.');
    } else if (dateStr === localNow.dateIso && requestedMins <= localNow.minutesOfDay + 15) {
      errors.push('Please select a time at least 15 minutes from now.');
    }

    // Advance booking period check
    const maxAdvanceDays = Math.max(1, Number(content.reservations.advanceBookingDays) || 30);
    const todayUtc = new Date(`${localNow.dateIso}T00:00:00Z`).getTime();
    const reqUtc = new Date(`${dateStr}T00:00:00Z`).getTime();
    const diffDays = Math.round((reqUtc - todayUtc) / (24 * 60 * 60 * 1000));
    if (diffDays > maxAdvanceDays) {
      errors.push(`Reservations can be booked up to ${maxAdvanceDays} days in advance.`);
    }

    // Check holiday or regular opening hours
    const holiday = (content.holidayHours || []).find((h) => h.date === dateStr);
    if (holiday) {
      if (holiday.isClosed) {
        errors.push(`The restaurant is closed on ${dateStr} (${holiday.label}).`);
      } else {
        const hOpen = parseTimeToMinutes(holiday.openTime || '');
        const hClose = parseTimeToMinutes(holiday.closeTime || '');
        if (hOpen !== null && hClose !== null && !isMinutesWithinSpan(requestedMins, hOpen, hClose)) {
          errors.push(
            `Selected time is outside holiday hours (${formatTime12Hour(holiday.openTime!)} – ${formatTime12Hour(holiday.closeTime!)}).`
          );
        }
      }
    } else {
      const slot = (content.openingHours || []).find((s) => s.day === requestedDay);
      if (!slot || slot.isClosed) {
        errors.push(`The restaurant is closed on ${requestedDay.charAt(0).toUpperCase() + requestedDay.slice(1)}s.`);
      } else {
        const openM = parseTimeToMinutes(slot.openTime);
        const closeM = parseTimeToMinutes(slot.closeTime);
        if (openM !== null && closeM !== null && !isMinutesWithinSpan(requestedMins, openM, closeM)) {
          errors.push(
            `Please choose a time within business hours (${formatTime12Hour(slot.openTime)} – ${formatTime12Hour(slot.closeTime)}).`
          );
        }
      }
    }

    // Allowed slots check (if owner configured specific slots)
    if (
      content.reservations.timeSlots &&
      content.reservations.timeSlots.length > 0 &&
      !content.reservations.timeSlots.includes(timeStr)
    ) {
      errors.push('Selected time slot is not available for online reservations.');
    }

    // Slot conflict check
    if (
      hasSlotConflict(
        existingReservations,
        dateStr,
        timeStr,
        content.reservations.maxBookingsPerSlot
      )
    ) {
      errors.push('This time slot is fully booked. Please select another time.');
    }
  }

  if (input.specialRequest && input.specialRequest.trim().length > 300) {
    errors.push('Special request must be 300 characters or fewer.');
  }

  return { valid: errors.length === 0, errors };
}

// ====================================================================
// Contact Form Validation & Spam Protection
// ====================================================================

export const DPDP_INQUIRY_NOTICE_VERSION = 'DPDP-2023-v1';
export const DPDP_INQUIRY_PURPOSE =
  'Responding to your restaurant inquiry, private event or catering request, and direct staff callback.';

export interface ContactSubmissionInput {
  fullName: string;
  mobileNumber: string;
  subject: string;
  message: string;
  honeypot?: string;
  dpdpConsentGiven?: boolean;
  requireConsent?: boolean;
}

export function validateContactSubmission(input: ContactSubmissionInput): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  // Silent spam trap if bots fill hidden honeypot field
  if ((input.honeypot || '').trim().length > 0) {
    return { valid: false, errors: ['Unable to submit message. Please try again.'] };
  }

  if ((input.fullName || '').trim().length < 2 || (input.fullName || '').trim().length > 80) {
    errors.push('Please enter your name (2–80 characters).');
  }
  if (!isValidMobileNumber(input.mobileNumber)) {
    errors.push('Please enter a valid 10–15 digit mobile number.');
  }
  if ((input.subject || '').trim().length < 3 || (input.subject || '').trim().length > 120) {
    errors.push('Please enter a brief subject (3–120 characters).');
  }
  if ((input.message || '').trim().length < 10 || (input.message || '').trim().length > 1000) {
    errors.push('Please enter a message between 10 and 1,000 characters.');
  }
  if (input.dpdpConsentGiven === false || (input.requireConsent && input.dpdpConsentGiven !== true)) {
    errors.push(
      'Please tick the DPDP Act 2023 consent checkbox to allow us to respond to your inquiry.'
    );
  }

  return { valid: errors.length === 0, errors };
}

export function checkContactSpamCooldown(
  lastSubmittedAtMs: number | null,
  nowMs: number = Date.now(),
  cooldownMs: number = 60_000
): { allowed: boolean; waitSeconds: number } {
  if (!lastSubmittedAtMs) return { allowed: true, waitSeconds: 0 };
  const elapsed = nowMs - lastSubmittedAtMs;
  if (elapsed >= cooldownMs) return { allowed: true, waitSeconds: 0 };
  return { allowed: false, waitSeconds: Math.ceil((cooldownMs - elapsed) / 1000) };
}

// ====================================================================
// Gallery File & Image URL Validation
// ====================================================================

export const ALLOWED_GALLERY_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_GALLERY_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

export function validateGalleryImageFile(file: {
  type: string;
  size: number;
  name?: string;
}): { valid: boolean; error?: string } {
  if (!ALLOWED_GALLERY_MIME_TYPES.includes(file.type)) {
    return {
      valid: false,
      error: 'Unsupported file type. Please upload a JPEG, PNG, or WebP image.',
    };
  }
  if (file.size <= 0 || file.size > MAX_GALLERY_FILE_BYTES) {
    return {
      valid: false,
      error: 'Image size must be under 2 MB.',
    };
  }
  return { valid: true };
}

export function isValidPublicImageUrl(url: string): boolean {
  const clean = (url || '').trim();
  if (!clean) return false;
  if (clean.startsWith('data:image/jpeg;base64,') || clean.startsWith('data:image/png;base64,') || clean.startsWith('data:image/webp;base64,')) {
    // Keep Firestore doc sizes safely well under 1 MiB
    return clean.length <= 450_000;
  }
  if (clean.startsWith('/') || clean.startsWith('https://') || clean.startsWith('http://')) {
    return clean.length <= 1000;
  }
  return false;
}

export function isValidGalleryCategory(category: string): category is GalleryCategory {
  return category === 'INTERIOR' || category === 'FOOD' || category === 'EVENTS';
}

// ====================================================================
// Schema.org Restaurant Structured Data (JSON-LD)
// Strictly public restaurant details only — zero private customer/order data.
// ====================================================================

export function buildRestaurantJsonLd(
  content: RestaurantWebsiteContent,
  canonicalUrl: string
): Record<string, unknown> {
  const openingHoursSpecification = (content.openingHours || [])
    .filter((slot) => !slot.isClosed && slot.openTime && slot.closeTime)
    .map((slot) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: DAY_ORDER.find((d) => d.key === slot.day)?.schemaDay || slot.label,
      opens: slot.openTime,
      closes: slot.closeTime,
    }));

  const sameAs = Object.values(content.socialLinks || {}).filter(
    (u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u.trim())
  );

  const schema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: content.restaurantName,
    description: content.shortDescription || content.tagline,
    url: canonicalUrl,
    servesCuisine: content.cuisineType || undefined,
    telephone: content.publicPhone || undefined,
    address: content.publicAddress
      ? {
          '@type': 'PostalAddress',
          streetAddress: content.publicAddress,
          addressLocality: content.city || undefined,
        }
      : undefined,
    openingHoursSpecification:
      openingHoursSpecification.length > 0 ? openingHoursSpecification : undefined,
    acceptsReservations: content.reservations.enabled,
    sameAs: sameAs.length > 0 ? sameAs : undefined,
  };

  if (content.heroCoverImageUrl && /^https?:\/\//i.test(content.heroCoverImageUrl)) {
    schema.image = content.heroCoverImageUrl;
  }
  if (content.showPublicEmail && content.publicEmail) {
    schema.email = content.publicEmail;
  }

  return schema;
}
