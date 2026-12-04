import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QRService,
  resolveQRBaseOrigin,
  validateQRContent,
  buildTableQRUrl,
  buildRestaurantQRUrl,
  buildMenuQRUrl,
  validateFirestoreQRTokenPayload,
  createSafeQRTokenId,
} from '../src/services/qrService.ts';

test('resolveQRBaseOrigin accepts valid http/https origins and rejects invalid schemes', () => {
  assert.equal(resolveQRBaseOrigin('https://resto-os.app/some/path'), 'https://resto-os.app');
  assert.equal(resolveQRBaseOrigin('http://localhost:3000/admin/qr'), 'http://localhost:3000');
  assert.equal(resolveQRBaseOrigin('javascript:alert(1)'), '');
  assert.equal(resolveQRBaseOrigin('not-a-url'), '');
  assert.equal(resolveQRBaseOrigin(''), '');
});

test('validateQRContent handles valid URLs, UPI URIs, empty strings, bad schemes, and oversized content', () => {
  assert.equal(validateQRContent('https://resto.example/menu?restaurantId=rest-001', { requireHttpUrl: true }).valid, true);
  assert.equal(validateQRContent('upi://pay?pa=bistro@okaxis&pn=Bistro&am=100.00&cu=INR').valid, true);
  assert.equal(validateQRContent('').valid, false);
  assert.equal(validateQRContent('   ').valid, false);
  assert.equal(validateQRContent('ftp://bad.example', { requireHttpUrl: true }).valid, false);
  assert.equal(validateQRContent('not-a-url', { requireHttpUrl: true }).valid, false);
  assert.equal(validateQRContent('https://example.com/' + 'a'.repeat(1900), { requireHttpUrl: true }).valid, false);
});

test('URL builders produce valid destination URLs for Restaurant, Menu, and Table QRs', () => {
  const restUrl = buildRestaurantQRUrl({ origin: 'https://resto.app', restaurantId: 'rest-001-main' });
  assert.equal(restUrl.ok, true);
  assert.equal(restUrl.url, 'https://resto.app/home?restaurantId=rest-001-main');

  const menuUrl = buildMenuQRUrl({ origin: 'https://resto.app', restaurantId: 'rest-001-main' });
  assert.equal(menuUrl.ok, true);
  assert.equal(menuUrl.url, 'https://resto.app/menu?restaurantId=rest-001-main');

  const tableUrl = buildTableQRUrl({
    origin: 'https://resto.app',
    restaurantId: 'rest-001-main',
    tableId: 'tbl-01',
    tokenHash: 'perm-abc123',
  });
  assert.equal(tableUrl.ok, true);
  assert.equal(
    tableUrl.url,
    'https://resto.app/order?restaurantId=rest-001-main&tableId=tbl-01&token=perm-abc123'
  );

  // Missing required inputs fail gracefully
  assert.equal(buildTableQRUrl({ origin: 'https://resto.app', restaurantId: 'rest-001-main', tableId: 'tbl-01', tokenHash: '' }).ok, false);
  assert.equal(buildRestaurantQRUrl({ origin: 'https://resto.app', restaurantId: '' }).ok, false);
  assert.equal(buildMenuQRUrl({ origin: 'invalid', restaurantId: 'rest-001-main' }).ok, false);
});

test('QRService.generateQRAssets outputs valid PNG bytes and crisp high-contrast SVG markup', async () => {
  QRService.clearCache();
  const targetUrl = 'https://resto.app/order?restaurantId=rest-001-main&tableId=tbl-01&token=perm-hash-001';

  const result = await QRService.generateQRAssets(targetUrl, { requireHttpUrl: true });
  assert.equal(result.ok, true);
  assert.equal(result.content, targetUrl);

  // Verify PNG data URL decodes to genuine PNG magic signature (89 50 4E 47)
  assert.ok(result.pngDataUrl.startsWith('data:image/png;base64,'));
  const base64Body = result.pngDataUrl.slice('data:image/png;base64,'.length);
  const pngBuffer = Buffer.from(base64Body, 'base64');
  assert.ok(pngBuffer.length > 500, 'PNG byte buffer should be substantial');
  assert.deepEqual(Array.from(pngBuffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  // Verify SVG markup has white quiet-zone background and black modules
  assert.ok(result.svgMarkup.startsWith('<svg'));
  assert.ok(result.svgMarkup.endsWith('</svg>'));
  assert.match(result.svgMarkup, /#ffffff/i);
  assert.match(result.svgMarkup, /#000000/i);
  assert.match(result.svgMarkup, /viewBox=/);
});

test('QRService.generateQRAssets deduplicates concurrent requests and handles invalid URLs cleanly', async () => {
  QRService.clearCache();
  const url = 'https://resto.app/menu?restaurantId=rest-001-main';

  const [r1, r2] = await Promise.all([
    QRService.generateQRAssets(url, { requireHttpUrl: true }),
    QRService.generateQRAssets(url, { requireHttpUrl: true }),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1.pngDataUrl, r2.pngDataUrl);
  assert.equal(r1.svgMarkup, r2.svgMarkup);

  const invalid = await QRService.generateQRAssets('not-a-valid-url', { requireHttpUrl: true });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.pngDataUrl, '');
  assert.equal(invalid.svgMarkup, '');
  assert.ok(invalid.error && invalid.error.length > 0);
});

test('validateFirestoreQRTokenPayload and createSafeQRTokenId enforce firestore.rules invariants', () => {
  const safeId = createSafeQRTokenId('qrtp', 'very-long-table-identifier-0123456789', 'abcdef0123456789');
  assert.ok(safeId.length > 0 && safeId.length <= 50);

  const validCheck = validateFirestoreQRTokenPayload({
    tokenId: safeId,
    restaurantId: 'rest-001-main',
    tableId: 'tbl-01',
    tableNumber: 'T-01',
    tokenHash: 'perm-abc123456789',
    isRevoked: false,
  });
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.errors.length, 0);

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
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.errors.length >= 4);
});
