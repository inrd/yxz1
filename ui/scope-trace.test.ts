import { describe, expect, test } from 'bun:test'
import { createScopeBuffer, scopeBlockSize, ScopeReader, ScopeWriter } from '../engine/scope-buffer'
import { AutoRange, maxSweepSeconds, pointCount, readTraces, type Trace } from './scope-trace'

/** Writes signals that are functions of the number of the sample, for a time. */
function record(seconds: number, sampleRate: number, ...signals: Array<(i: number) => number>) {
  const buffer = createScopeBuffer(signals.length)
  const writer = new ScopeWriter(buffer)
  const reader = new ScopeReader(buffer)
  let position = 0
  const run = (seconds: number) => {
    for (const end = position + seconds * sampleRate; position < end; position += scopeBlockSize) {
      writer.write(signals.map((signal) => Float64Array.from({ length: scopeBlockSize }, (_, i) => signal(position + i))))
    }
  }
  run(seconds)
  const read = (time: number) => readTraces(reader, signals.map((_, i) => i), time, sampleRate)
  return { read, run, get position() { return position } }
}

const times = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]

const count = (values: Float32Array, isMatch: (value: number) => boolean) => values.reduce((sum, value) => sum + (isMatch(value) ? 1 : 0), 0)

describe('a trace', () => {
  test.each([44100, 48000, 192000].flatMap((rate) => times.map((time) => [time, rate] as const)))('of %d s at %d Hz shows a single sample', (time, rate) => {
    // Close to the end, where every display still has it.
    const place = Math.round(rate * 11) - Math.round(rate * 0.012)
    const { read } = record(11, rate, (i) => (i === place ? 1 : 0))
    const [trace] = read(time)
    expect(trace!.first).toBe(0)
    expect(count(trace!.highs, (high) => high === 1)).toBe(1)
    expect(count(trace!.lows, (low) => low === 1)).toBe(0)
  })

  test.each(times)('of %d s marks where a value is not finite, and only there', (time) => {
    const place = 48000 * 11 - 600
    for (const value of [NaN, Infinity]) {
      const [trace] = record(11, 48000, (i) => (i === place ? value : 0.5)).read(time)
      const marked = count(trace!.highs, Number.isNaN)
      expect(marked).toBe(1)
      expect(count(trace!.lows, Number.isNaN)).toBe(marked)
      expect(count(trace!.highs, (high) => high === 0.5)).toBe(pointCount - marked)
    }
  })

  test.each(times)('of %d s only has points for what was written', (time) => {
    const { read } = record(time / 2, 48000, () => 1)
    const [trace] = read(time)
    expect(trace!.first / pointCount).toBeCloseTo(0.5, 0.5)
    expect(trace!.highs.at(-1)).toBe(1)
    expect(record(0, 48000, () => 1).read(time)[0]!.first).toBe(pointCount)
  })

  test('covers the time that is asked for', () => {
    // Rises by 1 in a second.
    for (const time of times) {
      const [trace] = record(11, 48000, (i) => i / 48000).read(time)
      expect(trace!.highs.at(-1)! - trace!.lows[0]!).toBeCloseTo(time, 1)
    }
  })
})

describe('a sweep', () => {
  const sine = (hz: number) => (i: number) => Math.sin((2 * Math.PI * hz * i) / 48000)

  test.each([0.02, 0.05, maxSweepSeconds])('of %d s starts at the same place of a wave', (time) => {
    const recording = record(1, 48000, sine(100))
    const first = recording.read(time)[0]!.highs
    for (let i = 0; i < 10; i++) {
      recording.run(0.0171)
      recording.read(time)[0]!.highs.forEach((high, point) => expect(Math.abs(high - first[point]!)).toBeLessThan(0.02))
    }
  })

  test('takes the second signal from the same time', () => {
    const [first, second] = record(1, 48000, sine(100), (i) => 2 * sine(100)(i)).read(0.05)
    first!.highs.forEach((high, i) => expect(second!.highs[i]).toBeCloseTo(high * 2, 5))
  })
})

test.each([0.2, 0.5, 1, 2, 10])('what scrolls over %d s only moves', (time) => {
  let state = 1
  const values = Array.from({ length: 48000 * 13 }, () => (state = (state * 48271) % 2147483647) / 2147483647)
  const recording = record(11, 48000, (i) => values[i]!)
  const before = Array.from(recording.read(time)[0]!.highs)
  recording.run(0.1)
  const after = Array.from(recording.read(time)[0]!.highs)
  const shift = before.indexOf(after[0]!) 
  expect(Math.abs(shift - (0.1 / time) * pointCount)).toBeLessThanOrEqual(1.1)
  expect(after.slice(0, pointCount - shift)).toEqual(before.slice(shift))
})

describe('the range', () => {
  const trace = (...values: number[]): Trace => ({ first: 0, lows: new Float32Array(pointCount).fill(values[0]!), highs: Float32Array.from({ length: pointCount }, (_, i) => values[i % values.length]!) })

  test.each([
    [[0, 1], { min: 0, max: 1 }],
    [[0, 0.3], { min: 0, max: 0.5 }],
    [[400, 440], { min: 0, max: 500 }],
    [[-0.5, 0.2], { min: -0.5, max: 0.5 }],
    [[-3, -1], { min: -5, max: 0 }],
    [[0, 0], { min: 0, max: 1 }],
    [[NaN, NaN], { min: 0, max: 1 }],
  ])('for %j is %j', (values, range) => {
    expect(new AutoRange(1).update([trace(...values)], 0)).toEqual(range)
  })

  test('grows at once, shrinks slowly, and stays in silence', () => {
    const range = new AutoRange(1)
    range.update([trace(0, 0.1)], 0)
    expect(range.update([trace(0, 0.1), trace(-8, 8)], 0.02)).toEqual({ min: -10, max: 10 })
    expect(range.update([trace(0, 0.1)], 0.02)).toEqual({ min: -10, max: 10 })
    expect(range.update([trace(0, 0)], 60)).toEqual({ min: -10, max: 10 })
    expect(range.update([trace(0, 0.1)], 60)).toEqual({ min: 0, max: 0.1 })
  })
})
