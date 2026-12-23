import { expect, test } from 'bun:test'
import type { MatrixParam, RangeParam } from '../runtime/abi'
import { findNextCell, getBar, getCellNames, getFlatWidth } from './matrix-cells'

const range = (min: number, max: number, mid?: number): RangeParam => ({ id: 0, name: 'a', min, max, default: min, ...(mid === undefined ? {} : { mid }) })

test('the arrow keys lead to the cells next to one, and stop at the edges', () => {
  const size = { rows: 2, columns: 3 }
  const move = (cell: number) => ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((key) => findNextCell(size, cell, key))
  expect(move(1)).toEqual([1, 4, 0, 2])
  expect(move(3)).toEqual([0, 3, 3, 4])
  expect(move(2)).toEqual([2, 5, 1, 2])
  expect(findNextCell({ rows: 1, columns: 1 }, 0, 'ArrowDown')).toBe(0)
  expect(findNextCell(size, 1, 'PageUp')).toBeNull()
})

test('names the row and the column of a cell', () => {
  const matrix: MatrixParam = { name: 'm', rows: ['dry', 'drive'], columns: ['a', 'b', 'c'], items: [] }
  expect([0, 2, 3, 5].map((cell) => getCellNames(matrix, cell).join(' '))).toEqual(['dry a', 'dry c', 'drive a', 'drive c'])
})

test('a bar starts at 0, or at the end that is closest to it', () => {
  expect(getBar(range(0, 1), 0.25)).toEqual({ from: 0, to: 0.25 })
  expect(getBar(range(-1, 1), 0.5)).toEqual({ from: 0.5, to: 0.75 })
  expect(getBar(range(-1, 1), -0.5)).toEqual({ from: 0.5, to: 0.25 })
  expect(getBar(range(-1, 3), 0)).toEqual({ from: 0.25, to: 0.25 })
  expect(getBar(range(2, 4), 3)).toEqual({ from: 0, to: 0.5 })
  expect(getBar(range(-4, 0), -1)).toEqual({ from: 1, to: 0.75 })
})

test('a bar follows the curve of the range', () => {
  expect(getBar(range(0, 1, 0.1), 0.1).to).toBeCloseTo(0.5)
})

test('names of columns lie flat if all of them have room', () => {
  expect(getFlatWidth(['left', 'right'])).toBe(5)
  expect(getFlatWidth(['a'])).toBe(1)
  expect(getFlatWidth(Array.from({ length: 16 }, (_, i) => String(i)))).toBe(2)
  expect(getFlatWidth(['a', 'resonator'])).toBeNull()
  expect(getFlatWidth(Array.from({ length: 8 }, () => 'delay'))).toBeNull()
})
