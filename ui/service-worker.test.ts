import { expect, test } from 'bun:test'
import { updateMessage } from './app-update'

const scope = 'https://example.com/app/'

/** Runs the code of the worker, which cannot be imported, and sends it a message while these pages are open. */
async function send(message: unknown, urls: string[] = [scope]) {
  const code = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(`${import.meta.dir}/service-worker.ts`).text())
  const listeners = new Map<string, (event: object) => void>()
  const queries: object[] = []
  const answers: unknown[] = []
  let skips = 0
  let claims = 0
  const globals = {
    registration: { scope },
    buildFiles: { './': '', 'assets/index-old.js': '' },
    buildId: 'new',
    addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
    clients: {
      matchAll(options: object) {
        queries.push(options)
        return Promise.resolve(urls.map((url) => ({ url })))
      },
      claim: () => Promise.resolve(void claims++),
    },
    skipWaiting: () => Promise.resolve(void skips++),
  }
  new Function(...Object.keys(globals), code)(...Object.values(globals))
  const isSilent = skips === 0
  let work: Promise<unknown> | undefined
  listeners.get('message')!({ data: message, ports: [{ postMessage: (answer: unknown) => answers.push(answer) }], waitUntil: (promise: Promise<unknown>) => (work = promise) })
  await work
  return { isSilent, queries, answers, skips, claims }
}

test('takes over when an update comes from the only window, and only then', async () => {
  expect(await send(updateMessage)).toEqual({ isSilent: true, queries: [{ type: 'window', includeUncontrolled: true }], answers: [true], skips: 1, claims: 0 })
  expect(await send('something else')).toMatchObject({ answers: [], skips: 0 })
})

test('does not take over while the app is open in another window, whatever its address ends with', async () => {
  for (const other of ['', 'index.html', '?graph', '#doc-app']) {
    expect(await send(updateMessage, [scope, scope + other])).toMatchObject({ answers: [false], skips: 0 })
  }
})

test('does not count other pages on the domain', async () => {
  const others = ['https://example.com/', 'https://example.com/other/', `${scope}licenses.txt`, `${scope}other/`]
  expect(await send(updateMessage, [scope, ...others])).toMatchObject({ answers: [true], skips: 1 })
})

test('claims a page of its own version, but not one of another', async () => {
  expect(await send(`${scope}assets/index-old.js`)).toMatchObject({ skips: 0, claims: 1 })
  expect(await send(`${scope}assets/index-new.js`)).toMatchObject({ skips: 0, claims: 0 })
})
