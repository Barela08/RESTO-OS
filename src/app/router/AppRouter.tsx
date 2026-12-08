import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import { RoleBasedGuard } from '../guards/RoleBasedGuard';
import { RouteErrorBoundary, RouteLoadingFallback } from '../../components/common/RouteBoundary';

// Lazy-loaded Layouts & Customer Views
const CustomerLayout = lazy(() =>
  import('../../components/layout/CustomerLayout').then((m) => ({ default: m.CustomerLayout }))
);
const CustomerHomePage = lazy(() =>
  import('../../modules/customer/CustomerHomePage').then((m) => ({ default: m.CustomerHomePage }))
);
const MenuPage = lazy(() =>
  import('../../modules/customer/MenuPage').then((m) => ({ default: m.MenuPage }))
);
const CustomerBagPage = lazy(() =>
  import('../../modules/customer/CustomerBagPage').then((m) => ({ default: m.CustomerBagPage }))
);
const CustomerOrdersPage = lazy(() =>
  import('../../modules/customer/CustomerOrdersPage').then((m) => ({ default: m.CustomerOrdersPage }))
);
const CustomerProfilePage = lazy(() =>
  import('../../modules/customer/CustomerProfilePage').then((m) => ({ default: m.CustomerProfilePage }))
);
const OrderTrackingPage = lazy(() =>
  import('../../modules/customer/OrderTrackingPage').then((m) => ({ default: m.OrderTrackingPage }))
);
const CustomerPaymentPage = lazy(() =>
  import('../../modules/customer/CustomerPaymentPage').then((m) => ({ default: m.CustomerPaymentPage }))
);
const CustomerLoyaltyPage = lazy(() =>
  import('../../modules/customer/CustomerLoyaltyPage').then((m) => ({ default: m.CustomerLoyaltyPage }))
);

// Lazy-loaded Auth Views
const AdminLoginPage = lazy(() =>
  import('../../modules/auth/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage }))
);
const StaffLoginPage = lazy(() =>
  import('../../modules/auth/StaffLoginPage').then((m) => ({ default: m.StaffLoginPage }))
);

// Lazy-loaded Staff Terminals (only fetched after RoleBasedGuard passes)
const KitchenDashboard = lazy(() =>
  import('../../modules/kitchen/KitchenDashboard').then((m) => ({ default: m.KitchenDashboard }))
);
const WaiterDashboard = lazy(() =>
  import('../../modules/waiter/WaiterDashboard').then((m) => ({ default: m.WaiterDashboard }))
);
const CashCounterDashboard = lazy(() =>
  import('../../modules/counter/CashCounterDashboard').then((m) => ({ default: m.CashCounterDashboard }))
);

// Lazy-loaded Admin Views (only fetched after RoleBasedGuard passes)
const AdminDashboard = lazy(() =>
  import('../../modules/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const AdminTables = lazy(() =>
  import('../../modules/admin/AdminTables').then((m) => ({ default: m.AdminTables }))
);
const AdminDailyQR = lazy(() =>
  import('../../modules/admin/AdminDailyQR').then((m) => ({ default: m.AdminDailyQR }))
);
const AdminMenu = lazy(() =>
  import('../../modules/admin/AdminMenu').then((m) => ({ default: m.AdminMenu }))
);
const AdminStaff = lazy(() =>
  import('../../modules/admin/AdminStaff').then((m) => ({ default: m.AdminStaff }))
);
const AdminInventory = lazy(() =>
  import('../../modules/admin/AdminInventory').then((m) => ({ default: m.AdminInventory }))
);
const AdminPayments = lazy(() =>
  import('../../modules/admin/AdminPayments').then((m) => ({ default: m.AdminPayments }))
);
const AdminLoyalty = lazy(() =>
  import('../../modules/admin/AdminLoyalty').then((m) => ({ default: m.AdminLoyalty }))
);
const AdminSettings = lazy(() =>
  import('../../modules/admin/AdminSettings').then((m) => ({ default: m.AdminSettings }))
);
const AdminNotificationsDiagnostics = lazy(() =>
  import('../../modules/admin/AdminNotificationsDiagnostics').then((m) => ({
    default: m.AdminNotificationsDiagnostics,
  }))
);
const AdminWebsiteOrders = lazy(() =>
  import('../../modules/admin/AdminWebsiteOrders').then((m) => ({
    default: m.AdminWebsiteOrders,
  }))
);
const AdminQRSecurity = lazy(() =>
  import('../../modules/admin/AdminQRSecurity').then((m) => ({
    default: m.AdminQRSecurity,
  }))
);

// Lazy-loaded Public Restaurant Website & Owner Website CMS
const PublicRestaurantWebsite = lazy(() =>
  import('../../modules/public-website/PublicRestaurantWebsite').then((m) => ({
    default: m.PublicRestaurantWebsite,
  }))
);
const OwnerWebsiteManager = lazy(() =>
  import('../../modules/owner/OwnerWebsiteManager').then((m) => ({
    default: m.OwnerWebsiteManager,
  }))
);

// Lazy-loaded Owner Views (isolates Recharts & analytics bundle)
const OwnerDashboard = lazy(() =>
  import('../../modules/owner/OwnerDashboard').then((m) => ({ default: m.OwnerDashboard }))
);

const withCustomerRoute = (node: React.ReactNode) => (
  <CustomerLayout>{node}</CustomerLayout>
);

const RootEntryRoute: React.FC = () => {
  const [searchParams] = useSearchParams();
  // Preserve direct QR scans pointing to /?token=... or /?tableId=...
  if (searchParams.get('token') || searchParams.get('tableId')) {
    return withCustomerRoute(<CustomerHomePage />);
  }
  return <PublicRestaurantWebsite />;
};

export const AppRouter: React.FC = () => {
  return (
    <BrowserRouter>
      <RouteErrorBoundary>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            {/* ============================================================== */}
            {/* PUBLIC RESTAURANT WEBSITE & CUSTOMER QR ORDERING ROUTES        */}
            {/* ============================================================== */}
            <Route path="/" element={<RootEntryRoute />} />
            <Route path="/r/:slug" element={<PublicRestaurantWebsite />} />
            <Route path="/home" element={withCustomerRoute(<CustomerHomePage />)} />
            <Route path="/menu" element={withCustomerRoute(<MenuPage />)} />
            <Route path="/order" element={withCustomerRoute(<MenuPage />)} />
            <Route path="/bag" element={withCustomerRoute(<CustomerBagPage />)} />
            <Route path="/cart" element={withCustomerRoute(<CustomerBagPage />)} />
            <Route path="/order-now" element={withCustomerRoute(<CustomerBagPage />)} />
            <Route path="/orders" element={withCustomerRoute(<CustomerOrdersPage />)} />
            <Route path="/my-orders" element={withCustomerRoute(<CustomerOrdersPage />)} />
            <Route path="/profile" element={withCustomerRoute(<CustomerProfilePage />)} />
            <Route path="/account" element={withCustomerRoute(<CustomerProfilePage />)} />
            <Route path="/my-rewards" element={withCustomerRoute(<CustomerLoyaltyPage />)} />
            <Route path="/order/track/:id" element={withCustomerRoute(<OrderTrackingPage />)} />
            <Route path="/order/payment/:id" element={withCustomerRoute(<CustomerPaymentPage />)} />
            <Route path="/payment/:id" element={withCustomerRoute(<CustomerPaymentPage />)} />

            {/* ============================================================== */}
            {/* AUTHENTICATION ROUTES                                          */}
            {/* ============================================================== */}
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route path="/staff/login" element={<StaffLoginPage />} />

            {/* ============================================================== */}
            {/* STAFF TERMINALS (ROLE PROTECTED)                               */}
            {/* ============================================================== */}
            <Route
              path="/kitchen"
              element={
                <RoleBasedGuard allowedRoles={['kitchen', 'admin', 'owner', 'master_admin']}>
                  <KitchenDashboard />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/waiter"
              element={
                <RoleBasedGuard allowedRoles={['waiter', 'admin', 'owner', 'master_admin']}>
                  <WaiterDashboard />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/counter"
              element={
                <RoleBasedGuard allowedRoles={['counter', 'admin', 'owner', 'master_admin']}>
                  <CashCounterDashboard />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/staff/menu"
              element={
                <RoleBasedGuard allowedRoles={['kitchen', 'waiter', 'counter', 'admin', 'owner', 'master_admin']}>
                  <AdminMenu />
                </RoleBasedGuard>
              }
            />

            {/* ============================================================== */}
            {/* ADMIN MANAGEMENT ROUTES (MASTER ADMIN & ADMIN ONLY)            */}
            {/* ============================================================== */}
            <Route
              path="/admin"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminDashboard />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/tables"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminTables />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/qr"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminDailyQR />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/menu"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin', 'owner']}>
                  <AdminMenu />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/staff"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminStaff />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/terminals"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminStaff initialTab="terminals" />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/inventory"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin', 'owner']}>
                  <AdminInventory />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/payments"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin', 'owner']}>
                  <AdminPayments />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/loyalty"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin', 'owner']}>
                  <AdminLoyalty />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminSettings />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/notifications"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminNotificationsDiagnostics />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/website-orders"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin', 'owner', 'counter']}>
                  <AdminWebsiteOrders />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/admin/qr-security"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'admin']}>
                  <AdminQRSecurity />
                </RoleBasedGuard>
              }
            />

            {/* ============================================================== */}
            {/* OWNER EXECUTIVE ANALYTICS, WORKSPACE & PUBLIC WEBSITE CMS      */}
            {/* ============================================================== */}
            <Route
              path="/owner"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <OwnerDashboard />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/owner/website"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <OwnerWebsiteManager />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/owner/website-orders"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <AdminWebsiteOrders />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/owner/menu"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <AdminMenu />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/owner/payments"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <AdminPayments />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/owner/loyalty"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <AdminLoyalty />
                </RoleBasedGuard>
              }
            />
            <Route
              path="/owner/inventory"
              element={
                <RoleBasedGuard allowedRoles={['master_admin', 'owner', 'admin']}>
                  <AdminInventory />
                </RoleBasedGuard>
              }
            />

            {/* 404 Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </BrowserRouter>
  );
};
