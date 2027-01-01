/**
 * Keeps the files of the app, so that it opens without a connection. A new version is loaded in the
 * background, and waits until the last tab with the old one is closed, or until the user clicks Update in the only
 * one. Nothing else may call `skipWaiting`. Until then all tabs get the old files, so what plays goes on, and no page
 * mixes two versions.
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

/**
 * A new version only waits for pages that belong to a worker. The page of the first visit does not by itself, and
 * would lose its files without a notice.
 */
async function takeOver(): Promise<void> {
  await deleteOldFiles()
  await clients.claim()
}

async function respond(request: Request, url: string): Promise<Response> {
  const cache = await caches.open(cacheName)
  // The files are the same whatever headers a request has.
  return (await cache.match(url, { ignoreVary: true })) ?? fetch(request)
}

/** How many windows show the app, also those that were loaded past the worker. Other pages on the domain do not count. */
async function countWindows(): Promise<number> {
  const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true })
  const page = new URL(registration.scope).pathname
  return windows.filter(({ url }) => new URL(url).pathname.replace(/\/index\.html$/, '/') === page).length
}

/**
 * Takes over from the old version, whose files are then deleted. Any other window would be left without them, so
 * there must be none. The answer tells the page whether to wait for it.
 */
async function update(port: MessagePort): Promise<void> {
  const isOnlyWindow = (await countWindows()) <= 1
  port.postMessage(isOnlyWindow)
  if (isOnlyWindow) await skipWaiting()
}

addEventListener('install', (event: ExtendableEvent) => event.waitUntil(loadFiles()))
addEventListener('activate', (event: ExtendableEvent) => event.waitUntil(takeOver()))
addEventListener('message', (event: ExtendableMessageEvent) => {
  const { data, ports } = event
  // `updateMessage` in `app-update.ts`.
  if (data === 'update' && ports[0]) event.waitUntil(update(ports[0]))
  // The address of the script of a page that was loaded past the worker. If that is from a newer version, it stays on its
  // own, so that the newer worker need not wait for it.
  else if (typeof data === 'string' && fileUrls.has(data)) event.waitUntil(clients.claim())
})
addEventListener('fetch', (event: FetchEvent) => {
  const { origin, pathname } = new URL(event.request.url)
  const url = origin + pathname.replace(/\/index\.html$/, '/')
  // Everything else in the folder is not part of the app.
  if (event.request.method === 'GET' && fileUrls.has(url)) event.respondWith(respond(event.request, url))
})
