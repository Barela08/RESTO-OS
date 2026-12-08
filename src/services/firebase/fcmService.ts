// ====================================================================
// RESTO OS - Firebase Cloud Messaging (FCM) Service
// Manages device token registration, foreground alerts & voice triggers
// ====================================================================

import { getFCM, firebaseConfig, isFirebaseConfigured } from '../../lib/firebase';
import { getToken, deleteToken, onMessage, MessagePayload, Unsubscribe } from 'firebase/messaging';
import { audioService } from '../audioService';
import { voiceAnnouncementService } from '../voiceAnnouncementService';
import { deviceRegistrationService } from './deviceRegistrationService';
import { notificationEventService } from './notificationEventService';

export interface FCMStatusSnapshot {
  supported: boolean;
  permission: 'default' | 'granted' | 'denied' | 'unsupported';
  hasToken: boolean;
  tokenMasked: string | null;
  serviceWorkerReady: boolean;
  isListening: boolean;
}

export class FCMService {
  private static instance: FCMService;
  private currentToken: string | null = null;
  private isListening = false;
  private messageUnsub: Unsubscribe | null = null;
  private swRegistration: ServiceWorkerRegistration | null = null;

  public static getInstance(): FCMService {
    if (!FCMService.instance) {
      FCMService.instance = new FCMService();
    }
    return FCMService.instance;
  }

  public getPermissionState(): 'default' | 'granted' | 'denied' | 'unsupported' {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission as 'default' | 'granted' | 'denied';
  }

  private buildServiceWorkerUrl(): string {
    const params = new URLSearchParams();
    if (firebaseConfig.apiKey) params.set('apiKey', firebaseConfig.apiKey);
    if (firebaseConfig.projectId) params.set('projectId', firebaseConfig.projectId);
    if (firebaseConfig.messagingSenderId) params.set('messagingSenderId', firebaseConfig.messagingSenderId);
    if (firebaseConfig.appId) params.set('appId', firebaseConfig.appId);
    const qs = params.toString();
    return qs ? `/firebase-messaging-sw.js?${qs}` : '/firebase-messaging-sw.js';
  }

  public async registerServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return undefined;
    }
    if (!isFirebaseConfigured()) {
      return undefined;
    }
    try {
      const reg = await navigator.serviceWorker.register(this.buildServiceWorkerUrl(), {
        scope: '/firebase-cloud-messaging-push-scope',
      });
      this.swRegistration = reg;
      return reg;
    } catch (swErr) {
      console.warn('[FCM] Service worker registration error:', swErr);
      return undefined;
    }
  }

  /**
   * Request browser notification permission and register FCM device token.
   * Customer role strictly remains silent and never subscribes to staff push alerts.
   */
  public async requestPermissionAndGetToken(roleOverride?: string): Promise<string | null> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      notificationEventService.updateTokenDiagnostics(null, 'BROWSER_UNSUPPORTED');
      return null;
    }

    const activeRole =
      roleOverride ||
      localStorage.getItem('resto_active_role') ||
      localStorage.getItem('resto_staff_role');

    if (activeRole === 'customer') {
      return null;
    }

    if (!isFirebaseConfigured()) {
      notificationEventService.updateTokenDiagnostics(null, 'FIREBASE_NOT_CONFIGURED');
      return null;
    }

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        notificationEventService.updateTokenDiagnostics(null, `PERMISSION_${permission.toUpperCase()}`);
        return null;
      }

      return await this.refreshAndSyncToken();
    } catch (error) {
      console.warn('[FCM] Failed to retrieve device token:', error);
      notificationEventService.updateTokenDiagnostics(null, 'TOKEN_REQUEST_FAILED');
      return null;
    }
  }

  /**
   * Silently sync or refresh FCM token if Notification permission is already granted
   */
  public async refreshAndSyncToken(): Promise<string | null> {
    if (typeof window === 'undefined' || !('Notification' in window)) return null;
    if (Notification.permission !== 'granted') {
      notificationEventService.updateTokenDiagnostics(null);
      return null;
    }
    if (!isFirebaseConfigured()) return null;

    try {
      const messaging = await getFCM();
      if (!messaging) {
        notificationEventService.updateTokenDiagnostics(null, 'FCM_NOT_SUPPORTED');
        return null;
      }

      const serviceWorkerRegistration = await this.registerServiceWorker();
      const vapidKey = firebaseConfig.vapidKey || undefined;
      const token = await getToken(messaging, {
        vapidKey,
        serviceWorkerRegistration,
      });

      if (token) {
        this.currentToken = token;
        await deviceRegistrationService.updateFcmToken(token).catch(() => {});
        notificationEventService.updateTokenDiagnostics(token, 'TOKEN_REGISTERED');
        await this.startForegroundListener();
        return token;
      }

      notificationEventService.updateTokenDiagnostics(null, 'TOKEN_EMPTY');
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token refresh failed';
      notificationEventService.updateTokenDiagnostics(null, `TOKEN_ERROR: ${msg}`);
      return null;
    }
  }

  /**
   * Clean up invalid or revoked FCM token from Firebase and Firestore deviceRegistrations
   */
  public async clearInvalidToken(): Promise<void> {
    this.currentToken = null;
    notificationEventService.updateTokenDiagnostics(null, 'TOKEN_CLEARED');
    await deviceRegistrationService.clearFcmToken().catch(() => {});

    try {
      const messaging = await getFCM();
      if (messaging) {
        await deleteToken(messaging);
      }
    } catch {
      // Ignore if token was not registered in Messaging
    }
  }

  /**
   * Listen for foreground messages and trigger role-gated audio bells & alerts
   */
  public async startForegroundListener(
    onCustomMessage?: (payload: MessagePayload) => void
  ): Promise<void> {
    if (this.isListening) return;

    const messaging = await getFCM();
    if (!messaging) return;

    try {
      this.messageUnsub = onMessage(messaging, (payload) => {
        const eventType = payload.data?.eventType || 'ALERT';
        const activeRole = (typeof window !== 'undefined'
          ? localStorage.getItem('resto_active_role') || localStorage.getItem('resto_staff_role')
          : null) as string | null;

        // Strictly role-gated sound delivery: customer devices NEVER play staff bells or vibration
        if (activeRole && activeRole !== 'customer') {
          if (
            (eventType === 'CALL_WAITER' || eventType === 'ORDER_READY') &&
            (activeRole === 'waiter' || activeRole === 'admin' || activeRole === 'owner')
          ) {
            audioService.playWaiterCallBell();
            audioService.vibrate([250, 100, 250]);
          } else if (
            eventType === 'NEW_ORDER' &&
            (activeRole === 'kitchen' || activeRole === 'admin' || activeRole === 'owner')
          ) {
            audioService.playNewOrderBeep();
          } else if (
            (eventType === 'REQUEST_BILL' || eventType === 'PAYMENT_RECEIVED' || eventType === 'NEW_ORDER') &&
            (activeRole === 'counter' || activeRole === 'admin' || activeRole === 'owner')
          ) {
            audioService.playCounterChime();
          }

          if (payload.data?.spokenText) {
            voiceAnnouncementService.speakImmediate(payload.data.spokenText);
          }
        }

        if (onCustomMessage) {
          onCustomMessage(payload);
        }
      });

      this.isListening = true;
    } catch (err) {
      console.warn('[FCM] Foreground listener error:', err);
    }
  }

  public stopForegroundListener(): void {
    if (this.messageUnsub) {
      this.messageUnsub();
      this.messageUnsub = null;
    }
    this.isListening = false;
  }

  public getCurrentToken(): string | null {
    return this.currentToken;
  }

  public getStatus(): FCMStatusSnapshot {
    return {
      supported: typeof window !== 'undefined' && 'Notification' in window,
      permission: this.getPermissionState(),
      hasToken: Boolean(this.currentToken),
      tokenMasked: notificationEventService.maskToken(this.currentToken),
      serviceWorkerReady: Boolean(this.swRegistration),
      isListening: this.isListening,
    };
  }
}

export const fcmService = FCMService.getInstance();
