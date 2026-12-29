import { describe, expect, test } from 'bun:test'
import { createFourierTransform, createSpectrumAnalyzer, frequencyPosition, highestLevel, SpectrumLevels, spectrumSize } from './spectrum-analysis'

const size = 1024

function measure(signal: (i: number) => number): Float32Array {
  const levels = new Float32Array(size / 2 + 1)
  createSpectrumAnalyzer(size)(Float32Array.from({ length: size }, (_, i) => signal(i)), levels)
  return levels
}

const sine = (cycles: number, amplitude = 1) => (i: number) => amplitude * Math.sin((2 * Math.PI * cycles * i) / size)

describe('createFourierTransform', () => {
  test('matches the definition', () => {
    const length = 16
    const input = Array.from({ length }, (_, i) => [Math.sin(i * i), Math.cos(3 * i * i)] as const)
    const real = Float64Array.from(input, ([x]) => x)
    const imaginary = Float64Array.from(input, ([, y]) => y)
    createFourierTransform(length)(real, imaginary)
    for (let k = 0; k < length; k++) {
      let x = 0
      let y = 0
      for (const [i, [a, b]] of input.entries()) {
        const angle = (-2 * Math.PI * k * i) / length
        x += a * Math.cos(angle) - b * Math.sin(angle)
        y += a * Math.sin(angle) + b * Math.cos(angle)
      }
      expect(real[k]).toBeCloseTo(x, 10)
      expect(imaginary[k]).toBeCloseTo(y, 10)
    }
  })
})

describe('createSpectrumAnalyzer', () => {
  test('reads the level of a sine at its frequency', () => {
    expect(measure(sine(100))[100]).toBeCloseTo(0, 3)
    expect(measure(sine(100, 0.1))[100]).toBeCloseTo(-20, 3)
    expect(measure(sine(100, 1000))[100]).toBeCloseTo(60, 3)
  })

  test('is low away from the sine, also if it does not fit the block', () => {
    const levels = measure(sine(100.5))
    expect(levels[100]).toBeGreaterThan(-1.5)
    expect(Math.max(...levels.subarray(0, 80), ...levels.subarray(121))).toBeLessThan(-75)
  })

  test('reads the level at both ends', () => {
    expect(measure(() => 0.5)[0]).toBeCloseTo(20 * Math.log10(0.5), 3)
    expect(measure((i) => (-1) ** i)[size / 2]).toBeCloseTo(0, 3)
  })

  test('is minus infinity for silence', () => {
    expect(measure(() => 0).every((level) => level === -Infinity)).toBe(true)
  })

  test('copes with the highest samples', () => {
    const levels = measure(sine(100, 3.4e38))
    expect(levels[100]).toBeCloseTo(20 * Math.log10(3.4e38), 1)
    expect(levels.some(Number.isNaN)).toBe(false)
  })

  test.each([NaN, Infinity, -Infinity])('is NaN everywhere with a %p', (value) => {
    expect(measure((i) => (i === 500 ? value : 0.5)).every(Number.isNaN)).toBe(true)
  })
})

describe('SpectrumLevels', () => {
  const tone = (amplitude: number) => Float32Array.from({ length: spectrumSize }, (_, i) => amplitude * Math.sin((2 * Math.PI * 100 * i) / spectrumSize))

  test('rise at once and fall slowly', () => {
    const levels = new SpectrumLevels()
    levels.update(tone(1), 0)
    expect(levels.shown[100]).toBeCloseTo(0, 3)
    levels.update(tone(0), 0.5)
    expect(levels.shown[100]).toBeCloseTo(-30, 3)
    levels.update(tone(0.5), 0)
    expect(levels.shown[100]).toBeCloseTo(-6.02, 2)
    levels.clear()
    expect(levels.shown.every((level) => level === -Infinity)).toBe(true)
  })

  test('take the latest samples, and do not keep a NaN', () => {
    const levels = new SpectrumLevels()
    levels.update(Float32Array.of(NaN, ...tone(1)), 0)
    expect(levels.shown[100]).toBeCloseTo(0, 3)
    levels.update(tone(NaN), 0)
    expect(levels.shown.every(Number.isNaN)).toBe(true)
    levels.update(tone(1), 0)
    expect(levels.shown[100]).toBeCloseTo(0, 3)
  })
})

describe('frequencyPosition', () => {
  test('is logarithmic', () => {
    expect(frequencyPosition(20, 20, 20000)).toBe(0)
    expect(frequencyPosition(200, 20, 20000)).toBeCloseTo(1 / 3)
    expect(frequencyPosition(20000, 20, 20000)).toBe(1)
  })
})

describe('highestLevel', () => {
  const levels = Float32Array.of(-40, -20, -60, 0, -80)

  test('finds a peak inside the range', () => {
    expect(highestLevel(levels, 1.5, 3.5)).toBe(0)
    expect(highestLevel(levels, 0.5, 2)).toBe(-20)
  })

  test('interpolates in a range without an index', () => {
    expect(highestLevel(levels, 0.25, 0.5)).toBe(-30)
  })

  test('is minus infinity beyond the end and for silence', () => {
    expect(highestLevel(levels, 3.5, 4.5)).toBe(-Infinity)
    expect(highestLevel(new Float32Array(4).fill(-Infinity), 1, 2.5)).toBe(-Infinity)
  })
})
