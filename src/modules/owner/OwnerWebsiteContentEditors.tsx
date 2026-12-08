import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ImagePlus,
  Mail,
  Plus,
  ShoppingBag,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  ContactMessage,
  GalleryCategory,
  GalleryImage,
  OfferDiscountType,
  OnlineOrder,
  OnlineOrderStatus,
  PublicCustomerReview,
  RestaurantOffer,
  RestaurantWebsiteContent,
  TableReservation,
} from '../../types/website';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { formatTime12Hour, isOfferCurrentlyActive } from '../../services/websiteLogic';
import { formatCurrency } from '../../utils/currency';

// ====================================================================
// 1. Gallery & Special Offers Management Panel
// ====================================================================

interface GalleryAndOffersPanelProps {
  restaurantId: string;
  gallery: GalleryImage[];
  offers: RestaurantOffer[];
  onRefresh: () => Promise<void>;
  onFeedback: (msg: string, isError?: boolean) => void;
}

export const GalleryAndOffersPanel: React.FC<GalleryAndOffersPanelProps> = ({
  restaurantId,
  gallery,
  offers,
  onRefresh,
  onFeedback,
}) => {
  // Gallery form state
  const [imgUrl, setImgUrl] = useState('');
  const [imgAlt, setImgAlt] = useState('');
  const [imgCaption, setImgCaption] = useState('');
  const [imgCategory, setImgCategory] = useState<GalleryCategory>('FOOD');
  const [uploading, setUploading] = useState(false);

  // Offer form state
  const [offerTitle, setOfferTitle] = useState('');
  const [offerDesc, setOfferDesc] = useState('');
  const [offerType, setOfferType] = useState<OfferDiscountType>('PERCENT');
  const [offerValue, setOfferValue] = useState(15);
  const [offerCode, setOfferCode] = useState('');
  const [offerMinOrder, setOfferMinOrder] = useState(500);
  const [offerMaxCap, setOfferMaxCap] = useState(250);
  const [offerConditions, setOfferConditions] = useState('');
  const [offerStartsAt, setOfferStartsAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [offerEndsAt, setOfferEndsAt] = useState(() => {
    const dt = new Date();
    dt.setDate(dt.getDate() + 14);
    return dt.toISOString().slice(0, 16);
  });
  const [offerCtaLabel, setOfferCtaLabel] = useState('Order Online');
  const [offerActive, setOfferActive] = useState(true);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const processedUrl = await websiteRepository.processUploadedImageFile(file);
      setImgUrl(processedUrl);
      if (!imgAlt) setImgAlt(file.name.replace(/\.[^.]+$/, ''));
      onFeedback('Image validated and ready to add to gallery.');
    } catch (err: unknown) {
      onFeedback((err as Error).message || 'Image upload failed.', true);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleAddGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await websiteRepository.saveGalleryImage(restaurantId, {
        url: imgUrl,
        alt: imgAlt || imgCaption || 'Restaurant gallery photo',
        caption: imgCaption,
        category: imgCategory,
      });
      setImgUrl('');
      setImgAlt('');
      setImgCaption('');
      await onRefresh();
      onFeedback('Photo added to gallery.');
    } catch (err: unknown) {
      onFeedback((err as Error).message || 'Failed to add photo.', true);
    }
  };

  const handleMoveGallery = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= gallery.length) return;
    const ids = gallery.map((g) => g.imageId);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved);
    await websiteRepository.reorderGalleryImages(restaurantId, ids);
    await onRefresh();
  };

  const handleDeleteGallery = async (imageId: string) => {
    await websiteRepository.deleteGalleryImage(imageId);
    await onRefresh();
    onFeedback('Photo removed from gallery.');
  };

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!offerTitle.trim()) {
      onFeedback('Please enter an offer title.', true);
      return;
    }
    const startIso = new Date(offerStartsAt).toISOString();
    const endIso = new Date(offerEndsAt).toISOString();
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      onFeedback('Offer end date must be after start date.', true);
      return;
    }

    await websiteRepository.saveOffer(restaurantId, {
      title: offerTitle,
      description: offerDesc,
      discountType: offerType,
      discountValue: offerValue,
      promoCode: offerCode,
      minOrderAmount: offerMinOrder,
      maxDiscountAmount: offerType === 'PERCENT' ? offerMaxCap : null,
      conditions: offerConditions,
      startsAt: startIso,
      endsAt: endIso,
      ctaLabel: offerCtaLabel,
      ctaLink: '#menu',
      isActive: offerActive,
    });

    setOfferTitle('');
    setOfferDesc('');
    setOfferCode('');
    setOfferConditions('');
    await onRefresh();
    onFeedback('Promotional offer saved.');
  };

  const handleToggleOffer = async (offer: RestaurantOffer) => {
    await websiteRepository.saveOffer(restaurantId, {
      ...offer,
      isActive: !offer.isActive,
    });
    await onRefresh();
  };

  const handleDeleteOffer = async (offerId: string) => {
    await websiteRepository.deleteOffer(offerId);
    await onRefresh();
    onFeedback('Offer deleted.');
  };

  return (
    <div className="space-y-8">
      {/* Photo Gallery Manager */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div>
          <h3 className="text-base font-bold text-slate-900">Photo Gallery Manager</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Upload JPEG, PNG, or WebP photos (under 2 MB) or link verified images. Reorder photos to curate your public gallery.
          </p>
        </div>

        <form onSubmit={handleAddGallery} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-slate-50 p-4 rounded-lg border border-slate-200">
          <div className="md:col-span-4">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Image URL or Upload *
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={imgUrl}
                onChange={(e) => setImgUrl(e.target.value)}
                placeholder="https://... or upload"
                className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
              />
              <label className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white cursor-pointer hover:bg-slate-800 shrink-0">
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{uploading ? '...' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Caption</label>
            <input
              type="text"
              value={imgCaption}
              onChange={(e) => setImgCaption(e.target.value)}
              placeholder="e.g. Evening patio seating"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Alt Text</label>
            <input
              type="text"
              value={imgAlt}
              onChange={(e) => setImgAlt(e.target.value)}
              placeholder="Accessible description"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
            <select
              value={imgCategory}
              onChange={(e) => setImgCategory(e.target.value as GalleryCategory)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            >
              <option value="FOOD">Food</option>
              <option value="INTERIOR">Interior</option>
              <option value="EVENTS">Events</option>
            </select>
          </div>

          <div className="md:col-span-1">
            <button
              type="submit"
              disabled={!imgUrl.trim()}
              className="w-full py-2 px-3 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {gallery.map((img, idx) => (
            <div key={img.imageId} className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col">
              <div className="aspect-[16/10] bg-slate-100 overflow-hidden">
                <img src={img.url} alt={img.alt} className="w-full h-full object-cover" />
              </div>
              <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900 truncate">
                    {img.caption || img.alt}
                  </p>
                  <p className="text-[11px] text-slate-500 capitalize">
                    {img.category.toLowerCase()} · Order #{idx + 1}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleMoveGallery(idx, -1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                      aria-label="Move photo up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveGallery(idx, 1)}
                      disabled={idx === gallery.length - 1}
                      className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                      aria-label="Move photo down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteGallery(img.imageId)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Special Offers Manager */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Tag className="w-4 h-4 text-indigo-600" />
            <span>Special Offers & Promotions</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Only active, currently valid offers appear on your public website. Expired and future-dated offers remain hidden automatically.
          </p>
        </div>

        <form onSubmit={handleCreateOffer} className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-lg border border-slate-200">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Offer Title *</label>
            <input
              type="text"
              required
              value={offerTitle}
              onChange={(e) => setOfferTitle(e.target.value)}
              placeholder="e.g. Weekday Lunch 15% Off"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Discount Type</label>
            <select
              value={offerType}
              onChange={(e) => setOfferType(e.target.value as OfferDiscountType)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            >
              <option value="PERCENT">Percentage Off (%)</option>
              <option value="FLAT">Flat Discount (₹)</option>
              <option value="COMPLIMENTARY">Complimentary Item</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Discount Value ({offerType === 'PERCENT' ? '%' : '₹'})
            </label>
            <input
              type="number"
              min={0}
              max={offerType === 'PERCENT' ? 100 : 10000}
              value={offerValue}
              onChange={(e) => setOfferValue(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Promo Code (Optional)</label>
            <input
              type="text"
              value={offerCode}
              onChange={(e) => setOfferCode(e.target.value.toUpperCase())}
              placeholder="e.g. LUNCH15"
              className="w-full px-3 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Min Order (₹)</label>
            <input
              type="number"
              min={0}
              value={offerMinOrder}
              onChange={(e) => setOfferMinOrder(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Max Discount Cap (₹)</label>
            <input
              type="number"
              min={0}
              value={offerMaxCap}
              onChange={(e) => setOfferMaxCap(Number(e.target.value))}
              disabled={offerType !== 'PERCENT'}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white disabled:opacity-50"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Starts At *</label>
            <input
              type="datetime-local"
              required
              value={offerStartsAt}
              onChange={(e) => setOfferStartsAt(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Ends At *</label>
            <input
              type="datetime-local"
              required
              value={offerEndsAt}
              onChange={(e) => setOfferEndsAt(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">CTA Button Label</label>
            <input
              type="text"
              value={offerCtaLabel}
              onChange={(e) => setOfferCtaLabel(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description & Conditions</label>
            <input
              type="text"
              value={offerDesc}
              onChange={(e) => setOfferDesc(e.target.value)}
              placeholder="Short guest-facing summary"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white mb-2"
            />
            <input
              type="text"
              value={offerConditions}
              onChange={(e) => setOfferConditions(e.target.value)}
              placeholder="Conditions (e.g. Valid on dine-in orders Mon–Thu)"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>

          <div className="flex flex-col justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={offerActive}
                onChange={(e) => setOfferActive(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Enable immediately when valid</span>
            </label>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Offer</span>
            </button>
          </div>
        </form>

        {offers.length === 0 ? (
          <p className="text-xs text-slate-500">
            No offers created yet. The Special Offers section stays hidden until you create an active offer.
          </p>
        ) : (
          <div className="space-y-3">
            {offers.map((offer) => {
              const liveNow = isOfferCurrentlyActive(offer);
              return (
                <div
                  key={offer.offerId}
                  className="p-4 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{offer.title}</span>
                      {offer.promoCode && (
                        <span className="text-[11px] font-mono px-2 py-0.5 bg-slate-100 rounded text-slate-700">
                          {offer.promoCode}
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                          liveNow
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {liveNow ? 'Live on website' : offer.isActive ? 'Scheduled / Expired' : 'Disabled'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      {offer.description || offer.conditions} · Min order ₹{offer.minOrderAmount} · Ends{' '}
                      {new Date(offer.endsAt).toLocaleDateString('en-IN')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleOffer(offer)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                    >
                      {offer.isActive ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteOffer(offer.offerId)}
                      className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                      aria-label="Delete offer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// ====================================================================
// 2. Reservations Queue, Contact Inbox & Review Moderation Panel
// ====================================================================

interface OperationsInboxPanelProps {
  restaurantId: string;
  draft: RestaurantWebsiteContent;
  onChangeDraft: (updater: (prev: RestaurantWebsiteContent) => RestaurantWebsiteContent) => void;
  onlineOrders: OnlineOrder[];
  reservations: TableReservation[];
  contactMessages: ContactMessage[];
  reviews: PublicCustomerReview[];
  reviewerName: string;
  onRefresh: () => Promise<void>;
  onFeedback: (msg: string, isError?: boolean) => void;
}

export const OperationsInboxPanel: React.FC<OperationsInboxPanelProps> = ({
  restaurantId,
  draft,
  onChangeDraft,
  onlineOrders,
  reservations,
  contactMessages,
  reviews,
  reviewerName,
  onRefresh,
  onFeedback,
}) => {
  const [resFilter, setResFilter] = useState<'ALL' | TableReservation['status']>('ALL');
  const [orderFilter, setOrderFilter] = useState<'ALL' | OnlineOrderStatus>('ALL');
  const [staffNotes, setStaffNotes] = useState<Record<string, string>>({});
  const [newSlot, setNewSlot] = useState('19:30');

  const filteredReservations = reservations.filter(
    (r) => resFilter === 'ALL' || r.status === resFilter
  );

  const filteredOnlineOrders = onlineOrders.filter(
    (o) => orderFilter === 'ALL' || o.status === orderFilter
  );

  const handleOnlineOrderStatus = async (orderId: string, nextStatus: OnlineOrderStatus) => {
    await websiteRepository.updateOnlineOrderStatus(orderId, nextStatus, `Updated by ${reviewerName}`);
    await onRefresh();
    onFeedback(`Online order updated to ${nextStatus.replace(/_/g, ' ')}.`);
  };

  const handleDecision = async (
    reservationId: string,
    status: 'CONFIRMED' | 'REJECTED'
  ) => {
    await websiteRepository.updateReservationStatus(
      reservationId,
      status,
      staffNotes[reservationId] || '',
      reviewerName
    );
    await onRefresh();
    onFeedback(
      status === 'CONFIRMED'
        ? 'Reservation confirmed.'
        : 'Reservation marked as rejected.'
    );
  };

  const handleAddTimeSlot = () => {
    if (!newSlot || draft.reservations.timeSlots.includes(newSlot)) return;
    onChangeDraft((prev) => ({
      ...prev,
      reservations: {
        ...prev.reservations,
        timeSlots: [...prev.reservations.timeSlots, newSlot].sort(),
      },
    }));
  };

  const handleRemoveTimeSlot = (slot: string) => {
    onChangeDraft((prev) => ({
      ...prev,
      reservations: {
        ...prev.reservations,
        timeSlots: prev.reservations.timeSlots.filter((s) => s !== slot),
      },
    }));
  };

  return (
    <div className="space-y-8">
      {/* Online Orders Verification & Dispatch Queue */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-indigo-600" />
              <span>Website Online Orders ({onlineOrders.length})</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Verify UPI/online payment references, review delivery addresses, and update live order status for customers.
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded-lg border border-slate-200 p-0.5 bg-slate-50">
            {(
              [
                'ALL',
                'PENDING_VERIFICATION',
                'CONFIRMED',
                'PREPARING',
                'OUT_FOR_DELIVERY',
                'COMPLETED',
              ] as const
            ).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setOrderFilter(status)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md ${
                  orderFilter === status
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status === 'ALL'
                  ? 'All'
                  : status === 'PENDING_VERIFICATION'
                  ? 'Pending Verify'
                  : status.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>

        {filteredOnlineOrders.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            No online orders in this filter yet. Orders placed via the website&apos;s Order Online drawer will appear here instantly.
          </p>
        ) : (
          <div className="space-y-3">
            {filteredOnlineOrders.map((order) => (
              <div
                key={order.orderId}
                className="p-4 rounded-lg border border-slate-200 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {order.orderCode}
                      </span>
                      <span className="text-sm font-bold text-slate-900">
                        {order.customerName}
                      </span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        {order.fulfillmentType}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                          order.status === 'COMPLETED'
                            ? 'bg-emerald-50 text-emerald-700'
                            : order.status === 'CANCELLED'
                            ? 'bg-red-50 text-red-700'
                            : order.status === 'PENDING_VERIFICATION'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {order.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600">
                      Phone: <strong>{order.mobileNumber}</strong> · Paid:{' '}
                      <strong>{formatCurrency(order.totalAmount)}</strong> ({order.paymentMethod.replace(/_/g, ' ')}) · Ref:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {order.paymentReference}
                      </span>
                    </p>

                    <p className="text-xs text-slate-700">
                      Address: {order.deliveryAddress}
                      {order.landmark ? `, Near ${order.landmark}` : ''} · {order.city} {order.pincode}
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {order.items.map((it) => (
                        <span
                          key={it.menuItemId}
                          className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700"
                        >
                          {it.quantity}× {it.name}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {order.status === 'PENDING_VERIFICATION' && (
                      <button
                        type="button"
                        onClick={() => handleOnlineOrderStatus(order.orderId, 'CONFIRMED')}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        Verify Paid &amp; Send to Kitchen
                      </button>
                    )}
                    {order.status === 'CONFIRMED' && (
                      <button
                        type="button"
                        onClick={() => handleOnlineOrderStatus(order.orderId, 'PREPARING')}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
                      >
                        Start Kitchen Prep
                      </button>
                    )}
                    {order.status === 'PREPARING' && (
                      <button
                        type="button"
                        onClick={() =>
                          handleOnlineOrderStatus(order.orderId, 'OUT_FOR_DELIVERY')
                        }
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                      >
                        {order.fulfillmentType === 'PICKUP'
                          ? 'Handover to Cashier (Pickup)'
                          : 'Handover to Cashier (Delivery)'}
                      </button>
                    )}
                    {order.status === 'OUT_FOR_DELIVERY' && (
                      <button
                        type="button"
                        onClick={() => handleOnlineOrderStatus(order.orderId, 'COMPLETED')}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        {order.fulfillmentType === 'PICKUP' ? 'Mark Picked Up' : 'Mark Delivered'}
                      </button>
                    )}
                    {order.status !== 'COMPLETED' && order.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => handleOnlineOrderStatus(order.orderId, 'CANCELLED')}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {/* Reservation Rules Settings */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Table Reservation Settings</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Control capacity limits, advance booking horizon, and bookable time slots.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
            <input
              type="checkbox"
              checked={draft.reservations.enabled}
              onChange={(e) =>
                onChangeDraft((prev) => ({
                  ...prev,
                  reservations: { ...prev.reservations, enabled: e.target.checked },
                }))
              }
              className="rounded border-slate-300"
            />
            <span>Enable Online Reservations</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Max Guests per Booking</label>
            <input
              type="number"
              min={1}
              max={50}
              value={draft.reservations.maxGuests}
              onChange={(e) =>
                onChangeDraft((prev) => ({
                  ...prev,
                  reservations: { ...prev.reservations, maxGuests: Number(e.target.value) || 1 },
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Advance Booking Days</label>
            <input
              type="number"
              min={1}
              max={180}
              value={draft.reservations.advanceBookingDays}
              onChange={(e) =>
                onChangeDraft((prev) => ({
                  ...prev,
                  reservations: {
                    ...prev.reservations,
                    advanceBookingDays: Number(e.target.value) || 1,
                  },
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Max Bookings per Slot</label>
            <input
              type="number"
              min={1}
              max={40}
              value={draft.reservations.maxBookingsPerSlot}
              onChange={(e) =>
                onChangeDraft((prev) => ({
                  ...prev,
                  reservations: {
                    ...prev.reservations,
                    maxBookingsPerSlot: Number(e.target.value) || 1,
                  },
                }))
              }
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Available Time Slots</label>
          <div className="flex flex-wrap gap-2 mb-3">
            {draft.reservations.timeSlots.map((slot) => (
              <span
                key={slot}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-slate-100 text-slate-800 rounded-md"
              >
                <span>{formatTime12Hour(slot)}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveTimeSlot(slot)}
                  className="text-slate-500 hover:text-red-600"
                  aria-label={`Remove ${slot}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2 max-w-xs">
            <input
              type="time"
              value={newSlot}
              onChange={(e) => setNewSlot(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300"
            />
            <button
              type="button"
              onClick={handleAddTimeSlot}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800"
            >
              Add Slot
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Special Instructions Shown to Guests</label>
          <textarea
            rows={2}
            value={draft.reservations.specialInstructions}
            onChange={(e) =>
              onChangeDraft((prev) => ({
                ...prev,
                reservations: { ...prev.reservations, specialInstructions: e.target.value },
              }))
            }
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 resize-none"
          />
        </div>
      </div>

      {/* Live Reservations Queue */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Table Reservation Requests ({reservations.length})
            </h3>
            <p className="text-xs text-slate-500">
              Confirm or reject incoming table requests. Guest mobile numbers are flagged UNVERIFIED until confirmed directly.
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
            {(['ALL', 'PENDING', 'CONFIRMED', 'REJECTED'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setResFilter(status)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md ${
                  resFilter === status
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        {filteredReservations.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">No reservations in this filter.</p>
        ) : (
          <div className="space-y-3">
            {filteredReservations.map((res) => (
              <div
                key={res.reservationId}
                className="p-4 rounded-lg border border-slate-200 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {res.reservationCode}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{res.fullName}</span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800">
                        Phone {res.phoneVerificationStatus}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                          res.status === 'CONFIRMED'
                            ? 'bg-emerald-50 text-emerald-700'
                            : res.status === 'REJECTED'
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {res.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      {res.reservationDate} at {formatTime12Hour(res.reservationTime)} ·{' '}
                      {res.guestCount} guests · Mobile: {res.mobileNumber}
                    </p>
                    {res.specialRequest && (
                      <p className="text-xs text-slate-700 mt-1 italic">
                        Request: “{res.specialRequest}”
                      </p>
                    )}
                    {res.staffNote && (
                      <p className="text-xs text-slate-500 mt-1">Staff note: {res.staffNote}</p>
                    )}
                  </div>

                  {res.status === 'PENDING' && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        placeholder="Optional staff note..."
                        value={staffNotes[res.reservationId] || ''}
                        onChange={(e) =>
                          setStaffNotes((prev) => ({
                            ...prev,
                            [res.reservationId]: e.target.value,
                          }))
                        }
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() => handleDecision(res.reservationId, 'CONFIRMED')}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(res.reservationId, 'REJECTED')}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Contact Messages Inbox */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Mail className="w-4 h-4 text-indigo-600" />
          <span>Contact Form Inquiries ({contactMessages.length})</span>
        </h3>
        {contactMessages.length === 0 ? (
          <p className="text-xs text-slate-500">No inquiries submitted from the public contact form yet.</p>
        ) : (
          <div className="space-y-3">
            {contactMessages.map((msg) => (
              <div key={msg.messageId} className="p-4 rounded-lg border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs">
                    <span className="font-bold text-slate-900">{msg.subject}</span>
                    <span className="text-slate-500 ml-2">
                      from {msg.fullName} ({msg.mobileNumber})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {msg.dpdpConsentGiven ? (
                      <span
                        title={`Consent given at ${msg.dpdpConsentTimestamp || msg.createdAt} (${msg.dpdpNoticeVersion || 'DPDP-2023-v1'})`}
                        className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200"
                      >
                        DPDP Consent Verified ({msg.dpdpNoticeVersion || 'DPDP-2023-v1'})
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                        Pre-Consent Record
                      </span>
                    )}
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {msg.status}
                    </span>
                    {msg.status !== 'RESOLVED' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await websiteRepository.updateContactMessageStatus(msg.messageId, 'RESOLVED');
                          await onRefresh();
                        }}
                        className="text-xs font-semibold text-indigo-600 hover:underline"
                      >
                        Mark Resolved
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{msg.message}</p>
                {msg.dpdpConsentGiven && (
                  <p className="text-[10px] text-slate-500">
                    Purpose: {msg.dpdpPurpose || 'Inquiry response'} · Consented on {new Date(msg.dpdpConsentTimestamp || msg.createdAt).toLocaleString()}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Genuine Customer Reviews Moderation */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Star className="w-4 h-4 text-amber-500" />
            <span>Customer Reviews Moderation ({reviews.length})</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Only reviews you explicitly approve are displayed on your public website. No fake testimonials are ever generated.
          </p>
        </div>

        {reviews.length === 0 ? (
          <p className="text-xs text-slate-500">
            No customer feedback submitted yet. When verified diners submit feedback, you can approve it here.
          </p>
        ) : (
          <div className="space-y-3">
            {reviews.map((rev) => (
              <div
                key={rev.reviewId}
                className="p-4 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    {rev.displayName} · {rev.rating}/5 ★
                  </p>
                  <p className="text-xs text-slate-600 mt-1">“{rev.reviewText}”</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await websiteRepository.setReviewApproval(restaurantId, rev, !rev.isApproved);
                    await onRefresh();
                    onFeedback(rev.isApproved ? 'Review hidden from public site.' : 'Review approved for public site.');
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg shrink-0 ${
                    rev.isApproved
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  {rev.isApproved ? 'Approved (Click to Hide)' : 'Approve for Website'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
