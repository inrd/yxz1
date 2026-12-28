import { findNext } from './list-keys'
import { setUpNotice } from './notice'
import { matchesName } from './patch-names'
import type { Saved, SavedLibrary } from './saved-library'

export interface PatchListOptions<Content extends object> {
  /** Has the patches, the machines, the libs or the graphs. All that follows is the same for each. */
  library: SavedLibrary<Content>
  /** What a new one starts with. */
  initialContent: Content
  /** The menu with the actions for a single patch. */
  menu: HTMLElement
  /** The one for a standard machine or lib, which has fewer. */
  standardMenu?: HTMLElement
  /** What a patch has at the moment, if that is not what is saved. */
  getContent?: (id: string) => Content | undefined
  /** The id of the patch in the editor. */
  getCurrentId: () => string
  /** Called to put a patch into the editor. */
  onOpen: (id: string) => void
  /** Called after every other change to the library. */
  onChange: () => void
  /** Called to save a patch as a file, if the menu offers that. */
  onExport?: (patch: Saved<Content>) => void
  /** Called to copy a link to a patch, if the menu offers that. */
  onCopyLink?: (patch: Saved<Content>) => void
  /** Called to move a patch to another list, if the menu offers that. */
  onMove?: (id: string) => void
  /** Called when the user is done with the list, because a patch was chosen. */
  onLeave: () => void
  /** Called after the one in the editor was deleted, if no other is left. Without this, a new one takes its place. */
  onEmpty?: () => void
}

export interface PatchList<Content extends object> {
  /** Shows the current state of the library. */
  update: () => void
  /** Adds a patch to the library and opens it. If the name is taken, it gets the next free one like it. */
  openNew: (name: string, content: Content) => void
  /** Scrolls to a patch, if it is in the list. Ends the filter if that hides it. */
  reveal: (id: string) => void
  /** The same, and gives it the focus. */
  focus: (id: string) => void
  /** Shows a message below the list for a while. */
  showMessage: (text: string) => void
}

interface Deletion<Content> {
  patch: Saved<Content>
  wasCurrent: boolean
  /** Made because there has to be a patch. */
  substitute: Saved<Content> | undefined
}

/** Makes a list of patches work, with the actions for each and the button for a new one. */
export function setUpPatchList<Content extends object>(
  page: HTMLElement,
  { library, initialContent, menu, standardMenu, getContent, getCurrentId, onOpen, onChange, onExport, onCopyLink, onMove, onLeave, onEmpty }: PatchListOptions<Content>,
): PatchList<Content> {
  const lists = page.querySelector<HTMLElement>('.patch-lists')!
  const list = lists.querySelector<HTMLElement>('.patch-list')!
  const standardList = lists.querySelector<HTMLElement>('.standard-list')
  const menus = standardMenu ? [menu, standardMenu] : [menu]
  const filter = page.querySelector<HTMLInputElement>('.patch-filter input')!
  const matches = page.querySelector<HTMLElement>('.patch-matches')!
  const newButton = page.querySelector<HTMLButtonElement>('.new-patch')!
  const message = setUpNotice(page.querySelector<HTMLElement>('.patch-message')!)
  const undoNotice = setUpNotice(page.querySelector<HTMLElement>('.undo-notice')!, () => (deletions = []))

  /** What the undo button brings back. */
  let deletions: Array<Deletion<Content>> = []
  /** The patch that the menu is for. */
  let menuId = ''
  /** The patch with a field in place of its name. */
  let renamedId: string | null = null
  /** What the list shows. */
  let shown = ''
  let shownId = ''

  /** Of both lists, which work like a single one. */
  const getRows = () => Array.from(lists.querySelectorAll('li'))
  const findRow = (id: string) => getRows().find((row) => row.dataset.id === id)
  const fitsFilter = ({ name }: Saved<Content>) => matchesName(name, filter.value)

  function reveal(id: string): void {
    endFilterFor(id)
    findRow(id)?.scrollIntoView({ block: 'nearest' })
  }

  /** Shows everything again if the filter hides this patch. */
  function endFilterFor(id: string): void {
    const patch = library.get(id)
    if (!patch || fitsFilter(patch)) return
    filter.value = ''
    update()
  }

  /** The one to go to when a patch goes away. One that the filter hides only counts if no other is left. */
  const findNeighbor = (patch: Saved<Content>) => library.findNeighbor(patch, fitsFilter) ?? library.findNeighbor(patch)

  function focusName(id: string): void {
    endFilterFor(id)
    setTabStop(id)
    findRow(id)?.querySelector<HTMLElement>('.patch-name')?.focus()
  }

  /** Only one row can be reached with Tab, and the arrow keys move to the others. */
  function setTabStop(id: string): void {
    // The one in the editor can be in another list.
    const stop = findRow(id) ?? getRows()[0]
    for (const row of getRows()) {
      const tabIndex = row === stop ? 0 : -1
      for (const button of row.querySelectorAll('button')) button.tabIndex = tabIndex
    }
  }

  function update(): void {
    // The field would lose what is typed. The end of the renaming updates the list.
    if (renamedId !== null && library.get(renamedId)) return
    renamedId = null
    const currentId = getCurrentId()
    const patches = library.list().filter(fitsFilter)
    const standard = standardMenu ? library.standard.filter(fitsFilter) : []
    // Other tabs can save often, which must not close the menu.
    const next = JSON.stringify([currentId, filter.value, ...patches.map(({ id, name }) => [id, name])])
    if (next === shown) return
    shown = next
    for (const menu of menus) menu.hidePopover()
    const focused = lists.contains(document.activeElement) ? document.activeElement : null
    const focusedId = focused?.closest('li')?.dataset.id
    list.replaceChildren(...patches.map((patch) => createRow(patch, menu)))
    if (standardMenu) standardList?.replaceChildren(...standard.map((patch) => createRow(patch, standardMenu)))
    showMatches(patches.length + standard.length)
    const focusedRow = focusedId === undefined ? undefined : findRow(focusedId)
    setTabStop(focusedRow ? focusedId! : currentId)
    // After renaming, the field that had it is gone.
    if (focusedRow && focused instanceof HTMLButtonElement) focusedRow.querySelector<HTMLElement>(`.${focused.className}`)?.focus()
    const isOther = currentId !== shownId
    shownId = currentId
    if (isOther) reveal(currentId)
  }

  function showMatches(count: number): void {
    const text = filter.value.trim()
    lists.classList.toggle('filtered', text !== '')
    if (text === '') matches.textContent = ''
    else matches.textContent = count === 0 ? `Nothing matches "${text}"` : `${count} ${count === 1 ? 'match' : 'matches'}`
    // The number is only for those who do not see the list.
    matches.classList.toggle('visually-hidden', count > 0)
  }

  function applyFilter(): void {
    update()
    if (filter.value.trim() === '') reveal(getCurrentId())
    else lists.scrollTop = 0
  }

  function createRow({ id, name }: Saved<Content>, menu: HTMLElement): HTMLElement {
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
      onLeave()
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
      reveal(id)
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
      if (!lists.matches(':active')) return finish()
      // The row that is being clicked must still be there for the click.
      window.addEventListener('pointerup', () => setTimeout(finish), { once: true })
    })
  }

  function duplicate(id: string): void {
    const copy = library.duplicate(id, getContent?.(id))
    onOpen(copy.id)
    focusName(copy.id)
  }

  function deletePatch(id: string): void {
    const patch = library.get(id)
    if (!patch) return
    const wasCurrent = id === getCurrentId()
    const neighbor = findNeighbor(patch)
    // Before the other is gone, so that other tabs never see an empty list.
    const substitute = neighbor || onEmpty ? undefined : createPatch()
    library.remove(id)
    const next = neighbor ?? substitute
    if (!wasCurrent) onChange()
    else if (next) onOpen(next.id)
    else onEmpty!()
    if (next) focusName(next.id)
    else newButton.focus()
    deletions.push({ patch, wasCurrent, substitute })
    undoNotice.show(deletions.length === 1 ? `Deleted "${patch.name}"` : `Deleted ${deletions.length} ${library.kind.plural}`)
  }

  function move(id: string): void {
    const neighbor = findNeighbor(library.get(id)!)
    // As with deleting.
    const next = neighbor ?? (onEmpty ? undefined : createPatch())
    onMove!(id)
    // It goes along if the other list is shown now.
    if (page.hidden) return
    if (next) focusName(next.id)
    else newButton.focus()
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

  const createPatch = (name = library.kind.defaultName, content = initialContent) => library.create(name, content)

  function openNew(name?: string, content?: Content): void {
    onOpen(createPatch(name, content).id)
    onLeave()
  }

  const actions: Record<string, (id: string) => void> = {
    rename: startRenaming,
    duplicate,
    export: (id) => onExport?.(library.get(id)!),
    'copy-link': (id) => onCopyLink?.(library.get(id)!),
    move,
    delete: deletePatch,
  }

  newButton.addEventListener('click', () => openNew())
  page.querySelector('.undo-notice button')!.addEventListener('click', undoDeletions)
  filter.addEventListener('input', applyFilter)
  filter.addEventListener('keydown', (event) => {
    // Enter can also end the input of a character that takes several keys.
    if (event.isComposing) return
    const [first] = getRows()
    if (event.key === 'ArrowDown' && first) {
      focusName(first.dataset.id!)
    } else if (event.key === 'Enter' && filter.value.trim() !== '') {
      first?.querySelector<HTMLElement>('.patch-name')!.click()
    } else if (event.key === 'Escape' && filter.value !== '') {
      // The panel stays open.
      event.stopPropagation()
      filter.value = ''
      applyFilter()
    } else {
      return
    }
    event.preventDefault()
  })
  lists.addEventListener('keydown', (event) => {
    const row = (event.target as HTMLElement).closest('li')
    if (!row || event.target instanceof HTMLInputElement) return
    const next = findNext(getRows(), row, event.key)
    if (!next && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (next) focusName(next.dataset.id!)
    else filter.focus()
  })
  for (const menu of menus) {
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
  }

  return { update, openNew, reveal, focus: focusName, showMessage: message.show }
}
