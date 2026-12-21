import { exportAll, exportPatch, importFile, type PatchFile } from './patch-files'
import type { PatchLibrary, SavedPatch } from './patch-library'
import { setUpPatchList } from './patch-list'
import { load, save } from './storage'

export interface PatchPanelOptions {
  library: PatchLibrary
  /** The id of the patch in the editor. */
  getCurrentId: () => string
  /** Called to put a patch into the editor. */
  onOpen: (id: string) => void
  /** Called after every other change to the library. */
  onChange: () => void
}

export interface PatchPanel {
  /** Shows the current state of the library. */
  update: () => void
  /** Adds a patch to the library and opens it. If the name is taken, it gets the next free one like it. */
  openNew: (name: string, code: string) => void
}

/** Makes the panel with the list of patches work. */
export function setUpPatchPanel(
  module: HTMLElement,
  { library, getCurrentId, onOpen, onChange }: PatchPanelOptions,
): PatchPanel {
  const toggle = module.querySelector<HTMLButtonElement>('#patches-toggle')!
  const panel = module.querySelector<HTMLElement>('#patches')!
  const importButton = panel.querySelector<HTMLButtonElement>('#import-patches')!
  const importInput = panel.querySelector<HTMLInputElement>('#import-files')!
  const exportAllButton = panel.querySelector<HTMLButtonElement>('#export-all')!
  const list = setUpPatchList(panel, {
    library,
    menu: module.querySelector<HTMLElement>('#patch-menu')!,
    getCurrentId,
    onOpen,
    onChange,
    onExport: (patch) => downloadFile(exportPatch(patch), 'text/plain'),
    onLeave: closeOverlay,
  })

  /** In a small window, the panel lies over the code. */
  const isOverlay = () => getComputedStyle(panel).position === 'absolute'

  function show(isOpen: boolean): void {
    panel.hidden = !isOpen
    toggle.ariaExpanded = String(isOpen)
    if (isOpen) list.reveal(getCurrentId())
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
    const imported: SavedPatch[] = []
    const problems: string[] = []
    for (const file of files) {
      try {
        const { patches, skipped } = importFile({ name: file.name, text: await file.text() })
        for (const patch of patches) imported.push(library.create(patch.name, patch))
        if (skipped > 0) problems.push(`${skipped} of the patches in "${file.name}" could not be read`)
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error))
      }
    }
    // Only a single one is surely meant to be played.
    const [first] = imported
    if (first && imported.length === 1) onOpen(first.id)
    else onChange()
    if (first) list.reveal(first.id)
    const summary = imported.length === 1 ? `Imported "${first!.name}"` : `Imported ${imported.length} patches`
    list.showMessage([...(first || problems.length === 0 ? [summary] : []), ...problems].join('. '))
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden !== false))
  importButton.addEventListener('click', () => importInput.click())
  importInput.addEventListener('change', () => {
    const files = Array.from(importInput.files ?? [])
    // So that the same file can be chosen again.
    importInput.value = ''
    if (files.length > 0) importFiles(files).catch((error) => list.showMessage(String(error)))
  })
  exportAllButton.addEventListener('click', () => downloadFile(exportAll(library.list(), new Date()), 'application/json'))

  panel.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') closeOverlay()
  })
  module.querySelector('#code')!.addEventListener('focusin', closeOverlay)

  // Over the code, it would be in the way at the start.
  show(load('open.patches') === 'true')
  if (isOverlay()) show(false)
  return { update: list.update, openNew: list.openNew }
}

function downloadFile({ name, text }: PatchFile, type: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
