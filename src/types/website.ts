// ====================================================================
// RESTO OS - Public Restaurant Website & CMS Domain Types
// ====================================================================

export type WebsiteThemePreset =
  | 'WARM_EDITORIAL'
  | 'BISTRO_CLASSIC'
  | 'DARK_EMBER'
  | 'BOTANICAL_MINIMAL';

export type WebsiteFontPairing =
  | 'PLAYFAIR_JAKARTA'
  | 'FRAUNCES_DM'
  | 'CORMORANT_MANROPE'
  | 'BRICOLAGE_JAKARTA';

export type WebsiteButtonStyle = 'SHARP' | 'ROUNDED' | 'PILL';

export type DayOfWeek =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export interface OpeningHourSlot {
  day: DayOfWeek;
  label: string;
  isClosed: boolean;
  openTime: string; // HH:mm 24-hour format
  closeTime: string; // HH:mm 24-hour format
}

export interface HolidayHourOverride {
  id: string;
  date: string; // YYYY-MM-DD
  label: string;
  isClosed: boolean;
  openTime?: string;
  closeTime?: string;
}

export interface OpeningStatusResult {
  isOpen: boolean;
  statusLabel: string;
  detailLabel: string;
  currentDay: DayOfWeek;
  isHoliday: boolean;
  holidayLabel?: string;
  timezone: string;
}

export interface WebsiteHighlight {
  id: string;
  title: string;
  description: string;
}

export interface WebsiteSectionVisibility {
  about: boolean;
  popularDishes: boolean;
  menu: boolean;
  offers: boolean;
  gallery: boolean;
  highlights: boolean;
  reviews: boolean;
  reservations: boolean;
  contact: boolean;
}

export interface WebsiteReservationSettings {
  enabled: boolean;
  maxGuests: number;
  advanceBookingDays: number;
  timeSlots: string[]; // HH:mm 24-hour format
  maxBookingsPerSlot: number;
  specialInstructions: string;
}

export interface WebsiteSocialLinks {
  instagram?: string;
  facebook?: string;
  twitter?: string;
  youtube?: string;
}

export interface RestaurantWebsiteContent {
  // A. General Info
  restaurantName: string;
  logoUrl: string;
  tagline: string;
  shortDescription: string;
  cuisineType: string;
  publicPhone: string;
  publicAddress: string;
  city: string;
  timezone: string;

  // B. Branding
  themePreset: WebsiteThemePreset;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  fontPairing: WebsiteFontPairing;
  buttonStyle: WebsiteButtonStyle;

  // C. Hero
  heroCoverImageUrl: string;
  heroTitle: string;
  heroDescription: string;
  primaryCtaLabel: string;
  primaryCtaLink: string;
  secondaryCtaLabel: string;
  secondaryCtaLink: string;
  tertiaryCtaLabel: string;
  tertiaryCtaLink: string;

  // D. About & Story
  aboutHeading: string;
  aboutStory: string;
  speciality: string;
  yearsOfExperience?: number | null;
  facilities: string[];
  aboutImages: string[];

  // Popular Dishes (empty = auto-use menu items flagged is_popular / is_recommended)
  featuredDishIds: string[];

  // Why Choose Us (only renders configured entries)
  highlights: WebsiteHighlight[];

  // Opening Hours
  openingHours: OpeningHourSlot[];
  holidayHours: HolidayHourOverride[];

  // E. Reservation Settings
  reservations: WebsiteReservationSettings;

  // Contact & Social
  whatsappNumber: string;
  googleMapsUrl: string;
  publicEmail: string;
  showPublicEmail: boolean;
  socialLinks: WebsiteSocialLinks;

  // Legal
  privacyPolicyText: string;
  termsText: string;

  // F. Section Visibility
  visibility: WebsiteSectionVisibility;
}

export interface RestaurantWebsiteConfig {
  restaurantId: string;
  slug: string;
  isPublished: boolean;
  draft: RestaurantWebsiteContent;
  published: RestaurantWebsiteContent | null;
  updatedAt: string;
  publishedAt?: string | null;
  updatedBy?: string;
}

export type OfferDiscountType = 'PERCENT' | 'FLAT' | 'COMPLIMENTARY';

export interface RestaurantOffer {
  offerId: string;
  restaurantId: string;
  title: string;
  description: string;
  discountType: OfferDiscountType;
  discountValue: number;
  promoCode?: string;
  minOrderAmount: number;
  maxDiscountAmount?: number | null;
  conditions: string;
  startsAt: string; // ISO string
  endsAt: string; // ISO string
  ctaLabel: string;
  ctaLink: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type GalleryCategory = 'INTERIOR' | 'FOOD' | 'EVENTS';

export interface GalleryImage {
  imageId: string;
  restaurantId: string;
  url: string;
  alt: string;
  caption?: string;
  category: GalleryCategory;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
}

export type ReservationStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';

export interface TableReservation {
  reservationId: string;
  reservationCode: string;
  restaurantId: string;
  fullName: string;
  mobileNumber: string;
  phoneVerificationStatus: 'UNVERIFIED' | 'VERIFIED';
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
  status: ReservationStatus;
  staffNote?: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ContactMessageStatus = 'NEW' | 'READ' | 'RESOLVED';

export interface ContactMessage {
  messageId: string;
  restaurantId: string;
  fullName: string;
  mobileNumber: string;
  subject: string;
  message: string;
  status: ContactMessageStatus;
  createdAt: string;
  dpdpConsentGiven?: boolean;
  dpdpConsentTimestamp?: string;
  dpdpNoticeVersion?: string;
  dpdpPurpose?: string;
}

export interface PublicCustomerReview {
  reviewId: string;
  restaurantId: string;
  displayName: string;
  rating: number; // 1..5
  reviewText: string;
  isApproved: boolean;
  createdAt: string;
}

export type OnlineOrderFulfillmentType = 'DELIVERY' | 'PICKUP';
export type OnlinePaymentMethod = 'UPI_QR' | 'UPI_APP' | 'CARD_ONLINE';
export type OnlineOrderStatus =
  | 'PENDING_VERIFICATION'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'COMPLETED'
  | 'CANCELLED';

export interface OnlineOrderItem {
  menuItemId: string;
  name: string;
  isVeg: boolean;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface OnlineOrderDeliveryAddress {
  fullName: string;
  mobileNumber: string;
  fulfillmentType: OnlineOrderFulfillmentType;
  addressLine1: string;
  landmark?: string;
  city: string;
  pincode: string;
  deliveryNotes?: string;
}

export interface OnlineOrder {
  orderId: string;
  orderCode: string;
  restaurantId: string;
  items: OnlineOrderItem[];
  itemCount: number;
  subtotal: number;
  cgstAmount: number;
  sgstAmount: number;
  deliveryFee: number;
  discountAmount?: number;
  couponCode?: string;
  totalAmount: number;
  paymentMethod: OnlinePaymentMethod;
  paymentReference: string;
  paymentStatus: 'SUBMITTED_ONLINE' | 'VERIFIED_PAID' | 'REFUNDED';
  customerName: string;
  mobileNumber: string;
  fulfillmentType: OnlineOrderFulfillmentType;
  deliveryAddress: string;
  city: string;
  pincode: string;
  landmark?: string;
  deliveryNotes?: string;
  status: OnlineOrderStatus;
  staffNote?: string;
  createdAt: string;
  updatedAt: string;
}
