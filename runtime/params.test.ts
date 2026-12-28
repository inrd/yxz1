import { describe, expect, test } from 'bun:test'
import type { RangeParam } from './abi'
import { getPosition, getSlope, getValueAt, isToggle, limitValue, moveBySteps } from './params'

const param = (min: number, max: number, mid?: number): RangeParam => ({ id: 0, name: 'a', min, max, default: min, mid })

/** How far apart two values are, as a part of the range. */
const compare = ({ min, max }: RangeParam, a: number, b: number) => Math.abs(a / max - b / max) / (1 - min / max)

const curves = [
  [20, 20000, 640],
  [0, 1, 0.5],
  [0, 10, 0.1],
  [0, 10, 9.9],
  [-60, 6, -12],
  [-5, -1, -4],
  [0, 1, 0.5 + 1e-15],
  [0, 1, 1e-12],
  [0, 1, 1 - 1e-12],
] as const

describe('a curve', () => {
  test.each(curves)('from %d to %d goes through %d in the middle', (min, max, mid) => {
    const curve = param(min, max, mid)
    expect(getValueAt(curve, 0)).toBe(min)
    expect(getValueAt(curve, 1)).toBe(max)
    expect(Math.abs(getValueAt(curve, 0.5) - mid)).toBeLessThan(1e-12 * (max - min))
    expect(getPosition(curve, min)).toBe(0)
    expect(getPosition(curve, max)).toBe(1)
    expect(getPosition(curve, mid)).toBeCloseTo(0.5, 5)
  })

  test.each(curves)('from %d to %d with %d in the middle only rises, and has a way back', (min, max, mid) => {
    const curve = param(min, max, mid)
    for (let i = 1; i <= 1000; i++) {
      const value = getValueAt(curve, i / 1000)
      expect(value).toBeGreaterThan(getValueAt(curve, (i - 1) / 1000) - 1e-15 * (max - min))
      expect(Math.abs(getValueAt(curve, getPosition(curve, value)) - value)).toBeLessThan(1e-12 * (max - min))
    }
  })

  test('is logarithmic if the middle is the geometric mean', () => {
    const curve = param(20, 20480, 640)
    for (let i = 0; i <= 10; i++) expect(getValueAt(curve, i / 10)).toBeCloseTo(20 * 2 ** i, 8)
  })

  test('is the same upside down', () => {
    for (let i = 0; i <= 10; i++) {
      expect(getValueAt(param(0, 1, 0.9), i / 10)).toBeCloseTo(1 - getValueAt(param(0, 1, 0.1), 1 - i / 10), 12)
    }
  })

  test('is a straight line without a middle, or with the center', () => {
    for (const line of [param(-2, 6), param(-2, 6, 2)]) {
      for (let i = 0; i <= 8; i++) {
        expect(getValueAt(line, i / 8)).toBeCloseTo(i - 2, 14)
        expect(getPosition(line, i - 2)).toBeCloseTo(i / 8, 14)
      }
      expect(getSlope(line, 0)).toBeCloseTo(8, 13)
    }
  })

  test('knows how fast it rises', () => {
    for (const [min, max, mid] of curves.slice(0, 6)) {
      const curve = param(min, max, mid)
      const slope = (getValueAt(curve, 0.3001) - getValueAt(curve, 0.2999)) / 0.0002
      expect(getSlope(curve, getValueAt(curve, 0.3)) / slope).toBeCloseTo(1, 5)
    }
  })

  test.each([
    [0, 1, 1e-300],
    [0, 1, 5e-324],
    [1, 2, 1 + 2 ** -52],
    [0, 1, 1 - 2 ** -53],
    [-1.5e308, 1.5e308, 1e307],
    [-1.5e308, 1.5e308, undefined],
    [0, 1.5e-323, 5e-324],
  ])('stays within the range from %d to %d, however extreme %d is', (min, max, mid) => {
    const curve = param(min, max, mid)
    for (let i = 0; i <= 100; i++) {
      const value = getValueAt(curve, i / 100)
      expect(value >= min && value <= max).toBe(true)
      const position = getPosition(curve, value)
      expect(position >= 0 && position <= 1).toBe(true)
      expect(compare(curve, getValueAt(curve, position), value)).toBeLessThan(min === 0 && max < 1 ? 0.5 : 1e-12)
    }
    expect([getValueAt(curve, 0), getValueAt(curve, 1)]).toEqual([min, max])
  })
})

describe('steps', () => {
  const stepped = (min: number, max: number, step: number, initial = min): RangeParam => ({ id: 0, name: 'a', min, max, default: initial, step })

  /** Every value that a param can have, from the minimum on. */
  function listValues(param: RangeParam): number[] {
    const values = [param.min]
    while (values.at(-1)! < param.max) values.push(moveBySteps(param, values.at(-1)!, 1))
    return values
  }

  test.each([
    [0, 1, 0.1, [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]],
    [-0.3, 0.3, 0.1, [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]],
    [0.05, 0.35, 0.1, [0.05, 0.15, 0.25, 0.35]],
    [-5, 5, 2.5, [-5, -2.5, 0, 2.5, 5]],
    [1, 8, 1, [1, 2, 3, 4, 5, 6, 7, 8]],
    [0, 3e-8, 1e-8, [0, 1e-8, 2e-8, 3e-8]],
    [0, 1, 1 / 3, [0, 1 / 3, 2 / 3, 1]],
    [-1, 1, 2, [-1, 1]],
  ])('from %d to %d by %d are the values that one would write', (min, max, step, values) => {
    const param = stepped(min, max, step)
    expect(listValues(param)).toEqual(values)
    expect(listValues(param).some((value) => Object.is(value, -0))).toBe(false)
    const back = values.toReversed().slice(1).map((_, i) => moveBySteps(param, max, -i - 1))
    expect(back).toEqual(values.toReversed().slice(1))
    for (const value of values) {
      for (const near of [value, value - step * 0.49, value + step * 0.49]) expect(limitValue(param, near)).toBe(value)
    }
  })

  test('are exact whole numbers if the minimum and the step are', () => {
    const param = stepped(-1e6, 1e6, 7, -1e6)
    for (let i = 0; i < 285000; i += 997) expect(limitValue(param, -1e6 + i * 7 + 3)).toBe(-1e6 + i * 7)
  })

  test('keep the ends and the default as the code has them', () => {
    const sum = 0.1 + 0.2
    expect(limitValue(stepped(0, 1, 0.1, sum), 0.3)).toBe(sum)
    expect(limitValue(stepped(0, sum, 0.1), 0.29)).toBe(sum)
    expect(limitValue(stepped(0, sum, 0.1, 0.3), 0.3)).toBe(0.3)
    expect(limitValue(stepped(0, sum, 0.1, 0.3), 5)).toBe(sum)
  })

  test('end at the range', () => {
    const param = stepped(1, 8, 1)
    expect([-Infinity, 0, 0.9, 8.1, Infinity].map((value) => limitValue(param, value))).toEqual([1, 1, 1, 8, 8])
    expect([moveBySteps(param, 8, 1), moveBySteps(param, 1, -1), moveBySteps(param, 7, 5)]).toEqual([8, 1, 8])
  })
})

test('only a param from 0 to 1 in steps of 1 is a toggle', () => {
  expect(isToggle({ min: 0, max: 1, step: 1 })).toBe(true)
  expect(isToggle({ min: 0, max: 1 })).toBe(false)
  expect(isToggle({ min: 0, max: 1, step: 0.5 })).toBe(false)
  expect(isToggle({ min: 0, max: 2, step: 1 })).toBe(false)
  expect(isToggle({ min: -1, max: 0, step: 1 })).toBe(false)
  expect(isToggle({ min: 1, max: 2, step: 1 })).toBe(false)
})
