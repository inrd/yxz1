/** What a reload would lose. */
export type Loss = 'recording' | 'changes'

/**
 * `ready` is for a new version that waits, and `updating` from the click until the page reloads. The others
 * say why the click did not switch: the new version still waits.
 */
export type UpdateState = 'none' | 'ready' | 'updating' | 'other-windows' | 'no-answer' | Loss

/** What a click on Update sends to the waiting worker, which answers through a port with whether it takes over. */
export const updateMessage = 'update'

/** How long the waiting worker has for its answer, in milliseconds. The browser may have to start it first. */
const answerTime = 10_000

/** The parts of the browser's types that are needed. */
export type UpdateWorker = Pick<ServiceWorker, 'state' | 'addEventListener' | 'removeEventListener'> & { postMessage(message: unknown, transfer: Transferable[]): void }
export type UpdateRegistration = Pick<ServiceWorkerRegistration, 'addEventListener'> & {
  readonly installing: UpdateWorker | null
  readonly waiting: UpdateWorker | null
  readonly active: object | null
  update(): Promise<unknown>
}

export interface AppUpdateOptions {
  registration: UpdateRegistration
  /** Called whenever the state changes. It is `none` before. */
  show: (state: UpdateState) => void
  /** Asked before a new version takes over, since a reload that the user cancels would leave the page without its files. */
  findLoss: () => Loss | null
  reload: () => void
}

/** Finds out when a new version waits, and lets it take over. */
export class AppUpdate {
  private state: UpdateState = 'none'

  constructor(private readonly options: AppUpdateOptions) {
    const { registration } = options
    registration.addEventListener('updatefound', this.follow)
    this.follow()
  }

  /** Looks for a new version on the server. Without a connection, the next time will do. */
  check(): void {
    this.options.registration.update().catch(() => {})
  }

  /** Switches to the version that waits, unless something would be lost or break. */
  async switchVersion(): Promise<void> {
    const { registration, findLoss } = this.options
    const worker = registration.waiting
    if (this.state === 'updating' || !worker) return
    const loss = findLoss()
    if (loss) return this.setState(loss)
    this.setState('updating')
    // Only the page with the click does this. `controllerchange` would not do, because a page that was loaded past the worker gets none.
    worker.addEventListener('statechange', this.reloadOnceActive)
    const isAccepted = await askToTakeOver(worker)
    if (isAccepted) return
    // A late answer could still be yes, and then the page needs its new files.
    if (isAccepted === false) worker.removeEventListener('statechange', this.reloadOnceActive)
    this.setState(isAccepted === false ? 'other-windows' : 'no-answer')
  }

  private readonly follow = (): void => {
    const { installing, waiting } = this.options.registration
    for (const worker of [installing, waiting]) worker?.addEventListener('statechange', this.update)
    this.update()
  }

  private readonly update = (): void => {
    const { waiting, active } = this.options.registration
    // On the first visit, a worker waits for a moment too, but there is no older one.
    const isReady = waiting !== null && active !== null
    if (this.state === 'updating') return
    if (!isReady) this.setState('none')
    else if (this.state === 'none') this.setState('ready')
  }

  private readonly reloadOnceActive = (event: Event): void => {
    const worker = event.target as unknown as UpdateWorker
    if (worker.state !== 'activated') return
    worker.removeEventListener('statechange', this.reloadOnceActive)
    this.options.reload()
  }

  private setState(state: UpdateState): void {
    if (state === this.state) return
    this.state = state
    this.options.show(state)
  }
}

/** Resolves to whether the worker takes over, or to null if it does not answer, as one from another version of the app may not. */
function askToTakeOver(worker: UpdateWorker): Promise<boolean | null> {
  const { port1, port2 } = new MessageChannel()
  return new Promise<boolean | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), answerTime)
    port1.onmessage = ({ data }) => {
      clearTimeout(timer)
      resolve(data === true)
    }
    worker.postMessage(updateMessage, [port2])
  }).finally(() => port1.close())
}
