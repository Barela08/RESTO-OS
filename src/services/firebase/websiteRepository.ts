// ====================================================================
// RESTO OS - Multi-Tenant Public Restaurant Website & CMS Repository
// Firebase Spark compatible (one-shot public reads + local cache fallback)
// ====================================================================

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../lib/firebase';
import { dbAdapter } from '../databaseAdapter';
import { notificationEventService } from './notificationEventService';
import { buildOnlineOrderId, buildOnlineOrderTableTag, ONLINE_WEBSITE_TABLE_ID } from '../../utils/orderSource';
import {
  ContactMessage,
  ContactMessageStatus,
  GalleryCategory,
  GalleryImage,
  OnlineOrder,
  OnlineOrderDeliveryAddress,
  OnlineOrderItem,
  OnlineOrderStatus,
  OnlinePaymentMethod,
  PublicCustomerReview,
  ReservationStatus,
  RestaurantOffer,
  RestaurantWebsiteConfig,
  RestaurantWebsiteContent,
  TableReservation,
} from '../../types/website';
import {
  calculateOnlineOrderTotals,
  generateOnlineOrderCode,
  validateOnlineOrderAddress,
  validateOnlinePaymentInput,
} from '../onlineOrderLogic';
import {
  buildCelebrationSpecialRequest,
  checkContactSpamCooldown,
  ContactSubmissionInput,
  DEFAULT_OPENING_HOURS,
  DEFAULT_RESERVATION_SLOTS,
  DPDP_INQUIRY_NOTICE_VERSION,
  DPDP_INQUIRY_PURPOSE,
  generateReservationCode,
  getActivePublicOffers,
  isValidPublicImageUrl,
  normalizeMobileNumber,
  ReservationInput,
  resolveThemePresetColors,
  sanitizeRestaurantSlug,
  validateContactSubmission,
  validateGalleryImageFile,
  validateReservationInput,
} from '../websiteLogic';

import defaultHeroImg from '../../assets/images/restaurant_hero_1796449275002.jpg';
import defaultStoryImg from '../../assets/images/restaurant_story_1796449276926.jpg';
import defaultFeastImg from '../../assets/images/restaurant_gallery_feast_1796449277026.jpg';
import defaultEventsImg from '../../assets/images/restaurant_gallery_events_1796449277128.jpg';
import defaultCafeLoungeImg from '../../assets/images/cafe_coffee_lounge_1796709424600.jpg';
import defaultOutdoorPatioImg from '../../assets/images/restaurant_outdoor_patio_1796709426051.jpg';

const STORAGE_KEYS = {
  configs: 'resto_os_website_configs_v1',
  offers: 'resto_os_website_offers_v1',
  gallery: 'resto_os_website_gallery_v1',
  reservations: 'resto_os_website_reservations_v1',
  contacts: 'resto_os_website_contacts_v1',
  reviews: 'resto_os_website_reviews_v1',
  contactCooldown: 'resto_os_contact_last_submit_v1',
  myReservationIds: 'resto_os_my_reservation_ids_v1',
  myOnlineOrderCodes: 'resto_os_my_online_order_codes_v1',
  onlineOrders: 'resto_os_website_online_orders_v1',
  bundleCache: 'resto_os_website_bundle_cache_v1',
};

const NETWORK_READ_TIMEOUT_MS = 4000;

async function withNetworkTimeout<T>(promise: Promise<T>, timeoutMs = NETWORK_READ_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Network request timed out'));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const memoryFallback = new Map<string, string>();

function readLocal<T>(key: string, fallback: T): T {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as T;
    }
  } catch {
    // Fall back to in-memory cache
  }
  const mem = memoryFallback.get(key);
  if (mem) {
    try {
      return JSON.parse(mem) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function writeLocal<T>(key: string, value: T): void {
  const serialized = JSON.stringify(value);
  memoryFallback.set(key, serialized);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, serialized);
    }
  } catch {
    // Ignore storage quota errors (memoryFallback retains session data)
  }
}

function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function buildDefaultWebsiteContent(restaurantId?: string): RestaurantWebsiteContent {
  const rest = dbAdapter.getRestaurant();
  const isSameRest = !restaurantId || rest.id === restaurantId;
  const preset = resolveThemePresetColors('WARM_EDITORIAL');

  const name = isSameRest && rest.name ? rest.name : 'Our Restaurant';
  const tagline =
    (isSameRest && rest.tagline) || 'Seasonal ingredients, wood-fired cooking, and unhurried hospitality.';
  const address = (isSameRest && rest.address) || '';
  const city = (isSameRest && rest.city) || '';
  const phone = (isSameRest && rest.phone) || '';
  const timezone = (isSameRest && rest.timezone) || 'Asia/Kolkata';

  return {
    restaurantName: name,
    logoUrl: '',
    tagline,
    shortDescription:
      'Handcrafted plates prepared fresh to order from seasonal local produce, served in a warm dining room.',
    cuisineType: 'Contemporary Indian & Wood-Fired Kitchen',
    publicPhone: phone,
    publicAddress: address,
    city,
    timezone,

    themePreset: 'WARM_EDITORIAL',
    primaryColor: preset.primaryColor,
    secondaryColor: preset.secondaryColor,
    backgroundColor: preset.backgroundColor,
    fontPairing: 'PLAYFAIR_JAKARTA',
    buttonStyle: 'ROUNDED',

    heroCoverImageUrl: defaultHeroImg,
    heroTitle: name,
    heroDescription: tagline,
    primaryCtaLabel: 'Order Online',
    primaryCtaLink: '#menu',
    secondaryCtaLabel: 'Book a Table',
    secondaryCtaLink: '#reservations',
    tertiaryCtaLabel: 'Explore Menu',
    tertiaryCtaLink: '#popular-dishes',

    aboutHeading: 'Crafted at the hearth, served for the table',
    aboutStory:
      'Every dish begins with whole spices toasted in-house, slow-fermented doughs, and produce sourced daily from local growers. Our kitchen pairs regional Indian warmth with clean contemporary technique for relaxed lunches, family dinners, and celebrations.',
    speciality: 'Wood-fired sourdough pizzas, slow-simmered signature curries, and botanical mocktails',
    yearsOfExperience: null,
    facilities: ['Dine-In Seating', 'Table QR Ordering', 'Family Friendly'],
    aboutImages: [defaultStoryImg],

    featuredDishIds: [],

    highlights: [
      {
        id: 'hl-fresh',
        title: 'Cooked Fresh to Order',
        description: 'Every plate is prepared per order in our open kitchen without pre-batched gravies.',
      },
      {
        id: 'hl-service',
        title: 'Seamless Table Service',
        description: 'Order directly from your table QR or book ahead with instant kitchen coordination.',
      },
      {
        id: 'hl-ambience',
        title: 'Warm Dining Room',
        description: 'Thoughtfully paced dining designed for quiet evenings, small gatherings, and celebrations.',
      },
    ],

    openingHours: DEFAULT_OPENING_HOURS.map((slot) => ({ ...slot })),
    holidayHours: [],

    reservations: {
      enabled: true,
      maxGuests: 12,
      advanceBookingDays: 30,
      timeSlots: [...DEFAULT_RESERVATION_SLOTS],
      maxBookingsPerSlot: 6,
      specialInstructions:
        'Reservations are held for 15 minutes past the scheduled time. Requests remain pending until confirmed by our restaurant team.',
    },

    whatsappNumber: phone,
    googleMapsUrl: address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${address} ${city}`.trim())}`
      : '',
    publicEmail: '',
    showPublicEmail: false,
    socialLinks: {},

    privacyPolicyText:
      'We collect only the details you submit for table reservations, dining orders, or contact inquiries (such as your name and mobile number) strictly to serve your visit and coordinate bookings. We never sell or share guest contact details with third-party marketers.',
    termsText:
      'Menu availability and pricing are maintained directly by the restaurant and may vary with seasonal produce. Online table reservation requests are confirmed only after approval by restaurant staff. Promotional offers are subject to their stated validity dates and minimum order terms.',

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
  };
}

export function buildDefaultGalleryImages(restaurantId: string): GalleryImage[] {
  const now = new Date().toISOString();
  return [
    {
      imageId: `gal-${restaurantId}-1`,
      restaurantId,
      url: defaultHeroImg,
      alt: 'Warm candlelit dining room interior',
      caption: 'Main Dining Room — Evening Service',
      category: 'INTERIOR',
      displayOrder: 1,
      isActive: true,
      createdAt: now,
    },
    {
      imageId: `gal-${restaurantId}-5`,
      restaurantId,
      url: defaultCafeLoungeImg,
      alt: 'Sunlit boutique cafe lounge with espresso bar and wooden booth seating',
      caption: 'Daytime Cafe Lounge & Espresso Bar',
      category: 'INTERIOR',
      displayOrder: 2,
      isActive: true,
      createdAt: now,
    },
    {
      imageId: `gal-${restaurantId}-6`,
      restaurantId,
      url: defaultOutdoorPatioImg,
      alt: 'Outdoor courtyard patio and restaurant storefront under warm string lights',
      caption: 'Outdoor Garden Patio & Cafe Entrance',
      category: 'INTERIOR',
      displayOrder: 3,
      isActive: true,
      createdAt: now,
    },
    {
      imageId: `gal-${restaurantId}-2`,
      restaurantId,
      url: defaultFeastImg,
      alt: 'Artisan table spread with flatbread, bruschetta, and grilled skewers',
      caption: 'Signature Sharing Plates from the Hearth',
      category: 'FOOD',
      displayOrder: 4,
      isActive: true,
      createdAt: now,
    },
    {
      imageId: `gal-${restaurantId}-3`,
      restaurantId,
      url: defaultStoryImg,
      alt: 'Chef plating fresh herbs in the open kitchen',
      caption: 'Open Kitchen & Live Chef Pass',
      category: 'FOOD',
      displayOrder: 5,
      isActive: true,
      createdAt: now,
    },
    {
      imageId: `gal-${restaurantId}-4`,
      restaurantId,
      url: defaultEventsImg,
      alt: 'Private celebration dining table set with candles and botanical drinks',
      caption: 'Birthday, Anniversary & Celebration Dining Setup',
      category: 'EVENTS',
      displayOrder: 6,
      isActive: true,
      createdAt: now,
    },
  ];
}

export interface PublicWebsiteBundle {
  config: RestaurantWebsiteConfig;
  content: RestaurantWebsiteContent;
  offers: RestaurantOffer[];
  gallery: GalleryImage[];
  reviews: PublicCustomerReview[];
  isDraftPreview: boolean;
}

class WebsiteRepositoryService {
  private listeners = new Set<() => void>();

  constructor() {
    dbAdapter.registerOnlineOrderSyncHandler((onlineOrderId, status, staffNote) => {
      this.syncOnlineOrderStatusFromKds(onlineOrderId, status, staffNote).catch(() => {});
    });
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber error
      }
    });
  }

  public getDefaultConfigForRestaurant(restaurantId: string): RestaurantWebsiteConfig {
    const defaultContent = buildDefaultWebsiteContent(restaurantId);
    const now = new Date().toISOString();
    return {
      restaurantId,
      slug: sanitizeRestaurantSlug(defaultContent.restaurantName, restaurantId),
      isPublished: true,
      draft: defaultContent,
      published: defaultContent,
      updatedAt: now,
      publishedAt: now,
    };
  }

  public getLocalConfig(restaurantId: string): RestaurantWebsiteConfig {
    const map = readLocal<Record<string, RestaurantWebsiteConfig>>(STORAGE_KEYS.configs, {});
    if (map[restaurantId]) return map[restaurantId];
    const seeded = this.getDefaultConfigForRestaurant(restaurantId);
    map[restaurantId] = seeded;
    writeLocal(STORAGE_KEYS.configs, map);
    return seeded;
  }

  private saveLocalConfig(config: RestaurantWebsiteConfig): void {
    const map = readLocal<Record<string, RestaurantWebsiteConfig>>(STORAGE_KEYS.configs, {});
    map[config.restaurantId] = config;
    writeLocal(STORAGE_KEYS.configs, map);
    this.notify();
  }

  /**
   * One-shot fetch of website config by restaurantId (avoids persistent public listeners).
   */
  public async getWebsiteConfig(restaurantId: string): Promise<RestaurantWebsiteConfig> {
    if (isFirebaseConfigured() && db) {
      try {
        const snap = await withNetworkTimeout(getDoc(doc(db, 'websiteConfigs', restaurantId)));
        if (snap.exists()) {
          const data = snap.data() as RestaurantWebsiteConfig;
          const fallback = this.getDefaultConfigForRestaurant(restaurantId);
          const merged: RestaurantWebsiteConfig = {
            ...fallback,
            ...data,
            restaurantId,
            draft: { ...fallback.draft, ...(data.draft || {}) },
            published: data.published ? { ...fallback.draft, ...data.published } : data.isPublished ? { ...fallback.draft, ...(data.draft || {}) } : null,
          };
          this.saveLocalConfig(merged);
          return merged;
        }
      } catch {
        // Gracefully fall back to local config when offline or slow
      }
    }
    return this.getLocalConfig(restaurantId);
  }

  /**
   * Resolve a restaurant website by its public slug (for /r/:slug).
   */
  public async getWebsiteConfigBySlug(slug: string): Promise<RestaurantWebsiteConfig | null> {
    const cleanSlug = sanitizeRestaurantSlug(slug, '');
    if (!cleanSlug) return null;

    if (isFirebaseConfigured() && db) {
      try {
        const q = query(
          collection(db, 'websiteConfigs'),
          where('slug', '==', cleanSlug),
          limit(1)
        );
        const snap = await withNetworkTimeout(getDocs(q));
        if (!snap.empty) {
          const data = snap.docs[0].data() as RestaurantWebsiteConfig;
          const fallback = this.getDefaultConfigForRestaurant(data.restaurantId || snap.docs[0].id);
          const merged: RestaurantWebsiteConfig = {
            ...fallback,
            ...data,
            draft: { ...fallback.draft, ...(data.draft || {}) },
            published: data.published ? { ...fallback.draft, ...data.published } : null,
          };
          this.saveLocalConfig(merged);
          return merged;
        }
      } catch {
        // Fall through to local lookup
      }
    }

    const map = readLocal<Record<string, RestaurantWebsiteConfig>>(STORAGE_KEYS.configs, {});
    const localMatch = Object.values(map).find((cfg) => cfg.slug === cleanSlug);
    if (localMatch) return localMatch;

    // Also match default restaurant slug or ID
    const defaultRest = dbAdapter.getRestaurant();
    const defaultCfg = this.getLocalConfig(defaultRest.id);
    if (defaultCfg.slug === cleanSlug || defaultRest.id === cleanSlug) {
      return defaultCfg;
    }

    return null;
  }

  /**
   * Save Draft changes without modifying live published website content.
   */
  public async saveDraft(
    restaurantId: string,
    draftContent: RestaurantWebsiteContent,
    slugInput?: string,
    updatedBy?: string
  ): Promise<RestaurantWebsiteConfig> {
    const existing = await this.getWebsiteConfig(restaurantId);
    const nextSlug = sanitizeRestaurantSlug(
      slugInput || existing.slug || draftContent.restaurantName,
      restaurantId
    );
    const now = new Date().toISOString();

    const updated: RestaurantWebsiteConfig = {
      ...existing,
      restaurantId,
      slug: nextSlug,
      draft: draftContent,
      updatedAt: now,
      updatedBy: updatedBy || existing.updatedBy || 'owner',
    };

    this.saveLocalConfig(updated);

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'websiteConfigs', restaurantId), updated, { merge: true });
      } catch (err) {
        console.warn('[WebsiteRepository] Could not sync draft to Firestore:', err);
      }
    }

    return updated;
  }

  /**
   * Publish Draft snapshot to live public website.
   */
  public async publishWebsite(
    restaurantId: string,
    updatedBy?: string
  ): Promise<RestaurantWebsiteConfig> {
    const existing = await this.getWebsiteConfig(restaurantId);
    const now = new Date().toISOString();
    const updated: RestaurantWebsiteConfig = {
      ...existing,
      isPublished: true,
      published: JSON.parse(JSON.stringify(existing.draft)),
      publishedAt: now,
      updatedAt: now,
      updatedBy: updatedBy || existing.updatedBy || 'owner',
    };

    this.saveLocalConfig(updated);

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'websiteConfigs', restaurantId), updated, { merge: true });
      } catch (err) {
        console.warn('[WebsiteRepository] Could not publish website to Firestore:', err);
      }
    }

    return updated;
  }

  /**
   * Unpublish website (keeps draft intact, hides public site).
   */
  public async unpublishWebsite(
    restaurantId: string,
    updatedBy?: string
  ): Promise<RestaurantWebsiteConfig> {
    const existing = await this.getWebsiteConfig(restaurantId);
    const now = new Date().toISOString();
    const updated: RestaurantWebsiteConfig = {
      ...existing,
      isPublished: false,
      updatedAt: now,
      updatedBy: updatedBy || existing.updatedBy || 'owner',
    };

    this.saveLocalConfig(updated);

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'websiteConfigs', restaurantId), updated, { merge: true });
      } catch (err) {
        console.warn('[WebsiteRepository] Could not unpublish website in Firestore:', err);
      }
    }

    return updated;
  }

  // ==================================================================
  // Special Offers CRUD (Strictly Owner-created — zero fake offers)
  // ==================================================================

  public async getOffers(restaurantId: string, activeOnly = false): Promise<RestaurantOffer[]> {
    let offers: RestaurantOffer[] = [];
    if (isFirebaseConfigured() && db) {
      try {
        const constraints = activeOnly
          ? [where('restaurantId', '==', restaurantId), where('isActive', '==', true), limit(50)]
          : [where('restaurantId', '==', restaurantId), limit(100)];
        const snap = await getDocs(query(collection(db, 'restaurantOffers'), ...constraints));
        offers = snap.docs.map((d) => d.data() as RestaurantOffer);
        if (!activeOnly && offers.length > 0) {
          const allLocal = readLocal<RestaurantOffer[]>(STORAGE_KEYS.offers, []);
          const others = allLocal.filter((o) => o.restaurantId !== restaurantId);
          writeLocal(STORAGE_KEYS.offers, [...offers, ...others]);
        }
      } catch {
        // Fallback to local
      }
    }

    if (offers.length === 0) {
      const local = readLocal<RestaurantOffer[]>(STORAGE_KEYS.offers, []);
      offers = local.filter((o) => o.restaurantId === restaurantId);
    }

    return activeOnly ? getActivePublicOffers(offers) : offers;
  }

  public async saveOffer(
    restaurantId: string,
    input: Omit<RestaurantOffer, 'offerId' | 'restaurantId' | 'createdAt' | 'updatedAt'> & {
      offerId?: string;
    }
  ): Promise<RestaurantOffer> {
    const now = new Date().toISOString();
    const offerId = input.offerId || createId('off');
    const local = readLocal<RestaurantOffer[]>(STORAGE_KEYS.offers, []);
    const existing = local.find((o) => o.offerId === offerId);

    const record: RestaurantOffer = {
      offerId,
      restaurantId,
      title: input.title.trim(),
      description: input.description.trim(),
      discountType: input.discountType,
      discountValue: Number(input.discountValue) || 0,
      promoCode: input.promoCode ? input.promoCode.trim().toUpperCase() : '',
      minOrderAmount: Math.max(0, Number(input.minOrderAmount) || 0),
      maxDiscountAmount:
        input.maxDiscountAmount && Number(input.maxDiscountAmount) > 0
          ? Number(input.maxDiscountAmount)
          : null,
      conditions: input.conditions.trim(),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      ctaLabel: input.ctaLabel.trim() || 'Order with Offer',
      ctaLink: input.ctaLink.trim() || '#menu',
      isActive: Boolean(input.isActive),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const next = [record, ...local.filter((o) => o.offerId !== offerId)];
    writeLocal(STORAGE_KEYS.offers, next);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'restaurantOffers', offerId), record, { merge: true });
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to sync offer to Firestore:', err);
      }
    }

    return record;
  }

  public async deleteOffer(offerId: string): Promise<void> {
    const local = readLocal<RestaurantOffer[]>(STORAGE_KEYS.offers, []);
    writeLocal(
      STORAGE_KEYS.offers,
      local.filter((o) => o.offerId !== offerId)
    );
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await deleteDoc(doc(db, 'restaurantOffers', offerId));
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to delete offer from Firestore:', err);
      }
    }
  }

  // ==================================================================
  // Photo Gallery CRUD + Spark-Safe Image File Processing
  // ==================================================================

  public async getGalleryImages(restaurantId: string, activeOnly = false): Promise<GalleryImage[]> {
    let images: GalleryImage[] = [];
    if (isFirebaseConfigured() && db) {
      try {
        const constraints = activeOnly
          ? [where('restaurantId', '==', restaurantId), where('isActive', '==', true), limit(60)]
          : [where('restaurantId', '==', restaurantId), limit(100)];
        const snap = await getDocs(query(collection(db, 'galleryImages'), ...constraints));
        images = snap.docs.map((d) => d.data() as GalleryImage);
      } catch {
        // Fallback to local
      }
    }

    if (images.length === 0) {
      const local = readLocal<GalleryImage[]>(STORAGE_KEYS.gallery, []);
      const filtered = local.filter((img) => img.restaurantId === restaurantId);
      if (filtered.length > 0) {
        images = filtered;
      } else {
        const seeded = buildDefaultGalleryImages(restaurantId);
        writeLocal(STORAGE_KEYS.gallery, [...seeded, ...local]);
        images = seeded;
      }
    }

    const visible = activeOnly ? images.filter((i) => i.isActive) : images;
    return visible.sort((a, b) => a.displayOrder - b.displayOrder);
  }

  public async processUploadedImageFile(file: File): Promise<string> {
    const check = validateGalleryImageFile(file);
    if (!check.valid) {
      throw new Error(check.error || 'Invalid image file.');
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read selected image file.'));
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
          resolve(dataUrl);
          return;
        }
        const img = new Image();
        img.onerror = () => resolve(dataUrl);
        img.onload = () => {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.8);
          if (!isValidPublicImageUrl(compressed)) {
            reject(new Error('Compressed image is still too large. Please pick a smaller image.'));
            return;
          }
          resolve(compressed);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  public async saveGalleryImage(
    restaurantId: string,
    input: {
      imageId?: string;
      url: string;
      alt: string;
      caption?: string;
      category: GalleryCategory;
      displayOrder?: number;
      isActive?: boolean;
    }
  ): Promise<GalleryImage> {
    if (!isValidPublicImageUrl(input.url)) {
      throw new Error('Please provide a valid image URL or uploaded JPEG/PNG/WebP image.');
    }
    const local = readLocal<GalleryImage[]>(STORAGE_KEYS.gallery, []);
    const existingList = local.filter((i) => i.restaurantId === restaurantId);
    const imageId = input.imageId || createId('gal');
    const existing = existingList.find((i) => i.imageId === imageId);

    const record: GalleryImage = {
      imageId,
      restaurantId,
      url: input.url.trim(),
      alt: input.alt.trim() || 'Restaurant photograph',
      caption: (input.caption || '').trim(),
      category: input.category,
      displayOrder:
        typeof input.displayOrder === 'number'
          ? input.displayOrder
          : existing?.displayOrder ?? existingList.length + 1,
      isActive: input.isActive !== undefined ? input.isActive : true,
      createdAt: existing?.createdAt || new Date().toISOString(),
    };

    const next = [...local.filter((i) => i.imageId !== imageId), record];
    writeLocal(STORAGE_KEYS.gallery, next);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'galleryImages', imageId), record, { merge: true });
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to sync gallery image to Firestore:', err);
      }
    }

    return record;
  }

  public async reorderGalleryImages(restaurantId: string, orderedIds: string[]): Promise<void> {
    const local = readLocal<GalleryImage[]>(STORAGE_KEYS.gallery, []);
    const updatedLocal = local.map((img) => {
      if (img.restaurantId !== restaurantId) return img;
      const idx = orderedIds.indexOf(img.imageId);
      if (idx === -1) return img;
      return { ...img, displayOrder: idx + 1 };
    });
    writeLocal(STORAGE_KEYS.gallery, updatedLocal);
    this.notify();

    const firestore = db;
    if (isFirebaseConfigured() && firestore) {
      await Promise.all(
        orderedIds.map(async (id, idx) => {
          try {
            await updateDoc(doc(firestore, 'galleryImages', id), { displayOrder: idx + 1 });
          } catch {
            // Ignore unpersisted default docs until saved
          }
        })
      );
    }
  }

  public async deleteGalleryImage(imageId: string): Promise<void> {
    const local = readLocal<GalleryImage[]>(STORAGE_KEYS.gallery, []);
    writeLocal(
      STORAGE_KEYS.gallery,
      local.filter((i) => i.imageId !== imageId)
    );
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await deleteDoc(doc(db, 'galleryImages', imageId));
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to delete gallery image:', err);
      }
    }
  }

  // ==================================================================
  // Table Reservations Workflow (Pending -> Owner Accept / Reject)
  // ==================================================================

  public async getReservationsForRestaurant(restaurantId: string): Promise<TableReservation[]> {
    let rows: TableReservation[] = [];
    if (isFirebaseConfigured() && db) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'tableReservations'),
            where('restaurantId', '==', restaurantId),
            limit(200)
          )
        );
        rows = snap.docs.map((d) => d.data() as TableReservation);
      } catch {
        // Fallback to local (e.g. unauthenticated or offline)
      }
    }

    const local = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []).filter(
      (r) => r.restaurantId === restaurantId
    );
    const mergedMap = new Map<string, TableReservation>();
    local.forEach((r) => mergedMap.set(r.reservationId, r));
    rows.forEach((r) => mergedMap.set(r.reservationId, r));

    return Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public async createReservation(
    restaurantId: string,
    input: ReservationInput,
    content: RestaurantWebsiteContent
  ): Promise<TableReservation> {
    const { abuseProtectionService } = await import('../abuseProtectionService');
    const deviceId = abuseProtectionService.getOrCreateAppDeviceId();
    await abuseProtectionService.fetchRemoteRestrictionForCustomer(restaurantId, deviceId).catch(() => null);
    const restriction = abuseProtectionService.getActiveRestriction(restaurantId, deviceId);
    if (restriction.blocked || restriction.temporarilyRestricted) {
      throw new Error(
        restriction.message ||
          'Table booking is currently restricted on this device. Please call the restaurant directly.'
      );
    }

    const existingLocal = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []).filter(
      (r) => r.restaurantId === restaurantId
    );
    const validation = validateReservationInput(input, content, existingLocal);
    if (!validation.valid) {
      throw new Error(validation.errors[0]);
    }

    const now = new Date().toISOString();
    const reservationCode = generateReservationCode();
    const reservationId = `${restaurantId}_${reservationCode}`;

    const formattedRequest =
      (input.specialRequest || '').trim() ||
      buildCelebrationSpecialRequest({
        seatingPreference: input.seatingPreference,
        preferredTableNumber: input.preferredTableNumber,
        occasion: input.occasion,
        celebrationDate: input.celebrationDate,
        honoreeName: input.honoreeName,
        celebrationExtras: input.celebrationExtras,
        specialRequest: input.specialRequest,
      });

    const record: TableReservation = {
      reservationId,
      reservationCode,
      restaurantId,
      fullName: input.fullName.trim(),
      mobileNumber: normalizeMobileNumber(input.mobileNumber),
      phoneVerificationStatus: 'UNVERIFIED',
      reservationDate: input.reservationDate.trim(),
      reservationTime: input.reservationTime.trim(),
      guestCount: Number(input.guestCount),
      ...(input.occasion && input.occasion !== 'None' ? { occasion: input.occasion.trim() } : {}),
      ...(input.celebrationDate ? { celebrationDate: input.celebrationDate.trim() } : {}),
      ...(input.honoreeName?.trim() ? { honoreeName: input.honoreeName.trim() } : {}),
      ...(input.celebrationExtras && input.celebrationExtras.length > 0
        ? { celebrationExtras: input.celebrationExtras }
        : {}),
      ...(input.seatingPreference ? { seatingPreference: input.seatingPreference.trim() } : {}),
      ...(input.preferredTableNumber ? { preferredTableNumber: input.preferredTableNumber.trim() } : {}),
      specialRequest: formattedRequest.slice(0, 300),
      status: 'PENDING',
      staffNote: '',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const allLocal = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []);
    writeLocal(STORAGE_KEYS.reservations, [record, ...allLocal]);

    // Track only this guest's own reservation IDs in their browser for convenient status lookup
    const myIds = readLocal<string[]>(STORAGE_KEYS.myReservationIds, []);
    writeLocal(STORAGE_KEYS.myReservationIds, [
      reservationId,
      ...myIds.filter((id) => id !== reservationId).slice(0, 9),
    ]);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'tableReservations', reservationId), record);
      } catch (err) {
        console.warn('[WebsiteRepository] Could not persist reservation to Firestore:', err);
      }
    }

    const occasionTag = record.occasion ? ` · ${record.occasion}` : '';
    const tablePrefTag = record.preferredTableNumber ? ` · Pref Table ${record.preferredTableNumber}` : '';
    const title = `New Table Booking (${reservationCode})`;
    const body = `${record.fullName} requested a table for ${record.guestCount} guests on ${record.reservationDate} at ${record.reservationTime}${occasionTag}${tablePrefTag}.`;

    try {
      dbAdapter.addNotification({
        recipient_role: 'counter',
        title,
        message: body,
        event_type: 'TABLE_BOOKING',
        reference_id: reservationId,
        sound_type: 'CHIME',
      });
    } catch {
      // Non-blocking local notification
    }

    // Notify Cash Counter, Owner & Admin (never Kitchen or Waiter)
    try {
      await notificationEventService.emitPersistentEvent({
        eventId: `evt_TABLE_BOOKING_${reservationId}`,
        restaurantId,
        eventType: 'TABLE_BOOKING',
        recipientRole: 'counter',
        recipientRoles: ['counter', 'owner', 'admin'],
        title,
        body,
        spokenText: `Attention Cashier! New table booking from ${record.fullName} for ${record.guestCount} guests on ${record.reservationDate} at ${record.reservationTime}${occasionTag}.`,
        tableNumber: record.preferredTableNumber || `RES-${record.guestCount}G`,
        clickAction: '/counter',
        eventPayload: {
          reservation_id: reservationId,
          reservation_code: reservationCode,
          guest_name: record.fullName,
          mobile_number: record.mobileNumber,
          guest_count: record.guestCount,
          reservation_date: record.reservationDate,
          reservation_time: record.reservationTime,
          occasion: record.occasion || '',
          preferred_table: record.preferredTableNumber || '',
          notify_counter: true,
        },
      });
    } catch {
      // Non-blocking notification
    }

    return record;
  }

  /**
   * Look up a single reservation by its exact reservationId or reservationCode.
   * Uses direct getDoc so guests never list other customers' bookings.
   */
  public async getReservationByCode(
    restaurantId: string,
    codeOrId: string
  ): Promise<TableReservation | null> {
    const clean = (codeOrId || '').trim().toUpperCase();
    if (!clean) return null;
    const candidateId = clean.includes('_') ? codeOrId.trim() : `${restaurantId}_${clean}`;

    if (isFirebaseConfigured() && db) {
      try {
        const snap = await getDoc(doc(db, 'tableReservations', candidateId));
        if (snap.exists()) {
          const data = snap.data() as TableReservation;
          // Sync updated status to local cache
          const local = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []);
          writeLocal(STORAGE_KEYS.reservations, [
            data,
            ...local.filter((r) => r.reservationId !== data.reservationId),
          ]);
          return data;
        }
      } catch {
        // Fallback to local
      }
    }

    const local = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []);
    return (
      local.find(
        (r) =>
          r.restaurantId === restaurantId &&
          (r.reservationCode.toUpperCase() === clean || r.reservationId === codeOrId.trim())
      ) || null
    );
  }

  public getMyRecentReservationIds(): string[] {
    return readLocal<string[]>(STORAGE_KEYS.myReservationIds, []);
  }

  public async updateReservationStatus(
    reservationId: string,
    status: Extract<ReservationStatus, 'CONFIRMED' | 'REJECTED' | 'CANCELLED'>,
    staffNote: string,
    reviewerName: string
  ): Promise<TableReservation | null> {
    const now = new Date().toISOString();
    const local = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []);
    let target = local.find((r) => r.reservationId === reservationId) || null;

    if (!target && isFirebaseConfigured() && db) {
      try {
        const snap = await getDoc(doc(db, 'tableReservations', reservationId));
        if (snap.exists()) target = snap.data() as TableReservation;
      } catch {
        // Ignore
      }
    }
    if (!target) return null;

    const updated: TableReservation = {
      ...target,
      status,
      staffNote: staffNote.trim(),
      reviewedBy: reviewerName,
      reviewedAt: now,
      updatedAt: now,
    };

    writeLocal(STORAGE_KEYS.reservations, [
      updated,
      ...local.filter((r) => r.reservationId !== reservationId),
    ]);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await updateDoc(doc(db, 'tableReservations', reservationId), {
          status: updated.status,
          staffNote: updated.staffNote,
          reviewedBy: updated.reviewedBy,
          reviewedAt: updated.reviewedAt,
          updatedAt: updated.updatedAt,
        });
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to update reservation in Firestore:', err);
      }
    }

    return updated;
  }

  public async deleteReservation(reservationId: string): Promise<void> {
    const local = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []);
    writeLocal(
      STORAGE_KEYS.reservations,
      local.filter((r) => r.reservationId !== reservationId)
    );
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await deleteDoc(doc(db, 'tableReservations', reservationId));
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to delete reservation in Firestore:', err);
        throw err;
      }
    }
  }

  // ==================================================================
  // Contact Form Submissions (Write-only for public, Staff-only read)
  // ==================================================================

  public async submitContactMessage(
    restaurantId: string,
    input: ContactSubmissionInput
  ): Promise<ContactMessage> {
    const lastMs = readLocal<number | null>(STORAGE_KEYS.contactCooldown, null);
    const spamCheck = checkContactSpamCooldown(lastMs);
    if (!spamCheck.allowed) {
      throw new Error(
        `Please wait ${spamCheck.waitSeconds} seconds before sending another inquiry.`
      );
    }

    const validation = validateContactSubmission({ ...input, requireConsent: true });
    if (!validation.valid) {
      throw new Error(validation.errors[0]);
    }

    const now = new Date().toISOString();
    const messageId = createId('msg');
    const record: ContactMessage = {
      messageId,
      restaurantId,
      fullName: input.fullName.trim(),
      mobileNumber: normalizeMobileNumber(input.mobileNumber),
      subject: input.subject.trim(),
      message: input.message.trim(),
      status: 'NEW',
      createdAt: now,
      dpdpConsentGiven: true,
      dpdpConsentTimestamp: now,
      dpdpNoticeVersion: DPDP_INQUIRY_NOTICE_VERSION,
      dpdpPurpose: DPDP_INQUIRY_PURPOSE,
    };

    const local = readLocal<ContactMessage[]>(STORAGE_KEYS.contacts, []);
    writeLocal(STORAGE_KEYS.contacts, [record, ...local]);
    writeLocal(STORAGE_KEYS.contactCooldown, Date.now());
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'contactMessages', messageId), record);
      } catch (err) {
        console.warn('[WebsiteRepository] Could not persist contact message to Firestore:', err);
      }
    }

    return record;
  }

  public async getContactMessagesForStaff(restaurantId: string): Promise<ContactMessage[]> {
    let rows: ContactMessage[] = [];
    if (isFirebaseConfigured() && db) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'contactMessages'),
            where('restaurantId', '==', restaurantId),
            limit(100)
          )
        );
        rows = snap.docs.map((d) => d.data() as ContactMessage);
      } catch {
        // Fallback to local
      }
    }
    const local = readLocal<ContactMessage[]>(STORAGE_KEYS.contacts, []).filter(
      (m) => m.restaurantId === restaurantId
    );
    const merged = new Map<string, ContactMessage>();
    local.forEach((m) => merged.set(m.messageId, m));
    rows.forEach((m) => merged.set(m.messageId, m));
    return Array.from(merged.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public async updateContactMessageStatus(
    messageId: string,
    status: ContactMessageStatus
  ): Promise<void> {
    const local = readLocal<ContactMessage[]>(STORAGE_KEYS.contacts, []);
    writeLocal(
      STORAGE_KEYS.contacts,
      local.map((m) => (m.messageId === messageId ? { ...m, status } : m))
    );
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await updateDoc(doc(db, 'contactMessages', messageId), { status });
      } catch {
        // Ignore if not in Firestore
      }
    }
  }

  // ==================================================================
  // Genuine Customer Reviews (Strict Moderation — Zero Fake Reviews)
  // ==================================================================

  public async getCustomerReviews(
    restaurantId: string,
    approvedOnly = false
  ): Promise<PublicCustomerReview[]> {
    let remote: PublicCustomerReview[] = [];
    if (isFirebaseConfigured() && db) {
      try {
        const constraints = approvedOnly
          ? [where('restaurantId', '==', restaurantId), where('isApproved', '==', true), limit(40)]
          : [where('restaurantId', '==', restaurantId), limit(100)];
        const snap = await getDocs(query(collection(db, 'customerReviews'), ...constraints));
        remote = snap.docs.map((d) => d.data() as PublicCustomerReview);
      } catch {
        // Fallback to local
      }
    }

    const localStored = readLocal<PublicCustomerReview[]>(STORAGE_KEYS.reviews, []).filter(
      (r) => r.restaurantId === restaurantId
    );

    // Bridge genuine feedback submitted through existing CustomerProfilePage feedback system
    const feedbackRows = dbAdapter
      .getCustomerFeedback()
      .filter((fb) => fb.restaurant_id === restaurantId && (fb.comments || '').trim().length > 0)
      .map((fb): PublicCustomerReview => {
        const avg = Math.round(((fb.food_rating + fb.service_rating + fb.ambience_rating) / 3) * 10) / 10;
        const existingMod = localStored.find((r) => r.reviewId === `fb-${fb.id}`);
        return {
          reviewId: `fb-${fb.id}`,
          restaurantId: fb.restaurant_id,
          displayName: fb.customer_name || 'Verified Diner',
          rating: Math.max(1, Math.min(5, Math.round(avg))),
          reviewText: fb.comments!.trim(),
          isApproved: existingMod ? existingMod.isApproved : false,
          createdAt: fb.created_at,
        };
      });

    const merged = new Map<string, PublicCustomerReview>();
    feedbackRows.forEach((r) => merged.set(r.reviewId, r));
    localStored.forEach((r) => merged.set(r.reviewId, r));
    remote.forEach((r) => merged.set(r.reviewId, r));

    const list = Array.from(merged.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return approvedOnly ? list.filter((r) => r.isApproved) : list;
  }

  public async submitCustomerReview(
    restaurantId: string,
    input: {
      orderId?: string;
      displayName: string;
      rating: number;
      reviewText: string;
      customerId?: string;
      tableId?: string;
      tableNumber?: string;
    }
  ): Promise<PublicCustomerReview> {
    const cleanRestId = (restaurantId || dbAdapter.getRestaurant().id || 'rest-001').trim().slice(0, 50);
    const cleanName = (input.displayName || '').trim().slice(0, 80);
    const cleanText = (input.reviewText || '').trim().slice(0, 1000);
    const numericRating = Math.max(1, Math.min(5, Math.round(Number(input.rating) || 5)));

    if (cleanName.length < 2) {
      throw new Error('Please enter your name (at least 2 characters) to submit a review.');
    }
    if (cleanText.length < 4) {
      throw new Error('Please share a brief review (at least 4 characters).');
    }

    const cleanOrderSuffix = (input.orderId || '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(-36);
    const reviewId = (
      cleanOrderSuffix
        ? `rev-${cleanOrderSuffix}`
        : `rev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    ).slice(0, 60);

    const review: PublicCustomerReview = {
      reviewId,
      restaurantId: cleanRestId,
      displayName: cleanName,
      rating: numericRating,
      reviewText: cleanText,
      isApproved: false,
      createdAt: new Date().toISOString(),
    };

    const local = readLocal<PublicCustomerReview[]>(STORAGE_KEYS.reviews, []);
    const nextLocal = [review, ...local.filter((r) => r.reviewId !== review.reviewId)].slice(0, 300);
    writeLocal(STORAGE_KEYS.reviews, nextLocal);

    // Also record in internal customer feedback analytics store
    dbAdapter.submitCustomerFeedback({
      customer_id: input.customerId,
      customer_name: cleanName,
      table_id: input.tableId,
      table_number: input.tableNumber,
      food_rating: numericRating,
      service_rating: numericRating,
      ambience_rating: numericRating,
      comments: cleanText,
    });

    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'customerReviews', review.reviewId), review);
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to sync customer review:', err);
      }
    }

    return review;
  }

  public async setReviewApproval(
    restaurantId: string,
    review: PublicCustomerReview,
    isApproved: boolean
  ): Promise<PublicCustomerReview> {
    const updated: PublicCustomerReview = { ...review, restaurantId, isApproved };
    const local = readLocal<PublicCustomerReview[]>(STORAGE_KEYS.reviews, []);
    writeLocal(
      STORAGE_KEYS.reviews,
      [updated, ...local.filter((r) => r.reviewId !== updated.reviewId)].slice(0, 300)
    );
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'customerReviews', updated.reviewId), updated, { merge: true });
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to update review moderation:', err);
      }
    }
    return updated;
  }

  public getCachedPublicWebsiteBundle(options: {
    slug?: string;
    restaurantId?: string;
    allowDraftPreview?: boolean;
  }): PublicWebsiteBundle | null {
    const key = options.slug
      ? `slug:${sanitizeRestaurantSlug(options.slug, '')}`
      : `rest:${options.restaurantId || dbAdapter.getRestaurant().id}`;
    const cacheMap = readLocal<Record<string, PublicWebsiteBundle>>(STORAGE_KEYS.bundleCache, {});
    const cached = cacheMap[key];
    if (!cached) return null;
    if (Boolean(options.allowDraftPreview) !== Boolean(cached.isDraftPreview)) {
      return null;
    }
    return cached;
  }

  private saveCachedPublicWebsiteBundle(
    options: { slug?: string; restaurantId?: string },
    bundle: PublicWebsiteBundle
  ): void {
    const cacheMap = readLocal<Record<string, PublicWebsiteBundle>>(STORAGE_KEYS.bundleCache, {});
    const keyByRest = `rest:${bundle.config.restaurantId}`;
    cacheMap[keyByRest] = bundle;
    if (options.slug) {
      cacheMap[`slug:${sanitizeRestaurantSlug(options.slug, '')}`] = bundle;
    }
    if (bundle.config.slug) {
      cacheMap[`slug:${bundle.config.slug}`] = bundle;
    }
    writeLocal(STORAGE_KEYS.bundleCache, cacheMap);
  }

  /**
   * One-shot loader for the complete public restaurant website bundle.
   * Uses fast timeout & persistent cache fallback on poor/offline networks.
   */
  public async loadPublicWebsiteBundle(options: {
    slug?: string;
    restaurantId?: string;
    allowDraftPreview?: boolean;
  }): Promise<PublicWebsiteBundle | null> {
    let config: RestaurantWebsiteConfig | null = null;
    try {
      if (options.slug) {
        config = await this.getWebsiteConfigBySlug(options.slug);
      } else {
        const restId = options.restaurantId || dbAdapter.getRestaurant().id;
        config = await this.getWebsiteConfig(restId);
      }
    } catch {
      const cached = this.getCachedPublicWebsiteBundle(options);
      if (cached) return cached;
    }

    if (!config) {
      return this.getCachedPublicWebsiteBundle(options);
    }

    const isDraftPreview = Boolean(options.allowDraftPreview);
    if (!config.isPublished && !isDraftPreview) {
      return {
        config,
        content: config.draft,
        offers: [],
        gallery: [],
        reviews: [],
        isDraftPreview: false,
      };
    }

    const content = isDraftPreview ? config.draft : config.published || config.draft;
    const [offers, gallery, reviews] = await Promise.all([
      withNetworkTimeout(this.getOffers(config.restaurantId, true)).catch(() =>
        readLocal<RestaurantOffer[]>(STORAGE_KEYS.offers, []).filter(
          (o) => o.restaurantId === config!.restaurantId && o.isActive
        )
      ),
      withNetworkTimeout(this.getGalleryImages(config.restaurantId, true)).catch(() => {
        const local = readLocal<GalleryImage[]>(STORAGE_KEYS.gallery, []).filter(
          (img) => img.restaurantId === config!.restaurantId && img.isActive
        );
        return local.length > 0 ? local : buildDefaultGalleryImages(config!.restaurantId);
      }),
      withNetworkTimeout(this.getCustomerReviews(config.restaurantId, true)).catch(() =>
        readLocal<PublicCustomerReview[]>(STORAGE_KEYS.reviews, []).filter(
          (r) => r.restaurantId === config!.restaurantId && r.isApproved
        )
      ),
    ]);

    const bundle: PublicWebsiteBundle = {
      config,
      content,
      offers,
      gallery,
      reviews,
      isDraftPreview,
    };
    this.saveCachedPublicWebsiteBundle(options, bundle);
    return bundle;
  }

  // ------------------------------------------------------------------
  // Online Ordering (Compact Menu -> Online Payment -> Address -> Order)
  // ------------------------------------------------------------------
  public async createOnlineOrder(params: {
    restaurantId: string;
    items: OnlineOrderItem[];
    paymentMethod: OnlinePaymentMethod;
    paymentReference: string;
    paymentConfirmed: boolean;
    address: OnlineOrderDeliveryAddress;
    cgstRate?: number;
    sgstRate?: number;
    couponCode?: string;
    discountAmount?: number;
  }): Promise<OnlineOrder> {
    const { abuseProtectionService } = await import('../abuseProtectionService');
    const deviceId = abuseProtectionService.getOrCreateAppDeviceId();
    await abuseProtectionService.fetchRemoteRestrictionForCustomer(params.restaurantId, deviceId).catch(() => null);
    const restriction = abuseProtectionService.getActiveRestriction(params.restaurantId, deviceId);
    if (restriction.blocked || restriction.temporarilyRestricted) {
      throw new Error(
        restriction.message ||
          'Online ordering is currently restricted on this device. Please contact the restaurant counter.'
      );
    }

    const totals = calculateOnlineOrderTotals(
      params.items,
      params.cgstRate ?? 2.5,
      params.sgstRate ?? 2.5,
      params.address.fulfillmentType
    );

    const safeDiscount = Math.max(0, Math.min(Number(params.discountAmount || 0), Math.max(0, totals.totalAmount - 1)));
    const finalTotalAmount = Math.round((totals.totalAmount - safeDiscount) * 100) / 100;

    const payCheck = validateOnlinePaymentInput({
      paymentMethod: params.paymentMethod,
      paymentReference: params.paymentReference,
      paymentConfirmed: params.paymentConfirmed,
      totalAmount: finalTotalAmount,
    });
    if (!payCheck.valid) {
      throw new Error(payCheck.errors[0]);
    }

    const addrCheck = validateOnlineOrderAddress(params.address);
    if (!addrCheck.valid) {
      throw new Error(addrCheck.errors[0]);
    }

    const orderCode = generateOnlineOrderCode();
    const orderId = `${params.restaurantId}_${orderCode}`;
    const now = new Date().toISOString();

    const record: OnlineOrder = {
      orderId,
      orderCode,
      restaurantId: params.restaurantId,
      items: params.items,
      itemCount: totals.itemCount,
      subtotal: totals.subtotal,
      cgstAmount: totals.cgstAmount,
      sgstAmount: totals.sgstAmount,
      deliveryFee: totals.deliveryFee,
      discountAmount: safeDiscount,
      ...(params.couponCode ? { couponCode: params.couponCode.trim().toUpperCase() } : {}),
      totalAmount: finalTotalAmount,
      paymentMethod: params.paymentMethod,
      paymentReference: params.paymentReference.trim().toUpperCase(),
      paymentStatus: 'SUBMITTED_ONLINE',
      customerName: params.address.fullName.trim(),
      mobileNumber: normalizeMobileNumber(params.address.mobileNumber),
      fulfillmentType: params.address.fulfillmentType,
      deliveryAddress:
        params.address.fulfillmentType === 'PICKUP'
          ? 'Self Pickup at Restaurant Counter'
          : params.address.addressLine1.trim(),
      city: params.address.city.trim() || 'Local',
      pincode: params.address.pincode.trim() || '000000',
      landmark: params.address.landmark?.trim() || '',
      deliveryNotes: params.address.deliveryNotes?.trim() || '',
      status: 'PENDING_VERIFICATION',
      staffNote: '',
      createdAt: now,
      updatedAt: now,
    };

    const existing = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
    writeLocal(STORAGE_KEYS.onlineOrders, [record, ...existing]);
    const myCodes = readLocal<string[]>(STORAGE_KEYS.myOnlineOrderCodes, []);
    writeLocal(STORAGE_KEYS.myOnlineOrderCodes, [
      orderCode,
      ...myCodes.filter((c) => c !== orderCode).slice(0, 9),
    ]);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await setDoc(doc(db, 'onlineOrders', orderId), record);
      } catch (err) {
        console.warn('[WebsiteRepository] Could not persist online order to Firestore:', err);
      }
    }

    const orderTitle = `New Online Order (${orderCode})`;
    const orderBody = `${record.customerName} placed an online ${record.fulfillmentType.toLowerCase()} order (${record.itemCount} items · ₹${record.totalAmount.toFixed(0)} · ${record.paymentMethod} Ref: ${record.paymentReference}). Verify payment at Counter before kitchen prep.`;

    try {
      dbAdapter.addNotification({
        recipient_role: 'counter',
        title: orderTitle,
        message: orderBody,
        event_type: 'ONLINE_ORDER',
        reference_id: orderId,
        sound_type: 'CHIME',
      });
    } catch {
      // Non-blocking local notification
    }

    // Route new online orders to Cash Counter / Admin / Owner for payment verification BEFORE Kitchen
    try {
      await notificationEventService.emitPersistentEvent({
        eventId: `evt_ONLINE_ORDER_${orderId}`,
        restaurantId: params.restaurantId,
        eventType: 'ONLINE_ORDER',
        recipientRole: 'counter',
        recipientRoles: ['counter', 'owner', 'admin'],
        orderId: buildOnlineOrderId(orderId),
        tableId: ONLINE_WEBSITE_TABLE_ID,
        tableNumber: buildOnlineOrderTableTag(record.fulfillmentType, orderCode),
        title: orderTitle,
        body: orderBody,
        spokenText: `Attention Cashier! New Online ${record.fulfillmentType} order ${orderCode} of ₹${Math.round(record.totalAmount)} received via ${record.paymentMethod}, reference ${record.paymentReference}.`,
        clickAction: '/counter',
        eventPayload: {
          order_id: buildOnlineOrderId(orderId),
          online_order_id: orderId,
          order_code: orderCode,
          customer_name: record.customerName,
          mobile_number: record.mobileNumber,
          amount: record.totalAmount,
          subtotal: record.subtotal,
          cgst_amount: record.cgstAmount,
          sgst_amount: record.sgstAmount,
          delivery_fee: record.deliveryFee,
          discount_amount: record.discountAmount || 0,
          coupon_code: record.couponCode || '',
          payment_method: record.paymentMethod,
          payment_reference: record.paymentReference,
          payment_status: record.paymentStatus,
          order_source: 'ONLINE_WEBSITE',
          fulfillment_type: record.fulfillmentType,
          notify_counter: true,
        },
      });
    } catch {
      // Non-blocking notification
    }

    return record;
  }

  public getMyRecentOnlineOrderCodes(): string[] {
    return readLocal<string[]>(STORAGE_KEYS.myOnlineOrderCodes, []);
  }

  public async getOnlineOrderByCode(
    restaurantId: string,
    codeOrId: string
  ): Promise<OnlineOrder | null> {
    const clean = (codeOrId || '').trim().toUpperCase();
    if (!clean) return null;
    const candidateId = clean.includes('_') ? codeOrId.trim() : `${restaurantId}_${clean}`;

    if (isFirebaseConfigured() && db) {
      try {
        const snap = await getDoc(doc(db, 'onlineOrders', candidateId));
        if (snap.exists()) {
          const data = snap.data() as OnlineOrder;
          const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
          writeLocal(STORAGE_KEYS.onlineOrders, [
            data,
            ...local.filter((o) => o.orderId !== data.orderId),
          ]);
          return data;
        }
      } catch {
        // Fallback to local cache
      }
    }

    const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
    return (
      local.find(
        (o) =>
          o.restaurantId === restaurantId &&
          (o.orderCode.toUpperCase() === clean || o.orderId === candidateId)
      ) || null
    );
  }

  public async getOnlineOrdersForRestaurant(restaurantId: string): Promise<OnlineOrder[]> {
    let rows: OnlineOrder[] = [];
    if (isFirebaseConfigured() && db) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'onlineOrders'),
            where('restaurantId', '==', restaurantId),
            limit(100)
          )
        );
        rows = snap.docs.map((d) => ({ ...(d.data() as OnlineOrder), orderId: d.id }));
      } catch {
        // Fallback to local cache
      }
    }

    const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []).filter(
      (o) => o.restaurantId === restaurantId
    );
    const merged = new Map<string, OnlineOrder>();
    local.forEach((o) => merged.set(o.orderId, o));
    rows.forEach((o) => merged.set(o.orderId, o));

    return Array.from(merged.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  /**
   * Internal sync triggered by Kitchen / KDS transitions (never re-dispatches back to Kitchen)
   */
  public async syncOnlineOrderStatusFromKds(
    orderId: string,
    status: OnlineOrderStatus,
    staffNote = ''
  ): Promise<OnlineOrder | null> {
    const now = new Date().toISOString();
    const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
    let target = local.find((o) => o.orderId === orderId) || null;
    if (!target && isFirebaseConfigured() && db) {
      try {
        const snap = await getDoc(doc(db, 'onlineOrders', orderId));
        if (snap.exists()) target = snap.data() as OnlineOrder;
      } catch {
        // Ignore
      }
    }
    if (!target || target.status === status) return target;

    const updated: OnlineOrder = {
      ...target,
      status,
      paymentStatus: 'VERIFIED_PAID',
      staffNote: staffNote.trim() || target.staffNote || '',
      updatedAt: now,
    };

    writeLocal(STORAGE_KEYS.onlineOrders, [
      updated,
      ...local.filter((o) => o.orderId !== orderId),
    ]);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await updateDoc(doc(db, 'onlineOrders', orderId), {
          status: updated.status,
          paymentStatus: updated.paymentStatus,
          staffNote: updated.staffNote,
          updatedAt: updated.updatedAt,
        });
      } catch {
        // Non-blocking Firestore update
      }
    }

    return updated;
  }

  public async updateOnlineOrderStatus(
    orderId: string,
    status: OnlineOrderStatus,
    staffNote = ''
  ): Promise<OnlineOrder | null> {
    const now = new Date().toISOString();
    const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
    let target = local.find((o) => o.orderId === orderId) || null;
    if (!target && isFirebaseConfigured() && db) {
      try {
        const snap = await getDoc(doc(db, 'onlineOrders', orderId));
        if (snap.exists()) target = snap.data() as OnlineOrder;
      } catch {
        // Ignore
      }
    }
    if (!target) return null;

    const paymentStatus: OnlineOrder['paymentStatus'] =
      status === 'CONFIRMED' ||
      status === 'PREPARING' ||
      status === 'OUT_FOR_DELIVERY' ||
      status === 'COMPLETED'
        ? 'VERIFIED_PAID'
        : target.paymentStatus;

    const updated: OnlineOrder = {
      ...target,
      status,
      paymentStatus,
      staffNote: staffNote.trim() || target.staffNote || '',
      updatedAt: now,
    };

    writeLocal(STORAGE_KEYS.onlineOrders, [
      updated,
      ...local.filter((o) => o.orderId !== orderId),
    ]);
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await updateDoc(doc(db, 'onlineOrders', orderId), {
          status: updated.status,
          paymentStatus: updated.paymentStatus,
          staffNote: updated.staffNote,
          updatedAt: updated.updatedAt,
        });
      } catch (err) {
        console.warn('[WebsiteRepository] Could not update online order status:', err);
      }
    }

    // Automatically dispatch to Kitchen KDS on Confirm (or Preparing if confirmed directly)
    if (status === 'CONFIRMED' || status === 'PREPARING') {
      try {
        await dbAdapter.dispatchOnlineOrderToKitchenAsync(updated);
      } catch (err) {
        console.warn('[WebsiteRepository] Could not dispatch confirmed online order to Kitchen:', err);
      }
    }

    // Keep linked Kitchen order & tickets in sync for subsequent status actions
    if (
      status === 'PREPARING' ||
      status === 'OUT_FOR_DELIVERY' ||
      status === 'COMPLETED' ||
      status === 'CANCELLED'
    ) {
      try {
        await dbAdapter.syncOnlineOrderStatusToKitchenAsync(updated.orderId, status, staffNote);
      } catch (err) {
        console.warn('[WebsiteRepository] Could not sync online order status to Kitchen:', err);
      }
    }

    // When online order is handed over / marked Ready for Pickup or Out for Delivery -> notify Cashier ONLY (never Waiter!)
    if (status === 'OUT_FOR_DELIVERY') {
      const linkedOrderId = buildOnlineOrderId(updated.orderId);
      const tableTag = buildOnlineOrderTableTag(updated.fulfillmentType, updated.orderCode);
      const isPickup = updated.fulfillmentType === 'PICKUP';
      const title = isPickup
        ? `Online Pickup Ready at Counter (${updated.orderCode})`
        : `Online Delivery Handover (${updated.orderCode})`;
      const body = `${updated.customerName} (${updated.mobileNumber}) • ${updated.itemCount} item(s) • ₹${updated.totalAmount.toFixed(0)} — ${isPickup ? 'Ready for Customer Pickup at Counter' : 'Handed over for Delivery Dispatch'}.`;

      try {
        dbAdapter.addNotification({
          recipient_role: 'counter',
          title,
          message: body,
          event_type: 'ORDER_READY',
          reference_id: linkedOrderId,
          sound_type: 'CHIME',
        });
      } catch {
        // Non-blocking local notification
      }

      try {
        await notificationEventService.emitPersistentEvent(
          {
            eventId: `evt_ONLINE_HANDOVER_${linkedOrderId}`,
            restaurantId: updated.restaurantId,
            eventType: 'ORDER_READY',
            recipientRole: 'counter',
            recipientRoles: ['counter', 'admin', 'owner'],
            orderId: linkedOrderId,
            tableId: ONLINE_WEBSITE_TABLE_ID,
            tableNumber: tableTag,
            title,
            body,
            spokenText: `Attention Cashier! Online ${isPickup ? 'pickup' : 'delivery'} order ${updated.orderCode} is ready for counter handover.`,
            clickAction: '/counter',
            eventPayload: {
              order_id: linkedOrderId,
              order_number: updated.orderCode,
              order_code: updated.orderCode,
              table_id: ONLINE_WEBSITE_TABLE_ID,
              table_number: tableTag,
              order_source: 'ONLINE_WEBSITE',
              fulfillment_type: updated.fulfillmentType,
              notify_counter: true,
            },
          },
          { dispatchBackgroundPush: true }
        );
      } catch {
        // Non-blocking persistent notification
      }
    }

    // Automatically award +1 loyalty stamp when an online order is confirmed
    if (status === 'CONFIRMED' && target.mobileNumber) {
      try {
        dbAdapter.awardStampForConfirmedOrder({
          orderId: updated.orderId,
          customerPhone: updated.mobileNumber,
          customerName: updated.customerName,
          totalAmount: updated.totalAmount,
          confirmedByName: 'Online Order Desk',
        });
      } catch {
        // Non-blocking loyalty stamp award
      }
    }

    return updated;
  }

  public async deleteOnlineOrder(orderId: string): Promise<void> {
    const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
    writeLocal(
      STORAGE_KEYS.onlineOrders,
      local.filter((o) => o.orderId !== orderId)
    );
    this.notify();

    if (isFirebaseConfigured() && db) {
      try {
        await deleteDoc(doc(db, 'onlineOrders', orderId));
      } catch (err) {
        console.warn('[WebsiteRepository] Failed to delete online order in Firestore:', err);
        throw err;
      }
    }
  }

  /**
   * Real-time Firestore + local subscription for restaurant online orders (used by Cash Counter & Admin)
   */
  public subscribeToOnlineOrders(
    restaurantId: string,
    callback: (orders: OnlineOrder[]) => void,
    onError?: (err: Error) => void
  ): () => void {
    const mergeAndEmit = (remoteRows: OnlineOrder[] = []) => {
      const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []).filter(
        (o) => o.restaurantId === restaurantId
      );
      const merged = new Map<string, OnlineOrder>();
      local.forEach((o) => merged.set(o.orderId, o));
      remoteRows.forEach((o) => merged.set(o.orderId, o));
      const sorted = Array.from(merged.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      callback(sorted);
    };

    let latestRemote: OnlineOrder[] = [];
    mergeAndEmit(latestRemote);

    const unsubLocal = this.subscribe(() => {
      mergeAndEmit(latestRemote);
    });

    let unsubFirestore: (() => void) | null = null;
    if (isFirebaseConfigured() && db) {
      const q = query(
        collection(db, 'onlineOrders'),
        where('restaurantId', '==', restaurantId),
        limit(100)
      );
      unsubFirestore = onSnapshot(
        q,
        (snap) => {
          latestRemote = snap.docs.map((d) => ({ ...(d.data() as OnlineOrder), orderId: d.id }));
          const allLocal = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
          const otherLocal = allLocal.filter((o) => o.restaurantId !== restaurantId);
          writeLocal(STORAGE_KEYS.onlineOrders, [...latestRemote, ...otherLocal]);
          mergeAndEmit(latestRemote);
        },
        (err) => {
          if (onError) onError(err);
        }
      );
    }

    return () => {
      unsubLocal();
      if (unsubFirestore) unsubFirestore();
    };
  }

  /**
   * Real-time Firestore + local subscription for restaurant table bookings (used by Cash Counter & Admin)
   */
  public subscribeToReservations(
    restaurantId: string,
    callback: (reservations: TableReservation[]) => void,
    onError?: (err: Error) => void
  ): () => void {
    const mergeAndEmit = (remoteRows: TableReservation[] = []) => {
      const local = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []).filter(
        (r) => r.restaurantId === restaurantId
      );
      const merged = new Map<string, TableReservation>();
      local.forEach((r) => merged.set(r.reservationId, r));
      remoteRows.forEach((r) => merged.set(r.reservationId, r));
      const sorted = Array.from(merged.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      callback(sorted);
    };

    let latestRemote: TableReservation[] = [];
    mergeAndEmit(latestRemote);

    const unsubLocal = this.subscribe(() => {
      mergeAndEmit(latestRemote);
    });

    let unsubFirestore: (() => void) | null = null;
    if (isFirebaseConfigured() && db) {
      const q = query(
        collection(db, 'tableReservations'),
        where('restaurantId', '==', restaurantId),
        limit(100)
      );
      unsubFirestore = onSnapshot(
        q,
        (snap) => {
          latestRemote = snap.docs.map((d) => ({ ...(d.data() as TableReservation), reservationId: d.id }));
          const allLocal = readLocal<TableReservation[]>(STORAGE_KEYS.reservations, []);
          const otherLocal = allLocal.filter((r) => r.restaurantId !== restaurantId);
          writeLocal(STORAGE_KEYS.reservations, [...latestRemote, ...otherLocal]);
          mergeAndEmit(latestRemote);
        },
        (err) => {
          if (onError) onError(err);
        }
      );
    }

    return () => {
      unsubLocal();
      if (unsubFirestore) unsubFirestore();
    };
  }

  /**
   * Real-time single-order tracking listener by ONL-XXXXXX code (Spark safe exact doc get listener)
   */
  public subscribeToOnlineOrderByCode(
    restaurantId: string,
    codeOrId: string,
    callback: (order: OnlineOrder | null) => void
  ): () => void {
    const clean = (codeOrId || '').trim().toUpperCase();
    if (!clean) {
      callback(null);
      return () => {};
    }
    const candidateId = clean.includes('_') ? codeOrId.trim() : `${restaurantId}_${clean}`;

    const emitFromLocal = () => {
      const local = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
      const found =
        local.find(
          (o) =>
            o.restaurantId === restaurantId &&
            (o.orderCode.toUpperCase() === clean || o.orderId === candidateId)
        ) || null;
      callback(found);
    };

    emitFromLocal();
    const unsubLocal = this.subscribe(emitFromLocal);

    let unsubDoc: (() => void) | null = null;
    if (isFirebaseConfigured() && db) {
      unsubDoc = onSnapshot(
        doc(db, 'onlineOrders', candidateId),
        (snap) => {
          if (snap.exists()) {
            const data = { ...(snap.data() as OnlineOrder), orderId: snap.id };
            const allLocal = readLocal<OnlineOrder[]>(STORAGE_KEYS.onlineOrders, []);
            writeLocal(STORAGE_KEYS.onlineOrders, [
              data,
              ...allLocal.filter((o) => o.orderId !== data.orderId),
            ]);
            callback(data);
          }
        },
        () => {
          // Ignore snapshot permission error and retain local state
        }
      );
    }

    return () => {
      unsubLocal();
      if (unsubDoc) unsubDoc();
    };
  }
}

export const websiteRepository = new WebsiteRepositoryService();
