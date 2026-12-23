import type { Engine } from '../engine/engine'

export interface FilePlayerOptions {
  /** Rejects if the file has no audio that the browser can read. */
  decode: (file: File) => Promise<AudioBuffer>
}

type PlayingEngine = Pick<Engine, 'setFile'>

/** The audio file that feeds the patch while it is selected. It is only kept until the page is closed. */
export class FilePlayer {
  private engine: PlayingEngine | undefined
  private isSelected = false
  private audio: AudioBuffer | null = null
  /** Counts the files that were loaded, or failed to. */
  private loads = 0

  constructor(private readonly options: FilePlayerOptions) {}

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
   * Replaces the file, and crossfades to it if it is selected. Resolves to its audio, or to null if
   * another one was loaded in the meantime. If it cannot be read, this rejects, and the previous one stays.
   */
  async load(file: File): Promise<AudioBuffer | null> {
    const load = ++this.loads
    try {
      const audio = await this.options.decode(file)
      if (load !== this.loads) return null
      this.audio = audio
    } catch {
      if (load !== this.loads) return null
      throw new Error(`${file.name} cannot be read as audio`)
    }
    this.play()
    return this.audio
  }

  private play(): void {
    this.engine?.setFile(this.isSelected ? this.audio : null)
  }
}
