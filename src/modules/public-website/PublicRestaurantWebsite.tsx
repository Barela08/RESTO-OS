import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Eye, RefreshCw, WifiOff } from 'lucide-react';
import { dbAdapter } from '../../services/databaseAdapter';
import { PublicWebsiteBundle, websiteRepository } from '../../services/firebase/websiteRepository';
import { TableRepository } from '../../services/firebase/tableRepository';
import { RestaurantTable } from '../../types';
import {
  computeOpeningStatus,
  isValidHexColor,
  resolveButtonRadiusClass,
  resolveFontPairing,
  resolveThemePresetColors,
} from '../../services/websiteLogic';
import { useAuthStore } from '../../store/authStore';
import { PublicWebsiteSEO } from './PublicWebsiteSEO';
import { PublicNavLink, PublicWebsiteHeader } from './PublicWebsiteHeader';
import { PublicHeroSection } from './PublicHeroSection';
import { PublicAboutAndHighlights } from './PublicAboutAndHighlights';
import { PublicMenuShowcase } from './PublicMenuShowcase';
import { PublicTableAvailability } from './PublicTableAvailability';
import { PublicPhotoTourSection } from './PublicPhotoTourSection';
import { PublicOffersAndGallery } from './PublicOffersAndGallery';
import { PublicReservationAndReviews } from './PublicReservationAndReviews';
import { PublicOrderTrackerSection } from './PublicOrderTrackerSection';
import { PublicHoursContactFooter } from './PublicHoursContactFooter';
import { OnlineOrderDrawer } from './OnlineOrderDrawer';
import { DeviceBlockedScreen } from '../../components/common/DeviceBlockedScreen';
import { abuseProtectionService } from '../../services/abuseProtectionService';
import { RevealOnScroll } from '../../components/ui/RevealOnScroll';
import { BackToTopButton } from '../../components/ui/BackToTopButton';
import { notifyNetworkSyncStart, useConnectionStatus } from '../../hooks/useConnectionStatus';

export const PublicRestaurantWebsite: React.FC = () => {
  const { slug } = useParams<{ slug?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const { role, isAuthenticated } = useAuthStore();
  const { isOnline, isSlowConnection } = useConnectionStatus();

  const canPreviewDraft =
    searchParams.get('preview') === 'draft' &&
    isAuthenticated &&
    (role === 'owner' || role === 'admin' || role === 'master_admin');

  const initialCachedBundle = useMemo(
    () =>
      websiteRepository.getCachedPublicWebsiteBundle({
        slug,
        allowDraftPreview: canPreviewDraft,
      }),
    [slug, canPreviewDraft]
  );

  const [bundle, setBundle] = useState<PublicWebsiteBundle | null>(initialCachedBundle);
  const [loading, setLoading] = useState(!initialCachedBundle);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [activeSection, setActiveSection] = useState('hero');
  const [isOnlineOrderOpen, setIsOnlineOrderOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Live menu catalog & floor tables synced with staff edits and dining sessions
  const [menuCategories, setMenuCategories] = useState(() => dbAdapter.getCategories());
  const [menuItems, setMenuItems] = useState(() => dbAdapter.getMenuItems());
  const [tables, setTables] = useState<RestaurantTable[]>(() => dbAdapter.getTables());
  const [selectedReservationTable, setSelectedReservationTable] = useState<string>('');
  const [trackerInitialOrderCode, setTrackerInitialOrderCode] = useState<string>('');
  const [recentCodesVersion, setRecentCodesVersion] = useState<number>(0);
  const [deviceRestriction, setDeviceRestriction] = useState(() =>
    abuseProtectionService.getActiveRestriction(
      dbAdapter.getRestaurant().id,
      abuseProtectionService.getOrCreateAppDeviceId()
    )
  );

  useEffect(() => {
    const syncLocalCatalog = () => {
      setMenuCategories([...dbAdapter.getCategories()]);
      setMenuItems([...dbAdapter.getMenuItems()]);
      const localTables = dbAdapter.getTables();
      if (localTables.length > 0) {
        setTables((prev) => (prev.length === 0 ? [...localTables] : prev));
      }
    };
    syncLocalCatalog();
    return dbAdapter.subscribe(syncLocalCatalog);
  }, []);

  // Live floor table availability subscription (Firestore + local fallback)
  useEffect(() => {
    const restId = bundle?.config?.restaurantId || dbAdapter.getRestaurant().id;
    if (!restId) return;

    const applyLocalFallback = () => {
      const localTables = dbAdapter.getTables().filter((t) => !t.restaurant_id || t.restaurant_id === restId);
      if (localTables.length > 0) {
        setTables(localTables);
      }
    };
    applyLocalFallback();

    const unsubRemote = TableRepository.subscribeToTables(
      restId,
      (remoteTables) => {
        if (remoteTables.length === 0) {
          applyLocalFallback();
          return;
        }
        const mapped: RestaurantTable[] = remoteTables.map((ft) => ({
          id: ft.tableId,
          restaurant_id: ft.restaurantId,
          table_number: ft.tableNumber,
          seating_capacity: ft.seatingCapacity,
          floor_area: ft.floorArea,
          status: ft.status,
          current_session_id: ft.currentSessionId || undefined,
          current_waiter_id: ft.currentWaiterId || undefined,
          is_active: ft.isActive !== false,
          created_at: typeof ft.createdAt === 'string' ? ft.createdAt : '',
          updated_at: typeof ft.updatedAt === 'string' ? ft.updatedAt : '',
        }));
        setTables(mapped);
      },
      () => {
        applyLocalFallback();
      }
    );

    const unsubDb = dbAdapter.subscribe(() => {
      const localTables = dbAdapter.getTables().filter((t) => !t.restaurant_id || t.restaurant_id === restId);
      if (localTables.length > 0) {
        setTables((prev) => {
          if (prev.length === 0) return localTables;
          const byId = new Map(localTables.map((t) => [t.id, t]));
          return prev.map((t) => byId.get(t.id) || t);
        });
      }
    });

    return () => {
      unsubRemote();
      unsubDb();
    };
  }, [bundle?.config?.restaurantId]);

  // Live cross-device block/suspension listener on public website & online ordering
  useEffect(() => {
    const restId = bundle?.config?.restaurantId || dbAdapter.getRestaurant().id;
    const devId = abuseProtectionService.getOrCreateAppDeviceId();
    if (!restId || !devId) return;
    return abuseProtectionService.subscribeToCustomerDeviceRestriction(restId, devId, (next) => {
      setDeviceRestriction(next);
    });
  }, [bundle?.config?.restaurantId]);

  useEffect(() => {
    const onRetry = () => setReloadNonce((n) => n + 1);
    window.addEventListener('resto:connection-retry', onRetry);
    return () => window.removeEventListener('resto:connection-retry', onRetry);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = websiteRepository.getCachedPublicWebsiteBundle({
      slug,
      allowDraftPreview: canPreviewDraft,
    });
    if (cached) {
      setBundle(cached);
      setLoading(false);
      setIsRefreshing(true);
    } else {
      setLoading(true);
    }
    setNotFound(false);

    const endSync = notifyNetworkSyncStart();

    websiteRepository
      .loadPublicWebsiteBundle({
        slug,
        allowDraftPreview: canPreviewDraft,
      })
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          if (!cached) {
            setNotFound(true);
            setBundle(null);
          }
        } else {
          setBundle(loaded);
          setMenuCategories(dbAdapter.getCategories());
          setMenuItems(dbAdapter.getMenuItems());
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setNotFound(true);
      })
      .finally(() => {
        endSync();
        if (!cancelled) {
          setLoading(false);
          setIsRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
      endSync();
    };
  }, [slug, canPreviewDraft, reloadNonce]);

  const content = bundle?.content || null;

  // Dynamic navigation links (automatically omits sections disabled by Owner)
  const navLinks: PublicNavLink[] = useMemo(() => {
    if (!content) return [];
    const links: PublicNavLink[] = [{ id: 'hero', label: 'Home' }];
    if (content.visibility.about) links.push({ id: 'about', label: 'About' });
    if (content.visibility.menu || content.visibility.popularDishes) {
      links.push({ id: 'menu', label: 'Menu' });
    }
    if (tables.length > 0) {
      links.push({ id: 'tables', label: 'Tables' });
    }
    if (content.visibility.gallery && (bundle?.gallery.length || 0) > 0) {
      links.push({ id: 'gallery', label: 'Photos' });
    }
    if (content.visibility.offers && (bundle?.offers.length || 0) > 0) {
      links.push({ id: 'offers', label: 'Offers' });
    }
    if (content.visibility.reservations && content.reservations.enabled) {
      links.push({ id: 'reservations', label: 'Reserve' });
    }
    links.push({ id: 'track-order', label: 'Track Order' });
    if (content.visibility.contact) links.push({ id: 'contact', label: 'Contact' });
    return links;
  }, [content, tables.length, bundle?.gallery.length, bundle?.offers.length]);

  // Highlight active section smoothly on scroll
  useEffect(() => {
    if (!content || typeof IntersectionObserver === 'undefined') return;
    const sectionIds = navLinks.map((l) => l.id);
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target?.id) {
          setActiveSection(visible[0].target.id);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.35, 0.6] }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [content, navLinks]);

  const handleNavigateSection = (sectionId: string) => {
    const cleanId = sectionId.replace(/^#/, '');
    const target = document.getElementById(cleanId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setActiveSection(cleanId);
    }
  };

  const handleNavigateLink = (href: string) => {
    if (!href) return;
    if (href === '#order-online') {
      setIsOnlineOrderOpen(true);
      return;
    }
    if (href.startsWith('#')) {
      handleNavigateSection(href);
      return;
    }
    if (href.startsWith('/')) {
      navigate(href);
      return;
    }
    if (/^https?:\/\//i.test(href)) {
      window.location.assign(href);
    }
  };

  // Cold loading skeleton + rotating bad-connection status state
  if (loading) {
    return (
      <div className="min-h-screen bg-[#FBF8F3] text-stone-900 flex flex-col">
        <div className="h-[74px] border-b border-stone-200 px-6 flex items-center justify-between max-w-7xl mx-auto w-full">
          <div className="h-7 w-44 bg-stone-200 rounded animate-pulse" />
          <div className="hidden lg:flex gap-6">
            <div className="h-4 w-14 bg-stone-200 rounded animate-pulse" />
            <div className="h-4 w-14 bg-stone-200 rounded animate-pulse" />
            <div className="h-4 w-14 bg-stone-200 rounded animate-pulse" />
          </div>
          <div className="h-9 w-28 bg-stone-200 rounded animate-pulse" />
        </div>

        <div className="relative flex-1 flex flex-col items-center justify-center px-6 py-16 text-center">
          <div className="bg-white border border-stone-200 rounded-2xl shadow-sm p-6 sm:p-8 max-w-sm w-full space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
              {isOnline ? (
                <RefreshCw className="w-6 h-6 animate-spin" />
              ) : (
                <WifiOff className="w-6 h-6" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">
                {!isOnline
                  ? 'Connection Offline'
                  : isSlowConnection
                  ? 'Slow Connection Detected'
                  : 'Loading Restaurant Menu...'}
              </h2>
              <p className="text-xs text-stone-500 mt-1 leading-relaxed">
                {!isOnline
                  ? 'Reconnect to download the latest menu, or tap retry to load cached data.'
                  : 'Syncing dishes, timings, and offers cleanly...'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Retry Now</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Not found state
  if (notFound || !bundle || !content) {
    return (
      <div className="min-h-screen bg-[#FBF8F3] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-stone-200 rounded-lg p-8 text-center space-y-4">
          <h1 className="text-2xl font-semibold text-stone-900">Restaurant Page Not Found</h1>
          <p className="text-sm text-stone-600">
            We couldn’t locate a published restaurant website for this link.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link
              to="/"
              className="px-4 py-2 text-xs font-semibold bg-stone-900 text-white rounded-md"
            >
              Return Home
            </Link>
            <Link
              to="/menu"
              className="px-4 py-2 text-xs font-semibold border border-stone-300 text-stone-800 rounded-md"
            >
              Open QR Menu
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Unpublished state (shown to public visitors when Owner unpublishes website)
  if (!bundle.config.isPublished && !bundle.isDraftPreview) {
    return (
      <div className="min-h-screen bg-[#FBF8F3] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-stone-200 rounded-lg p-8 text-center space-y-4">
          <h1 className="text-2xl font-semibold text-stone-900">{content.restaurantName}</h1>
          <p className="text-sm text-stone-600">
            Our public website is currently being updated. Guests dining in-house can continue ordering via table QR.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link
              to="/menu"
              className="px-4 py-2 text-xs font-semibold bg-stone-900 text-white rounded-md"
            >
              Open Table Menu
            </Link>
            <Link
              to="/staff/login"
              className="px-4 py-2 text-xs font-semibold border border-stone-300 text-stone-800 rounded-md"
            >
              Owner Sign In
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Resolve Theme & Typography Tokens
  const presetTokens = resolveThemePresetColors(content.themePreset);
  const primaryColor = isValidHexColor(content.primaryColor)
    ? content.primaryColor
    : presetTokens.primaryColor;
  const backgroundColor = isValidHexColor(content.backgroundColor)
    ? content.backgroundColor
    : presetTokens.backgroundColor;
  const { headingFont, bodyFont } = resolveFontPairing(content.fontPairing);
  const buttonRadiusClass = resolveButtonRadiusClass(content.buttonStyle);

  // Real timezone-calculated opening status
  const openingStatus = computeOpeningStatus(
    content.openingHours,
    content.timezone,
    content.holidayHours
  );

  if (deviceRestriction.blocked || deviceRestriction.temporarilyRestricted) {
    return (
      <DeviceBlockedScreen
        restaurantId={bundle.config.restaurantId}
        restaurantName={content.restaurantName}
        restaurantPhone={content.publicPhone}
        blocked={deviceRestriction.blocked}
        temporarilyRestricted={deviceRestriction.temporarilyRestricted}
        restrictedUntil={deviceRestriction.restrictedUntil}
        message={deviceRestriction.message}
        record={deviceRestriction.record}
        onStatusRefreshed={() => {
          const devId = abuseProtectionService.getOrCreateAppDeviceId();
          setDeviceRestriction(
            abuseProtectionService.getActiveRestriction(bundle.config.restaurantId, devId)
          );
        }}
      />
    );
  }

  return (
    <div
      className="min-h-screen antialiased selection:bg-stone-900 selection:text-white"
      style={{
        backgroundColor,
        color: presetTokens.textColor,
        fontFamily: bodyFont,
      }}
    >
      <PublicWebsiteSEO content={content} slug={bundle.config.slug} />

      {/* Draft Preview Banner (Strictly visible only to authorized Owner/Admin in ?preview=draft mode) */}
      {bundle.isDraftPreview && (
        <div className="bg-stone-900 text-stone-100 px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-medium">
            <Eye className="w-4 h-4 text-amber-400" />
            <span>
              Draft Preview Mode — Unpublished edits are visible only to you until you click Publish Website.
            </span>
          </span>
          <Link
            to="/owner/website"
            className="px-3 py-1 rounded bg-white text-stone-900 font-semibold hover:bg-stone-200"
          >
            Back to Website Manager
          </Link>
        </div>
      )}

      {/* Sticky Public Header */}
      <PublicWebsiteHeader
        content={content}
        navLinks={navLinks}
        activeSection={activeSection}
        buttonRadiusClass={buttonRadiusClass}
        isDark={presetTokens.isDark}
        borderColor={presetTokens.borderColor}
        surfaceColor={presetTokens.surfaceColor}
        textColor={presetTokens.textColor}
        mutedTextColor={presetTokens.mutedTextColor}
        primaryColor={primaryColor}
        headingFont={headingFont}
        onNavigateSection={handleNavigateSection}
        onOpenOnlineOrder={() => setIsOnlineOrderOpen(true)}
      />

      {/* Subtle syncing / cached indicator when updating on slow network */}
      {(isRefreshing || !isOnline || isSlowConnection) && (
        <div className="bg-stone-900/95 text-stone-100 px-4 py-1.5 text-[11px] flex items-center justify-center gap-2">
          <RefreshCw className={`w-3 h-3 text-amber-400 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>
            {!isOnline
              ? 'Offline mode · Viewing cached restaurant menu'
              : isRefreshing
              ? 'Refreshing menu & live availability...'
              : 'Slow connection · Cached data ready'}
          </span>
        </div>
      )}

      <main>
        {/* Hero Banner (Always immediately visible for instant LCP) */}
        <PublicHeroSection
          content={content}
          openingStatus={openingStatus}
          primaryColor={primaryColor}
          buttonRadiusClass={buttonRadiusClass}
          headingFont={headingFont}
          onNavigateLink={handleNavigateLink}
          onOpenOnlineOrder={() => setIsOnlineOrderOpen(true)}
        />

        {/* About & Why Choose Us */}
        <RevealOnScroll>
          <PublicAboutAndHighlights
            content={content}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            headingFont={headingFont}
          />
        </RevealOnScroll>

        {/* Popular Dishes & Full View-Only Menu Showcase */}
        <RevealOnScroll>
          <PublicMenuShowcase
            content={content}
            categories={menuCategories}
            menuItems={menuItems}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
            isDark={presetTokens.isDark}
            onOpenOnlineOrder={() => setIsOnlineOrderOpen(true)}
          />
        </RevealOnScroll>

        {/* Live Table Availability Floor Status */}
        <RevealOnScroll>
          <PublicTableAvailability
            tables={tables}
            selectedTableNumber={selectedReservationTable}
            onSelectTable={(tbl) => {
              setSelectedReservationTable(tbl.table_number);
              handleNavigateSection('reservations');
            }}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
            isDark={presetTokens.isDark}
          />
        </RevealOnScroll>

        {/* Dedicated Cafe & Restaurant Photo Tour Section */}
        <RevealOnScroll>
          <PublicPhotoTourSection
            content={content}
            gallery={bundle.gallery}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
          />
        </RevealOnScroll>

        {/* Active Offers */}
        <RevealOnScroll>
          <PublicOffersAndGallery
            content={content}
            offers={bundle.offers}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
            onNavigateLink={handleNavigateLink}
          />
        </RevealOnScroll>

        {/* Approved Customer Reviews & Upgraded Table Reservations (Birthday / Celebrations / Table Select) */}
        <RevealOnScroll>
          <PublicReservationAndReviews
            restaurantId={bundle.config.restaurantId}
            content={content}
            reviews={bundle.reviews}
            tables={tables}
            preselectedTableNumber={selectedReservationTable}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
            isDark={presetTokens.isDark}
          />
        </RevealOnScroll>

        {/* Live Public Online Order Tracking by Unique Code */}
        <RevealOnScroll>
          <PublicOrderTrackerSection
            restaurantId={bundle.config.restaurantId}
            initialOrderCode={trackerInitialOrderCode}
            recentCodesVersion={recentCodesVersion}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
            isDark={presetTokens.isDark}
            onOpenOnlineOrder={() => setIsOnlineOrderOpen(true)}
          />
        </RevealOnScroll>

        {/* Opening Hours, Location/Contact Form & Editorial Footer */}
        <RevealOnScroll>
          <PublicHoursContactFooter
            restaurantId={bundle.config.restaurantId}
            content={content}
            openingStatus={openingStatus}
            navLinks={navLinks}
            primaryColor={primaryColor}
            surfaceColor={presetTokens.surfaceColor}
            textColor={presetTokens.textColor}
            mutedTextColor={presetTokens.mutedTextColor}
            borderColor={presetTokens.borderColor}
            buttonRadiusClass={buttonRadiusClass}
            headingFont={headingFont}
            isDark={presetTokens.isDark}
            onNavigateSection={handleNavigateSection}
          />
        </RevealOnScroll>
      </main>

      {/* Smooth Back-to-Top Floating Button */}
      <BackToTopButton accentColor={primaryColor} />

      {/* Dedicated Compact Online Order Drawer (Select Dishes -> Online Payment -> Address -> Place Order) */}
      <OnlineOrderDrawer
        isOpen={isOnlineOrderOpen}
        onClose={() => setIsOnlineOrderOpen(false)}
        restaurantId={bundle.config.restaurantId}
        content={content}
        categories={menuCategories}
        menuItems={menuItems}
        primaryColor={primaryColor}
        headingFont={headingFont}
        buttonRadiusClass={buttonRadiusClass}
        onOrderPlaced={() => setRecentCodesVersion((v) => v + 1)}
        onTrackOrderOnPage={(code) => {
          setTrackerInitialOrderCode(code);
          setRecentCodesVersion((v) => v + 1);
          setTimeout(() => handleNavigateSection('track-order'), 120);
        }}
      />
    </div>
  );
};
