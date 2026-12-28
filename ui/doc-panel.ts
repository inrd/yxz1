import { highlightCode } from '@lezer/highlight'
import app, { headings as appHeadings } from '../docs/app.md'
import language, { headings as languageHeadings } from '../docs/language.md'
import libs, { headings as libHeadings } from '../docs/libs.md'
import machines, { headings as machineHeadings } from '../docs/machines.md'
import recipes, { headings as recipeHeadings } from '../docs/recipes.md'
import reference, { headings as referenceHeadings } from '../docs/reference.md'
import { setUpDocContents, type DocContents } from './doc-contents'
import { docIndex } from './doc-data'
import type { DocHeading } from './doc-heading'
import { setUpIndexPage } from './doc-index-page'
import { addOpenButtons } from './doc-recipes'
import { createMachineEntry, getOwnMachine } from './machine-help'
import type { MachineInfo } from './machine-info'
import { highlightStyle, language as codeLanguage } from './language'
import { setUpSection } from './section'
import { setUpTabs, type Page } from './tabs'

export interface DocPanel {
  /** Opens the section, at the entry with an id if there is one, which `findMachineEntry` gives for a machine. */
  open: (entryId: string | null) => void
}

interface DocPage extends Page {
  /** The part that scrolls. */
  scroller: HTMLElement
  contents?: DocContents
}

/** Where one was in the docs. The history keeps it for the way back. */
interface Place {
  /** The id of the page. */
  docPage: string
  scrollTop: number
  /** The index of the link that led away, among those of the page. */
  link: number
}

/**
 * Fills the section with the pages of the docs and a tab for each, and makes it open and close.
 * `onOpenRecipe` is called to open a recipe as a new patch, and `readOwnMachine` tells what the code of a machine of the user says.
 */
export function setUpDocPanel(element: HTMLElement, onOpenRecipe: (name: string, code: string) => void, onOpen: () => void, readOwnMachine: (name: string) => MachineInfo | null): DocPanel {
  const indexPage = createPage('Index')
  const index = setUpIndexPage(indexPage.content, docIndex)
  const recipePage = createTextPage('Recipes', recipes, recipeHeadings)
  addOpenButtons(recipePage.scroller, onOpenRecipe)
  const machinePage = createTextPage('Machines', machines, machineHeadings)
  const pages: DocPage[] = [
    { ...indexPage, scroller: indexPage.content.querySelector<HTMLElement>('.doc-index')! },
    createTextPage('Language', language, languageHeadings),
    recipePage,
    machinePage,
    createTextPage('Libs', libs, libHeadings),
    createTextPage('Reference', reference, referenceHeadings),
    createTextPage('App', app, appHeadings),
  ]
  const section = setUpSection(element)
  /** Also shows where the section is. */
  const openSection = () => {
    onOpen()
    section.open()
  }
  /** What had the focus before the filter got it from elsewhere. */
  let focusBefore: HTMLElement | null = null

  const tabs = element.querySelector<HTMLElement>('#docs-tabs')!
  tabs.append(...pages.map(({ tab }) => tab))
  section.content.append(...pages.map(({ content }) => content))
  const select = setUpTabs(tabs, pages)

  /** Selects the page that contains a heading, so that it can be scrolled to. */
  function selectPageOf(target: HTMLElement | null): void {
    const page = pages.find(({ content }) => content.contains(target))
    if (!page) return
    select(page)
    page.contents?.close()
    page.contents?.follow(target!)
  }

  /** Scrolling to a heading also moves the side pane, which may hide the top of the section. */
  function showTop(): void {
    element.scrollIntoView({ block: 'nearest' })
  }

  /** Goes back to a place that a link led away from. */
  function returnTo({ docPage, scrollTop, link }: Place): void {
    const page = pages.find(({ content }) => content.id === docPage)
    if (!page) return
    select(page)
    page.contents?.close()
    page.scroller.scrollTop = scrollTop
    // Unless the focus is elsewhere, such as in the editor.
    if (document.activeElement === document.body || element.contains(document.activeElement)) {
      page.scroller.querySelectorAll('a')[link]?.focus({ preventScroll: true })
    }
    showTop()
  }

  section.content.addEventListener('click', ({ target }) => {
    const link = target instanceof Element ? target.closest('a') : null
    const page = pages.find(({ content }) => content.contains(link))
    if (!link || !page) return
    const { scroller } = page
    const place: Place = {
      docPage: page.content.id,
      scrollTop: scroller.scrollTop,
      link: Array.from(scroller.querySelectorAll('a')).indexOf(link),
    }
    history.replaceState(place, '')
    // The browser scrolls to it afterwards.
    selectPageOf(document.getElementById(link.hash.slice(1)))
    requestAnimationFrame(showTop)
  })
  // For the back and forward buttons. A new entry of the history has no place yet.
  window.addEventListener('hashchange', () => {
    const place = history.state as Place | null
    if (place?.docPage !== undefined) returnTo(place)
    else selectPageOf(document.getElementById(location.hash.slice(1)))
  })

  /** Opens the section at the index, with the cursor in its filter. */
  function search(): void {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && !element.contains(focused)) focusBefore = focused
    openSection()
    select(pages[0]!)
    index.focusFilter()
    showTop()
  }

  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    if (pages.some(({ contents }) => contents?.close())) return
    if (!pages[0]!.content.hidden && index.clearFilter()) return
    focusBefore?.focus()
    focusBefore = null
  })
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'F1' || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    event.preventDefault()
    search()
  })

  /** Shows the entry of a machine of the user above the others, in place of the one from before. */
  function openOwnMachine(name: string): void {
    const info = readOwnMachine(name)
    if (!info) return
    const { scroller } = machinePage
    scroller.querySelector('.own-machine')?.remove()
    const entry = createMachineEntry(name, info)
    scroller.prepend(entry)
    select(machinePage)
    machinePage.contents?.close()
    scroller.scrollTop = 0
  }

  return {
    open(entryId) {
      openSection()
      const ownMachine = entryId === null ? null : getOwnMachine(entryId)
      if (ownMachine !== null) openOwnMachine(ownMachine)
      else if (entryId !== null) {
        const entry = document.getElementById(entryId)
        selectPageOf(entry)
        entry?.scrollIntoView()
      }
      showTop()
    },
  }
}

function createPage(title: string): Page {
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
  return { tab, content }
}

function createTextPage(title: string, html: string, headings: readonly DocHeading[]): DocPage {
  const page = createPage(title)
  const text = document.createElement('div')
  text.className = 'doc-text'
  text.innerHTML = html
  for (const code of text.querySelectorAll<HTMLElement>('pre code:not(.language-text)')) highlight(code)
  // So that links move the focus to them, and Tab goes on from there.
  for (const { id } of headings) text.querySelector<HTMLElement>(`#${id}`)!.tabIndex = -1
  page.content.append(text)
  return { ...page, scroller: text, contents: setUpDocContents(page.content, text, headings) }
}

/**
 * Colors an example like the editor does, which also adds the styles for it to the page. The text is added as
 * nodes, here and elsewhere, because scripts that some browsers inject into pages fail if `append` gets a string.
 */
function highlight(element: HTMLElement): void {
  const code = element.textContent
  element.replaceChildren()
  highlightCode(
    code,
    codeLanguage.parser.parse(code),
    highlightStyle,
    (text, style) => {
      if (!style) return element.append(new Text(text))
      const span = document.createElement('span')
      span.className = style
      span.textContent = text
      element.append(span)
    },
    () => element.append(new Text('\n')),
  )
}
