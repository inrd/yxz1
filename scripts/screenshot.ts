/** Takes the screenshot of the app for the readme. Needs Chrome or Chromium. */
import { build, preview } from 'vite'

const file = 'screenshot.png'
const size = { width: 1280, height: 800 }

await build({ logLevel: 'warn' })
const server = await preview({ logLevel: 'warn' })
try {
  // Always a new browser with an empty profile, so that the app shows what a first visit does.
  await using view = new Bun.WebView({ ...size, backend: { type: 'chrome', url: false } })
  await view.navigate(server.resolvedUrls!.local[0]!)
  await view.cdp('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 2, mobile: false })
  // The Start button is enabled once the patch has compiled.
  await view.evaluate(`new Promise((resolve) => {
    const check = () => document.querySelector('#toggle').disabled ? requestAnimationFrame(check) : resolve(null)
    check()
  })`)
  // The docs fill the space that the short patch leaves.
  await view.click('#toggle-docs')
  await view.evaluate(`document.fonts.ready.then(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))))`)
  await Bun.write(file, await view.screenshot())
  console.log(`Wrote ${file}`)
} finally {
  await server.close()
}
