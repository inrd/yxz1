import { expect, test } from 'bun:test'
import { createSignalBuffer, readableLength, SignalReader, SignalWriter } from './signal-ring'

const blockSize = 128

function create(start = 0) {
  const buffer = createSignalBuffer(2)
  new Int32Array(buffer, 0, 1)[0] = start
  const writer = new SignalWriter(buffer)
  const reader = new SignalReader(buffer)
  let next = 1
  /** Writes 1, 2, 3 and so on to the left channel, and the negative to the right one. */
  const write = (blocks: number) => {
    for (let block = 0; block < blocks; block++) {
      const left = Float32Array.from({ length: blockSize }, () => next++)
      writer.write([left, left.map((value) => -value)])
    }
  }
  const read = (channel: number, length: number, end = reader.position) => {
    const target = new Float32Array(length)
    reader.read(channel, end, target)
    return [...target]
  }
  return { writer, reader, write, read }
}

test('reads the latest samples of each channel', () => {
  const { reader, write, read } = create()
  write(2)
  expect(reader.position).toBe(256)
  expect(read(0, 3)).toEqual([254, 255, 256])
  expect(read(1, 3)).toEqual([-254, -255, -256])
})

test('reads silence from before the first write', () => {
  const { write, read } = create()
  expect(read(0, 2)).toEqual([0, 0])
  write(1)
  expect(read(0, blockSize + 2).slice(0, 4)).toEqual([0, 0, 1, 2])
})

test('keeps the readable samples while a whole half is written', () => {
  const { reader, write, read } = create()
  write(1000)
  const end = reader.position
  const before = read(0, readableLength, end)
  expect(before[0]).toBe(1000 * blockSize - readableLength + 1)
  expect(before.at(-1)).toBe(1000 * blockSize)
  write(readableLength / blockSize)
  expect(read(0, readableLength, end)).toEqual(before)
})

test('goes on when the position wraps around', () => {
  const { reader, write, read } = create(2 ** 31 - blockSize)
  const start = reader.position
  write(2)
  expect(reader.position).toBeLessThan(0)
  expect((reader.position - start) | 0).toBe(2 * blockSize)
  expect(read(0, 256)).toEqual(Array.from({ length: 256 }, (_, i) => i + 1))
})

test('keeps mistakes as they are', () => {
  const { writer, read } = create()
  const block = Float32Array.of(NaN, Infinity, -Infinity, 1e30)
  writer.write([block, block])
  expect(read(1, 4)).toEqual([...block])
})
