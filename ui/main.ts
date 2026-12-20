import { compile, isSamePatch, type CompiledPatch } from '../compiler/compile'
import { positionAt } from '../compiler/diagnostics'
import { Engine } from '../engine/engine'
import type { OutputStatus } from '../engine/guard'
import type { PatchModule } from '../engine/patch'
import type { TestSourceSettings } from '../engine/test-source'
import type { ParamInfo } from '../runtime/abi'
import { setUpDocPanel } from './doc-panel'
import { DropoutDetector } from './dropouts'
import { createEditor } from './editor'
import { initialCode } from './initial-code'
import { setUpKnob } from './knob'
import { createLevelStrip } from './level-strip'
import { createOscilloscope } from './oscilloscope'
import { showParamControls } from './param-controls'
import { carryOver, toNumber, type ParamValue } from './param-values'
import { setUpSection } from './section'
import { createSpectrum } from './spectrum'
import { load, save } from './storage'
import { setUpTabs } from './tabs'
import { createVisualizer } from './visualizer'

/** The pause in typing after which the code is compiled, in milliseconds. */
const compileDelay = 400

/** The time between two checks for dropouts, in milliseconds. */
const dropoutInterval = 500

const dspButton = document.querySelector<HTMLButtonElement>('#dsp')!
const volumeSlider = document.querySelector<HTMLInputElement>('#volume')!
const volumeValue = document.querySelector<HTMLOutputElement>('#volume-value')!
const docsSection = document.querySelector<HTMLElement>('#docs')!
const levelStripCanvas = document.querySelector<HTMLCanvasElement>('#level-strip')!
const outputStatus = document.querySelector<HTMLElement>('#output-status')!
const dropoutStatus = document.querySelector<HTMLElement>('#dropout-status')!
const unmuteButton = document.querySelector<HTMLButtonElement>('#unmute')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const codeContainer = document.querySelector<HTMLElement>('#code')!
const compileButton = document.querySelector<HTMLButtonElement>('#compile')!
const compileWhileTypingBox = document.querySelector<HTMLInputElement>('#compile-while-typing')!
const outputSection = document.querySelector<HTMLElement>('#output')!
const outputTabs = document.querySelector<HTMLElement>('#output-tabs')!
const spectrumTab = document.querySelector<HTMLElement>('#spectrum-tab')!
const spectrumPlot = document.querySelector<HTMLElement>('#spectrum')!
const oscilloscopeTab = document.querySelector<HTMLElement>('#oscilloscope-tab')!
const oscilloscopePlot = document.querySelector<HTMLElement>('#oscilloscope')!
const paramsSection = document.querySelector<HTMLElement>('#params')!
const paramControls = document.querySelector<HTMLElement>('#param-controls')!
const resetParamsButton = document.querySelector<HTMLButtonElement>('#reset-params')!
const messages = document.querySelector<HTMLElement>('#messages')!
const errorMessage = document.querySelector<HTMLElement>('#error')!

function showError(error: unknown): void {
  errorMessage.textContent = String(error)
}

function showOutputStatus(status: OutputStatus): void {
  const isMuted = status.state === 'muted'
  unmuteButton.hidden = !isMuted
  dspButton.classList.toggle('muted', isMuted)
  switch (status.state) {
    case 'clear':
      outputStatus.textContent = ''
      break
    case 'clipping':
      outputStatus.textContent = 'Clipping: the output is above full scale'
      break
    case 'muted': {
      const reason = Number.isFinite(status.peak)
        ? `peaked ${(20 * Math.log10(status.peak)).toFixed(1)} dB above full scale`
        : 'infinity or NaN in the output'
      outputStatus.textContent = `Muted: ${reason}. Change the patch or unmute.`
      break
    }
  }
}

async function main(): Promise<void> {
  const docs = setUpDocPanel(docsSection)
  for (const section of [outputSection, paramsSection]) setUpSection(section)
  setUpTabs(outputTabs, [
    { tab: spectrumTab, content: spectrumPlot },
    { tab: oscilloscopeTab, content: oscilloscopePlot },
  ])
  const editor = createEditor(codeContainer, {
    code: load('code') ?? initialCode,
    labelId: 'code-label',
    onChange: handleCodeChange,
    onCompile: () => compileCode().catch(showError),
    onOpenDocs: docs.open,
  })
  const visualizer = createVisualizer([
    createLevelStrip(levelStripCanvas),
    createSpectrum(spectrumPlot.querySelector('canvas')!),
    createOscilloscope(oscilloscopePlot.querySelector('canvas')!),
  ])
  let engine: Engine | undefined
  let playing = false
  let compileTimer: ReturnType<typeof setTimeout> | undefined
  /** The last result without errors, which may still be on its way to `patch`. */
  let latest: CompiledPatch | undefined
  /** The last patch that compiled. */
  let patch: PatchModule | undefined
  /** Those of that patch, and their values by name. */
  let params: readonly ParamInfo[] = []
  let paramValues = new Map<string, ParamValue>()
  let compilations = 0
  let dropoutTimer: ReturnType<typeof setInterval> | undefined

  function playPatch(): void {
    if (patch) engine?.swap(patch, params.map((param) => [param.id, toNumber(param, paramValues.get(param.name)!)]), 'previous')
  }

  /** The patch compiled, but it cannot start at this sample rate, so the previous one keeps playing. */
  function showPatchError(message: string): void {
    // Compiling the same code again tries again.
    latest = undefined
    messages.textContent = `Error: ${message}`
    messages.className = 'error'
  }

  function showParams(): void {
    resetParamsButton.disabled = params.length === 0
    showParamControls(paramControls, params, paramValues, (param, value) => {
      paramValues.set(param.name, value)
      engine?.setParam(param.id, toNumber(param, value))
    })
  }

  function resetParams(): void {
    paramValues = carryOver(params, new Map())
    for (const { id, default: value } of params) engine?.setParam(id, value)
    showParams()
  }

  /**
   * Swaps in the patch in the editor. Keeps the old one if there are errors, or if
   * the new one is the same, because a swap restarts the zbufs, delays and timers.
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
    if (!compiled) return
    // Without an engine there is nothing to keep playing, so the latest names can replace the old ones.
    if (engine && latest && isSamePatch(compiled, latest)) return
    latest = compiled

    const compilation = ++compilations
    const module = await WebAssembly.compile(compiled.bytes)
    // A later one may have finished first.
    if (compilation !== compilations) return
    patch = { module, channels: compiled.channels, delayNames: compiled.delayNames }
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

  function watchDropouts(engine: Engine): void {
    const { dropouts } = engine
    if (dropouts === undefined) return
    const now = () => performance.now() / 1000
    const detector = new DropoutDetector(dropouts, now())
    dropoutTimer = setInterval(() => {
      const isDroppingOut = detector.update(engine.dropouts ?? 0, now())
      const text = isDroppingOut ? 'Dropouts: the patch may be too heavy' : ''
      // Screen readers may announce even the same text again.
      if (dropoutStatus.textContent !== text) dropoutStatus.textContent = text
    }, dropoutInterval)
  }

  function unwatchDropouts(): void {
    clearInterval(dropoutTimer)
    dropoutStatus.textContent = ''
  }

  async function toggle(): Promise<void> {
    errorMessage.textContent = ''
    if (playing) {
      engine?.stop()
      visualizer.stop()
      unwatchDropouts()
    } else {
      if (!engine) {
        engine = await Engine.create(showError, showPatchError, showOutputStatus)
        playPatch()
        updateVolume()
        updateTestSource()
      }
      await engine.start()
      visualizer.start(engine.signal, engine.sampleRate)
      watchDropouts(engine)
    }
    playing = !playing
    dspButton.ariaPressed = String(playing)
  }

  dspButton.addEventListener('click', () => {
    // Disabled meanwhile so that a second click cannot create a second engine.
    dspButton.disabled = true
    toggle()
      .catch(showError)
      .finally(() => (dspButton.disabled = false))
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
  dspButton.disabled = false
  compileButton.disabled = false
}

main().catch(showError)
