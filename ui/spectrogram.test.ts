import { expect, test } from 'bun:test'
import { createScopeBuffer, scopeBlockSize, ScopeReader, ScopeWriter } from '../engine/scope-buffer'
import { columnCount, rowCount, SpectrogramHistory } from './spectrogram'
import { getFrequencyPosition } from './spectrum-plot'

/** Plays signals that are functions of the time in seconds, and shows them after each step of `run`. */
function record(seconds: number, sampleRate: number, ...signals: Array<(time: number) => number>) {
  const buffer = createScopeBuffer(signals.length)
  const writer = new ScopeWriter(buffer)
  const source = { reader: new ScopeReader(buffer), signals: signals.map((_, i) => i), sampleRate }
  const history = new SpectrogramHistory(signals.length, seconds)
  let position = 0
  const run = (seconds: number) => {
    for (const end = position + seconds * sampleRate; position < end; position += scopeBlockSize) {
      writer.write(signals.map((signal) => Float64Array.from({ length: scopeBlockSize }, (_, i) => signal((position + i) / sampleRate))))
    }
    return history.update(source)
  }
  history.update(source)
  /** The latest column is 1. */
  const column = (signal: number, back: number) => {
    const start = ((history.next - back + columnCount) % columnCount) * rowCount
    return history.shares[signal]!.subarray(start, start + rowCount)
  }
  return { run, column, history, source }
}

const sine = (hertz: number, amplitude = 1) => (time: number) => amplitude * Math.sin(2 * Math.PI * hertz * time)
const findHighest = (column: Float32Array) => column.indexOf(Math.max(...column))

test.each([44100, 48000, 96000, 192000])('at %d Hz, a tone is at its frequency and has its level', (rate) => {
  const { run, column } = record(1, rate, sine(1000), sine(5000, 0.1))
  run(0.3)
  const rowOf = (hertz: number) => Math.floor(getFrequencyPosition(hertz) * rowCount)
  expect(Math.abs(findHighest(column(0, 1)) - rowOf(1000))).toBeLessThanOrEqual(1)
  expect(Math.abs(findHighest(column(1, 1)) - rowOf(5000))).toBeLessThanOrEqual(1)
  expect(Math.max(...column(0, 1))).toBeCloseTo(1, 1)
  expect(Math.max(...column(1, 1))).toBeCloseTo(1 - 20 / 96, 1)
})

test('all columns together cover the time', () => {
  for (const seconds of [1, 2, 10]) {
    const { run, source } = record(seconds, 48000, sine(1000))
    let added = 0
    for (let i = 0; i < 30; i++) added += run(seconds / 60)
    expect(added).toBe(Math.floor((source.reader.position / 48000 / seconds) * columnCount))
  }
})

test('what was added stays where it is', () => {
  const { run, column } = record(2, 48000, (time) => (time < 0.5 ? sine(200)(time) : sine(4000)(time)))
  for (let i = 0; i < 25; i++) run(0.02)
  const before = column(0, 1).slice()
  let added = 0
  for (let i = 0; i < 25; i++) added += run(0.02)
  expect(column(0, 1 + added)).toEqual(before)
  expect(findHighest(column(0, 1))).toBeGreaterThan(findHighest(before))
})

test('what nobody looked at stays empty', () => {
  const { run, column } = record(1, 48000, sine(1000))
  run(0.1)
  expect(run(0.5)).toBe(columnCount / 2)
  expect(Math.max(...column(0, 1))).toBeGreaterThan(0.9)
  // A spectrum covers 41 columns here.
  expect(Math.max(...column(0, 41))).toBeGreaterThan(0.9)
  expect(Math.max(...column(0, 42))).toBe(0)
  expect(Math.max(...column(0, 125))).toBeGreaterThan(0.9)
  expect(run(3)).toBe(columnCount)
})

test('a NaN is only in the columns of its time', () => {
  const { run, column } = record(1, 48000, (time) => (time > 0.5 && time < 0.501 ? NaN : 0.5), sine(1000))
  for (let i = 0; i < 30; i++) run(0.02)
  expect(column(0, 1).every(Number.isNaN)).toBe(true)
  expect(column(1, 1).some(Number.isNaN)).toBe(false)
  for (let i = 0; i < 10; i++) run(0.02)
  expect(column(0, 1).some(Number.isNaN)).toBe(false)
})

test('starts anew with another patch', () => {
  const { run, history, source } = record(1, 48000, sine(1000))
  run(0.2)
  expect(history.update({ ...source, reader: new ScopeReader(createScopeBuffer(1)) })).toBe(columnCount)
  expect(history.next).toBe(0)
  expect(history.shares[0]!.every((share) => share === 0)).toBe(true)
})
