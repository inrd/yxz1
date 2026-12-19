import { Engine } from '../engine/engine'
import sawUrl from '../engine/patches/saw.wasm?url'
import sineUrl from '../engine/patches/sine.wasm?url'

const frequencyParam = 0

const toggleButton = document.querySelector<HTMLButtonElement>('#toggle')!
const swapButton = document.querySelector<HTMLButtonElement>('#swap')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const status = document.querySelector<HTMLElement>('#status')!

async function loadPatch(name: string, url: string) {
  const response = await fetch(url)
  return { name, module: await WebAssembly.compile(await response.arrayBuffer()) }
}

function showError(error: unknown): void {
  status.textContent = String(error)
}

async function main(): Promise<void> {
  const [sine, saw] = await Promise.all([loadPatch('sine', sineUrl), loadPatch('saw', sawUrl)])
  let patch = sine
  let engine: Engine | undefined
  let playing = false

  function showStatus(): void {
    toggleButton.textContent = playing ? 'Stop' : 'Start'
    status.textContent = `${playing ? 'Playing' : 'Stopped'}: ${patch.name}`
  }

  function playPatch(): void {
    engine?.swap(patch.module, [[frequencyParam, frequencySlider.valueAsNumber]])
  }

  async function toggle(): Promise<void> {
    if (playing) {
      engine?.stop()
    } else {
      if (!engine) {
        engine = await Engine.create(showError)
        playPatch()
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

  swapButton.addEventListener('click', () => {
    patch = patch === sine ? saw : sine
    playPatch()
    showStatus()
  })

  frequencySlider.addEventListener('input', () => {
    frequencyValue.value = frequencySlider.value
    engine?.setParam(frequencyParam, frequencySlider.valueAsNumber)
  })

  frequencyValue.value = frequencySlider.value
  toggleButton.disabled = false
  swapButton.disabled = false
  showStatus()
}

main().catch(showError)
