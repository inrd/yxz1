/** How the samples are stored: as integers with this many bits, or as 32 bit floats, exactly as they were computed. */
export type WavFormat = '16' | '24' | '32f'

export const wavFormats: readonly WavFormat[] = ['16', '24', '32f']

const bytesPerSample: Readonly<Record<WavFormat, number>> = { '16': 2, '24': 3, '32f': 4 }

/** The codes of the format in the file, for integers and floats. */
const integerCode = 1
const floatCode = 3

/** Of a frame, which is a sample of each channel. */
export const getFrameBytes = (format: WavFormat, channels: number) => channels * bytesPerSample[format]

export const getHeaderBytes = (format: WavFormat) => (format === '32f' ? 58 : 44)

/** How many frames fit into a file, because it keeps its size as a `u32`. */
export function getMaxFrames(format: WavFormat, channels: number): number {
  // One byte less, for the padding.
  return Math.floor((2 ** 32 - 1 - getHeaderBytes(format) - 1) / getFrameBytes(format, channels))
}

/**
 * What stands in front of the samples. It has their number, so for a file that is written while it grows, it comes
 * last. After an odd number of bytes, the file needs another one, which is 0.
 */
export function createWavHeader(format: WavFormat, channels: number, sampleRate: number, frames: number): Uint8Array<ArrayBuffer> {
  const headerBytes = getHeaderBytes(format)
  const frameBytes = getFrameBytes(format, channels)
  const dataBytes = frames * frameBytes
  const isFloat = format === '32f'
  const header = new Uint8Array(headerBytes)
  const view = new DataView(header.buffer)
  let offset = 0
  const text = (value: string) => {
    for (const char of value) view.setUint8(offset++, char.charCodeAt(0))
  }
  const u16 = (value: number) => {
    view.setUint16(offset, value, true)
    offset += 2
  }
  const u32 = (value: number) => {
    view.setUint32(offset, value, true)
    offset += 4
  }
  text('RIFF')
  u32(headerBytes - 8 + dataBytes + (dataBytes % 2))
  text('WAVEfmt ')
  u32(isFloat ? 18 : 16)
  u16(isFloat ? floatCode : integerCode)
  u16(channels)
  u32(sampleRate)
  u32(sampleRate * frameBytes)
  u16(frameBytes)
  u16(8 * bytesPerSample[format])
  if (isFloat) {
    // Anything but integers has the size of an extension, which is empty, and the number of frames.
    u16(0)
    text('fact')
    u32(4)
    u32(frames)
  }
  text('data')
  u32(dataBytes)
  return header
}

/**
 * Writes the first `frames` samples of each channel to the start of the target, in turns. Integers are rounded, and limited to
 * full scale. With 16 bits, the rounding could be heard in quiet passages as a distortion, so noise of that size is added
 * before it, except to silence.
 */
export function encodeSamples(channels: readonly Float32Array[], frames: number, format: WavFormat, target: Uint8Array<ArrayBuffer>, random = Math.random): void {
  const view = new DataView(target.buffer, target.byteOffset, target.byteLength)
  let offset = 0
  for (let i = 0; i < frames; i++) {
    for (const samples of channels) {
      const sample = samples[i]!
      if (format === '32f') view.setFloat32(offset, sample, true)
      else if (format === '16') view.setInt16(offset, sample === 0 ? 0 : toInteger(sample, 2 ** 15, random() - random()), true)
      else {
        const value = toInteger(sample, 2 ** 23, 0)
        view.setUint16(offset, value & 0xffff, true)
        view.setInt8(offset + 2, value >> 16)
      }
      offset += bytesPerSample[format]
    }
  }
}

const toInteger = (sample: number, scale: number, noise: number) => Math.max(-scale, Math.min(scale - 1, Math.round(sample * scale + noise)))
