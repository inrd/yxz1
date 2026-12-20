import { highlightCode } from '@lezer/highlight'
import guide from '../docs/guide.md'
import reference from '../docs/reference.md'
import { getEntryId } from './doc-lookup'
import { highlightStyle, language } from './language'
import { setUpSection } from './section'

export interface DocPanel {
  /** Opens the section, at the entry of a name of the language if there is one. */
  open: (name: string | null) => void
}

interface Page {
  tab: HTMLButtonElement
  content: HTMLElement
}

/** Fills the section with the pages of the docs and a tab for each, and makes it open and close. */
export function setUpDocPanel(element: HTMLElement): DocPanel {
  const pages = [createPage('Guide', guide), createPage('Reference', reference)]
  const section = setUpSection(element)

  function select(selected: Page): void {
    for (const page of pages) {
      const isSelected = page === selected
      page.content.hidden = !isSelected
      page.tab.ariaSelected = String(isSelected)
      // Tab reaches the selected one only, and the arrow keys the others.
      page.tab.tabIndex = isSelected ? 0 : -1
    }
  }

  /** Selects the page that contains a heading, so that it can be scrolled to. */
  function selectPageOf(target: HTMLElement | null): void {
    const page = pages.find(({ content }) => content.contains(target))
    if (page) select(page)
  }

  /** Scrolling to a heading also moves the side pane, which may hide the top of the section. */
  function showTop(): void {
    element.scrollIntoView({ block: 'nearest' })
  }

  const tabs = element.querySelector<HTMLElement>('#docs-tabs')!
  tabs.append(...pages.map(({ tab }) => tab))
  tabs.addEventListener('keydown', ({ key }) => {
    const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    const current = pages.findIndex(({ tab }) => tab.ariaSelected === 'true')
    const next = pages.at((current + step) % pages.length)!
    select(next)
    next.tab.focus()
  })
  for (const page of pages) page.tab.addEventListener('click', () => select(page))
  section.content.addEventListener('click', ({ target }) => {
    const link = target instanceof Element ? target.closest('a') : null
    if (!link) return
    // The browser scrolls to it afterwards.
    selectPageOf(document.getElementById(link.hash.slice(1)))
    requestAnimationFrame(showTop)
  })
  // For the back and forward buttons.
  addEventListener('hashchange', () => selectPageOf(document.getElementById(location.hash.slice(1))))

  select(pages[0]!)
  section.content.append(...pages.map(({ content }) => content))

  return {
    open(name) {
      section.open()
      if (name !== null) {
        const entry = document.getElementById(getEntryId(name))
        selectPageOf(entry)
        entry?.scrollIntoView()
      }
      showTop()
    },
  }
}

function createPage(title: string, html: string): Page {
  const id = `docs-${title.toLowerCase()}`
  const tab = document.createElement('button')
  tab.role = 'tab'
  tab.id = `${id}-tab`
  tab.textContent = title
  tab.setAttribute('aria-controls', id)
  const content = document.createElement('div')
  content.role = 'tabpanel'
  content.id = id
  content.setAttribute('aria-labelledby', tab.id)
  content.innerHTML = html
  for (const code of content.querySelectorAll<HTMLElement>('pre code')) highlight(code)
  return { tab, content }
}

/** Colors an example like the editor does, which also adds the styles for it to the page. */
function highlight(element: HTMLElement): void {
  const code = element.textContent
  element.replaceChildren()
  highlightCode(
    code,
    language.parser.parse(code),
    highlightStyle,
    (text, style) => {
      if (!style) return element.append(text)
      const span = document.createElement('span')
      span.className = style
      span.textContent = text
      element.append(span)
    },
    () => element.append('\n'),
  )
}
