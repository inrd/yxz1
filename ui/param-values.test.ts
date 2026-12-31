import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import type { ChoiceParam, CurveParam, CurvePoint, MatrixParam, ParamInfo, RangeParam, TableParam } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { carryOver, hasValue, haveSameValues, isCurveValue, isFileValue, listFiles, listAmounts, listSettings, moveByKey, moveValue, noFile, parseEntry, readSettings, roundValue, setAmounts, turnTo, type ParamValue } from './param-values'

const param = (name: string, min: number, max: number, initial: number, id = 0): RangeParam => ({
  id,
  name,
  min,
  max,
  default: initial,
})

const choice = (choices: string[], initial = 0): ChoiceParam => ({ id: 0, name: 'a', choices, default: initial })

/** A table called "t" with a slider for each default. */
const table = (min: number, max: number, defaults: number[], id = 0): TableParam => ({
  name: 't',
  items: defaults.map((initial, i) => param(`t ${i}`, min, max, initial, id + i)),
})

/** A matrix called "m" with one default for all amounts, or one for each. */
const matrix = (rows: string[], columns: string[], initial: number | number[] = 0, id = 0): MatrixParam => ({
  name: 'm',
  rows,
  columns,
  items: rows.flatMap((row) => columns.map((column) => `m ${row} ${column}`)).map((name, i) => param(name, 0, 1, typeof initial === 'number' ? initial : initial[i]!, id + i)),
})

describe('carryOver', () => {
  const entries = (params: ParamInfo[], previous: Array<[string, ParamValue]>) => [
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

  test('keeps each slider by its position, and gives new ones their default', () => {
    const carry = (param: ParamInfo, value: ParamValue) => entries([param], [[param.name, value]])[0]![1]
    expect(entries([table(0, 9, [1, 2, 3])], [])).toEqual([['t', [1, 2, 3]]])
    expect(carry(table(0, 9, [1, 2, 3, 4]), [7, 8])).toEqual([7, 8, 3, 4])
    // Those without a slider stay for when there are more again.
    expect(carry(table(0, 9, [1]), [7, 8])).toEqual([7, 8])
    expect(carry(table(0, 5, [1, 2, 3]), carry(table(0, 5, [1]), [4, 8]))).toEqual([4, 5, 3])
    expect(carry(table(0, 5, [1, 2]), [7, -1])).toEqual([5, 0])
    const steps = table(0, 4, [0, 0])
    expect(carry({ ...steps, items: steps.items.map((item) => ({ ...item, step: 2 })) }, [2.9, 3.1])).toEqual([2, 4])
    // Between a single value and several, nothing can be kept.
    expect(carry(table(0, 9, [1, 2]), 5)).toEqual([1, 2])
    expect(carry(table(0, 9, [1, 2]), 'x')).toEqual([1, 2])
    expect(carry(param('t', 0, 9, 3), [5])).toBe(3)
    expect(carry({ ...choice(['x', 'y']), name: 't' }, [1])).toBe('x')
  })

  describe('with a matrix', () => {
    const carry = (param: ParamInfo, value?: ParamValue) => entries([param], value === undefined ? [] : [[param.name, value]])[0]![1]
    const set = { 'dry left': 0.1, 'dry right': 0.2, 'wet left': 0.3, 'wet right': 0.4 }

    test('gives the defaults by the names', () => {
      expect(carry(matrix(['dry', 'wet'], ['left', 'right'], [0, 0.1, 0.2, 0.3]))).toEqual({ 'dry left': 0, 'dry right': 0.1, 'wet left': 0.2, 'wet right': 0.3 })
      expect(carry(matrix(['0'], ['0', '1'], 0.5))).toEqual({ '0 0': 0.5, '0 1': 0.5 })
    })

    test('keeps each amount when a row or a column is added or moved', () => {
      const next = matrix(['new', 'wet', 'dry'], ['right', 'mid', 'left'])
      expect(listAmounts(next, carry(next, set))).toEqual([0, 0, 0, 0.4, 0, 0.3, 0.2, 0, 0.1])
    })

    test('keeps those without a row or a column for when they are back', () => {
      const less = carry(matrix(['wet'], ['left']), set)
      expect(less).toEqual(set)
      expect(carry(matrix(['dry', 'wet'], ['left', 'right']), less)).toEqual(set)
    })

    test('leaves nothing behind of a name while it is typed', () => {
      let value = carry(matrix(['dry'], ['left']), { 'dry left': 0.1 })
      for (const name of ['d', 'dr', 'dra', 'dry']) value = carry(matrix([name], ['left']), value)
      expect(value).toEqual({ 'dry left': 0.1 })
    })

    test('limits the amounts to the range and the steps', () => {
      const { items, ...rest } = matrix(['a'], ['x', 'y'])
      expect(carry({ ...rest, items: items.map((item) => ({ ...item, step: 0.5 })) }, { 'a x': 0.6, 'a y': 7 })).toEqual({ 'a x': 0.5, 'a y': 1 })
    })

    test('keeps nothing of another kind of param', () => {
      for (const value of [1, 'x', [1, 1]]) expect(carry(matrix(['0'], ['0']), value)).toEqual({ '0 0': 0 })
      expect(carry({ ...table(0, 9, [1, 2]), name: 'm' }, set)).toEqual([1, 2])
      expect(carry({ ...choice(['x', 'y']), name: 'm' }, set)).toBe('x')
      expect(carry(param('m', 0, 9, 3), set)).toBe(3)
    })

    test('sets the amounts by their position, and leaves the hidden ones', () => {
      const small = matrix(['wet'], ['right', 'left'], 0, 4)
      const value = setAmounts(small, set, [0.4, 0.9])
      expect(value).toEqual({ ...set, 'wet left': 0.9 })
      expect(listSettings(small, set)).toEqual([[4, 0.4], [5, 0.3]])
      expect(listSettings(small, value, set)).toEqual([[5, 0.9]])
    })
  })

  describe('with a curve', () => {
    const curve = (min: number, max: number, points: CurvePoint[]): CurveParam => ({ id: 0, name: 'c', min, max, points })
    const initial: CurvePoint[] = [[0, 0], [1, 1]]
    const drawn: CurvePoint[] = [[0, 0.5], [0.25, 1, 4], [0.25, 0], [1, 0.75, -2]]
    const carry = (param: ParamInfo, value?: ParamValue) => entries([param], value === undefined ? [] : [[param.name, value]])[0]![1]

    test('gives the default, or keeps all of the points', () => {
      expect(carry(curve(0, 1, initial))).toEqual(initial)
      expect(carry(curve(0, 1, initial), drawn)).toEqual(drawn)
      expect(carry(curve(0, 1, [[0, 0], [0.5, 1], [1, 0]]), drawn)).toEqual(drawn)
    })

    test('limits the heights to another range', () => {
      expect(carry(curve(0.25, 0.75, [[0, 0.5], [1, 0.5]]), drawn)).toEqual([[0, 0.5], [0.25, 0.75, 4], [0.25, 0.25], [1, 0.75, -2]])
      expect(carry(curve(-10, 10, initial), drawn)).toEqual(drawn)
    })

    test('keeps nothing of another kind of param', () => {
      for (const value of [1, 'x', [0, 1], { 'a x': 1 }]) expect(carry(curve(0, 1, initial), value)).toEqual(initial)
      expect(carry({ ...table(0, 9, [1, 2]), name: 'c' }, drawn)).toEqual([1, 2])
      expect(carry({ ...matrix(['0'], ['1']), name: 'c' }, drawn)).toEqual({ '0 1': 0 })
      expect(carry(param('c', 0, 9, 3), drawn)).toBe(3)
    })
  })

  test('drops what the patch no longer has', () => {
    expect(entries([param('a', 0, 1, 0.5)], [['b', 1]])).toEqual([['a', 0.5]])
    expect(entries([], [['b', 1]])).toEqual([])
  })
})

test.each([
  [[[0, 0], [1, 1]], true],
  [[[0, -1e9], [0, 5, 700], [1, 3, -700], [1, 0]], true],
  [Array.from({ length: 16 }, (_, i) => [i / 15, 0]), true],
  [Array.from({ length: 17 }, (_, i) => [i / 16, 0]), false],
  [[[0, 0]], false],
  [[], false],
  [[[0, 0], [0.5, 1]], false],
  [[[0.1, 0], [1, 1]], false],
  [[[0, 0], [0.6, 1], [0.5, 1], [1, 0]], false],
  [[[0, 0], [2, 1], [1, 0]], false],
  [[[0, 0, 1], [1, 1]], false],
  [[[0, 0], [1, 1, 701]], false],
  [[[0, 0], [1, 1, 1, 1]], false],
  [[[0, 0], [1]], false],
  [[[0, 0], [1, null]], false],
  [[[0, 0], [1, NaN]], false],
  [[[0, 0], [1, '1']], false],
  [[[0, 0], 1], false],
  [{ 0: [0, 0], 1: [1, 1] }, false],
  [null, false],
])('knows whether %j is a curve', (value, isCurve) => {
  expect(isCurveValue(value)).toBe(isCurve)
})

test('two patches are only the same with the same points', () => {
  const have = (a: ParamValue, b: ParamValue) => haveSameValues(new Map([['c', a]]), new Map([['c', b]]))
  const points = (): CurvePoint[] => [[0, 0], [0.5, 1, 4], [1, 0]]
  expect(have(points(), points())).toBe(true)
  expect(have(points(), points().with(1, [0.5, 1, 5]))).toBe(false)
  expect(have(points(), points().with(1, [0.5, 1]))).toBe(false)
  expect(have(points(), points().toSpliced(1, 1))).toBe(false)
  expect(have(points(), [0, 0.5, 1])).toBe(false)
})

test('gives a patch the number of a choice', () => {
  expect(['x', 'y', 'z'].flatMap((value) => listSettings(choice(['z', 'x', 'y']), value))).toEqual([[0, 1], [0, 2], [0, 0]])
  expect(listSettings(param('a', 0, 1, 0, 5), 0.25)).toEqual([[5, 0.25]])
})

test('gives a patch the numbers of all sliders, or only of those that changed', () => {
  const steps = table(0, 9, [1, 2, 3], 4)
  expect(listSettings(steps, [7, 8, 9])).toEqual([[4, 7], [5, 8], [6, 9]])
  expect(listSettings(steps, [7, 0, 9], [7, 8, 9])).toEqual([[5, 0]])
  expect(listSettings(steps, [7, 8, 9], [7, 8, 9])).toEqual([])
  // The last one has no slider.
  expect(listSettings(steps, [7, 8, 9, 5])).toEqual([[4, 7], [5, 8], [6, 9]])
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

describe('moveValue', () => {
  test('moves by a tenth or a hundredth of the travel, up to the ends', () => {
    const amount = param('a', -1, 1, 0)
    expect([moveValue(amount, 0, 1, true), moveValue(amount, 0, -1, true), moveValue(amount, 0, 1, false)]).toEqual([0.2, -0.2, 0.02])
    expect([moveValue(amount, 0.95, 1, true), moveValue(amount, -0.99, -1, false)]).toEqual([1, -1])
  })

  test('moves by at least a step', () => {
    const quarters = { ...param('a', 0, 1, 0), step: 0.25 }
    expect([true, false].map((isLarge) => moveValue(quarters, 0.5, 1, isLarge))).toEqual([0.75, 0.75])
    const percent = { ...param('a', 0, 100, 0), step: 1 }
    expect([true, false].map((isLarge) => moveValue(percent, 50, -1, isLarge))).toEqual([40, 49])
  })
})

describe('audio files', () => {
  const [file] = compile('const a = createAudioFile(); out[0] = a[0].read(0);').patch!.params
  const picked = { audio: 'ab'.repeat(16), name: 'Kick' }

  test('keep what was picked, also that it is none, and have no value otherwise', () => {
    for (const value of [picked, noFile]) expect(carryOver([file!], new Map([['a', value]])).get('a')).toEqual(value)
    expect(carryOver([file!], new Map()).has('a')).toBe(false)
    expect(carryOver([file!], new Map([['a', 0.5]])).has('a')).toBe(false)
  })

  test('are told apart from other values', () => {
    expect([picked, noFile].every(isFileValue)).toBe(true)
    expect([undefined, 1, 'x', [1], { 'a b': 1 }, { audio: '../x', name: 'x' }, { audio: '' }].some(isFileValue)).toBe(false)
  })

  test('of a list are kept in their order, and turn from one into several and back', () => {
    const [list] = compile('const a = createAudioFiles(2); out[0] = a[0][0].read(0);').patch!.params
    const [snare, hat] = ['cd', 'ef'].map((digits) => ({ audio: digits.repeat(16), name: digits }))
    const carry = (param: typeof file, value: ParamValue) => carryOver([param!], new Map([['a', value]])).get('a')
    expect(carry(list, { files: [snare!, picked] })).toEqual({ files: [snare!, picked] })
    // Those that are too many are only left out where they are played, so that they are still there if the count goes up again.
    expect(carry(list, { files: [snare!, picked, hat!] })).toEqual({ files: [snare!, picked, hat!] })
    expect(carry(list, picked)).toEqual({ files: [picked] })
    expect(carry(file, { files: [snare!, picked] })).toEqual(snare!)
    expect([listFiles({ files: [snare!, picked] }), listFiles(picked), listFiles(noFile), listFiles(1)]).toEqual([[snare!, picked], [picked], [], []])
  })

  test('are nothing that the engine sets', () => {
    expect(listSettings(file! as never, picked)).toEqual([])
  })
})

test('the settings of all kinds of params can be read back as values', () => {
  const source = `const a = createParam(0, 1, 0.5); const b = createParam({ choices: ['x', 'y'] }); const c = createParamTable(2, 0, 9, 1, { step: 1 });
    const d = createParamMatrix(['p', 'q'], ['r', 's'], 0, 1, 0); const e = createButton();
    const f = createParamCurve(0, 1, [[0, 0], [1, 1]]); const g = createParamCurve(0, 1, [[0, 0], [0.5, 1], [1, 0]]); out[0] = 0;`
  const { params } = compile(source).patch!
  const values = new Map<string, ParamValue>([['a', 0.25], ['b', 'y'], ['c', [3, 1]], ['d', { 'p r': 0.5, 'p s': 0, 'q r': 0, 'q s': 1 }], ['f', [[0, 1], [0.5, 0, 3], [1, 0.5], [1, 0.25, -2]]], ['g', [[0, 0], [1, 0]]]])
  const settings = params.filter(hasValue).flatMap((param) => listSettings(param, values.get(param.name)!))
  expect(readSettings(params, settings)).toEqual(values)
})
