import { expect, test } from 'bun:test'
import { createScopeBuffer, readableBlocks, readableSamples, scopeBlockSize, ScopeReader, ScopeWriter } from './scope-buffer'

function prepare(signals: number) {
  const buffer = createScopeBuffer(signals)
  return { writer: new ScopeWriter(buffer), reader: new ScopeReader(buffer), buffer }
}

const block = (fill: (i: number) => number) => Float64Array.from({ length: scopeBlockSize }, (_, i) => fill(i))

test('gives the samples of each signal, and the lowest and highest of each block', () => {
  const { writer, reader } = prepare(2)
  writer.write([block((i) => i), block((i) => 0 - i)])
  writer.write([block((i) => i + 1000), block(() => 0.5)])
  expect(reader.position).toBe(2 * scopeBlockSize)
  const samples = new Float32Array(4)
  reader.readSamples(0, scopeBlockSize + 2, samples)
  expect(Array.from(samples)).toEqual([126, 127, 1000, 1001])
  reader.readSamples(1, 4, samples)
  expect(Array.from(samples)).toEqual([0, -1, -2, -3])
  const [lows, highs] = [new Float32Array(2), new Float32Array(2)]
  reader.readBlocks(0, 2, lows, highs)
  expect([Array.from(lows), Array.from(highs)]).toEqual([[0, 1000], [127, 1127]])
  reader.readBlocks(1, 2, lows, highs)
  expect([Array.from(lows), Array.from(highs)]).toEqual([[-127, 0.5], [0, 0.5]])
})

test.each([NaN, Infinity, -Infinity, 1e300])('a block with %p has no range, and the next one has', (value) => {
  const { writer, reader } = prepare(1)
  writer.write([block((i) => (i === 7 ? value : 1))])
  writer.write([block(() => 1)])
  const [lows, highs] = [new Float32Array(2), new Float32Array(2)]
  reader.readBlocks(0, 2, lows, highs)
  expect([Array.from(lows), Array.from(highs)]).toEqual([[NaN, 1], [NaN, 1]])
})

test('keeps the latest value of each playhead behind the signals, also one that is no whole number', () => {
  const buffer = createScopeBuffer(1, 2)
  const [writer, reader] = [new ScopeWriter(buffer), new ScopeReader(buffer)]
  const read = () => [0, 1, 2].map((i) => reader.readPlayhead(i))
  expect(read()).toEqual([-1, -1, -1])
  writer.write([block((i) => i)], [block((i) => i), block((i) => i / 256)])
  expect(read()).toEqual([127, 127 / 256, -1])
  writer.write([block((i) => i)], [block(() => -1), block(() => 0.25)])
  expect(read()).toEqual([-1, 0.25, -1])
  const samples = new Float32Array(2)
  reader.readSamples(0, scopeBlockSize, samples)
  expect(Array.from(samples)).toEqual([126, 127])
})

test('keeps what can be read after it wrapped around, also the count of the samples', () => {
  const { writer, reader, buffer } = prepare(1)
  // Close to where an i32 becomes negative.
  new Int32Array(buffer, 0, 1)[0] = 2 ** 31 - 3 * scopeBlockSize
  const count = 2 * readableBlocks + 5
  for (let n = 0; n < count; n++) writer.write([block((i) => n + i / 256)])
  const end = reader.position
  expect(end).toBe(2 ** 31 + (count - 3) * scopeBlockSize)
  const samples = new Float32Array(readableSamples)
  reader.readSamples(0, end, samples)
  expect([samples[0], samples.at(-1)]).toEqual([count - readableSamples / scopeBlockSize, count - 1 + 127 / 256])
  const [lows, highs] = [new Float32Array(readableBlocks), new Float32Array(readableBlocks)]
  reader.readBlocks(0, end / scopeBlockSize, lows, highs)
  expect([lows[0], lows.at(-1), highs.at(-1)]).toEqual([count - readableBlocks, count - 1, count - 1 + 127 / 256])
})
