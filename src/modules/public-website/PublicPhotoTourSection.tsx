import React, { useEffect, useMemo, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Expand, Sparkles, X } from 'lucide-react';
import { GalleryCategory, GalleryImage, RestaurantWebsiteContent } from '../../types/website';

interface PublicPhotoTourSectionProps {
  content: RestaurantWebsiteContent;
  gallery: GalleryImage[];
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
}

const CATEGORY_TABS: { key: 'ALL' | GalleryCategory; label: string }[] = [
  { key: 'ALL', label: 'Full Tour' },
  { key: 'INTERIOR', label: 'Cafe & Dining Interior' },
  { key: 'FOOD', label: 'Kitchen & Plates' },
  { key: 'EVENTS', label: 'Birthdays & Events' },
];

export const PublicPhotoTourSection: React.FC<PublicPhotoTourSectionProps> = ({
  content,
  gallery,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
}) => {
  const [galleryCategory, setGalleryCategory] = useState<'ALL' | GalleryCategory>('ALL');
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const filteredGallery = useMemo(() => {
    if (galleryCategory === 'ALL') return gallery;
    return gallery.filter((img) => img.category === galleryCategory);
  }, [gallery, galleryCategory]);

  // Accessible keyboard navigation for lightbox
  useEffect(() => {
    if (lightboxIdx === null || filteredGallery.length === 0) return;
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

  if (!content.visibility.gallery || gallery.length === 0) return null;

  const currentLightboxImage =
    lightboxIdx !== null && filteredGallery[lightboxIdx] ? filteredGallery[lightboxIdx] : null;

  const getCategoryDisplayName = (cat: GalleryCategory) => {
    switch (cat) {
      case 'INTERIOR':
        return 'Cafe & Dining Space';
      case 'FOOD':
        return 'Food & Espresso Bar';
      case 'EVENTS':
        return 'Celebrations & Events';
      default:
        return cat;
    }
  };

  return (
    <>
      <section
        id="gallery"
        className="py-20 lg:py-24"
        style={{
          backgroundColor: surfaceColor,
          borderBottom: `1px solid ${borderColor}`,
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
            <div className="max-w-2xl">
              <p
                className="text-xs font-semibold tracking-widest uppercase mb-2 inline-flex items-center gap-1.5"
                style={{ color: primaryColor }}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Cafe &amp; Restaurant Virtual Tour</span>
              </p>
              <h2
                className="text-3xl sm:text-4xl font-semibold tracking-tight"
                style={{ color: textColor, fontFamily: headingFont }}
              >
                Explore Our Cafe &amp; Dining Spaces
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed" style={{ color: mutedTextColor }}>
                Walk through our dining hall, coffee &amp; espresso lounge, outdoor courtyard patio, open kitchen, and celebration setups before you visit.
              </p>
            </div>

            {/* Category Filter */}
            <div
              className={`inline-flex flex-wrap p-1 gap-1 self-start ${buttonRadiusClass}`}
              style={{ border: `1px solid ${borderColor}` }}
              role="group"
              aria-label="Photo tour space filter"
            >
              {CATEGORY_TABS.map((tab) => {
                const active = galleryCategory === tab.key;
                const count =
                  tab.key === 'ALL'
                    ? gallery.length
                    : gallery.filter((g) => g.category === tab.key).length;
                if (tab.key !== 'ALL' && count === 0) return null;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setGalleryCategory(tab.key);
                      setLightboxIdx(null);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold transition-colors ${buttonRadiusClass}`}
                    style={{
                      backgroundColor: active ? primaryColor : 'transparent',
                      color: active ? '#FFFFFF' : mutedTextColor,
                    }}
                  >
                    {tab.label} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {filteredGallery.length === 0 ? (
            <p className="text-sm" style={{ color: mutedTextColor }}>
              No photographs in this category yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredGallery.map((img, idx) => {
                const isLead = galleryCategory === 'ALL' && idx === 0 && filteredGallery.length >= 4;
                return (
                  <button
                    key={img.imageId}
                    type="button"
                    onClick={() => setLightboxIdx(idx)}
                    className={`group text-left overflow-hidden rounded-xl focus:outline-none focus-visible:ring-2 transition-transform hover:-translate-y-0.5 ${
                      isLead ? 'sm:col-span-2 lg:col-span-2' : ''
                    }`}
                    style={{
                      backgroundColor: surfaceColor,
                      border: `1px solid ${borderColor}`,
                    }}
                  >
                    <div
                      className={`relative w-full overflow-hidden bg-stone-200 ${
                        isLead ? 'aspect-[16/9] sm:aspect-[21/10]' : 'aspect-[4/3]'
                      }`}
                    >
                      <img
                        src={img.url}
                        alt={img.alt}
                        loading={idx < 2 ? 'eager' : 'lazy'}
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-500"
                      />
                      <span
                        className="absolute top-3 right-3 p-2 rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                        aria-hidden="true"
                      >
                        <Expand className="w-3.5 h-3.5" />
                      </span>
                      {isLead && (
                        <span
                          className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-black/70 text-white backdrop-blur-xs"
                        >
                          <Sparkles className="w-3 h-3" style={{ color: '#FCD34D' }} />
                          Featured Space
                        </span>
                      )}
                    </div>
                    <div className="px-4 py-3.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold truncate" style={{ color: textColor }}>
                        {img.caption || img.alt}
                      </span>
                      <span
                        className="shrink-0 text-[11px] font-medium"
                        style={{ color: primaryColor }}
                      >
                        {getCategoryDisplayName(img.category)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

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
