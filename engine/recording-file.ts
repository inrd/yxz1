import type { RecordingReader } from './recording-ring'
import { createWavHeader, encodeSamples, getFrameBytes, getHeaderBytes, getMaxFrames, type WavFormat } from './wav'

/** The part of a `FileSystemSyncAccessHandle` in use. */
export interface WritableFile {
  /** Returns the number of bytes written. */
  write(bytes: Uint8Array<ArrayBuffer>, options: { at: number }): number
  truncate(size: number): void
}

/** The user stopped it, the file has the largest size that is possible, or the disk has no more room. */
export type RecordingEnd = 'stopped' | 'full' | 'noSpace'

export interface RecordingSummary {
  end: RecordingEnd
  /** Per channel. */
  samples: number
  /** How many of them are silent because the file could not be written in time. */
  lostSamples: number
}

/** The most samples per channel that are written at once. */
const chunkLength = 2 ** 14

/** Writes a recording to an empty file, as a WAV. */
export class RecordingFile {
  private samples = 0
  private lostSamples = 0
  private end: RecordingEnd = 'stopped'
  private readonly maxSamples: number
  private readonly headerBytes: number
  private readonly frameBytes: number
  private readonly chunk: readonly Float32Array[]
  private readonly bytes: Uint8Array<ArrayBuffer>

  constructor(
    private readonly file: WritableFile,
    private readonly reader: RecordingReader,
    private readonly format: WavFormat,
    private readonly channels: number,
    private readonly sampleRate: number,
    maxSamples = getMaxFrames(format, channels),
  ) {
    this.maxSamples = maxSamples
    this.headerBytes = getHeaderBytes(format)
    this.frameBytes = getFrameBytes(format, channels)
    this.chunk = Array.from({ length: channels }, () => new Float32Array(chunkLength))
    this.bytes = new Uint8Array(chunkLength * this.frameBytes)
  }

  /** Writes all that was recorded since the last call. Returns false if the file cannot take more. */
  update(): boolean {
    // Also what comes in meanwhile, which does not take long.
    while (this.end === 'stopped') {
      if (this.samples === this.maxSamples) this.end = 'full'
      const frames = Math.min(this.reader.position - this.samples, chunkLength, this.maxSamples - this.samples)
      if (frames === 0) break
      const lost = this.reader.read(this.samples, frames, this.chunk)
      encodeSamples(this.chunk, frames, this.format, this.bytes)
      if (!this.write(this.bytes.subarray(0, frames * this.frameBytes), this.headerBytes + this.samples * this.frameBytes)) {
        this.end = 'noSpace'
        break
      }
      this.samples += frames
      this.lostSamples += lost
    }
    return this.end === 'stopped'
  }

  /** Writes the rest and the header. Without any samples, the file stays empty. */
  finish(): RecordingSummary {
    this.update()
    const { end, samples, lostSamples } = this
    const size = samples === 0 ? 0 : this.headerBytes + samples * this.frameBytes
    // Without what was only written in part. An odd size gets the byte that it needs.
    this.file.truncate(size + (size % 2))
    // Its place is part of the file already, so it needs no more room.
    if (samples > 0) this.file.write(createWavHeader(this.format, this.channels, this.sampleRate, samples), { at: 0 })
    return { end, samples, lostSamples }
  }

  private write(bytes: Uint8Array<ArrayBuffer>, at: number): boolean {
    try {
      return this.file.write(bytes, { at }) === bytes.length
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError') return false
      throw error
    }
  }
}
