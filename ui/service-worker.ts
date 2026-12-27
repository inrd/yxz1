/**
 * Keeps the files of the app, so that it opens without a connection. A new version is loaded in the
 * background, and waits until the last tab with the old one is closed, because nothing calls
 * `skipWaiting`. Until then all tabs get the old files, so what plays goes on, and no page mixes two versions.
 *
 * `scripts/service-worker.ts` makes `sw.js` of this. It is not bundled, so it cannot import anything.
 */

/** The cache belongs to the whole domain, which other apps or another copy of this one can share. */
const cachePrefix = `yxz1 ${registration.scope} `
const cacheName = cachePrefix + buildId

const fileUrls = new Set(Object.keys(buildFiles).map((path) => new URL(path, registration.scope).href))

async function loadFiles(): Promise<void> {
  const cache = await caches.open(cacheName)
  // While a new version is being uploaded, the server can still have an old page next to this worker. Then a
  // hash does not match, and the browser tries again at the next visit.
  await cache.addAll(
    Object.entries(buildFiles).map(([path, integrity]) => new Request(new URL(path, registration.scope), { integrity, cache: 'no-cache' })),
  )
}

async function deleteOldFiles(): Promise<void> {
  const names = await caches.keys()
  await Promise.all(names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName).map((name) => caches.delete(name)))
}

async function respond(request: Request, url: string): Promise<Response> {
  const cache = await caches.open(cacheName)
  // The files are the same whatever headers a request has.
  return (await cache.match(url, { ignoreVary: true })) ?? fetch(request)
}

addEventListener('install', (event: ExtendableEvent) => event.waitUntil(loadFiles()))
addEventListener('activate', (event: ExtendableEvent) => event.waitUntil(deleteOldFiles()))
addEventListener('fetch', (event: FetchEvent) => {
  const { origin, pathname } = new URL(event.request.url)
  const url = origin + pathname.replace(/\/index\.html$/, '/')
  // Everything else in the folder is not part of the app.
  if (event.request.method === 'GET' && fileUrls.has(url)) event.respondWith(respond(event.request, url))
})
