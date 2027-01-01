import type { Place, Socket } from '../graph/graph'
import { cellPlaces, gridUnit, moduleWidth, titleHeight, type LayoutBox, type ModuleLayout } from './module-layout'

/** From the edge of the canvas to the first place, in pixels. */
const canvasMargin = 8

/** Between neighbors, in steps of the grid. */
export const gap = 1

/** How close an edge has to be to where a neighbor wants it, in pixels. More than half a step, to which it is rounded anyway. */
const attraction = 14

/** How far apart modules can be and still have their left or their top edges in line, in steps of the grid. */
const neighborhood = 15

/** How far a module slides away from where it is held, so that less has to make room for it, in steps of the grid. */
const slide = 4

/** Up to how far from its start a module goes back there, rather than have others make room for it, in steps of the grid. */
const stay = 2

/** How far from the area of a port a press still takes hold of it, in pixels. */
const startReach = 8

/** How far from the area of a port the end of a cable still connects to it, in pixels. */
export const dropReach = 30

/** A module on the canvas. Its place is where its top left corner is, in steps of `gridUnit` from the corner of the canvas. */
export interface PlacedModule {
  name: string
  place: Place
  layout: ModuleLayout
}

/** The top left corner of a place, in pixels. */
export function toPixels({ x, y }: Place): Place {
  return { x: canvasMargin + x * gridUnit, y: canvasMargin + y * gridUnit }
}

/** The place of a point in pixels, which can be between those of the grid, as while a module is dragged. It is never outside of the canvas. */
export function toPlace({ x, y }: Place): Place {
  return { x: Math.max((x - canvasMargin) / gridUnit, 0), y: Math.max((y - canvasMargin) / gridUnit, 0) }
}

/** Where the edges of a module are, in steps of the grid. */
interface Edges {
  left: number
  right: number
  top: number
  bottom: number
}

function getEdges({ x, y }: Place, { height }: ModuleLayout): Edges {
  return { left: x, right: x + moduleWidth / gridUnit, top: y, bottom: y + Math.ceil(height / gridUnit) }
}

/** What happens if a module is dropped. */
export interface Landing {
  place: Place
  /** Where those go that are in its way, by their names. */
  moved: ReadonlyMap<string, Place>
}

/**
 * Where a module lands that is held at any place: there, on the grid, or next to a neighbor if it is almost there. What is in its way moves
 * down as far as needed, and so does what is in the way of that. Nothing else moves, whatever its place is.
 *
 * `start` is where the module was before, if it was anywhere. Its neighbors are still around that, so it would mostly be the best place.
 * It only counts if the module is held right there, or a short way would lead nowhere.
 */
export function findLanding(others: readonly PlacedModule[], layout: ModuleLayout, held: Place, start: Place | null = null): Landing {
  const taken = others.map(({ place, layout }) => getEdges(place, layout))
  const land = (place: Place): Landing => ({ place, moved: makeRoom(others, getEdges(place, layout)) })
  const attracted = attract(taken, layout, held)
  const landing = land(slideOff(taken, layout, attracted))
  if (!start || !isSamePlace(landing.place, start)) return landing
  const onGrid = { x: Math.round(held.x), y: Math.round(held.y) }
  const wanted = isSamePlace(attracted, start) ? onGrid : attracted
  if (isSamePlace(wanted, start)) return landing
  const other = land(slideOff(taken, layout, wanted, start))
  const isClose = Math.hypot(held.x - start.x, held.y - start.y) <= stay
  return isClose && other.moved.size > 0 ? landing : other
}

/** What happens if a module gets another layout, but stays exactly where it is. */
export function stayInPlace(others: readonly PlacedModule[], layout: ModuleLayout, place: Place): Landing {
  return { place, moved: makeRoom(others, getEdges(place, layout)) }
}

/** What happens if a module gets a duplicate, which lands right below it. */
export function landBelow(modules: readonly PlacedModule[], { place, layout }: PlacedModule): Landing {
  return stayInPlace(modules, layout, { x: place.x, y: getEdges(place, layout).bottom + gap })
}

export function isSamePlace(a: Place, b: Place): boolean {
  return a.x === b.x && a.y === b.y
}

function attract(others: readonly Edges[], layout: ModuleLayout, held: Place): Place {
  const own = getEdges(held, layout)
  // Not from the held place, which would make it a little inexact.
  const { right: width, bottom: height } = getEdges({ x: 0, y: 0 }, layout)
  const isBeside = (other: Edges) => own.top < other.bottom && own.bottom > other.top
  const isNear = (other: Edges) => own.top < other.bottom + neighborhood && own.bottom > other.top - neighborhood
  const x = findNearest(held.x, others.flatMap((other) => [...(isNear(other) ? [other.left] : []), ...(isBeside(other) ? [other.right + gap, other.left - gap - width] : [])]))
  const isAboveOrBelow = (other: Edges) => x < other.right && x + width > other.left
  const isNextTo = (other: Edges) => !isAboveOrBelow(other) && x < other.right + neighborhood && x + width > other.left - neighborhood
  const y = findNearest(held.y, others.flatMap((other) => (isAboveOrBelow(other) ? [other.bottom + gap, other.top - gap - height] : isNextTo(other) ? [other.top] : [])))
  return { x, y }
}

/** The nearest one of what neighbors want, if it is close enough, and otherwise the nearest step of the grid. */
function findNearest(value: number, wanted: readonly number[]): number {
  let nearest = Math.round(value)
  let distance = attraction / gridUnit
  for (const other of wanted) {
    if (other < 0 || Math.abs(other - value) > distance) continue
    nearest = other
    distance = Math.abs(other - value)
  }
  return nearest
}

/** Whether two modules are closer to each other than the gap. */
function isInTheWay(a: Edges, b: Edges): boolean {
  return a.left < b.right + gap && a.right + gap > b.left && a.top < b.bottom + gap && a.bottom + gap > b.top
}

/** The place that is in the way of the fewest others, not far from the wanted one. Of several, it is the nearest. It is never the excluded one. */
function slideOff(others: readonly Edges[], layout: ModuleLayout, wanted: Place, excluded: Place | null = null): Place {
  const { right: width, bottom: height } = getEdges({ x: 0, y: 0 }, layout)
  const isClose = (value: number, from: number) => value >= 0 && Math.abs(value - from) <= slide
  // The best place is straight away from the wanted one next to a neighbor, or in the corner of two of them.
  const xs = [wanted.x, ...others.flatMap(({ left, right }) => [left - gap - width, right + gap]).filter((x) => isClose(x, wanted.x))]
  const ys = [wanted.y, ...others.flatMap(({ top, bottom }) => [top - gap - height, bottom + gap]).filter((y) => isClose(y, wanted.y))]
  let best = wanted
  let fewest = Infinity
  let shortest = Infinity
  for (const x of xs) {
    for (const y of ys) {
      if (excluded && isSamePlace({ x, y }, excluded)) continue
      const edges = getEdges({ x, y }, layout)
      const count = others.filter((other) => isInTheWay(edges, other)).length
      const distance = Math.hypot(x - wanted.x, y - wanted.y)
      if (count > fewest || (count === fewest && distance >= shortest)) continue
      best = { x, y }
      fewest = count
      shortest = distance
    }
  }
  return best
}

/** Moves down what is in the way of something new, from the top, so that what stands in a column stays in its order. */
function makeRoom(others: readonly PlacedModule[], added: Edges): Map<string, Place> {
  const moved = new Map<string, Place>()
  /** What the rest has to keep away from. */
  const settled = [added]
  for (const { name, place, layout } of others.toSorted((a, b) => a.place.y - b.place.y)) {
    let { y } = place
    for (;;) {
      const edges = getEdges({ x: place.x, y }, layout)
      const blocking = settled.filter((other) => isInTheWay(edges, other))
      if (blocking.length === 0) break
      y = Math.max(...blocking.map(({ bottom }) => bottom)) + gap
    }
    if (y === place.y) continue
    moved.set(name, { x: place.x, y })
    settled.push(getEdges({ x: place.x, y }, layout))
  }
  return moved
}

/** The module at a point, and whether that is on its title. Null if there is none. */
export function findModule(modules: readonly PlacedModule[], point: Place): { name: string; isTitle: boolean } | null {
  for (const { name, place, layout } of modules) {
    const { x, y } = toPixels(place)
    if (point.x >= x && point.x < x + moduleWidth && point.y >= y && point.y < y + layout.height) return { name, isTitle: point.y < y + titleHeight }
  }
  return null
}

/** Finds the port whose area is the nearest to a point. If the point is on one, that is it. */
class PortSearch {
  found: Socket | null = null
  private distance = Infinity
  private portDistance = Infinity

  constructor(private readonly point: Place) {}

  /** `area` is where the pointer means the port, in pixels from the corner of the module, as is the port itself. */
  add({ name, place }: PlacedModule, port: string, { x, y }: Place, area: LayoutBox, reach: number): void {
    const distance = getDistance(place, area, this.point)
    if (distance > reach || distance > this.distance) return
    const corner = toPixels(place)
    // Decides where two areas are equally far away, as at the edge between them.
    const portDistance = Math.hypot(corner.x + x - this.point.x, corner.y + y - this.point.y)
    if (distance === this.distance && portDistance >= this.portDistance) return
    this.found = { instance: name, port }
    this.distance = distance
    this.portDistance = portDistance
  }
}

/** From a point to the nearest one of an area of a module, in pixels. */
function getDistance(place: Place, { x, y, width, height }: LayoutBox, point: Place): number {
  const corner = toPixels(place)
  const [left, top] = [corner.x + x, corner.y + y]
  return Math.hypot(Math.max(left - point.x, point.x - left - width, 0), Math.max(top - point.y, point.y - top - height, 0))
}

/**
 * The port that a press at a point takes hold of, which can also be on its name. Null if there is none. The ports of params only count if
 * they have a cable.
 */
export function findPort(modules: readonly PlacedModule[], point: Place, hasCable: (instance: string, port: string) => boolean): (Socket & { isOutput: boolean }) | null {
  // One for both, so that the nearest one wins where the ports of two modules face each other.
  const search = new PortSearch(point)
  let isOutput = false
  for (const module of modules) {
    for (const port of module.layout.inputs) search.add(module, port.name, port, port.area, startReach)
    for (const { param, port, areas } of module.layout.controls) {
      if (!port || !hasCable(module.name, param.name)) continue
      search.add(module, param.name, port, { x: port.x, y: port.y, width: 0, height: 0 }, startReach)
      const name = areas.at(-1)!
      search.add(module, param.name, port, name, 0)
    }
    const input = search.found
    for (const port of module.layout.outputs) search.add(module, port.name, port, port.area, startReach)
    if (search.found !== input) isOutput = true
    else if (input?.instance === module.name) isOutput = false
  }
  return search.found && { ...search.found, isOutput }
}

/**
 * What the loose end of a cable connects to: an output, or an input or a param. It is the one below the pointer, and otherwise the nearest one
 * that is close enough. `fixed` is where the other end is. Next to that, and in the same module, only what is right below the pointer counts,
 * so that a cable does not connect to a neighbor before it has gone anywhere. On a control that takes no cable, it is nothing.
 */
export function findDropTarget(modules: readonly PlacedModule[], point: Place, isOutput: boolean, fixed: Socket): Socket | null {
  if (modules.some((module) => isOnClosedControl(module, point))) return null
  const own = modules.find(({ name }) => name === fixed.instance)
  const isAtStart = isAtPort(modules, fixed, !isOutput, point)
  const search = new PortSearch(point)
  for (const module of modules) {
    const reach = isAtStart || module === own ? 0 : dropReach
    for (const port of isOutput ? module.layout.outputs : module.layout.inputs) search.add(module, port.name, port, port.area, reach)
    if (isOutput) continue
    for (const { param, port, areas } of module.layout.controls) {
      if (port) for (const area of areas) search.add(module, param.name, port, area, reach)
    }
  }
  return search.found
}

/** Whether a point is where a press takes hold of an input or an output, and not on a param. */
export function isAtPort(modules: readonly PlacedModule[], { instance, port }: Socket, isOutput: boolean, point: Place): boolean {
  const module = modules.find(({ name }) => name === instance)
  const found = (isOutput ? module?.layout.outputs : module?.layout.inputs)?.find(({ name }) => name === port)
  return module !== undefined && found !== undefined && getDistance(module.place, found.area, point) <= startReach
}

/** Whether a point is on a control that takes no cable, such as a menu or a scope. */
function isOnClosedControl({ place, layout }: PlacedModule, point: Place): boolean {
  const corner = toPixels(place)
  const isOn = ({ x, y, width, height }: LayoutBox) => {
    const [left, top] = [corner.x + x, corner.y + y]
    return point.x > left && point.x < left + width && point.y > top && point.y < top + height
  }
  return layout.controls.some((control) => control.port === null && (control.areas.length > 0 ? control.areas : [control]).some(isOn))
}

/** Where the end of a cable is, in pixels. If the module has no such port any more, it is at the side of its title. */
export function findPortPlace({ place, layout }: PlacedModule, port: string, isOutput: boolean): Place {
  const { x: left, y: top } = toPixels(place)
  const found = isOutput
    ? layout.outputs.find(({ name }) => name === port)
    : (layout.inputs.find(({ name }) => name === port) ?? layout.controls.find(({ param }) => param.name === port)?.port)
  const { x, y } = found ?? { x: isOutput ? moduleWidth : 0, y: cellPlaces.port.y - 6 }
  return { x: left + x, y: top + y }
}
