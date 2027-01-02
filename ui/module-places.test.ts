import { expect, test } from 'bun:test'
import { createFinder } from '../graph/test-utils'
import { emptyLayout, gridUnit, layOutModule } from './module-layout'
import { dropReach, findDropTarget, findLanding, findModule, findPort, findPortPlace, isAtPort, landBelow, stayInPlace, toPixels, toPlace, type PlacedModule } from './module-places'

/** Nine steps of the grid high, and 33 wide, so with the gaps, the next ones are 10 below and 34 beside. */
const layout = { ...emptyLayout, height: 9 * gridUnit }

const place = (...places: Array<[x: number, y: number]>): PlacedModule[] => places.map(([x, y], i) => ({ name: `m${i}`, place: { x, y }, layout }))

const land = (others: PlacedModule[], x: number, y: number) => {
  const { place } = findLanding(others, layout, { x, y })
  return [place.x, place.y]
}

/** Where the others go that make room, by their names. */
const makeRoom = (others: PlacedModule[], x: number, y: number) => Object.fromEntries(Array.from(findLanding(others, layout, { x, y }).moved, ([name, { x, y }]) => [name, [x, y]]))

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

test('its top edge goes in line with that of a neighbor beside it, but only the nearest one counts', () => {
  expect(land(place([40, 40]), 74.3, 41.6)).toEqual([74, 40])
  expect(land(place([40, 40]), 6, 38.4)).toEqual([6, 40])
  // With some room between them too, but not from far away.
  expect(land(place([40, 40]), 80, 41.6)).toEqual([80, 40])
  expect(land(place([40, 40]), 100, 41.4)).toEqual([100, 41])
  // Between two neighbors, it only changes sides once.
  const tops = Array.from({ length: 31 }, (_, i) => land(place([0, 20], [68, 23]), 34, 20 + i / 10)[1]!)
  expect(tops).toEqual(tops.toSorted((a, b) => a - b))
  expect(new Set(tops)).toEqual(new Set([20, 23]))
})

test('it slides off a neighbor that it only just touches', () => {
  for (const [x, y, landing] of [[45, 46, [45, 50]], [45, 34, [45, 30]], [71, 43, [74, 43]], [10, 43, [6, 43]]] as const) {
    expect(land(place([40, 40]), x, y)).toEqual([...landing])
    expect(makeRoom(place([40, 40]), x, y)).toEqual({})
  }
})

test('without room, it lands where it is, and what is in its way moves down, with what is in the way of that', () => {
  expect(land(place([40, 40]), 50, 41)).toEqual([50, 41])
  expect(makeRoom(place([40, 40]), 50, 41)).toEqual({ m0: [40, 51] })
  // The third one is far enough away, and the last one stands beside them.
  expect(makeRoom(place([40, 40], [40, 50], [40, 80], [74, 40]), 40, 38)).toEqual({ m0: [40, 48], m1: [40, 58] })
  // The order of a column stays, whatever that in the list is.
  expect(makeRoom(place([40, 50], [40, 60], [40, 40]), 40, 40)).toEqual({ m2: [40, 50], m0: [40, 60], m1: [40, 70] })
  // It goes below the upper one, so that only the other one has to move.
  expect(land(place([0, 2], [0, 14]), 8, 9)).toEqual([8, 12])
  expect(makeRoom(place([0, 2], [0, 14]), 8, 9)).toEqual({ m1: [0, 22] })
})

test('a module that gets higher stays where it is, and only what is in its way moves down', () => {
  const higher = { ...emptyLayout, height: 15 * gridUnit }
  const { place: stayed, moved } = stayInPlace(place([40, 50], [40, 60], [74, 42]), higher, { x: 40, y: 40 })
  expect(stayed).toEqual({ x: 40, y: 40 })
  expect(Object.fromEntries(moved)).toEqual({ m0: { x: 40, y: 56 }, m1: { x: 40, y: 66 } })
})

test('a duplicate lands right below the original, and only what is in its way moves down', () => {
  const modules = place([40, 40], [40, 50], [74, 50])
  const { place: below, moved } = landBelow(modules, modules[0]!)
  expect(below).toEqual({ x: 40, y: 50 })
  expect(Object.fromEntries(moved)).toEqual({ m1: { x: 40, y: 60 } })
})

test('a module does not snap back to where it was, unless it hardly moved', () => {
  // Those around the place where it was, with the usual gaps.
  const others = place([34, 10], [34, 30], [0, 20], [68, 20])
  const start = { x: 34, y: 20 }
  const move = (x: number, y: number) => {
    const { place, moved } = findLanding(others, layout, { x: start.x + x, y: start.y + y }, start)
    return { place: [place.x - start.x, place.y - start.y], moved: Object.fromEntries(Array.from(moved, ([name, { x, y }]) => [name, [x, y]])) }
  }
  expect(move(0.3, 0.4)).toEqual({ place: [0, 0], moved: {} })
  // It would only be in the way of others there.
  expect(move(0, 1.9)).toEqual({ place: [0, 0], moved: {} })
  expect(move(0, 3)).toEqual({ place: [0, 3], moved: { m1: [34, 33] } })
  // Without going sideways, although the hand did.
  expect(move(1.5, 3)).toEqual({ place: [0, 3], moved: { m1: [34, 33] } })
  for (let angle = 0; angle < 360; angle += 5) {
    for (const distance of [2.5, 3, 4, 5]) {
      const [x, y] = [Math.cos((angle * Math.PI) / 180) * distance, Math.sin((angle * Math.PI) / 180) * distance]
      expect(move(x, y).place, `${angle}, ${distance}`).not.toEqual([0, 0])
    }
  }
  // With room around it, a single step is enough.
  expect(findLanding(place([0, 0]), layout, { x: 41, y: 0 }, { x: 40, y: 0 }).place).toEqual({ x: 41, y: 0 })
})

test('modules that overlap already stay where they are, unless they are in the way', () => {
  const others = place([0, 0], [0, 4], [100, 40])
  expect(makeRoom(others, 60, 3)).toEqual({})
  expect(makeRoom(others, 100, 40)).toEqual({ m2: [100, 50] })
})

test('wherever it is dropped, it lands close to there, and nothing overlaps afterwards', () => {
  const others = place([0, 0], [34, 0], [5, 12], [40, 14], [80, 3], [0, 30], [34, 26])
  for (let x = 0; x < 120; x += 0.77) {
    for (let y = 0; y < 50; y += 1.13) {
      const { place, moved } = findLanding(others, layout, { x, y })
      expect(Math.max(Math.abs(place.x - x), Math.abs(place.y - y))).toBeLessThanOrEqual(6)
      const places = [place, ...others.map(({ name, place }) => moved.get(name) ?? place)]
      for (const [i, a] of places.entries()) {
        expect([a.x, a.y].every((value) => Number.isInteger(value) && value >= 0)).toBe(true)
        for (const b of places.slice(i + 1)) expect(Math.abs(a.x - b.x) >= 34 || Math.abs(a.y - b.y) >= 10).toBe(true)
      }
      // They only ever go down.
      for (const { name, place } of others) if (moved.has(name)) expect(moved.get(name)!.x === place.x && moved.get(name)!.y > place.y).toBe(true)
    }
  }
})

/** The automatic layout, so that these places do not change with the panel of a machine. */
const layoutOf = (machine: string) => layOutModule({ ...createFinder()(machine)!.patch!, panel: null })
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

test('on a menu, a table, a curve or a scope, a cable connects to nothing, although a port is close', () => {
  const machines = ['Clock', 'Arpeggio', 'Granular', 'LFO']
  for (const [i, name] of machines.entries()) {
    const module = { name, place: { x: 34 * i, y: 2 }, layout: layoutOf(name) }
    const corner = toPixels(module.place)
    const closed = module.layout.controls.filter(({ port }) => port === null)
    expect(closed.length).toBeGreaterThan(0)
    for (const control of closed) {
      for (const { x, y, width, height } of control.areas.length > 0 ? control.areas : [control]) {
        for (const isOutput of [false, true]) {
          for (const share of [0.02, 0.5, 0.98]) {
            const point = { x: corner.x + x + share * width, y: corner.y + y + share * height }
            expect(findDropTarget([module, fm], point, isOutput, elsewhere)).toBeNull()
          }
        }
      }
    }
  }
})

test('tells whether a point is at a port', () => {
  const { x, y } = findPortPlace(fm, 'signal', true)
  expect(isAtPort(modules, { instance: 'fm', port: 'signal' }, true, { x: x + 10, y })).toBe(true)
  expect(isAtPort(modules, { instance: 'fm', port: 'signal' }, true, { x: x + 30, y })).toBe(false)
  expect(isAtPort(modules, { instance: 'fm', port: 'signal' }, false, { x, y })).toBe(false)
  expect(isAtPort(modules, { instance: 'gone', port: 'signal' }, true, { x, y })).toBe(false)
})
