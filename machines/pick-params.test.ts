import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { createSeed, parseSeed, pickParams } from './pick-params'

const { params } = compile(`
  const knob = createParam(20, 20000, 1000, { mid: 640 });
  const steps = createParam(0, 0.3, 0, { step: 0.1 });
  const choice = createParam({ choices: ['a', 'b', 'c'] });
  const button = createButton();
  const sliders = createParamTable(3, -1, 1, 0);
  const amounts = createParamMatrix(['a'], ['b', 'c'], 0, 1, 0);
  out[0] = knob + steps + (choice == 'a') + button + sliders.read(0) + amounts.read('a', 'b');
`).patch!

const results = Array.from({ length: 2000 }, (_, seed) => pickParams(params, seed))
/** What the param with this id got in all results. */
const collect = (id: number) => results.map((values) => values.find((value) => value[0] === id)![1])

test('gives every param a value but not the buttons', () => {
  expect(results[0]!.map(([id]) => id)).toEqual([0, 1, 2, 4, 5, 6, 7, 8])
})

test('gives the same values for the same seed', () => {
  expect(pickParams(params, 5)).toEqual(results[5]!)
  expect(results[6]).not.toEqual(results[5])
})

test('follows the travel of a knob, within its range', () => {
  const values = collect(0)
  expect(Math.min(...values)).toBeGreaterThanOrEqual(20)
  expect(Math.max(...values)).toBeLessThanOrEqual(20000)
  const below = values.filter((value) => value < 640).length / values.length
  expect(below).toBeGreaterThan(0.45)
  expect(below).toBeLessThan(0.55)
})

test.each<{ id: number; expected: number[] }>([
  { id: 1, expected: [0, 0.1, 0.2, 0.3] },
  { id: 2, expected: [0, 1, 2] },
])('gives the steps and choices of param $id the same chance', ({ id, expected }) => {
  const values = collect(id)
  expect([...new Set(values)].sort()).toEqual(expected)
  for (const value of expected) {
    const share = values.filter((other) => other === value).length / values.length
    expect(Math.abs(share - 1 / expected.length)).toBeLessThan(0.05)
  }
})

test('reads a saved seed, and nothing else', () => {
  const seed = createSeed()
  expect(parseSeed(String(seed))).toBe(seed)
  expect(parseSeed('0')).toBe(0)
  for (const text of [null, '', '-1', '1.5', 'x', '4294967296']) expect(parseSeed(text)).toBeNull()
})
