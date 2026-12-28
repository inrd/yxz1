import { expect, test } from 'bun:test'
import { blockSize } from './messages'
import { RecordingFile, type WritableFile } from './recording-file'
import { createRecordingBuffer, recordingCapacity, RecordingControl, RecordingReader, RecordingWriter } from './recording-ring'
import { getHeaderBytes } from './wav'

const sampleRate = 48000

/** Like a file, with a limit to the space on the disk. */
class MemoryFile implements WritableFile {
  bytes = new Uint8Array(0)

  constructor(private readonly space = Infinity) {}

  write(bytes: Uint8Array, { at }: { at: number }): number {
    const size = Math.max(this.bytes.length, at + bytes.length)
    if (size > this.space) throw new DOMException('Full', 'QuotaExceededError')
    this.resize(size)
    this.bytes.set(bytes, at)
    return bytes.length
  }

  truncate(size: number): void {
    this.resize(size)
  }

  private resize(size: number): void {
    const bytes = new Uint8Array(size)
    bytes.set(this.bytes.subarray(0, size))
    this.bytes = bytes
  }
}

/** Records blocks that count up on the left, with the negative on the right. An `f32` has all of these numbers exactly. */
function create({ waitsForPlay = false, space = Infinity, maxSamples }: { waitsForPlay?: boolean; space?: number; maxSamples?: number } = {}) {
  const buffer = createRecordingBuffer(2, waitsForPlay)
  const writer = new RecordingWriter(buffer)
  const control = new RecordingControl(buffer)
  const target = new MemoryFile(space)
  const file = new RecordingFile(target, new RecordingReader(buffer), '32f', 2, sampleRate, maxSamples)
  const left = new Float32Array(blockSize)
  const right = new Float32Array(blockSize)
  let next = 1
  const play = (blocks: number, isPlaying = true) => {
    let isGoingOn = true
    for (let block = 0; block < blocks; block++) {
      for (let i = 0; i < blockSize; i++, next++) {
        left[i] = next
        right[i] = -next
      }
      isGoingOn = writer.write([left, right], isPlaying)
    }
    return isGoingOn
  }
  /** Both channels of the file. */
  const read = () => {
    const samples = new Float32Array(target.bytes.slice(getHeaderBytes('32f')).buffer)
    return [0, 1].map((channel) => samples.filter((_, i) => i % 2 === channel))
  }
  return { control, file, target, play, read }
}

/** Without `expect` for each of them, which would take long. */
const countsFrom = (samples: Float32Array, first: number, sign = 1) => samples.every((sample, i) => sample === sign * (first + i))

test('has every sample in its place, however irregularly the file is written, also when the memory is used again', () => {
  const { file, play, read } = create()
  const total = Math.ceil((2.5 * recordingCapacity) / blockSize)
  let blocks = 0
  for (let step = 1; blocks < total; step++) {
    // Up to most of what the memory holds, and sometimes nothing.
    const count = Math.min((step * 1237) % 7000, total - blocks)
    play(count)
    blocks += count
    expect(file.update()).toBe(true)
  }
  expect(file.finish()).toEqual({ end: 'stopped', samples: total * blockSize, lostSamples: 0 })
  const [left, right] = read()
  expect(left!.length).toBe(total * blockSize)
  expect(countsFrom(left!, 1)).toBe(true)
  expect(countsFrom(right!, 1, -1)).toBe(true)
})

test('the header has the number of samples', () => {
  const { file, target, play } = create()
  play(3)
  file.finish()
  const view = new DataView(target.bytes.buffer)
  expect(view.getUint32(46, true)).toBe(3 * blockSize)
  expect(view.getUint32(4, true)).toBe(target.bytes.length - 8)
})

test('what was overwritten before it could be saved is silent, is counted, and moves nothing', () => {
  const { file, play, read } = create()
  play(10)
  file.update()
  const late = 20
  play(recordingCapacity / blockSize + late)
  const { samples, lostSamples } = file.finish()
  // The block that may be written at the same moment counts too.
  const expectedLoss = (late + 1) * blockSize
  expect(lostSamples).toBe(expectedLoss)
  const [left] = read()
  expect(left!.length).toBe(samples)
  const saved = 10 * blockSize
  expect(countsFrom(left!.subarray(0, saved), 1)).toBe(true)
  expect(left!.subarray(saved, saved + expectedLoss).every((sample) => sample === 0)).toBe(true)
  expect(countsFrom(left!.subarray(saved + expectedLoss), saved + expectedLoss + 1)).toBe(true)
})

test('waits for the beats and starts with their first block', () => {
  const { control, file, play, read } = create({ waitsForPlay: true })
  expect(play(5, false)).toBe(true)
  expect(control.isWaiting).toBe(true)
  play(2)
  expect(control.isWaiting).toBe(false)
  // Once it runs, the beats do not matter any more.
  play(1, false)
  expect(file.finish().samples).toBe(3 * blockSize)
  expect(countsFrom(read()[0]!, 5 * blockSize + 1)).toBe(true)
})

test('starts without the beats if it is told to', () => {
  const { control, file, play } = create({ waitsForPlay: true })
  play(5, false)
  control.start()
  play(1, false)
  expect(file.finish().samples).toBe(blockSize)
})

test('takes nothing after the end, also if that comes while it waits', () => {
  const { control, file, play } = create()
  play(2)
  control.end()
  expect(play(2)).toBe(false)
  // This must not start it again.
  control.start()
  expect(play(1)).toBe(false)
  expect(file.finish().samples).toBe(2 * blockSize)

  const other = create({ waitsForPlay: true })
  other.control.end()
  expect(other.play(2)).toBe(false)
  expect(other.file.finish().samples).toBe(0)
  expect(other.target.bytes.length).toBe(0)
})

test('ends when the file is full', () => {
  const { file, play, read } = create({ maxSamples: 300 })
  play(2)
  expect(file.update()).toBe(true)
  play(2)
  expect(file.update()).toBe(false)
  expect(file.finish()).toEqual({ end: 'full', samples: 300, lostSamples: 0 })
  expect(countsFrom(read()[0]!, 1)).toBe(true)
})

test('keeps what it has when the disk is full', () => {
  const { file, target, play, read } = create({ space: 2000 })
  play(1)
  expect(file.update()).toBe(true)
  play(1)
  expect(file.update()).toBe(false)
  expect(file.finish()).toEqual({ end: 'noSpace', samples: blockSize, lostSamples: 0 })
  expect(target.bytes.length).toBe(getHeaderBytes('32f') + blockSize * 8)
  expect(countsFrom(read()[0]!, 1)).toBe(true)
})
