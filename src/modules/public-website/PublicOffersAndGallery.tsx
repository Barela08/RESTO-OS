import React, { useMemo, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { RestaurantOffer, RestaurantWebsiteContent } from '../../types/website';
import { formatCurrency } from '../../utils/currency';
import { getActivePublicOffers } from '../../services/websiteLogic';

interface PublicOffersAndGalleryProps {
  content: RestaurantWebsiteContent;
  offers: RestaurantOffer[];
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

  // Enforce active-only, non-expired, non-future offer rule
  const activeOffers = useMemo(() => getActivePublicOffers(offers), [offers]);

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
  if (!showOffers) return null;

  const formatValidityDate = (iso: string) => {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  return (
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
  );
};
