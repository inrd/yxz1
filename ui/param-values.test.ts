import { describe, expect, test } from 'bun:test'
import type { ParamInfo } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { carryOver, parseEntry, roundValue, turnTo } from './param-values'

const param = (name: string, min: number, max: number, initial: number, id = 0): ParamInfo => ({
  id,
  name,
  min,
  max,
  default: initial,
})

describe('carryOver', () => {
  const entries = (params: ParamInfo[], previous: Array<[string, number]>) => [
    ...carryOver(params, new Map(previous)),
  ]

  test('gives new params their default', () => {
    expect(entries([param('a', 0, 1, 0.5), param('b', -2, 2, 0, 1)], [])).toEqual([['a', 0.5], ['b', 0]])
  })

  test('keeps values by name, even if the order and the default change', () => {
    const params = [param('b', 0, 10, 1), param('new', 0, 10, 2, 1), param('a', 0, 10, 3, 2)]
    expect(entries(params, [['a', 4], ['b', 0]])).toEqual([['b', 0], ['new', 2], ['a', 4]])
  })

  test('limits values to the new range', () => {
    expect(entries([param('a', 0, 1, 0.5), param('b', 5, 6, 5.5, 1)], [['a', 4], ['b', 4]])).toEqual([['a', 1], ['b', 5]])
  })

  test('keeps values that only get another curve', () => {
    expect(entries([{ ...param('a', 20, 20000, 800), mid: 640 }], [['a', 1234.5678]])).toEqual([['a', 1234.5678]])
  })

  test('drops what the patch no longer has', () => {
    expect(entries([param('a', 0, 1, 0.5)], [['b', 1]])).toEqual([['a', 0.5]])
    expect(entries([], [['b', 1]])).toEqual([])
  })
})

test.each([
  ['0.123456789', 0.123456789],
  ['-1', -1],
  ['1e-3', 0.001],
  ['5', 2],
  ['-1e999', -1],
  ['', null],
  [' ', null],
  ['-', null],
])('reads the entry %j as %p', (entry, value) => {
  expect(parseEntry(param('a', -1, 2, 0), entry)).toBe(value)
})

test.each([
  [0, 1, 0.48837209302325584, 0.488],
  [20, 20000, 1234.5678, 1235],
  [0, 1e-5, 1.23456789e-6, 1.23e-6],
  [-1, 1, 1e-17, 0],
  // The ends are not rounded, nor is anything past them.
  [0.12345, 0.98765, 0.12345, 0.12345],
  [0.12345, 0.98765, 0.98765, 0.98765],
  [0.12345, 0.98765, 0.9876, 0.9876],
  [0.4, 0.6, 0.59999, 0.6],
  [-1.5e308, 1.5e308, 1e300, 1e300],
  [0, 5e-324, 5e-324, 5e-324],
])('rounds between %d and %d the value %d to %d', (min, max, position, value) => {
  expect(roundValue(param('a', min, max, min), position)).toBe(value)
})

describe('turnTo', () => {
  const cutoff = { ...param('cutoff', 20, 20000, 800), mid: 640 }

  test.each([
    [0, 20],
    [0.0005, 20.07],
    [0.1, 40.3],
    [0.25, 114.1],
    [0.5, 640],
    [0.75, 3579],
    [0.9995, 19931],
    [1, 20000],
  ])('gives short values on a curve: %d turns into %d', (position, value) => {
    expect(turnTo(cutoff, position)).toBe(value)
  })

  test('gives what a linear knob did without a curve', () => {
    for (const [min, max] of [[0, 1], [20, 20000], [-1, 1], [0.12345, 0.98765], [-60, 0]] as const) {
      const decimals = Math.max(0, 3 - Math.floor(Math.log10(max - min)))
      for (let i = 1; i < 2000; i++) {
        const value = min + (i / 2000) * (max - min)
        // Where both are equally close, the last bit of the position decides.
        const distance = Math.abs(turnTo(param('a', min, max, min), i / 2000) - value)
        expect(distance).toBeLessThanOrEqual(0.5 * 10 ** -decimals * (1 + 1e-9))
      }
    }
  })

  test.each([
    [20, 20000, 640],
    [20, 20000, 1000],
    [10, 1000, 100],
    [0, 10, 1],
    [0, 10, 9],
    [-1, 1, 0.5],
    [-60, 6, -12],
    [0, 1, 0.5],
    [0.1, 0.3, 0.11],
  ])('from %d to %d with %d in the middle, every movement changes the value, and no way back does', (min, max, mid) => {
    const curved = { ...param('a', min, max, min), mid }
    let previous = -Infinity
    for (let i = 0; i <= 2000; i++) {
      const value = turnTo(curved, i / 2000)
      expect(value).toBeGreaterThan(previous)
      expect(turnTo(curved, getPosition(curved, value))).toBe(value)
      previous = value
    }
  })
})
