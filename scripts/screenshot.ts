/** Takes the screenshot of the app for the readme, with the audio on. Needs Chrome or Chromium. */
import { build, preview } from 'vite'

const file = 'screenshot.png'
const size = { width: 1280, height: 800 }

await build({ logLevel: 'warn' })
const server = await preview({ logLevel: 'warn' })
try {
  // Always a new browser with an empty profile, so that the app shows what a first visit does.
  // Its audio runs, but is not heard.
  await using view = new Bun.WebView({ ...size, backend: { type: 'chrome', url: false, argv: ['--mute-audio'] } })
  await view.navigate(server.resolvedUrls!.local[0]!)
  await view.cdp('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 2, mobile: false })
  // The DSP button is enabled once the patch has compiled.
  await view.evaluate(`new Promise((resolve) => {
    const check = () => document.querySelector('#dsp').disabled ? requestAnimationFrame(check) : resolve(null)
    check()
  })`)
  // The docs fill the space that a single param leaves.
  await view.click('#docs .toggle')
  // A saw has more to see in the spectrum than a sine.
  await view.evaluate(`(() => {
    const source = document.querySelector('#source')
    source.value = 'sawtooth'
    source.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await view.click('#dsp')
  // Until the displays have settled.
  await Bun.sleep(3000)
  await Bun.write(file, await view.screenshot())
  console.log(`Wrote ${file}`)
} finally {
  await server.close()
}
