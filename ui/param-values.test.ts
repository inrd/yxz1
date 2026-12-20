import { describe, expect, test } from 'bun:test'
import type { ChoiceParam, ParamInfo, RangeParam } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { carryOver, moveByKey, toNumber, parseEntry, roundValue, turnTo } from './param-values'

const param = (name: string, min: number, max: number, initial: number, id = 0): RangeParam => ({
  id,
  name,
  min,
  max,
  default: initial,
})

const choice = (choices: string[], initial = 0): ChoiceParam => ({ id: 0, name: 'a', choices, default: initial })

describe('carryOver', () => {
  const entries = (params: ParamInfo[], previous: Array<[string, number | string]>) => [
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

  test('moves values to the nearest step of the new range', () => {
    const carry = (param: RangeParam, value: number) => entries([param], [['a', value]])[0]![1]
    const voices = { ...param('a', 1, 8, 4), step: 1 }
    expect([0, 1, 2.4, 2.6, 7.7, 9].map((value) => carry(voices, value))).toEqual([1, 1, 2, 3, 8, 8])
    expect(carry({ ...param('a', -0.3, 0.6, 0), step: 0.1 }, 0.1234)).toBe(0.1)
    // From a minimum that moved, the steps are other ones too.
    expect(carry({ ...param('a', 0.5, 8.5, 0.5), step: 1 }, 3)).toBe(3.5)
  })

  test('gives the default with a step as it is', () => {
    expect(entries([{ ...param('a', 0, 1, 0.1 + 0.2), step: 0.1 }], [])).toEqual([['a', 0.1 + 0.2]])
  })

  test('keeps values that only get another curve', () => {
    expect(entries([{ ...param('a', 20, 20000, 800), mid: 640 }], [['a', 1234.5678]])).toEqual([['a', 1234.5678]])
  })

  test('keeps a choice by its name, wherever it is, or else gives the default', () => {
    const carry = (param: ParamInfo, value: number | string) => entries([param], [['a', value]])[0]![1]
    expect(entries([choice(['x', 'y'], 1)], [])).toEqual([['a', 'y']])
    expect(carry(choice(['x', 'y', 'z']), 'y')).toBe('y')
    expect(carry(choice(['z', 'new', 'y', 'x']), 'y')).toBe('y')
    expect(carry(choice(['x', 'z'], 1), 'y')).toBe('z')
    // Between a number and a choice, nothing can be kept.
    expect(carry(choice(['x', '1'], 0), 1)).toBe('x')
    expect(carry(param('a', 0, 4, 3), '1')).toBe(3)
  })

  test('drops what the patch no longer has', () => {
    expect(entries([param('a', 0, 1, 0.5)], [['b', 1]])).toEqual([['a', 0.5]])
    expect(entries([], [['b', 1]])).toEqual([])
  })
})

test('gives a patch the number of a choice', () => {
  expect(['x', 'y', 'z'].map((value) => toNumber(choice(['z', 'x', 'y']), value))).toEqual([1, 2, 0])
  expect(toNumber(param('a', 0, 1, 0), 0.25)).toBe(0.25)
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
  ['3', 3],
  ['3.4', 3],
  ['3.5', 4],
  ['-2', 1],
  ['1e9', 8],
  ['', null],
])('reads the entry %j with a step of 1 as %p', (entry, value) => {
  expect(parseEntry({ ...param('a', 1, 8, 4), step: 1 }, entry)).toBe(value)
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

describe('a knob with steps', () => {
  const voices = { ...param('voices', 1, 8, 4), step: 1 }

  test('goes to the nearest one', () => {
    expect([0, 0.07, 0.08, 0.5, 0.64, 0.65, 1].map((position) => turnTo(voices, position))).toEqual([1, 1, 2, 5, 5, 6, 8])
  })

  test('finds its place on a curve first', () => {
    const cutoff = { ...param('cutoff', 20, 20000, 800), mid: 640, step: 10 }
    expect([0, 0.1, 0.25, 0.5, 0.75, 1].map((position) => turnTo(cutoff, position))).toEqual([20, 40, 110, 640, 3580, 20000])
    for (let value = 20; value <= 20000; value += 10) expect(turnTo(cutoff, getPosition(cutoff, value))).toBe(value)
  })

  test.each([
    ['ArrowUp', [2, 5, 8]],
    ['ArrowRight', [2, 5, 8]],
    ['ArrowDown', [1, 3, 7]],
    ['ArrowLeft', [1, 3, 7]],
    // A tenth of the travel is less than a step.
    ['PageUp', [2, 5, 8]],
    ['PageDown', [1, 3, 7]],
    ['Home', [null, null, null]],
    ['a', [null, null, null]],
  ])('moves by a step with %s', (key, values) => {
    expect([1, 4, 8].map((value) => moveByKey(voices, value, key))).toEqual(values)
  })

  test('moves along the travel with the page keys', () => {
    const percent = { ...param('a', 0, 100, 50), step: 1 }
    expect([moveByKey(percent, 50, 'PageUp'), moveByKey(percent, 50, 'PageDown'), moveByKey(percent, 95, 'PageUp')]).toEqual([60, 40, 100])
    const curved = { ...percent, mid: 10 }
    expect([moveByKey(curved, 10, 'PageUp'), moveByKey(curved, 10, 'PageDown')]).toEqual([16, 6])
  })

  test('leaves the keys to the slider without steps', () => {
    expect(moveByKey(param('a', 0, 1, 0), 0.5, 'ArrowUp')).toBeNull()
  })
})
