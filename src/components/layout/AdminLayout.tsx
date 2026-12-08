import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  UtensilsCrossed,
  QrCode,
  Users,
  CreditCard,
  ChefHat,
  Award,
  Package,
  TrendingUp,
  Settings,
  Bell,
  Volume2,
  VolumeX,
  LogOut,
  Menu,
  X,
  FileText,
  UserCheck,
  ChevronRight,
  Globe,
  ShieldAlert,
  ShoppingBag,
  Monitor,
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { StaffRoleType } from '../../types';
import { audioService } from '../../services/audioService';
import { dbAdapter } from '../../services/databaseAdapter';
import { websiteRepository } from '../../services/firebase/websiteRepository';
import { BackToTopButton } from '../ui/BackToTopButton';
import { RestoLogo } from '../common/RestoLogo';
import { PWAInstallControl } from '../common/PWAInstallControl';

export interface NavItem {
  label: string;
  href: string;
  icon: React.ElementType;
  badge?: number;
}

export function getSidebarNavItemsForRole(
  role: StaffRoleType | null | undefined,
  counts: { activeRequestsCount?: number; pendingWebsiteCount?: number } = {}
): NavItem[] {
  const activeRequestsCount = counts.activeRequestsCount || 0;
  const pendingWebsiteCount = counts.pendingWebsiteCount || 0;

  // Owner workspace is strictly isolated from Admin Console routes and controls
  if (role === 'owner') {
    return [
      { label: 'Owner Analytics', href: '/owner', icon: TrendingUp },
      { label: 'Public Website CMS', href: '/owner/website', icon: Globe },
      {
        label: 'Website Bookings & Orders',
        href: '/owner/website-orders',
        icon: ShoppingBag,
        badge: pendingWebsiteCount > 0 ? pendingWebsiteCount : undefined,
      },
      { label: 'Menu & Dishes', href: '/owner/menu', icon: Menu },
      { label: 'Invoices & Payments', href: '/owner/payments', icon: FileText },
      { label: 'Loyalty & Rewards', href: '/owner/loyalty', icon: Award },
      { label: 'Inventory & Stock', href: '/owner/inventory', icon: Package },
      { label: 'Kitchen Display (KDS)', href: '/kitchen', icon: ChefHat },
      { label: 'Waiter Station', href: '/waiter', icon: UserCheck },
      { label: 'Cash Counter / POS', href: '/counter', icon: CreditCard },
    ];
  }

  return [
    { label: 'Overview', href: '/admin', icon: LayoutDashboard },
    { label: 'Live Floor & Tables', href: '/admin/tables', icon: UtensilsCrossed },
    {
      label: 'Daily QR Manager',
      href: '/admin/qr',
      icon: QrCode,
      badge: activeRequestsCount > 0 ? activeRequestsCount : undefined,
    },
    { label: 'QR Scans & Device Block', href: '/admin/qr-security', icon: ShieldAlert },
    {
      label: 'Website Bookings & Orders',
      href: '/admin/website-orders',
      icon: ShoppingBag,
      badge: pendingWebsiteCount > 0 ? pendingWebsiteCount : undefined,
    },
    { label: 'Menu & Dishes', href: '/admin/menu', icon: Menu },
    { label: 'Kitchen Display (KDS)', href: '/kitchen', icon: ChefHat },
    { label: 'Waiter Station', href: '/waiter', icon: UserCheck },
    { label: 'Cash Counter / POS', href: '/counter', icon: CreditCard },
    { label: 'Invoices & Payments', href: '/admin/payments', icon: FileText },
    { label: 'Loyalty & Rewards', href: '/admin/loyalty', icon: Award },
    { label: 'Inventory & Stock', href: '/admin/inventory', icon: Package },
    { label: 'Staff, Roles & Owners', href: '/admin/staff', icon: Users },
    { label: 'Terminals & Stations', href: '/admin/terminals', icon: Monitor },
    { label: 'Owner Analytics', href: '/owner', icon: TrendingUp },
    { label: 'Public Website CMS', href: '/owner/website', icon: Globe },
    { label: 'Notifications & Sync', href: '/admin/notifications', icon: Bell },
    { label: 'Settings', href: '/admin/settings', icon: Settings },
  ];
}

export const AdminLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { currentProfile, role, logout } = useAuthStore();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(audioService.getIsMuted());
  const [activeRequestsCount, setActiveRequestsCount] = useState(0);
  const [pendingWebsiteCount, setPendingWebsiteCount] = useState(0);

  const isOwnerConsole = role === 'owner';

  useEffect(() => {
    const restaurantId =
      currentProfile?.restaurant_id || dbAdapter.getRestaurant()?.id || 'rest-001-main';
    const updateCounts = () => {
      const pendingScans = dbAdapter
        .getRepeatScanRequests()
        .filter((r) => r.status === 'PENDING').length;
      const pendingCalls = dbAdapter
        .getWaiterCalls()
        .filter((c) => c.status === 'PENDING').length;
      setActiveRequestsCount(pendingScans + pendingCalls);
    };
    const updateWebsiteCounts = async () => {
      try {
        const [onlineOrders, reservations] = await Promise.all([
          websiteRepository.getOnlineOrdersForRestaurant(restaurantId),
          websiteRepository.getReservationsForRestaurant(restaurantId),
        ]);
        const pendingOrders = onlineOrders.filter(
          (o) =>
            o.status === 'PENDING_VERIFICATION' ||
            o.status === 'CONFIRMED' ||
            o.status === 'PREPARING'
        ).length;
        const pendingRes = reservations.filter((r) => r.status === 'PENDING').length;
        setPendingWebsiteCount(pendingOrders + pendingRes);
      } catch {
        // Ignore transient read error
      }
    };
    updateCounts();
    void updateWebsiteCounts();
    const unsubDb = dbAdapter.subscribe(updateCounts);
    const unsubWeb = websiteRepository.subscribe(() => {
      void updateWebsiteCounts();
    });
    return () => {
      unsubDb();
      unsubWeb();
    };
  }, [currentProfile?.restaurant_id]);

  const navItems = getSidebarNavItemsForRole(role, {
    activeRequestsCount,
    pendingWebsiteCount,
  });

  const toggleSound = () => {
    const next = !isMuted;
    audioService.setMuted(next);
    if (!next) {
      audioService.playNewOrderChime();
    }
    setIsMuted(next);
  };

  const breadcrumbLabel = isOwnerConsole
    ? location.pathname
        .replace('/owner', 'Owner')
        .replace(/^\//, '')
        .replace(/\//g, ' · ') || 'Owner'
    : location.pathname
        .replace('/admin', 'Admin')
        .replace(/^\//, '')
        .replace(/\//g, ' · ') || 'Admin';

  return (
    <div className="min-h-[100dvh] bg-[#F7F8FC] flex text-slate-900 font-sans">
      {/* Mobile Sidebar Overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 z-40 lg:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar Navigation (Dark Navy #0B1220) */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-[#0B1220] text-slate-300 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 flex items-center justify-between px-6 border-b border-slate-800">
          <Link to={isOwnerConsole ? '/owner' : '/admin'} className="flex items-center gap-2.5">
            <RestoLogo size="md" className="border border-slate-700/70 shadow-md" />
            <div>
              <h1 className="font-bold text-white text-base tracking-wide flex items-center gap-1.5">
                RESTO <span className="text-brand-purple">OS</span>
              </h1>
              <span className="text-[10px] text-slate-400 uppercase tracking-widest font-mono">
                By HackifyPro
              </span>
            </div>
          </Link>
          <button
            onClick={() => setIsSidebarOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Authenticated Staff Identity Banner */}
        <div className="px-4 py-3 bg-slate-900/60 border-b border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span className="font-semibold text-slate-300 truncate max-w-[140px]">
              {currentProfile?.full_name || 'Staff Member'}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-brand-purple/20 text-brand-purple text-[10px] uppercase font-black">
              {role || 'STAFF'}
            </span>
          </div>
          <p className="text-[10px] text-slate-500 font-mono truncate">
            {currentProfile?.employee_id || currentProfile?.email}
          </p>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.href;
            return (
              <Link
                key={item.href}
                to={item.href}
                onClick={() => setIsSidebarOpen(false)}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all duration-150 ${
                  isActive
                    ? 'bg-brand-purple text-white shadow-md'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </div>
                {item.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-brand-orange text-white font-bold tabular-nums">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        <div className="p-4 border-t border-slate-800 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center font-bold text-white text-xs">
              {currentProfile?.full_name?.charAt(0) || 'U'}
            </div>
            <div className="truncate max-w-[110px]">
              <p className="font-semibold text-white truncate">
                {currentProfile?.full_name || 'Staff'}
              </p>
              <p className="text-[10px] text-slate-400 truncate">
                {currentProfile?.email || 'Logged in'}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              logout();
              navigate(isOwnerConsole ? '/staff/login' : '/admin/login');
            }}
            title="Sign Out"
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 py-2 bg-slate-950/70 border-t border-slate-800/80 text-center text-[10px] text-slate-400">
          A product of <span className="font-bold text-slate-200">HackifyPro</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen min-w-0">
        {/* Top Header Bar */}
        <header className="h-16 bg-white border-b border-slate-200/80 sticky top-0 z-30 px-3 sm:px-6 flex items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button
              onClick={() => setIsSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:bg-slate-100 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 font-medium truncate">
              <RestoLogo size="xs" className="hidden md:block" />
              <span>Resto OS</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <span className="font-semibold text-slate-900 capitalize truncate">
                {breadcrumbLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Role-Tailored PWA Web App Install */}
            <PWAInstallControl
              role={isOwnerConsole ? 'owner' : 'admin'}
              variant="light"
            />

            {/* Audio Synth Mute Toggle */}
            <button
              onClick={toggleSound}
              title={isMuted ? 'Unmute Real-Time Chimes' : 'Mute Real-Time Chimes'}
              className={`p-2 rounded-xl border text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                isMuted
                  ? 'border-red-200 bg-red-50 text-red-600'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span className="hidden md:inline font-semibold">
                {isMuted ? 'Muted' : 'Sound Active'}
              </span>
            </button>

            {/* Quick Public Website & QR Menu preview links */}
            <Link
              to="/"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:flex px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-800 text-xs font-semibold hover:bg-slate-200/70 transition-colors items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Live Website</span>
            </Link>
            <Link
              to="/order"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-xl bg-orange-50 border border-orange-200 text-brand-orange text-xs font-semibold hover:bg-orange-100 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <span>QR Menu</span>
            </Link>

            {/* Bell Alert Drawer Indicator */}
            <button
              onClick={() => navigate(isOwnerConsole ? '/owner' : '/admin/qr')}
              className="relative p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors"
              title={isOwnerConsole ? 'Owner Live Alerts' : 'Notifications & Repeat Scans'}
            >
              <Bell className="w-4 h-4" />
              {activeRequestsCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {activeRequestsCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Dynamic Page Content */}
        <main className="flex-1 p-3.5 sm:p-6 md:p-8 max-w-7xl w-full mx-auto overflow-x-hidden">
          {children}
        </main>
        <BackToTopButton accentColor="#7047EB" />
      </div>
    </div>
  );
};
