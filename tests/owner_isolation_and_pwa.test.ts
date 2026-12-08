import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { getSidebarNavItemsForRole } from '../src/components/layout/AdminLayout';
import {
  InstallableAppRole,
  isCustomerPublicPath,
  resolveInstallableRoleFromContext,
  ROLE_PWA_APPS,
} from '../src/services/pwaInstallService';

const ROOT = process.cwd();

describe('Owner Isolation, Role-Specific PWA Downloads & RESTO OS Logo Integration', () => {
  it('excludes all /admin routes and Admin-only items when role is owner', () => {
    const ownerNav = getSidebarNavItemsForRole('owner', {
      activeRequestsCount: 3,
      pendingWebsiteCount: 2,
    });
    const adminNav = getSidebarNavItemsForRole('admin', {
      activeRequestsCount: 3,
      pendingWebsiteCount: 2,
    });

    expect(ownerNav.length).toBeGreaterThan(0);
    expect(ownerNav.every((item) => !item.href.startsWith('/admin'))).toBe(true);

    const ownerLabels = ownerNav.map((item) => item.label);
    expect(ownerLabels).toContain('Owner Analytics');
    expect(ownerLabels).toContain('Public Website CMS');
    expect(ownerLabels).not.toContain('Overview');
    expect(ownerLabels).not.toContain('Staff, Roles & Owners');
    expect(ownerLabels).not.toContain('Terminals & Stations');
    expect(ownerLabels).not.toContain('Settings');
    expect(ownerLabels).not.toContain('Daily QR Manager');
    expect(ownerLabels).not.toContain('QR Scans & Device Block');

    expect(adminNav.some((item) => item.href === '/admin')).toBe(true);
    expect(adminNav.some((item) => item.href === '/admin/staff')).toBe(true);
    expect(adminNav.some((item) => item.href === '/admin/settings')).toBe(true);
  });

  it('never exposes staff PWA download on customer or public restaurant paths', () => {
    const customerPaths = [
      '/',
      '/r/the-grand-bistro',
      '/home',
      '/menu',
      '/order',
      '/bag',
      '/cart',
      '/order-now',
      '/orders',
      '/my-orders',
      '/profile',
      '/account',
      '/my-rewards',
      '/order/track/ord-123',
      '/order/payment/ord-123',
      '/payment/ord-123',
    ];

    customerPaths.forEach((p) => {
      expect(isCustomerPublicPath(p)).toBe(true);
      expect(resolveInstallableRoleFromContext(p, null)).toBeNull();
      expect(resolveInstallableRoleFromContext(p, 'owner')).toBeNull();
    });
  });

  it('resolves role-specific PWA manifests for waiter, kitchen, counter, owner, and admin', () => {
    expect(resolveInstallableRoleFromContext('/waiter', 'waiter')).toBe('waiter');
    expect(resolveInstallableRoleFromContext('/kitchen', 'kitchen')).toBe('kitchen');
    expect(resolveInstallableRoleFromContext('/counter', 'counter')).toBe('counter');
    expect(resolveInstallableRoleFromContext('/owner', 'owner')).toBe('owner');
    expect(resolveInstallableRoleFromContext('/owner/website', 'owner')).toBe('owner');
    expect(resolveInstallableRoleFromContext('/admin', 'admin')).toBe('admin');
    expect(resolveInstallableRoleFromContext('/admin/settings', 'master_admin')).toBe('admin');
    expect(resolveInstallableRoleFromContext('/admin', 'owner')).toBe('owner');
  });

  it('ships valid per-role PWA manifests and PNG icon assets', () => {
    const requiredPublicAssets = [
      'public/assets/aistudio/Glossy_Neon_RESTO_OS_App_Icon_49fa850d.png',
      'public/favicon-32x32.png',
      'public/apple-touch-icon.png',
      'public/pwa-192x192.png',
      'public/pwa-512x512.png',
      'public/pwa-maskable-512x512.png',
      'public/manifest.webmanifest',
    ];

    requiredPublicAssets.forEach((relPath) => {
      expect(existsSync(resolve(ROOT, relPath))).toBe(true);
    });

    const roles: InstallableAppRole[] = ['waiter', 'kitchen', 'counter', 'owner', 'admin'];
    roles.forEach((roleKey) => {
      const meta = ROLE_PWA_APPS[roleKey];
      const manifestFile = resolve(ROOT, `public${meta.manifestPath}`);
      expect(existsSync(manifestFile)).toBe(true);
      const parsed = JSON.parse(readFileSync(manifestFile, 'utf8'));
      expect(parsed.start_url).toBe(meta.startUrl);
      expect(parsed.display).toBe('standalone');
      expect(parsed.short_name.length).toBeLessThanOrEqual(12);
      expect(Array.isArray(parsed.icons)).toBe(true);
      expect(parsed.icons.some((i: { sizes: string }) => i.sizes === '192x192')).toBe(true);
      expect(parsed.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
    });
  });

  it('configures URL favicon, Apple touch icon, OpenGraph logo, and Settings download UI', () => {
    const indexHtml = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(indexHtml).toContain('/favicon-32x32.png');
    expect(indexHtml).toContain('/apple-touch-icon.png');
    expect(indexHtml).toContain('/manifest.webmanifest');
    expect(indexHtml).toContain('/assets/aistudio/Glossy_Neon_RESTO_OS_App_Icon_49fa850d.png');

    const settingsSource = readFileSync(
      resolve(ROOT, 'src/modules/admin/AdminSettings.tsx'),
      'utf8'
    );
    expect(settingsSource).toContain('APP_DOWNLOAD');
    expect(settingsSource).toContain('App &amp; PWA Download');
    expect(settingsSource).toContain('RESTO OS Web App Downloads');
  });
});
