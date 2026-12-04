import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Minus, Plus, Search, ShoppingBag } from 'lucide-react';
import { MenuAddon, MenuCategory, MenuItem, MenuVariant } from '../../types';
import { RestaurantWebsiteContent } from '../../types/website';
import { formatCurrency } from '../../utils/currency';
import { VegNonVegBadge } from '../../components/ui/Badge';
import { DishImage } from '../../components/ui/DishImage';
import { Modal } from '../../components/ui/Modal';
import { useCartStore } from '../../store/cartStore';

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
}) => {
  const { items: cartItems, addItem, updateQuantity } = useCartStore();

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dietFilter, setDietFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');

  // Customization modal state (uses existing cart store)
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<MenuVariant | undefined>(undefined);
  const [selectedAddons, setSelectedAddons] = useState<MenuAddon[]>([]);
  const [customInstructions, setCustomInstructions] = useState('');
  const [customQuantity, setCustomQuantity] = useState(1);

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

  const cartByMenuId = useMemo(() => {
    const map = new Map<string, (typeof cartItems)[number]>();
    cartItems.forEach((ci) => {
      if (!map.has(ci.menu_item.id)) map.set(ci.menu_item.id, ci);
    });
    return map;
  }, [cartItems]);

  const handleOpenCustomize = (item: MenuItem) => {
    if (!item.is_available) return;
    setCustomizingItem(item);
    setSelectedVariant(item.variants?.[0]);
    setSelectedAddons([]);
    setCustomInstructions('');
    setCustomQuantity(1);
  };

  const handleQuickAdd = (item: MenuItem) => {
    if (!item.is_available) return;
    const hasOptions =
      (item.variants && item.variants.length > 0) || (item.addons && item.addons.length > 0);
    if (hasOptions) {
      handleOpenCustomize(item);
      return;
    }
    addItem(item, 1);
  };

  const handleToggleAddon = (addon: MenuAddon) => {
    setSelectedAddons((prev) =>
      prev.some((a) => a.id === addon.id) ? prev.filter((a) => a.id !== addon.id) : [...prev, addon]
    );
  };

  const handleConfirmCustomAdd = () => {
    if (!customizingItem || !customizingItem.is_available) return;
    addItem(
      customizingItem,
      customQuantity,
      selectedVariant,
      selectedAddons,
      customInstructions.trim()
    );
    setCustomizingItem(null);
  };

  const customTotal = useMemo(() => {
    if (!customizingItem) return 0;
    const base = customizingItem.base_price + (selectedVariant?.price_delta || 0);
    const addonsTotal = selectedAddons.reduce((sum, a) => sum + a.price, 0);
    return (base + addonsTotal) * customQuantity;
  }, [customizingItem, selectedVariant, selectedAddons, customQuantity]);

  const showPopular = content.visibility.popularDishes && popularDishes.length > 0;
  const showFullMenu = content.visibility.menu;

  if (!showPopular && !showFullMenu) return null;

  const renderDishCard = (item: MenuItem, compact = false) => {
    const inCart = cartByMenuId.get(item.id);
    const unavailable = !item.is_available;

    return (
      <article
        key={item.id}
        className={`flex flex-col justify-between overflow-hidden rounded-lg transition-colors ${
          unavailable ? 'opacity-70' : ''
        }`}
        style={{
          backgroundColor: surfaceColor,
          border: `1px solid ${borderColor}`,
        }}
      >
        <div>
          <div className={`relative w-full overflow-hidden ${compact ? 'aspect-[16/10]' : 'aspect-[4/3]'}`}>
            <DishImage
              src={item.image_url}
              alt={item.name}
              loading="lazy"
              decoding="async"
              className={`w-full h-full object-cover ${unavailable ? 'grayscale' : ''}`}
            />
          </div>

          <div className="p-5">
            {/* Clean unboxed metadata row */}
            <div className="flex items-center gap-2 text-xs mb-2" style={{ color: mutedTextColor }}>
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
              {unavailable && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-red-600">Out of stock</span>
                </>
              )}
            </div>

            <h3
              className="text-lg font-semibold leading-snug"
              style={{ color: textColor, fontFamily: headingFont }}
            >
              {item.name}
            </h3>

            {item.description && (
              <p className="mt-1.5 text-sm leading-relaxed line-clamp-2" style={{ color: mutedTextColor }}>
                {item.description}
              </p>
            )}
          </div>
        </div>

        <div
          className="px-5 py-4 flex items-center justify-between gap-3"
          style={{ borderTop: `1px solid ${borderColor}` }}
        >
          <span className="text-base font-semibold tabular-nums" style={{ color: textColor }}>
            {formatCurrency(item.base_price)}
          </span>

          {unavailable ? (
            <span className="text-xs font-medium" style={{ color: mutedTextColor }}>
              Currently unavailable
            </span>
          ) : inCart ? (
            <div
              className={`inline-flex items-center gap-2 px-1.5 py-1 ${buttonRadiusClass}`}
              style={{ border: `1px solid ${borderColor}` }}
            >
              <button
                type="button"
                onClick={() => updateQuantity(inCart.id, -1)}
                className="w-7 h-7 flex items-center justify-center rounded hover:opacity-75"
                style={{ color: textColor }}
                aria-label={`Decrease quantity of ${item.name}`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-sm font-semibold tabular-nums min-w-[18px] text-center" style={{ color: textColor }}>
                {inCart.quantity}
              </span>
              <button
                type="button"
                onClick={() => updateQuantity(inCart.id, 1)}
                className="w-7 h-7 flex items-center justify-center rounded text-white hover:opacity-90"
                style={{ backgroundColor: primaryColor }}
                aria-label={`Increase quantity of ${item.name}`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => handleQuickAdd(item)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 ${buttonRadiusClass}`}
              style={{ backgroundColor: primaryColor }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add to Order</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <>
      {/* Popular Dishes Showcase */}
      {showPopular && (
        <section
          id="popular-dishes"
          className="py-20 lg:py-24"
          style={{ borderBottom: `1px solid ${borderColor}` }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-12">
              <div>
                <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                  From The Kitchen
                </p>
                <h2
                  className="text-3xl sm:text-4xl font-semibold tracking-tight"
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
                  <span>View Full Menu</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {popularDishes.slice(0, 6).map((item) => renderDishCard(item, false))}
            </div>
          </div>
        </section>
      )}

      {/* Full Interactive Menu connected directly to existing Cart & QR Order Flow */}
      {showFullMenu && (
        <section
          id="menu"
          className="py-20 lg:py-24"
          style={{
            backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.55)',
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
              <div>
                <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                  Complete Menu
                </p>
                <h2
                  className="text-3xl sm:text-4xl font-semibold tracking-tight"
                  style={{ color: textColor, fontFamily: headingFont }}
                >
                  Order Fresh From Our Kitchen
                </h2>
                <p className="mt-2 text-sm" style={{ color: mutedTextColor }}>
                  Live availability synced with our kitchen. Add items to your dining bag to checkout or place your table order.
                </p>
              </div>

              <Link
                to="/bag"
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold self-start lg:self-auto ${buttonRadiusClass}`}
                style={{
                  border: `1px solid ${borderColor}`,
                  backgroundColor: surfaceColor,
                  color: textColor,
                }}
              >
                <ShoppingBag className="w-4 h-4" />
                <span>
                  Open Dining Bag ({cartItems.reduce((s, i) => s + i.quantity, 0)})
                </span>
              </Link>
            </div>

            {/* Search & Dietary Controls */}
            <div className="flex flex-col md:flex-row gap-3 mb-6">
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
                  className="w-full pl-10 pr-4 py-2.5 text-sm rounded-lg focus:outline-none"
                  style={{
                    backgroundColor: surfaceColor,
                    border: `1px solid ${borderColor}`,
                    color: textColor,
                  }}
                />
              </div>

              {/* Interactive Diet Filter Segmented Control */}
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
            <div className="flex items-center gap-2 overflow-x-auto pb-3 mb-8">
              <button
                type="button"
                onClick={() => setSelectedCategoryId('all')}
                className={`px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${buttonRadiusClass}`}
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
                    className={`px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${buttonRadiusClass}`}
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
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredMenuItems.map((item) => renderDishCard(item, true))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Dish Customization Modal */}
      {customizingItem && (
        <Modal
          isOpen={!!customizingItem}
          onClose={() => setCustomizingItem(null)}
          title={customizingItem.name}
          description="Select portion size, optional add-ons, and cooking instructions"
        >
          <div className="space-y-4">
            <div className="h-44 rounded-lg overflow-hidden bg-slate-100">
              <DishImage
                src={customizingItem.image_url}
                alt={customizingItem.name}
                className="w-full h-full object-cover"
              />
            </div>

            {customizingItem.description && (
              <p className="text-xs text-slate-600 leading-relaxed">{customizingItem.description}</p>
            )}

            {customizingItem.variants && customizingItem.variants.length > 0 && (
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-900 block">
                  Portion / Size
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {customizingItem.variants.map((variant) => (
                    <button
                      key={variant.id}
                      type="button"
                      onClick={() => setSelectedVariant(variant)}
                      className={`p-2.5 rounded-lg border text-left text-xs transition-colors ${
                        selectedVariant?.id === variant.id
                          ? 'border-slate-900 bg-slate-900 text-white font-semibold'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span>{variant.name}</span>
                        <span className="tabular-nums">
                          {variant.price_delta > 0 ? `+${formatCurrency(variant.price_delta)}` : 'Base'}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {customizingItem.addons && customizingItem.addons.length > 0 && (
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-900 block">Add-ons</label>
                <div className="space-y-1.5">
                  {customizingItem.addons.map((addon) => {
                    const checked = selectedAddons.some((a) => a.id === addon.id);
                    return (
                      <button
                        key={addon.id}
                        type="button"
                        onClick={() => handleToggleAddon(addon)}
                        className={`w-full p-2.5 rounded-lg border text-left flex items-center justify-between text-xs ${
                          checked
                            ? 'border-slate-900 bg-slate-50 font-semibold text-slate-900'
                            : 'border-slate-200 text-slate-700'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center ${
                              checked ? 'bg-slate-900 border-slate-900 text-white' : 'border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span>{addon.name}</span>
                        </span>
                        <span className="tabular-nums">+{formatCurrency(addon.price)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-slate-900 block mb-1">
                Kitchen Note (Optional)
              </label>
              <textarea
                value={customInstructions}
                onChange={(e) => setCustomInstructions(e.target.value)}
                rows={2}
                placeholder="e.g., mild spice, sauce on the side..."
                className="w-full p-2.5 text-xs rounded-lg border border-slate-200 bg-slate-50 text-slate-900 focus:outline-none focus:border-slate-400 resize-none"
              />
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setCustomQuantity((q) => Math.max(1, q - 1))}
                  className="w-8 h-8 rounded bg-white flex items-center justify-center text-slate-700"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-6 text-center text-sm font-bold tabular-nums">
                  {customQuantity}
                </span>
                <button
                  type="button"
                  onClick={() => setCustomQuantity((q) => q + 1)}
                  className="w-8 h-8 rounded bg-white flex items-center justify-center text-slate-700"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleConfirmCustomAdd}
                className={`flex-1 py-2.5 px-4 text-sm font-semibold text-white flex items-center justify-between ${buttonRadiusClass}`}
                style={{ backgroundColor: primaryColor }}
              >
                <span>Add to Order</span>
                <span className="tabular-nums">{formatCurrency(customTotal)}</span>
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};
