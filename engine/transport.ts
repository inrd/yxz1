import { defaultTempo } from '../runtime/abi'

export interface TransportSettings {
  /** In beats per minute, above 0. */
  tempo: number
  isPlaying: boolean
}

/** What a patch is told before each block. */
export interface TransportState extends Readonly<TransportSettings> {
  /** Where the block starts, in beats. */
  readonly beats: number
}

/**
 * The tempo and the position that everything on the audio thread shares. The position follows from the
 * number of the sample, so whoever asks in the same block gets the same one, and it does not drift.
 */
export class Transport implements TransportState {
  tempo = defaultTempo
  isPlaying = false
  beats = 0
  /** The sample and the position from which the current settings count. */
  private originFrame = 0
  private originBeats = 0

  constructor(private readonly sampleRate: number) {}

  /**
   * Applies from this sample on. Another tempo goes on from the same position. Playing starts from the
   * beginning, and the position stands still once that stops.
   */
  set({ tempo, isPlaying }: TransportSettings, frame: number): void {
    this.moveTo(frame)
    if (isPlaying && !this.isPlaying) this.beats = 0
    this.tempo = tempo
    this.isPlaying = isPlaying
    this.originFrame = frame
    this.originBeats = this.beats
  }

  /** Runs on the audio thread before every block, which starts with this sample. */
  moveTo(frame: number): void {
    if (this.isPlaying) this.beats = this.originBeats + ((frame - this.originFrame) * this.tempo) / 60 / this.sampleRate
  }
}
