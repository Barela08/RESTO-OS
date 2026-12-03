import React, { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { Button } from '../../components/ui/Button';
import { dbAdapter } from '../../services/databaseAdapter';
import { useAuthStore } from '../../store/authStore';
import {
  notificationEventService,
  NotificationDiagnosticsSnapshot,
  ListenerKey,
} from '../../services/firebase/notificationEventService';
import { fcmService } from '../../services/firebase/fcmService';
import { deviceRegistrationService } from '../../services/firebase/deviceRegistrationService';
import { getFirebaseRuntimeInfo } from '../../lib/firebase';
import { FirestoreDeviceRegistration, FirestoreNotificationEvent } from '../../types/firestore';
import { formatDateTime } from '../../utils/date';
import {
  Activity,
  Bell,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  AlertTriangle,
} from 'lucide-react';

export const AdminNotificationsDiagnostics: React.FC = () => {
  const { currentProfile } = useAuthStore();
  const restaurantId = currentProfile?.restaurant_id || dbAdapter.getRestaurant().id || 'rest-001-main';

  const [diag, setDiag] = useState<NotificationDiagnosticsSnapshot>(() =>
    notificationEventService.getDiagnosticsSnapshot()
  );
  const [devices, setDevices] = useState<FirestoreDeviceRegistration[]>([]);
  const [recoveredPending, setRecoveredPending] = useState<FirestoreNotificationEvent[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const runtimeInfo = getFirebaseRuntimeInfo();
  const [syncDiag, setSyncDiag] = useState(() => dbAdapter.getSyncDiagnostics());

  const loadDevicesAndPending = useCallback(async () => {
    const [devList, pendingList] = await Promise.all([
      deviceRegistrationService.getActiveDevicesForRestaurant(restaurantId),
      notificationEventService.recoverPendingEvents(restaurantId),
    ]);
    setDevices(devList);
    setRecoveredPending(pendingList);
  }, [restaurantId]);

  useEffect(() => {
    let active = true;
    const unsub = notificationEventService.subscribeDiagnostics(setDiag);
    const unsubDb = dbAdapter.subscribe(() => setSyncDiag(dbAdapter.getSyncDiagnostics()));
    Promise.all([
      deviceRegistrationService.getActiveDevicesForRestaurant(restaurantId),
      notificationEventService.recoverPendingEvents(restaurantId),
    ])
      .then(([devList, pendingList]) => {
        if (!active) return;
        setDevices(devList);
        setRecoveredPending(pendingList);
      })
      .catch(() => {});
    return () => {
      active = false;
      unsub();
      unsubDb();
    };
  }, [restaurantId]);

  const handleEnableNotifications = async () => {
    setBusyAction('enable_push');
    setFeedback(null);
    const token = await fcmService.requestPermissionAndGetToken(currentProfile?.role_id || 'admin');
    setBusyAction(null);
    if (token) {
      setFeedback({ type: 'success', text: `Browser Web Push enabled (${notificationEventService.maskToken(token)}).` });
      loadDevicesAndPending().catch(() => {});
    } else {
      setFeedback({
        type: 'error',
        text: `Unable to obtain FCM token (Permission: ${fcmService.getPermissionState()}, Firebase configured: ${diag.firebaseConfigured}).`,
      });
    }
  };

  const handleRefreshToken = async () => {
    setBusyAction('refresh_token');
    setFeedback(null);
    const token = await fcmService.refreshAndSyncToken();
    setBusyAction(null);
    setFeedback(
      token
        ? { type: 'success', text: `FCM token refreshed: ${notificationEventService.maskToken(token)}` }
        : { type: 'error', text: 'Token refresh skipped or unavailable. Check browser permission and Firebase VAPID config.' }
    );
    loadDevicesAndPending().catch(() => {});
  };

  const handleClearToken = async () => {
    setBusyAction('clear_token');
    await fcmService.clearInvalidToken();
    setBusyAction(null);
    setFeedback({ type: 'success', text: 'FCM token cleared from this browser and Firestore deviceRegistrations.' });
    loadDevicesAndPending().catch(() => {});
  };

  const handleReconnectListeners = async () => {
    setBusyAction('reconnect');
    dbAdapter.startFirestoreSyncForContext({
      role: currentProfile?.role_id || 'admin',
      restaurantId,
      staffId: currentProfile?.staff_id || currentProfile?.id,
      force: true,
    });
    notificationEventService.startListening({
      restaurantId,
      role: currentProfile?.role_id || 'admin',
      userId: currentProfile?.id || null,
      getVoiceSettings: () => dbAdapter.getVoiceSettings(),
    });
    setSyncDiag(dbAdapter.getSyncDiagnostics());
    await loadDevicesAndPending();
    setBusyAction(null);
    setFeedback({ type: 'success', text: 'Re-registered all role-scoped Firestore and notification listeners.' });
  };

  const handleRetryEvent = async (eventId: string) => {
    const res = await notificationEventService.retryEvent(eventId);
    setFeedback({ type: res.success ? 'success' : 'error', text: res.message });
    await loadDevicesAndPending();
  };

  const handleAcknowledgeEvent = async (eventId: string) => {
    await notificationEventService.acknowledgeEvent(eventId, currentProfile?.id);
    setFeedback({ type: 'success', text: `Event ${eventId} marked ACKNOWLEDGED.` });
    await loadDevicesAndPending();
  };

  const listenerEntries = Object.entries(diag.listenerStatus) as [ListenerKey, 'ACTIVE' | 'IDLE' | 'ERROR'][];

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Notification & Real-Time Sync Diagnostics
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspect multi-device Firestore listeners, Web Push (FCM) registration, RTDB connection health & persistent event delivery
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="orange"
              isLoading={busyAction === 'reconnect'}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={handleReconnectListeners}
            >
              Reconnect Listeners
            </Button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between ${
              feedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            <span>{feedback.text}</span>
            <button onClick={() => setFeedback(null)} className="underline text-[11px] ml-4">
              Dismiss
            </button>
          </div>
        )}

        {!diag.firebaseConfigured && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold text-sm">Firebase Environment Variables Not Configured</p>
              <p className="mt-1 text-amber-800 leading-relaxed">
                Cross-device synchronization requires <code className="font-mono bg-amber-100 px-1 rounded">VITE_FIREBASE_*</code> keys in your deployment environment. Currently running in isolated local mode.
              </p>
            </div>
          </div>
        )}

        {/* Top Diagnostics Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Firestore Sync</span>
              {diag.firestoreConnected === 'CONNECTED' ? (
                <Wifi className="w-4 h-4 text-emerald-600" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-500" />
              )}
            </div>
            <p className="text-lg font-bold text-slate-900">{diag.firestoreConnected}</p>
            <p className="text-[11px] text-slate-500">
              Project: <strong className="font-mono text-slate-700">{runtimeInfo.projectId || 'Not configured'}</strong>
            </p>
            <p className="text-[11px] text-slate-500">
              RTDB Presence: <strong className="text-slate-700">{runtimeInfo.hasRtdb ? diag.rtdbConnected : 'Disabled'}</strong>
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Current Device Context</span>
              <Smartphone className="w-4 h-4 text-brand-purple" />
            </div>
            <p className="text-sm font-bold text-slate-900 uppercase">
              {syncDiag.activeContext?.role || diag.role || currentProfile?.role_id || 'Unassigned'} · {diag.deviceType}
            </p>
            <p className="text-[11px] font-mono text-slate-500 truncate" title={diag.deviceId}>
              ID: {diag.deviceId} · {syncDiag.activeListeners.length} Listeners
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Web Push (FCM)</span>
              <Bell className="w-4 h-4 text-brand-orange" />
            </div>
            <p className="text-sm font-bold text-slate-900">
              Permission: <span className="uppercase">{diag.notificationPermission}</span>
            </p>
            <p className="text-[11px] font-mono text-slate-500 truncate">
              {diag.fcmTokenMasked || 'No active FCM token'}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Event Delivery Queue</span>
              <Activity className="w-4 h-4 text-blue-600" />
            </div>
            <p className="text-lg font-bold text-slate-900">
              {diag.pendingEventCount} Pending · {diag.failedDeliveryCount} Failed
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              Last event: {diag.lastReceivedEventAt ? formatDateTime(diag.lastReceivedEventAt) : 'None yet'}
            </p>
          </div>
        </div>

        {/* Browser Push Token Controls + Sync Error */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">Browser Push & Token Management</h2>
              <p className="text-xs text-slate-500">
                Server push status: <span className="font-mono font-bold text-slate-700">{diag.lastPushServerStatus || 'Idle'}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" isLoading={busyAction === 'enable_push'} onClick={handleEnableNotifications}>
                Request Push Permission
              </Button>
              <Button size="sm" variant="outline" isLoading={busyAction === 'refresh_token'} onClick={handleRefreshToken}>
                Refresh FCM Token
              </Button>
              <Button
                size="sm"
                variant="outline"
                isLoading={busyAction === 'clear_token'}
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={handleClearToken}
              >
                Clear Token
              </Button>
            </div>
          </div>

          {diag.lastSyncError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" />
              <span>
                <strong>Last Sync Error:</strong> {diag.lastSyncError}
              </span>
            </div>
          )}

          {/* Active Subscription Listener Health Badges */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Active Firestore Listeners
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {listenerEntries.map(([name, status]) => (
                <div
                  key={name}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between text-xs"
                >
                  <span className="font-mono font-semibold text-slate-700">{name}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                      status === 'ACTIVE'
                        ? 'bg-emerald-100 text-emerald-700'
                        : status === 'ERROR'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Registered Devices on Restaurant */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900">
              Registered Terminal Devices ({devices.length})
            </h2>
            <Button size="sm" variant="outline" onClick={() => loadDevicesAndPending()}>
              Refresh List
            </Button>
          </div>
          {devices.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No device registrations found in Firestore yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                    <th className="py-2 px-3">Device ID</th>
                    <th className="py-2 px-3">Role</th>
                    <th className="py-2 px-3">Form Factor</th>
                    <th className="py-2 px-3">FCM Token</th>
                    <th className="py-2 px-3">Permission</th>
                    <th className="py-2 px-3">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {devices.map((dev) => (
                    <tr key={dev.deviceId}>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-700">{dev.deviceId}</td>
                      <td className="py-2 px-3 font-bold uppercase text-brand-purple">{dev.role}</td>
                      <td className="py-2 px-3 text-slate-600">{dev.deviceType}</td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                        {notificationEventService.maskToken(dev.fcmToken || null) || 'None'}
                      </td>
                      <td className="py-2 px-3 uppercase text-[11px]">{dev.notificationPermission}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            dev.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {dev.isActive ? 'ACTIVE' : 'OFFLINE'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Persistent Notification Events Log */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-slate-900">
              Persistent Notification Events ({diag.recentEvents.length || recoveredPending.length})
            </h2>
            <span className="text-[11px] text-slate-500">Firestore notificationEvents collection</span>
          </div>

          {(diag.recentEvents.length > 0 ? diag.recentEvents : recoveredPending).length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No persistent notification events recorded in this session yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                    <th className="py-2 px-3">Event ID</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Table</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Devices Delivered</th>
                    <th className="py-2 px-3">Retries</th>
                    <th className="py-2 px-3 text-right">Recovery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(diag.recentEvents.length > 0 ? diag.recentEvents : recoveredPending).map((evt) => (
                    <tr key={evt.eventId}>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-700">{evt.eventId}</td>
                      <td className="py-2 px-3 font-bold text-slate-900">{evt.eventType}</td>
                      <td className="py-2 px-3">{evt.tableNumber || evt.tableId || '—'}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            evt.deliveryStatus === 'ACKNOWLEDGED'
                              ? 'bg-emerald-100 text-emerald-700'
                              : evt.deliveryStatus === 'DELIVERED'
                              ? 'bg-blue-100 text-blue-700'
                              : evt.deliveryStatus === 'FAILED'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {evt.deliveryStatus || 'PENDING'}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                        {evt.deliveredToDevices?.length || 0}
                      </td>
                      <td className="py-2 px-3 font-mono">{evt.retryCount || 0}</td>
                      <td className="py-2 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="py-1 text-[11px]"
                            leftIcon={<RotateCcw className="w-3 h-3" />}
                            onClick={() => handleRetryEvent(evt.eventId)}
                          >
                            Retry
                          </Button>
                          {evt.deliveryStatus !== 'ACKNOWLEDGED' && (
                            <Button
                              size="sm"
                              variant="success"
                              className="py-1 text-[11px]"
                              leftIcon={<CheckCircle2 className="w-3 h-3" />}
                              onClick={() => handleAcknowledgeEvent(evt.eventId)}
                            >
                              Ack
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
};
