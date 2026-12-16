/*
 * wacrm service worker — Web Push only.
 *
 * Shows a notification for each push sent by the WhatsApp webhook
 * (src/lib/push/web-push.ts) and opens the conversation when tapped.
 * No offline caching: the CRM is always live data.
 */

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

function safePath(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')
    ? url
    : '/inbox'
}

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'WhatsApp'
  // iOS revokes the subscription if a push does not show a notification,
  // so one is always shown.
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || 'wacrm-message',
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: safePath(data.url) },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(safePath(event.notification.data && event.notification.data.url), self.location.origin)
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const client of windows) {
        if (new URL(client.url).origin === target.origin) {
          await client.focus()
          if ('navigate' in client) {
            try {
              await client.navigate(target.href)
            } catch {
              /* cross-scope navigate can fail; focus is enough */
            }
          }
          return
        }
      }
      await self.clients.openWindow(target.href)
    })(),
  )
})

// The browser can rotate a subscription on its own; re-register the new
// one so the phone keeps ringing.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      // Chrome usually leaves newSubscription empty: subscribe again with
      // the old options.
      let sub = event.newSubscription
      if (!sub && event.oldSubscription) {
        sub = await self.registration.pushManager.subscribe(event.oldSubscription.options)
      }
      if (!sub) return
      await fetch('/api/push/subscribe', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      })
    })().catch(() => {}),
  )
})
