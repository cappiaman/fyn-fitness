// FYN Health OS - Live Network Passthrough & iOS/Desktop Notification Service Worker
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(keys.map((key) => caches.delete(key)));
    }).then(() => {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', (event) => {
  // Always fetch live directly from network / Supabase (never serve stale cache)
  event.respondWith(fetch(event.request));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetView = (event.notification.data && event.notification.data.view) ? event.notification.data.view : 'dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'FYN_NOTIF_CLICK', view: targetView });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(`./#${targetView}`);
      }
    })
  );
});
