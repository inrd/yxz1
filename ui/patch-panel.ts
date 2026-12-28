import { initialGraph, type GraphLibrary } from './graph-library'
import { initialLibCode, initialMachineCode, newPatchCode } from './initial-code'
import { findMachines } from './machine-groups'
import { bundlePatch } from './patch-bundle'
import { exportAll, exportPatch, importFile, type PatchFile } from './patch-files'
import { addImport, describeImport, describeSkipped, type Added } from './patch-import'
import type { ParamValuesByName } from './param-values'
import type { PatchContent, PatchLibrary, SavedPatch } from './patch-library'
import { checkLinkLength, fileSource, formatPatchLink, type LinkSource } from './patch-link'
import { setUpPatchList, type PatchList, type PatchListOptions } from './patch-list'
import type { SavedLibrary } from './saved-library'
import { load, save } from './storage'
import { setUpTabs, type Page } from './tabs'

export interface PatchPanelOptions {
  patches: PatchLibrary
  machines: PatchLibrary
  libs: PatchLibrary
  graphs: GraphLibrary
  /** The id of what is in the editor, or of the graph in its place. */
  getCurrentId: () => string
  /** The test source, for a link to a patch. */
  getSource: () => LinkSource
  /** In bpm, for a link too. */
  getTempo: () => number
  /** The values that the params of the standard machine with this id have now, which are not saved. Undefined if it does not play. */
  getStandardValues: (id: string) => ParamValuesByName | undefined
  /** Called to put a patch, a machine or a lib into the editor, or a graph in its place. */
  onOpen: (library: PatchLibrary | GraphLibrary, id: string) => void
  /** Called when a machine is dragged out of the list, with its name. */
  onDragMachine: (name: string, event: PointerEvent) => void
  /** Called after something was moved to another library, with its id, which stays the same. */
  onMove: (library: PatchLibrary, id: string) => void
  /** Called to give something another name. Returns what is wrong with it, or null. */
  onRename: (library: PatchLibrary | GraphLibrary, id: string, name: string) => string | null
  /** Called after every other change to a library, and also after a new name. */
  onChange: (library: PatchLibrary | GraphLibrary) => void
  /** Called after the machine, the lib or the graph that is open was deleted, if no other is left. */
  onLastDeleted: () => void
}

/** A tab of the panel. */
interface PatchPage<Library, Content extends object> extends Page {
  library: Library
  list: PatchList<Content>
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

/** Makes the panel with the lists of patches, machines, libs and graphs work. */
export function setUpPatchPanel(
  module: HTMLElement,
  { patches, machines, libs, graphs, getCurrentId, getSource, getTempo, getStandardValues, onOpen, onDragMachine, onMove, onRename, onChange, onLastDeleted }: PatchPanelOptions,
): PatchPanel {
  const toggle = module.querySelector<HTMLButtonElement>('#patches-toggle')!
  const panel = module.querySelector<HTMLElement>('#patches')!
  const importButton = panel.querySelector<HTMLButtonElement>('#import-patches')!
  const importInput = panel.querySelector<HTMLInputElement>('#import-files')!
  const exportAllButton = panel.querySelector<HTMLButtonElement>('#export-all')!
  const standardMenu = module.querySelector<HTMLElement>('#standard-menu')!
  const patchPage: CodePage = createPage(patches, 'patch', {
    initialContent: createContent(newPatchCode),
    onExport: exportSingle,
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
    onDrag: (id, event) => onDragMachine(machines.get(id)!.name, event),
    onEmpty: onLastDeleted,
  })
  const libPage = createPage(libs, 'lib', {
    initialContent: createContent(initialLibCode),
    standardMenu,
    onEmpty: onLastDeleted,
  })
  const graphPage = createPage(graphs, 'graph', {
    initialContent: { graph: initialGraph },
    onEmpty: onLastDeleted,
  })
  const pages = [patchPage, machinePage, libPage, graphPage]
  const select = setUpTabs(panel.querySelector<HTMLElement>('#patches-tabs')!, pages)

  function createPage<Library extends (PatchLibrary | GraphLibrary) & SavedLibrary<Content>, Content extends object>(
    library: Library,
    name: string,
    options: Pick<PatchListOptions<Content>, 'initialContent' | 'standardMenu' | 'findGroups' | 'getContent' | 'onExport' | 'onCopyLink' | 'onMove' | 'onDrag' | 'onEmpty'>,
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
    return { library, tab: panel.querySelector<HTMLElement>(`#${name}-tab`)!, content, list }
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

  function exportSingle(patch: SavedPatch): void {
    const { content, sources, problem } = bundlePatch(patch, machines, libs)
    downloadFile(exportPatch({ ...patch, ...content }, sources), 'text/plain')
    if (problem) patchPage.list.showMessage(`Exported "${patch.name}". ${problem}`)
  }

  async function copyLink(patch: SavedPatch): Promise<void> {
    const { content, sources, problem } = bundlePatch(patch, machines, libs)
    const source = getSource()
    const link = formatPatchLink(location.href, patch.name, content, source, getTempo(), sources)
    const lengthCheck = checkLinkLength(link)
    if (lengthCheck && !lengthCheck.canOpen) return patchPage.list.showMessage(lengthCheck.problem)
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      return patchPage.list.showMessage('The browser did not allow the page to copy the link')
    }
    const sentences = [`Copied a link to "${patch.name}"`]
    if (problem) sentences.push(problem)
    if (source.name === fileSource) sentences.push('The audio file is not part of it')
    if (lengthCheck) sentences.push(lengthCheck.problem)
    patchPage.list.showMessage(sentences.join('. '))
  }

  function showCurrent(): void {
    const id = getCurrentId()
    const page = pages.find(({ library }) => library.get(id))
    if (!page) return
    select(page)
    page.list.reveal(id)
  }

  /** In a small window, the panel lies over the code. */
  const isOverlay = () => getComputedStyle(panel).position === 'absolute'

  function show(isOpen: boolean): void {
    panel.hidden = !isOpen
    toggle.ariaExpanded = String(isOpen)
    if (isOpen) showCurrent()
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
    if (hadFocus) toggle.focus()
  }

  async function importFiles(files: readonly File[]): Promise<void> {
    const added: Added = { patches: [], machines: [], libs: [], graphs: [] }
    const problems: string[] = []
    for (const file of files) {
      try {
        const content = importFile({ name: file.name, text: await file.text() })
        const addedByFile = addImport(content, { patches, machines, libs, graphs })
        added.patches.push(...addedByFile.patches)
        added.machines.push(...addedByFile.machines)
        added.libs.push(...addedByFile.libs)
        added.graphs.push(...addedByFile.graphs)
        const skipped = describeSkipped(content, file.name)
        if (skipped) problems.push(skipped)
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error))
      }
    }
    if (added.libs.length > 0) onChange(libs)
    if (added.machines.length > 0) onChange(machines)
    if (added.graphs.length > 0) onChange(graphs)
    // Only a single one is surely meant to be played.
    const [first] = added.patches
    if (first && added.patches.length === 1) onOpen(patches, first.id)
    else onChange(patches)
    if (first) patchPage.list.reveal(first.id)
    patchPage.list.showMessage(describeImport(added, problems))
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden !== false))
  importButton.addEventListener('click', () => importInput.click())
  importInput.addEventListener('change', () => {
    const files = Array.from(importInput.files ?? [])
    // So that the same file can be chosen again.
    importInput.value = ''
    if (files.length > 0) importFiles(files).catch((error) => patchPage.list.showMessage(String(error)))
  })
  exportAllButton.addEventListener('click', () => {
    downloadFile(exportAll({ patches: patches.list(), machines: machines.list(), libs: libs.list(), graphs: graphs.list() }, new Date()), 'application/json')
  })

  panel.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') closeOverlay()
  })
  for (const id of ['#code', '#patcher']) module.querySelector(id)!.addEventListener('focusin', closeOverlay)

  // Over the code, it would be in the way at the start.
  show(load('open.patches') === 'true')
  if (isOverlay()) show(false)
  return {
    update() {
      for (const { list } of pages) list.update()
    },
    showCurrent,
    openNew(name, code) {
      select(patchPage)
      patchPage.list.openNew(name, createContent(code))
    },
  }
}

const createContent = (code: string): PatchContent => ({ code, params: new Map() })

function downloadFile({ name, text }: PatchFile, type: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
