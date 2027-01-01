import { AppUpdate, type Loss, type UpdateState } from './app-update'

/** The time between two looks for a new version while the page stays open, in milliseconds. */
const checkInterval = 60 * 60 * 1000

const ready = 'New version ready'

const texts: Record<UpdateState, string> = {
  none: '',
  ready,
  updating: 'Updating…',
  recording: `${ready}. Stop the recording first.`,
  changes: `${ready}. Some changes are not saved yet.`,
  'other-windows': `${ready}. Close the other yxz1 tabs first.`,
  'no-answer': `${ready}. Close all yxz1 tabs to get it.`,
}

export interface OfflineOptions {
  /** For the text about a new version. */
  status: HTMLElement
  updateButton: HTMLButtonElement
  findLoss: () => Loss | null
}

/** Lets the browser keep the app, so that it opens without a connection, and tells when a new version is ready. Only the build has the worker for it. */
export function setUpOffline(options: OfflineOptions): void {
  // Browsers only have it on secure pages.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  navigator.serviceWorker
    .register('sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      setUpUpdate(registration, options)
      // After a forced reload, the page belongs to no worker, so a new version would not wait for it.
      if (!navigator.serviceWorker.controller) registration.active?.postMessage(import.meta.url)
    })
    .catch(() => {
      // The app works without it, as long as there is a connection.
    })
}

function setUpUpdate(registration: ServiceWorkerRegistration, { status, updateButton, findLoss }: OfflineOptions): void {
  const update = new AppUpdate({
    registration,
    findLoss,
    reload: () => location.reload(),
    show(state) {
      status.textContent = texts[state]
      updateButton.hidden = state === 'none' || state === 'updating'
    },
  })
  updateButton.addEventListener('click', () => update.switchVersion())
  // The browser looks by itself when a page is opened, but not after a forced reload.
  update.check()
  setInterval(() => update.check(), checkInterval)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') update.check()
  })
}
