import { expect, test } from 'bun:test'
import { createFinder } from '../graph/test-utils'
import { screenshotGraph } from '../scripts/screenshot-graph'
import { emptyLayout, gridUnit, inputLayout, layOutModule, outputLayout } from './module-layout'
import type { PlacedModule } from './module-places'
import { tidyModules } from './tidy-modules'

/** Nine steps of the grid high, and 33 wide, so with the gaps, the next ones are 10 below and 34 beside. */
const layout = { ...emptyLayout, height: 9 * gridUnit }

const createModules = (places: Array<[x: number, y: number]>): PlacedModule[] => places.map(([x, y], i) => ({ name: `m${i}`, place: { x, y }, layout }))

const tidy = (...places: Array<[x: number, y: number]>) => Array.from(tidyModules(createModules(places)).values(), ({ x, y }) => [x, y])

test('modules that are roughly in columns and rows get in line', () => {
  expect(tidy([1, 2], [38, 0], [3, 14], [36, 13])).toEqual([[0, 0], [34, 0], [0, 10], [34, 10]])
})

test('a column keeps its order without overlaps, whatever the order in the graph is', () => {
  expect(tidy([4, 12], [0, 0], [2, 5])).toEqual([[0, 20], [0, 0], [0, 10]])
})

test('modules that overlap sideways become neighbors', () => {
  expect(tidy([0, 0], [20, 1], [44, 0])).toEqual([[0, 0], [34, 0], [68, 0]])
  // The ones in the middle are closer to each other than to the rest.
  expect(tidy([0, 0], [16, 0], [18, 20], [34, 0])).toEqual([[0, 0], [34, 0], [34, 20], [68, 0]])
})

test('small gaps go away, and larger free areas stay, but not those above and to the left of everything', () => {
  expect(tidy([50, 40], [90, 40], [50, 53])).toEqual([[0, 0], [34, 0], [0, 10]])
  expect(tidy([0, 0], [70, 0], [0, 40])).toEqual([[0, 0], [68, 0], [0, 40]])
})

test('a module that is in line with a neighbor stays there, rather than close the gap above it', () => {
  const [a, b, c, d] = createModules([[0, 0], [34, 0], [0, 16], [34, 16]])
  const tall = { ...a!, layout: { ...layout, height: 15 * gridUnit } }
  expect(tidyModules([tall, b!, c!, d!]).get('m3')).toEqual({ x: 34, y: 16 })
})

test('an empty canvas has no places', () => {
  expect(tidyModules([])).toEqual(new Map())
})

test('a patch that is tidy already stays as it is', () => {
  const findMachine = createFinder()
  const { instances, input, output } = screenshotGraph
  const modules: PlacedModule[] = [
    { name: 'in', place: input, layout: inputLayout },
    { name: 'out', place: output, layout: outputLayout },
    ...instances.map(({ name, machine, x, y }) => ({ name, place: { x, y }, layout: layOutModule(findMachine(machine)!.patch!) })),
  ]
  expect(tidyModules(modules)).toEqual(new Map(modules.map(({ name, place }) => [name, place])))
})

test('nothing overlaps, and doing it again changes nothing, wherever the modules are', () => {
  let seed = 1
  const random = (count: number) => (seed = (seed * 48271) % 2147483647) % count
  for (let round = 0; round < 500; round++) {
    const modules = Array.from({ length: 2 + random(20) }, (_, i): PlacedModule => ({ name: `m${i}`, place: { x: random(150), y: random(120) }, layout: { ...layout, height: 48 + random(400) } }))
    const places = tidyModules(modules)
    const boxes = modules.map(({ name, layout }) => ({ ...places.get(name)!, height: layout.height / gridUnit }))
    for (const [i, a] of boxes.entries()) {
      expect([a.x / 34, a.y].every((value) => Number.isInteger(value) && value >= 0)).toBe(true)
      expect(boxes.slice(i + 1).some((b) => a.x === b.x && a.y < b.y + b.height + 1 && b.y < a.y + a.height + 1)).toBe(false)
    }
    expect(tidyModules(modules.map((module) => ({ ...module, place: places.get(module.name)! })))).toEqual(places)
  }
})
