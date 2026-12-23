import { expect, test } from 'bun:test'
import { countPasses, findLoopSample, repeatChannel } from './file-loop'

const sampleRates = [44100, 48000, 96000]
const maxSeconds = 30

/** How many samples a loop of these beats takes, which can be a fraction. */
const getPassLength = (beats: number, tempo: number, sampleRate: number) => (beats * 60 * sampleRate) / tempo

test('repeats a loop only if it does not have a whole number of samples', () => {
  expect(countPasses(24000, 1e6)).toBe(1)
  expect(countPasses(1000.25, 1e6)).toBe(4)
  // However long it is, it is there once.
  expect(countPasses(1000.25, 10)).toBe(1)
})

test('a loop stays within 3 ms of the beats for an hour, at any tempo', () => {
  for (const sampleRate of sampleRates) {
    for (const beats of [1, 2, 4, 8, 16, 32, 64, 128]) {
      for (let tempo = 40; tempo <= 240; tempo++) {
        const passLength = getPassLength(beats, tempo, sampleRate)
        const length = countPasses(passLength, maxSeconds * sampleRate) * passLength
        expect(Math.abs(Math.round(length) / length - 1) * 3600).toBeLessThan(0.003)
      }
    }
  }
})

test('each pass begins at the sample closest to its beat, and leaves no gap before the next one', () => {
  const input = Float32Array.from([1, 2, 3])
  // Passes of 3 1/3 and of 2 2/3 samples.
  const longer = new Float32Array(10)
  repeatChannel(input, longer, 3)
  expect(Array.from(longer)).toEqual([1, 2, 3, 1, 2, 3, 1, 1, 2, 3])
  const shorter = new Float32Array(8)
  repeatChannel(input, shorter, 3)
  expect(Array.from(shorter)).toEqual([1, 2, 3, 1, 2, 1, 2, 3])
})

test('a position in beats leads to the same place in the loop after many passes', () => {
  const sampleRate = 48000
  const beats = 4
  const tempo = 137
  const passLength = getPassLength(beats, tempo, sampleRate)
  const passes = countPasses(passLength, maxSeconds * sampleRate)
  const loop = { buffer: { length: Math.round(passes * passLength) } as AudioBuffer, passes }
  expect(findLoopSample(0, beats, loop)).toBe(0)
  expect(findLoopSample(passes * beats * 1000, beats, loop)).toBe(0)
  for (const pass of [0, 1, passes - 1, passes + 1]) {
    const start = Math.round((pass % passes) * passLength)
    expect(Math.abs(findLoopSample(pass * beats, beats, loop) - start)).toBeLessThanOrEqual(1)
    expect(Math.abs(findLoopSample((pass + 0.5) * beats, beats, loop) - start - passLength / 2)).toBeLessThanOrEqual(1)
  }
  // Just before the end, it does not go beyond the buffer.
  expect(findLoopSample(passes * beats - 1e-9, beats, loop)).toBe(0)
})
