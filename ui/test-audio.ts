import { AudioFiles } from './audio-files'
import { AudioLibrary } from './audio-library'

/**
 * Audio files without a browser. Each has as many samples as bytes, with the values of these, and is mono. Only an empty one cannot be
 * read as audio.
 */
export function createTestAudio({ isFull = false } = {}) {
  const stored = new Map<string, Blob>()
  const library = new AudioLibrary(null)
  let decodings = 0
  const files = new AudioFiles({
    library,
    storage: {
      async write(id, file) {
        if (isFull) throw new DOMException('Full', 'QuotaExceededError')
        stored.set(id, file)
      },
      read: async (id) => stored.get(id) ?? null,
    },
    async decode(bytes) {
      decodings++
      if (bytes.byteLength === 0) throw new Error('No audio')
      const samples = Float32Array.from(new Uint8Array(bytes))
      return { length: samples.length, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer
    },
    onAdd() {},
  })
  return { files, library, stored, countDecodings: () => decodings }
}
