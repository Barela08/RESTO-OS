// ====================================================================
// RESTO OS - Smart Waiter Auto-Assignment & Busy Fallback Routing Service
// Assigns pending QR orders to AVAILABLE live waiters by lowest workload,
// handles 20s response timeout reassignments, and escalates to Owner/Counter.
//
// INFRASTRUCTURE NOTE (Firebase Spark):
// - Timeout reassignment & pending order expiry execute from active Waiter,
//   Counter, and Owner/Admin sessions polling live Firestore state.
// - Guaranteed unattended server-side cron timeouts when zero staff devices are
//   open require deploying Cloud Functions or a Node backend scheduler.
// ====================================================================

import { db, isFirebaseConfigured } from '../lib/firebase';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  limit,
  Unsubscribe,
} from 'firebase/firestore';
import {
  Order,
  OrderReassignmentRecord,
  RestaurantSettings,
  RestaurantTable,
  Staff,
  WaiterAvailability,
  WaiterAvailabilityStatus,
} from '../types';

export const DEFAULT_HEARTBEAT_MAX_AGE_MS = 90_000; // 90s stale browser cutoff
export const DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS = 20;
export const DEFAULT_PENDING_ORDER_EXPIRE_MINUTES = 10;

export interface WaiterCandidate {
  staffId: string;
  name: string;
  availabilityStatus: WaiterAvailabilityStatus;
  isOnDuty: boolean;
  lastHeartbeatAtMs: number;
  activePendingCount: number;
  activeTableCount: number;
  totalWorkloadScore: number;
}

export interface WaiterAssignmentSelection {
  assignedWaiterId: string | null;
  assignedWaiterName: string | null;
  escalatedToOwner: boolean;
  escalationReason?: string;
  candidatesEvaluated: WaiterCandidate[];
}

export class WaiterRoutingService {
  /**
   * Compute eligible waiters strictly excluding BUSY, OFFLINE, off-duty,
   * inactive, or stale-heartbeat staff, ranked by lowest active workload.
   */
  public static getEligibleWaiterCandidates(params: {
    restaurantId: string;
    staffList: Staff[];
    waiterPresenceList?: WaiterAvailability[];
    orders: Order[];
    tables: RestaurantTable[];
    excludeWaiterIds?: string[];
    nowMs?: number;
    heartbeatMaxAgeMs?: number;
  }): WaiterCandidate[] {
    const nowMs = params.nowMs ?? Date.now();
    const maxAge = params.heartbeatMaxAgeMs ?? DEFAULT_HEARTBEAT_MAX_AGE_MS;
    const excluded = new Set(params.excludeWaiterIds || []);

    // Build combined waiter index from both Staff roster and non-PII WaiterAvailability telemetry
    const candidateMap = new Map<
      string,
      {
        staffId: string;
        name: string;
        status: WaiterAvailabilityStatus;
        isOnDuty: boolean;
        isActiveProfile: boolean;
        lastHeartbeatAtMs: number;
      }
    >();

    (params.staffList || []).forEach((s) => {
      if (s.restaurant_id !== params.restaurantId) return;
      const role = s.role || s.profile?.role_id;
      if (role !== 'waiter') return;
      const isProfileActive = s.profile ? s.profile.is_active !== false : true;
      const hbMs = s.last_heartbeat_at ? new Date(s.last_heartbeat_at).getTime() : 0;
      candidateMap.set(s.id, {
        staffId: s.id,
        name: s.name || s.profile?.full_name || s.employee_code || 'Waiter',
        status: s.availability_status || (s.is_on_duty ? 'AVAILABLE' : 'OFFLINE'),
        isOnDuty: s.is_on_duty !== false,
        isActiveProfile: isProfileActive,
        lastHeartbeatAtMs: Number.isFinite(hbMs) ? hbMs : 0,
      });
    });

    (params.waiterPresenceList || []).forEach((wp) => {
      if (wp.restaurant_id !== params.restaurantId) return;
      const existing = candidateMap.get(wp.staff_id);
      const hbMs = wp.last_heartbeat_at ? new Date(wp.last_heartbeat_at).getTime() : 0;
      if (existing) {
        existing.status = wp.availability_status || existing.status;
        existing.isOnDuty = wp.is_on_duty;
        existing.lastHeartbeatAtMs = Math.max(existing.lastHeartbeatAtMs, Number.isFinite(hbMs) ? hbMs : 0);
        if (wp.display_name) existing.name = wp.display_name;
      } else {
        candidateMap.set(wp.staff_id, {
          staffId: wp.staff_id,
          name: wp.display_name || 'Waiter',
          status: wp.availability_status || 'OFFLINE',
          isOnDuty: wp.is_on_duty,
          isActiveProfile: true,
          lastHeartbeatAtMs: Number.isFinite(hbMs) ? hbMs : 0,
        });
      }
    });

    const eligible: WaiterCandidate[] = [];

    candidateMap.forEach((w) => {
      if (excluded.has(w.staffId)) return;
      if (!w.isActiveProfile || !w.isOnDuty) return;
      if (w.status !== 'AVAILABLE') return;
      if (w.lastHeartbeatAtMs <= 0 || nowMs - w.lastHeartbeatAtMs > maxAge) {
        return; // Stale or offline browser session excluded
      }

      const activePendingCount = (params.orders || []).filter(
        (o) =>
          o.restaurant_id === params.restaurantId &&
          o.status === 'PENDING_CONFIRMATION' &&
          o.assigned_waiter_id === w.staffId
      ).length;

      const activeTableCount = (params.tables || []).filter(
        (t) =>
          t.restaurant_id === params.restaurantId &&
          t.current_waiter_id === w.staffId &&
          (t.status === 'OCCUPIED' || t.status === 'PAYMENT_PENDING')
      ).length;

      const totalWorkloadScore = activePendingCount * 2 + activeTableCount;

      eligible.push({
        staffId: w.staffId,
        name: w.name,
        availabilityStatus: w.status,
        isOnDuty: w.isOnDuty,
        lastHeartbeatAtMs: w.lastHeartbeatAtMs,
        activePendingCount,
        activeTableCount,
        totalWorkloadScore,
      });
    });

    return eligible.sort((a, b) => {
      if (a.totalWorkloadScore !== b.totalWorkloadScore) {
        return a.totalWorkloadScore - b.totalWorkloadScore;
      }
      if (a.activePendingCount !== b.activePendingCount) {
        return a.activePendingCount - b.activePendingCount;
      }
      return a.staffId.localeCompare(b.staffId);
    });
  }

  /**
   * Select the lowest-workload AVAILABLE waiter or flag for Owner/Counter escalation
   * when all waiters are busy, offline, or unresponsive.
   */
  public static selectWaiterForOrder(params: {
    restaurantId: string;
    staffList: Staff[];
    waiterPresenceList?: WaiterAvailability[];
    orders: Order[];
    tables: RestaurantTable[];
    excludeWaiterIds?: string[];
    nowMs?: number;
    heartbeatMaxAgeMs?: number;
  }): WaiterAssignmentSelection {
    const candidates = this.getEligibleWaiterCandidates(params);
    if (candidates.length === 0) {
      return {
        assignedWaiterId: null,
        assignedWaiterName: null,
        escalatedToOwner: true,
        escalationReason:
          'All waiters are currently busy, offline, or have stale connections. Escalated to Owner & Counter.',
        candidatesEvaluated: [],
      };
    }

    const chosen = candidates[0];
    return {
      assignedWaiterId: chosen.staffId,
      assignedWaiterName: chosen.name,
      escalatedToOwner: false,
      candidatesEvaluated: candidates,
    };
  }

  /**
   * Compute waiter availability summary across roster for Owner / Counter desk.
   */
  public static getWaiterWorkloadRoster(params: {
    restaurantId: string;
    staffList: Staff[];
    waiterPresenceList?: WaiterAvailability[];
    orders: Order[];
    tables: RestaurantTable[];
    nowMs?: number;
    heartbeatMaxAgeMs?: number;
  }): Array<{
    staffId: string;
    name: string;
    availabilityStatus: WaiterAvailabilityStatus;
    effectiveStatus: WaiterAvailabilityStatus;
    isStaleHeartbeat: boolean;
    activePendingCount: number;
    activeTableCount: number;
    lastHeartbeatAt?: string;
  }> {
    const nowMs = params.nowMs ?? Date.now();
    const maxAge = params.heartbeatMaxAgeMs ?? DEFAULT_HEARTBEAT_MAX_AGE_MS;
    const presenceById = new Map<string, WaiterAvailability>();
    (params.waiterPresenceList || []).forEach((wp) => {
      if (wp.restaurant_id === params.restaurantId) {
        presenceById.set(wp.staff_id, wp);
      }
    });

    return (params.staffList || [])
      .filter((s) => s.restaurant_id === params.restaurantId && (s.role || s.profile?.role_id) === 'waiter')
      .map((s) => {
        const wp = presenceById.get(s.id);
        const rawStatus: WaiterAvailabilityStatus =
          wp?.availability_status || s.availability_status || (s.is_on_duty ? 'AVAILABLE' : 'OFFLINE');
        const hbIso = wp?.last_heartbeat_at || s.last_heartbeat_at;
        const hbMs = hbIso ? new Date(hbIso).getTime() : 0;
        const isStale = rawStatus !== 'OFFLINE' && (hbMs <= 0 || nowMs - hbMs > maxAge);
        const effectiveStatus: WaiterAvailabilityStatus = isStale ? 'OFFLINE' : rawStatus;

        const activePendingCount = (params.orders || []).filter(
          (o) =>
            o.restaurant_id === params.restaurantId &&
            o.status === 'PENDING_CONFIRMATION' &&
            o.assigned_waiter_id === s.id
        ).length;

        const activeTableCount = (params.tables || []).filter(
          (t) =>
            t.restaurant_id === params.restaurantId &&
            t.current_waiter_id === s.id &&
            (t.status === 'OCCUPIED' || t.status === 'PAYMENT_PENDING')
        ).length;

        return {
          staffId: s.id,
          name: wp?.display_name || s.name || s.profile?.full_name || s.employee_code || 'Waiter',
          availabilityStatus: rawStatus,
          effectiveStatus,
          isStaleHeartbeat: isStale,
          activePendingCount,
          activeTableCount,
          lastHeartbeatAt: hbIso,
        };
      });
  }

  /**
   * Build next routing transition for an unassigned, timed-out, or busy-waiter pending order.
   * Returns null if order does not need routing updates yet.
   */
  public static computePendingOrderRoutingDecision(params: {
    order: Order;
    staffList: Staff[];
    waiterPresenceList?: WaiterAvailability[];
    orders: Order[];
    tables: RestaurantTable[];
    settings?: Partial<RestaurantSettings>;
    nowMs?: number;
    heartbeatMaxAgeMs?: number;
  }):
    | { type: 'NO_CHANGE' }
    | { type: 'EXPIRE_ORDER'; reason: string }
    | {
        type: 'REASSIGN_WAITER';
        newWaiterId: string;
        newWaiterName: string;
        assignmentExpiresAt: string;
        historyEntry: OrderReassignmentRecord;
        attempts: number;
      }
    | {
        type: 'ESCALATE_OWNER_COUNTER';
        reason: string;
        historyEntry?: OrderReassignmentRecord;
      } {
    const { order } = params;
    if (order.status !== 'PENDING_CONFIRMATION') {
      return { type: 'NO_CHANGE' };
    }

    const nowMs = params.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const timeoutSec = Math.max(
      5,
      Number(params.settings?.waiter_confirm_timeout_seconds ?? DEFAULT_WAITER_CONFIRM_TIMEOUT_SECONDS)
    );
    const expireMinutes = Math.max(
      1,
      Number(params.settings?.pending_order_expire_minutes ?? DEFAULT_PENDING_ORDER_EXPIRE_MINUTES)
    );

    const createdMs = new Date(order.created_at).getTime();
    if (Number.isFinite(createdMs) && nowMs - createdMs >= expireMinutes * 60_000) {
      return {
        type: 'EXPIRE_ORDER',
        reason: `Pending QR order expired after ${expireMinutes} minutes without confirmation.`,
      };
    }

    const eligibleNow = this.getEligibleWaiterCandidates({
      restaurantId: order.restaurant_id,
      staffList: params.staffList,
      waiterPresenceList: params.waiterPresenceList,
      orders: params.orders,
      tables: params.tables,
      nowMs,
      heartbeatMaxAgeMs: params.heartbeatMaxAgeMs,
    });

    const currentAssignedId = order.assigned_waiter_id || null;
    const currentStillAvailable = currentAssignedId
      ? eligibleNow.some((c) => c.staffId === currentAssignedId)
      : false;
    const expiresMs = order.assignment_expires_at
      ? new Date(order.assignment_expires_at).getTime()
      : 0;
    const hasTimedOut = Boolean(currentAssignedId && expiresMs > 0 && nowMs >= expiresMs);

    // Case A: Already escalated to Owner/Counter, check if a waiter just came AVAILABLE and order hasn't been tried on them recently
    if (order.escalated_to_owner && !currentAssignedId) {
      if (eligibleNow.length > 0) {
        const triedIds = new Set(
          (order.reassignment_history || [])
            .map((h) => h.to_waiter_id || h.from_waiter_id)
            .filter(Boolean) as string[]
        );
        const freshWaiter = eligibleNow.find((c) => !triedIds.has(c.staffId));
        if (freshWaiter) {
          const attempts = (order.assignment_attempts || 0) + 1;
          return {
            type: 'REASSIGN_WAITER',
            newWaiterId: freshWaiter.staffId,
            newWaiterName: freshWaiter.name,
            assignmentExpiresAt: new Date(nowMs + timeoutSec * 1000).toISOString(),
            attempts,
            historyEntry: {
              attempt: attempts,
              from_waiter_id: null,
              from_waiter_name: 'Owner/Counter Escalation Queue',
              to_waiter_id: freshWaiter.staffId,
              to_waiter_name: freshWaiter.name,
              reason: 'Available waiter detected; auto-assigned from escalation queue',
              timestamp: nowIso,
            },
          };
        }
      }
      return { type: 'NO_CHANGE' };
    }

    // Case B: Assigned waiter is still AVAILABLE and timeout hasn't elapsed yet
    if (currentAssignedId && currentStillAvailable && !hasTimedOut) {
      return { type: 'NO_CHANGE' };
    }

    // Case C: Waiter went BUSY/OFFLINE/stale OR response timer expired -> find next waiter
    const priorWaiters = new Set<string>(
      (order.reassignment_history || [])
        .map((h) => h.from_waiter_id || '')
        .concat(currentAssignedId ? [currentAssignedId] : [])
        .filter(Boolean)
    );

    const nextCandidate =
      eligibleNow.find((c) => !priorWaiters.has(c.staffId)) ||
      null;

    const reason = !currentAssignedId
      ? 'No waiter initially assigned'
      : hasTimedOut
      ? `Waiter ${order.assigned_waiter_name || currentAssignedId} did not respond within ${timeoutSec}s`
      : `Waiter ${order.assigned_waiter_name || currentAssignedId} became busy or offline`;

    if (nextCandidate) {
      const attempts = (order.assignment_attempts || 1) + 1;
      return {
        type: 'REASSIGN_WAITER',
        newWaiterId: nextCandidate.staffId,
        newWaiterName: nextCandidate.name,
        assignmentExpiresAt: new Date(nowMs + timeoutSec * 1000).toISOString(),
        attempts,
        historyEntry: {
          attempt: attempts,
          from_waiter_id: currentAssignedId,
          from_waiter_name: order.assigned_waiter_name || null,
          to_waiter_id: nextCandidate.staffId,
          to_waiter_name: nextCandidate.name,
          reason,
          timestamp: nowIso,
        },
      };
    }

    // Case D: No other available waiter -> Escalate to Owner & Counter
    if (!order.escalated_to_owner || currentAssignedId !== null) {
      return {
        type: 'ESCALATE_OWNER_COUNTER',
        reason: `${reason}. All other waiters are busy, offline, or unresponsive.`,
        historyEntry: {
          attempt: (order.assignment_attempts || 1) + 1,
          from_waiter_id: currentAssignedId,
          from_waiter_name: order.assigned_waiter_name || null,
          to_waiter_id: null,
          to_waiter_name: 'Owner & Counter Desk',
          reason: `${reason}; escalated to Owner & Counter`,
          timestamp: nowIso,
        },
      };
    }

    return { type: 'NO_CHANGE' };
  }

  /**
   * Persist waiter live availability & heartbeat to Firestore `waiterAvailability/{staffId}`
   * (non-PII telemetry readable during QR ordering without exposing staff roster PII).
   */
  public static async publishWaiterAvailability(params: {
    restaurantId: string;
    staffId: string;
    displayName: string;
    availabilityStatus: WaiterAvailabilityStatus;
    isOnDuty: boolean;
    activePendingCount?: number;
    activeTableCount?: number;
  }): Promise<void> {
    if (!db || !isFirebaseConfigured() || !params.staffId || !params.restaurantId) return;
    const nowIso = new Date().toISOString();
    await setDoc(
      doc(db, 'waiterAvailability', params.staffId),
      {
        staffId: params.staffId,
        restaurantId: params.restaurantId,
        displayName: params.displayName || 'Waiter',
        availabilityStatus: params.availabilityStatus,
        isOnDuty: params.isOnDuty,
        activePendingCount: Number(params.activePendingCount ?? 0),
        activeTableCount: Number(params.activeTableCount ?? 0),
        lastHeartbeatAt: nowIso,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  public static async fetchWaiterAvailability(restaurantId: string): Promise<WaiterAvailability[]> {
    if (!db || !isFirebaseConfigured() || !restaurantId) return [];
    try {
      const snap = await getDocs(
        query(
          collection(db, 'waiterAvailability'),
          where('restaurantId', '==', restaurantId),
          limit(50)
        )
      );
      return snap.docs.map((d) => this.mapDoc(d.data(), d.id));
    } catch {
      return [];
    }
  }

  public static subscribeToWaiterAvailability(
    restaurantId: string,
    callback: (list: WaiterAvailability[]) => void
  ): Unsubscribe {
    if (!db || !isFirebaseConfigured() || !restaurantId) return () => {};
    const q = query(
      collection(db, 'waiterAvailability'),
      where('restaurantId', '==', restaurantId),
      limit(50)
    );
    return onSnapshot(
      q,
      (snap) => {
        callback(snap.docs.map((d) => this.mapDoc(d.data(), d.id)));
      },
      () => {}
    );
  }

  private static mapDoc(d: any, id: string): WaiterAvailability {
    const toIso = (val: any): string => {
      if (!val) return new Date(0).toISOString();
      if (typeof val === 'string') return val;
      if (typeof val.toDate === 'function') return val.toDate().toISOString();
      if (val.seconds) return new Date(val.seconds * 1000).toISOString();
      return new Date(0).toISOString();
    };
    return {
      staff_id: d.staffId || id,
      restaurant_id: d.restaurantId,
      display_name: d.displayName || 'Waiter',
      availability_status: d.availabilityStatus || 'OFFLINE',
      is_on_duty: Boolean(d.isOnDuty),
      active_pending_count: Number(d.activePendingCount || 0),
      active_table_count: Number(d.activeTableCount || 0),
      last_heartbeat_at: toIso(d.lastHeartbeatAt),
      updated_at: toIso(d.updatedAt),
    };
  }
}

export const waiterRoutingService = WaiterRoutingService;
