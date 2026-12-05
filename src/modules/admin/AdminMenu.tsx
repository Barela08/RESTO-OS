import React, { useState, useEffect, useMemo } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { MenuItem, MenuCategory, KitchenStation } from '../../types';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { StaffLayout } from '../../components/layout/StaffLayout';
import { useAuthStore } from '../../store/authStore';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { formatCurrency } from '../../utils/currency';
import { VegNonVegBadge } from '../../components/ui/Badge';
import { DishImage } from '../../components/ui/DishImage';
import {
  Plus,
  Edit,
  Trash2,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  ImagePlus,
  Sparkles,
  Flame,
  X,
} from 'lucide-react';

export const AdminMenu: React.FC = () => {
  const { role } = useAuthStore();
  const isOperationalStaff = role === 'kitchen' || role === 'waiter' || role === 'counter';

  const [items, setItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'IN_STOCK' | 'OUT_OF_STOCK'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);

  // Add / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [deletingItem, setDeletingItem] = useState<MenuItem | null>(null);

  // Form fields
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [stationId, setStationId] = useState('');
  const [basePrice, setBasePrice] = useState(250);
  const [isVeg, setIsVeg] = useState(true);
  const [spicyLevel, setSpicyLevel] = useState(0);
  const [prepTime, setPrepTime] = useState(15);
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');
  const [isAvailable, setIsAvailable] = useState(true);
  const [isPopular, setIsPopular] = useState(false);
  const [isRecommended, setIsRecommended] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      setItems([...dbAdapter.getMenuItems()]);
      setCategories([...dbAdapter.getCategories()]);
      setStations([...dbAdapter.getKitchenStations()]);
    };
    update();
    return dbAdapter.subscribe(update);
  }, []);

  const showBanner = (text: string, isError = false) => {
    setFeedback({ text, isError });
    window.setTimeout(() => setFeedback(null), 3500);
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (selectedCat !== 'all' && i.category_id !== selectedCat) return false;
      if (stockFilter === 'IN_STOCK' && !i.is_available) return false;
      if (stockFilter === 'OUT_OF_STOCK' && i.is_available) return false;
      if (q) {
        const hay = `${i.name} ${i.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedCat, stockFilter, searchQuery]);

  const inStockCount = items.filter((i) => i.is_available).length;
  const outOfStockCount = items.length - inStockCount;

  const handleOpenAdd = () => {
    setEditingItem(null);
    setName('');
    setCategoryId(categories[0]?.id || '');
    setStationId(stations[0]?.id || '');
    setBasePrice(250);
    setIsVeg(true);
    setSpicyLevel(0);
    setPrepTime(15);
    setImageUrl('');
    setDescription('');
    setIsAvailable(true);
    setIsPopular(false);
    setIsRecommended(false);
    setPhotoError(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (item: MenuItem) => {
    setEditingItem(item);
    setName(item.name);
    setCategoryId(item.category_id);
    setStationId(item.kitchen_station_id || stations[0]?.id || '');
    setBasePrice(item.base_price);
    setIsVeg(item.is_veg);
    setSpicyLevel(item.spicy_level || 0);
    setPrepTime(item.prep_time_minutes || 15);
    setImageUrl(item.image_url || '');
    setDescription(item.description || '');
    setIsAvailable(item.is_available);
    setIsPopular(Boolean(item.is_popular));
    setIsRecommended(Boolean(item.is_recommended));
    setPhotoError(null);
    setIsModalOpen(true);
  };

  const handlePhotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setPhotoError(null);
    try {
      const dataUrl = await websiteRepository.processUploadedImageFile(file);
      setImageUrl(dataUrl);
    } catch (err: unknown) {
      setPhotoError((err as Error).message || 'Could not upload dish photo. Use JPEG, PNG, or WebP under 2 MB.');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    if (editingItem) {
      dbAdapter.updateMenuItem(editingItem.id, {
        name: name.trim(),
        category_id: categoryId,
        kitchen_station_id: stationId,
        base_price: Math.max(0, Number(basePrice) || 0),
        is_veg: isVeg,
        spicy_level: spicyLevel,
        prep_time_minutes: Math.max(1, Number(prepTime) || 10),
        image_url: imageUrl.trim(),
        description: description.trim(),
        is_available: isAvailable,
        is_popular: isPopular,
        is_recommended: isRecommended,
      });
      showBanner(`Updated "${name.trim()}" across live website and ordering menus.`);
    } else {
      dbAdapter.addMenuItem({
        category_id: categoryId,
        kitchen_station_id: stationId,
        name: name.trim(),
        base_price: Math.max(0, Number(basePrice) || 0),
        is_veg: isVeg,
        spicy_level: spicyLevel,
        prep_time_minutes: Math.max(1, Number(prepTime) || 10),
        image_url: imageUrl.trim(),
        description: description.trim(),
        is_available: isAvailable,
        is_popular: isPopular,
        is_recommended: isRecommended,
      });
      showBanner(`Added "${name.trim()}" to the live menu.`);
    }

    setIsModalOpen(false);
  };

  const handleToggleAvailability = (item: MenuItem) => {
    const next = !item.is_available;
    dbAdapter.updateMenuItem(item.id, { is_available: next });
    showBanner(
      next
        ? `"${item.name}" is now back In Stock.`
        : `"${item.name}" marked Out of Stock immediately.`
    );
  };

  const handleConfirmDelete = () => {
    if (!deletingItem) return;
    const removedName = deletingItem.name;
    dbAdapter.deleteMenuItem(deletingItem.id);
    setDeletingItem(null);
    showBanner(`Deleted "${removedName}" from the menu.`);
  };

  const cardSurface = isOperationalStaff
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-100 text-slate-900';

  const bodyContent = (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1
            className={`text-2xl font-extrabold tracking-tight ${
              isOperationalStaff ? 'text-white' : 'text-slate-900'
            }`}
          >
            Menu &amp; Dish Manager
          </h1>
          <p
            className={`text-xs mt-0.5 ${
              isOperationalStaff ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            Add new dishes, edit prices, upload photos, toggle Out of Stock, or delete items — updates reflect live on the website and online ordering menu.
          </p>
        </div>
        <Button
          variant="primary"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={handleOpenAdd}
        >
          Add New Dish
        </Button>
      </div>

      {/* Live Action Feedback */}
      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-3 border ${
            feedback.isError
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {feedback.isError ? (
              <XCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Stock Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search dishes by name or ingredients..."
            aria-label="Search menu dishes"
            className={`w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border focus:outline-none focus:ring-2 focus:ring-brand-purple ${
              isOperationalStaff
                ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          />
        </div>

        <div className="inline-flex rounded-xl border p-1 gap-1 self-start text-xs font-semibold border-slate-200 bg-white/95 text-slate-700">
          {(
            [
              { id: 'ALL', label: `All (${items.length})` },
              { id: 'IN_STOCK', label: `In Stock (${inStockCount})` },
              { id: 'OUT_OF_STOCK', label: `Out of Stock (${outOfStockCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStockFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                stockFilter === f.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Category Filters */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
        <button
          type="button"
          onClick={() => setSelectedCat('all')}
          className={`px-3.5 py-2 rounded-xl font-bold whitespace-nowrap transition-all shadow-sm ${
            selectedCat === 'all'
              ? 'bg-brand-purple text-white'
              : isOperationalStaff
              ? 'bg-slate-900 text-slate-200 border border-slate-700 hover:bg-slate-800'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          All Categories ({items.length})
        </button>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setSelectedCat(c.id)}
            className={`px-3.5 py-2 rounded-xl font-bold whitespace-nowrap transition-all shadow-sm ${
              selectedCat === c.id
                ? 'bg-brand-purple text-white'
                : isOperationalStaff
                ? 'bg-slate-900 text-slate-200 border border-slate-700 hover:bg-slate-800'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {c.name} ({items.filter((i) => i.category_id === c.id).length})
          </button>
        ))}
      </div>

      {/* Dishes Table */}
      <div className={`rounded-2xl border shadow-card p-4 sm:p-6 ${cardSurface}`}>
        {filteredItems.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <p className="text-sm font-semibold">No dishes match your current filters.</p>
            <p className="text-xs opacity-70">
              Try clearing your search or click Add New Dish to create one.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr
                  className={`border-b font-semibold ${
                    isOperationalStaff
                      ? 'border-slate-800 text-slate-400'
                      : 'border-slate-100 text-slate-400'
                  }`}
                >
                  <th className="py-2.5 px-3">Photo &amp; Dish</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Kitchen Station</th>
                  <th className="py-2.5 px-3">Price</th>
                  <th className="py-2.5 px-3">Prep Time</th>
                  <th className="py-2.5 px-3">Stock Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody
                className={`divide-y ${
                  isOperationalStaff ? 'divide-slate-800' : 'divide-slate-100'
                }`}
              >
                {filteredItems.map((item) => {
                  const cat = categories.find((c) => c.id === item.category_id);
                  const stn = stations.find((s) => s.id === item.kitchen_station_id);

                  return (
                    <tr
                      key={item.id}
                      className={
                        isOperationalStaff ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-3">
                          <DishImage
                            src={item.image_url}
                            alt={item.name}
                            className={`w-12 h-12 rounded-xl object-cover shrink-0 ${
                              !item.is_available ? 'opacity-50 grayscale' : ''
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <VegNonVegBadge isVeg={item.is_veg} />
                              <span
                                className={`font-bold text-sm ${
                                  isOperationalStaff ? 'text-white' : 'text-slate-900'
                                }`}
                              >
                                {item.name}
                              </span>
                              {item.is_popular && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                  <Sparkles className="w-2.5 h-2.5" /> Popular
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] opacity-65 line-clamp-1 mt-0.5">
                              {item.description || 'No description added'}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 font-semibold opacity-85">
                        {cat?.name || 'Uncategorized'}
                      </td>

                      <td className="py-3 px-3 font-mono text-[11px] opacity-75">
                        {stn?.name || 'Main Kitchen'}
                      </td>

                      <td className="py-3 px-3 font-extrabold text-sm tabular-nums">
                        {formatCurrency(item.base_price)}
                      </td>

                      <td className="py-3 px-3 opacity-75">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" /> {item.prep_time_minutes} min
                        </span>
                      </td>

                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => handleToggleAvailability(item)}
                          aria-label={`Toggle stock for ${item.name}`}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors ${
                            item.is_available
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'bg-red-100 text-red-800 hover:bg-red-200'
                          }`}
                        >
                          {item.is_available ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>In Stock</span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Out of Stock</span>
                            </>
                          )}
                        </button>
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            className="text-xs py-1.5 px-2.5"
                            leftIcon={<Edit className="w-3.5 h-3.5" />}
                            onClick={() => handleOpenEdit(item)}
                            aria-label={`Edit ${item.name}`}
                          >
                            Edit
                          </Button>
                          <button
                            type="button"
                            onClick={() => setDeletingItem(item)}
                            aria-label={`Delete ${item.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Dish Modal (with Real Device Photo Upload) */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingItem ? `Edit Dish — ${editingItem.name}` : 'Add New Dish'}
      >
        <form onSubmit={handleSaveItem} className="space-y-4">
          {/* Dish Photo Upload + Live Preview */}
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div className="w-24 h-20 rounded-xl overflow-hidden bg-slate-200 shrink-0 border border-slate-200 relative">
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt={name || 'Dish preview'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[11px] font-medium text-slate-500 text-center px-2">
                  No photo
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-2 w-full">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer hover:bg-slate-800">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{uploadingPhoto ? 'Uploading...' : 'Upload Dish Photo'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoFileChange}
                    className="hidden"
                  />
                </label>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100"
                  >
                    Remove Photo
                  </button>
                )}
              </div>
              <input
                type="text"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Or paste an image URL (https://...)"
                aria-label="Dish image URL"
                className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800"
              />
              {photoError && (
                <p className="text-[11px] font-semibold text-red-600">{photoError}</p>
              )}
              <p className="text-[11px] text-slate-500">
                Supports JPEG, PNG, or WebP (max 2 MB, auto-compressed for fast loading).
              </p>
            </div>
          </div>

          <Input
            label="Dish Name"
            placeholder="e.g. Saffron Dum Biryani"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kitchen Station Route
              </label>
              <select
                value={stationId}
                onChange={(e) => setStationId(e.target.value)}
                className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
              >
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Input
              label="Price (₹)"
              type="number"
              min={0}
              value={basePrice}
              onChange={(e) => setBasePrice(parseFloat(e.target.value) || 0)}
              required
            />
            <Input
              label="Prep Time (Min)"
              type="number"
              min={1}
              value={prepTime}
              onChange={(e) => setPrepTime(parseInt(e.target.value, 10) || 10)}
            />
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Dietary</label>
              <select
                value={isVeg ? 'veg' : 'nonveg'}
                onChange={(e) => setIsVeg(e.target.value === 'veg')}
                className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
              >
                <option value="veg">Vegetarian</option>
                <option value="nonveg">Non-Vegetarian</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Flame className="w-3 h-3 text-orange-500" /> Spice Level
              </label>
              <select
                value={spicyLevel}
                onChange={(e) => setSpicyLevel(Number(e.target.value))}
                className="w-full p-2.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900"
              >
                <option value={0}>Mild</option>
                <option value={1}>Medium</option>
                <option value={2}>Spicy</option>
                <option value={3}>Extra Hot</option>
              </select>
            </div>
          </div>

          {/* Stock & Merchandising Flags */}
          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
            <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(e) => setIsAvailable(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>In Stock (Available)</span>
            </label>
            <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={isPopular}
                onChange={(e) => setIsPopular(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Popular Dish</span>
            </label>
            <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={isRecommended}
                onChange={(e) => setIsRecommended(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Chef&apos;s Special</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description &amp; Ingredients
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Short description shown to guests on the website and online ordering menu..."
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs text-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={uploadingPhoto}>
              {editingItem ? 'Save Dish Changes' : 'Add Dish to Menu'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingItem)}
        onClose={() => setDeletingItem(null)}
        title="Delete Menu Dish"
      >
        {deletingItem && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently remove{' '}
              <strong className="text-slate-900">{deletingItem.name}</strong> from the menu? It
              will immediately disappear from the public website and online ordering drawer.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setDeletingItem(null)}>
                Cancel
              </Button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-red-600 text-white hover:bg-red-700"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );

  if (isOperationalStaff) {
    return (
      <StaffLayout
        title="Menu & Stock Management"
        subtitle="Staff controls for adding dishes, photo uploads, pricing, stock toggles, and deletions"
        activeRole={role}
      >
        {bodyContent}
      </StaffLayout>
    );
  }

  return <AdminLayout>{bodyContent}</AdminLayout>;
};
