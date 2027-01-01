import { expect, test } from 'bun:test'
import type { RangeParam } from '../runtime/abi'
import { applyOperation, listOperations } from './row-operations'

const createItems = (count: number, range: Partial<RangeParam> = {}): RangeParam[] => Array.from({ length: count }, (_, id) => ({ id, name: `a ${id}`, min: 0, max: 1, default: 0, ...range }))

function run(name: string, items: readonly RangeParam[], values: readonly number[], random?: () => number): number[] {
  return applyOperation(listOperations(items).flat().find((operation) => operation.name === name)!, items, values, random)
}

test('draws shapes over the whole range', () => {
  const draw = (name: string, range?: Partial<RangeParam>) => run(name, createItems(4, range), [0, 0, 0, 0])
  expect(draw('Ramp up', { max: 3 })).toEqual([0, 1, 2, 3])
  expect(draw('Ramp down', { max: 3 })).toEqual([3, 2, 1, 0])
  expect(draw('Triangle')).toEqual([0, 0.5, 1, 0.5])
  expect(draw('Sine', { min: -1 })).toEqual([0, 1, 0, -1])
  expect(draw('Maximum', { min: -2, max: 5 })).toEqual([5, 5, 5, 5])
  expect(draw('Center', { min: -1 })).toEqual([0, 0, 0, 0])
  expect(draw('Minimum', { min: -2 })).toEqual([-2, -2, -2, -2])
  expect(run('Ramp up', createItems(1), [1])).toEqual([0])
})

test('shapes follow the travel of the sliders and land on steps', () => {
  expect(run('Center', createItems(1, { max: 100, mid: 10 }), [0])[0]).toBeCloseTo(10)
  expect(run('Ramp up', createItems(5, { max: 2, step: 1 }), [0, 0, 0, 0, 0])).toEqual([0, 1, 1, 2, 2])
})

test('moves values around', () => {
  const items = createItems(4)
  const values = [0.1, 0.9, 0.4, 0.2]
  expect(run('Shift left', items, values)).toEqual([0.9, 0.4, 0.2, 0.1])
  expect(run('Shift right', items, values)).toEqual([0.2, 0.1, 0.9, 0.4])
  expect(run('Reverse', items, values)).toEqual([0.2, 0.4, 0.9, 0.1])
  expect(run('Sort', items, values)).toEqual([0.1, 0.2, 0.4, 0.9])
  expect(run('Invert', items, values)).toEqual([0.9, 0.1, 0.6, 0.8])
  expect(run('Shuffle', items, values, () => 0)).toEqual([0.9, 0.4, 0.2, 0.1])
  expect(run('Shuffle', items, values).toSorted()).toEqual(values.toSorted())
  expect(values).toEqual([0.1, 0.9, 0.4, 0.2])
})

test('repeats or mirrors the first half', () => {
  const values = [0.1, 0.2, 0.3, 0.4, 0.5]
  expect(run('Repeat half', createItems(4), values.slice(0, 4))).toEqual([0.1, 0.2, 0.1, 0.2])
  expect(run('Palindrome', createItems(4), values.slice(0, 4))).toEqual([0.1, 0.2, 0.2, 0.1])
  expect(run('Repeat half', createItems(5), values)).toEqual([0.1, 0.2, 0.3, 0.1, 0.2])
  expect(run('Palindrome', createItems(5), values)).toEqual([0.1, 0.2, 0.3, 0.2, 0.1])
})

test('smooths over the end of the row, and leaves a flat one alone', () => {
  expect(run('Smooth', createItems(4), [1, 0, 0, 0])).toEqual([0.5, 0.25, 0, 0.25])
  expect(run('Smooth', createItems(3), [0.3, 0.3, 0.3])).toEqual([0.3, 0.3, 0.3])
})

test('varies sliders a little, by a step at most if there are few', () => {
  expect(run('Vary', createItems(3), [0.5, 0.05, 1], () => 0)).toEqual([0.4, 0, 0.9])
  for (const value of run('Vary', createItems(50), Array(50).fill(0.5))) expect(Math.abs(value - 0.5)).toBeLessThanOrEqual(0.1 + 1e-9)
  expect(run('Vary', createItems(2, { max: 4, step: 1 }), [2, 0], () => 0)).toEqual([1, 0])
})

test('varies some of the toggles', () => {
  for (const [count, flipped] of [[1, 1], [4, 1], [16, 2], [32, 4]] as const) {
    const values = Array.from({ length: count }, (_, i) => i % 2)
    const varied = run('Vary', createItems(count, { step: 1 }), values)
    expect(varied.filter((value, i) => value !== values[i])).toHaveLength(flipped)
  }
})

test('spreads the toggles that are on', () => {
  const items = createItems(8, { step: 1 })
  expect(run('Euclidean', items, [1, 1, 1, 0, 0, 0, 0, 0])).toEqual([1, 0, 0, 1, 0, 0, 1, 0])
  expect(run('Euclidean', items, Array(8).fill(0))).toEqual(Array(8).fill(0))
  expect(run('Euclidean', items, Array(8).fill(1))).toEqual(Array(8).fill(1))
})

test('random values are on steps within the range', () => {
  const numbers = [0, 0.3, 0.6, 0.99]
  expect(run('Random', createItems(4, { min: -1, step: 1 }), [0, 0, 0, 0], () => numbers.shift()!)).toEqual([-1, -1, 0, 1])
})

test('toggles have only what makes sense for them, and stay on or off', () => {
  const items = createItems(3, { step: 1 })
  const operations = listOperations(items).map((list) => list.map(({ name }) => name))
  expect(operations).toEqual([['All on', 'All off', 'Random'], ['Shift left', 'Shift right', 'Reverse', 'Invert', 'Repeat half', 'Palindrome', 'Shuffle', 'Euclidean', 'Vary']])
  expect(run('All on', items, [0, 1, 0])).toEqual([1, 1, 1])
  expect(run('Invert', items, [0, 1, 0])).toEqual([1, 0, 1])
  for (const name of operations.flat()) for (const value of run(name, items, [0, 1, 0])) expect([0, 1]).toContain(value)
})

test('keeps the values behind the row, which have no slider', () => {
  for (const operation of listOperations(createItems(2)).flat()) expect(applyOperation(operation, createItems(2), [0.1, 0.2, 0.7, 0.8]).slice(2)).toEqual([0.7, 0.8])
})
