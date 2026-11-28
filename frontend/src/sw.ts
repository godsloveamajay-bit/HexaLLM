/// <reference lib="webworker" />
import { precacheAndRoute, createHandlerBoundToURL } from 'workbox-precaching'
import { registerRoute, NavigationRoute, setCatchHandler } from 'workbox-routing'
import { NetworkFirst, CacheFirst } from 'workbox-strategies'

declare const self: ServiceWorkerGlobalScope

precacheAndRoute(self.__WB_MANIFEST)

const handler = createHandlerBoundToURL('/index.html')
registerRoute(new NavigationRoute(handler, { denylist: [/^\/api\//, /^\/v1\//] }))

registerRoute(
  ({ url }) => url.pathname.startsWith('/api/v1/'),
  new NetworkFirst({
    cacheName: 'api-runtime',
    networkTimeoutSeconds: 8,
    plugins: [{ cacheableResponse: { statuses: [0, 200] } } as any],
  }),
)

registerRoute(
  ({ request }) => request.destination === 'image',
  new CacheFirst({
    cacheName: 'image-runtime',
    plugins: [{ expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 }, cacheableResponse: { statuses: [0, 200] } } as any],
  }),
)

setCatchHandler(async ({ event }: any) => {
  if (event.request.mode === 'navigate') {
    const cached = await caches.match('/offline.html')
    if (cached) return cached
  }
  return Response.error()
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})
