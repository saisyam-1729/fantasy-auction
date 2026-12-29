/* Service worker: shows push notifications and opens the right page when one is tapped.
   It caches only a small "you're offline" page, shown when a page can't be reached; every
   page still comes from the network, so the app is always the latest deployed version. */

const OFFLINE_CACHE = 'offline-v1'
const OFFLINE_URL = '/offline.html'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' })))
      .catch(() => {})
      .then(() => self.skipWaiting())
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('offline-') && k !== OFFLINE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

// Page loads only: try the network, and with no connection show the offline page
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_URL).then((r) => r || Response.error())))
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Fantasy Cricket', body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'Fantasy Cricket'
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/dashboard'
  // Some messages (outbid, you won) are pointless when the app is already open on that very page
  const show = () =>
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || undefined, // a newer message with the same tag replaces the older one
      renotify: Boolean(data.tag),
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url },
    })
  event.waitUntil(
    data.quietOnPage
      ? self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
          const looking = windows.some((w) => w.visibilityState === 'visible' && new URL(w.url).pathname === url)
          return looking ? undefined : show()
        })
      : show()
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/dashboard'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const w of windows) {
        if ('focus' in w) {
          w.navigate(url).catch(() => {})
          return w.focus()
        }
      }
      return self.clients.openWindow(url)
    })
  )
})
