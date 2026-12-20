import { describe, expect, test } from 'bun:test'
import { findTrigger, peakLevel, roundUpLevel } from './signal-analysis'

describe('peakLevel', () => {
  test('is the highest absolute value', () => {
    expect(peakLevel(Float32Array.of(0.25, -2, 1))).toBe(2)
    expect(peakLevel(new Float32Array(4))).toBe(0)
  })

  test('leaves out what comes before the start', () => {
    expect(peakLevel(Float32Array.of(2, NaN, 0.5), 2)).toBe(0.5)
    expect(peakLevel(Float32Array.of(2), 1)).toBe(0)
  })

  test('is infinite with an infinity or a NaN', () => {
    expect(peakLevel(Float32Array.of(0, -Infinity, 1))).toBe(Infinity)
    expect(peakLevel(Float32Array.of(0, NaN, 1))).toBe(Infinity)
  })
})

describe('findTrigger', () => {
  const period = 100
  const sine = (length: number, phase: number, offset = 0) =>
    Float32Array.from({ length }, (_, i) => offset + Math.sin((2 * Math.PI * (i + phase)) / period))

  test.each([0, 5])('starts a sine with an offset of %p at the same phase', (offset) => {
    for (let phase = 0.5; phase < period; phase++) {
      const trigger = findTrigger(sine(450, phase, offset), 200)
      expect(trigger).toBeGreaterThan(250 - period)
      expect(trigger).toBeLessThanOrEqual(250)
      const start = (trigger + phase) % period
      expect(Math.min(start, period - start)).toBeLessThan(2)
    }
  })

  test('ignores small wiggles around the middle', () => {
    const signal = sine(450, 0.5).map((sample, i) => sample + 0.1 * (-1) ** i)
    const start = (findTrigger(signal, 200) + 0.5) % period
    expect(Math.min(start, period - start)).toBeLessThan(3)
  })

  test('shows the latest samples of a signal that does not rise', () => {
    expect(findTrigger(new Float32Array(300).fill(0.5), 200)).toBe(100)
    expect(findTrigger(new Float32Array(300).fill(NaN), 200)).toBe(100)
    expect(findTrigger(new Float32Array(300).fill(Infinity), 200)).toBe(100)
  })

  test('finds the period around infinities and NaN', () => {
    const signal = sine(450, 0.5)
    signal[20] = NaN
    signal[30] = -Infinity
    expect(findTrigger(signal, 200)).toBe(200)
  })
})

describe('roundUpLevel', () => {
  test.each([
    [0.01, 0.01],
    [0.011, 0.02],
    [0.126, 0.2],
    [0.3, 0.5],
    [0.51, 1],
    [1, 1],
    [1.01, 2],
    [2.5, 5],
    [7, 10],
  ])('rounds %p up to %p', (level, rounded) => {
    expect(roundUpLevel(level)).toBe(rounded)
  })
})
