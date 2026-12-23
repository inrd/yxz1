import type { Engine } from '../engine/engine'
import type { LoopTiming } from '../engine/file-loop'
import type { StretchSettings } from './file-stretch'

export interface FileSettings extends StretchSettings {
  /** Makes the file play along with the transport. The ratio has to suit it. */
  timing: LoopTiming | null
}

export interface FilePlayerOptions {
  /** Rejects if the file has no audio that the browser can read. */
  decode: (file: File) => Promise<AudioBuffer>
  /** Returns the settings for a new file of this duration, in seconds. */
  chooseSettings: (duration: number) => FileSettings
  /** Returns the same audio if there is nothing to stretch. */
  stretch: (audio: AudioBuffer, settings: StretchSettings) => AudioBuffer
}

type PlayingEngine = Pick<Engine, 'setFile'>

/** The audio file that feeds the patch while it is selected. It is only kept until the page is closed. */
export class FilePlayer {
  private engine: PlayingEngine | undefined
  private isSelected = false
  /** As it was decoded. */
  private original: AudioBuffer | null = null
  /** Stretched, as it plays. */
  private audio: AudioBuffer | null = null
  private timing: LoopTiming | null = null
  /** Counts the files that were loaded, or failed to. */
  private loads = 0

  constructor(private readonly options: FilePlayerOptions) {}

  /** In seconds, without the stretch. 0 without a file. */
  get originalDuration(): number {
    return this.original?.duration ?? 0
  }

  /** From now on, files play on this engine. */
  start(engine: PlayingEngine): void {
    this.engine = engine
    this.play()
  }

  /** A file that already plays just goes on. Otherwise it starts from its beginning. */
  select(isSelected: boolean): void {
    if (isSelected === this.isSelected) return
    this.isSelected = isSelected
    this.play()
  }

  /**
   * Replaces the file, and crossfades to it if it is selected. Resolves to its audio as it plays,
   * or to null if another one was loaded in the meantime. If it cannot be read, this rejects, and the previous one stays.
   */
  async load(file: File): Promise<AudioBuffer | null> {
    const load = ++this.loads
    try {
      const audio = await this.options.decode(file)
      if (load !== this.loads) return null
      this.original = audio
    } catch {
      if (load !== this.loads) return null
      throw new Error(`${file.name} cannot be read as audio`)
    }
    const settings = this.options.chooseSettings(this.original.duration)
    this.audio = this.options.stretch(this.original, settings)
    this.timing = settings.timing
    this.play()
    return this.audio
  }

  /**
   * Stretches the file. If it plays, it goes on at the same place, or where the transport is if it has a timing.
   * Returns its audio as it plays, or null without a file.
   */
  stretch(settings: FileSettings): AudioBuffer | null {
    if (!this.original) return null
    const audio = this.options.stretch(this.original, settings)
    const { timing } = settings
    if (audio === this.audio && isSameTiming(timing, this.timing)) return audio
    this.audio = audio
    this.timing = timing
    if (this.isSelected) this.engine?.setFile(audio, true, timing)
    return audio
  }

  private play(): void {
    this.engine?.setFile(this.isSelected ? this.audio : null, false, this.timing)
  }
}

function isSameTiming(a: LoopTiming | null, b: LoopTiming | null): boolean {
  return a?.beats === b?.beats && a?.tempo === b?.tempo
}
