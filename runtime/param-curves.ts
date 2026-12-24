/**
 * What a host needs to set and to show a `CurveParam`. None of this runs in a patch, so it can use the `Math` of JS.
 */
import { maxCurvePoints, type CurveParam, type CurvePoint } from './abi'

/** The numbers of a curve, as a patch keeps them. */
export interface CurveNumbers {
  /** Those of every point but the first, whose position is always 0. */
  positions: number[]
  /** Those of every point. */
  heights: number[]
  /** Those of the segments, in the order of the points that they lead to. */
  bends: number[]
}

/** How many ids a curve takes: for the positions first, then the heights and then the bends. */
export const curveIdCount = (maxCurvePoints - 1) * 2 + maxCurvePoints

/**
 * The numbers for as many points as a curve can have. The last point stands for all that are missing, so a
 * patch need not know how many there are.
 */
export function layOutCurve(points: readonly CurvePoint[]): CurveNumbers {
  const [, lastHeight] = points.at(-1)!
  const all = Array.from({ length: maxCurvePoints }, (_, i): CurvePoint => points[i] ?? [1, lastHeight])
  const others = all.slice(1)
  return { positions: others.map(([position]) => position), heights: all.map(([, height]) => height), bends: others.map(([, , bend = 0]) => bend) }
}

/** What a patch has to be set to for these points: a number for each id. All of them belong together, see `CurveParam`. */
export function listCurveNumbers({ id }: CurveParam, points: readonly CurvePoint[]): Array<[id: number, number: number]> {
  const { positions, heights, bends } = layOutCurve(points)
  return [...positions, ...heights, ...bends].map((number, i) => [id + i, number])
}

/** The points for what `listCurveNumbers` gives. The default stands for each number that is missing. */
export function readCurveNumbers(param: CurveParam, settings: ReadonlyMap<number, number>): CurvePoint[] {
  const numbers = listCurveNumbers(param, param.points).map(([id, number]) => settings.get(id) ?? number)
  const count = maxCurvePoints - 1
  const [positions, heights, bends] = [numbers.slice(0, count), numbers.slice(count, -count), numbers.slice(-count)]
  const points = heights.map((height, i) => (i === 0 ? createPoint(0, height) : createPoint(positions[i - 1]!, height, bends[i - 1])))
  // Without those that only stand for the last one.
  const isRepeated = (a: CurvePoint, b: CurvePoint) => a[0] === 1 && b[0] === 1 && a[1] === b[1] && b[2] === undefined
  while (points.length > 2 && isRepeated(points.at(-2)!, points.at(-1)!)) points.pop()
  return points
}

/** Leaves out a bend of 0, so that the same point always looks the same. */
export function createPoint(position: number, height: number, bend = 0): CurvePoint {
  return bend === 0 ? [position, height] : [position, height, bend]
}

/** The height at a position, as a patch reads it, apart from rounding errors. */
export function getCurveHeight(points: readonly CurvePoint[], position: number): number {
  if (position < 0) return points[0]![1]
  const index = points.findLastIndex(([start]) => start <= position)
  const [start, height] = points[Math.max(index, 0)]!
  const next = points[index + 1]
  if (!next) return height
  const [end, nextHeight, bend = 0] = next
  return height + (nextHeight - height) * bendPosition((position - start) / (end - start), bend)
}

/** Bends a position from 0 to 1, as `curve` does in `segments`. */
function bendPosition(position: number, bend: number): number {
  return Math.abs(bend) < 1e-17 ? position : Math.expm1(-bend * position) / Math.expm1(-bend)
}
