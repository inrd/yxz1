import { expect, test } from 'bun:test'
import { formatCable, getCableDistance } from './cable-shape'

const [from, to] = [{ x: 0, y: 0 }, { x: 200, y: 0 }]

test('a cable starts and ends at its ports', () => {
  expect(formatCable({ x: 1.23, y: 2 }, { x: 30, y: 40 })).toMatch(/^M1.2 2C.* 30 40$/)
  expect(getCableDistance(from, to, from)).toBe(0)
  expect(getCableDistance(from, to, to)).toBeCloseTo(0)
})

test('it hangs down between them, the lower the longer it is', () => {
  // Three quarters of how far the points of the curve hang.
  expect(getCableDistance(from, to, { x: 100, y: 0.75 * (16 + 0.22 * 200) })).toBeLessThan(0.5)
  expect(getCableDistance(from, to, { x: 100, y: 0 })).toBeGreaterThan(30)
  expect(getCableDistance({ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 2500, y: 0.75 * 110 })).toBeLessThan(1)
})

test('one without a length can be measured too', () => {
  expect(getCableDistance(from, from, { x: 0, y: -10 })).toBeCloseTo(10)
})
