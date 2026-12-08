import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Eye } from 'lucide-react';
import { dbAdapter } from '../../services/databaseAdapter';
import { PublicWebsiteBundle, websiteRepository } from '../../services/firebase/websiteRepository';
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
import { PublicOffersAndGallery } from './PublicOffersAndGallery';
import { PublicReservationAndReviews } from './PublicReservationAndReviews';
import { PublicHoursContactFooter } from './PublicHoursContactFooter';
import { OnlineOrderDrawer } from './OnlineOrderDrawer';
import { DeviceBlockedScreen } from '../../components/common/DeviceBlockedScreen';
import { abuseProtectionService } from '../../services/abuseProtectionService';

export const PublicRestaurantWebsite: React.FC = () => {
  const { slug } = useParams<{ slug?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const { role, isAuthenticated } = useAuthStore();

  const canPreviewDraft =
    searchParams.get('preview') === 'draft' &&
    isAuthenticated &&
    (role === 'owner' || role === 'admin' || role === 'master_admin');

  const [bundle, setBundle] = useState<PublicWebsiteBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [activeSection, setActiveSection] = useState('hero');
  const [isOnlineOrderOpen, setIsOnlineOrderOpen] = useState(false);

  // Live menu catalog synced with staff edits, photo uploads, deletions, and out-of-stock toggles
  const [menuCategories, setMenuCategories] = useState(() => dbAdapter.getCategories());
  const [menuItems, setMenuItems] = useState(() => dbAdapter.getMenuItems());
  const [deviceRestriction, setDeviceRestriction] = useState(() =>
    abuseProtectionService.getActiveRestriction(
      dbAdapter.getRestaurant().id,
      abuseProtectionService.getOrCreateAppDeviceId()
    )
  );

  useEffect(() => {
    const syncMenu = () => {
      setMenuCategories([...dbAdapter.getCategories()]);
      setMenuItems([...dbAdapter.getMenuItems()]);
    };
    syncMenu();
    return dbAdapter.subscribe(syncMenu);
  }, []);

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
    let cancelled = false;
    setLoading(true);
    setNotFound(false);

    websiteRepository
      .loadPublicWebsiteBundle({
        slug,
        allowDraftPreview: canPreviewDraft,
      })
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          setNotFound(true);
          setBundle(null);
        } else {
          setBundle(loaded);
          setMenuCategories(dbAdapter.getCategories());
          setMenuItems(dbAdapter.getMenuItems());
        }
      })
      .catch(() => {
        if (!cancelled) setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, canPreviewDraft]);

  const content = bundle?.content || null;

  // Dynamic navigation links (automatically omits sections disabled by Owner)
  const navLinks: PublicNavLink[] = useMemo(() => {
    if (!content) return [];
    const links: PublicNavLink[] = [{ id: 'hero', label: 'Home' }];
    if (content.visibility.about) links.push({ id: 'about', label: 'About' });
    if (content.visibility.menu || content.visibility.popularDishes) {
      links.push({ id: 'menu', label: 'Menu' });
    }
    if (content.visibility.gallery && (bundle?.gallery.length || 0) > 0) {
      links.push({ id: 'gallery', label: 'Gallery' });
    }
    if (content.visibility.offers && (bundle?.offers.length || 0) > 0) {
      links.push({ id: 'offers', label: 'Offers' });
    }
    if (content.visibility.reservations && content.reservations.enabled) {
      links.push({ id: 'reservations', label: 'Reservations' });
    }
    if (content.visibility.contact) links.push({ id: 'contact', label: 'Contact' });
    return links;
  }, [content, bundle?.gallery.length, bundle?.offers.length]);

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

  // Loading skeleton state
  if (loading) {
    return (
      <div className="min-h-screen bg-[#FBF8F3] text-stone-900">
        <div className="h-[74px] border-b border-stone-200 px-6 flex items-center justify-between max-w-7xl mx-auto">
          <div className="h-7 w-44 bg-stone-200 rounded animate-pulse" />
          <div className="hidden lg:flex gap-6">
            <div className="h-4 w-14 bg-stone-200 rounded animate-pulse" />
            <div className="h-4 w-14 bg-stone-200 rounded animate-pulse" />
            <div className="h-4 w-14 bg-stone-200 rounded animate-pulse" />
          </div>
          <div className="h-9 w-28 bg-stone-200 rounded animate-pulse" />
        </div>
        <div className="h-[540px] bg-stone-200/80 animate-pulse" />
        <div className="max-w-7xl mx-auto px-6 py-16 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="h-64 bg-stone-200/70 rounded-lg animate-pulse" />
          <div className="h-64 bg-stone-200/70 rounded-lg animate-pulse" />
          <div className="h-64 bg-stone-200/70 rounded-lg animate-pulse" />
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

      <main>
        {/* Hero Banner */}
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
        <PublicAboutAndHighlights
          content={content}
          primaryColor={primaryColor}
          surfaceColor={presetTokens.surfaceColor}
          textColor={presetTokens.textColor}
          mutedTextColor={presetTokens.mutedTextColor}
          borderColor={presetTokens.borderColor}
          headingFont={headingFont}
        />

        {/* Popular Dishes & Full View-Only Menu Showcase */}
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

        {/* Active Offers & Curated Photo Gallery */}
        <PublicOffersAndGallery
          content={content}
          offers={bundle.offers}
          gallery={bundle.gallery}
          primaryColor={primaryColor}
          surfaceColor={presetTokens.surfaceColor}
          textColor={presetTokens.textColor}
          mutedTextColor={presetTokens.mutedTextColor}
          borderColor={presetTokens.borderColor}
          buttonRadiusClass={buttonRadiusClass}
          headingFont={headingFont}
          onNavigateLink={handleNavigateLink}
        />

        {/* Approved Customer Reviews & Upgraded Table Reservations */}
        <PublicReservationAndReviews
          restaurantId={bundle.config.restaurantId}
          content={content}
          reviews={bundle.reviews}
          primaryColor={primaryColor}
          surfaceColor={presetTokens.surfaceColor}
          textColor={presetTokens.textColor}
          mutedTextColor={presetTokens.mutedTextColor}
          borderColor={presetTokens.borderColor}
          buttonRadiusClass={buttonRadiusClass}
          headingFont={headingFont}
          isDark={presetTokens.isDark}
        />

        {/* Opening Hours, Location/Contact Form & Editorial Footer */}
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
      </main>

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
      />
    </div>
  );
};
