/** A tab, and what it shows. */
export interface Page {
  tab: HTMLElement
  content: HTMLElement
}

/**
 * Makes the tabs switch between the pages, and starts with the first one. Returns a function that
 * selects a page. `onSelect` is called after each selection, also the first.
 */
export function setUpTabs(tabList: HTMLElement, pages: readonly Page[], onSelect?: (page: Page) => void): (page: Page) => void {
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

  tabList.addEventListener('keydown', ({ key }) => {
    const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    const current = pages.findIndex(({ tab }) => tab.ariaSelected === 'true')
    const next = pages.at((current + step) % pages.length)!
    select(next)
    next.tab.focus()
  })
  for (const page of pages) page.tab.addEventListener('click', () => select(page))
  select(pages[0]!)
  return select
}
