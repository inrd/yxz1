import { expect, test } from 'bun:test'
import { extendTravel, getEdgeSpeed, startTravel } from './edge-scroll'

const everywhere = { min: 0, max: 1000 }

test('nothing scrolls away from the edges', () => {
  expect(getEdgeSpeed(500, everywhere, 0, 1000)).toBe(0)
  expect(getEdgeSpeed(60, everywhere, 0, 1000)).toBe(0)
})

test('it scrolls towards the edge, faster the closer that is, and not faster beyond it', () => {
  const speeds = [960, 980, 1000].map((position) => getEdgeSpeed(position, everywhere, 0, 1000))
  expect(speeds[0]).toBeGreaterThan(0)
  expect(speeds[1]).toBeGreaterThan(speeds[0]!)
  expect(speeds[2]).toBeGreaterThan(speeds[1]!)
  expect(getEdgeSpeed(1400, everywhere, 0, 1000)).toBe(speeds[2]!)
  expect(getEdgeSpeed(20, everywhere, 0, 1000)).toBeCloseTo(-speeds[1]!)
})

test('what is picked up near an edge only scrolls when it gets closer to that', () => {
  expect(getEdgeSpeed(980, { min: 980, max: 980 }, 0, 1000)).toBe(0)
  expect(getEdgeSpeed(975, { min: 975, max: 980 }, 0, 1000)).toBe(0)
  expect(getEdgeSpeed(990, { min: 980, max: 990 }, 0, 1000)).toBeGreaterThan(0)
  // Once it was away from the edge, that is like any other.
  expect(getEdgeSpeed(980, { min: 500, max: 980 }, 0, 1000)).toBe(getEdgeSpeed(980, everywhere, 0, 1000))
})

test('what comes in across an edge only scrolls once it has been further inside', () => {
  let travel = startTravel(2)
  expect(getEdgeSpeed(2, travel, 0, 1000)).toBe(0)
  travel = extendTravel(travel, 30)
  expect(getEdgeSpeed(30, travel, 0, 1000)).toBe(0)
  travel = extendTravel(travel, 10)
  expect(travel).toEqual({ min: 2, max: 30 })
  expect(getEdgeSpeed(10, travel, 0, 1000)).toBeLessThan(0)
})
