import { compile } from '../compiler/compile'
import { positionAt } from '../compiler/diagnostics'
import { Engine } from '../engine/engine'
import type { OutputStatus } from '../engine/guard'
import type { PatchModule } from '../engine/patch'
import type { TestSourceSettings } from '../engine/test-source'

const toggleButton = document.querySelector<HTMLButtonElement>('#toggle')!
const volumeSlider = document.querySelector<HTMLInputElement>('#volume')!
const volumeValue = document.querySelector<HTMLOutputElement>('#volume-value')!
const outputStatus = document.querySelector<HTMLElement>('#output-status')!
const unmuteButton = document.querySelector<HTMLButtonElement>('#unmute')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const codeInput = document.querySelector<HTMLTextAreaElement>('#code')!
const compileButton = document.querySelector<HTMLButtonElement>('#compile')!
const messages = document.querySelector<HTMLElement>('#messages')!
const status = document.querySelector<HTMLElement>('#status')!

function showError(error: unknown): void {
  status.textContent = String(error)
}

function showOutputStatus(status: OutputStatus): void {
  unmuteButton.hidden = status.state !== 'muted'
  switch (status.state) {
    case 'clear':
      outputStatus.textContent = ''
      break
    case 'clipping':
      outputStatus.textContent = 'Clipping: the output is above full scale'
      break
    case 'muted': {
      const reason = Number.isFinite(status.peak)
        ? `peaked at ${(20 * Math.log10(status.peak)).toFixed(1)} dB above full scale`
        : 'contained infinity or NaN (not a number)'
      outputStatus.textContent = `Muted: the output ${reason}. Change and compile the patch, or unmute.`
      break
    }
  }
}

async function main(): Promise<void> {
  let engine: Engine | undefined
  let playing = false
  /** The last patch that compiled. */
  let patch: PatchModule | undefined
  let compilations = 0

  function showStatus(): void {
    toggleButton.textContent = playing ? 'Stop' : 'Start'
    status.textContent = playing ? 'Playing' : 'Stopped'
  }

  function playPatch(): void {
    if (patch) engine?.swap(patch)
  }

  /** Swaps in the patch in the text box, or keeps the old one if there are errors. */
  async function compileCode(): Promise<void> {
    const source = codeInput.value
    const { patch: compiled, diagnostics } = compile(source)
    const lines = diagnostics.map(({ severity, message, span }) => {
      const { line, column } = positionAt(source, span.start)
      return `${severity === 'error' ? 'Error' : 'Warning'} in line ${line}, column ${column}: ${message}`
    })
    if (compiled) lines.unshift('Compiled')
    messages.textContent = lines.join('\n')
    if (!compiled) return

    const compilation = ++compilations
    const module = await WebAssembly.compile(compiled.bytes)
    // A later one may have finished first.
    if (compilation !== compilations) return
    patch = { module, channels: compiled.channels }
    playPatch()
  }

  function updateVolume(): void {
    const volume = volumeSlider.valueAsNumber
    volumeValue.value = `${volume} dB`
    engine?.setVolume(volume)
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
        engine = await Engine.create(showError, showOutputStatus)
        playPatch()
        updateVolume()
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

  unmuteButton.addEventListener('click', () => engine?.unmute())
  compileButton.addEventListener('click', () => compileCode().catch(showError))
  codeInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    compileCode().catch(showError)
  })
  volumeSlider.addEventListener('input', updateVolume)
  for (const control of [sourceSelect, frequencySlider, levelSlider]) {
    control.addEventListener('input', updateTestSource)
  }

  updateVolume()
  updateTestSource()
  await compileCode()
  toggleButton.disabled = false
  compileButton.disabled = false
  showStatus()
}

main().catch(showError)
