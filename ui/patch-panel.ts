import type { Machines } from '../compiler/compile'
import { initialLibCode, initialMachineCode, newPatchCode } from './initial-code'
import { inlineLibs } from './inline-libs'
import { findMachineUses } from './lib-uses'
import { exportAll, exportPatch, importFile, type PatchFile } from './patch-files'
import { addImport, describeImport, describeSkipped, type Added } from './patch-import'
import type { ParamValuesByName } from './param-values'
import type { PatchContent, PatchLibrary, SavedPatch } from './patch-library'
import { checkLinkLength, fileSource, formatPatchLink, type LinkSource } from './patch-link'
import { setUpPatchList, type PatchList, type PatchListOptions } from './patch-list'
import { load, save } from './storage'
import { setUpTabs, type Page } from './tabs'

export interface PatchPanelOptions {
  patches: PatchLibrary
  machines: PatchLibrary
  libs: PatchLibrary
  /** The id of what is in the editor. */
  getCurrentId: () => string
  /** The test source, for a link to a patch. */
  getSource: () => LinkSource
  /** In bpm, for a link too. */
  getTempo: () => number
  /** The values that the params of the standard machine with this id have now, which are not saved. Undefined if it does not play. */
  getStandardValues: (id: string) => ParamValuesByName | undefined
  /** Called to put a patch, a machine or a lib into the editor. */
  onOpen: (library: PatchLibrary, id: string) => void
  /** Called after something was moved to another library, with its id, which stays the same. */
  onMove: (library: PatchLibrary, id: string) => void
  /** Called after every other change to a library. */
  onChange: (library: PatchLibrary) => void
  /** Called after the machine or the lib in the editor was deleted, if no other is left. */
  onLastDeleted: () => void
}

/** A tab of the panel. */
interface PatchPage extends Page {
  library: PatchLibrary
  list: PatchList
}

export interface PatchPanel {
  /** Shows the current state of all libraries. */
  update: () => void
  /** Switches to the tab with what is in the editor. */
  showCurrent: () => void
  /** Adds a patch and opens it. If the name is taken, it gets the next free one like it. */
  openNew: (name: string, code: string) => void
}

/** Makes the panel with the lists of patches, machines and libs work. */
export function setUpPatchPanel(
  module: HTMLElement,
  { patches, machines, libs, getCurrentId, getSource, getTempo, getStandardValues, onOpen, onMove, onChange, onLastDeleted }: PatchPanelOptions,
): PatchPanel {
  const toggle = module.querySelector<HTMLButtonElement>('#patches-toggle')!
  const panel = module.querySelector<HTMLElement>('#patches')!
  const importButton = panel.querySelector<HTMLButtonElement>('#import-patches')!
  const importInput = panel.querySelector<HTMLInputElement>('#import-files')!
  const exportAllButton = panel.querySelector<HTMLButtonElement>('#export-all')!
  const standardMenu = module.querySelector<HTMLElement>('#standard-menu')!
  const patchPage = createPage(patches, 'patch', {
    initialCode: newPatchCode,
    onExport: exportWithLibs,
    onCopyLink: (patch) => void copyLink(patch),
    onMove: (id) => move(id, patchPage, machinePage),
  })
  const machinePage = createPage(machines, 'machine', {
    initialCode: initialMachineCode,
    standardMenu,
    getValues: (id) => (machines.isStandard(id) ? getStandardValues(id) : undefined),
    onMove: (id) => move(id, machinePage, patchPage),
    onEmpty: onLastDeleted,
  })
  const libPage = createPage(libs, 'lib', {
    initialCode: initialLibCode,
    standardMenu,
    onEmpty: onLastDeleted,
  })
  const pages = [patchPage, machinePage, libPage]
  const select = setUpTabs(panel.querySelector<HTMLElement>('#patches-tabs')!, pages)

  function createPage(
    library: PatchLibrary,
    name: string,
    options: Pick<PatchListOptions, 'initialCode' | 'standardMenu' | 'getValues' | 'onExport' | 'onCopyLink' | 'onMove' | 'onEmpty'>,
  ): PatchPage {
    const content = panel.querySelector<HTMLElement>(`#${name}-page`)!
    const list = setUpPatchList(content, {
      library,
      menu: module.querySelector<HTMLElement>(`#${name}-menu`)!,
      getCurrentId,
      onOpen: (id) => onOpen(library, id),
      onChange: () => onChange(library),
      onLeave: closeOverlay,
      ...options,
    })
    return { library, tab: panel.querySelector<HTMLElement>(`#${name}-tab`)!, content, list }
  }

  /** Shows the other list only if what is in the editor went there, so that several can be moved in a row. */
  function move(id: string, from: PatchPage, to: PatchPage): void {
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

  /** The standard libs and machines are everywhere, so only the user's own have to go along with a patch. */
  const addLibs = ({ code }: PatchContent) => inlineLibs(code, getCodeByName(libs.list()), getCodeByName(libs.standard), getStandardMachines())

  /** The standard machines, without those that one of the user with the same name counts instead of. */
  function getStandardMachines(): Machines {
    const own = getCodeByName(machines.list())
    return getCodeByName(machines.standard.filter(({ name }) => !own.has(name)))
  }

  /** Whether a patch uses machines of the user. A file or a link does not have them yet. */
  function usesOwnMachines({ code }: PatchContent): boolean {
    const own = getCodeByName(machines.list())
    return findMachineUses(code).some(({ name }) => own.has(name))
  }

  function exportWithLibs(patch: SavedPatch): void {
    const { code, problem } = addLibs(patch)
    downloadFile(exportPatch({ ...patch, code }), 'text/plain')
    const sentences: string[] = []
    if (problem) sentences.push(`Exported without the libs, because ${problem}`)
    if (usesOwnMachines(patch)) sentences.push('The file does not contain the machines that the patch uses')
    if (sentences.length > 0) patchPage.list.showMessage(sentences.join('. '))
  }

  async function copyLink(patch: SavedPatch): Promise<void> {
    const { code, problem } = addLibs(patch)
    const source = getSource()
    const link = formatPatchLink(location.href, patch.name, { code, params: patch.params }, source, getTempo())
    const lengthCheck = checkLinkLength(link)
    if (lengthCheck && !lengthCheck.canOpen) return patchPage.list.showMessage(lengthCheck.problem)
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      return patchPage.list.showMessage('The browser did not allow the page to copy the link')
    }
    const sentences = [`Copied a link to "${patch.name}"`]
    if (problem) sentences.push(`It is without the libs, because ${problem}`)
    if (usesOwnMachines(patch)) sentences.push('It does not contain the machines that the patch uses')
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
    const added: Added = { patches: [], machines: [], libs: [] }
    const problems: string[] = []
    for (const file of files) {
      try {
        const content = importFile({ name: file.name, text: await file.text() })
        const addedByFile = addImport(content, { patches, machines, libs })
        added.patches.push(...addedByFile.patches)
        added.machines.push(...addedByFile.machines)
        added.libs.push(...addedByFile.libs)
        const skipped = describeSkipped(content, file.name)
        if (skipped) problems.push(skipped)
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error))
      }
    }
    if (added.libs.length > 0) onChange(libs)
    if (added.machines.length > 0) onChange(machines)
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
    downloadFile(exportAll(patches.list(), machines.list(), libs.list(), new Date()), 'application/json')
  })

  panel.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') closeOverlay()
  })
  module.querySelector('#code')!.addEventListener('focusin', closeOverlay)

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
      patchPage.list.openNew(name, code)
    },
  }
}

function getCodeByName(patches: readonly SavedPatch[]): ReadonlyMap<string, string> {
  return new Map(patches.map(({ name, code }) => [name, code]))
}

function downloadFile({ name, text }: PatchFile, type: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
