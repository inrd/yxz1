import type { Place } from '../graph/graph'

/** How far a cable hangs down, in pixels: at least this, more the longer it is, up to a limit. */
const minSag = 16
const sagPerLength = 0.22
const maxSag = 110

/** How many straight pieces stand for a cable when its distance to a point is measured. */
const pieces = 24

/** The path of a cable that hangs between two points, for SVG. */
export function formatCable(from: Place, to: Place): string {
  const sag = getSag(from, to)
  const x = (share: number) => round(from.x + (to.x - from.x) * share)
  return `M${round(from.x)} ${round(from.y)}C${x(0.2)} ${round(from.y + sag)} ${x(0.8)} ${round(to.y + sag)} ${round(to.x)} ${round(to.y)}`
}

/** How far a point is from a cable, in pixels. */
export function getCableDistance(from: Place, to: Place, point: Place): number {
  const sag = getSag(from, to)
  let nearest = Infinity
  let last = from
  for (let i = 1; i <= pieces; i++) {
    const next = getPlaceOn(from, to, sag, i / pieces)
    nearest = Math.min(nearest, getDistance(last, next, point))
    last = next
  }
  return nearest
}

/** The point halfway along a cable. */
export function getCableMiddle(from: Place, to: Place): Place {
  return getPlaceOn(from, to, getSag(from, to), 0.5)
}

function getSag(from: Place, to: Place): number {
  return Math.min(minSag + Math.hypot(to.x - from.x, to.y - from.y) * sagPerLength, maxSag)
}

/** The same curve as in the path, at a share from 0 to 1. */
function getPlaceOn(from: Place, to: Place, sag: number, t: number): Place {
  const [a, b, c, d] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3]
  const x = (share: number) => from.x + (to.x - from.x) * share
  return { x: a * from.x + b * x(0.2) + c * x(0.8) + d * to.x, y: (a + b) * from.y + (c + d) * to.y + (b + c) * sag }
}

/** From a point to a straight line between two others. */
function getDistance(start: Place, end: Place, point: Place): number {
  const [dx, dy] = [end.x - start.x, end.y - start.y]
  const length = dx * dx + dy * dy
  const share = length === 0 ? 0 : Math.min(Math.max(((point.x - start.x) * dx + (point.y - start.y) * dy) / length, 0), 1)
  return Math.hypot(point.x - start.x - share * dx, point.y - start.y - share * dy)
}

function round(value: number): number {
  return Math.round(value * 10) / 10
}
