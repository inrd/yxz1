import { load, save } from './storage'

export interface Section {
  /** What opens and closes, below the title. */
  content: HTMLElement
  open: () => void
}

/**
 * Makes the title of a section open and close it. The page decides whether it
 * starts open, and the browser remembers it from then on.
 */
export function setUpSection(section: HTMLElement): Section {
  const button = section.querySelector<HTMLButtonElement>('.toggle')!
  const content = document.getElementById(button.getAttribute('aria-controls')!)!
  const key = `open.${section.id}` as const

  function show(isOpen: boolean): void {
    button.ariaExpanded = String(isOpen)
    content.hidden = !isOpen
  }

  function setOpen(isOpen: boolean): void {
    show(isOpen)
    save(key, String(isOpen))
  }

  const saved = load(key)
  if (saved !== null) show(saved === 'true')
  button.addEventListener('click', () => setOpen(content.hidden !== false))

  return { content, open: () => setOpen(true) }
}
