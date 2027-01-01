/** A tab, and what it shows. */
export interface Page {
  tab: HTMLElement
  content: HTMLElement
}

/**
 * Makes the tabs switch between the pages, and starts with the first one. Returns a function that
 * selects a page. `onSelect` is called after each selection, also the first, and `onClick` after that of a click, with
 * whether the page was selected before. The arrow keys follow the orientation of the list, and leave out hidden tabs.
 */
export function setUpTabs(tabList: HTMLElement, pages: readonly Page[], onSelect?: (page: Page) => void, onClick?: (page: Page, wasSelected: boolean) => void): (page: Page) => void {
  function select(selected: Page): void {
    for (const page of pages) {
      const isSelected = page === selected
      page.content.hidden = !isSelected
      page.tab.ariaSelected = String(isSelected)
      // Tab reaches the selected one only, and the arrow keys the others.
      page.tab.tabIndex = isSelected ? 0 : -1
    }
    onSelect?.(selected)
  }

  const [previousKey, nextKey] = tabList.ariaOrientation === 'vertical' ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight']
  tabList.addEventListener('keydown', (event) => {
    const step = event.key === nextKey ? 1 : event.key === previousKey ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const shown = pages.filter(({ tab }) => !tab.hidden)
    const current = shown.findIndex(({ tab }) => tab.ariaSelected === 'true')
    const next = shown.at((current + step) % shown.length)!
    select(next)
    next.tab.focus()
  })
  for (const page of pages) {
    page.tab.addEventListener('click', () => {
      const wasSelected = page.tab.ariaSelected === 'true'
      select(page)
      onClick?.(page, wasSelected)
    })
  }
  select(pages[0]!)
  return select
}
