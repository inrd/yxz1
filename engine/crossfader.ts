import type { Patch } from './patch'

/**
 * Plays one patch and replaces it on request, running the old and the new one
 * side by side during an equal-power fade. Starts from silence.
 */
export class Crossfader {
  private current: Patch
  private incoming: Patch | null = null
  /** The latest patch requested during a fade. Fades in once that one ends. */
  private queued: Patch | null = null
  private position = 0
  /** Quarter sine from 0 to 1. Read backwards for the outgoing patch. */
  private readonly gains: Float64Array

  constructor(
    blockSize: number,
    private readonly fadeLength: number,
  ) {
    const silence = new Float64Array(blockSize)
    this.current = { process: () => silence, setParam: () => {} }
    this.gains = Float64Array.from({ length: fadeLength + 1 }, (_, i) =>
      Math.sin((Math.PI / 2) * (i / fadeLength)),
    )
  }

  swap(patch: Patch): void {
    if (this.incoming) this.queued = patch
    else this.incoming = patch
  }

  /** Sets a parameter of the latest patch, even if it is not audible yet. */
  setParam(id: number, value: number): void {
    const latest = this.queued ?? this.incoming ?? this.current
    latest.setParam(id, value)
  }

  /** Runs on the audio thread for every block, so it must not allocate. */
  process(input: Float32Array | undefined, output: Float32Array): void {
    const from = this.current.process(input)
    if (!this.incoming) {
      output.set(from)
      return
    }

    const to = this.incoming.process(input)
    const { gains, fadeLength } = this
    let position = this.position
    for (let i = 0; i < output.length; i++) {
      if (position < fadeLength) {
        output[i] = from[i]! * gains[fadeLength - position]! + to[i]! * gains[position]!
        position++
      } else {
        output[i] = to[i]!
      }
    }

    if (position < fadeLength) {
      this.position = position
    } else {
      this.current = this.incoming
      this.incoming = this.queued
      this.queued = null
      this.position = 0
    }
  }
}
