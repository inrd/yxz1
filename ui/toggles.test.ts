import { expect, test } from 'bun:test'
import { isToggle, listPlaces } from './toggles'

test('only a param from 0 to 1 in steps of 1 is a toggle', () => {
  expect(isToggle({ min: 0, max: 1, step: 1 })).toBe(true)
  expect(isToggle({ min: 0, max: 1 })).toBe(false)
  expect(isToggle({ min: 0, max: 1, step: 0.5 })).toBe(false)
  expect(isToggle({ min: 0, max: 2, step: 1 })).toBe(false)
  expect(isToggle({ min: -1, max: 0, step: 1 })).toBe(false)
  expect(isToggle({ min: 1, max: 2, step: 1 })).toBe(false)
})

test('a drag has places close to each other, up to its end', () => {
  const places = listPlaces([10, 20], [70, 100])
  expect(places.at(-1)).toEqual([70, 100])
  let last = [10, 20]
  for (const [x, y] of places) {
    expect(Math.hypot(x - last[0]!, y - last[1]!)).toBeLessThanOrEqual(4 + 1e-9)
    last = [x, y]
  }
  expect(listPlaces([5, 5], [5, 5])).toEqual([[5, 5]])
})
