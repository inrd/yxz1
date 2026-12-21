/** A point on a row of sliders: `x` counts them from the left, and `y` goes from 0 at the bottom to 1 at the top. */
export interface RowPoint {
  x: number
  y: number
}

/** The slider at a point, or the closest one if the point is outside of the row. */
export function findSlider({ x }: RowPoint, count: number): number {
  return Math.min(Math.max(Math.floor(x), 0), count - 1)
}

/**
 * The sliders that a straight line passes, in this order, each with the position from 0 to 1 at which
 * the line crosses its center. The last one gets the height of the end, where the pointer is.
 */
export function traceLine(from: RowPoint, to: RowPoint, count: number): Array<[slider: number, position: number]> {
  const [first, last] = [findSlider(from, count), findSlider(to, count)]
  const direction = first < last ? 1 : -1
  return Array.from({ length: Math.abs(last - first) + 1 }, (_, i) => {
    const slider = first + i * direction
    // The center of the first one can lie behind the start.
    const fraction = slider === last ? 1 : Math.min(Math.max((slider + 0.5 - from.x) / (to.x - from.x), 0), 1)
    const height = from.y * (1 - fraction) + to.y * fraction
    return [slider, Math.min(Math.max(height, 0), 1)]
  })
}
