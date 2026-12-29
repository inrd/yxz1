import { maxCurveBend, maxCurvePoints, type CurveParam, type CurvePoint, type RangeParam } from '../runtime/abi'
import { getCurveHeight } from '../runtime/param-curves'
import {
  addPointAfter,
  addPointAt,
  bendSegmentBy,
  changeByKey,
  findPoint,
  findSegment,
  findStack,
  getBaseline,
  getHeightRange,
  getPlace,
  increaseBend,
  movePointBy,
  positionRange,
  removePoint,
  traceSegment,
  type Place,
} from './curve-places'
import { bendSegment, movePoint } from './curve-points'
import { fineFactor } from './knob'
import { getShortLabels, getShortName } from './param-groups'
import { parseEntry, turnTo } from './param-values'

export interface CurvePlotOptions {
  points: readonly CurvePoint[]
  /** The point that is selected at first, if there still is one with that number. */
  selected: number
  onChange: (points: readonly CurvePoint[]) => void
  onSelect: (index: number) => void
}

export interface CurvePlot {
  control: HTMLElement
  /** Shows the marks at their positions, in the order of the param. To be called at first and whenever one changes. */
  showMarks: (positions: readonly number[]) => void
  /** Marks the position at which the curve is read, or none with null. */
  showPlayhead: (position: number | null) => void
}

/** What is dragged: a point, or with `isBend` the segment that leads to it. */
interface Drag {
  isBend: boolean
  index: number
  /** From when it started, so that what is rounded or limited on the way does not add up. */
  points: readonly CurvePoint[]
  /** How far it went on the plot. Shift makes that less than the pointer did. */
  distance: Place
  /** The points on top of each other where it started. The direction decides which one moves. */
  stack: { first: number; last: number } | null
}

const bendRange: RangeParam = { id: 0, name: 'bend', min: -maxCurveBend, max: maxCurveBend, default: 0 }

/** How far the pointer has to go until its direction is clear, in pixels. */
const clearDistance = 3

/**
 * Creates a plot of a curve, whose points are dragged with the mouse, and fields for the numbers of the selected
 * one. A press on a free place adds a point, a double click removes one, and with Alt held, a drag bends a segment.
 * Tab stops at the selected point, and the left and right arrow keys lead from point to point. `onChange` gets all
 * of the points. The marks are lines with a short label, which cannot be dragged, and so is the playhead, with a dot
 * on the curve.
 */
export function createCurvePlot(param: CurveParam, options: CurvePlotOptions): CurvePlot {
  const { id, name } = param
  const heightRange = getHeightRange(param)
  let { points } = options
  let selected = Math.min(options.selected, points.length - 1)

  const title = document.createElement('span')
  title.className = 'name'
  title.textContent = getShortName(name)
  title.dataset.param = name
  const count = document.createElement('span')
  count.role = 'status'
  count.className = 'point-count'

  const area = document.createElement('div')
  const picture = createPart('svg')
  picture.setAttribute('viewBox', '0 0 1 1')
  picture.setAttribute('preserveAspectRatio', 'none')
  picture.ariaHidden = 'true'
  const [filling, line, segment] = ['filling', 'line', 'segment'].map((className) => {
    const path = createPart('path')
    path.setAttribute('class', className)
    picture.append(path)
    return path
  }) as [SVGElement, SVGElement, SVGElement]
  area.append(picture)
  const markNames = param.marks ?? []
  const markLabels = getShortLabels(markNames)
  const marks = markNames.map((name, i) => {
    const mark = document.createElement('div')
    mark.className = 'mark'
    // The control of the param tells its value already.
    mark.ariaHidden = 'true'
    // Each label on a line of its own, so that those of marks close to each other can be read.
    mark.style.setProperty('--line', String(i))
    const label = document.createElement('b')
    label.textContent = markLabels[i]!
    label.title = getShortName(name)
    mark.append(label)
    return mark
  })
  area.append(...marks)
  // Its line is over the marks and behind the points. It is no "div", because the colors of the marks count these.
  const playhead = document.createElement('i')
  playhead.className = 'playhead'
  playhead.ariaHidden = 'true'
  playhead.hidden = true
  area.append(playhead)
  const plot = document.createElement('div')
  plot.className = 'curve-plot'
  plot.append(area)
  /** One for each point, in the same order. */
  const sliders: HTMLInputElement[] = []

  const position = createField(
    'Position',
    ([position]) => position,
    positionRange,
    (value) => movePoint(param, points, selected, value, points[selected]![1]),
    (distance) => movePointBy(param, points, selected, { x: distance, y: 0 }),
  )
  const height = createField(
    'Height',
    ([, height]) => height,
    heightRange,
    (value) => movePoint(param, points, selected, points[selected]![0], value),
    (distance) => movePointBy(param, points, selected, { x: 0, y: distance }),
  )
  const bend = createField(
    'Bend',
    ([, , bend = 0]) => (selected === 0 ? null : bend),
    bendRange,
    (value) => bendSegment(points, selected, value),
    (distance) => increaseBend(points, selected, distance),
  )
  const fields = [position, height, bend]

  const control = document.createElement('div')
  control.className = 'control curve'
  control.role = 'group'
  control.ariaLabel = name
  control.append(title, count, plot, ...fields.flatMap(({ label, input }) => [label, input]))

  /** A field for a number of the selected point. `move` gets the part of its travel by which the arrow keys change it. */
  function createField(text: string, read: (point: CurvePoint) => number | null, range: RangeParam, change: (value: number) => readonly CurvePoint[], move: (distance: number) => readonly CurvePoint[]) {
    const input = document.createElement('input')
    input.type = 'number'
    input.min = String(range.min)
    input.max = String(range.max)
    input.step = 'any'
    input.id = `param-curve-${id}-${text.toLowerCase()}`
    const label = document.createElement('label')
    label.htmlFor = input.id
    label.textContent = text
    const show = () => (input.value = String(read(points[selected]!) ?? ''))
    const apply = () => {
      const entry = parseEntry(range, input.value)
      if (entry !== null) set(change(entry))
      // Also replaces an entry that was limited or is not a number.
      show()
    }
    input.addEventListener('change', apply)
    input.addEventListener('keydown', (event) => {
      const { key, shiftKey } = event
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (key === 'Enter' || key === 'Escape') {
        if (key === 'Escape') show()
        // What was typed applies because the field loses the focus.
        sliders[selected]!.focus()
      } else if (key === 'ArrowUp' || key === 'ArrowDown') {
        apply()
        set(move(((key === 'ArrowUp' ? 1 : -1) * 0.01) / (shiftKey ? fineFactor : 1)))
      } else return
      event.preventDefault()
    })
    return { label, input, show }
  }

  function createSlider(): HTMLInputElement {
    const slider = document.createElement('input')
    slider.type = 'range'
    // Holds the place on the plot, not the height.
    slider.min = '0'
    slider.max = '1'
    slider.step = 'any'
    slider.ariaOrientation = 'vertical'
    slider.addEventListener('focus', () => select(sliders.indexOf(slider)))
    // From a screen reader. The keys are handled below.
    slider.addEventListener('input', () => set(movePoint(param, points, selected, points[selected]![0], turnTo(heightRange, slider.valueAsNumber))))
    slider.addEventListener('keydown', handleKey)
    return slider
  }

  function handleKey(event: KeyboardEvent): void {
    const { key } = event
    if (event.ctrlKey || event.metaKey) return
    // While the pointer holds a point, the keys would get in its way.
    const next = drag ? points : changeByKey(param, points, selected, event)
    if (next) set(next)
    else if (event.altKey) return
    // The key itself then goes into the field. Some languages write decimals with a comma there.
    else if (/^[\d.,-]$/.test(key)) return editHeight()
    else if (key === 'ArrowLeft' || key === 'ArrowRight') sliders[selected + (key === 'ArrowLeft' ? -1 : 1)]?.focus()
    else if (key === 'Enter') editHeight()
    else if (key === 'Insert' || key === '+') insert(addPointAfter(param, points, selected))
    else if (key === 'Delete' || key === 'Backspace') remove(selected)
    else return
    event.preventDefault()
  }

  function editHeight(): void {
    height.input.focus()
    height.input.select()
  }

  function select(index: number): void {
    if (index !== selected) options.onSelect(index)
    selected = index
    draw()
  }

  function focusPoint(index: number): void {
    sliders[index]!.focus({ preventScroll: true })
    // There is no event if it already had the focus, or if the page has none.
    if (index !== selected) select(index)
  }

  function set(next: readonly CurvePoint[]): void {
    const isChanged = JSON.stringify(next) !== JSON.stringify(points)
    points = next
    draw()
    if (isChanged) options.onChange(points)
  }

  function insert(added: { points: CurvePoint[]; index: number } | null): void {
    if (!added) return
    set(added.points)
    focusPoint(added.index)
  }

  /** The point after it takes its place. */
  function remove(index: number): void {
    set(removePoint(points, index))
    focusPoint(index)
  }

  function draw(): void {
    while (sliders.length < points.length) {
      const slider = createSlider()
      const dot = document.createElement('span')
      dot.append(slider)
      area.append(dot)
      sliders.push(slider)
    }
    while (sliders.length > points.length) sliders.pop()!.parentElement!.remove()
    for (const [i, slider] of sliders.entries()) {
      const [position, height, bend] = points[i]!
      const { x, y } = getPlace(param, points[i]!)
      slider.value = String(y)
      slider.tabIndex = i === selected ? 0 : -1
      slider.ariaLabel = `${name}, point ${i + 1}`
      slider.ariaValueText = `height ${height}, position ${position}${bend === undefined ? '' : `, bend ${bend}`}`
      const { style, classList } = slider.parentElement!
      style.setProperty('--x', String(x))
      style.setProperty('--y', String(y))
      classList.toggle('current', i === selected)
    }
    const places = points.flatMap((_, i) => traceSegment(param, points, i))
    const baseline = getBaseline(param)
    line.setAttribute('d', formatPath(places))
    filling.setAttribute('d', formatPath([{ x: 0, y: baseline }, ...places, { x: 1, y: baseline }]))
    segment.setAttribute('d', formatPath(traceSegment(param, points, selected)))
    drawPlayhead()
    const isFull = points.length === maxCurvePoints
    const text = `${isFull ? 'full: ' : ''}${points.length} / ${maxCurvePoints}`
    // Screen readers may announce even the same text again.
    if (count.textContent !== text) count.textContent = text
    count.title = isFull ? 'No more points can be added' : 'Points, and how many there can be'
    count.classList.toggle('full', isFull)
    position.input.disabled = selected === 0 || selected === points.length - 1
    bend.input.disabled = selected === 0
    for (const { show } of fields) show()
  }

  let drag: Drag | null = null
  let last = { x: 0, y: 0 }
  /** The points that the last two presses were on, or null where there was none. */
  let pressed: Array<number | null> = []

  function locate({ clientX, clientY }: MouseEvent): { place: Place; size: DOMRect } {
    const size = area.getBoundingClientRect()
    return { place: { x: (clientX - size.left) / size.width, y: (size.bottom - clientY) / size.height }, size }
  }

  function showCursor(event: PointerEvent): void {
    const { place, size } = locate(event)
    const point = findPoint(param, points, place, size)
    const isEnd = point === 0 || point === points.length - 1
    if (event.altKey) plot.style.cursor = 'ns-resize'
    else if (point !== null) plot.style.cursor = isEnd ? 'ns-resize' : 'move'
    else plot.style.cursor = points.length === maxCurvePoints ? 'not-allowed' : 'crosshair'
  }

  plot.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    plot.setPointerCapture(event.pointerId)
    // Applies what was typed in a field, before anything else changes.
    focusPoint(selected)
    last = { x: event.clientX, y: event.clientY }
    const { place, size } = locate(event)
    const point = findPoint(param, points, place, size)
    pressed = [pressed.at(-1) ?? null, event.altKey ? null : point]
    let index = point
    if (event.altKey) index = findSegment(points, place)
    else if (point === null) {
      const added = addPointAt(param, points, place, size)
      insert(added)
      index = added?.index ?? null
    }
    if (index === null) return
    focusPoint(index)
    drag = { isBend: event.altKey, index, points, distance: { x: 0, y: 0 }, stack: event.altKey ? null : findStack(points, index) }
  })
  // Otherwise the focus goes away from the point again.
  plot.addEventListener('mousedown', (event) => event.preventDefault())
  plot.addEventListener('pointermove', (event) => {
    if (!plot.hasPointerCapture(event.pointerId)) return showCursor(event)
    if (!drag) return
    const [x, y] = [event.clientX - last.x, last.y - event.clientY]
    if (drag.stack && drag.stack.first !== drag.stack.last) {
      if (Math.hypot(x, y) < clearDistance) return
      drag.index = x < 0 ? drag.stack.first : drag.stack.last
      focusPoint(drag.index)
    }
    drag.stack = null
    last = { x: event.clientX, y: event.clientY }
    const { size } = locate(event)
    const factor = event.shiftKey ? 1 / fineFactor : 1
    drag.distance = { x: drag.distance.x + (x / size.width) * factor, y: drag.distance.y + (y / size.height) * factor }
    set(drag.isBend ? bendSegmentBy(drag.points, drag.index, drag.distance.y) : movePointBy(param, drag.points, drag.index, drag.distance))
  })
  plot.addEventListener('lostpointercapture', () => (drag = null))
  plot.addEventListener('dblclick', () => {
    // Not a point that the first click has just added.
    const [first, second] = pressed
    if (first != null && first === second) remove(first)
    pressed = []
  })

  function showMarks(positions: readonly number[]): void {
    for (const [i, mark] of marks.entries()) {
      const x = positions[i]!
      mark.style.setProperty('--x', String(x))
      // The label stands where there is more room.
      mark.classList.toggle('late', x > 0.5)
    }
  }

  let playheadPosition: number | null = null
  let isVisible = true

  function showPlayhead(position: number | null): void {
    playheadPosition = position
    // That there is none is shown anyway, because no other position may follow.
    if (isVisible || position === null) drawPlayhead()
  }

  /** Also when the curve changes, so that the dot stays on it. */
  function drawPlayhead(): void {
    playhead.hidden = playheadPosition === null
    if (playheadPosition === null) return
    const { x, y } = getPlace(param, [playheadPosition, getCurveHeight(points, playheadPosition)])
    playhead.style.setProperty('--x', String(x))
    playhead.style.setProperty('--y', String(y))
  }

  new IntersectionObserver((entries) => {
    isVisible = entries.at(-1)!.isIntersecting
    if (isVisible) drawPlayhead()
  }).observe(plot)

  draw()
  return { control, showMarks, showPlayhead }
}

function createPart(name: 'svg' | 'path'): SVGElement {
  return document.createElementNS('http://www.w3.org/2000/svg', name)
}

function formatPath(places: readonly Place[]): string {
  // The picture has its zero at the top.
  return `M${places.map(({ x, y }) => `${x} ${1 - y}`).join('L')}`
}
