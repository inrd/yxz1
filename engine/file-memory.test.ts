import { expect, test } from 'bun:test'
import { fileFields, maxFileSamples } from '../runtime/abi'
import { areFilesTooLong, createFileMemory, type AudioFileData } from './file-memory'

const file = (left: number[], right = left): AudioFileData => ({ left: new Float32Array(left), right: new Float32Array(right) })

/** What a patch finds for each file. */
function readFiles(memory: WebAssembly.Memory, count: number): number[][][] {
  const header = new Int32Array(memory.buffer, 0, count * fileFields)
  return Array.from({ length: count }, (_, i) => {
    const [address, length] = [header[i * fileFields]!, header[i * fileFields + 1]!]
    return [0, 1].map((side) => Array.from(new Float32Array(memory.buffer, address + side * length * 4, length)))
  })
}

test('has both sides of each file', () => {
  expect(readFiles(createFileMemory([file([1, 2, 3], [4, 5, 6]), file([7])]), 2)).toEqual([[[1, 2, 3], [4, 5, 6]], [[7], [7]]])
})

test('has a single silent item for a file that is missing or empty', () => {
  expect(readFiles(createFileMemory([null, file([]), file([1])]), 3)).toEqual([[[0], [0]], [[0], [0]], [[1], [1]]])
})

test('has the samples of a file once, however often it is used', () => {
  const [kick, snare] = [file([1, 2], [3, 4]), file([5])]
  const memory = createFileMemory([snare, kick, null, snare, kick, null])
  expect(readFiles(memory, 6)).toEqual([[[5], [5]], [[1, 2], [3, 4]], [[0], [0]], [[5], [5]], [[1, 2], [3, 4]], [[0], [0]]])
  const addresses = Array.from({ length: 6 }, (_, i) => new Int32Array(memory.buffer)[i * fileFields])
  expect(new Set(addresses).size).toBe(3)
  const long = { length: maxFileSamples / 2 } as Float32Array
  const recording = { left: long, right: long }
  expect(areFilesTooLong([recording, recording])).toBe(false)
  expect(areFilesTooLong([recording, { ...recording }])).toBe(true)
})

test('is shared, so that the audio thread gets it without a copy', () => {
  expect(createFileMemory([null]).buffer).toBeInstanceOf(SharedArrayBuffer)
})

test('refuses files that are too long together', () => {
  const long = { length: maxFileSamples / 2 } as Float32Array
  expect(areFilesTooLong([{ left: long, right: long }])).toBe(false)
  expect(areFilesTooLong([{ left: long, right: long }, null])).toBe(true)
  expect(() => createFileMemory([{ left: long, right: long }, null])).toThrow('60000000')
})
