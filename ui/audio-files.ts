import { findAudioId, type AudioLibrary, type SavedAudio } from './audio-library'
import { createShape } from './audio-shape'
import type { AudioStorage } from './audio-storage'

export interface AudioFilesOptions {
  library: AudioLibrary
  storage: AudioStorage
  /** Rejects if the bytes have no audio that the browser can read. May leave the buffer empty. */
  decode: (bytes: ArrayBuffer) => Promise<AudioBuffer>
  /** Called after a file was added. */
  onAdd: () => void
}

export interface AddedAudio {
  audio: AudioBuffer
  saved: SavedAudio
  /** Whether it is still there after a reload. */
  isKept: boolean
}

/** How many samples of decoded files are kept for the next time, those of all channels together. Takes 200 MB. */
const maxKeptSamples = 50_000_000

/** The audio files that the browser keeps, with their names, and decoded. */
export class AudioFiles {
  /** Those used last come last. */
  private readonly decoded = new Map<string, AudioBuffer>()
  /** Those that the storage did not take. They only last as long as the page. */
  private readonly unkept = new Map<string, Blob>()
  /** Those without a shape that were tried already. */
  private readonly tried = new Set<string>()
  private isFindingShapes = false

  constructor(private readonly options: AudioFilesOptions) {}

  get library(): AudioLibrary {
    return this.options.library
  }

  /** Keeps a file, unless the same one is there already. Rejects with a message for the user if it has no audio. */
  async add(file: File): Promise<AddedAudio> {
    const bytes = await file.arrayBuffer()
    const id = await findAudioId(bytes)
    let audio = this.decoded.get(id)
    try {
      audio ??= await this.options.decode(bytes)
    } catch {
      throw new Error(`${file.name} cannot be read as audio`)
    }
    this.remember(id, audio)
    let isKept = true
    try {
      // First, so that there is never a name without a file.
      await this.options.storage.write(id, file)
    } catch {
      this.unkept.set(id, file)
      isKept = false
    }
    // It may have been missing until now.
    this.tried.delete(id)
    const saved = this.library.add(id, file.name, findShape(audio))
    this.options.onAdd()
    return { audio, saved, isKept }
  }

  /** The file itself, by its id. Null if it is not here. */
  async read(id: string): Promise<File | null> {
    const saved = this.library.get(id)
    const blob = saved && (this.unkept.get(id) ?? (await this.options.storage.read(id)))
    return blob ? new File([blob], saved.name + saved.extension) : null
  }

  /** The audio of a file, by its id. Null if it is not here. */
  async load(id: string): Promise<AudioBuffer | null> {
    if (!this.library.get(id)) return null
    const known = this.decoded.get(id)
    const file = known ? null : await this.read(id)
    if (!known && !file) return null
    try {
      const audio = known ?? (await this.options.decode(await file!.arrayBuffer()))
      this.remember(id, audio)
      return audio
    } catch {
      return null
    }
  }

  /**
   * Finds the shapes of the files that have none yet, such as those from an earlier version, one after the other. Calls `onShape`
   * after each. They are not remembered, or they would take the place of those in use.
   */
  async findShapes(onShape: () => void): Promise<void> {
    if (this.isFindingShapes) return
    this.isFindingShapes = true
    try {
      for (const { id, shape } of this.library.list()) {
        if (shape !== '' || this.tried.has(id)) continue
        this.tried.add(id)
        const audio = this.decoded.get(id) ?? (await this.decode(id))
        // It may have another name by now, or be gone.
        const saved = this.library.get(id)
        if (!audio || !saved) continue
        this.library.update(id, { ...saved, shape: findShape(audio) })
        onShape()
      }
    } finally {
      this.isFindingShapes = false
    }
  }

  /** Null if it is not here or cannot be read. */
  private async decode(id: string): Promise<AudioBuffer | null> {
    try {
      const file = await this.read(id)
      return file && (await this.options.decode(await file.arrayBuffer()))
    } catch {
      return null
    }
  }

  private remember(id: string, audio: AudioBuffer): void {
    this.decoded.delete(id)
    this.decoded.set(id, audio)
    let samples = this.decoded.values().reduce((sum, { length, numberOfChannels }) => sum + length * numberOfChannels, 0)
    for (const [oldest, { length, numberOfChannels }] of this.decoded) {
      if (samples <= maxKeptSamples || oldest === id) break
      this.decoded.delete(oldest)
      samples -= length * numberOfChannels
    }
  }
}

const findShape = (audio: AudioBuffer) => createShape(Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel)))
