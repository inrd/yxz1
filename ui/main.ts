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
import { carryOver, listSettings, type ParamValue } from './param-values'
import { PatchLibrary } from './patch-library'
import { setUpPatchPanel } from './patch-panel'
import { setUpSection } from './section'
import { createSpectrum } from './spectrum'
import { getStorage, load, loadForTab, save, saveForTab } from './storage'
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
const storageStatus = document.querySelector<HTMLElement>('#storage-status')!
const unmuteButton = document.querySelector<HTMLButtonElement>('#unmute')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const patchModule = document.querySelector<HTMLElement>('#patch')!
const patchName = document.querySelector<HTMLElement>('#patch-name')!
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
  const docs = setUpDocPanel(docsSection, (name, code) => {
    patchPanel.openNew(name, code)
    // In a narrow window, the docs are far below the code.
    patchModule.scrollIntoView({ block: 'nearest' })
  })
  for (const section of [outputSection, paramsSection]) setUpSection(section)
  setUpTabs(outputTabs, [
    { tab: spectrumTab, content: spectrumPlot },
    { tab: oscilloscopeTab, content: oscilloscopePlot },
  ])
  const library = new PatchLibrary(getStorage())
  /** The id of the patch in the editor. */
  let currentId = ''
  const patchPanel = setUpPatchPanel(patchModule, {
    library,
    getCurrentId: () => currentId,
    onOpen: openPatch,
    onChange: showPatches,
  })
  const editor = createEditor(codeContainer, {
    labelId: 'patch-name',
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
  /** The last version of the current patch that compiled. */
  let patch: PatchModule | undefined
  /** Those of that version. */
  let params: readonly ParamInfo[] = []
  /** The values by name. Until the current patch has compiled, they are those that were saved with it. */
  let paramValues = new Map<string, ParamValue>()
  /** Whether `patch`, `params` and what plays are still from the patch before, for the moment that the current one takes to compile. */
  let isOpening = false
  /** Whether the current patch was changed here since it was opened. Only then does it get saved. */
  let isChanged = false
  let compilations = 0
  let dropoutTimer: ReturnType<typeof setInterval> | undefined

  function showPatches(): void {
    const name = library.get(currentId)?.name ?? ''
    patchName.textContent = name
    patchName.title = name
    patchPanel.update()
    showStorageStatus()
  }

  function showStorageStatus(): void {
    const text = library.problem ?? ''
    if (storageStatus.textContent !== text) storageStatus.textContent = text
  }

  /** Puts a patch into the editor and plays it, with the values that its params had. Resolves when it has compiled. */
  function openPatch(id: string): Promise<void> {
    const { code, params: savedValues } = library.get(id)!
    currentId = id
    saveForTab('currentPatch', id)
    paramValues = new Map(savedValues)
    isOpening = true
    isChanged = false
    // Whatever was still compiling is from the patch before.
    compilations++
    latest = undefined
    editor.open(id, code)
    showPatches()
    return compileCode().catch(showError)
  }

  /** Opens the patch that this tab or the last one had open, or any other. */
  function openSomePatch(): Promise<void> {
    library.ensurePatch(initialCode, load('code'))
    return openPatch((library.get(loadForTab('currentPatch')) ?? library.list()[0]!).id)
  }

  function saveCurrent(): void {
    isChanged = true
    library.update(currentId, { code: editor.code, params: paramValues })
    showStorageStatus()
  }

  /** Takes over what another tab saved. If both have the same patch open, both show the last change. */
  function followStorage(key: string | null): void {
    const before = library.get(currentId)!
    library.refresh(key)
    const current = library.get(currentId)
    if (!current) {
      const neighbor = library.findNeighbor(before)
      if (neighbor) openPatch(neighbor.id)
      else openSomePatch()
      return
    }
    showPatches()
    if (current === before) return
    isChanged = false
    paramValues = new Map(current.params)
    if (!isOpening) {
      // The others are of params that only the new code has, and wait until it is compiled.
      for (const [name, value] of carryOver(params, current.params)) paramValues.set(name, value)
      sendParams()
      showParams()
    }
    if (current.code === editor.code) return
    editor.follow(current.code)
    compileLater()
  }

  /** If the patch cannot start, its previous version goes on. There is none if it was just opened. */
  function playPatch(otherwise: 'previous' | 'silence'): void {
    if (!patch) return
    engine?.swap(patch, listParamSettings(), otherwise)
  }

  function listParamSettings(): Array<[id: number, value: number]> {
    return params.flatMap((param) => listSettings(param, paramValues.get(param.name)!))
  }

  function sendParams(): void {
    for (const [id, value] of listParamSettings()) engine?.setParam(id, value)
  }

  /** The current patch has errors, so nothing plays until they are fixed. */
  function silencePrevious(): void {
    isOpening = false
    patch = undefined
    params = []
    showParams()
    engine?.silence()
  }

  /** The patch compiled, but it cannot start at this sample rate, so the previous version keeps playing if there is one. */
  function showPatchError(message: string): void {
    // Compiling the same code again tries again.
    latest = undefined
    messages.textContent = `Error: ${message}`
    messages.className = 'error'
  }

  function showParams(): void {
    resetParamsButton.disabled = params.length === 0
    showParamControls(paramControls, params, paramValues, (param, value) => {
      if (isOpening) return
      for (const [id, number] of listSettings(param, value, paramValues.get(param.name))) engine?.setParam(id, number)
      paramValues.set(param.name, value)
      saveCurrent()
    })
  }

  function resetParams(): void {
    if (isOpening) return
    paramValues = carryOver(params, new Map())
    sendParams()
    showParams()
    saveCurrent()
  }

  /**
   * Swaps in the patch in the editor. Keeps the old one if there are errors, or if
   * the new one is the same, because a swap restarts the zbufs, delays, timers and tables.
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
    if (!compiled) {
      if (isOpening) silencePrevious()
      return
    }
    // Without an engine there is nothing to keep playing, so the latest names can replace the old ones.
    if (engine && latest && isSamePatch(compiled, latest)) return
    latest = compiled

    const compilation = ++compilations
    const module = await WebAssembly.compile(compiled.bytes)
    // A later one may have finished first.
    if (compilation !== compilations) return
    const { channels, delayNames, tableNames } = compiled
    patch = { module, channels, delayNames, tableNames }
    params = compiled.params
    paramValues = carryOver(params, paramValues)
    showParams()
    playPatch(isOpening ? 'silence' : 'previous')
    isOpening = false
    // Otherwise a new default in the code would replace a value that was never set by hand.
    if (isChanged) saveCurrent()
  }

  function handleCodeChange(): void {
    saveCurrent()
    compileLater()
  }

  function compileLater(): void {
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
        // Otherwise it follows once it has compiled.
        if (!isOpening) playPatch('silence')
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
  window.addEventListener('storage', ({ storageArea, key }) => {
    if (storageArea === getStorage()) followStorage(key)
  })
  window.addEventListener('pageshow', ({ persisted }) => {
    // A page that comes back from the history missed what other tabs did.
    if (persisted) followStorage(null)
  })
  window.addEventListener('beforeunload', (event) => {
    if (library.hasUnsaved) event.preventDefault()
  })
  await openSomePatch()
  dspButton.disabled = false
  compileButton.disabled = false
}

main().catch(showError)
