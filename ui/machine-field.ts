import type { Place } from '../graph/graph'
import { findMachines, type NamedMachine } from './machine-groups'

export interface ListedMachine extends NamedMachine {
  isStandard: boolean
}

/** Opens a field at a place in the container to find a machine by its name, its group or its search words, with a list of those that fit. It closes when one is chosen or when it loses the focus. */
export function openMachineField(container: HTMLElement, { x, y }: Place, machines: readonly ListedMachine[], onChoose: (name: string) => void): void {
  const field = document.createElement('input')
  field.type = 'text'
  field.placeholder = 'Machine'
  field.ariaLabel = 'Name of the machine to add'
  field.autocomplete = 'off'
  field.spellcheck = false
  const list = document.createElement('div')
  list.role = 'listbox'
  const box = document.createElement('div')
  box.className = 'machine-field'
  box.style.left = `${x}px`
  box.style.top = `${y}px`
  box.append(field, list)
  /** Of all groups, from top to bottom. */
  let options: HTMLElement[] = []
  let selected = 0
  let isClosed = false

  function filter(): void {
    const groups = findMachines(machines, field.value)
    list.replaceChildren(...groups.map(({ name, machines }) => createGroup(name, machines)))
    options = Array.from(list.querySelectorAll('li'))
    select(0)
  }

  function createGroup(name: string, machines: readonly ListedMachine[]): HTMLElement {
    const title = document.createElement('div')
    title.className = 'group-title'
    title.ariaHidden = 'true'
    title.textContent = name
    const items = document.createElement('ul')
    items.role = 'group'
    items.ariaLabel = name
    items.append(...machines.map(createOption))
    const group = document.createElement('div')
    group.role = 'presentation'
    group.append(title, items)
    return group
  }

  function createOption({ name, isStandard }: ListedMachine): HTMLElement {
    const option = document.createElement('li')
    option.role = 'option'
    option.textContent = name
    option.classList.toggle('own', !isStandard)
    if (!isStandard) option.title = 'Your own'
    return option
  }

  function select(index: number): void {
    selected = index
    for (const [i, option] of options.entries()) option.ariaSelected = String(i === index)
    // The title above the first one should be in sight too.
    if (index === 0) list.scrollTop = 0
    else options[index]?.scrollIntoView({ block: 'nearest' })
  }

  function close(): void {
    // Removing it takes the focus away, which closes it again.
    if (isClosed) return
    isClosed = true
    box.remove()
    container.focus({ preventScroll: true })
  }

  function choose(option: Element | undefined | null): void {
    if (!option) return
    close()
    onChoose(option.textContent!)
  }

  field.addEventListener('input', filter)
  field.addEventListener('blur', close)
  box.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Escape') close()
    else if (event.key === 'Enter') choose(options[selected])
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      select(Math.max(Math.min(selected + step, options.length - 1), 0))
    }
  })
  // Otherwise the field loses the focus before the click.
  list.addEventListener('mousedown', (event) => event.preventDefault())
  list.addEventListener('click', ({ target }) => choose((target as Element).closest('li')))
  for (const type of ['pointerdown', 'dblclick'] as const) box.addEventListener(type, (event) => event.stopPropagation())

  filter()
  container.append(box)
  field.focus()
}
