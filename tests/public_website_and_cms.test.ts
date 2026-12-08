import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_OPENING_HOURS,
  DEFAULT_RESERVATION_SLOTS,
  buildCelebrationSpecialRequest,
  buildRestaurantJsonLd,
  DPDP_INQUIRY_NOTICE_VERSION,
  DPDP_INQUIRY_PURPOSE,
  checkContactSpamCooldown,
  computeOpeningStatus,
  generateReservationCode,
  getActivePublicOffers,
  hasSlotConflict,
  isOfferCurrentlyActive,
  isValidHexColor,
  isValidPublicImageUrl,
  resolveButtonRadiusClass,
  resolveFontPairing,
  resolveThemePresetColors,
  sanitizeRestaurantSlug,
  summarizeFloorTables,
  validateContactSubmission,
  validateGalleryImageFile,
  validateOfferConditions,
  validateReservationInput,
} from '../src/services/websiteLogic';
import {
  buildDefaultGalleryImages,
  websiteRepository,
} from '../src/services/firebase/websiteRepository';
import { dbAdapter } from '../src/services/databaseAdapter';
import {
  buildOnlineUpiUri,
  calculateOnlineOrderTotals,
  generateOnlineOrderCode,
  validateOnlineOrderAddress,
  validateOnlinePaymentInput,
} from '../src/services/onlineOrderLogic';
import { RestaurantOffer, RestaurantWebsiteContent, TableReservation } from '../src/types/website';

const ROOT = process.cwd();

function makeSampleOffer(overrides: Partial<RestaurantOffer> = {}): RestaurantOffer {
  return {
    id: 'offer-1',
    restaurantId: 'rest-001-main',
    title: 'Weekday Lunch Special',
    description: 'Enjoy 15% off on orders above ₹800',
    discountLabel: '15% OFF',
    discountType: 'PERCENT',
    discountValue: 15,
    minOrderAmount: 800,
    maxDiscountAmount: 250,
    promoCode: 'LUNCH15',
    startsAt: '2026-01-01T00:00:00Z',
    endsAt: '2026-12-31T23:59:59Z',
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeSampleContent(overrides: Partial<RestaurantWebsiteContent> = {}): RestaurantWebsiteContent {
  return {
    restaurantName: 'Spice Garden Kitchen',
    tagline: 'Seasonal wood-fired Indian cuisine',
    shortDescription: 'Crafted daily with whole spices and open-hearth cooking.',
    cuisineType: 'Modern Indian',
    speciality: 'Clay Oven & Slow-Simmered Curries',
    yearsExperience: 12,
    aboutHeading: 'Our Kitchen & Story',
    aboutStory: 'Born from family recipes refined over twelve years of hearth cooking.',
    aboutImages: [],
    facilities: ['Air-Conditioned Dining', 'Valet Parking', 'Private Dining Room'],
    highlights: [
      { id: 'h1', title: 'Fresh Daily Prep', description: 'Whole spices roasted in-house every morning.' },
    ],
    featuredDishIds: [],
    heroCoverImageUrl: 'https://example.com/hero.jpg',
    heroPrimaryCtaLabel: 'Order Online',
    heroSecondaryCtaLabel: 'Book a Table',
    heroTertiaryCtaLabel: 'Explore Menu',
    logoUrl: '',
    faviconUrl: '',
    themePreset: 'WARM_EDITORIAL',
    primaryColor: '#B44B1E',
    secondaryColor: '#26211D',
    backgroundColor: '#FBF8F3',
    fontPairing: 'PLAYFAIR_JAKARTA',
    buttonStyle: 'ROUNDED',
    timezone: 'Asia/Kolkata',
    openingHours: DEFAULT_OPENING_HOURS,
    holidayHours: [],
    publicPhone: '+91 98765 43210',
    publicEmail: 'hello@spicegarden.example',
    showPublicEmail: false,
    publicAddress: '42 Heritage Courtyard, Indiranagar',
    city: 'Bengaluru',
    googleMapsUrl: 'https://maps.google.com/?q=Bengaluru',
    googleMapsEmbedUrl: '',
    socialLinks: {
      instagram: 'https://instagram.com/spicegarden',
    },
    reservations: {
      enabled: true,
      maxGuests: 10,
      advanceBookingDays: 30,
      maxBookingsPerSlot: 2,
      timeSlots: DEFAULT_RESERVATION_SLOTS,
      confirmationNotice: 'Requests are confirmed by our host desk shortly.',
    },
    visibility: {
      about: true,
      popularDishes: true,
      menu: true,
      offers: true,
      gallery: true,
      highlights: true,
      reviews: true,
      reservations: true,
      contact: true,
    },
    seoTitle: 'Spice Garden Kitchen | Modern Indian Dining',
    seoDescription: 'Order online or reserve a table at Spice Garden Kitchen.',
    privacyPolicyText: 'We collect reservation and contact details strictly to serve your visit.',
    termsText: 'Menu prices and availability are maintained by the restaurant.',
    ...overrides,
  };
}

describe('Public Website Pure Business Logic', () => {
  it('sanitizes restaurant slugs, hex colors, theme presets, fonts, and button styles', () => {
    expect(sanitizeRestaurantSlug('  The Royal Spice & Co.! ')).toBe('the-royal-spice-co');
    expect(sanitizeRestaurantSlug('   ', 'bistro')).toBe('bistro');
    expect(isValidHexColor('#B44B1E')).toBe(true);
    expect(isValidHexColor('#fff')).toBe(true);
    expect(isValidHexColor('javascript:alert(1)')).toBe(false);
    expect(resolveButtonRadiusClass('SHARP')).toBe('rounded-none');
    expect(resolveButtonRadiusClass('PILL')).toBe('rounded-full');
    expect(resolveFontPairing('CORMORANT_MANROPE').headingFont).toContain('Cormorant Garamond');
    expect(resolveThemePresetColors('DARK_EMBER').isDark).toBe(true);
    expect(resolveThemePresetColors('BOTANICAL_MINIMAL').isDark).toBe(false);
  });

  it('computes opening status accurately in restaurant timezone, closed days, overnight spans, and holidays', () => {
    // 2026-06-15 is a Monday. 13:00 IST = 07:30 UTC
    const openMonday = new Date('2026-06-15T07:30:00Z');
    const openResult = computeOpeningStatus(DEFAULT_OPENING_HOURS, 'Asia/Kolkata', [], openMonday);
    expect(openResult.isOpen).toBe(true);
    expect(openResult.statusLabel).toBe('Open now');
    expect(openResult.currentDay).toBe('monday');

    // 09:00 IST = 03:30 UTC (before 11:30 open)
    const beforeOpen = new Date('2026-06-15T03:30:00Z');
    const beforeResult = computeOpeningStatus(DEFAULT_OPENING_HOURS, 'Asia/Kolkata', [], beforeOpen);
    expect(beforeResult.isOpen).toBe(false);
    expect(beforeResult.statusLabel).toBe('Closed now');
    expect(beforeResult.detailLabel).toContain('11:30 AM');

    // Closed day override (Monday closed)
    const closedMondayHours = DEFAULT_OPENING_HOURS.map((h) =>
      h.day === 'monday' ? { ...h, isClosed: true } : h
    );
    const closedDayRes = computeOpeningStatus(closedMondayHours, 'Asia/Kolkata', [], openMonday);
    expect(closedDayRes.isOpen).toBe(false);
    expect(closedDayRes.statusLabel).toBe('Closed today');
    expect(closedDayRes.detailLabel).toContain('tomorrow');

    // Holiday closed override takes precedence
    const holidayClosed = computeOpeningStatus(
      DEFAULT_OPENING_HOURS,
      'Asia/Kolkata',
      [{ date: '2026-06-15', label: 'Founders Day', isClosed: true }],
      openMonday
    );
    expect(holidayClosed.isOpen).toBe(false);
    expect(holidayClosed.isHoliday).toBe(true);
    expect(holidayClosed.detailLabel).toContain('Founders Day');

    // Overnight shift: 18:00 to 01:00 -> 00:30 IST (19:00 UTC previous day) should be open
    const overnightHours = DEFAULT_OPENING_HOURS.map((h) => ({
      ...h,
      openTime: '18:00',
      closeTime: '01:00',
    }));
    const lateNight = new Date('2026-06-15T19:00:00Z'); // 00:30 IST on June 16
    expect(computeOpeningStatus(overnightHours, 'Asia/Kolkata', [], lateNight).isOpen).toBe(true);

    // Unconfigured hours never falsely report Open now
    const emptyHoursRes = computeOpeningStatus([], 'Asia/Kolkata', [], openMonday);
    expect(emptyHoursRes.isOpen).toBe(false);
    expect(emptyHoursRes.statusLabel).toBe('Hours unavailable');
  });

  it('filters expired/future/disabled offers and validates minimum bill & discount caps', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    const active = makeSampleOffer({ id: 'active' });
    const disabled = makeSampleOffer({ id: 'disabled', isActive: false });
    const expired = makeSampleOffer({ id: 'expired', endsAt: '2026-05-01T00:00:00Z' });
    const future = makeSampleOffer({ id: 'future', startsAt: '2026-07-01T00:00:00Z' });

    expect(isOfferCurrentlyActive(active, now)).toBe(true);
    expect(isOfferCurrentlyActive(disabled, now)).toBe(false);
    expect(isOfferCurrentlyActive(expired, now)).toBe(false);
    expect(isOfferCurrentlyActive(future, now)).toBe(false);

    const visible = getActivePublicOffers([active, disabled, expired, future], now);
    expect(visible.map((o) => o.id)).toEqual(['active']);

    // Minimum order check
    const belowMin = validateOfferConditions(active, 500, now);
    expect(belowMin.valid).toBe(false);
    expect(belowMin.discountAmount).toBe(0);

    // Percent discount with cap (15% of 3000 = 450 -> capped at 250)
    const capped = validateOfferConditions(active, 3000, now);
    expect(capped.valid).toBe(true);
    expect(capped.discountAmount).toBe(250);

    // Flat discount
    const flatOffer = makeSampleOffer({
      discountType: 'FLAT',
      discountValue: 150,
      minOrderAmount: 400,
    });
    expect(validateOfferConditions(flatOffer, 600, now)).toEqual({
      valid: true,
      discountAmount: 150,
    });
  });

  it('validates table reservations against past dates, closed days, hours, max guests, and slot capacity', () => {
    const now = new Date('2026-06-15T06:00:00Z'); // 11:30 IST Monday
    const content = makeSampleContent();

    // Valid future booking
    const ok = validateReservationInput(
      {
        fullName: 'Aarav Sharma',
        mobileNumber: '+91 9876543210',
        reservationDate: '2026-06-16',
        reservationTime: '19:30',
        guestCount: 4,
      },
      content,
      [],
      now
    );
    expect(ok.valid).toBe(true);

    // Past date rejected
    const past = validateReservationInput(
      {
        fullName: 'Aarav Sharma',
        mobileNumber: '9876543210',
        reservationDate: '2026-06-14',
        reservationTime: '19:30',
        guestCount: 2,
      },
      content,
      [],
      now
    );
    expect(past.valid).toBe(false);
    expect(past.errors.some((e) => e.toLowerCase().includes('past'))).toBe(true);

    // Exceeds max guests
    const tooMany = validateReservationInput(
      {
        fullName: 'Aarav Sharma',
        mobileNumber: '9876543210',
        reservationDate: '2026-06-16',
        reservationTime: '19:30',
        guestCount: 15,
      },
      content,
      [],
      now
    );
    expect(tooMany.valid).toBe(false);

    // Closed holiday date rejected
    const holidayContent = makeSampleContent({
      holidayHours: [{ date: '2026-06-18', label: 'Maintenance', isClosed: true }],
    });
    const onHoliday = validateReservationInput(
      {
        fullName: 'Aarav Sharma',
        mobileNumber: '9876543210',
        reservationDate: '2026-06-18',
        reservationTime: '19:30',
        guestCount: 2,
      },
      holidayContent,
      [],
      now
    );
    expect(onHoliday.valid).toBe(false);

    // Slot conflict check when 2 active bookings fill maxBookingsPerSlot = 2
    const existing: TableReservation[] = [
      {
        id: 'r1',
        restaurantId: 'rest-001-main',
        reservationCode: 'RES-AAA111',
        fullName: 'Guest 1',
        mobileNumber: '9999999991',
        reservationDate: '2026-06-16',
        reservationTime: '19:30',
        guestCount: 2,
        status: 'PENDING',
        phoneVerificationStatus: 'UNVERIFIED',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      {
        id: 'r2',
        restaurantId: 'rest-001-main',
        reservationCode: 'RES-BBB222',
        fullName: 'Guest 2',
        mobileNumber: '9999999992',
        reservationDate: '2026-06-16',
        reservationTime: '19:30',
        guestCount: 4,
        status: 'CONFIRMED',
        phoneVerificationStatus: 'STAFF_VERIFIED',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    ];
    expect(hasSlotConflict(existing, '2026-06-16', '19:30', 2)).toBe(true);
    expect(hasSlotConflict(existing, '2026-06-16', '20:00', 2)).toBe(false);

    const conflict = validateReservationInput(
      {
        fullName: 'Aarav Sharma',
        mobileNumber: '9876543210',
        reservationDate: '2026-06-16',
        reservationTime: '19:30',
        guestCount: 2,
      },
      content,
      existing,
      now
    );
    expect(conflict.valid).toBe(false);
    expect(conflict.errors.some((e) => e.toLowerCase().includes('fully booked'))).toBe(true);

    // Reservation code format
    expect(generateReservationCode()).toMatch(/^RES-[A-Z0-9]{6}$/);
  });

  it('enforces contact form validation, honeypot spam trap, and cooldown window', () => {
    const valid = validateContactSubmission({
      fullName: 'Priya Verma',
      mobileNumber: '9876543210',
      subject: 'Private birthday dinner',
      message: 'We would like to inquire about hosting a group of 14 guests next Friday.',
    });
    expect(valid.valid).toBe(true);

    const honeypotBot = validateContactSubmission({
      fullName: 'Bot User',
      mobileNumber: '9876543210',
      subject: 'Spam offer',
      message: 'Buy cheap backlinks right now on our website!',
      honeypot: 'http://spam.example',
    });
    expect(honeypotBot.valid).toBe(false);

    const nowMs = 1_700_000_000_000;
    const blockedCooldown = checkContactSpamCooldown(nowMs - 20_000, nowMs, 60_000);
    expect(blockedCooldown.allowed).toBe(false);
    expect(blockedCooldown.waitSeconds).toBe(40);

    const clearedCooldown = checkContactSpamCooldown(nowMs - 65_000, nowMs, 60_000);
    expect(clearedCooldown.allowed).toBe(true);
  });

  it('requires explicit DPDP Act 2023 consent on contact inquiries and stores consent audit metadata', async () => {
    const missingConsent = validateContactSubmission({
      fullName: 'Priya Verma',
      mobileNumber: '9876543210',
      subject: 'Corporate Event Inquiry',
      message: 'We want to book a private dining area for 18 colleagues next Saturday.',
      requireConsent: true,
    });
    expect(missingConsent.valid).toBe(false);
    expect(missingConsent.errors.some((e) => e.toLowerCase().includes('consent'))).toBe(true);

    const declinedConsent = validateContactSubmission({
      fullName: 'Priya Verma',
      mobileNumber: '9876543210',
      subject: 'Corporate Event Inquiry',
      message: 'We want to book a private dining area for 18 colleagues next Saturday.',
      dpdpConsentGiven: false,
      requireConsent: true,
    });
    expect(declinedConsent.valid).toBe(false);

    const restId = 'rest-dpdp-test';
    await expect(
      websiteRepository.submitContactMessage(restId, {
        fullName: 'Priya Verma',
        mobileNumber: '9876543210',
        subject: 'Corporate Event Inquiry',
        message: 'We want to book a private dining area for 18 colleagues next Saturday.',
        dpdpConsentGiven: false,
      })
    ).rejects.toThrow(/consent|DPDP/i);

    const saved = await websiteRepository.submitContactMessage(restId, {
      fullName: 'Priya Verma',
      mobileNumber: '9876543210',
      subject: 'Corporate Event Inquiry',
      message: 'We want to book a private dining area for 18 colleagues next Saturday.',
      dpdpConsentGiven: true,
    });
    expect(saved.dpdpConsentGiven).toBe(true);
    expect(saved.dpdpNoticeVersion).toBe(DPDP_INQUIRY_NOTICE_VERSION);
    expect(saved.dpdpPurpose).toBe(DPDP_INQUIRY_PURPOSE);
    expect(typeof saved.dpdpConsentTimestamp).toBe('string');
    expect(saved.dpdpConsentTimestamp!.length).toBeGreaterThan(10);
  });

  it('validates gallery image MIME types, file size limits, and safe image URLs', () => {
    expect(validateGalleryImageFile({ type: 'image/jpeg', size: 500_000 }).valid).toBe(true);
    expect(validateGalleryImageFile({ type: 'image/webp', size: 1_200_000 }).valid).toBe(true);
    expect(validateGalleryImageFile({ type: 'image/svg+xml', size: 12_000 }).valid).toBe(false);
    expect(validateGalleryImageFile({ type: 'application/pdf', size: 50_000 }).valid).toBe(false);
    expect(validateGalleryImageFile({ type: 'image/png', size: 3_000_000 }).valid).toBe(false);

    expect(isValidPublicImageUrl('https://cdn.example.com/dish.jpg')).toBe(true);
    expect(isValidPublicImageUrl('/assets/photo.jpg')).toBe(true);
    expect(isValidPublicImageUrl('javascript:alert(1)')).toBe(false);
  });

  it('builds Schema.org Restaurant JSON-LD strictly from public restaurant info', () => {
    const content = makeSampleContent({ showPublicEmail: false });
    const jsonLd = buildRestaurantJsonLd(content, 'https://restoos-kohl.vercel.app/r/spice-garden');
    expect(jsonLd['@type']).toBe('Restaurant');
    expect(jsonLd.name).toBe('Spice Garden Kitchen');
    expect(jsonLd.email).toBeUndefined(); // Private email hidden when showPublicEmail is false
    expect(Array.isArray(jsonLd.openingHoursSpecification)).toBe(true);
  });

  it('keeps draft edits isolated from published website content until Owner publishes', async () => {
    const restId = 'rest-draft-isolation-test';
    const initial = await websiteRepository.getWebsiteConfig(restId);
    const originalPublishedTitle = initial.published.restaurantName;

    const updatedDraft: RestaurantWebsiteContent = {
      ...initial.draft,
      restaurantName: 'Draft Only Renamed Bistro',
    };
    await websiteRepository.saveDraft(restId, updatedDraft, initial.slug, 'owner-test');

    const afterDraft = await websiteRepository.getWebsiteConfig(restId);
    expect(afterDraft.draft.restaurantName).toBe('Draft Only Renamed Bistro');
    expect(afterDraft.published.restaurantName).toBe(originalPublishedTitle);

    await websiteRepository.publishWebsite(restId, 'owner-test');
    const afterPublish = await websiteRepository.getWebsiteConfig(restId);
    expect(afterPublish.isPublished).toBe(true);
    expect(afterPublish.published.restaurantName).toBe('Draft Only Renamed Bistro');
  });
});

describe('Public Website Firestore Security Rules Regression Guards', () => {
  it('enforces multi-tenant RBAC, no public PII listing, and pending-only reservation creation in firestore.rules', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

    // All 6 public website CMS collections exist in firestore.rules
    expect(rules).toContain('match /websiteConfigs/{restaurantId}');
    expect(rules).toContain('match /restaurantOffers/{offerId}');
    expect(rules).toContain('match /galleryImages/{imageId}');
    expect(rules).toContain('match /tableReservations/{reservationId}');
    expect(rules).toContain('match /contactMessages/{messageId}');
    expect(rules).toContain('match /customerReviews/{reviewId}');

    // Public reservations must start PENDING + UNVERIFIED and cannot be listed publicly
    expect(rules).toContain("request.resource.data.status == 'PENDING'");
    expect(rules).toContain("request.resource.data.phoneVerificationStatus == 'UNVERIFIED'");
    expect(rules).toContain('allow list: if isStaffOf(resource.data.restaurantId);');

    // Contact messages must never be publicly readable
    expect(rules).toContain('match /contactMessages/{messageId}');
    expect(rules).toContain('allow read: if isStaffOf(resource.data.restaurantId);');
    expect(rules).toContain('allow create: if isValidContactMessage(request.resource.data)');

    // Customer reviews are only publicly readable when explicitly approved by Owner/Admin
    expect(rules).toContain('resource.data.isApproved == true');

    // Online orders follow payment-first creation, code-based lookup, and staff-only listing
    expect(rules).toContain('match /onlineOrders/{orderId}');
    expect(rules).toContain("request.resource.data.status == 'PENDING_VERIFICATION'");
    expect(rules).toContain("request.resource.data.paymentStatus == 'SUBMITTED_ONLINE'");

    // Staff can manage menu items (add, edit, out-of-stock, delete, upload compressed dish photos)
    expect(rules).toContain("isValidOptionalString('imageUrl', 0, 450000)");
    expect(rules).toContain('match /menuItems/{itemId}');
    expect(rules).toContain('allow delete: if isStaffOf(resource.data.restaurantId);');
  });
});

describe('Online Ordering Checkout Logic & Staff Menu Management', () => {
  it('computes totals with GST & free-delivery threshold, builds UPI URI, and validates payment + address steps', () => {
    expect(generateOnlineOrderCode()).toMatch(/^ONL-[A-Z0-9]{6}$/);

    const items = [
      { menuItemId: 'm1', name: 'Paneer Tikka', isVeg: true, quantity: 1, unitPrice: 300, totalPrice: 300 },
    ];
    const deliveryLow = calculateOnlineOrderTotals(items, 2.5, 2.5, 'DELIVERY', 40, 500);
    expect(deliveryLow.subtotal).toBe(300);
    expect(deliveryLow.cgstAmount).toBe(7.5);
    expect(deliveryLow.sgstAmount).toBe(7.5);
    expect(deliveryLow.deliveryFee).toBe(40);
    expect(deliveryLow.totalAmount).toBe(355);

    const deliveryFree = calculateOnlineOrderTotals(
      [{ menuItemId: 'm2', name: 'Biryani Platter', isVeg: false, quantity: 2, unitPrice: 300, totalPrice: 600 }],
      2.5,
      2.5,
      'DELIVERY',
      40,
      500
    );
    expect(deliveryFree.deliveryFee).toBe(0);
    expect(deliveryFree.totalAmount).toBe(630);

    const pickupTotals = calculateOnlineOrderTotals(items, 2.5, 2.5, 'PICKUP', 40, 500);
    expect(pickupTotals.deliveryFee).toBe(0);

    const upi = buildOnlineUpiUri({
      upiId: 'restoos@upi',
      merchantName: 'Spice Garden Kitchen',
      amount: 355,
      orderNote: 'Online Order',
    });
    expect(upi).toContain('upi://pay?');
    expect(upi).toContain('pa=restoos%40upi');
    expect(upi).toContain('am=355.00');

    expect(
      validateOnlinePaymentInput({
        paymentMethod: 'UPI_QR',
        paymentReference: '123',
        paymentConfirmed: false,
        totalAmount: 355,
      }).valid
    ).toBe(false);
    expect(
      validateOnlinePaymentInput({
        paymentMethod: 'UPI_QR',
        paymentReference: 'UTR429088112233',
        paymentConfirmed: true,
        totalAmount: 355,
      }).valid
    ).toBe(true);

    expect(
      validateOnlineOrderAddress({
        fullName: 'Rohan Mehta',
        mobileNumber: '9876543210',
        fulfillmentType: 'DELIVERY',
        addressLine1: 'Flat 4B, Sunrise Residency, MG Road',
        city: 'Bengaluru',
        pincode: '560038',
      }).valid
    ).toBe(true);

    expect(
      validateOnlineOrderAddress({
        fullName: 'Rohan Mehta',
        mobileNumber: '9876543210',
        fulfillmentType: 'DELIVERY',
        addressLine1: 'Short',
        city: 'B',
        pincode: '12',
      }).valid
    ).toBe(false);

    expect(
      validateOnlineOrderAddress({
        fullName: 'Rohan Mehta',
        mobileNumber: '9876543210',
        fulfillmentType: 'PICKUP',
        addressLine1: '',
        city: '',
        pincode: '',
      }).valid
    ).toBe(true);
  });

  it('persists online orders, tracks by code, updates staff status, and supports staff menu add/edit/out-of-stock/delete', async () => {
    const restId = 'rest-online-order-test';
    const created = await websiteRepository.createOnlineOrder({
      restaurantId: restId,
      items: [
        { menuItemId: 'dish-1', name: 'Butter Garlic Naan', isVeg: true, quantity: 2, unitPrice: 90, totalPrice: 180 },
      ],
      paymentMethod: 'UPI_QR',
      paymentReference: 'UPI9988776655',
      paymentConfirmed: true,
      address: {
        fullName: 'Ananya Verma',
        mobileNumber: '9876543210',
        fulfillmentType: 'DELIVERY',
        addressLine1: '18 Indiranagar 100ft Road',
        landmark: 'Near Metro Pillar 42',
        city: 'Bengaluru',
        pincode: '560038',
      },
      cgstRate: 2.5,
      sgstRate: 2.5,
    });

    expect(created.orderCode).toMatch(/^ONL-[A-Z0-9]{6}$/);
    expect(created.status).toBe('PENDING_VERIFICATION');
    expect(created.paymentStatus).toBe('SUBMITTED_ONLINE');

    const lookedUp = await websiteRepository.getOnlineOrderByCode(restId, created.orderCode);
    expect(lookedUp?.orderId).toBe(created.orderId);

    const confirmed = await websiteRepository.updateOnlineOrderStatus(created.orderId, 'CONFIRMED', 'Verified UTR');
    expect(confirmed?.status).toBe('CONFIRMED');
    expect(confirmed?.paymentStatus).toBe('VERIFIED_PAID');

    // Staff menu lifecycle: add -> mark out of stock -> delete
    dbAdapter.addMenuItem({
      category_id: dbAdapter.getCategories()[0]?.id || 'cat-1',
      name: 'Test Staff Special Dish',
      base_price: 299,
      is_veg: true,
      spicy_level: 1,
      prep_time_minutes: 12,
      image_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      description: 'Added by staff in test',
      is_available: true,
    });
    const added = dbAdapter.getMenuItems().find((m) => m.name === 'Test Staff Special Dish');
    expect(added).toBeDefined();
    expect(added!.is_available).toBe(true);

    dbAdapter.updateMenuItem(added!.id, { is_available: false });
    expect(dbAdapter.getMenuItems().find((m) => m.id === added!.id)?.is_available).toBe(false);

    dbAdapter.deleteMenuItem(added!.id);
    expect(dbAdapter.getMenuItems().some((m) => m.id === added!.id)).toBe(false);
  });

  it('summarizes live floor table availability, formats birthday celebration notes, and includes full cafe & restaurant tour defaults', () => {
    const summary = summarizeFloorTables([
      { status: 'AVAILABLE', seating_capacity: 4, is_active: true },
      { status: 'AVAILABLE', seating_capacity: 6, is_active: true },
      { status: 'OCCUPIED', seating_capacity: 4, is_active: true },
      { status: 'RESERVED', seating_capacity: 2, is_active: true },
      { status: 'CLEANING', seating_capacity: 4, is_active: true },
      { status: 'OUT_OF_SERVICE', seating_capacity: 8, is_active: true },
      { status: 'AVAILABLE', seating_capacity: 2, is_active: false },
    ]);
    expect(summary.totalTables).toBe(5);
    expect(summary.availableTables).toBe(2);
    expect(summary.occupiedTables).toBe(1);
    expect(summary.reservedTables).toBe(1);
    expect(summary.cleaningTables).toBe(1);
    expect(summary.availableSeats).toBe(10);

    const celebText = buildCelebrationSpecialRequest({
      preferredTableNumber: 'T-05',
      seatingPreference: 'Outdoor Courtyard',
      occasion: 'Birthday',
      celebrationDate: '2026-12-28',
      honoreeName: 'Aarav',
      celebrationExtras: ['Birthday Cake Setup', 'Balloons & Table Decor'],
      specialRequest: 'Window side please',
    });
    expect(celebText).toContain('Table T-05');
    expect(celebText).toContain('Birthday');
    expect(celebText).toContain('Aarav');
    expect(celebText.length).toBeLessThanOrEqual(300);

    const defaultTour = buildDefaultGalleryImages('rest-001-main');
    expect(defaultTour.length).toBeGreaterThanOrEqual(6);
    expect(new Set(defaultTour.map((img) => img.category))).toEqual(
      new Set(['INTERIOR', 'FOOD', 'EVENTS'])
    );
  });
});

