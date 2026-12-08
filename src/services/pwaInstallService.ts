import { StaffRoleType } from '../types';

export type InstallableAppRole = 'waiter' | 'kitchen' | 'counter' | 'owner' | 'admin';

export interface RolePWAAppMetadata {
  role: InstallableAppRole;
  appName: string;
  shortName: string;
  buttonLabel: string;
  description: string;
  startUrl: string;
  manifestPath: string;
  accentLabel: string;
}

export const ROLE_PWA_APPS: Record<InstallableAppRole, RolePWAAppMetadata> = {
  waiter: {
    role: 'waiter',
    appName: 'RESTO OS — Waiter Terminal',
    shortName: 'RESTO Waiter',
    buttonLabel: 'Download Waiter App',
    description: 'Table ordering, instant waiter call alerts, and floor service terminal.',
    startUrl: '/waiter',
    manifestPath: '/manifests/waiter.webmanifest',
    accentLabel: 'Floor Staff',
  },
  kitchen: {
    role: 'kitchen',
    appName: 'RESTO OS — Kitchen Display (KDS)',
    shortName: 'Kitchen KDS',
    buttonLabel: 'Download Kitchen App',
    description: 'Live preparation tickets, station routing, and order bump alerts.',
    startUrl: '/kitchen',
    manifestPath: '/manifests/kitchen.webmanifest',
    accentLabel: 'Kitchen KDS',
  },
  counter: {
    role: 'counter',
    appName: 'RESTO OS — Cash Counter POS',
    shortName: 'Counter POS',
    buttonLabel: 'Download POS App',
    description: 'Fast billing, thermal receipts, UPI verification, and online orders.',
    startUrl: '/counter',
    manifestPath: '/manifests/counter.webmanifest',
    accentLabel: 'Cashier POS',
  },
  owner: {
    role: 'owner',
    appName: 'RESTO OS — Owner Executive Console',
    shortName: 'RESTO Owner',
    buttonLabel: 'Download Owner App',
    description: 'Revenue analytics, live orders, public website CMS, and loyalty control.',
    startUrl: '/owner',
    manifestPath: '/manifests/owner.webmanifest',
    accentLabel: 'Owner Console',
  },
  admin: {
    role: 'admin',
    appName: 'RESTO OS — Admin Operations Console',
    shortName: 'RESTO Admin',
    buttonLabel: 'Download Admin App',
    description: 'Full restaurant management, staff roles, terminals, QR security, and settings.',
    startUrl: '/admin',
    manifestPath: '/manifests/admin.webmanifest',
    accentLabel: 'Admin Console',
  },
};

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

const CUSTOMER_PUBLIC_PREFIXES = [
  '/r/',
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
  '/payment/',
];

export function isCustomerPublicPath(pathname: string): boolean {
  if (!pathname || pathname === '/') return true;
  return CUSTOMER_PUBLIC_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function resolveInstallableRoleFromContext(
  pathname: string,
  userRole?: StaffRoleType | null
): InstallableAppRole | null {
  if (isCustomerPublicPath(pathname)) {
    return null;
  }
  if (pathname.startsWith('/waiter')) return 'waiter';
  if (pathname.startsWith('/kitchen')) return 'kitchen';
  if (pathname.startsWith('/counter')) return 'counter';
  if (pathname.startsWith('/owner')) return 'owner';
  if (pathname.startsWith('/admin')) {
    return userRole === 'owner' ? 'owner' : 'admin';
  }
  if (pathname.startsWith('/staff/menu')) {
    if (userRole === 'waiter' || userRole === 'kitchen' || userRole === 'counter' || userRole === 'owner') {
      return userRole;
    }
    return 'admin';
  }
  if (pathname.startsWith('/staff/login')) {
    return 'waiter';
  }
  if (userRole === 'waiter' || userRole === 'kitchen' || userRole === 'counter' || userRole === 'owner') {
    return userRole;
  }
  if (userRole === 'admin' || userRole === 'master_admin') {
    return 'admin';
  }
  return null;
}

class PWAInstallService {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private installed = false;
  private listeners = new Set<() => void>();
  private initialized = false;

  init() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    const checkStandalone = () => {
      const mediaStandalone =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches;
      const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
      this.installed = mediaStandalone || iosStandalone;
    };

    checkStandalone();

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.notify();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.installed = true;
      this.notify();
    });
  }

  private notify() {
    this.listeners.forEach((cb) => cb());
  }

  subscribe(cb: () => void): () => void {
    this.init();
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  getIsInstalled(): boolean {
    this.init();
    return this.installed;
  }

  hasNativePrompt(): boolean {
    this.init();
    return Boolean(this.deferredPrompt);
  }

  isIOS(): boolean {
    if (typeof navigator === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(navigator.userAgent);
  }

  applyRoleManifest(role: InstallableAppRole): RolePWAAppMetadata {
    const meta = ROLE_PWA_APPS[role];
    if (typeof document !== 'undefined') {
      let link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
      if (!link) {
        link = document.createElement('link');
        link.rel = 'manifest';
        document.head.appendChild(link);
      }
      if (link.getAttribute('href') !== meta.manifestPath) {
        link.setAttribute('href', meta.manifestPath);
      }
    }
    return meta;
  }

  async promptInstall(role?: InstallableAppRole): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    this.init();
    if (role) {
      this.applyRoleManifest(role);
    }
    if (!this.deferredPrompt) {
      return 'unavailable';
    }
    const promptEvent = this.deferredPrompt;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        this.deferredPrompt = null;
        this.installed = true;
      }
      this.notify();
      return outcome;
    } catch {
      return 'unavailable';
    }
  }
}

export const pwaInstallService = new PWAInstallService();

if (typeof window !== 'undefined') {
  pwaInstallService.init();
}
