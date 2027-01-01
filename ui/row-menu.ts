import type { TableParam } from '../runtime/abi'
import { applyOperation, listOperations } from './row-operations'

const dotsIcon = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 8h0M8 8h0M13 8h0" /></svg>'

/**
 * Creates the button of a row of sliders or toggles, and the menu that it opens, with what can be done to all of the
 * values at once. The menu stays open, so that several can be tried in a row. `onChange` gets all of the new values.
 */
export function createRowMenu({ name, items }: TableParam, getValues: () => readonly number[], onChange: (values: readonly number[]) => void): [button: HTMLElement, menu: HTMLElement] {
  const menu = document.createElement('div')
  menu.className = 'row-menu'
  menu.popover = 'auto'
  menu.role = 'group'
  menu.ariaLabel = `Change all of ${name}`
  menu.append(
    ...listOperations(items).map((operations) => {
      const column = document.createElement('div')
      column.append(
        ...operations.map((operation) => {
          const button = document.createElement('button')
          button.type = 'button'
          button.textContent = operation.name
          button.addEventListener('click', () => onChange(applyOperation(operation, items, getValues())))
          return button
        }),
      )
      return column
    }),
  )
  // The canvas below it would take these as its own.
  for (const type of ['pointerdown', 'pointermove', 'dblclick'] as const) menu.addEventListener(type, (event) => event.stopPropagation())
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'row-menu-button'
  button.innerHTML = dotsIcon
  button.title = 'Change all values'
  button.ariaLabel = menu.ariaLabel
  // The browser opens and closes the menu, next to the button.
  button.popoverTargetElement = menu
  return [button, menu]
}
