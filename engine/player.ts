import { Crossfader } from './crossfader'
import { OutputGuard, type OutputStatus } from './guard'
import type { Patch } from './patch'
import type { SignalWriter } from './signal-ring'

/** The length of a crossfade from one patch to the next. */
export const fadeSeconds = 0.02
const clipHoldSeconds = 1

/** Plays patches with a crossfade between them, and keeps the output safe. */
export class PatchPlayer {
  private readonly crossfader: Crossfader
  private readonly guard: OutputGuard

  constructor(
    channels: number,
    sampleRate: number,
    blockSize: number,
    onStatus: (status: OutputStatus) => void,
    /** Receives the output for display, as it is before the guard. */
    private readonly signal: SignalWriter,
  ) {
    const fadeLength = Math.round(fadeSeconds * sampleRate)
    this.crossfader = new Crossfader(blockSize, fadeLength)
    this.guard = new OutputGuard(channels, fadeLength, clipHoldSeconds * sampleRate, onStatus)
  }

  /**
   * Crossfades to a patch. With `keepsMemory`, its machines go on from what they keep in the latest one. If the output is
   * muted, brings the sound back with it. It starts fresh then, because what caused the mute can be in the memory.
   */
  swap(patch: Patch, keepsMemory = false): void {
    this.crossfader.swap(patch, keepsMemory && !this.guard.muted)
    if (!this.guard.muted) return
    // The old patch may be what caused the mute, so it must not be mixed in.
    this.crossfader.finish()
    this.guard.release()
  }

  /** Sets a parameter of the latest patch, even if it is not audible yet. */
  setParam(id: number, value: number): void {
    this.crossfader.setParam(id, value)
  }

  /** Presses or releases a button of the latest patch in the same way. */
  setButton(id: number, isHeld: boolean): void {
    this.crossfader.setButton(id, isHeld)
  }

  /**
   * Brings the sound back if the output is muted. The patch starts over with
   * its parameters kept, so that it recovers from infinities and NaN in its state.
   */
  unmute(): void {
    if (!this.guard.muted) return
    // There is only one patch left to reset, because a mute ends any crossfade.
    this.crossfader.reset()
    this.guard.release()
  }

  /** Runs on the audio thread for every block, so it must not allocate. */
  process(input: readonly Float32Array[], output: readonly Float32Array[]): void {
    this.crossfader.process(input, output)
    this.signal.write(output)
    const wasMuted = this.guard.muted
    this.guard.process(output)
    if (this.guard.muted && !wasMuted) {
      // A queued patch replaces the ones that caused the mute, like a later swap.
      if (this.crossfader.finish()) this.guard.release()
    }
  }
}
