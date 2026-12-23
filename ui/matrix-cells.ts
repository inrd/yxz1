import type { MatrixParam, RangeParam } from '../runtime/abi'
import { getPosition, limitToRange } from '../runtime/params'

/** The size of a matrix. Its cells are counted row by row, as its `items`. */
export interface MatrixSize {
  rows: number
  columns: number
}

const directions: Partial<Record<string, readonly [down: number, right: number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
}

/** The cell that an arrow key leads to, which is the same one at an edge. Null for any other key. */
export function findNextCell({ rows, columns }: MatrixSize, cell: number, key: string): number | null {
  const direction = directions[key]
  if (!direction) return null
  const row = Math.floor(cell / columns) + direction[0]
  const column = (cell % columns) + direction[1]
  return row < 0 || row >= rows || column < 0 || column >= columns ? cell : row * columns + column
}

/** The names of the row and the column of a cell. */
export function getCellNames({ rows, columns }: MatrixParam, cell: number): [row: string, column: string] {
  return [rows[Math.floor(cell / columns.length)]!, columns[cell % columns.length]!]
}

/**
 * The positions from 0 to 1 between which the bar of an amount is filled. It starts at 0, or at the end
 * of the range that is closest to 0, so it goes down for an amount below 0.
 */
export function getBar(param: RangeParam, amount: number): { from: number; to: number } {
  return { from: getPosition(param, limitToRange(param, 0)), to: getPosition(param, amount) }
}

/** Up to this many characters, the names of all columns have room next to each other in the side pane. */
const maxFlatCharacters = 32
/** One long name would make all of the cells wide. */
const maxFlatLength = 8

/**
 * How many characters wide each column has to be for its name, or null if there is no room for that, so
 * that the names have to stand upright.
 */
export function getFlatWidth(columns: readonly string[]): number | null {
  const longest = Math.max(...columns.map((name) => name.length))
  return longest <= maxFlatLength && longest * columns.length <= maxFlatCharacters ? longest : null
}
