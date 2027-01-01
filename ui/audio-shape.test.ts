import { expect, test } from 'bun:test'
import { createShape, drawShape, isShape } from './audio-shape'

test('the loudest part has the highest bar, and silence none', () => {
  const samples = new Float32Array(4000)
  samples.fill(0.25, 0, 100)
  samples.fill(-0.5, 2000, 2100)
  const shape = createShape([samples])
  expect(isShape(shape)).toBe(true)
  expect(shape[20]).toBe('f')
  expect(shape[0]).toBe('9')
  expect(shape.replaceAll('0', '')).toHaveLength(2)
})

test('the level of the file does not count, and neither does a silent channel', () => {
  const samples = Float32Array.from({ length: 100_000 }, (_, i) => Math.sin(i / 10) * (i / 100_000))
  const shape = createShape([samples])
  expect(createShape([samples.map((sample) => sample / 8), new Float32Array(100_000)])).toBe(shape)
})

test('any file has a shape', () => {
  const silent = '0'.repeat(40)
  expect(createShape([new Float32Array(1000)])).toBe(silent)
  expect(createShape([])).toBe(silent)
  expect(isShape(createShape([Float32Array.of(0.5, -0.5, 1)]))).toBe(true)
  expect(isShape(createShape([Float32Array.of(NaN, Infinity, 0.5).slice()]))).toBe(true)
})

test('only digits can be a shape, since it becomes an image', () => {
  expect(isShape('"'.repeat(40))).toBe(false)
  expect(isShape('12')).toBe(false)
  expect(isShape(undefined)).toBe(false)
  expect(drawShape('0'.repeat(40))).toStartWith('url("data:image/svg+xml,')
})
