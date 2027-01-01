import { drawShape } from './audio-shape'
import { findNext } from './list-keys'
import { setUpNotice } from './notice'
import { matchesName } from './patch-names'
import type { Saved, SavedLibrary } from './saved-library'
import { load, save } from './storage'

/** Patches below a title of their own, which folds and unfolds them. */
export interface PatchGroup<Content> {
  name: string
  patches: Array<Saved<Content>>
}

/** How far the pointer can move between the press and the release of a click, in pixels. */
const clickReach = 4

export interface PatchListOptions<Content extends object> {
  /** Has the patches, the machines, the libs, the graphs or the audio files. All that follows is the same for each. */
  library: SavedLibrary<Content>
  /** What a new one starts with. */
  initialContent: Content
  /** The menu with the actions for a single patch. */
  menu: HTMLElement
  /** The one for a standard machine or lib, which has fewer. */
  standardMenu?: HTMLElement
  /**
   * Finds what fits the text in the filter, or everything if that is empty, and puts it into groups. The page then has
   * a place for these, with the standard ones among those of the user, instead of a list for each of the two.
   */
  findGroups?: (patches: ReadonlyArray<Saved<Content>>, text: string) => Array<PatchGroup<Content>>
  /** What a patch has at the moment, if that is not what is saved. */
  getContent?: (id: string) => Content | undefined
  /** The id of the patch in the editor. */
  getCurrentId: () => string
  /** Called to put a patch into the editor. */
  onOpen: (id: string) => void
  /** Gives a patch another name. Returns what is wrong with it, or null. */
  onRename: (id: string, name: string) => string | null
  /** Called after every other change to the library, and also after a new name. */
  onChange: () => void
  /** Called to save a patch as a file, if the menu offers that. */
  /** The same with the audio files. */
  onExportAudio?: (patch: Saved<Content>) => void
  /** Whether a patch has audio files to export. Without any, its menu does not offer that. */
  hasAudio?: (patch: Saved<Content>) => boolean
  onExport?: (patch: Saved<Content>) => void
  /** Called to copy a link to a patch, if the menu offers that. */
  onCopyLink?: (patch: Saved<Content>) => void
  /** Called to move a patch to another list, if the menu offers that. */
  onMove?: (id: string) => void
  /** Called to show what the docs say about a patch, if the menu offers that. */
  onHelp?: (patch: Saved<Content>) => void
  /** A few words about a patch, for when its name is pointed at. Empty if there are none. */
  describe?: (patch: Saved<Content>) => string
  /** Called once when the pointer moves on with a patch that was pressed, if patches can be dragged out of the list. */
  onDrag?: (id: string, event: PointerEvent) => void
  /** Called when the user is done with the list, because a patch was chosen. */
  onLeave: () => void
  /** Called after the one in the editor was deleted, if no other is left. Without this, a new one takes its place. */
  onEmpty?: () => void
  /** Called to let the user hear one, or to stop that. Each row then has a button for it. */
  onPreview?: (id: string) => void
  /** The id of the one that is heard, or an empty text. */
  getPreviewedId?: () => string
  /** How much of that was heard, from 0 to 1. */
  getPreviewProgress?: () => number
  /** What `createShape` gave for an audio file, which is drawn behind its name. Empty if that is not known yet. */
  getShape?: (patch: Saved<Content>) => string
  /** Called by the button for a new one, if that takes more than the initial content. */
  onNew?: () => void
  /** Whether what is open goes on after it was deleted, so that nothing else takes its place. */
  outlivesDeletion?: boolean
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

/** Lets the arrow keys move through a menu, and calls `onAction` with the name of the action that is chosen. */
export function setUpMenu(menu: HTMLElement, onAction: (name: string) => void): void {
  menu.addEventListener('keydown', (event) => {
    const items = (Array.from(menu.children) as HTMLElement[]).filter(({ hidden }) => !hidden)
    const next = findNext(items, document.activeElement as HTMLElement, event.key, true)
    if (!next) return
    event.preventDefault()
    next.focus()
  })
  menu.addEventListener('click', ({ target }) => {
    const { action } = (target as HTMLElement).dataset
    if (action === undefined) return
    // Gives the focus back to the button, from where the action moves it on.
    menu.hidePopover()
    onAction(action)
  })
}

/** Makes a list of patches work, with the actions for each and the button for a new one. */
export function setUpPatchList<Content extends object>(
  page: HTMLElement,
  { library, initialContent, menu, standardMenu, findGroups, getContent, getCurrentId, onOpen, onRename, onChange, onExport, onExportAudio, hasAudio, onCopyLink, onMove, onHelp, describe: describePatch, onDrag, onLeave, onEmpty, onPreview, getPreviewedId, getPreviewProgress, getShape, onNew, outlivesDeletion = false }: PatchListOptions<Content>,
): PatchList<Content> {
  const lists = page.querySelector<HTMLElement>('.patch-lists')!
  const list = lists.querySelector<HTMLElement>('.patch-list')
  const standardList = lists.querySelector<HTMLElement>('.standard-list')
  const groupList = lists.querySelector<HTMLElement>('.patch-groups')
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
  /** The next frame that shows how far a preview is, or 0. */
  let progressFrame = 0
  /** By name, for those that were folded or unfolded here. */
  const foldedGroups = new Map<string, boolean>()

  /** Of all lists, which work like a single one. */
  const getRows = () => Array.from(lists.querySelectorAll('li'))
  /** The rows and titles that the arrow keys go through, without what is folded. The first button of each gets the focus. */
  const getStops = () => Array.from(lists.querySelectorAll<HTMLElement>('li, h3:has(> button)')).filter((stop) => !stop.closest('ul')?.hidden)
  const findRow = (id: string) => getRows().find((row) => row.dataset.id === id)
  const fitsFilter = (patch: Saved<Content>) => (findGroups ? findGroups([patch], filter.value).length > 0 : matchesName(patch.name, filter.value))

  function reveal(id: string): void {
    endFilterFor(id)
    unfoldFor(id)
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
    unfoldFor(id)
    focusStop(findRow(id))
  }

  function focusStop(stop: HTMLElement | undefined): void {
    setTabStop(stop)
    stop?.querySelector('button')?.focus()
  }

  /** Only one row or title can be reached with Tab, and the arrow keys move to the others. */
  function setTabStop(wanted: HTMLElement | undefined): void {
    const stops = getStops()
    // The one in the editor can be in another list, or folded.
    const stop = wanted && stops.includes(wanted) ? wanted : stops[0]
    for (const button of lists.querySelectorAll('button')) button.tabIndex = stop?.contains(button) ? 0 : -1
  }

  const getFoldKey = (group: string) => `open.machineGroup.${group}` as const
  const isFolded = (group: string) => foldedGroups.get(group) ?? load(getFoldKey(group)) === 'false'

  function setFolded(title: HTMLElement, isFolded: boolean): void {
    const group = title.textContent
    foldedGroups.set(group, isFolded)
    save(getFoldKey(group), String(!isFolded))
    title.querySelector('button')!.ariaExpanded = String(!isFolded)
    ;(title.nextElementSibling as HTMLElement).hidden = isFolded
  }

  function unfoldFor(id: string): void {
    const rows = findRow(id)?.closest('ul')
    if (rows?.hidden) setFolded(rows.previousElementSibling as HTMLElement, false)
  }

  /** Shows the shapes and what is previewed. In place, because a row that is replaced while it is pressed gets no click. */
  function markRows(): void {
    for (const row of getRows()) {
      const shape = row.querySelector<HTMLElement>('.shape')
      const patch = library.get(row.dataset.id!)
      if (shape && patch) showShape(shape, getShape!(patch))
      const button = row.querySelector<HTMLElement>('.preview-button')
      if (!button) continue
      const isPreviewed = row.dataset.id === getPreviewedId?.()
      button.ariaPressed = String(isPreviewed)
      button.title = isPreviewed ? 'Stop (Escape)' : 'Listen to it'
      if (!isPreviewed) shape?.style.removeProperty('--progress')
    }
    if (getPreviewedId?.()) progressFrame ||= requestAnimationFrame(showProgress)
  }

  function showShape(element: HTMLElement, shape: string): void {
    if (element.dataset.shape === shape) return
    element.dataset.shape = shape
    element.style.maskImage = shape === '' ? '' : drawShape(shape)
  }

  function showProgress(): void {
    progressFrame = 0
    const id = getPreviewedId!()
    if (id === '') return
    findRow(id)?.querySelector<HTMLElement>('.shape')?.style.setProperty('--progress', String(getPreviewProgress!()))
    progressFrame = requestAnimationFrame(showProgress)
  }

  function update(): void {
    markRows()
    // The field would lose what is typed. The end of the renaming updates the list.
    if (renamedId !== null && library.get(renamedId)) return
    renamedId = null
    const currentId = getCurrentId()
    const groups = findGroups?.([...library.list(), ...library.standard], filter.value) ?? []
    const patches = findGroups ? [] : library.list().filter(fitsFilter)
    const standard = standardMenu && !findGroups ? library.standard.filter(fitsFilter) : []
    const describeRows = (patches: ReadonlyArray<Saved<Content>>) => patches.map((patch) => [patch.id, patch.name, describePatch?.(patch)])
    // Other tabs can save often, which must not close the menu.
    const next = JSON.stringify([currentId, filter.value, describeRows(patches), groups.map(({ name, patches }) => [name, describeRows(patches)])])
    if (next === shown) return
    shown = next
    for (const menu of menus) menu.hidePopover()
    const focused = lists.contains(document.activeElement) ? document.activeElement : null
    const focusedId = focused?.closest('li')?.dataset.id
    const focusedTitle = focused?.closest('h3')?.textContent
    list?.replaceChildren(...patches.map((patch) => createRow(patch)))
    standardList?.replaceChildren(...standard.map((patch) => createRow(patch)))
    groupList?.replaceChildren(...groups.flatMap(createGroup))
    markRows()
    showMatches(getRows().length)
    const focusedRow = focusedId === undefined ? undefined : findRow(focusedId)
    setTabStop(focusedRow ?? findRow(currentId))
    if (focusedTitle !== undefined) focusStop(getStops().find((stop) => stop.matches('h3') && stop.textContent === focusedTitle))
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

  /** The title of a group, and the list below it. */
  function createGroup({ name, patches }: PatchGroup<Content>, index: number): HTMLElement[] {
    const title = document.createElement('h3')
    title.id = `${page.id}-group-${index}`
    const rows = document.createElement('ul')
    rows.className = 'patch-list'
    rows.setAttribute('aria-labelledby', title.id)
    rows.append(...patches.map(createRow))
    // The filter shows all that it finds, so there is nothing to fold.
    if (filter.value.trim() !== '') {
      title.textContent = name
      return [title, rows]
    }
    const button = document.createElement('button')
    button.className = 'toggle'
    button.textContent = name
    button.ariaExpanded = String(!isFolded(name))
    rows.hidden = isFolded(name)
    button.addEventListener('click', () => {
      setFolded(title, !rows.hidden)
      setTabStop(title)
    })
    title.append(button)
    return [title, rows]
  }

  function createRow(patch: Saved<Content>): HTMLElement {
    const { id, name } = patch
    const isStandard = library.isStandard(id)
    // Otherwise a title tells which are standard.
    const isOwn = findGroups !== undefined && !isStandard
    const row = document.createElement('li')
    row.dataset.id = id
    row.classList.toggle('own', isOwn)
    const nameButton = document.createElement('button')
    nameButton.className = 'patch-name'
    nameButton.textContent = name
    // For a name that is cut off.
    nameButton.title = [name, isOwn ? 'Your own' : '', describePatch?.(patch) ?? ''].filter((line) => line !== '').join('\n')
    if (id === getCurrentId()) nameButton.ariaCurrent = 'true'
    nameButton.addEventListener('click', () => {
      if (id !== getCurrentId()) onOpen(id)
      onLeave()
    })
    if (onDrag) nameButton.addEventListener('pointerdown', (event) => watchDrag(id, event))
    const menuButton = document.createElement('button')
    menuButton.className = 'patch-menu-button'
    menuButton.ariaLabel = `Actions for ${name}`
    menuButton.ariaHasPopup = 'menu'
    // The browser opens and closes the menu, next to the button.
    menuButton.popoverTargetElement = isStandard ? standardMenu! : menu
    menuButton.addEventListener('click', () => {
      menuId = id
      const audioItem = menu.querySelector<HTMLElement>('[data-action=export-audio]')
      if (audioItem) audioItem.hidden = !hasAudio?.(library.get(id)!)
    })
    if (getShape) {
      const shape = document.createElement('div')
      shape.className = 'shape'
      row.append(shape)
    }
    row.append(nameButton, ...(onPreview ? [createPreviewButton(patch)] : []), menuButton)
    return row
  }

  function createPreviewButton({ id, name }: Saved<Content>): HTMLElement {
    const button = document.createElement('button')
    button.className = 'preview-button'
    button.ariaLabel = `Listen to ${name}`
    button.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path class="speaker" d="M2 6h2.5L8 3v10L4.5 10H2z" /><path d="M10.5 6a3 3 0 0 1 0 4M12.5 4a6 6 0 0 1 0 8" /></svg>'
    button.addEventListener('click', () => onPreview!(id))
    return button
  }

  /** Waits until a press turns out to be more than a click. The row may be replaced meanwhile, so it is not needed for that. */
  function watchDrag(id: string, { button, pointerType, pointerId, clientX, clientY }: PointerEvent): void {
    // A finger scrolls the list.
    if (button !== 0 || pointerType === 'touch') return
    const end = new AbortController()
    const { signal } = end
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== pointerId || Math.hypot(event.clientX - clientX, event.clientY - clientY) <= clickReach) return
        end.abort()
        if (library.get(id)) onDrag!(id, event)
      },
      { signal },
    )
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, () => end.abort(), { signal })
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
      const problem = onRename(id, field.value)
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
    const wasCurrent = !outlivesDeletion && id === getCurrentId()
    const neighbor = findNeighbor(patch)
    // Before the other is gone, so that other tabs never see an empty list.
    const substitute = neighbor || onEmpty || outlivesDeletion ? undefined : createPatch()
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
    'export-audio': (id) => onExportAudio?.(library.get(id)!),
    'copy-link': (id) => onCopyLink?.(library.get(id)!),
    move,
    help: (id) => onHelp?.(library.get(id)!),
    delete: deletePatch,
  }

  newButton.addEventListener('click', () => (onNew ? onNew() : openNew()))
  page.querySelector('.undo-notice button')!.addEventListener('click', undoDeletions)
  filter.addEventListener('input', applyFilter)
  filter.addEventListener('keydown', (event) => {
    // Enter can also end the input of a character that takes several keys.
    if (event.isComposing) return
    const [first] = getRows()
    const [firstStop] = getStops()
    if (event.key === 'ArrowDown' && firstStop) {
      focusStop(firstStop)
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
    const stops = getStops()
    const stop = stops.find((stop) => stop.contains(event.target as Node))
    if (!stop || event.target instanceof HTMLInputElement) return
    const id = stop.closest('li')?.dataset.id
    if (event.key === 'F1' && !event.shiftKey && onHelp && id !== undefined) {
      event.preventDefault()
      return onHelp(library.get(id)!)
    }
    const next = findNext(stops, stop, event.key)
    if (!next && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (next) focusStop(next)
    else filter.focus()
  })
  for (const menu of menus) {
    setUpMenu(menu, (name) => {
      if (library.get(menuId)) actions[name]?.(menuId)
    })
  }

  return { update, openNew, reveal, focus: focusName, showMessage: message.show }
}
