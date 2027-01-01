import { rampSeconds, rampTo } from '../engine/ramp'

/** A file that is heard. */
export interface PlayingPreview {
  /** After this, its end has no effect any more. */
  stop: () => void
  /** How much of it was heard, from 0 to 1. */
  getProgress: () => number
}

export interface AudioPreviewOptions {
  /** Resolves to null if the file is not here. */
  load: (id: string) => Promise<AudioBuffer | null>
  /** Plays a file once. */
  play: (audio: AudioBuffer, onEnd: () => void) => PlayingPreview
  /** Called when another file is previewed, or none. */
  onChange: () => void
}

/** Lets the user hear a kept audio file, one at a time, without feeding the patch with it. */
export class AudioPreview {
  private previewedId = ''
  private playing: PlayingPreview | null = null
  /** Counts the starts and stops, so that a file that took long to load knows whether it is still wanted. */
  private changes = 0

  constructor(private readonly options: AudioPreviewOptions) {}

  /** The id of the file that plays or is about to, or an empty text. */
  get id(): string {
    return this.previewedId
  }

  /** How much of the file was heard, from 0 to 1. */
  get progress(): number {
    return this.playing?.getProgress() ?? 0
  }

  /** Starts a file, or stops it if it is the one that plays. Resolves to false if it is not here. */
  async toggle(id: string): Promise<boolean> {
    const isStop = id === this.previewedId
    this.change(isStop ? '' : id)
    if (isStop) return true
    const change = this.changes
    let audio: AudioBuffer | null = null
    try {
      audio = await this.options.load(id)
    } catch {
      // As if it was not here.
    }
    if (change !== this.changes) return true
    if (!audio) {
      this.stop()
      return false
    }
    this.playing = this.options.play(audio, () => {
      if (change === this.changes) this.stop()
    })
    return true
  }

  stop(): void {
    if (this.previewedId !== '') this.change('')
  }

  private change(id: string): void {
    this.changes++
    this.playing?.stop()
    this.playing = null
    this.previewedId = id
    this.options.onChange()
  }
}

/** Where previews are heard. It is not that of the engine, so they also work while DSP is off, and are never recorded. */
export class PreviewOutput {
  private context: AudioContext | undefined
  private volume: GainNode | undefined
  private gain = 0
  private suspendTimer: ReturnType<typeof setTimeout> | undefined

  /** In dB, at most 0. */
  setVolume(level: number): void {
    this.gain = 10 ** (Math.min(level, 0) / 20)
    if (this.volume) rampTo(this.volume.gain, this.gain, this.context!)
  }

  play(audio: AudioBuffer, onEnd: () => void): PlayingPreview {
    clearTimeout(this.suspendTimer)
    const context = (this.context ??= new AudioContext())
    if (!this.volume) {
      this.volume = new GainNode(context, { gain: this.gain })
      this.volume.connect(context.destination)
    }
    context.resume().catch(() => {})
    const source = new AudioBufferSourceNode(context, { buffer: audio })
    const fade = new GainNode(context)
    source.connect(fade).connect(this.volume)
    source.addEventListener('ended', () => {
      fade.disconnect()
      onEnd()
    })
    source.start()
    // The time stands still until the context runs.
    const start = context.currentTime
    return {
      stop: () => {
        rampTo(fade.gain, 0, context)
        source.stop(context.currentTime + 10 * rampSeconds)
        clearTimeout(this.suspendTimer)
        this.suspendTimer = setTimeout(() => context.suspend(), 1000)
      },
      getProgress: () => Math.min((context.currentTime - start) / audio.duration, 1),
    }
  }
}
