import { fadeInGains } from './fade'

const fullScale = 1
/** 12 dB above full scale. Rounded like the samples it is compared with. */
export const muteLevel = Math.fround(10 ** (12 / 20))

export type OutputStatus =
  | { state: 'clear' }
  /** Above full scale, and clamped to it. */
  | { state: 'clipping' }
  /** The peak is the level that caused it, or infinity if there is none because of a NaN. */
  | { state: 'muted'; peak: number }

/**
 * Protects the speakers from mistakes. Checks each block before it is played,
 * which adds no latency:
 *
 * - Up to full scale, the samples are left as they are.
 * - Up to `muteLevel`, they are clamped to full scale.
 * - Above, or with a NaN or an infinity, nothing of the block is played. The
 *   output fades from the last sample played to silence, and stays there until
 *   it is released.
 */
export class OutputGuard {
  private state: OutputStatus['state'] = 'clear'
  private releasing = false
  /** Samples since the output was muted or released, up to the fade length. */
  private position: number
  /** Samples left until the output no longer counts as clipping. */
  private clipHold = 0
  private mutePeak = 0
  /** The last sample played on each channel. */
  private readonly last: Float32Array
  private readonly gains: Float64Array

  /**
   * Status changes are reported at the end of the fade for a mute, with the
   * highest peak until then, and after `clipHoldLength` samples without
   * clipping. So they are rare enough to be sent to another thread.
   */
  constructor(
    channels: number,
    private readonly fadeLength: number,
    private readonly clipHoldLength: number,
    private readonly onStatus: (status: OutputStatus) => void,
  ) {
    this.position = fadeLength
    this.last = new Float32Array(channels)
    this.gains = fadeInGains(fadeLength)
  }

  get muted(): boolean {
    return this.state === 'muted'
  }

  /**
   * Fades the output back in, once the fade to silence has ended. Mutes it
   * again if it is still too loud.
   */
  release(): void {
    this.releasing = this.muted
  }

  /**
   * Replaces the samples of a block with those to play. Runs on the audio
   * thread, so it must not allocate except when the status changes.
   */
  process(block: readonly Float32Array[]): void {
    const fading = this.position < this.fadeLength
    if (this.muted && (fading || !this.releasing)) {
      if (fading) this.mutePeak = Math.max(this.mutePeak, peakOf(block))
      this.fadeOut(block)
      return
    }

    const peak = peakOf(block)
    if (peak > muteLevel) {
      this.state = 'muted'
      this.releasing = false
      this.position = 0
      this.mutePeak = peak
      this.fadeOut(block)
      return
    }

    if (this.muted) {
      this.releasing = false
      this.position = 0
    }
    this.updateClipping(peak > fullScale, block[0]!.length)
    if (peak > fullScale) clamp(block)
    if (this.position < this.fadeLength) this.fadeIn(block)
    for (let channel = 0; channel < block.length; channel++) {
      this.last[channel] = block[channel]!.at(-1)!
    }
  }

  private updateClipping(clipping: boolean, samples: number): void {
    if (clipping) {
      this.clipHold = this.clipHoldLength
      if (this.state === 'clipping') return
      this.state = 'clipping'
    } else {
      this.clipHold -= samples
      if (this.state === 'clear' || (this.state === 'clipping' && this.clipHold > 0)) return
      this.state = 'clear'
    }
    this.onStatus({ state: this.state })
  }

  private fadeIn(block: readonly Float32Array[]): void {
    const { gains, position, fadeLength } = this
    for (let channel = 0; channel < block.length; channel++) {
      const samples = block[channel]!
      const end = Math.min(samples.length, fadeLength - position)
      for (let i = 0; i < end; i++) samples[i]! *= gains[position + i]!
    }
    this.advance(block)
  }

  /** Overwrites the block without reading it. */
  private fadeOut(block: readonly Float32Array[]): void {
    const { gains, position, fadeLength } = this
    for (let channel = 0; channel < block.length; channel++) {
      const samples = block[channel]!
      const last = this.last[channel]!
      const end = Math.min(samples.length, fadeLength - position)
      for (let i = 0; i < end; i++) samples[i] = last * (1 - gains[position + i]!)
      samples.fill(0, end)
    }
    if (position === fadeLength) return
    this.advance(block)
    if (this.position < fadeLength) return
    this.last.fill(0)
    if (!this.releasing) this.onStatus({ state: 'muted', peak: this.mutePeak })
  }

  private advance(block: readonly Float32Array[]): void {
    this.position = Math.min(this.position + block[0]!.length, this.fadeLength)
  }
}

/** The highest absolute value on any channel, or infinity if there is a NaN. */
function peakOf(block: readonly Float32Array[]): number {
  let peak = 0
  for (let channel = 0; channel < block.length; channel++) {
    const samples = block[channel]!
    for (let i = 0; i < samples.length; i++) {
      const level = Math.abs(samples[i]!)
      if (level > peak) peak = level
      else if (Number.isNaN(level)) return Infinity
    }
  }
  return peak
}

function clamp(block: readonly Float32Array[]): void {
  for (let channel = 0; channel < block.length; channel++) {
    const samples = block[channel]!
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.max(-fullScale, Math.min(fullScale, samples[i]!))
    }
  }
}
