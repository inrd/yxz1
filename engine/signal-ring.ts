/** Samples per channel. A power of 2, so that positions wrap around with a mask. */
const capacity = 2 ** 15
const mask = capacity - 1

/**
 * How many of the latest samples can be read. The other half is room for what
 * is written during a read, which would otherwise overwrite the oldest ones.
 */
export const readableLength = capacity / 2

/** The number of samples written so far comes before the samples. */
const headerBytes = Int32Array.BYTES_PER_ELEMENT

/** Creates the memory of a ring buffer, to share between a writer and a reader. */
export function createSignalBuffer(channels: number): SharedArrayBuffer {
  return new SharedArrayBuffer(headerBytes + channels * capacity * Float32Array.BYTES_PER_ELEMENT)
}

/** The audio thread's end of a ring buffer. There must be only one. */
export class SignalWriter {
  private readonly position: Int32Array
  private readonly samples: Float32Array

  constructor(buffer: SharedArrayBuffer) {
    this.position = new Int32Array(buffer, 0, 1)
    this.samples = new Float32Array(buffer, headerBytes)
  }

  /** Runs on the audio thread for every block, so it must not allocate. */
  write(block: readonly Float32Array[]): void {
    const { samples } = this
    const position = this.position[0]!
    for (let channel = 0; channel < block.length; channel++) {
      const source = block[channel]!
      const offset = channel * capacity
      for (let i = 0; i < source.length; i++) samples[offset + ((position + i) & mask)] = source[i]!
    }
    // Last, so that a reader that sees the new position also sees the samples.
    Atomics.store(this.position, 0, position + block[0]!.length)
  }
}

/** Reads a ring buffer from another thread, without ever making the writer wait. */
export class SignalReader {
  private readonly header: Int32Array
  private readonly samples: Float32Array

  constructor(buffer: SharedArrayBuffer) {
    this.header = new Int32Array(buffer, 0, 1)
    this.samples = new Float32Array(buffer, headerBytes)
  }

  /**
   * The number of samples written so far, as an `i32` that wraps around after
   * some hours. `(b - a) | 0` is the distance between two positions regardless.
   */
  get position(): number {
    return Atomics.load(this.header, 0)
  }

  /**
   * Fills the target with the samples of a channel that end at a recent
   * position. It can hold up to `readableLength` samples. Those from before the
   * first write are zero.
   */
  read(channel: number, end: number, target: Float32Array): void {
    const offset = channel * capacity
    const start = end - target.length
    for (let i = 0; i < target.length; i++) target[i] = this.samples[offset + ((start + i) & mask)]!
  }
}
