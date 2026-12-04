import React, { useEffect } from 'react';
import { RestaurantWebsiteContent } from '../../types/website';
import { buildRestaurantJsonLd } from '../../services/websiteLogic';

interface PublicWebsiteSEOProps {
  content: RestaurantWebsiteContent;
  slug: string;
}

function upsertMeta(attr: 'name' | 'property', key: string, value: string) {
  if (!value) return;
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', value);
}

function upsertLink(rel: string, href: string) {
  if (!href) return;
  let el = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export const PublicWebsiteSEO: React.FC<PublicWebsiteSEOProps> = ({ content, slug }) => {
  useEffect(() => {
    const title = content.tagline
      ? `${content.restaurantName} — ${content.tagline.slice(0, 48)}`
      : `${content.restaurantName} | Official Restaurant Website`;
    const description = (
      content.shortDescription ||
      content.heroDescription ||
      `${content.restaurantName} in ${content.city || 'town'} — explore our menu, order online, and reserve a table.`
    ).slice(0, 160);

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const canonicalUrl = origin
      ? `${origin}${slug ? `/r/${slug}` : '/'}`
      : `/r/${slug}`;

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertLink('canonical', canonicalUrl);

    upsertMeta('property', 'og:type', 'restaurant.restaurant');
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:site_name', content.restaurantName);

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);

    if (content.heroCoverImageUrl && /^https?:\/\//i.test(content.heroCoverImageUrl)) {
      upsertMeta('property', 'og:image', content.heroCoverImageUrl);
      upsertMeta('name', 'twitter:image', content.heroCoverImageUrl);
    }

    // Schema.org Restaurant JSON-LD (strictly public restaurant data only)
    const scriptId = 'resto-public-website-jsonld';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = scriptId;
      scriptEl.type = 'application/ld+json';
      document.head.appendChild(scriptEl);
    }
    scriptEl.textContent = JSON.stringify(buildRestaurantJsonLd(content, canonicalUrl));

    return () => {
      const existing = document.getElementById(scriptId);
      if (existing) existing.remove();
    };
  }, [content, slug]);

  return null;
};
