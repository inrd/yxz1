import type { RangeParam, TableParam } from '../runtime/abi'
import { getShortName } from './param-groups'
import { createRowMenu } from './row-menu'

/** Up to this number of toggles, a row is as narrow as a knob with its field. */
const maxNarrowCount = 8

/** How far apart the places on the way of a drag are, in pixels. Less than the size of any toggle. */
const paintStep = 4

/** The places between two points of a drag, and the last one itself, so that a fast one passes nothing over. */
export function listPlaces(from: readonly [x: number, y: number], to: readonly [x: number, y: number]): Array<[x: number, y: number]> {
  const count = Math.max(Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / paintStep), 1)
  const move = (axis: 0 | 1, i: number) => from[axis] + ((to[axis] - from[axis]) * (i + 1)) / count
  return Array.from({ length: count }, (_, i) => [move(0, i), move(1, i)])
}

/** Creates a button with a light, which stays on until it is pressed again. */
export function createSwitch({ name }: RangeParam, initial: number, onChange: (value: number) => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'push switch'
  // For a name that is cut off, or without that of its instance.
  button.dataset.param = name
  const text = document.createElement('span')
  text.textContent = getShortName(name)
  button.append(text)
  button.ariaPressed = String(initial === 1)
  button.addEventListener('click', () => {
    const value = button.ariaPressed === 'true' ? 0 : 1
    button.ariaPressed = String(value === 1)
    onChange(value)
  })
  return button
}

export function createToggleInput(name: string): HTMLInputElement {
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.ariaLabel = name
  return input
}

/**
 * Lets the pointer switch the toggles in a container. The first one that it presses changes, and those that it is
 * dragged across get the same value. Also handles what the browser itself does to a toggle, as with the space key.
 * `set` gets the toggles that change, by their positions in `toggles`.
 */
export function setUpToggles(container: HTMLElement, toggles: readonly HTMLInputElement[], set: (changed: readonly number[], value: number) => void): void {
  let last: [x: number, y: number] = [0, 0]
  /** What the toggles on the way get. */
  let painted = 0

  function paint(places: ReadonlyArray<readonly [x: number, y: number]>): void {
    const { left, right, top, bottom } = container.getBoundingClientRect()
    // Next to the container, the closest toggle counts, so that a row is easy to follow.
    const elements = places.map(([x, y]) => document.elementFromPoint(Math.min(Math.max(x, left + 2), right - 2), Math.min(Math.max(y, top + 2), bottom - 2)))
    const passed = new Set(elements.map((element) => toggles.findIndex((toggle) => toggle === element)))
    const changed = [...passed].filter((i) => i >= 0 && Number(toggles[i]!.checked) !== painted)
    if (changed.length === 0) return
    toggles[changed.at(-1)!]!.focus({ preventScroll: true })
    set(changed, painted)
  }

  container.addEventListener('pointerdown', (event) => {
    const pressed = toggles.find((toggle) => toggle === event.target)
    if (event.button !== 0 || !pressed) return
    container.setPointerCapture(event.pointerId)
    painted = pressed.checked ? 0 : 1
    last = [event.clientX, event.clientY]
    paint([last])
  })
  container.addEventListener('pointermove', (event) => {
    if (!container.hasPointerCapture(event.pointerId)) return
    const next: [number, number] = [event.clientX, event.clientY]
    paint(listPlaces(last, next))
    last = next
  })
  // Otherwise the focus goes to where the pointer is released.
  container.addEventListener('mousedown', (event) => event.preventDefault())
  for (const [i, toggle] of toggles.entries()) {
    // The pointer has switched it already. A click without one, as from a key or a screen reader, has no count.
    toggle.addEventListener('click', (event) => {
      if (event.detail !== 0) event.preventDefault()
    })
    toggle.addEventListener('change', () => set([i], Number(toggle.checked)))
  }
}

/**
 * Creates a row of toggles, one for each item of a table. Dragging across them gives all of them the value of the
 * first. Tab stops at the row once, and the arrow keys lead from toggle to toggle. `onChange` gets the values of all of
 * them, and those behind them that `initial` has without a toggle, and whether they come from the menu of the row. `cells` has the element of each toggle.
 */
export function createToggleRow({ name, items }: TableParam, initial: readonly number[], onChange: (values: readonly number[], isFromMenu: boolean) => void): { control: HTMLElement; cells: HTMLElement[] } {
  let values = initial
  const title = document.createElement('span')
  title.className = 'name'
  title.textContent = getShortName(name)
  title.dataset.param = name
  // Which toggle is pointed at or has the focus, and its value. Screen readers get that from the toggle.
  const readout = document.createElement('span')
  readout.ariaHidden = 'true'
  const row = document.createElement('div')
  row.className = 'toggles'
  const toggles = items.map(({ name }, i) => {
    const toggle = createToggleInput(name)
    toggle.tabIndex = i === 0 ? 0 : -1
    toggle.checked = values[i] === 1
    return toggle
  })
  row.append(...toggles)
  const control = document.createElement('div')
  control.className = 'control toggle-row'
  control.classList.toggle('wide', items.length > maxNarrowCount)
  control.style.setProperty('--count', String(items.length))
  control.role = 'group'
  control.ariaLabel = name
  const menu = createRowMenu({ name, items }, () => values, (next) => {
    const isChanged = next.some((value, i) => value !== values[i])
    values = next
    for (const [i, toggle] of toggles.entries()) toggle.checked = values[i] === 1
    if (isChanged) onChange(next, true)
  })
  control.append(title, readout, ...menu, row)

  function show(i: number): void {
    readout.textContent = i < 0 ? '' : `${i}: ${values[i]}`
  }

  const showFocused = () => show(toggles.findIndex((toggle) => toggle === document.activeElement))

  setUpToggles(row, toggles, (changed, value) => {
    values = values.map((previous, i) => (changed.includes(i) ? value : previous))
    for (const i of changed) toggles[i]!.checked = value === 1
    show(changed.at(-1)!)
    onChange(values, false)
  })
  for (const [i, toggle] of toggles.entries()) {
    toggle.addEventListener('focus', () => {
      for (const other of toggles) other.tabIndex = other === toggle ? 0 : -1
      show(i)
    })
    toggle.addEventListener('blur', () => show(-1))
    toggle.addEventListener('pointerenter', () => show(i))
    toggle.addEventListener('pointerleave', showFocused)
    toggle.addEventListener('keydown', (event) => {
      const { key } = event
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (key === 'ArrowLeft' || key === 'ArrowRight') toggles[i + (key === 'ArrowLeft' ? -1 : 1)]?.focus()
      else if (key === 'Enter') toggle.click()
      else return
      event.preventDefault()
    })
  }
  return { control, cells: toggles }
}
