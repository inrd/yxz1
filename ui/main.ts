import { diagnoseLib, type MachineInstance } from '../compiler/compile'
import { Engine } from '../engine/engine'
import type { MemorySize } from '../engine/patch'
import type { OutputStatus } from '../engine/guard'
import type { TestSourceSettings } from '../engine/test-source'
import { renameMachines, type Graph } from '../graph/graph'
import { generateCode, listPatchValues } from '../graph/generate-code'
import { isMachine, pickMachine } from '../machines'
import { setUpAbout } from './about'
import type { Loss } from './app-update'
import { AudioFiles } from './audio-files'
import { AudioPreview, PreviewOutput } from './audio-preview'
import { AudioLibrary } from './audio-library'
import { audioStorage, deleteUnusedAudio } from './audio-storage'
import { compileCode as compileSource, standardSources, type CodeSources } from './code-sources'
import { setUpCableOpacity } from './cable-opacity'
import { docIndex } from './doc-data'
import { setUpDocPanel } from './doc-panel'
import { download, fileNameReplacements, replaceChars } from './download'
import { DropoutDetector } from './dropouts'
import { createEditor } from './editor'
import { setUpEditorSettings } from './editor-settings'
import { initialCode } from './initial-code'
import { setUpFileDrop } from './file-drop'
import { announceAudioChange } from './file-control'
import { FilePlayer, type FileSettings } from './file-player'
import {
  findLoopLength,
  getStretchRatio,
  getTimedStretch,
  limitStretchRatio,
  loopLengths,
  maxStretchedDuration,
  stretchFile,
} from './file-stretch'
import { createFileView } from './file-view'
import { getFrequency, getFrequencyPosition } from './frequency-scale'
import { setUpKnob } from './knob'
import { firstGraph } from './first-graph'
import { createLevelStrip } from './level-strip'
import { GraphLibrary, initialGraph } from './graph-library'
import { isSameGraph, parseGraphLink, type GraphLink } from './graph-link'
import { GraphPlayer } from './graph-player'
import { MachineCache } from './machine-cache'
import { MachineEditing } from './machine-editing'
import { findMachineEntry, findParamItem } from './machine-help'
import { readMachine, readPatchCode } from './machine-info'
import type { EntryItem } from './machine-usage'
import { createSizeIndicator } from './size-indicator'
import { MachinePlayer } from './machine-player'
import { listStartValues } from './machine-values'
import { describeGraph, describeGraphMachine, describeLib, describePatch, type CheckedCode } from './messages'
import { openNameField } from './name-field'
import { setUpHelpBox } from './help-box'
import { createOscilloscope } from './oscilloscope'
import { setUpNotice } from './notice'
import { setUpOffline } from './offline'
import { createOpenGroups } from './open-groups'
import type { Display } from './display'
import { showParamControls } from './param-controls'
import { groupParams } from './param-groups'
import { carryOver, pickFiles, hasValue, type ParamValuesByName } from './param-values'
import { addSources, describeMissingMachines, describeSources, type Added } from './patch-import'
import { libKind, machineKind, PatchLibrary } from './patch-library'
import { fileSource, isSameContent, parsePatchLink, type LinkSettings, type LinkSource } from './patch-link'
import { setUpPatchPanel } from './patch-panel'
import { PatchPlayer } from './patch-player'
import { createPatcher } from './patcher'
import { createPerformer } from './performer'
import { hasNames, refreshLibraries, renameSaved, type NewNames } from './renaming'
import { setUpRecorder } from './recorder'
import { setUpSection } from './section'
import { setUpSidePane } from './side-pane'
import { createSpectrum } from './spectrum'
import { listStandardLibs, listStandardMachines } from './standard-patches'
import { getStorage, getTabStorage, keepStorage, load, loadForTab, save, saveForTab } from './storage'
import { setUpTabs, type Page } from './tabs'
import { setUpThemes } from './themes'
import { createVisualizer } from './visualizer'

/** The pause in typing after which the code is compiled, in milliseconds. */
const compileDelay = 400

/** The pause in turning after which a file is stretched, in milliseconds. */
const stretchDelay = 150

/** The time between two checks for dropouts, in milliseconds. */
const dropoutInterval = 500

const dspButton = document.querySelector<HTMLButtonElement>('#dsp')!
/** The same on the module of the output, where one looks for it while patching. */
const outputDspButton = dspButton.cloneNode(true) as HTMLButtonElement
outputDspButton.removeAttribute('id')
const dspButtons = [dspButton, outputDspButton]
const playButton = document.querySelector<HTMLButtonElement>('#play')!
const restartButton = document.querySelector<HTMLButtonElement>('#restart')!
const recordButton = document.querySelector<HTMLButtonElement>('#record')!
const recordNowButton = document.querySelector<HTMLButtonElement>('#record-now')!
const recordingStatus = document.querySelector<HTMLElement>('#recording-status')!
const recordingFormat = document.querySelector<HTMLSelectElement>('#recording-format')!
const tempoSlider = document.querySelector<HTMLInputElement>('#tempo')!
const tempoValue = document.querySelector<HTMLOutputElement>('#tempo-value')!
const volumeSlider = document.querySelector<HTMLInputElement>('#volume')!
const volumeValue = document.querySelector<HTMLOutputElement>('#volume-value')!
const docsSection = document.querySelector<HTMLElement>('#docs')!
const levelStripCanvas = document.querySelector<HTMLCanvasElement>('#level-strip')!
const outputStatus = document.querySelector<HTMLElement>('#output-status')!
const dropoutStatus = document.querySelector<HTMLElement>('#dropout-status')!
const storageStatus = document.querySelector<HTMLElement>('#storage-status')!
const sizeButton = document.querySelector<HTMLButtonElement>('#size')!
const sizeMenu = document.querySelector<HTMLElement>('#size-menu')!
const linkStatus = document.querySelector<HTMLElement>('#link-status')!
const unmuteButton = document.querySelector<HTMLButtonElement>('#unmute')!
const testSourceSection = document.querySelector<HTMLElement>('#test-source')!
const sourceTabs = document.querySelector<HTMLElement>('#source-tabs')!
const synthesisTab = document.querySelector<HTMLElement>('#synthesis-tab')!
const synthesisControls = document.querySelector<HTMLElement>('#synthesis')!
const fileTab = document.querySelector<HTMLElement>('#audio-file-tab')!
const fileControls = document.querySelector<HTMLElement>('#audio-file')!
const openFileButton = document.querySelector<HTMLButtonElement>('#open-file')!
const fileInput = document.querySelector<HTMLInputElement>('#file-input')!
const fileName = document.querySelector<HTMLOutputElement>('#file-name')!
const fileWaveform = document.querySelector<HTMLElement>('#file-waveform')!
const stretchControl = document.querySelector<HTMLElement>('#stretch-control')!
const stretchSlider = document.querySelector<HTMLInputElement>('#stretch')!
const stretchValue = document.querySelector<HTMLOutputElement>('#stretch-value')!
const syncButton = document.querySelector<HTMLButtonElement>('#sync')!
const grainControl = document.querySelector<HTMLElement>('#grain-control')!
const grainSlider = document.querySelector<HTMLInputElement>('#grain')!
const grainValue = document.querySelector<HTMLOutputElement>('#grain-value')!
const lengthControl = document.querySelector<HTMLElement>('#length-control')!
const lengthSelect = document.querySelector<HTMLSelectElement>('#length')!
const fileNotice = document.querySelector<HTMLElement>('#file-notice')!
const sourceSelect = document.querySelector<HTMLSelectElement>('#source')!
const frequencyControl = document.querySelector<HTMLElement>('#frequency-control')!
const frequencySlider = document.querySelector<HTMLInputElement>('#frequency')!
const frequencyValue = document.querySelector<HTMLOutputElement>('#frequency-value')!
const randomizeControl = document.querySelector<HTMLElement>('#randomize-control')!
const randomizeButton = document.querySelector<HTMLButtonElement>('#randomize')!
const levelSlider = document.querySelector<HTMLInputElement>('#level')!
const levelValue = document.querySelector<HTMLOutputElement>('#level-value')!
const patchModule = document.querySelector<HTMLElement>('#patch')!
const patchName = document.querySelector<HTMLElement>('#patch-name')!
const codeContainer = document.querySelector<HTMLElement>('#code')!
const codeViewButton = document.querySelector<HTMLButtonElement>('#code-view')!
const patcherViewButton = document.querySelector<HTMLButtonElement>('#patcher-view')!
const performViewButton = document.querySelector<HTMLButtonElement>('#perform-view')!
const chooseControlsButton = document.querySelector<HTMLButtonElement>('#choose-controls')!
const tidyUpButton = document.querySelector<HTMLButtonElement>('#tidy-up')!
const randomizePatchButton = document.querySelector<HTMLButtonElement>('#randomize-patch')!
const undoButton = document.querySelector<HTMLButtonElement>('#undo')!
const redoButton = document.querySelector<HTMLButtonElement>('#redo')!
const graphCodeButton = document.querySelector<HTMLButtonElement>('#graph-code')!
const useCopyButton = document.querySelector<HTMLButtonElement>('#use-copy')!
const copyGraphButton = document.querySelector<HTMLButtonElement>('#copy-graph')!
const patcherContainer = document.querySelector<HTMLElement>('#patcher')!
const performerContainer = document.querySelector<HTMLElement>('#performer')!
const compileButton = document.querySelector<HTMLButtonElement>('#compile')!
const compileWhileTypingBox = document.querySelector<HTMLInputElement>('#compile-while-typing')!
const toolsToggle = document.querySelector<HTMLButtonElement>('#tools-toggle')!
const tools = document.querySelector<HTMLElement>('#tools')!
const settings = document.querySelector<HTMLElement>('#settings')!
const outputSection = document.querySelector<HTMLElement>('#output')!
const outputTabs = document.querySelector<HTMLElement>('#output-tabs')!
const spectrumTab = document.querySelector<HTMLElement>('#spectrum-tab')!
const spectrumPlot = document.querySelector<HTMLElement>('#spectrum')!
const oscilloscopeTab = document.querySelector<HTMLElement>('#oscilloscope-tab')!
const oscilloscopePlot = document.querySelector<HTMLElement>('#oscilloscope')!
const paramsSection = document.querySelector<HTMLElement>('#params')!
const paramControls = document.querySelector<HTMLElement>('#param-controls')!
const paramsOwner = document.querySelector<HTMLElement>('#params-owner')!
const resetParamsButton = document.querySelector<HTMLButtonElement>('#reset-params')!
const messages = document.querySelector<HTMLElement>('#messages')!
const errorMessage = document.querySelector<HTMLElement>('#error')!

/** What would be lost if the page closed now. Nothing until the app has started. */
let findLoss: () => Loss | null = () => null

setUpAbout(document.querySelector<HTMLButtonElement>('#about-toggle')!, document.querySelector<HTMLDialogElement>('#about')!)

function showError(error: unknown): void {
  errorMessage.textContent = String(error)
}

function formatPercent(ratio: number): string {
  return `${Math.round(100 * ratio)}%`
}

/** Why this page cannot play audio, or null if it can. It depends on how the page is served. */
function findAudioProblem(): string | null {
  if (crossOriginIsolated) return null
  // The headers have no effect there.
  if (!isSecureContext) return 'No audio: this page has to be opened over HTTPS'
  return 'No audio: this page is not cross-origin isolated. Its server has to send the COOP and COEP headers.'
}

let lastOutputStatus: OutputStatus = { state: 'clear' }
/** Whether what plays has no outputs that can be heard, only those of `cv`. */
let hasOnlyCv = false

function showOutputStatus(status: OutputStatus): void {
  lastOutputStatus = status
  const isMuted = status.state === 'muted'
  unmuteButton.hidden = !isMuted
  for (const button of dspButtons) button.classList.toggle('muted', isMuted)
  outputStatus.classList.toggle('error', status.state !== 'clear')
  switch (status.state) {
    case 'clear':
      outputStatus.textContent = hasOnlyCv ? 'Silent: this patch only has outputs of "cv", which are not heard' : ''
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

/** That of the audio output, which the engine will have. */
async function findSampleRate(): Promise<number> {
  const context = new AudioContext()
  await context.close()
  return context.sampleRate
}

async function main(): Promise<void> {
  setUpThemes(settings.querySelector<HTMLSelectElement>('#theme')!)
  const openTools = setUpSidePane(toolsToggle, tools)
  function openRecipe(name: string, code: string): void {
    patchPanel.openNew(name, code)
    // In a narrow window, the docs are far below the code.
    patchModule.scrollIntoView({ block: 'nearest' })
  }
  const docs = setUpDocPanel(docsSection, openRecipe, openTools, (name) => readMachine(name, getUserSources()))
  /** Shows what the docs say about a machine that the sources have. */
  const showMachineHelp = (name: string, sources: CodeSources) => docs.open(findMachineEntry(name, sources, docIndex.names))
  for (const section of [outputSection, paramsSection]) setUpSection(section)
  setUpHelpBox(paramControls, {
    findTarget: (element) => element.closest<HTMLElement>('[data-param]'),
    describe: ({ dataset }) => describeParam(dataset.param!),
  })
  setUpTabs(outputTabs, [
    { tab: spectrumTab, content: spectrumPlot },
    { tab: oscilloscopeTab, content: oscilloscopePlot },
  ])
  const patches = new PatchLibrary(getStorage())
  const machines = new PatchLibrary(getStorage(), machineKind, listStandardMachines())
  const libs = new PatchLibrary(getStorage(), libKind, listStandardLibs())
  const graphs = new GraphLibrary(getStorage())
  /** Those with code. */
  const libraries = [patches, machines, libs]
  const allLibraries = { patches, machines, libs, graphs }
  /** Has what is in the editor. While that is a lib, the patch or the machine from before goes on in the player. */
  let currentLibrary = patches
  let currentId = ''
  /** The graph that is open in place of the editor, or null. */
  let graphId: string | null = null
  /** That of the patch that was swapped in last. Null as long as none was. */
  let memorySize: MemorySize | null = null
  /** That of the engine, once anything needs it. Before that, a common one. */
  let sampleRate = 48000
  /** Whether the code of that graph is shown and not its machines. */
  let isGraphCodeShown = false
  /** Whether a graph is shown as large controls, in the place of the canvas. */
  let isPerforming = loadForTab('open.performer') === 'true'
  /** Whether the page shows which controls it can have, in their place. */
  let isChoosing = false
  /** What the code of this patch, machine or lib can use. */
  const getSources = (id: string): CodeSources =>
    libraries.some((library) => library.isStandard(id)) ? standardSources : { libs: libs.getCode(), machines: machines.getCode() }
  /** Counts how often the controls of the params were replaced. */
  let paramControlsVersion = 0
  const openGroups = createOpenGroups(getTabStorage())
  /** The points of its curves that are selected, for the patch with this id. */
  let selection = { id: '', points: new Map<string, number>() }
  const audioLibrary = new AudioLibrary(getStorage())
  const audioFiles = new AudioFiles({ library: audioLibrary, storage: audioStorage, decode: decodeAudio, onAdd: followAudio })
  const previewOutput = new PreviewOutput()
  const audioPreview = new AudioPreview({
    load: (id) => audioFiles.load(id),
    play: (audio, onEnd) => previewOutput.play(audio, onEnd),
    onChange: () => patchPanel.update(),
  })
  deleteUnusedAudio(getStorage()).catch(() => {})
  /** The id of the audio file that feeds the patch, or an empty text. */
  let playingAudioId = ''
  const player = new PatchPlayer({ libraries: [patches, machines], getSources, getMachineValues: (name, isStandard) => machines.find(name, isStandard)?.params, audio: audioFiles, onParams: showPlayerParams, onAudio: showMessages })
  const getUserSources = (): CodeSources => ({ libs: libs.getCode(), machines: machines.getCode() })
  const getGraphSources = (): CodeSources => machineEditing.getGraphSources()
  const machineCache = new MachineCache(getGraphSources)
  const graphPlayer = new GraphPlayer({ findMachine: machineCache.find, getSources: getGraphSources, audio: audioFiles, onChange: saveGraph, onMessages: showMessages })
  /** The machine whose code is shown in place of the graph that is open. */
  const machineEditing = new MachineEditing({ machines, player: graphPlayer, getSources: getUserSources })
  const patcher = createPatcher(patcherContainer, {
    player: graphPlayer,
    findMachine: machineCache.find,
    listMachines: () => machines.listUsable().map(({ id, name, code }) => ({ name, code, isStandard: machines.isStandard(id) })),
    getStartValues,
    getScopes: () => engine?.scopes ?? null,
    audio: audioFiles,
    isStandardMachine: (name) => machines.listUsable().some((machine) => machine.name === name && machines.isStandard(machine.id)),
    onEdit(instance) {
      if (machineEditing.open(instance)) showMachine()
    },
    readMachine: (name) => readMachine(name, getGraphSources()),
    findParamItem: (machine, param) => findParamItem(param, machineCache.find(machine)?.patch?.instances ?? [], () => readMachine(machine, getGraphSources()), getGraphSources()),
    onHelp: (machine) => (machine === null ? docs.open('doc-app-patcher') : showMachineHelp(machine, getUserSources())),
    outputButton: outputDspButton,
    onError: showError,
  })
  const performer = createPerformer(performerContainer, { player: graphPlayer, findMachine: machineCache.find, onRecall: recall, onError: showError })
  /** The id of the patch or the machine that played before the patcher was opened. */
  let playedBefore = ''
  const showPatchSize = createSizeIndicator({ button: sizeButton, menu: sizeMenu, onSelect: showModule })
  const machinePlayer = new MachinePlayer({
    loadSeed: (name) => loadForTab(`machine.${name}`),
    saveSeed: (name, seed) => saveForTab(`machine.${name}`, seed),
  })
  const filePlayer = new FilePlayer({ decode: decodeFile, chooseSettings: chooseFileSettings, stretch: stretchFile })
  const fileView = createFileView(fileWaveform)
  const fileMessage = setUpNotice(fileNotice)
  const patchPanel = setUpPatchPanel(patchModule, {
    patches,
    machines,
    libs,
    graphs,
    audio: audioLibrary,
    getPlayingAudioId: () => (fileControls.hidden ? '' : playingAudioId),
    getCurrentId: () => graphId ?? currentId,
    isPatching: () => graphId !== null,
    getSource,
    getTempo: () => tempoSlider.valueAsNumber,
    getStandardValues: (id) => (id === player.id ? player.paramValues : undefined),
    onOpen: open,
    onPlayAudio: (id) => playAudio(id).catch(showError),
    onPreviewAudio: (id) => audioPreview.toggle(id),
    onShowAudio: () => void audioFiles.findShapes(() => patchPanel.update()),
    onLeaveAudio: () => audioPreview.stop(),
    getPreviewedId: () => audioPreview.id,
    getPreviewProgress: () => audioPreview.progress,
    onAddAudio: addAudioFiles,
    readAudio: (id) => audioFiles.read(id),
    onDownloadAudio: (id) => downloadAudio(id).catch(showError),
    onAudioChange: followAudio,
    onDragMachine: patcher.dragMachine,
    onHelp: (library, name) => (library === machines ? showMachineHelp(name, getUserSources()) : docs.open(`doc-libs-${name}`)),
    onMove: followMove,
    onRename: rename,
    onChange: followLibrary,
    onLastDeleted: openLastCode,
  })
  const editor = createEditor(codeContainer, {
    labelId: 'patch-name',
    getSources: () => (graphId === null ? getSources(currentId) : getUserSources()),
    getOwner: () => ({
      libName: graphId === null && currentLibrary === libs ? (libs.get(currentId)?.name ?? '') : null,
      machineName: machineEditing.machine?.name ?? (graphId === null && currentLibrary === machines ? (machines.get(currentId)?.name ?? null) : null),
    }),
    onChange: handleCodeChange,
    onCompile: () => compileCode().catch(showError),
    onOpenDocs: docs.open,
  })
  setUpEditorSettings(settings, editor.applySettings)
  setUpCableOpacity(document.querySelector<HTMLInputElement>('#cable-opacity')!, patcherContainer)
  /** Those of the scopes of the patch. */
  let scopeDisplays: readonly Display[] = []
  const visualizer = createVisualizer([
    createLevelStrip(levelStripCanvas),
    createSpectrum(spectrumPlot.querySelector('canvas')!),
    createOscilloscope(oscilloscopePlot.querySelector('canvas')!),
    { show: movePlayhead },
    { show: (frame) => scopeDisplays.forEach((display) => display.show(frame)) },
    patcher,
  ])
  let engine: Engine | undefined
  let playing = false
  let compileTimer: ReturnType<typeof setTimeout> | undefined
  /** What was wrong with the lib in the editor when it was last checked. */
  let libCheck: CheckedCode = { source: '', diagnostics: [] }
  /** Whether the beats are counted, which only matters while the audio is on. */
  let isPlaying = true
  /** Whether the file lasts a number of beats, and plays along with them. */
  let isSynced = false
  const recorder = setUpRecorder({
    button: recordButton,
    nowButton: recordNowButton,
    status: recordingStatus,
    formatSelect: recordingFormat,
    record: (format, waitsForPlay) => engine!.record(format, waitsForPlay),
    isPlaying: () => isPlaying,
    getName: () => (graphId !== null ? graphs.get(graphId)?.name : player.name) ?? 'yxz1',
  })
  /** What became of the files that were decoded for the test source. */
  const addedAudio = new WeakMap<File, { id: string; isKept: boolean }>()
  let stretchTimer: ReturnType<typeof setTimeout> | undefined
  let dropoutTimer: ReturnType<typeof setInterval> | undefined

  /** What a machine starts with when it is added to a graph. Its own values count more than those of the machines in it. */
  function getStartValues(name: string): ParamValuesByName {
    const saved = machines.listUsable().find((machine) => machine.name === name)
    const instances = machineCache.find(name)?.patch?.instances ?? []
    return new Map([...listStartValues(instances, (inner, isStandard) => machines.find(inner, isStandard)?.params), ...(saved?.params ?? [])])
  }

  /** Puts the patcher in the place of the editor, and plays a graph there. */
  async function openGraph(id: string): Promise<void> {
    clearTimeout(compileTimer)
    closeMachine()
    if (graphId === null) {
      playedBefore = player.id
      // Stops what plays, and shows no params.
      player.open('')
    }
    graphId = id
    saveForTab('currentGraph', id)
    saveForTab('open.patcher', 'true')
    showLinkStatus('')
    const opened = graphPlayer.open(graphs.get(id)!.graph)
    showHistory()
    patcher.rebuild()
    patcherContainer.scrollTo(0, 0)
    showPatcher()
    showGraphCode(false)
    showPatches()
    await opened
  }

  /** The other way round. What played before only goes on once it is compiled. */
  function leaveGraph(): void {
    saveForTab('open.patcher', 'false')
    if (graphId === null) return
    closeMachine()
    graphId = null
    showPatcher()
    showGraphCode(false)
    graphPlayer.close()
    player.open(playedBefore)
  }

  function showPatcher(): void {
    const isOpen = graphId !== null
    codeViewButton.ariaPressed = String(!isOpen)
    patcherViewButton.ariaPressed = String(isOpen && !isPerforming)
    performViewButton.ariaPressed = String(isOpen && isPerforming)
    patchModule.classList.toggle('patching', isOpen)
    patchModule.classList.toggle('performing', isOpen && isPerforming)
    patchModule.classList.toggle('editing', machineEditing.isOpen)
    paramsSection.hidden = isOpen && !machineEditing.isOpen
  }

  /** Puts the code of the machine that is edited in the place of the canvas, and its params into the side pane. The graph plays on. */
  function showMachine(): void {
    clearTimeout(compileTimer)
    keepStorage()
    const { id, code } = machineEditing.machine!
    isGraphCodeShown = false
    graphCodeButton.textContent = 'Show canvas'
    graphCodeButton.title = 'Go back to the machines and cables'
    codeContainer.hidden = false
    patcherContainer.hidden = true
    editor.open(id, code, { isReadOnly: false })
    showPatcher()
    showPatches()
    refreshGraph()
    editor.focus()
  }

  /** From now on, the graph uses the machine as it is saved, also if that has errors. */
  function closeMachine(): void {
    if (!machineEditing.isOpen) return
    clearTimeout(compileTimer)
    machineEditing.close()
    machineCache.forget()
  }

  /** Goes back from the code of a machine to its module. */
  function leaveMachine(): void {
    const { instance } = machineEditing
    closeMachine()
    showPatcher()
    showGraphCode(false)
    showPatches()
    refreshGraph()
    // The knobs may have been turned in the side pane.
    patcher.rebuild()
    if (instance !== null) patcher.focusModule(instance)
  }

  /** The machine that is edited may have changed elsewhere, or what it uses. */
  function followMachine(): void {
    const { machine } = machineEditing
    if (!machine) return
    if (machine.code !== editor.code) editor.follow(machine.code)
    compileLater()
  }

  /** Shows and plays the graph with its machines as they are now. */
  function refreshGraph(): void {
    machineCache.forget()
    editor.checkAgain()
    patcher.update()
    performer.update()
    if (isGraphCodeShown) showGraphCode(true)
    if (machineEditing.isOpen) showParams()
    graphPlayer.compile(true).catch(showError)
  }

  /** Shows the code of the graph, or its machines. */
  function showGraphCode(isShown: boolean): void {
    isGraphCodeShown = isShown
    graphCodeButton.textContent = isShown ? 'Show canvas' : 'Show code'
    graphCodeButton.title = isShown ? 'Go back to the machines and cables' : 'Show the code of the patch that the machines and cables make'
    codeContainer.hidden = graphId !== null && !isShown
    patcherContainer.hidden = graphId === null || isShown || isPerforming
    performerContainer.hidden = graphId === null || isShown || !isPerforming
    performer.update()
    if (isShown) editor.open('graph', generateCode(graphPlayer.graph, machineCache.find).code, { isReadOnly: true })
    showMessages()
  }

  /** Switches between the canvas and the large controls for the graph that is open. */
  function setPerforming(isOn: boolean): void {
    isPerforming = isOn
    saveForTab('open.performer', String(isOn))
    setChoosing(false)
    if (graphId === null) return
    showPatcher()
    showGraphCode(false)
    // The knobs there do not follow what is turned here.
    if (!isOn) patcher.rebuild()
  }

  function setChoosing(isOn: boolean): void {
    isChoosing = isOn
    chooseControlsButton.ariaPressed = String(isOn)
    performer.setChoosing(isOn)
    showMessages()
  }

  /** Opens the last graph, if none is open, as a canvas or as large controls. */
  async function openGraphView(isPerform: boolean): Promise<void> {
    if (isPerforming !== isPerform) {
      if (machineEditing.isOpen) leaveMachine()
      setPerforming(isPerform)
    }
    await openPatcher()
  }

  /** Goes back by a step, or forward again, whatever shows the graph. */
  function recall(isUndo: boolean): void {
    patcher.recall(isUndo)
    performer.update()
  }

  /** Opens the graph that was open last, or a first one. */
  async function openPatcher(): Promise<void> {
    if (machineEditing.isOpen) return leaveMachine()
    if (graphId !== null) return
    const last = graphs.get(loadForTab('currentGraph')) ?? graphs.list()[0]
    return last ? openGraph(last.id) : openFirstGraph()
  }

  /** Shows an example, unless there was a graph before that was deleted. */
  function openFirstGraph(): Promise<void> {
    const graph = loadForTab('currentGraph') === null ? firstGraph : initialGraph
    return openGraph(graphs.create(graphs.kind.defaultName, { graph }).id)
  }

  /** Back to what is in the editor, unless it was deleted meanwhile. */
  function openLastCode(): Promise<void> {
    return currentLibrary.get(currentId) ? open(currentLibrary, currentId) : openLastPlayed()
  }

  function saveGraph(graph: Graph): void {
    keepStorage()
    graphs.update(graphId!, { graph })
    showStorageStatus()
    showHistory()
  }

  /** Shows whether there is something to undo and to redo. */
  function showHistory(): void {
    undoButton.disabled = !graphPlayer.canUndo
    redoButton.disabled = !graphPlayer.canRedo
  }

  /** Another tab changed the graph that is open. */
  function followGraph(): void {
    const saved = graphs.get(graphId)
    // Also here, a new name leaves the graph the same.
    if (!saved || !graphPlayer.follow(saved.graph)) return
    showHistory()
    patcher.rebuild()
    performer.update()
    graphPlayer.compile().catch(showError)
    if (isGraphCodeShown) showGraphCode(true)
    if (machineEditing.isStale) leaveMachine()
    else if (machineEditing.isOpen) showParams()
  }

  /** Makes a patch of the graph that is open, with the values that it has now. The two do not know each other from then on. */
  function copyGraph(): Promise<void> {
    const { graph } = graphPlayer
    const { code, knobs } = generateCode(graph, machineCache.find)
    const values = listPatchValues(graph, knobs) as ParamValuesByName
    const compiled = compileSource(code, getUserSources()).patch
    const patch = patches.create(graphs.get(graphId)!.name, { code, params: compiled ? carryOver(compiled.params, values) : values })
    const opened = open(patches, patch.id)
    patchPanel.showCurrent()
    return opened
  }

  function showPatches(): void {
    const isGraph = graphId !== null
    const { machine, instance } = machineEditing
    const name = (machine ?? (isGraph ? graphs.get(graphId) : currentLibrary.get(currentId)))?.name ?? ''
    patchName.textContent = name
    const isStandard = !isGraph && currentLibrary.isStandard(currentId)
    patchName.title = `${machine ? `${name}, for ${instance} in ${graphs.get(graphId)?.name}` : name}${isStandard ? '' : '\nDouble-click to rename'}`
    // A patch can have the same name as a machine or a lib.
    patchName.classList.toggle('machine', machine !== undefined || (!isGraph && currentLibrary === machines))
    patchName.classList.toggle('lib', !isGraph && currentLibrary === libs)
    patchName.classList.toggle('read-only', isStandard)
    // Otherwise the patch that plays is not in sight.
    if (instance !== null) paramsOwner.textContent = `of ${instance}`
    else paramsOwner.textContent = currentLibrary === libs && player.name !== undefined ? `of ${player.name}` : ''
    paramsOwner.title = instance ?? player.name ?? ''
    patchPanel.update()
    showStorageStatus()
  }

  function showStorageStatus(): void {
    const problems = [...libraries, graphs, audioLibrary].flatMap((library) => {
      // Deleting from one can make room for the others.
      library.save()
      return library.problem?.split('\n') ?? []
    })
    const text = Array.from(new Set(problems)).join('\n')
    if (storageStatus.textContent !== text) storageStatus.textContent = text
  }

  /**
   * Puts a patch or a machine into the editor and plays it, with the values that its params had. Resolves
   * when it has compiled. A lib only goes into the editor, and what played before plays on. A graph takes the
   * place of the editor.
   */
  async function open(library: PatchLibrary | GraphLibrary, id: string): Promise<void> {
    if (library instanceof GraphLibrary) return openGraph(id)
    const wasPatching = graphId !== null
    leaveGraph()
    const { code } = library.get(id)!
    const isLib = library === libs
    currentLibrary = library
    currentId = id
    showLinkStatus('')
    if (library === patches) saveForTab('currentPatch', id)
    if (!isLib) saveForTab('currentMachine', library === machines ? id : '')
    saveForTab('currentLib', isLib ? id : '')
    if (!isLib) player.open(id)
    editor.open(id, code, { isReadOnly: library.isStandard(id) })
    showPatches()
    if (!isLib || wasPatching) return compileCode().catch(showError)
    checkLib()
    showMessages()
    // For what was just typed in the patch, or if the lib is new and has a name that the patch uses.
    compileLater()
  }

  /** Opens a lib when the page starts, and plays the last patch or machine of this tab. */
  function startWithLib(id: string): Promise<void> {
    player.open(loadForTab('currentMachine') || (loadForTab('currentPatch') ?? ''))
    open(libs, id)
    return compileCode().catch(showError)
  }

  /** Opens what was in the editor of this tab last. */
  function openLast(): Promise<void> {
    const lib = libs.get(loadForTab('currentLib'))
    return lib ? startWithLib(lib.id) : openLastPlayed()
  }

  /** Opens the machine or the patch that this tab or the last one played last, or any other patch. */
  function openLastPlayed(): Promise<void> {
    const machine = machines.get(loadForTab('currentMachine'))
    if (machine) return open(machines, machine.id)
    patches.ensurePatch(initialCode, load('code'))
    return open(patches, (patches.get(loadForTab('currentPatch')) ?? patches.list()[0]!).id)
  }

  /**
   * Opens the patch or the graph that the address of the page contains, if there is one, as a new one. If the same is there
   * already, as after following a link twice, that one is opened. Returns whether there was a link that works.
   */
  async function openLink(): Promise<boolean> {
    const { hash } = location
    let link
    let graphLink
    try {
      link = parsePatchLink(hash)
      graphLink = parseGraphLink(hash)
    } catch (error) {
      forgetLink()
      showLinkStatus(error instanceof Error ? error.message : String(error), true)
      return false
    }
    if (graphLink) return openGraphLink(graphLink)
    if (!link) return false
    forgetLink()
    const added = addSources(link.sources, { machines, libs })
    const content = { ...link.content, code: added.rename(link.content.code) }
    const patch = patches.list().find((patch) => isSameContent(patch, content)) ?? patches.create(link.name, content)
    applyLinkSettings(link)
    await showLinked(patch.name, open(patches, patch.id), added)
    return true
  }

  /** The same for a graph. */
  async function openGraphLink(link: GraphLink): Promise<boolean> {
    forgetLink()
    // At the start of the page, there is nothing yet to go back to from the patcher.
    if (graphId === null && !currentLibrary.get(currentId)) await openLast()
    const added = addSources(link.sources, { machines, libs })
    // One that was missing may be there now.
    machineCache.forget()
    const graph = renameMachines(link.graph, added.machineNames)
    const saved = graphs.list().find((other) => isSameGraph(other.graph, graph)) ?? graphs.create(link.name, { graph })
    applyLinkSettings(link)
    const missing = describeMissingMachines([graph], machines)
    const problems = [missing, link.isWhole ? null : 'Parts of the graph could not be read. They may be from a later version'].filter((problem) => problem !== null)
    await showLinked(saved.name, openGraph(saved.id), added, problems)
    return true
  }

  function applyLinkSettings({ source, tempo }: LinkSettings): void {
    if (source) setSource(source)
    if (tempo !== undefined) moveSlider(tempoSlider, tempo)
  }

  /** Tells what came from a link, and waits until it plays. The problems are sentences without a period. */
  async function showLinked(name: string, opened: Promise<void>, added: Pick<Added, 'machines' | 'libs'>, problems: readonly string[] = []): Promise<void> {
    patchPanel.showCurrent()
    // The browser only allows audio after a click.
    const isAwaited = !playing && !findAudioProblem()
    const sources = describeSources(added)
    const sourceText = sources && ` Added ${sources} that it needs.`
    const problemText = problems.map((problem) => ` ${problem}.`).join('')
    if (!playing || sources || problemText) showLinkStatus(`Opened "${name}" from a link.${sourceText}${problemText}${isAwaited ? ' Press DSP to hear it.' : ''}`)
    dspButton.classList.toggle('awaited', isAwaited)
    await opened
  }

  /** Otherwise a reload would open the link again, also after the patch was changed. */
  function forgetLink(): void {
    history.replaceState(null, '', location.pathname + location.search)
  }

  function showLinkStatus(text: string, isError = false): void {
    linkStatus.textContent = text
    linkStatus.classList.toggle('error', isError)
    dspButton.classList.remove('awaited')
  }

  /** Takes over what another tab saved. If both have the same open, both show the last change. */
  function followStorage(key: string | null): void {
    if (audioLibrary.refresh(key)) followAudio()
    const before = currentLibrary.get(currentId)!
    const graphBefore = graphs.get(graphId)
    const { haveSourcesChanged, newNames } = refreshLibraries(key, allLibraries)
    followRenames(newNames)
    if (graphBefore) {
      if (haveSourcesChanged) followSources()
      const neighbor = graphs.get(graphId) ? undefined : graphs.findNeighbor(graphBefore)
      if (neighbor) openGraph(neighbor.id).catch(showError)
      else if (!graphs.get(graphId)) openLastCode()
      else followGraph()
      return showPatches()
    }
    const current = currentLibrary.get(currentId)
    if (current && current !== before && current.code !== editor.code) editor.follow(current.code)
    // If it was in the editor and is gone, another one takes its place.
    if (haveSourcesChanged) followSources()
    if (current || currentLibrary === libs) followPatch()
    if (current) return showPatches()
    // The same id is only there if it was moved.
    const target = libraries.find((library) => library.get(currentId))
    if (target) return followMove(target, currentId)
    const neighbor = currentLibrary.findNeighbor(before)
    if (neighbor) open(currentLibrary, neighbor.id)
    else openLastPlayed()
  }

  /** Something in a library was changed, but not in the editor. */
  function followLibrary(library: PatchLibrary | GraphLibrary): void {
    keepStorage()
    if (library === machines || library === libs) followSources()
    if (library === patches || library === machines) followPatch()
    showPatches()
  }

  /** Gives something another name, also in all that uses it. Returns what is wrong with the name, or null. `followLibrary` shows and plays the result. */
  function rename(library: PatchLibrary | GraphLibrary, id: string, name: string): string | null {
    const { problem, newNames } = renameSaved(library, id, name, allLibraries)
    followRenames(newNames)
    return problem
  }

  /** Machines or libs have other names now, also in all that is saved. What is open or plays follows at once, so that it never saves the old ones again. */
  function followRenames(newNames: NewNames): void {
    if (!hasNames(newNames)) return
    graphPlayer.renameMachines(newNames.machines)
    machineEditing.followRenames(newNames)
    followGraph()
    const code = (machineEditing.machine ?? currentLibrary.get(currentId))?.code
    if (code !== undefined && code !== editor.code && (graphId === null || machineEditing.isOpen)) editor.follow(code)
    followPatch()
  }

  /** Lets the user change the name of what is open. */
  function startRenaming(): void {
    const { machine } = machineEditing
    const library = machine ? machines : graphId !== null ? graphs : currentLibrary
    const id = machine?.id ?? graphId ?? currentId
    if (library.isStandard(id) || !library.get(id)) return
    openNameField(patchName, {
      findProblem: (name) => library.findNameProblem(id, name),
      rename(name) {
        rename(library, id, name)
        if (!patchModule.querySelector('#patches:active')) return followLibrary(library)
        // What is being clicked in the list must still be there for the click.
        window.addEventListener('pointerup', () => setTimeout(() => followLibrary(library)), { once: true })
      },
      returnFocus: () => (patcherContainer.hidden ? editor.focus() : patcherContainer.querySelector<HTMLElement>('.rack')?.focus({ preventScroll: true })),
    })
  }

  /** Something is in this library now, under the same id as before. If it plays, it goes on. */
  function followMove(library: PatchLibrary, id: string): void {
    // While a graph is open, it is only noted for the way back.
    if (id === currentId && graphId !== null) currentLibrary = library
    else if (id === currentId) open(library, id)
    followSources()
    followPatch()
    showPatches()
  }

  /** The patch that plays may have changed in the library, or be gone or back. */
  function followPatch(): void {
    const urgency = player.follow()
    if (urgency === 'later') compileLater()
    // As when a patch is opened.
    else if (urgency === 'now') compileCode().catch(showError)
    // They can name the patch.
    else showMessages()
  }

  /** Machines or libs changed, and what plays may use them. */
  function followSources(): void {
    if (graphId !== null) {
      if (machineEditing.isStale) return leaveMachine()
      refreshGraph()
      return followMachine()
    }
    machineCache.forget()
    editor.checkAgain()
    compileLater()
  }

  /** The patch compiled, but it cannot start at this sample rate, so the previous version keeps playing if there is one. */
  function showPatchError(message: string): void {
    if (graphId !== null) return graphPlayer.handleStartError(message)
    player.handleStartError(message)
    showMessages()
  }

  /** Those of another version, which can also have another size. */
  function showPlayerParams(): void {
    showParams()
    showSize()
  }

  /** Shows how close what plays is to its limits. A lib has none of its own. */
  function showSize(): void {
    const isGraph = graphId !== null
    const { size, audioSamples } = isGraph ? graphPlayer : player
    const isShown = isGraph || currentLibrary !== libs
    showPatchSize(size && isShown ? { patch: size, audioSamples, memory: memorySize, sampleRate } : null, isGraph)
  }

  /** Goes to a module, also from what covers the canvas. */
  function showModule(name: string): void {
    if (machineEditing.isOpen) leaveMachine()
    else if (isPerforming) setPerforming(false)
    else if (isGraphCodeShown) showGraphCode(false)
    patcher.focusModule(name)
  }

  function showParams(): void {
    if (machineEditing.isOpen) return showModuleParams()
    hasOnlyCv = player.hasOnlyCv
    showOutputStatus(lastOutputStatus)
    const { id, params, instances, paramValues } = player
    resetParamsButton.disabled = !params.some(hasValue)
    const emptyNote = player.name === undefined ? 'No patch is playing' : 'This patch has no params'
    const version = ++paramControlsVersion
    if (id !== selection.id) selection = { id, points: new Map() }
    scopeDisplays = showParamControls(paramControls, groupParams(params, instances), {
      values: paramValues,
      emptyNote,
      onChange(param, value) {
        // A field in which a number is being typed still reports it while it is replaced. The new one does not
        // show it, and the param may not be there any more.
        if (version !== paramControlsVersion) return
        player.setParam(param, value)
        showStorageStatus()
      },
      onButton(param, isHeld) {
        // One that is held still reports its release while it is replaced.
        if (version === paramControlsVersion) player.setButton(param, isHeld)
      },
      isOpen: (path) => openGroups.isOpen(id, path),
      onToggle: (path, isOpen) => openGroups.setOpen(id, path, isOpen),
      onHelp: showInstanceHelp,
      selectedPoints: selection.points,
      audio: audioFiles,
      getScopes: () => engine?.scopes ?? null,
    })
  }

  /** Those of the module whose machine is edited. Its knobs on the canvas are not in sight. */
  function showModuleParams(): void {
    const instance = machineEditing.instance!
    const { id, name } = machineEditing.machine!
    const { params = [], instances = [] } = machineCache.find(name)?.patch ?? {}
    const saved = graphPlayer.graph.instances.find((other) => other.name === instance)?.values ?? {}
    const values = new Map(carryOver(params, new Map(Object.entries(saved)) as ParamValuesByName))
    resetParamsButton.disabled = !params.some(hasValue)
    const version = ++paramControlsVersion
    if (id !== selection.id) selection = { id, points: new Map() }
    scopeDisplays = showParamControls(paramControls, groupParams(params, instances), {
      values,
      emptyNote: 'This machine has no params',
      onChange(param, value, isOwnStep) {
        if (version !== paramControlsVersion) return
        values.set(param.name, value)
        graphPlayer.setValue(instance, param.name, value, isOwnStep)
      },
      onButton: (param, isHeld) => graphPlayer.setButton(instance, param.name, isHeld),
      isOpen: (path) => openGroups.isOpen(id, path),
      onToggle: (path, isOpen) => openGroups.setOpen(id, path, isOpen),
      onHelp: showInstanceHelp,
      selectedPoints: selection.points,
      audio: audioFiles,
      getScopes: () => engine?.scopes ?? null,
      getScopeChannel: (scope) => graphPlayer.getScopeChannel(instance, scope),
    })
  }

  function showInstanceHelp({ machine, isStandard }: MachineInstance): void {
    showMachineHelp(machine, isStandard ? standardSources : getUserSources())
  }

  /** Describes one of the params next to the code, by its name there. */
  function describeParam(name: string): EntryItem {
    const { machine } = machineEditing
    if (machine) return findParamItem(name, machineCache.find(machine.name)?.patch?.instances ?? [], () => readMachine(machine.name, getGraphSources()), getGraphSources())
    const code = (patches.get(player.id) ?? machines.get(player.id))?.code
    const sources = getSources(player.id)
    return findParamItem(name, player.instances, () => (code === undefined ? null : readPatchCode(code, sources)), sources)
  }

  function resetParams(): void {
    const { instance, machine } = machineEditing
    if (instance !== null && machine) {
      const instances = machineCache.find(machine.name)?.patch?.instances ?? []
      const values = graphPlayer.graph.instances.find(({ name }) => name === instance)?.values ?? {}
      const files = pickFiles(new Map(Object.entries(values)) as ParamValuesByName)
      graphPlayer.setValues(instance, new Map([...listStartValues(instances, (inner, isStandard) => machines.find(inner, isStandard)?.params), ...files])).catch(showError)
      return showParams()
    }
    player.resetParams()
    showStorageStatus()
  }

  /** Lists what was found in the code that was compiled last, below the code. */
  function showMessages(): void {
    const { text, severity } = machineEditing.isOpen ? describeGraphMachine(machineEditing.check, graphPlayer) : graphId !== null ? describeGraph(graphPlayer, isGraphCodeShown ? 'code' : isPerforming ? (isChoosing ? 'choices' : 'controls') : 'canvas') : currentLibrary === libs ? describeLib(libCheck, player, libs.isStandard(currentId)) : describePatch(player, machines.isStandard(currentId))
    // Screen readers may announce even the same text again.
    if (messages.textContent !== text) messages.textContent = text
    messages.className = severity ?? ''
    showSize()
  }

  function checkLib(): void {
    libCheck = { source: editor.code, diagnostics: diagnoseLib(editor.code, { name: libs.get(currentId)?.name, libs: getSources(currentId).libs, standardLibs: standardSources.libs }) }
  }

  /** Compiles and plays what is in the editor, or checks the lib there and plays what played before with it. */
  async function compileCode(): Promise<void> {
    clearTimeout(compileTimer)
    if (machineEditing.isOpen) {
      // Otherwise the graph goes on with the last version that worked.
      if (machineEditing.compile()) refreshGraph()
      else showMessages()
      // The code may name another group.
      return patchPanel.update()
    }
    if (graphId !== null) return graphPlayer.compile(true)
    if (currentLibrary === libs) checkLib()
    // The code may name another group.
    if (currentLibrary === machines) patchPanel.update()
    const compiled = player.compile()
    showMessages()
    await compiled
    // The values of the params may have been saved.
    showStorageStatus()
  }

  function handleCodeChange(): void {
    keepStorage()
    if (machineEditing.isOpen) machineEditing.save(editor.code)
    else if (currentLibrary === libs) libs.update(currentId, { code: editor.code, params: new Map() })
    else player.saveCode(editor.code)
    showStorageStatus()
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
    previewOutput.setVolume(volume)
  }

  function updateTransport(): void {
    const tempo = tempoSlider.valueAsNumber
    tempoValue.value = `${tempo} bpm`
    engine?.setTransport({ tempo, isPlaying })
  }

  function togglePlay(): void {
    isPlaying = !isPlaying
    playButton.ariaPressed = String(isPlaying)
    updateTransport()
  }

  function updateTestSource(): void {
    const { value } = sourceSelect
    const isFile = !fileControls.hidden
    const machine = isMachine(value) ? value : null
    const source = isFile ? 'file' : machine ? 'machine' : (value as TestSourceSettings['source'])
    const frequency = getFrequency(frequencySlider.valueAsNumber)
    const level = levelSlider.valueAsNumber
    frequencyValue.value = `${frequency} Hz`
    levelValue.value = `${level} dB`
    frequencyControl.hidden = machine !== null
    randomizeControl.hidden = machine === null
    engine?.setTestSource({ source, frequency, level })
    machinePlayer.select(isFile ? null : machine).catch(showError)
    filePlayer.select(isFile)
    movePlayhead()
    // It marks the file that plays.
    patchPanel.update()
  }

  /** For a link. Only has what makes a difference to the source. */
  function getSource(): LinkSource {
    const { value } = sourceSelect
    if (!fileControls.hidden) return { name: fileSource }
    if (value === 'off') return { name: value }
    const level = levelSlider.valueAsNumber
    if (isMachine(value)) return { name: value, level, seed: machinePlayer.getSeed(value) }
    if (value === 'noise') return { name: value, level }
    return { name: value, frequency: getFrequency(frequencySlider.valueAsNumber), level }
  }

  /** Takes over the source of a link, as far as this page has it. */
  function setSource({ name, frequency, level, seed }: LinkSource): void {
    if (!Array.from(sourceSelect.options).some(({ value }) => value === name)) {
      const reason = name === fileSource ? 'was made with an audio file, which it cannot contain' : 'has a test source that this version does not know'
      return fileMessage.show(`The link ${reason}. The test source is still the one from before.`)
    }
    fileMessage.hide()
    sourceSelect.value = name
    if (seed !== undefined && isMachine(name)) machinePlayer.recall(name, seed).catch(showError)
    if (frequency !== undefined && frequency > 0) moveSlider(frequencySlider, getFrequencyPosition(frequency))
    if (level !== undefined) moveSlider(levelSlider, level)
    selectSource(synthesisPage)
  }

  /** As if the user did. The slider limits the value to its range. */
  function moveSlider(slider: HTMLInputElement, value: number): void {
    slider.value = String(value)
    slider.dispatchEvent(new Event('input'))
  }

  function movePlayhead(): void {
    fileView.movePlayhead(engine?.filePosition ?? null)
  }

  /** At the sample rate of the engine, also before there is one, so that it plays without another conversion. */
  async function decodeAudio(bytes: ArrayBuffer): Promise<AudioBuffer> {
    if (!engine) sampleRate = await findSampleRate()
    return new OfflineAudioContext({ length: 1, sampleRate }).decodeAudioData(bytes)
  }

  /** Keeps the file as well. */
  async function decodeFile(file: File): Promise<AudioBuffer> {
    const { audio, saved, isKept } = await audioFiles.add(file)
    addedAudio.set(file, { id: saved.id, isKept })
    return audio
  }

  /** Something about the audio files that are kept has changed. */
  function followAudio(): void {
    keepStorage()
    if (!audioLibrary.get(audioPreview.id)) audioPreview.stop()
    showStorageStatus()
    patchPanel.update()
    announceAudioChange()
    // What plays can use one that is gone or back.
    player.reloadAudio().catch(showError)
    graphPlayer.reloadAudio().catch(showError)
  }

  /** Keeps files without playing them. */
  async function addAudioFiles(files: readonly File[]): Promise<{ ids: string[]; problems: string[] }> {
    const ids: string[] = []
    const problems: string[] = []
    for (const file of files) {
      try {
        const { saved, isKept } = await audioFiles.add(file)
        ids.push(saved.id)
        if (!isKept) problems.push(describeUnkept(file.name))
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error))
      }
    }
    return { ids, problems }
  }

  const describeUnkept = (name: string) => `The browser has no room to keep ${name}, so it is gone after a reload`

  async function playAudio(id: string): Promise<void> {
    audioPreview.stop()
    const file = await audioFiles.read(id)
    if (file) return loadFile(file)
    selectSource(filePage)
    fileMessage.show(`"${audioLibrary.get(id)?.name}" is not in the storage of the browser any more. Drop the file again`)
  }

  async function downloadAudio(id: string): Promise<void> {
    const file = await audioFiles.read(id)
    if (file) download(replaceChars(file.name, fileNameReplacements), file)
  }

  /** Plays a file as the source of the patch. */
  async function loadFile(file: File): Promise<void> {
    fileMessage.hide()
    selectSource(filePage)
    try {
      const audio = await filePlayer.load(file)
      if (!audio) return
      const { id, isKept } = addedAudio.get(file)!
      playingAudioId = id
      patchPanel.update()
      stretchControl.hidden = false
      showFile(audio)
      showStretch()
      fileName.value = file.name
      fileName.title = file.name
      if (!isKept) fileMessage.show(describeUnkept(file.name))
    } catch (error) {
      fileMessage.show(error instanceof Error ? error.message : String(error))
    }
  }

  /** Shows the file as it plays, and says so if it is too long for the stretch. */
  function showFile(audio: AudioBuffer): void {
    fileView.show(audio)
    movePlayhead()
    const { ratio, limited } = getStretch()
    if (limited === ratio) return
    const minutes = maxStretchedDuration / 60
    fileMessage.show(`The stretch of this file ends at ${formatPercent(limited)}, because the result can last ${minutes} minutes at most.`)
  }

  /** What the controls say, for a file of this duration. */
  function getFileSettings(duration: number): FileSettings {
    if (!isSynced) {
      return { ratio: getStretchRatio(stretchSlider.valueAsNumber), grain: grainSlider.valueAsNumber / 1000, timing: null }
    }
    const timing = { beats: Number(lengthSelect.value), tempo: tempoSlider.valueAsNumber }
    return { ...getTimedStretch(timing, duration), timing }
  }

  /** Sets the length in beats to the one closest to this duration. */
  function resetLength(duration: number): void {
    lengthSelect.value = String(findLoopLength(duration, tempoSlider.valueAsNumber))
  }

  /** Another file can have another length. */
  function chooseFileSettings(duration: number): FileSettings {
    resetLength(duration)
    return getFileSettings(duration)
  }

  /** The ratio that was chosen, and what the file allows of it. */
  function getStretch(): { ratio: number; limited: number; duration: number } {
    const duration = filePlayer.originalDuration
    const { ratio } = getFileSettings(duration)
    return { ratio, limited: limitStretchRatio(ratio, duration), duration }
  }

  function showStretch(): void {
    const { limited, duration } = getStretch()
    stretchValue.value = `${formatPercent(limited)}, ${(limited * duration).toFixed(2)} s`
    grainValue.value = `${grainSlider.value} ms`
    stretchSlider.disabled = isSynced
    grainControl.hidden = isSynced
    lengthControl.hidden = !isSynced
  }

  function toggleSync(): void {
    isSynced = !isSynced
    syncButton.ariaPressed = String(isSynced)
    // The tempo may have changed since the file was loaded.
    if (isSynced) resetLength(filePlayer.originalDuration)
    stretchLater()
  }

  function stretchLater(): void {
    showStretch()
    clearTimeout(stretchTimer)
    stretchTimer = setTimeout(updateStretch, stretchDelay)
  }

  function updateStretch(): void {
    const audio = filePlayer.stretch(getFileSettings(filePlayer.originalDuration))
    if (!audio) return
    fileMessage.hide()
    showFile(audio)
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

  /** Empties the memory of what plays. The params and the beats stay. */
  function restart(): void {
    if (graphId === null) player.restart()
    else graphPlayer.restart()
  }

  async function toggle(): Promise<void> {
    errorMessage.textContent = ''
    if (playing) {
      // Before the audio stands still.
      recorder.setAudio(false)
      engine?.stop()
      visualizer.stop()
      unwatchDropouts()
    } else {
      if (!engine) {
        engine = await Engine.create(showError, showPatchError, showOutputStatus, (size) => {
          memorySize = size
          showSize()
        })
        sampleRate = engine.sampleRate
        player.start(engine)
        graphPlayer.start(engine)
        machinePlayer.start(engine).catch(showError)
        filePlayer.start(engine)
        updateTransport()
        updateVolume()
        updateTestSource()
      }
      await engine.start()
      visualizer.start(engine.signal, engine.sampleRate)
      watchDropouts(engine)
      recorder.setAudio(true)
    }
    playing = !playing
    showLinkStatus('')
    for (const button of dspButtons) button.ariaPressed = String(playing)
  }

  function enableDsp(isEnabled: boolean): void {
    for (const button of dspButtons) button.disabled = !isEnabled
  }

  for (const button of dspButtons) {
    button.addEventListener('click', () => {
      // Disabled meanwhile so that a second click cannot create a second engine.
      enableDsp(false)
      toggle()
        .catch(showError)
        .finally(() => {
          enableDsp(true)
          // The browser takes the focus from a disabled button.
          if (document.activeElement === document.body) button.focus()
        })
    })
  }

  playButton.addEventListener('click', togglePlay)
  restartButton.addEventListener('click', restart)
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !event.shiftKey || event.altKey || event.ctrlKey === event.metaKey) return
    event.preventDefault()
    if (!event.repeat) restart()
  })
  randomizeButton.addEventListener('click', () => machinePlayer.randomize().catch(showError))
  openFileButton.addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    // So that the same file can be chosen again.
    fileInput.value = ''
    if (file) loadFile(file)
  })
  // Before anything else that Escape does, which then takes a second press.
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.isComposing || audioPreview.id === '') return
      event.preventDefault()
      event.stopPropagation()
      audioPreview.stop()
    },
    { capture: true },
  )
  setUpFileDrop({ target: testSourceSection, editor: codeContainer, onDrop: loadFile })
  unmuteButton.addEventListener('click', () => engine?.unmute())
  resetParamsButton.addEventListener('click', resetParams)
  codeViewButton.addEventListener('click', () => {
    if (graphId !== null) openLastCode().catch(showError)
  })
  patcherViewButton.addEventListener('click', () => openGraphView(false).catch(showError))
  performViewButton.addEventListener('click', () => openGraphView(true).catch(showError))
  chooseControlsButton.addEventListener('click', () => setChoosing(!isChoosing))
  tidyUpButton.addEventListener('click', patcher.tidyUp)
  randomizePatchButton.addEventListener('click', () => {
    patcher.randomizeAll()
    performer.update()
  })
  for (const button of [undoButton, redoButton]) {
    button.addEventListener('click', ({ detail }) => {
      recall(button === undoButton)
      // The canvas has the focus now, for the keys. Somebody who pressed the button with a key goes on there.
      if (detail === 0 && !button.disabled) button.focus()
    })
  }
  graphCodeButton.addEventListener('click', () => (machineEditing.isOpen ? leaveMachine() : showGraphCode(!isGraphCodeShown)))
  patchName.addEventListener('dblclick', startRenaming)
  useCopyButton.addEventListener('click', () => {
    machineEditing.useCopy()
    showMachine()
  })
  copyGraphButton.addEventListener('click', () => copyGraph().catch(showError))
  compileButton.addEventListener('click', () => compileCode().catch(showError))
  compileWhileTypingBox.addEventListener('change', updateCompileWhileTyping)
  volumeSlider.addEventListener('input', updateVolume)
  tempoSlider.addEventListener('input', () => {
    updateTransport()
    // Until then, the file goes on as it is.
    if (isSynced) stretchLater()
    saveForTab('tempo', tempoSlider.value)
  })
  for (const control of [sourceSelect, frequencySlider, levelSlider]) {
    control.addEventListener('input', updateTestSource)
  }

  lengthSelect.append(...loopLengths.map((beats) => new Option(beats === 1 ? '1 beat' : `${beats} beats`, String(beats))))
  for (const control of [stretchSlider, grainSlider, lengthSelect]) control.addEventListener('input', stretchLater)
  syncButton.addEventListener('click', toggleSync)

  const savedTempo = loadForTab('tempo')
  if (savedTempo !== null) tempoSlider.value = savedTempo
  for (const slider of [volumeSlider, tempoSlider, frequencySlider, levelSlider, stretchSlider, grainSlider]) setUpKnob(slider)
  compileWhileTypingBox.checked = load('compileWhileTyping') !== 'false'
  updateVolume()
  updateTransport()
  // Something to hear at once, and not always the same. A link can bring another source.
  sourceSelect.value = pickMachine()
  const filePage: Page = { tab: fileTab, content: fileControls }
  const synthesisPage: Page = { tab: synthesisTab, content: synthesisControls }
  const selectSource = setUpTabs(sourceTabs, [synthesisPage, filePage], updateTestSource)
  window.addEventListener('storage', ({ storageArea, key }) => {
    if (storageArea === getStorage()) followStorage(key)
  })
  window.addEventListener('pageshow', ({ persisted }) => {
    // A page that comes back from the history missed what other tabs did.
    if (persisted) followStorage(null)
  })
  findLoss = () => {
    if (recorder.isRecording) return 'recording'
    return [...libraries, graphs, audioLibrary].some(({ hasUnsaved }) => hasUnsaved) ? 'changes' : null
  }
  window.addEventListener('beforeunload', (event) => {
    if (findLoss()) event.preventDefault()
  })
  // For a link that is followed while the page is open. The docs take care of theirs.
  window.addEventListener('hashchange', () => openLink().catch(showError))
  // Also with a link, since it brings over what is from before there were several patches.
  const isFirstVisit = patches.ensurePatch(initialCode, load('code'))
  if (!(await openLink())) {
    const status = linkStatus.textContent
    // What is opened first is what the patcher goes back to.
    const graph = loadForTab('open.patcher') === 'true' ? graphs.get(loadForTab('currentGraph')) : undefined
    await openLast()
    if (graph) await openGraph(graph.id)
    else if (isFirstVisit) await openPatcher()
    // Opening another patch hides why the link does not work.
    if (status) showLinkStatus(status, true)
  }
  patchPanel.showCurrent()
  // Everything else works without audio.
  const audioProblem = findAudioProblem()
  if (audioProblem) errorMessage.textContent = audioProblem
  else enableDsp(true)
  compileButton.disabled = false
}

main().catch(showError)
// By itself, so that a new version can also replace one that does not start.
setUpOffline({
  status: document.querySelector<HTMLElement>('#update-status')!,
  updateButton: document.querySelector<HTMLButtonElement>('#update-button')!,
  findLoss: () => findLoss(),
})
