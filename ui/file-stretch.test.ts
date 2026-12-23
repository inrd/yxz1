import { expect, test } from 'bun:test'
import { getStretchRatio, limitStretchRatio, maxStretchedDuration, stretchChannel } from './file-stretch'

function stretch(input: Float32Array, length: number, grain: number, fade: number): Float32Array {
  const output = new Float32Array(length)
  stretchChannel(input, output, grain, fade)
  return output
}

/** With a whole number of cycles, so that it loops. */
const createSine = (length: number, cycles: number) =>
  Float32Array.from({ length }, (_, i) => Math.sin((2 * Math.PI * cycles * i) / length))

test('the crossfades keep the level, also where the ends meet', () => {
  for (const [from, to, grain, fade] of [
    [1000, 2500, 90, 12],
    [1000, 333, 90, 13],
    [1000, 4000, 7, 100],
    [10, 25, 90, 12],
    [1, 4, 90, 12],
    [4, 1, 90, 12],
  ] as const) {
    for (const sample of stretch(new Float32Array(from).fill(1), to, grain, fade)) expect(sample).toBeCloseTo(1, 5)
  }
})

test('the grains come from the same relative places, at the speed of the file', () => {
  const input = Float32Array.from({ length: 1000 }, (_, i) => i)
  const output = stretch(input, 2000, 100, 10)
  // Away from the crossfades, each grain goes on by one sample at a time.
  for (const grain of [0, 1, 7, 19]) {
    for (const i of [5, 50, 94]) expect(output[grain * 100 + i]).toBe((grain * 50 + i) % 1000)
  }
})

test('the result loops without a seam', () => {
  const output = stretch(createSine(4800, 10), 7200, 700, 100)
  const steps = output.map((sample, i) => Math.abs(sample - output.at(i - 1)!))
  // The steepest step of the sine is 0.013, and a crossfade of 100 samples adds up to 0.02.
  expect(Math.max(...steps)).toBeLessThan(0.034)
})

test('the knob has the whole file in the middle, and a factor of 4 at its ends', () => {
  expect([-2, -1, 0, 1, 2].map(getStretchRatio)).toEqual([0.25, 0.5, 1, 2, 4])
  expect(getStretchRatio(0.58)).toBe(1.49)
})

test('a long file stretches up to the longest result, and one beyond it only gets shorter', () => {
  expect(limitStretchRatio(4, 10)).toBe(4)
  expect(limitStretchRatio(4, maxStretchedDuration / 2)).toBe(2)
  expect(limitStretchRatio(4, maxStretchedDuration * 2)).toBe(1)
  expect(limitStretchRatio(0.5, maxStretchedDuration * 2)).toBe(0.5)
})
