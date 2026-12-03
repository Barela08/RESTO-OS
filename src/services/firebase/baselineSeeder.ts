// ====================================================================
// RESTO OS - Idempotent Client-Side Firestore Baseline Initializer
// Populates required restaurant configuration, menu, tables, QR tokens,
// kitchen stations, RBAC metadata, and optional role accounts strictly
// through deployed firestore.rules under the signed-in admin's session.
// NEVER inserts fake orders, fake revenue, or fake ratings.
// ====================================================================

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, isFirebaseConfigured, OperationType } from '../../lib/firebase';
import { FirebaseAuthService } from './authService';
import { StaffRoleType } from '../../types';

export interface CollectionSeedSummary {
  collection: string;
  created: number;
  skipped: number;
}

export interface BaselineStatus {
  hasRestaurant: boolean;
  hasMenuItems: boolean;
  hasTables: boolean;
  needsSetup: boolean;
}

export interface ProvisionedAccountOutput {
  role: StaffRoleType | 'customer';
  email: string;
  username: string;
  status: 'CREATED' | 'ALREADY_EXISTS' | 'FAILED';
  uid?: string;
  initialPassword?: string;
  error?: string;
}

function generateSecureBrowserPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+';
  const all = upper + lower + digits + symbols;

  const randInt = (max: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  };

  const chars = [
    upper[randInt(upper.length)],
    lower[randInt(lower.length)],
    digits[randInt(digits.length)],
    symbols[randInt(symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[randInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const STAFF_ROLES = [
  {
    roleId: 'owner',
    roleName: 'Restaurant Owner',
    description: 'Full administrative ownership, staff creation, financial reporting, and audit log access',
    isSystemRole: true,
  },
  {
    roleId: 'admin',
    roleName: 'General Manager / Admin',
    description: 'Floor management, menu updates, table status control, and operational staff supervision',
    isSystemRole: true,
  },
  {
    roleId: 'counter',
    roleName: 'Cash Counter / Cashier',
    description: 'POS billing, invoice issuance, cash payment confirmation, and daily collection closing',
    isSystemRole: true,
  },
  {
    roleId: 'waiter',
    roleName: 'Floor Waiter',
    description: 'Table assignment, customer service requests, assistance answering, and order delivery',
    isSystemRole: true,
  },
  {
    roleId: 'kitchen',
    roleName: 'Kitchen Chef',
    description: 'Kitchen Display System ticket tracking, cooking progress, and handover signaling',
    isSystemRole: true,
  },
];

const ROLE_PERMISSIONS = [
  { permissionId: 'perm-owner-all', roleId: 'owner', module: 'all', actions: ['create', 'read', 'update', 'delete'] },
  { permissionId: 'perm-admin-ops', roleId: 'admin', module: 'operations', actions: ['create', 'read', 'update'] },
  { permissionId: 'perm-counter-billing', roleId: 'counter', module: 'billing', actions: ['create', 'read', 'update'] },
  { permissionId: 'perm-waiter-service', roleId: 'waiter', module: 'tables', actions: ['read', 'update'] },
  { permissionId: 'perm-kitchen-kds', roleId: 'kitchen', module: 'kitchen', actions: ['read', 'update'] },
];

const KITCHEN_STATIONS = [
  { stationId: 'sta-curry', name: 'Gravy & Curry Station', code: 'CURRY', displayOrder: 1, isActive: true },
  { stationId: 'sta-tandoor', name: 'Sigri Charcoal & Tandoor', code: 'TANDOOR', displayOrder: 2, isActive: true },
  { stationId: 'sta-beverage', name: 'Bar & Mixology Dispense', code: 'BAR', displayOrder: 3, isActive: true },
  { stationId: 'sta-dessert', name: 'Bakery & Desserts Station', code: 'DESSERT', displayOrder: 4, isActive: true },
];

const MENU_CATEGORIES = [
  { categoryId: 'cat-starters', name: 'Artisanal Starters', slug: 'starters', icon: 'Utensils', displayOrder: 1, isActive: true },
  { categoryId: 'cat-mains', name: 'Curries & Signature Mains', slug: 'mains', icon: 'Flame', displayOrder: 2, isActive: true },
  { categoryId: 'cat-breads', name: 'Tandoori Breads & Rice', slug: 'breads', icon: 'Wheat', displayOrder: 3, isActive: true },
  { categoryId: 'cat-desserts', name: 'Artisan Desserts', slug: 'desserts', icon: 'Sparkles', displayOrder: 4, isActive: true },
  { categoryId: 'cat-beverages', name: 'Mocktails & Beverages', slug: 'beverages', icon: 'Coffee', displayOrder: 5, isActive: true },
];

const MENU_ITEMS = [
  {
    itemId: 'itm-paneer-tikka',
    categoryId: 'cat-starters',
    name: 'Smoked Malai Paneer Tikka',
    description: 'Charcoal-grilled cottage cheese cubes marinated in Greek yogurt, cardamom, and roasted spices.',
    basePrice: 340,
    isVeg: true,
    isSpicy: false,
    isBestSeller: true,
    imageUrl: 'https://images.unsplash.com/photo-1599488615731-7e5c2823ff28?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-tandoor',
    isAvailable: true,
    prepTimeMinutes: 15,
  },
  {
    itemId: 'itm-murgh-tikka',
    categoryId: 'cat-starters',
    name: 'Bhatti Murgh Tikka',
    description: 'Succulent boneless chicken morsels cooked over flaming sigri charcoal with degi mirch marinade.',
    basePrice: 420,
    isVeg: false,
    isSpicy: true,
    isBestSeller: true,
    imageUrl: 'https://images.unsplash.com/photo-1628294895950-9805252327bc?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-tandoor',
    isAvailable: true,
    prepTimeMinutes: 18,
  },
  {
    itemId: 'itm-dal-makhani',
    categoryId: 'cat-mains',
    name: '24-Hour Slow Cooked Dal Makhani',
    description: 'Slow-simmered black urad lentils infused with vine-ripened tomatoes, white butter and double cream.',
    basePrice: 360,
    isVeg: true,
    isSpicy: false,
    isBestSeller: true,
    imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-curry',
    isAvailable: true,
    prepTimeMinutes: 10,
  },
  {
    itemId: 'itm-butter-chicken',
    categoryId: 'cat-mains',
    name: 'Old Delhi Butter Chicken',
    description: 'Tandoor roasted chicken tossed in a silky satin-smooth tomato, cashew nut and fenugreek gravy.',
    basePrice: 480,
    isVeg: false,
    isSpicy: false,
    isBestSeller: true,
    imageUrl: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-curry',
    isAvailable: true,
    prepTimeMinutes: 15,
  },
  {
    itemId: 'itm-garlic-naan',
    categoryId: 'cat-breads',
    name: 'Butter Garlic Naan',
    description: 'Refined wheat tandoori bread layered with fresh chopped garlic, cilantro and farm churned butter.',
    basePrice: 85,
    isVeg: true,
    isSpicy: false,
    isBestSeller: true,
    imageUrl: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-tandoor',
    isAvailable: true,
    prepTimeMinutes: 8,
  },
  {
    itemId: 'itm-gulab-jamun',
    categoryId: 'cat-desserts',
    name: 'Saffron Stuffed Gulab Jamun',
    description: 'Warm artisanal khoya dumplings soaked in wild saffron and cardamom honey syrup.',
    basePrice: 180,
    isVeg: true,
    isSpicy: false,
    isBestSeller: false,
    imageUrl: 'https://images.unsplash.com/photo-1589119908995-c6837fa14d48?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-dessert',
    isAvailable: true,
    prepTimeMinutes: 5,
  },
  {
    itemId: 'itm-mint-mojito',
    categoryId: 'cat-beverages',
    name: 'Fresh Lime & Mint Cooler',
    description: 'Muddled garden mint, cold-pressed lime, cane syrup, and chilled sparkling soda.',
    basePrice: 160,
    isVeg: true,
    isSpicy: false,
    isBestSeller: true,
    imageUrl: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=400&q=80',
    kitchenStationId: 'sta-beverage',
    isAvailable: true,
    prepTimeMinutes: 4,
  },
];

const MENU_ADDONS = [
  { addonId: 'add-extra-butter', name: 'Extra Farm Churned Butter', price: 30, isAvailable: true },
  { addonId: 'add-extra-gravy', name: 'Extra Makhani Gravy Bowl', price: 90, isAvailable: true },
  { addonId: 'add-mint-chutney', name: 'Roasted Garlic & Mint Dip', price: 25, isAvailable: true },
];

const RESTAURANT_TABLES = [
  { tableId: 'tbl-01', tableNumber: 'T-01', seatingCapacity: 2, floorArea: 'Window Bay', status: 'AVAILABLE', isActive: true },
  { tableId: 'tbl-02', tableNumber: 'T-02', seatingCapacity: 2, floorArea: 'Window Bay', status: 'AVAILABLE', isActive: true },
  { tableId: 'tbl-03', tableNumber: 'T-03', seatingCapacity: 4, floorArea: 'Main Dining', status: 'AVAILABLE', isActive: true },
  { tableId: 'tbl-04', tableNumber: 'T-04', seatingCapacity: 4, floorArea: 'Main Dining', status: 'AVAILABLE', isActive: true },
  { tableId: 'tbl-05', tableNumber: 'T-05', seatingCapacity: 6, floorArea: 'Family Lounge', status: 'AVAILABLE', isActive: true },
  { tableId: 'tbl-06', tableNumber: 'T-06', seatingCapacity: 4, floorArea: 'Main Dining', status: 'AVAILABLE', isActive: true },
];

const ROLE_ACCOUNT_DEFAULTS: Array<{
  role: StaffRoleType | 'customer';
  email: string;
  username: string;
  fullName: string;
  phone: string;
  designation: string;
  employeeCode: string;
}> = [
  {
    role: 'owner',
    email: 'owner@thegrandbistro.in',
    username: 'owner',
    fullName: 'Vikramaditya Singhania',
    phone: '+91 98000 00001',
    designation: 'Restaurant Proprietor',
    employeeCode: 'EMP-OWN-001',
  },
  {
    role: 'waiter',
    email: 'waiter@thegrandbistro.in',
    username: 'waiter',
    fullName: 'Rahul Deshmukh',
    phone: '+91 98000 00004',
    designation: 'Senior Floor Captain',
    employeeCode: 'EMP-WTR-004',
  },
  {
    role: 'kitchen',
    email: 'kitchen@thegrandbistro.in',
    username: 'kitchen',
    fullName: 'Chef Sanjeev Kumar',
    phone: '+91 98000 00005',
    designation: 'Executive Head Chef',
    employeeCode: 'EMP-KIT-005',
  },
  {
    role: 'counter',
    email: 'counter@thegrandbistro.in',
    username: 'counter',
    fullName: 'Amit Verma',
    phone: '+91 98000 00003',
    designation: 'Cashier & Counter Manager',
    employeeCode: 'EMP-CTR-003',
  },
  {
    role: 'customer',
    email: 'customer@thegrandbistro.in',
    username: 'customer',
    fullName: 'Diner Guest Account',
    phone: '+91 98000 00009',
    designation: 'Customer',
    employeeCode: 'CUST-001',
  },
];

async function seedIfMissing(
  collectionName: string,
  docId: string,
  payload: Record<string, unknown>
): Promise<'created' | 'skipped'> {
  if (!db) throw new Error('Firestore is not initialized.');
  const ref = doc(db, collectionName, docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return 'skipped';
    }
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return 'created';
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${collectionName}/${docId}`);
    throw err;
  }
}

export class BaselineFirestoreSeeder {
  public static async checkStatus(restaurantId: string): Promise<BaselineStatus> {
    if (!db || !isFirebaseConfigured()) {
      return { hasRestaurant: true, hasMenuItems: true, hasTables: true, needsSetup: false };
    }

    try {
      const [restSnap, menuSnap, tableSnap] = await Promise.all([
        getDoc(doc(db, 'restaurants', restaurantId)),
        getDocs(query(collection(db, 'menuItems'), where('restaurantId', '==', restaurantId), limit(1))),
        getDocs(query(collection(db, 'restaurantTables'), where('restaurantId', '==', restaurantId), limit(1))),
      ]);
      const hasRestaurant = restSnap.exists();
      const hasMenuItems = !menuSnap.empty;
      const hasTables = !tableSnap.empty;
      return {
        hasRestaurant,
        hasMenuItems,
        hasTables,
        needsSetup: !hasRestaurant || !hasMenuItems || !hasTables,
      };
    } catch {
      return { hasRestaurant: false, hasMenuItems: false, hasTables: false, needsSetup: true };
    }
  }

  public static async seedBaselineData(
    restaurantId: string,
    ownerUserId?: string
  ): Promise<CollectionSeedSummary[]> {
    if (!db || !isFirebaseConfigured()) {
      throw new Error('Firebase Firestore is not configured.');
    }

    const summaries: CollectionSeedSummary[] = [];

    // 1. Restaurant profile & settings
    const restRes = await seedIfMissing('restaurants', restaurantId, {
      restaurantId,
      ...(ownerUserId ? { ownerUserId } : {}),
      name: 'The Grand Bistro & Craft Kitchen',
      tagline: 'Artisanal Flavors, Smart Dining Experience',
      logoUrl: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=300&q=80',
      address: '108 Platinum Tower, Ring Road, Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
      phone: '+91 98765 43210',
      email: 'contact@thegrandbistro.in',
      gstin: '29ABCDE1234F1Z5',
      fssaiLicense: '11223344556677',
      currency: 'INR',
      currencySymbol: '₹',
      timezone: 'Asia/Kolkata',
      isActive: true,
      settings: {
        cgstRate: 0.025,
        sgstRate: 0.025,
        autoAcceptOrders: false,
        voiceEnabled: true,
        voiceLanguage: 'hi',
        soundVolume: 0.9,
        waiterEscalationTimeoutSeconds: 60,
      },
      paymentSettings: {
        upiEnabled: true,
        cashEnabled: true,
        cardEnabled: true,
        upiMerchantName: 'The Grand Bistro',
      },
    });
    summaries.push({
      collection: 'restaurants',
      created: restRes === 'created' ? 1 : 0,
      skipped: restRes === 'skipped' ? 1 : 0,
    });

    // 2. Staff roles & permissions
    let rolesCreated = 0;
    let rolesSkipped = 0;
    for (const r of STAFF_ROLES) {
      const res = await seedIfMissing('staffRoles', r.roleId, r);
      if (res === 'created') rolesCreated++;
      else rolesSkipped++;
    }
    summaries.push({ collection: 'staffRoles', created: rolesCreated, skipped: rolesSkipped });

    let permsCreated = 0;
    let permsSkipped = 0;
    for (const p of ROLE_PERMISSIONS) {
      const res = await seedIfMissing('rolePermissions', p.permissionId, p);
      if (res === 'created') permsCreated++;
      else permsSkipped++;
    }
    summaries.push({ collection: 'rolePermissions', created: permsCreated, skipped: permsSkipped });

    // 3. Kitchen stations
    let staCreated = 0;
    let staSkipped = 0;
    for (const s of KITCHEN_STATIONS) {
      const res = await seedIfMissing('kitchenStations', s.stationId, { ...s, restaurantId });
      if (res === 'created') staCreated++;
      else staSkipped++;
    }
    summaries.push({ collection: 'kitchenStations', created: staCreated, skipped: staSkipped });

    // 4. Menu categories, items, addons
    let catCreated = 0;
    let catSkipped = 0;
    for (const c of MENU_CATEGORIES) {
      const res = await seedIfMissing('menuCategories', c.categoryId, { ...c, restaurantId });
      if (res === 'created') catCreated++;
      else catSkipped++;
    }
    summaries.push({ collection: 'menuCategories', created: catCreated, skipped: catSkipped });

    let itmCreated = 0;
    let itmSkipped = 0;
    for (const item of MENU_ITEMS) {
      const res = await seedIfMissing('menuItems', item.itemId, { ...item, restaurantId });
      if (res === 'created') itmCreated++;
      else itmSkipped++;
    }
    summaries.push({ collection: 'menuItems', created: itmCreated, skipped: itmSkipped });

    let addCreated = 0;
    let addSkipped = 0;
    for (const addon of MENU_ADDONS) {
      const res = await seedIfMissing('menuAddons', addon.addonId, { ...addon, restaurantId });
      if (res === 'created') addCreated++;
      else addSkipped++;
    }
    summaries.push({ collection: 'menuAddons', created: addCreated, skipped: addSkipped });

    // 5. Tables & permanent QR tokens
    let tblCreated = 0;
    let tblSkipped = 0;
    let qrCreated = 0;
    let qrSkipped = 0;
    for (const tbl of RESTAURANT_TABLES) {
      const res = await seedIfMissing('restaurantTables', tbl.tableId, { ...tbl, restaurantId });
      if (res === 'created') tblCreated++;
      else tblSkipped++;

      const tokenId = `qr-${tbl.tableId}`;
      const nonce = generateSecureBrowserPassword(24);
      const tokenHash = await sha256Hex(`${restaurantId}:${tbl.tableId}:${nonce}`);
      const qrRes = await seedIfMissing('qrTokens', tokenId, {
        tokenId,
        restaurantId,
        tableId: tbl.tableId,
        tableNumber: tbl.tableNumber,
        tokenHash,
        isPermanent: true,
        isRevoked: false,
      });
      if (qrRes === 'created') qrCreated++;
      else qrSkipped++;
    }
    summaries.push({ collection: 'restaurantTables', created: tblCreated, skipped: tblSkipped });
    summaries.push({ collection: 'qrTokens', created: qrCreated, skipped: qrSkipped });

    return summaries;
  }

  public static async provisionDefaultRoleAccounts(
    restaurantId: string
  ): Promise<ProvisionedAccountOutput[]> {
    const outputs: ProvisionedAccountOutput[] = [];

    for (const spec of ROLE_ACCOUNT_DEFAULTS) {
      const password = generateSecureBrowserPassword(16);
      try {
        const res = await FirebaseAuthService.provisionStaffAccount({
          restaurantId,
          fullName: spec.fullName,
          username: spec.username,
          email: spec.email,
          password,
          role: spec.role,
          phone: spec.phone,
          designation: spec.designation,
          employeeCode: spec.employeeCode,
        });
        outputs.push({
          role: spec.role,
          email: spec.email,
          username: spec.username,
          status: 'CREATED',
          uid: res.userId,
          initialPassword: password,
        });
      } catch (err: any) {
        if (err?.code === 'auth/email-already-in-use') {
          outputs.push({
            role: spec.role,
            email: spec.email,
            username: spec.username,
            status: 'ALREADY_EXISTS',
          });
        } else {
          outputs.push({
            role: spec.role,
            email: spec.email,
            username: spec.username,
            status: 'FAILED',
            error: err?.message || 'Provisioning failed',
          });
        }
      }
    }

    return outputs;
  }
}
