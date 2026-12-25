import type { DocHeading } from './doc-heading'
import { findNext } from './list-keys'

/** How far below the top a heading can be and still count as reached, in pixels. Links leave a margin above it. */
const reach = 24

export interface DocContents {
  /** Closes the list. Returns whether it was open. */
  close: () => boolean
  /** Tells which heading a link leads to. At the end of the page, it may not get to the top. */
  follow: (target: HTMLElement) => void
}

/**
 * Adds a bar above a text that names the section at its top, and opens a list of
 * all sections in place of the text.
 */
export function setUpDocContents(page: HTMLElement, text: HTMLElement, headings: readonly DocHeading[]): DocContents {
  const button = document.createElement('button')
  button.className = 'toggle doc-contents-toggle'
  const label = document.createElement('span')
  label.textContent = 'Contents'
  const current = document.createElement('span')
  current.className = 'doc-current'
  button.append(label, new Text(' '), current)

  const list = document.createElement('nav')
  list.className = 'doc-contents'
  list.id = `${page.id}-contents`
  list.ariaLabel = 'Contents'
  button.setAttribute('aria-controls', list.id)

  const sections = headings.map((heading) => {
    const link = document.createElement('a')
    link.href = `#${heading.id}`
    link.textContent = heading.title
    link.className = `level-${heading.depth}`
    return { ...heading, element: text.querySelector<HTMLElement>(`#${heading.id}`)!, link }
  })
  const links = sections.map(({ link }) => link)
  list.append(...links)
  page.prepend(button, list)

  /** The index of the section that the bar names. */
  let shown = -1
  /** The index of the one that the last link led to. */
  let followed = -1

  function show(isOpen: boolean): void {
    button.ariaExpanded = String(isOpen)
    list.hidden = !isOpen
  }

  function update(): void {
    const next = findCurrent()
    if (next === shown) return
    shown = next
    const { depth, title } = sections[next]!
    const parent = depth === 3 ? sections.findLast((section, index) => index < next && section.depth === 2) : undefined
    // The title of the page is in its tab already.
    current.textContent = depth === 1 ? '' : parent ? `${parent.title} › ${title}` : title
    for (const [index, link] of links.entries()) {
      link.ariaCurrent = index === next ? 'location' : null
      // Tab reaches one link only, and the arrow keys the others.
      link.tabIndex = index === next ? 0 : -1
    }
  }

  /** The index of the last heading that has reached the top. */
  function findCurrent(): number {
    // While another page is shown, nothing has a position.
    if (text.clientHeight === 0) return Math.max(0, shown)
    const { top, bottom } = text.getBoundingClientRect()
    const getTop = (index: number) => sections[index]!.element.getBoundingClientRect().top
    const isAtEnd = text.scrollTop > 0 && text.scrollHeight - text.clientHeight - text.scrollTop < 1
    if (isAtEnd) {
      const isFollowedVisible = followed >= 0 && getTop(followed) >= top && getTop(followed) < bottom
      return isFollowedVisible ? followed : sections.length - 1
    }
    return Math.max(0, sections.findLastIndex((_, index) => getTop(index) <= top + reach))
  }

  text.addEventListener('scroll', update)
  button.addEventListener('click', () => {
    show(list.hidden !== false)
    if (list.hidden) return
    const link = links[shown]!
    list.scrollTop = link.offsetTop - list.clientHeight / 2
    link.focus({ preventScroll: true })
  })
  list.addEventListener('keydown', (event) => {
    const next = findNext(links, event.target as HTMLAnchorElement, event.key)
    if (!next) return
    event.preventDefault()
    next.focus()
  })
  show(false)
  update()

  return {
    close() {
      if (list.hidden) return false
      const hadFocus = list.contains(document.activeElement)
      show(false)
      if (hadFocus) button.focus()
      return true
    },
    follow(target) {
      followed = sections.findIndex(({ element }) => element === target)
      update()
    },
  }
}
