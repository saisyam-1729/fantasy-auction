/* Service worker: shows push notifications and opens the right page when one is tapped.
   It does not cache anything, so the app is always the latest deployed version. */

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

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
