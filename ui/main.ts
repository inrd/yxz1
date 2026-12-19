import { Engine } from '../engine/engine'
import type { PatchModule } from '../engine/patch'
import { patchChannels } from '../engine/patches/channels'
import balanceUrl from '../engine/patches/balance.wasm?url'
import passthroughUrl from '../engine/patches/passthrough.wasm?url'
import sawUrl from '../engine/patches/saw.wasm?url'
import sineUrl from '../engine/patches/sine.wasm?url'
import type { TestSourceSettings } from '../engine/test-source'
import type { ChannelCounts } from '../runtime/abi'

const toggleButton = document.querySelector<HTMLButtonElement>('#toggle')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const patchSelect = document.querySelector<HTMLSelectElement>('#patch')!
const status = document.querySelector<HTMLElement>('#status')!

async function loadPatch(url: string, channels: ChannelCounts): Promise<PatchModule> {
  const response = await fetch(url)
  return { module: await WebAssembly.compile(await response.arrayBuffer()), channels }
}

function showError(error: unknown): void {
  status.textContent = String(error)
}

async function main(): Promise<void> {
  const [passthrough, balance, sine, saw] = await Promise.all([
    loadPatch(passthroughUrl, patchChannels.passthrough),
    loadPatch(balanceUrl, patchChannels.balance),
    loadPatch(sineUrl, patchChannels.sine),
    loadPatch(sawUrl, patchChannels.saw),
  ])
  // Keyed by the values of the patch selector.
  const patches: Record<string, PatchModule | undefined> = {
    passthrough,
    balance,
    sine,
    saw,
  }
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
