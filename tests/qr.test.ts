import { describe, it, expect, beforeEach } from 'vitest';
import { dbAdapter } from '../src/services/databaseAdapter';
import { QRService } from '../src/services/qrService';

describe('Daily Dynamic QR & Session Verification System', () => {
  beforeEach(() => {
    dbAdapter.ensureTodayQRs();
  });

  it('QR-01: Generates active daily tokens for all dining tables', () => {
    const tokens = dbAdapter.getQRTokens();
    const tables = dbAdapter.getTables();
    expect(tokens.length).toBeGreaterThanOrEqual(tables.length);

    const firstToken = tokens[0];
    expect(firstToken.is_revoked).toBe(false);
    expect(firstToken.token_hash).toContain('qr-');
  });

  it('QR-02: Successfully verifies a valid daily token and returns table session', () => {
    const token = dbAdapter.getQRTokens().find(t => !t.is_revoked);
    expect(token).toBeDefined();

    if (token) {
      const result = dbAdapter.verifyQRToken(token.token_hash);
      expect(result.valid).toBe(true);
      expect(result.table).toBeDefined();
    }
  });

  it('QR-03: Rejects unknown / invalid token hashes', () => {
    const result = dbAdapter.verifyQRToken('invalid-fake-token-hash-1234');
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('INVALID_TOKEN');
  });

  it('QR-04: Rejects revoked QR codes with REVOKED_TOKEN code', () => {
    const token = dbAdapter.getQRTokens()[0];
    dbAdapter.revokeQRToken(token.id, 'Compromised photo');

    const result = dbAdapter.verifyQRToken(token.token_hash);
    expect(result.valid).toBe(false);
    expect(result.errorCode).toBe('REVOKED_TOKEN');
  });

  it('QR-05: Detects repeat scan on active session and notifies cash counter', () => {
    // Pick an available table
    const table = dbAdapter.getTables().find(t => t.status === 'AVAILABLE') || dbAdapter.getTables()[1];
    const token = dbAdapter.getQRTokens().find(t => t.table_id === table.id && !t.is_revoked);
    expect(token).toBeDefined();

    if (token) {
      // First scan establishes session
      const firstScan = dbAdapter.verifyQRToken(token.token_hash);
      expect(firstScan.valid).toBe(true);

      // Second scan on the same session triggers repeat scan alert
      const secondScan = dbAdapter.verifyQRToken(token.token_hash);
      expect(secondScan.valid).toBe(true);
      expect(secondScan.isRepeatScan).toBe(true);
      expect(secondScan.repeatRequestId).toBeDefined();
    }
  });

  it('QR-06: Generates valid base64 PNG data URLs from QRService', async () => {
    const dataUrl = await QRService.generateQRCodeDataUrl(
      'https://restoos-kohl.vercel.app/order?restaurantId=rest-001-main&tableId=tbl-1&token=test-hash'
    );
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(100);
  });

  it('QR-07: Regenerating permanent and daily QRs mints unique tokenIds and revokes prior tokens', async () => {
    await dbAdapter.ensurePermanentQRsAsync(false);
    const table = dbAdapter.getTables()[0];
    const oldPerm = dbAdapter.getPermanentQRForTable(table.id);
    expect(oldPerm).toBeDefined();
    expect(oldPerm!.id.length).toBeLessThanOrEqual(50);

    const newPerm = await dbAdapter.regenerateQRForTableAsync(table.id, 'permanent');
    expect(newPerm.id).not.toBe(oldPerm!.id);
    expect(newPerm.token_hash).not.toBe(oldPerm!.token_hash);
    expect(newPerm.id.length).toBeLessThanOrEqual(50);
    expect(newPerm.is_permanent).toBe(true);

    const oldVerify = dbAdapter.verifyQRToken(oldPerm!.token_hash);
    expect(oldVerify.valid).toBe(false);
    expect(oldVerify.errorCode).toBe('REVOKED_TOKEN');

    const newVerify = dbAdapter.verifyQRToken(newPerm.token_hash, {
      restaurantId: newPerm.restaurant_id,
      tableId: table.id,
    });
    expect(newVerify.valid).toBe(true);
    expect(newVerify.table?.id).toBe(table.id);
  });

  it('QR-08: Enforces restaurantId and tableId scope during QR verification', async () => {
    await dbAdapter.ensurePermanentQRsAsync(false);
    const table = dbAdapter.getTables()[0];
    const perm = dbAdapter.getPermanentQRForTable(table.id)!;

    const wrongRest = dbAdapter.verifyQRToken(perm.token_hash, {
      restaurantId: 'other-rest',
      tableId: table.id,
    });
    expect(wrongRest.valid).toBe(false);
    expect(wrongRest.errorCode).toBe('RESTAURANT_MISMATCH');

    const wrongTable = dbAdapter.verifyQRToken(perm.token_hash, {
      restaurantId: perm.restaurant_id,
      tableId: 'wrong-table-id',
    });
    expect(wrongTable.valid).toBe(false);
    expect(wrongTable.errorCode).toBe('TABLE_MISMATCH');
  });

  it('QR-09: Creating a table via addTableAsync mints permanent and daily QR tokens', async () => {
    const created = await dbAdapter.addTableAsync({
      table_number: 'T-99',
      seating_capacity: 4,
      floor_area: 'Patio Garden',
      status: 'AVAILABLE',
      is_active: true,
    });

    const perm = dbAdapter.getPermanentQRForTable(created.id);
    const daily = dbAdapter
      .getQRTokens()
      .find((t) => t.table_id === created.id && !t.is_permanent && !t.is_revoked);

    expect(perm).toBeDefined();
    expect(daily).toBeDefined();
    expect(perm!.id.length).toBeLessThanOrEqual(50);
    expect(daily!.id.length).toBeLessThanOrEqual(50);
  });

  it('QR-10: Generates high-contrast SVG and PNG assets via QRService.generateQRCodeAssets', async () => {
    const url = QRService.buildTableOrderUrl({
      restaurantId: 'rest-001-main',
      tableId: 'tbl-1',
      tokenHash: 'perm-test-token-123',
      origin: 'https://restoos-kohl.vercel.app',
    });
    expect(url).toBe(
      'https://restoos-kohl.vercel.app/order?restaurantId=rest-001-main&tableId=tbl-1&token=perm-test-token-123'
    );

    const assets = await QRService.generateQRCodeAssets(url);
    expect(assets.moduleCount).toBeGreaterThanOrEqual(21);
    expect(assets.svgViewBox).toMatch(/^0 0 \d+ \d+$/);
    expect(assets.svgPath.length).toBeGreaterThan(20);
    expect(assets.svgString).toContain('<rect');
    expect(assets.svgString).toContain('#FFFFFF');
    expect(assets.svgString).toContain('#0B1220');
    expect(assets.svgDataUrl.startsWith('data:image/svg+xml')).toBe(true);
    expect(assets.pngDataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('QR-11: Builds valid Restaurant QR and Customer Menu QR URLs', () => {
    const restUrl = QRService.buildRestaurantQrUrl({
      restaurantId: 'rest-bistro-01',
      origin: 'https://restoos-kohl.vercel.app/',
    });
    const menuUrl = QRService.buildMenuQrUrl({
      restaurantId: 'rest-bistro-01',
      origin: 'https://restoos-kohl.vercel.app/',
    });
    expect(restUrl).toBe('https://restoos-kohl.vercel.app/home?restaurantId=rest-bistro-01');
    expect(menuUrl).toBe('https://restoos-kohl.vercel.app/menu?restaurantId=rest-bistro-01');
  });

  it('QR-12: Rejects invalid URLs, missing parameters, and malformed UPI URIs gracefully', async () => {
    expect(QRService.validateQRContent('').valid).toBe(false);
    expect(QRService.validateQRContent('javascript:alert(1)').valid).toBe(false);
    expect(
      QRService.validateQRContent(
        'https://restoos-kohl.vercel.app/order?restaurantId=undefined&tableId=tbl-1&token=abc'
      ).valid
    ).toBe(false);
    expect(QRService.validateQRContent('upi://pay?pn=NoMerchantVpa&am=100').valid).toBe(false);
    expect(QRService.validateQRContent('upi://pay?pa=merchant@okaxis&am=100').valid).toBe(true);

    await expect(QRService.generateQRCodeAssets('')).rejects.toThrow();
    const fallbackEmpty = await QRService.generateQRCodeDataUrl('');
    expect(fallbackEmpty).toBe('');
  });

  it('QR-13: Deduplicates concurrent permanent/table QR regeneration calls without duplicate tokens', async () => {
    const targetTable = dbAdapter.getTables()[1] || dbAdapter.getTables()[0];
    const [resA, resB] = await Promise.all([
      dbAdapter.regenerateQRForTableAsync(targetTable.id, 'permanent'),
      dbAdapter.regenerateQRForTableAsync(targetTable.id, 'permanent'),
    ]);
    expect(resA.id).toBe(resB.id);
    expect(resA.token_hash).toBe(resB.token_hash);

    const activeForTable = dbAdapter
      .getQRTokens()
      .filter((t) => t.table_id === targetTable.id && t.is_permanent && !t.is_revoked);
    expect(activeForTable.length).toBe(1);
  });
});
