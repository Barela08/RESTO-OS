import React, { useState } from 'react';
import { Menu, ShoppingBag, X } from 'lucide-react';
import { RestaurantWebsiteContent } from '../../types/website';

export interface PublicNavLink {
  id: string;
  label: string;
}

interface PublicWebsiteHeaderProps {
  content: RestaurantWebsiteContent;
  navLinks: PublicNavLink[];
  activeSection: string;
  buttonRadiusClass: string;
  isDark: boolean;
  borderColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  primaryColor: string;
  headingFont: string;
  onNavigateSection: (sectionId: string) => void;
  onOpenOnlineOrder: () => void;
}

export const PublicWebsiteHeader: React.FC<PublicWebsiteHeaderProps> = ({
  content,
  navLinks,
  activeSection,
  buttonRadiusClass,
  isDark,
  borderColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  primaryColor,
  headingFont,
  onNavigateSection,
  onOpenOnlineOrder,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLinkClick = (id: string) => {
    setMobileOpen(false);
    onNavigateSection(id);
  };

  const handleOrderOnlineClick = () => {
    setMobileOpen(false);
    onOpenOnlineOrder();
  };

  return (
    <header
      className="sticky top-0 z-40 backdrop-blur-md transition-colors"
      style={{
        backgroundColor: isDark ? 'rgba(18, 16, 14, 0.92)' : 'rgba(251, 248, 243, 0.92)',
        borderBottom: `1px solid ${borderColor}`,
      }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-[74px] flex items-center justify-between gap-4">
        {/* Restaurant Logo & Name */}
        <a
          href="#hero"
          onClick={(e) => {
            e.preventDefault();
            handleLinkClick('hero');
          }}
          className="flex items-center gap-3 min-w-0 shrink focus:outline-none focus-visible:ring-2"
        >
          {content.logoUrl ? (
            <img
              src={content.logoUrl}
              alt={`${content.restaurantName} logo`}
              className="w-10 h-10 object-cover rounded-md shrink-0"
              style={{ border: `1px solid ${borderColor}` }}
            />
          ) : (
            <div
              className="w-9 h-9 flex items-center justify-center text-white font-semibold text-base shrink-0 rounded-md"
              style={{ backgroundColor: primaryColor, fontFamily: headingFont }}
              aria-hidden="true"
            >
              {content.restaurantName.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <span
              className="block font-semibold text-base sm:text-lg tracking-tight truncate max-w-[145px] sm:max-w-[280px] lg:max-w-[340px]"
              style={{ color: textColor, fontFamily: headingFont }}
            >
              {content.restaurantName}
            </span>
          </div>
        </a>

        {/* Desktop Navigation Links (Clean typography, zero pills) */}
        <nav aria-label="Primary restaurant navigation" className="hidden lg:flex items-center gap-4 xl:gap-5">
          {navLinks.map((link) => {
            const isActive = activeSection === link.id;
            return (
              <a
                key={link.id}
                href={`#${link.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  handleLinkClick(link.id);
                }}
                className="relative py-1 text-sm font-medium whitespace-nowrap transition-colors focus:outline-none focus-visible:underline"
                style={{
                  color: isActive ? primaryColor : mutedTextColor,
                }}
              >
                {link.label}
                {isActive && (
                  <span
                    className="absolute left-0 right-0 -bottom-[1px] h-[2px]"
                    style={{ backgroundColor: primaryColor }}
                  />
                )}
              </a>
            );
          })}
        </nav>

        {/* Right Actions: Order Online CTA + Mobile Menu Toggle */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleOrderOnlineClick}
            className={`sm:hidden inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-opacity hover:opacity-90 ${buttonRadiusClass}`}
            style={{ backgroundColor: primaryColor }}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Order</span>
          </button>

          <button
            type="button"
            onClick={handleOrderOnlineClick}
            className={`hidden sm:inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white whitespace-nowrap transition-opacity hover:opacity-90 ${buttonRadiusClass}`}
            style={{ backgroundColor: primaryColor }}
          >
            <ShoppingBag className="w-4 h-4" />
            <span>{content.primaryCtaLabel || 'Order Online'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="lg:hidden p-2 rounded-md focus:outline-none focus-visible:ring-2"
            style={{ color: textColor, border: `1px solid ${borderColor}` }}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          className="lg:hidden px-4 py-4 space-y-1"
          style={{
            backgroundColor: surfaceColor,
            borderTop: `1px solid ${borderColor}`,
          }}
        >
          {navLinks.map((link) => {
            const isActive = activeSection === link.id;
            return (
              <a
                key={link.id}
                href={`#${link.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  handleLinkClick(link.id);
                }}
                className="block px-3 py-2.5 text-sm font-medium rounded-md transition-colors"
                style={{
                  color: isActive ? primaryColor : textColor,
                  backgroundColor: isActive
                    ? isDark
                      ? 'rgba(255,255,255,0.06)'
                      : 'rgba(0,0,0,0.04)'
                    : 'transparent',
                }}
              >
                {link.label}
              </a>
            );
          })}
          <div className="pt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={handleOrderOnlineClick}
              className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white text-center ${buttonRadiusClass}`}
              style={{ backgroundColor: primaryColor }}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{content.primaryCtaLabel || 'Order Online'}</span>
            </button>
            {content.visibility.reservations && content.reservations.enabled && (
              <button
                type="button"
                onClick={() => handleLinkClick('reservations')}
                className={`py-2.5 px-4 text-sm font-semibold text-center ${buttonRadiusClass}`}
                style={{ border: `1px solid ${borderColor}`, color: textColor }}
              >
                Book Table
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
