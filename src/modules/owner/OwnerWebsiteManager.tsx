import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Globe,
  Image as ImageIcon,
  ImagePlus,
  Layout,
  Palette,
  Plus,
  Save,
  Sliders,
  Trash2,
} from 'lucide-react';
import { dbAdapter } from '../../services/databaseAdapter';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { useAuthStore } from '../../store/authStore';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import {
  ContactMessage,
  GalleryImage,
  OnlineOrder,
  PublicCustomerReview,
  RestaurantOffer,
  RestaurantWebsiteConfig,
  RestaurantWebsiteContent,
  TableReservation,
  WebsiteButtonStyle,
  WebsiteFontPairing,
  WebsiteThemePreset,
} from '../../types/website';
import {
  resolveFontPairing,
  resolveThemePresetColors,
  sanitizeRestaurantSlug,
} from '../../services/websiteLogic';
import {
  GalleryAndOffersPanel,
  OperationsInboxPanel,
} from './OwnerWebsiteContentEditors';

type CmsTab =
  | 'GENERAL'
  | 'BRANDING'
  | 'CONTENT'
  | 'GALLERY_OFFERS'
  | 'HOURS_CONTACT'
  | 'RESERVATIONS_INBOX'
  | 'VISIBILITY';

export const OwnerWebsiteManager: React.FC = () => {
  const { currentProfile } = useAuthStore();
  const restaurant = dbAdapter.getRestaurant();
  const restaurantId = currentProfile?.restaurant_id || restaurant.id;
  const actorName = currentProfile?.full_name || 'Owner';
  const menuItems = dbAdapter.getMenuItems();

  const [activeTab, setActiveTab] = useState<CmsTab>('GENERAL');
  const [config, setConfig] = useState<RestaurantWebsiteConfig | null>(null);
  const [draft, setDraft] = useState<RestaurantWebsiteContent | null>(null);
  const [slug, setSlug] = useState('');
  const [gallery, setGallery] = useState<GalleryImage[]>([]);
  const [offers, setOffers] = useState<RestaurantOffer[]>([]);
  const [onlineOrders, setOnlineOrders] = useState<OnlineOrder[]>([]);
  const [reservations, setReservations] = useState<TableReservation[]>([]);
  const [contactMessages, setContactMessages] = useState<ContactMessage[]>([]);
  const [reviews, setReviews] = useState<PublicCustomerReview[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  // Small helper states for adding facilities, highlights, holiday hours
  const [newFacility, setNewFacility] = useState('');
  const [newHighlightTitle, setNewHighlightTitle] = useState('');
  const [newHighlightDesc, setNewHighlightDesc] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayLabel, setHolidayLabel] = useState('');
  const [holidayClosed, setHolidayClosed] = useState(true);
  const [holidayOpen, setHolidayOpen] = useState('12:00');
  const [holidayClose, setHolidayClose] = useState('21:00');

  const showToast = useCallback((text: string, isError = false) => {
    setFeedback({ text, isError });
    setTimeout(() => setFeedback(null), 4000);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, imgs, offs, orders, ress, msgs, revs] = await Promise.all([
        websiteRepository.getWebsiteConfig(restaurantId),
        websiteRepository.getGalleryImages(restaurantId, false),
        websiteRepository.getOffers(restaurantId, false),
        websiteRepository.getOnlineOrdersForRestaurant(restaurantId),
        websiteRepository.getReservationsForRestaurant(restaurantId),
        websiteRepository.getContactMessagesForStaff(restaurantId),
        websiteRepository.getCustomerReviews(restaurantId, false),
      ]);
      setConfig(cfg);
      setDraft(JSON.parse(JSON.stringify(cfg.draft)));
      setSlug(cfg.slug);
      setGallery(imgs);
      setOffers(offs);
      setOnlineOrders(orders);
      setReservations(ress);
      setContactMessages(msgs);
      setReviews(revs);
      setHasUnsavedChanges(false);
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const updateDraft = (updater: (prev: RestaurantWebsiteContent) => RestaurantWebsiteContent) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setHasUnsavedChanges(true);
  };

  const handleSaveDraft = async (): Promise<RestaurantWebsiteConfig | null> => {
    if (!draft) return null;
    setSaving(true);
    try {
      const saved = await websiteRepository.saveDraft(
        restaurantId,
        draft,
        sanitizeRestaurantSlug(slug || draft.restaurantName, restaurantId),
        actorName
      );
      setConfig(saved);
      setSlug(saved.slug);
      setHasUnsavedChanges(false);
      showToast('Draft saved. Your live public website remains unchanged until you publish.');
      return saved;
    } catch (err: unknown) {
      showToast((err as Error).message || 'Could not save draft.', true);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await websiteRepository.saveDraft(
        restaurantId,
        draft,
        sanitizeRestaurantSlug(slug || draft.restaurantName, restaurantId),
        actorName
      );
      const published = await websiteRepository.publishWebsite(
        restaurantId,
        actorName
      );
      setConfig(published);
      setSlug(published.slug);
      setHasUnsavedChanges(false);
      showToast('Website published! Changes are now live for customers.');
    } catch (err: unknown) {
      showToast((err as Error).message || 'Failed to publish website.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleUnpublish = async () => {
    setSaving(true);
    try {
      const updated = await websiteRepository.unpublishWebsite(
        restaurantId,
        actorName
      );
      setConfig(updated);
      showToast('Website unpublished. Public visitors will see a maintenance notice.');
    } catch (err: unknown) {
      showToast((err as Error).message || 'Failed to unpublish website.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleUploadInlineImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'LOGO' | 'HERO' | 'ABOUT'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await websiteRepository.processUploadedImageFile(file);
      updateDraft((prev) => {
        if (target === 'LOGO') return { ...prev, logoUrl: url };
        if (target === 'HERO') return { ...prev, heroCoverImageUrl: url };
        return { ...prev, aboutImages: [url, ...prev.aboutImages.slice(0, 1)] };
      });
      showToast('Image uploaded to draft. Remember to Save Draft or Publish.');
    } catch (err: unknown) {
      showToast((err as Error).message || 'Image upload failed.', true);
    } finally {
      e.target.value = '';
    }
  };

  const handleApplyPreset = (preset: WebsiteThemePreset) => {
    const colors = resolveThemePresetColors(preset);
    updateDraft((prev) => ({
      ...prev,
      themePreset: preset,
      primaryColor: colors.primaryColor,
      secondaryColor: colors.secondaryColor,
      backgroundColor: colors.backgroundColor,
    }));
  };

  if (loading || !draft || !config) {
    return (
      <AdminLayout>
        <div className="p-6 max-w-6xl mx-auto">
          <div className="h-16 bg-slate-200 rounded-xl animate-pulse mb-6" />
          <div className="h-96 bg-slate-100 rounded-xl animate-pulse" />
        </div>
      </AdminLayout>
    );
  }

  const pendingResCount = reservations.filter((r) => r.status === 'PENDING').length;
  const newContactCount = contactMessages.filter((m) => m.status === 'NEW').length;
  const liveUrl = `/r/${config.slug}`;
  const draftPreviewUrl = `/r/${config.slug}?preview=draft`;

  const tabs: { key: CmsTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: 'GENERAL', label: 'General & Hero', icon: <Globe className="w-4 h-4" /> },
    { key: 'BRANDING', label: 'Branding & Theme', icon: <Palette className="w-4 h-4" /> },
    { key: 'CONTENT', label: 'About & Dishes', icon: <Layout className="w-4 h-4" /> },
    { key: 'GALLERY_OFFERS', label: 'Gallery & Offers', icon: <ImageIcon className="w-4 h-4" /> },
    { key: 'HOURS_CONTACT', label: 'Hours & Contact', icon: <Clock className="w-4 h-4" /> },
    {
      key: 'RESERVATIONS_INBOX',
      label: 'Reservations & Inbox',
      icon: <Calendar className="w-4 h-4" />,
      badge: pendingResCount + newContactCount,
    },
    { key: 'VISIBILITY', label: 'Section Visibility', icon: <Sliders className="w-4 h-4" /> },
  ];

  return (
    <AdminLayout>
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Persistent Publishing Control Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold text-slate-900">Public Website Manager</h1>
            <span
              className={`px-2.5 py-0.5 text-xs font-semibold rounded-md ${
                config.isPublished
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              {config.isPublished ? 'Published' : 'Unpublished'}
            </span>
            {hasUnsavedChanges && (
              <span className="text-xs font-semibold text-indigo-700">
                · Unsaved draft edits
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Public URL:{' '}
            <Link to={liveUrl} className="font-mono text-indigo-600 hover:underline">
              {liveUrl}
            </Link>{' '}
            (and root{' '}
            <Link to="/" className="font-mono text-indigo-600 hover:underline">
              /
            </Link>
            )
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveDraft}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Draft</span>
          </button>

          <Link
            to={draftPreviewUrl}
            onClick={async () => {
              if (hasUnsavedChanges) await handleSaveDraft();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview Draft</span>
          </Link>

          <Link
            to={liveUrl}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>View Live</span>
          </Link>

          {config.isPublished && (
            <button
              type="button"
              disabled={saving}
              onClick={handleUnpublish}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-red-200 text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50"
            >
              Unpublish
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={handlePublish}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{saving ? 'Publishing...' : 'Publish Website'}</span>
          </button>
        </div>
      </div>

      {/* Status Toast */}
      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-lg text-xs font-semibold border ${
            feedback.isError
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Horizontal Tab Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-500 text-white font-bold">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB A + C: General Info & Hero Management */}
      {activeTab === 'GENERAL' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">A. General Restaurant Info</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Restaurant Name *
                </label>
                <input
                  type="text"
                  value={draft.restaurantName}
                  onChange={(e) => updateDraft((p) => ({ ...p, restaurantName: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Public Website Slug (/r/slug)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  placeholder="the-grand-bistro"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Restaurant Logo (URL or Upload)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={draft.logoUrl}
                  onChange={(e) => updateDraft((p) => ({ ...p, logoUrl: e.target.value }))}
                  placeholder="Optional image URL"
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
                <label className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleUploadInlineImage(e, 'LOGO')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Tagline</label>
              <input
                type="text"
                value={draft.tagline}
                onChange={(e) => updateDraft((p) => ({ ...p, tagline: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Short Description (SEO & Footer)
              </label>
              <textarea
                rows={2}
                value={draft.shortDescription}
                onChange={(e) => updateDraft((p) => ({ ...p, shortDescription: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 resize-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Cuisine Type</label>
                <input
                  type="text"
                  value={draft.cuisineType}
                  onChange={(e) => updateDraft((p) => ({ ...p, cuisineType: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Public Phone</label>
                <input
                  type="tel"
                  value={draft.publicPhone}
                  onChange={(e) => updateDraft((p) => ({ ...p, publicPhone: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Public Address</label>
                <input
                  type="text"
                  value={draft.publicAddress}
                  onChange={(e) => updateDraft((p) => ({ ...p, publicAddress: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  value={draft.city}
                  onChange={(e) => updateDraft((p) => ({ ...p, city: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
            </div>
          </div>

          {/* C. Hero Management */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">C. Hero Banner Management</h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Hero Cover Photo
              </label>
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={draft.heroCoverImageUrl}
                  onChange={(e) => updateDraft((p) => ({ ...p, heroCoverImageUrl: e.target.value }))}
                  placeholder="https://... or upload"
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
                <label className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleUploadInlineImage(e, 'HERO')}
                    className="hidden"
                  />
                </label>
              </div>
              {draft.heroCoverImageUrl && (
                <div className="h-32 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                  <img
                    src={draft.heroCoverImageUrl}
                    alt="Hero preview"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hero Headline</label>
              <input
                type="text"
                value={draft.heroTitle}
                onChange={(e) => updateDraft((p) => ({ ...p, heroTitle: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hero Description</label>
              <textarea
                rows={2}
                value={draft.heroDescription}
                onChange={(e) => updateDraft((p) => ({ ...p, heroDescription: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Primary CTA Label</label>
                <input
                  type="text"
                  value={draft.primaryCtaLabel}
                  onChange={(e) => updateDraft((p) => ({ ...p, primaryCtaLabel: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Primary CTA Link</label>
                <input
                  type="text"
                  value={draft.primaryCtaLink}
                  onChange={(e) => updateDraft((p) => ({ ...p, primaryCtaLink: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Secondary CTA Label</label>
                <input
                  type="text"
                  value={draft.secondaryCtaLabel}
                  onChange={(e) => updateDraft((p) => ({ ...p, secondaryCtaLabel: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Secondary CTA Link</label>
                <input
                  type="text"
                  value={draft.secondaryCtaLink}
                  onChange={(e) => updateDraft((p) => ({ ...p, secondaryCtaLink: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tertiary CTA Label</label>
                <input
                  type="text"
                  value={draft.tertiaryCtaLabel}
                  onChange={(e) => updateDraft((p) => ({ ...p, tertiaryCtaLabel: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tertiary CTA Link</label>
                <input
                  type="text"
                  value={draft.tertiaryCtaLink}
                  onChange={(e) => updateDraft((p) => ({ ...p, tertiaryCtaLink: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB B: Branding & Theme */}
      {activeTab === 'BRANDING' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div>
            <h2 className="text-base font-bold text-slate-900">B. Brand Theme & Typography</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose a curated hospitality preset or customize your colors, fonts, and button style.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">Website Theme Preset</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                [
                  { id: 'WARM_EDITORIAL', name: 'Warm Editorial', desc: 'Terracotta & linen canvas' },
                  { id: 'BISTRO_CLASSIC', name: 'Bistro Classic', desc: 'Burgundy & cream paper' },
                  { id: 'DARK_EMBER', name: 'Dark Ember', desc: 'Charcoal & copper twilight' },
                  { id: 'BOTANICAL_MINIMAL', name: 'Botanical Minimal', desc: 'Forest sage & limestone' },
                ] as const
              ).map((preset) => {
                const colors = resolveThemePresetColors(preset.id);
                const selected = draft.themePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyPreset(preset.id)}
                    className={`p-4 rounded-xl border text-left transition-all ${
                      selected ? 'border-indigo-600 ring-2 ring-indigo-100' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-2.5">
                      <span
                        className="w-5 h-5 rounded-full border border-slate-200"
                        style={{ backgroundColor: colors.backgroundColor }}
                      />
                      <span
                        className="w-5 h-5 rounded-full"
                        style={{ backgroundColor: colors.primaryColor }}
                      />
                      <span
                        className="w-5 h-5 rounded-full"
                        style={{ backgroundColor: colors.secondaryColor }}
                      />
                    </div>
                    <p className="text-xs font-bold text-slate-900">{preset.name}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{preset.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Primary Accent Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draft.primaryColor}
                  onChange={(e) => updateDraft((p) => ({ ...p, primaryColor: e.target.value }))}
                  className="w-10 h-9 rounded border border-slate-300 cursor-pointer"
                />
                <input
                  type="text"
                  value={draft.primaryColor}
                  onChange={(e) => updateDraft((p) => ({ ...p, primaryColor: e.target.value }))}
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Secondary Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draft.secondaryColor}
                  onChange={(e) => updateDraft((p) => ({ ...p, secondaryColor: e.target.value }))}
                  className="w-10 h-9 rounded border border-slate-300 cursor-pointer"
                />
                <input
                  type="text"
                  value={draft.secondaryColor}
                  onChange={(e) => updateDraft((p) => ({ ...p, secondaryColor: e.target.value }))}
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Page Background Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draft.backgroundColor}
                  onChange={(e) => updateDraft((p) => ({ ...p, backgroundColor: e.target.value }))}
                  className="w-10 h-9 rounded border border-slate-300 cursor-pointer"
                />
                <input
                  type="text"
                  value={draft.backgroundColor}
                  onChange={(e) => updateDraft((p) => ({ ...p, backgroundColor: e.target.value }))}
                  className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-300"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Typography Pairing</label>
              <select
                value={draft.fontPairing}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, fontPairing: e.target.value as WebsiteFontPairing }))
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              >
                {(
                  [
                    'PLAYFAIR_JAKARTA',
                    'FRAUNCES_DM',
                    'CORMORANT_MANROPE',
                    'BRICOLAGE_JAKARTA',
                  ] as WebsiteFontPairing[]
                ).map((fp) => (
                  <option key={fp} value={fp}>
                    {resolveFontPairing(fp).label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Button Style</label>
              <div className="flex gap-2">
                {(
                  [
                    { id: 'SHARP', label: 'Sharp Square' },
                    { id: 'ROUNDED', label: 'Rounded' },
                    { id: 'PILL', label: 'Soft Pill' },
                  ] as { id: WebsiteButtonStyle; label: string }[]
                ).map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => updateDraft((p) => ({ ...p, buttonStyle: btn.id }))}
                    className={`flex-1 py-2 text-xs font-semibold border rounded-lg ${
                      draft.buttonStyle === btn.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB D: About Story, Featured Dishes, Highlights & Legal */}
      {activeTab === 'CONTENT' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">About & Story Section</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Section Heading</label>
                <input
                  type="text"
                  value={draft.aboutHeading}
                  onChange={(e) => updateDraft((p) => ({ ...p, aboutHeading: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">House Speciality</label>
                <input
                  type="text"
                  value={draft.speciality}
                  onChange={(e) => updateDraft((p) => ({ ...p, speciality: e.target.value }))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Restaurant Story</label>
              <textarea
                rows={4}
                value={draft.aboutStory}
                onChange={(e) => updateDraft((p) => ({ ...p, aboutStory: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Years of Experience (Leave blank if not applicable)
                </label>
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={draft.yearsOfExperience ?? ''}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      yearsOfExperience: e.target.value === '' ? null : Number(e.target.value),
                    }))
                  }
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  About Photo (Upload)
                </label>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Upload About Photo</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleUploadInlineImage(e, 'ABOUT')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {/* Facilities Editor */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Facilities</label>
              <div className="flex flex-wrap gap-2 mb-2">
                {draft.facilities.map((fac, idx) => (
                  <span
                    key={`${fac}-${idx}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-slate-100 rounded-md text-slate-800"
                  >
                    <span>{fac}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft((p) => ({
                          ...p,
                          facilities: p.facilities.filter((_, i) => i !== idx),
                        }))
                      }
                      className="text-slate-500 hover:text-red-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-2 max-w-sm">
                <input
                  type="text"
                  value={newFacility}
                  onChange={(e) => setNewFacility(e.target.value)}
                  placeholder="e.g. Outdoor Seating, Valet Parking"
                  className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newFacility.trim()) return;
                    updateDraft((p) => ({
                      ...p,
                      facilities: [...p.facilities, newFacility.trim()],
                    }));
                    setNewFacility('');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white"
                >
                  Add
                </button>
              </div>
            </div>
          </div>

          {/* Popular Dishes Selector */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Featured Popular Dishes</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Pick up to 6 dishes from your live Firestore menu to highlight. Leave empty to automatically feature items flagged Popular in Menu Management.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
              {menuItems.map((item) => {
                const picked = draft.featuredDishIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      updateDraft((p) => {
                        const exists = p.featuredDishIds.includes(item.id);
                        return {
                          ...p,
                          featuredDishIds: exists
                            ? p.featuredDishIds.filter((id) => id !== item.id)
                            : [...p.featuredDishIds, item.id].slice(0, 6),
                        };
                      });
                    }}
                    className={`p-3 rounded-lg border text-left text-xs transition-colors ${
                      picked
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-semibold'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <p className="truncate">{item.name}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      ₹{item.base_price} · {item.is_available ? 'Available' : 'Out of stock'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Restaurant Highlights */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">Why Choose Us Highlights</h3>
              <p className="text-xs text-slate-500">
                Only highlights you configure here will appear publicly.
              </p>
            </div>
            <div className="space-y-2.5">
              {draft.highlights.map((hl) => (
                <div
                  key={hl.id}
                  className="p-3 rounded-lg border border-slate-200 flex items-start justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-900">{hl.title}</p>
                    <p className="text-xs text-slate-600 mt-0.5">{hl.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((p) => ({
                        ...p,
                        highlights: p.highlights.filter((x) => x.id !== hl.id),
                      }))
                    }
                    className="text-red-600 hover:text-red-700 p-1"
                    aria-label="Remove highlight"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2">
              <input
                type="text"
                value={newHighlightTitle}
                onChange={(e) => setNewHighlightTitle(e.target.value)}
                placeholder="Highlight title"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
              <input
                type="text"
                value={newHighlightDesc}
                onChange={(e) => setNewHighlightDesc(e.target.value)}
                placeholder="Short truthful description"
                className="px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newHighlightTitle.trim() || !newHighlightDesc.trim()) return;
                  updateDraft((p) => ({
                    ...p,
                    highlights: [
                      ...p.highlights,
                      {
                        id: `hl-${Date.now()}`,
                        title: newHighlightTitle.trim(),
                        description: newHighlightDesc.trim(),
                      },
                    ],
                  }));
                  setNewHighlightTitle('');
                  setNewHighlightDesc('');
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Highlight</span>
              </button>
            </div>
          </div>

          {/* Legal Policies */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Privacy Policy Text</label>
              <textarea
                rows={4}
                value={draft.privacyPolicyText}
                onChange={(e) => updateDraft((p) => ({ ...p, privacyPolicyText: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Terms & Conditions Text</label>
              <textarea
                rows={4}
                value={draft.termsText}
                onChange={(e) => updateDraft((p) => ({ ...p, termsText: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB: Gallery & Offers */}
      {activeTab === 'GALLERY_OFFERS' && (
        <GalleryAndOffersPanel
          restaurantId={restaurantId}
          gallery={gallery}
          offers={offers}
          onRefresh={loadAll}
          onFeedback={showToast}
        />
      )}

      {/* TAB: Opening Hours & Contact / Social */}
      {activeTab === 'HOURS_CONTACT' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Opening Hours & Timezone</h2>
                <p className="text-xs text-slate-500">
                  Your live Open / Closed status and online reservations calculate directly from this schedule.
                </p>
              </div>
              <div className="w-56">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Timezone</label>
                <input
                  type="text"
                  value={draft.timezone}
                  onChange={(e) => updateDraft((p) => ({ ...p, timezone: e.target.value }))}
                  placeholder="Asia/Kolkata"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {draft.openingHours.map((slot, idx) => (
                <div
                  key={slot.day}
                  className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                >
                  <span className="sm:col-span-3 text-xs font-semibold text-slate-900">
                    {slot.label}
                  </span>
                  <label className="sm:col-span-3 inline-flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={slot.isClosed}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          openingHours: p.openingHours.map((s, i) =>
                            i === idx ? { ...s, isClosed: e.target.checked } : s
                          ),
                        }))
                      }
                      className="rounded border-slate-300"
                    />
                    <span>Closed</span>
                  </label>
                  <div className="sm:col-span-6 flex items-center gap-2">
                    <input
                      type="time"
                      disabled={slot.isClosed}
                      value={slot.openTime}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          openingHours: p.openingHours.map((s, i) =>
                            i === idx ? { ...s, openTime: e.target.value } : s
                          ),
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 disabled:opacity-40"
                    />
                    <span className="text-xs text-slate-500">to</span>
                    <input
                      type="time"
                      disabled={slot.isClosed}
                      value={slot.closeTime}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          openingHours: p.openingHours.map((s, i) =>
                            i === idx ? { ...s, closeTime: e.target.value } : s
                          ),
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 disabled:opacity-40"
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Holiday Hours Override */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <h3 className="text-xs font-bold text-slate-900">Special Holiday Hours (Optional)</h3>
              {draft.holidayHours.map((h) => (
                <div key={h.id} className="flex items-center justify-between text-xs p-2.5 bg-slate-50 rounded-lg border border-slate-200">
                  <span>
                    <strong>{h.date}</strong> · {h.label} —{' '}
                    {h.isClosed ? 'Closed' : `${h.openTime} to ${h.closeTime}`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((p) => ({
                        ...p,
                        holidayHours: p.holidayHours.filter((x) => x.id !== h.id),
                      }))
                    }
                    className="text-red-600 font-semibold"
                  >
                    Remove
                  </button>
                </div>
              ))}

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-center">
                <input
                  type="date"
                  value={holidayDate}
                  onChange={(e) => setHolidayDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  value={holidayLabel}
                  onChange={(e) => setHolidayLabel(e.target.value)}
                  placeholder="Holiday name"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={holidayClosed}
                    onChange={(e) => setHolidayClosed(e.target.checked)}
                  />
                  <span>Closed all day</span>
                </label>
                {!holidayClosed ? (
                  <div className="flex gap-1">
                    <input
                      type="time"
                      value={holidayOpen}
                      onChange={(e) => setHolidayOpen(e.target.value)}
                      className="px-2 py-1.5 text-xs rounded border border-slate-300 w-full"
                    />
                    <input
                      type="time"
                      value={holidayClose}
                      onChange={(e) => setHolidayClose(e.target.value)}
                      className="px-2 py-1.5 text-xs rounded border border-slate-300 w-full"
                    />
                  </div>
                ) : (
                  <div />
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!holidayDate || !holidayLabel.trim()) return;
                    updateDraft((p) => ({
                      ...p,
                      holidayHours: [
                        ...p.holidayHours,
                        {
                          id: `hol-${Date.now()}`,
                          date: holidayDate,
                          label: holidayLabel.trim(),
                          isClosed: holidayClosed,
                          openTime: holidayClosed ? undefined : holidayOpen,
                          closeTime: holidayClosed ? undefined : holidayClose,
                        },
                      ],
                    }));
                    setHolidayDate('');
                    setHolidayLabel('');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white"
                >
                  Add Holiday
                </button>
              </div>
            </div>
          </div>

          {/* Contact & Social Links */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Contact Channels & Social Links</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">WhatsApp Number (Optional)</label>
                <input
                  type="tel"
                  value={draft.whatsappNumber}
                  onChange={(e) => updateDraft((p) => ({ ...p, whatsappNumber: e.target.value }))}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Google Maps Link (Optional)</label>
                <input
                  type="url"
                  value={draft.googleMapsUrl}
                  onChange={(e) => updateDraft((p) => ({ ...p, googleMapsUrl: e.target.value }))}
                  placeholder="https://maps.google.com/..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Public Email (Optional)</label>
                <input
                  type="email"
                  value={draft.publicEmail}
                  onChange={(e) => updateDraft((p) => ({ ...p, publicEmail: e.target.value }))}
                  placeholder="hello@restaurant.com"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                />
                <label className="inline-flex items-center gap-2 mt-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={draft.showPublicEmail}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, showPublicEmail: e.target.checked }))
                    }
                  />
                  <span>Publish this email publicly on the website</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Instagram URL</label>
                  <input
                    type="url"
                    value={draft.socialLinks.instagram || ''}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        socialLinks: { ...p.socialLinks, instagram: e.target.value },
                      }))
                    }
                    placeholder="https://instagram.com/..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Facebook URL</label>
                  <input
                    type="url"
                    value={draft.socialLinks.facebook || ''}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        socialLinks: { ...p.socialLinks, facebook: e.target.value },
                      }))
                    }
                    placeholder="https://facebook.com/..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB E: Online Orders, Reservations & Contact Inbox + Reviews */}
      {activeTab === 'RESERVATIONS_INBOX' && (
        <OperationsInboxPanel
          restaurantId={restaurantId}
          draft={draft}
          onChangeDraft={updateDraft}
          onlineOrders={onlineOrders}
          reservations={reservations}
          contactMessages={contactMessages}
          reviews={reviews}
          reviewerName={actorName}
          onRefresh={loadAll}
          onFeedback={showToast}
        />
      )}

      {/* TAB F: Section Visibility Toggles */}
      {activeTab === 'VISIBILITY' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">F. Section Visibility Controls</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Toggle individual website sections on or off. Disabled sections are automatically removed from the public navigation bar too.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(
              [
                { key: 'about', label: 'About Restaurant', desc: 'Story, cuisine, speciality & facilities' },
                { key: 'popularDishes', label: 'Popular Dishes', desc: 'Curated signature dishes showcase' },
                { key: 'menu', label: 'Full Interactive Menu', desc: 'Search, filter & Add to Order' },
                { key: 'offers', label: 'Special Offers', desc: 'Active time-bound promotions' },
                { key: 'gallery', label: 'Photo Gallery', desc: 'Interior, food & events lightbox' },
                { key: 'highlights', label: 'Why Choose Us', desc: 'Owner-configured highlights' },
                { key: 'reviews', label: 'Customer Reviews', desc: 'Approved guest reviews only' },
                { key: 'reservations', label: 'Table Reservations', desc: 'Online booking form & tracker' },
                { key: 'contact', label: 'Hours & Contact', desc: 'Opening hours, address & inquiry form' },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-start justify-between gap-3 p-4 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
              >
                <div>
                  <p className="text-xs font-bold text-slate-900">{item.label}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{item.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={draft.visibility[item.key]}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      visibility: { ...p.visibility, [item.key]: e.target.checked },
                    }))
                  }
                  className="mt-0.5 rounded border-slate-300"
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
    </AdminLayout>
  );
};
