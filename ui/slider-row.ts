import type { MatrixParam, TableParam } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { fineFactor } from './knob'
import { moveByKey, turnTo } from './param-values'
import { findSlider, traceLine, type RowPoint } from './slider-line'

/** Up to this number of sliders, a row is as narrow as a knob with its field. */
const maxNarrowCount = 8

/**
 * Creates a row of vertical sliders, one for each item of a table or a matrix. Dragging across them draws a shape.
 * With Shift held, only the slider under the pointer changes, and slowly. Tab stops at the row once, and
 * the left and right arrow keys lead from slider to slider. `onChange` gets the values of all of them,
 * and those behind them that `initial` has without a slider.
 */
export function createSliderRow({ name, items, ...param }: TableParam | MatrixParam, initial: readonly number[], onChange: (values: readonly number[]) => void): HTMLElement {
  let values = initial
  const title = document.createElement('span')
  title.className = 'name'
  title.textContent = name
  title.title = name
  // Which slider is pointed at or has the focus, and its value. Screen readers get that from the slider.
  const readout = document.createElement('span')
  readout.className = 'readout'
  readout.ariaHidden = 'true'
  // On its own, so that long names are cut off, but never the value.
  const label = document.createElement('span')
  const value = document.createElement('span')
  readout.append(label, value)
  const bars = document.createElement('div')
  bars.className = 'bars'
  const sliders = items.map(({ name }, i) => {
    const slider = document.createElement('input')
    slider.type = 'range'
    // Holds the position on the travel, not the value.
    slider.min = '0'
    slider.max = '1'
    slider.step = 'any'
    slider.ariaLabel = name
    slider.ariaOrientation = 'vertical'
    slider.tabIndex = i === 0 ? 0 : -1
    const bar = document.createElement('span')
    bar.append(slider)
    bars.append(bar)
    return slider
  })
  const control = document.createElement('div')
  control.className = 'control slider-row'
  control.classList.toggle('wide', items.length > maxNarrowCount)
  // The names in the readout need more room than a position.
  control.classList.toggle('matrix', 'rows' in param)
  control.style.setProperty('--count', String(items.length))
  control.role = 'group'
  control.ariaLabel = name
  control.append(title, readout, bars)

  /** The position of an item, or for a matrix the names of its row and its column. */
  function getLabel(i: number): string {
    const { rows, columns } = param as MatrixParam
    return rows ? `${rows[Math.floor(i / columns.length)]} → ${columns[i % columns.length]}` : String(i)
  }

  /** The slider that the readout is about. */
  let shown: number | null = null

  function show(next: number | null): void {
    if (shown !== null) sliders[shown]!.parentElement!.classList.remove('current')
    if (next !== null) sliders[next]!.parentElement!.classList.add('current')
    shown = next
    label.textContent = next === null ? '' : `${getLabel(next)}:`
    value.textContent = next === null ? '' : String(values[next])
  }

  function draw(i: number): void {
    const slider = sliders[i]!
    const position = getPosition(items[i]!, values[i]!)
    slider.value = String(position)
    slider.ariaValueText = String(values[i])
    slider.parentElement!.style.setProperty('--position', String(position))
  }

  /** Sets some of the sliders, and shows the last one of them. */
  function set(changes: ReadonlyArray<readonly [slider: number, value: number]>): void {
    const previous = values
    const next = [...values]
    for (const [i, value] of changes) next[i] = value
    values = next
    for (const [i] of changes) draw(i)
    show(changes.at(-1)![0])
    if (next.some((value, i) => value !== previous[i])) onChange(next)
  }

  function findFocused(): number | null {
    const i = sliders.findIndex((slider) => slider === document.activeElement)
    return i < 0 ? null : i
  }

  for (const [i, slider] of sliders.entries()) {
    const item = items[i]!
    slider.addEventListener('input', () => set([[i, turnTo(item, slider.valueAsNumber)]]))
    slider.addEventListener('focus', () => {
      for (const other of sliders) other.tabIndex = other === slider ? 0 : -1
      show(i)
    })
    slider.addEventListener('blur', () => show(null))
    slider.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const isSideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      const value = isSideways ? null : moveByKey(item, values[i]!, event.key)
      if (isSideways) sliders[i + (event.key === 'ArrowLeft' ? -1 : 1)]?.focus()
      else if (value !== null) set([[i, value]])
      else return
      event.preventDefault()
    })
  }

  let last: RowPoint = { x: 0, y: 0 }
  /** The slider that is dragged with Shift held, and its exact position, which its value can round. */
  let fine: { slider: number; position: number } | null = null

  function locate({ clientX, clientY }: PointerEvent): RowPoint {
    const { left, width, bottom, height } = bars.getBoundingClientRect()
    return { x: ((clientX - left) / width) * items.length, y: (bottom - clientY) / height }
  }

  function drag(point: RowPoint, isFine: boolean): void {
    if (isFine) {
      const slider = fine?.slider ?? findSlider(last, items.length)
      const position = (fine?.position ?? getPosition(items[slider]!, values[slider]!)) + (point.y - last.y) / fineFactor
      fine = { slider, position: Math.min(Math.max(position, 0), 1) }
    } else {
      fine = null
    }
    const positions = fine ? [[fine.slider, fine.position] as const] : traceLine(last, point, items.length)
    last = point
    sliders[positions.at(-1)![0]]!.focus({ preventScroll: true })
    set(positions.map(([slider, position]) => [slider, turnTo(items[slider]!, position)]))
  }

  bars.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    bars.setPointerCapture(event.pointerId)
    last = locate(event)
    fine = null
    // Without a movement yet, Shift only takes hold of the slider.
    if (event.shiftKey) sliders[findSlider(last, items.length)]!.focus({ preventScroll: true })
    else drag(last, false)
  })
  // Otherwise the focus goes away from the slider again.
  bars.addEventListener('mousedown', (event) => event.preventDefault())
  bars.addEventListener('pointermove', (event) => {
    const point = locate(event)
    if (bars.hasPointerCapture(event.pointerId)) drag(point, event.shiftKey)
    else show(findSlider(point, items.length))
  })
  bars.addEventListener('pointerleave', () => show(findFocused()))

  for (const i of items.keys()) draw(i)
  return control
}
