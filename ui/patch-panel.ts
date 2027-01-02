import { dragAudio } from './audio-drag'
import type { AudioContent, AudioLibrary } from './audio-library'
import { download } from './download'
import { initialGraph, type GraphContent, type GraphLibrary, type SavedGraph } from './graph-library'
import { initialLibCode, initialMachineCode, newPatchCode } from './initial-code'
import { findMachines } from './machine-groups'
import { readSummary } from './machine-info'
import { formatGraphLink } from './graph-link'
import { setUpAudioDrop } from './file-drop'
import { exportArchive, isArchive, readArchive, type ArchiveAudio } from './patch-archive'
import { bundleGraph, bundlePatch, describeAudio, listAudio, listGraphValues } from './patch-bundle'
import { exportAll, exportGraph, exportPatch, importFile, type PatchFile } from './patch-files'
import { addImport, describeImport, describeIncomplete, describeMissingMachines, describeSkipped, type Added } from './patch-import'
import type { ParamValuesByName } from './param-values'
import type { PatchContent, PatchLibrary, SavedPatch } from './patch-library'
import { checkLinkLength, fileSource, formatPatchLink, type LinkSource } from './patch-link'
import { setUpMenu, setUpPatchList, type PatchList, type PatchListOptions } from './patch-list'
import type { SavedLibrary } from './saved-library'
import { load, save } from './storage'
import { setUpTabs, type Page } from './tabs'

export interface PatchPanelOptions {
  patches: PatchLibrary
  machines: PatchLibrary
  libs: PatchLibrary
  graphs: GraphLibrary
  audio: AudioLibrary
  /** The id of the audio file that feeds the patch, or an empty text. */
  getPlayingAudioId: () => string
  /** The id of what is in the editor, or of the graph in its place. */
  getCurrentId: () => string
  /** Whether a graph is open, and not code. */
  isPatching: () => boolean
  /** The test source, for a link. */
  getSource: () => LinkSource
  /** In bpm, for a link too. */
  getTempo: () => number
  /** The values that the params of the standard machine with this id have now, which are not saved. Undefined if it does not play. */
  getStandardValues: (id: string) => ParamValuesByName | undefined
  /** Called to put a patch, a machine or a lib into the editor, or a graph in its place. */
  onOpen: (library: PatchLibrary | GraphLibrary, id: string) => void
  /** Called to feed the patch with an audio file. */
  onPlayAudio: (id: string) => void
  /** Called to let the user hear an audio file, or to stop that. Resolves to false if it is not here. */
  onPreviewAudio: (id: string) => Promise<boolean>
  /** Called when the audio files are in sight, also if they were before. */
  onShowAudio: () => void
  /** Called when the audio files are out of sight. */
  onLeaveAudio: () => void
  /** The id of the audio file that the user listens to, or an empty text. */
  getPreviewedId: () => string
  /** How much of that was heard, from 0 to 1. */
  getPreviewProgress: () => number
  /** Called to keep files. Resolves to what is wrong with them, with a sentence for each problem, and the ids of the others. */
  onAddAudio: (files: readonly File[]) => Promise<{ ids: string[]; problems: string[] }>
  /** An audio file as it was added, by its id. Resolves to null if it is not here. */
  readAudio: (id: string) => Promise<File | null>
  /** Called to save an audio file to the downloads. */
  onDownloadAudio: (id: string) => void
  /** Called after an audio file was deleted, brought back or renamed. */
  onAudioChange: () => void
  /** Called when a machine is dragged out of the list, with its name. */
  onDragMachine: (name: string, event: PointerEvent) => void
  /** Called to show what the docs say about a machine or a standard lib. */
  onHelp: (library: PatchLibrary, name: string) => void
  /** Called after something was moved to another library, with its id, which stays the same. */
  onMove: (library: PatchLibrary, id: string) => void
  /** Called to give something another name. Returns what is wrong with it, or null. */
  onRename: (library: PatchLibrary | GraphLibrary, id: string, name: string) => string | null
  /** Called after every other change to a library, and also after a new name. */
  onChange: (library: PatchLibrary | GraphLibrary) => void
  /** Called after the machine or the lib that is open was deleted, if no other is left. */
  onLastDeleted: () => void
}

/** A tab of the panel. */
interface PatchPage<Library, Content extends object> extends Page {
  library: Library
  list: PatchList<Content>
}

type Messages = Pick<PatchList<object>, 'showMessage'>

/** A patch or a graph on its way to the downloads. */
interface Export {
  file: PatchFile
  type: string
  name: string
  /** The values of all params in it, which tell the audio files that it needs. */
  values: readonly ParamValuesByName[]
  /** What else is missing in it, as a sentence without a period, or null. */
  problem: string | null
}

type CodePage = PatchPage<PatchLibrary, PatchContent>

export interface PatchPanel {
  /** Shows the current state of all libraries. */
  update: () => void
  /** Switches to the tab with what is in the editor. */
  showCurrent: () => void
  /** Adds a patch and opens it. If the name is taken, it gets the next free one like it. */
  openNew: (name: string, code: string) => void
}

/** Makes the panel with the lists of patches, machines, libs, graphs and audio files work. */
export function setUpPatchPanel(
  module: HTMLElement,
  { patches, machines, libs, graphs, audio, getPlayingAudioId, getCurrentId, isPatching, getSource, getTempo, getStandardValues, onOpen, onPlayAudio, onPreviewAudio, onShowAudio, onLeaveAudio, getPreviewedId, getPreviewProgress, onAddAudio, readAudio, onDownloadAudio, onAudioChange, onDragMachine, onHelp, onMove, onRename, onChange, onLastDeleted }: PatchPanelOptions,
): PatchPanel {
  const panel = module.querySelector<HTMLElement>('#patches')!
  /** One in the tab of the patches, and one in that of the graphs, as with those to export all. */
  const importButtons = panel.querySelectorAll<HTMLButtonElement>('.import-files')
  const importInput = panel.querySelector<HTMLInputElement>('#import-files')!
  const exportAllButtons = panel.querySelectorAll<HTMLButtonElement>('.export-all')
  const exportMenu = module.querySelector<HTMLElement>('#export-menu')!
  const standardMenu = module.querySelector<HTMLElement>('#standard-menu')!
  const patchPage: CodePage = createPage(patches, 'patch', {
    initialContent: createContent(newPatchCode),
    onExport: (patch) => exportFile(patchPage.list, preparePatch(patch)),
    onExportAudio: (patch) => exportWithAudio(patchPage.list, preparePatch(patch)),
    hasAudio: (patch) => listAudio(preparePatch(patch).values).length > 0,
    onCopyLink: (patch) => void copyLink(patch),
    onMove: (id) => move(id, patchPage, machinePage),
  })
  const machinePage: CodePage = createPage(machines, 'machine', {
    initialContent: createContent(initialMachineCode),
    standardMenu,
    findGroups: (machines, text) => findMachines(machines, text).map(({ name, machines }) => ({ name, patches: machines })),
    getContent(id) {
      const params = machines.isStandard(id) ? getStandardValues(id) : undefined
      return params && { code: machines.get(id)!.code, params }
    },
    onMove: (id) => move(id, machinePage, patchPage),
    onHelp: ({ name }) => onHelp(machines, name),
    // A tooltip has no way to show code.
    describe: ({ code }) => readSummary(code).replaceAll('`', ''),
    onDrag: (id, event) => onDragMachine(machines.get(id)!.name, event),
    onEmpty: onLastDeleted,
  })
  const libPage = createPage(libs, 'lib', {
    initialContent: createContent(initialLibCode),
    standardMenu,
    onHelp: ({ id, name }) => libs.isStandard(id) && onHelp(libs, name),
    onEmpty: onLastDeleted,
  })
  const graphPage = createPage(graphs, 'graph', {
    initialContent: { graph: initialGraph },
    onExport: (graph) => exportFile(graphPage.list, prepareGraph(graph)),
    onExportAudio: (graph) => exportWithAudio(graphPage.list, prepareGraph(graph)),
    hasAudio: (graph) => listAudio(prepareGraph(graph).values).length > 0,
    onCopyLink: (graph) => void copyGraphLink(graph),
  })
  const audioContent = panel.querySelector<HTMLElement>('#audio-page')!
  const audioInput = audioContent.querySelector<HTMLInputElement>('#add-audio')!
  const audioPage: PatchPage<AudioLibrary, AudioContent> = {
    library: audio,
    tab: module.querySelector<HTMLElement>('#audio-tab')!,
    content: audioContent,
    list: setUpPatchList<AudioContent>(audioContent, {
      library: audio,
      menu: module.querySelector<HTMLElement>('#audio-menu')!,
      initialContent: { extension: '', shape: '' },
      getCurrentId: getPlayingAudioId,
      onOpen: onPlayAudio,
      onRename: (id, name) => audio.rename(id, name),
      onChange: onAudioChange,
      onExport: ({ id }) => onDownloadAudio(id),
      onPreview: (id) => void previewAudio(id),
      getPreviewedId,
      getPreviewProgress,
      getShape: ({ shape }) => shape,
      onNew: () => audioInput.click(),
      onDrag: (id, event) => dragAudio(audio.get(id)!, event),
      onLeave: closeOverlay,
      outlivesDeletion: true,
    }),
  }
  /** Those with what can be in the editor. */
  const pages = [patchPage, machinePage, libPage, graphPage]
  const allPages = [...pages, audioPage]
  const select = setUpTabs(module.querySelector<HTMLElement>('#patches-tabs')!, allPages, markOpenTab, (_, wasSelected) => setOpen(panel.hidden !== false || !wasSelected))

  function createPage<Library extends (PatchLibrary | GraphLibrary) & SavedLibrary<Content>, Content extends object>(
    library: Library,
    name: string,
    options: Pick<PatchListOptions<Content>, 'initialContent' | 'standardMenu' | 'findGroups' | 'getContent' | 'onExport' | 'onExportAudio' | 'hasAudio' | 'onCopyLink' | 'onMove' | 'onHelp' | 'describe' | 'onDrag' | 'onEmpty'>,
  ): PatchPage<Library, Content> {
    const content = panel.querySelector<HTMLElement>(`#${name}-page`)!
    const list = setUpPatchList<Content>(content, {
      library,
      menu: module.querySelector<HTMLElement>(`#${name}-menu`)!,
      getCurrentId,
      onOpen: (id) => onOpen(library, id),
      onRename: (id, name) => onRename(library, id, name),
      onChange: () => onChange(library),
      onLeave: closeOverlay,
      ...options,
    })
    return { library, tab: module.querySelector<HTMLElement>(`#${name}-tab`)!, content, list }
  }

  /** Shows the other list only if what is in the editor went there, so that several can be moved in a row. */
  function move(id: string, from: CodePage, to: CodePage): void {
    const { name } = from.library.get(id)!
    const moved = from.library.moveTo(to.library, id)
    onMove(to.library, id)
    if (id === getCurrentId()) {
      select(to)
      to.list.focus(id)
    }
    const page = to.content.hidden ? from : to
    page.list.showMessage(`Moved "${name}" to the ${to.library.kind.plural}${moved.name === name ? '' : ` as "${moved.name}"`}`)
  }

  function preparePatch(patch: SavedPatch): Export {
    const { content, sources, problem } = bundlePatch(patch, machines, libs)
    const values = [content.params, ...sources.machines.map(({ params }) => params)]
    return { file: exportPatch({ ...patch, ...content }, sources), type: 'text/plain', name: patch.name, values, problem }
  }

  function prepareGraph(graph: SavedGraph): Export {
    const { sources, problem } = bundleGraph(graph.graph, machines, libs)
    const values = [...listGraphValues(graph.graph), ...sources.machines.map(({ params }) => params)]
    return { file: exportGraph(graph, sources), type: 'application/json', name: graph.name, values, problem }
  }

  /** Saves a patch or a graph to the downloads. Says so if something is missing in the file. */
  function exportFile({ showMessage }: Messages, { file, type, name, values, problem }: Export): void {
    downloadFile(file, type)
    const missing = [problem, describeAudio(values)].filter((problem) => problem !== null)
    if (missing.length > 0) showMessage([`Exported "${name}"`, ...missing].join('. '))
  }

  function exportWithAudio({ showMessage }: Messages, { file, name, values, problem }: Export): void {
    exportAudio(showMessage, file, `"${name}"`, listAudio(values).map(({ audio, name }) => ({ id: audio, name })), problem)
  }

  /** Saves a file to the downloads in a zip, together with audio files. */
  function exportAudio(showMessage: Messages['showMessage'], file: PatchFile, title: string, wanted: ReadonlyArray<{ id: string; name: string }>, problem: string | null): void {
    async function run(): Promise<void> {
      const read = await Promise.all(wanted.map(async ({ id }) => readAudio(id)))
      const found = read.filter((file) => file !== null)
      const { name, content } = await exportArchive(file, found, new Date())
      download(name, content)
      const missing = wanted.filter((_, i) => read[i] === null).map(({ name }) => `"${name}"`)
      const sentences = [`Exported ${title} with ${found.length} audio ${found.length === 1 ? 'file' : 'files'}`]
      if (problem) sentences.push(problem)
      if (missing.length > 0) sentences.push(`Without ${shorten(missing)}, because the browser does not have ${missing.length === 1 ? 'it' : 'them'}`)
      showMessage(sentences.join('. '))
    }
    showMessage(`Exporting ${title} with the audio files`)
    run().catch((error) => showMessage(describeError(error)))
  }

  function copyLink(patch: SavedPatch): Promise<void> {
    const { content, sources, problem } = bundlePatch(patch, machines, libs)
    const source = getSource()
    return copy(patchPage, patch.name, formatPatchLink(location.href, patch.name, content, source, getTempo(), sources), source, [problem, describeAudio([content.params, ...sources.machines.map(({ params }) => params)])])
  }

  function copyGraphLink({ name, graph }: SavedGraph): Promise<void> {
    const { sources, problem } = bundleGraph(graph, machines, libs)
    const source = getSource()
    return copy(graphPage, name, formatGraphLink(location.href, name, graph, source, getTempo(), sources), source, [problem, describeAudio([...listGraphValues(graph), ...sources.machines.map(({ params }) => params)])])
  }

  /** Puts a link into the clipboard. `problems` say what is missing in it, or are null. */
  async function copy({ library, list }: CodePage | PatchPage<GraphLibrary, GraphContent>, name: string, link: string, source: LinkSource, problems: readonly (string | null)[]): Promise<void> {
    const lengthCheck = checkLinkLength(link, library.kind.noun)
    if (lengthCheck && !lengthCheck.canOpen) return list.showMessage(lengthCheck.problem)
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      return list.showMessage('The browser did not allow the page to copy the link')
    }
    const sentences = [`Copied a link to "${name}"`]
    sentences.push(...problems.filter((problem) => problem !== null))
    if (source.name === fileSource) sentences.push('The audio file of the test source is not part of it')
    if (lengthCheck) sentences.push(lengthCheck.problem)
    list.showMessage(sentences.join('. '))
  }

  function showCurrent(): void {
    const id = getCurrentId()
    const page = pages.find(({ library }) => library.get(id))
    if (!page) return
    select(page)
    page.list.reveal(id)
  }

  /** Only those of use for what is open. If that hides the tab in sight, the one with what is open takes its place. */
  function showTabs(): void {
    const hidden: readonly Page[] = isPatching() ? [patchPage, libPage] : [graphPage]
    for (const page of allPages) page.tab.hidden = hidden.includes(page)
    if (hidden.some(({ content }) => !content.hidden)) showCurrent()
  }

  const findSelected = () => allPages.find(({ content }) => !content.hidden) ?? patchPage

  /** While the panel is closed, no tab looks as if it was open. */
  function markOpenTab(): void {
    for (const { tab, content } of allPages) tab.ariaExpanded = String(!panel.hidden && !content.hidden)
    if (audioPage.tab.ariaExpanded === 'true') onShowAudio()
    else onLeaveAudio()
  }

  /** In a small window, the panel lies over the code. */
  const isOverlay = () => getComputedStyle(panel).position === 'absolute'

  function show(isOpen: boolean): void {
    panel.hidden = !isOpen
    markOpenTab()
    if (!isOpen) return
    // A hidden list cannot scroll.
    const { library, list } = findSelected()
    const id = getCurrentId()
    if (library.get(id)) list.reveal(id)
  }

  function setOpen(isOpen: boolean): void {
    show(isOpen)
    // Over the code, it is only open for a moment, whatever it does in a larger window.
    if (!isOverlay()) save('open.patches', String(isOpen))
  }

  function closeOverlay(): void {
    if (panel.hidden || !isOverlay()) return
    const hadFocus = panel.contains(document.activeElement)
    show(false)
    if (hadFocus) findSelected().tab.focus()
  }

  /** In the tab that is in sight. */
  function showMessage(text: string): void {
    findSelected().list.showMessage(text)
  }

  /** Keeps the audio files of a zip, one after the other, so that they need not fit into the memory together. Returns how many are new. */
  async function importAudio(files: readonly ArchiveAudio[], problems: string[]): Promise<number> {
    const known = new Set(audio.list().map(({ id }) => id))
    const added = new Set<string>()
    const failed: string[] = []
    for (const { read } of files) {
      try {
        const result = await onAddAudio([await read()])
        for (const id of result.ids) if (!known.has(id)) added.add(id)
        failed.push(...result.problems)
      } catch (error) {
        failed.push(describeError(error))
      }
    }
    problems.push(...failed.slice(0, maxProblems))
    if (failed.length > maxProblems) problems.push(`There are ${failed.length - maxProblems} more problems with the audio files`)
    return added.size
  }

  async function importFiles(chosen: readonly File[]): Promise<void> {
    const added: Added = { patches: [], machines: [], libs: [], graphs: [] }
    const problems: string[] = []
    const files: PatchFile[] = []
    let audioCount = 0
    for (const file of chosen) {
      try {
        if (!isArchive(file.name)) {
          files.push({ name: file.name, text: await file.text() })
          continue
        }
        showMessage(`Importing "${file.name}"`)
        const archive = await readArchive(file)
        // First, so that a patch finds its files as soon as it is opened.
        audioCount += await importAudio(archive.audio, problems)
        files.push(...archive.files)
      } catch (error) {
        problems.push(describeError(error))
      }
    }
    for (const file of files) {
      try {
        const content = importFile(file)
        const addedByFile = addImport(content, { patches, machines, libs, graphs })
        added.patches.push(...addedByFile.patches)
        added.machines.push(...addedByFile.machines)
        added.libs.push(...addedByFile.libs)
        added.graphs.push(...addedByFile.graphs)
        problems.push(...[describeSkipped(content, file.name), describeIncomplete(content, file.name)].filter((problem) => problem !== null))
      } catch (error) {
        problems.push(describeError(error))
      }
    }
    if (added.libs.length > 0) onChange(libs)
    if (added.machines.length > 0) onChange(machines)
    if (added.graphs.length > 0) onChange(graphs)
    // Only a single one is surely meant to be played.
    const [first] = added.patches
    const [firstGraph] = added.graphs
    const missing = describeMissingMachines(added.graphs.map(({ graph }) => graph), machines)
    if (missing) problems.push(missing)
    const text = describeImport(added, problems, audioCount)
    if (firstGraph && !first && added.graphs.length === 1) {
      onOpen(graphs, firstGraph.id)
      select(graphPage)
      graphPage.list.reveal(firstGraph.id)
      return graphPage.list.showMessage(text)
    }
    if (first && added.patches.length === 1) onOpen(patches, first.id)
    else onChange(patches)
    // Several leave a graph open, and then there is no tab for them.
    if (first && !patchPage.tab.hidden) {
      select(patchPage)
      patchPage.list.reveal(first.id)
    }
    showMessage(text)
  }

  async function previewAudio(id: string): Promise<void> {
    const name = audio.get(id)?.name
    if (!(await onPreviewAudio(id))) audioPage.list.showMessage(`"${name}" cannot be played. If it is not in the storage of the browser any more, add it again`)
  }

  /** Keeps files and shows them in their tab, without playing them. */
  async function addAudio(files: readonly File[]): Promise<void> {
    const { ids, problems } = await onAddAudio(files)
    const [first] = ids
    if (first !== undefined) audioPage.list.reveal(first)
    const added = ids.length === 0 ? [] : [ids.length === 1 ? `Added "${audio.get(first!)?.name}"` : `Added ${ids.length} files`]
    audioPage.list.showMessage([...added, ...problems].join('. '))
  }

  audioInput.addEventListener('change', () => {
    const files = Array.from(audioInput.files ?? [])
    audioInput.value = ''
    if (files.length > 0) addAudio(files).catch((error) => audioPage.list.showMessage(String(error)))
  })
  setUpAudioDrop(audioContent, (files) => addAudio(files).catch((error) => audioPage.list.showMessage(String(error))))
  for (const button of importButtons) button.addEventListener('click', () => importInput.click())
  importInput.addEventListener('change', () => {
    const files = Array.from(importInput.files ?? [])
    // So that the same file can be chosen again.
    importInput.value = ''
    if (files.length > 0) importFiles(files).catch((error) => showMessage(String(error)))
  })
  const exportEverything = () => exportAll({ patches: patches.list(), machines: machines.list(), libs: libs.list(), graphs: graphs.list() }, new Date())
  for (const button of exportAllButtons) {
    button.addEventListener('click', () => {
      // Otherwise the button opens the menu.
      if (audio.list().length === 0) downloadFile(exportEverything(), 'application/json')
    })
  }
  setUpMenu(exportMenu, (action) => {
    if (action === 'export-audio') return exportAudio(showMessage, exportEverything(), 'all', audio.list(), null)
    downloadFile(exportEverything(), 'application/json')
    showMessage('Exported all but the audio files')
  })
  /** Without audio files, there is nothing to choose from. */
  function updateExportButtons(): void {
    for (const button of exportAllButtons) button.popoverTargetElement = audio.list().length > 0 ? exportMenu : null
  }
  updateExportButtons()

  panel.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') closeOverlay()
  })
  for (const id of ['#code', '#patcher', '#performer']) module.querySelector(id)!.addEventListener('focusin', closeOverlay)
  // What these show would stay below it.
  for (const id of ['#views', '#choose-controls']) module.querySelector(id)!.addEventListener('click', closeOverlay)

  showTabs()
  // Over the code, it would be in the way at the start.
  show(load('open.patches') === 'true')
  if (isOverlay()) show(false)
  return {
    update() {
      for (const { list } of allPages) list.update()
      updateExportButtons()
      showTabs()
    },
    showCurrent,
    openNew(name, code) {
      select(patchPage)
      patchPage.list.openNew(name, createContent(code))
    },
  }
}

/** How many names or problems a message lists. */
const maxProblems = 3

const shorten = (names: readonly string[]) => [...names.slice(0, maxProblems), ...(names.length > maxProblems ? [`${names.length - maxProblems} more`] : [])].join(', ')

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error))

const createContent = (code: string): PatchContent => ({ code, params: new Map() })

function downloadFile({ name, text }: PatchFile, type: string): void {
  download(name, new Blob([text], { type }))
}
