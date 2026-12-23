export interface FileDropOptions {
  /** Marked while files are dragged over the page. */
  target: HTMLElement
  /** Takes the text of files that are dropped on it, as long as they have no audio. */
  editor: HTMLElement
  onDrop: (file: File) => void
}

/** Lets a file be dropped anywhere on the page. Of several, it takes the first one with audio. */
export function setUpFileDrop({ target, editor, onDrop }: FileDropOptions): void {
  const mark = (isDragging: boolean) => target.classList.toggle('dropping', isDragging)

  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return
    // Without this, the page takes no drops.
    event.preventDefault()
    event.dataTransfer!.dropEffect = 'copy'
    mark(true)
  })
  window.addEventListener('dragleave', ({ relatedTarget }) => {
    // Otherwise it only goes on to another element.
    if (relatedTarget === null) mark(false)
  })
  // Before the editor gets it.
  window.addEventListener(
    'drop',
    (event) => {
      mark(false)
      if (!hasFiles(event)) return
      const files = Array.from(event.dataTransfer!.files)
      const media = files.find(isMedia)
      if (!media && editor.contains(event.target as Node)) return
      // Otherwise the browser leaves the page and opens the file.
      event.preventDefault()
      event.stopPropagation()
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
