/**
 * Where the parts of a curve are while it is drawn and edited, and how the pointer and the keys change it. The
 * values are rounded here, so that they are short to read.
 */
import type { CurveParam, CurvePoint, RangeParam } from '../runtime/abi'
import { getCurveHeight } from '../runtime/param-curves'
import { getPosition, limitToRange } from '../runtime/params'
import { addPoint, bendSegment, deletePoint, movePoint } from './curve-points'
import { fineFactor } from './knob'
import { turnTo } from './param-values'

type Points = readonly CurvePoint[]

/** A place on the plot: `x` goes from 0 at the left to 1 at the right, and `y` from 0 at the bottom to 1 at the top. */
export interface Place {
  x: number
  y: number
}

/** The size of the plot in pixels. */
export interface PlotSize {
  width: number
  height: number
}

/** How close to a point or to the curve the pointer has to be to mean it, in pixels. */
const reach = 8

/** How much the bend changes over the height of the plot. It can go beyond that, but the shape hardly changes there. */
const bendTravel = 20

/** How many parts a bent segment is drawn with. */
const bentParts = 64

export const positionRange: RangeParam = { id: 0, name: 'position', min: 0, max: 1, default: 0 }

export function getHeightRange({ id, name, min, max }: CurveParam): RangeParam {
  return { id, name, min, max, default: min }
}

export function getPlace(param: CurveParam, [position, height]: CurvePoint): Place {
  return { x: position, y: getPosition(getHeightRange(param), height) }
}

/** The height from which the plot is filled: that of 0, or of the end of the range that is closest to it. */
export function getBaseline(param: CurveParam): number {
  const range = getHeightRange(param)
  return getPosition(range, limitToRange(range, 0))
}

/** The line that leads to a point from the one before, which it starts with. For the first point, only that. */
export function traceSegment(param: CurveParam, points: Points, index: number): Place[] {
  const end = points[index]!
  const start = points[index - 1]
  if (!start) return [getPlace(param, end)]
  const isBent = end[2] !== undefined && end[0] > start[0]
  const between = Array.from({ length: isBent ? bentParts - 1 : 0 }, (_, i): Place => {
    const position = start[0] + ((end[0] - start[0]) * (i + 1)) / bentParts
    return getPlace(param, [position, getCurveHeight(points, position)])
  })
  return [getPlace(param, start), ...between, getPlace(param, end)]
}

/** The closest point that the pointer can mean. Null if there is none. */
export function findPoint(param: CurveParam, points: Points, place: Place, size: PlotSize): number | null {
  const distances = points.map((point) => {
    const { x, y } = getPlace(param, point)
    return Math.hypot((x - place.x) * size.width, (y - place.y) * size.height)
  })
  const closest = Math.min(...distances)
  return closest <= reach ? distances.indexOf(closest) : null
}

/** The first and the last of the points that lie exactly on top of each other at one of them. */
export function findStack(points: Points, index: number): { first: number; last: number } {
  const [position, height] = points[index]!
  const isSame = (point: CurvePoint) => point[0] === position && point[1] === height
  let [first, last] = [index, index]
  while (first > 0 && isSame(points[first - 1]!)) first--
  while (last < points.length - 1 && isSame(points[last + 1]!)) last++
  return { first, last }
}

/** The point that the segment at a place leads to. */
export function findSegment(points: Points, { x }: Place): number {
  const index = points.findIndex(([position]) => position > x)
  return index < 0 ? points.length - 1 : Math.max(index, 1)
}

/** Adds a point at a place, or on the curve if that is close, so that the shape stays the same. Null if there is no room for more. */
export function addPointAt(param: CurveParam, points: Points, place: Place, size: PlotSize): { points: CurvePoint[]; index: number } | null {
  const position = turnTo(positionRange, place.x)
  const curveY = getPlace(param, [position, getCurveHeight(points, position)]).y
  return addRounded(param, points, position, Math.abs(curveY - place.y) * size.height <= reach ? curveY : place.y)
}

/** Adds a point on the curve, halfway from a point to the next one, or before the last one. */
export function addPointAfter(param: CurveParam, points: Points, index: number): { points: CurvePoint[]; index: number } | null {
  const start = Math.min(index, points.length - 2)
  const position = turnTo(positionRange, (points[start]![0] + points[start + 1]![0]) / 2)
  return addRounded(param, points, position, getPlace(param, [position, getCurveHeight(points, position)]).y)
}

function addRounded(param: CurveParam, points: Points, position: number, y: number): { points: CurvePoint[]; index: number } | null {
  const added = addPoint(param, points, position, turnTo(getHeightRange(param), y))
  if (!added) return null
  // Both parts together still have the bend that was there.
  const { index } = added
  const [first = 0, second = 0] = [added.points[index]![2], added.points[index + 1]![2]]
  const rounded = roundBend(first)
  return { points: bendSegment(bendSegment(added.points, index, rounded), index + 1, roundBend(first + second - rounded)), index }
}

/** Removes a point, unless it is the first or the last one. */
export function removePoint(points: Points, index: number): CurvePoint[] {
  const next = deletePoint(points, index)
  return next.length === points.length ? next : bendSegment(next, index, roundBend(next[index]![2] ?? 0))
}

/** Moves a point by a distance on the plot. A direction in which it does not move keeps its exact value. */
export function movePointBy(param: CurveParam, points: Points, index: number, distance: Place): CurvePoint[] {
  const [position, height] = points[index]!
  const { x, y } = getPlace(param, points[index]!)
  return movePoint(
    param,
    points,
    index,
    distance.x === 0 ? position : turnTo(positionRange, x + distance.x),
    distance.y === 0 ? height : turnTo(getHeightRange(param), y + distance.y),
  )
}

/** Bends the segment that leads to a point upwards, or downwards for a distance below 0, where 1 is the height of the plot. */
export function bendSegmentBy(points: Points, index: number, distance: number): CurvePoint[] {
  const isFalling = index > 0 && points[index]![1] < points[index - 1]![1]
  return distance === 0 ? [...points] : increaseBend(points, index, isFalling ? -distance : distance)
}

/** Raises the number for the bend, by a part of its travel. */
export function increaseBend(points: Points, index: number, distance: number): CurvePoint[] {
  return bendSegment(points, index, roundBend((points[index]![2] ?? 0) + distance * bendTravel))
}

function roundBend(bend: number): number {
  // Without a negative zero.
  return Number(bend.toFixed(2)) + 0
}

/** What the keys do that move something up or down, as on the other controls. */
const verticalMoves: Partial<Record<string, number>> = { ArrowUp: 0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1 }
const sidewaysMoves: Partial<Record<string, number>> = { ArrowRight: 0.01, ArrowLeft: -0.01 }

/**
 * What a key makes of the curve while a point has the focus. By themselves, the keys change its height. With Alt
 * held, they move it sideways or bend the segment that leads to it, and with Shift held, all of them go in smaller
 * steps. Null for a key that changes nothing.
 */
export function changeByKey(param: CurveParam, points: Points, index: number, { key, altKey, shiftKey }: Pick<KeyboardEvent, 'key' | 'altKey' | 'shiftKey'>): CurvePoint[] | null {
  const factor = shiftKey ? 1 / fineFactor : 1
  const [up, right] = [verticalMoves[key], sidewaysMoves[key]]
  if (up !== undefined) return altKey ? bendSegmentBy(points, index, up * factor) : movePointBy(param, points, index, { x: 0, y: up * factor })
  if (altKey) return right === undefined ? null : movePointBy(param, points, index, { x: right * factor, y: 0 })
  if (key === 'Home' || key === 'End') return movePoint(param, points, index, points[index]![0], key === 'Home' ? param.min : param.max)
  return null
}
