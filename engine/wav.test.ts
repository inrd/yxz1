import { expect, test } from 'bun:test'
import { createWavHeader, encodeSamples, getFrameBytes, getHeaderBytes, getMaxFrames, wavFormats, type WavFormat } from './wav'

function encode(channels: number[][], format: WavFormat, random?: () => number): DataView {
  const frames = channels[0]!.length
  const bytes = new Uint8Array(frames * getFrameBytes(format, channels.length))
  encodeSamples(channels.map((samples) => Float32Array.from(samples)), frames, format, bytes, random)
  return new DataView(bytes.buffer)
}

const readText = (view: DataView, offset: number, length = 4) => String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(offset + i)))

test.each([
  ['16', 1, 4],
  ['24', 1, 6],
  ['32f', 3, 8],
] as const)('the header of %s bits describes the samples', (format, code, frameBytes) => {
  const header = createWavHeader(format, 2, 48000, 1000)
  const view = new DataView(header.buffer)
  expect(header.length).toBe(getHeaderBytes(format))
  expect(readText(view, 0)).toBe('RIFF')
  expect(view.getUint32(4, true)).toBe(header.length - 8 + 1000 * frameBytes)
  expect(readText(view, 8, 8)).toBe('WAVEfmt ')
  expect(view.getUint16(20, true)).toBe(code)
  expect(view.getUint16(22, true)).toBe(2)
  expect(view.getUint32(24, true)).toBe(48000)
  expect(view.getUint32(28, true)).toBe(48000 * frameBytes)
  expect(view.getUint16(32, true)).toBe(frameBytes)
  expect(view.getUint16(34, true)).toBe((8 * frameBytes) / 2)
  expect(readText(view, header.length - 8)).toBe('data')
  expect(view.getUint32(header.length - 4, true)).toBe(1000 * frameBytes)
  if (format === '32f') expect([readText(view, 38), view.getUint32(46, true)]).toEqual(['fact', 1000])
})

test('counts the padding of an odd number of bytes', () => {
  const view = new DataView(createWavHeader('24', 1, 48000, 3).buffer)
  expect(view.getUint32(40, true)).toBe(9)
  expect(view.getUint32(4, true)).toBe(36 + 10)
})

test('the sizes of the largest file fit into its header', () => {
  for (const format of wavFormats) {
    const frames = getMaxFrames(format, 2)
    const size = getHeaderBytes(format) - 8 + frames * getFrameBytes(format, 2)
    expect(new DataView(createWavHeader(format, 2, 48000, frames).buffer).getUint32(4, true)).toBe(size)
    expect(size + getFrameBytes(format, 2)).toBeGreaterThan(2 ** 32 - 16)
  }
})

test('floats keep every bit, with the channels in turns', () => {
  const [left, right] = [
    [0.1, -1, 1e-30],
    [3.7, 0, 0.5],
  ]
  const view = encode([left!, right!], '32f')
  const samples = Array.from({ length: 6 }, (_, i) => view.getFloat32(4 * i, true))
  expect(samples).toEqual([0.1, 3.7, -1, 0, 1e-30, 0.5].map(Math.fround))
})

test('24 bits are rounded and limited', () => {
  const step = 2 ** -23
  const view = encode([[0, step, -step, 0.5, -1, 1, 2, -2]], '24')
  const samples = Array.from({ length: 8 }, (_, i) => view.getUint16(3 * i, true) + view.getInt8(3 * i + 2) * 65536)
  expect(samples).toEqual([0, 1, -1, 2 ** 22, -(2 ** 23), 2 ** 23 - 1, 2 ** 23 - 1, -(2 ** 23)])
})

test('16 bits have noise that keeps the average of quiet sounds, and silence stays silent', () => {
  const count = 20000
  const read = (view: DataView) => Array.from({ length: count }, (_, i) => view.getInt16(2 * i, true))
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const quiet = read(encode([new Array(count).fill(0.3 / 32768)], '16', random))
  expect(quiet.reduce((sum, value) => sum + value, 0) / count).toBeCloseTo(0.3, 1)
  expect(new Set(read(encode([new Array(count).fill(0)], '16', random)))).toEqual(new Set([0]))
  const loud = encode([[1, -1]], '16', random)
  expect(loud.getInt16(0, true)).toBeGreaterThan(32765)
  expect(loud.getInt16(2, true)).toBeLessThan(-32765)
})
