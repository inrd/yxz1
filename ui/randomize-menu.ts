import type { RandomParam } from './randomize'

export interface RandomizeMenuOptions {
  /** The name of the module. */
  name: string
  /** Those that Randomize can change. */
  params: readonly RandomParam[]
  /** Whether the toggle of a param is on now. */
  isOn: (param: RandomParam) => boolean
  onChange: (params: readonly RandomParam[], isOn: boolean) => void
}

/** The name of the module that the menu stands next to, for the styles. Only one of them is open at a time. */
const anchorName = '--configured-module'

/** Creates a popover for a module, with a toggle for each param that tells whether Randomize changes it. */
export function createRandomizeMenu(module: HTMLElement, { name, params, isOn, onChange }: RandomizeMenuOptions): HTMLElement {
  const menu = document.createElement('div')
  menu.className = 'randomize-menu'
  menu.popover = 'auto'
  menu.role = 'group'
  menu.ariaLabel = `What Randomize changes in ${name}`
  const title = document.createElement('b')
  title.textContent = 'Randomize'
  const toggles = params.map((param) => {
    const toggle = document.createElement('input')
    toggle.type = 'checkbox'
    toggle.addEventListener('change', () => onChange([param], toggle.checked))
    return { param, toggle }
  })
  const show = () => {
    for (const { param, toggle } of toggles) toggle.checked = isOn(param)
  }
  const createAllButton = (text: string, value: boolean) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.addEventListener('click', () => {
      const changed = params.filter((param) => isOn(param) !== value)
      if (changed.length > 0) onChange(changed, value)
      show()
    })
    return button
  }
  const header = document.createElement('header')
  header.append(title, createAllButton('All', true), createAllButton('None', false))
  const list = document.createElement('div')
  list.append(
    ...toggles.map(({ param, toggle }) => {
      const label = document.createElement('label')
      label.append(param.name, toggle)
      return label
    }),
  )
  menu.append(header, list)
  menu.addEventListener('beforetoggle', ({ newState }) => {
    const isOpening = newState === 'open'
    module.style.setProperty('anchor-name', isOpening ? anchorName : '')
    if (isOpening) show()
  })
  // The canvas below it would take these as its own.
  for (const type of ['pointerdown', 'pointermove', 'dblclick'] as const) menu.addEventListener(type, (event) => event.stopPropagation())
  return menu
}
