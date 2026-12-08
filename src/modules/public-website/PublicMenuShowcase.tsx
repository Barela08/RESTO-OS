import React, { useMemo, useState } from 'react';
import { ArrowRight, Clock, Search, ShoppingBag, UtensilsCrossed, X } from 'lucide-react';
import { MenuCategory, MenuItem } from '../../types';
import { RestaurantWebsiteContent } from '../../types/website';
import { formatCurrency } from '../../utils/currency';
import { VegNonVegBadge } from '../../components/ui/Badge';
import { DishImage } from '../../components/ui/DishImage';
import { Modal } from '../../components/ui/Modal';

interface PublicMenuShowcaseProps {
  content: RestaurantWebsiteContent;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  isDark: boolean;
  onOpenOnlineOrder: () => void;
}

export const PublicMenuShowcase: React.FC<PublicMenuShowcaseProps> = ({
  content,
  categories,
  menuItems,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
  isDark,
  onOpenOnlineOrder,
}) => {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dietFilter, setDietFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');
  const [previewItem, setPreviewItem] = useState<MenuItem | null>(null);

  const popularDishes = useMemo(() => {
    if (content.featuredDishIds && content.featuredDishIds.length > 0) {
      const picked = content.featuredDishIds
        .map((id) => menuItems.find((m) => m.id === id))
        .filter((m): m is MenuItem => Boolean(m));
      if (picked.length > 0) return picked;
    }
    const flagged = menuItems.filter((i) => i.is_popular || i.is_recommended);
    return (flagged.length > 0 ? flagged : menuItems).slice(0, 6);
  }, [content.featuredDishIds, menuItems]);

  const filteredMenuItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (selectedCategoryId !== 'all' && item.category_id !== selectedCategoryId) return false;
      if (dietFilter === 'VEG' && !item.is_veg) return false;
      if (dietFilter === 'NON_VEG' && item.is_veg) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          (item.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menuItems, selectedCategoryId, dietFilter, searchQuery]);

  const showPopular = content.visibility.popularDishes && popularDishes.length > 0;
  const showFullMenu = content.visibility.menu;

  if (!showPopular && !showFullMenu) return null;

  const renderDishCard = (item: MenuItem, compact = false) => {
    const unavailable = !item.is_available;

    return (
      <article
        key={item.id}
        onClick={() => setPreviewItem(item)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setPreviewItem(item);
          }
        }}
        className={`group flex flex-row-reverse md:flex-col justify-between overflow-hidden rounded-xl md:rounded-lg text-left cursor-pointer transition-all hover:shadow-md p-3 md:p-0 gap-3 md:gap-0 ${
          unavailable ? 'opacity-70' : ''
        }`}
        style={{
          backgroundColor: surfaceColor,
          border: `1px solid ${borderColor}`,
        }}
      >
        <div className="flex flex-row-reverse md:flex-col flex-1 min-w-0 gap-3 md:gap-0">
          <div
            className={`relative w-24 h-24 sm:w-28 sm:h-28 md:w-full md:h-auto shrink-0 rounded-lg md:rounded-none overflow-hidden ${
              compact ? 'md:aspect-[16/10]' : 'md:aspect-[4/3]'
            }`}
          >
            <DishImage
              src={item.image_url}
              alt={item.name}
              loading="lazy"
              decoding="async"
              className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${
                unavailable ? 'grayscale' : ''
              }`}
            />
            {unavailable && (
              <span className="absolute top-2 right-2 md:top-3 md:right-3 px-1.5 md:px-2.5 py-0.5 md:py-1 rounded text-[10px] md:text-[11px] font-semibold bg-stone-900/90 text-white">
                Out of Stock
              </span>
            )}
          </div>

          <div className="flex-1 min-w-0 md:p-5 flex flex-col justify-between">
            <div>
              {/* Clean unboxed metadata row */}
              <div className="flex items-center gap-1.5 md:gap-2 text-[11px] md:text-xs mb-1 md:mb-2 flex-wrap" style={{ color: mutedTextColor }}>
                <VegNonVegBadge isVeg={item.is_veg} />
                <span>{item.is_veg ? 'Veg' : 'Non-Veg'}</span>
                {item.is_popular && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold" style={{ color: primaryColor }}>
                      Popular
                    </span>
                  </>
                )}
                {!item.is_popular && item.is_recommended && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold" style={{ color: primaryColor }}>
                      Chef’s Choice
                    </span>
                  </>
                )}
              </div>

              <h3
                className="text-base md:text-lg font-semibold leading-snug line-clamp-2"
                style={{ color: textColor, fontFamily: headingFont }}
              >
                {item.name}
              </h3>

              {item.description && (
                <p className="mt-1 md:mt-1.5 text-xs md:text-sm leading-relaxed line-clamp-2" style={{ color: mutedTextColor }}>
                  {item.description}
                </p>
              )}
            </div>

            {/* Mobile compact price & prep time */}
            <div className="md:hidden mt-2 pt-2 flex items-center justify-between gap-2" style={{ borderTop: `1px solid ${borderColor}` }}>
              <span className="text-sm font-semibold tabular-nums" style={{ color: textColor }}>
                {formatCurrency(item.base_price)}
              </span>
              {unavailable ? (
                <span className="text-[11px] font-semibold text-red-600">Unavailable</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: mutedTextColor }}>
                  <Clock className="w-3 h-3" />
                  <span>{item.prep_time_minutes || 15}m</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Desktop view-only footer row */}
        <div
          className="hidden md:flex px-5 py-3.5 items-center justify-between gap-3"
          style={{ borderTop: `1px solid ${borderColor}` }}
        >
          <span className="text-base font-semibold tabular-nums" style={{ color: textColor }}>
            {formatCurrency(item.base_price)}
          </span>

          {unavailable ? (
            <span className="text-xs font-semibold text-red-600">
              Currently Unavailable
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: mutedTextColor }}>
              <Clock className="w-3.5 h-3.5" />
              <span>{item.prep_time_minutes || 15} mins</span>
            </span>
          )}
        </div>
      </article>
    );
  };

  return (
    <>
      {/* Popular Dishes View-Only Showcase */}
      {showPopular && (
        <section
          id="popular-dishes"
          className="py-12 sm:py-16 lg:py-24"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8 sm:mb-12">
              <div>
                <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                  From The Kitchen
                </p>
                <h2
                  className="text-2xl sm:text-4xl font-semibold tracking-tight"
                  style={{ color: textColor, fontFamily: headingFont }}
                >
                  Popular Dishes
                </h2>
              </div>

              {showFullMenu && (
                <a
                  href="#menu"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
                  style={{ color: primaryColor }}
                >
                  <span>Explore Full Menu</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-6">
              {popularDishes.slice(0, 6).map((item) => renderDishCard(item, false))}
            </div>
          </div>
        </section>
      )}

      {/* Full View-Only Menu Showcase (No Add-to-Cart on Home Page) */}
      {showFullMenu && (
        <section
          id="menu"
          className="py-12 sm:py-16 lg:py-24"
          style={{
            backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.55)',
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                  Our Menu
                </p>
                <h2
                  className="text-3xl sm:text-4xl font-semibold tracking-tight"
                  style={{ color: textColor, fontFamily: headingFont }}
                >
                  Fresh From Our Kitchen
                </h2>
                <p className="mt-2 text-sm" style={{ color: mutedTextColor }}>
                  Browse our live seasonal dishes, prices, and kitchen availability. Ready for home delivery or pickup?
                </p>
              </div>

              <button
                type="button"
                onClick={onOpenOnlineOrder}
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white self-start lg:self-auto transition-opacity hover:opacity-90 ${buttonRadiusClass}`}
                style={{ backgroundColor: primaryColor }}
              >
                <ShoppingBag className="w-4 h-4" />
                <span>Order Online</span>
              </button>
            </div>

            {/* Search & Dietary Controls */}
            <div className="flex flex-col md:flex-row gap-3 mb-5 sm:mb-6">
              <div className="relative flex-1">
                <Search
                  className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                  style={{ color: mutedTextColor }}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search dishes or ingredients..."
                  aria-label="Search menu dishes"
                  className="w-full pl-10 pr-9 py-2.5 text-sm rounded-lg focus:outline-none"
                  style={{
                    backgroundColor: surfaceColor,
                    border: `1px solid ${borderColor}`,
                    color: textColor,
                  }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full opacity-70 hover:opacity-100"
                    style={{ color: mutedTextColor }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div
                className="inline-flex p-1 rounded-lg self-start"
                style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
                role="group"
                aria-label="Dietary filter"
              >
                {(
                  [
                    { key: 'ALL', label: 'All' },
                    { key: 'VEG', label: 'Veg' },
                    { key: 'NON_VEG', label: 'Non-Veg' },
                  ] as const
                ).map((opt) => {
                  const active = dietFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setDietFilter(opt.key)}
                      className="px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors"
                      style={{
                        backgroundColor: active ? primaryColor : 'transparent',
                        color: active ? '#FFFFFF' : mutedTextColor,
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category Tabs */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-6 sm:mb-8">
              <button
                type="button"
                onClick={() => setSelectedCategoryId('all')}
                className={`px-3.5 sm:px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${buttonRadiusClass}`}
                style={{
                  backgroundColor: selectedCategoryId === 'all' ? primaryColor : surfaceColor,
                  color: selectedCategoryId === 'all' ? '#FFFFFF' : textColor,
                  border: `1px solid ${selectedCategoryId === 'all' ? primaryColor : borderColor}`,
                }}
              >
                All Categories ({menuItems.length})
              </button>
              {categories.map((cat) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`px-3.5 sm:px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${buttonRadiusClass}`}
                    style={{
                      backgroundColor: active ? primaryColor : surfaceColor,
                      color: active ? '#FFFFFF' : textColor,
                      border: `1px solid ${active ? primaryColor : borderColor}`,
                    }}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>

            {filteredMenuItems.length === 0 ? (
              <div
                className="p-10 text-center rounded-lg"
                style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
              >
                <p className="text-sm font-medium" style={{ color: textColor }}>
                  No dishes match your current filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategoryId('all');
                    setDietFilter('ALL');
                  }}
                  className="mt-3 text-xs font-semibold underline"
                  style={{ color: primaryColor }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-6">
                {filteredMenuItems.map((item) => renderDishCard(item, true))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Read-Only Dish Detail Modal (with button to open Online Order flow) */}
      {previewItem && (
        <Modal
          isOpen={!!previewItem}
          onClose={() => setPreviewItem(null)}
          title={previewItem.name}
          description={previewItem.is_available ? 'Prepared fresh to order in our kitchen' : 'Currently out of stock'}
        >
          <div className="space-y-4">
            <div className="h-52 rounded-lg overflow-hidden bg-slate-100">
              <DishImage
                src={previewItem.image_url}
                alt={previewItem.name}
                className={`w-full h-full object-cover ${!previewItem.is_available ? 'grayscale' : ''}`}
              />
            </div>

            <div className="flex items-center justify-between text-sm">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <VegNonVegBadge isVeg={previewItem.is_veg} />
                <span className="font-semibold">{previewItem.is_veg ? 'Vegetarian' : 'Non-Vegetarian'}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> {previewItem.prep_time_minutes || 15} mins
                </span>
              </div>
              <span className="text-lg font-bold text-slate-900 tabular-nums">
                {formatCurrency(previewItem.base_price)}
              </span>
            </div>

            {previewItem.description && (
              <p className="text-sm text-slate-600 leading-relaxed">{previewItem.description}</p>
            )}

            {previewItem.variants && previewItem.variants.length > 0 && (
              <div className="pt-2 border-t border-slate-100">
                <p className="text-xs font-semibold text-slate-800 mb-2">Available Portions</p>
                <div className="flex flex-wrap gap-2">
                  {previewItem.variants.map((v) => (
                    <span
                      key={v.id}
                      className="px-2.5 py-1 rounded-md border border-slate-200 text-xs text-slate-700 bg-slate-50"
                    >
                      {v.name} {v.price_delta > 0 ? `(+${formatCurrency(v.price_delta)})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="px-4 py-2.5 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Close
              </button>
              {previewItem.is_available ? (
                <button
                  type="button"
                  onClick={() => {
                    setPreviewItem(null);
                    onOpenOnlineOrder();
                  }}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white hover:opacity-90 ${buttonRadiusClass}`}
                  style={{ backgroundColor: primaryColor }}
                >
                  <UtensilsCrossed className="w-3.5 h-3.5" />
                  <span>Open Online Order Menu</span>
                </button>
              ) : (
                <span className="text-xs font-semibold text-red-600">Out of Stock</span>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};
