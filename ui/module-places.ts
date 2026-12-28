import type { Place, Socket } from '../graph/graph'
import { cellPlaces, gridUnit, moduleWidth, titleHeight, type LayoutBox, type ModuleLayout } from './module-layout'

/** From the edge of the canvas to the first place, in pixels. */
const canvasMargin = 8

/** Between neighbors, in steps of the grid. */
const gap = 1

/** How close an edge has to be to where a neighbor wants it, in pixels. More than half a step, to which it is rounded anyway. */
const attraction = 14

/** How far apart modules can be and still have their left edges in line, in steps of the grid. */
const neighborhood = 15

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

/**
 * Where a module lands that is held at any place: on the grid, next to a neighbor if it is almost there, and if that is not free, at the
 * nearest place that is. The others stay where they are.
 */
export function findLanding(others: readonly PlacedModule[], layout: ModuleLayout, held: Place): Place {
  const taken = others.map(({ place, layout }) => getEdges(place, layout))
  return findFreePlace(taken, layout, attract(taken, layout, held))
}

function attract(others: readonly Edges[], layout: ModuleLayout, held: Place): Place {
  const own = getEdges(held, layout)
  const [width, height] = [own.right - own.left, own.bottom - own.top]
  const isBeside = (other: Edges) => own.top < other.bottom && own.bottom > other.top
  const isNear = (other: Edges) => own.top < other.bottom + neighborhood && own.bottom > other.top - neighborhood
  const x = findNearest(held.x, others.flatMap((other) => [...(isNear(other) ? [other.left] : []), ...(isBeside(other) ? [other.right + gap, other.left - gap - width] : [])]))
  const isAboveOrBelow = (other: Edges) => x < other.right && x + width > other.left
  const y = findNearest(held.y, others.filter(isAboveOrBelow).flatMap((other) => [other.bottom + gap, other.top - gap - height]))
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

/** The nearest place without a neighbor closer than the gap. */
function findFreePlace(others: readonly Edges[], layout: ModuleLayout, wanted: Place): Place {
  const { right: width, bottom: height } = getEdges({ x: 0, y: 0 }, layout)
  /** Each module keeps the corner of this one out of an area. Its edges are free. */
  const areas = others.map((other) => ({ left: other.left - gap - width, right: other.right + gap, top: other.top - gap - height, bottom: other.bottom + gap }))
  const isFree = (x: number, y: number) => areas.every(({ left, right, top, bottom }) => x <= left || x >= right || y <= top || y >= bottom)
  if (isFree(wanted.x, wanted.y)) return wanted
  // The nearest free place is straight away from the wanted one at the edge of an area, or where the edges of two of them cross.
  const xs = [wanted.x, ...areas.flatMap(({ left, right }) => [left, right])].filter((x) => x >= 0)
  const ys = [wanted.y, ...areas.flatMap(({ top, bottom }) => [top, bottom])].filter((y) => y >= 0)
  let nearest = wanted
  let distance = Infinity
  for (const x of xs) {
    for (const y of ys) {
      const next = Math.hypot(x - wanted.x, y - wanted.y)
      if (next >= distance || !isFree(x, y)) continue
      nearest = { x, y }
      distance = next
    }
  }
  return nearest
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
 * so that a cable does not connect to a neighbor before it has gone anywhere.
 */
export function findDropTarget(modules: readonly PlacedModule[], point: Place, isOutput: boolean, fixed: Socket): Socket | null {
  const own = modules.find(({ name }) => name === fixed.instance)
  const start = (isOutput ? own?.layout.inputs : own?.layout.outputs)?.find(({ name }) => name === fixed.port)
  const isAtStart = own && start ? getDistance(own.place, start.area, point) <= startReach : false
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

/** Where the end of a cable is, in pixels. If the module has no such port any more, it is at the side of its title. */
export function findPortPlace({ place, layout }: PlacedModule, port: string, isOutput: boolean): Place {
  const { x: left, y: top } = toPixels(place)
  const found = isOutput
    ? layout.outputs.find(({ name }) => name === port)
    : (layout.inputs.find(({ name }) => name === port) ?? layout.controls.find(({ param }) => param.name === port)?.port)
  const { x, y } = found ?? { x: isOutput ? moduleWidth : 0, y: cellPlaces.port.y - 6 }
  return { x: left + x, y: top + y }
}
