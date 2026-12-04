import { describe, it, expect } from 'vitest';
import {
  QRService,
  resolveQRBaseOrigin,
  validateQRContent,
  buildTableQRUrl,
  buildRestaurantQRUrl,
  buildMenuQRUrl,
  validateFirestoreQRTokenPayload,
  createSafeQRTokenId,
} from '../src/services/qrService';

describe('QR generation service and validation', () => {
  it('resolveQRBaseOrigin accepts valid http/https origins and rejects invalid schemes', () => {
    expect(resolveQRBaseOrigin('https://resto-os.app/some/path')).toBe('https://resto-os.app');
    expect(resolveQRBaseOrigin('http://localhost:3000/admin/qr')).toBe('http://localhost:3000');
    expect(resolveQRBaseOrigin('javascript:alert(1)')).toBe('');
    expect(resolveQRBaseOrigin('not-a-url')).toBe('');
    expect(resolveQRBaseOrigin('')).toBe('');
  });

  it('validateQRContent handles valid URLs, UPI URIs, empty strings, bad schemes, and oversized content', () => {
    expect(validateQRContent('https://resto.example/menu?restaurantId=rest-001', { requireHttpUrl: true }).valid).toBe(true);
    expect(validateQRContent('upi://pay?pa=bistro@okaxis&pn=Bistro&am=100.00&cu=INR').valid).toBe(true);
    expect(validateQRContent('').valid).toBe(false);
    expect(validateQRContent('   ').valid).toBe(false);
    expect(validateQRContent('ftp://bad.example', { requireHttpUrl: true }).valid).toBe(false);
    expect(validateQRContent('not-a-url', { requireHttpUrl: true }).valid).toBe(false);
    expect(validateQRContent('https://example.com/' + 'a'.repeat(1900), { requireHttpUrl: true }).valid).toBe(false);
  });

  it('URL builders produce valid destination URLs for Restaurant, Menu, and Table QRs', () => {
    const restUrl = buildRestaurantQRUrl({ origin: 'https://resto.app', restaurantId: 'rest-001-main' });
    expect(restUrl.ok).toBe(true);
    expect(restUrl.url).toBe('https://resto.app/home?restaurantId=rest-001-main');

    const menuUrl = buildMenuQRUrl({ origin: 'https://resto.app', restaurantId: 'rest-001-main' });
    expect(menuUrl.ok).toBe(true);
    expect(menuUrl.url).toBe('https://resto.app/menu?restaurantId=rest-001-main');

    const tableUrl = buildTableQRUrl({
      origin: 'https://resto.app',
      restaurantId: 'rest-001-main',
      tableId: 'tbl-01',
      tokenHash: 'perm-abc123',
    });
    expect(tableUrl.ok).toBe(true);
    expect(tableUrl.url).toBe(
      'https://resto.app/order?restaurantId=rest-001-main&tableId=tbl-01&token=perm-abc123'
    );

    // Missing required inputs fail gracefully
    expect(buildTableQRUrl({ origin: 'https://resto.app', restaurantId: 'rest-001-main', tableId: 'tbl-01', tokenHash: '' }).ok).toBe(false);
    expect(buildRestaurantQRUrl({ origin: 'https://resto.app', restaurantId: '' }).ok).toBe(false);
    expect(buildMenuQRUrl({ origin: 'invalid', restaurantId: 'rest-001-main' }).ok).toBe(false);
  });

  it('QRService.generateQRAssets outputs valid PNG bytes and crisp high-contrast SVG markup', async () => {
    QRService.clearCache();
    const targetUrl = 'https://resto.app/order?restaurantId=rest-001-main&tableId=tbl-01&token=perm-hash-001';

    const result = await QRService.generateQRAssets(targetUrl, { requireHttpUrl: true });
    expect(result.ok).toBe(true);
    expect(result.content).toBe(targetUrl);

    // Verify PNG data URL decodes to genuine PNG magic signature (89 50 4E 47)
    expect(result.pngDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const base64Body = result.pngDataUrl.slice('data:image/png;base64,'.length);
    const pngBuffer = Buffer.from(base64Body, 'base64');
    expect(pngBuffer.length).toBeGreaterThan(500);
    expect(Array.from(pngBuffer.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // Verify SVG markup has white quiet-zone background and black modules
    expect(result.svgMarkup.startsWith('<svg')).toBe(true);
    expect(result.svgMarkup.endsWith('</svg>')).toBe(true);
    expect(result.svgMarkup).toMatch(/#ffffff/i);
    expect(result.svgMarkup).toMatch(/#000000/i);
    expect(result.svgMarkup).toMatch(/viewBox=/);
  });

  it('QRService.generateQRAssets deduplicates concurrent requests and handles invalid URLs cleanly', async () => {
    QRService.clearCache();
    const url = 'https://resto.app/menu?restaurantId=rest-001-main';

    const [r1, r2] = await Promise.all([
      QRService.generateQRAssets(url, { requireHttpUrl: true }),
      QRService.generateQRAssets(url, { requireHttpUrl: true }),
    ]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r1.pngDataUrl).toBe(r2.pngDataUrl);
    expect(r1.svgMarkup).toBe(r2.svgMarkup);

    const invalid = await QRService.generateQRAssets('not-a-valid-url', { requireHttpUrl: true });
    expect(invalid.ok).toBe(false);
    expect(invalid.pngDataUrl).toBe('');
    expect(invalid.svgMarkup).toBe('');
    expect(Boolean(invalid.error && invalid.error.length > 0)).toBe(true);
  });

  it('validateFirestoreQRTokenPayload and createSafeQRTokenId enforce firestore.rules invariants', () => {
    const safeId = createSafeQRTokenId('qrtp', 'very-long-table-identifier-0123456789', 'abcdef0123456789');
    expect(safeId.length).toBeGreaterThan(0);
    expect(safeId.length).toBeLessThanOrEqual(50);

    const validCheck = validateFirestoreQRTokenPayload({
      tokenId: safeId,
      restaurantId: 'rest-001-main',
      tableId: 'tbl-01',
      tableNumber: 'T-01',
      tokenHash: 'perm-abc123456789',
      isRevoked: false,
    });
    expect(validCheck.valid).toBe(true);
    expect(validCheck.errors.length).toBe(0);

    // Oversized tokenId, missing tableNumber, and invalid qrImageUrl must fail validation
    const badCheck = validateFirestoreQRTokenPayload({
      tokenId: 'x'.repeat(55),
      restaurantId: '',
      tableId: 'tbl-01',
      tableNumber: 'T-01-VERY-LONG-TABLE-NUMBER-OVER-20',
      tokenHash: '',
      isRevoked: false,
      qrImageUrl: 'abc',
    });
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors.length).toBeGreaterThanOrEqual(4);
  });
});
