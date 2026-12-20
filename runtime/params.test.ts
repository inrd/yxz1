import { describe, expect, test } from 'bun:test'
import type { ParamInfo } from './abi'
import { getPosition, getSlope, getValueAt } from './params'

const param = (min: number, max: number, mid?: number): ParamInfo => ({ id: 0, name: 'a', min, max, default: min, mid })

/** How far apart two values are, as a part of the range. */
const compare = ({ min, max }: ParamInfo, a: number, b: number) => Math.abs(a / max - b / max) / (1 - min / max)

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
