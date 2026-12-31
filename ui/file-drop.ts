export interface FileDropOptions {
  /** Marked while files are dragged over the page. */
  target: HTMLElement
  /** Takes the text of files that are dropped on it, as long as they have no audio. */
  editor: HTMLElement
  onDrop: (file: File) => void
}

/** The class of what takes audio files itself, and the event by which it gets them. */
const dropClass = 'audio-drop'
const dropEvent = 'audiodrop'

/** Lets audio files be dropped on an element, instead of feeding the patch. For this, `setUpFileDrop` has to be set up. */
export function setUpAudioDrop(element: HTMLElement, onDrop: (files: readonly File[]) => void): void {
  element.classList.add(dropClass)
  element.addEventListener(dropEvent, (event) => {
    event.stopPropagation()
    onDrop((event as CustomEvent<readonly File[]>).detail)
  })
}

const findDropElement = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>(`.${dropClass}`) : null)

/** Lets a file be dropped anywhere on the page. Of several, it takes the first one with audio. */
export function setUpFileDrop({ target, editor, onDrop }: FileDropOptions): void {
  let marked: HTMLElement | null = null
  const mark = (element: HTMLElement | null) => {
    if (element === marked) return
    marked?.classList.remove('dropping')
    element?.classList.add('dropping')
    marked = element
  }

  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return
    // Without this, the page takes no drops.
    event.preventDefault()
    event.dataTransfer!.dropEffect = 'copy'
    mark(findDropElement(event.target) ?? target)
  })
  window.addEventListener('dragleave', ({ relatedTarget }) => {
    // Otherwise it only goes on to another element.
    if (relatedTarget === null) mark(null)
  })
  // Before the editor gets it.
  window.addEventListener(
    'drop',
    (event) => {
      mark(null)
      if (!hasFiles(event)) return
      const files = Array.from(event.dataTransfer!.files)
      const media = files.find(isMedia)
      const element = findDropElement(event.target)
      if (!media && editor.contains(event.target as Node)) return
      // Otherwise the browser leaves the page and opens the file.
      event.preventDefault()
      event.stopPropagation()
      if (element) {
        const all = files.filter(isMedia)
        element.dispatchEvent(new CustomEvent(dropEvent, { detail: all.length > 0 ? all : files }))
        return
      }
      const file = media ?? files[0]
      if (file) onDrop(file)
    },
    { capture: true },
  )
}

/** Not for text, which can be dragged too. */
const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes('Files') ?? false

/** A video can have audio, and some files with only audio count as one. */
const isMedia = ({ type }: File) => /^(audio|video)\//.test(type)
