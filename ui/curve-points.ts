/**
 * How the points of a curve change when it is edited. Each function gives new points, always ones that
 * `isCurveValue` accepts, and leaves the old ones as they are. A point is meant by its place in the list.
 */
import { maxCurveBend, maxCurvePoints, type CurveParam, type CurvePoint } from '../runtime/abi'
import { createPoint } from '../runtime/param-curves'

type Points = readonly CurvePoint[]

/**
 * Adds a point, after others at the same position. It splits the bend of the segment that it falls into, so that
 * the shape stays the same if the point is on the curve. Null if there are as many points as there can be.
 */
export function addPoint(param: CurveParam, points: Points, position: number, height: number): { points: CurvePoint[]; index: number } | null {
  if (points.length >= maxCurvePoints) return null
  // Never after the last point.
  const index = points.slice(0, -1).findLastIndex(([start]) => start <= Math.max(position, 0)) + 1
  const [start] = points[index - 1]!
  const [end, endHeight, bend = 0] = points[index]!
  const place = limit(position, start, end)
  const share = end > start ? (place - start) / (end - start) : 0
  const added = createPoint(place, limit(height, param.min, param.max), bend * share)
  return { points: [...points.slice(0, index), added, createPoint(end, endHeight, bend * (1 - share)), ...points.slice(index + 1)], index }
}

/** Moves a point, at most up to those next to it. The first and the last one only move up and down. */
export function movePoint(param: CurveParam, points: Points, index: number, position: number, height: number): CurvePoint[] {
  const [previous, next] = [points[index - 1], points[index + 1]]
  const place = !previous ? 0 : !next ? 1 : limit(position, previous[0], next[0])
  return points.with(index, createPoint(place, limit(height, param.min, param.max), points[index]![2]))
}

/** Bends the segment that leads to a point, which cannot be the first one. */
export function bendSegment(points: Points, index: number, bend: number): CurvePoint[] {
  const [position, height] = points[index]!
  return index === 0 ? [...points] : points.with(index, createPoint(position, height, limit(bend, -maxCurveBend, maxCurveBend)))
}

/**
 * Removes a point. The segment after it goes on from the one before, with the bends of both together, so it gets
 * back the shape that it had before a point was added. The first and the last one always stay.
 */
export function deletePoint(points: Points, index: number): CurvePoint[] {
  if (index === 0 || index === points.length - 1) return [...points]
  const [before = 0, after = 0] = [points[index]![2], points[index + 1]![2]]
  return bendSegment(points.toSpliced(index, 1), index, before + after)
}

function limit(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
