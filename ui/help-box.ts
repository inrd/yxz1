import { createRichText } from './machine-help'
import type { EntryItem } from './machine-usage'

/** How long something has to be pointed at, in milliseconds. */
const delay = 500

/** The distance to what is described, and to the edges of the page, in pixels. */
const gap = 6

export interface HelpBoxOptions {
  /** Finds what can be described around the element that is pointed at. */
  findTarget: (element: Element) => HTMLElement | null
  /** What to say about it. Null if there is nothing. */
  describe: (target: HTMLElement) => EntryItem | null
  /** Whether something is being dragged. */
  isBusy?: () => boolean
}

/** Shows a small box with a description next to what the mouse points at for a while. Anything that is done there closes it. */
export function setUpHelpBox(container: HTMLElement, { findTarget, describe, isBusy }: HelpBoxOptions): void {
  let target: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let box: HTMLElement | null = null

  function close(): void {
    clearTimeout(timer)
    box?.remove()
    box = null
  }

  function open(): void {
    // It may have been replaced meanwhile.
    if (!target?.isConnected || isBusy?.()) return
    const item = describe(target)
    if (!item) return
    box = createBox(item, target.querySelector('select')?.value)
    document.body.append(box)
    placeNextTo(box, target.getBoundingClientRect())
  }

  container.addEventListener('pointerover', (event) => {
    const next = findTarget(event.target as Element)
    if (next === target) return
    close()
    target = next
    // A finger has no way to point, and a held button drags something.
    if (target && event.pointerType !== 'touch' && event.buttons === 0) timer = setTimeout(open, delay)
  })
  container.addEventListener('pointerleave', () => {
    close()
    target = null
  })
  for (const type of ['pointerdown', 'wheel', 'keydown', 'scroll', 'blur'] as const) window.addEventListener(type, close, { capture: true, passive: true })
}

function createBox({ name, comment, details }: EntryItem, choice: string | undefined): HTMLElement {
  const box = document.createElement('div')
  box.className = 'help-box'
  // Everything in it is in the docs too, and would only interrupt a screen reader.
  box.ariaHidden = 'true'
  const title = document.createElement('b')
  title.textContent = choice === undefined ? name : `${name}: ${choice}`
  box.append(title)
  if (comment !== '') {
    const text = document.createElement('p')
    text.append(...createRichText(comment))
    box.append(text)
  }
  if (details !== '') {
    const values = document.createElement('p')
    values.className = 'details'
    values.append(...createRichText(details.charAt(0).toUpperCase() + details.slice(1)))
    box.append(values)
  }
  return box
}

/** Below it, or above if there is no room. */
function placeNextTo(box: HTMLElement, { left, top, bottom }: DOMRect): void {
  const { width, height } = box.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  const y = bottom + gap + height > clientHeight - gap ? top - gap - height : bottom + gap
  box.style.left = `${Math.max(Math.min(left, clientWidth - gap - width), gap)}px`
  box.style.top = `${Math.max(y, gap)}px`
}
