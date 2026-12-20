import { expect, test } from 'bun:test'
import { DropoutDetector } from './dropouts'

/** The state after each update, with one update every half second from 0.5 s on. */
function detect(counts: readonly number[], startCount = 0): boolean[] {
  const detector = new DropoutDetector(startCount, 0)
  return counts.map((count, index) => detector.update(count, (index + 1) / 2))
}

test('reports nothing without dropouts', () => {
  expect(detect(new Array(20).fill(0))).not.toContain(true)
})

test('does not report dropouts from before it was created', () => {
  expect(detect(new Array(20).fill(500), 500)).not.toContain(true)
})

test('ignores dropouts right after the start', () => {
  expect(detect([0, 2, 2, 2, 2, 2, 2, 2])).not.toContain(true)
})

test('reports a dropout for 3 seconds', () => {
  const states = detect([0, 0, 0, 0, 0, 1, ...new Array(8).fill(1)])
  expect(states.indexOf(true)).toBe(5)
  expect(states.lastIndexOf(true)).toBe(10)
})

test('stays on while the count rises once per second', () => {
  const states = detect(Array.from({ length: 30 }, (_, i) => Math.floor(i / 2) * 170))
  expect(states.slice(4)).not.toContain(false)
})

test('ignores what happened while the page was not running', () => {
  const detector = new DropoutDetector(0, 0)
  expect(detector.update(0, 1)).toBe(false)
  expect(detector.update(900, 60)).toBe(false)
  expect(detector.update(900, 60.5)).toBe(false)
  expect(detector.update(901, 61)).toBe(true)
})
