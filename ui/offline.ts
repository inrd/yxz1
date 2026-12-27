/** Lets the browser keep the app, so that it opens without a connection. Only the build has the worker for it. */
export function setUpOffline(): void {
  // Browsers only have it on secure pages.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {
    // The app works without it, as long as there is a connection.
  })
}
