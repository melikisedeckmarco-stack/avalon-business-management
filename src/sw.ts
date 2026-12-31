import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

interface SwExtendableEvent extends Event {
  waitUntil(f: Promise<unknown>): void;
}

interface SwPushEvent extends SwExtendableEvent {
  data?: {
    text(): string;
    json<T = unknown>(): T;
  } | null;
}

interface SwNotificationAction {
  action: string;
  title: string;
}

interface SwNotificationOptions extends NotificationOptions {
  vibrate?: number[];
  renotify?: boolean;
  actions?: SwNotificationAction[];
}

interface SwWindowClient {
  url: string;
  focused?: boolean;
  focus(): Promise<SwWindowClient>;
  postMessage(message: unknown): void;
}

interface SwNotificationEvent extends SwExtendableEvent {
  action: string;
  notification: Notification & {
    data?: Record<string, unknown>;
    close(): void;
  };
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  location: Location;
  skipWaiting(): Promise<void>;
  registration: ServiceWorkerRegistration & {
    showNotification(title: string, options?: SwNotificationOptions): Promise<void>;
  };
  clients: {
    matchAll(options?: { type?: 'window' | 'worker' | 'sharedworker' | 'all'; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>;
    openWindow(url: string): Promise<SwWindowClient | null>;
  };
  addEventListener(type: 'push', listener: (ev: SwPushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (ev: SwNotificationEvent) => void): void;
  addEventListener(type: 'message', listener: (ev: MessageEvent) => void): void;
}

const sw = self as unknown as SwGlobalScope;

void sw.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

precacheAndRoute((self as unknown as SwGlobalScope).__WB_MANIFEST);

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [
      /^\/api\//,
      /^\/assets\//,
      /^\/welcome(\/|$)/,
      /^\/welcome\.html/,
      /^\/robots\.txt$/,
      /^\/sitemap\.xml$/,
      /^\/google[a-z0-9]+\.html$/i,
      /\.(css|js|mjs|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|webmanifest)$/i,
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

registerRoute(
  ({ url, request }) =>
    request.destination === 'image' &&
    url.origin === sw.location.origin &&
    (url.pathname.startsWith('/promo-media/') ||
      url.pathname.startsWith('/product-media/') ||
      url.pathname.startsWith('/assets/')),
  new CacheFirst({
    cacheName: 'avalon-images-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 40,
        maxAgeSeconds: 60 * 60 * 24 * 30,
      }),
      new CacheableResponsePlugin({
        statuses: [200],
      }),
    ],
  })
);

// Cache Vite-hashed immutable JS/CSS chunks on first visit so external customers
// never download owner/admin code, while repeat visits cost 0 KB and stay offline-ready.
registerRoute(
  ({ url, request }) =>
    url.origin === sw.location.origin &&
    url.pathname.startsWith('/assets/') &&
    (request.destination === 'script' || request.destination === 'style'),
  new CacheFirst({
    cacheName: 'avalon-code-chunks-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 60,
        maxAgeSeconds: 60 * 60 * 24 * 30,
      }),
      new CacheableResponsePlugin({
        statuses: [200],
      }),
    ],
  })
);

sw.addEventListener('push', (event: SwPushEvent) => {
  let payload: {
    type?: string;
    alarmId?: string;
    senderName?: string;
    message?: string;
    url?: string;
  } = {};
  try {
    if (event.data) {
      payload = event.data.json();
    }
  } catch {
    try {
      payload = { message: event.data?.text() || '' };
    } catch {
      payload = {};
    }
  }

  const alarmId = payload.alarmId || String(Date.now());
  const sender = payload.senderName || 'Owner';
  const bodyText = payload.message || 'Owner anakuhitaji mara moja.';

  event.waitUntil(
    sw.registration.showNotification(`🚨 AVALON ALARM — ${sender}`, {
      body: `[AVALON ALARM] ${bodyText}`,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `avalon-alarm-${alarmId}`,
      renotify: true,
      requireInteraction: true,
      vibrate: [600, 200, 600, 200, 800, 200, 800],
      data: {
        url: payload.url || '/',
        alarmId,
      },
      actions: [
        {
          action: 'open',
          title: 'Fungua & Zima Alarm',
        },
      ],
    })
  );
});

sw.addEventListener('notificationclick', (event: SwNotificationEvent) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = typeof data.url === 'string' && data.url ? data.url : '/';
  const alarmId = typeof data.alarmId === 'string' ? data.alarmId : '';

  event.waitUntil(
    sw.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          if (client.url.startsWith(sw.location.origin)) {
            client.postMessage({
              type: 'AVALON_ALARM_NOTIFICATION_CLICK',
              alarmId,
            });
            try {
              return await client.focus();
            } catch {
              // Ignore focus restriction
            }
          }
        }
        return sw.clients.openWindow(targetUrl);
      })
  );
});
