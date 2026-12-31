import type { FileParam } from '../runtime/abi'
import type { AudioFiles } from './audio-files'
import { setUpAudioDrop } from './file-drop'
import { createFileView } from './file-view'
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

export interface FileControlOptions {
  value: FileValue
  audio: AudioFiles
  onChange: (value: FileValue) => void
}

/** Creates a menu of the audio files that the browser keeps, above the waveform of the picked one. A file can also be dropped on it. */
export function createFileControl({ name }: FileParam, { value: initial, audio, onChange }: FileControlOptions): HTMLElement {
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
  const open = document.createElement('button')
  open.type = 'button'
  open.textContent = 'Open'
  open.title = 'Open an audio file. You can also drop it here'
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'audio/*,video/*'
  input.hidden = true
  const screen = document.createElement('div')
  screen.className = 'file-screen'
  const playhead = document.createElement('div')
  playhead.className = 'playhead'
  playhead.hidden = true
  const note = document.createElement('p')
  note.role = 'status'
  screen.append(document.createElement('canvas'), playhead, note)
  const view = createFileView(screen)
  const control = document.createElement('div')
  control.className = `control ${controlClass}`
  control.role = 'group'
  control.ariaLabel = name
  control.append(title, menu, open, input, screen)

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
    if (ids[0] !== undefined) pick(ids[0])
    await showWaveform()
    if (problems.length > 0) note.textContent = problems.join('. ')
  }

  menu.addEventListener('input', () => pick(menu.value))
  open.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length > 0) void add(files)
  })
  setUpAudioDrop(control, (files) => void add(files))
  control.addEventListener(audioChange, show)
  control.addEventListener(filePick, (event) => pick((event as CustomEvent<string>).detail))
  show()
  return control
}
