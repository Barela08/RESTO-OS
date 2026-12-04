// ====================================================================
// RESTO OS - Cryptographic QR Code Service (SVG & PNG Generation)
// Reliable local QR generation with high-contrast quiet zones,
// validation, deduplication, PNG download, and URL builders.
// ====================================================================

export interface QRVerificationResult {
  valid: boolean;
  errorCode?: 'INVALID_TOKEN' | 'EXPIRED_TOKEN' | 'REVOKED_TOKEN';
  message: string;
  tableId?: string;
  tableNumber?: string;
  isRepeatScan?: boolean;
  existingSessionToken?: string;
  repeatRequestId?: string;
}

export interface QRGenerationResult {
  ok: boolean;
  content: string;
  pngDataUrl: string;
  svgMarkup: string;
  error?: string;
}

export interface FirestoreQRTokenValidation {
  valid: boolean;
  errors: string[];
}

export interface QRRenderOptions {
  width?: number;
  margin?: number;
  darkColor?: string;
  lightColor?: string;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
}

const DEFAULT_QR_OPTIONS: Required<QRRenderOptions> = {
  width: 512,
  margin: 4, // ISO/IEC 18004 standard 4-module quiet zone for fast mobile camera scanning
  darkColor: '#000000',
  lightColor: '#FFFFFF',
  errorCorrectionLevel: 'M', // Optimal density & scannability for URLs on mobile cameras
};

// Maximum safe QR byte length for crisp mobile camera scanning
const MAX_QR_CONTENT_LENGTH = 1800;

type QRCodeModuleLike = {
  toDataURL: (text: string, options?: Record<string, unknown>) => Promise<string>;
  toString: (text: string, options?: Record<string, unknown>) => Promise<string>;
};

let qrModulePromise: Promise<QRCodeModuleLike> | null = null;

async function loadQRCodeLib(): Promise<QRCodeModuleLike> {
  if (!qrModulePromise) {
    qrModulePromise = import('qrcode')
      .then((mod: any) => {
        const lib: QRCodeModuleLike =
          mod?.default && typeof mod.default.toDataURL === 'function'
            ? mod.default
            : mod;
        if (!lib || typeof lib.toDataURL !== 'function' || typeof lib.toString !== 'function') {
          throw new Error('QR code generator library failed to initialize.');
        }
        return lib;
      })
      .catch((err) => {
        // Reset cached promise so a transient chunk-load failure can be retried
        qrModulePromise = null;
        throw err;
      });
  }
  return qrModulePromise;
}

// Cache & in-flight deduplication to avoid duplicate QR generation work
const qrAssetCache = new Map<string, QRGenerationResult>();
const inFlightRequests = new Map<string, Promise<QRGenerationResult>>();
const MAX_CACHE_ENTRIES = 200;

function makeCacheKey(content: string, opts: Required<QRRenderOptions>): string {
  return `${content}|${opts.width}|${opts.margin}|${opts.darkColor}|${opts.lightColor}|${opts.errorCorrectionLevel}`;
}

function setBoundedCache(key: string, value: QRGenerationResult) {
  if (qrAssetCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = qrAssetCache.keys().next().value;
    if (oldestKey !== undefined) {
      qrAssetCache.delete(oldestKey);
    }
  }
  qrAssetCache.set(key, value);
}

/**
 * Resolve a safe base origin for generating scannable QR destination URLs.
 */
export function resolveQRBaseOrigin(explicitOrigin?: string): string {
  const candidate =
    explicitOrigin?.trim() ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  if (!candidate) {
    return '';
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

/**
 * Validates raw QR content (either an http(s) URL, upi:// URI, or non-empty code)
 */
export function validateQRContent(
  content: string,
  options?: { requireHttpUrl?: boolean }
): { valid: boolean; normalized: string; error?: string } {
  if (typeof content !== 'string') {
    return { valid: false, normalized: '', error: 'QR content is missing.' };
  }
  const normalized = content.trim();
  if (!normalized) {
    return { valid: false, normalized: '', error: 'QR content cannot be empty.' };
  }
  if (normalized.length > MAX_QR_CONTENT_LENGTH) {
    return {
      valid: false,
      normalized: '',
      error: `QR content exceeds maximum scannable length (${MAX_QR_CONTENT_LENGTH} characters).`,
    };
  }
  if (options?.requireHttpUrl) {
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, normalized: '', error: 'QR destination URL must use http:// or https://.' };
      }
      if (!parsed.hostname) {
        return { valid: false, normalized: '', error: 'QR destination URL is missing a valid hostname.' };
      }
    } catch {
      return { valid: false, normalized: '', error: 'QR destination URL is malformed.' };
    }
  }
  return { valid: true, normalized };
}

/**
 * Build canonical scannable Table QR destination URL
 */
export function buildTableQRUrl(params: {
  origin?: string;
  restaurantId?: string;
  tableId?: string;
  tokenHash?: string;
}): { ok: boolean; url: string; error?: string } {
  const baseOrigin = resolveQRBaseOrigin(params.origin);
  if (!baseOrigin) {
    return { ok: false, url: '', error: 'Unable to determine a valid web origin for the Table QR URL.' };
  }
  const restaurantId = (params.restaurantId || '').trim();
  const tableId = (params.tableId || '').trim();
  const tokenHash = (params.tokenHash || '').trim();

  if (!restaurantId) {
    return { ok: false, url: '', error: 'Missing restaurant ID for Table QR.' };
  }
  if (!tableId) {
    return { ok: false, url: '', error: 'Missing table ID for Table QR.' };
  }
  if (!tokenHash) {
    return { ok: false, url: '', error: 'QR token has not been generated for this table yet.' };
  }

  const url = `${baseOrigin}/order?restaurantId=${encodeURIComponent(restaurantId)}&tableId=${encodeURIComponent(tableId)}&token=${encodeURIComponent(tokenHash)}`;
  const check = validateQRContent(url, { requireHttpUrl: true });
  if (!check.valid) {
    return { ok: false, url: '', error: check.error };
  }
  return { ok: true, url: check.normalized };
}

/**
 * Build canonical scannable Restaurant Showcase QR destination URL
 */
export function buildRestaurantQRUrl(params: {
  origin?: string;
  restaurantId?: string;
}): { ok: boolean; url: string; error?: string } {
  const baseOrigin = resolveQRBaseOrigin(params.origin);
  if (!baseOrigin) {
    return { ok: false, url: '', error: 'Unable to determine a valid web origin for the Restaurant QR URL.' };
  }
  const restaurantId = (params.restaurantId || '').trim();
  if (!restaurantId) {
    return { ok: false, url: '', error: 'Missing restaurant ID for Restaurant QR.' };
  }
  const url = `${baseOrigin}/home?restaurantId=${encodeURIComponent(restaurantId)}`;
  return { ok: true, url };
}

/**
 * Build canonical scannable Customer Digital Menu QR destination URL
 */
export function buildMenuQRUrl(params: {
  origin?: string;
  restaurantId?: string;
}): { ok: boolean; url: string; error?: string } {
  const baseOrigin = resolveQRBaseOrigin(params.origin);
  if (!baseOrigin) {
    return { ok: false, url: '', error: 'Unable to determine a valid web origin for the Menu QR URL.' };
  }
  const restaurantId = (params.restaurantId || '').trim();
  if (!restaurantId) {
    return { ok: false, url: '', error: 'Missing restaurant ID for Customer Menu QR.' };
  }
  const url = `${baseOrigin}/menu?restaurantId=${encodeURIComponent(restaurantId)}`;
  return { ok: true, url };
}

/**
 * Validate Firestore qrTokens document payload against firestore.rules schema constraints
 * so broken or incomplete QR records are never stored.
 */
export function validateFirestoreQRTokenPayload(payload: {
  tokenId?: string;
  restaurantId?: string;
  tableId?: string;
  tableNumber?: string;
  tokenHash?: string;
  isRevoked?: boolean;
  qrImageUrl?: string;
}): FirestoreQRTokenValidation {
  const errors: string[] = [];

  if (!payload.tokenId || typeof payload.tokenId !== 'string' || payload.tokenId.length > 50) {
    errors.push('tokenId must be a non-empty string up to 50 characters.');
  }
  if (!payload.restaurantId || typeof payload.restaurantId !== 'string' || payload.restaurantId.length > 50) {
    errors.push('restaurantId must be a non-empty string up to 50 characters.');
  }
  if (!payload.tableId || typeof payload.tableId !== 'string' || payload.tableId.length > 50) {
    errors.push('tableId must be a non-empty string up to 50 characters.');
  }
  if (!payload.tableNumber || typeof payload.tableNumber !== 'string' || payload.tableNumber.length > 20) {
    errors.push('tableNumber must be a non-empty string up to 20 characters.');
  }
  if (!payload.tokenHash || typeof payload.tokenHash !== 'string' || payload.tokenHash.length > 128) {
    errors.push('tokenHash must be a non-empty string up to 128 characters.');
  }
  if (typeof payload.isRevoked !== 'boolean') {
    errors.push('isRevoked must be a boolean.');
  }
  if (
    payload.qrImageUrl !== undefined &&
    payload.qrImageUrl !== null &&
    (typeof payload.qrImageUrl !== 'string' ||
      payload.qrImageUrl.length < 5 ||
      payload.qrImageUrl.length > 500)
  ) {
    errors.push('qrImageUrl, when provided, must be between 5 and 500 characters.');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Generates a compact Firestore-compliant tokenId (guaranteed <= 50 chars)
 */
export function createSafeQRTokenId(prefix: string, tableId: string, suffix?: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 10);
  const cleanTable = tableId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  const cleanSuffix = (suffix || Math.random().toString(36).slice(2, 10))
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 16);
  const combined = `${cleanPrefix}-${cleanTable}-${cleanSuffix}`;
  return combined.slice(0, 50);
}

/**
 * Ensures SVG output scales cleanly inside responsive containers while preserving
 * crisp module edges and pure white quiet-zone contrast.
 */
function normalizeQrSvg(rawSvg: string, lightColor: string): string {
  const trimmed = rawSvg.trim();
  if (!trimmed.startsWith('<svg')) {
    return '';
  }
  return trimmed.replace(
    /<svg\b([^>]*)>/i,
    `<svg$1 role="img" style="width:100%;height:100%;display:block;background:${lightColor};shape-rendering:crispEdges;">`
  );
}

export class QRService {
  /**
   * Clears cached generated QR assets (useful for retry or testing).
   */
  public static clearCache(content?: string): void {
    if (!content) {
      qrAssetCache.clear();
      return;
    }
    for (const key of Array.from(qrAssetCache.keys())) {
      if (key.startsWith(`${content}|`)) {
        qrAssetCache.delete(key);
      }
    }
  }

  /**
   * Generates a 256-bit cryptographic hash token for a table
   */
  public static async generateDailyTokenHash(
    restaurantId: string,
    tableId: string,
    dateStr: string
  ): Promise<string> {
    const nonce =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
    const raw = `${restaurantId}:${tableId}:${dateStr}:${nonce}`;
    if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
      const encoder = new TextEncoder();
      const data = encoder.encode(raw);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return `qr-${tableId}-${dateStr}-${Math.random().toString(36).slice(2, 12)}`;
  }

  /**
   * Generates BOTH high-resolution PNG Data URL and crisp SVG markup in a single deduplicated call.
   * Guarantees valid non-empty output or returns a structured error (never silent blank state).
   */
  public static async generateQRAssets(
    contentUrl: string,
    options?: QRRenderOptions & { requireHttpUrl?: boolean; bypassCache?: boolean }
  ): Promise<QRGenerationResult> {
    const validation = validateQRContent(contentUrl, {
      requireHttpUrl: options?.requireHttpUrl,
    });
    if (!validation.valid) {
      return {
        ok: false,
        content: '',
        pngDataUrl: '',
        svgMarkup: '',
        error: validation.error || 'Invalid QR content.',
      };
    }

    const opts: Required<QRRenderOptions> = {
      width: options?.width ?? DEFAULT_QR_OPTIONS.width,
      margin: options?.margin ?? DEFAULT_QR_OPTIONS.margin,
      darkColor: options?.darkColor ?? DEFAULT_QR_OPTIONS.darkColor,
      lightColor: options?.lightColor ?? DEFAULT_QR_OPTIONS.lightColor,
      errorCorrectionLevel:
        options?.errorCorrectionLevel ?? DEFAULT_QR_OPTIONS.errorCorrectionLevel,
    };

    const cacheKey = makeCacheKey(validation.normalized, opts);
    if (!options?.bypassCache) {
      const cached = qrAssetCache.get(cacheKey);
      if (cached && cached.ok && cached.pngDataUrl && cached.svgMarkup) {
        return cached;
      }
      const inFlight = inFlightRequests.get(cacheKey);
      if (inFlight) {
        return inFlight;
      }
    }

    const task = (async (): Promise<QRGenerationResult> => {
      try {
        const QRCode = await loadQRCodeLib();
        const qrLibOptions = {
          width: opts.width,
          margin: opts.margin,
          color: {
            dark: opts.darkColor,
            light: opts.lightColor,
          },
          errorCorrectionLevel: opts.errorCorrectionLevel,
        };

        const [pngDataUrl, rawSvg] = await Promise.all([
          QRCode.toDataURL(validation.normalized, { ...qrLibOptions, type: 'image/png' }),
          QRCode.toString(validation.normalized, { ...qrLibOptions, type: 'svg' }),
        ]);

        const svgMarkup = normalizeQrSvg(rawSvg, opts.lightColor);
        const isValidPng =
          typeof pngDataUrl === 'string' && pngDataUrl.startsWith('data:image/png;base64,') && pngDataUrl.length > 100;
        const isValidSvg = typeof svgMarkup === 'string' && svgMarkup.includes('<svg') && svgMarkup.includes('</svg>');

        if (!isValidPng || !isValidSvg) {
          return {
            ok: false,
            content: validation.normalized,
            pngDataUrl: isValidPng ? pngDataUrl : '',
            svgMarkup: isValidSvg ? svgMarkup : '',
            error: 'Generated QR image data was incomplete. Please retry.',
          };
        }

        const result: QRGenerationResult = {
          ok: true,
          content: validation.normalized,
          pngDataUrl,
          svgMarkup,
        };
        setBoundedCache(cacheKey, result);
        return result;
      } catch (err) {
        console.error('[QRService] Failed to generate QR code:', err);
        return {
          ok: false,
          content: validation.normalized,
          pngDataUrl: '',
          svgMarkup: '',
          error: err instanceof Error ? err.message : 'Unable to generate QR code.',
        };
      } finally {
        inFlightRequests.delete(cacheKey);
      }
    })();

    inFlightRequests.set(cacheKey, task);
    return task;
  }

  /**
   * Generates a high-resolution PNG QR Code Data URL for print or display.
   * Preserved for backward compatibility with existing callers.
   */
  public static async generateQRCodeDataUrl(
    contentUrl: string,
    options?: QRRenderOptions
  ): Promise<string> {
    const result = await this.generateQRAssets(contentUrl, options);
    return result.ok ? result.pngDataUrl : '';
  }

  /**
   * Generates crisp vector SVG QR Code markup for lossless display and print.
   */
  public static async generateQRCodeSvg(
    contentUrl: string,
    options?: QRRenderOptions
  ): Promise<string> {
    const result = await this.generateQRAssets(contentUrl, options);
    return result.ok ? result.svgMarkup : '';
  }

  /**
   * Downloads a generated PNG Data URL cleanly with a sanitized filename.
   */
  public static downloadPngDataUrl(pngDataUrl: string, fileName: string): boolean {
    if (
      typeof document === 'undefined' ||
      !pngDataUrl ||
      !pngDataUrl.startsWith('data:image/png;base64,')
    ) {
      return false;
    }
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '-');
    const finalName = safeName.endsWith('.png') ? safeName : `${safeName}.png`;
    const link = document.createElement('a');
    link.href = pngDataUrl;
    link.download = finalName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  }

  /**
   * Prints a single standalone QR standee card without using window.open()
   * (uses a hidden print iframe so it works inside sandboxed iframes too).
   */
  public static printSingleQRCard(params: {
    title: string;
    subtitle?: string;
    restaurantName: string;
    qrDataUrl: string;
    footerNote?: string;
    url?: string;
  }): boolean {
    if (typeof document === 'undefined' || !params.qrDataUrl) {
      return false;
    }

    const escapeHtml = (value: string) =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      window.print();
      return true;
    }

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(params.title)} – ${escapeHtml(params.restaurantName)}</title>
    <style>
      body { margin: 0; padding: 32px; font-family: system-ui, -apple-system, sans-serif; background: #fff; color: #0f172a; display: flex; justify-content: center; }
      .card { width: 340px; border: 2px solid #0f172a; border-radius: 20px; padding: 28px 24px; text-align: center; background: #fff; }
      .badge { display: inline-block; background: #0f172a; color: #fff; padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 800; letter-spacing: 0.06em; margin-bottom: 14px; }
      .qr-box { background: #fff; padding: 14px; border: 2px solid #0f172a; border-radius: 16px; display: inline-block; margin: 8px 0 16px; }
      .qr-box img { width: 240px; height: 240px; display: block; }
      h1 { margin: 0 0 6px; font-size: 19px; font-weight: 800; }
      p { margin: 0 0 6px; font-size: 13px; color: #475569; }
      .foot { margin-top: 12px; padding-top: 10px; border-top: 1px dashed #cbd5e1; font-size: 11px; color: #64748b; word-break: break-all; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="badge">${escapeHtml(params.title)}</div>
      <div class="qr-box">
        <img src="${params.qrDataUrl}" alt="${escapeHtml(params.title)} QR Code" />
      </div>
      <h1>${escapeHtml(params.restaurantName)}</h1>
      ${params.subtitle ? `<p>${escapeHtml(params.subtitle)}</p>` : ''}
      <p><strong>Scan with your phone camera</strong></p>
      ${params.footerNote ? `<div class="foot">${escapeHtml(params.footerNote)}</div>` : ''}
    </div>
  </body>
</html>`);
    doc.close();

    const triggerPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1000);
      }
    };

    const img = doc.querySelector('img');
    if (img && !img.complete) {
      img.onload = triggerPrint;
      img.onerror = triggerPrint;
    } else {
      setTimeout(triggerPrint, 100);
    }

    return true;
  }

  /**
   * Calculates remaining validity until midnight restaurant-local time
   */
  public static getTimeUntilMidnight(): string {
    const now = new Date();
    const midnight = new Date();
    midnight.setHours(23, 59, 59, 999);
    const diffMs = midnight.getTime() - now.getTime();
    if (diffMs <= 0) return 'Expired';
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `${hours}h ${minutes}m`;
  }
}
