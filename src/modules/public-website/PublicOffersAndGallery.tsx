import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Check, X } from 'lucide-react';
import { GalleryCategory, GalleryImage, RestaurantOffer, RestaurantWebsiteContent } from '../../types/website';
import { formatCurrency } from '../../utils/currency';
import { getActivePublicOffers } from '../../services/websiteLogic';

interface PublicOffersAndGalleryProps {
  content: RestaurantWebsiteContent;
  offers: RestaurantOffer[];
  gallery: GalleryImage[];
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  onNavigateLink: (href: string) => void;
}

export const PublicOffersAndGallery: React.FC<PublicOffersAndGalleryProps> = ({
  content,
  offers,
  gallery,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
  onNavigateLink,
}) => {
  const [copiedOfferId, setCopiedOfferId] = useState<string | null>(null);
  const [galleryCategory, setGalleryCategory] = useState<'ALL' | GalleryCategory>('ALL');
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Enforce active-only, non-expired, non-future offer rule
  const activeOffers = useMemo(() => getActivePublicOffers(offers), [offers]);

  const filteredGallery = useMemo(() => {
    if (galleryCategory === 'ALL') return gallery;
    return gallery.filter((img) => img.category === galleryCategory);
  }, [gallery, galleryCategory]);

  // Keyboard navigation for full-size lightbox
  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      if (e.key === 'ArrowRight') {
        setLightboxIdx((idx) => (idx === null ? null : (idx + 1) % filteredGallery.length));
      }
      if (e.key === 'ArrowLeft') {
        setLightboxIdx((idx) =>
          idx === null ? null : (idx - 1 + filteredGallery.length) % filteredGallery.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIdx, filteredGallery.length]);

  const handleCopyCode = async (offer: RestaurantOffer) => {
    if (!offer.promoCode) return;
    try {
      await navigator.clipboard.writeText(offer.promoCode);
      setCopiedOfferId(offer.offerId);
      setTimeout(() => setCopiedOfferId(null), 2500);
    } catch {
      setCopiedOfferId(offer.offerId);
      setTimeout(() => setCopiedOfferId(null), 2500);
    }
  };

  const showOffers = content.visibility.offers && activeOffers.length > 0;
  const showGallery = content.visibility.gallery && gallery.length > 0;

  if (!showOffers && !showGallery) return null;

  const formatValidityDate = (iso: string) => {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const currentLightboxImage =
    lightboxIdx !== null && filteredGallery[lightboxIdx] ? filteredGallery[lightboxIdx] : null;

  return (
    <>
      {/* Special Offers — Strictly Owner-created active offers only */}
      {showOffers && (
        <section
          id="offers"
          className="py-20 lg:py-24"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                Seasonal Offers
              </p>
              <h2
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
                style={{ color: textColor, fontFamily: headingFont }}
              >
                Current Dining Privileges
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {activeOffers.map((offer) => {
                const discountLabel =
                  offer.discountType === 'PERCENT'
                    ? `${offer.discountValue}% Off`
                    : offer.discountType === 'FLAT'
                    ? `Flat ${formatCurrency(offer.discountValue)} Off`
                    : 'Complimentary Treat';

                return (
                  <article
                    key={offer.offerId}
                    className="p-6 rounded-lg flex flex-col justify-between gap-6"
                    style={{
                      backgroundColor: surfaceColor,
                      border: `1px solid ${borderColor}`,
                    }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs mb-3">
                        <span className="font-semibold" style={{ color: primaryColor }}>
                          {discountLabel}
                        </span>
                        <span style={{ color: mutedTextColor }}>
                          Valid until {formatValidityDate(offer.endsAt)}
                        </span>
                      </div>

                      <h3
                        className="text-xl font-semibold leading-snug"
                        style={{ color: textColor, fontFamily: headingFont }}
                      >
                        {offer.title}
                      </h3>

                      {offer.description && (
                        <p className="mt-2 text-sm leading-relaxed" style={{ color: mutedTextColor }}>
                          {offer.description}
                        </p>
                      )}

                      <div
                        className="mt-4 pt-4 space-y-1 text-xs"
                        style={{ borderTop: `1px solid ${borderColor}`, color: mutedTextColor }}
                      >
                        {offer.minOrderAmount > 0 && (
                          <p>Minimum order: {formatCurrency(offer.minOrderAmount)}</p>
                        )}
                        {offer.maxDiscountAmount && offer.maxDiscountAmount > 0 && (
                          <p>Maximum savings: {formatCurrency(offer.maxDiscountAmount)}</p>
                        )}
                        {offer.conditions && <p>{offer.conditions}</p>}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {offer.promoCode ? (
                        <button
                          type="button"
                          onClick={() => handleCopyCode(offer)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold rounded"
                          style={{
                            border: `1px dashed ${primaryColor}`,
                            color: textColor,
                          }}
                        >
                          {copiedOfferId === offer.offerId ? (
                            <>
                              <Check className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                              <span>Copied {offer.promoCode}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                              <span>Code: {offer.promoCode}</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <span />
                      )}

                      <button
                        type="button"
                        onClick={() => onNavigateLink(offer.ctaLink || '#menu')}
                        className={`px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 ${buttonRadiusClass}`}
                        style={{ backgroundColor: primaryColor }}
                      >
                        {offer.ctaLabel || 'Order Online'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Photo Gallery Section */}
      {showGallery && (
        <section
          id="gallery"
          className="py-20 lg:py-24"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                  Atmosphere & Craft
                </p>
                <h2
                  className="text-3xl sm:text-4xl font-semibold tracking-tight"
                  style={{ color: textColor, fontFamily: headingFont }}
                >
                  Photo Gallery
                </h2>
              </div>

              {/* Category Filter */}
              <div
                className="inline-flex p-1 rounded-lg self-start"
                style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
                role="group"
                aria-label="Gallery category filter"
              >
                {(
                  [
                    { key: 'ALL', label: 'All' },
                    { key: 'INTERIOR', label: 'Interior' },
                    { key: 'FOOD', label: 'Food' },
                    { key: 'EVENTS', label: 'Events' },
                  ] as const
                ).map((tab) => {
                  const active = galleryCategory === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setGalleryCategory(tab.key);
                        setLightboxIdx(null);
                      }}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors"
                      style={{
                        backgroundColor: active ? primaryColor : 'transparent',
                        color: active ? '#FFFFFF' : mutedTextColor,
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredGallery.length === 0 ? (
              <p className="text-sm" style={{ color: mutedTextColor }}>
                No photos in this category yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredGallery.map((img, idx) => (
                  <button
                    key={img.imageId}
                    type="button"
                    onClick={() => setLightboxIdx(idx)}
                    className="group text-left overflow-hidden rounded-lg focus:outline-none focus-visible:ring-2"
                    style={{
                      backgroundColor: surfaceColor,
                      border: `1px solid ${borderColor}`,
                    }}
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden bg-stone-200">
                      <img
                        src={img.url}
                        alt={img.alt}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </div>
                    {img.caption && (
                      <div className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium truncate" style={{ color: textColor }}>
                          {img.caption}
                        </span>
                        <span className="shrink-0 capitalize" style={{ color: mutedTextColor }}>
                          {img.category.toLowerCase()}
                        </span>
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Full-Size Accessible Lightbox */}
      {currentLightboxImage && lightboxIdx !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={currentLightboxImage.alt}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 sm:p-8"
          onClick={() => setLightboxIdx(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxIdx(null)}
            className="absolute top-5 right-5 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white"
            aria-label="Close photo viewer"
          >
            <X className="w-6 h-6" />
          </button>

          {filteredGallery.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((lightboxIdx - 1 + filteredGallery.length) % filteredGallery.length);
                }}
                className="absolute left-4 sm:left-6 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white"
                aria-label="Previous photo"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((lightboxIdx + 1) % filteredGallery.length);
                }}
                className="absolute right-4 sm:right-6 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white"
                aria-label="Next photo"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}

          <figure
            className="max-w-5xl max-h-[85vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={currentLightboxImage.url}
              alt={currentLightboxImage.alt}
              className="max-h-[75vh] w-auto object-contain rounded-md"
            />
            <figcaption className="mt-4 text-center text-sm text-stone-200">
              {currentLightboxImage.caption || currentLightboxImage.alt}
              <span className="ml-3 text-xs text-stone-400 tabular-nums">
                {lightboxIdx + 1} / {filteredGallery.length}
              </span>
            </figcaption>
          </figure>
        </div>
      )}
    </>
  );
};
