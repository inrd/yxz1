import type { MatrixParam } from '../runtime/abi'
import { getPosition, isToggle } from '../runtime/params'
import { setUpKnob } from './knob'
import { findNextCell, getBar, getCellNames, getFlatWidth } from './matrix-cells'
import { getShortName } from './param-groups'
import { moveValue, parseEntry, turnTo } from './param-values'
import { createToggleInput, setUpToggles } from './toggles'

/** With more rows than this, they are lower, so that all of them have room in the side pane. */
const maxHighRows = 8

/** Longer names of rows are cut off, so that they leave room for the cells. */
const maxRowCharacters = 12

/**
 * Creates a grid with a cell for each amount of a matrix, which is filled up to its value. The names of the
 * rows and the columns stand along the edges. A cell is dragged like a knob. Tab stops at the grid once, the
 * arrow keys lead from cell to cell, and the page keys, Home, End or a typed number change the amount.
 * If the amounts can only be 0 or 1, the cells are toggles, which a click switches and a drag paints.
 * `onChange` gets all of the amounts, in the order of `items`.
 */
export function createMatrixGrid(param: MatrixParam, initial: readonly number[], onChange: (amounts: readonly number[]) => void): HTMLElement {
  const { name, rows, columns, items } = param
  const size = { rows: rows.length, columns: columns.length }
  const areToggles = items.every(isToggle)
  let amounts = initial

  const title = createText('name', getShortName(name))
  title.dataset.param = name
  // Which cell is pointed at or has the focus, and its amount. Screen readers get that from the cell.
  // The names are cut off if they are long, but never the amount.
  const [rowName, arrow, columnName, amount] = ['cut', '', 'cut', ''].map((className) => {
    const part = createText(className, '')
    part.ariaHidden = 'true'
    return part
  }) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement]
  // Takes the place of the amount while a number is typed.
  const field = document.createElement('input')
  field.type = 'number'
  field.step = 'any'
  field.hidden = true
  const readout = document.createElement('div')
  readout.className = 'matrix-readout'
  readout.append(title, rowName, arrow, columnName, amount, field)

  const sliders = items.map((_, cell) => {
    const label = getCellNames(param, cell).join(' to ')
    const slider = areToggles ? createToggleInput(label) : createSlider(label)
    slider.tabIndex = cell === 0 ? 0 : -1
    return slider
  })
  const cells = sliders.map((slider) => createPart('gridcell', slider))
  const rowHeaders = rows.map((name) => createHeader('rowheader', name))
  const columnHeaders = columns.map((name) => createHeader('columnheader', name))
  const grid = createPart(
    'grid',
    createPart('row', createPart('gridcell'), ...columnHeaders),
    ...rowHeaders.map((header, row) => createPart('row', header, ...cells.slice(row * size.columns, (row + 1) * size.columns))),
  )
  grid.ariaLabel = name
  grid.classList.toggle('toggle-grid', areToggles)
  // Without names, the columns are probably steps.
  grid.classList.toggle('in-fours', areToggles && columns.every((name, i) => name === String(i)))
  grid.classList.toggle('low', size.rows > maxHighRows)
  const flatWidth = getFlatWidth(columns)
  grid.classList.toggle('upright', flatWidth === null)

  const control = document.createElement('div')
  control.className = 'control matrix'
  control.style.setProperty('--columns', String(size.columns))
  control.style.setProperty('--column-characters', String(flatWidth ?? 0))
  control.style.setProperty('--row-characters', String(Math.min(Math.max(...rows.map((name) => name.length)), maxRowCharacters)))
  control.append(readout, grid)

  /** The cell that the readout is about. */
  let shown: number | null = null
  /** The cell that a number is typed for. */
  let edited: number | null = null

  function show(next: number | null): void {
    if (edited !== null) return
    if (shown !== null) mark(shown, false)
    if (next !== null) mark(next, true)
    shown = next
    const [row, column] = next === null ? ['', ''] : getCellNames(param, next)
    rowName.textContent = row
    arrow.textContent = next === null ? '' : '→'
    columnName.textContent = next === null ? '' : `${column}:`
    amount.textContent = next === null ? '' : String(amounts[next])
  }

  function mark(cell: number, isCurrent: boolean): void {
    const row = Math.floor(cell / size.columns)
    for (const part of [cells[cell]!, rowHeaders[row]!, columnHeaders[cell % size.columns]!]) part.classList.toggle('current', isCurrent)
  }

  function draw(cell: number): void {
    const [slider, item, value] = [sliders[cell]!, items[cell]!, amounts[cell]!]
    if (areToggles) {
      slider.checked = value === 1
    } else {
      slider.value = String(getPosition(item, value))
      slider.ariaValueText = String(value)
    }
    const { from, to } = getBar(item, value)
    const { style, classList } = cells[cell]!
    style.setProperty('--low', String(Math.min(from, to)))
    style.setProperty('--high', String(Math.max(from, to)))
    classList.toggle('empty-bar', from === to)
    classList.toggle('negative', to < from)
  }

  function set(cell: number, value: number): void {
    setAll([cell], value)
  }

  /** Sets one or more cells to the same value, and shows the last one of them. */
  function setAll(changed: readonly number[], value: number): void {
    const previous = amounts
    amounts = amounts.map((amount, cell) => (changed.includes(cell) ? value : amount))
    for (const cell of changed) draw(cell)
    show(changed.at(-1)!)
    if (changed.some((cell) => value !== previous[cell])) onChange(amounts)
  }

  function showFocused(): void {
    const cell = sliders.findIndex((slider) => slider === document.activeElement)
    show(cell < 0 ? null : cell)
  }

  function edit(cell: number, text: string): void {
    const { min, max } = items[cell]!
    show(cell)
    edited = cell
    amount.hidden = true
    field.hidden = false
    field.min = String(min)
    field.max = String(max)
    field.ariaLabel = sliders[cell]!.ariaLabel
    field.value = text
    field.focus()
    field.select()
  }

  for (const [cell, slider] of sliders.entries()) {
    const item = items[cell]!
    if (!areToggles) {
      setUpKnob(slider)
      slider.addEventListener('input', () => set(cell, turnTo(item, slider.valueAsNumber)))
    }
    slider.addEventListener('focus', () => {
      for (const other of sliders) other.tabIndex = other === slider ? 0 : -1
      show(cell)
    })
    slider.addEventListener('blur', () => show(null))
    slider.addEventListener('pointerenter', () => show(cell))
    slider.addEventListener('pointerleave', showFocused)
    slider.addEventListener('keydown', (event) => {
      const { key, shiftKey } = event
      if (event.altKey || event.ctrlKey || event.metaKey) return
      // The key itself then goes into the field. Some languages write decimals with a comma there.
      if (!areToggles && /^[\d.,-]$/.test(key)) return edit(cell, '')
      const next = findNextCell(size, cell, key)
      if (next !== null) sliders[next]!.focus()
      else if (key === 'Enter' && areToggles) set(cell, 1 - amounts[cell]!)
      else if (key === 'Enter') edit(cell, String(amounts[cell]))
      else if (key === 'PageUp' || key === 'PageDown') set(cell, moveValue(item, amounts[cell]!, key === 'PageUp' ? 1 : -1, !shiftKey))
      else if (key === 'Home' || key === 'End') set(cell, key === 'Home' ? item.min : item.max)
      else return
      event.preventDefault()
    })
  }

  if (areToggles) setUpToggles(grid, sliders, setAll)

  field.addEventListener('keydown', (event) => {
    const { key } = event
    if (edited === null || !['Enter', 'Escape', 'ArrowUp', 'ArrowDown'].includes(key)) return
    event.preventDefault()
    if (key === 'Escape') field.value = ''
    // What was typed applies because the field loses the focus.
    sliders[findNextCell(size, edited, key) ?? edited]!.focus()
  })
  field.addEventListener('blur', () => {
    const cell = edited!
    const entry = parseEntry(items[cell]!, field.value)
    edited = null
    field.hidden = true
    amount.hidden = false
    if (entry !== null) set(cell, entry)
    show(null)
  })

  for (const cell of items.keys()) draw(cell)
  return control
}

function createSlider(label: string): HTMLInputElement {
  const slider = document.createElement('input')
  slider.type = 'range'
  // Holds the position on the travel, not the value.
  slider.min = '0'
  slider.max = '1'
  slider.step = 'any'
  slider.ariaLabel = label
  slider.ariaOrientation = 'vertical'
  return slider
}

function createPart(role: string, ...children: HTMLElement[]): HTMLElement {
  const part = document.createElement('div')
  part.role = role
  part.append(...children)
  return part
}

function createHeader(role: 'rowheader' | 'columnheader', name: string): HTMLElement {
  const header = createPart(role, createText('', name))
  // For a name that is cut off.
  header.title = name
  return header
}

function createText(className: string, text: string): HTMLElement {
  const part = document.createElement('span')
  part.className = className
  part.textContent = text
  part.title = text
  return part
}
