import React, { useState } from 'react';
import { ArrowRight, Calendar, Clock } from 'lucide-react';
import { OpeningStatusResult, RestaurantWebsiteContent } from '../../types/website';

interface PublicHeroSectionProps {
  content: RestaurantWebsiteContent;
  openingStatus: OpeningStatusResult;
  primaryColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  onNavigateLink: (href: string) => void;
  onOpenOnlineOrder: () => void;
}

export const PublicHeroSection: React.FC<PublicHeroSectionProps> = ({
  content,
  openingStatus,
  primaryColor,
  buttonRadiusClass,
  headingFont,
  onNavigateLink,
  onOpenOnlineOrder,
}) => {
  const [imageError, setImageError] = useState(false);
  const showCover = Boolean(content.heroCoverImageUrl) && !imageError;

  const handlePrimaryCta = () => {
    const link = (content.primaryCtaLink || '').trim();
    if (!link || link === '#menu' || link === '#order-online' || link === '/order') {
      onOpenOnlineOrder();
      return;
    }
    onNavigateLink(link);
  };

  return (
    <section
      id="hero"
      className="relative min-h-[540px] lg:min-h-[640px] flex items-end overflow-hidden bg-[#171412]"
    >
      {/* Full-bleed cover image or graceful architectural fallback */}
      {showCover ? (
        <img
          src={content.heroCoverImageUrl}
          alt={`${content.restaurantName} dining room`}
          fetchPriority="high"
          decoding="async"
          onError={() => setImageError(true)}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(circle at 25% 25%, ${primaryColor}55, #171412 68%)`,
          }}
        />
      )}

      {/* Editorial contrast scrim (dark gradient strictly for legible white typography) */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#120F0D]/90 via-[#120F0D]/50 to-[#120F0D]/25" />

      <div className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24">
        <div className="max-w-3xl">
          {/* Clean unboxed opening status & cuisine metadata */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-stone-200 mb-5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{openingStatus.statusLabel}</span>
            </span>
            <span aria-hidden="true" className="text-stone-400">
              ·
            </span>
            <span className="text-stone-200">{openingStatus.detailLabel}</span>
            {content.cuisineType && (
              <>
                <span aria-hidden="true" className="text-stone-400">
                  ·
                </span>
                <span className="text-stone-300">{content.cuisineType}</span>
              </>
            )}
          </div>

          <h1
            className="text-4xl sm:text-5xl lg:text-6xl font-semibold text-white tracking-tight leading-[1.08] text-balance"
            style={{ fontFamily: headingFont }}
          >
            {content.heroTitle || content.restaurantName}
          </h1>

          {(content.tagline || content.heroDescription) && (
            <p className="mt-5 text-base sm:text-lg text-stone-200 leading-relaxed max-w-2xl">
              {content.heroDescription || content.tagline}
            </p>
          )}

          {content.shortDescription &&
            content.shortDescription !== content.heroDescription && (
              <p className="mt-2.5 text-sm sm:text-base text-stone-300 leading-relaxed max-w-xl">
                {content.shortDescription}
              </p>
            )}

          {/* Primary, Secondary, and Optional Explore CTAs */}
          <div className="mt-8 flex flex-wrap items-center gap-3.5">
            <button
              type="button"
              onClick={handlePrimaryCta}
              className={`inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-white ${buttonRadiusClass}`}
              style={{ backgroundColor: primaryColor }}
            >
              <span>{content.primaryCtaLabel || 'Order Online'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {content.visibility.reservations && content.reservations.enabled && (
              <button
                type="button"
                onClick={() => onNavigateLink(content.secondaryCtaLink || '#reservations')}
                className={`inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-white/15 hover:bg-white/25 backdrop-blur-sm border border-white/30 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white ${buttonRadiusClass}`}
              >
                <Calendar className="w-4 h-4" />
                <span>{content.secondaryCtaLabel || 'Book a Table'}</span>
              </button>
            )}

            {content.tertiaryCtaLabel && (
              <button
                type="button"
                onClick={() => onNavigateLink(content.tertiaryCtaLink || '#popular-dishes')}
                className="px-3 py-3 text-sm font-medium text-stone-200 hover:text-white underline underline-offset-4 transition-colors"
              >
                {content.tertiaryCtaLabel}
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigateLink('#track-order')}
              className="px-3 py-3 text-sm font-medium text-stone-200 hover:text-white underline underline-offset-4 transition-colors"
            >
              Track Order
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
