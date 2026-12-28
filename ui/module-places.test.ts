import { expect, test } from 'bun:test'
import { createFinder } from '../graph/test-utils'
import { emptyLayout, gridUnit, layOutModule } from './module-layout'
import { dropReach, findDropTarget, findLanding, findModule, findPort, findPortPlace, toPixels, toPlace, type PlacedModule } from './module-places'

/** Nine steps of the grid high, and 33 wide, so with the gaps, the next ones are 10 below and 34 beside. */
const layout = { ...emptyLayout, height: 9 * gridUnit }

const place = (...places: Array<[x: number, y: number]>): PlacedModule[] => places.map(([x, y], i) => ({ name: `m${i}`, place: { x, y }, layout }))

const land = (others: PlacedModule[], x: number, y: number) => {
  const landing = findLanding(others, layout, { x, y })
  return [landing.x, landing.y]
}

test('a place is the same after a way through pixels, and never lies outside', () => {
  for (const place of [{ x: 0, y: 0 }, { x: 3, y: 17.5 }]) expect(toPlace(toPixels(place))).toEqual(place)
  expect(toPlace({ x: -500, y: -20 })).toEqual({ x: 0, y: 0 })
})

test('without neighbors, a module lands on the nearest step of the grid', () => {
  expect(land([], 5.4, 7.6)).toEqual([5, 8])
  expect(land(place([200, 200]), 5.4, 7.6)).toEqual([5, 8])
})

test('its left edge goes in line with that of a neighbor above or below', () => {
  expect(land(place([20, 0]), 21.6, 14)).toEqual([20, 14])
  expect(land(place([20, 30]), 18.4, 14)).toEqual([20, 14])
  expect(land(place([20, 0]), 22.4, 14)).toEqual([22, 14])
  // Too far away to be a neighbor.
  expect(land(place([20, 0]), 21, 60)).toEqual([21, 60])
})

test('it keeps the usual gap beside and below a neighbor', () => {
  expect(land(place([40, 40]), 75.4, 43)).toEqual([74, 43])
  expect(land(place([40, 40]), 5, 43)).toEqual([6, 43])
  expect(land(place([40, 40]), 50, 51.4)).toEqual([50, 50])
  expect(land(place([40, 40]), 50, 29)).toEqual([50, 30])
})

test('on another module, it goes to the nearest free place, by the shortest way', () => {
  expect(land(place([40, 40]), 45, 46)).toEqual([45, 50])
  expect(land(place([40, 40]), 45, 33)).toEqual([45, 30])
  expect(land(place([40, 40]), 71, 41)).toEqual([74, 41])
  // There is no room above, and not enough between the two.
  expect(land(place([0, 2], [0, 16]), 8, 3)).toEqual([8, 26])
})

test('wherever it is dropped, it has a free place with a gap on the grid', () => {
  const others = place([0, 0], [34, 0], [5, 12], [40, 14], [80, 3], [0, 30], [34, 26])
  for (let x = 0; x < 120; x += 3.7) {
    for (let y = 0; y < 50; y += 2.3) {
      const [left, top] = land(others, x, y) as [number, number]
      expect([left, top].every((value) => Number.isInteger(value) && value >= 0)).toBe(true)
      expect(others.every(({ place }) => Math.abs(place.x - left) >= 34 || Math.abs(place.y - top) >= 10)).toBe(true)
    }
  }
})

const layoutOf = (machine: string) => layOutModule(createFinder()(machine)!.patch!)
const modules: PlacedModule[] = [
  { name: 'fm', place: { x: 0, y: 0 }, layout: layoutOf('FM') },
  { name: 'mixer', place: { x: 34, y: 3 }, layout: layoutOf('Mixer') },
]
const [fm, mixer] = modules as [PlacedModule, PlacedModule]

test('finds the ports where the cables end', () => {
  expect(findPort(modules, findPortPlace(fm, 'signal', true), () => false)).toEqual({ instance: 'fm', port: 'signal', isOutput: true })
  expect(findPort(modules, findPortPlace(mixer, 'b', false), () => false)).toEqual({ instance: 'mixer', port: 'b', isOutput: false })
})

test('a param only has a port to take hold of while it has a cable', () => {
  const place = findPortPlace(fm, 'depth', false)
  expect(findPort(modules, place, () => false)).toBeNull()
  expect(findPort(modules, place, (instance, port) => instance === 'fm' && port === 'depth')).toEqual({ instance: 'fm', port: 'depth', isOutput: false })
})

/** From an output that is far away, or for one, from such an input. */
const elsewhere = { instance: 'elsewhere', port: 'signal' }
const drop = (x: number, y: number, isOutput = false, fixed = elsewhere) => findDropTarget(modules, { x, y }, isOutput, fixed)

/** Everything that a cable can connect to, with its area on the canvas. */
const listAreas = (isOutput: boolean) =>
  modules.flatMap(({ name: instance, place, layout }) => {
    const corner = toPixels(place)
    const ports = isOutput
      ? layout.outputs.map(({ name, area }) => ({ port: name, area }))
      : [...layout.inputs.map(({ name, area }) => ({ port: name, area })), ...layout.controls.flatMap(({ param, port, areas }) => (port ? areas.map((area) => ({ port: param.name, area })) : []))]
    return ports.map(({ port, area: { x, y, width, height } }) => ({ socket: { instance, port }, left: corner.x + x, top: corner.y + y, width, height }))
  })

test('everywhere on a port, its name or the cell of a control, a cable connects to that', () => {
  for (const isOutput of [false, true]) {
    for (const { socket, left, top, width, height } of listAreas(isOutput)) {
      for (const x of [0.02, 0.3, 0.7, 0.98]) {
        for (const y of [0.02, 0.3, 0.7, 0.98]) expect(drop(left + x * width, top + y * height, isOutput)).toEqual(socket)
      }
      const module = modules.find(({ name }) => name === socket.instance)!
      const { x, y } = findPortPlace(module, socket.port, isOutput)
      expect(drop(x, y, isOutput)).toEqual(socket)
    }
  }
})

test('beside and between them, it connects to the nearest one that is close enough', () => {
  for (const isOutput of [false, true]) {
    const areas = listAreas(isOutput)
    for (let x = -10; x < 640; x += 7) {
      for (let y = -10; y < 480; y += 7) {
        const distances = areas.map(({ left, top, width, height }) => Math.hypot(Math.max(left - x, x - left - width, 0), Math.max(top - y, y - top - height, 0)))
        const nearest = Math.min(...distances)
        const found = drop(x, y, isOutput)
        if (nearest > dropReach) expect(found).toBeNull()
        else expect(areas.filter((_, i) => distances[i] === nearest).map(({ socket }) => socket)).toContainEqual(found!)
      }
    }
  }
})

test('a cable connects from outside of a module too', () => {
  const { x, y } = findPortPlace(mixer, 'b', false)
  const edge = toPixels(mixer.place).x
  expect(drop(edge - 3, y)).toEqual({ instance: 'mixer', port: 'b' })
  const { x: right, y: bottom } = findPortPlace(mixer, 'send', true)
  expect(drop(right + 25, bottom + 10, true)).toEqual({ instance: 'mixer', port: 'send' })
  expect(drop(right + 45, bottom + 10, true)).toBeNull()
  // The letter of the input is not below the port of the control next to it.
  expect(drop(x + 12, y)).toEqual({ instance: 'mixer', port: 'b' })
  expect(drop(x + 16, y)).toEqual({ instance: 'mixer', port: 'levelB' })
})

test('where nothing is close, a cable connects to nothing', () => {
  expect(drop(3000, 3000)).toBeNull()
  const { x, y } = findPortPlace(mixer, 'a', false)
  expect(drop(x, y, true)).toBeNull()
})

test('at its start, a cable does not connect to a neighbor, and in its own module only to what is right below the pointer', () => {
  const fixed = { instance: 'fm', port: 'signal' }
  const { x, y } = findPortPlace(fm, 'signal', true)
  expect(drop(x, y)).not.toBeNull()
  expect(drop(x, y, false, fixed)).toBeNull()
  expect(drop(x + 14, y, false, fixed)).toBeNull()
  const depth = findPortPlace(fm, 'depth', false)
  expect(drop(depth.x, depth.y, false, fixed)).toEqual({ instance: 'fm', port: 'depth' })
  expect(drop(toPixels(fm.place).x + 2, toPixels(fm.place).y + 5, false, fixed)).toBeNull()
})

test('a press on the name of a port takes hold of it too', () => {
  const none = () => false
  for (const isOutput of [false, true]) {
    for (const { socket, left, top, width, height } of listAreas(isOutput)) {
      const module = modules.find(({ name }) => name === socket.instance)!
      const isParam = module.layout.controls.some(({ param }) => param.name === socket.port)
      // On the control itself, a press is for that.
      if (isParam && height > 16) continue
      for (const x of [0.05, 0.5, 0.95]) {
        const found = findPort(modules, { x: left + x * width, y: top + 0.5 * height }, isParam ? (instance, port) => instance === socket.instance && port === socket.port : none)
        expect(found).toEqual({ ...socket, isOutput })
      }
    }
  }
})

test('a cable to a port that is gone ends at the title', () => {
  const { x, y } = findPortPlace(mixer, 'gone', false)
  expect({ x, y }).toEqual({ x: toPixels(mixer.place).x, y: toPixels(mixer.place).y + 10 })
})

test('finds the module at a point, and its title', () => {
  const { x, y } = toPixels(mixer.place)
  expect(findModule(modules, { x: x + 1, y: y + 1 })).toEqual({ name: 'mixer', isTitle: true })
  expect(findModule(modules, { x: x + 1, y: y + 30 })).toEqual({ name: 'mixer', isTitle: false })
  expect(findModule(modules, { x: x + 1, y: y - 1 })).toBeNull()
})
