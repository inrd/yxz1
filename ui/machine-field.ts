import type { Place } from '../graph/graph'
import { findMachineNames } from './machine-names'

/** Opens a field at a place in the container to type the name of a machine, with a list of those that fit. It closes when one is chosen or when it loses the focus. */
export function openMachineField(container: HTMLElement, { x, y }: Place, names: readonly string[], onChoose: (name: string) => void): void {
  const field = document.createElement('input')
  field.type = 'text'
  field.placeholder = 'Machine'
  field.ariaLabel = 'Name of the machine to add'
  field.autocomplete = 'off'
  field.spellcheck = false
  const list = document.createElement('ul')
  list.role = 'listbox'
  const box = document.createElement('div')
  box.className = 'machine-field'
  box.style.left = `${x}px`
  box.style.top = `${y}px`
  box.append(field, list)
  let found: string[] = []
  let selected = 0
  let isClosed = false

  function show(): void {
    list.replaceChildren(
      ...found.map((name, i) => {
        const item = document.createElement('li')
        item.role = 'option'
        item.textContent = name
        item.ariaSelected = String(i === selected)
        return item
      }),
    )
    list.children[selected]?.scrollIntoView({ block: 'nearest' })
  }

  function filter(): void {
    found = findMachineNames(names, field.value)
    selected = 0
    show()
  }

  function close(): void {
    // Removing it takes the focus away, which closes it again.
    if (isClosed) return
    isClosed = true
    box.remove()
    container.focus({ preventScroll: true })
  }

  function choose(name: string | undefined): void {
    if (name === undefined) return
    close()
    onChoose(name)
  }

  field.addEventListener('input', filter)
  field.addEventListener('blur', close)
  box.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.key === 'Escape') close()
    else if (event.key === 'Enter') choose(found[selected])
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      selected = Math.min(Math.max(selected + step, 0), found.length - 1)
      show()
    }
  })
  // Otherwise the field loses the focus before the click.
  list.addEventListener('mousedown', (event) => event.preventDefault())
  list.addEventListener('click', ({ target }) => choose(found[Array.from(list.children).indexOf(target as Element)]))
  for (const type of ['pointerdown', 'dblclick'] as const) box.addEventListener(type, (event) => event.stopPropagation())

  filter()
  container.append(box)
  field.focus()
}
