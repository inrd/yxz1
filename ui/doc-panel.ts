import { highlightCode } from '@lezer/highlight'
import guide from '../docs/guide.md'
import reference from '../docs/reference.md'
import { getEntryId } from './doc-lookup'
import { highlightStyle, language } from './language'

export interface DocPanel {
  /** Shows the panel, at the entry of a name of the language if there is one. */
  open: (name: string | null) => void
}

interface Page {
  tab: HTMLButtonElement
  content: HTMLElement
}

/** Fills the panel with a tab for each page of the docs, and makes the button show and hide it. */
export function setUpDocPanel(panel: HTMLElement, button: HTMLButtonElement): DocPanel {
  const pages = [createPage('Guide', guide), createPage('Reference', reference)]

  function setVisible(isVisible: boolean): void {
    panel.hidden = !isVisible
    button.ariaExpanded = String(isVisible)
  }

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

  const tabs = document.createElement('div')
  tabs.role = 'tablist'
  tabs.ariaLabel = 'Pages'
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
  panel.addEventListener('click', ({ target }) => {
    const link = target instanceof Element ? target.closest('a') : null
    // The browser scrolls to it afterwards.
    if (link) selectPageOf(document.getElementById(link.hash.slice(1)))
  })
  // For the back and forward buttons.
  addEventListener('hashchange', () => selectPageOf(document.getElementById(location.hash.slice(1))))
  button.addEventListener('click', () => setVisible(panel.hidden !== false))

  select(pages[0]!)
  panel.replaceChildren(tabs, ...pages.map(({ content }) => content))

  return {
    open(name) {
      setVisible(true)
      if (name === null) return
      const entry = document.getElementById(getEntryId(name))
      selectPageOf(entry)
      entry?.scrollIntoView()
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
