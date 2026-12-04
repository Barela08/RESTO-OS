import React from 'react';
import { RestaurantWebsiteContent } from '../../types/website';
import { DishImage } from '../../components/ui/DishImage';

interface PublicAboutAndHighlightsProps {
  content: RestaurantWebsiteContent;
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  headingFont: string;
}

export const PublicAboutAndHighlights: React.FC<PublicAboutAndHighlightsProps> = ({
  content,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  headingFont,
}) => {
  const showAbout = content.visibility.about;
  const showHighlights =
    content.visibility.highlights && content.highlights && content.highlights.length > 0;

  if (!showAbout && !showHighlights) return null;

  const validAboutImages = (content.aboutImages || []).filter((img) => Boolean(img?.trim()));

  return (
    <>
      {showAbout && (
        <section
          id="about"
          className="py-20 lg:py-28"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
              {/* Editorial Story Copy */}
              <div className={validAboutImages.length > 0 ? 'lg:col-span-6' : 'lg:col-span-9'}>
                <p className="text-xs font-semibold tracking-widest uppercase mb-3" style={{ color: primaryColor }}>
                  Our Story
                </p>
                <h2
                  className="text-3xl sm:text-4xl font-semibold tracking-tight leading-tight text-balance"
                  style={{ color: textColor, fontFamily: headingFont }}
                >
                  {content.aboutHeading || `About ${content.restaurantName}`}
                </h2>

                {content.aboutStory && (
                  <p
                    className="mt-6 text-base leading-relaxed whitespace-pre-line"
                    style={{ color: mutedTextColor }}
                  >
                    {content.aboutStory}
                  </p>
                )}

                {/* Structured Culinary Facts (Only renders Owner-configured fields) */}
                <dl
                  className="mt-8 pt-6 grid grid-cols-1 sm:grid-cols-2 gap-6"
                  style={{ borderTop: `1px solid ${borderColor}` }}
                >
                  {content.cuisineType && (
                    <div>
                      <dt className="text-xs font-medium" style={{ color: mutedTextColor }}>
                        Cuisine
                      </dt>
                      <dd className="mt-1 text-sm font-semibold" style={{ color: textColor }}>
                        {content.cuisineType}
                      </dd>
                    </div>
                  )}

                  {content.speciality && (
                    <div>
                      <dt className="text-xs font-medium" style={{ color: mutedTextColor }}>
                        House Speciality
                      </dt>
                      <dd className="mt-1 text-sm font-semibold" style={{ color: textColor }}>
                        {content.speciality}
                      </dd>
                    </div>
                  )}

                  {typeof content.yearsOfExperience === 'number' && content.yearsOfExperience > 0 && (
                    <div>
                      <dt className="text-xs font-medium" style={{ color: mutedTextColor }}>
                        Culinary Experience
                      </dt>
                      <dd className="mt-1 text-sm font-semibold tabular-nums" style={{ color: textColor }}>
                        {content.yearsOfExperience} {content.yearsOfExperience === 1 ? 'Year' : 'Years'}
                      </dd>
                    </div>
                  )}

                  {content.facilities && content.facilities.length > 0 && (
                    <div className="sm:col-span-2">
                      <dt className="text-xs font-medium mb-1.5" style={{ color: mutedTextColor }}>
                        Dining Facilities
                      </dt>
                      <dd className="text-sm font-medium leading-relaxed" style={{ color: textColor }}>
                        {content.facilities.join('  ·  ')}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              {/* Editorial Restaurant Imagery */}
              {validAboutImages.length > 0 && (
                <div className="lg:col-span-6">
                  {validAboutImages.length === 1 ? (
                    <div
                      className="overflow-hidden rounded-lg aspect-[4/3]"
                      style={{ border: `1px solid ${borderColor}`, backgroundColor: surfaceColor }}
                    >
                      <DishImage
                        src={validAboutImages[0]}
                        alt={`Inside the kitchen at ${content.restaurantName}`}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      {validAboutImages.slice(0, 2).map((imgUrl, idx) => (
                        <div
                          key={`${imgUrl}-${idx}`}
                          className={`overflow-hidden rounded-lg aspect-[4/5] ${idx === 1 ? 'mt-8' : ''}`}
                          style={{ border: `1px solid ${borderColor}`, backgroundColor: surfaceColor }}
                        >
                          <DishImage
                            src={imgUrl}
                            alt={`${content.restaurantName} ambience view ${idx + 1}`}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Why Choose Us — Strictly renders only Owner-configured highlights */}
      {showHighlights && (
        <section
          id="highlights"
          className="py-16 lg:py-22"
          style={{
            backgroundColor: surfaceColor,
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                Why Dine With Us
              </p>
              <h2
                className="text-2xl sm:text-3xl font-semibold tracking-tight"
                style={{ color: textColor, fontFamily: headingFont }}
              >
                The {content.restaurantName} Standard
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
              {content.highlights.map((hl, idx) => (
                <div
                  key={hl.id}
                  className="pt-5"
                  style={{ borderTop: `1px solid ${borderColor}` }}
                >
                  <span
                    className="text-xs font-mono tabular-nums block mb-2"
                    style={{ color: primaryColor }}
                  >
                    0{idx + 1}
                  </span>
                  <h3
                    className="text-lg font-semibold mb-2"
                    style={{ color: textColor, fontFamily: headingFont }}
                  >
                    {hl.title}
                  </h3>
                  <p className="text-sm leading-relaxed" style={{ color: mutedTextColor }}>
                    {hl.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  );
};
