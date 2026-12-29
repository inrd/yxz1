/** Samples per signal. A power of 2, so that positions wrap around with a mask. */
const sampleCapacity = 2 ** 16

const blockBits = 7

/** How many samples share a lowest and a highest value. Each call of `write` has to bring as many. */
export const scopeBlockSize = 2 ** blockBits

/** Blocks per signal, enough for the slowest scope at any sample rate. A power of 2 too. */
const blockCapacity = 2 ** 15

/** How much of the latest can be read, as in `signal-ring.ts`. The other half is room for what is written during a read. */
export const readableSamples = sampleCapacity / 2
export const readableBlocks = blockCapacity / 2

/** The number of samples written so far comes before the rest. */
const headerBytes = Int32Array.BYTES_PER_ELEMENT
const signalLength = sampleCapacity + 2 * blockCapacity

/**
 * Creates the memory for the signals that the scopes of a patch show, to share between a writer and a reader. Behind them
 * is a number for each playhead, of which only the latest matters. Until the first one, there is nothing to mark.
 */
export function createScopeBuffer(signals: number, playheads = 0): SharedArrayBuffer {
  const buffer = new SharedArrayBuffer(headerBytes + (signals * signalLength + playheads) * Float32Array.BYTES_PER_ELEMENT)
  viewPlayheads(buffer).fill(-1)
  return buffer
}

/** What is left behind whole signals, since there are never as many playheads as one of them has values. */
function viewPlayheads(buffer: SharedArrayBuffer): Float32Array {
  const values = new Float32Array(buffer, headerBytes)
  return values.subarray(values.length - (values.length % signalLength))
}

/** The audio thread's end. There must be only one. */
export class ScopeWriter {
  private readonly position: Int32Array
  /** For each signal its samples, then the lowest value of each block, and then the highest. */
  private readonly values: Float32Array
  private readonly playheads: Float32Array

  constructor(buffer: SharedArrayBuffer) {
    this.position = new Int32Array(buffer, 0, 1)
    this.values = new Float32Array(buffer, headerBytes)
    this.playheads = viewPlayheads(buffer)
  }

  /** Takes a block of each signal and of each playhead. Runs on the audio thread, so it must not allocate. */
  write(signals: readonly Float64Array[], playheads: readonly Float64Array[] = []): void {
    const { values } = this
    const position = this.position[0]!
    const start = position & (sampleCapacity - 1)
    const block = (position >>> blockBits) & (blockCapacity - 1)
    for (let signal = 0; signal < signals.length; signal++) {
      const source = signals[signal]!
      const offset = signal * signalLength
      let low = Infinity
      let high = -Infinity
      let areFinite = true
      for (let i = 0; i < scopeBlockSize; i++) {
        const value = Math.fround(source[i]!)
        values[offset + start + i] = value
        if (value < low) low = value
        if (value > high) high = value
        // Neither NaN nor an infinity gives 0.
        if (value - value !== 0) areFinite = false
      }
      const lows = offset + sampleCapacity
      values[lows + block] = areFinite ? low : NaN
      values[lows + blockCapacity + block] = areFinite ? high : NaN
    }
    for (let i = 0; i < playheads.length; i++) this.playheads[i] = playheads[i]![scopeBlockSize - 1]!
    // Last, so that a reader that sees the new position also sees the values.
    Atomics.store(this.position, 0, position + scopeBlockSize)
  }
}

/** Reads the signals from another thread, without ever making the writer wait. */
export class ScopeReader {
  private readonly header: Int32Array
  private readonly values: Float32Array
  private readonly playheads: Float32Array

  constructor(buffer: SharedArrayBuffer) {
    this.header = new Int32Array(buffer, 0, 1)
    this.values = new Float32Array(buffer, headerBytes)
    this.playheads = viewPlayheads(buffer)
  }

  /** The number of samples written so far. It starts over after about a day, and with it what the scopes show. */
  get position(): number {
    return Atomics.load(this.header, 0) >>> 0
  }

  /** The item that plays, or the position in a curve, or -1 for none. */
  readPlayhead(index: number): number {
    return this.playheads[index] ?? -1
  }

  /** Fills the target with the samples that end at a recent position. It can hold up to `readableSamples`. */
  readSamples(signal: number, end: number, target: Float32Array): void {
    this.read(signal * signalLength, sampleCapacity, end, target)
  }

  /**
   * Fills the targets with the lowest and the highest value of the blocks that end at a recent one, up to
   * `readableBlocks`. Both are NaN for a block with a value that is not finite.
   */
  readBlocks(signal: number, end: number, lows: Float32Array, highs: Float32Array): void {
    const offset = signal * signalLength + sampleCapacity
    this.read(offset, blockCapacity, end, lows)
    this.read(offset + blockCapacity, blockCapacity, end, highs)
  }

  private read(offset: number, capacity: number, end: number, target: Float32Array): void {
    const start = end - target.length
    for (let i = 0; i < target.length; i++) target[i] = this.values[offset + ((start + i) & (capacity - 1))]!
  }
}
