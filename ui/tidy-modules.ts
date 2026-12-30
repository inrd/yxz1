import type { Place } from '../graph/graph'
import { gridUnit, moduleWidth } from './module-layout'
import { gap, isSamePlace, type PlacedModule } from './module-places'

const columnWidth = moduleWidth / gridUnit + gap

/** How far apart the left edges of modules can be that still stand in the same column, in steps of the grid. */
const columnReach = columnWidth / 2

/** Up to how far a module moves up or down to be in line with others, in steps of the grid. */
const rowReach = 8

/** One pass can bring modules close to others that they were not in line with before. It mostly takes two or three. */
const passes = 20

/**
 * Lines modules up without changing how they are arranged, and gives the place of each by its name. Those that are roughly below each
 * other become a column, in the same order, without overlaps. In a column, a module goes right below the one above it or in line with
 * the top of a neighbor, whichever is nearer. Larger free areas stay. Doing it again changes nothing.
 */
export function tidyModules(modules: readonly PlacedModule[]): Map<string, Place> {
  let placed = modules
  for (let pass = 0; pass < passes; pass++) {
    const before = placed
    placed = alignRows(alignColumns(placed))
    if (placed.every(({ place }, i) => isSamePlace(place, before[i]!.place))) break
  }
  return new Map(placed.map(({ name, place }) => [name, place]))
}

function alignColumns(modules: readonly PlacedModule[]): PlacedModule[] {
  const lefts = new Map<PlacedModule, number>()
  let left = 0
  let previous: number | null = null
  for (const column of findColumns(modules)) {
    const middle = average(column)
    // An empty column stays, but a part of one does not.
    if (previous !== null) left += Math.max(Math.round((middle - previous) / columnWidth), 1) * columnWidth
    previous = middle
    for (const module of column) lefts.set(module, left)
  }
  return modules.map((module) => ({ ...module, place: { x: lefts.get(module)!, y: module.place.y } }))
}

/** The modules in groups that become a column each, from the left. The closest ones come together first. */
function findColumns(modules: readonly PlacedModule[]): PlacedModule[][] {
  const columns = modules.toSorted((a, b) => a.place.x - b.place.x).map((module) => [module])
  for (;;) {
    let closest = -1
    let shortest = Infinity
    for (let i = 0; i < columns.length - 1; i++) {
      const [column, next] = [columns[i]!, columns[i + 1]!]
      const distance = average(next) - average(column)
      if (next.at(-1)!.place.x - column[0]!.place.x >= columnReach || distance >= shortest) continue
      closest = i
      shortest = distance
    }
    if (closest < 0) return columns
    columns.splice(closest, 2, [...columns[closest]!, ...columns[closest + 1]!])
  }
}

function average(column: readonly PlacedModule[]): number {
  return column.reduce((sum, { place }) => sum + place.x, 0) / column.length
}

function alignRows(modules: readonly PlacedModule[]): PlacedModule[] {
  const top = Math.min(...modules.map(({ place }) => place.y))
  const tops = new Map<PlacedModule, number>()
  /** Where the next module of a column can start, by the left edge of the column. */
  const bottoms = new Map<number, number>()
  for (const module of modules.toSorted((a, b) => a.place.y - b.place.y || a.place.x - b.place.x)) {
    const { x } = module.place
    const bottom = bottoms.get(x) ?? 0
    const wanted = Math.max(module.place.y - top, bottom)
    let y = Math.round(wanted)
    let distance = rowReach
    for (const other of [bottom, ...tops.values()]) {
      if (other < bottom || Math.abs(other - wanted) >= distance) continue
      y = other
      distance = Math.abs(other - wanted)
    }
    tops.set(module, y)
    bottoms.set(x, y + Math.ceil(module.layout.height / gridUnit) + gap)
  }
  return modules.map((module) => ({ ...module, place: { x: module.place.x, y: tops.get(module)! } }))
}
