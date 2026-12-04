import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dbAdapter } from '../src/services/databaseAdapter';
import { FirebaseAuthService } from '../src/services/firebase/authService';
import { notificationEventService } from '../src/services/firebase/notificationEventService';

const ROOT = process.cwd();

describe('Firestore Rules, Named DB Config, and Sync Regression Guards', () => {
  it('firebase.json targets the named Firestore database ai-studio-restoos-252c6a24-de0f-4718-9c4e-97d3f9e95e00', () => {
    const firebaseJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
    const appletCfg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8')
    );

    expect(Array.isArray(firebaseJson.firestore)).toBe(true);
    const namedEntry = firebaseJson.firestore.find(
      (entry: { database?: string }) => entry.database === appletCfg.firestoreDatabaseId
    );
    expect(namedEntry).toBeDefined();
    expect(namedEntry.rules).toBe('firestore.rules');
    expect(namedEntry.indexes).toBe('firestore.indexes.json');
  });

  it('firestore.rules enforces email_verified on allowlist and handles manual user docs safely', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

    // Never weaken email verification on master admin email allowlist
    expect(rules).toContain('request.auth.token.email_verified == true');

    // isActiveUser allows manual docs without optional fields while rejecting non-active values
    expect(rules).toContain("(!('isActive' in getUserData()) || getUserData().isActive == true)");
    expect(rules).toContain("(!('status' in getUserData()) || getUserData().status == 'active')");

    // Guard map lookups for optional fields
    expect(rules).toContain("('role' in getUserData()) && getUserData().role == 'master_admin'");
    expect(rules).toContain("('restaurantId' in getUserData()) && getUserData().restaurantId == restaurantId");
  });

  it('databaseAdapter guards QR auto-provisioning behind persisted Firestore tables and scopes users/auditLogs queries', () => {
    const adapterSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/databaseAdapter.ts'),
      'utf8'
    );

    expect(adapterSrc).toContain('hasPersistedFirestoreTables');
    expect(adapterSrc).toContain(
      'if (!this.hasLoadedFirestoreTables || !this.hasPersistedFirestoreTables || !this.hasLoadedFirestoreQRTokens) return;'
    );
    expect(adapterSrc).toContain("existingSyncError.includes('permission')");
    expect(adapterSrc).toContain(
      "query(collection(db, 'users'), where('restaurantId', '==', restId), limit(200))"
    );
    expect(adapterSrc).toContain("collection(db, 'auditLogs'),");
    expect(adapterSrc).toContain("where('restaurantId', '==', restId),");
  });

  it('seedStarterTablesAsync is idempotent when tables exist and populates 8 starter tables when empty', async () => {
    const adapterAny = dbAdapter as any;
    const originalTables = [...adapterAny.tables];
    try {
      // Idempotent when tables exist
      const skipped = await dbAdapter.seedStarterTablesAsync();
      expect(skipped.created).toBe(0);

      // Seeds 8 tables when empty
      adapterAny.tables = [];
      const seeded = await dbAdapter.seedStarterTablesAsync();
      expect(seeded.created).toBe(8);
      expect(dbAdapter.getTables().length).toBe(8);
      expect(dbAdapter.getPermanentQRForTable(dbAdapter.getTables()[0].id)).toBeDefined();
    } finally {
      adapterAny.tables = originalTables;
    }
  });

  it('FirebaseAuthService exposes email verification and token/profile refresh helpers', () => {
    expect(typeof FirebaseAuthService.sendVerificationEmailToCurrentUser).toBe('function');
    expect(typeof FirebaseAuthService.refreshCurrentUserTokenAndProfile).toBe('function');
    expect(typeof notificationEventService.clearSyncError).toBe('function');
  });

  it('AdminDashboard derives Table QR Status count from synced qrTokens rather than tables.length', () => {
    const dashboardSrc = fs.readFileSync(
      path.join(ROOT, 'src/modules/admin/AdminDashboard.tsx'),
      'utf8'
    );
    expect(dashboardSrc).toContain('dbAdapter.getQRTokens()');
    expect(dashboardSrc).toContain('activeQrCount');
    expect(dashboardSrc).toContain('No active QR tokens synced');
  });
});
