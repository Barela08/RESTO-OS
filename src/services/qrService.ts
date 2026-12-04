// ====================================================================
// RESTO OS - Cryptographic & High-Contrast QR Code Service
// Produces deterministic SVG vector paths & PNG data URLs reliably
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

export interface QRValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export interface QRCodeAssets {
  content: string;
  moduleCount: number;
  quietZone: number;
  svgViewBox: string;
  svgPath: string;
  svgString: string;
  svgDataUrl: string;
  pngDataUrl: string;
}

const DEFAULT_PUBLIC_ORIGIN = 'https://restoos-kohl.vercel.app';
const QR_DARK_COLOR = '#0B1220';
const QR_LIGHT_COLOR = '#FFFFFF';
const QR_QUIET_ZONE = 3;
const QR_PNG_WIDTH = 440;

export class QRService {
  private static assetCache: Map<string, Promise<QRCodeAssets>> = new Map();
  private static qrcodeModulePromise: Promise<any> | null = null;

  private static async getQRCodeModule(): Promise<any> {
    if (!this.qrcodeModulePromise) {
      this.qrcodeModulePromise = import('qrcode')
        .then((mod: any) => {
          const resolved = mod?.default && typeof mod.default.create === 'function' ? mod.default : mod;
          if (!resolved || typeof resolved.create !== 'function') {
            throw new Error('QR code library failed to initialize.');
          }
          return resolved;
        })
        .catch((err) => {
          this.qrcodeModulePromise = null;
          throw err;
        });
    }
    return this.qrcodeModulePromise;
  }

  private static resolveOrigin(explicitOrigin?: string): string {
    if (explicitOrigin && explicitOrigin.trim()) {
      return explicitOrigin.trim().replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return DEFAULT_PUBLIC_ORIGIN;
  }

  /**
   * Builds canonical Table Ordering QR URL
   */
  public static buildTableOrderUrl(params: {
    restaurantId: string;
    tableId: string;
    tokenHash: string;
    origin?: string;
  }): string {
    const restId = (params.restaurantId || '').trim();
    const tableId = (params.tableId || '').trim();
    const tokenHash = (params.tokenHash || '').trim();
    if (!restId || !tableId || !tokenHash) return '';

    const base = this.resolveOrigin(params.origin);
    return `${base}/order?restaurantId=${encodeURIComponent(restId)}&tableId=${encodeURIComponent(
      tableId
    )}&token=${encodeURIComponent(tokenHash)}`;
  }

  /**
   * Builds canonical Restaurant Entry QR URL
   */
  public static buildRestaurantQrUrl(params: {
    restaurantId: string;
    origin?: string;
  }): string {
    const restId = (params.restaurantId || '').trim();
    if (!restId) return '';
    const base = this.resolveOrigin(params.origin);
    return `${base}/home?restaurantId=${encodeURIComponent(restId)}`;
  }

  /**
   * Builds canonical Customer Menu QR URL
   */
  public static buildMenuQrUrl(params: {
    restaurantId: string;
    origin?: string;
  }): string {
    const restId = (params.restaurantId || '').trim();
    if (!restId) return '';
    const base = this.resolveOrigin(params.origin);
    return `${base}/menu?restaurantId=${encodeURIComponent(restId)}`;
  }

  /**
   * Validates QR payload strings (HTTP(S) URLs, UPI payment URIs, or alphanumeric voucher codes)
   */
  public static validateQRContent(rawContent: string | null | undefined): QRValidationResult {
    if (typeof rawContent !== 'string') {
      return { valid: false, normalized: '', reason: 'QR content is missing.' };
    }

    const content = rawContent.trim();
    if (!content) {
      return { valid: false, normalized: '', reason: 'QR content cannot be empty.' };
    }

    if (content.length > 2048) {
      return { valid: false, normalized: '', reason: 'QR payload exceeds safe length limit.' };
    }

    const lower = content.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
      return { valid: false, normalized: '', reason: 'Unsupported or unsafe QR URI scheme.' };
    }

    if (content.includes('undefined') || content.includes('null')) {
      try {
        const parsed = new URL(content);
        for (const [, v] of parsed.searchParams.entries()) {
          if (v === 'undefined' || v === 'null' || v.trim() === '') {
            return {
              valid: false,
              normalized: '',
              reason: 'QR link is missing required restaurant, table, or token parameters.',
            };
          }
        }
      } catch {
        // Non-URL code string handled below
      }
    }

    if (/^https?:\/\//i.test(content)) {
      try {
        const parsed = new URL(content);
        if (!parsed.hostname) {
          return { valid: false, normalized: '', reason: 'QR URL must include a valid host.' };
        }
        return { valid: true, normalized: parsed.toString() };
      } catch {
        return { valid: false, normalized: '', reason: 'QR link is not a valid HTTP/HTTPS URL.' };
      }
    }

    if (lower.startsWith('upi://')) {
      try {
        const queryIdx = content.indexOf('?');
        const params = new URLSearchParams(queryIdx >= 0 ? content.slice(queryIdx + 1) : '');
        const pa = (params.get('pa') || '').trim();
        if (!pa || !pa.includes('@')) {
          return { valid: false, normalized: '', reason: 'UPI payment QR requires a valid merchant UPI ID (pa).' };
        }
        return { valid: true, normalized: content };
      } catch {
        return { valid: false, normalized: '', reason: 'Invalid UPI payment URI format.' };
      }
    }

    // Voucher / redemption codes or custom short payloads
    if (content.includes('://')) {
      return { valid: false, normalized: '', reason: 'Unsupported URL protocol in QR data.' };
    }

    return { valid: true, normalized: content };
  }

  private static buildSvgPathFromModules(
    size: number,
    data: Uint8Array | number[],
    quietZone: number
  ): string {
    const parts: string[] = [];
    for (let r = 0; r < size; r++) {
      let runStart = -1;
      for (let c = 0; c <= size; c++) {
        const isDark = c < size ? Boolean(data[r * size + c]) : false;
        if (isDark && runStart === -1) {
          runStart = c;
        } else if (!isDark && runStart !== -1) {
          const width = c - runStart;
          parts.push(`M${runStart + quietZone} ${r + quietZone}h${width}v1h-${width}z`);
          runStart = -1;
        }
      }
    }
    return parts.join('');
  }

  private static buildSvgDocument(viewBoxSize: number, pathData: string): string {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges" role="img" aria-label="QR Code">` +
      `<rect width="${viewBoxSize}" height="${viewBoxSize}" fill="${QR_LIGHT_COLOR}"/>` +
      `<path d="${pathData}" fill="${QR_DARK_COLOR}"/>` +
      `</svg>`
    );
  }

  private static renderCanvasPngFallback(
    size: number,
    data: Uint8Array | number[],
    quietZone: number
  ): string {
    if (typeof document === 'undefined') return '';
    const canvas = document.createElement('canvas');
    const totalModules = size + quietZone * 2;
    const scale = Math.max(4, Math.floor(QR_PNG_WIDTH / totalModules));
    const dim = totalModules * scale;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    ctx.fillStyle = QR_LIGHT_COLOR;
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = QR_DARK_COLOR;

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (data[r * size + c]) {
          ctx.fillRect((c + quietZone) * scale, (r + quietZone) * scale, scale, scale);
        }
      }
    }
    return canvas.toDataURL('image/png');
  }

  /**
   * Generates a 256-bit cryptographic daily hash token for a table
   */
  public static async generateDailyTokenHash(
    restaurantId: string,
    tableId: string,
    dateStr: string
  ): Promise<string> {
    const raw = `${restaurantId}:${tableId}:${dateStr}:${crypto.randomUUID()}`;
    const encoder = new TextEncoder();
    const data = encoder.encode(raw);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Generates crisp high-contrast SVG & PNG QR code assets with deduplicated caching.
   * Throws descriptive error on invalid input so callers can show Retry states.
   */
  public static async generateQRCodeAssets(
    contentUrl: string,
    options?: { forceRefresh?: boolean }
  ): Promise<QRCodeAssets> {
    const validation = this.validateQRContent(contentUrl);
    if (!validation.valid) {
      throw new Error(validation.reason || 'Invalid QR content.');
    }

    const normalized = validation.normalized;
    if (options?.forceRefresh) {
      this.assetCache.delete(normalized);
    }

    const cached = this.assetCache.get(normalized);
    if (cached) {
      return cached;
    }

    const job = (async (): Promise<QRCodeAssets> => {
      const QRCode = await this.getQRCodeModule();
      const matrix = QRCode.create(normalized, { errorCorrectionLevel: 'H' });
      const moduleCount = Number(matrix?.modules?.size || 0);
      const moduleData = matrix?.modules?.data as Uint8Array | undefined;

      if (!moduleCount || !moduleData) {
        throw new Error('Unable to encode QR matrix modules.');
      }

      const viewBoxSize = moduleCount + QR_QUIET_ZONE * 2;
      const svgPath = this.buildSvgPathFromModules(moduleCount, moduleData, QR_QUIET_ZONE);
      const svgString = this.buildSvgDocument(viewBoxSize, svgPath);
      const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;

      let pngDataUrl = '';
      if (typeof QRCode.toDataURL === 'function') {
        try {
          pngDataUrl = await QRCode.toDataURL(normalized, {
            width: QR_PNG_WIDTH,
            margin: QR_QUIET_ZONE,
            color: {
              dark: QR_DARK_COLOR,
              light: QR_LIGHT_COLOR,
            },
            errorCorrectionLevel: 'H',
          });
        } catch {
          pngDataUrl = this.renderCanvasPngFallback(moduleCount, moduleData, QR_QUIET_ZONE);
        }
      } else {
        pngDataUrl = this.renderCanvasPngFallback(moduleCount, moduleData, QR_QUIET_ZONE);
      }

      if (!pngDataUrl || !pngDataUrl.startsWith('data:image/png')) {
        pngDataUrl = this.renderCanvasPngFallback(moduleCount, moduleData, QR_QUIET_ZONE);
      }

      return {
        content: normalized,
        moduleCount,
        quietZone: QR_QUIET_ZONE,
        svgViewBox: `0 0 ${viewBoxSize} ${viewBoxSize}`,
        svgPath,
        svgString,
        svgDataUrl,
        pngDataUrl,
      };
    })();

    this.assetCache.set(normalized, job);
    try {
      return await job;
    } catch (err) {
      this.assetCache.delete(normalized);
      throw err;
    }
  }

  /**
   * Generates a high-resolution QR Code PNG Data URL for download or display
   */
  public static async generateQRCodeDataUrl(contentUrl: string): Promise<string> {
    try {
      const assets = await this.generateQRCodeAssets(contentUrl);
      return assets.pngDataUrl;
    } catch (err) {
      console.error('Error generating QR code PNG:', err);
      return '';
    }
  }

  /**
   * Generates a crisp vector SVG string for QR display
   */
  public static async generateQRCodeSvg(contentUrl: string): Promise<string> {
    try {
      const assets = await this.generateQRCodeAssets(contentUrl);
      return assets.svgString;
    } catch (err) {
      console.error('Error generating QR code SVG:', err);
      return '';
    }
  }

  /**
   * Triggers safe browser download of a QR PNG asset
   */
  public static downloadPng(pngDataUrl: string, filename: string): boolean {
    if (!pngDataUrl || typeof document === 'undefined') return false;
    const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'resto-qr.png';
    const link = document.createElement('a');
    link.href = pngDataUrl;
    link.download = safeName.endsWith('.png') ? safeName : `${safeName}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  }

  /**
   * Copies text safely to clipboard with textarea fallback
   */
  public static async copyText(value: string): Promise<boolean> {
    if (!value || typeof window === 'undefined') return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
      // Fallback below
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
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
