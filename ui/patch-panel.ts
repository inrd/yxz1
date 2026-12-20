import { initialCode } from './initial-code'
import { setUpNotice } from './notice'
import { exportAll, exportPatch, importFile, type PatchFile } from './patch-files'
import { defaultName, type PatchLibrary, type SavedPatch } from './patch-library'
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

interface Deletion {
  patch: SavedPatch
  wasCurrent: boolean
  /** Made because there has to be a patch. */
  substitute: SavedPatch | undefined
}

/** Makes the panel with the list of patches work. Returns a function that shows the current state of the library. */
export function setUpPatchPanel(
  module: HTMLElement,
  { library, getCurrentId, onOpen, onChange }: PatchPanelOptions,
): () => void {
  const toggle = module.querySelector<HTMLButtonElement>('#patches-toggle')!
  const panel = module.querySelector<HTMLElement>('#patches')!
  const newButton = panel.querySelector<HTMLButtonElement>('#new-patch')!
  const importButton = panel.querySelector<HTMLButtonElement>('#import-patches')!
  const importInput = panel.querySelector<HTMLInputElement>('#import-files')!
  const exportAllButton = panel.querySelector<HTMLButtonElement>('#export-all')!
  const list = panel.querySelector<HTMLElement>('#patch-list')!
  const undoButton = panel.querySelector<HTMLButtonElement>('#undo-delete')!
  const menu = module.querySelector<HTMLElement>('#patch-menu')!
  const message = setUpNotice(panel.querySelector<HTMLElement>('#patch-message')!)
  const undoNotice = setUpNotice(panel.querySelector<HTMLElement>('#undo-notice')!, () => (deletions = []))

  /** What the undo button brings back. */
  let deletions: Deletion[] = []
  /** The patch that the menu is for. */
  let menuId = ''
  /** The patch with a field in place of its name. */
  let renamedId: string | null = null
  /** What the list shows. */
  let shown = ''
  let shownId = ''

  /** In a small window, the panel lies over the code. */
  const isOverlay = () => getComputedStyle(panel).position === 'absolute'

  function show(isOpen: boolean): void {
    panel.hidden = !isOpen
    toggle.ariaExpanded = String(isOpen)
    if (isOpen) findRow(getCurrentId())?.scrollIntoView({ block: 'nearest' })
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

  const findRow = (id: string) => Array.from(list.children).find((row) => (row as HTMLElement).dataset.id === id)

  function focusName(id: string): void {
    setTabStop(id)
    findRow(id)?.querySelector<HTMLElement>('.patch-name')?.focus()
  }

  /** Only one row can be reached with Tab, and the arrow keys move to the others. */
  function setTabStop(id: string): void {
    for (const row of list.children) {
      const tabIndex = (row as HTMLElement).dataset.id === id ? 0 : -1
      for (const button of row.querySelectorAll('button')) button.tabIndex = tabIndex
    }
  }

  function update(): void {
    // The field would lose what is typed. The end of the renaming updates the list.
    if (renamedId !== null && library.get(renamedId)) return
    renamedId = null
    const currentId = getCurrentId()
    const patches = library.list()
    // Other tabs can save often, which must not close the menu.
    const next = JSON.stringify([currentId, ...patches.map(({ id, name }) => [id, name])])
    if (next === shown) return
    shown = next
    menu.hidePopover()
    const focused = list.contains(document.activeElement) ? document.activeElement : null
    const focusedId = focused?.closest('li')?.dataset.id
    list.replaceChildren(...patches.map(createRow))
    const focusedRow = focusedId === undefined ? undefined : findRow(focusedId)
    setTabStop(focusedRow ? focusedId! : currentId)
    // After renaming, the field that had it is gone.
    if (focusedRow && focused instanceof HTMLButtonElement) focusedRow.querySelector<HTMLElement>(`.${focused.className}`)?.focus()
    if (currentId !== shownId) findRow(currentId)?.scrollIntoView({ block: 'nearest' })
    shownId = currentId
  }

  function createRow({ id, name }: SavedPatch): HTMLElement {
    const row = document.createElement('li')
    row.dataset.id = id
    const nameButton = document.createElement('button')
    nameButton.className = 'patch-name'
    nameButton.textContent = name
    // For a name that is cut off.
    nameButton.title = name
    if (id === getCurrentId()) nameButton.ariaCurrent = 'true'
    nameButton.addEventListener('click', () => {
      if (id !== getCurrentId()) onOpen(id)
      closeOverlay()
    })
    const menuButton = document.createElement('button')
    menuButton.className = 'patch-menu-button'
    menuButton.ariaLabel = `Actions for ${name}`
    menuButton.ariaHasPopup = 'menu'
    // The browser opens and closes the menu, next to the button.
    menuButton.popoverTargetElement = menu
    menuButton.addEventListener('click', () => (menuId = id))
    row.append(nameButton, menuButton)
    return row
  }

  function startRenaming(id: string): void {
    const patch = library.get(id)
    const row = findRow(id)
    if (!patch || !row) return
    const field = document.createElement('input')
    field.type = 'text'
    field.value = patch.name
    field.ariaLabel = `New name of ${patch.name}`
    field.autocomplete = 'off'
    field.spellcheck = false
    row.replaceChildren(field)
    renamedId = id
    shown = ''
    field.focus()
    field.select()

    function finish(): void {
      if (renamedId !== id) return
      // First, because the field loses the focus when it goes away.
      renamedId = null
      onChange()
      // For the order, which may have changed.
      findRow(id)?.scrollIntoView({ block: 'nearest' })
    }

    function apply(): boolean {
      const problem = library.rename(id, field.value)
      if (problem) message.show(problem)
      else message.hide()
      return problem === null
    }

    field.addEventListener('keydown', (event) => {
      // Enter can also end the input of a character that takes several keys.
      if (event.isComposing) return
      if (event.key === 'Enter') {
        if (!apply()) {
          field.ariaInvalid = 'true'
          field.select()
          return
        }
      } else if (event.key === 'Escape') {
        // The panel stays open.
        event.stopPropagation()
        message.hide()
      } else {
        return
      }
      finish()
      focusName(id)
    })
    field.addEventListener('blur', () => {
      // Also when the whole window loses the focus. Then the field keeps it.
      if (renamedId !== id || document.activeElement === field) return
      apply()
      if (!list.matches(':active')) return finish()
      // The row that is being clicked must still be there for the click.
      window.addEventListener('pointerup', () => setTimeout(finish), { once: true })
    })
  }

  function duplicate(id: string): void {
    const copy = library.duplicate(id)
    onOpen(copy.id)
    focusName(copy.id)
  }

  function deletePatch(id: string): void {
    const patch = library.get(id)
    if (!patch) return
    const wasCurrent = id === getCurrentId()
    const neighbor = library.findNeighbor(patch)
    // Before the other is gone, so that other tabs never see an empty list.
    const substitute = neighbor ? undefined : createPatch()
    library.remove(id)
    const next = (neighbor ?? substitute)!.id
    if (wasCurrent) onOpen(next)
    else onChange()
    focusName(next)
    deletions.push({ patch, wasCurrent, substitute })
    undoNotice.show(deletions.length === 1 ? `Deleted "${patch.name}"` : `Deleted ${deletions.length} patches`)
  }

  function undoDeletions(): void {
    const undone = deletions
    undoNotice.hide()
    let next: string | undefined
    // The last one first, so that each finds things as they were.
    for (const { patch, wasCurrent, substitute } of undone.reverse()) {
      library.restore(patch)
      if (wasCurrent) next = patch.id
      // The same object as long as nobody changed it.
      if (substitute && library.get(substitute.id) === substitute) {
        library.remove(substitute.id)
        if (substitute.id === getCurrentId()) next = patch.id
      }
    }
    if (next !== undefined) onOpen(next)
    else onChange()
    focusName(undone.at(-1)!.patch.id)
  }

  const createPatch = () => library.create(defaultName, { code: initialCode, params: new Map() })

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
    if (first) findRow(first.id)?.scrollIntoView({ block: 'nearest' })
    const summary = imported.length === 1 ? `Imported "${first!.name}"` : `Imported ${imported.length} patches`
    message.show([...(first || problems.length === 0 ? [summary] : []), ...problems].join('. '))
  }

  const actions: Record<string, (id: string) => void> = {
    rename: startRenaming,
    duplicate,
    export: (id) => downloadFile(exportPatch(library.get(id)!), 'text/plain'),
    delete: deletePatch,
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden !== false))
  newButton.addEventListener('click', () => {
    onOpen(createPatch().id)
    closeOverlay()
  })
  importButton.addEventListener('click', () => importInput.click())
  importInput.addEventListener('change', () => {
    const files = Array.from(importInput.files ?? [])
    // So that the same file can be chosen again.
    importInput.value = ''
    if (files.length > 0) importFiles(files).catch((error) => message.show(String(error)))
  })
  exportAllButton.addEventListener('click', () => downloadFile(exportAll(library.list(), new Date()), 'application/json'))
  undoButton.addEventListener('click', undoDeletions)

  list.addEventListener('keydown', (event) => {
    const row = (event.target as HTMLElement).closest('li')
    if (!row || event.target instanceof HTMLInputElement) return
    const rows = Array.from(list.children) as HTMLElement[]
    const next = findNext(rows, row, event.key)
    if (!next) return
    event.preventDefault()
    focusName(next.dataset.id!)
  })
  menu.addEventListener('keydown', (event) => {
    const items = Array.from(menu.children) as HTMLElement[]
    const next = findNext(items, document.activeElement as HTMLElement, event.key, true)
    if (!next) return
    event.preventDefault()
    next.focus()
  })
  menu.addEventListener('click', ({ target }) => {
    const action = actions[(target as HTMLElement).dataset.action ?? '']
    if (!action) return
    // Gives the focus back to the button, from where the action moves it on.
    menu.hidePopover()
    if (library.get(menuId)) action(menuId)
  })

  panel.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') closeOverlay()
  })
  module.querySelector('#code')!.addEventListener('focusin', closeOverlay)

  // Over the code, it would be in the way at the start.
  show(load('open.patches') === 'true')
  if (isOverlay()) show(false)
  return update
}

/** Where a key leads to in a vertical list. */
function findNext(items: readonly HTMLElement[], current: HTMLElement, key: string, wraps = false): HTMLElement | undefined {
  const index = items.indexOf(current)
  switch (key) {
    case 'ArrowDown':
      return items[index + 1] ?? (wraps ? items[0] : undefined)
    case 'ArrowUp':
      return items[index - 1] ?? (wraps ? items.at(-1) : undefined)
    case 'Home':
      return items[0]
    case 'End':
      return items.at(-1)
    default:
      return undefined
  }
}

function downloadFile({ name, text }: PatchFile, type: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
