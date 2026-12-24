import { describe, expect, test } from 'bun:test'
import type { CurveParam, CurvePoint } from '../runtime/abi'
import { getCurveHeight } from '../runtime/param-curves'
import { addPointAfter, addPointAt, bendSegmentBy, changeByKey, findPoint, findSegment, findStack, getBaseline, movePointBy, removePoint, traceSegment } from './curve-places'

const param: CurveParam = { id: 0, name: 'c', min: 0, max: 2, points: [[0, 0], [1, 1]] }
const points: CurvePoint[] = [[0, 0], [0.25, 1, 2], [0.75, 0.5], [1, 0, -3]]
const size = { width: 200, height: 100 }

test('the plot is filled from 0, or from the end that is closest to it', () => {
  expect(getBaseline(param)).toBe(0)
  expect(getBaseline({ ...param, min: -1, max: 3 })).toBe(0.25)
  expect(getBaseline({ ...param, min: -4, max: -2 })).toBe(1)
})

describe('traceSegment', () => {
  test('goes straight from point to point', () => {
    expect(traceSegment(param, points, 0)).toEqual([{ x: 0, y: 0 }])
    expect(traceSegment(param, points, 2)).toEqual([{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.25 }])
  })

  test('follows a bend', () => {
    const line = traceSegment(param, points, 1)
    expect(line.length).toBeGreaterThan(30)
    expect(line[0]).toEqual({ x: 0, y: 0 })
    expect(line.at(-1)).toEqual({ x: 0.25, y: 0.5 })
    for (const { x, y } of line) expect(y).toBeCloseTo(getCurveHeight(points, x) / 2, 12)
  })

  test('a jump is a line, also with a bend', () => {
    expect(traceSegment(param, [[0, 0], [0.5, 1], [0.5, 2, 3], [1, 0]], 2)).toEqual([{ x: 0.5, y: 0.5 }, { x: 0.5, y: 1 }])
  })
})

describe('findPoint', () => {
  test('takes the closest one within reach', () => {
    expect(findPoint(param, points, { x: 0.26, y: 0.52 }, size)).toBe(1)
    expect(findPoint(param, points, { x: 0.3, y: 0.5 }, size)).toBeNull()
    const close: CurvePoint[] = [[0, 0], [0.5, 1], [0.52, 1], [1, 0]]
    expect(findPoint(param, close, { x: 0.505, y: 0.5 }, size)).toBe(1)
    expect(findPoint(param, close, { x: 0.515, y: 0.5 }, size)).toBe(2)
  })

  test('reaches the ends from outside of the plot', () => {
    expect(findPoint(param, points, { x: -0.03, y: -0.03 }, size)).toBe(0)
    expect(findPoint(param, points, { x: 1.03, y: 0 }, size)).toBe(3)
  })
})

test('findStack finds the points on top of each other', () => {
  const stacked: CurvePoint[] = [[0, 1], [0, 1], [0.5, 1], [0.5, 2], [1, 0], [1, 0, 2]]
  expect(stacked.map((_, i) => findStack(stacked, i)).map(({ first, last }) => [first, last])).toEqual([[0, 1], [0, 1], [2, 2], [3, 3], [4, 5], [4, 5]])
})

test('findSegment never gives a jump, and stops at the ends', () => {
  const jump: CurvePoint[] = [[0, 0], [0.5, 1], [0.5, 2], [1, 0]]
  expect([-1, 0, 0.4, 0.5, 0.9, 1, 2].map((x) => findSegment(jump, { x, y: 0 }))).toEqual([1, 1, 1, 3, 3, 3, 3])
})

describe('adding', () => {
  test('takes the place of the pointer, rounded', () => {
    expect(addPointAt(param, points, { x: 0.50012, y: 0.9 }, size)).toEqual({ points: points.toSpliced(2, 0, [0.5, 1.8]), index: 2 })
  })

  test('takes the curve if that is close', () => {
    expect(addPointAt(param, points, { x: 0.5, y: 0.41 }, size)!.points[2]).toEqual([0.5, 0.75])
  })

  test('goes halfway to the next point, and before the last one', () => {
    expect(addPointAfter(param, points, 1)).toEqual({ points: points.toSpliced(2, 0, [0.5, 0.75]), index: 2 })
    expect(addPointAfter(param, points, 2)!.index).toBe(3)
    expect(addPointAfter(param, points, 3)!.index).toBe(3)
  })

  test('rounds both parts of a bend', () => {
    const added = addPointAt(param, [[0, 0], [1, 1, 1]], { x: 0.333, y: 0.2 }, size)!
    expect(added.points.map(([, , bend]) => bend)).toEqual([undefined, 0.33, 0.67])
  })

  test('is undone by removing the point', () => {
    const bent: CurvePoint[] = [[0, 0], [1, 1, 3]]
    for (const x of [0.1, 0.333, 0.857]) expect(removePoint(addPointAt(param, bent, { x, y: 0.1 }, size)!.points, 1)).toEqual(bent)
    expect(removePoint(points, 3)).toEqual(points)
  })

  test('is not possible with 16 points', () => {
    const full = Array.from({ length: 16 }, (_, i): CurvePoint => [i / 15, 0])
    expect(addPointAt(param, full, { x: 0.5, y: 1 }, size)).toBeNull()
    expect(addPointAfter(param, full, 3)).toBeNull()
  })
})

test('movePointBy keeps the exact value of a direction in which nothing moves', () => {
  const exact: CurvePoint[] = [[0, 0], [0.00012, 1.23456], [1, 0]]
  expect(movePointBy(param, exact, 1, { x: 0, y: 0.1 })[1]).toEqual([0.00012, 1.435])
  expect(movePointBy(param, exact, 1, { x: 0.1, y: 0 })[1]).toEqual([0.1, 1.23456])
  expect(movePointBy(param, points, 1, { x: 5, y: 5 })[1]).toEqual([0.75, 2, 2])
  expect(movePointBy(param, points, 1, { x: -5, y: -5 })[1]).toEqual([0, 0, 2])
})

test('bendSegmentBy bends upwards, whether the segment rises or falls', () => {
  expect(bendSegmentBy(points, 1, 0.1)[1]).toEqual([0.25, 1, 4])
  expect(bendSegmentBy(points, 1, -0.1)[1]).toEqual([0.25, 1])
  expect(bendSegmentBy(points, 3, 0.1)[3]).toEqual([1, 0, -5])
  expect(bendSegmentBy(points, 2, 0.1)[2]).toEqual([0.75, 0.5, -2])
  expect(bendSegmentBy(points, 0, 0.1)).toEqual(points)
})

describe('changeByKey', () => {
  const press = (key: string, modifiers: { altKey?: boolean; shiftKey?: boolean } = {}, index = 1) =>
    changeByKey(param, points, index, { key, altKey: false, shiftKey: false, ...modifiers })?.[index]

  test('changes the height', () => {
    expect(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].map((key) => press(key)![1])).toEqual([1.02, 0.98, 1.2, 0.8, 0, 2])
    expect(press('ArrowUp', { shiftKey: true })).toEqual([0.25, 1.002, 2])
  })

  test('moves sideways with Alt, but not the ends', () => {
    expect(press('ArrowRight', { altKey: true })).toEqual([0.26, 1, 2])
    expect(press('ArrowLeft', { altKey: true, shiftKey: true })).toEqual([0.249, 1, 2])
    expect(press('ArrowRight', { altKey: true }, 0)).toEqual([0, 0])
  })

  test('bends with Alt', () => {
    expect(press('ArrowUp', { altKey: true })).toEqual([0.25, 1, 2.2])
    expect(press('PageDown', { altKey: true })).toEqual([0.25, 1])
    expect(press('ArrowDown', { altKey: true, shiftKey: true })).toEqual([0.25, 1, 1.98])
  })

  test('leaves the other keys alone', () => {
    expect(['ArrowLeft', 'ArrowRight', 'Tab', 'a'].map((key) => press(key))).toEqual([undefined, undefined, undefined, undefined])
    expect(press('Home', { altKey: true })).toBeUndefined()
  })
})
