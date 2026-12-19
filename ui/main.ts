import { compile, isSamePatch, type CompiledPatch } from '../compiler/compile'
import { positionAt } from '../compiler/diagnostics'
import { Engine } from '../engine/engine'
import type { OutputStatus } from '../engine/guard'
import type { PatchModule } from '../engine/patch'
import type { TestSourceSettings } from '../engine/test-source'
import type { ParamInfo } from '../runtime/abi'
import { setUpDocPanel } from './doc-panel'
import { createEditor } from './editor'
import { initialCode } from './initial-code'
import { setUpKnob } from './knob'
import { showParamControls } from './param-controls'
import { carryOver } from './param-values'
import { load, save } from './storage'

/** The pause in typing after which the code is compiled, in milliseconds. */
const compileDelay = 400

const toggleButton = document.querySelector<HTMLButtonElement>('#toggle')!
const volumeSlider = document.querySelector<HTMLInputElement>('#volume')!
const volumeValue = document.querySelector<HTMLOutputElement>('#volume-value')!
const docsButton = document.querySelector<HTMLButtonElement>('#toggle-docs')!
const docsPanel = document.querySelector<HTMLElement>('#docs')!
const outputStatus = document.querySelector<HTMLElement>('#output-status')!
const unmuteButton = document.querySelector<HTMLButtonElement>('#unmute')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const codeContainer = document.querySelector<HTMLElement>('#code')!
const compileButton = document.querySelector<HTMLButtonElement>('#compile')!
const compileWhileTypingBox = document.querySelector<HTMLInputElement>('#compile-while-typing')!
const paramControls = document.querySelector<HTMLElement>('#param-controls')!
const resetParamsButton = document.querySelector<HTMLButtonElement>('#reset-params')!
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
  const docs = setUpDocPanel(docsPanel, docsButton)
  const editor = createEditor(codeContainer, {
    code: load('code') ?? initialCode,
    labelId: 'code-label',
    onChange: handleCodeChange,
    onCompile: () => compileCode().catch(showError),
    onOpenDocs: docs.open,
  })
  let engine: Engine | undefined
  let playing = false
  let compileTimer: ReturnType<typeof setTimeout> | undefined
  /** The last result without errors, which may still be on its way to `patch`. */
  let latest: CompiledPatch | undefined
  /** The last patch that compiled. */
  let patch: PatchModule | undefined
  /** Those of that patch, and their values by name. */
  let params: readonly ParamInfo[] = []
  let paramValues = new Map<string, number>()
  let compilations = 0

  function showStatus(): void {
    toggleButton.textContent = playing ? 'Stop' : 'Start'
    toggleButton.classList.toggle('playing', playing)
    status.textContent = playing ? 'Playing' : 'Stopped'
  }

  function playPatch(): void {
    if (patch) engine?.swap(patch, params.map(({ id, name }) => [id, paramValues.get(name)!]))
  }

  function showParams(): void {
    resetParamsButton.disabled = params.length === 0
    showParamControls(paramControls, params, paramValues, ({ id, name }, value) => {
      paramValues.set(name, value)
      engine?.setParam(id, value)
    })
  }

  function resetParams(): void {
    paramValues = carryOver(params, new Map())
    for (const { id, default: value } of params) engine?.setParam(id, value)
    showParams()
  }

  /**
   * Swaps in the patch in the editor. Keeps the old one if there are errors, or if
   * the new one is the same, because a swap restarts the zbufs.
   */
  async function compileCode(): Promise<void> {
    clearTimeout(compileTimer)
    const source = editor.code
    const { patch: compiled, diagnostics } = compile(source)
    const lines = diagnostics.map(({ severity, message, span }) => {
      const { line, column } = positionAt(source, span.start)
      return `${severity === 'error' ? 'Error' : 'Warning'} in line ${line}, column ${column}: ${message}`
    })
    if (compiled) lines.unshift('Compiled')
    messages.textContent = lines.join('\n')
    messages.className = !compiled ? 'error' : diagnostics.length > 0 ? 'warning' : ''
    if (!compiled || (latest && isSamePatch(compiled, latest))) return
    latest = compiled

    const compilation = ++compilations
    const module = await WebAssembly.compile(compiled.bytes)
    // A later one may have finished first.
    if (compilation !== compilations) return
    patch = { module, channels: compiled.channels }
    params = compiled.params
    paramValues = carryOver(params, paramValues)
    showParams()
    playPatch()
  }

  function handleCodeChange(): void {
    save('code', editor.code)
    clearTimeout(compileTimer)
    if (!compileWhileTypingBox.checked) return
    compileTimer = setTimeout(() => compileCode().catch(showError), compileDelay)
  }

  function updateCompileWhileTyping(): void {
    const { checked } = compileWhileTypingBox
    save('compileWhileTyping', String(checked))
    clearTimeout(compileTimer)
    // Catches up with what was typed before.
    if (checked) compileCode().catch(showError)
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
  resetParamsButton.addEventListener('click', resetParams)
  compileButton.addEventListener('click', () => compileCode().catch(showError))
  compileWhileTypingBox.addEventListener('change', updateCompileWhileTyping)
  volumeSlider.addEventListener('input', updateVolume)
  for (const control of [sourceSelect, frequencySlider, levelSlider]) {
    control.addEventListener('input', updateTestSource)
  }

  for (const slider of [volumeSlider, frequencySlider, levelSlider]) setUpKnob(slider)
  compileWhileTypingBox.checked = load('compileWhileTyping') !== 'false'
  updateVolume()
  updateTestSource()
  showParams()
  await compileCode()
  toggleButton.disabled = false
  compileButton.disabled = false
  showStatus()
}

main().catch(showError)
