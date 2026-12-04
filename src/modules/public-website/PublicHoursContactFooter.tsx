import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
} from 'lucide-react';
import { OpeningStatusResult, RestaurantWebsiteContent } from '../../types/website';
import { formatTime12Hour } from '../../services/websiteLogic';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { Modal } from '../../components/ui/Modal';
import { PublicNavLink } from './PublicWebsiteHeader';

interface PublicHoursContactFooterProps {
  restaurantId: string;
  content: RestaurantWebsiteContent;
  openingStatus: OpeningStatusResult;
  navLinks: PublicNavLink[];
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  isDark: boolean;
  onNavigateSection: (sectionId: string) => void;
}

export const PublicHoursContactFooter: React.FC<PublicHoursContactFooterProps> = ({
  restaurantId,
  content,
  openingStatus,
  navLinks,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
  isDark,
  onNavigateSection,
}) => {
  // Contact form state
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [sending, setSending] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactSent, setContactSent] = useState(false);

  // Legal modal state
  const [legalModal, setLegalModal] = useState<'PRIVACY' | 'TERMS' | null>(null);

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    setSending(true);
    try {
      await websiteRepository.submitContactMessage(restaurantId, {
        fullName,
        mobileNumber,
        subject,
        message,
        honeypot,
      });
      setContactSent(true);
      setFullName('');
      setMobileNumber('');
      setSubject('');
      setMessage('');
    } catch (err: unknown) {
      setContactError((err as Error).message || 'Could not send your message.');
    } finally {
      setSending(false);
    }
  };

  const cleanWhatsappDigits = (content.whatsappNumber || '').replace(/\D/g, '');
  const whatsappUrl =
    cleanWhatsappDigits.length >= 10
      ? `https://wa.me/${cleanWhatsappDigits}`
      : '';

  const socialEntries = [
    { key: 'instagram', label: 'Instagram', url: content.socialLinks?.instagram },
    { key: 'facebook', label: 'Facebook', url: content.socialLinks?.facebook },
    { key: 'twitter', label: 'X / Twitter', url: content.socialLinks?.twitter },
    { key: 'youtube', label: 'YouTube', url: content.socialLinks?.youtube },
  ].filter((s): s is { key: string; label: string; url: string } =>
    Boolean(s.url && /^https?:\/\//i.test(s.url.trim()))
  );

  return (
    <>
      {/* Opening Hours + Location & Contact Section */}
      {content.visibility.contact && (
        <section
          id="contact"
          className="py-20 lg:py-24"
          style={{
            backgroundColor: surfaceColor,
            borderBottom: `1px solid ${borderColor}`,
          }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16">
              {/* Opening Hours & Visit Details */}
              <div className="lg:col-span-5 space-y-10">
                {/* Opening Hours */}
                <div>
                  <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                    Hours of Service
                  </p>
                  <h2
                    className="text-3xl font-semibold tracking-tight"
                    style={{ color: textColor, fontFamily: headingFont }}
                  >
                    Opening Hours
                  </h2>

                  <div className="mt-3 flex items-center gap-2 text-xs font-medium" style={{ color: mutedTextColor }}>
                    <Clock className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                    <span style={{ color: textColor }}>{openingStatus.statusLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{openingStatus.detailLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{openingStatus.timezone}</span>
                  </div>

                  <dl
                    className="mt-5 divide-y text-sm"
                    style={{ borderColor }}
                  >
                    {content.openingHours.map((slot) => {
                      const isToday = slot.day === openingStatus.currentDay;
                      return (
                        <div
                          key={slot.day}
                          className="py-2.5 flex items-center justify-between gap-4"
                          style={{ borderColor }}
                        >
                          <dt
                            className={isToday ? 'font-semibold' : 'font-normal'}
                            style={{ color: isToday ? primaryColor : textColor }}
                          >
                            {slot.label}
                            {isToday && <span className="ml-2 text-xs font-normal">(Today)</span>}
                          </dt>
                          <dd className="tabular-nums text-xs sm:text-sm" style={{ color: mutedTextColor }}>
                            {slot.isClosed
                              ? 'Closed'
                              : `${formatTime12Hour(slot.openTime)} – ${formatTime12Hour(slot.closeTime)}`}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>

                  {content.holidayHours && content.holidayHours.length > 0 && (
                    <div className="mt-5 pt-4" style={{ borderTop: `1px solid ${borderColor}` }}>
                      <p className="text-xs font-semibold mb-2" style={{ color: textColor }}>
                        Special Holiday Hours
                      </p>
                      <ul className="space-y-1.5 text-xs" style={{ color: mutedTextColor }}>
                        {content.holidayHours.map((h) => (
                          <li key={h.id} className="flex items-center justify-between gap-3">
                            <span>
                              {h.label} ({h.date})
                            </span>
                            <span className="tabular-nums">
                              {h.isClosed
                                ? 'Closed'
                                : `${formatTime12Hour(h.openTime || '')} – ${formatTime12Hour(h.closeTime || '')}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Location & Direct Contact Details */}
                <div className="pt-8" style={{ borderTop: `1px solid ${borderColor}` }}>
                  <p className="text-xs font-semibold tracking-widest uppercase mb-2" style={{ color: primaryColor }}>
                    Find Us
                  </p>
                  <h3
                    className="text-2xl font-semibold tracking-tight mb-5"
                    style={{ color: textColor, fontFamily: headingFont }}
                  >
                    Location & Contact
                  </h3>

                  <div className="space-y-4 text-sm">
                    {content.publicAddress && (
                      <div className="flex items-start gap-3">
                        <MapPin className="w-4 h-4 mt-1 shrink-0" style={{ color: primaryColor }} />
                        <div>
                          <p style={{ color: textColor }}>{content.publicAddress}</p>
                          {content.city && (
                            <p className="text-xs mt-0.5" style={{ color: mutedTextColor }}>
                              {content.city}
                            </p>
                          )}
                          {content.googleMapsUrl && (
                            <a
                              href={content.googleMapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 mt-1.5 text-xs font-semibold hover:underline"
                              style={{ color: primaryColor }}
                            >
                              <span>Open in Google Maps</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {content.publicPhone && (
                      <div className="flex items-center gap-3">
                        <Phone className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                        <a
                          href={`tel:${content.publicPhone}`}
                          className="hover:underline tabular-nums"
                          style={{ color: textColor }}
                        >
                          {content.publicPhone}
                        </a>
                      </div>
                    )}

                    {whatsappUrl && (
                      <div className="flex items-center gap-3">
                        <MessageCircle className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                        <a
                          href={whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline font-medium"
                          style={{ color: textColor }}
                        >
                          Message us on WhatsApp
                        </a>
                      </div>
                    )}

                    {content.showPublicEmail && content.publicEmail && (
                      <div className="flex items-center gap-3">
                        <Mail className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                        <a
                          href={`mailto:${content.publicEmail}`}
                          className="hover:underline"
                          style={{ color: textColor }}
                        >
                          {content.publicEmail}
                        </a>
                      </div>
                    )}

                    {socialEntries.length > 0 && (
                      <div className="pt-2 flex flex-wrap items-center gap-4 text-xs font-semibold">
                        {socialEntries.map((s) => (
                          <a
                            key={s.key}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:underline"
                            style={{ color: primaryColor }}
                          >
                            {s.label}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Column: Private Contact Form */}
              <div className="lg:col-span-7">
                <div
                  className="p-6 sm:p-8 rounded-lg"
                  style={{
                    backgroundColor: isDark ? '#12100E' : '#FAF8F5',
                    border: `1px solid ${borderColor}`,
                  }}
                >
                  <h3
                    className="text-2xl font-semibold mb-2"
                    style={{ color: textColor, fontFamily: headingFont }}
                  >
                    Send an Inquiry
                  </h3>
                  <p className="text-sm mb-6" style={{ color: mutedTextColor }}>
                    Questions about private events, dietary needs, or catering? Leave us a message and our restaurant staff will reach back out.
                  </p>

                  {contactSent ? (
                    <div className="space-y-4 py-4">
                      <div className="flex items-start gap-3">
                        <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5" style={{ color: primaryColor }} />
                        <div>
                          <p className="text-base font-semibold" style={{ color: textColor }}>
                            Message Sent Successfully
                          </p>
                          <p className="text-sm mt-1" style={{ color: mutedTextColor }}>
                            Thank you for writing to {content.restaurantName}. Your message has been securely delivered to our management team.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setContactSent(false)}
                        className={`px-4 py-2 text-xs font-semibold text-white ${buttonRadiusClass}`}
                        style={{ backgroundColor: primaryColor }}
                      >
                        Send Another Inquiry
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleContactSubmit} className="space-y-4">
                      {contactError && (
                        <div
                          role="alert"
                          className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
                        >
                          {contactError}
                        </div>
                      )}

                      {/* Hidden spam honeypot field */}
                      <div className="hidden" aria-hidden="true">
                        <label htmlFor="contact-website-field">Website</label>
                        <input
                          id="contact-website-field"
                          type="text"
                          tabIndex={-1}
                          autoComplete="off"
                          value={honeypot}
                          onChange={(e) => setHoneypot(e.target.value)}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label
                            htmlFor="contact-name"
                            className="block text-xs font-semibold mb-1.5"
                            style={{ color: textColor }}
                          >
                            Your Name *
                          </label>
                          <input
                            id="contact-name"
                            type="text"
                            required
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Full name"
                            className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                            style={{
                              backgroundColor: surfaceColor,
                              border: `1px solid ${borderColor}`,
                              color: textColor,
                            }}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="contact-mobile"
                            className="block text-xs font-semibold mb-1.5"
                            style={{ color: textColor }}
                          >
                            Mobile Number *
                          </label>
                          <input
                            id="contact-mobile"
                            type="tel"
                            required
                            value={mobileNumber}
                            onChange={(e) => setMobileNumber(e.target.value)}
                            placeholder="10-digit mobile number"
                            className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                            style={{
                              backgroundColor: surfaceColor,
                              border: `1px solid ${borderColor}`,
                              color: textColor,
                            }}
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="contact-subject"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Subject *
                        </label>
                        <input
                          id="contact-subject"
                          type="text"
                          required
                          value={subject}
                          onChange={(e) => setSubject(e.target.value)}
                          placeholder="e.g. Private dinner inquiry, allergen question..."
                          className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none"
                          style={{
                            backgroundColor: surfaceColor,
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="contact-message"
                          className="block text-xs font-semibold mb-1.5"
                          style={{ color: textColor }}
                        >
                          Message *
                        </label>
                        <textarea
                          id="contact-message"
                          rows={4}
                          required
                          maxLength={1000}
                          value={message}
                          onChange={(e) => setMessage(e.target.value)}
                          placeholder="Tell us how we can help..."
                          className="w-full px-3.5 py-2.5 text-sm rounded-md focus:outline-none resize-none"
                          style={{
                            backgroundColor: surfaceColor,
                            border: `1px solid ${borderColor}`,
                            color: textColor,
                          }}
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={sending}
                        className={`px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 ${buttonRadiusClass}`}
                        style={{ backgroundColor: primaryColor }}
                      >
                        {sending ? 'Sending...' : 'Send Message'}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Editorial Restaurant Footer */}
      <footer
        className="py-16"
        style={{
          backgroundColor: isDark ? '#0D0B0A' : '#1A1613',
          color: '#E7E0D6',
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 pb-12 border-b border-white/10">
            {/* Brand Summary */}
            <div className="lg:col-span-4 space-y-4">
              <div className="flex items-center gap-3">
                {content.logoUrl ? (
                  <img
                    src={content.logoUrl}
                    alt={`${content.restaurantName} logo`}
                    className="w-10 h-10 object-cover rounded-md border border-white/15"
                  />
                ) : (
                  <div
                    className="w-9 h-9 rounded-md flex items-center justify-center text-white font-semibold"
                    style={{ backgroundColor: primaryColor, fontFamily: headingFont }}
                    aria-hidden="true"
                  >
                    {content.restaurantName.charAt(0).toUpperCase()}
                  </div>
                )}
                <span
                  className="text-lg font-semibold text-white"
                  style={{ fontFamily: headingFont }}
                >
                  {content.restaurantName}
                </span>
              </div>

              <p className="text-sm text-stone-400 leading-relaxed max-w-sm">
                {content.shortDescription || content.tagline}
              </p>

              {socialEntries.length > 0 && (
                <div className="flex flex-wrap gap-4 pt-1 text-xs font-medium text-stone-300">
                  {socialEntries.map((s) => (
                    <a
                      key={s.key}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-white underline-offset-4 hover:underline"
                    >
                      {s.label}
                    </a>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Navigation */}
            <div className="lg:col-span-3">
              <h4 className="text-xs font-semibold uppercase tracking-widest text-stone-400 mb-4">
                Explore
              </h4>
              <ul className="space-y-2.5 text-sm text-stone-300">
                {navLinks.map((link) => (
                  <li key={link.id}>
                    <a
                      href={`#${link.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onNavigateSection(link.id);
                      }}
                      className="hover:text-white transition-colors"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
                <li>
                  <Link to="/home" className="hover:text-white transition-colors">
                    QR Dining Portal
                  </Link>
                </li>
                <li>
                  <Link to="/staff/login" className="hover:text-white transition-colors">
                    Staff Terminal
                  </Link>
                </li>
              </ul>
            </div>

            {/* Contact Info */}
            <div className="lg:col-span-3">
              <h4 className="text-xs font-semibold uppercase tracking-widest text-stone-400 mb-4">
                Contact
              </h4>
              <div className="space-y-2.5 text-sm text-stone-300">
                {content.publicAddress && <p>{content.publicAddress}</p>}
                {content.city && <p className="text-stone-400">{content.city}</p>}
                {content.publicPhone && (
                  <p>
                    <a href={`tel:${content.publicPhone}`} className="hover:text-white tabular-nums">
                      {content.publicPhone}
                    </a>
                  </p>
                )}
                {content.showPublicEmail && content.publicEmail && (
                  <p>
                    <a href={`mailto:${content.publicEmail}`} className="hover:text-white">
                      {content.publicEmail}
                    </a>
                  </p>
                )}
              </div>
            </div>

            {/* Opening Hours Summary */}
            <div className="lg:col-span-2">
              <h4 className="text-xs font-semibold uppercase tracking-widest text-stone-400 mb-4">
                Hours
              </h4>
              <div className="space-y-1.5 text-xs text-stone-300">
                <p className="text-white font-medium">{openingStatus.statusLabel}</p>
                <p className="text-stone-400">{openingStatus.detailLabel}</p>
              </div>
            </div>
          </div>

          <div className="pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-stone-400">
            <p>
              © {new Date().getFullYear()} {content.restaurantName}. All rights reserved. Powered by{' '}
              <span className="text-stone-200 font-semibold">RESTO OS</span> — a product of{' '}
              <span className="text-amber-400 font-semibold">HackifyPro</span>.
            </p>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() => setLegalModal('PRIVACY')}
                className="hover:text-white transition-colors"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalModal('TERMS')}
                className="hover:text-white transition-colors"
              >
                Terms & Conditions
              </button>
            </div>
          </div>
        </div>
      </footer>

      {/* Privacy Policy & Terms Modal */}
      {legalModal && (
        <Modal
          isOpen={!!legalModal}
          onClose={() => setLegalModal(null)}
          title={legalModal === 'PRIVACY' ? 'Privacy Policy' : 'Terms & Conditions'}
          description={content.restaurantName}
        >
          <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
            {legalModal === 'PRIVACY' ? content.privacyPolicyText : content.termsText}
          </p>
        </Modal>
      )}
    </>
  );
};
