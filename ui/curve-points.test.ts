import { describe, expect, test } from 'bun:test'
import type { CurveParam, CurvePoint } from '../runtime/abi'
import { getCurveHeight } from '../runtime/param-curves'
import { addPoint, bendSegment, deletePoint, movePoint } from './curve-points'
import { isCurveValue } from './param-values'

const param: CurveParam = { id: 0, name: 'c', min: 0, max: 2, points: [[0, 0], [1, 1]] }
const points: CurvePoint[] = [[0, 0], [0.25, 1, 2], [0.75, 0.5], [1, 0, -3]]

describe('addPoint', () => {
  test('puts it in order, after others at the same position', () => {
    expect(addPoint(param, points, 0.5, 2)).toEqual({ points: points.toSpliced(2, 0, [0.5, 2]), index: 2 })
    expect(addPoint(param, points, 0.75, 1)!.points).toEqual(points.toSpliced(3, 0, [0.75, 1]))
  })

  test('limits it to the ends and the range', () => {
    expect(addPoint(param, param.points, -1, -1)).toEqual({ points: [[0, 0], [0, 0], [1, 1]], index: 1 })
    expect(addPoint(param, param.points, 5, 5)).toEqual({ points: [[0, 0], [1, 2], [1, 1]], index: 1 })
  })

  test('leaves the shape as it is for a point on the curve', () => {
    for (const position of [0.1, 0.2, 0.3, 0.8, 0.95]) {
      const { points: next } = addPoint(param, points, position, getCurveHeight(points, position))!
      expect(next).toHaveLength(5)
      for (let x = 0; x <= 1; x += 0.01) expect(getCurveHeight(next, x)).toBeCloseTo(getCurveHeight(points, x), 12)
    }
  })

  test('stops at the limit', () => {
    let next: readonly CurvePoint[] = points
    for (let i = 4; i < 16; i++) next = addPoint(param, next, 0.5, 1)!.points
    expect(next).toHaveLength(16)
    expect(isCurveValue(next)).toBe(true)
    expect(addPoint(param, next, 0.5, 1)).toBeNull()
  })
})

test('movePoint goes up to the points next to it, and keeps the ends and the bends', () => {
  expect(movePoint(param, points, 1, 0.5, 1.5)).toEqual(points.with(1, [0.5, 1.5, 2]))
  expect(movePoint(param, points, 1, 0.9, 3)).toEqual(points.with(1, [0.75, 2, 2]))
  expect(movePoint(param, points, 2, 0.1, -1)).toEqual(points.with(2, [0.25, 0]))
  expect(movePoint(param, points, 0, 0.1, 1)).toEqual(points.with(0, [0, 1]))
  expect(movePoint(param, points, 3, 0.9, 1)).toEqual(points.with(3, [1, 1, -3]))
})

test('bendSegment sets the bend of a segment, or none', () => {
  expect(bendSegment(points, 2, 5)).toEqual(points.with(2, [0.75, 0.5, 5]))
  expect(bendSegment(points, 1, 0)).toEqual(points.with(1, [0.25, 1]))
  expect(bendSegment(points, 1, 1e9)).toEqual(points.with(1, [0.25, 1, 700]))
  expect(bendSegment(points, 0, 5)).toEqual(points)
})

test('deletePoint joins the bends, and keeps the ends', () => {
  expect(deletePoint(points, 1)).toEqual([[0, 0], [0.75, 0.5, 2], [1, 0, -3]])
  expect(deletePoint(points, 2)).toEqual([[0, 0], [0.25, 1, 2], [1, 0, -3]])
  expect(deletePoint(addPoint(param, points, 0.125, 2)!.points, 1)).toEqual(points)
  expect(deletePoint(points, 0)).toEqual(points)
  expect(deletePoint(points, 3)).toEqual(points)
})
