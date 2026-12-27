// What the service worker uses of its global scope. TypeScript's own types for it cannot be combined with those for pages.

interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void
}

interface FetchEvent extends ExtendableEvent {
  readonly request: Request
  respondWith(response: Promise<Response>): void
}

declare const registration: ServiceWorkerRegistration

declare function addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void
declare function addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void

/** The files of the build with their hashes, relative to its folder. `scripts/service-worker.ts` puts them in front of the code. */
declare const buildFiles: Record<string, string>

/** Another one for each build with other files. */
declare const buildId: string
