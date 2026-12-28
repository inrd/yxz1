import { blockSize } from './messages'

/**
 * Samples per channel, a power of 2. About 20 seconds, so that nothing is lost while the disk or the whole computer
 * is busy.
 */
export const recordingCapacity = 2 ** 20
const mask = recordingCapacity - 1

/** The state and the number of samples written so far come before the samples. */
const headerLength = 2
const headerBytes = headerLength * Int32Array.BYTES_PER_ELEMENT
const stateIndex = 0
const positionIndex = 1

const waiting = 0
const running = 1
const ended = 2

/**
 * Creates the memory through which the sound of one recording goes, to share between the audio thread, the page and the
 * worker that writes the file. With `waitsForPlay`, it starts with the beats, and otherwise at once.
 */
export function createRecordingBuffer(channels: number, waitsForPlay: boolean): SharedArrayBuffer {
  const buffer = new SharedArrayBuffer(headerBytes + channels * recordingCapacity * Float32Array.BYTES_PER_ELEMENT)
  new Int32Array(buffer, 0, headerLength)[stateIndex] = waitsForPlay ? waiting : running
  return buffer
}

/** The audio thread's end. There must be only one. It never waits for the reader. */
export class RecordingWriter {
  private readonly header: Int32Array
  private readonly samples: Float32Array

  constructor(buffer: SharedArrayBuffer) {
    this.header = new Int32Array(buffer, 0, headerLength)
    this.samples = new Float32Array(buffer, headerBytes)
  }

  /**
   * Takes a block, unless the recording waits and the beats stand still. Returns false once it has ended. Runs on the audio
   * thread for every block, so it must not allocate.
   */
  write(block: readonly Float32Array[], isPlaying: boolean): boolean {
    const { header, samples } = this
    if (isPlaying) Atomics.compareExchange(header, stateIndex, waiting, running)
    const state = Atomics.load(header, stateIndex)
    if (state !== running) return state !== ended
    const position = header[positionIndex]!
    for (let channel = 0; channel < block.length; channel++) {
      const source = block[channel]!
      const offset = channel * recordingCapacity
      for (let i = 0; i < source.length; i++) samples[offset + ((position + i) & mask)] = source[i]!
    }
    // Last, so that a reader that sees the new position also sees the samples.
    Atomics.store(header, positionIndex, position + block[0]!.length)
    return true
  }
}

/** The state of a recording, for the page and the worker. */
export class RecordingControl {
  protected readonly header: Int32Array<SharedArrayBuffer>

  constructor(buffer: SharedArrayBuffer) {
    this.header = new Int32Array(buffer, 0, headerLength)
  }

  get isWaiting(): boolean {
    return Atomics.load(this.header, stateIndex) === waiting
  }

  get hasEnded(): boolean {
    return Atomics.load(this.header, stateIndex) === ended
  }

  /** The number of samples so far. It never wraps around, because a file is full before. */
  get position(): number {
    return Atomics.load(this.header, positionIndex)
  }

  /** Starts it if it waits for the beats. */
  start(): void {
    Atomics.compareExchange(this.header, stateIndex, waiting, running)
  }

  /** Ends it, also if the audio thread stands still. */
  end(): void {
    Atomics.store(this.header, stateIndex, ended)
    Atomics.notify(this.header, stateIndex)
  }
}

/** The worker's end. */
export class RecordingReader extends RecordingControl {
  private readonly samples: Float32Array

  constructor(buffer: SharedArrayBuffer) {
    super(buffer)
    this.samples = new Float32Array(buffer, headerBytes)
  }

  /** Blocks the thread for this time, or until the recording ends. Not for the page. */
  wait(milliseconds: number): void {
    const state = Atomics.load(this.header, stateIndex)
    if (state !== ended) Atomics.wait(this.header, stateIndex, state, milliseconds)
  }

  /**
   * Fills the targets, one for each channel, with this many samples from a position on. They must have been written already.
   * Returns how many of them came too late, because newer ones have replaced them. These are silent, so that the rest stays in time.
   */
  read(start: number, frames: number, targets: readonly Float32Array[]): number {
    targets.forEach((target, channel) => {
      const offset = channel * recordingCapacity
      for (let i = 0; i < frames; i++) target[i] = this.samples[offset + ((start + i) & mask)]!
    })
    // Only now, since the writer goes on during the copy. It may be in the middle of the next block.
    const oldest = this.position + blockSize - recordingCapacity
    const lost = Math.max(0, Math.min(oldest - start, frames))
    for (const target of targets) target.fill(0, 0, lost)
    return lost
  }
}
