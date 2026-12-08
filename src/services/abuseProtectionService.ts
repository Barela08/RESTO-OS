// ====================================================================
// RESTO OS - Fake Order Detection, Device Restriction & Abuse Protection
// Multi-signal risk scoring, restaurant-scoped restrictions, Owner audit logs
//
// INFRASTRUCTURE NOTE (Firebase Spark):
// - Uses an app-scoped random browser device identifier (localStorage +
//   sessionStorage fallback). No hardware IMEI/MAC/contacts are ever collected.
// - Because browser-local identifiers can be cleared or spoofed in incognito/
//   automated scripts, and Firebase Spark runs without Cloud Functions or a
//   dedicated Node verification server, IP-level rate limiting and server-signed
//   attestation require upgrading to a backend API or Cloud Functions + App Check.
// ====================================================================

import { auth, db, isFirebaseConfigured } from '../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  where,
  limit,
  serverTimestamp,
  Unsubscribe,
} from 'firebase/firestore';
import {
  AbuseAuditEntry,
  AbuseRiskLevel,
  CustomerAbuseRecord,
  RestaurantSettings,
  StaffRoleType,
} from '../types';

const DEVICE_STORAGE_KEY = 'resto_app_device_id';
const ABUSE_RECORDS_CACHE_KEY = 'resto_os_abuse_records_v1';
const ABUSE_LOGS_CACHE_KEY = 'resto_os_abuse_logs_v1';

export interface RiskEvaluationInput {
  restaurantId: string;
  deviceId: string;
  tableId: string;
  tableNumber?: string;
  tableSessionId: string;
  settings?: Partial<RestaurantSettings>;
  sessionAnomaly?: boolean;
  nowMs?: number;
}

export interface RiskEvaluationResult {
  allowed: boolean;
  riskLevel: AbuseRiskLevel;
  riskScore: number;
  flags: string[];
  triggerReason?: string;
  restrictedUntil?: string | null;
  customerMessage?: string;
  record: CustomerAbuseRecord;
}

export interface ActorIdentity {
  staffId: string;
  name: string;
  role: StaffRoleType | string;
}

export class AbuseProtectionService {
  private static records = new Map<string, CustomerAbuseRecord>();
  private static remoteSyncedRecordIds = new Set<string>();
  private static auditLogs: AbuseAuditEntry[] = [];
  private static listeners = new Set<() => void>();
  private static hydrated = false;
  private static storageListenerBound = false;

  private static reloadRecordsFromStorage() {
    try {
      if (typeof localStorage !== 'undefined') {
        const rawRecs = localStorage.getItem(ABUSE_RECORDS_CACHE_KEY);
        if (rawRecs) {
          const parsed = JSON.parse(rawRecs) as CustomerAbuseRecord[];
          if (Array.isArray(parsed)) {
            this.records.clear();
            parsed.forEach((r) => {
              if (r?.id) this.records.set(r.id, r);
            });
          }
        }
        const rawLogs = localStorage.getItem(ABUSE_LOGS_CACHE_KEY);
        if (rawLogs) {
          const parsedLogs = JSON.parse(rawLogs) as AbuseAuditEntry[];
          if (Array.isArray(parsedLogs)) {
            this.auditLogs = parsedLogs;
          }
        }
      }
    } catch {
      // Ignore storage deserialization errors
    }
  }

  private static hydrateFromStorage() {
    if (!this.hydrated) {
      this.hydrated = true;
      this.reloadRecordsFromStorage();
    }
    if (!this.storageListenerBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this.storageListenerBound = true;
      window.addEventListener('storage', (evt) => {
        if (evt.key === ABUSE_RECORDS_CACHE_KEY || evt.key === ABUSE_LOGS_CACHE_KEY) {
          this.reloadRecordsFromStorage();
          this.listeners.forEach((fn) => {
            try {
              fn();
            } catch {
              // Ignore subscriber error
            }
          });
        }
      });
    }
  }

  private static persistToStorage() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          ABUSE_RECORDS_CACHE_KEY,
          JSON.stringify(Array.from(this.records.values()))
        );
        localStorage.setItem(
          ABUSE_LOGS_CACHE_KEY,
          JSON.stringify(this.auditLogs.slice(0, 300))
        );
      }
    } catch {
      // Ignore quota errors
    }
  }

  private static notify() {
    this.persistToStorage();
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore subscriber error
      }
    });
  }

  public static subscribe(fn: () => void): () => void {
    this.hydrateFromStorage();
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public static resetMemoryStateForTests() {
    this.records.clear();
    this.remoteSyncedRecordIds.clear();
    this.auditLogs = [];
    this.hydrated = true;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(ABUSE_RECORDS_CACHE_KEY);
        localStorage.removeItem(ABUSE_LOGS_CACHE_KEY);
      }
    } catch {
      // Ignore
    }
  }

  /**
   * Privacy-conscious app-scoped random device ID (never reads hardware IMEI/MAC).
   */
  public static getOrCreateAppDeviceId(): string {
    try {
      if (typeof localStorage !== 'undefined') {
        const existing = localStorage.getItem(DEVICE_STORAGE_KEY);
        if (existing && existing.length >= 8) {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(DEVICE_STORAGE_KEY, existing);
          }
          return existing;
        }
      }
      if (typeof sessionStorage !== 'undefined') {
        const ses = sessionStorage.getItem(DEVICE_STORAGE_KEY);
        if (ses && ses.length >= 8) {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(DEVICE_STORAGE_KEY, ses);
          }
          return ses;
        }
      }
    } catch {
      // Ignore storage blocked
    }

    const randomToken =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const newId = `dev-${randomToken}`;

    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(DEVICE_STORAGE_KEY, newId);
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(DEVICE_STORAGE_KEY, newId);
    } catch {
      // Ignore
    }
    return newId;
  }

  public static maskDeviceId(deviceId: string): string {
    const clean = (deviceId || '').trim();
    if (!clean) return 'dev-unknown';
    if (clean.length <= 10) return `${clean.slice(0, 4)}••••`;
    return `${clean.slice(0, 7)}••••${clean.slice(-4)}`;
  }

  public static buildRecordId(restaurantId: string, deviceId: string): string {
    return `${restaurantId}_${deviceId}`;
  }

  public static getRecord(restaurantId: string, deviceId: string): CustomerAbuseRecord | undefined {
    this.hydrateFromStorage();
    return this.records.get(this.buildRecordId(restaurantId, deviceId));
  }

  public static getRecordsForRestaurant(restaurantId: string): CustomerAbuseRecord[] {
    this.hydrateFromStorage();
    return Array.from(this.records.values())
      .filter((r) => r.restaurant_id === restaurantId)
      .sort((a, b) => new Date(b.last_event_at).getTime() - new Date(a.last_event_at).getTime());
  }

  public static getAuditLogsForRestaurant(restaurantId: string): AbuseAuditEntry[] {
    this.hydrateFromStorage();
    return this.auditLogs
      .filter((l) => l.restaurant_id === restaurantId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  private static createEmptyRecord(
    restaurantId: string,
    deviceId: string,
    nowIso: string
  ): CustomerAbuseRecord {
    return {
      id: this.buildRecordId(restaurantId, deviceId),
      restaurant_id: restaurantId,
      device_id: deviceId,
      masked_device_id: this.maskDeviceId(deviceId),
      risk_level: 'NORMAL',
      risk_score: 0,
      is_blocked: false,
      restricted_until: null,
      block_scope: 'RESTAURANT',
      flags: [],
      rejected_orders_count: 0,
      cancelled_orders_count: 0,
      abandoned_orders_count: 0,
      rapid_attempts_count: 0,
      cross_table_orders_count: 0,
      recent_tables: [],
      recent_attempt_timestamps: [],
      false_positive_marked: false,
      last_event_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
  }

  /**
   * Check whether a device has a global block from Master Admin or restaurant-scoped block/restriction.
   */
  public static getActiveRestriction(
    restaurantId: string,
    deviceId: string,
    nowMs: number = Date.now()
  ): {
    blocked: boolean;
    temporarilyRestricted: boolean;
    record?: CustomerAbuseRecord;
    restrictedUntil?: string | null;
    message?: string;
  } {
    this.hydrateFromStorage();

    // 1. Check explicit GLOBAL Master Admin block across restaurants
    const globalBlock = Array.from(this.records.values()).find(
      (r) =>
        r.device_id === deviceId &&
        r.is_blocked &&
        r.block_scope === 'GLOBAL'
    );
    if (globalBlock) {
      return {
        blocked: true,
        temporarilyRestricted: false,
        record: globalBlock,
        message:
          'We are unable to process mobile orders from this device right now. Please speak directly with restaurant staff at the counter for assistance.',
      };
    }

    // 2. Check restaurant-scoped record ONLY (blocking in Rest A never affects Rest B)
    const rec = this.records.get(this.buildRecordId(restaurantId, deviceId));
    if (!rec) {
      return { blocked: false, temporarilyRestricted: false };
    }

    if (rec.is_blocked || rec.risk_level === 'BLOCKED') {
      return {
        blocked: true,
        temporarilyRestricted: false,
        record: rec,
        message:
          'Mobile ordering is currently restricted on this device for this restaurant. Please place your order with a waiter or at the counter.',
      };
    }

    if (rec.restricted_until) {
      const untilMs = new Date(rec.restricted_until).getTime();
      if (Number.isFinite(untilMs) && untilMs > nowMs) {
        const minsLeft = Math.max(1, Math.ceil((untilMs - nowMs) / 60000));
        return {
          blocked: false,
          temporarilyRestricted: true,
          record: rec,
          restrictedUntil: rec.restricted_until,
          message: `Too many rapid or unconfirmed order attempts were detected. Please wait about ${minsLeft} minute(s) or ask a waiter to place your order.`,
        };
      }
    }

    return { blocked: false, temporarilyRestricted: false, record: rec };
  }

  /**
   * Multi-signal evaluation executed right before creating a QR order.
   * Never permanently blocks on a single cancel, single rejection, or waiter timeout.
   */
  public static evaluateOrderAttempt(input: RiskEvaluationInput): RiskEvaluationResult {
    this.hydrateFromStorage();
    const nowMs = input.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const recordId = this.buildRecordId(input.restaurantId, input.deviceId);
    const existing =
      this.records.get(recordId) ||
      this.createEmptyRecord(input.restaurantId, input.deviceId, nowIso);

    const enabled = input.settings?.abuse_detection_enabled !== false;
    const flagThreshold = Math.max(15, Number(input.settings?.abuse_flag_threshold ?? 35));
    const tempRestrictThreshold = Math.max(
      flagThreshold + 15,
      Number(input.settings?.abuse_temp_restrict_threshold ?? 70)
    );
    const tempRestrictMinutes = Math.max(
      1,
      Number(input.settings?.abuse_temp_restrict_minutes ?? 15)
    );
    const maxOrdersWindow = Math.max(
      2,
      Number(input.settings?.max_orders_per_device_window ?? 5)
    );

    // Check active global/restaurant block or active temporary restriction first
    const restrictionCheck = this.getActiveRestriction(input.restaurantId, input.deviceId, nowMs);
    if (restrictionCheck.blocked || restrictionCheck.temporarilyRestricted) {
      return {
        allowed: false,
        riskLevel: restrictionCheck.blocked ? 'BLOCKED' : 'TEMPORARILY_RESTRICTED',
        riskScore: existing.risk_score,
        flags: existing.flags,
        triggerReason: existing.trigger_reason || 'Active device restriction',
        restrictedUntil: restrictionCheck.restrictedUntil || null,
        customerMessage: restrictionCheck.message,
        record: existing,
      };
    }

    // Clear expired temporary restriction cleanly
    let nextLevel: AbuseRiskLevel =
      existing.risk_level === 'TEMPORARILY_RESTRICTED' ? 'FLAGGED' : existing.risk_level;
    let restrictedUntil: string | null = null;

    if (!enabled) {
      return {
        allowed: true,
        riskLevel: 'NORMAL',
        riskScore: 0,
        flags: [],
        record: existing,
      };
    }

    // Sliding window of recent submission timestamps (last 5 minutes)
    const fiveMinutesAgo = nowMs - 5 * 60_000;
    const recentTimestamps = (existing.recent_attempt_timestamps || []).filter(
      (ts) => ts >= fiveMinutesAgo
    );
    const lastAttemptTs = recentTimestamps.length > 0 ? recentTimestamps[recentTimestamps.length - 1] : 0;
    recentTimestamps.push(nowMs);

    // Sliding list of distinct tables touched by this device within this restaurant
    const recentTables = Array.from(
      new Set([...(existing.recent_tables || []), input.tableId].filter(Boolean))
    ).slice(-6);

    const flags = new Set<string>(existing.flags || []);
    let signalDelta = 0;
    let rapidIncrement = 0;
    let crossTableIncrement = 0;
    const triggers: string[] = [];

    // Signal 1: Automation / robotic burst (< 1.2s between submissions)
    if (lastAttemptTs > 0 && nowMs - lastAttemptTs < 1200) {
      signalDelta += 30;
      rapidIncrement += 1;
      flags.add('AUTOMATION_BURST_CADENCE');
      triggers.push('Sub-second repeated submission cadence');
    }

    // Signal 2: Rapid order rate limit exceeded in 5-min window
    if (recentTimestamps.length > maxOrdersWindow) {
      signalDelta += 35;
      rapidIncrement += 1;
      flags.add('RAPID_ORDER_RATE_EXCEEDED');
      triggers.push(`More than ${maxOrdersWindow} submissions within 5 minutes`);
    }

    // Signal 3: Multiple unrelated tables spammed from the same device
    if (recentTables.length >= 3) {
      signalDelta += 35;
      crossTableIncrement += 1;
      flags.add('CROSS_TABLE_SPAM');
      triggers.push(`Same device submitted across ${recentTables.length} tables`);
    } else if (recentTables.length === 2 && recentTimestamps.length >= 3) {
      signalDelta += 15;
      flags.add('MULTI_TABLE_ACTIVITY');
    }

    // Signal 4: QR/session validation anomaly
    if (input.sessionAnomaly) {
      signalDelta += 40;
      flags.add('SESSION_ANOMALY');
      triggers.push('Session or QR integrity anomaly detected');
    }

    // Accumulate weighted score from stored rejection/abandoned/cancel counts + live burst
    const baseHistoricalScore =
      (existing.abandoned_orders_count >= 2 ? (existing.abandoned_orders_count - 1) * 25 : 0) +
      (existing.rejected_orders_count >= 2 ? (existing.rejected_orders_count - 1) * 25 : existing.rejected_orders_count * 10) +
      (existing.cancelled_orders_count >= 2 ? (existing.cancelled_orders_count - 1) * 20 : existing.cancelled_orders_count * 5);

    const nextScore = Math.min(100, Math.max(existing.risk_score, baseHistoricalScore) + signalDelta);
    const falsePositiveCleared = Boolean(existing.false_positive_marked) && signalDelta === 0;

    let triggerReason = existing.trigger_reason || undefined;
    if (triggers.length > 0) {
      triggerReason = triggers.join('; ');
    }

    if (falsePositiveCleared) {
      nextLevel = 'NORMAL';
    } else if (nextScore >= tempRestrictThreshold) {
      nextLevel = 'TEMPORARILY_RESTRICTED';
      restrictedUntil = new Date(nowMs + tempRestrictMinutes * 60_000).toISOString();
    } else if (nextScore >= flagThreshold) {
      nextLevel = 'FLAGGED';
    } else {
      nextLevel = 'NORMAL';
    }

    const updatedRecord: CustomerAbuseRecord = {
      ...existing,
      last_table_id: input.tableId,
      last_table_number: input.tableNumber || existing.last_table_number,
      last_session_id: input.tableSessionId,
      risk_level: nextLevel,
      risk_score: nextScore,
      is_blocked: false,
      restricted_until: restrictedUntil,
      trigger_reason: triggerReason || null,
      flags: Array.from(flags),
      rapid_attempts_count: existing.rapid_attempts_count + rapidIncrement,
      cross_table_orders_count: existing.cross_table_orders_count + crossTableIncrement,
      recent_tables: recentTables,
      recent_attempt_timestamps: recentTimestamps,
      false_positive_marked: signalDelta > 0 ? false : existing.false_positive_marked,
      last_event_at: nowIso,
      updated_at: nowIso,
    };

    this.records.set(recordId, updatedRecord);
    if (nextLevel !== existing.risk_level && nextLevel !== 'NORMAL') {
      this.appendAuditEntry({
        restaurantId: input.restaurantId,
        recordId,
        deviceId: input.deviceId,
        action: nextLevel === 'TEMPORARILY_RESTRICTED' ? 'TEMP_RESTRICTED' : 'FLAGGED',
        previousLevel: existing.risk_level,
        newLevel: nextLevel,
        reason: triggerReason || 'Multi-signal risk threshold crossed',
        metadata: { score: nextScore, flags: updatedRecord.flags, tableId: input.tableId },
        createdAt: nowIso,
      });
    }
    this.notify();
    this.syncRecordToFirestore(updatedRecord).catch(() => {});

    const allowed = nextLevel !== 'TEMPORARILY_RESTRICTED';
    return {
      allowed,
      riskLevel: nextLevel,
      riskScore: nextScore,
      flags: updatedRecord.flags,
      triggerReason,
      restrictedUntil,
      customerMessage: allowed
        ? undefined
        : `We noticed rapid repeated order attempts from this device. Please wait ${tempRestrictMinutes} minutes or speak with a waiter to continue ordering.`,
      record: updatedRecord,
    };
  }

  /**
   * Record negative post-submission outcome (rejected by waiter, abandoned/expired, or cancelled).
   * Single occurrences NEVER cause permanent blocking or immediate lockouts.
   */
  public static recordOutcomeSignal(params: {
    restaurantId: string;
    deviceId: string;
    outcome: 'REJECTED' | 'ABANDONED' | 'CANCELLED';
    tableId?: string;
    tableNumber?: string;
    reason?: string;
    settings?: Partial<RestaurantSettings>;
  }): CustomerAbuseRecord {
    this.hydrateFromStorage();
    const nowIso = new Date().toISOString();
    const recordId = this.buildRecordId(params.restaurantId, params.deviceId);
    const existing =
      this.records.get(recordId) ||
      this.createEmptyRecord(params.restaurantId, params.deviceId, nowIso);

    const rejected = existing.rejected_orders_count + (params.outcome === 'REJECTED' ? 1 : 0);
    const abandoned = existing.abandoned_orders_count + (params.outcome === 'ABANDONED' ? 1 : 0);
    const cancelled = existing.cancelled_orders_count + (params.outcome === 'CANCELLED' ? 1 : 0);

    const flags = new Set<string>(existing.flags || []);
    let addedScore = 0;
    let trigger = existing.trigger_reason || '';

    if (params.outcome === 'REJECTED') {
      addedScore = rejected >= 2 ? 25 : 10;
      if (rejected >= 2) {
        flags.add('REPEATED_WAITER_REJECTIONS');
        trigger = params.reason || `${rejected} orders rejected by floor staff`;
      }
    } else if (params.outcome === 'ABANDONED') {
      addedScore = abandoned >= 2 ? 25 : 10;
      if (abandoned >= 2) {
        flags.add('REPEATED_ABANDONED_ORDERS');
        trigger = `${abandoned} repeated abandoned/unconfirmed orders`;
      }
    } else if (params.outcome === 'CANCELLED') {
      // Single cancel is benign (+5 only, never blocks or restricts!)
      addedScore = cancelled >= 2 ? 20 : 5;
      if (cancelled >= 3) {
        flags.add('REPEATED_CANCELLATIONS');
        trigger = `${cancelled} repeated order cancellations`;
      }
    }

    const flagThreshold = Number(params.settings?.abuse_flag_threshold ?? 35);
    const tempRestrictThreshold = Number(params.settings?.abuse_temp_restrict_threshold ?? 70);
    const tempRestrictMinutes = Number(params.settings?.abuse_temp_restrict_minutes ?? 15);
    const nextScore = Math.min(100, existing.risk_score + addedScore);

    let nextLevel: AbuseRiskLevel = existing.risk_level;
    let restrictedUntil = existing.restricted_until || null;

    if (!existing.is_blocked) {
      if (nextScore >= tempRestrictThreshold) {
        nextLevel = 'TEMPORARILY_RESTRICTED';
        restrictedUntil = new Date(Date.now() + tempRestrictMinutes * 60_000).toISOString();
      } else if (nextScore >= flagThreshold) {
        nextLevel = 'FLAGGED';
      }
    }

    const updated: CustomerAbuseRecord = {
      ...existing,
      last_table_id: params.tableId || existing.last_table_id,
      last_table_number: params.tableNumber || existing.last_table_number,
      rejected_orders_count: rejected,
      abandoned_orders_count: abandoned,
      cancelled_orders_count: cancelled,
      risk_score: nextScore,
      risk_level: nextLevel,
      restricted_until: restrictedUntil,
      flags: Array.from(flags),
      trigger_reason: trigger || existing.trigger_reason || null,
      last_event_at: nowIso,
      updated_at: nowIso,
    };

    this.records.set(recordId, updated);
    this.appendAuditEntry({
      restaurantId: params.restaurantId,
      recordId,
      deviceId: params.deviceId,
      action:
        nextLevel === 'TEMPORARILY_RESTRICTED' && existing.risk_level !== 'TEMPORARILY_RESTRICTED'
          ? 'TEMP_RESTRICTED'
          : 'SIGNAL_RECORDED',
      previousLevel: existing.risk_level,
      newLevel: nextLevel,
      reason: `${params.outcome}: ${params.reason || 'Order outcome signal'}`,
      metadata: { rejected, abandoned, cancelled, nextScore },
      createdAt: nowIso,
    });
    this.notify();
    this.syncRecordToFirestore(updated).catch(() => {});
    return updated;
  }

  /**
   * Owner / Admin / Master Admin moderation actions
   */
  public static async applyModerationAction(params: {
    restaurantId: string;
    deviceId: string;
    action: 'REVIEWED' | 'TEMP_RESTRICTED' | 'PERMANENT_BLOCK' | 'UNBLOCKED' | 'FALSE_POSITIVE';
    actor: ActorIdentity;
    reason: string;
    durationMinutes?: number;
    scope?: 'RESTAURANT' | 'GLOBAL';
  }): Promise<CustomerAbuseRecord> {
    this.hydrateFromStorage();

    if (!['owner', 'admin', 'master_admin'].includes(params.actor.role)) {
      throw new Error('Only Restaurant Owners, Admins, or Master Admins can moderate blocked devices.');
    }

    const nowIso = new Date().toISOString();
    const recordId = this.buildRecordId(params.restaurantId, params.deviceId);
    const existing =
      this.records.get(recordId) ||
      this.createEmptyRecord(params.restaurantId, params.deviceId, nowIso);

    const updated: CustomerAbuseRecord = {
      ...existing,
      updated_at: nowIso,
      last_event_at: nowIso,
    };

    if (params.action === 'TEMP_RESTRICTED') {
      const mins = Math.max(1, params.durationMinutes || 30);
      updated.risk_level = 'TEMPORARILY_RESTRICTED';
      updated.is_blocked = false;
      updated.restricted_until = new Date(Date.now() + mins * 60_000).toISOString();
      updated.trigger_reason = params.reason || `Temporarily restricted for ${mins} minutes`;
      updated.blocked_by_staff_id = params.actor.staffId;
      updated.blocked_by_staff_name = params.actor.name;
      updated.blocked_at = nowIso;
    } else if (params.action === 'PERMANENT_BLOCK') {
      const requestedScope = params.scope === 'GLOBAL' && params.actor.role === 'master_admin' ? 'GLOBAL' : 'RESTAURANT';
      updated.risk_level = 'BLOCKED';
      updated.is_blocked = true;
      updated.restricted_until = null;
      updated.block_scope = requestedScope;
      updated.blocked_by_staff_id = params.actor.staffId;
      updated.blocked_by_staff_name = params.actor.name;
      updated.blocked_at = nowIso;
      updated.trigger_reason = params.reason || 'Permanently blocked by management';
    } else if (params.action === 'UNBLOCKED') {
      updated.risk_level = 'NORMAL';
      updated.is_blocked = false;
      updated.restricted_until = null;
      updated.risk_score = 0;
      updated.flags = [];
      updated.trigger_reason = `Unblocked: ${params.reason}`;
      updated.reviewed_by_staff_id = params.actor.staffId;
      updated.reviewed_at = nowIso;
    } else if (params.action === 'FALSE_POSITIVE') {
      updated.risk_level = 'NORMAL';
      updated.is_blocked = false;
      updated.restricted_until = null;
      updated.risk_score = 0;
      updated.flags = [];
      updated.rejected_orders_count = 0;
      updated.abandoned_orders_count = 0;
      updated.rapid_attempts_count = 0;
      updated.cross_table_orders_count = 0;
      updated.false_positive_marked = true;
      updated.false_positive_by_staff_id = params.actor.staffId;
      updated.reviewed_by_staff_id = params.actor.staffId;
      updated.reviewed_at = nowIso;
      updated.trigger_reason = `Marked false positive: ${params.reason}`;
    } else if (params.action === 'REVIEWED') {
      updated.reviewed_by_staff_id = params.actor.staffId;
      updated.reviewed_at = nowIso;
    }

    this.records.set(recordId, updated);
    this.appendAuditEntry({
      restaurantId: params.restaurantId,
      recordId,
      deviceId: params.deviceId,
      action: params.action,
      previousLevel: existing.risk_level,
      newLevel: updated.risk_level,
      actorStaffId: params.actor.staffId,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      reason: params.reason || params.action,
      metadata: { scope: updated.block_scope, restrictedUntil: updated.restricted_until },
      createdAt: nowIso,
    });
    this.notify();
    if (db && isFirebaseConfigured() && auth?.currentUser) {
      await this.syncRecordToFirestore(updated);
    }
    return updated;
  }

  private static appendAuditEntry(params: {
    restaurantId: string;
    recordId: string;
    deviceId: string;
    action: AbuseAuditEntry['action'];
    previousLevel: AbuseRiskLevel;
    newLevel: AbuseRiskLevel;
    actorStaffId?: string | null;
    actorName?: string | null;
    actorRole?: string | null;
    reason: string;
    metadata?: Record<string, any>;
    createdAt: string;
  }) {
    const entry: AbuseAuditEntry = {
      id: `ablog-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      restaurant_id: params.restaurantId,
      record_id: params.recordId,
      device_id: params.deviceId,
      masked_device_id: this.maskDeviceId(params.deviceId),
      action: params.action,
      previous_level: params.previousLevel,
      new_level: params.newLevel,
      actor_staff_id: params.actorStaffId || null,
      actor_name: params.actorName || null,
      actor_role: params.actorRole || null,
      reason: params.reason,
      metadata: params.metadata,
      created_at: params.createdAt,
    };
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > 500) {
      this.auditLogs = this.auditLogs.slice(0, 500);
    }
    this.syncAuditToFirestore(entry).catch(() => {});
  }

  public static async fetchRemoteRestrictionForCustomer(
    restaurantId: string,
    deviceId: string
  ): Promise<CustomerAbuseRecord | null> {
    if (!db || !isFirebaseConfigured() || !restaurantId || !deviceId) return null;
    try {
      const recordId = this.buildRecordId(restaurantId, deviceId);
      const snap = await getDoc(doc(db, 'customerAbuseRecords', recordId));
      if (!snap.exists()) {
        // Only clear cached record if it previously existed remotely and was deleted
        if (this.remoteSyncedRecordIds.has(recordId)) {
          this.remoteSyncedRecordIds.delete(recordId);
          if (this.records.has(recordId)) {
            this.records.delete(recordId);
            this.notify();
          }
        }
        return null;
      }
      this.remoteSyncedRecordIds.add(recordId);
      const d = snap.data() as any;
      const mapped = this.mapFirestoreRecord(d, snap.id);
      this.records.set(mapped.id, mapped);
      this.notify();
      return mapped;
    } catch {
      return null;
    }
  }

  /**
   * Real-time Firestore listener for a specific customer device so Admin/Owner
   * suspend/block actions immediately display the blocked screen on the customer's device.
   */
  public static subscribeToCustomerDeviceRestriction(
    restaurantId: string,
    deviceId: string,
    callback: (restriction: ReturnType<typeof AbuseProtectionService.getActiveRestriction>) => void
  ): Unsubscribe {
    this.hydrateFromStorage();
    const emitCurrent = () => {
      callback(this.getActiveRestriction(restaurantId, deviceId));
    };
    emitCurrent();

    const unsubLocal = this.subscribe(emitCurrent);
    if (!db || !isFirebaseConfigured() || !restaurantId || !deviceId) {
      return unsubLocal;
    }

    const recordId = this.buildRecordId(restaurantId, deviceId);
    const unsubRemote = onSnapshot(
      doc(db, 'customerAbuseRecords', recordId),
      (snap) => {
        if (!snap.exists()) {
          if (this.remoteSyncedRecordIds.has(recordId)) {
            this.remoteSyncedRecordIds.delete(recordId);
            if (this.records.has(recordId)) {
              this.records.delete(recordId);
              this.notify();
              return;
            }
          }
          emitCurrent();
          return;
        }
        this.remoteSyncedRecordIds.add(recordId);
        const mapped = this.mapFirestoreRecord(snap.data(), snap.id);
        this.records.set(mapped.id, mapped);
        this.notify();
      },
      () => {
        // Non-fatal: retain local restriction state
      }
    );

    return () => {
      unsubLocal();
      unsubRemote();
    };
  }

  public static subscribeToRestaurantAbuseRecords(
    restaurantId: string,
    callback?: (records: CustomerAbuseRecord[]) => void
  ): Unsubscribe {
    this.hydrateFromStorage();
    if (!db || !isFirebaseConfigured() || !restaurantId) return () => {};

    const q = query(
      collection(db, 'customerAbuseRecords'),
      where('restaurantId', '==', restaurantId),
      limit(200)
    );
    const unsubRecords = onSnapshot(
      q,
      (snap) => {
        snap.docs.forEach((docSnap) => {
          const mapped = this.mapFirestoreRecord(docSnap.data(), docSnap.id);
          this.records.set(mapped.id, mapped);
        });
        this.notify();
        if (callback) callback(this.getRecordsForRestaurant(restaurantId));
      },
      () => {}
    );

    const logsQ = query(
      collection(db, 'abuseAuditLogs'),
      where('restaurantId', '==', restaurantId),
      limit(200)
    );
    const unsubLogs = onSnapshot(
      logsQ,
      (snap) => {
        const remoteLogs = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            restaurant_id: d.restaurantId,
            record_id: d.recordId,
            device_id: d.deviceId,
            masked_device_id: d.maskedDeviceId || this.maskDeviceId(d.deviceId),
            action: d.action,
            previous_level: d.previousLevel,
            new_level: d.newLevel,
            actor_staff_id: d.actorStaffId || null,
            actor_name: d.actorName || null,
            actor_role: d.actorRole || null,
            reason: d.reason,
            metadata: d.metadata,
            created_at:
              typeof d.createdAt === 'string'
                ? d.createdAt
                : d.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
          } as AbuseAuditEntry;
        });
        const existingIds = new Set(remoteLogs.map((l) => l.id));
        const merged = [
          ...remoteLogs,
          ...this.auditLogs.filter((l) => !existingIds.has(l.id)),
        ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        this.auditLogs = merged.slice(0, 500);
        this.notify();
      },
      () => {}
    );

    return () => {
      unsubRecords();
      unsubLogs();
    };
  }

  public static async fetchRemoteAbuseRecords(restaurantId: string): Promise<CustomerAbuseRecord[]> {
    if (!db || !isFirebaseConfigured()) return this.getRecordsForRestaurant(restaurantId);
    try {
      const snap = await getDocs(
        query(collection(db, 'customerAbuseRecords'), where('restaurantId', '==', restaurantId), limit(200))
      );
      snap.docs.forEach((docSnap) => {
        const mapped = this.mapFirestoreRecord(docSnap.data(), docSnap.id);
        this.records.set(mapped.id, mapped);
      });
      this.notify();
    } catch {
      // Non-fatal
    }
    return this.getRecordsForRestaurant(restaurantId);
  }

  private static mapFirestoreRecord(d: any, id: string): CustomerAbuseRecord {
    const toIso = (val: any): string | null => {
      if (!val) return null;
      if (typeof val === 'string') return val;
      if (typeof val.toDate === 'function') return val.toDate().toISOString();
      if (val.seconds) return new Date(val.seconds * 1000).toISOString();
      return null;
    };
    return {
      id: d.recordId || id,
      restaurant_id: d.restaurantId,
      device_id: d.deviceId,
      masked_device_id: d.maskedDeviceId || this.maskDeviceId(d.deviceId),
      last_table_id: d.lastTableId || undefined,
      last_table_number: d.lastTableNumber || undefined,
      last_session_id: d.lastSessionId || undefined,
      risk_level: d.riskLevel || 'NORMAL',
      risk_score: Number(d.riskScore || 0),
      is_blocked: Boolean(d.isBlocked),
      restricted_until: toIso(d.restrictedUntil),
      blocked_by_staff_id: d.blockedByStaffId || null,
      blocked_by_staff_name: d.blockedByStaffName || null,
      blocked_at: toIso(d.blockedAt),
      block_scope: d.blockScope || 'RESTAURANT',
      trigger_reason: d.triggerReason || null,
      flags: Array.isArray(d.flags) ? d.flags : [],
      rejected_orders_count: Number(d.rejectedOrdersCount || 0),
      cancelled_orders_count: Number(d.cancelledOrdersCount || 0),
      abandoned_orders_count: Number(d.abandonedOrdersCount || 0),
      rapid_attempts_count: Number(d.rapidAttemptsCount || 0),
      cross_table_orders_count: Number(d.crossTableOrdersCount || 0),
      recent_tables: Array.isArray(d.recentTables) ? d.recentTables : [],
      recent_attempt_timestamps: Array.isArray(d.recentAttemptTimestamps)
        ? d.recentAttemptTimestamps
        : [],
      false_positive_marked: Boolean(d.falsePositiveMarked),
      false_positive_by_staff_id: d.falsePositiveByStaffId || null,
      reviewed_by_staff_id: d.reviewedByStaffId || null,
      reviewed_at: toIso(d.reviewedAt),
      last_event_at: toIso(d.lastEventAt) || new Date().toISOString(),
      created_at: toIso(d.createdAt) || new Date().toISOString(),
      updated_at: toIso(d.updatedAt) || new Date().toISOString(),
    };
  }

  private static async syncRecordToFirestore(record: CustomerAbuseRecord): Promise<void> {
    if (!db || !isFirebaseConfigured()) return;
    await setDoc(
      doc(db, 'customerAbuseRecords', record.id),
      {
        recordId: record.id,
        restaurantId: record.restaurant_id,
        deviceId: record.device_id,
        maskedDeviceId: record.masked_device_id,
        lastTableId: record.last_table_id || null,
        lastTableNumber: record.last_table_number || null,
        lastSessionId: record.last_session_id || null,
        riskLevel: record.risk_level,
        riskScore: record.risk_score,
        isBlocked: record.is_blocked,
        restrictedUntil: record.restricted_until || null,
        blockedByStaffId: record.blocked_by_staff_id || null,
        blockedByStaffName: record.blocked_by_staff_name || null,
        blockedAt: record.blocked_at || null,
        blockScope: record.block_scope || 'RESTAURANT',
        triggerReason: record.trigger_reason || null,
        flags: record.flags,
        rejectedOrdersCount: record.rejected_orders_count,
        cancelledOrdersCount: record.cancelled_orders_count,
        abandonedOrdersCount: record.abandoned_orders_count,
        rapidAttemptsCount: record.rapid_attempts_count,
        crossTableOrdersCount: record.cross_table_orders_count,
        recentTables: record.recent_tables || [],
        recentAttemptTimestamps: record.recent_attempt_timestamps || [],
        falsePositiveMarked: Boolean(record.false_positive_marked),
        falsePositiveByStaffId: record.false_positive_by_staff_id || null,
        reviewedByStaffId: record.reviewed_by_staff_id || null,
        reviewedAt: record.reviewed_at || null,
        lastEventAt: record.last_event_at,
        createdAt: record.created_at,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  private static async syncAuditToFirestore(entry: AbuseAuditEntry): Promise<void> {
    if (!db || !isFirebaseConfigured()) return;
    await setDoc(doc(db, 'abuseAuditLogs', entry.id), {
      logId: entry.id,
      restaurantId: entry.restaurant_id,
      recordId: entry.record_id,
      deviceId: entry.device_id,
      maskedDeviceId: entry.masked_device_id,
      action: entry.action,
      previousLevel: entry.previous_level,
      newLevel: entry.new_level,
      actorStaffId: entry.actor_staff_id || null,
      actorName: entry.actor_name || null,
      actorRole: entry.actor_role || null,
      reason: entry.reason.slice(0, 300),
      metadata: entry.metadata || {},
      createdAt: serverTimestamp(),
    });
  }
}

export const abuseProtectionService = AbuseProtectionService;
