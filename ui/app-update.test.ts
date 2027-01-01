import { expect, test } from 'bun:test'
import { AppUpdate, updateMessage, type Loss, type UpdateState } from './app-update'

class FakeWorker extends EventTarget {
  readonly messages: unknown[] = []

  /** `answer` is what it says to an update. */
  constructor(
    public state: ServiceWorkerState,
    private readonly answer = true,
  ) {
    super()
  }

  postMessage(message: unknown, [port]: Transferable[]): void {
    this.messages.push(message)
    ;(port as MessagePort).postMessage(this.answer)
  }

  moveTo(state: ServiceWorkerState): void {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null
  waiting: FakeWorker | null = null
  active: FakeWorker | null = null
  update = (): Promise<unknown> => Promise.resolve()

  /** As when the browser finds a new version. */
  install(worker: FakeWorker): void {
    this.installing = worker
    this.dispatchEvent(new Event('updatefound'))
  }

  finishInstalling(): void {
    const worker = this.installing!
    this.installing = null
    this.waiting = worker
    worker.moveTo('installed')
  }

  activate(): void {
    const worker = this.waiting!
    this.waiting = null
    this.active = worker
    worker.moveTo('activating')
    worker.moveTo('activated')
  }
}

function setUp({ waiting, loss = null }: { waiting?: FakeWorker; loss?: Loss | null } = {}) {
  const registration = new FakeRegistration()
  registration.active = new FakeWorker('activated')
  registration.waiting = waiting ?? null
  const states: UpdateState[] = []
  const page = { loss, reloads: 0 }
  const update = new AppUpdate({ registration, show: (state) => states.push(state), findLoss: () => page.loss, reload: () => page.reloads++ })
  return { registration, states, page, update }
}

test('tells when a new version has been loaded, and not before', () => {
  const { registration, states } = setUp()
  registration.install(new FakeWorker('installing'))
  expect(states).toEqual([])
  registration.finishInstalling()
  expect(states).toEqual(['ready'])
})

test('tells about a version that waited before the page was loaded', () => {
  expect(setUp({ waiting: new FakeWorker('installed') }).states).toEqual(['ready'])
})

test('says nothing on the first visit, or if the files do not match', () => {
  const { registration, states } = setUp()
  registration.active = null
  registration.install(new FakeWorker('installing'))
  registration.finishInstalling()
  registration.activate()
  const broken = new FakeWorker('installing')
  registration.install(broken)
  registration.installing = null
  broken.moveTo('redundant')
  expect(states).toEqual([])
})

test('reloads once, after the new version has taken over', async () => {
  const worker = new FakeWorker('installed')
  const { registration, states, page, update } = setUp({ waiting: worker })
  await Promise.all([update.switchVersion(), update.switchVersion()])
  expect(worker.messages).toEqual([updateMessage])
  expect(states).toEqual(['ready', 'updating'])
  expect(page.reloads).toBe(0)
  registration.activate()
  worker.moveTo('activated')
  expect(page.reloads).toBe(1)
})

test('does not reload if the new version takes over without a click', () => {
  const { registration, states, page } = setUp({ waiting: new FakeWorker('installed') })
  registration.activate()
  expect(states).toEqual(['ready', 'none'])
  expect(page.reloads).toBe(0)
})

test('does not ask the worker while something would be lost, and can try again', async () => {
  const worker = new FakeWorker('installed')
  const { states, page, update } = setUp({ waiting: worker, loss: 'recording' })
  await update.switchVersion()
  page.loss = 'changes'
  await update.switchVersion()
  expect(worker.messages).toEqual([])
  page.loss = null
  await update.switchVersion()
  expect(worker.messages).toEqual([updateMessage])
  expect(states).toEqual(['ready', 'recording', 'changes', 'updating'])
})

test('stays as it is if there are other windows', async () => {
  const worker = new FakeWorker('installed', false)
  const { registration, states, page, update } = setUp({ waiting: worker })
  await update.switchVersion()
  expect(states).toEqual(['ready', 'updating', 'other-windows'])
  registration.activate()
  expect(page.reloads).toBe(0)
})

test('ignores that there is no connection', async () => {
  const { registration, states, update } = setUp()
  registration.update = () => Promise.reject(new TypeError('Failed to fetch'))
  update.check()
  await Bun.sleep(0)
  expect(states).toEqual([])
})
