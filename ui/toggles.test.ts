import { expect, test } from 'bun:test'
import { listPlaces } from './toggles'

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
