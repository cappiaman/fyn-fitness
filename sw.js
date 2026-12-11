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
  // Force fresh network fetch (bypass HTTP disk cache on iOS PWA/Safari) for app shell & code
  const url = event.request.url || '';
  const isSameOrigin = url.startsWith(self.location.origin);
  if (isSameOrigin && event.request.method === 'GET' && (event.request.mode === 'navigate' || /\.(html|js|css)(\?|$)/i.test(url))) {
    event.respondWith(
      fetch(url, { cache: 'no-store' }).catch(() => fetch(event.request))
    );
    return;
  }
  event.respondWith(fetch(event.request));
});

self.addEventListener('push', (event) => {
  let payload = {
    title: '💧 Drink Water — FYN Health OS',
    body: 'Drink 250ml water now toward your daily hydration goal.',
    view: 'dashboard'
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch (_) {}
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './images/fyn-logo.png',
      badge: './images/fyn-logo.png',
      tag: payload.tag || 'fyn-water-push',
      renotify: true,
      requireInteraction: false,
      data: { view: payload.view || 'dashboard' }
    })
  );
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
