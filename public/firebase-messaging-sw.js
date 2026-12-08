// ====================================================================
// RESTO OS - Firebase Cloud Messaging Background Service Worker
// Handles background web push notifications for floor staff & kitchen
// ====================================================================

/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/10.14.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.0/firebase-messaging-compat.js');

// Parse Firebase config passed dynamically from client registration query string
const urlParams = new URL(location.href).searchParams;
const projectId = urlParams.get('projectId') || '';
const messagingSenderId = urlParams.get('messagingSenderId') || '';
const appId = urlParams.get('appId') || '';
const apiKey = urlParams.get('apiKey') || '';

const hasValidConfig = Boolean(apiKey && projectId && messagingSenderId && appId);

if (hasValidConfig && typeof firebase !== 'undefined' && !firebase.apps.length) {
  firebase.initializeApp({
    apiKey,
    projectId,
    messagingSenderId,
    appId,
  });
}

if (hasValidConfig && typeof firebase !== 'undefined' && firebase.apps.length > 0) {
  try {
    const messaging = firebase.messaging();

    messaging.onBackgroundMessage((payload) => {
      const title = payload.notification?.title || payload.data?.title || 'RESTO OS Notification';
      const body = payload.notification?.body || payload.data?.body || payload.data?.message || 'New restaurant alert';
      const clickAction = payload.data?.clickAction || payload.fcmOptions?.link || '/';

      const notificationOptions = {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: payload.data?.tag || payload.data?.eventId || 'resto-alert',
        renotify: true,
        data: {
          url: clickAction,
          eventType: payload.data?.eventType,
          tableNumber: payload.data?.tableNumber,
          orderId: payload.data?.orderId,
          callId: payload.data?.callId,
        },
      };

      return self.registration.showNotification(title, notificationOptions);
    });
  } catch (e) {
    console.warn('[firebase-messaging-sw.js] Error initializing messaging:', e);
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.includes(self.location.origin) && 'focus' in client) {
            if ('navigate' in client) {
              client.navigate(targetUrl);
            }
            return client.focus();
          }
        }
        if (clients.openWindow) {
          return clients.openWindow(targetUrl);
        }
      })
  );
});
