import { Engine } from '../engine/engine'
import passthroughUrl from '../engine/patches/passthrough.wasm?url'
import sawUrl from '../engine/patches/saw.wasm?url'
import sineUrl from '../engine/patches/sine.wasm?url'
import type { TestSourceSettings } from '../engine/test-source'

const toggleButton = document.querySelector<HTMLButtonElement>('#toggle')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const patchSelect = document.querySelector<HTMLSelectElement>('#patch')!
const status = document.querySelector<HTMLElement>('#status')!

async function loadPatch(url: string): Promise<WebAssembly.Module> {
  const response = await fetch(url)
  return WebAssembly.compile(await response.arrayBuffer())
}

function showError(error: unknown): void {
  status.textContent = String(error)
}

async function main(): Promise<void> {
  const [passthrough, sine, saw] = await Promise.all([passthroughUrl, sineUrl, sawUrl].map(loadPatch))
  // Keyed by the values of the patch selector.
  const patches: Record<string, WebAssembly.Module | undefined> = { passthrough, sine, saw }
  let engine: Engine | undefined
  let playing = false

  function showStatus(): void {
    toggleButton.textContent = playing ? 'Stop' : 'Start'
    status.textContent = playing ? 'Playing' : 'Stopped'
  }

  function playPatch(): void {
    engine?.swap(patches[patchSelect.value]!)
  }

  function updateTestSource(): void {
    const source = sourceSelect.value as TestSourceSettings['source']
    const frequency = Math.round(20 * 1000 ** frequencySlider.valueAsNumber)
    const level = levelSlider.valueAsNumber
    frequencyValue.value = `${frequency} Hz`
    levelValue.value = `${level} dB`
    engine?.setTestSource({ source, frequency, level })
  }

  async function toggle(): Promise<void> {
    if (playing) {
      engine?.stop()
    } else {
      if (!engine) {
        engine = await Engine.create(showError)
        playPatch()
        updateTestSource()
      }
      await engine.start()
    }
    playing = !playing
    showStatus()
  }

  toggleButton.addEventListener('click', () => {
    // Disabled meanwhile so that a second click cannot create a second engine.
    toggleButton.disabled = true
    toggle()
      .catch(showError)
      .finally(() => (toggleButton.disabled = false))
  })

  patchSelect.addEventListener('change', playPatch)
  for (const control of [sourceSelect, frequencySlider, levelSlider]) {
    control.addEventListener('input', updateTestSource)
  }

  updateTestSource()
  toggleButton.disabled = false
  showStatus()
}

main().catch(showError)
