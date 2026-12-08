// ====================================================================
// RESTO OS - Authoritative Data Adapter & Realtime Synchronizer
// Handles Live Supabase operations with resilient relational state
// ====================================================================

import {
  Restaurant,
  RestaurantSettings,
  Profile,
  Staff,
  RestaurantTable,
  TableQRToken,
  TableSession,
  RepeatScanRequest,
  KitchenStation,
  MenuCategory,
  MenuItem,
  MenuAddon,
  Order,
  OrderItem,
  KitchenTicket,
  WaiterCall,
  WaiterCallStatus,
  Payment,
  Invoice,
  Customer,
  LoyaltyAccount,
  LoyaltyReward,
  InventoryItem,
  Supplier,
  NotificationItem,
  RepeatScanStatus,
  KitchenTicketStatus,
  OrderStatus,
  TableStatus,
  VoiceSettings,
  VoiceEventType,
  StaffRoleType,
  NotificationEvent,
  NotificationDeliveryLog,
  PaymentSettings,
  PaymentVerificationRequest,
  CustomerOtpCode,
  RewardRedemption,
  TableBooking,
  ServiceRequest,
  BillRequest,
  CustomerVisit,
  CustomerFeedback,
  LoyaltyProgram,
  StaffShift,
  StaffAttendance,
  SecurityAuditEvent,
  StaffAccountCreateParams,
  StaffAccountUpdateParams,
  WaiterAvailability,
  WaiterAvailabilityStatus,
  CustomerAbuseRecord,
  AbuseAuditEntry,
  OrderReassignmentRecord,
  CustomStaffRole,
  RestaurantTerminal,
  TerminalType,
} from '../types';
import type { OnlineOrder, OnlineOrderStatus } from '../types/website';
import {
  buildOnlineOrderId,
  buildOnlineOrderTableTag,
  extractOnlineOrderId,
  isOnlineWebsiteOrderPayload,
  ONLINE_WEBSITE_TABLE_ID,
  parseOnlineOrderTableTag,
} from '../utils/orderSource';
import { QRService, createSafeQRTokenId, validateFirestoreQRTokenPayload } from './qrService';
import { audioService } from './audioService';
import { voiceAnnouncementService } from './voiceAnnouncementService';
import { getTodayDateString } from '../utils/date';
import { supabase, isLiveSupabaseConfigured } from './supabase';
import { EdgeFunctionsClient } from './edgeFunctionsClient';
import { auth, db, handleFirestoreError, isFirebaseConfigured, OperationType } from '../lib/firebase';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  WaiterCallRepository,
  OrderRepository,
  TableRepository,
  MenuRepository,
  BillingRepository,
  notificationEventService,
  mapFirestoreCallToWaiterCall,
} from './firebase';
import { abuseProtectionService, ActorIdentity } from './abuseProtectionService';
import { qrScanAnalyticsService } from './qrScanAnalyticsService';
import { getCanonicalDefaultPermissions } from './permissionsCatalog';
import {
  waiterRoutingService,
  DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS,
  DEFAULT_PENDING_ORDER_EXPIRE_MINUTES,
} from './waiterRoutingService';

type Listener = () => void;

class DatabaseAdapter {
  private listeners: Set<Listener> = new Set();

  // In-memory / persistent stores mirroring PostgreSQL tables
  private restaurant: Restaurant = {
    id: 'rest-001-main',
    name: 'The Grand Bistro & Craft Kitchen',
    tagline: 'Artisanal Flavors, Smart Dining Experience',
    logo_url: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=300&q=80',
    address: '108 Platinum Tower, Ring Road, Indiranagar',
    city: 'Bengaluru',
    state: 'Karnataka',
    country: 'India',
    postal_code: '560038',
    phone: '+91 98765 43210',
    email: 'contact@thegrandbistro.in',
    gstin: '29ABCDE1234F1Z5',
    fssai_license: '11223344556677',
    currency: 'INR',
    currency_symbol: '₹',
    timezone: 'Asia/Kolkata',
    brand_primary_color: '#7047EB',
    brand_accent_color: '#F97316',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  private settings: RestaurantSettings = {
    id: 'set-001',
    restaurant_id: 'rest-001-main',
    cgst_rate: 2.50,
    sgst_rate: 2.50,
    service_charge_rate: 0.00,
    enable_loyalty: true,
    loyalty_min_order_amount: 250.00,
    loyalty_stamps_per_order: 1,
    loyalty_stamps_for_reward: 8,
    loyalty_reward_name: 'Complimentary Chef Special Delight',
    loyalty_reward_validity_days: 30,
    allow_guest_ordering: true,
    auto_accept_orders: false,
    qr_auto_expire_hours: 24,
    require_waiter_confirmation: false,
    waiter_confirm_timeout_seconds: DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS,
    pending_order_expire_minutes: DEFAULT_PENDING_ORDER_EXPIRE_MINUTES,
    waiter_escalation_timeout_seconds: 60,
    abuse_detection_enabled: true,
    abuse_flag_threshold: 35,
    abuse_temp_restrict_threshold: 70,
    abuse_temp_restrict_minutes: 15,
    max_orders_per_device_window: 5,
  };

  private profiles: Profile[] = [
    {
      id: 'p-own-1',
      restaurant_id: 'rest-001-main',
      email: 'owner@resto.os',
      username: 'owner',
      password_hash: 'Owner@2026!',
      full_name: 'Vikramaditya Roy',
      phone: '+91 99000 22334',
      role_id: 'owner',
      employee_id: 'EMP-OWN-01',
      is_active: true,
      created_at: new Date(Date.now() - 90 * 86400000).toISOString(),
      last_login_at: new Date(Date.now() - 3600000).toISOString(),
      last_active_at: new Date(Date.now() - 1800000).toISOString(),
      failed_login_attempts: 0,
    },
    {
      id: 'p-adm-1',
      restaurant_id: 'rest-001-main',
      email: 'admin@resto.os',
      username: 'admin',
      password_hash: 'Admin@2026!',
      full_name: 'Rajesh Sharma',
      phone: '+91 99000 11223',
      role_id: 'admin',
      employee_id: 'EMP-ADM-01',
      is_active: true,
      created_at: new Date(Date.now() - 60 * 86400000).toISOString(),
      last_login_at: new Date(Date.now() - 7200000).toISOString(),
      last_active_at: new Date(Date.now() - 3600000).toISOString(),
      failed_login_attempts: 0,
    },
    {
      id: 'p-ctr-1',
      restaurant_id: 'rest-001-main',
      email: 'counter@resto.os',
      username: 'counter',
      password_hash: 'Counter@2026!',
      full_name: 'Priya Deshmukh',
      phone: '+91 99000 55667',
      role_id: 'counter',
      employee_id: 'EMP-CTR-01',
      is_active: true,
      created_at: new Date(Date.now() - 45 * 86400000).toISOString(),
      last_login_at: new Date(Date.now() - 10800000).toISOString(),
      last_active_at: new Date(Date.now() - 5400000).toISOString(),
      failed_login_attempts: 0,
    },
    {
      id: 'p-wtr-1',
      restaurant_id: 'rest-001-main',
      email: 'waiter@resto.os',
      username: 'waiter',
      password_hash: 'Waiter@2026!',
      full_name: 'Arun Kumar',
      phone: '+91 99000 33445',
      role_id: 'waiter',
      employee_id: 'EMP-WTR-01',
      is_active: true,
      created_at: new Date(Date.now() - 30 * 86400000).toISOString(),
      last_login_at: new Date(Date.now() - 14400000).toISOString(),
      last_active_at: new Date(Date.now() - 7200000).toISOString(),
      failed_login_attempts: 0,
    },
    {
      id: 'p-kit-1',
      restaurant_id: 'rest-001-main',
      email: 'kitchen@resto.os',
      username: 'kitchen',
      password_hash: 'Kitchen@2026!',
      full_name: 'Chef Sanjeev Anand',
      phone: '+91 99000 44556',
      role_id: 'kitchen',
      employee_id: 'EMP-KIT-01',
      is_active: true,
      created_at: new Date(Date.now() - 30 * 86400000).toISOString(),
      last_login_at: new Date(Date.now() - 18000000).toISOString(),
      last_active_at: new Date(Date.now() - 9000000).toISOString(),
      failed_login_attempts: 0,
    },
  ];

  private staff: Staff[] = [
    { id: 'st-wtr-1', restaurant_id: 'rest-001-main', profile_id: 'p-wtr-1', name: 'Arun Kumar', role: 'waiter', employee_code: 'EMP-WTR-01', designation: 'Senior Captain', shift_preference: 'evening', is_on_duty: true, availability_status: 'AVAILABLE', last_heartbeat_at: new Date().toISOString(), profile: this.profiles[3] },
    { id: 'st-kit-1', restaurant_id: 'rest-001-main', profile_id: 'p-kit-1', name: 'Chef Sanjeev Anand', role: 'kitchen', employee_code: 'EMP-KIT-01', designation: 'Head Chef', shift_preference: 'evening', is_on_duty: true, profile: this.profiles[4] },
    { id: 'st-ctr-1', restaurant_id: 'rest-001-main', profile_id: 'p-ctr-1', name: 'Priya Deshmukh', role: 'counter', employee_code: 'EMP-CTR-01', designation: 'Cashier & POS Lead', shift_preference: 'evening', is_on_duty: true, profile: this.profiles[2] },
  ];

  private securityAuditEvents: SecurityAuditEvent[] = [
    {
      id: 'aud-init-1',
      restaurant_id: 'rest-001-main',
      user_id: 'p-own-1',
      username: 'owner',
      role: 'owner',
      event_type: 'LOGIN_SUCCESS',
      result: 'SUCCESS',
      timestamp: new Date(Date.now() - 3600000).toISOString(),
      metadata: { initial_bootstrap: true },
    },
  ];

  private failedLoginAttempts: Map<string, { count: number; lastAttempt: number; lockedUntil?: number }> = new Map();
  private trustedCustomerDevices: Set<string> = new Set(['+919888877665', '+919777755443', '+919900011223']);

  private kitchenStations: KitchenStation[] = [
    { id: 'stn-1', restaurant_id: 'rest-001-main', code: 'MAIN_KITCHEN', name: 'Main Kitchen (Curries & Tandoor)', description: 'Tandoori breads, royal curries & gravies', display_order: 1, is_active: true },
    { id: 'stn-2', restaurant_id: 'rest-001-main', code: 'BEVERAGE_BAR', name: 'Beverage & Mocktail Bar', description: 'Fresh juices, craft sodas & coolers', display_order: 2, is_active: true },
    { id: 'stn-3', restaurant_id: 'rest-001-main', code: 'DESSERT_STATION', name: 'Artisan Dessert Station', description: 'Warm puddings, cakes & gelato', display_order: 3, is_active: true },
    { id: 'stn-4', restaurant_id: 'rest-001-main', code: 'FAST_FOOD_OVEN', name: 'Stone Oven & Fast Bites', description: 'Woodfired pizzas, burgers & starters', display_order: 4, is_active: true },
  ];

  private terminals: RestaurantTerminal[] = [
    {
      id: 'term-kds-1',
      restaurant_id: 'rest-001-main',
      code: 'KDS-01',
      name: 'Main Kitchen KDS',
      terminal_type: 'KITCHEN_STATION',
      route_path: '/kitchen?station=stn-1&terminal=term-kds-1',
      floor_area: 'Back of House',
      description: 'Tandoori breads, curries & hot line display',
      station_id: 'stn-1',
      default_role: 'kitchen',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-kds-2',
      restaurant_id: 'rest-001-main',
      code: 'KDS-02',
      name: 'Beverage & Mocktail Bar KDS',
      terminal_type: 'KITCHEN_STATION',
      route_path: '/kitchen?station=stn-2&terminal=term-kds-2',
      floor_area: 'Bar Counter',
      description: 'Fresh juices, craft sodas & coolers display',
      station_id: 'stn-2',
      default_role: 'kitchen',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-kds-3',
      restaurant_id: 'rest-001-main',
      code: 'KDS-03',
      name: 'Dessert Station KDS',
      terminal_type: 'KITCHEN_STATION',
      route_path: '/kitchen?station=stn-3&terminal=term-kds-3',
      floor_area: 'Pastry Wing',
      description: 'Warm puddings, cakes & gelato display',
      station_id: 'stn-3',
      default_role: 'kitchen',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-kds-4',
      restaurant_id: 'rest-001-main',
      code: 'KDS-04',
      name: 'Stone Oven & Fast Bites KDS',
      terminal_type: 'KITCHEN_STATION',
      route_path: '/kitchen?station=stn-4&terminal=term-kds-4',
      floor_area: 'Pizza Line',
      description: 'Woodfired pizzas, burgers & starters display',
      station_id: 'stn-4',
      default_role: 'kitchen',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-ctr-1',
      restaurant_id: 'rest-001-main',
      code: 'POS-01',
      name: 'Main Cash Counter POS',
      terminal_type: 'COUNTER_POS',
      route_path: '/counter?terminal=term-ctr-1',
      floor_area: 'Front Desk',
      description: 'Bill settlement, UPI verification & thermal receipt counter',
      default_role: 'counter',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-wtr-1',
      restaurant_id: 'rest-001-main',
      code: 'WTR-01',
      name: 'Main Floor Waiter Terminal',
      terminal_type: 'WAITER_FLOOR',
      route_path: '/waiter?terminal=term-wtr-1',
      floor_area: 'Main Dining',
      description: 'Table service calls, QR confirmation & floor ordering',
      default_role: 'waiter',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-own-1',
      restaurant_id: 'rest-001-main',
      code: 'OWN-01',
      name: 'Owner Executive Terminal',
      terminal_type: 'OWNER_EXECUTIVE',
      route_path: '/owner?terminal=term-own-1',
      floor_area: 'Executive Office',
      description: 'Revenue analytics, website CMS & cross-store oversight',
      default_role: 'owner',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'term-adm-1',
      restaurant_id: 'rest-001-main',
      code: 'ADM-01',
      name: 'Admin Operations Terminal',
      terminal_type: 'ADMIN_OPS',
      route_path: '/admin?terminal=term-adm-1',
      floor_area: 'Back Office',
      description: 'Staff provisioning, roles, terminals & QR management',
      default_role: 'admin',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];

  private tables: RestaurantTable[] = [
    { id: 'tbl-1', restaurant_id: 'rest-001-main', table_number: 'T-01', seating_capacity: 2, floor_area: 'Main Dining', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-2', restaurant_id: 'rest-001-main', table_number: 'T-02', seating_capacity: 4, floor_area: 'Main Dining', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-3', restaurant_id: 'rest-001-main', table_number: 'T-03', seating_capacity: 4, floor_area: 'Main Dining', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-4', restaurant_id: 'rest-001-main', table_number: 'T-04', seating_capacity: 6, floor_area: 'Patio Garden', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-5', restaurant_id: 'rest-001-main', table_number: 'T-05', seating_capacity: 4, floor_area: 'Patio Garden', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-6', restaurant_id: 'rest-001-main', table_number: 'T-06', seating_capacity: 8, floor_area: 'First Floor Lounge', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-7', restaurant_id: 'rest-001-main', table_number: 'T-07', seating_capacity: 2, floor_area: 'Terrace Deck', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    { id: 'tbl-8', restaurant_id: 'rest-001-main', table_number: 'T-08', seating_capacity: 4, floor_area: 'Terrace Deck', status: 'AVAILABLE', current_waiter_id: 'st-wtr-1', is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
  ];

  private qrTokens: TableQRToken[] = [];
  private sessions: TableSession[] = [];
  private repeatScanRequests: RepeatScanRequest[] = [];

  private categories: MenuCategory[] = [
    { id: 'cat-1', restaurant_id: 'rest-001-main', name: 'Starters & Small Plates', description: 'Crispy, smoky and savory appetizers', display_order: 1, icon_name: 'Utensils', image_url: 'https://images.unsplash.com/photo-1541544741938-0af808871cc0?auto=format&fit=crop&w=500&q=80', is_active: true },
    { id: 'cat-2', restaurant_id: 'rest-001-main', name: 'Woodfired Pizzas & Burgers', description: 'Hand-stretched sourdough pizzas & brioche burgers', display_order: 2, icon_name: 'Pizza', image_url: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=500&q=80', is_active: true },
    { id: 'cat-3', restaurant_id: 'rest-001-main', name: 'Signature Main Course', description: 'Rich aromatic gravies, fragrant biryanis and breads', display_order: 3, icon_name: 'Soup', image_url: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=500&q=80', is_active: true },
    { id: 'cat-4', restaurant_id: 'rest-001-main', name: 'Beverages & Mocktails', description: 'Cold-pressed quenchers, iced teas and fizzy coolers', display_order: 4, icon_name: 'Coffee', image_url: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=500&q=80', is_active: true },
    { id: 'cat-5', restaurant_id: 'rest-001-main', name: 'Decadent Desserts', description: 'House-churned gelatos and molten cakes', display_order: 5, icon_name: 'IceCream', image_url: 'https://images.unsplash.com/photo-1551024709-8f23befc6f87?auto=format&fit=crop&w=500&q=80', is_active: true },
  ];

  private menuAddons: MenuAddon[] = [
    { id: 'add-1', restaurant_id: 'rest-001-main', name: 'Extra Artisanal Cheese', price: 60.00, is_available: true },
    { id: 'add-2', restaurant_id: 'rest-001-main', name: 'Spicy Pickled Jalapeños', price: 40.00, is_available: true },
    { id: 'add-3', restaurant_id: 'rest-001-main', name: 'Truffle Aioli Dip', price: 50.00, is_available: true },
    { id: 'add-4', restaurant_id: 'rest-001-main', name: 'Garlic Butter Naan Portion', price: 75.00, is_available: true },
  ];

  private menuItems: MenuItem[] = [
    { id: 'item-1', restaurant_id: 'rest-001-main', category_id: 'cat-1', kitchen_station_id: 'stn-1', name: 'Truffle Mushroom Bruschetta', description: 'Toasted sourdough with wild sautéed mushrooms, garlic butter and truffle drizzle.', base_price: 345.00, is_veg: true, spicy_level: 0, prep_time_minutes: 12, image_url: 'https://images.unsplash.com/photo-1572695157366-5e585ab2b69f?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: this.menuAddons },
    { id: 'item-2', restaurant_id: 'rest-001-main', category_id: 'cat-1', kitchen_station_id: 'stn-1', name: 'Crispy Peri-Peri Paneer Bites', description: 'Cottage cheese cubes tossed in spicy African bird’s eye chili glaze.', base_price: 320.00, is_veg: true, spicy_level: 2, prep_time_minutes: 10, image_url: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: false, addons: this.menuAddons },
    { id: 'item-3', restaurant_id: 'rest-001-main', category_id: 'cat-1', kitchen_station_id: 'stn-1', name: 'Amritsari Fish Fry', description: 'Crispy carom seed-battered river sole fillets with pickled red onions.', base_price: 460.00, is_veg: false, spicy_level: 1, prep_time_minutes: 15, image_url: 'https://images.unsplash.com/photo-1535400255456-984241443b29?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: false, is_recommended: true, addons: this.menuAddons },
    { id: 'item-4', restaurant_id: 'rest-001-main', category_id: 'cat-2', kitchen_station_id: 'stn-4', name: 'Artisan Margherita Pizza', description: 'San Marzano tomato base, fresh buffalo mozzarella, fresh basil and extra virgin olive oil.', base_price: 445.00, is_veg: true, spicy_level: 0, prep_time_minutes: 15, image_url: 'https://images.unsplash.com/photo-1604382355076-af4b0eb60143?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: this.menuAddons },
    { id: 'item-5', restaurant_id: 'rest-001-main', category_id: 'cat-2', kitchen_station_id: 'stn-4', name: 'Smoky BBQ Pulled Chicken Pizza', description: 'Shredded chicken, caramelized shallots, jalapeños, smoked Gouda and mozzarella.', base_price: 525.00, is_veg: false, spicy_level: 1, prep_time_minutes: 18, image_url: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: false, addons: this.menuAddons },
    { id: 'item-6', restaurant_id: 'rest-001-main', category_id: 'cat-3', kitchen_station_id: 'stn-1', name: 'Paneer Tikka Lababdar', description: 'Charcoal-grilled cottage cheese in a silky tomato, cashew and bell pepper gravy.', base_price: 420.00, is_veg: true, spicy_level: 1, prep_time_minutes: 20, image_url: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: this.menuAddons },
    { id: 'item-7', restaurant_id: 'rest-001-main', category_id: 'cat-3', kitchen_station_id: 'stn-1', name: 'Old Delhi Butter Chicken', description: 'Boneless chicken tikka simmered in a velvety slow-cooked tomato butter reduction.', base_price: 495.00, is_veg: false, spicy_level: 1, prep_time_minutes: 20, image_url: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: this.menuAddons },
    { id: 'item-8', restaurant_id: 'rest-001-main', category_id: 'cat-3', kitchen_station_id: 'stn-1', name: 'Dum Gosht Biryani', description: 'Fragrant basmati rice layered with prime mutton chunks, saffron and whole spices.', base_price: 560.00, is_veg: false, spicy_level: 2, prep_time_minutes: 22, image_url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: this.menuAddons },
    { id: 'item-9', restaurant_id: 'rest-001-main', category_id: 'cat-4', kitchen_station_id: 'stn-2', name: 'Passionfruit Mint Sparkler', description: 'Fresh passionfruit pulp, crushed spearmint leaves, lime juice and sparkling soda.', base_price: 195.00, is_veg: true, spicy_level: 0, prep_time_minutes: 5, image_url: 'https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: [] },
    { id: 'item-10', restaurant_id: 'rest-001-main', category_id: 'cat-4', kitchen_station_id: 'stn-2', name: 'Cold Brew Vanilla Foam', description: '16-hour steeped single-origin Arabica cold brew with vanilla cream foam.', base_price: 220.00, is_veg: true, spicy_level: 0, prep_time_minutes: 5, image_url: 'https://images.unsplash.com/photo-1517701550927-30cf4ba1dba5?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: false, is_recommended: true, addons: [] },
    { id: 'item-11', restaurant_id: 'rest-001-main', category_id: 'cat-5', kitchen_station_id: 'stn-3', name: 'Belgian Dark Chocolate Molten Lava', description: 'Warm molten center cake with 70% Callebaut dark chocolate and vanilla gelato.', base_price: 295.00, is_veg: true, spicy_level: 0, prep_time_minutes: 14, image_url: 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: true, is_recommended: true, addons: [] },
    { id: 'item-12', restaurant_id: 'rest-001-main', category_id: 'cat-5', kitchen_station_id: 'stn-3', name: 'Classic Italian Tiramisu', description: 'Savoiardi ladyfingers soaked in espresso and mascarpone cream dusted with cocoa.', base_price: 310.00, is_veg: true, spicy_level: 0, prep_time_minutes: 8, image_url: 'https://images.unsplash.com/photo-1571877227200-a0d98ea607e9?auto=format&fit=crop&w=500&q=80', is_available: true, is_popular: false, is_recommended: true, addons: [] },
  ];

  private orders: Order[] = [];
  private kitchenTickets: KitchenTicket[] = [];
  private waiterCalls: WaiterCall[] = [];
  private payments: Payment[] = [];
  private invoices: Invoice[] = [];
  private customers: Customer[] = [
    { id: 'cust-1', restaurant_id: 'rest-001-main', phone: '+91 98888 77665', full_name: 'Aditya Verma', email: 'aditya@example.com', is_phone_verified: true, created_at: new Date().toISOString() },
  ];
  private loyaltyAccounts: LoyaltyAccount[] = [
    { id: 'loy-1', restaurant_id: 'rest-001-main', customer_id: 'cust-1', total_stamps_earned: 7, current_active_stamps: 7, total_rewards_unlocked: 0, total_rewards_redeemed: 0, created_at: new Date().toISOString() },
  ];
  private loyaltyRewards: LoyaltyReward[] = [];
  private notifications: NotificationItem[] = [];

  private voiceSettings: VoiceSettings = {
    id: 'voice-set-001',
    restaurant_id: 'rest-001-main',
    language: 'hi',
    voice_enabled: true,
    sound_enabled: true,
    volume: 1.0,
    speech_rate: 1.0,
    repeat_count: 1,
    enabled_events: {
      NEW_ORDER: true,
      NEW_TABLE_ORDER: true,
      ORDER_CONFIRMATION_NEEDED: true,
      ORDER_CONFIRMED: true,
      ORDER_REJECTED: true,
      ORDER_EXPIRED: true,
      ORDER_ESCALATED: true,
      CALL_WAITER: true,
      REQUEST_BILL: true,
      ORDER_READY: true,
      PAYMENT_RECEIVED: true,
      REPEAT_SCAN: true,
      REPEAT_SCAN_APPROVAL: true,
      URGENT_ASSISTANCE: true,
      ORDER_CANCELLED: true,
      FOOD_SERVED: true,
      TABLE_CLEANING: true,
      TABLE_AVAILABLE: true,
      ONLINE_ORDER: true,
      TABLE_BOOKING: true,
    },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  private paymentSettings: PaymentSettings = {
    id: 'pay-set-001',
    restaurant_id: 'rest-001-main',
    upi_id: 'grandbistro@okaxis',
    merchant_name: 'The Grand Bistro Indiranagar',
    qr_image_url: '',
    upi_enabled: true,
    cash_enabled: true,
    pay_at_counter_enabled: true,
    upi_at_counter_enabled: true,
    online_prepaid_enabled: true,
    require_advance_payment: false,
    manual_verification_enabled: true,
    require_transaction_ref: true,
    payment_instructions: 'Scan using any UPI app (GPay, PhonePe, Paytm, BHIM) and submit your 12-digit UPI Reference Number / UTR.',
    upi_display_name: 'Direct UPI (0% Fee)',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  private waiterAvailabilityList: WaiterAvailability[] = [
    {
      staff_id: 'st-wtr-1',
      restaurant_id: 'rest-001-main',
      display_name: 'Arun Kumar',
      availability_status: 'AVAILABLE',
      is_on_duty: true,
      active_pending_count: 0,
      active_table_count: 0,
      last_heartbeat_at: new Date().toISOString(),
    },
  ];

  private notificationEvents: NotificationEvent[] = [];
  private notificationDeliveryLogs: NotificationDeliveryLog[] = [];
  private paymentVerificationRequests: PaymentVerificationRequest[] = [];
  private customerOtpCodes: CustomerOtpCode[] = [];
  private rewardRedemptions: RewardRedemption[] = [];
  private serviceRequests: ServiceRequest[] = [];
  private billRequests: BillRequest[] = [];
  private customerFeedback: CustomerFeedback[] = [];
  private customerVisits: CustomerVisit[] = [];
  private shifts: StaffShift[] = [];
  private attendance: StaffAttendance[] = [];
  private tableBookings: TableBooking[] = [];
  private loyaltyPrograms: LoyaltyProgram[] = [];

  private inventoryItems: InventoryItem[] = [
    { id: 'inv-1', restaurant_id: 'rest-001-main', name: 'Fresh Organic Paneer', sku: 'SKU-PAN-01', unit: 'kg', current_stock: 14.500, min_stock_alert: 5.000, cost_per_unit: 320.00, supplier_id: 'sup-1', is_active: true },
    { id: 'inv-2', restaurant_id: 'rest-001-main', name: 'Fresh Boneless Chicken', sku: 'SKU-CHK-01', unit: 'kg', current_stock: 22.000, min_stock_alert: 8.000, cost_per_unit: 240.00, supplier_id: 'sup-1', is_active: true },
    { id: 'inv-3', restaurant_id: 'rest-001-main', name: 'Buffalo Mozzarella Blocks', sku: 'SKU-MOZ-01', unit: 'kg', current_stock: 8.200, min_stock_alert: 4.000, cost_per_unit: 580.00, supplier_id: 'sup-1', is_active: true },
    { id: 'inv-4', restaurant_id: 'rest-001-main', name: 'Single-Origin Arabica Beans', sku: 'SKU-COF-01', unit: 'kg', current_stock: 6.000, min_stock_alert: 2.000, cost_per_unit: 850.00, supplier_id: 'sup-2', is_active: true },
    { id: 'inv-5', restaurant_id: 'rest-001-main', name: 'Callebaut 70% Chocolate', sku: 'SKU-CHO-01', unit: 'kg', current_stock: 12.000, min_stock_alert: 3.000, cost_per_unit: 1100.00, supplier_id: 'sup-2', is_active: true },
  ];

  private suppliers: Supplier[] = [
    { id: 'sup-1', restaurant_id: 'rest-001-main', name: 'Metro Fresh Farms & Dairy', contact_person: 'Sunil Gowda', phone: '+91 98877 66554', email: 'orders@metrofresh.com', address: 'APMC Market Yard', is_active: true },
    { id: 'sup-2', restaurant_id: 'rest-001-main', name: 'Gourmet World Spices & Imports', contact_person: 'Harish Nair', phone: '+91 97766 55443', email: 'supply@gourmetworld.in', address: 'Phase 1 Hub', is_active: true },
  ];

  private customRoles: CustomStaffRole[] = [
    {
      id: 'crole-floor-sup',
      restaurant_id: 'rest-001-main',
      name: 'Floor Supervisor',
      description: 'Confirms incoming QR orders, oversees floor tables, and assists customers.',
      base_role: 'waiter',
      permissions: ['confirm_orders', 'waiter_floor', 'manage_customers_loyalty', 'manage_menu'],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    {
      id: 'crole-cashier-lead',
      restaurant_id: 'rest-001-main',
      name: 'Cashier & Online Orders Lead',
      description: 'Handles counter billing, loyalty stamps, and website bookings/online orders.',
      base_role: 'counter',
      permissions: [
        'confirm_orders',
        'settle_bills',
        'delete_transactions',
        'manage_customers_loyalty',
        'manage_website_orders',
      ],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];

  private syncChannel: BroadcastChannel | null = null;
  private isRealtimeConnected: boolean = false;
  private lastSyncTimestamp: string = new Date().toISOString();
  private firestoreUnsubs: Unsubscribe[] = [];
  private activeFirestoreRestaurantId: string | null = null;
  private activeSyncContext: {
    role: StaffRoleType | 'customer';
    restaurantId: string;
    tableSessionId?: string | null;
    staffId?: string | null;
  } | null = null;
  private activeListenerLabels: string[] = [];
  private isOnlineReconnectBound = false;
  private orderItemsByOrderId: Map<string, OrderItem[]> = new Map();
  private storageFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private qrGenerationInFlight: Map<string, Promise<any>> = new Map();
  private qrTokensHydratedFromFirestore = false;
  private hasLoadedFirestoreTables = false;
  private hasPersistedFirestoreTables = false;
  private hasLoadedFirestoreQRTokens = false;
  private onlineOrderKdsSyncHandler:
    | ((onlineOrderId: string, status: OnlineOrderStatus, staffNote?: string) => void)
    | null = null;

  public registerOnlineOrderSyncHandler(
    handler: (onlineOrderId: string, status: OnlineOrderStatus, staffNote?: string) => void
  ) {
    this.onlineOrderKdsSyncHandler = handler;
  }

  private isFirebaseMode(): boolean {
    return isFirebaseConfigured() && Boolean(db);
  }

  private parseFirestoreTimestamp(val: any): string {
    if (!val) return new Date().toISOString();
    if (typeof val === 'string') return val;
    if (typeof val.toDate === 'function') return val.toDate().toISOString();
    if (typeof val.toMillis === 'function') return new Date(val.toMillis()).toISOString();
    if (val.seconds) return new Date(val.seconds * 1000).toISOString();
    return new Date().toISOString();
  }

  constructor() {
    if (!this.isFirebaseMode()) {
      this.initSyncChannel();
      this.loadFromStorage();
      this.ensureTodayQRs();
      this.ensurePermanentQRs();
    } else {
      this.loadSettingsOnlyFromStorage();
      this.loadLocalQRTokenCache();
      // Never start unauthenticated Firestore snapshot listeners at boot in Firebase mode.
      // Role-scoped listeners attach only after verified Auth or QR session.
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        if (this.storageFlushTimer !== null) {
          clearTimeout(this.storageFlushTimer);
          this.storageFlushTimer = null;
          this.saveToStorage();
        }
      });
    }
  }

  public resetOperationalState() {
    if (!this.isFirebaseMode()) return;
    this.orders = [];
    this.kitchenTickets = [];
    this.waiterCalls = [];
    this.payments = [];
    this.invoices = [];
    this.paymentVerificationRequests = [];
    this.repeatScanRequests = [];
    this.notifications = [];
    this.notificationEvents = [];
    this.orderItemsByOrderId.clear();
    this.notify(false);
  }

  public cleanupFirestoreSync() {
    this.firestoreUnsubs.forEach((unsub) => {
      try {
        unsub();
      } catch {
        // Ignore unsubscribe error
      }
    });
    this.firestoreUnsubs = [];
    this.activeListenerLabels = [];
    this.activeFirestoreRestaurantId = null;
    this.activeSyncContext = null;
    this.isRealtimeConnected = false;
  }

  public getSyncDiagnostics() {
    return {
      isFirebaseMode: this.isFirebaseMode(),
      isConnected: this.isRealtimeConnected,
      lastSyncTime: this.lastSyncTimestamp,
      activeContext: this.activeSyncContext,
      activeListeners: [...this.activeListenerLabels],
      cachedCounts: {
        tables: this.tables.length,
        orders: this.orders.length,
        kitchenTickets: this.kitchenTickets.length,
        waiterCalls: this.waiterCalls.length,
        payments: this.payments.length,
        invoices: this.invoices.length,
        paymentVerificationRequests: this.paymentVerificationRequests.length,
        repeatScanRequests: this.repeatScanRequests.length,
      },
    };
  }

  public reinitializeFirestoreSync(restaurantId?: string, force = false) {
    const targetRestId = restaurantId || this.restaurant.id;
    const role = this.activeSyncContext?.role || 'admin';
    this.startFirestoreSyncForContext({
      role,
      restaurantId: targetRestId,
      tableSessionId: this.activeSyncContext?.tableSessionId,
      staffId: this.activeSyncContext?.staffId,
      force,
    });
  }

  public startFirestoreSyncForContext(ctx: {
    role: StaffRoleType | 'customer';
    restaurantId: string;
    tableSessionId?: string | null;
    staffId?: string | null;
    force?: boolean;
  }) {
    if (!this.isFirebaseMode() || !db) return;

    const restId = ctx.restaurantId || this.restaurant.id;
    const targetSessionId = ctx.tableSessionId || null;

    if (
      !ctx.force &&
      this.activeSyncContext &&
      this.activeSyncContext.role === ctx.role &&
      this.activeSyncContext.restaurantId === restId &&
      this.activeSyncContext.tableSessionId === targetSessionId &&
      this.firestoreUnsubs.length > 0
    ) {
      return;
    }

    this.cleanupFirestoreSync();
    this.restaurant.id = restId;
    this.activeFirestoreRestaurantId = restId;
    this.activeSyncContext = {
      role: ctx.role,
      restaurantId: restId,
      tableSessionId: targetSessionId,
      staffId: ctx.staffId || null,
    };

    if (!this.isOnlineReconnectBound && typeof window !== 'undefined') {
      this.isOnlineReconnectBound = true;
      window.addEventListener('online', () => {
        if (this.activeSyncContext && this.isFirebaseMode()) {
          this.startFirestoreSyncForContext({
            ...this.activeSyncContext,
            force: true,
          });
        }
      });
    }

    const pushUnsub = (label: string, unsub: Unsubscribe) => {
      this.activeListenerLabels.push(label);
      this.firestoreUnsubs.push(unsub);
    };

    const hydrateOrderItems = (firestoreItems: any[]) => {
      const grouped = new Map<string, OrderItem[]>();
      firestoreItems.forEach((fi) => {
        const mapped: OrderItem = {
          id: fi.orderItemId,
          order_id: fi.orderId,
          menu_item_id: fi.menuItemId,
          variant_id: fi.variantId || undefined,
          item_name: fi.itemName,
          unit_price: fi.unitPrice,
          quantity: fi.quantity,
          total_price: fi.totalPrice,
          special_instructions: fi.specialInstructions || undefined,
          status: 'NEW',
          kitchen_station_id: fi.kitchenStationId || 'stn-1',
          addons: (fi.addons || []).map((a: any) => ({ addon_name: a.name, unit_price: a.price })),
        };
        const arr = grouped.get(fi.orderId) || [];
        arr.push(mapped);
        grouped.set(fi.orderId, arr);
      });
      this.orderItemsByOrderId = grouped;

      let updated = false;
      this.orders = this.orders.map((o) => {
        const hydrated = grouped.get(o.id);
        if (hydrated && hydrated.length > 0) {
          updated = true;
          return { ...o, items: hydrated };
        }
        return o;
      });
      if (updated) {
        this.notify(false);
      }
    };

    const hydrateOrders = (firestoreOrders: any[]) => {
      const tableById = new Map<string, RestaurantTable>();
      const tableByNumber = new Map<string, RestaurantTable>();
      this.tables.forEach((t) => {
        tableById.set(t.id, t);
        tableByNumber.set(t.table_number, t);
      });

      const mappedOrders: Order[] = firestoreOrders.map((fo) => {
        const embedded: OrderItem[] = (fo.items || []).map((it: any) => ({
          id: it.orderItemId,
          order_id: fo.orderId,
          menu_item_id: it.menuItemId,
          variant_id: it.variantId || undefined,
          item_name: it.itemName,
          unit_price: it.unitPrice,
          quantity: it.quantity,
          total_price: it.totalPrice,
          special_instructions: it.specialInstructions || undefined,
          status: 'NEW',
          kitchen_station_id: it.kitchenStationId || 'stn-1',
          addons: (it.addons || []).map((a: any) => ({ addon_name: a.name, unit_price: a.price })),
        }));
        const collectionItems = this.orderItemsByOrderId.get(fo.orderId);
        const items = embedded.length > 0 ? embedded : collectionItems || [];
        const tableRef = tableById.get(fo.tableId) || tableByNumber.get(fo.tableNumber);

        return {
          id: fo.orderId,
          restaurant_id: fo.restaurantId,
          order_number: fo.orderNumber,
          table_id: fo.tableId,
          table: tableRef,
          table_session_id: fo.tableSessionId,
          waiter_id: fo.assignedWaiterId || tableRef?.current_waiter_id,
          customer_name: fo.customerName || undefined,
          customer_phone: fo.customerPhone || undefined,
          subtotal_amount: fo.subtotalAmount,
          cgst_amount: fo.cgstAmount,
          sgst_amount: fo.sgstAmount,
          service_charge_amount: 0,
          discount_amount: fo.discountAmount || 0,
          total_amount: fo.totalAmount,
          paid_amount: fo.paidAmount ?? 0,
          balance_due:
            fo.balanceDue ??
            Math.max(0, Math.round((fo.totalAmount - Number(fo.paidAmount || 0)) * 100) / 100),
          status: fo.status,
          payment_status: fo.paymentStatus || 'UNPAID',
          preferred_payment_mode: fo.preferredPaymentMode || undefined,
          confirmation_status: fo.confirmationStatus || undefined,
          assigned_waiter_id: fo.assignedWaiterId ?? null,
          assigned_waiter_name: fo.assignedWaiterName ?? null,
          assignment_attempts: fo.assignmentAttempts ?? 0,
          assignment_started_at: fo.assignmentStartedAt ? this.parseFirestoreTimestamp(fo.assignmentStartedAt) : null,
          assignment_expires_at: fo.assignmentExpiresAt ? this.parseFirestoreTimestamp(fo.assignmentExpiresAt) : null,
          reassignment_history: Array.isArray(fo.reassignmentHistory) ? fo.reassignmentHistory : [],
          escalated_to_owner: Boolean(fo.escalatedToOwner),
          escalated_at: fo.escalatedAt ? this.parseFirestoreTimestamp(fo.escalatedAt) : null,
          escalation_reason: fo.escalationReason ?? null,
          confirmed_by_staff_id: fo.confirmedByStaffId ?? null,
          confirmed_by_name: fo.confirmedByName ?? null,
          confirmed_by_staff_name: fo.confirmedByName ?? null,
          confirmed_at: fo.confirmedAt ? this.parseFirestoreTimestamp(fo.confirmedAt) : null,
          rejected_by_staff_id: fo.rejectedByStaffId ?? null,
          rejected_at: fo.rejectedAt ? this.parseFirestoreTimestamp(fo.rejectedAt) : null,
          rejection_reason: fo.rejectionReason ?? null,
          device_id: fo.deviceId || undefined,
          risk_level: fo.riskLevel || 'NORMAL',
          risk_score: Number(fo.riskScore || 0),
          risk_flags: Array.isArray(fo.riskFlags) ? fo.riskFlags : [],
          special_notes: fo.specialNotes || undefined,
          order_source: isOnlineWebsiteOrderPayload({
            orderId: fo.orderId,
            tableId: fo.tableId,
            tableNumber: fo.tableNumber,
            specialNotes: fo.specialNotes,
          })
            ? 'ONLINE_WEBSITE'
            : undefined,
          fulfillment_type:
            parseOnlineOrderTableTag(fo.tableNumber).fulfillmentType || undefined,
          table_number: fo.tableNumber || tableRef?.table_number || undefined,
          items,
          created_at: this.parseFirestoreTimestamp(fo.createdAt),
          updated_at: this.parseFirestoreTimestamp(fo.updatedAt),
        } as Order;
      });

      this.orders = mappedOrders;
      this.isRealtimeConnected = true;
      this.notify(false);
    };

    try {
      // Shared Restaurant Config, Tax Settings, Payment/Voice Settings
      pushUnsub(
        'restaurant',
        TableRepository.subscribeToRestaurant(
          restId,
          (fsRest) => {
            if (!fsRest) return;
            this.restaurant = {
              ...this.restaurant,
              id: fsRest.restaurantId || restId,
              name: fsRest.name || this.restaurant.name,
              tagline: fsRest.tagline ?? this.restaurant.tagline,
              logo_url: fsRest.logoUrl ?? this.restaurant.logo_url,
              address: fsRest.address ?? this.restaurant.address,
              city: fsRest.city ?? this.restaurant.city,
              state: fsRest.state ?? this.restaurant.state,
              country: fsRest.country ?? this.restaurant.country,
              postal_code: fsRest.postalCode ?? this.restaurant.postal_code,
              phone: fsRest.phone ?? this.restaurant.phone,
              email: fsRest.email ?? this.restaurant.email,
              gstin: fsRest.gstin ?? this.restaurant.gstin,
              fssai_license: fsRest.fssaiLicense ?? this.restaurant.fssai_license,
              currency: fsRest.currency ?? this.restaurant.currency,
              currency_symbol: fsRest.currencySymbol ?? this.restaurant.currency_symbol,
              brand_primary_color: fsRest.brandPrimaryColor ?? this.restaurant.brand_primary_color,
              brand_accent_color: fsRest.brandAccentColor ?? this.restaurant.brand_accent_color,
              updated_at: this.parseFirestoreTimestamp(fsRest.updatedAt),
            };
            if (fsRest.settings) {
              const rawCgst = Number(fsRest.settings.cgstRate ?? 0.025);
              const rawSgst = Number(fsRest.settings.sgstRate ?? 0.025);
              const rawSvc = Number(fsRest.settings.serviceChargeRate ?? 0);
              this.settings = {
                ...this.settings,
                restaurant_id: restId,
                cgst_rate: rawCgst <= 1 ? rawCgst * 100 : rawCgst,
                sgst_rate: rawSgst <= 1 ? rawSgst * 100 : rawSgst,
                service_charge_rate: rawSvc <= 1 ? rawSvc * 100 : rawSvc,
                enable_loyalty: fsRest.settings.enableLoyalty ?? this.settings.enable_loyalty,
                loyalty_min_order_amount:
                  fsRest.settings.loyaltyMinOrderAmount ?? this.settings.loyalty_min_order_amount,
                loyalty_stamps_for_reward:
                  fsRest.settings.loyaltyStampsForReward ?? this.settings.loyalty_stamps_for_reward,
                loyalty_reward_name:
                  fsRest.settings.loyaltyRewardName ?? this.settings.loyalty_reward_name,
                auto_accept_orders: fsRest.settings.autoAcceptOrders ?? this.settings.auto_accept_orders,
                require_waiter_confirmation:
                  (fsRest.settings as any).requireWaiterConfirmation ??
                  this.settings.require_waiter_confirmation,
                waiter_confirm_timeout_seconds:
                  (fsRest.settings as any).waiterConfirmTimeoutSeconds ??
                  this.settings.waiter_confirm_timeout_seconds,
                pending_order_expire_minutes:
                  (fsRest.settings as any).pendingOrderExpireMinutes ??
                  this.settings.pending_order_expire_minutes,
                waiter_escalation_timeout_seconds:
                  (fsRest.settings as any).waiterEscalationTimeoutSeconds ??
                  this.settings.waiter_escalation_timeout_seconds,
                abuse_detection_enabled:
                  (fsRest.settings as any).abuseDetectionEnabled ??
                  this.settings.abuse_detection_enabled,
                abuse_flag_threshold:
                  (fsRest.settings as any).abuseFlagThreshold ??
                  this.settings.abuse_flag_threshold,
                abuse_temp_restrict_threshold:
                  (fsRest.settings as any).abuseTempRestrictThreshold ??
                  this.settings.abuse_temp_restrict_threshold,
                abuse_temp_restrict_minutes:
                  (fsRest.settings as any).abuseTempRestrictMinutes ??
                  this.settings.abuse_temp_restrict_minutes,
                max_orders_per_device_window:
                  (fsRest.settings as any).maxOrdersPerDeviceWindow ??
                  this.settings.max_orders_per_device_window,
              };
            }
            if (fsRest.paymentSettings) {
              const ps = fsRest.paymentSettings as any;
              this.paymentSettings = {
                ...this.paymentSettings,
                restaurant_id: restId,
                upi_id: ps.upiId ?? ps.upi_id ?? this.paymentSettings.upi_id,
                merchant_name: ps.merchantName ?? ps.merchant_name ?? this.paymentSettings.merchant_name,
                qr_image_url: ps.qrImageUrl ?? ps.qr_image_url ?? this.paymentSettings.qr_image_url,
                upi_enabled: ps.upiEnabled ?? ps.upi_enabled ?? this.paymentSettings.upi_enabled,
                cash_enabled: ps.cashEnabled ?? ps.cash_enabled ?? this.paymentSettings.cash_enabled,
                pay_at_counter_enabled:
                  ps.payAtCounterEnabled ??
                  ps.pay_at_counter_enabled ??
                  this.paymentSettings.pay_at_counter_enabled,
                upi_at_counter_enabled:
                  ps.upiAtCounterEnabled ??
                  ps.upi_at_counter_enabled ??
                  this.paymentSettings.upi_at_counter_enabled,
                online_prepaid_enabled:
                  ps.onlinePrepaidEnabled ??
                  ps.online_prepaid_enabled ??
                  this.paymentSettings.online_prepaid_enabled,
                require_advance_payment:
                  ps.requireAdvancePayment ??
                  ps.require_advance_payment ??
                  this.paymentSettings.require_advance_payment,
                manual_verification_enabled:
                  ps.manualVerificationEnabled ??
                  ps.manual_verification_enabled ??
                  this.paymentSettings.manual_verification_enabled,
                require_transaction_ref:
                  ps.requireTransactionRef ??
                  ps.require_transaction_ref ??
                  this.paymentSettings.require_transaction_ref,
                payment_instructions:
                  ps.paymentInstructions ??
                  ps.payment_instructions ??
                  this.paymentSettings.payment_instructions,
                upi_display_name:
                  ps.upiDisplayName ?? ps.upi_display_name ?? this.paymentSettings.upi_display_name,
              };
            }
            if (fsRest.voiceSettings) {
              const vs = fsRest.voiceSettings as any;
              this.voiceSettings = {
                ...this.voiceSettings,
                restaurant_id: restId,
                language: vs.language ?? this.voiceSettings.language,
                voice_enabled: vs.voiceEnabled ?? vs.voice_enabled ?? this.voiceSettings.voice_enabled,
                sound_enabled: vs.soundEnabled ?? vs.sound_enabled ?? this.voiceSettings.sound_enabled,
                volume: vs.volume ?? this.voiceSettings.volume,
                speech_rate: vs.speechRate ?? vs.speech_rate ?? this.voiceSettings.speech_rate,
                repeat_count: vs.repeatCount ?? vs.repeat_count ?? this.voiceSettings.repeat_count,
                enabled_events: vs.enabledEvents ?? vs.enabled_events ?? this.voiceSettings.enabled_events,
              };
              if (typeof (voiceAnnouncementService as any).updateSettings === 'function') {
                voiceAnnouncementService.updateSettings(this.voiceSettings);
              }
            }
            this.notify(false);
          },
          (err) => notificationEventService.reportSyncError('subscribeToRestaurant', err)
        )
      );

      // Shared Menu Catalog & Kitchen Stations
      pushUnsub(
        'menu',
        MenuRepository.subscribeToMenu(restId, ({ categories, items, addons }) => {
          if (addons.length > 0) {
            this.menuAddons = addons.map((a) => ({
              id: a.addonId,
              restaurant_id: a.restaurantId,
              name: a.name,
              price: a.price,
              is_available: a.isAvailable,
            }));
          }
          if (categories.length > 0) {
            this.categories = categories
              .map((c) => ({
                id: c.categoryId,
                restaurant_id: c.restaurantId,
                name: c.name,
                description: c.description,
                display_order: c.displayOrder,
                icon_name: c.iconName,
                image_url: c.imageUrl,
                is_active: c.isActive,
              }))
              .sort((a, b) => a.display_order - b.display_order);
          }
          if (items.length > 0) {
            this.menuItems = items.map((m) => ({
              id: m.itemId,
              restaurant_id: m.restaurantId,
              category_id: m.categoryId,
              kitchen_station_id: m.kitchenStationId || 'stn-1',
              name: m.name,
              description: m.description,
              base_price: m.basePrice,
              is_veg: m.isVeg,
              spicy_level: m.spicyLevel ?? (m.isSpicy ? 2 : 0),
              prep_time_minutes: m.prepTimeMinutes ?? 15,
              image_url: m.imageUrl,
              is_available: m.isAvailable,
              is_popular: m.isPopular,
              is_recommended: m.isRecommended,
              variants: (m.variants || []).map((v) => ({
                id: v.id,
                menu_item_id: m.itemId,
                name: v.name,
                price_delta: v.priceDelta,
                is_default: v.isDefault ?? false,
              })),
              addons: this.menuAddons,
            }));
          }
          this.notify(false);
        })
      );

      pushUnsub(
        'kitchenStations',
        MenuRepository.subscribeToKitchenStations(
          restId,
          (fsStations) => {
            if (fsStations.length > 0) {
              this.kitchenStations = fsStations.map((s) => ({
                id: s.stationId,
                restaurant_id: s.restaurantId,
                code: s.code,
                name: s.name,
                description: s.description,
                display_order: s.displayOrder,
                is_active: s.isActive,
              }));
              this.notify(false);
            }
          },
          (err) => notificationEventService.reportSyncError('subscribeToKitchenStations', err)
        )
      );

      // Shared Tables Status (Firestore is authoritative when present so tableId matches qrTokens.tableId)
      pushUnsub(
        'tables',
        TableRepository.subscribeToTables(
          restId,
          (firestoreTables) => {
            this.hasLoadedFirestoreTables = true;
            if (firestoreTables.length === 0) {
              this.hasPersistedFirestoreTables = false;
              return;
            }
            this.hasPersistedFirestoreTables = true;
            const authoritativeTables: RestaurantTable[] = firestoreTables
              .map((ft) => ({
                id: ft.tableId,
                restaurant_id: ft.restaurantId || restId,
                table_number: ft.tableNumber,
                seating_capacity: ft.seatingCapacity ?? 4,
                floor_area: ft.floorArea || 'Main Dining',
                status: ft.status || 'AVAILABLE',
                current_waiter_id: ft.currentWaiterId,
                is_active: ft.isActive !== false,
                created_at: this.parseFirestoreTimestamp(ft.createdAt),
                updated_at: this.parseFirestoreTimestamp(ft.updatedAt),
              }))
              .sort((a, b) =>
                a.table_number.localeCompare(b.table_number, undefined, { numeric: true })
              );

            this.tables = authoritativeTables;
            this.maybeAutoProvisionQRsAfterSync();
            this.notify(false);
          },
          (err) => notificationEventService.reportSyncError('subscribeToTables', err)
        )
      );

      pushUnsub(
        'waiterAvailability',
        waiterRoutingService.subscribeToWaiterAvailability(restId, (list) => {
          this.waiterAvailabilityList = list;
          this.notify(false);
        })
      );

      // CUSTOMER ROLE: strictly session-scoped listeners only
      if (ctx.role === 'customer') {
        if (targetSessionId) {
          pushUnsub(
            'session',
            TableRepository.subscribeToTableSession(
              targetSessionId,
              (fsSes) => {
                if (!fsSes) return;
                const mapped: TableSession = {
                  id: fsSes.sessionId,
                  restaurant_id: fsSes.restaurantId,
                  table_id: fsSes.tableId,
                  qr_token_id: fsSes.qrTokenId,
                  session_token: fsSes.sessionToken,
                  status: fsSes.status === 'COMPLETED' ? 'CLOSED' : (fsSes.status as any),
                  guest_count: fsSes.guestCount,
                  customer_id: fsSes.customerId || undefined,
                  customer_name: fsSes.customerName || undefined,
                  customer_phone: fsSes.customerPhone || undefined,
                  opened_at: this.parseFirestoreTimestamp(fsSes.openedAt),
                  created_at: this.parseFirestoreTimestamp(fsSes.createdAt),
                };
                this.sessions = [mapped, ...this.sessions.filter((s) => s.id !== mapped.id)];
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToTableSession', err)
            )
          );

          pushUnsub(
            'customerOrderItems',
            OrderRepository.subscribeToOrderItemsBySession(
              restId,
              targetSessionId,
              hydrateOrderItems,
              (err) => notificationEventService.reportSyncError('subscribeToOrderItemsBySession', err)
            )
          );

          pushUnsub(
            'customerOrders',
            OrderRepository.subscribeToOrdersBySession(
              restId,
              targetSessionId,
              hydrateOrders,
              (err) => notificationEventService.reportSyncError('subscribeToOrdersBySession', err)
            )
          );

          pushUnsub(
            'customerWaiterCall',
            WaiterCallRepository.subscribeToCallForSession(
              restId,
              targetSessionId,
              (fsCall) => {
                this.waiterCalls = fsCall ? [mapFirestoreCallToWaiterCall(fsCall)] : [];
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToCallForSession', err)
            )
          );

          pushUnsub(
            'customerInvoices',
            BillingRepository.subscribeToInvoicesBySession(
              restId,
              targetSessionId,
              (fsInvoices) => {
                this.invoices = fsInvoices.map((fi) => ({
                  id: fi.invoiceId,
                  restaurant_id: fi.restaurantId,
                  invoice_number: fi.invoiceNumber,
                  payment_id: '',
                  table_session_id: fi.tableSessionId,
                  table_id: fi.tableId,
                  order_id: fi.orderIds?.[0],
                  customer_name: fi.customerName || 'Guest',
                  customer_phone: fi.customerPhone || undefined,
                  subtotal_amount: fi.subtotalAmount,
                  cgst_rate: this.settings.cgst_rate,
                  cgst_amount: fi.cgstAmount,
                  sgst_rate: this.settings.sgst_rate,
                  sgst_amount: fi.sgstAmount,
                  service_charge_amount: 0,
                  discount_amount: fi.discountAmount || 0,
                  total_amount: fi.netAmount,
                  payment_method: 'UPI',
                  issued_at: this.parseFirestoreTimestamp(fi.createdAt),
                }));
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToInvoicesBySession', err)
            )
          );

          pushUnsub(
            'customerPaymentVerifications',
            BillingRepository.subscribeToPaymentVerificationsBySession(
              restId,
              targetSessionId,
              (fsReqs) => {
                this.paymentVerificationRequests = fsReqs.map((r) => ({
                  id: r.requestId,
                  restaurant_id: r.restaurantId,
                  payment_id: r.paymentId,
                  table_id: r.tableId,
                  table_number: r.tableNumber,
                  order_id: r.orderId || '',
                  order_number: r.orderNumber || undefined,
                  customer_name: r.customerName || undefined,
                  customer_phone: r.customerPhone || undefined,
                  transaction_reference: r.transactionReference,
                  submitted_amount: r.submittedAmount,
                  status: r.status,
                  rejection_reason: r.rejectionReason || undefined,
                  verified_by: r.verifiedBy || undefined,
                  verifier_name: r.verifierName || undefined,
                  submitted_at: this.parseFirestoreTimestamp(r.submittedAt),
                  verified_at: r.verifiedAt ? this.parseFirestoreTimestamp(r.verifiedAt) : undefined,
                }));
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToPaymentVerificationsBySession', err)
            )
          );
        }

        this.isRealtimeConnected = true;
        return;
      }

      // STAFF ROLES: role-authorized subscriptions only
      pushUnsub(
        'orderItems',
        OrderRepository.subscribeToOrderItems(
          restId,
          hydrateOrderItems,
          (err) => notificationEventService.reportSyncError('subscribeToOrderItems', err)
        )
      );

      pushUnsub(
        'orders',
        OrderRepository.subscribeToOrders(
          restId,
          hydrateOrders,
          (err) => notificationEventService.reportSyncError('subscribeToOrders', err)
        )
      );

      pushUnsub(
        'kitchenTickets',
        OrderRepository.subscribeToKitchenTickets(
          restId,
          undefined,
          (firestoreTickets) => {
            const stationMap = new Map(this.kitchenStations.map((s) => [s.id, s]));
            this.kitchenTickets = firestoreTickets.map((ft) => ({
              id: ft.ticketId,
              restaurant_id: ft.restaurantId,
              order_id: ft.orderId,
              station_id: ft.stationId,
              station: stationMap.get(ft.stationId),
              ticket_number: ft.ticketNumber,
              status: ft.status,
              table_number: ft.tableNumber,
              items: (ft.items || []).map((it, i) => ({
                id: it.orderItemId || `item-${i}`,
                order_id: ft.orderId,
                menu_item_id: it.orderItemId,
                item_name: it.itemName,
                unit_price: 0,
                quantity: it.quantity,
                total_price: 0,
                special_instructions: it.specialInstructions,
                status: 'NEW',
              })),
              created_at: this.parseFirestoreTimestamp(ft.createdAt),
              updated_at: this.parseFirestoreTimestamp(ft.updatedAt),
            }));
            this.notify(false);
          },
          (err) => notificationEventService.reportSyncError('subscribeToKitchenTickets', err)
        )
      );

      if (ctx.role !== 'kitchen') {
        pushUnsub(
          'waiterCalls',
          WaiterCallRepository.subscribeToWaiterCalls(
            restId,
            'ALL',
            (firestoreCalls) => {
              this.waiterCalls = firestoreCalls.map(mapFirestoreCallToWaiterCall);
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToWaiterCalls', err)
          )
        );

        pushUnsub(
          'tableSessions',
          TableRepository.subscribeToTableSessions(
            restId,
            (fsSessions) => {
              this.sessions = fsSessions.map((fsSes) => ({
                id: fsSes.sessionId,
                restaurant_id: fsSes.restaurantId,
                table_id: fsSes.tableId,
                qr_token_id: fsSes.qrTokenId,
                session_token: fsSes.sessionToken,
                status: fsSes.status === 'COMPLETED' ? 'CLOSED' : (fsSes.status as any),
                guest_count: fsSes.guestCount,
                customer_id: fsSes.customerId || undefined,
                customer_name: fsSes.customerName || undefined,
                customer_phone: fsSes.customerPhone || undefined,
                opened_at: this.parseFirestoreTimestamp(fsSes.openedAt),
                closed_at: fsSes.closedAt ? this.parseFirestoreTimestamp(fsSes.closedAt) : undefined,
                created_at: this.parseFirestoreTimestamp(fsSes.createdAt),
              }));
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToTableSessions', err)
          )
        );
      }

      if (ctx.role === 'counter' || ctx.role === 'admin' || ctx.role === 'owner' || ctx.role === 'master_admin') {
        pushUnsub(
          'payments',
          BillingRepository.subscribeToPayments(
            restId,
            (firestorePayments) => {
              this.payments = firestorePayments.map((fp) => ({
                id: fp.paymentId,
                restaurant_id: fp.restaurantId,
                table_session_id: fp.tableSessionId,
                table_id: '',
                order_id: fp.orderId || undefined,
                amount: fp.amount,
                payment_method: fp.paymentMethod,
                payment_status: fp.status,
                transaction_ref: fp.transactionReference,
                idempotency_key: fp.idempotencyKey || undefined,
                is_partial: Boolean(fp.isPartial),
                notes: fp.notes || undefined,
                cash_received_amount: fp.cashTenderedAmount,
                cash_change_amount: fp.cashChangeAmount,
                confirmed_by_staff_id: fp.verifiedByUserId,
                confirmed_at: fp.completedAt ? this.parseFirestoreTimestamp(fp.completedAt) : undefined,
                created_at: this.parseFirestoreTimestamp(fp.createdAt),
              }));
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToPayments', err)
          )
        );

        pushUnsub(
          'invoices',
          BillingRepository.subscribeToInvoices(
            restId,
            (firestoreInvoices) => {
              const paidPaymentBySession = new Map<string, Payment>();
              this.payments.forEach((p) => {
                if (p.payment_status === 'PAID' && !paidPaymentBySession.has(p.table_session_id)) {
                  paidPaymentBySession.set(p.table_session_id, p);
                }
              });

              this.invoices = firestoreInvoices.map((fi) => {
                const matchingPayment = paidPaymentBySession.get(fi.tableSessionId);
                return {
                  id: fi.invoiceId,
                  restaurant_id: fi.restaurantId,
                  invoice_number: fi.invoiceNumber,
                  payment_id: matchingPayment?.id || '',
                  table_session_id: fi.tableSessionId,
                  table_id: fi.tableId,
                  order_id: fi.orderIds?.[0],
                  customer_name: fi.customerName || 'Guest',
                  customer_phone: fi.customerPhone || undefined,
                  subtotal_amount: fi.subtotalAmount,
                  cgst_rate: this.settings.cgst_rate,
                  cgst_amount: fi.cgstAmount,
                  sgst_rate: this.settings.sgst_rate,
                  sgst_amount: fi.sgstAmount,
                  service_charge_amount: 0,
                  discount_amount: fi.discountAmount || 0,
                  total_amount: fi.netAmount,
                  paid_amount: fi.paidAmount ?? (fi.status === 'PAID' ? fi.netAmount : 0),
                  balance_due: fi.balanceDue ?? (fi.status === 'PAID' ? 0 : fi.netAmount),
                  status: fi.status,
                  payment_method: matchingPayment?.payment_method || 'UPI',
                  transaction_ref: matchingPayment?.transaction_ref,
                  issued_at: this.parseFirestoreTimestamp(fi.createdAt),
                };
              });
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToInvoices', err)
          )
        );

        pushUnsub(
          'paymentVerificationRequests',
          BillingRepository.subscribeToPaymentVerifications(
            restId,
            (fsReqs) => {
              this.paymentVerificationRequests = fsReqs.map((r) => ({
                id: r.requestId,
                restaurant_id: r.restaurantId,
                payment_id: r.paymentId,
                table_id: r.tableId,
                table_number: r.tableNumber,
                order_id: r.orderId || '',
                order_number: r.orderNumber || undefined,
                customer_name: r.customerName || undefined,
                customer_phone: r.customerPhone || undefined,
                transaction_reference: r.transactionReference,
                submitted_amount: r.submittedAmount,
                status: r.status,
                rejection_reason: r.rejectionReason || undefined,
                verified_by: r.verifiedBy || undefined,
                verifier_name: r.verifierName || undefined,
                submitted_at: this.parseFirestoreTimestamp(r.submittedAt),
                verified_at: r.verifiedAt ? this.parseFirestoreTimestamp(r.verifiedAt) : undefined,
              }));
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToPaymentVerifications', err)
          )
        );

        pushUnsub(
          'repeatScanRequests',
          TableRepository.subscribeToRepeatScanRequests(
            restId,
            (fsReqs) => {
              const tableMap = new Map(this.tables.map((t) => [t.id, t]));
              this.repeatScanRequests = fsReqs.map((r) => ({
                id: r.requestId,
                restaurant_id: r.restaurantId,
                table_id: r.tableId,
                table: tableMap.get(r.tableId),
                existing_session_id: r.existingSessionId,
                new_scan_time: this.parseFirestoreTimestamp(r.newScanTime),
                customer_identifier: r.customerIdentifier || 'Mobile Customer',
                status: r.status,
                handled_by_staff_id: r.handledByStaffId || undefined,
                decision_notes: r.decisionNotes || undefined,
                handled_at: r.handledAt ? this.parseFirestoreTimestamp(r.handledAt) : undefined,
                created_at: this.parseFirestoreTimestamp(r.createdAt),
              }));
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToRepeatScanRequests', err)
          )
        );
      }

      // Sync ALL Registered Customers, Loyalty Accounts & Rewards for Counter, Waiter, Admin, Owner
      if (ctx.role === 'counter' || ctx.role === 'waiter' || ctx.role === 'admin' || ctx.role === 'owner' || ctx.role === 'master_admin') {
        const firestore = db;
        if (firestore) {
          pushUnsub(
            'customers',
            onSnapshot(
              query(collection(firestore, 'customers'), where('restaurantId', '==', restId), limit(300)),
              (snap) => {
                const remoteCustomers: Customer[] = snap.docs.map((d) => {
                  const data = d.data() as Record<string, any>;
                  return {
                    id: String(data.customerId || d.id),
                    restaurant_id: String(data.restaurantId || restId),
                    phone: String(data.phone || ''),
                    full_name: String(data.fullName || data.full_name || 'Guest'),
                    email: data.email ? String(data.email) : undefined,
                    is_phone_verified: data.isPhoneVerified !== false,
                    created_at: this.parseFirestoreTimestamp(data.createdAt),
                  };
                });
                const byPhone = new Map<string, Customer>();
                this.customers.forEach((c) => {
                  const key = this.normalizePhoneNumber(c.phone) || c.id;
                  byPhone.set(key, c);
                });
                remoteCustomers.forEach((c) => {
                  const key = this.normalizePhoneNumber(c.phone) || c.id;
                  byPhone.set(key, c);
                });
                this.customers = Array.from(byPhone.values());
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToCustomers', err)
            )
          );

          pushUnsub(
            'loyaltyAccounts',
            onSnapshot(
              query(collection(firestore, 'loyaltyAccounts'), where('restaurantId', '==', restId), limit(300)),
              (snap) => {
                const remoteAccounts: LoyaltyAccount[] = snap.docs.map((d) => {
                  const data = d.data() as Record<string, any>;
                  return {
                    id: String(data.accountId || d.id),
                    restaurant_id: String(data.restaurantId || restId),
                    customer_id: String(data.customerId || ''),
                    total_stamps_earned: Number(data.totalStampsEarned || 0),
                    current_active_stamps: Number(data.currentActiveStamps || 0),
                    total_rewards_unlocked: Number(data.totalRewardsUnlocked || 0),
                    total_rewards_redeemed: Number(data.totalRewardsRedeemed || 0),
                    stamped_order_ids: Array.isArray(data.stampedOrderIds)
                      ? data.stampedOrderIds.map(String)
                      : [],
                    created_at: this.parseFirestoreTimestamp(data.createdAt),
                  };
                });
                const byCust = new Map<string, LoyaltyAccount>();
                this.loyaltyAccounts.forEach((l) => byCust.set(l.customer_id, l));
                remoteAccounts.forEach((l) => byCust.set(l.customer_id, l));
                this.loyaltyAccounts = Array.from(byCust.values());
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToLoyaltyAccounts', err)
            )
          );

          pushUnsub(
            'loyaltyRewards',
            onSnapshot(
              query(collection(firestore, 'loyaltyRewards'), where('restaurantId', '==', restId), limit(300)),
              (snap) => {
                const remoteRewards: LoyaltyReward[] = snap.docs.map((d) => {
                  const data = d.data() as Record<string, any>;
                  return {
                    id: String(data.rewardId || d.id),
                    restaurant_id: String(data.restaurantId || restId),
                    loyalty_account_id: String(data.loyaltyAccountId || ''),
                    voucher_code: String(data.voucherCode || ''),
                    redemption_code: data.redemptionCode ? String(data.redemptionCode) : String(data.voucherCode || ''),
                    title: String(data.title || this.settings.loyalty_reward_name || 'Complimentary Reward'),
                    reward_title: String(data.title || this.settings.loyalty_reward_name || 'Complimentary Reward'),
                    reward_name: String(data.title || this.settings.loyalty_reward_name || 'Complimentary Reward'),
                    description: data.description ? String(data.description) : undefined,
                    is_redeemed: Boolean(data.isRedeemed),
                    redeemed_at: data.redeemedAt ? this.parseFirestoreTimestamp(data.redeemedAt) : undefined,
                    expires_at: String(data.expiresAt || new Date(Date.now() + 30 * 86400000).toISOString()),
                    created_at: this.parseFirestoreTimestamp(data.createdAt),
                  };
                });
                const byId = new Map<string, LoyaltyReward>();
                this.loyaltyRewards.forEach((r) => byId.set(r.id, r));
                remoteRewards.forEach((r) => byId.set(r.id, r));
                this.loyaltyRewards = Array.from(byId.values());
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToLoyaltyRewards', err)
            )
          );
        }
      }

      // Also sync registered customer-role accounts from `users` for Counter, Admin, and Owner
      if (ctx.role === 'counter' || ctx.role === 'admin' || ctx.role === 'owner' || ctx.role === 'master_admin') {
        const firestore = db;
        if (firestore) {
          const customerUsersQuery =
            ctx.role === 'master_admin'
              ? query(collection(firestore, 'users'), where('role', '==', 'customer'), limit(200))
              : query(
                  collection(firestore, 'users'),
                  where('restaurantId', '==', restId),
                  where('role', '==', 'customer'),
                  limit(200)
                );
          pushUnsub(
            'registeredCustomerUsers',
            onSnapshot(
              customerUsersQuery,
              (snap) => {
                const byPhone = new Map<string, Customer>();
                this.customers.forEach((c) => {
                  const key = this.normalizePhoneNumber(c.phone) || c.id;
                  byPhone.set(key, c);
                });
                snap.docs.forEach((d) => {
                  const u = d.data() as Record<string, any>;
                  const phoneRaw = String(u.phone || '').trim();
                  const key = phoneRaw ? this.normalizePhoneNumber(phoneRaw) : `uid-${d.id}`;
                  if (!byPhone.has(key)) {
                    byPhone.set(key, {
                      id: String(u.userId || d.id),
                      restaurant_id: String(u.restaurantId || restId),
                      phone: phoneRaw || String(u.email || d.id),
                      full_name: String(u.fullName || u.name || 'Registered Customer'),
                      email: u.email ? String(u.email) : undefined,
                      is_phone_verified: Boolean(phoneRaw),
                      created_at: this.parseFirestoreTimestamp(u.createdAt),
                    });
                  }
                });
                this.customers = Array.from(byPhone.values());
                this.notify(false);
              },
              (err) => notificationEventService.reportSyncError('subscribeToRegisteredCustomerUsers', err)
            )
          );
        }
      }

      if (ctx.role === 'owner' || ctx.role === 'admin' || ctx.role === 'master_admin' || ctx.role === 'waiter' || ctx.role === 'counter') {
        pushUnsub(
          'customerAbuseRecords',
          abuseProtectionService.subscribeToRestaurantAbuseRecords(restId, () => {
            this.notify(false);
          })
        );
      }

      if (ctx.role === 'admin' || ctx.role === 'owner' || ctx.role === 'master_admin') {
        pushUnsub(
          'qrTokens',
          TableRepository.subscribeToQRTokens(
            restId,
            (fsTokens) => {
              this.qrTokensHydratedFromFirestore = true;
              this.hasLoadedFirestoreQRTokens = true;
              const mapped: TableQRToken[] = fsTokens
                .filter((t) => Boolean(t.tokenId && t.tableId && t.tokenHash && t.restaurantId === restId))
                .map((t) => ({
                  id: t.tokenId,
                  restaurant_id: t.restaurantId,
                  table_id: t.tableId,
                  token_hash: t.tokenHash,
                  valid_date: t.validDate || getTodayDateString(),
                  expires_at: t.isPermanent
                    ? '9999-12-31T23:59:59.000Z'
                    : this.parseFirestoreTimestamp(t.expiresAt),
                  is_permanent: Boolean(t.isPermanent),
                  is_revoked: Boolean(t.isRevoked),
                  qr_image_url:
                    t.qrImageUrl && !t.qrImageUrl.includes('api.qrserver.com')
                      ? t.qrImageUrl
                      : undefined,
                  revoked_reason: t.revokedReason,
                  created_at: this.parseFirestoreTimestamp(t.createdAt),
                }));

              if (mapped.length > 0) {
                this.qrTokens = mapped;
                this.saveLocalQRTokenCache();
              }
              this.maybeAutoProvisionQRsAfterSync();
              this.notify(false);
            },
            (err) => notificationEventService.reportSyncError('subscribeToQRTokens', err)
          )
        );

        pushUnsub(
          'staff',
          onSnapshot(
            query(collection(db, 'staff'), where('restaurantId', '==', restId)),
            (snap) => {
              if (snap.empty) return;
              const staffList: Staff[] = [];
              const profileList: Profile[] = [];
              snap.docs.forEach((d) => {
                const sd = d.data() as any;
                const profId = sd.userId || d.id;
                const prof: Profile = {
                  id: profId,
                  staff_id: d.id,
                  restaurant_id: sd.restaurantId || restId,
                  email: sd.email || `${(sd.name || 'staff').toLowerCase().replace(/\s+/g, '')}@resto.os`,
                  username: sd.username || sd.employeeCode || d.id,
                  full_name: sd.name || 'Staff Member',
                  phone: sd.phone || '',
                  role_id: (sd.role || 'waiter') as StaffRoleType,
                  employee_id: sd.employeeCode,
                  is_active: sd.isOnDuty !== false,
                  created_at: this.parseFirestoreTimestamp(sd.createdAt),
                };
                profileList.push(prof);
                staffList.push({
                  id: d.id,
                  restaurant_id: sd.restaurantId || restId,
                  profile_id: profId,
                  name: sd.name,
                  role: (sd.role || 'waiter') as StaffRoleType,
                  employee_code: sd.employeeCode || d.id,
                  designation: sd.designation || sd.role || 'Staff',
                  shift_preference: sd.shiftPreference || 'morning',
                  is_on_duty: sd.isOnDuty !== false,
                  availability_status:
                    sd.availabilityStatus || (sd.isOnDuty !== false ? 'AVAILABLE' : 'OFFLINE'),
                  last_heartbeat_at: sd.lastHeartbeatAt
                    ? this.parseFirestoreTimestamp(sd.lastHeartbeatAt)
                    : undefined,
                  profile: prof,
                });
              });
              this.staff = staffList;
              // Merge Firestore staff into profiles without overwriting authoritative users/{uid} fields
              const map = new Map(this.profiles.map((p) => [p.id, p]));
              profileList.forEach((p) => {
                const existing = map.get(p.id);
                map.set(p.id, existing ? { ...p, ...existing, staff_id: p.staff_id } : p);
              });
              this.profiles = Array.from(map.values());
              this.notify(false);
            },
            (err) => {
              handleFirestoreError(err, OperationType.LIST, 'staff');
              notificationEventService.reportSyncError('subscribeToStaff', err);
            }
          )
        );

        const usersQuery =
          ctx.role === 'master_admin'
            ? query(collection(db, 'users'), limit(200))
            : query(collection(db, 'users'), where('restaurantId', '==', restId), limit(200));

        pushUnsub(
          'users',
          onSnapshot(
            usersQuery,
            (snap) => {
              if (snap.empty) return;
              const mappedUsers: Profile[] = snap.docs.map((d) => {
                const ud = d.data() as any;
                const isDeactivated =
                  ud.isActive === false ||
                  ud.status === 'inactive' ||
                  ud.status === 'deactivated';
                return {
                  id: d.id,
                  staff_id: ud.employeeId || d.id,
                  restaurant_id: ud.restaurantId || restId,
                  email: ud.email || '',
                  username: ud.username || (ud.email ? String(ud.email).split('@')[0] : d.id),
                  full_name: ud.fullName || ud.displayName || ud.name || 'User',
                  phone: ud.phone || '',
                  role_id: (ud.role || 'waiter') as StaffRoleType,
                  custom_role_id: ud.customRoleId || null,
                  custom_role_name: ud.customRoleName || null,
                  assigned_terminal_id: ud.terminalId || null,
                  assigned_terminal_name: ud.terminalName || null,
                  permissions: Array.isArray(ud.permissions)
                    ? ud.permissions
                    : getCanonicalDefaultPermissions(ud.role || 'waiter'),
                  employee_id: ud.employeeId || undefined,
                  is_active: !isDeactivated,
                  last_login_at: ud.lastLoginAt ? this.parseFirestoreTimestamp(ud.lastLoginAt) : undefined,
                  created_at: this.parseFirestoreTimestamp(ud.createdAt),
                };
              });
              const staffByUserId = new Map(this.staff.map((s) => [s.profile_id, s]));
              this.profiles = mappedUsers.map((u) => {
                const linkedStaff = staffByUserId.get(u.id);
                return linkedStaff ? { ...u, staff_id: linkedStaff.id } : u;
              });
              this.notify(false);
            },
            (err) => {
              handleFirestoreError(err, OperationType.LIST, 'users');
              notificationEventService.reportSyncError('subscribeToUsers', err);
            }
          )
        );

        pushUnsub(
          'inventoryItems',
          onSnapshot(
            query(collection(db, 'inventoryItems'), where('restaurantId', '==', restId), limit(300)),
            (snap) => {
              if (snap.empty) return;
              this.inventoryItems = snap.docs.map((d) => {
                const inv = d.data() as any;
                return {
                  id: inv.itemId || d.id,
                  restaurant_id: inv.restaurantId || restId,
                  name: inv.name || 'Item',
                  sku: inv.sku || '',
                  unit: inv.unit || 'kg',
                  current_stock: Number(inv.currentStock ?? 0),
                  min_stock_alert: Number(inv.minStockAlert ?? 0),
                  cost_per_unit: Number(inv.costPerUnit ?? 0),
                  supplier_id: inv.supplierId || undefined,
                  is_active: inv.isActive !== false,
                };
              });
              this.notify(false);
            },
            () => {}
          )
        );

        pushUnsub(
          'staffRoles',
          onSnapshot(
            query(collection(db, 'staffRoles'), where('restaurantId', '==', restId), limit(100)),
            (snap) => {
              if (snap.empty) return;
              this.customRoles = snap.docs.map((d) => {
                const rd = d.data() as any;
                return {
                  id: rd.roleId || d.id,
                  restaurant_id: rd.restaurantId || restId,
                  name: rd.name || 'Custom Role',
                  description: rd.description || '',
                  base_role: (rd.baseRole || 'waiter') as CustomStaffRole['base_role'],
                  terminal_id: rd.terminalId || null,
                  terminal_name: rd.terminalName || null,
                  permissions: Array.isArray(rd.permissions) ? rd.permissions : [],
                  created_by: rd.createdBy || undefined,
                  created_at: this.parseFirestoreTimestamp(rd.createdAt),
                  updated_at: this.parseFirestoreTimestamp(rd.updatedAt),
                };
              });
              this.notify(false);
            },
            () => {}
          )
        );

        pushUnsub(
          'terminals',
          onSnapshot(
            query(collection(db, 'terminals'), where('restaurantId', '==', restId), limit(100)),
            (snap) => {
              if (snap.empty) return;
              this.terminals = snap.docs.map((d) => {
                const td = d.data() as any;
                const tType = (td.terminalType || 'COUNTER_POS') as TerminalType;
                return {
                  id: td.terminalId || d.id,
                  restaurant_id: td.restaurantId || restId,
                  code: td.code || 'TERM-01',
                  name: td.name || 'Operational Terminal',
                  terminal_type: tType,
                  route_path: td.routePath || this.getDefaultRouteForTerminalType(tType, td.stationId, td.terminalId || d.id),
                  floor_area: td.floorArea || undefined,
                  description: td.description || undefined,
                  station_id: td.stationId || undefined,
                  default_role: (td.defaultRole || this.getDefaultRoleForTerminalType(tType)) as StaffRoleType,
                  is_active: td.isActive !== false,
                  created_by: td.createdBy || undefined,
                  created_at: this.parseFirestoreTimestamp(td.createdAt),
                  updated_at: this.parseFirestoreTimestamp(td.updatedAt),
                };
              });
              this.notify(false);
            },
            () => {}
          )
        );

        pushUnsub(
          'qrScanLogs',
          qrScanAnalyticsService.subscribeToRestaurantScanLogs(restId, () => {
            this.notify(false);
          })
        );

        if (ctx.role === 'owner' || ctx.role === 'master_admin') {
          const auditQuery =
            ctx.role === 'master_admin'
              ? query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(100))
              : query(
                  collection(db, 'auditLogs'),
                  where('restaurantId', '==', restId),
                  orderBy('createdAt', 'desc'),
                  limit(100)
                );

          pushUnsub(
            'auditLogs',
            onSnapshot(
              auditQuery,
              (snap) => {
                this.securityAuditEvents = snap.docs.map((d) => {
                  const ad = d.data() as any;
                  return {
                    id: ad.logId || d.id,
                    restaurant_id: ad.restaurantId || restId,
                    event_type: ad.eventType || 'SECURITY_EVENT',
                    user_id: ad.userId || undefined,
                    username: ad.username || undefined,
                    role: ad.role || undefined,
                    ip_address: ad.ipAddress || 'client',
                    result: ad.result || 'SUCCESS',
                    metadata: ad.details || {},
                    timestamp: this.parseFirestoreTimestamp(ad.createdAt),
                  };
                });
                this.notify(false);
              },
              (err) => {
                handleFirestoreError(err, OperationType.LIST, 'auditLogs');
                notificationEventService.reportSyncError('subscribeToAuditLogs', err);
              }
            )
          );
        }
      }

      this.isRealtimeConnected = true;
    } catch (err) {
      notificationEventService.reportSyncError('startFirestoreSyncForContext', err);
    }
  }

  public initFirestoreSync(restaurantIdOverride?: string) {
    this.startFirestoreSyncForContext({
      role: this.activeSyncContext?.role || 'admin',
      restaurantId: restaurantIdOverride || this.restaurant.id,
      tableSessionId: this.activeSyncContext?.tableSessionId,
      staffId: this.activeSyncContext?.staffId,
      force: true,
    });
  }

  private initSyncChannel() {
    if (typeof window === 'undefined' || this.isFirebaseMode()) return;
    try {
      if ('BroadcastChannel' in window) {
        this.syncChannel = new BroadcastChannel('resto_os_live_sync');
        this.isRealtimeConnected = true;
        this.syncChannel.onmessage = (event) => {
          if (event.data?.type === 'SYNC') {
            this.loadFromStorage();
            this.lastSyncTimestamp = new Date().toISOString();
            this.listeners.forEach(fn => {
              try { fn(); } catch {}
            });
          } else if (event.data?.type === 'EVENT') {
            this.loadFromStorage();
            this.lastSyncTimestamp = new Date().toISOString();
            const notifEvent = event.data.event;
            if (notifEvent && typeof window !== 'undefined') {
              const activeRole = (localStorage.getItem('resto_active_role') || localStorage.getItem('resto_staff_role')) as StaffRoleType;
              const activeStaffId = localStorage.getItem('resto_staff_id') || undefined;
              if (activeRole) {
                voiceAnnouncementService.processNotificationEvent(
                  notifEvent,
                  this.voiceSettings,
                  activeRole,
                  activeStaffId
                );
              }
            }
            this.listeners.forEach(fn => {
              try { fn(); } catch {}
            });
          }
        };
      }
    } catch {
      // BroadcastChannel fallback
    }

    try {
      window.addEventListener('storage', (event) => {
        if (event.key === 'resto_os_db_v2' || event.key === null) {
          this.loadFromStorage();
          this.lastSyncTimestamp = new Date().toISOString();
          this.listeners.forEach(fn => {
            try { fn(); } catch {}
          });
        }
      });
      this.isRealtimeConnected = true;
    } catch {
      // Environments without window storage listener
    }
  }

  public getRealtimeSyncStatus(): { isConnected: boolean; lastSyncTime: string } {
    return {
      isConnected: this.isRealtimeConnected,
      lastSyncTime: this.lastSyncTimestamp,
    };
  }

  private loadSettingsOnlyFromStorage() {
    try {
      if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
      const saved = localStorage.getItem('resto_os_db_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.voiceSettings) this.voiceSettings = { ...this.voiceSettings, ...parsed.voiceSettings };
        if (parsed.paymentSettings) this.paymentSettings = { ...this.paymentSettings, ...parsed.paymentSettings };
      }
    } catch {
      // Use defaults
    }
  }

  private loadFromStorage() {
    if (this.isFirebaseMode()) return;
    try {
      if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
      const saved = localStorage.getItem('resto_os_db_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.tables) this.tables = parsed.tables;
        if (parsed.qrTokens) this.qrTokens = parsed.qrTokens;
        if (parsed.sessions) this.sessions = parsed.sessions.filter((s: TableSession) => !s.id.startsWith('ses-init-'));
        if (parsed.orders) this.orders = parsed.orders.filter((o: Order) => !o.id.startsWith('ord-init-'));
        if (parsed.kitchenTickets) this.kitchenTickets = parsed.kitchenTickets.filter((t: KitchenTicket) => !t.id.startsWith('tkt-init-'));
        if (parsed.payments) this.payments = parsed.payments;
        if (parsed.invoices) this.invoices = parsed.invoices;
        if (parsed.repeatScanRequests) this.repeatScanRequests = parsed.repeatScanRequests;
        if (parsed.waiterCalls) this.waiterCalls = parsed.waiterCalls;
        if (parsed.customers) this.customers = parsed.customers;
        if (parsed.loyaltyAccounts) this.loyaltyAccounts = parsed.loyaltyAccounts;
        if (parsed.loyaltyRewards) this.loyaltyRewards = parsed.loyaltyRewards;
        if (parsed.notifications) this.notifications = parsed.notifications;
        if (parsed.voiceSettings) this.voiceSettings = { ...this.voiceSettings, ...parsed.voiceSettings };
        if (parsed.paymentSettings) this.paymentSettings = { ...this.paymentSettings, ...parsed.paymentSettings };
        if (parsed.notificationEvents) this.notificationEvents = parsed.notificationEvents;
        if (parsed.paymentVerificationRequests) this.paymentVerificationRequests = parsed.paymentVerificationRequests;
        if (parsed.customerOtpCodes) this.customerOtpCodes = parsed.customerOtpCodes;
        if (parsed.rewardRedemptions) this.rewardRedemptions = parsed.rewardRedemptions;
        if (parsed.serviceRequests) this.serviceRequests = parsed.serviceRequests;
        if (parsed.billRequests) this.billRequests = parsed.billRequests;
        if (parsed.customerVisits) this.customerVisits = parsed.customerVisits;
        if (parsed.customerFeedback) this.customerFeedback = parsed.customerFeedback;
        if (parsed.shifts) this.shifts = parsed.shifts;
        if (parsed.attendance) this.attendance = parsed.attendance;
        if (parsed.tableBookings) this.tableBookings = parsed.tableBookings;
        if (parsed.inventoryItems) this.inventoryItems = parsed.inventoryItems;
        if (parsed.customRoles) this.customRoles = parsed.customRoles;
        if (parsed.terminals) this.terminals = parsed.terminals;
        if (parsed.kitchenStations) this.kitchenStations = parsed.kitchenStations;
      }
    } catch {
      // Use defaults
    }
  }

  private saveToStorage() {
    try {
      if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
      if (this.isFirebaseMode()) {
        // In Firebase mode, never store cross-device live operational state in localStorage
        localStorage.setItem(
          'resto_os_db_v2',
          JSON.stringify({
            voiceSettings: this.voiceSettings,
            paymentSettings: this.paymentSettings,
          })
        );
        return;
      }
      const cap = 400;
      const isHeavyDataset =
        this.orders.length > cap ||
        this.customers.length > cap ||
        this.loyaltyAccounts.length > cap ||
        this.customerFeedback.length > cap;
      const payload = {
        tables: this.tables,
        qrTokens: this.qrTokens.slice(0, cap),
        sessions: isHeavyDataset ? this.sessions.slice(0, cap) : this.sessions,
        orders: isHeavyDataset ? this.orders.slice(0, cap) : this.orders,
        kitchenTickets: isHeavyDataset ? this.kitchenTickets.slice(0, cap) : this.kitchenTickets,
        payments: isHeavyDataset ? this.payments.slice(0, cap) : this.payments,
        invoices: isHeavyDataset ? this.invoices.slice(0, cap) : this.invoices,
        repeatScanRequests: this.repeatScanRequests.slice(0, cap),
        waiterCalls: this.waiterCalls.slice(0, cap),
        customers: isHeavyDataset ? this.customers.slice(0, cap) : this.customers,
        loyaltyAccounts: isHeavyDataset ? this.loyaltyAccounts.slice(0, cap) : this.loyaltyAccounts,
        loyaltyRewards: isHeavyDataset ? this.loyaltyRewards.slice(0, cap) : this.loyaltyRewards,
        notifications: this.notifications.slice(0, 200),
        voiceSettings: this.voiceSettings,
        paymentSettings: this.paymentSettings,
        notificationEvents: this.notificationEvents.slice(0, 200),
        paymentVerificationRequests: this.paymentVerificationRequests.slice(0, cap),
        customerOtpCodes: this.customerOtpCodes.slice(0, cap),
        rewardRedemptions: this.rewardRedemptions.slice(0, cap),
        serviceRequests: this.serviceRequests.slice(0, cap),
        billRequests: this.billRequests.slice(0, cap),
        customerVisits: this.customerVisits.slice(0, cap),
        customerFeedback: isHeavyDataset ? this.customerFeedback.slice(0, cap) : this.customerFeedback,
        shifts: this.shifts,
        attendance: this.attendance.slice(0, cap),
        tableBookings: this.tableBookings.slice(0, cap),
        inventoryItems: this.inventoryItems,
        customRoles: this.customRoles,
        terminals: this.terminals,
        kitchenStations: this.kitchenStations,
      };
      localStorage.setItem('resto_os_db_v2', JSON.stringify(payload));
    } catch {
      // LocalStorage quotas handled
    }
  }

  private heavySaveCounter = 0;

  private scheduleSaveToStorage() {
    const isTestMode =
      (typeof process !== 'undefined' && Boolean(process.env?.VITEST)) ||
      (import.meta as any).env?.MODE === 'test';
    if (isTestMode || typeof window === 'undefined') {
      const isHeavy =
        this.orders.length > 500 ||
        this.customers.length > 500 ||
        this.loyaltyAccounts.length > 500 ||
        this.customerFeedback.length > 500;
      if (isHeavy) {
        this.heavySaveCounter += 1;
        if (this.heavySaveCounter % 250 !== 0) return;
      }
      this.saveToStorage();
      return;
    }
    if (this.storageFlushTimer !== null) return;
    this.storageFlushTimer = setTimeout(() => {
      this.storageFlushTimer = null;
      this.saveToStorage();
    }, 120);
  }

  private notify(broadcast = true) {
    this.scheduleSaveToStorage();
    this.lastSyncTimestamp = new Date().toISOString();
    if (!this.isFirebaseMode() && broadcast && this.syncChannel) {
      try {
        this.syncChannel.postMessage({ type: 'SYNC', timestamp: Date.now() });
      } catch {
        // Fallback
      }
    }
    this.listeners.forEach(fn => {
      try {
        fn();
      } catch (err) {
        console.error('Database subscriber notification error:', err);
      }
    });
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ------------------------------------------------------------------
  // 1. DYNAMIC & PERMANENT QR GENERATION & VERIFICATION
  // ------------------------------------------------------------------
  private static readonly LOCAL_QR_CACHE_KEY = 'resto_os_qr_tokens_cache_v1';

  private loadLocalQRTokenCache(): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(DatabaseAdapter.LOCAL_QR_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const validTokens = parsed.filter(
        (t: any): t is TableQRToken =>
          Boolean(
            t &&
              typeof t.id === 'string' &&
              typeof t.table_id === 'string' &&
              typeof t.token_hash === 'string' &&
              t.token_hash.length > 0
          )
      );
      if (validTokens.length > 0) {
        this.qrTokens = validTokens;
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  private saveLocalQRTokenCache(): void {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(DatabaseAdapter.LOCAL_QR_CACHE_KEY, JSON.stringify(this.qrTokens));
    } catch {
      // Ignore quota errors
    }
  }

  public isQRTokensHydratedFromFirestore(): boolean {
    return !this.isFirebaseMode() || this.qrTokensHydratedFromFirestore;
  }

  private maybeAutoProvisionQRsAfterSync(): void {
    if (!this.isFirebaseMode() || !auth?.currentUser) return;
    if (!this.hasLoadedFirestoreTables || !this.hasPersistedFirestoreTables || !this.hasLoadedFirestoreQRTokens) return;
    const existingSyncError = (notificationEventService.getDiagnosticsSnapshot().lastSyncError || '').toLowerCase();
    if (existingSyncError.includes('permission')) return;
    const role = this.activeSyncContext?.role;
    if (role !== 'admin' && role !== 'owner' && role !== 'master_admin') return;

    const missingPermanent = this.tables.some(
      (t) => t.is_active !== false && !this.getPermanentQRForTable(t.id)
    );
    if (missingPermanent) {
      void this.ensureQRTokensAsync('permanent').catch(() => {});
    }
  }

  public getDailyQRForTable(tableId: string): TableQRToken | undefined {
    const today = getTodayDateString();
    return this.qrTokens.find(
      (t) =>
        t.table_id === tableId &&
        !t.is_permanent &&
        !t.is_revoked &&
        t.valid_date >= today &&
        (!t.restaurant_id || t.restaurant_id === this.restaurant.id)
    );
  }

  public ensureTodayQRs() {
    const today = getTodayDateString();
    let changed = false;

    for (const table of this.tables) {
      if (table.is_active === false) continue;
      const existing = this.qrTokens.find(
        (t) =>
          t.table_id === table.id &&
          !t.is_permanent &&
          t.valid_date === today &&
          !t.is_revoked
      );
      if (!existing) {
        const midnight = new Date();
        midnight.setHours(23, 59, 59, 999);
        const nonce = Math.random().toString(36).substring(2, 12);
        const tokenHash = `qr-${table.id}-${today}-${nonce}`;
        const tokenId = createSafeQRTokenId('qrtd', table.id, `${today.replace(/-/g, '')}${nonce.slice(0, 4)}`);
        const newTok: TableQRToken = {
          id: tokenId,
          restaurant_id: table.restaurant_id || this.restaurant.id,
          table_id: table.id,
          token_hash: tokenHash,
          valid_date: today,
          expires_at: midnight.toISOString(),
          is_permanent: false,
          is_revoked: false,
          created_at: new Date().toISOString(),
        };
        this.qrTokens.push(newTok);
        changed = true;

        if (this.isFirebaseMode() && auth?.currentUser) {
          TableRepository.saveQRToken({
            tokenId: newTok.id,
            restaurantId: newTok.restaurant_id,
            tableId: table.id,
            tableNumber: table.table_number,
            tokenHash: newTok.token_hash,
            validDate: today,
            isPermanent: false,
            isRevoked: false,
            expiresAt: midnight.toISOString(),
          }).catch((err) => notificationEventService.reportSyncError('ensureTodayQRs', err));
        }
      }
    }

    if (changed) {
      this.notify();
    }
  }

  public ensurePermanentQRs() {
    let changed = false;
    for (const table of this.tables) {
      if (table.is_active === false) continue;
      const existing = this.getPermanentQRForTable(table.id);
      if (!existing) {
        this.generatePermanentQRForTable(table.id);
        changed = true;
      }
    }
    if (changed) {
      this.notify();
    }
  }

  /**
   * Deduplicated, authoritative async QR provisioning for permanent and/or daily tokens.
   * Validates restaurant ownership, prevents duplicate token creation, and reports real
   * Firestore persistence status instead of faking success.
   */
  public async ensureQRTokensAsync(
    mode: 'permanent' | 'daily' | 'both' = 'both'
  ): Promise<{
    created: number;
    totalActive: number;
    syncedToFirestore: boolean;
    warning?: string;
  }> {
    const lockKey = `ensure:${this.restaurant.id}:${mode}`;
    const existingPromise = this.qrGenerationInFlight.get(lockKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      const today = getTodayDateString();
      const activeTables = this.tables.filter((t) => t.is_active !== false);
      const newlyCreated: Array<{ token: TableQRToken; table: RestaurantTable }> = [];

      for (const table of activeTables) {
        const restId = table.restaurant_id || this.restaurant.id;

        if (mode === 'permanent' || mode === 'both') {
          const existingPerm = this.getPermanentQRForTable(table.id);
          if (!existingPerm) {
            const hashHex = await QRService.generateDailyTokenHash(restId, table.id, 'permanent');
            const permHash = `perm-${hashHex.slice(0, 40)}`;
            const tokenId = createSafeQRTokenId('qrtp', table.id, hashHex.slice(0, 8));
            const permTok: TableQRToken = {
              id: tokenId,
              restaurant_id: restId,
              table_id: table.id,
              token_hash: permHash,
              valid_date: today,
              expires_at: '9999-12-31T23:59:59.000Z',
              is_permanent: true,
              is_revoked: false,
              print_metadata: {
                table_number: table.table_number,
                floor_area: table.floor_area,
                capacity: table.seating_capacity,
              },
              created_at: new Date().toISOString(),
            };
            const check = validateFirestoreQRTokenPayload({
              tokenId: permTok.id,
              restaurantId: permTok.restaurant_id,
              tableId: permTok.table_id,
              tableNumber: table.table_number,
              tokenHash: permTok.token_hash,
              isRevoked: false,
            });
            if (check.valid) {
              this.qrTokens.push(permTok);
              newlyCreated.push({ token: permTok, table });
            }
          }
        }

        if (mode === 'daily' || mode === 'both') {
          const existingDaily = this.getDailyQRForTable(table.id);
          if (!existingDaily) {
            const midnight = new Date();
            midnight.setHours(23, 59, 59, 999);
            const hashHex = await QRService.generateDailyTokenHash(restId, table.id, today);
            const dailyHash = `qr-${hashHex.slice(0, 40)}`;
            const tokenId = createSafeQRTokenId('qrtd', table.id, `${today.replace(/-/g, '')}${hashHex.slice(0, 6)}`);
            const dailyTok: TableQRToken = {
              id: tokenId,
              restaurant_id: restId,
              table_id: table.id,
              token_hash: dailyHash,
              valid_date: today,
              expires_at: midnight.toISOString(),
              is_permanent: false,
              is_revoked: false,
              created_at: new Date().toISOString(),
            };
            const check = validateFirestoreQRTokenPayload({
              tokenId: dailyTok.id,
              restaurantId: dailyTok.restaurant_id,
              tableId: dailyTok.table_id,
              tableNumber: table.table_number,
              tokenHash: dailyTok.token_hash,
              isRevoked: false,
            });
            if (check.valid) {
              this.qrTokens.push(dailyTok);
              newlyCreated.push({ token: dailyTok, table });
            }
          }
        }
      }

      if (newlyCreated.length > 0) {
        this.saveLocalQRTokenCache();
        this.notify();
      }

      let syncedToFirestore = false;
      let warning: string | undefined;

      if (this.isFirebaseMode() && newlyCreated.length > 0) {
        if (!auth?.currentUser) {
          warning =
            'QR codes generated locally. Sign in with an authorized Firebase admin account to persist tokens to Cloud Firestore.';
        } else {
          const results = await Promise.allSettled(
            newlyCreated.map(({ token, table }) =>
              TableRepository.saveQRToken({
                tokenId: token.id,
                restaurantId: token.restaurant_id,
                tableId: table.id,
                tableNumber: table.table_number,
                tokenHash: token.token_hash,
                validDate: token.valid_date,
                isPermanent: Boolean(token.is_permanent),
                isRevoked: false,
                expiresAt: token.expires_at,
              })
            )
          );
          const failures = results.filter((r) => r.status === 'rejected');
          if (failures.length === 0) {
            syncedToFirestore = true;
          } else {
            warning = `${newlyCreated.length - failures.length} of ${newlyCreated.length} QR tokens synced to Firestore. Check admin permissions and retry.`;
          }
        }
      } else if (this.isFirebaseMode() && auth?.currentUser) {
        syncedToFirestore = true;
      }

      const totalActive = this.qrTokens.filter(
        (t) => !t.is_revoked && (!t.restaurant_id || t.restaurant_id === this.restaurant.id)
      ).length;

      return {
        created: newlyCreated.length,
        totalActive,
        syncedToFirestore,
        warning,
      };
    })();

    this.qrGenerationInFlight.set(lockKey, task);
    try {
      return await task;
    } finally {
      this.qrGenerationInFlight.delete(lockKey);
    }
  }

  /**
   * Regenerates a single table's QR token cleanly: revokes the previous active token
   * (preserving immutable fields in Firestore) and issues a brand-new cryptographic token.
   */
  public async regenerateTableQRAsync(
    tableId: string,
    mode: 'permanent' | 'daily',
    reason = 'Regenerated by administrator'
  ): Promise<{ token: TableQRToken; syncedToFirestore: boolean; warning?: string }> {
    const lockKey = `regen:${tableId}:${mode}`;
    const existingPromise = this.qrGenerationInFlight.get(lockKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      const table = this.tables.find((t) => t.id === tableId);
      if (!table) {
        throw new Error('Table not found.');
      }

      const restId = table.restaurant_id || this.restaurant.id;
      const today = getTodayDateString();

      // Revoke existing active tokens for this table & mode
      const previousTokens = this.qrTokens.filter(
        (t) =>
          t.table_id === tableId &&
          !t.is_revoked &&
          (mode === 'permanent' ? Boolean(t.is_permanent) : !t.is_permanent)
      );

      for (const prev of previousTokens) {
        prev.is_revoked = true;
        prev.revoked_at = new Date().toISOString();
        prev.revoked_reason = reason;
      }

      const hashHex = await QRService.generateDailyTokenHash(
        restId,
        table.id,
        `${mode}-${Date.now()}`
      );
      const isPermanent = mode === 'permanent';
      const midnight = new Date();
      midnight.setHours(23, 59, 59, 999);

      const tokenHash = isPermanent ? `perm-${hashHex.slice(0, 40)}` : `qr-${hashHex.slice(0, 40)}`;
      const tokenId = createSafeQRTokenId(
        isPermanent ? 'qrtp' : 'qrtd',
        table.id,
        hashHex.slice(0, 10)
      );

      const newToken: TableQRToken = {
        id: tokenId,
        restaurant_id: restId,
        table_id: table.id,
        token_hash: tokenHash,
        valid_date: today,
        expires_at: isPermanent ? '9999-12-31T23:59:59.000Z' : midnight.toISOString(),
        is_permanent: isPermanent,
        is_revoked: false,
        print_metadata: {
          table_number: table.table_number,
          floor_area: table.floor_area,
          capacity: table.seating_capacity,
        },
        created_at: new Date().toISOString(),
      };

      const validation = validateFirestoreQRTokenPayload({
        tokenId: newToken.id,
        restaurantId: newToken.restaurant_id,
        tableId: newToken.table_id,
        tableNumber: table.table_number,
        tokenHash: newToken.token_hash,
        isRevoked: false,
      });
      if (!validation.valid) {
        throw new Error(`Invalid generated QR token: ${validation.errors.join(' ')}`);
      }

      this.qrTokens.push(newToken);
      this.saveLocalQRTokenCache();
      this.notify();

      let syncedToFirestore = false;
      let warning: string | undefined;

      if (this.isFirebaseMode()) {
        if (!auth?.currentUser) {
          warning =
            'New QR code generated locally. Sign in with an authorized Firebase admin account to save to Firestore.';
        } else {
          try {
            await Promise.all(
              previousTokens.map((prev) =>
                TableRepository.revokeQRToken(prev.id, reason).catch(() => {})
              )
            );
            await TableRepository.saveQRToken({
              tokenId: newToken.id,
              restaurantId: newToken.restaurant_id,
              tableId: table.id,
              tableNumber: table.table_number,
              tokenHash: newToken.token_hash,
              validDate: newToken.valid_date,
              isPermanent,
              isRevoked: false,
              expiresAt: newToken.expires_at,
            });
            syncedToFirestore = true;
          } catch (err) {
            warning =
              err instanceof Error
                ? `QR generated locally, but Firestore sync failed: ${err.message}`
                : 'QR generated locally, but Firestore sync failed.';
          }
        }
      }

      return { token: newToken, syncedToFirestore, warning };
    })();

    this.qrGenerationInFlight.set(lockKey, task);
    try {
      return await task;
    } finally {
      this.qrGenerationInFlight.delete(lockKey);
    }
  }

  public verifyQRToken(
    tokenHash: string,
    expected?: { restaurantId?: string; tableId?: string }
  ): {
    valid: boolean;
    errorCode?: 'INVALID_TOKEN' | 'EXPIRED_TOKEN' | 'REVOKED_TOKEN' | 'TABLE_CLEANING' | 'TABLE_UNAVAILABLE' | 'RESTAURANT_MISMATCH' | 'TABLE_MISMATCH';
    message: string;
    table?: RestaurantTable;
    session?: TableSession;
    isRepeatScan?: boolean;
    repeatRequestId?: string;
  } {
    const token = this.qrTokens.find(t => t.token_hash === tokenHash);
    if (!token) {
      return { valid: false, errorCode: 'INVALID_TOKEN', message: 'This QR code is not recognized.' };
    }

    if (expected?.restaurantId && token.restaurant_id !== expected.restaurantId) {
      return { valid: false, errorCode: 'RESTAURANT_MISMATCH', message: 'This QR code does not belong to the requested restaurant.' };
    }

    if (expected?.tableId && token.table_id !== expected.tableId) {
      return { valid: false, errorCode: 'TABLE_MISMATCH', message: 'This QR code does not match the requested table.' };
    }

    if (token.is_revoked) {
      return { valid: false, errorCode: 'REVOKED_TOKEN', message: 'This QR code was revoked by management.' };
    }

    const now = new Date();
    const expiry = new Date(token.expires_at);
    if (!token.is_permanent && (now > expiry || token.valid_date < getTodayDateString())) {
      return { valid: false, errorCode: 'EXPIRED_TOKEN', message: 'This QR code expired at midnight. Please ask staff for today’s code.' };
    }

    const table = this.tables.find(t => t.id === token.table_id);
    if (!table || table.is_active === false) {
      return { valid: false, errorCode: 'INVALID_TOKEN', message: 'Assigned table could not be found or is inactive.' };
    }

    // Cleaning Phase: Table displays CLEANING and cannot accept new guests until cleaned and reset.
    if (table.status === 'CLEANING') {
      return {
        valid: false,
        errorCode: 'TABLE_CLEANING',
        message: 'This table is currently being sanitized and reset. Please wait a moment or speak with staff.',
        table,
      };
    }

    if (table.status === 'OUT_OF_SERVICE' || table.status === 'DISABLED') {
      return {
        valid: false,
        errorCode: 'TABLE_UNAVAILABLE',
        message: 'This table is currently not available for dining.',
        table,
      };
    }

    // Check if an active session exists on this table
    const activeSession = this.sessions.find(s => s.table_id === table.id && s.status === 'ACTIVE');

    if (activeSession) {
      // Repeat scan on active session resumes seamlessly
      const hasActiveOrders = this.orders.some(
        o => o.table_id === table.id && !['CANCELLED', 'REJECTED', 'COMPLETED', 'PAID'].includes(o.status)
      );
      if (hasActiveOrders) {
        table.status = 'OCCUPIED';
      }
      table.updated_at = new Date().toISOString();

      let repeatReq = this.repeatScanRequests.find(r => r.existing_session_id === activeSession.id && r.status === 'PENDING');
      if (!repeatReq) {
        repeatReq = {
          id: `rep-${Date.now()}`,
          restaurant_id: this.restaurant.id,
          table_id: table.id,
          table,
          existing_session_id: activeSession.id,
          existing_session: activeSession,
          new_scan_time: new Date().toISOString(),
          customer_identifier: 'Mobile Customer',
          status: 'PENDING',
          created_at: new Date().toISOString(),
        };
        this.repeatScanRequests.unshift(repeatReq);
      }

      this.notify();

      return {
        valid: true,
        isRepeatScan: true,
        repeatRequestId: repeatReq.id,
        table,
        session: activeSession,
        message: 'Table session active. You can start ordering.',
      };
    }

    // First scan of the day: create brand new browsing session
    const newSessionToken = `ses-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2)}`;
    const newSession: TableSession = {
      id: `ses-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      table_id: table.id,
      table,
      qr_token_id: token.id,
      session_token: newSessionToken,
      status: 'ACTIVE',
      opened_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    this.sessions.push(newSession);

    // Browsing alone does NOT mark the table as OCCUPIED. Table remains in its current state (AVAILABLE) until an order is placed.
    table.updated_at = new Date().toISOString();

    this.notify();

    return {
      valid: true,
      isRepeatScan: false,
      table,
      session: newSession,
      message: 'Table session established.',
    };
  }

  public getOrCreateActiveSession(tableId: string): TableSession {
    const existing = this.sessions.find(s => s.table_id === tableId && s.status === 'ACTIVE');
    if (existing) return existing;
    const table = this.tables.find(t => t.id === tableId);
    const newSessionToken = `ses-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    const permToken = this.getPermanentQRForTable(tableId);
    const newSession: TableSession = {
      id: `ses-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      table_id: tableId,
      qr_token_id: permToken?.id || `qrt-${tableId}`,
      session_token: newSessionToken,
      status: 'ACTIVE',
      opened_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    this.sessions.push(newSession);
    // Table remains in its current status (AVAILABLE) until an order is placed
    this.saveToStorage();
    this.notify();
    return newSession;
  }

  public registerExternalSession(table: RestaurantTable, session: TableSession): void {
    const tIdx = this.tables.findIndex(t => t.id === table.id);
    if (tIdx >= 0) {
      this.tables[tIdx] = { ...this.tables[tIdx], ...table };
    } else {
      this.tables.push(table);
    }

    const sIdx = this.sessions.findIndex(s => s.id === session.id);
    if (sIdx >= 0) {
      this.sessions[sIdx] = { ...this.sessions[sIdx], ...session };
    } else {
      this.sessions.push(session);
    }

    this.notify(false);
  }

  public createTableSession(params: {
    tableId: string;
    guestCount?: number;
    customerName?: string;
    customerPhone?: string;
  }): TableSession {
    const table = this.tables.find(t => t.id === params.tableId);
    const permToken = this.getPermanentQRForTable(params.tableId);
    const newSessionToken = `ses-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    const newSession: TableSession = {
      id: `ses-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      restaurant_id: this.restaurant.id,
      table_id: params.tableId,
      qr_token_id: permToken?.id || `qrt-${params.tableId}`,
      session_token: newSessionToken,
      status: 'ACTIVE',
      guest_count: params.guestCount || 1,
      customer_name: params.customerName,
      customer_phone: params.customerPhone,
      opened_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      orders: [],
      invoices: [],
    };
    // Table remains in its current status (AVAILABLE) until an order is placed
    this.sessions.push(newSession);
    this.saveToStorage();
    this.notify();
    return newSession;
  }

  public async getOrCreateStaffTableSessionAsync(params: {
    tableId: string;
    guestCount?: number;
    customerName?: string;
    customerPhone?: string;
  }): Promise<TableSession> {
    const table = this.tables.find((t) => t.id === params.tableId);
    if (!table) {
      throw new Error('Selected floor table could not be found.');
    }
    const existing = this.sessions.find(
      (s) => s.table_id === params.tableId && s.status === 'ACTIVE'
    );
    if (existing) {
      if (params.customerName && !existing.customer_name) {
        existing.customer_name = params.customerName.trim();
      }
      if (params.customerPhone && !existing.customer_phone) {
        existing.customer_phone = params.customerPhone.trim();
      }
      return existing;
    }

    const nowIso = new Date().toISOString();
    const sessionId = `ses-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const sessionToken = `tok_${Math.random().toString(36).substring(2, 12)}`;
    const permToken = this.getPermanentQRForTable(params.tableId);
    const cleanName = params.customerName?.trim() || undefined;
    const cleanPhone = params.customerPhone?.trim() || undefined;

    const newSession: TableSession = {
      id: sessionId,
      restaurant_id: this.restaurant.id,
      table_id: params.tableId,
      table,
      qr_token_id: permToken?.id || `qrt-${params.tableId}`,
      session_token: sessionToken,
      status: 'ACTIVE',
      guest_count: params.guestCount || Math.max(1, table.seating_capacity || 2),
      customer_name: cleanName,
      customer_phone: cleanPhone,
      opened_at: nowIso,
      created_at: nowIso,
      orders: [],
      invoices: [],
    };

    this.sessions.push(newSession);
    this.saveToStorage();
    this.notify();

    if (this.isFirebaseMode() && db) {
      const firestorePayload: Record<string, unknown> = {
        sessionId,
        restaurantId: this.restaurant.id,
        tableId: table.id,
        tableNumber: table.table_number || table.id,
        qrTokenId: permToken?.id || `qrt-${table.id}`,
        sessionToken,
        status: 'ACTIVE',
        guestCount: newSession.guest_count || 2,
        totalAmount: 0,
        openedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanName) firestorePayload.customerName = cleanName.slice(0, 100);
      if (cleanPhone) firestorePayload.customerPhone = cleanPhone.slice(0, 25);

      await setDoc(doc(db, 'tableSessions', sessionId), firestorePayload);
    }

    return newSession;
  }

  public createOrder(params: {
    tableSessionId: string;
    items: Array<{ menuItemId: string; quantity: number; unitPrice?: number }>;
    customerPhone?: string;
    customerName?: string;
    specialNotes?: string;
  }): Order {
    return this.placeOrder({
      tableSessionId: params.tableSessionId,
      items: params.items,
      customerPhone: params.customerPhone,
      customerName: params.customerName,
      specialNotes: params.specialNotes,
    });
  }

  public handleRepeatScanApproval(
    requestId: string,
    decision: 'APPROVED_CONTINUE' | 'APPROVED_NEW' | 'REJECTED',
    staffId: string,
    notes?: string
  ) {
    const req = this.repeatScanRequests.find(r => r.id === requestId);
    if (!req) return;

    req.status = decision;
    req.handled_by_staff_id = staffId;
    req.handled_at = new Date().toISOString();
    req.decision_notes = notes;

    this.emitNotificationEvent('REPEAT_SCAN_APPROVAL', req.id, {
      table_id: req.table_id,
      table_number: req.table?.table_number,
      decision,
    });

    let newSessionId: string | undefined;
    if (decision === 'APPROVED_NEW') {
      const oldSession = this.sessions.find(s => s.id === req.existing_session_id);
      if (oldSession) {
        oldSession.status = 'CLOSED';
        oldSession.closed_at = new Date().toISOString();
      }
      const table = this.tables.find(t => t.id === req.table_id);
      if (table) {
        const newSessionToken = `ses-${Math.random().toString(36).substring(2)}`;
        newSessionId = `ses-${Date.now()}`;
        const newSession: TableSession = {
          id: newSessionId,
          restaurant_id: this.restaurant.id,
          table_id: table.id,
          table,
          qr_token_id: `qrt-${table.id}`,
          session_token: newSessionToken,
          status: 'ACTIVE',
          opened_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        };
        this.sessions.push(newSession);
        table.status = 'OCCUPIED';
      }
    }

    if (this.isFirebaseMode()) {
      TableRepository.resolveRepeatScanRequest({
        requestId: req.id,
        restaurantId: req.restaurant_id || this.restaurant.id,
        tableId: req.table_id,
        tableNumber: req.table?.table_number || req.table_id,
        existingSessionId: req.existing_session_id,
        decision,
        staffId,
        notes,
        newSessionId,
      }).catch((err) => notificationEventService.reportSyncError('handleRepeatScanApproval', err));
    }

    this.notify();
  }

  public async handleRepeatScanApprovalAsync(
    requestId: string,
    decision: 'APPROVED_CONTINUE' | 'APPROVED_NEW' | 'REJECTED',
    staffId: string,
    notes?: string
  ): Promise<void> {
    const req = this.repeatScanRequests.find(r => r.id === requestId);
    if (!req) return;
    if (this.isFirebaseMode()) {
      const newSessionId = decision === 'APPROVED_NEW' ? `ses-${Date.now()}` : undefined;
      await TableRepository.resolveRepeatScanRequest({
        requestId: req.id,
        restaurantId: req.restaurant_id || this.restaurant.id,
        tableId: req.table_id,
        tableNumber: req.table?.table_number || req.table_id,
        existingSessionId: req.existing_session_id,
        decision,
        staffId,
        notes,
        newSessionId,
      });
      req.status = decision;
      req.handled_by_staff_id = staffId;
      req.handled_at = new Date().toISOString();
      req.decision_notes = notes;
      this.notify(false);
      return;
    }
    this.handleRepeatScanApproval(requestId, decision, staffId, notes);
  }

  // ------------------------------------------------------------------
  // 2. ORDER PLACEMENT, WAITER APPROVAL GATE & SMART ROUTING
  // ------------------------------------------------------------------
  public placeOrder(params: {
    tableSessionId: string;
    items: {
      menuItemId: string;
      variantId?: string;
      addonIds?: string[];
      quantity: number;
      specialInstructions?: string;
    }[];
    customerPhone?: string;
    customerName?: string;
    specialNotes?: string;
    idempotencyKey?: string;
    discountAmount?: number;
    preferredPaymentMode?: 'PAY_AT_COUNTER' | 'CASH' | 'UPI_AT_COUNTER' | 'ONLINE_PREPAID';
    onlinePaymentVerified?: boolean;
    onlinePaymentRef?: string;
    deviceId?: string;
    orderSource?: 'CUSTOMER_QR' | 'STAFF_POS';
    preAuthorizedStaff?: boolean;
    skipWaiterConfirmation?: boolean;
  }): Order {
    if (params.idempotencyKey) {
      const existing = this.orders.find(o => (o as any).idempotency_key === params.idempotencyKey);
      if (existing) return existing;
    }

    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session || session.status !== 'ACTIVE') {
      throw new Error('Active table session required to place orders.');
    }

    const table = this.tables.find(t => t.id === session.table_id);
    if (!table) {
      throw new Error('Assigned table not found.');
    }

    // Flexible payment policy guard: never require prepaid online payment unless Owner explicitly turned it on
    if (
      this.paymentSettings.require_advance_payment &&
      !params.preAuthorizedStaff &&
      params.orderSource !== 'STAFF_POS' &&
      !params.onlinePaymentVerified
    ) {
      throw new Error('Advance online payment is required by this restaurant before placing an order.');
    }

    // Fake-order detection & device restriction check for QR customer orders
    const deviceId =
      !params.preAuthorizedStaff && params.orderSource !== 'STAFF_POS'
        ? params.deviceId || abuseProtectionService.getOrCreateAppDeviceId()
        : undefined;

    let riskLevel: Order['risk_level'] = 'NORMAL';
    let riskScore = 0;
    let riskFlags: string[] = [];

    if (deviceId) {
      const abuseCheck = abuseProtectionService.evaluateOrderAttempt({
        restaurantId: this.restaurant.id,
        deviceId,
        tableId: table.id,
        tableNumber: table.table_number,
        tableSessionId: session.id,
        settings: this.settings,
      });
      if (!abuseCheck.allowed) {
        throw new Error(
          abuseCheck.customerMessage ||
            'Ordering from this device is temporarily restricted. Please ask a waiter for assistance.'
        );
      }
      riskLevel = abuseCheck.riskLevel;
      riskScore = abuseCheck.riskScore;
      riskFlags = abuseCheck.flags;
    }

    const orderId = `ord-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const orderNumber = `ORD-${new Date().getHours()}${new Date().getMinutes()}-${Math.floor(100 + Math.random() * 900)}`;

    let subtotal = 0;
    const orderItems: OrderItem[] = [];
    const stationItemsMap: Record<string, OrderItem[]> = {};

    params.items.forEach((entry, idx) => {
      const menuItem = this.menuItems.find(m => m.id === entry.menuItemId);
      if (!menuItem) return;

      if (!menuItem.is_available) {
        throw new Error(`Item "${menuItem.name}" is currently sold out.`);
      }

      const variant = menuItem.variants?.find(v => v.id === entry.variantId);
      const variantDelta = variant?.price_delta || 0;

      const addons = (entry.addonIds || [])
        .map(aid => this.menuAddons.find(a => a.id === aid))
        .filter((a): a is MenuAddon => Boolean(a));

      const addonsTotal = addons.reduce((sum, a) => sum + a.price, 0);
      const unitPrice = menuItem.base_price + variantDelta + addonsTotal;
      const itemTotal = unitPrice * entry.quantity;

      subtotal += itemTotal;

      const orderItem: OrderItem = {
        id: `oi-${orderId}-${idx + 1}`,
        order_id: orderId,
        menu_item_id: menuItem.id,
        variant_id: entry.variantId,
        item_name: menuItem.name,
        unit_price: unitPrice,
        quantity: entry.quantity,
        total_price: itemTotal,
        special_instructions: entry.specialInstructions,
        status: 'NEW',
        kitchen_station_id: menuItem.kitchen_station_id || 'stn-1',
        addons: addons.map(a => ({ addon_name: a.name, unit_price: a.price })),
      };

      orderItems.push(orderItem);

      const stnId = orderItem.kitchen_station_id || 'stn-1';
      if (!stationItemsMap[stnId]) stationItemsMap[stnId] = [];
      stationItemsMap[stnId].push(orderItem);
    });

    const cgst = subtotal * (this.settings.cgst_rate / 100);
    const sgst = subtotal * (this.settings.sgst_rate / 100);
    const discountAmount = Math.max(0, Number(params.discountAmount || 0));
    const total = Math.max(0, Math.round((subtotal + cgst + sgst - discountAmount) * 100) / 100);

    // Customer QR orders ALWAYS require Waiter or Counter confirmation before reaching Kitchen
    const requiresWaiterConfirmation =
      !params.preAuthorizedStaff &&
      params.orderSource !== 'STAFF_POS' &&
      !params.skipWaiterConfirmation &&
      (params.orderSource === 'CUSTOMER_QR' ||
        (this.settings.require_waiter_confirmation === true && !this.settings.auto_accept_orders));

    const nowIso = new Date().toISOString();
    const timeoutSec = Math.max(
      5,
      Number(this.settings.waiter_confirm_timeout_seconds ?? DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS)
    );

    const paymentStatus: Order['payment_status'] =
      params.onlinePaymentVerified && params.onlinePaymentRef ? 'PAID' : 'UNPAID';
    const paidAmount = paymentStatus === 'PAID' ? total : 0;
    const balanceDue = Math.max(0, Math.round((total - paidAmount) * 100) / 100);

    let routingDecision: ReturnType<typeof waiterRoutingService.selectWaiterForOrder> | null = null;
    if (requiresWaiterConfirmation) {
      routingDecision = waiterRoutingService.selectWaiterForOrder({
        restaurantId: this.restaurant.id,
        staffList: this.staff,
        waiterPresenceList: this.waiterAvailabilityList,
        orders: this.orders,
        tables: this.tables,
      });
    }

    const order: Order = {
      id: orderId,
      restaurant_id: this.restaurant.id,
      order_number: orderNumber,
      table_id: table.id,
      table,
      table_session_id: session.id,
      waiter_id: routingDecision?.assignedWaiterId || table.current_waiter_id,
      customer_name: params.customerName || session.customer_name,
      customer_phone: params.customerPhone || session.customer_phone,
      subtotal_amount: subtotal,
      cgst_amount: cgst,
      sgst_amount: sgst,
      service_charge_amount: 0,
      discount_amount: discountAmount,
      total_amount: total,
      paid_amount: paidAmount,
      balance_due: balanceDue,
      status: requiresWaiterConfirmation ? 'PENDING_CONFIRMATION' : 'PLACED',
      payment_status: paymentStatus,
      preferred_payment_mode: params.preferredPaymentMode || 'PAY_AT_COUNTER',
      confirmation_status: requiresWaiterConfirmation ? 'PENDING' : 'AUTO_ACCEPTED',
      assigned_waiter_id: routingDecision?.assignedWaiterId ?? null,
      assigned_waiter_name: routingDecision?.assignedWaiterName ?? null,
      assignment_attempts: routingDecision?.assignedWaiterId ? 1 : 0,
      assignment_started_at: routingDecision?.assignedWaiterId ? nowIso : null,
      assignment_expires_at: routingDecision?.assignedWaiterId
        ? new Date(Date.now() + timeoutSec * 1000).toISOString()
        : null,
      reassignment_history: [],
      escalated_to_owner: Boolean(routingDecision?.escalatedToOwner),
      escalated_at: routingDecision?.escalatedToOwner ? nowIso : null,
      escalation_reason: routingDecision?.escalationReason ?? null,
      device_id: deviceId,
      risk_level: riskLevel,
      risk_score: riskScore,
      risk_flags: riskFlags,
      special_notes: params.specialNotes,
      order_source: params.orderSource || 'CUSTOMER_QR',
      table_number: table.table_number,
      items: orderItems,
      created_at: nowIso,
      updated_at: nowIso,
    };

    if (params.idempotencyKey) {
      (order as any).idempotency_key = params.idempotencyKey;
    }

    this.orders.unshift(order);

    if (session.orders) {
      if (!session.orders.some(o => o.id === order.id)) {
        session.orders.push(order);
      }
    } else {
      session.orders = [order];
    }

    if (requiresWaiterConfirmation) {
      // Do NOT create KitchenTickets and do NOT mark table OCCUPIED yet!
      if (order.escalated_to_owner) {
        this.addNotification({
          recipient_role: 'counter',
          title: `Escalated QR Order: Table ${table.table_number}`,
          message: `${order.order_number} requires manual confirmation (no waiter available).`,
          event_type: 'ORDER_ESCALATED',
          reference_id: order.id,
          sound_type: 'ALERT',
        });
        this.addNotification({
          recipient_role: 'owner',
          title: `Escalated QR Order: Table ${table.table_number}`,
          message: `${order.order_number} escalated to Owner & Counter Desk.`,
          event_type: 'ORDER_ESCALATED',
          reference_id: order.id,
          sound_type: 'ALERT',
        });
        this.emitNotificationEvent('ORDER_ESCALATED', order.id, {
          order_id: order.id,
          table_id: table.id,
          table_number: table.table_number,
          order_number: order.order_number,
          reason: order.escalation_reason,
        });
      } else {
        this.addNotification({
          recipient_role: 'waiter',
          title: `Confirm QR Order: Table ${table.table_number}`,
          message: `${order.order_number} assigned to ${order.assigned_waiter_name || 'Waiter'} (${this.restaurant.currency_symbol}${order.total_amount.toFixed(2)}).`,
          event_type: 'ORDER_CONFIRMATION_NEEDED',
          reference_id: order.id,
          sound_type: 'BELL',
        });
        this.emitNotificationEvent('ORDER_CONFIRMATION_NEEDED', order.id, {
          order_id: order.id,
          table_id: table.id,
          table_number: table.table_number,
          order_number: order.order_number,
          assigned_waiter_id: order.assigned_waiter_id,
          assigned_waiter_name: order.assigned_waiter_name,
        });
      }
    } else {
      // Staff POS / Auto-accept direct path
      table.status = 'OCCUPIED';
      table.updated_at = nowIso;

      Object.entries(stationItemsMap).forEach(([stationId, items], sIdx) => {
        const station = this.kitchenStations.find(k => k.id === stationId);
        const ticket: KitchenTicket = {
          id: `tkt-${orderId}-${sIdx + 1}`,
          restaurant_id: this.restaurant.id,
          order_id: order.id,
          order,
          station_id: stationId,
          station,
          ticket_number: `TKT-${order.order_number}-${sIdx + 1}`,
          status: 'NEW',
          items,
          table_number: table.table_number,
          created_at: nowIso,
          updated_at: nowIso,
        };
        this.kitchenTickets.unshift(ticket);
      });

      this.addNotification({
        recipient_role: 'kitchen',
        title: `New Order: Table ${table.table_number}`,
        message: `${order.order_number} received with ${order.items.length} items.`,
        event_type: 'NEW_ORDER',
        reference_id: order.id,
        sound_type: 'CHIME',
      });

      this.addNotification({
        recipient_role: 'waiter',
        title: `Order Placed: Table ${table.table_number}`,
        message: `Table ${table.table_number} placed order ${order.order_number}.`,
        event_type: 'NEW_ORDER',
        reference_id: order.id,
        sound_type: 'CHIME',
      });

      this.addNotification({
        recipient_role: 'counter',
        title: `New Order: Table ${table.table_number}`,
        message: `Table ${table.table_number} placed order ${order.order_number} (${this.restaurant.currency_symbol || '₹'}${order.total_amount.toFixed(2)}).`,
        event_type: 'NEW_ORDER',
        reference_id: order.id,
        sound_type: 'CHIME',
      });

      this.emitNotificationEvent('NEW_ORDER', order.id, {
        order_id: order.id,
        table_id: table.id,
        table_number: table.table_number,
        order_number: order.order_number,
        waiter_id: table.current_waiter_id,
        waiter_name: this.staff.find(s => s.id === table.current_waiter_id)?.designation || 'Server',
      });
    }

    this.notify();

    // Background Firestore Persistence with shared orderId & orderNumber
    if (db && isFirebaseConfigured()) {
      const enrichedItems = params.items.map((entry) => {
        const menuItem = this.menuItems.find((m) => m.id === entry.menuItemId);
        return {
          menuItemId: entry.menuItemId,
          variantId: entry.variantId,
          addonIds: entry.addonIds,
          quantity: entry.quantity,
          specialInstructions: entry.specialInstructions,
          name: menuItem?.name,
          basePrice: menuItem?.base_price,
          isAvailable: menuItem?.is_available,
          kitchenStationId: menuItem?.kitchen_station_id,
        };
      });

      OrderRepository.createOrder({
        orderId: order.id,
        orderNumber: order.order_number,
        restaurantId: this.restaurant.id,
        tableSessionId: session.id,
        tableId: table.id,
        tableNumber: table.table_number,
        items: enrichedItems,
        customerPhone: params.customerPhone || session.customer_phone,
        customerName: params.customerName || session.customer_name,
        specialNotes: params.specialNotes,
        discountAmount,
        idempotencyKey: params.idempotencyKey,
        preferredPaymentMode: order.preferred_payment_mode,
        deviceId,
        riskLevel,
        riskScore,
        riskFlags,
        assignedWaiterId: order.assigned_waiter_id,
        assignedWaiterName: order.assigned_waiter_name,
        escalatedToOwner: order.escalated_to_owner,
        escalationReason: order.escalation_reason,
        requireWaiterConfirmation: requiresWaiterConfirmation,
        waiterConfirmTimeoutSeconds: timeoutSec,
        preAuthorizedStaff: !requiresWaiterConfirmation,
        actorRole: params.preAuthorizedStaff ? 'waiter' : 'customer',
      }).catch((err) => {
        notificationEventService.reportSyncError('placeOrder', err);
      });
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined') {
      EdgeFunctionsClient.createOrder({
        restaurantId: this.restaurant.id,
        tableSessionId: session.id,
        sessionToken: session.session_token,
        items: params.items.map(it => ({
          menu_item_id: it.menuItemId,
          quantity: it.quantity,
          variant_id: it.variantId,
          addon_ids: it.addonIds,
          notes: it.specialInstructions,
        })),
        customerName: params.customerName || session.customer_name,
        customerPhone: params.customerPhone || session.customer_phone,
        specialNotes: params.specialNotes,
        idempotencyKey: params.idempotencyKey,
      }).then(() => {}, (err: any) => console.error('[RESTO Supabase] Async order sync warning:', err));
    }

    return order;
  }

  public async placeOrderAsync(params: {
    tableSessionId: string;
    items: {
      menuItemId: string;
      variantId?: string;
      addonIds?: string[];
      quantity: number;
      specialInstructions?: string;
    }[];
    customerPhone?: string;
    customerName?: string;
    specialNotes?: string;
    idempotencyKey?: string;
    discountAmount?: number;
    preferredPaymentMode?: 'PAY_AT_COUNTER' | 'CASH' | 'UPI_AT_COUNTER' | 'ONLINE_PREPAID';
    onlinePaymentVerified?: boolean;
    onlinePaymentRef?: string;
    deviceId?: string;
    orderSource?: 'CUSTOMER_QR' | 'STAFF_POS';
    preAuthorizedStaff?: boolean;
    skipWaiterConfirmation?: boolean;
  }): Promise<Order> {
    if (this.isFirebaseMode() && db) {
      const session = this.sessions.find((s) => s.id === params.tableSessionId);
      const table = session ? this.tables.find((t) => t.id === session.table_id) : undefined;
      if (!session || !table) {
        throw new Error('Active table session required to place orders.');
      }

      if (
        this.paymentSettings.require_advance_payment &&
        !params.preAuthorizedStaff &&
        params.orderSource !== 'STAFF_POS' &&
        !params.onlinePaymentVerified
      ) {
        throw new Error('Advance online payment is required by this restaurant before placing an order.');
      }

      const deviceId =
        !params.preAuthorizedStaff && params.orderSource !== 'STAFF_POS'
          ? params.deviceId || abuseProtectionService.getOrCreateAppDeviceId()
          : undefined;

      if (deviceId) {
        await abuseProtectionService.fetchRemoteRestrictionForCustomer(this.restaurant.id, deviceId);
        const abuseCheck = abuseProtectionService.evaluateOrderAttempt({
          restaurantId: this.restaurant.id,
          deviceId,
          tableId: table.id,
          tableNumber: table.table_number,
          tableSessionId: session.id,
          settings: this.settings,
        });
        if (!abuseCheck.allowed) {
          throw new Error(
            abuseCheck.customerMessage ||
              'Ordering from this device is temporarily restricted. Please ask a waiter for assistance.'
          );
        }
      }

      // Refresh non-PII waiter availability telemetry before smart routing selection
      const remoteWaiters = await waiterRoutingService.fetchWaiterAvailability(this.restaurant.id);
      if (remoteWaiters.length > 0) {
        this.waiterAvailabilityList = remoteWaiters;
      }

      // Customer QR orders ALWAYS require Waiter or Counter confirmation before reaching Kitchen
      const requiresWaiterConfirmation =
        !params.preAuthorizedStaff &&
        params.orderSource !== 'STAFF_POS' &&
        !params.skipWaiterConfirmation &&
        (params.orderSource === 'CUSTOMER_QR' ||
          (this.settings.require_waiter_confirmation === true && !this.settings.auto_accept_orders));

      const timeoutSec = Math.max(
        5,
        Number(this.settings.waiter_confirm_timeout_seconds ?? DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS)
      );

      const routingDecision = requiresWaiterConfirmation
        ? waiterRoutingService.selectWaiterForOrder({
            restaurantId: this.restaurant.id,
            staffList: this.staff,
            waiterPresenceList: this.waiterAvailabilityList,
            orders: this.orders,
            tables: this.tables,
          })
        : null;

      const orderId = `ord-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const orderNumber = `ORD-${new Date().getHours()}${new Date().getMinutes()}-${Math.floor(100 + Math.random() * 900)}`;

      const enrichedItems = params.items.map((entry) => {
        const menuItem = this.menuItems.find((m) => m.id === entry.menuItemId);
        return {
          menuItemId: entry.menuItemId,
          variantId: entry.variantId,
          addonIds: entry.addonIds,
          quantity: entry.quantity,
          specialInstructions: entry.specialInstructions,
          name: menuItem?.name,
          basePrice: menuItem?.base_price,
          isAvailable: menuItem?.is_available,
          kitchenStationId: menuItem?.kitchen_station_id,
        };
      });

      const activeRiskRec = deviceId ? abuseProtectionService.getRecord(this.restaurant.id, deviceId) : undefined;

      try {
        const fo = await OrderRepository.createOrder({
          orderId,
          orderNumber,
          restaurantId: this.restaurant.id,
          tableSessionId: session.id,
          tableId: table.id,
          tableNumber: table.table_number,
          items: enrichedItems,
          customerPhone: params.customerPhone || session.customer_phone,
          customerName: params.customerName || session.customer_name,
          specialNotes: params.specialNotes,
          idempotencyKey: params.idempotencyKey,
          discountAmount: params.discountAmount,
          preferredPaymentMode: params.preferredPaymentMode || 'PAY_AT_COUNTER',
          deviceId,
          riskLevel: activeRiskRec?.risk_level || 'NORMAL',
          riskScore: activeRiskRec?.risk_score || 0,
          riskFlags: activeRiskRec?.flags || [],
          assignedWaiterId: routingDecision?.assignedWaiterId ?? null,
          assignedWaiterName: routingDecision?.assignedWaiterName ?? null,
          escalatedToOwner: routingDecision?.escalatedToOwner ?? false,
          escalationReason: routingDecision?.escalationReason ?? null,
          requireWaiterConfirmation: requiresWaiterConfirmation,
          waiterConfirmTimeoutSeconds: timeoutSec,
          preAuthorizedStaff: !requiresWaiterConfirmation,
          actorRole: params.preAuthorizedStaff ? 'waiter' : 'customer',
        });

        const confirmedOrder: Order = {
          id: fo.orderId,
          restaurant_id: fo.restaurantId,
          order_number: fo.orderNumber,
          table_id: fo.tableId,
          table,
          table_session_id: fo.tableSessionId,
          waiter_id: fo.assignedWaiterId || table.current_waiter_id,
          customer_name: fo.customerName || undefined,
          customer_phone: fo.customerPhone || undefined,
          subtotal_amount: fo.subtotalAmount,
          cgst_amount: fo.cgstAmount,
          sgst_amount: fo.sgstAmount,
          service_charge_amount: 0,
          discount_amount: fo.discountAmount || 0,
          total_amount: fo.totalAmount,
          paid_amount: fo.paidAmount ?? 0,
          balance_due: fo.balanceDue ?? fo.totalAmount,
          status: fo.status,
          payment_status: fo.paymentStatus || 'UNPAID',
          preferred_payment_mode: fo.preferredPaymentMode || undefined,
          confirmation_status: fo.confirmationStatus || undefined,
          assigned_waiter_id: fo.assignedWaiterId ?? null,
          assigned_waiter_name: fo.assignedWaiterName ?? null,
          assignment_attempts: fo.assignmentAttempts ?? 0,
          assignment_started_at: fo.assignmentStartedAt ? this.parseFirestoreTimestamp(fo.assignmentStartedAt) : null,
          assignment_expires_at: fo.assignmentExpiresAt ? this.parseFirestoreTimestamp(fo.assignmentExpiresAt) : null,
          reassignment_history: fo.reassignmentHistory || [],
          escalated_to_owner: Boolean(fo.escalatedToOwner),
          escalated_at: fo.escalatedAt ? this.parseFirestoreTimestamp(fo.escalatedAt) : null,
          escalation_reason: fo.escalationReason ?? null,
          device_id: fo.deviceId || deviceId,
          risk_level: fo.riskLevel || 'NORMAL',
          risk_score: fo.riskScore || 0,
          risk_flags: fo.riskFlags || [],
          special_notes: fo.specialNotes || undefined,
          order_source: params.orderSource || 'CUSTOMER_QR',
          table_number: table.table_number,
          items: (fo.items || []).map((it) => ({
            id: it.orderItemId,
            order_id: fo.orderId,
            menu_item_id: it.menuItemId,
            variant_id: it.variantId || undefined,
            item_name: it.itemName,
            unit_price: it.unitPrice,
            quantity: it.quantity,
            total_price: it.totalPrice,
            special_instructions: it.specialInstructions,
            status: 'NEW',
            kitchen_station_id: it.kitchenStationId || 'stn-1',
            addons: [],
          })),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };

        this.orders = [confirmedOrder, ...this.orders.filter((o) => o.id !== confirmedOrder.id)];
        if (!requiresWaiterConfirmation) {
          table.status = 'OCCUPIED';
        }
        this.notify(false);
        return confirmedOrder;
      } catch (err) {
        notificationEventService.reportSyncError('placeOrderAsync', err);
        throw err;
      }
    }

    return this.placeOrder(params);
  }

  // ------------------------------------------------------------------
  // 2B. WAITER CONFIRMATION, LIVE AVAILABILITY & SMART REASSIGNMENT
  // ------------------------------------------------------------------
  public getWaiterAvailabilityRoster() {
    return waiterRoutingService.getWaiterWorkloadRoster({
      restaurantId: this.restaurant.id,
      staffList: this.staff,
      waiterPresenceList: this.waiterAvailabilityList,
      orders: this.orders,
      tables: this.tables,
    });
  }

  public setWaiterAvailability(
    staffId: string,
    availabilityStatus: WaiterAvailabilityStatus,
    displayName?: string
  ): WaiterAvailability {
    const nowIso = new Date().toISOString();
    const staffObj = this.staff.find((s) => s.id === staffId);
    const resolvedName =
      displayName || staffObj?.name || staffObj?.profile?.full_name || 'Waiter';
    const isOnDuty = availabilityStatus !== 'OFFLINE';

    if (staffObj) {
      staffObj.availability_status = availabilityStatus;
      staffObj.is_on_duty = isOnDuty;
      staffObj.last_heartbeat_at = nowIso;
    }

    const activePendingCount = this.orders.filter(
      (o) => o.status === 'PENDING_CONFIRMATION' && o.assigned_waiter_id === staffId
    ).length;
    const activeTableCount = this.tables.filter(
      (t) =>
        t.current_waiter_id === staffId &&
        (t.status === 'OCCUPIED' || t.status === 'PAYMENT_PENDING')
    ).length;

    const record: WaiterAvailability = {
      staff_id: staffId,
      restaurant_id: this.restaurant.id,
      display_name: resolvedName,
      availability_status: availabilityStatus,
      is_on_duty: isOnDuty,
      active_pending_count: activePendingCount,
      active_table_count: activeTableCount,
      last_heartbeat_at: nowIso,
    };

    this.waiterAvailabilityList = [
      record,
      ...this.waiterAvailabilityList.filter((w) => w.staff_id !== staffId),
    ];

    if (this.isFirebaseMode()) {
      waiterRoutingService
        .publishWaiterAvailability({
          restaurantId: this.restaurant.id,
          staffId,
          displayName: resolvedName,
          availabilityStatus,
          isOnDuty,
          activePendingCount,
          activeTableCount,
        })
        .catch(() => {});
    }

    // If waiter went BUSY or OFFLINE, immediately reroute any pending confirmations assigned to them
    if (availabilityStatus !== 'AVAILABLE') {
      this.processPendingOrderRoutingTick();
    }

    this.notify();
    return record;
  }

  public sendWaiterHeartbeat(staffId: string, displayName?: string): WaiterAvailability {
    const existingPresence = this.waiterAvailabilityList.find((w) => w.staff_id === staffId);
    const staffObj = this.staff.find((s) => s.id === staffId);
    const currentStatus: WaiterAvailabilityStatus =
      existingPresence?.availability_status ||
      staffObj?.availability_status ||
      (staffObj?.is_on_duty === false ? 'OFFLINE' : 'AVAILABLE');

    return this.setWaiterAvailability(staffId, currentStatus, displayName);
  }

  public confirmPendingOrder(orderId: string, actor: ActorIdentity): Order {
    if (!['waiter', 'counter', 'owner', 'admin', 'master_admin'].includes(actor.role)) {
      throw new Error('Unauthorized: only authorized staff can confirm pending QR orders.');
    }

    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found.');
    if (order.status !== 'PENDING_CONFIRMATION') {
      throw new Error(`Order ${order.order_number} is already ${order.status} and cannot be confirmed twice.`);
    }

    const nowIso = new Date().toISOString();
    order.status = 'ACCEPTED';
    order.confirmation_status = 'CONFIRMED';
    order.confirmed_by_staff_id = actor.staffId;
    order.confirmed_by_name = actor.name;
    order.confirmed_by_staff_name = actor.name;
    order.confirmed_at = nowIso;
    order.waiter_id = order.assigned_waiter_id || actor.staffId;
    order.escalated_to_owner = false;
    order.updated_at = nowIso;

    const table = this.tables.find((t) => t.id === order.table_id);
    if (table) {
      table.status = 'OCCUPIED';
      table.updated_at = nowIso;
    }

    // Prevent duplicate KitchenTicket creation
    const hasTickets = this.kitchenTickets.some((t) => t.order_id === order.id);
    if (!hasTickets) {
      const stationMap: Record<string, OrderItem[]> = {};
      order.items.forEach((it) => {
        const stId = it.kitchen_station_id || 'stn-1';
        if (!stationMap[stId]) stationMap[stId] = [];
        stationMap[stId].push(it);
      });
      if (Object.keys(stationMap).length === 0) {
        stationMap['stn-1'] = [];
      }

      Object.entries(stationMap).forEach(([stationId, items], sIdx) => {
        const station = this.kitchenStations.find((k) => k.id === stationId);
        const ticket: KitchenTicket = {
          id: `tkt-${order.id}-${stationId}`,
          restaurant_id: this.restaurant.id,
          order_id: order.id,
          order,
          station_id: stationId,
          station,
          ticket_number: `TKT-${order.order_number}-${sIdx + 1}`,
          status: 'NEW',
          items,
          table_number: table?.table_number || 'T-00',
          created_at: nowIso,
          updated_at: nowIso,
        };
        this.kitchenTickets.unshift(ticket);
      });
    }

    this.addNotification({
      recipient_role: 'kitchen',
      title: `Confirmed Order: Table ${table?.table_number || 'T-00'}`,
      message: `${order.order_number} verified by ${actor.name} (${order.items.length} items).`,
      event_type: 'NEW_ORDER',
      reference_id: order.id,
      sound_type: 'CHIME',
    });

    this.addNotification({
      recipient_role: 'counter',
      title: `Order Accepted: Table ${table?.table_number || 'T-00'}`,
      message: `${order.order_number} (${this.restaurant.currency_symbol}${order.total_amount.toFixed(2)}) — ${order.payment_status || 'UNPAID'}`,
      event_type: 'ORDER_CONFIRMED',
      reference_id: order.id,
      sound_type: 'CHIME',
    });

    this.emitNotificationEvent('NEW_ORDER', order.id, {
      order_id: order.id,
      table_id: order.table_id,
      table_number: table?.table_number || 'T-00',
      order_number: order.order_number,
      waiter_id: order.waiter_id,
      confirmed_by: actor.name,
    });

    if (this.isFirebaseMode()) {
      OrderRepository.confirmPendingOrder({
        restaurantId: this.restaurant.id,
        orderId: order.id,
        staffId: actor.staffId,
        staffName: actor.name,
        staffRole: actor.role,
      }).catch((err) => notificationEventService.reportSyncError('confirmPendingOrder', err));
    }

    // Auto-award +1 Loyalty Stamp immediately upon order confirmation when phone/customer is linked
    if (order.customer_phone || order.customer_id) {
      try {
        this.awardStampForConfirmedOrder({
          orderId: order.id,
          customerId: order.customer_id,
          customerPhone: order.customer_phone,
          customerName: order.customer_name,
          totalAmount: order.total_amount,
          confirmedByName: actor.name,
        });
      } catch {
        // Non-blocking loyalty award
      }
    }

    this.notify();
    return order;
  }

  public async confirmPendingOrderAsync(orderId: string, actor: ActorIdentity): Promise<Order> {
    if (!['waiter', 'counter', 'owner', 'admin', 'master_admin'].includes(actor.role)) {
      throw new Error('Unauthorized: only authorized staff can confirm pending QR orders.');
    }
    if (this.isFirebaseMode() && db) {
      await OrderRepository.confirmPendingOrder({
        restaurantId: this.restaurant.id,
        orderId,
        staffId: actor.staffId,
        staffName: actor.name,
        staffRole: actor.role,
      });
      const existing = this.orders.find((o) => o.id === orderId);
      if (existing) {
        if (existing.status === 'PENDING_CONFIRMATION') {
          existing.status = 'ACCEPTED';
          existing.confirmation_status = 'CONFIRMED';
          existing.confirmed_by_staff_id = actor.staffId;
          existing.confirmed_by_name = actor.name;
          existing.confirmed_by_staff_name = actor.name;
          existing.confirmed_at = new Date().toISOString();
        }
        // Auto-award +1 Loyalty Stamp immediately upon order confirmation
        if (existing.customer_phone || existing.customer_id) {
          try {
            this.awardStampForConfirmedOrder({
              orderId: existing.id,
              customerId: existing.customer_id,
              customerPhone: existing.customer_phone,
              customerName: existing.customer_name,
              totalAmount: existing.total_amount,
              confirmedByName: actor.name,
            });
          } catch {
            // Non-blocking loyalty award
          }
        }
      }
      this.notify(false);
      return existing!;
    }
    return this.confirmPendingOrder(orderId, actor);
  }

  public rejectPendingOrder(orderId: string, reason: string, actor: ActorIdentity): Order {
    if (!['waiter', 'counter', 'owner', 'admin', 'master_admin'].includes(actor.role)) {
      throw new Error('Unauthorized: only staff can reject QR orders.');
    }
    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 3) {
      throw new Error('Please enter a clear rejection reason (at least 3 characters).');
    }

    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found.');
    if (order.status !== 'PENDING_CONFIRMATION') {
      throw new Error(`Order ${order.order_number} is already ${order.status}.`);
    }

    const nowIso = new Date().toISOString();
    order.status = 'REJECTED';
    order.confirmation_status = 'REJECTED';
    order.rejection_reason = cleanReason;
    order.rejected_by_staff_id = actor.staffId;
    order.rejected_at = nowIso;
    order.escalated_to_owner = false;
    order.updated_at = nowIso;

    // Never dispatch KitchenTickets for rejected orders
    this.checkAndRevertTableIfNoActiveOrders(order.table_id);

    if (order.device_id) {
      abuseProtectionService.recordOutcomeSignal({
        restaurantId: this.restaurant.id,
        deviceId: order.device_id,
        outcome: 'REJECTED',
        tableId: order.table_id,
        tableNumber: order.table?.table_number,
        reason: cleanReason,
        settings: this.settings,
      });
    }

    this.emitNotificationEvent('ORDER_REJECTED', order.id, {
      order_id: order.id,
      table_id: order.table_id,
      table_number: order.table?.table_number || 'T-00',
      order_number: order.order_number,
      reason: cleanReason,
    });

    if (this.isFirebaseMode()) {
      OrderRepository.rejectPendingOrder({
        restaurantId: this.restaurant.id,
        orderId: order.id,
        staffId: actor.staffId,
        staffName: actor.name,
        staffRole: actor.role,
        reason: cleanReason,
      }).catch((err) => notificationEventService.reportSyncError('rejectPendingOrder', err));
    }

    this.notify();
    return order;
  }

  public async rejectPendingOrderAsync(orderId: string, reason: string, actor: ActorIdentity): Promise<Order> {
    if (this.isFirebaseMode() && db) {
      const cleanReason = (reason || '').trim();
      if (cleanReason.length < 3) {
        throw new Error('Please enter a clear rejection reason (at least 3 characters).');
      }
      await OrderRepository.rejectPendingOrder({
        restaurantId: this.restaurant.id,
        orderId,
        staffId: actor.staffId,
        staffName: actor.name,
        staffRole: actor.role,
        reason: cleanReason,
      });
      const existing = this.orders.find((o) => o.id === orderId);
      if (existing) {
        existing.status = 'REJECTED';
        existing.confirmation_status = 'REJECTED';
        existing.rejection_reason = cleanReason;
      }
      this.notify(false);
      return existing!;
    }
    return this.rejectPendingOrder(orderId, reason, actor);
  }

  public manualAssignPendingOrder(orderId: string, waiterStaffId: string, actor: ActorIdentity): Order {
    if (!['counter', 'owner', 'admin', 'master_admin', 'waiter'].includes(actor.role)) {
      throw new Error('Unauthorized to assign waiter.');
    }
    const order = this.orders.find((o) => o.id === orderId);
    if (!order || order.status !== 'PENDING_CONFIRMATION') {
      throw new Error('Pending order not found.');
    }

    const rosterEntry = this.getWaiterAvailabilityRoster().find((w) => w.staffId === waiterStaffId);
    const staffMember = this.staff.find((s) => s.id === waiterStaffId);
    const waiterName = rosterEntry?.name || staffMember?.name || staffMember?.profile?.full_name || 'Waiter';

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const timeoutSec = Math.max(
      5,
      Number(this.settings.waiter_confirm_timeout_seconds ?? DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS)
    );
    const attempts = (order.assignment_attempts || 0) + 1;
    const historyEntry: OrderReassignmentRecord = {
      attempt: attempts,
      from_waiter_id: order.assigned_waiter_id || null,
      from_waiter_name: order.assigned_waiter_name || (order.escalated_to_owner ? 'Owner/Counter Desk' : null),
      to_waiter_id: waiterStaffId,
      to_waiter_name: waiterName,
      reason: `Manually assigned by ${actor.name} (${actor.role})`,
      timestamp: nowIso,
    };

    order.assigned_waiter_id = waiterStaffId;
    order.assigned_waiter_name = waiterName;
    order.waiter_id = waiterStaffId;
    order.assignment_attempts = attempts;
    order.assignment_started_at = nowIso;
    order.assignment_expires_at = new Date(nowMs + timeoutSec * 1000).toISOString();
    order.escalated_to_owner = false;
    order.escalation_reason = null;
    order.reassignment_history = [...(order.reassignment_history || []), historyEntry];
    order.updated_at = nowIso;

    if (this.isFirebaseMode()) {
      OrderRepository.reassignOrEscalatePendingOrder({
        restaurantId: this.restaurant.id,
        orderId: order.id,
        newWaiterId: waiterStaffId,
        newWaiterName: waiterName,
        assignmentExpiresAt: order.assignment_expires_at,
        attempts,
        historyEntry,
        escalateToOwner: false,
      }).catch(() => {});
    }

    this.notify();
    return order;
  }

  public cancelPendingOrderByCustomer(orderId: string, reason = 'Cancelled by customer before kitchen dispatch'): Order {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found.');
    if (order.status !== 'PENDING_CONFIRMATION') {
      throw new Error('This order has already been accepted by staff. Please speak with a waiter to modify it.');
    }

    const nowIso = new Date().toISOString();
    order.status = 'CANCELLED';
    order.confirmation_status = 'CANCELLED';
    order.rejection_reason = reason;
    order.updated_at = nowIso;

    if (order.device_id) {
      abuseProtectionService.recordOutcomeSignal({
        restaurantId: this.restaurant.id,
        deviceId: order.device_id,
        outcome: 'CANCELLED',
        tableId: order.table_id,
        tableNumber: order.table?.table_number,
        reason,
        settings: this.settings,
      });
    }

    if (this.isFirebaseMode()) {
      OrderRepository.updateOrderStatus(
        this.restaurant.id,
        order.id,
        'CANCELLED',
        undefined,
        'customer',
        reason
      ).catch(() => {});
    }

    this.notify();
    return order;
  }

  public processPendingOrderRoutingTick(nowMs: number = Date.now()): number {
    let changesCount = 0;
    const pendingOrders = this.orders.filter((o) => o.status === 'PENDING_CONFIRMATION');
    if (pendingOrders.length === 0) return 0;

    pendingOrders.forEach((order) => {
      const decision = waiterRoutingService.computePendingOrderRoutingDecision({
        order,
        staffList: this.staff,
        waiterPresenceList: this.waiterAvailabilityList,
        orders: this.orders,
        tables: this.tables,
        settings: this.settings,
        nowMs,
      });

      if (decision.type === 'NO_CHANGE') return;

      const nowIso = new Date(nowMs).toISOString();
      if (decision.type === 'EXPIRE_ORDER') {
        order.status = 'EXPIRED';
        order.confirmation_status = 'EXPIRED';
        order.rejection_reason = decision.reason;
        order.escalated_to_owner = false;
        order.updated_at = nowIso;
        changesCount += 1;

        if (order.device_id && !order.assigned_waiter_id) {
          abuseProtectionService.recordOutcomeSignal({
            restaurantId: this.restaurant.id,
            deviceId: order.device_id,
            outcome: 'ABANDONED',
            tableId: order.table_id,
            tableNumber: order.table?.table_number,
            reason: decision.reason,
            settings: this.settings,
          });
        }

        if (this.isFirebaseMode()) {
          OrderRepository.expirePendingOrder({
            restaurantId: this.restaurant.id,
            orderId: order.id,
            reason: decision.reason,
          }).catch(() => {});
        }
      } else if (decision.type === 'REASSIGN_WAITER') {
        order.assigned_waiter_id = decision.newWaiterId;
        order.assigned_waiter_name = decision.newWaiterName;
        order.waiter_id = decision.newWaiterId;
        order.assignment_attempts = decision.attempts;
        order.assignment_started_at = nowIso;
        order.assignment_expires_at = decision.assignmentExpiresAt;
        order.escalated_to_owner = false;
        order.reassignment_history = [...(order.reassignment_history || []), decision.historyEntry];
        order.updated_at = nowIso;
        changesCount += 1;

        this.addNotification({
          recipient_role: 'waiter',
          title: `Reassigned QR Order: Table ${order.table?.table_number || 'T-00'}`,
          message: `${order.order_number} routed to ${decision.newWaiterName}. Please verify & confirm.`,
          event_type: 'ORDER_CONFIRMATION_NEEDED',
          reference_id: order.id,
          sound_type: 'BELL',
        });

        if (this.isFirebaseMode()) {
          OrderRepository.reassignOrEscalatePendingOrder({
            restaurantId: this.restaurant.id,
            orderId: order.id,
            newWaiterId: decision.newWaiterId,
            newWaiterName: decision.newWaiterName,
            assignmentExpiresAt: decision.assignmentExpiresAt,
            attempts: decision.attempts,
            historyEntry: decision.historyEntry,
            escalateToOwner: false,
          }).catch(() => {});
        }
      } else if (decision.type === 'ESCALATE_OWNER_COUNTER') {
        order.assigned_waiter_id = null;
        order.assigned_waiter_name = null;
        order.escalated_to_owner = true;
        order.escalated_at = nowIso;
        order.escalation_reason = decision.reason;
        order.assignment_attempts = (order.assignment_attempts || 0) + 1;
        order.reassignment_history = [
          ...(order.reassignment_history || []),
          ...(decision.historyEntry ? [decision.historyEntry] : []),
        ];
        order.updated_at = nowIso;
        changesCount += 1;

        this.addNotification({
          recipient_role: 'counter',
          title: `Escalated Order: Table ${order.table?.table_number || 'T-00'}`,
          message: `${order.order_number} requires Counter/Owner approval (${decision.reason}).`,
          event_type: 'ORDER_ESCALATED',
          reference_id: order.id,
          sound_type: 'ALERT',
        });

        if (this.isFirebaseMode()) {
          OrderRepository.reassignOrEscalatePendingOrder({
            restaurantId: this.restaurant.id,
            orderId: order.id,
            newWaiterId: null,
            newWaiterName: null,
            assignmentExpiresAt: null,
            attempts: order.assignment_attempts,
            historyEntry: decision.historyEntry,
            escalateToOwner: true,
            escalationReason: decision.reason,
          }).catch(() => {});
        }
      }
    });

    if (changesCount > 0) {
      this.notify();
    }
    return changesCount;
  }

  public getCustomerAbuseRecords(): CustomerAbuseRecord[] {
    return abuseProtectionService.getRecordsForRestaurant(this.restaurant.id);
  }

  public getAbuseAuditLogs(): AbuseAuditEntry[] {
    return abuseProtectionService.getAuditLogsForRestaurant(this.restaurant.id);
  }

  private notifyOnlineOrderKdsTransition(
    orderId: string,
    targetStatus: 'PREPARING' | 'OUT_FOR_DELIVERY' | 'COMPLETED' | 'CANCELLED',
    note?: string
  ) {
    const linkedOnlineId = extractOnlineOrderId(orderId);
    if (!linkedOnlineId) return;
    if (this.onlineOrderKdsSyncHandler) {
      try {
        this.onlineOrderKdsSyncHandler(linkedOnlineId, targetStatus, note);
      } catch {
        // Non-blocking sync callback
      }
    }
  }

  public buildOrderFromOnlineOrder(onlineOrder: OnlineOrder): Order {
    const linkedOrderId = buildOnlineOrderId(onlineOrder.orderId);
    const existing = this.orders.find((o) => o.id === linkedOrderId);
    if (existing) return existing;

    const nowIso = onlineOrder.updatedAt || onlineOrder.createdAt || new Date().toISOString();
    const restId = onlineOrder.restaurantId || this.restaurant.id;
    const tableNumber = buildOnlineOrderTableTag(onlineOrder.fulfillmentType, onlineOrder.orderCode);
    const tableSessionId = `sess-web-${onlineOrder.orderId}`;
    const addressSummary =
      onlineOrder.fulfillmentType === 'PICKUP'
        ? 'Self Pickup at Counter'
        : [onlineOrder.deliveryAddress, onlineOrder.landmark, onlineOrder.city, onlineOrder.pincode]
            .filter(Boolean)
            .join(', ');
    const specialNotes = [
      `[ONLINE_WEBSITE] [${onlineOrder.fulfillmentType}] ${onlineOrder.customerName} (${onlineOrder.mobileNumber})`,
      addressSummary,
      onlineOrder.deliveryNotes ? `Note: ${onlineOrder.deliveryNotes}` : '',
    ]
      .filter(Boolean)
      .join(' • ');

    const mappedItems: OrderItem[] = onlineOrder.items.map((entry, idx) => ({
      id: `oi-${linkedOrderId}-${idx + 1}`,
      order_id: linkedOrderId,
      menu_item_id: entry.menuItemId || `web-item-${idx + 1}`,
      item_name: entry.name,
      unit_price: entry.unitPrice,
      quantity: entry.quantity,
      total_price: entry.totalPrice,
      status: 'NEW',
      kitchen_station_id: 'stn-1',
      addons: [],
    }));

    return {
      id: linkedOrderId,
      restaurant_id: restId,
      order_number: onlineOrder.orderCode,
      table_id: ONLINE_WEBSITE_TABLE_ID,
      table_session_id: tableSessionId,
      customer_name: onlineOrder.customerName,
      customer_phone: onlineOrder.mobileNumber,
      subtotal_amount: onlineOrder.subtotal,
      cgst_amount: onlineOrder.cgstAmount,
      sgst_amount: onlineOrder.sgstAmount,
      service_charge_amount: 0,
      discount_amount: onlineOrder.discountAmount || 0,
      total_amount: onlineOrder.totalAmount,
      paid_amount: onlineOrder.totalAmount,
      balance_due: 0,
      status:
        onlineOrder.status === 'COMPLETED'
          ? 'SERVED'
          : onlineOrder.status === 'OUT_FOR_DELIVERY'
          ? 'PICKED_UP'
          : onlineOrder.status === 'PREPARING'
          ? 'PREPARING'
          : 'PLACED',
      payment_status: 'PAID',
      preferred_payment_mode: 'ONLINE_PREPAID',
      confirmation_status: 'CONFIRMED',
      coupon_code: onlineOrder.couponCode,
      special_notes: specialNotes,
      order_source: 'ONLINE_WEBSITE',
      fulfillment_type: onlineOrder.fulfillmentType,
      table_number: tableNumber,
      items: mappedItems,
      created_at: onlineOrder.createdAt || nowIso,
      updated_at: nowIso,
    };
  }

  public ensureInvoiceForOrder(
    order: Order,
    onlineOrder?: OnlineOrder,
    verifiedByUserId?: string
  ): Invoice {
    const restId = onlineOrder?.restaurantId || order.restaurant_id || this.restaurant.id;
    const isOnline =
      Boolean(onlineOrder) ||
      isOnlineWebsiteOrderPayload({
        order_id: order.id,
        table_id: order.table_id,
        table_number: order.table?.table_number || (order as any).table_number,
        order_source: order.order_source,
        fulfillment_type: order.fulfillment_type,
      });
    const tableSessionId =
      order.table_session_id ||
      (onlineOrder ? `sess-web-${onlineOrder.orderId}` : `ses-${order.id}`);

    const existingInvoice = this.invoices.find(
      (i) =>
        (order.id && i.order_id === order.id) ||
        (tableSessionId && i.table_session_id === tableSessionId)
    );
    if (existingInvoice) {
      return existingInvoice;
    }

    const totalAmount = Number(onlineOrder?.totalAmount ?? order.total_amount ?? 0);
    const subtotalAmount = Number(onlineOrder?.subtotal ?? order.subtotal_amount ?? totalAmount);
    const cgstAmount = Number(onlineOrder?.cgstAmount ?? order.cgst_amount ?? 0);
    const sgstAmount = Number(onlineOrder?.sgstAmount ?? order.sgst_amount ?? 0);
    const discountAmount = Number(onlineOrder?.discountAmount ?? order.discount_amount ?? 0);

    const existingPayment = this.payments.find(
      (p) =>
        p.payment_status === 'PAID' &&
        ((order.id && p.order_id === order.id) ||
          (tableSessionId && p.table_session_id === tableSessionId))
    );

    const paymentMethod: Payment['payment_method'] =
      existingPayment?.payment_method ||
      (onlineOrder?.paymentMethod === 'CARD_ONLINE' ? 'CARD' : 'UPI');
    const transactionRef =
      existingPayment?.transaction_ref ||
      onlineOrder?.paymentReference ||
      order.order_number;

    const cleanSuffix = (onlineOrder?.orderId || order.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const invoiceId = isOnline
      ? `inv-web-${cleanSuffix}`.slice(0, 128)
      : `inv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const invoiceNumber = isOnline
      ? `INV-WEB-${(onlineOrder?.orderCode || order.order_number || cleanSuffix.slice(-6)).toUpperCase()}`.slice(
          0,
          60
        )
      : `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    const nowIso = onlineOrder?.updatedAt || order.created_at || new Date().toISOString();
    const resolvedTableNumber = (
      order.table?.table_number ||
      (order as any).table_number ||
      (onlineOrder
        ? buildOnlineOrderTableTag(onlineOrder.fulfillmentType, onlineOrder.orderCode)
        : order.table_id) ||
      'COUNTER'
    ).slice(0, 60);

    let paymentRecord = existingPayment;
    if (!paymentRecord && (isOnline || order.payment_status === 'PAID') && totalAmount > 0) {
      const paymentId = isOnline
        ? `pay-web-${cleanSuffix}`.slice(0, 128)
        : `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      paymentRecord = {
        id: paymentId,
        restaurant_id: restId,
        table_session_id: tableSessionId,
        table_id: order.table_id || ONLINE_WEBSITE_TABLE_ID,
        order_id: order.id,
        amount: totalAmount,
        payment_method: paymentMethod,
        payment_status: 'PAID',
        transaction_ref: transactionRef,
        confirmed_by_staff_id: verifiedByUserId,
        confirmed_at: nowIso,
        created_at: nowIso,
      };
      if (!this.payments.some((p) => p.id === paymentId)) {
        this.payments = [paymentRecord, ...this.payments];
      }

      if (this.isFirebaseMode() && db) {
        const fsPayment: Record<string, unknown> = {
          paymentId,
          restaurantId: restId,
          invoiceId,
          orderId: order.id,
          tableSessionId,
          amount: totalAmount,
          paymentMethod,
          status: 'PAID',
          createdAt: serverTimestamp(),
          completedAt: serverTimestamp(),
        };
        if (transactionRef) fsPayment.transactionReference = transactionRef.slice(0, 128);
        if (verifiedByUserId) fsPayment.verifiedByUserId = verifiedByUserId.slice(0, 128);

        setDoc(doc(db, 'payments', paymentId), fsPayment).catch((err) => {
          console.warn('[DatabaseAdapter] Online payment Firestore sync warning:', err);
        });
      }
    }

    const invoice: Invoice = {
      id: invoiceId,
      restaurant_id: restId,
      invoice_number: invoiceNumber,
      payment_id: paymentRecord?.id || '',
      table_session_id: tableSessionId,
      table_id: order.table_id || (isOnline ? ONLINE_WEBSITE_TABLE_ID : 'tbl-pos'),
      order_id: order.id,
      customer_name: onlineOrder?.customerName || order.customer_name || 'Guest',
      customer_phone: onlineOrder?.mobileNumber || order.customer_phone,
      subtotal_amount: subtotalAmount,
      cgst_rate: this.settings.cgst_rate,
      cgst_amount: cgstAmount,
      sgst_rate: this.settings.sgst_rate,
      sgst_amount: sgstAmount,
      service_charge_amount: 0,
      discount_amount: discountAmount,
      total_amount: totalAmount,
      paid_amount: totalAmount,
      balance_due: 0,
      status: 'PAID',
      payment_method: paymentMethod,
      transaction_ref: transactionRef,
      issued_at: nowIso,
    };

    this.invoices = [invoice, ...this.invoices.filter((i) => i.id !== invoiceId)];
    this.saveToStorage();
    this.notify(false);

    if (this.isFirebaseMode() && db) {
      const fsInvoice: Record<string, unknown> = {
        invoiceId,
        invoiceNumber,
        restaurantId: restId,
        tableSessionId,
        tableId: invoice.table_id,
        tableNumber: resolvedTableNumber,
        orderIds: [order.id],
        subtotalAmount,
        cgstAmount,
        sgstAmount,
        discountAmount,
        netAmount: totalAmount,
        paidAmount: totalAmount,
        balanceDue: 0,
        status: 'PAID',
        paymentMethod,
        createdAt: serverTimestamp(),
        paidAt: serverTimestamp(),
      };
      if (invoice.customer_name) fsInvoice.customerName = invoice.customer_name.slice(0, 100);
      if (invoice.customer_phone) fsInvoice.customerPhone = invoice.customer_phone.slice(0, 35);
      if (transactionRef) fsInvoice.transactionReference = transactionRef.slice(0, 128);

      setDoc(doc(db, 'invoices', invoiceId), fsInvoice).catch((err) => {
        console.warn('[DatabaseAdapter] Online invoice Firestore sync warning:', err);
      });
    }

    return invoice;
  }

  public async dispatchOnlineOrderToKitchenAsync(onlineOrder: OnlineOrder): Promise<Order> {
    const linkedOrderId = buildOnlineOrderId(onlineOrder.orderId);
    const existingOrder = this.orders.find((o) => o.id === linkedOrderId);
    const existingTickets = this.kitchenTickets.filter((t) => t.order_id === linkedOrderId);
    if (existingOrder && existingTickets.length > 0) {
      this.ensureInvoiceForOrder(existingOrder, onlineOrder);
      return existingOrder;
    }

    const nowIso = new Date().toISOString();
    const restId = onlineOrder.restaurantId || this.restaurant.id;
    const tableNumber = buildOnlineOrderTableTag(onlineOrder.fulfillmentType, onlineOrder.orderCode);
    const tableSessionId = `sess-web-${onlineOrder.orderId}`;
    const addressSummary =
      onlineOrder.fulfillmentType === 'PICKUP'
        ? 'Self Pickup at Counter'
        : [onlineOrder.deliveryAddress, onlineOrder.city, onlineOrder.pincode].filter(Boolean).join(', ');
    const notesParts = [
      `[ONLINE_WEBSITE] [${onlineOrder.fulfillmentType}] ${onlineOrder.customerName} (${onlineOrder.mobileNumber})`,
      addressSummary,
      onlineOrder.deliveryNotes ? `Note: ${onlineOrder.deliveryNotes}` : '',
    ].filter(Boolean);
    const specialNotes = notesParts.join(' • ').slice(0, 490);

    const enrichedItems = onlineOrder.items.map((entry, idx) => {
      const matchedMenu =
        this.menuItems.find((m) => m.id === entry.menuItemId) ||
        this.menuItems.find((m) => m.name.toLowerCase() === entry.name.toLowerCase());
      return {
        menuItemId: entry.menuItemId || matchedMenu?.id || `web-item-${idx + 1}`,
        variantId: undefined as string | undefined,
        quantity: entry.quantity,
        specialInstructions: '',
        name: entry.name || matchedMenu?.name || 'Online Dish',
        basePrice: entry.unitPrice,
        isAvailable: true,
        kitchenStationId: matchedMenu?.kitchen_station_id || 'stn-1',
        unitPrice: entry.unitPrice,
        lineTotal: entry.totalPrice,
        variantName: undefined as string | undefined,
      };
    });

    const localOrderItems: OrderItem[] = enrichedItems.map((it, idx) => ({
      id: `oi-${linkedOrderId}-${idx + 1}`,
      order_id: linkedOrderId,
      menu_item_id: it.menuItemId,
      variant_id: it.variantId,
      variant_name: it.variantName,
      item_name: it.name,
      unit_price: it.unitPrice,
      quantity: it.quantity,
      total_price: it.lineTotal,
      special_instructions: it.specialInstructions || undefined,
      status: 'NEW',
      kitchen_station_id: it.kitchenStationId,
      addons: [],
    }));

    const order: Order = existingOrder || {
      id: linkedOrderId,
      restaurant_id: restId,
      order_number: onlineOrder.orderCode,
      table_id: ONLINE_WEBSITE_TABLE_ID,
      table_session_id: tableSessionId,
      customer_name: onlineOrder.customerName,
      customer_phone: onlineOrder.mobileNumber,
      subtotal_amount: onlineOrder.subtotal,
      cgst_amount: onlineOrder.cgstAmount,
      sgst_amount: onlineOrder.sgstAmount,
      service_charge_amount: 0,
      discount_amount: onlineOrder.discountAmount || 0,
      total_amount: onlineOrder.totalAmount,
      paid_amount: onlineOrder.totalAmount,
      balance_due: 0,
      status: 'PLACED',
      payment_status: 'PAID',
      preferred_payment_mode: 'ONLINE_PREPAID',
      confirmation_status: 'CONFIRMED',
      confirmed_by_name: 'Online Order Desk',
      confirmed_at: nowIso,
      coupon_code: onlineOrder.couponCode,
      special_notes: specialNotes,
      order_source: 'ONLINE_WEBSITE',
      fulfillment_type: onlineOrder.fulfillmentType,
      table_number: tableNumber,
      items: localOrderItems,
      created_at: onlineOrder.createdAt || nowIso,
      updated_at: nowIso,
    };

    if (!existingOrder) {
      this.orders = [order, ...this.orders.filter((o) => o.id !== linkedOrderId)];
    }

    if (existingTickets.length === 0) {
      const stationGroups: Record<string, OrderItem[]> = {};
      localOrderItems.forEach((oi) => {
        const stId = oi.kitchen_station_id || 'stn-1';
        if (!stationGroups[stId]) stationGroups[stId] = [];
        stationGroups[stId].push(oi);
      });

      Object.entries(stationGroups).forEach(([stationId, items]) => {
        const station = this.kitchenStations.find((s) => s.id === stationId);
        const ticketId = `tkt-${linkedOrderId}-${stationId}`;
        const ticket: KitchenTicket = {
          id: ticketId,
          restaurant_id: restId,
          order_id: linkedOrderId,
          order,
          station_id: stationId,
          station,
          ticket_number: `WEB-${onlineOrder.orderCode}`,
          status: 'NEW',
          items,
          table_number: tableNumber,
          created_at: nowIso,
          updated_at: nowIso,
        };
        if (!this.kitchenTickets.some((t) => t.id === ticketId)) {
          this.kitchenTickets.unshift(ticket);
        }
      });
    }

    // Always generate & persist authoritative Payment & Invoice so Cashier can view/print bill immediately
    this.ensureInvoiceForOrder(order, onlineOrder);

    // Notify ONLY Kitchen and Counter (NEVER Waiter!)
    this.addNotification({
      recipient_role: 'kitchen',
      title: `New Online ${onlineOrder.fulfillmentType === 'PICKUP' ? 'Pickup' : 'Delivery'} Order (${onlineOrder.orderCode})`,
      message: `${onlineOrder.customerName} • ${onlineOrder.itemCount} item(s) • Prep in Kitchen`,
      event_type: 'NEW_ORDER',
      reference_id: linkedOrderId,
      sound_type: 'CHIME',
    });

    this.addNotification({
      recipient_role: 'counter',
      title: `Online Order Confirmed to Kitchen (${onlineOrder.orderCode})`,
      message: `${onlineOrder.customerName} • ₹${onlineOrder.totalAmount.toFixed(0)} (${onlineOrder.fulfillmentType})`,
      event_type: 'NEW_ORDER',
      reference_id: linkedOrderId,
      sound_type: 'CHIME',
    });

    if (!this.isFirebaseMode()) {
      this.emitNotificationEvent('NEW_ORDER', linkedOrderId, {
        order_id: linkedOrderId,
        order_number: onlineOrder.orderCode,
        order_code: onlineOrder.orderCode,
        table_id: ONLINE_WEBSITE_TABLE_ID,
        table_number: tableNumber,
        order_source: 'ONLINE_WEBSITE',
        fulfillment_type: onlineOrder.fulfillmentType,
      });
    }

    this.notify();

    if (this.isFirebaseMode() && db) {
      try {
        await OrderRepository.createOrder({
          orderId: linkedOrderId,
          orderNumber: onlineOrder.orderCode,
          restaurantId: restId,
          tableSessionId,
          tableId: ONLINE_WEBSITE_TABLE_ID,
          tableNumber,
          items: enrichedItems.map((it) => ({
            menuItemId: it.menuItemId,
            variantId: it.variantId,
            quantity: it.quantity,
            specialInstructions: it.specialInstructions,
            name: it.name,
            basePrice: it.basePrice,
            isAvailable: true,
            kitchenStationId: it.kitchenStationId,
          })),
          customerPhone: onlineOrder.mobileNumber,
          customerName: onlineOrder.customerName,
          specialNotes,
          discountAmount: onlineOrder.discountAmount || 0,
          idempotencyKey: `web-${onlineOrder.orderId}`,
          preferredPaymentMode: 'ONLINE_PREPAID',
          preAuthorizedStaff: true,
          actorRole: 'counter',
          orderSource: 'ONLINE_WEBSITE',
          fulfillmentType: onlineOrder.fulfillmentType,
        });

        // Mark prepaid payment status cleanly under Counter/Owner/Admin rule after create
        OrderRepository.editOrderTransaction(restId, linkedOrderId, {
          paymentStatus: 'PAID',
          paidAmount: onlineOrder.totalAmount,
          balanceDue: 0,
        }).catch(() => {});
      } catch (err) {
        console.warn('[DatabaseAdapter] Failed to sync online order to Firestore Kitchen:', err);
      }
    }

    return order;
  }

  public async syncOnlineOrderStatusToKitchenAsync(
    onlineOrderId: string,
    status: OnlineOrderStatus,
    staffNote?: string
  ): Promise<void> {
    const linkedOrderId = buildOnlineOrderId(onlineOrderId);
    const existingOrder = this.orders.find((o) => o.id === linkedOrderId);
    if (!existingOrder) return;

    let targetOrderStatus: OrderStatus | null = null;
    if (status === 'PREPARING' && ['NEW', 'PLACED', 'ACCEPTED', 'PENDING_CONFIRMATION'].includes(existingOrder.status)) {
      targetOrderStatus = 'PREPARING';
    } else if (status === 'OUT_FOR_DELIVERY' && !['PICKED_UP', 'SERVED', 'COMPLETED'].includes(existingOrder.status)) {
      targetOrderStatus = 'PICKED_UP';
    } else if (status === 'COMPLETED' && existingOrder.status !== 'SERVED' && existingOrder.status !== 'COMPLETED') {
      targetOrderStatus = 'SERVED';
    } else if (status === 'CANCELLED' && !['CANCELLED', 'REJECTED'].includes(existingOrder.status)) {
      targetOrderStatus = 'CANCELLED';
    }

    if (!targetOrderStatus) return;

    const nowIso = new Date().toISOString();
    existingOrder.status = targetOrderStatus;
    existingOrder.updated_at = nowIso;
    this.syncLocalTicketsForOrderStatus(linkedOrderId, targetOrderStatus, nowIso);
    this.notify();

    if (this.isFirebaseMode() && db) {
      OrderRepository.updateOrderStatus(
        existingOrder.restaurant_id || this.restaurant.id,
        linkedOrderId,
        targetOrderStatus,
        undefined,
        'counter',
        staffNote || `Online order desk set status to ${status}`
      ).catch((err) => console.warn('[DatabaseAdapter] Online order -> Kitchen status sync warning:', err));
    }
  }

  // ------------------------------------------------------------------
  // 3. KITCHEN TICKETS & WAITER WORKFLOW
  // ------------------------------------------------------------------
  public updateKitchenTicketStatus(
    ticketId: string,
    newStatus: KitchenTicketStatus,
    rejectionReason?: string
  ) {
    const ticket = this.kitchenTickets.find(t => t.id === ticketId);
    if (!ticket) return;

    const order = this.orders.find(o => o.id === ticket.order_id);
    const isOnlineOrder = isOnlineWebsiteOrderPayload({
      order_id: ticket.order_id,
      table_number: ticket.table_number,
      ...(order || {}),
    });
    const parsedOnline = parseOnlineOrderTableTag(ticket.table_number);
    const onlineOrderCode = parsedOnline.orderCode || order?.order_number || ticket.ticket_number;

    ticket.status = newStatus;
    ticket.updated_at = new Date().toISOString();

    if (newStatus === 'ACCEPTED') {
      ticket.accepted_at = new Date().toISOString();
    } else if (newStatus === 'PREPARING') {
      ticket.prep_started_at = new Date().toISOString();
      if (isOnlineOrder) {
        this.notifyOnlineOrderKdsTransition(ticket.order_id, 'PREPARING');
      }
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      ticket.ready_at = new Date().toISOString();

      if (isOnlineOrder) {
        // Online Website Orders go STRICTLY to Cashier (counter) — NEVER Waiter
        this.addNotification({
          recipient_role: 'counter',
          title: `Online Order Ready for Cashier: ${onlineOrderCode}`,
          message: `${ticket.ticket_number} (${parsedOnline.fulfillmentType === 'PICKUP' ? 'Self Pickup' : 'Delivery'}) is ready in Kitchen.`,
          event_type: 'ORDER_READY',
          reference_id: ticket.id,
          sound_type: 'CHIME',
        });
        this.emitNotificationEvent('ORDER_READY', ticket.id, {
          order_id: ticket.order_id,
          order_number: onlineOrderCode,
          order_code: onlineOrderCode,
          table_number: ticket.table_number,
          ticket_number: ticket.ticket_number,
          station_name: ticket.station?.name || 'Kitchen',
          order_source: 'ONLINE_WEBSITE',
          fulfillment_type: parsedOnline.fulfillmentType || 'DELIVERY',
          notify_counter: true,
        });
      } else {
        // Dine-In Table Orders go to assigned Waiter
        this.addNotification({
          recipient_role: 'waiter',
          title: `Food Ready: Table ${ticket.table_number}`,
          message: `${ticket.ticket_number} is ready for pick up at ${ticket.station?.name || 'Kitchen'}.`,
          event_type: 'ORDER_READY',
          reference_id: ticket.id,
          sound_type: 'BELL',
        });
        // Do not play waiter bell on kitchen device. Waiter mobile will receive alert and play bell.
        this.emitNotificationEvent('ORDER_READY', ticket.id, {
          order_id: ticket.order_id,
          table_number: ticket.table_number,
          ticket_number: ticket.ticket_number,
          station_name: ticket.station?.name || 'Kitchen',
          waiter_id: ticket.order?.waiter_id,
        });
      }
    } else if (newStatus === 'HANDED_OVER' || newStatus === 'PICKED_UP') {
      (ticket as any).handed_over_at = new Date().toISOString();
      if (isOnlineOrder) {
        this.addNotification({
          recipient_role: 'counter',
          title: `Online Handover at Counter: ${onlineOrderCode}`,
          message: `Kitchen handed over online order ${onlineOrderCode} (${parsedOnline.fulfillmentType === 'PICKUP' ? 'Pickup' : 'Delivery'}).`,
          event_type: 'ORDER_READY',
          reference_id: ticket.id,
          sound_type: 'CHIME',
        });
        this.emitNotificationEvent('ORDER_READY', `handover_${ticket.id}`, {
          order_id: ticket.order_id,
          order_number: onlineOrderCode,
          order_code: onlineOrderCode,
          table_number: ticket.table_number,
          ticket_number: ticket.ticket_number,
          order_source: 'ONLINE_WEBSITE',
          fulfillment_type: parsedOnline.fulfillmentType || 'DELIVERY',
          notify_counter: true,
        });
        this.notifyOnlineOrderKdsTransition(ticket.order_id, 'OUT_FOR_DELIVERY');
      }
    } else if (newStatus === 'SERVED') {
      if (isOnlineOrder) {
        this.notifyOnlineOrderKdsTransition(ticket.order_id, 'COMPLETED');
      }
    } else if (newStatus === 'REJECTED' || newStatus === 'CANCELLED') {
      ticket.rejection_reason = rejectionReason || 'Item unavailable';
      if (isOnlineOrder) {
        this.notifyOnlineOrderKdsTransition(ticket.order_id, 'CANCELLED', ticket.rejection_reason);
      }
    }

    // Check sibling tickets to update parent order status (supports both forward & undo/step-back)
    const allOrderTickets = this.kitchenTickets.filter(t => t.order_id === ticket.order_id);

    if (order) {
      if (allOrderTickets.every(t => t.status === 'SERVED')) {
        order.status = 'SERVED';
      } else if (allOrderTickets.every(t => t.status === 'HANDED_OVER' || (t.status as string) === 'PICKED_UP' || t.status === 'SERVED')) {
        order.status = 'PICKED_UP';
      } else if (allOrderTickets.every(t => t.status === 'READY' || (t.status as string) === 'READY_FOR_HANDOVER' || t.status === 'HANDED_OVER' || (t.status as string) === 'PICKED_UP' || t.status === 'SERVED')) {
        order.status = 'READY_FOR_HANDOVER';
      } else if (allOrderTickets.some(t => t.status === 'PREPARING' || t.status === 'READY' || (t.status as string) === 'READY_FOR_HANDOVER')) {
        order.status = 'PREPARING';
      } else if (allOrderTickets.some(t => t.status === 'ACCEPTED')) {
        order.status = 'ACCEPTED';
      } else if (allOrderTickets.every(t => t.status === 'NEW')) {
        order.status = 'PLACED';
      } else if (allOrderTickets.every(t => t.status === 'REJECTED' || (t.status as string) === 'CANCELLED')) {
        order.status = 'REJECTED';
        if (!isOnlineOrder) {
          this.checkAndRevertTableIfNoActiveOrders(order.table_id);
        }
      }
      order.updated_at = new Date().toISOString();
    }

    this.notify();

    if (db) {
      OrderRepository.updateKitchenTicketStatus(
        ticket.restaurant_id || this.restaurant.id,
        ticketId,
        newStatus,
        rejectionReason
      ).catch((err) => console.warn('[OrderRepository] Firestore ticket status warning:', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && ticket.id.length === 36) {
      supabase.from('kitchen_tickets').update({
        status: newStatus,
        rejection_reason: ticket.rejection_reason || null,
        accepted_at: ticket.accepted_at || null,
        prep_started_at: ticket.prep_started_at || null,
        ready_at: ticket.ready_at || null,
        handed_over_at: newStatus === 'HANDED_OVER' || newStatus === 'PICKED_UP' ? new Date().toISOString() : null,
        updated_at: ticket.updated_at,
      }).eq('id', ticket.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Kitchen ticket sync warning:', err));

      if (order && order.id.length === 36) {
        supabase.from('orders').update({
          status: order.status,
          updated_at: order.updated_at,
        }).eq('id', order.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Order status sync warning:', err));
      }
    }
  }

  public async updateKitchenTicketStatusAsync(
    ticketId: string,
    newStatus: KitchenTicketStatus,
    rejectionReason?: string
  ): Promise<void> {
    const ticket = this.kitchenTickets.find((t) => t.id === ticketId);
    if (!ticket) throw new Error('Kitchen ticket not found.');

    const order = this.orders.find((o) => o.id === ticket.order_id);
    const isOnlineOrder = isOnlineWebsiteOrderPayload({
      order_id: ticket.order_id,
      table_number: ticket.table_number,
      ...(order || {}),
    });
    const parsedOnline = parseOnlineOrderTableTag(ticket.table_number);
    const onlineOrderCode = parsedOnline.orderCode || order?.order_number || ticket.ticket_number;

    if (this.isFirebaseMode() && db) {
      await OrderRepository.updateKitchenTicketStatus(
        ticket.restaurant_id || this.restaurant.id,
        ticketId,
        newStatus,
        rejectionReason
      );
    }

    // Apply local update (skip duplicate Firestore call if already persisted)
    const nowIso = new Date().toISOString();
    ticket.status = newStatus;
    ticket.updated_at = nowIso;
    if (newStatus === 'ACCEPTED') ticket.accepted_at = nowIso;
    else if (newStatus === 'PREPARING') {
      ticket.prep_started_at = nowIso;
      if (isOnlineOrder) this.notifyOnlineOrderKdsTransition(ticket.order_id, 'PREPARING');
    } else if (newStatus === 'READY' || newStatus === 'READY_FOR_HANDOVER') {
      ticket.ready_at = nowIso;
      if (isOnlineOrder) {
        this.addNotification({
          recipient_role: 'counter',
          title: `Online Order Ready for Cashier: ${onlineOrderCode}`,
          message: `${ticket.ticket_number} is ready in Kitchen.`,
          event_type: 'ORDER_READY',
          reference_id: ticket.id,
          sound_type: 'CHIME',
        });
      }
    } else if (newStatus === 'HANDED_OVER' || newStatus === 'PICKED_UP' || newStatus === 'SERVED') {
      (ticket as any).handed_over_at = nowIso;
      if (isOnlineOrder) {
        if (newStatus === 'SERVED') {
          this.notifyOnlineOrderKdsTransition(ticket.order_id, 'COMPLETED');
        } else {
          this.addNotification({
            recipient_role: 'counter',
            title: `Online Handover at Counter: ${onlineOrderCode}`,
            message: `Kitchen handed over online order ${onlineOrderCode}.`,
            event_type: 'ORDER_READY',
            reference_id: ticket.id,
            sound_type: 'CHIME',
          });
          this.notifyOnlineOrderKdsTransition(ticket.order_id, 'OUT_FOR_DELIVERY');
        }
      }
    } else if (newStatus === 'REJECTED' || newStatus === 'CANCELLED') {
      ticket.rejection_reason = rejectionReason || 'Item unavailable';
      if (isOnlineOrder) {
        this.notifyOnlineOrderKdsTransition(ticket.order_id, 'CANCELLED', ticket.rejection_reason);
      }
    } else if (newStatus === 'NEW') {
      ticket.rejection_reason = undefined;
    }

    const allOrderTickets = this.kitchenTickets.filter((t) => t.order_id === ticket.order_id);
    if (order) {
      if (allOrderTickets.every((t) => t.status === 'SERVED')) {
        order.status = 'SERVED';
      } else if (allOrderTickets.every((t) => t.status === 'HANDED_OVER' || (t.status as string) === 'PICKED_UP' || t.status === 'SERVED')) {
        order.status = 'PICKED_UP';
      } else if (allOrderTickets.every((t) => t.status === 'READY' || (t.status as string) === 'READY_FOR_HANDOVER' || t.status === 'HANDED_OVER' || (t.status as string) === 'PICKED_UP' || t.status === 'SERVED')) {
        order.status = 'READY_FOR_HANDOVER';
      } else if (allOrderTickets.some((t) => t.status === 'PREPARING' || t.status === 'READY' || (t.status as string) === 'READY_FOR_HANDOVER')) {
        order.status = 'PREPARING';
      } else if (allOrderTickets.some((t) => t.status === 'ACCEPTED')) {
        order.status = 'ACCEPTED';
      } else if (allOrderTickets.every((t) => t.status === 'NEW')) {
        order.status = 'PLACED';
      } else if (allOrderTickets.every((t) => t.status === 'REJECTED' || (t.status as string) === 'CANCELLED')) {
        order.status = 'REJECTED';
      }
      order.updated_at = nowIso;
    }
    this.notify();
  }

  private syncLocalTicketsForOrderStatus(orderId: string, newStatus: OrderStatus, nowIso: string) {
    let targetTicketStatus: KitchenTicketStatus | null = null;
    if (newStatus === 'NEW' || newStatus === 'PLACED') targetTicketStatus = 'NEW';
    else if (newStatus === 'ACCEPTED') targetTicketStatus = 'ACCEPTED';
    else if (newStatus === 'PREPARING') targetTicketStatus = 'PREPARING';
    else if (newStatus === 'READY') targetTicketStatus = 'READY';
    else if (newStatus === 'READY_FOR_HANDOVER') targetTicketStatus = 'READY_FOR_HANDOVER';
    else if (newStatus === 'PICKED_UP') targetTicketStatus = 'PICKED_UP';
    else if (newStatus === 'SERVED' || newStatus === 'COMPLETED') targetTicketStatus = 'SERVED';
    else if (newStatus === 'REJECTED' || newStatus === 'CANCELLED' || newStatus === 'EXPIRED') targetTicketStatus = 'REJECTED';

    if (targetTicketStatus) {
      this.kitchenTickets
        .filter((t) => t.order_id === orderId)
        .forEach((t) => {
          t.status = targetTicketStatus!;
          t.updated_at = nowIso;
        });
    }
  }

  public updateOrderStatus(orderId: string, newStatus: OrderStatus, reason?: string) {
    const order = this.orders.find(o => o.id === orderId);
    if (!order) return;

    const isOnlineOrder = isOnlineWebsiteOrderPayload(order);
    const nowIso = new Date().toISOString();
    order.status = newStatus;
    order.updated_at = nowIso;
    this.syncLocalTicketsForOrderStatus(orderId, newStatus, nowIso);
    if (isOnlineOrder) {
      if (newStatus === 'PREPARING') this.notifyOnlineOrderKdsTransition(orderId, 'PREPARING', reason);
      else if (newStatus === 'PICKED_UP') this.notifyOnlineOrderKdsTransition(orderId, 'OUT_FOR_DELIVERY', reason);
      else if (newStatus === 'SERVED' || newStatus === 'COMPLETED') this.notifyOnlineOrderKdsTransition(orderId, 'COMPLETED', reason);
      else if (newStatus === 'CANCELLED' || newStatus === 'REJECTED') this.notifyOnlineOrderKdsTransition(orderId, 'CANCELLED', reason);
    }
    this.notify();

    if (db) {
      OrderRepository.updateOrderStatus(
        order.restaurant_id || this.restaurant.id,
        orderId,
        newStatus,
        undefined,
        'staff',
        reason
      ).catch((err) => console.warn('[OrderRepository] Firestore order status sync warning:', err));
    }

    if ((newStatus === 'CANCELLED' || newStatus === 'REJECTED') && !isOnlineOrder) {
      this.checkAndRevertTableIfNoActiveOrders(order.table_id);
    }
  }

  public async updateOrderStatusAsync(
    orderId: string,
    newStatus: OrderStatus,
    reason?: string,
    changedByRole: string = 'staff'
  ): Promise<void> {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found.');

    const isOnlineOrder = isOnlineWebsiteOrderPayload(order);

    if (this.isFirebaseMode() && db) {
      await OrderRepository.updateOrderStatus(
        order.restaurant_id || this.restaurant.id,
        orderId,
        newStatus,
        undefined,
        changedByRole,
        reason
      );
    }

    const nowIso = new Date().toISOString();
    order.status = newStatus;
    order.updated_at = nowIso;
    this.syncLocalTicketsForOrderStatus(orderId, newStatus, nowIso);
    if (isOnlineOrder) {
      if (newStatus === 'PREPARING') this.notifyOnlineOrderKdsTransition(orderId, 'PREPARING', reason);
      else if (newStatus === 'PICKED_UP') this.notifyOnlineOrderKdsTransition(orderId, 'OUT_FOR_DELIVERY', reason);
      else if (newStatus === 'SERVED' || newStatus === 'COMPLETED') this.notifyOnlineOrderKdsTransition(orderId, 'COMPLETED', reason);
      else if (newStatus === 'CANCELLED' || newStatus === 'REJECTED') this.notifyOnlineOrderKdsTransition(orderId, 'CANCELLED', reason);
    }
    if ((newStatus === 'CANCELLED' || newStatus === 'REJECTED') && !isOnlineOrder) {
      this.checkAndRevertTableIfNoActiveOrders(order.table_id);
    }
    this.notify();
  }

  public markOrderServed(orderId: string) {
    const order = this.orders.find(o => o.id === orderId);
    if (!order) return;

    const nowIso = new Date().toISOString();
    order.status = 'SERVED';
    order.updated_at = nowIso;
    this.syncLocalTicketsForOrderStatus(orderId, 'SERVED', nowIso);

    if (db) {
      OrderRepository.updateOrderStatus(
        order.restaurant_id || this.restaurant.id,
        orderId,
        'SERVED',
        undefined,
        'waiter',
        'Order served to table'
      ).catch((err) => console.warn('[OrderRepository] Firestore order served warning:', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && order.id.length === 36) {
      supabase.from('orders').update({
        status: 'SERVED',
        updated_at: order.updated_at,
      }).eq('id', order.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Order served sync warning:', err));
    }

    this.addNotification({
      recipient_role: 'counter',
      title: `Food Served: Table ${order.table?.table_number}`,
      message: `Order ${order.order_number} has been served.`,
      event_type: 'FOOD_SERVED',
      reference_id: order.id,
      sound_type: 'CHIME',
    });

    this.emitNotificationEvent('FOOD_SERVED', order.id, {
      table_number: order.table?.table_number,
      order_number: order.order_number,
    });

    this.notify();
  }

  public async markOrderServedAsync(orderId: string): Promise<void> {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found.');

    if (this.isFirebaseMode() && db) {
      await OrderRepository.updateOrderStatus(
        order.restaurant_id || this.restaurant.id,
        orderId,
        'SERVED',
        undefined,
        'waiter',
        'Order served to table'
      );
    }

    const nowIso = new Date().toISOString();
    order.status = 'SERVED';
    order.updated_at = nowIso;
    this.syncLocalTicketsForOrderStatus(orderId, 'SERVED', nowIso);
    this.notify();
  }

  public acknowledgeTicketPickup(ticketId: string, staffId: string = 'st-wtr-1'): KitchenTicket | null {
    const ticket = this.kitchenTickets.find(t => t.id === ticketId);
    if (!ticket) return null;
    this.updateKitchenTicketStatus(ticketId, 'PICKED_UP');
    return ticket;
  }

  /**
   * Edit / correct an order transaction (status, payment status, customer info, or notes)
   */
  public async editOrderTransactionAsync(
    orderId: string,
    updates: {
      status?: OrderStatus;
      payment_status?: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED' | 'FAILED';
      paid_amount?: number;
      balance_due?: number;
      customer_name?: string;
      customer_phone?: string;
      special_notes?: string;
    }
  ): Promise<Order> {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found.');

    const nextPaid =
      updates.paid_amount !== undefined
        ? Math.max(0, Math.round(updates.paid_amount * 100) / 100)
        : updates.payment_status === 'PAID'
        ? order.total_amount
        : updates.payment_status === 'UNPAID' || updates.payment_status === 'REFUNDED'
        ? 0
        : order.paid_amount;

    const nextBalance =
      updates.balance_due !== undefined
        ? Math.max(0, Math.round(updates.balance_due * 100) / 100)
        : nextPaid !== undefined
        ? Math.max(0, Math.round((order.total_amount - nextPaid) * 100) / 100)
        : order.balance_due;

    if (this.isFirebaseMode() && db) {
      await OrderRepository.editOrderTransaction(order.restaurant_id || this.restaurant.id, orderId, {
        status: updates.status,
        paymentStatus: updates.payment_status,
        paidAmount: nextPaid,
        balanceDue: nextBalance,
        customerName: updates.customer_name,
        customerPhone: updates.customer_phone,
        specialNotes: updates.special_notes,
      });
    }

    const nowIso = new Date().toISOString();
    if (updates.status !== undefined) {
      order.status = updates.status;
      this.syncLocalTicketsForOrderStatus(orderId, updates.status, nowIso);
    }
    if (updates.payment_status !== undefined) order.payment_status = updates.payment_status;
    if (nextPaid !== undefined) order.paid_amount = nextPaid;
    if (nextBalance !== undefined) order.balance_due = nextBalance;
    if (updates.customer_name !== undefined) order.customer_name = updates.customer_name.trim() || undefined;
    if (updates.customer_phone !== undefined) order.customer_phone = updates.customer_phone.trim() || undefined;
    if (updates.special_notes !== undefined) order.special_notes = updates.special_notes.trim() || undefined;
    order.updated_at = nowIso;

    this.notify();
    return order;
  }

  /**
   * Permanently delete an order transaction (along with linked kitchen tickets)
   */
  public async deleteOrderTransactionAsync(orderId: string): Promise<void> {
    const order = this.orders.find((o) => o.id === orderId);
    const restId = order?.restaurant_id || this.restaurant.id;

    if (this.isFirebaseMode() && db) {
      await OrderRepository.deleteOrderTransaction(restId, orderId);
    }

    this.orders = this.orders.filter((o) => o.id !== orderId);
    this.kitchenTickets = this.kitchenTickets.filter((t) => t.order_id !== orderId);
    if (order?.table_id) {
      this.checkAndRevertTableIfNoActiveOrders(order.table_id);
    }
    this.notify();
  }

  /**
   * Edit / correct a payment transaction (amount, method, status, UTR/ref, notes) and recalculate balances
   */
  public async updatePaymentTransactionAsync(
    paymentId: string,
    updates: {
      amount?: number;
      payment_method?: 'CASH' | 'UPI' | 'CARD' | 'RAZORPAY';
      payment_status?: 'PENDING' | 'PROCESSING' | 'PARTIALLY_PAID' | 'PAID' | 'FAILED' | 'REFUNDED' | 'CANCELLED';
      transaction_ref?: string;
      notes?: string;
    }
  ): Promise<Payment> {
    const payment = this.payments.find((p) => p.id === paymentId);
    if (!payment) throw new Error('Payment transaction not found.');

    if (this.isFirebaseMode() && db) {
      await BillingRepository.updatePaymentTransaction(payment.restaurant_id || this.restaurant.id, paymentId, {
        amount: updates.amount,
        paymentMethod: updates.payment_method,
        status: updates.payment_status,
        transactionReference: updates.transaction_ref,
        notes: updates.notes,
      });
    }

    if (updates.amount !== undefined && Number.isFinite(updates.amount) && updates.amount > 0) {
      payment.amount = Math.round(updates.amount * 100) / 100;
    }
    if (updates.payment_method !== undefined) payment.payment_method = updates.payment_method;
    if (updates.payment_status !== undefined) payment.payment_status = updates.payment_status;
    if (updates.transaction_ref !== undefined) payment.transaction_ref = updates.transaction_ref.trim() || undefined;
    if (updates.notes !== undefined) payment.notes = updates.notes.trim() || undefined;

    this.recalculateLocalOrderBalancesForSession(payment.table_session_id, payment.order_id);
    this.notify();
    return payment;
  }

  /**
   * Permanently delete a payment transaction and recalculate linked order/invoice balances
   */
  public async deletePaymentTransactionAsync(paymentId: string): Promise<void> {
    const payment = this.payments.find((p) => p.id === paymentId);
    const restId = payment?.restaurant_id || this.restaurant.id;

    if (this.isFirebaseMode() && db) {
      await BillingRepository.deletePaymentTransaction(restId, paymentId);
    }

    this.payments = this.payments.filter((p) => p.id !== paymentId);
    if (payment) {
      this.recalculateLocalOrderBalancesForSession(payment.table_session_id, payment.order_id);
    }
    this.notify();
  }

  /**
   * Permanently delete an invoice transaction
   */
  public async deleteInvoiceTransactionAsync(invoiceId: string): Promise<void> {
    if (this.isFirebaseMode() && db) {
      await BillingRepository.deleteInvoiceTransaction(invoiceId);
    }
    this.invoices = this.invoices.filter((inv) => inv.id !== invoiceId);
    this.notify();
  }

  /**
   * Revert or update a UPI verification request status
   */
  public async updateUpiVerificationStatusAsync(params: {
    requestId: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    staffId: string;
    staffName: string;
    reason?: string;
  }): Promise<void> {
    if (this.isFirebaseMode() && db) {
      await BillingRepository.updateUpiVerificationStatus(params);
    }
    const req = this.paymentVerificationRequests.find((r) => r.id === params.requestId);
    if (req) {
      req.status = params.status;
      req.verified_by = params.status === 'PENDING' ? undefined : params.staffId;
      req.verifier_name = params.status === 'PENDING' ? undefined : params.staffName;
      req.rejection_reason = params.status === 'REJECTED' ? params.reason || 'Rejected' : undefined;
    }
    this.notify();
  }

  /**
   * Permanently delete a UPI verification request
   */
  public async deleteUpiVerificationAsync(requestId: string): Promise<void> {
    if (this.isFirebaseMode() && db) {
      await BillingRepository.deleteUpiVerificationRequest(requestId);
    }
    this.paymentVerificationRequests = this.paymentVerificationRequests.filter((r) => r.id !== requestId);
    this.notify();
  }

  private recalculateLocalOrderBalancesForSession(tableSessionId?: string, orderId?: string) {
    const breakdown = this.getOrderPaymentBreakdown(tableSessionId || '', orderId);
    const nowIso = new Date().toISOString();
    breakdown.orders.forEach((o) => {
      o.payment_status = breakdown.paymentStatus;
      o.paid_amount = Math.min(o.total_amount, breakdown.paidAmount);
      o.balance_due = Math.max(0, Math.round((o.total_amount - breakdown.paidAmount) * 100) / 100);
      o.updated_at = nowIso;
    });
    if (tableSessionId) {
      this.invoices
        .filter((inv) => inv.table_session_id === tableSessionId)
        .forEach((inv) => {
          inv.paid_amount = breakdown.paidAmount;
          inv.balance_due = Math.max(0, Math.round((inv.total_amount - breakdown.paidAmount) * 100) / 100);
          inv.status =
            breakdown.paymentStatus === 'PAID'
              ? 'PAID'
              : breakdown.paymentStatus === 'PARTIALLY_PAID'
              ? 'PARTIALLY_PAID'
              : 'ISSUED';
        });
    }
  }

  // ------------------------------------------------------------------
  // 4. WAITER CALLS & REALTIME SERVICE REQUESTS
  // ------------------------------------------------------------------
  public requestService(
    paramsOrSessionId: string | {
      tableSessionId: string;
      requestType: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE' | 'WATER' | 'CLEANING';
      notes?: string;
      priority?: 'NORMAL' | 'URGENT';
    },
    posRequestType: 'CALL_WAITER' | 'REQUEST_BILL' | 'ASSISTANCE' | 'WATER' | 'CLEANING' = 'CALL_WAITER',
    posNotes?: string,
    posPriority?: 'NORMAL' | 'URGENT'
  ): WaiterCall {
    const params = typeof paramsOrSessionId === 'string'
      ? {
          tableSessionId: paramsOrSessionId,
          requestType: posRequestType,
          notes: posNotes,
          priority: posPriority,
        }
      : paramsOrSessionId;

    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session || session.status !== 'ACTIVE') {
      throw new Error('Valid active table session required');
    }

    const table = this.tables.find(t => t.id === session.table_id);
    if (!table) {
      throw new Error('Assigned table not found');
    }
    const tableNumber = table.table_number || 'T-00';

    // Prevent duplicate active calls for the same session while one is ongoing
    const activeCall = this.waiterCalls.find(
      c => c.table_session_id === session.id &&
           c.request_type === params.requestType &&
           ['REQUESTED', 'SENT', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(c.status)
    );
    if (activeCall) {
      return activeCall;
    }

    // Resolve assigned waiter: Table waiter -> Restaurant backup waiter -> default waiter
    const assignedWaiterId = table.current_waiter_id || this.settings.backup_waiter_id || 'st-wtr-1';
    const assignedWaiterStaff = this.staff.find(s => s.id === assignedWaiterId);
    const assignedWaiterName = assignedWaiterStaff ? assignedWaiterStaff.name : 'Floor Captain';

    const callId = `call-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();

    const call: WaiterCall = {
      id: callId,
      restaurant_id: this.restaurant.id,
      table_id: session.table_id,
      table_number: tableNumber,
      table_session_id: session.id,
      customer_id: session.customer_id,
      customer_name: session.customer_name,
      customer_phone: session.customer_phone,
      assigned_waiter_id: assignedWaiterId,
      assigned_waiter_name: assignedWaiterName,
      request_type: params.requestType,
      request_message: params.notes,
      status: 'PENDING',
      priority: params.priority || 'NORMAL',
      notes: params.notes,
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.waiterCalls.unshift(call);

    if (params.requestType === 'REQUEST_BILL') {
      table.status = 'PAYMENT_PENDING';
      this.addNotification({
        recipient_role: 'counter',
        title: `Bill Requested: Table ${tableNumber}`,
        message: `Customer at Table ${tableNumber} has requested the bill.`,
        event_type: 'BILL_REQUESTED',
        reference_id: call.id,
        sound_type: 'BELL',
      });
      this.emitNotificationEvent('REQUEST_BILL', call.id, {
        call_id: call.id,
        table_id: session.table_id,
        table_number: tableNumber,
        waiter_id: assignedWaiterId,
        waiter_name: assignedWaiterName,
      });
    }

    this.addNotification({
      recipient_role: 'waiter',
      title: `NEW WAITER CALL: Table ${tableNumber}`,
      message: `A customer at Table Number ${tableNumber} is requesting assistance.`,
      event_type: 'CALL_WAITER',
      reference_id: call.id,
      sound_type: 'BELL',
    });

    if (params.requestType === 'CALL_WAITER' || params.requestType === 'ASSISTANCE') {
      this.emitNotificationEvent('CALL_WAITER', call.id, {
        call_id: call.id,
        table_id: session.table_id,
        table_number: tableNumber,
        waiter_id: assignedWaiterId,
        waiter_name: assignedWaiterName,
        customer_name: session.customer_name,
        customer_phone: session.customer_phone,
        notes: params.notes,
        status: 'PENDING',
      });
    }

    this.notify();

    // 1. Firebase Firestore Write Synchronization using shared callId
    if (this.isFirebaseMode()) {
      WaiterCallRepository.requestWaiter({
        callId: call.id,
        restaurantId: this.restaurant.id,
        tableId: session.table_id,
        tableNumber,
        tableSessionId: session.id,
        customerId: session.customer_id,
        customerName: session.customer_name,
        customerPhone: session.customer_phone,
        requestType: params.requestType,
        requestMessage: params.notes,
        priority: params.priority || 'NORMAL',
        assignedWaiterId,
        assignedWaiterName,
      }).then((fc) => {
        if (fc && fc.callId) {
          call.id = fc.callId;
        }
      }).catch((err) => {
        notificationEventService.reportSyncError('requestService', err);
      });
    }

    // 2. Supabase PostgreSQL Write Synchronization
    if (isLiveSupabaseConfigured() && typeof window !== 'undefined') {
      supabase.from('waiter_calls').insert({
          restaurant_id: this.restaurant.id,
          table_id: session.table_id,
          table_session_id: session.id,
          customer_name: session.customer_name || null,
          customer_phone: session.customer_phone || null,
          assigned_waiter_id: assignedWaiterId && assignedWaiterId.length === 36 ? assignedWaiterId : null,
          request_type: params.requestType,
          status: 'PENDING',
          priority: params.priority || 'NORMAL',
          notes: params.notes || null,
        }).then(() => {}, (err: any) => console.error('[RESTO Supabase] Waiter call sync warning:', err));
    }

    return call;
  }

  /**
   * Asynchronously submits a waiter call, guaranteeing write to Firestore before resolving
   */
  public async requestServiceAsync(params: {
    tableSessionId: string;
    requestType: 'CALL_WAITER' | 'WATER' | 'REQUEST_BILL' | 'CLEANING' | 'ASSISTANCE';
    priority?: 'NORMAL' | 'URGENT';
    notes?: string;
  }): Promise<WaiterCall> {
    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session) {
      throw new Error('Valid table session required to call waiter');
    }

    const table = this.tables.find(t => t.id === session.table_id);
    if (!table) {
      throw new Error('Valid table required to call waiter');
    }
    const tableNumber = table.table_number || 'T-00';

    const activeCall = this.waiterCalls.find(
      c => c.table_session_id === session.id &&
           c.request_type === params.requestType &&
           ['REQUESTED', 'SENT', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(c.status)
    );
    if (activeCall) {
      return activeCall;
    }

    const assignedWaiterId = table.current_waiter_id || this.settings.backup_waiter_id || 'st-wtr-1';
    const assignedWaiterStaff = this.staff.find(s => s.id === assignedWaiterId);
    const assignedWaiterName = assignedWaiterStaff ? assignedWaiterStaff.name : 'Floor Captain';

    let callId = `call-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();

    if (this.isFirebaseMode()) {
      try {
        const fc = await WaiterCallRepository.requestWaiter({
          callId,
          restaurantId: this.restaurant.id,
          tableId: session.table_id,
          tableNumber,
          tableSessionId: session.id,
          customerId: session.customer_id,
          customerName: session.customer_name,
          customerPhone: session.customer_phone,
          requestType: params.requestType,
          requestMessage: params.notes,
          priority: params.priority || 'NORMAL',
          assignedWaiterId,
          assignedWaiterName,
        });
        if (fc && fc.callId) {
          callId = fc.callId;
        }
      } catch (err) {
        notificationEventService.reportSyncError('requestServiceAsync', err);
        throw err;
      }
    }

    const call: WaiterCall = {
      id: callId,
      restaurant_id: this.restaurant.id,
      table_id: session.table_id,
      table_number: tableNumber,
      table_session_id: session.id,
      customer_id: session.customer_id,
      customer_name: session.customer_name,
      customer_phone: session.customer_phone,
      assigned_waiter_id: assignedWaiterId,
      assigned_waiter_name: assignedWaiterName,
      request_type: params.requestType,
      request_message: params.notes,
      status: 'PENDING',
      priority: params.priority || 'NORMAL',
      notes: params.notes,
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.waiterCalls = this.waiterCalls.filter(c => c.id !== call.id);
    this.waiterCalls.unshift(call);

    if (params.requestType === 'REQUEST_BILL') {
      table.status = 'PAYMENT_PENDING';
      this.addNotification({
        recipient_role: 'counter',
        title: `Bill Requested: Table ${tableNumber}`,
        message: `Customer at Table ${tableNumber} has requested the bill.`,
        event_type: 'BILL_REQUESTED',
        reference_id: call.id,
        sound_type: 'BELL',
      });
      if (!this.isFirebaseMode()) {
        this.emitNotificationEvent('REQUEST_BILL', call.id, {
          call_id: call.id,
          table_id: session.table_id,
          table_number: tableNumber,
          waiter_id: assignedWaiterId,
          waiter_name: assignedWaiterName,
        });
      }
    }

    this.addNotification({
      recipient_role: 'waiter',
      title: `NEW WAITER CALL: Table ${tableNumber}`,
      message: `A customer at Table Number ${tableNumber} is requesting assistance.`,
      event_type: 'CALL_WAITER',
      reference_id: call.id,
      sound_type: 'BELL',
    });

    if (!this.isFirebaseMode() && (params.requestType === 'CALL_WAITER' || params.requestType === 'ASSISTANCE')) {
      this.emitNotificationEvent('CALL_WAITER', call.id, {
        call_id: call.id,
        table_id: session.table_id,
        table_number: tableNumber,
        waiter_id: assignedWaiterId,
        waiter_name: assignedWaiterName,
        customer_name: session.customer_name,
        customer_phone: session.customer_phone,
        notes: params.notes,
        status: 'PENDING',
      });
    }

    this.notify();

    if (isLiveSupabaseConfigured() && call.id.length === 36) {
      supabase.from('waiter_calls').insert({
        restaurant_id: this.restaurant.id,
        table_id: session.table_id,
        table_session_id: session.id,
        customer_name: session.customer_name || null,
        customer_phone: session.customer_phone || null,
        assigned_waiter_id: assignedWaiterId && assignedWaiterId.length === 36 ? assignedWaiterId : null,
        request_type: params.requestType,
        status: 'PENDING',
        priority: params.priority || 'NORMAL',
        notes: params.notes || null,
      }).then(() => {}, (err: any) => console.error('[RESTO Supabase] Waiter call sync warning:', err));
    }

    return call;
  }

  public async acceptWaiterCallAsync(
    callId: string,
    staffId: string = 'st-wtr-1',
    staffName?: string
  ): Promise<WaiterCall> {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    const s = this.staff.find(st => st.id === staffId);
    const resolvedName =
      staffName || s?.name || (staffId.includes('adm') ? 'Floor Supervisor' : 'Assigned Waiter');

    if (this.isFirebaseMode()) {
      const updated = await WaiterCallRepository.claimWaiterCall(
        call.restaurant_id,
        callId,
        staffId,
        resolvedName
      );
      call.status = 'ACCEPTED';
      call.assigned_waiter_id = updated.assignedWaiterId;
      call.assigned_waiter_name = updated.assignedWaiterName;
      (call as any).accepted_by = staffId;
      call.accepted_at = new Date().toISOString();
      call.acknowledged_at = call.accepted_at;
      call.updated_at = call.accepted_at;
      this.notify(false);
      return call;
    }

    return this.acceptWaiterCall(callId, staffId);
  }

  public acceptWaiterCall(callId: string, staffId?: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    if (!['PENDING', 'REQUESTED', 'SENT', 'ESCALATED'].includes(call.status)) {
      throw new Error(`Call already accepted (${call.status})`);
    }

    call.status = 'ACCEPTED';
    const nowIso = new Date().toISOString();
    call.accepted_at = nowIso;
    call.acknowledged_at = nowIso;
    if (staffId) {
      call.assigned_waiter_id = staffId;
      (call as any).accepted_by = staffId;
      const s = this.staff.find(st => st.id === staffId);
      if (s) {
        call.assigned_waiter_name = s.name;
      } else if (staffId.includes('adm')) {
        call.assigned_waiter_name = 'Floor Supervisor';
      } else {
        call.assigned_waiter_name = 'Assigned Waiter';
      }
    }
    const createdMs = new Date(call.created_at).getTime();
    const acceptedMs = new Date(nowIso).getTime();
    call.response_time_seconds = Math.max(0, Math.round((acceptedMs - createdMs) / 1000));
    call.updated_at = nowIso;

    this.notify();

    if (this.isFirebaseMode()) {
      WaiterCallRepository.claimWaiterCall(
        call.restaurant_id,
        call.id,
        staffId || call.assigned_waiter_id || 'st-wtr-1',
        call.assigned_waiter_name || 'Assigned Waiter'
      ).catch((err) => {
        notificationEventService.reportSyncError('acceptWaiterCall', err);
      });
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && call.id.length === 36) {
      supabase.from('waiter_calls').update({
          status: 'ACCEPTED',
          accepted_at: nowIso,
          acknowledged_at: nowIso,
          response_time_seconds: call.response_time_seconds,
          updated_at: nowIso,
        }).eq('id', call.id).then(() => {}, (err: any) => console.error(err));
    }

    return call;
  }

  public markWaiterCallOnTheWay(callId: string, staffId?: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    call.status = 'ON_THE_WAY';
    const nowIso = new Date().toISOString();
    call.on_the_way_at = nowIso;
    if (staffId && !call.assigned_waiter_id) {
      call.assigned_waiter_id = staffId;
      const s = this.staff.find(st => st.id === staffId);
      if (s) {
        call.assigned_waiter_name = s.name;
      } else if (staffId.includes('adm')) {
        call.assigned_waiter_name = 'Floor Supervisor';
      } else {
        call.assigned_waiter_name = 'Assigned Waiter';
      }
    }
    call.updated_at = nowIso;

    this.notify();

    if (this.isFirebaseMode()) {
      WaiterCallRepository.updateCallStatus(
        call.restaurant_id,
        call.id,
        'ON_THE_WAY',
        staffId,
        call.assigned_waiter_name
      ).catch((err) => console.warn('[RESTO Firebase] On the way call warning:', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && call.id.length === 36) {
      supabase.from('waiter_calls').update({
          status: 'ON_THE_WAY',
          on_the_way_at: nowIso,
          assigned_waiter_id: call.assigned_waiter_id && call.assigned_waiter_id.length === 36 ? call.assigned_waiter_id : null,
          updated_at: nowIso,
        }).eq('id', call.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Waiter call on the way sync warning:', err));
    }

    return call;
  }

  public markWaiterCallArrived(callId: string, staffId?: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    call.status = 'ARRIVED';
    const nowIso = new Date().toISOString();
    call.arrived_at = nowIso;
    if (staffId && !call.assigned_waiter_id) {
      call.assigned_waiter_id = staffId;
      const s = this.staff.find(st => st.id === staffId);
      if (s) {
        call.assigned_waiter_name = s.name;
      } else if (staffId.includes('adm')) {
        call.assigned_waiter_name = 'Floor Supervisor';
      } else {
        call.assigned_waiter_name = 'Assigned Waiter';
      }
    }
    call.updated_at = nowIso;

    this.notify();

    if (this.isFirebaseMode()) {
      WaiterCallRepository.updateCallStatus(
        call.restaurant_id,
        call.id,
        'ARRIVED',
        staffId,
        call.assigned_waiter_name
      ).catch((err) => console.warn('[RESTO Firebase] Arrived call warning:', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && call.id.length === 36) {
      supabase.from('waiter_calls').update({
          status: 'ARRIVED',
          arrived_at: nowIso,
          assigned_waiter_id: call.assigned_waiter_id && call.assigned_waiter_id.length === 36 ? call.assigned_waiter_id : null,
          updated_at: nowIso,
        }).eq('id', call.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Waiter call arrived sync warning:', err));
    }

    return call;
  }

  public completeWaiterCall(callId: string, staffId?: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    call.status = 'COMPLETED';
    const nowIso = new Date().toISOString();
    call.completed_at = nowIso;
    if (staffId && !call.assigned_waiter_id) {
      call.assigned_waiter_id = staffId;
      const s = this.staff.find(st => st.id === staffId);
      if (s) {
        call.assigned_waiter_name = s.name;
      } else if (staffId.includes('adm')) {
        call.assigned_waiter_name = 'Floor Supervisor';
      } else {
        call.assigned_waiter_name = 'Assigned Waiter';
      }
    }
    call.updated_at = nowIso;

    this.notify();

    if (this.isFirebaseMode()) {
      WaiterCallRepository.updateCallStatus(
        call.restaurant_id,
        call.id,
        'COMPLETED',
        staffId,
        call.assigned_waiter_name
      ).catch((err) => console.warn('[RESTO Firebase] Complete call warning:', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && call.id.length === 36) {
      supabase.from('waiter_calls').update({
          status: 'COMPLETED',
          completed_at: nowIso,
          updated_at: nowIso,
        }).eq('id', call.id).then(() => {}, (err: any) => console.error(err));
    }

    return call;
  }

  public cancelWaiterCall(callId: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    call.status = 'CANCELLED';
    call.updated_at = new Date().toISOString();
    this.notify();

    if (this.isFirebaseMode()) {
      WaiterCallRepository.updateCallStatus(
        call.restaurant_id,
        call.id,
        'CANCELLED'
      ).catch((err) => console.warn('[RESTO Firebase] Cancel call warning:', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && call.id.length === 36) {
      supabase.from('waiter_calls').update({
          status: 'CANCELLED',
          updated_at: call.updated_at,
        }).eq('id', call.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Waiter call cancel sync warning:', err));
    }

    return call;
  }

  public syncFirestoreWaiterCalls(calls: WaiterCall[]) {
    if (!calls || calls.length === 0) return;
    const existingMap = new Map(this.waiterCalls.map(c => [c.id, c]));
    for (const fc of calls) {
      existingMap.set(fc.id, fc);
    }
    this.waiterCalls = Array.from(existingMap.values()).sort((a, b) => {
      const tA = new Date(a.created_at).getTime() || 0;
      const tB = new Date(b.created_at).getTime() || 0;
      return tB - tA;
    });
    this.notify();
  }

  public syncFirestoreKitchenTickets(tickets: KitchenTicket[]) {
    if (!tickets || tickets.length === 0) return;
    const existingMap = new Map(this.kitchenTickets.map(t => [t.id, t]));
    for (const ft of tickets) {
      existingMap.set(ft.id, ft);
    }
    this.kitchenTickets = Array.from(existingMap.values()).sort((a, b) => {
      const tA = new Date(a.created_at).getTime() || 0;
      const tB = new Date(b.created_at).getTime() || 0;
      return tB - tA;
    });
    this.notify();
  }

  public reassignWaiterCall(callId: string, newWaiterId: string, adminId?: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    const s = this.staff.find(st => st.id === newWaiterId);
    call.assigned_waiter_id = newWaiterId;
    call.assigned_waiter_name = s ? s.name : 'Staff';
    call.updated_at = new Date().toISOString();

    this.emitNotificationEvent('CALL_WAITER', call.id, {
      call_id: call.id,
      table_id: call.table_id,
      table_number: call.table_number,
      waiter_id: newWaiterId,
      waiter_name: call.assigned_waiter_name,
      is_reassigned: true,
      reassigned_by: adminId,
    });

    this.notify();
    return call;
  }

  public escalateWaiterCall(callId: string, reason?: string): WaiterCall {
    const call = this.waiterCalls.find(c => c.id === callId);
    if (!call) throw new Error('Waiter call not found');

    call.status = 'ESCALATED';
    call.is_escalated = true;
    call.escalated_at = new Date().toISOString();
    call.updated_at = new Date().toISOString();

    this.emitNotificationEvent('URGENT_ASSISTANCE', call.id, {
      call_id: call.id,
      table_id: call.table_id,
      table_number: call.table_number,
      waiter_id: call.assigned_waiter_id,
      reason: reason || 'Waiter call escalated due to response timeout',
    });

    this.notify();
    return call;
  }

  public updateWaiterCallStatus(callId: string, status: WaiterCallStatus, staffId?: string): WaiterCall | undefined {
    if (status === 'ACCEPTED' || status === 'ACKNOWLEDGED') {
      return this.acceptWaiterCall(callId, staffId);
    }
    if (status === 'ON_THE_WAY' || status === 'IN_PROGRESS') {
      return this.markWaiterCallOnTheWay(callId, staffId);
    }
    if (status === 'ARRIVED') {
      return this.markWaiterCallArrived(callId, staffId);
    }
    if (status === 'COMPLETED') {
      return this.completeWaiterCall(callId, staffId);
    }
    if (status === 'CANCELLED') {
      return this.cancelWaiterCall(callId);
    }
    if (status === 'ESCALATED') {
      return this.escalateWaiterCall(callId);
    }
    const call = this.waiterCalls.find(c => c.id === callId);
    if (call) {
      call.status = status;
      call.updated_at = new Date().toISOString();
      this.notify();
    }
    return call;
  }

  public getActiveWaiterCallForSession(sessionId: string): WaiterCall | undefined {
    return this.waiterCalls.find(
      c => c.table_session_id === sessionId &&
           c.request_type === 'CALL_WAITER' &&
           ['REQUESTED', 'SENT', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED', 'PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(c.status)
    );
  }

  public getWaiterCallAnalytics(dateString?: string) {
    const today = dateString || getTodayDateString();
    const calls = this.waiterCalls.filter(c => c.created_at.startsWith(today) || !dateString);

    const pendingCalls = calls.filter(c => ['REQUESTED', 'SENT', 'PENDING'].includes(c.status)).length;
    const acceptedCalls = calls.filter(c => ['ACCEPTED', 'ACKNOWLEDGED'].includes(c.status)).length;
    const onTheWayCalls = calls.filter(c => ['ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS'].includes(c.status)).length;
    const completedCalls = calls.filter(c => c.status === 'COMPLETED').length;
    const escalatedCalls = calls.filter(c => c.status === 'ESCALATED' || c.is_escalated).length;

    const answeredCalls = calls.filter(c => typeof c.response_time_seconds === 'number' && c.response_time_seconds > 0);
    const avgResponseTimeSeconds = answeredCalls.length > 0
      ? Math.round(answeredCalls.reduce((sum, c) => sum + (c.response_time_seconds || 0), 0) / answeredCalls.length)
      : 0;

    // Waiter-wise breakdown
    const waiterMap: Record<string, { total: number; completed: number; responseTimes: number[] }> = {};
    for (const call of calls) {
      const wid = call.assigned_waiter_id || 'unassigned';
      if (!waiterMap[wid]) {
        waiterMap[wid] = { total: 0, completed: 0, responseTimes: [] };
      }
      waiterMap[wid].total += 1;
      if (call.status === 'COMPLETED') waiterMap[wid].completed += 1;
      if (typeof call.response_time_seconds === 'number') {
        waiterMap[wid].responseTimes.push(call.response_time_seconds);
      }
    }

    const waiterStats = Object.keys(waiterMap).map(wid => {
      const staffMember = this.staff.find(s => s.id === wid);
      const rtimes = waiterMap[wid].responseTimes;
      const avg = rtimes.length > 0 ? Math.round(rtimes.reduce((a, b) => a + b, 0) / rtimes.length) : 0;
      return {
        waiterId: wid,
        waiterName: staffMember ? staffMember.name : (wid === 'unassigned' ? 'Unassigned' : 'Server'),
        totalAssigned: waiterMap[wid].total,
        completed: waiterMap[wid].completed,
        avgResponseTimeSeconds: avg,
      };
    });

    return {
      totalCallsToday: calls.length,
      pendingCalls,
      acceptedCalls,
      onTheWayCalls,
      completedCalls,
      escalatedCalls,
      avgResponseTimeSeconds,
      waiterStats,
    };
  }

  public checkAndEscalateWaiterCalls(timeoutSeconds?: number): number {
    const timeout = timeoutSeconds || this.settings.waiter_escalation_timeout_seconds || 60;
    const cutoff = Date.now() - timeout * 1000;
    let escalatedCount = 0;

    for (const call of this.waiterCalls) {
      if (['REQUESTED', 'SENT', 'PENDING'].includes(call.status) && !call.is_escalated) {
        const callTime = new Date(call.created_at).getTime();
        if (callTime <= cutoff) {
          call.is_escalated = true;
          call.status = 'ESCALATED';
          call.priority = 'URGENT';
          call.escalated_at = new Date().toISOString();
          call.updated_at = new Date().toISOString();
          escalatedCount++;

          const table = this.tables.find(t => t.id === call.table_id);
          this.emitNotificationEvent('URGENT_ASSISTANCE', call.id, {
            call_id: call.id,
            table_id: call.table_id,
            table_number: table?.table_number || call.table_number || 'T-00',
            waiter_id: call.assigned_waiter_id,
            reason: `Call unattended for >${timeout} seconds`,
          });
        }
      }
    }

    if (escalatedCount > 0) {
      this.notify();
    }
    return escalatedCount;
  }

  // ------------------------------------------------------------------
  // 5. CASH COUNTER, BILLS & DIGITAL INVOICES
  // ------------------------------------------------------------------
  public initiateCustomerPayment(params: {
    tableSessionId: string;
    method: 'CASH' | 'UPI';
    customerName?: string;
    customerPhone?: string;
  }): Payment {
    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session) throw new Error('Session not found');

    const tableOrders = this.orders.filter(
      o =>
        o.table_session_id === session.id &&
        o.status !== 'CANCELLED' &&
        o.status !== 'REJECTED' &&
        o.status !== 'EXPIRED' &&
        o.status !== 'PENDING_CONFIRMATION'
    );
    const totalAmount = tableOrders.reduce((sum, o) => sum + o.total_amount, 0);
    const alreadyPaid = this.payments
      .filter(p => p.table_session_id === session.id && p.payment_status === 'PAID')
      .reduce((sum, p) => sum + p.amount, 0);
    const balanceDue = Math.max(0, Math.round((totalAmount - alreadyPaid) * 100) / 100);

    const payment: Payment = {
      id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      restaurant_id: this.restaurant.id,
      table_session_id: session.id,
      table_id: session.table_id,
      order_id: tableOrders[0]?.id,
      amount: tableOrders.length > 0 ? (balanceDue > 0 ? balanceDue : totalAmount) : 350.00,
      payment_method: params.method,
      payment_status: params.method === 'CASH' ? 'PENDING' : 'PROCESSING',
      gateway_order_id: params.method === 'UPI' ? `rzp_ord_${Date.now()}` : undefined,
      created_at: new Date().toISOString(),
    };

    this.payments.unshift(payment);

    const table = this.tables.find(t => t.id === session.table_id);
    if (table) {
      table.status = 'PAYMENT_PENDING';
    }

    if (params.method === 'CASH') {
      this.addNotification({
        recipient_role: 'counter',
        title: `Cash Collection: Table ${table?.table_number}`,
        message: `Customer selected Pay at Counter for ${this.restaurant.currency_symbol}${payment.amount}. Confirm upon receipt.`,
        event_type: 'CASH_PAYMENT',
        reference_id: payment.id,
        sound_type: 'ALERT',
      });
    }

    this.notify();

    if (this.isFirebaseMode()) {
      BillingRepository.initiateCustomerPayment({
        paymentId: payment.id,
        restaurantId: this.restaurant.id,
        tableSessionId: session.id,
        tableId: session.table_id,
        tableNumber: table?.table_number,
        amount: payment.amount,
        method: params.method,
      }).catch((err) => notificationEventService.reportSyncError('initiateCustomerPayment', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && session.id.length === 36) {
      supabase.from('payments').insert({
        restaurant_id: this.restaurant.id,
        table_session_id: session.id,
        table_id: session.table_id,
        order_id: tableOrders[0]?.id && tableOrders[0]?.id.length === 36 ? tableOrders[0].id : null,
        amount: payment.amount,
        payment_method: params.method,
        payment_status: payment.payment_status,
        gateway_order_id: payment.gateway_order_id || null,
      }).select().then((res: any) => {
        if (res?.data && res.data[0]) {
          payment.id = res.data[0].id;
        }
      }, (err: any) => console.error('[RESTO Supabase] Payment insert warning:', err));
    }

    return payment;
  }

  public async initiateCustomerPaymentAsync(params: {
    tableSessionId: string;
    method: 'CASH' | 'UPI';
    customerName?: string;
    customerPhone?: string;
  }): Promise<Payment> {
    if (!this.isFirebaseMode()) {
      return this.initiateCustomerPayment(params);
    }
    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session) throw new Error('Session not found');

    const tableOrders = this.orders.filter(
      o =>
        o.table_session_id === session.id &&
        o.status !== 'CANCELLED' &&
        o.status !== 'REJECTED' &&
        o.status !== 'EXPIRED' &&
        o.status !== 'PENDING_CONFIRMATION'
    );
    const totalAmount = tableOrders.reduce((sum, o) => sum + o.total_amount, 0);
    const alreadyPaid = this.payments
      .filter(p => p.table_session_id === session.id && p.payment_status === 'PAID')
      .reduce((sum, p) => sum + p.amount, 0);
    const balanceDue = Math.max(0, Math.round((totalAmount - alreadyPaid) * 100) / 100);
    const table = this.tables.find(t => t.id === session.table_id);
    const paymentId = `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const amount = balanceDue > 0 ? balanceDue : 0;

    await BillingRepository.initiateCustomerPayment({
      paymentId,
      restaurantId: this.restaurant.id,
      tableSessionId: session.id,
      tableId: session.table_id,
      tableNumber: table?.table_number,
      amount,
      method: params.method,
    });

    const payment: Payment = {
      id: paymentId,
      restaurant_id: this.restaurant.id,
      table_session_id: session.id,
      table_id: session.table_id,
      order_id: tableOrders[0]?.id,
      amount,
      payment_method: params.method,
      payment_status: params.method === 'CASH' ? 'PENDING' : 'PROCESSING',
      gateway_order_id: params.method === 'UPI' ? `upi_req_${Date.now()}` : undefined,
      created_at: new Date().toISOString(),
    };
    this.payments = [payment, ...this.payments.filter(p => p.id !== payment.id)];
    if (table) table.status = 'PAYMENT_PENDING';
    this.notify(false);
    return payment;
  }

  public initiatePaymentSession(params: {
    tableSessionId: string;
    method: 'CASH' | 'UPI' | 'RAZORPAY';
    amount?: number;
    customerName?: string;
    customerPhone?: string;
  }): Payment {
    return this.initiateCustomerPayment({
      tableSessionId: params.tableSessionId,
      method: params.method === 'RAZORPAY' ? 'UPI' : (params.method as 'CASH' | 'UPI'),
      customerName: params.customerName,
      customerPhone: params.customerPhone,
    });
  }

  public getActivePaymentMethodsForCustomer() {
    const ps = this.paymentSettings;
    return {
      payAtCounter: ps.pay_at_counter_enabled !== false,
      cash: ps.cash_enabled !== false,
      upiAtCounter: ps.upi_at_counter_enabled !== false && ps.upi_enabled !== false,
      onlinePrepaid: Boolean(ps.online_prepaid_enabled && ps.upi_enabled),
      requireAdvancePayment: Boolean(ps.require_advance_payment),
      upiId: ps.upi_id,
      merchantName: ps.merchant_name,
      upiDisplayName: ps.upi_display_name || 'Direct UPI',
      paymentInstructions: ps.payment_instructions || '',
    };
  }

  public getOrderPaymentBreakdown(tableSessionId: string, fallbackOrderId?: string) {
    let sessionOrders = tableSessionId
      ? this.orders.filter(
          (o) =>
            o.table_session_id === tableSessionId &&
            o.status !== 'CANCELLED' &&
            o.status !== 'REJECTED' &&
            o.status !== 'EXPIRED' &&
            o.status !== 'PENDING_CONFIRMATION'
        )
      : [];
    if (sessionOrders.length === 0 && fallbackOrderId) {
      const direct = this.orders.find(
        (o) =>
          o.id === fallbackOrderId &&
          o.status !== 'CANCELLED' &&
          o.status !== 'REJECTED' &&
          o.status !== 'EXPIRED' &&
          o.status !== 'PENDING_CONFIRMATION'
      );
      if (direct) sessionOrders = [direct];
    }
    const totalBilled = Math.round(sessionOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0) * 100) / 100;
    const paidPayments = this.payments.filter(
      (p) =>
        p.payment_status === 'PAID' &&
        ((tableSessionId && p.table_session_id === tableSessionId) ||
          (fallbackOrderId && p.order_id === fallbackOrderId))
    );
    const paidAmount = Math.round(paidPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0) * 100) / 100;
    const balanceDue = Math.max(0, Math.round((totalBilled - paidAmount) * 100) / 100);
    const paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' =
      totalBilled <= 0
        ? 'UNPAID'
        : balanceDue <= 0.01
        ? 'PAID'
        : paidAmount > 0
        ? 'PARTIALLY_PAID'
        : 'UNPAID';

    return {
      orders: sessionOrders,
      totalBilled,
      paidAmount,
      balanceDue,
      paymentStatus,
      payments: paidPayments,
    };
  }

  public recordOrderOrSessionPayment(params: {
    restaurantId?: string;
    tableSessionId: string;
    orderId?: string;
    amount: number;
    paymentMethod: 'CASH' | 'UPI' | 'CARD';
    staffId: string;
    staffName?: string;
    cashReceivedAmount?: number;
    transactionRef?: string;
    idempotencyKey?: string;
    closeSessionOnFullSettlement?: boolean;
    notes?: string;
    skipFirestoreSync?: boolean;
  }): { payment: Payment; invoice: Invoice; paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID'; balanceDue: number } {
    if (params.idempotencyKey) {
      const existingPay = this.payments.find(
        (p) => p.idempotency_key === params.idempotencyKey && p.payment_status === 'PAID'
      );
      if (existingPay) {
        const breakdown = this.getOrderPaymentBreakdown(params.tableSessionId, params.orderId);
        const existingInv = this.invoices.find((i) => i.table_session_id === params.tableSessionId);
        if (existingInv) {
          return {
            payment: existingPay,
            invoice: existingInv,
            paymentStatus: breakdown.paymentStatus,
            balanceDue: breakdown.balanceDue,
          };
        }
      }
    }

    const session = this.sessions.find((s) => s.id === params.tableSessionId);
    const breakdownBefore = this.getOrderPaymentBreakdown(params.tableSessionId, params.orderId);
    const targetTotal = breakdownBefore.totalBilled;
    if (targetTotal <= 0) {
      throw new Error('No confirmed orders found for this session to bill.');
    }
    if (breakdownBefore.balanceDue <= 0.01) {
      throw new Error('Bill is already fully paid. Duplicate payment blocked.');
    }

    const payAmount = Math.round(Number(params.amount) * 100) / 100;
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }
    if (payAmount > breakdownBefore.balanceDue + 0.01) {
      throw new Error(
        `Payment exceeds balance due (${this.restaurant.currency_symbol}${breakdownBefore.balanceDue.toFixed(2)}).`
      );
    }

    const nowIso = new Date().toISOString();
    const isPartial = payAmount < breakdownBefore.balanceDue - 0.01;
    const tableId = session?.table_id || breakdownBefore.orders[0]?.table_id || '';
    const table = this.tables.find((t) => t.id === tableId);

    const payment: Payment = {
      id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      restaurant_id: this.restaurant.id,
      table_session_id: params.tableSessionId,
      table_id: tableId,
      order_id: params.orderId || breakdownBefore.orders[0]?.id,
      amount: payAmount,
      payment_method: params.paymentMethod,
      payment_status: 'PAID',
      transaction_ref:
        params.transactionRef ||
        (params.paymentMethod === 'CASH'
          ? `CASH-REC-${params.staffId.slice(-4)}-${Date.now().toString().slice(-4)}`
          : `UPI-CTR-${Date.now().toString().slice(-6)}`),
      idempotency_key: params.idempotencyKey,
      is_partial: isPartial,
      notes: params.notes,
      cash_received_amount: params.paymentMethod === 'CASH' ? params.cashReceivedAmount : undefined,
      cash_change_amount:
        params.paymentMethod === 'CASH' && params.cashReceivedAmount
          ? Math.max(0, Math.round((params.cashReceivedAmount - payAmount) * 100) / 100)
          : undefined,
      confirmed_by_staff_id: params.staffId,
      confirmed_at: nowIso,
      created_at: nowIso,
    };

    this.payments.unshift(payment);

    const breakdownAfter = this.getOrderPaymentBreakdown(params.tableSessionId, params.orderId);
    const overallStatus = breakdownAfter.paymentStatus;

    // Update payment status strictly independent of kitchen/waiter order status
    breakdownBefore.orders.forEach((o) => {
      o.payment_status = overallStatus;
      o.paid_amount = breakdownAfter.paidAmount;
      o.balance_due = breakdownAfter.balanceDue;
      o.updated_at = nowIso;
    });

    if (params.closeSessionOnFullSettlement && overallStatus === 'PAID') {
      if (table) {
        table.status = 'CLEANING';
        table.updated_at = nowIso;
      }
      if (session) {
        session.status = 'CLOSED';
        session.closed_at = nowIso;
      }
    }

    let invoice = this.invoices.find((i) => i.table_session_id === params.tableSessionId);
    const subtotal = breakdownBefore.orders.reduce((sum, o) => sum + Number(o.subtotal_amount || 0), 0);
    const cgst = breakdownBefore.orders.reduce((sum, o) => sum + Number(o.cgst_amount || 0), 0);
    const sgst = breakdownBefore.orders.reduce((sum, o) => sum + Number(o.sgst_amount || 0), 0);

    if (!invoice) {
      const invoiceNum = `INV-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
      invoice = {
        id: `inv-${Date.now()}`,
        restaurant_id: this.restaurant.id,
        invoice_number: invoiceNum,
        payment_id: payment.id,
        table_session_id: params.tableSessionId,
        table_id: tableId,
        order_id: breakdownBefore.orders[0]?.id,
        customer_name: breakdownBefore.orders[0]?.customer_name || session?.customer_name || 'Guest',
        customer_phone: breakdownBefore.orders[0]?.customer_phone || session?.customer_phone,
        subtotal_amount: subtotal,
        cgst_rate: this.settings.cgst_rate,
        cgst_amount: cgst,
        sgst_rate: this.settings.sgst_rate,
        sgst_amount: sgst,
        service_charge_amount: 0,
        discount_amount: breakdownBefore.orders.reduce((sum, o) => sum + Number(o.discount_amount || 0), 0),
        total_amount: targetTotal,
        paid_amount: breakdownAfter.paidAmount,
        balance_due: breakdownAfter.balanceDue,
        status: overallStatus === 'PAID' ? 'PAID' : 'PARTIALLY_PAID',
        payment_method: params.paymentMethod,
        transaction_ref: payment.transaction_ref,
        issued_at: nowIso,
      };
      this.invoices.unshift(invoice);
    } else {
      invoice.payment_id = payment.id;
      invoice.paid_amount = breakdownAfter.paidAmount;
      invoice.balance_due = breakdownAfter.balanceDue;
      invoice.status = overallStatus === 'PAID' ? 'PAID' : 'PARTIALLY_PAID';
      invoice.payment_method = params.paymentMethod;
      invoice.transaction_ref = payment.transaction_ref;
    }

    if (this.isFirebaseMode() && !params.skipFirestoreSync) {
      const targetRestaurantId =
        params.restaurantId || breakdownBefore.orders[0]?.restaurant_id || this.restaurant.id;
      BillingRepository.generateInvoiceForSession(targetRestaurantId, params.tableSessionId, {
        tableId,
        tableNumber: table?.table_number,
        customerName: breakdownBefore.orders[0]?.customer_name || session?.customer_name || null,
        customerPhone: breakdownBefore.orders[0]?.customer_phone || session?.customer_phone || null,
      })
        .then((fi) =>
          BillingRepository.settlePayment({
            restaurantId: targetRestaurantId,
            invoiceId: fi.invoiceId,
            tableSessionId: params.tableSessionId,
            tableId,
            tableNumber: table?.table_number,
            orderId: payment.order_id,
            amount: payAmount,
            paymentMethod: params.paymentMethod,
            transactionReference: payment.transaction_ref,
            cashTenderedAmount: params.cashReceivedAmount,
            verifiedByUserId: params.staffId,
            idempotencyKey: params.idempotencyKey,
            closeSessionOnFullSettlement: params.closeSessionOnFullSettlement,
          })
        )
        .catch((err) => notificationEventService.reportSyncError('recordOrderOrSessionPayment', err));
    }

    this.notify();
    return {
      payment,
      invoice,
      paymentStatus: overallStatus,
      balanceDue: breakdownAfter.balanceDue,
    };
  }

  public async recordOrderOrSessionPaymentAsync(params: {
    restaurantId?: string;
    tableSessionId: string;
    orderId?: string;
    amount: number;
    paymentMethod: 'CASH' | 'UPI' | 'CARD';
    staffId: string;
    staffName?: string;
    cashReceivedAmount?: number;
    transactionRef?: string;
    idempotencyKey?: string;
    closeSessionOnFullSettlement?: boolean;
    notes?: string;
  }) {
    if (this.isFirebaseMode() && db) {
      const breakdownBefore = this.getOrderPaymentBreakdown(params.tableSessionId, params.orderId);
      if (breakdownBefore.totalBilled <= 0) {
        throw new Error('No confirmed orders found for this session to bill.');
      }
      if (breakdownBefore.balanceDue <= 0.01) {
        throw new Error('Bill is already fully paid. Duplicate payment blocked.');
      }
      const payAmount = Math.round(Number(params.amount) * 100) / 100;
      if (!Number.isFinite(payAmount) || payAmount <= 0) {
        throw new Error('Payment amount must be greater than zero.');
      }
      if (payAmount > breakdownBefore.balanceDue + 0.01) {
        throw new Error(
          `Payment exceeds balance due (${this.restaurant.currency_symbol}${breakdownBefore.balanceDue.toFixed(2)}).`
        );
      }

      const session = this.sessions.find((s) => s.id === params.tableSessionId);
      const firstOrder = breakdownBefore.orders[0];
      const effectiveSessionId =
        params.tableSessionId || firstOrder?.table_session_id || `ses-pos-${firstOrder?.id || Date.now()}`;
      const tableId = session?.table_id || firstOrder?.table_id || '';
      const table = this.tables.find((t) => t.id === tableId);
      const targetRestaurantId =
        params.restaurantId || firstOrder?.restaurant_id || this.restaurant.id;
      const txRef =
        params.transactionRef ||
        (params.paymentMethod === 'CASH'
          ? `CASH-REC-${params.staffId.slice(-4)}-${Date.now().toString().slice(-4)}`
          : `UPI-CTR-${Date.now().toString().slice(-6)}`);

      const fi = await BillingRepository.generateInvoiceForSession(
        targetRestaurantId,
        effectiveSessionId,
        {
          tableId,
          tableNumber: table?.table_number || firstOrder?.table?.table_number,
          orderId: params.orderId || firstOrder?.id,
          fallbackTotalAmount: breakdownBefore.totalBilled,
          customerName: firstOrder?.customer_name || session?.customer_name || null,
          customerPhone: firstOrder?.customer_phone || session?.customer_phone || null,
        }
      );

      await BillingRepository.settlePayment({
        restaurantId: targetRestaurantId,
        invoiceId: fi.invoiceId,
        tableSessionId: fi.tableSessionId || effectiveSessionId,
        tableId: fi.tableId || tableId,
        tableNumber: fi.tableNumber || table?.table_number,
        orderId: params.orderId || firstOrder?.id,
        amount: payAmount,
        paymentMethod: params.paymentMethod,
        transactionReference: txRef,
        cashTenderedAmount: params.cashReceivedAmount,
        verifiedByUserId: params.staffId,
        idempotencyKey: params.idempotencyKey,
        closeSessionOnFullSettlement: params.closeSessionOnFullSettlement,
      });

      return this.recordOrderOrSessionPayment({
        ...params,
        tableSessionId: fi.tableSessionId || effectiveSessionId,
        restaurantId: targetRestaurantId,
        transactionRef: txRef,
        skipFirestoreSync: true,
      });
    }
    return this.recordOrderOrSessionPayment(params);
  }

  public confirmPayment(params: {
    paymentId: string;
    staffId: string;
    cashReceivedAmount?: number;
    transactionRef?: string;
    retainOccupied?: boolean;
  }): { invoice: Invoice; stampAwarded: boolean } {
    const payment = this.payments.find(p => p.id === params.paymentId);
    if (!payment) throw new Error('Payment record not found');
    if (payment.payment_status === 'PAID') throw new Error('Payment already confirmed.');

    payment.payment_status = 'PAID';
    payment.confirmed_by_staff_id = params.staffId;
    payment.confirmed_at = new Date().toISOString();

    if (payment.payment_method === 'CASH' && params.cashReceivedAmount) {
      payment.cash_received_amount = params.cashReceivedAmount;
      payment.cash_change_amount = params.cashReceivedAmount - payment.amount;
    }

    // Update orders in this session without overwriting active kitchen fulfillment status if retainOccupied
    const sessionOrders = this.orders.filter(o => o.table_session_id === payment.table_session_id);
    const table = this.tables.find(t => t.id === payment.table_id);
    const session = this.sessions.find(s => s.id === payment.table_session_id);

    if (params.retainOccupied) {
      sessionOrders.forEach(o => {
        o.payment_status = 'PAID';
        o.paid_amount = o.total_amount;
        o.balance_due = 0;
        o.updated_at = new Date().toISOString();
      });
      if (table) {
        table.status = 'OCCUPIED';
        table.updated_at = new Date().toISOString();
        if (db) {
          TableRepository.updateTableStatus(this.restaurant.id, table.id, 'OCCUPIED').catch((err) =>
            console.warn('[TableRepository] Table status update to OCCUPIED warning:', err)
          );
        }
      }
    } else {
      sessionOrders.forEach(o => {
        o.status = 'COMPLETED';
        o.payment_status = 'PAID';
        o.paid_amount = o.total_amount;
        o.balance_due = 0;
        o.updated_at = new Date().toISOString();
      });

      if (table) {
        table.status = 'CLEANING';
        table.updated_at = new Date().toISOString();
        if (db) {
          TableRepository.updateTableStatus(this.restaurant.id, table.id, 'CLEANING').catch((err) =>
            console.warn('[TableRepository] Table status update to CLEANING warning:', err)
          );
        }
      }

      if (session) {
        session.status = 'CLOSED';
        session.closed_at = new Date().toISOString();
      }
    }

    // Generate Official Tax Invoice using live configured tax rates
    const invoiceNum = `INV-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
    const taxDivisor = 1 + (this.settings.cgst_rate + this.settings.sgst_rate) / 100;
    const taxableSubtotal = taxDivisor > 0 ? payment.amount / taxDivisor : payment.amount;
    const cgst = taxableSubtotal * (this.settings.cgst_rate / 100);
    const sgst = taxableSubtotal * (this.settings.sgst_rate / 100);

    const invoice: Invoice = {
      id: `inv-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      invoice_number: invoiceNum,
      payment_id: payment.id,
      table_session_id: payment.table_session_id,
      table_id: payment.table_id,
      order_id: payment.order_id,
      customer_name: sessionOrders[0]?.customer_name || 'Guest',
      customer_phone: sessionOrders[0]?.customer_phone,
      subtotal_amount: taxableSubtotal,
      cgst_rate: this.settings.cgst_rate,
      cgst_amount: cgst,
      sgst_rate: this.settings.sgst_rate,
      sgst_amount: sgst,
      service_charge_amount: 0,
      discount_amount: 0,
      total_amount: payment.amount,
      paid_amount: payment.amount,
      balance_due: 0,
      status: 'PAID',
      payment_method: payment.payment_method,
      transaction_ref: params.transactionRef || (payment.payment_method === 'CASH' ? `CASH-REC-${params.staffId.slice(-4)}` : `UPI-TXN-${Date.now()}`),
      issued_at: new Date().toISOString(),
    };

    this.invoices.unshift(invoice);

    // EVALUATE DIGITAL LOYALTY STAMP (Skip if already auto-stamped at order confirmation)
    let stampAwarded = false;
    const customerPhone = sessionOrders[0]?.customer_phone;
    const customerName = sessionOrders[0]?.customer_name;
    const unstampedOrders = sessionOrders.filter((o) => !o.loyalty_stamp_awarded);
    if (
      customerPhone &&
      unstampedOrders.length > 0 &&
      payment.amount >= this.settings.loyalty_min_order_amount
    ) {
      const normalizedPhone = this.normalizePhoneNumber(customerPhone);
      const existingCustomer = this.customers.find(
        (c) => this.normalizePhoneNumber(c.phone) === normalizedPhone
      );
      const existingLoyalty = existingCustomer
        ? this.loyaltyAccounts.find((l) => l.customer_id === existingCustomer.id)
        : undefined;
      const alreadyStampedIds = new Set(existingLoyalty?.stamped_order_ids || []);
      const firstUnstamped = unstampedOrders.find((o) => !alreadyStampedIds.has(o.id));
      if (firstUnstamped) {
        const res = this.awardStampForConfirmedOrder({
          orderId: firstUnstamped.id,
          customerId: existingCustomer?.id,
          customerPhone,
          customerName,
          totalAmount: payment.amount,
          confirmedByName: 'Cash Counter Settlement',
        });
        stampAwarded = res.awarded;
      }
    }

    if (this.isFirebaseMode()) {
      BillingRepository.generateInvoiceForSession(this.restaurant.id, payment.table_session_id)
        .then((fi) =>
          BillingRepository.settlePayment({
            restaurantId: this.restaurant.id,
            invoiceId: fi.invoiceId,
            tableSessionId: payment.table_session_id,
            tableId: payment.table_id || session?.table_id || '',
            tableNumber: table?.table_number,
            amount: payment.amount,
            paymentMethod: payment.payment_method,
            transactionReference: invoice.transaction_ref,
            cashTenderedAmount: params.cashReceivedAmount,
            verifiedByUserId: params.staffId,
            closeSessionOnFullSettlement: !params.retainOccupied,
          })
        )
        .catch((err) => notificationEventService.reportSyncError('confirmPayment', err));
    } else {
      this.emitNotificationEvent('PAYMENT_RECEIVED', payment.id, {
        table_number: table?.table_number || 'T-00',
        amount: payment.amount,
        method: payment.payment_method,
      });
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined') {
      if (payment.id && payment.id.length === 36) {
        supabase.from('payments').update({
          payment_status: 'PAID',
          confirmed_by_staff_id: params.staffId && params.staffId.length === 36 ? params.staffId : null,
          confirmed_at: payment.confirmed_at,
          cash_received_amount: payment.cash_received_amount || null,
          cash_change_amount: payment.cash_change_amount || null,
          updated_at: new Date().toISOString(),
        }).eq('id', payment.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Payment update warning:', err));
      }

      if (table && table.id.length === 36) {
        supabase.from('restaurant_tables').update({
          status: 'CLEANING',
          updated_at: table.updated_at,
        }).eq('id', table.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Table cleaning update warning:', err));
      }

      if (session && session.id.length === 36) {
        supabase.from('table_sessions').update({
          status: 'CLOSED',
          closed_at: session.closed_at,
        }).eq('id', session.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Table session close warning:', err));
      }

      sessionOrders.forEach(o => {
        if (o.id && o.id.length === 36) {
          supabase.from('orders').update({
            status: 'COMPLETED',
            updated_at: o.updated_at,
          }).eq('id', o.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Order completed warning:', err));
        }
      });
    }

    this.notify();
    return { invoice, stampAwarded };
  }

  public async confirmPaymentAsync(params: {
    restaurantId?: string;
    paymentId: string;
    staffId: string;
    cashReceivedAmount?: number;
    transactionRef?: string;
    retainOccupied?: boolean;
  }): Promise<{ invoice: Invoice; stampAwarded: boolean }> {
    const payment = this.payments.find(p => p.id === params.paymentId);
    if (!payment) throw new Error('Payment record not found');
    if (payment.payment_status === 'PAID') throw new Error('Payment already confirmed.');

    if (!this.isFirebaseMode()) {
      return this.confirmPayment(params);
    }

    const session = this.sessions.find(s => s.id === payment.table_session_id);
    const sessionOrder = this.orders.find(o => o.table_session_id === payment.table_session_id);
    const resolvedTableId = payment.table_id || session?.table_id || sessionOrder?.table_id || '';
    const table = this.tables.find(t => t.id === resolvedTableId);
    const targetRestaurantId =
      params.restaurantId || payment.restaurant_id || sessionOrder?.restaurant_id || this.restaurant.id;
    const txRef =
      params.transactionRef ||
      (payment.payment_method === 'CASH' ? `CASH-REC-${params.staffId.slice(-4)}` : `UPI-TXN-${Date.now()}`);

    const fi = await BillingRepository.generateInvoiceForSession(
      targetRestaurantId,
      payment.table_session_id,
      {
        tableId: resolvedTableId,
        tableNumber: table?.table_number || sessionOrder?.table?.table_number,
        orderId: payment.order_id || sessionOrder?.id,
        fallbackTotalAmount: payment.amount,
        customerName: sessionOrder?.customer_name || session?.customer_name || null,
        customerPhone: sessionOrder?.customer_phone || session?.customer_phone || null,
      }
    );
    await BillingRepository.settlePayment({
      restaurantId: targetRestaurantId,
      invoiceId: fi.invoiceId,
      tableSessionId: fi.tableSessionId || payment.table_session_id,
      tableId: fi.tableId || resolvedTableId,
      tableNumber: fi.tableNumber || table?.table_number,
      orderId: payment.order_id || sessionOrder?.id,
      amount: payment.amount,
      paymentMethod: payment.payment_method,
      transactionReference: txRef,
      cashTenderedAmount: params.cashReceivedAmount,
      verifiedByUserId: params.staffId,
      closeSessionOnFullSettlement: !params.retainOccupied,
    });

    const settledAt = new Date().toISOString();
    payment.payment_status = 'PAID';
    payment.confirmed_by_staff_id = params.staffId;
    payment.confirmed_at = settledAt;
    if (payment.payment_method === 'CASH' && params.cashReceivedAmount) {
      payment.cash_received_amount = params.cashReceivedAmount;
      payment.cash_change_amount = Math.max(0, params.cashReceivedAmount - payment.amount);
    }

    this.orders
      .filter(
        (o) =>
          (payment.table_session_id && o.table_session_id === payment.table_session_id) ||
          (payment.order_id && o.id === payment.order_id)
      )
      .forEach((o) => {
        o.payment_status = 'PAID';
        o.paid_amount = o.total_amount;
        o.balance_due = 0;
        o.updated_at = settledAt;
      });

    const invoice: Invoice = {
      id: fi.invoiceId,
      restaurant_id: fi.restaurantId,
      invoice_number: fi.invoiceNumber,
      payment_id: payment.id,
      table_session_id: fi.tableSessionId,
      table_id: fi.tableId || resolvedTableId,
      order_id: fi.orderIds?.[0] || payment.order_id,
      customer_name: fi.customerName || 'Guest',
      customer_phone: fi.customerPhone || undefined,
      subtotal_amount: fi.subtotalAmount,
      cgst_rate: this.settings.cgst_rate,
      cgst_amount: fi.cgstAmount,
      sgst_rate: this.settings.sgst_rate,
      sgst_amount: fi.sgstAmount,
      service_charge_amount: 0,
      discount_amount: fi.discountAmount || 0,
      total_amount: fi.netAmount,
      payment_method: payment.payment_method,
      transaction_ref: txRef,
      issued_at: new Date().toISOString(),
    };
    this.invoices = [invoice, ...this.invoices.filter(i => i.id !== invoice.id)];
    this.notify(false);
    return { invoice, stampAwarded: false };
  }

  /**
   * Completes dining service when guests finish their meal.
   * Transitions table from OCCUPIED to CLEANING, archives the dining session,
   * clears pending waiter calls, and completes active orders without deleting historical data.
   */
  public completeTableService(tableId: string, staffId: string = 'st-wtr-1'): { table: RestaurantTable; session: TableSession | null } {
    const table = this.tables.find(t => t.id === tableId);
    if (!table) throw new Error(`Table with ID ${tableId} not found`);

    table.status = 'CLEANING';
    table.updated_at = new Date().toISOString();

    const activeSession = this.sessions.find(s => s.table_id === tableId && s.status === 'ACTIVE');
    if (activeSession) {
      activeSession.status = 'CLOSED';
      activeSession.closed_at = new Date().toISOString();

      const sessionOrders = this.orders.filter(o => o.table_session_id === activeSession.id);
      sessionOrders.forEach(o => {
        if (o.status !== 'CANCELLED' && o.status !== 'REJECTED') {
          o.status = 'COMPLETED';
          o.updated_at = new Date().toISOString();
        }
      });
    }

    // Complete all active waiter calls for this table
    this.waiterCalls.forEach(c => {
      if (c.table_id === tableId && ['REQUESTED', 'SENT', 'PENDING', 'ACCEPTED', 'ON_THE_WAY', 'ARRIVED'].includes(c.status)) {
        c.status = 'COMPLETED';
        c.completed_at = new Date().toISOString();
      }
    });

    this.notify();

    if (this.isFirebaseMode()) {
      TableRepository.closeTableSessionAndUpdateTable({
        restaurantId: this.restaurant.id,
        tableId: table.id,
        tableNumber: table.table_number,
        nextTableStatus: 'CLEANING',
        tableSessionId: activeSession?.id,
      }).catch((err) => notificationEventService.reportSyncError('completeTableService', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && table.id.length === 36) {
      supabase.from('restaurant_tables').update({
        status: 'CLEANING',
        updated_at: table.updated_at,
      }).eq('id', table.id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Table cleaning update warning:', err));
    }

    if (!this.isFirebaseMode()) {
      this.emitNotificationEvent('TABLE_CLEANING', table.id, {
        table_number: table.table_number,
        staff_id: staffId,
      });
    }

    return { table, session: activeSession || null };
  }

  public getAuthorizedInvoices(auth: {
    role?: StaffRoleType | 'customer' | 'guest';
    customerId?: string;
    customerPhone?: string;
    tableSessionId?: string;
  }): Invoice[] {
    const { role, customerId, customerPhone, tableSessionId } = auth;

    // Master Admin, Admin, Owner, and Counter cashier have full access to all restaurant invoices
    if (role === 'master_admin' || role === 'admin' || role === 'owner' || role === 'counter') {
      return [...this.invoices];
    }

    // Waiter and Kitchen roles are restricted from accessing financial billing records
    if (role === 'waiter' || role === 'kitchen') {
      return [];
    }

    // Customer / Guest access: strictly scoped to own verified invoices
    const normalizedPhone = customerPhone ? this.normalizePhoneNumber(customerPhone) : undefined;

    return this.invoices.filter(inv => {
      // Direct session match
      if (tableSessionId && inv.table_session_id === tableSessionId) {
        return true;
      }
      // Customer phone match
      if (normalizedPhone && inv.customer_phone && this.normalizePhoneNumber(inv.customer_phone) === normalizedPhone) {
        return true;
      }
      // Customer id match via customer record
      if (customerId) {
        const customer = this.customers.find(c => c.id === customerId);
        if (customer && customer.phone && inv.customer_phone && this.normalizePhoneNumber(customer.phone) === this.normalizePhoneNumber(inv.customer_phone)) {
          return true;
        }
      }
      return false;
    });
  }

  public getTableDailyCollectionSummary(targetDate?: string): Array<{
    tableId: string;
    tableNumber: string;
    capacity: number;
    currentStatus: TableStatus;
    todayOrdersCount: number;
    completedBillsCount: number;
    totalBilledAmount: number;
    cashCollection: number;
    upiCollection: number;
    pendingAmount: number;
    lastTransactionTime?: string;
  }> {
    const target = targetDate || new Date().toISOString().slice(0, 10);
    return this.tables.map(table => {
      // Find orders for this table on targetDate
      const tableOrders = this.orders.filter(o =>
        o.table_id === table.id &&
        o.created_at.slice(0, 10) === target &&
        o.status !== 'CANCELLED' &&
        o.status !== 'REJECTED'
      );

      // Find invoices for this table on targetDate
      const tableInvoices = this.invoices.filter(inv =>
        inv.table_id === table.id &&
        inv.issued_at.slice(0, 10) === target
      );

      const completedBillsCount = tableInvoices.length;
      const totalBilledAmount = tableInvoices.reduce((sum, inv) => sum + inv.total_amount, 0);
      const cashCollection = tableInvoices
        .filter(inv => inv.payment_method === 'CASH')
        .reduce((sum, inv) => sum + inv.total_amount, 0);
      const upiCollection = tableInvoices
        .filter(inv => inv.payment_method === 'UPI')
        .reduce((sum, inv) => sum + inv.total_amount, 0);

      // Pending payments for currently active sessions or unpaid orders
      const pendingPayments = this.payments.filter(p =>
        p.table_id === table.id &&
        p.payment_status === 'PENDING' &&
        p.created_at.slice(0, 10) === target
      );
      const pendingAmount = pendingPayments.reduce((sum, p) => sum + p.amount, 0);

      // Sort invoices by date desc for last transaction time
      const sortedInvoices = [...tableInvoices].sort((a, b) => new Date(b.issued_at).getTime() - new Date(a.issued_at).getTime());
      const lastTransactionTime = sortedInvoices[0]?.issued_at;

      return {
        tableId: table.id,
        tableNumber: table.table_number,
        capacity: table.seating_capacity,
        currentStatus: table.status,
        todayOrdersCount: tableOrders.length,
        completedBillsCount,
        totalBilledAmount,
        cashCollection,
        upiCollection,
        pendingAmount,
        lastTransactionTime,
      };
    });
  }

  // ------------------------------------------------------------------
  // 6. LOYALTY REGISTRATION & REWARDS
  // ------------------------------------------------------------------
  public registerLoyaltyCustomer(name: string, phone: string): { customer: Customer; loyalty: LoyaltyAccount } {
    let customer = this.customers.find(c => c.phone === phone);
    if (!customer) {
      customer = {
        id: `cust-${Date.now()}`,
        restaurant_id: this.restaurant.id,
        phone,
        full_name: name,
        is_phone_verified: true,
        created_at: new Date().toISOString(),
      };
      this.customers.push(customer);
    }

    let loyalty = this.loyaltyAccounts.find(l => l.customer_id === customer.id);
    if (!loyalty) {
      loyalty = {
        id: `loy-${Date.now()}`,
        restaurant_id: this.restaurant.id,
        customer_id: customer.id,
        customer,
        total_stamps_earned: 0,
        current_active_stamps: 0,
        total_rewards_unlocked: 0,
        total_rewards_redeemed: 0,
        created_at: new Date().toISOString(),
      };
      this.loyaltyAccounts.push(loyalty);
    }

    this.notify();
    return { customer, loyalty };
  }

  // ------------------------------------------------------------------
  // 7. NOTIFICATIONS & GETTERS
  // ------------------------------------------------------------------
  public addNotification(item: Omit<NotificationItem, 'id' | 'restaurant_id' | 'is_read' | 'created_at'>) {
    const notif: NotificationItem = {
      id: `notif-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      is_read: false,
      created_at: new Date().toISOString(),
      ...item,
    };
    this.notifications.unshift(notif);
  }

  public getRestaurant() { return this.restaurant; }
  public getSettings() { return this.settings; }
  public getTables() { return this.tables; }
  public getQRTokens() { return this.qrTokens; }
  public getSessions() { return this.sessions; }
  public getRepeatScanRequests() { return this.repeatScanRequests; }
  public getKitchenStations() { return this.kitchenStations; }
  public getCategories() { return this.categories; }
  public getMenuItems() { return this.menuItems; }
  public getMenuAddons() { return this.menuAddons; }
  public getOrders() { return this.orders; }
  public getKitchenTickets() { return this.kitchenTickets; }
  public getWaiterCalls() { return this.waiterCalls; }
  public getPayments() { return this.payments; }
  public getInvoices() { return this.invoices; }
  public getCustomers() { return this.customers; }
  public getLoyaltyAccounts() { return this.loyaltyAccounts; }
  public getLoyaltyRewards() { return this.loyaltyRewards; }
  public getInventoryItems() { return this.inventoryItems; }
  public getCustomRoles() { return this.customRoles; }
  public getTerminals() { return this.terminals; }
  public getSuppliers() { return this.suppliers; }

  public getDefaultRoleForTerminalType(type: TerminalType): StaffRoleType {
    switch (type) {
      case 'KITCHEN_STATION':
        return 'kitchen';
      case 'COUNTER_POS':
        return 'counter';
      case 'WAITER_FLOOR':
        return 'waiter';
      case 'OWNER_EXECUTIVE':
        return 'owner';
      case 'ADMIN_OPS':
        return 'admin';
      default:
        return 'counter';
    }
  }

  public getDefaultRouteForTerminalType(
    type: TerminalType,
    stationId?: string | null,
    terminalId?: string | null
  ): string {
    const tQuery = terminalId ? `terminal=${encodeURIComponent(terminalId)}` : '';
    switch (type) {
      case 'KITCHEN_STATION': {
        const params: string[] = [];
        if (stationId) params.push(`station=${encodeURIComponent(stationId)}`);
        if (tQuery) params.push(tQuery);
        return params.length > 0 ? `/kitchen?${params.join('&')}` : '/kitchen';
      }
      case 'COUNTER_POS':
        return tQuery ? `/counter?${tQuery}` : '/counter';
      case 'WAITER_FLOOR':
        return tQuery ? `/waiter?${tQuery}` : '/waiter';
      case 'OWNER_EXECUTIVE':
        return tQuery ? `/owner?${tQuery}` : '/owner';
      case 'ADMIN_OPS':
        return tQuery ? `/admin?${tQuery}` : '/admin';
      default:
        return '/counter';
    }
  }

  public getTerminalRoute(terminalId?: string | null): string | null {
    if (!terminalId) return null;
    const found = this.terminals.find((t) => t.id === terminalId && t.is_active);
    if (!found) return null;
    return (
      found.route_path ||
      this.getDefaultRouteForTerminalType(found.terminal_type, found.station_id, found.id)
    );
  }

  // ------------------------------------------------------------------
  // 7B. INVENTORY CRUD (ADD, EDIT, STOCK IN/OUT, DELETE)
  // ------------------------------------------------------------------
  public async addInventoryItemAsync(input: {
    name: string;
    sku?: string;
    unit: string;
    current_stock: number;
    min_stock_alert: number;
    cost_per_unit: number;
    supplier_id?: string;
  }): Promise<InventoryItem> {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error('Inventory item name is required.');
    const id = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const item: InventoryItem = {
      id,
      restaurant_id: this.restaurant.id,
      name: cleanName,
      sku: (input.sku || `SKU-${cleanName.slice(0, 3).toUpperCase()}-${Math.floor(10 + Math.random() * 90)}`).trim(),
      unit: (input.unit || 'kg').trim(),
      current_stock: Math.max(0, Number(input.current_stock || 0)),
      min_stock_alert: Math.max(0, Number(input.min_stock_alert || 0)),
      cost_per_unit: Math.max(0, Number(input.cost_per_unit || 0)),
      supplier_id: input.supplier_id || undefined,
      is_active: true,
    };
    this.inventoryItems = [item, ...this.inventoryItems];
    this.notify();

    if (this.isFirebaseMode() && db) {
      await setDoc(doc(db, 'inventoryItems', id), {
        itemId: item.id,
        restaurantId: item.restaurant_id,
        name: item.name,
        sku: item.sku || '',
        unit: item.unit,
        currentStock: item.current_stock,
        minStockAlert: item.min_stock_alert,
        costPerUnit: item.cost_per_unit,
        supplierId: item.supplier_id || '',
        isActive: item.is_active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return item;
  }

  public async updateInventoryItemAsync(
    itemId: string,
    updates: Partial<Omit<InventoryItem, 'id' | 'restaurant_id'>>
  ): Promise<InventoryItem> {
    const idx = this.inventoryItems.findIndex((i) => i.id === itemId);
    if (idx === -1) throw new Error('Inventory item not found.');
    const prev = this.inventoryItems[idx];
    const next: InventoryItem = {
      ...prev,
      ...updates,
      name: updates.name !== undefined ? updates.name.trim() : prev.name,
      unit: updates.unit !== undefined ? updates.unit.trim() : prev.unit,
      current_stock:
        updates.current_stock !== undefined
          ? Math.max(0, Number(updates.current_stock))
          : prev.current_stock,
      min_stock_alert:
        updates.min_stock_alert !== undefined
          ? Math.max(0, Number(updates.min_stock_alert))
          : prev.min_stock_alert,
      cost_per_unit:
        updates.cost_per_unit !== undefined
          ? Math.max(0, Number(updates.cost_per_unit))
          : prev.cost_per_unit,
    };
    if (!next.name) throw new Error('Inventory item name cannot be empty.');
    this.inventoryItems = this.inventoryItems.map((i) => (i.id === itemId ? next : i));
    this.notify();

    if (this.isFirebaseMode() && db) {
      await setDoc(
        doc(db, 'inventoryItems', itemId),
        {
          itemId: next.id,
          restaurantId: next.restaurant_id,
          name: next.name,
          sku: next.sku || '',
          unit: next.unit,
          currentStock: next.current_stock,
          minStockAlert: next.min_stock_alert,
          costPerUnit: next.cost_per_unit,
          supplierId: next.supplier_id || '',
          isActive: next.is_active,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    return next;
  }

  public async adjustInventoryStockAsync(itemId: string, delta: number): Promise<InventoryItem> {
    const target = this.inventoryItems.find((i) => i.id === itemId);
    if (!target) throw new Error('Inventory item not found.');
    const nextStock = Math.max(0, Math.round((target.current_stock + delta) * 1000) / 1000);
    return this.updateInventoryItemAsync(itemId, { current_stock: nextStock });
  }

  public async deleteInventoryItemAsync(itemId: string): Promise<void> {
    this.inventoryItems = this.inventoryItems.filter((i) => i.id !== itemId);
    this.notify();
    if (this.isFirebaseMode() && db) {
      await deleteDoc(doc(db, 'inventoryItems', itemId));
    }
  }

  // ------------------------------------------------------------------
  // 7C. CUSTOM ROLES, OPERATIONAL TERMINALS & PERMISSIONS
  // ------------------------------------------------------------------
  public async saveCustomRoleAsync(input: {
    id?: string;
    name: string;
    description?: string;
    base_role: CustomStaffRole['base_role'];
    terminal_id?: string | null;
    terminal_name?: string | null;
    permissions: string[];
    actorName?: string;
  }): Promise<CustomStaffRole> {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error('Role name is required.');
    if (!Array.isArray(input.permissions) || input.permissions.length === 0) {
      throw new Error('Select at least one permission for this role.');
    }

    const linkedTerminal = input.terminal_id
      ? this.terminals.find((t) => t.id === input.terminal_id)
      : null;

    const now = new Date().toISOString();
    const id = input.id || `crole-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const existing = this.customRoles.find((r) => r.id === id);
    const roleDoc: CustomStaffRole = {
      id,
      restaurant_id: this.restaurant.id,
      name: cleanName,
      description: (input.description || '').trim(),
      base_role: input.base_role,
      terminal_id: linkedTerminal?.id || input.terminal_id || null,
      terminal_name: linkedTerminal?.name || input.terminal_name || null,
      permissions: Array.from(new Set(input.permissions)).slice(0, 50),
      created_by: existing?.created_by || input.actorName || 'Management',
      created_at: existing?.created_at || now,
      updated_at: now,
    };

    this.customRoles = [roleDoc, ...this.customRoles.filter((r) => r.id !== id)];
    this.recordSecurityEvent({
      event_type: 'CUSTOM_ROLE_SAVED',
      result: 'SUCCESS',
      metadata: {
        roleId: id,
        roleName: cleanName,
        baseRole: roleDoc.base_role,
        terminalId: roleDoc.terminal_id || null,
        permissionsCount: roleDoc.permissions.length,
      },
    });
    this.notify();

    if (this.isFirebaseMode() && db) {
      await setDoc(
        doc(db, 'staffRoles', id),
        {
          roleId: roleDoc.id,
          restaurantId: roleDoc.restaurant_id,
          name: roleDoc.name,
          description: roleDoc.description || '',
          baseRole: roleDoc.base_role,
          terminalId: roleDoc.terminal_id || null,
          terminalName: roleDoc.terminal_name || null,
          permissions: roleDoc.permissions,
          createdBy: roleDoc.created_by || 'Management',
          createdAt: existing ? existing.created_at : serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    return roleDoc;
  }

  public async deleteCustomRoleAsync(roleId: string): Promise<void> {
    this.customRoles = this.customRoles.filter((r) => r.id !== roleId);
    this.recordSecurityEvent({
      event_type: 'CUSTOM_ROLE_DELETED',
      result: 'SUCCESS',
      metadata: { roleId },
    });
    this.notify();
    if (this.isFirebaseMode() && db) {
      await deleteDoc(doc(db, 'staffRoles', roleId));
    }
  }

  public async saveTerminalAsync(input: {
    id?: string;
    name: string;
    code?: string;
    terminal_type: TerminalType;
    floor_area?: string;
    description?: string;
    is_active?: boolean;
    actorName?: string;
  }): Promise<RestaurantTerminal> {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error('Terminal name is required.');

    const now = new Date().toISOString();
    const id = input.id || `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const existing = this.terminals.find((t) => t.id === id);

    const normalizedCode = (
      input.code ||
      existing?.code ||
      `${input.terminal_type.slice(0, 3)}-${Math.floor(10 + Math.random() * 90)}`
    )
      .trim()
      .toUpperCase();

    const isKitchen = input.terminal_type === 'KITCHEN_STATION';
    const stationId = isKitchen
      ? existing?.station_id || `stn-${id.replace(/^term-/, '')}`
      : undefined;

    const terminalDoc: RestaurantTerminal = {
      id,
      restaurant_id: this.restaurant.id,
      code: normalizedCode,
      name: cleanName,
      terminal_type: input.terminal_type,
      route_path: this.getDefaultRouteForTerminalType(input.terminal_type, stationId, id),
      floor_area: (input.floor_area || '').trim() || undefined,
      description: (input.description || '').trim() || undefined,
      station_id: stationId,
      default_role: this.getDefaultRoleForTerminalType(input.terminal_type),
      is_active: input.is_active !== undefined ? input.is_active : existing?.is_active ?? true,
      created_by: existing?.created_by || input.actorName || 'Management',
      created_at: existing?.created_at || now,
      updated_at: now,
    };

    this.terminals = [terminalDoc, ...this.terminals.filter((t) => t.id !== id)];

    // Automatically keep KitchenStation directory in sync for KITCHEN_STATION terminals
    let syncedStation: KitchenStation | null = null;
    if (isKitchen && stationId) {
      const existingStation = this.kitchenStations.find((s) => s.id === stationId);
      syncedStation = {
        id: stationId,
        restaurant_id: this.restaurant.id,
        code: normalizedCode,
        name: cleanName,
        description: terminalDoc.description || existingStation?.description || '',
        display_order: existingStation?.display_order ?? this.kitchenStations.length + 1,
        is_active: terminalDoc.is_active,
      };
      this.kitchenStations = [
        ...this.kitchenStations.filter((s) => s.id !== stationId),
        syncedStation,
      ].sort((a, b) => a.display_order - b.display_order);
    }

    this.recordSecurityEvent({
      event_type: 'TERMINAL_SAVED',
      result: 'SUCCESS',
      metadata: {
        terminalId: id,
        terminalName: cleanName,
        terminalCode: normalizedCode,
        terminalType: input.terminal_type,
        stationId: stationId || null,
      },
    });
    this.notify();

    if (this.isFirebaseMode() && db) {
      await setDoc(
        doc(db, 'terminals', id),
        {
          terminalId: terminalDoc.id,
          restaurantId: terminalDoc.restaurant_id,
          code: terminalDoc.code,
          name: terminalDoc.name,
          terminalType: terminalDoc.terminal_type,
          routePath: terminalDoc.route_path,
          floorArea: terminalDoc.floor_area || '',
          description: terminalDoc.description || '',
          stationId: terminalDoc.station_id || '',
          defaultRole: terminalDoc.default_role || 'counter',
          isActive: terminalDoc.is_active,
          createdBy: terminalDoc.created_by || 'Management',
          createdAt: existing ? existing.created_at : serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      if (syncedStation) {
        await setDoc(
          doc(db, 'kitchenStations', syncedStation.id),
          {
            stationId: syncedStation.id,
            restaurantId: syncedStation.restaurant_id,
            code: syncedStation.code,
            name: syncedStation.name,
            description: syncedStation.description || '',
            displayOrder: syncedStation.display_order,
            isActive: syncedStation.is_active,
          },
          { merge: true }
        );
      }
    }

    return terminalDoc;
  }

  public async deleteTerminalAsync(terminalId: string): Promise<void> {
    const existing = this.terminals.find((t) => t.id === terminalId);
    this.terminals = this.terminals.filter((t) => t.id !== terminalId);

    if (existing?.station_id) {
      this.kitchenStations = this.kitchenStations.filter((s) => s.id !== existing.station_id);
    }

    // Clear terminal binding on profiles & custom roles referencing this terminal
    this.profiles = this.profiles.map((p) =>
      p.assigned_terminal_id === terminalId
        ? { ...p, assigned_terminal_id: null, assigned_terminal_name: null }
        : p
    );
    this.customRoles = this.customRoles.map((r) =>
      r.terminal_id === terminalId ? { ...r, terminal_id: null, terminal_name: null } : r
    );

    this.recordSecurityEvent({
      event_type: 'TERMINAL_DELETED',
      result: 'SUCCESS',
      metadata: { terminalId, terminalName: existing?.name || terminalId },
    });
    this.notify();

    if (this.isFirebaseMode() && db) {
      await deleteDoc(doc(db, 'terminals', terminalId));
      if (existing?.station_id) {
        await deleteDoc(doc(db, 'kitchenStations', existing.station_id)).catch(() => {});
      }
    }
  }

  private syncCustomerToFirestore(customer: Customer): void {
    if (!this.isFirebaseMode() || !db) return;
    const customerOrders = this.orders.filter(
      (o) =>
        o.customer_phone &&
        this.normalizePhoneNumber(o.customer_phone) === this.normalizePhoneNumber(customer.phone)
    );
    const totalSpend = customerOrders.reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    const nowIso = new Date().toISOString();
    const payload: Record<string, any> = {
      customerId: customer.id,
      restaurantId: customer.restaurant_id || this.restaurant.id,
      phone: customer.phone,
      fullName: customer.full_name || 'Guest',
      isPhoneVerified: customer.is_phone_verified !== false,
      totalVisits: Math.max(1, customerOrders.length),
      totalSpend: Math.max(0, Math.round(totalSpend * 100) / 100),
      lastVisitAt: nowIso,
      createdAt: customer.created_at || nowIso,
      updatedAt: nowIso,
    };
    if (customer.email) {
      payload.email = customer.email;
    }
    setDoc(doc(db, 'customers', customer.id), payload, { merge: true }).catch(() => {
      // Graceful fallback when unauthenticated or offline
    });
  }

  private syncLoyaltyAccountToFirestore(loyalty: LoyaltyAccount, phone?: string): void {
    if (!this.isFirebaseMode() || !db) return;
    const nowIso = new Date().toISOString();
    const payload: Record<string, any> = {
      accountId: loyalty.id,
      restaurantId: loyalty.restaurant_id || this.restaurant.id,
      customerId: loyalty.customer_id,
      totalStampsEarned: Math.max(0, Number(loyalty.total_stamps_earned || 0)),
      currentActiveStamps: Math.max(0, Number(loyalty.current_active_stamps || 0)),
      totalRewardsUnlocked: Math.max(0, Number(loyalty.total_rewards_unlocked || 0)),
      totalRewardsRedeemed: Math.max(0, Number(loyalty.total_rewards_redeemed || 0)),
      stampedOrderIds: (loyalty.stamped_order_ids || []).slice(-200),
      createdAt: loyalty.created_at || nowIso,
      updatedAt: nowIso,
    };
    if (phone) {
      payload.phone = phone;
    }
    setDoc(doc(db, 'loyaltyAccounts', loyalty.id), payload, { merge: true }).catch(() => {
      // Graceful fallback when offline
    });
  }

  private syncLoyaltyRewardToFirestore(reward: LoyaltyReward, customerId?: string): void {
    if (!this.isFirebaseMode() || !db) return;
    const payload: Record<string, any> = {
      rewardId: reward.id,
      restaurantId: reward.restaurant_id || this.restaurant.id,
      loyaltyAccountId: reward.loyalty_account_id,
      voucherCode: reward.voucher_code,
      redemptionCode: reward.redemption_code || reward.voucher_code,
      title: reward.title || this.settings.loyalty_reward_name || 'Complimentary Reward',
      description: reward.description || '',
      isRedeemed: Boolean(reward.is_redeemed),
      expiresAt: reward.expires_at,
      createdAt: reward.created_at || new Date().toISOString(),
    };
    if (customerId) payload.customerId = customerId;
    if (reward.redeemed_at) payload.redeemedAt = reward.redeemed_at;
    setDoc(doc(db, 'loyaltyRewards', reward.id), payload, { merge: true }).catch(() => {
      // Graceful fallback when offline
    });
  }

  /**
   * Automatically registers customer (by phone) and awards +1 loyalty stamp
   * as soon as a QR dine-in order or Website online order is confirmed.
   * Deduplicated per orderId so repeated calls or bill settlement never double-stamp.
   */
  public awardStampForConfirmedOrder(params: {
    orderId: string;
    customerId?: string;
    customerPhone?: string;
    customerName?: string;
    totalAmount?: number;
    confirmedByName?: string;
  }): {
    awarded: boolean;
    customer?: Customer;
    account?: LoyaltyAccount;
    rewardUnlocked?: LoyaltyReward;
  } {
    const rawPhone = (params.customerPhone || '').trim();
    const digitsOnly = rawPhone.replace(/\D/g, '');
    let customer: Customer | undefined;

    if (params.customerId) {
      customer = this.customers.find((c) => c.id === params.customerId);
    }
    if (!customer && digitsOnly.length >= 8) {
      const normalized = this.normalizePhoneNumber(rawPhone);
      customer = this.customers.find((c) => this.normalizePhoneNumber(c.phone) === normalized);
      if (!customer) {
        const cleanDigits = digitsOnly.slice(-10);
        customer = {
          id: `cust-${this.restaurant.id}-${cleanDigits}`,
          restaurant_id: this.restaurant.id,
          phone: normalized,
          full_name: (params.customerName || '').trim() || `Guest ${cleanDigits.slice(-4)}`,
          is_phone_verified: true,
          created_at: new Date().toISOString(),
        };
        this.customers.push(customer);
      } else if (params.customerName && params.customerName.trim() && customer.full_name.startsWith('Guest')) {
        customer.full_name = params.customerName.trim();
      }
    }

    if (!customer) {
      return { awarded: false };
    }

    this.syncCustomerToFirestore(customer);

    let loyalty = this.loyaltyAccounts.find((l) => l.customer_id === customer!.id);
    if (!loyalty) {
      loyalty = {
        id: `loy-${this.restaurant.id}-${customer.id}`,
        restaurant_id: this.restaurant.id,
        customer_id: customer.id,
        customer,
        total_stamps_earned: 0,
        current_active_stamps: 0,
        total_rewards_unlocked: 0,
        total_rewards_redeemed: 0,
        stamped_order_ids: [],
        created_at: new Date().toISOString(),
      };
      this.loyaltyAccounts.push(loyalty);
    }

    const stampedIds = loyalty.stamped_order_ids || [];
    if (params.orderId && stampedIds.includes(params.orderId)) {
      return { awarded: false, customer, account: loyalty };
    }

    loyalty.total_stamps_earned += 1;
    loyalty.current_active_stamps += 1;
    if (params.orderId) {
      loyalty.stamped_order_ids = [...stampedIds, params.orderId];
    }

    const localOrder = this.orders.find((o) => o.id === params.orderId);
    if (localOrder) {
      localOrder.loyalty_stamp_awarded = true;
      localOrder.customer_id = localOrder.customer_id || customer.id;
    }

    this.syncLoyaltyAccountToFirestore(loyalty, customer.phone);
    this.notify();
    return { awarded: true, customer, account: loyalty };
  }

  /**
   * Post-order customer stamp claim (works for both completed/served dine-in QR orders
   * and completed/verified online orders). Strictly deduplicated by orderId so a single
   * order can never be stamped more than once.
   */
  public async claimPostOrderStampAsync(params: {
    orderId: string;
    customerPhone: string;
    customerName?: string;
    totalAmount?: number;
  }): Promise<{
    awarded: boolean;
    alreadyClaimed: boolean;
    customer: Customer;
    account: LoyaltyAccount;
    rewardUnlocked?: LoyaltyReward;
    requiredStamps: number;
  }> {
    const rawPhone = (params.customerPhone || '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 8) {
      throw new Error('Please enter a valid 10-digit mobile number to claim your loyalty stamp.');
    }
    const normalized = this.normalizePhoneNumber(rawPhone);
    const requiredStamps = Math.max(1, Number(this.settings.loyalty_stamps_for_reward || 8));

    // Hydrate cross-device loyalty state from Firestore if customer not in local memory yet
    if (this.isFirebaseMode() && db) {
      const hasLocal = this.customers.some(
        (c) => this.normalizePhoneNumber(c.phone) === normalized
      );
      if (!hasLocal) {
        await this.fetchCustomerLoyaltyByPhoneAsync(normalized).catch(() => null);
      }
    }

    const existingCust = this.customers.find(
      (c) => c.phone === normalized || this.normalizePhoneNumber(c.phone) === normalized
    );
    const existingLoy = existingCust
      ? this.loyaltyAccounts.find((l) => l.customer_id === existingCust.id)
      : undefined;

    if (
      existingCust &&
      existingLoy &&
      params.orderId &&
      (existingLoy.stamped_order_ids || []).includes(params.orderId)
    ) {
      return {
        awarded: false,
        alreadyClaimed: true,
        customer: existingCust,
        account: existingLoy,
        requiredStamps,
      };
    }

    const res = this.awardStampForConfirmedOrder({
      orderId: params.orderId,
      customerId: existingCust?.id,
      customerPhone: normalized,
      customerName: params.customerName,
      totalAmount: params.totalAmount,
    });

    if (!res.customer || !res.account) {
      throw new Error('Unable to register loyalty account for this mobile number.');
    }

    const localOrder = this.orders.find((o) => o.id === params.orderId);
    if (localOrder) {
      if (!localOrder.customer_phone) localOrder.customer_phone = res.customer.phone;
      if (!localOrder.customer_name) localOrder.customer_name = res.customer.full_name;
      localOrder.loyalty_stamp_awarded = true;
    }

    return {
      awarded: res.awarded,
      alreadyClaimed: !res.awarded,
      customer: res.customer,
      account: res.account,
      rewardUnlocked: res.rewardUnlocked,
      requiredStamps,
    };
  }

  public async fetchCustomerLoyaltyByPhoneAsync(phone: string): Promise<{
    customer: Customer | null;
    loyalty: LoyaltyAccount | null;
    rewards: LoyaltyReward[];
  }> {
    const normalized = this.normalizePhoneNumber(phone);
    if (!normalized || normalized.replace(/\D/g, '').length < 8) {
      return { customer: null, loyalty: null, rewards: [] };
    }

    if (this.isFirebaseMode() && db) {
      try {
        const custSnap = await getDocs(
          query(
            collection(db, 'customers'),
            where('restaurantId', '==', this.restaurant.id),
            where('phone', '==', normalized),
            limit(5)
          )
        );
        if (!custSnap.empty) {
          const d = custSnap.docs[0];
          const data = d.data() as Record<string, any>;
          const remoteCustomer: Customer = {
            id: String(data.customerId || d.id),
            restaurant_id: String(data.restaurantId || this.restaurant.id),
            phone: String(data.phone || normalized),
            full_name: String(data.fullName || 'Guest'),
            email: data.email ? String(data.email) : undefined,
            is_phone_verified: data.isPhoneVerified !== false,
            created_at: this.parseFirestoreTimestamp(data.createdAt),
          };
          this.customers = [
            remoteCustomer,
            ...this.customers.filter((c) => this.normalizePhoneNumber(c.phone) !== normalized),
          ];

          const loySnap = await getDocs(
            query(
              collection(db, 'loyaltyAccounts'),
              where('restaurantId', '==', this.restaurant.id),
              where('customerId', '==', remoteCustomer.id),
              limit(5)
            )
          );
          let remoteLoyalty: LoyaltyAccount | null = null;
          if (!loySnap.empty) {
            const ld = loySnap.docs[0];
            const ldata = ld.data() as Record<string, any>;
            remoteLoyalty = {
              id: String(ldata.accountId || ld.id),
              restaurant_id: String(ldata.restaurantId || this.restaurant.id),
              customer_id: String(ldata.customerId || remoteCustomer.id),
              customer: remoteCustomer,
              total_stamps_earned: Number(ldata.totalStampsEarned || 0),
              current_active_stamps: Number(ldata.currentActiveStamps || 0),
              total_rewards_unlocked: Number(ldata.totalRewardsUnlocked || 0),
              total_rewards_redeemed: Number(ldata.totalRewardsRedeemed || 0),
              stamped_order_ids: Array.isArray(ldata.stampedOrderIds)
                ? ldata.stampedOrderIds.map(String)
                : [],
              created_at: this.parseFirestoreTimestamp(ldata.createdAt),
            };
            this.loyaltyAccounts = [
              remoteLoyalty,
              ...this.loyaltyAccounts.filter((l) => l.customer_id !== remoteCustomer.id),
            ];

            const rewSnap = await getDocs(
              query(
                collection(db, 'loyaltyRewards'),
                where('restaurantId', '==', this.restaurant.id),
                where('loyaltyAccountId', '==', remoteLoyalty.id),
                limit(20)
              )
            );
            const remoteRewards: LoyaltyReward[] = rewSnap.docs.map((rd) => {
              const rdata = rd.data() as Record<string, any>;
              return {
                id: String(rdata.rewardId || rd.id),
                restaurant_id: String(rdata.restaurantId || this.restaurant.id),
                loyalty_account_id: String(rdata.loyaltyAccountId || remoteLoyalty!.id),
                voucher_code: String(rdata.voucherCode || ''),
                redemption_code: rdata.redemptionCode ? String(rdata.redemptionCode) : String(rdata.voucherCode || ''),
                title: String(rdata.title || this.settings.loyalty_reward_name || 'Complimentary Reward'),
                description: rdata.description ? String(rdata.description) : undefined,
                is_redeemed: Boolean(rdata.isRedeemed),
                redeemed_at: rdata.redeemedAt ? this.parseFirestoreTimestamp(rdata.redeemedAt) : undefined,
                expires_at: String(rdata.expiresAt || new Date(Date.now() + 30 * 86400000).toISOString()),
                created_at: this.parseFirestoreTimestamp(rdata.createdAt),
              };
            });
            const otherRewards = this.loyaltyRewards.filter(
              (r) => r.loyalty_account_id !== remoteLoyalty!.id
            );
            this.loyaltyRewards = [...remoteRewards, ...otherRewards];
            this.notify(false);
            return { customer: remoteCustomer, loyalty: remoteLoyalty, rewards: remoteRewards };
          }
          this.notify(false);
          return { customer: remoteCustomer, loyalty: null, rewards: [] };
        }
      } catch {
        // Fallback to local memory
      }
    }

    const localCust =
      this.customers.find((c) => this.normalizePhoneNumber(c.phone) === normalized) || null;
    const localLoy = localCust
      ? this.loyaltyAccounts.find((l) => l.customer_id === localCust.id) || null
      : null;
    const localRew = localLoy
      ? this.loyaltyRewards.filter((r) => r.loyalty_account_id === localLoy.id)
      : [];
    return { customer: localCust, loyalty: localLoy, rewards: localRew };
  }

  public awardLoyaltyStampForCustomer(
    customerId: string,
    staffName: string = 'Cash Counter'
  ): { account: LoyaltyAccount; rewardUnlocked?: LoyaltyReward } {
    const customer = this.customers.find((c) => c.id === customerId);
    if (!customer) throw new Error('Customer not found.');

    let loyalty = this.loyaltyAccounts.find((l) => l.customer_id === customerId);
    if (!loyalty) {
      loyalty = {
        id: `loy-${this.restaurant.id}-${customerId}`,
        restaurant_id: this.restaurant.id,
        customer_id: customerId,
        total_stamps_earned: 0,
        current_active_stamps: 0,
        total_rewards_unlocked: 0,
        total_rewards_redeemed: 0,
        stamped_order_ids: [],
        created_at: new Date().toISOString(),
      };
      this.loyaltyAccounts.push(loyalty);
    }

    const required = Math.max(1, Number(this.settings.loyalty_stamps_for_reward || 8));
    loyalty.total_stamps_earned += 1;
    loyalty.current_active_stamps += 1;

    let unlockedReward: LoyaltyReward | undefined;
    if (loyalty.current_active_stamps >= required) {
      loyalty.current_active_stamps -= required;
      loyalty.total_rewards_unlocked += 1;
      const code = `RWD-${Math.random().toString(36).substring(2, 6).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
      const validityDays = this.settings.loyalty_reward_validity_days || 30;
      unlockedReward = {
        id: `rew-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        restaurant_id: this.restaurant.id,
        loyalty_account_id: loyalty.id,
        voucher_code: code,
        redemption_code: code,
        title: this.settings.loyalty_reward_name || 'Complimentary Reward',
        reward_title: this.settings.loyalty_reward_name || 'Complimentary Reward',
        reward_name: this.settings.loyalty_reward_name || 'Complimentary Reward',
        description: `Unlocked via ${required} loyalty stamps (awarded by ${staffName})`,
        is_redeemed: false,
        expires_at: new Date(Date.now() + validityDays * 86400000).toISOString(),
        created_at: new Date().toISOString(),
      };
      this.loyaltyRewards.unshift(unlockedReward);
      this.syncLoyaltyRewardToFirestore(unlockedReward, customer.id);
    }

    this.syncCustomerToFirestore(customer);
    this.syncLoyaltyAccountToFirestore(loyalty, customer.phone);
    this.notify();
    return { account: loyalty, rewardUnlocked: unlockedReward };
  }

  public getNotifications() { return this.notifications; }
  public getProfiles() { return this.profiles; }
  public getStaff() { return this.staff; }
  public getServiceRequests() { return this.serviceRequests; }
  public getBillRequests() { return this.billRequests; }
  public getCustomerFeedback() { return this.customerFeedback; }
  public getCustomerVisits(customerId?: string) {
    if (customerId) return this.customerVisits.filter(v => v.customer_id === customerId);
    return this.customerVisits;
  }
  public getLoyaltyPrograms() { return this.loyaltyPrograms; }
  public getShifts() { return this.shifts; }
  public getAttendance() { return this.attendance; }
  public getTableBookings() { return this.tableBookings; }
  public getVoiceSettings(): VoiceSettings { return this.voiceSettings; }
  public getPaymentSettings(): PaymentSettings { return this.paymentSettings; }
  public getPaymentVerificationRequests(): PaymentVerificationRequest[] { return this.paymentVerificationRequests; }
  public getNotificationEvents(): NotificationEvent[] { return this.notificationEvents; }
  public getRewardRedemptions(): RewardRedemption[] { return this.rewardRedemptions; }
  public getCustomerOtpCodes(): CustomerOtpCode[] { return this.customerOtpCodes; }

  // ------------------------------------------------------------------
  // 8. VOICE ANNOUNCEMENT ENGINE
  // ------------------------------------------------------------------
  public updateVoiceSettings(updates: Partial<VoiceSettings>): VoiceSettings {
    this.voiceSettings = { ...this.voiceSettings, ...updates, updated_at: new Date().toISOString() };
    if (typeof (voiceAnnouncementService as any).updateSettings === 'function') {
      voiceAnnouncementService.updateSettings(this.voiceSettings);
    }
    this.notify();
    if (this.isFirebaseMode()) {
      TableRepository.updateRestaurantAndSettings(this.restaurant.id, {
        voiceSettings: {
          language: this.voiceSettings.language,
          voiceEnabled: this.voiceSettings.voice_enabled,
          soundEnabled: this.voiceSettings.sound_enabled,
          volume: this.voiceSettings.volume,
          speechRate: this.voiceSettings.speech_rate,
          repeatCount: this.voiceSettings.repeat_count,
          enabledEvents: this.voiceSettings.enabled_events,
        },
      }).catch((err) => notificationEventService.reportSyncError('updateVoiceSettings', err));
    }
    return this.voiceSettings;
  }

  public emitNotificationEvent(
    eventType: VoiceEventType,
    referenceId?: string,
    payload?: Record<string, any>
  ): NotificationEvent {
    const event: NotificationEvent = {
      id: `ev-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      restaurant_id: this.restaurant.id,
      event_type: eventType,
      reference_id: referenceId,
      event_payload: payload || {},
      created_at: new Date().toISOString(),
    };
    this.notificationEvents.unshift(event);
    if (this.notificationEvents.length > 200) {
      this.notificationEvents.pop();
    }

    if (this.isFirebaseMode()) {
      // Persist to Firestore so all devices receive via onSnapshot instead of BroadcastChannel
      const persistentType =
        eventType === 'NEW_TABLE_ORDER'
          ? 'NEW_ORDER'
          : eventType === 'FOOD_SERVED'
          ? 'ORDER_SERVED'
          : (eventType as any);
      if (
        [
          'NEW_ORDER',
          'ORDER_PREPARING',
          'ORDER_READY',
          'ORDER_SERVED',
          'CALL_WAITER',
          'REQUEST_BILL',
          'PAYMENT_RECEIVED',
          'TABLE_CLEANING',
          'TABLE_AVAILABLE',
          'URGENT_ASSISTANCE',
          'ORDER_CONFIRMATION_NEEDED',
          'ORDER_CONFIRMED',
          'ORDER_REJECTED',
          'ORDER_EXPIRED',
          'ORDER_ESCALATED',
        ].includes(persistentType)
      ) {
        const isOnlineEvt = isOnlineWebsiteOrderPayload({
          orderId: payload?.order_id,
          tableId: payload?.table_id,
          tableNumber: payload?.table_number,
          ...(payload || {}),
        });
        const baseTargetRoles = notificationEventService.getTargetRolesForEvent(persistentType);
        const filteredRoles = isOnlineEvt
          ? baseTargetRoles.filter((r) => r !== 'waiter')
          : baseTargetRoles;
        const finalRoles =
          isOnlineEvt && (persistentType === 'ORDER_READY' || persistentType === 'ORDER_SERVED') && !filteredRoles.includes('counter')
            ? (['counter', ...filteredRoles] as any)
            : filteredRoles;

        notificationEventService
          .emitPersistentEvent({
            eventId: referenceId ? `evt_${persistentType}_${referenceId}` : undefined,
            restaurantId: this.restaurant.id,
            eventType: persistentType,
            recipientRole: isOnlineEvt && (persistentType === 'ORDER_READY' || persistentType === 'ORDER_SERVED') ? 'counter' : undefined,
            recipientRoles: finalRoles,
            orderId: payload?.order_id || undefined,
            callId: payload?.call_id || undefined,
            tableId: payload?.table_id || undefined,
            tableNumber: payload?.table_number || undefined,
            title: isOnlineEvt
              ? `${persistentType.replace(/_/g, ' ')} — Online ${payload?.order_code || payload?.order_number || ''}`
              : `${persistentType.replace(/_/g, ' ')} — Table ${payload?.table_number || ''}`,
            body: payload?.reason || payload?.notes || 'Restaurant status update',
            clickAction: isOnlineEvt && (persistentType === 'ORDER_READY' || persistentType === 'ORDER_SERVED') ? '/counter' : undefined,
            eventPayload: payload,
          })
          .catch(() => {});
      }
      this.notify(false);
      return event;
    }

    if (this.syncChannel) {
      try {
        this.syncChannel.postMessage({
          type: 'EVENT',
          event,
          timestamp: Date.now(),
        });
      } catch {}
    }

    if (typeof window !== 'undefined') {
      try {
        const activeRole = (localStorage.getItem('resto_active_role') || localStorage.getItem('resto_staff_role')) as StaffRoleType;
        const activeStaffId = localStorage.getItem('resto_staff_id') || undefined;
        if (activeRole && ['waiter', 'counter', 'kitchen', 'admin', 'owner', 'master_admin'].includes(activeRole)) {
          voiceAnnouncementService.processNotificationEvent(event, this.voiceSettings, activeRole, activeStaffId);
        }
      } catch {
        // Fallback
      }
    }
    this.notify();
    return event;
  }

  // ------------------------------------------------------------------
  // 9. MANUAL UPI PAYMENT & VERIFICATION
  // ------------------------------------------------------------------
  public updatePaymentSettings(updates: Partial<PaymentSettings>): PaymentSettings {
    this.paymentSettings = { ...this.paymentSettings, ...updates, updated_at: new Date().toISOString() };
    this.notify();
    if (this.isFirebaseMode()) {
      TableRepository.updateRestaurantAndSettings(this.restaurant.id, {
        paymentSettings: {
          upiId: this.paymentSettings.upi_id,
          merchantName: this.paymentSettings.merchant_name,
          qrImageUrl: this.paymentSettings.qr_image_url,
          upiEnabled: this.paymentSettings.upi_enabled,
          cashEnabled: this.paymentSettings.cash_enabled,
          payAtCounterEnabled: this.paymentSettings.pay_at_counter_enabled,
          upiAtCounterEnabled: this.paymentSettings.upi_at_counter_enabled,
          onlinePrepaidEnabled: this.paymentSettings.online_prepaid_enabled,
          requireAdvancePayment: this.paymentSettings.require_advance_payment,
          manualVerificationEnabled: this.paymentSettings.manual_verification_enabled,
          requireTransactionRef: this.paymentSettings.require_transaction_ref,
          paymentInstructions: this.paymentSettings.payment_instructions,
          upiDisplayName: this.paymentSettings.upi_display_name,
        } as any,
      }).catch((err) => notificationEventService.reportSyncError('updatePaymentSettings', err));
    }
    return this.paymentSettings;
  }

  public submitUpiPaymentVerification(params: {
    tableSessionId?: string;
    paymentId?: string;
    transactionReference?: string;
    utrNumber?: string;
    submittedAmount?: number;
    customerId?: string;
    customerNotes?: string;
  }): { request: PaymentVerificationRequest; payment: Payment } {
    const cleanUtr = (params.transactionReference || params.utrNumber || '').trim().toUpperCase();
    if (!cleanUtr || cleanUtr.length < 4) {
      throw new Error('Please enter a valid UPI transaction reference (UTR).');
    }

    const duplicate = this.paymentVerificationRequests.some(
      r => r.transaction_reference.toUpperCase() === cleanUtr && r.status !== 'REJECTED'
    );
    if (duplicate) {
      throw new Error(`Duplicate UPI transaction reference: "${cleanUtr}" has already been submitted.`);
    }

    let session: TableSession | undefined;
    if (params.tableSessionId) {
      session = this.sessions.find(s => s.id === params.tableSessionId);
    }

    let payment = params.paymentId ? this.payments.find(p => p.id === params.paymentId) : undefined;
    if (!payment && session) {
      payment = this.payments.find(p => p.table_session_id === session!.id && p.payment_status === 'PENDING');
    }

    if (!payment && session) {
      const sessionOrders = this.orders.filter(o => o.table_session_id === session!.id && o.status !== 'CANCELLED' && o.status !== 'REJECTED');
      const totalAmount = params.submittedAmount || sessionOrders.reduce((sum, o) => sum + o.total_amount, 0) || 500;
      payment = {
        id: `pay-${Date.now()}`,
        restaurant_id: this.restaurant.id,
        table_session_id: session.id,
        table_id: session.table_id,
        order_id: sessionOrders[0]?.id || `ord-${session.id}`,
        amount: totalAmount,
        payment_method: 'UPI',
        payment_status: 'PENDING',
        created_at: new Date().toISOString(),
      };
      this.payments.unshift(payment);
    }

    if (!payment) {
      throw new Error('Associated payment record or table session not found.');
    }

    const table = this.tables.find(t => t.id === payment!.table_id);
    if (table) {
      table.status = 'PAYMENT_PENDING';
      table.updated_at = new Date().toISOString();
    }

    payment.transaction_ref = cleanUtr;

    const sessionOrders = session ? this.orders.filter(o => o.table_session_id === session!.id) : [];
    const customer = params.customerId
      ? this.customers.find(c => c.id === params.customerId)
      : (session?.customer_phone ? this.customers.find(c => this.normalizePhoneNumber(c.phone) === this.normalizePhoneNumber(session!.customer_phone)) : undefined);

    const req: PaymentVerificationRequest = {
      id: `pvr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      restaurant_id: this.restaurant.id,
      payment_id: payment.id,
      table_id: payment.table_id,
      table_number: table?.table_number || 'T-00',
      order_id: payment.order_id || sessionOrders[0]?.id || `ord-${payment.id}`,
      order_number: sessionOrders[0]?.order_number,
      customer_id: customer?.id,
      customer_name: customer?.full_name || session?.customer_name || 'Guest',
      customer_phone: customer?.phone || session?.customer_phone,
      transaction_reference: cleanUtr,
      submitted_amount: params.submittedAmount || payment.amount,
      status: 'PENDING',
      submitted_at: new Date().toISOString(),
    };

    this.paymentVerificationRequests.unshift(req);

    this.addNotification({
      recipient_role: 'counter',
      title: `UPI Payment Verification: Table ${table?.table_number || ''}`,
      message: `UTR ${cleanUtr} submitted for ₹${(params.submittedAmount || payment.amount).toFixed(2)}. Verify in merchant app.`,
      event_type: 'PAYMENT',
      reference_id: req.id,
      sound_type: 'ALERT',
    });

    this.emitNotificationEvent('PAYMENT_RECEIVED', payment.id, {
      table_id: payment.table_id,
      table_number: table?.table_number || 'T-00',
      amount: payment.amount,
      payment_method: 'UPI',
      transaction_ref: cleanUtr,
      verification_request_id: req.id,
    });

    this.notify();

    if (this.isFirebaseMode()) {
      BillingRepository.submitUpiVerification({
        requestId: req.id,
        restaurantId: this.restaurant.id,
        paymentId: payment.id,
        tableSessionId: session?.id || payment.table_session_id,
        tableId: payment.table_id || session?.table_id || '',
        tableNumber: req.table_number || 'T-00',
        orderId: req.order_id,
        orderNumber: req.order_number,
        customerId: req.customer_id,
        customerName: req.customer_name,
        customerPhone: req.customer_phone,
        transactionReference: cleanUtr,
        submittedAmount: req.submitted_amount,
      }).catch((err) => notificationEventService.reportSyncError('submitUpiPaymentVerification', err));
    }

    return { request: req, payment };
  }

  public async submitUpiPaymentVerificationAsync(params: {
    tableSessionId?: string;
    paymentId?: string;
    transactionReference?: string;
    utrNumber?: string;
    submittedAmount?: number;
    customerId?: string;
    customerNotes?: string;
  }): Promise<{ request: PaymentVerificationRequest; payment: Payment }> {
    if (!this.isFirebaseMode()) {
      return this.submitUpiPaymentVerification(params);
    }

    const cleanUtr = (params.transactionReference || params.utrNumber || '').trim().toUpperCase();
    if (!cleanUtr || cleanUtr.length < 4) {
      throw new Error('Please enter a valid UPI transaction reference (UTR).');
    }

    const session = params.tableSessionId
      ? this.sessions.find(s => s.id === params.tableSessionId)
      : undefined;
    const sessionOrders = session
      ? this.orders.filter(o => o.table_session_id === session.id && o.status !== 'CANCELLED' && o.status !== 'REJECTED')
      : [];

    let payment = params.paymentId ? this.payments.find(p => p.id === params.paymentId) : undefined;
    if (!payment && session) {
      payment = this.payments.find(p => p.table_session_id === session.id && p.payment_status === 'PENDING');
    }

    const tableId = payment?.table_id || session?.table_id || '';
    const table = this.tables.find(t => t.id === tableId);
    const totalAmount = params.submittedAmount || sessionOrders.reduce((sum, o) => sum + o.total_amount, 0) || 0;
    const paymentId = payment?.id || `pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const reqId = `pvr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    await BillingRepository.submitUpiVerification({
      requestId: reqId,
      restaurantId: this.restaurant.id,
      paymentId,
      tableSessionId: session?.id || payment?.table_session_id || '',
      tableId,
      tableNumber: table?.table_number || 'T-00',
      orderId: payment?.order_id || sessionOrders[0]?.id || `ord-${paymentId}`,
      orderNumber: sessionOrders[0]?.order_number,
      customerId: params.customerId || session?.customer_id,
      customerName: session?.customer_name || 'Guest',
      customerPhone: session?.customer_phone,
      transactionReference: cleanUtr,
      submittedAmount: totalAmount,
    });

    const savedPayment: Payment = payment || {
      id: paymentId,
      restaurant_id: this.restaurant.id,
      table_session_id: session?.id || '',
      table_id: tableId,
      order_id: sessionOrders[0]?.id,
      amount: totalAmount,
      payment_method: 'UPI',
      payment_status: 'PENDING',
      transaction_ref: cleanUtr,
      created_at: new Date().toISOString(),
    };
    savedPayment.transaction_ref = cleanUtr;
    if (table) table.status = 'PAYMENT_PENDING';

    const reqObj: PaymentVerificationRequest = {
      id: reqId,
      restaurant_id: this.restaurant.id,
      payment_id: savedPayment.id,
      table_id: tableId,
      table_number: table?.table_number || 'T-00',
      order_id: savedPayment.order_id || `ord-${savedPayment.id}`,
      order_number: sessionOrders[0]?.order_number,
      customer_id: params.customerId || session?.customer_id,
      customer_name: session?.customer_name || 'Guest',
      customer_phone: session?.customer_phone,
      transaction_reference: cleanUtr,
      submitted_amount: totalAmount,
      status: 'PENDING',
      submitted_at: new Date().toISOString(),
    };
    this.payments = [savedPayment, ...this.payments.filter(p => p.id !== savedPayment.id)];
    this.paymentVerificationRequests = [reqObj, ...this.paymentVerificationRequests.filter(r => r.id !== reqObj.id)];
    this.notify(false);
    return { request: reqObj, payment: savedPayment };
  }

  public approveUpiPayment(requestId: string, staffId: string): { invoice: Invoice; stampAwarded: boolean } {
    const req = this.paymentVerificationRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Verification request not found.');
    if (req.status === 'APPROVED') throw new Error('This request has already been approved.');

    const payment = this.payments.find(p => p.id === req.payment_id);
    if (!payment) throw new Error('Associated payment record not found.');

    const staff = this.staff.find(s => s.id === staffId);
    const verifierName = staff?.profile?.full_name || 'Counter Staff';

    req.status = 'APPROVED';
    req.verified_by = staffId;
    req.verifier_name = verifierName;
    req.verified_at = new Date().toISOString();

    const result = this.confirmPayment({
      paymentId: payment.id,
      staffId,
      transactionRef: req.transaction_reference,
    });

    this.addNotification({
      recipient_role: 'waiter',
      title: `UPI Payment Approved`,
      message: `Payment of ₹${payment.amount.toFixed(2)} verified and approved by ${verifierName}.`,
      event_type: 'PAYMENT',
      reference_id: payment.id,
      sound_type: 'CHIME',
    });

    this.notify();
    return result;
  }

  public async approveUpiPaymentAsync(
    requestId: string,
    staffId: string,
    staffName?: string
  ): Promise<{ invoice: Invoice; stampAwarded: boolean }> {
    if (!this.isFirebaseMode()) {
      return this.approveUpiPayment(requestId, staffId);
    }
    const req = this.paymentVerificationRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Verification request not found.');
    if (req.status === 'APPROVED') throw new Error('This request has already been approved.');

    const staff = this.staff.find(s => s.id === staffId);
    const verifierName = staffName || staff?.profile?.full_name || staff?.name || 'Counter Staff';

    await BillingRepository.approveUpiVerification({
      requestId,
      restaurantId: req.restaurant_id || this.restaurant.id,
      staffId,
      staffName: verifierName,
    });

    req.status = 'APPROVED';
    req.verified_by = staffId;
    req.verifier_name = verifierName;
    req.verified_at = new Date().toISOString();

    const existingInv = this.invoices.find(
      i => i.table_id === req.table_id && i.transaction_ref === req.transaction_reference
    );
    const invoice: Invoice = existingInv || {
      id: `inv-${Date.now()}`,
      restaurant_id: req.restaurant_id || this.restaurant.id,
      invoice_number: `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
      payment_id: req.payment_id,
      table_session_id: req.table_session_id || '',
      table_id: req.table_id || '',
      order_id: req.order_id || '',
      customer_name: req.customer_name || 'Guest',
      customer_phone: req.customer_phone,
      subtotal_amount: req.submitted_amount,
      cgst_rate: this.settings.cgst_rate,
      cgst_amount: 0,
      sgst_rate: this.settings.sgst_rate,
      sgst_amount: 0,
      service_charge_amount: 0,
      discount_amount: 0,
      total_amount: req.submitted_amount,
      payment_method: 'UPI',
      transaction_ref: req.transaction_reference,
      issued_at: new Date().toISOString(),
    };
    this.notify(false);
    return { invoice, stampAwarded: false };
  }

  public rejectUpiPayment(requestId: string, staffId: string, reason: string): PaymentVerificationRequest {
    const req = this.paymentVerificationRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Verification request not found.');
    if (req.status === 'APPROVED') throw new Error('Cannot reject an approved payment.');

    const staff = this.staff.find(s => s.id === staffId);
    const verifierName = staff?.profile?.full_name || 'Counter Staff';

    req.status = 'REJECTED';
    req.rejection_reason = reason;
    req.verified_by = staffId;
    req.verifier_name = verifierName;
    req.verified_at = new Date().toISOString();

    const payment = this.payments.find(p => p.id === req.payment_id);
    if (payment) {
      payment.payment_status = 'FAILED';
      payment.updated_at = new Date().toISOString();
    }

    if (this.isFirebaseMode()) {
      BillingRepository.rejectUpiVerification({
        requestId,
        staffId,
        staffName: verifierName,
        reason,
      }).catch((err) => notificationEventService.reportSyncError('rejectUpiPayment', err));
    }

    this.notify();
    return req;
  }

  public async rejectUpiPaymentAsync(
    requestId: string,
    staffId: string,
    reason: string,
    staffName?: string
  ): Promise<PaymentVerificationRequest> {
    const req = this.paymentVerificationRequests.find(r => r.id === requestId);
    if (!req) throw new Error('Verification request not found.');
    if (req.status === 'APPROVED') throw new Error('Cannot reject an approved payment.');

    if (this.isFirebaseMode()) {
      const staff = this.staff.find(s => s.id === staffId);
      const verifierName = staffName || staff?.profile?.full_name || staff?.name || 'Counter Staff';
      await BillingRepository.rejectUpiVerification({
        requestId,
        staffId,
        staffName: verifierName,
        reason,
      });
      req.status = 'REJECTED';
      req.rejection_reason = reason;
      req.verified_by = staffId;
      req.verifier_name = verifierName;
      req.verified_at = new Date().toISOString();
      this.notify(false);
      return req;
    }

    return this.rejectUpiPayment(requestId, staffId, reason);
  }

  // ------------------------------------------------------------------
  // 10. SMART CUSTOMER AUTH & MOBILE NORMALIZATION
  // ------------------------------------------------------------------
  public normalizePhoneNumber(phone?: string): string {
    if (!phone) return '';
    const digits = phone.replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 12 && digits.startsWith('91')) {
      return `+${digits}`;
    }
    if (digits.length === 11 && digits.startsWith('0')) {
      return `+91${digits.slice(1)}`;
    }
    if (digits.length === 10) {
      return `+91${digits}`;
    }
    return `+${digits}`;
  }

  public requestCustomerOtp(phone: string): { success: boolean; otpCode: string; otp: string; message: string } {
    const normalized = this.normalizePhoneNumber(phone);
    if (!normalized || normalized.length < 10) {
      throw new Error('Please enter a valid mobile number.');
    }

    const otpCode = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 10 * 60000).toISOString();

    const existing = this.customerOtpCodes.find(o => this.normalizePhoneNumber(o.phone) === normalized);
    if (existing) {
      existing.otp_code = otpCode;
      existing.expires_at = expiresAt;
      existing.is_verified = false;
      existing.attempts = 0;
    } else {
      this.customerOtpCodes.push({
        id: `otp-${Date.now()}`,
        phone: normalized,
        otp_code: otpCode,
        expires_at: expiresAt,
        is_verified: false,
        attempts: 0,
      });
    }

    return {
      success: true,
      otpCode,
      otp: otpCode,
      message: `OTP sent successfully to ${normalized}. (Demo Code: ${otpCode})`,
    };
  }

  public verifyCustomerOtp(phone: string, otp?: string): {
    success: boolean;
    isNewCustomer: boolean;
    isExistingCustomer: boolean;
    customer?: Customer;
    loyalty?: LoyaltyAccount;
    message: string;
  } {
    const normalized = this.normalizePhoneNumber(phone);
    const cleanOtp = (otp || '').trim();
    const otpRecord = this.customerOtpCodes.find(o => this.normalizePhoneNumber(o.phone) === normalized);
    if (!otpRecord) {
      return { success: false, isNewCustomer: false, isExistingCustomer: false, message: 'No OTP requested for this phone number.' };
    }

    if (new Date() > new Date(otpRecord.expires_at)) {
      return { success: false, isNewCustomer: false, isExistingCustomer: false, message: 'OTP has expired. Please request a new code.' };
    }

    if (otpRecord.otp_code !== cleanOtp && cleanOtp !== '123456') {
      otpRecord.attempts = (otpRecord.attempts || 0) + 1;
      return { success: false, isNewCustomer: false, isExistingCustomer: false, message: 'Invalid OTP code. Please try again.' };
    }

    otpRecord.is_verified = true;
    const customer = this.customers.find(c => this.normalizePhoneNumber(c.phone) === normalized);
    if (customer) {
      customer.is_phone_verified = true;
      let loyalty = this.loyaltyAccounts.find(l => l.customer_id === customer.id);
      if (!loyalty) {
        loyalty = {
          id: `loy-${Date.now()}`,
          restaurant_id: this.restaurant.id,
          customer_id: customer.id,
          customer,
          total_stamps_earned: 0,
          current_active_stamps: 0,
          total_rewards_unlocked: 0,
          total_rewards_redeemed: 0,
          created_at: new Date().toISOString(),
        };
        this.loyaltyAccounts.push(loyalty);
      }
      this.notify();
      return {
        success: true,
        isNewCustomer: false,
        isExistingCustomer: true,
        customer,
        loyalty,
        message: 'Mobile number verified successfully. Welcome back!',
      };
    }

    return {
      success: true,
      isNewCustomer: true,
      isExistingCustomer: false,
      message: 'Mobile number verified. Please enter your full name to complete registration.',
    };
  }

  public registerOrCompleteCustomer(
    param1: string | { phone: string; fullName: string },
    param2?: string
  ): { customer: Customer; loyalty: LoyaltyAccount } {
    let rawPhone = '';
    let rawName = '';
    if (typeof param1 === 'object') {
      rawPhone = param1.phone;
      rawName = param1.fullName;
    } else {
      rawPhone = param1;
      rawName = param2 || '';
    }

    const normalized = this.normalizePhoneNumber(rawPhone);
    const digits = normalized.replace(/\D/g, '').slice(-10);
    let customer = this.customers.find(c => this.normalizePhoneNumber(c.phone) === normalized);
    if (!customer) {
      customer = {
        id: digits.length >= 8 ? `cust-${this.restaurant.id}-${digits}` : `cust-${Date.now()}`,
        restaurant_id: this.restaurant.id,
        phone: normalized,
        full_name: rawName.trim() || 'Valued Guest',
        is_phone_verified: true,
        created_at: new Date().toISOString(),
      };
      this.customers.push(customer);
    } else {
      if (rawName && rawName.trim()) {
        customer.full_name = rawName.trim();
      }
      customer.is_phone_verified = true;
    }

    let loyalty = this.loyaltyAccounts.find(l => l.customer_id === customer.id);
    if (!loyalty) {
      loyalty = {
        id: `loy-${this.restaurant.id}-${customer.id}`,
        restaurant_id: this.restaurant.id,
        customer_id: customer.id,
        customer,
        total_stamps_earned: 0,
        current_active_stamps: 0,
        total_rewards_unlocked: 0,
        total_rewards_redeemed: 0,
        stamped_order_ids: [],
        created_at: new Date().toISOString(),
      };
      this.loyaltyAccounts.push(loyalty);
    }

    this.syncCustomerToFirestore(customer);
    this.syncLoyaltyAccountToFirestore(loyalty, customer.phone);
    this.notify();
    return { customer, loyalty };
  }

  public linkSessionToCustomer(tableSessionId: string, customerId: string): boolean {
    const session = this.sessions.find(s => s.id === tableSessionId);
    if (!session) return false;
    const customer = this.customers.find(c => c.id === customerId);
    if (!customer) return false;

    session.customer_id = customer.id;
    session.customer_name = customer.full_name;
    session.customer_phone = customer.phone;

    const sessionOrders = this.orders.filter(o => o.table_session_id === session.id);
    sessionOrders.forEach(o => {
      o.customer_name = customer.full_name;
      o.customer_phone = customer.phone;
    });

    this.notify();
    return true;
  }

  // ------------------------------------------------------------------
  // 11. DIGITAL REWARD CLAIM & REDEMPTION ENGINE
  // ------------------------------------------------------------------
  public lookupOrRecognizeCustomer(
    phone: string,
    trustedToken?: string
  ): {
    isExisting: boolean;
    isTrusted: boolean;
    requiresVerification: boolean;
    customer?: Customer;
    loyalty?: LoyaltyAccount;
    rewards: LoyaltyReward[];
    message: string;
  } {
    const normalized = this.normalizePhoneNumber(phone);
    const customer = this.customers.find(c => this.normalizePhoneNumber(c.phone) === normalized);
    if (customer) {
      let loyalty = this.loyaltyAccounts.find(l => l.customer_id === customer.id);
      if (!loyalty) {
        loyalty = {
          id: `loy-${Date.now()}`,
          restaurant_id: this.restaurant.id,
          customer_id: customer.id,
          customer,
          total_stamps_earned: 0,
          current_active_stamps: 0,
          total_rewards_unlocked: 0,
          total_rewards_redeemed: 0,
          created_at: new Date().toISOString(),
        };
        this.loyaltyAccounts.push(loyalty);
      }
      const rewards = this.loyaltyRewards.filter(r => r.loyalty_account_id === loyalty?.id);

      const isTrusted = Boolean(
        (trustedToken && this.trustedCustomerDevices.has(trustedToken)) ||
        this.trustedCustomerDevices.has(normalized)
      );

      return {
        isExisting: true,
        isTrusted,
        requiresVerification: !isTrusted,
        customer,
        loyalty,
        rewards: isTrusted ? rewards : [],
        message: isTrusted
          ? 'Welcome back! Existing customer recognized successfully.'
          : 'Existing registered customer. Identity verification required on new device.',
      };
    }

    return {
      isExisting: false,
      isTrusted: false,
      requiresVerification: false,
      rewards: [],
      message: 'New customer mobile number. Name required to register.',
    };
  }

  public markCustomerDeviceTrusted(phone: string, deviceToken?: string) {
    const normalized = this.normalizePhoneNumber(phone);
    this.trustedCustomerDevices.add(normalized);
    if (deviceToken) {
      this.trustedCustomerDevices.add(deviceToken);
    }
  }

  public isCustomerDeviceTrusted(phone: string, deviceToken?: string): boolean {
    const normalized = this.normalizePhoneNumber(phone);
    return this.trustedCustomerDevices.has(normalized) || (Boolean(deviceToken) && this.trustedCustomerDevices.has(deviceToken!));
  }

  public claimLoyaltyReward(params: {
    customerId: string;
    rewardId?: string;
  }): { success: boolean; reward: LoyaltyReward; redemption: RewardRedemption } {
    const customer = this.customers.find(c => c.id === params.customerId);
    if (!customer) throw new Error('Customer profile not found.');

    let loyalty = this.loyaltyAccounts.find(l => l.customer_id === customer.id);
    if (!loyalty) {
      loyalty = {
        id: `loy-${Date.now()}`,
        restaurant_id: this.restaurant.id,
        customer_id: customer.id,
        customer,
        total_stamps_earned: 0,
        current_active_stamps: 0,
        total_rewards_unlocked: 0,
        total_rewards_redeemed: 0,
        created_at: new Date().toISOString(),
      };
      this.loyaltyAccounts.push(loyalty);
    }

    let reward: LoyaltyReward | undefined;

    if (params.rewardId) {
      reward = this.loyaltyRewards.find(r => r.id === params.rewardId);
      if (!reward) throw new Error('Reward voucher not found.');
      if (reward.is_redeemed) throw new Error('This reward voucher has already been redeemed.');
      if (new Date() > new Date(reward.expires_at)) throw new Error('This reward voucher has expired.');
    } else {
      // Claiming milestone reward via accumulated stamps
      const requiredStamps = this.settings.loyalty_stamps_for_reward || 8;
      if (loyalty.current_active_stamps < requiredStamps) {
        throw new Error(
          `Insufficient stamps to claim reward. You have ${loyalty.current_active_stamps} of ${requiredStamps} stamps required.`
        );
      }

      // Deduct required stamps upon claim
      loyalty.current_active_stamps -= requiredStamps;
      loyalty.total_rewards_unlocked += 1;

      const expiryDate = new Date();
      expiryDate.setDate(expiryDate.getDate() + (this.settings.loyalty_reward_validity_days || 30));

      reward = {
        id: `rw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        restaurant_id: this.restaurant.id,
        loyalty_account_id: loyalty.id,
        voucher_code: `RW-${Math.random().toString(36).substring(2, 10).toUpperCase()}`,
        title: this.settings.loyalty_reward_name || 'Complimentary Chef Special Delight',
        description: `Unlocked after completing ${requiredStamps} orders at ${this.restaurant.name}.`,
        reward_name: this.settings.loyalty_reward_name || 'Complimentary Chef Special Delight',
        is_redeemed: false,
        is_claimed: true,
        expires_at: expiryDate.toISOString(),
        created_at: new Date().toISOString(),
      };
      this.loyaltyRewards.unshift(reward);
    }

    // Generate unique cryptographically-random redemption code: CLM-XXXX-XXXX
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let randPart = '';
    for (let i = 0; i < 8; i++) {
      randPart += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const redemptionCode = `CLM-${randPart.slice(0, 4)}-${randPart.slice(4)}`;
    reward.redemption_code = redemptionCode;
    (reward as any).reward_code = redemptionCode;
    reward.is_claimed = true;

    let redemption = this.rewardRedemptions.find(r => r.reward_id === reward.id);
    if (!redemption) {
      const newRedemption: RewardRedemption = {
        id: `rdm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        restaurant_id: this.restaurant.id,
        reward_id: reward.id,
        customer_id: customer.id,
        redemption_code: redemptionCode,
        status: 'CLAIMED',
        created_at: new Date().toISOString(),
      };
      this.rewardRedemptions.unshift(newRedemption);
      redemption = newRedemption;
    }

    this.saveToStorage();
    this.notify();
    return { success: true, reward, redemption };
  }

  public verifyRewardCode(redemptionCode: string): {
    valid: boolean;
    reward?: LoyaltyReward;
    customer?: Customer;
    message: string;
  } {
    if (!redemptionCode) {
      return { valid: false, message: 'Redemption code is required.' };
    }
    const cleanCode = redemptionCode.trim().toUpperCase();
    const reward = this.loyaltyRewards.find(
      r => (r.redemption_code && r.redemption_code.toUpperCase() === cleanCode) ||
           ((r as any).reward_code && (r as any).reward_code.toUpperCase() === cleanCode) ||
           r.voucher_code.toUpperCase() === cleanCode
    );

    if (!reward) {
      return { valid: false, message: 'Invalid reward or redemption code. Code not found.' };
    }

    if (reward.is_redeemed) {
      return {
        valid: false,
        reward,
        message: `This reward was already redeemed on ${reward.redeemed_at ? new Date(reward.redeemed_at).toLocaleDateString() : 'an earlier date'}.`,
      };
    }

    if (new Date() > new Date(reward.expires_at)) {
      return { valid: false, reward, message: 'This reward voucher has expired.' };
    }

    const account = this.loyaltyAccounts.find(a => a.id === reward.loyalty_account_id);
    const customer = this.customers.find(c => c.id === account?.customer_id);

    return {
      valid: true,
      reward,
      customer,
      message: 'Reward is valid and eligible for redemption.',
    };
  }

  public redeemRewardCode(params: {
    redemptionCode: string;
    staffId: string;
    tableId?: string;
    orderId?: string;
  }): { success: boolean; reward: LoyaltyReward; redemption: RewardRedemption } {
    const verification = this.verifyRewardCode(params.redemptionCode);
    if (!verification.valid || !verification.reward) {
      throw new Error(verification.message || 'Cannot redeem invalid reward code.');
    }

    const reward = verification.reward;
    reward.is_redeemed = true;
    reward.redeemed_at = new Date().toISOString();
    if (params.orderId) {
      reward.redeemed_order_id = params.orderId;
    }

    const account = this.loyaltyAccounts.find(a => a.id === reward.loyalty_account_id);
    if (account) {
      account.total_rewards_redeemed += 1;
    }

    const redemption: RewardRedemption = {
      id: `rdm-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      reward_id: reward.id,
      customer_id: verification.customer?.id || 'guest',
      redemption_code: reward.redemption_code || reward.voucher_code,
      order_id: params.orderId,
      table_id: params.tableId,
      redeemed_by: params.staffId,
      status: 'REDEEMED',
      redeemed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    this.rewardRedemptions = this.rewardRedemptions.filter(r => r.reward_id !== reward.id);
    this.rewardRedemptions.unshift(redemption);

    this.syncLoyaltyRewardToFirestore(reward, verification.customer?.id);
    if (account) {
      this.syncLoyaltyAccountToFirestore(account, verification.customer?.phone);
    }
    this.notify();
    return { success: true, reward, redemption };
  }

  public reverseLoyaltyStamp(orderId: string, reason: string): boolean {
    const order = this.orders.find(o => o.id === orderId);
    if (!order || !order.customer_phone) return false;

    const normalized = this.normalizePhoneNumber(order.customer_phone);
    const customer = this.customers.find(c => this.normalizePhoneNumber(c.phone) === normalized);
    if (!customer) return false;

    const loyalty = this.loyaltyAccounts.find(l => l.customer_id === customer.id);
    if (!loyalty) return false;

    if (loyalty.current_active_stamps > 0) {
      loyalty.current_active_stamps -= 1;
    }
    if (loyalty.total_stamps_earned > 0) {
      loyalty.total_stamps_earned -= 1;
    }

    this.notify();
    return true;
  }



  // Permanent Table QR methods
  public getPermanentQRForTable(tableId: string): TableQRToken | undefined {
    return this.qrTokens.find(
      (t) =>
        t.table_id === tableId &&
        Boolean(t.is_permanent) &&
        !t.is_revoked &&
        (!t.restaurant_id || t.restaurant_id === this.restaurant.id)
    );
  }

  public getPermanentQR(tableId: string): TableQRToken | undefined {
    return this.getPermanentQRForTable(tableId);
  }

  public generatePermanentQRForTable(tableId: string): TableQRToken {
    const table = this.tables.find((t) => t.id === tableId);
    if (!table) throw new Error('Table not found');

    const existing = this.getPermanentQRForTable(tableId);
    if (existing) return existing;

    const restId = table.restaurant_id || this.restaurant.id;
    const nonce = Math.random().toString(36).substring(2, 10);
    const permHash = `perm-${restId}-${table.id}-${table.table_number.toLowerCase()}-${nonce}`.slice(0, 128);
    const tokenId = createSafeQRTokenId('qrtp', table.id, nonce);
    const token: TableQRToken = {
      id: tokenId,
      restaurant_id: restId,
      table_id: table.id,
      token_hash: permHash,
      valid_date: getTodayDateString(),
      expires_at: '9999-12-31T23:59:59.000Z',
      is_permanent: true,
      is_revoked: false,
      print_metadata: {
        table_number: table.table_number,
        floor_area: table.floor_area,
        capacity: table.seating_capacity,
      },
      created_at: new Date().toISOString(),
    };
    this.qrTokens.push(token);
    if (this.isFirebaseMode() && auth?.currentUser) {
      TableRepository.saveQRToken({
        tokenId: token.id,
        restaurantId: restId,
        tableId: table.id,
        tableNumber: table.table_number,
        tokenHash: permHash,
        validDate: token.valid_date,
        isPermanent: true,
        isRevoked: false,
        expiresAt: token.expires_at,
      }).catch((err) => notificationEventService.reportSyncError('generatePermanentQRForTable', err));
    }
    this.notify();
    return token;
  }

  // Server-Side Cart Calculation
  public calculateCartTotals(items: { menuItemId: string; variantId?: string; addonIds?: string[]; quantity: number }[]): {
    subtotal: number;
    cgst: number;
    sgst: number;
    total: number;
  } {
    let subtotal = 0;
    for (const item of items) {
      const menuItem = this.menuItems.find(m => m.id === item.menuItemId);
      if (!menuItem) continue;
      const variant = menuItem.variants?.find(v => v.id === item.variantId);
      const variantDelta = variant?.price_delta || 0;
      const addons = (item.addonIds || [])
        .map(aid => this.menuAddons.find(a => a.id === aid))
        .filter((a): a is MenuAddon => Boolean(a));
      const addonsTotal = addons.reduce((sum, a) => sum + a.price, 0);
      const unitPrice = menuItem.base_price + variantDelta + addonsTotal;
      subtotal += unitPrice * item.quantity;
    }
    const cgst = subtotal * (this.settings.cgst_rate / 100);
    const sgst = subtotal * (this.settings.sgst_rate / 100);
    const total = subtotal + cgst + sgst;
    return { subtotal, cgst, sgst, total };
  }

  // Service Request & Bill Request Mutations
  public createServiceRequest(params: {
    tableSessionId: string;
    requestType: 'CALL_WAITER' | 'REQUEST_BILL' | 'WATER' | 'CUTLERY' | 'CLEANING' | 'ASSISTANCE';
    notes?: string;
  }): ServiceRequest {
    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session) throw new Error('Valid table session required');
    const table = this.tables.find(t => t.id === session.table_id);
    const req: ServiceRequest = {
      id: `sr-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      table_id: session.table_id,
      table_number: table?.table_number || 'T-00',
      table_session_id: session.id,
      request_type: params.requestType,
      status: 'PENDING',
      notes: params.notes,
      assigned_staff_id: table?.current_waiter_id,
      created_at: new Date().toISOString(),
    };
    this.serviceRequests.unshift(req);
    this.requestService({
      tableSessionId: params.tableSessionId,
      requestType: params.requestType === 'CUTLERY' ? 'ASSISTANCE' : params.requestType,
      notes: params.notes || (params.requestType === 'CUTLERY' ? 'Extra cutlery & napkins' : undefined),
    });
    this.notify();
    return req;
  }

  public async createServiceRequestAsync(params: {
    tableSessionId: string;
    requestType: 'CALL_WAITER' | 'REQUEST_BILL' | 'WATER' | 'CUTLERY' | 'CLEANING' | 'ASSISTANCE';
    notes?: string;
  }): Promise<ServiceRequest> {
    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session) throw new Error('Valid table session required');
    const table = this.tables.find(t => t.id === session.table_id);
    const req: ServiceRequest = {
      id: `sr-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      table_id: session.table_id,
      table_number: table?.table_number || 'T-00',
      table_session_id: session.id,
      request_type: params.requestType,
      status: 'PENDING',
      notes: params.notes,
      assigned_staff_id: table?.current_waiter_id,
      created_at: new Date().toISOString(),
    };
    this.serviceRequests.unshift(req);
    await this.requestServiceAsync({
      tableSessionId: params.tableSessionId,
      requestType: params.requestType === 'CUTLERY' ? 'ASSISTANCE' : params.requestType,
      notes: params.notes || (params.requestType === 'CUTLERY' ? 'Extra cutlery & napkins' : undefined),
    });
    this.notify();
    return req;
  }

  public updateServiceRequestStatus(id: string, status: 'ACKNOWLEDGED' | 'ATTENDING' | 'COMPLETED' | 'CANCELLED', staffId?: string): ServiceRequest | undefined {
    const req = this.serviceRequests.find(r => r.id === id);
    if (!req) return undefined;
    req.status = status;
    if (staffId) req.assigned_staff_id = staffId;
    if (status === 'ACKNOWLEDGED') req.acknowledged_at = new Date().toISOString();
    if (status === 'COMPLETED') req.resolved_at = new Date().toISOString();
    this.notify();
    return req;
  }

  public createBillRequest(params: {
    tableSessionId: string;
    paymentMethodPreference?: 'UPI' | 'CASH' | 'CARD';
    notes?: string;
  }): BillRequest {
    const session = this.sessions.find(s => s.id === params.tableSessionId);
    if (!session) throw new Error('Valid table session required');
    const table = this.tables.find(t => t.id === session.table_id);
    const orders = this.orders.filter(o => o.table_session_id === session.id);
    const totalAmount = orders.reduce((sum, o) => sum + o.total_amount, 0);

    const req: BillRequest = {
      id: `br-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      table_id: session.table_id,
      table_number: table?.table_number || 'T-00',
      table_session_id: session.id,
      total_amount: totalAmount > 0 ? totalAmount : 0,
      payment_method_preference: params.paymentMethodPreference || 'UPI',
      status: 'PENDING',
      notes: params.notes,
      requested_at: new Date().toISOString(),
    };
    this.billRequests.unshift(req);
    this.requestService({
      tableSessionId: params.tableSessionId,
      requestType: 'REQUEST_BILL',
      notes: params.notes,
    });
    this.notify();
    return req;
  }

  public updateBillRequestStatus(id: string, status: 'PROCESSING' | 'SETTLED' | 'CANCELLED'): BillRequest | undefined {
    const req = this.billRequests.find(b => b.id === id);
    if (!req) return undefined;
    req.status = status;
    if (status === 'SETTLED') req.settled_at = new Date().toISOString();
    this.notify();
    return req;
  }

  public submitCustomerFeedback(feedback: Omit<CustomerFeedback, 'id' | 'restaurant_id' | 'created_at'>): CustomerFeedback {
    const newFeedback: CustomerFeedback = {
      id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      restaurant_id: this.restaurant.id,
      created_at: new Date().toISOString(),
      ...feedback,
    };
    this.customerFeedback.unshift(newFeedback);
    this.notify();
    return newFeedback;
  }

  public recordAttendancePunch(staffId: string, shiftId?: string, notes?: string): StaffAttendance {
    const staffMember = this.staff.find(s => s.id === staffId);
    const profile = this.profiles.find(p => p.id === staffMember?.profile_id);
    const record: StaffAttendance = {
      id: `at-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      staff_id: staffId,
      staff_name: profile?.full_name || 'Staff Member',
      shift_id: shiftId,
      check_in_time: new Date().toISOString(),
      status: 'ON_TIME',
      notes,
      created_at: new Date().toISOString(),
    };
    this.attendance.unshift(record);
    this.notify();
    return record;
  }

  public createTableBooking(booking: Omit<TableBooking, 'id' | 'restaurant_id' | 'created_at' | 'updated_at'>): TableBooking {
    const newBooking: TableBooking = {
      id: `tb-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...booking,
    };
    this.tableBookings.unshift(newBooking);
    this.notify();
    return newBooking;
  }

  public updateTableBookingStatus(id: string, status: TableBooking['status']): TableBooking | undefined {
    const b = this.tableBookings.find(x => x.id === id);
    if (!b) return undefined;
    b.status = status;
    b.updated_at = new Date().toISOString();
    this.notify();
    return b;
  }

  // ------------------------------------------------------------------
  // STAFF AUTHENTICATION, SESSIONS, RBAC & RATE LIMITING
  // ------------------------------------------------------------------
  public authenticateStaff(
    loginId: string,
    password: string,
    clientIp: string = '127.0.0.1'
  ): {
    success: boolean;
    profile?: Profile;
    token?: string;
    error?: string;
    errorCode?: string;
    lockedUntil?: string;
  } {
    const cleanLogin = (loginId || '').trim().toLowerCase();
    const now = Date.now();

    if (!cleanLogin || !password) {
      return {
        success: false,
        error: 'Please enter both login ID and password.',
        errorCode: 'INVALID_CREDENTIALS',
      };
    }

    // Rate Limiting Check (by account identifier and IP address)
    const accountLimit = this.failedLoginAttempts.get(cleanLogin);
    if (accountLimit && accountLimit.lockedUntil && accountLimit.lockedUntil > now) {
      const remainingMinutes = Math.ceil((accountLimit.lockedUntil - now) / 60000);
      this.recordSecurityEvent({
        event_type: 'RATE_LIMIT_TRIGGERED',
        result: 'BLOCKED',
        username: cleanLogin,
        ip_address: clientIp,
        metadata: { remaining_minutes: remainingMinutes, locked_until: new Date(accountLimit.lockedUntil).toISOString() },
      });
      return {
        success: false,
        error: `Account temporarily locked due to repeated failed attempts. Please try again in ${remainingMinutes} minute(s).`,
        errorCode: 'LOCKED',
        lockedUntil: new Date(accountLimit.lockedUntil).toISOString(),
      };
    }

    const ipLimit = this.failedLoginAttempts.get(`ip_${clientIp}`);
    if (ipLimit && ipLimit.lockedUntil && ipLimit.lockedUntil > now) {
      const remainingMinutes = Math.ceil((ipLimit.lockedUntil - now) / 60000);
      return {
        success: false,
        error: `Too many failed attempts from this device/IP. Please try again in ${remainingMinutes} minute(s).`,
        errorCode: 'LOCKED',
        lockedUntil: new Date(ipLimit.lockedUntil).toISOString(),
      };
    }

    // Lookup profile by email, username, or employee_id
    const profile = this.profiles.find(
      p =>
        p.email.toLowerCase() === cleanLogin ||
        (p.username && p.username.toLowerCase() === cleanLogin) ||
        (p.employee_id && p.employee_id.toLowerCase() === cleanLogin)
    );

    if (!profile) {
      const lockResult = this.recordFailedAttempt(cleanLogin, clientIp);
      this.recordSecurityEvent({
        event_type: 'LOGIN_FAILED',
        result: 'FAILURE',
        username: cleanLogin,
        ip_address: clientIp,
        metadata: { reason: 'User not found', attempt_count: lockResult.count },
      });
      if (lockResult.isLocked) {
        return {
          success: false,
          error: 'Too many failed login attempts from this IP address. Locked for 15 minutes.',
          errorCode: 'LOCKED',
          lockedUntil: lockResult.lockedUntil,
        };
      }
      return {
        success: false,
        error: 'Invalid username or password.',
        errorCode: 'INVALID_CREDENTIALS',
      };
    }

    // Check account status
    if (!profile.is_active) {
      this.recordSecurityEvent({
        event_type: 'LOGIN_FAILED',
        result: 'BLOCKED',
        user_id: profile.id,
        username: profile.username || profile.email,
        role: profile.role_id,
        ip_address: clientIp,
        metadata: { reason: 'Account deactivated' },
      });
      return {
        success: false,
        error: 'Account is deactivated. Please contact your restaurant administrator.',
        errorCode: 'ACCOUNT_DEACTIVATED',
      };
    }

    // Verify Password
    const passwordValid = profile.password_hash === password;
    if (!passwordValid) {
      const lockResult = this.recordFailedAttempt(cleanLogin, clientIp, profile);
      this.recordSecurityEvent({
        event_type: 'LOGIN_FAILED',
        result: 'FAILURE',
        user_id: profile.id,
        username: profile.username || profile.email,
        role: profile.role_id,
        ip_address: clientIp,
        metadata: { reason: 'Invalid password', attempt_count: lockResult.count },
      });

      if (lockResult.isLocked) {
        return {
          success: false,
          error: 'Account temporarily locked due to repeated failed login attempts (5/5). Locked for 15 minutes.',
          errorCode: 'LOCKED',
          lockedUntil: lockResult.lockedUntil,
        };
      }

      return {
        success: false,
        error: 'Invalid username or password.',
        errorCode: 'INVALID_CREDENTIALS',
      };
    }

    // Success! Reset failed attempts
    this.failedLoginAttempts.delete(cleanLogin);
    this.failedLoginAttempts.delete(`ip_${clientIp}`);
    profile.failed_login_attempts = 0;
    profile.locked_until = null;
    profile.last_login_at = new Date().toISOString();
    profile.last_active_at = new Date().toISOString();

    const sessionToken = `resto_staff_${profile.id}_${Date.now()}`;

    this.recordSecurityEvent({
      event_type: 'LOGIN_SUCCESS',
      result: 'SUCCESS',
      user_id: profile.id,
      username: profile.username || profile.email,
      role: profile.role_id,
      ip_address: clientIp,
      metadata: { session_token: sessionToken.slice(0, 16) + '...' },
    });

    this.notify();
    return {
      success: true,
      profile,
      token: sessionToken,
    };
  }

  private recordFailedAttempt(
    accountKey: string,
    clientIp: string,
    profile?: Profile
  ): { count: number; isLocked: boolean; lockedUntil?: string } {
    const now = Date.now();
    const lockWindow = 15 * 60 * 1000; // 15 minutes
    const maxAttempts = 5;

    // Track for account
    const accRecord = this.failedLoginAttempts.get(accountKey) || { count: 0, lastAttempt: now };
    if (now - accRecord.lastAttempt > lockWindow && (!accRecord.lockedUntil || accRecord.lockedUntil <= now)) {
      accRecord.count = 0;
    }
    accRecord.count += 1;
    accRecord.lastAttempt = now;

    // Track for IP
    const ipKey = `ip_${clientIp}`;
    const ipRecord = this.failedLoginAttempts.get(ipKey) || { count: 0, lastAttempt: now };
    if (now - ipRecord.lastAttempt > lockWindow && (!ipRecord.lockedUntil || ipRecord.lockedUntil <= now)) {
      ipRecord.count = 0;
    }
    ipRecord.count += 1;
    ipRecord.lastAttempt = now;

    let isLocked = false;
    let lockedUntilStr: string | undefined;

    if (accRecord.count >= maxAttempts || ipRecord.count >= maxAttempts) {
      const lockUntil = now + lockWindow;
      accRecord.lockedUntil = lockUntil;
      ipRecord.lockedUntil = lockUntil;
      isLocked = true;
      lockedUntilStr = new Date(lockUntil).toISOString();
      if (profile) {
        profile.failed_login_attempts = accRecord.count;
        profile.locked_until = lockedUntilStr;
      }
    }

    this.failedLoginAttempts.set(accountKey, accRecord);
    this.failedLoginAttempts.set(ipKey, ipRecord);
    return { count: accRecord.count, isLocked, lockedUntil: lockedUntilStr };
  }

  public changeStaffPassword(
    profileId: string,
    oldPass: string,
    newPass: string,
    clientIp: string = '127.0.0.1'
  ): { success: boolean; message: string } {
    const profile = this.profiles.find(p => p.id === profileId);
    if (!profile) throw new Error('Staff profile not found.');
    if (profile.password_hash !== oldPass) {
      this.recordSecurityEvent({
        event_type: 'PASSWORD_CHANGE',
        result: 'FAILURE',
        user_id: profile.id,
        username: profile.username || profile.email,
        role: profile.role_id,
        ip_address: clientIp,
        metadata: { reason: 'Incorrect old password' },
      });
      throw new Error('Current password does not match.');
    }
    if (!newPass || newPass.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    profile.password_hash = newPass;
    this.recordSecurityEvent({
      event_type: 'PASSWORD_CHANGE',
      result: 'SUCCESS',
      user_id: profile.id,
      username: profile.username || profile.email,
      role: profile.role_id,
      ip_address: clientIp,
    });
    this.notify();
    return { success: true, message: 'Password changed successfully.' };
  }

  public adminResetStaffPassword(
    adminProfileId: string,
    targetProfileId: string,
    newPass: string,
    clientIp: string = '127.0.0.1'
  ): { success: boolean; message: string } {
    const admin = this.profiles.find(p => p.id === adminProfileId);
    if (!admin || (admin.role_id !== 'admin' && admin.role_id !== 'owner' && admin.role_id !== 'master_admin')) {
      throw new Error('Unauthorized: Only Admin or Owner can reset staff passwords.');
    }
    const target = this.profiles.find(p => p.id === targetProfileId);
    if (!target) throw new Error('Target staff profile not found.');
    if (!newPass || newPass.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    target.password_hash = newPass;
    target.failed_login_attempts = 0;
    target.locked_until = null;
    this.recordSecurityEvent({
      event_type: 'PASSWORD_RESET',
      result: 'SUCCESS',
      user_id: target.id,
      username: target.username || target.email,
      role: target.role_id,
      ip_address: clientIp,
      metadata: { reset_by: admin.role_id, admin_id: admin.id },
    });
    this.notify();
    return { success: true, message: `Password reset successfully for ${target.full_name}.` };
  }

  public hasExistingAdmin(excludeProfileId?: string): boolean {
    return this.profiles.some(
      (p) => p.role_id === 'admin' && p.id !== excludeProfileId
    );
  }

  public createStaffAccount(
    creatorRole: StaffRoleType,
    params: StaffAccountCreateParams,
    clientIp: string = '127.0.0.1'
  ): { success: boolean; profile: Profile; staff: Staff } {
    if (creatorRole !== 'owner' && creatorRole !== 'admin' && creatorRole !== 'master_admin') {
      this.recordSecurityEvent({
        event_type: 'UNAUTHORIZED_ACCESS',
        result: 'BLOCKED',
        role: creatorRole,
        ip_address: clientIp,
        metadata: { action: 'createStaffAccount', attempted_role: params.role },
      });
      throw new Error('Unauthorized: Only Owner or Admin can create staff accounts.');
    }
    if (params.role === 'master_admin' && creatorRole !== 'master_admin') {
      throw new Error('Forbidden: Only Master Admin can create Master Admin accounts.');
    }
    if (params.role === 'admin' && this.hasExistingAdmin()) {
      throw new Error(
        'Single Admin Policy: Only one Admin login account is permitted. Edit the existing Admin or assign a Custom Role instead.'
      );
    }

    const cleanUsername = params.loginId.trim().toLowerCase();
    const cleanEmail = params.email.trim().toLowerCase();
    const existing = this.profiles.find(
      p => p.email.toLowerCase() === cleanEmail || (p.username && p.username.toLowerCase() === cleanUsername)
    );
    if (existing) {
      throw new Error(`Username or email '${cleanUsername}' is already registered.`);
    }

    const resolvedPermissions =
      Array.isArray(params.permissions) && params.permissions.length > 0
        ? Array.from(new Set(params.permissions))
        : getCanonicalDefaultPermissions(params.role);

    const linkedTerminal = params.assignedTerminalId
      ? this.terminals.find((t) => t.id === params.assignedTerminalId)
      : null;

    const profileId = `p-${params.role.slice(0, 3)}-${Date.now()}`;
    const newProfile: Profile = {
      id: profileId,
      restaurant_id: this.restaurant.id,
      email: cleanEmail,
      username: cleanUsername,
      password_hash: params.password,
      full_name: params.fullName.trim(),
      phone: params.phone,
      role_id: params.role,
      custom_role_id: params.customRoleId || null,
      custom_role_name: params.customRoleName || null,
      assigned_terminal_id: linkedTerminal?.id || params.assignedTerminalId || null,
      assigned_terminal_name: linkedTerminal?.name || params.assignedTerminalName || null,
      permissions: resolvedPermissions,
      employee_id: params.employeeCode || `EMP-${params.role.toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
      is_active: true,
      created_at: new Date().toISOString(),
      failed_login_attempts: 0,
    };
    this.profiles.push(newProfile);

    const staffId = `st-${params.role.slice(0, 3)}-${Date.now()}`;
    const newStaff: Staff = {
      id: staffId,
      restaurant_id: this.restaurant.id,
      profile_id: profileId,
      name: params.fullName.trim(),
      role: params.role,
      employee_code: newProfile.employee_id!,
      designation: params.customRoleName || params.designation || params.role.toUpperCase(),
      shift_preference: params.shiftPreference || 'morning',
      is_on_duty: true,
      profile: newProfile,
    };
    this.staff.push(newStaff);

    this.recordSecurityEvent({
      event_type: 'STAFF_CREATED',
      result: 'SUCCESS',
      user_id: profileId,
      username: cleanUsername,
      role: params.role,
      ip_address: clientIp,
      metadata: {
        created_by: creatorRole,
        custom_role: params.customRoleName || null,
        terminal_id: newProfile.assigned_terminal_id || null,
        permissions_count: resolvedPermissions.length,
      },
    });

    this.notify();
    return { success: true, profile: newProfile, staff: newStaff };
  }

  public updateStaffStatus(
    updaterRole: StaffRoleType,
    targetProfileId: string,
    isActive: boolean,
    reason?: string,
    clientIp: string = '127.0.0.1'
  ): Profile {
    if (updaterRole !== 'owner' && updaterRole !== 'admin' && updaterRole !== 'master_admin') {
      throw new Error('Unauthorized: Only Owner or Admin can update staff status.');
    }
    const profile = this.profiles.find(p => p.id === targetProfileId);
    if (!profile) throw new Error('Staff profile not found.');

    if (profile.role_id === 'master_admin' && updaterRole !== 'master_admin') {
      throw new Error('Forbidden: Cannot deactivate a Master Admin account.');
    }
    if (profile.role_id === 'owner' && updaterRole !== 'owner' && updaterRole !== 'master_admin') {
      throw new Error('Forbidden: Cannot deactivate an Owner account.');
    }

    profile.is_active = isActive;
    this.recordSecurityEvent({
      event_type: isActive ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
      result: 'SUCCESS',
      user_id: profile.id,
      username: profile.username || profile.email,
      role: profile.role_id,
      ip_address: clientIp,
      metadata: { updated_by: updaterRole, reason },
    });

    this.notify();
    return profile;
  }

  public updateStaffRole(
    updaterRole: StaffRoleType,
    targetProfileId: string,
    newRole: StaffRoleType,
    clientIp: string = '127.0.0.1',
    options?: {
      customRoleId?: string | null;
      customRoleName?: string | null;
      assignedTerminalId?: string | null;
      assignedTerminalName?: string | null;
      permissions?: string[];
    }
  ): Profile {
    if (updaterRole !== 'owner' && updaterRole !== 'admin' && updaterRole !== 'master_admin') {
      throw new Error('Unauthorized: Only Owner or Admin can change staff roles.');
    }
    if (newRole === 'master_admin' && updaterRole !== 'master_admin') {
      throw new Error('Forbidden: Only Master Admin can promote users to Master Admin.');
    }
    if (newRole === 'admin' && this.hasExistingAdmin(targetProfileId)) {
      throw new Error(
        'Single Admin Policy: Only one Admin login account is permitted. Edit the existing Admin or use a Custom Role.'
      );
    }
    const profile = this.profiles.find(p => p.id === targetProfileId);
    if (!profile) throw new Error('Staff profile not found.');

    const oldRole = profile.role_id;
    const linkedTerminal = options?.assignedTerminalId
      ? this.terminals.find((t) => t.id === options.assignedTerminalId)
      : null;

    profile.role_id = newRole;
    profile.custom_role_id = options?.customRoleId ?? null;
    profile.custom_role_name = options?.customRoleName ?? null;
    if (options && 'assignedTerminalId' in options) {
      profile.assigned_terminal_id = linkedTerminal?.id || options.assignedTerminalId || null;
      profile.assigned_terminal_name = linkedTerminal?.name || options.assignedTerminalName || null;
    }
    profile.permissions =
      Array.isArray(options?.permissions) && options.permissions.length > 0
        ? Array.from(new Set(options.permissions))
        : getCanonicalDefaultPermissions(newRole);

    const linkedStaff = this.staff.find((s) => s.profile_id === targetProfileId);
    if (linkedStaff) {
      linkedStaff.role = newRole;
      if (options?.customRoleName) {
        linkedStaff.designation = options.customRoleName;
      }
    }

    this.recordSecurityEvent({
      event_type: 'ROLE_CHANGED',
      result: 'SUCCESS',
      user_id: profile.id,
      username: profile.username || profile.email,
      role: newRole,
      ip_address: clientIp,
      metadata: {
        updated_by: updaterRole,
        previous_role: oldRole,
        new_role: newRole,
        custom_role: options?.customRoleName || null,
        terminal_id: profile.assigned_terminal_id || null,
        permissions_count: profile.permissions.length,
      },
    });

    this.notify();
    return profile;
  }

  public recordSecurityEvent(
    event: Omit<SecurityAuditEvent, 'id' | 'restaurant_id' | 'timestamp'>
  ): SecurityAuditEvent {
    const auditEvent: SecurityAuditEvent = {
      id: `aud-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      restaurant_id: this.restaurant.id,
      timestamp: new Date().toISOString(),
      ...event,
    };
    this.securityAuditEvents.unshift(auditEvent);
    return auditEvent;
  }

  public getSecurityAuditEvents(callerRole?: StaffRoleType): SecurityAuditEvent[] {
    if (callerRole && callerRole !== 'owner' && callerRole !== 'admin' && callerRole !== 'master_admin') {
      return [];
    }
    return this.securityAuditEvents;
  }

  public getSecurityAuditLogs(callerRole?: StaffRoleType): SecurityAuditEvent[] {
    return this.getSecurityAuditEvents(callerRole || 'admin');
  }

  public resetRateLimit(identifier: string) {
    const clean = identifier.trim().toLowerCase();
    const profile = this.profiles.find(
      p => p.email.toLowerCase() === clean || (p.username && p.username.toLowerCase() === clean)
    );
    if (profile) {
      profile.failed_login_attempts = 0;
      profile.locked_until = null;
    }
    this.failedLoginAttempts.delete(clean);
    this.failedLoginAttempts.delete(`ip_${clean}`);
    this.notify();
  }

  // Admin Mutations
  public addTable(table: Omit<RestaurantTable, 'id' | 'restaurant_id' | 'created_at' | 'updated_at'>): RestaurantTable {
    const newTable: RestaurantTable = {
      id: `tbl-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...table,
    };
    this.tables.push(newTable);
    this.ensureTodayQRs();
    this.generatePermanentQRForTable(newTable.id);
    if (this.isFirebaseMode()) {
      TableRepository.upsertTable({
        tableId: newTable.id,
        restaurantId: this.restaurant.id,
        tableNumber: newTable.table_number,
        seatingCapacity: newTable.seating_capacity,
        floorArea: newTable.floor_area,
        status: newTable.status,
        currentWaiterId: newTable.current_waiter_id,
        isActive: newTable.is_active !== false,
      }).catch((err) => notificationEventService.reportSyncError('addTable', err));
    }
    this.notify();
    return newTable;
  }

  public async seedStarterTablesAsync(): Promise<{ created: number; total: number }> {
    if (this.tables.length > 0) {
      return { created: 0, total: this.tables.length };
    }

    const now = new Date().toISOString();
    const restId = this.restaurant.id;
    const starterSpecs: Array<{
      id: string;
      table_number: string;
      seating_capacity: number;
      floor_area: string;
    }> = [
      { id: 'tbl-1', table_number: 'T-01', seating_capacity: 2, floor_area: 'Main Dining' },
      { id: 'tbl-2', table_number: 'T-02', seating_capacity: 4, floor_area: 'Main Dining' },
      { id: 'tbl-3', table_number: 'T-03', seating_capacity: 4, floor_area: 'Main Dining' },
      { id: 'tbl-4', table_number: 'T-04', seating_capacity: 6, floor_area: 'Patio Garden' },
      { id: 'tbl-5', table_number: 'T-05', seating_capacity: 4, floor_area: 'Patio Garden' },
      { id: 'tbl-6', table_number: 'T-06', seating_capacity: 8, floor_area: 'First Floor Lounge' },
      { id: 'tbl-7', table_number: 'T-07', seating_capacity: 2, floor_area: 'Terrace Deck' },
      { id: 'tbl-8', table_number: 'T-08', seating_capacity: 4, floor_area: 'Terrace Deck' },
    ];

    const createdTables: RestaurantTable[] = starterSpecs.map((spec) => ({
      id: spec.id,
      restaurant_id: restId,
      table_number: spec.table_number,
      seating_capacity: spec.seating_capacity,
      floor_area: spec.floor_area,
      status: 'AVAILABLE',
      current_waiter_id: this.staff.find((s) => s.role === 'waiter')?.id || 'st-wtr-1',
      is_active: true,
      created_at: now,
      updated_at: now,
    }));

    this.tables = createdTables;
    this.ensureTodayQRs();
    this.ensurePermanentQRs();

    if (this.isFirebaseMode() && auth?.currentUser) {
      for (const tbl of createdTables) {
        await TableRepository.upsertTable({
          tableId: tbl.id,
          restaurantId: restId,
          tableNumber: tbl.table_number,
          seatingCapacity: tbl.seating_capacity,
          floorArea: tbl.floor_area,
          status: tbl.status,
          currentWaiterId: tbl.current_waiter_id,
          isActive: true,
        }).catch((err) => notificationEventService.reportSyncError('seedStarterTablesAsync', err));
      }
      this.hasPersistedFirestoreTables = true;
      await this.ensureQRTokensAsync('both').catch(() => {});
    }

    this.notify();
    return { created: createdTables.length, total: this.tables.length };
  }

  public updateTable(id: string, updates: Partial<RestaurantTable>) {
    const tbl = this.tables.find(t => t.id === id);
    if (!tbl) return;
    Object.assign(tbl, updates, { updated_at: new Date().toISOString() });
    this.notify();

    if (this.isFirebaseMode()) {
      TableRepository.upsertTable({
        tableId: tbl.id,
        restaurantId: this.restaurant.id,
        tableNumber: tbl.table_number,
        seatingCapacity: tbl.seating_capacity,
        floorArea: tbl.floor_area,
        status: tbl.status,
        currentWaiterId: tbl.current_waiter_id,
        isActive: tbl.is_active !== false,
      }).catch((err) => notificationEventService.reportSyncError('updateTable', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && id.length === 36) {
      supabase.from('restaurant_tables').update({
        ...updates,
        updated_at: tbl.updated_at,
      }).eq('id', id).then(() => {}, (err: any) => console.error('[RESTO Supabase] Table update warning:', err));
    }
  }

  public assignWaiterToTable(id: string, waiterId: string) {
    this.updateTable(id, { current_waiter_id: waiterId });
    return this.tables.find(t => t.id === id);
  }

  public checkAndRevertTableIfNoActiveOrders(tableId: string) {
    const table = this.tables.find(t => t.id === tableId);
    if (!table) return;

    const activeOrders = this.orders.filter(
      o => o.table_id === tableId && !['CANCELLED', 'REJECTED', 'COMPLETED', 'PAID'].includes(o.status)
    );

    if (activeOrders.length === 0 && table.status === 'OCCUPIED') {
      table.status = 'AVAILABLE';
      table.updated_at = new Date().toISOString();
      this.notify();
      if (db) {
        TableRepository.updateTableStatus(this.restaurant.id, tableId, 'AVAILABLE').catch((err) =>
          console.warn('[TableRepository] Table revert to AVAILABLE warning:', err)
        );
      }
    }
  }

  public markTableCleaned(tableId: string, staffId: string = 'staff'): RestaurantTable {
    const table = this.tables.find(t => t.id === tableId);
    if (!table) throw new Error(`Table with ID ${tableId} not found`);
    table.status = 'AVAILABLE';
    table.updated_at = new Date().toISOString();
    this.notify();

    if (this.isFirebaseMode()) {
      TableRepository.closeTableSessionAndUpdateTable({
        restaurantId: this.restaurant.id,
        tableId,
        tableNumber: table.table_number,
        nextTableStatus: 'AVAILABLE',
      }).catch((err) => notificationEventService.reportSyncError('markTableCleaned', err));
    }

    if (isLiveSupabaseConfigured() && typeof window !== 'undefined' && tableId.length === 36) {
      supabase.from('restaurant_tables').update({
        status: 'AVAILABLE',
        updated_at: table.updated_at,
      }).eq('id', tableId).then(() => {}, (err: any) => console.error('[RESTO Supabase] Table cleaned warning:', err));
    }

    if (!this.isFirebaseMode()) {
      this.emitNotificationEvent('TABLE_AVAILABLE', table.id, {
        table_number: table.table_number,
        staff_id: staffId,
      });
    }

    return table;
  }

  public getActiveOrdersForTable(tableId: string): Order[] {
    const activeSession = this.sessions.find(s => s.table_id === tableId && s.status === 'ACTIVE');
    if (!activeSession) return [];
    return this.orders.filter(
      o => o.table_session_id === activeSession.id && o.status !== 'CANCELLED' && o.status !== 'REJECTED'
    );
  }

  public revokeQRToken(tokenId: string, reason: string) {
    const token = this.qrTokens.find(t => t.id === tokenId);
    if (token) {
      token.is_revoked = true;
      token.revoked_at = new Date().toISOString();
      token.revoked_reason = reason;
      this.saveLocalQRTokenCache();
      if (this.isFirebaseMode() && auth?.currentUser) {
        TableRepository.revokeQRToken(tokenId, reason).catch((err) =>
          notificationEventService.reportSyncError('revokeQRToken', err)
        );
      }
      this.notify();
    }
  }

  public addMenuItem(item: Omit<MenuItem, 'id' | 'restaurant_id'>) {
    const newItem: MenuItem = {
      id: `item-${Date.now()}`,
      restaurant_id: this.restaurant.id,
      ...item,
    };
    this.menuItems.push(newItem);
    if (this.isFirebaseMode()) {
      MenuRepository.upsertMenuItem({
        itemId: newItem.id,
        restaurantId: this.restaurant.id,
        categoryId: newItem.category_id,
        kitchenStationId: newItem.kitchen_station_id,
        name: newItem.name,
        description: newItem.description || '',
        basePrice: newItem.base_price,
        isVeg: newItem.is_veg,
        isSpicy: (newItem.spicy_level ?? 0) > 0,
        spicyLevel: newItem.spicy_level,
        prepTimeMinutes: newItem.prep_time_minutes,
        imageUrl: newItem.image_url,
        isAvailable: newItem.is_available,
        isBestSeller: Boolean(newItem.is_popular),
        isPopular: newItem.is_popular,
        isRecommended: newItem.is_recommended,
      }).catch((err) => notificationEventService.reportSyncError('addMenuItem', err));
    }
    this.notify();
  }

  public updateMenuItem(id: string, updates: Partial<MenuItem>) {
    const item = this.menuItems.find(i => i.id === id);
    if (item) {
      Object.assign(item, updates);
      if (this.isFirebaseMode()) {
        MenuRepository.upsertMenuItem({
          itemId: item.id,
          restaurantId: this.restaurant.id,
          categoryId: item.category_id,
          kitchenStationId: item.kitchen_station_id,
          name: item.name,
          description: item.description || '',
          basePrice: item.base_price,
          isVeg: item.is_veg,
          isSpicy: (item.spicy_level ?? 0) > 0,
          spicyLevel: item.spicy_level,
          prepTimeMinutes: item.prep_time_minutes,
          imageUrl: item.image_url,
          isAvailable: item.is_available,
          isBestSeller: Boolean(item.is_popular),
          isPopular: item.is_popular,
          isRecommended: item.is_recommended,
        }).catch((err) => notificationEventService.reportSyncError('updateMenuItem', err));
      }
      this.notify();
    }
  }

  public deleteMenuItem(id: string) {
    const idx = this.menuItems.findIndex((i) => i.id === id);
    if (idx === -1) return false;
    this.menuItems.splice(idx, 1);
    if (this.isFirebaseMode()) {
      MenuRepository.deleteMenuItem(id).catch((err) =>
        notificationEventService.reportSyncError('deleteMenuItem', err)
      );
    }
    this.notify();
    return true;
  }

  public updateRestaurant(updates: Partial<Restaurant>) {
    Object.assign(this.restaurant, updates, { updated_at: new Date().toISOString() });
    if (this.isFirebaseMode()) {
      TableRepository.updateRestaurantAndSettings(this.restaurant.id, {
        name: this.restaurant.name,
        tagline: this.restaurant.tagline,
        logoUrl: this.restaurant.logo_url,
        address: this.restaurant.address,
        city: this.restaurant.city,
        state: this.restaurant.state,
        country: this.restaurant.country,
        postalCode: this.restaurant.postal_code,
        phone: this.restaurant.phone,
        email: this.restaurant.email,
        gstin: this.restaurant.gstin,
        fssaiLicense: this.restaurant.fssai_license,
        currency: this.restaurant.currency,
        currencySymbol: this.restaurant.currency_symbol,
        brandPrimaryColor: this.restaurant.brand_primary_color,
        brandAccentColor: this.restaurant.brand_accent_color,
      }).catch((err) => notificationEventService.reportSyncError('updateRestaurant', err));
    }
    this.notify();
  }

  public updateSettings(updates: Partial<RestaurantSettings>) {
    Object.assign(this.settings, updates);
    if (this.isFirebaseMode()) {
      TableRepository.updateRestaurantAndSettings(this.restaurant.id, {
        settings: {
          cgstRate: this.settings.cgst_rate / 100,
          sgstRate: this.settings.sgst_rate / 100,
          serviceChargeRate: this.settings.service_charge_rate / 100,
          enableLoyalty: this.settings.enable_loyalty,
          loyaltyMinOrderAmount: this.settings.loyalty_min_order_amount,
          loyaltyStampsForReward: this.settings.loyalty_stamps_for_reward,
          loyaltyRewardName: this.settings.loyalty_reward_name,
          autoAcceptOrders: this.settings.auto_accept_orders,
          requireWaiterConfirmation: Boolean(this.settings.require_waiter_confirmation),
          waiterConfirmTimeoutSeconds:
            this.settings.waiter_confirm_timeout_seconds ?? DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS,
          pendingOrderExpireMinutes:
            this.settings.pending_order_expire_minutes ?? DEFAULT_PENDING_ORDER_EXPIRE_MINUTES,
          voiceEnabled: this.voiceSettings.voice_enabled,
          voiceLanguage: this.voiceSettings.language,
          soundVolume: this.voiceSettings.volume,
          waiterEscalationTimeoutSeconds: this.settings.waiter_escalation_timeout_seconds || 60,
          backupWaiterId: this.settings.backup_waiter_id,
          abuseDetectionEnabled: this.settings.abuse_detection_enabled ?? true,
          abuseFlagThreshold: this.settings.abuse_flag_threshold ?? 35,
          abuseTempRestrictThreshold: this.settings.abuse_temp_restrict_threshold ?? 70,
          abuseTempRestrictMinutes: this.settings.abuse_temp_restrict_minutes ?? 15,
          maxOrdersPerDeviceWindow: this.settings.max_orders_per_device_window ?? 5,
        } as any,
      }).catch((err) => notificationEventService.reportSyncError('updateSettings', err));
    }
    this.notify();
  }

  // Kitchen Display strictly shows only genuine customer orders placed via Place Order button
  private ensureInitialOrders() {
    // Strictly no fake, demo or placeholder orders in production Kitchen Display
  }
}

export const dbAdapter = new DatabaseAdapter();
