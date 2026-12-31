import type { FileParam } from '../runtime/abi'
import type { AudioFiles } from './audio-files'
import { setUpAudioDrop } from './file-drop'
import { createFileView, type FileView } from './file-view'
import { getShortName } from './param-groups'
import { noFile, type FileValue } from './param-values'

/** The class of the controls, the event that each of them gets when the kept files have changed, and the one by which it gets a file. */
const controlClass = 'file-control'
const audioChange = 'audiochange'
const filePick = 'filepick'

/** The control that an element belongs to. */
export const findFileControl = (element: Element | null): HTMLElement | null => element?.closest<HTMLElement>(`.${controlClass}`) ?? null

/** Lets a control pick a file that the browser keeps, by its id. */
export function giveFile(control: HTMLElement, id: string): void {
  control.dispatchEvent(new CustomEvent(filePick, { detail: id }))
}

/** Lets all controls for audio files show which ones there are now. */
export function announceAudioChange(): void {
  for (const control of document.querySelectorAll(`.${controlClass}`)) control.dispatchEvent(new Event(audioChange))
}

export interface FileSource {
  audio: AudioFiles
}

export interface FileControl {
  control: HTMLElement
  /** Shows what plays: the position in the file, from 0 to below 1, plus the number of the file in its list. Null if nothing does. */
  markPlace: (place: number | null) => void
}

/** Creates what shows the waveform of a file, with a text over it. */
export function createFileScreen(): { screen: HTMLElement; note: HTMLElement; view: FileView } {
  const screen = document.createElement('div')
  screen.className = 'file-screen'
  const playhead = document.createElement('div')
  playhead.className = 'playhead'
  playhead.hidden = true
  const note = document.createElement('p')
  note.role = 'status'
  screen.append(document.createElement('canvas'), playhead, note)
  return { screen, note, view: createFileView(screen, 0) }
}

/** Creates a button that opens files, with the field that this needs. */
export function createOpenButton(title: string, isMultiple: boolean, onOpen: (files: readonly File[]) => void): { button: HTMLButtonElement; input: HTMLInputElement } {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Open'
  button.title = title
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'audio/*,video/*'
  input.multiple = isMultiple
  input.hidden = true
  button.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length > 0) onOpen(files)
  })
  return { button, input }
}

/** Keeps files in the browser. Gives their ids, and what went wrong. */
export async function keepFiles(audio: AudioFiles, files: readonly File[]): Promise<{ ids: string[]; problems: string[] }> {
  const ids: string[] = []
  const problems: string[] = []
  for (const file of files) {
    try {
      const { saved, isKept } = await audio.add(file)
      ids.push(saved.id)
      if (!isKept) problems.push(`There is no room to keep ${file.name}, so it is gone after a reload`)
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  return { ids, problems }
}

interface ControlEvents {
  onDrop: (files: readonly File[]) => void
  onAudioChange: () => void
  /** Called with the id of a file that the browser keeps. */
  onPick: (id: string) => void
}

/** Lets a control take files, and tells it when the kept ones have changed. */
export function joinControl(control: HTMLElement, { onDrop, onAudioChange, onPick }: ControlEvents): void {
  control.classList.add(controlClass)
  setUpAudioDrop(control, onDrop)
  control.addEventListener(audioChange, onAudioChange)
  control.addEventListener(filePick, (event) => onPick((event as CustomEvent<string>).detail))
}

export interface FileControlOptions extends FileSource {
  value: FileValue
  onChange: (value: FileValue) => void
}

/** Creates a menu of the audio files that the browser keeps, above the waveform of the picked one. A file can also be dropped on it. */
export function createFileControl({ name }: FileParam, { value: initial, audio, onChange }: FileControlOptions): FileControl {
  let value = initial
  /** The file whose waveform is shown, or null. */
  let shown: string | null = null
  let loads = 0

  const title = document.createElement('span')
  title.className = 'name'
  title.textContent = getShortName(name)
  title.dataset.param = name
  const menu = document.createElement('select')
  menu.ariaLabel = `File of ${name}`
  const { button, input } = createOpenButton('Open an audio file. You can also drop it here', false, (files) => void add(files))
  const { screen, note, view } = createFileScreen()
  /** In seconds. */
  let duration = 0
  const control = document.createElement('div')
  control.className = 'control'
  control.role = 'group'
  control.ariaLabel = name
  control.append(title, menu, button, input, screen)

  function show(): void {
    const files = audio.library.list()
    const isThere = files.some(({ id }) => id === value.audio)
    const options = [new Option('No file', ''), ...files.map((file) => new Option(file.name, file.id))]
    if (value.audio !== '' && !isThere) options.push(new Option(`${value.name} (missing)`, value.audio))
    menu.replaceChildren(...options)
    menu.value = value.audio
    menu.title = menu.selectedOptions[0]?.text ?? ''
    showWaveform().catch(() => {})
  }

  async function showWaveform(): Promise<void> {
    const { audio: id, name } = value
    const load = ++loads
    const buffer = id === '' ? null : await audio.load(id)
    if (load !== loads) return
    note.textContent = buffer ? '' : id === '' ? 'Drop an audio file here' : `"${name}" is missing. Drop the file here`
    if (!buffer) view.clear()
    else if (shown !== id) view.show(buffer)
    shown = buffer && id
    duration = buffer?.duration ?? 0
  }

  function pick(id: string): void {
    const file = audio.library.get(id)
    // The one that is missing is only in the menu because it was picked before.
    if (id !== '' && !file) return show()
    value = file ? { audio: id, name: file.name } : noFile
    show()
    onChange(value)
  }

  /** Keeps files, and picks the first one. */
  async function add(files: readonly File[]): Promise<void> {
    const { ids, problems } = await keepFiles(audio, files)
    if (ids[0] !== undefined) pick(ids[0])
    await showWaveform()
    if (problems.length > 0) note.textContent = problems.join('. ')
  }

  menu.addEventListener('input', () => pick(menu.value))
  joinControl(control, { onDrop: (files) => void add(files), onAudioChange: show, onPick: pick })
  show()
  return { control, markPlace: (place) => view.movePlayhead(place === null ? null : place * duration) }
}
