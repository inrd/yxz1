import { searchDocs, type DocIndex, type DocName, type DocTopic } from './doc-index'
import { findNextInRows } from './list-keys'

export interface IndexPage {
  /** Puts the cursor into the filter. What is typed replaces what was there. */
  focusFilter: () => void
  /** Shows everything again. Returns whether there was a filter. */
  clearFilter: () => boolean
}

/** What the line below the names says while none is pointed at. A touch opens the entry at once. */
const hint = matchMedia('(hover: none)').matches ? 'Tap a name to read about it' : 'Point at a name to see what it is'

/** Fills a page of the docs with links to all names, and a field that filters them. A line below tells what a name is. */
export function setUpIndexPage(page: HTMLElement, index: DocIndex): IndexPage {
  const filter = document.createElement('input')
  filter.type = 'search'
  filter.placeholder = 'Find a name or a topic'
  filter.ariaLabel = filter.placeholder
  filter.setAttribute('aria-keyshortcuts', 'Shift+F1')
  filter.autocomplete = 'off'
  filter.spellcheck = false
  const shortcut = document.createElement('kbd')
  shortcut.textContent = 'Shift+F1'
  const bar = document.createElement('div')
  bar.className = 'doc-filter'
  bar.append(filter, shortcut)
  const status = document.createElement('p')
  status.role = 'status'
  const list = document.createElement('div')
  list.className = 'doc-index'
  const description = document.createElement('p')
  description.className = 'doc-description'
  // Screen readers get it with the link.
  description.ariaHidden = 'true'
  page.append(bar, status, list, description)

  const getLinks = () => Array.from(list.querySelectorAll('a'))

  /** Tab reaches one link only, and the arrow keys the others. */
  function setTabStop(selected: HTMLElement | undefined): void {
    for (const link of getLinks()) link.tabIndex = link === selected ? 0 : -1
  }

  /** Describes the name that is pointed at, or else the one with the focus. */
  function describe(pointed: EventTarget | null): void {
    const link = [pointed, document.activeElement]
      .map((element) => (element instanceof Element ? element.closest('a') : null))
      .find((element) => element && list.contains(element))
    description.textContent = link?.getAttribute('aria-description') ?? hint
  }

  function update(): void {
    const text = filter.value.trim()
    // The matches have their descriptions next to them.
    description.hidden = text !== ''
    if (text === '') {
      status.textContent = ''
      list.replaceChildren(createGroups(index.names))
    } else {
      const { names, topics } = searchDocs(index, text)
      const count = names.length + topics.length
      status.textContent = count === 0 ? `Nothing matches "${text}"` : `${count} ${count === 1 ? 'match' : 'matches'}`
      // The number is only for those who do not see the list.
      status.classList.toggle('visually-hidden', count > 0)
      list.replaceChildren(createList([...names.map(createNameLink), ...topics.map(createTopicLink)]))
    }
    list.classList.toggle('filtered', text !== '')
    list.scrollTop = 0
    setTabStop(getLinks()[0])
    describe(null)
  }

  filter.addEventListener('input', update)
  filter.addEventListener('keydown', (event) => {
    // Enter can also end the input of a character that takes several keys.
    if (event.isComposing) return
    const [first] = getLinks()
    if (event.key === 'ArrowDown') first?.focus()
    else if (event.key === 'Enter' && filter.value.trim() !== '') first?.click()
    else return
    event.preventDefault()
  })
  list.addEventListener('keydown', (event) => {
    const next =
      findNextInRows(getLinks(), event.target as HTMLAnchorElement, event.key) ??
      (event.key === 'ArrowUp' ? filter : undefined)
    if (!next) return
    event.preventDefault()
    next.focus()
  })
  list.addEventListener('focusin', ({ target }) => {
    setTabStop(target as HTMLElement)
    describe(target)
  })
  list.addEventListener('focusout', ({ relatedTarget }) => describe(relatedTarget))
  list.addEventListener('pointerover', ({ target }) => describe(target))
  list.addEventListener('pointerleave', () => describe(null))
  update()

  return {
    focusFilter() {
      filter.focus()
      filter.select()
    },
    clearFilter() {
      if (filter.value === '') return false
      filter.value = ''
      update()
      filter.focus()
      return true
    },
  }
}

/** A section for each group, in the order of their first names. */
function createGroups(names: readonly DocName[]): HTMLElement {
  const groups = document.createElement('div')
  groups.className = 'doc-groups'
  groups.append(...Array.from(Map.groupBy(names, ({ group }) => group), ([group, members]) => {
    const section = document.createElement('section')
    const title = document.createElement('h3')
    title.textContent = group
    section.append(title, createList(members.map(createShortLink)))
    return section
  }))
  return groups
}

function createList(links: readonly HTMLElement[]): HTMLElement {
  const list = document.createElement('ul')
  for (const link of links) {
    const item = document.createElement('li')
    item.append(link)
    list.append(item)
  }
  return list
}

/** Only the name. Its description is for the line below the names, and for screen readers. */
function createShortLink(name: DocName): HTMLElement {
  const link = document.createElement('a')
  link.href = `#${name.id}`
  link.setAttribute('aria-description', name.description)
  link.append(createCode(name))
  return link
}

function createNameLink(name: DocName): HTMLElement {
  return createLink(name.id, createCode(name), name.description)
}

function createCode({ name, kind }: DocName): HTMLElement {
  const code = document.createElement('code')
  code.textContent = name
  code.classList.toggle('keyword', kind === 'keyword')
  return code
}

function createTopicLink({ id, title, page, section }: DocTopic): HTMLElement {
  const name = document.createElement('span')
  name.className = 'doc-topic'
  name.textContent = title
  return createLink(id, name, section === null ? page : `${page} › ${section}`)
}

function createLink(id: string, name: HTMLElement, description: string): HTMLElement {
  const link = document.createElement('a')
  link.href = `#${id}`
  const details = document.createElement('span')
  details.textContent = description
  link.append(name, new Text(' '), details)
  return link
}
