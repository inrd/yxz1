import { fadeInGains } from './fade'
import { silentPatch, type Patch } from './patch'

/**
 * Plays one patch and replaces it on request, running the old and the new one
 * side by side during an equal-gain fade. Starts from silence.
 *
 * The two gains add up to 1, so a signal that both patches share keeps its
 * level. Unrelated signals dip by up to 3 dB halfway.
 *
 * A patch with a single output channel plays on every host channel. Otherwise
 * channels correspond by index: host channels without a patch output are silent,
 * and patch outputs without a host channel are dropped.
 */
export class Crossfader {
  private current: Patch = silentPatch
  private incoming: Patch | null = null
  /** The latest patch requested during a fade. Fades in once that one ends. */
  private queued: Patch | null = null
  private position = 0
  /** Gains of the incoming patch. */
  private readonly gains: Float64Array
  private readonly silence: Float64Array

  constructor(
    private readonly blockSize: number,
    private readonly fadeLength: number,
  ) {
    this.silence = new Float64Array(blockSize)
    this.gains = fadeInGains(fadeLength)
  }

  swap(patch: Patch): void {
    if (this.incoming) this.queued = patch
    else this.incoming = patch
  }

  /**
   * Jumps to the latest patch and drops the others. Only for when the output is
   * not heard. Returns whether that patch was still queued, so it has not run.
   */
  finish(): boolean {
    const wasQueued = this.queued !== null
    this.current = this.latest
    this.incoming = null
    this.queued = null
    this.position = 0
    return wasQueued
  }

  /** Sets a parameter of the latest patch, even if it is not audible yet. */
  setParam(id: number, value: number): void {
    this.latest.setParam(id, value)
  }

  /** Presses or releases a button of the latest patch in the same way. */
  setButton(id: number, isHeld: boolean): void {
    this.latest.setButton(id, isHeld)
  }

  /** Clears the signal state of the latest patch. Only for when the output is not heard. */
  reset(): void {
    this.latest.reset()
  }

  private get latest(): Patch {
    return this.queued ?? this.incoming ?? this.current
  }

  /** Runs on the audio thread for every block, so it must not allocate. */
  process(input: readonly Float32Array[], output: readonly Float32Array[]): void {
    const from = this.current.process(input)
    if (!this.incoming) {
      for (let channel = 0; channel < output.length; channel++) {
        output[channel]!.set(this.hostChannel(from, channel))
      }
      return
    }

    const to = this.incoming.process(input)
    for (let channel = 0; channel < output.length; channel++) {
      this.mix(this.hostChannel(from, channel), this.hostChannel(to, channel), output[channel]!)
    }

    this.position += this.blockSize
    if (this.position >= this.fadeLength) {
      this.current = this.incoming
      this.incoming = this.queued
      this.queued = null
      this.position = 0
    }
  }

  /** What a patch with these outputs plays on a host channel. */
  private hostChannel(outputs: readonly Float64Array[], channel: number): Float64Array {
    return (outputs.length === 1 ? outputs[0] : outputs[channel]) ?? this.silence
  }

  /** Fades one channel for one block, from the current position. */
  private mix(from: Float64Array, to: Float64Array, output: Float32Array): void {
    const { gains, fadeLength } = this
    let position = this.position
    for (let i = 0; i < output.length; i++) {
      if (position < fadeLength) {
        output[i] = from[i]! + (to[i]! - from[i]!) * gains[position]!
        position++
      } else {
        output[i] = to[i]!
      }
    }
  }
}
