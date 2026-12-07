// ====================================================================
// RESTO OS (by HackifyPro) - Granular Staff Permissions Catalog
// Powers Custom Role Builder & Per-Staff Permission Visibility/Editing
// ====================================================================

import { StaffRoleType } from '../types';

export interface StaffPermissionDefinition {
  key: string;
  label: string;
  description: string;
  group: 'Operations' | 'Billing & Customers' | 'Management & Security';
}

export const STAFF_PERMISSIONS_CATALOG: StaffPermissionDefinition[] = [
  {
    key: 'confirm_orders',
    label: 'Confirm Incoming Orders',
    description: 'Approve or reject customer QR orders before they reach Kitchen',
    group: 'Operations',
  },
  {
    key: 'kitchen_kds',
    label: 'Kitchen KDS Terminal',
    description: 'Accept, prepare, mark ready, and hand over kitchen tickets',
    group: 'Operations',
  },
  {
    key: 'waiter_floor',
    label: 'Waiter Floor & Serving',
    description: 'Manage floor tables, serve orders, and resolve table calls',
    group: 'Operations',
  },
  {
    key: 'manage_website_orders',
    label: 'Website Bookings & Online Orders',
    description: 'Verify, confirm, update, and manage website reservations & online orders',
    group: 'Operations',
  },
  {
    key: 'settle_bills',
    label: 'Bill Settlement & UPI Desk',
    description: 'Collect cash/UPI/card payments, verify UTRs, and issue GST invoices',
    group: 'Billing & Customers',
  },
  {
    key: 'delete_transactions',
    label: 'Edit & Delete Transactions',
    description: 'Correct order/payment mistakes and delete erroneous records',
    group: 'Billing & Customers',
  },
  {
    key: 'manage_customers_loyalty',
    label: 'Customers & Loyalty Stamps',
    description: 'View customer directory, award loyalty stamps, and redeem vouchers',
    group: 'Billing & Customers',
  },
  {
    key: 'manage_menu',
    label: 'Menu & Out-of-Stock Editor',
    description: 'Add, edit, delete dishes, upload photos, and toggle availability',
    group: 'Management & Security',
  },
  {
    key: 'manage_inventory',
    label: 'Inventory & Stock Control',
    description: 'Add, edit, delete inventory items and record stock adjustments',
    group: 'Management & Security',
  },
  {
    key: 'manage_staff_roles',
    label: 'Staff Accounts & Custom Roles',
    description: 'Provision staff accounts, build custom roles, and assign permissions',
    group: 'Management & Security',
  },
  {
    key: 'manage_qr_security',
    label: 'QR Analytics & Device Blocking',
    description: 'Inspect QR scan logs by table/location and suspend or block abusive devices',
    group: 'Management & Security',
  },
  {
    key: 'view_analytics',
    label: 'Executive Reports & Website CMS',
    description: 'View sales analytics, audit logs, and edit public restaurant website',
    group: 'Management & Security',
  },
];

export const ALL_PERMISSION_KEYS = STAFF_PERMISSIONS_CATALOG.map((p) => p.key);

export function getCanonicalDefaultPermissions(role: StaffRoleType | string): string[] {
  switch (role) {
    case 'master_admin':
    case 'owner':
    case 'admin':
      return [...ALL_PERMISSION_KEYS];
    case 'counter':
      return [
        'confirm_orders',
        'settle_bills',
        'delete_transactions',
        'manage_customers_loyalty',
        'manage_website_orders',
        'manage_menu',
      ];
    case 'waiter':
      return ['confirm_orders', 'waiter_floor', 'manage_customers_loyalty', 'manage_menu'];
    case 'kitchen':
      return ['kitchen_kds', 'manage_menu'];
    default:
      return [];
  }
}

export function getPermissionLabel(key: string): string {
  const found = STAFF_PERMISSIONS_CATALOG.find((p) => p.key === key);
  return found ? found.label : key.replace(/_/g, ' ');
}
