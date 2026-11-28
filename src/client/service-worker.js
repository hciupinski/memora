const CACHE = 'memora-shell-__MEMORA_BUILD_ID__';
const UPGRADE_MARKER = '/__memora_upgrade_marker__';
const SHELL = ['/', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL);
      const shell = await cache.match('/');
      const html = await shell.text();
      const assets = [
        ...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"?]+)(?:\?[^"]*)?"/g),
      ].map((match) => match[1]);
      if (!assets.length) throw new Error('Application shell has no static assets');
      await cache.addAll([...new Set(assets)]);
      if (self.registration.active) await cache.put(UPGRADE_MARKER, new self.Response('upgrade'));
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const upgrading = await cache.match(UPGRADE_MARKER);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('memora-shell-') && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
      if (upgrading) {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of windows) {
          if (new URL(client.url).origin === self.location.origin)
            void client.navigate(client.url).catch(() => {});
        }
      }
    })(),
  );
});
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/')
  )
    return;
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then(async (response) => {
          if (
            (response.status === 502 || response.status === 503 || response.status === 504) &&
            url.pathname === '/'
          ) {
            return (await caches.match('/')) || response;
          }
          return response;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || SHELL.includes(url.pathname))
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((response) => {
            if (response.ok)
              caches.open(CACHE).then((cache) => cache.put(event.request, response.clone()));
            return response;
          }),
      ),
    );
});
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data?.json() || {};
  } catch {
    /* Use the privacy-preserving default notification. */
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Memora', {
      body: data.body || 'Your workspace has an update.',
      icon: '/icons/icon-192.png',
      data: {
        url:
          typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//')
            ? data.url
            : '/',
      },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data?.url || '/'));
});
