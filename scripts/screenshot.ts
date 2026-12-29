/** Takes the screenshots of the app for the readme, one of the patcher and one of the code, with the audio on. Needs Chrome or Chromium. */
import { build, preview } from 'vite'
import { screenshotGraph } from './screenshot-graph'

await build({ logLevel: 'warn' })
const server = await preview({ logLevel: 'warn' })
try {
  // Always a new browser with an empty profile, so that the app shows what a first visit does.
  // Its audio runs, but is not heard.
  await using view = new Bun.WebView({ width: 1440, height: 900, backend: { type: 'chrome', url: false, argv: ['--mute-audio'] } })
  const url = server.resolvedUrls!.local[0]!

  /** Opens the app in a window of this size, and waits until the first patch has compiled, which enables the DSP button. */
  async function open(width: number, height: number, search = ''): Promise<void> {
    await view.navigate(url + search)
    await view.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
    await waitFor(`!document.querySelector('#dsp').disabled`)
    // The page starts with a random one.
    await view.evaluate(`(() => {
      const source = document.querySelector('#source')
      source.value = 'arpeggio'
      source.dispatchEvent(new Event('input'))
    })()`)
  }

  async function waitFor(condition: string): Promise<void> {
    await view.evaluate(`new Promise((resolve) => {
      const check = () => ${condition} ? resolve(null) : requestAnimationFrame(check)
      check()
    })`)
  }

  /** `seconds` is for how long it plays before. */
  async function take(file: string, seconds: number): Promise<void> {
    await view.click('#dsp')
    await Bun.sleep(seconds * 1000)
    await Bun.write(file, await view.screenshot())
    console.log(`Wrote ${file}`)
  }

  // Large enough for the whole patch, and for the docs, the spectrum and the params next to it.
  await open(1440, 900)
  // A patch with both knobs and rows of sliders.
  await view.evaluate(`document.querySelector('[aria-label="Open as new patch: Bassline"]').click()`)
  await waitFor(`document.querySelector('#param-controls').textContent.includes('pitches')`)
  await view.click('#docs .toggle')
  // Until the displays have settled.
  await take('screenshot-code.png', 3)

  // Large enough for the whole graph, without what is next to it.
  await view.evaluate(`(() => {
    localStorage.setItem('yxz1.graph.screenshot', ${JSON.stringify(JSON.stringify({ name: 'Frozen moments', graph: screenshotGraph }))})
    // Otherwise the patcher opens the one that the first visit starts with.
    sessionStorage.setItem('yxz1.currentGraph', 'screenshot')
  })()`)
  await open(1440, 1048, '?graph')
  await view.click('#tools-toggle')
  await view.click('#patcher-view')
  await waitFor(`document.querySelectorAll('.patcher-module').length > ${screenshotGraph.instances.length}`)
  // Until the scopes are full.
  await take('screenshot-graph.png', 6)
} finally {
  await server.close()
}
