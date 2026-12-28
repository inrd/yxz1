import { load, save } from './storage'

/** Their colors are in `themes.css`. The first one is the default. */
export const themes = [
  { id: 'carbon', name: 'Carbon' },
  { id: 'porcelain', name: 'Porcelain' },
  { id: 'ink', name: 'Ink' },
] as const

/** Every canvas gets this event when the colors change, because it does not follow them by itself. */
export const themeChange = 'themechange'

/** Fills the menu with the themes. The page itself starts with the saved one before this. */
export function setUpThemes(select: HTMLSelectElement): void {
  select.append(...themes.map(({ id, name }) => new Option(name, id)))
  // What was saved may not be there any more.
  select.value = themes.find(({ id }) => id === load('theme'))?.id ?? themes[0].id
  select.addEventListener('change', () => {
    save('theme', select.value)
    document.documentElement.dataset.theme = select.value
    for (const canvas of document.querySelectorAll('canvas')) canvas.dispatchEvent(new Event(themeChange))
  })
}
