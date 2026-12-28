/** How close to an edge the pointer has to be for the canvas to scroll by itself, in pixels. */
const zone = 48

/** At the edge and beyond, in pixels per second. */
const maxSpeed = 900

/** The range of a coordinate that the pointer has been in since something is held. */
export interface Travel {
  min: number
  max: number
}

export function startTravel(position: number): Travel {
  return { min: position, max: position }
}

export function extendTravel({ min, max }: Travel, position: number): Travel {
  return { min: Math.min(min, position), max: Math.max(max, position) }
}

/**
 * How fast to scroll along an axis while something is held near one of the edges, in pixels per second, and below 0 towards the start. What was
 * picked up near an edge only scrolls once it is closer to that than it ever was before, so that taking hold of something never scrolls.
 */
export function getEdgeSpeed(position: number, { min, max }: Travel, start: number, end: number): number {
  const before = getDepth(position - start, max - start)
  const after = getDepth(end - position, end - min)
  return maxSpeed * (after - before)
}

/** From 0 to 1, steeper the closer it is. */
function getDepth(distance: number, largestDistance: number): number {
  const reach = Math.min(zone, Math.max(largestDistance, 0))
  return Math.min(Math.max((reach - distance) / zone, 0), 1) ** 2
}
