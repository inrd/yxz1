import { describe, expect, test } from 'bun:test'
import { findSlider, traceLine } from './slider-line'

test('finds the slider at a point, also outside of the row', () => {
  expect([-3, 0, 0.9, 1, 3.999, 4, 9].map((x) => findSlider({ x, y: 0 }, 4))).toEqual([0, 0, 0, 1, 3, 3, 3])
})

describe('a line across the sliders', () => {
  test('sets a single one to where it ends', () => {
    expect(traceLine({ x: 2.1, y: 0.1 }, { x: 2.1, y: 0.7 }, 8)).toEqual([[2, 0.7]])
    expect(traceLine({ x: 2.1, y: 0.1 }, { x: 2.9, y: 0.7 }, 8)).toEqual([[2, 0.7]])
  })

  test('passes the center of each one, in both directions', () => {
    expect(traceLine({ x: 0.5, y: 0 }, { x: 4.5, y: 1 }, 8)).toEqual([[0, 0], [1, 0.25], [2, 0.5], [3, 0.75], [4, 1]])
    expect(traceLine({ x: 4.5, y: 1 }, { x: 0.5, y: 0 }, 8)).toEqual([[4, 1], [3, 0.75], [2, 0.5], [1, 0.25], [0, 0]])
  })

  test('stays between the heights of its ends', () => {
    expect(traceLine({ x: 0.9, y: 0.2 }, { x: 1.1, y: 0.4 }, 8)).toEqual([[0, 0.2], [1, 0.4]])
  })

  test('is limited to the row and the travel', () => {
    expect(traceLine({ x: -2, y: 0.5 }, { x: -1, y: 3 }, 4)).toEqual([[0, 1]])
    expect(traceLine({ x: 2.5, y: 0 }, { x: 20, y: -5 }, 4)).toEqual([[2, 0], [3, 0]])
    const all = traceLine({ x: -100, y: -100 }, { x: 100, y: 100 }, 4)
    expect(all.map(([i]) => i)).toEqual([0, 1, 2, 3])
    expect(all.every(([, y]) => y >= 0 && y <= 1)).toBe(true)
  })

  test('skips none, however it moves', () => {
    let x = 0.5
    for (const next of [63.5, 3.2, 3.9, 40, 40, 12.01, 0]) {
      const passed = traceLine({ x, y: 0.3 }, { x: next, y: 0.6 }, 64).map(([i]) => i)
      const low = Math.floor(Math.min(x, next))
      expect(passed.toSorted((a, b) => a - b)).toEqual(Array.from({ length: Math.floor(Math.max(x, next)) - low + 1 }, (_, i) => low + i))
      x = next
    }
  })
})
