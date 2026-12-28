import { load, save } from './storage'

const key = 'open.tools'

/**
 * Makes a button, and Ctrl+B or Cmd+B, close the pane next to the code and open it again. The browser remembers it. In a
 * narrow window, where the pane is below the code, it always shows. Returns a function that opens it.
 */
export function setUpSidePane(button: HTMLButtonElement, pane: HTMLElement): () => void {
  function show(isOpen: boolean): void {
    // What is hidden cannot keep the focus.
    if (!isOpen && pane.contains(document.activeElement)) button.focus()
    button.ariaExpanded = String(isOpen)
    document.body.classList.toggle('without-tools', !isOpen)
  }

  function setOpen(isOpen: boolean): void {
    show(isOpen)
    save(key, String(isOpen))
  }

  const toggle = () => setOpen(button.ariaExpanded !== 'true')

  if (load(key) === 'false') show(false)
  button.addEventListener('click', toggle)
  window.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'b' || event.shiftKey || event.altKey || event.ctrlKey === event.metaKey) return
    // On a Mac, Ctrl+B moves the cursor in the editor.
    if (event.defaultPrevented) return
    event.preventDefault()
    if (!event.repeat) toggle()
  })
  return () => setOpen(true)
}
