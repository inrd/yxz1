import type { FileParam } from '../runtime/abi'
import { createFileScreen, createOpenButton, joinControl, keepFiles, type FileControl, type FileSource } from './file-control'
import { getShortName } from './param-groups'
import type { FileListValue, FileValue } from './param-values'

export interface FileListOptions extends FileSource {
  value: FileListValue
  onChange: (value: FileListValue) => void
}

/** How far the pointer has to move until it holds a row, in CSS pixels. */
const dragDistance = 4

/** Moves an item to another position, with those in between moving up or down. */
export function moveItem<Item>(items: readonly Item[], from: number, to: number): Item[] {
  const rest = items.filter((_, i) => i !== from)
  return [...rest.slice(0, to), items[from]!, ...rest.slice(to)]
}

/**
 * Creates the control for a list of audio files: a row for each, above the waveform of the one that plays, or of the one that is
 * selected. Files can be dropped on it, several at once, and their rows can be dragged to another place.
 */
export function createFileListControl({ name, count = 1 }: FileParam, { value: initial, audio, onChange }: FileListOptions): FileControl {
  let { files } = initial
  let selected = 0
  /** The one that plays and the position in it, or null. */
  let playing: { index: number; position: number } | null = null
  const buffers = new Map<string, AudioBuffer>()
  let shown: AudioBuffer | null = null

  const title = document.createElement('span')
  title.className = 'name'
  title.textContent = getShortName(name)
  title.dataset.param = name
  const menu = document.createElement('select')
  menu.ariaLabel = `Add a file to ${name}`
  const { button, input } = createOpenButton('Open audio files. You can also drop them here', true, (files) => void add(files))
  const list = document.createElement('ol')
  list.className = 'file-rows'
  list.ariaLabel = `Files of ${name}`
  const { screen, note, view } = createFileScreen()
  const control = document.createElement('div')
  control.className = 'control file-list'
  control.role = 'group'
  control.ariaLabel = name
  control.append(title, menu, button, input, list, screen)

  const isKept = ({ audio: id }: FileValue) => audio.library.get(id) !== undefined

  function show(): void {
    menu.replaceChildren(new Option('Add a file', ''), ...audio.library.list().map((file) => new Option(file.name, file.id)))
    menu.disabled = button.disabled = files.length >= count
    selected = Math.max(0, Math.min(selected, files.length - 1))
    list.replaceChildren(...files.map(createRow))
    markRows()
    showWaveform()
    void load()
  }

  function createRow(file: FileValue, index: number): HTMLElement {
    const row = document.createElement('li')
    const pick = document.createElement('button')
    pick.type = 'button'
    pick.className = 'file-row'
    const label = isKept(file) ? audio.library.get(file.audio)!.name : `${file.name} (missing)`
    pick.textContent = `${index + 1} ${label}`
    pick.title = `${label}. Drag it to another place, or use Alt with the arrow keys`
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'file-remove'
    remove.ariaLabel = `Remove ${label}`
    remove.title = 'Remove from the list'
    remove.addEventListener('click', () => {
      change(files.filter((_, i) => i !== index))
      focusRow(index)
    })
    pick.addEventListener('click', () => select(index))
    pick.addEventListener('keydown', (event) => handleKey(event, index))
    pick.addEventListener('pointerdown', (event) => event.button === 0 && startDrag(event, index))
    row.append(pick, remove)
    return row
  }

  function handleKey(event: KeyboardEvent, index: number): void {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    const isRemoval = event.key === 'Delete' || event.key === 'Backspace'
    if (!step && !isRemoval) return
    event.preventDefault()
    // A key here must not remove the module too.
    event.stopPropagation()
    const next = index + step
    if (isRemoval) change(files.filter((_, i) => i !== index))
    else if (next < 0 || next >= files.length) return
    else if (event.altKey) change(moveItem(files, index, next))
    focusRow(next)
  }

  function focusRow(index: number): void {
    if (files.length === 0) return menu.focus()
    select(Math.max(0, Math.min(index, files.length - 1)))
    ;(list.children[selected]!.firstElementChild as HTMLElement).focus()
  }

  /** Moves a row along with the pointer, once that has gone far enough to be no click. */
  function startDrag(start: PointerEvent, from: number): void {
    // The module below would move too.
    start.stopPropagation()
    const end = new AbortController()
    const { signal } = end
    const order = files
    let to = from
    let isHeld = false
    window.addEventListener(
      'pointermove',
      ({ pointerId, clientY }) => {
        if (pointerId !== start.pointerId) return
        isHeld ||= Math.abs(clientY - start.clientY) >= dragDistance
        if (!isHeld) return
        const rows = Array.from(list.children, (row) => row.getBoundingClientRect())
        const next = rows.findIndex(({ bottom }) => clientY < bottom)
        const place = next < 0 ? rows.length - 1 : next
        if (place === to) return
        to = place
        files = moveItem(order, from, to)
        selected = to
        show()
      },
      { signal },
    )
    const finish = (isKept: boolean) => {
      end.abort()
      if (!isHeld) return
      if (isKept && to !== from) return onChange({ files })
      files = order
      selected = from
      show()
    }
    window.addEventListener('pointerup', ({ pointerId }) => pointerId === start.pointerId && finish(true), { signal })
    window.addEventListener('pointercancel', ({ pointerId }) => pointerId === start.pointerId && finish(false), { signal })
  }

  function select(index: number): void {
    selected = index
    markRows()
    showWaveform()
  }

  function markRows(): void {
    for (const [i, row] of Array.from(list.children).entries()) {
      row.classList.toggle('playing', playing?.index === i)
      row.firstElementChild!.ariaCurrent = i === selected ? 'true' : null
    }
  }

  function showWaveform(): void {
    const file = files[playing?.index ?? selected]
    const buffer = (file && buffers.get(file.audio)) ?? null
    if (buffer !== shown) {
      shown = buffer
      if (buffer) view.show(buffer)
      else view.clear()
    }
    note.textContent = files.length === 0 ? 'Drop audio files here' : file && !isKept(file) ? `"${file.name}" is missing. Drop the file here` : ''
    view.movePlayhead(playing && buffer ? playing.position * buffer.duration : null)
  }

  async function load(): Promise<void> {
    await Promise.all(
      files.filter(isKept).map(async ({ audio: id }) => {
        const buffer = buffers.has(id) ? null : await audio.load(id)
        if (buffer) buffers.set(id, buffer)
      }),
    )
    showWaveform()
  }

  function change(next: readonly FileValue[]): void {
    files = next
    show()
    onChange({ files })
  }

  /** Puts kept files at the end, or in the place of a missing one with that id. Says so if there is no room. */
  function append(ids: readonly string[]): string | null {
    const added = ids.flatMap((id) => {
      const file = audio.library.get(id)
      return file ? [{ audio: id, name: file.name }] : []
    })
    const fitting = added.slice(0, count - files.length)
    if (fitting.length > 0) {
      selected = files.length
      change([...files, ...fitting])
      list.lastElementChild!.scrollIntoView({ block: 'nearest' })
    }
    return fitting.length < added.length ? `There is only room for ${count} files` : null
  }

  async function add(dropped: readonly File[]): Promise<void> {
    // Those that bring back a missing file are in the list already.
    const missing = new Set(files.filter((file) => !isKept(file)).map(({ audio }) => audio))
    const { ids, problems } = await keepFiles(audio, dropped)
    const problem = append(ids.filter((id) => !missing.has(id)))
    show()
    const all = problem ? [...problems, problem] : problems
    if (all.length > 0) note.textContent = all.join('. ')
  }

  menu.addEventListener('input', () => {
    append([menu.value])
    menu.value = ''
  })
  joinControl(control, { onDrop: (files) => void add(files), onAudioChange: show, onPick: (id) => void append([id]) })
  show()
  return {
    control,
    markPlace(place) {
      const index = place === null ? null : Math.floor(place)
      const hasMoved = index !== (playing?.index ?? null)
      playing = place === null ? null : { index: index!, position: place - index! }
      if (hasMoved) markRows()
      showWaveform()
    },
  }
}
