import type { Libs } from '../compiler/compile'
import { initialCode, initialLibCode } from './initial-code'
import { inlineLibs } from './inline-libs'
import { exportAll, exportPatch, importFile, type PatchFile } from './patch-files'
import { addImport, describeImport, describeSkipped, type Added } from './patch-import'
import type { PatchLibrary, SavedPatch } from './patch-library'
import { setUpPatchList, type PatchList, type PatchListOptions } from './patch-list'
import { load, save } from './storage'
import { setUpTabs, type Page } from './tabs'

export interface PatchPanelOptions {
  patches: PatchLibrary
  libs: PatchLibrary
  /** The id of the patch or lib in the editor. */
  getCurrentId: () => string
  /** Called to put a patch or a lib into the editor. */
  onOpen: (library: PatchLibrary, id: string) => void
  /** Called after every other change to a library. */
  onChange: (library: PatchLibrary) => void
  /** Called after the lib in the editor was deleted, if no other is left. */
  onLastLibDeleted: () => void
}

/** A tab of the panel. */
interface PatchPage extends Page {
  library: PatchLibrary
  list: PatchList
}

export interface PatchPanel {
  /** Shows the current state of both libraries. */
  update: () => void
  /** Switches to the tab with what is in the editor. */
  showCurrent: () => void
  /** Adds a patch and opens it. If the name is taken, it gets the next free one like it. */
  openNew: (name: string, code: string) => void
}

/** Makes the panel with the lists of patches and libs work. */
export function setUpPatchPanel(
  module: HTMLElement,
  { patches, libs, getCurrentId, onOpen, onChange, onLastLibDeleted }: PatchPanelOptions,
): PatchPanel {
  const toggle = module.querySelector<HTMLButtonElement>('#patches-toggle')!
  const panel = module.querySelector<HTMLElement>('#patches')!
  const importButton = panel.querySelector<HTMLButtonElement>('#import-patches')!
  const importInput = panel.querySelector<HTMLInputElement>('#import-files')!
  const exportAllButton = panel.querySelector<HTMLButtonElement>('#export-all')!
  const patchPage = createPage(patches, 'patch', {
    initialCode,
    onExport: exportWithLibs,
  })
  const libPage = createPage(libs, 'lib', {
    initialCode: initialLibCode,
    standardMenu: module.querySelector<HTMLElement>('#standard-lib-menu')!,
    onEmpty: onLastLibDeleted,
  })
  const pages = [patchPage, libPage]
  const select = setUpTabs(panel.querySelector<HTMLElement>('#patches-tabs')!, pages)

  function createPage(
    library: PatchLibrary,
    name: string,
    options: Pick<PatchListOptions, 'initialCode' | 'standardMenu' | 'onExport' | 'onEmpty'>,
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

  /** The standard libs are everywhere, so only the user's own have to be in the file. */
  function exportWithLibs(patch: SavedPatch): void {
    const { code, problem } = inlineLibs(patch.code, getCodeByName(libs.list()), getCodeByName(libs.standard))
    downloadFile(exportPatch({ ...patch, code }), 'text/plain')
    if (problem) patchPage.list.showMessage(`Exported without the libs, because ${problem}`)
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
    const added: Added = { patches: [], libs: [] }
    const problems: string[] = []
    for (const file of files) {
      try {
        const content = importFile({ name: file.name, text: await file.text() })
        const { patches: addedPatches, libs: addedLibs } = addImport(content, patches, libs)
        added.patches.push(...addedPatches)
        added.libs.push(...addedLibs)
        const skipped = describeSkipped(content, file.name)
        if (skipped) problems.push(skipped)
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error))
      }
    }
    if (added.libs.length > 0) onChange(libs)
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
  exportAllButton.addEventListener('click', () => downloadFile(exportAll(patches.list(), libs.list(), new Date()), 'application/json'))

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

function getCodeByName(libs: readonly SavedPatch[]): Libs {
  return new Map(libs.map(({ name, code }) => [name, code]))
}

function downloadFile({ name, text }: PatchFile, type: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
