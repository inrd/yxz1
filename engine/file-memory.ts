import { fileFields, maxFileSamples } from '../runtime/abi'

/** The samples of an audio file, at the sample rate of the patch. What is the same object is in the memory only once. */
export interface AudioFileData {
  left: Float32Array
  /** The same as the left side for a mono file. */
  right: Float32Array
}

const integerBytes = 4
const sampleBytes = 4
const pageBytes = 65536

/** Whether the files are too long for one patch. */
export function areFilesTooLong(files: readonly (AudioFileData | null)[]): boolean {
  return countSamples(files) > maxFileSamples
}

/**
 * Creates the memory from which a patch reads its audio files, as described at `fileFields`. Null stands for one that is
 * missing. `counts` tells for the first file of each list how many of them are picked. The memory is shared, so posting it to
 * the audio thread copies nothing. Throws if the files are too long.
 */
export function createFileMemory(files: readonly (AudioFileData | null)[], counts: ReadonlyMap<number, number> = new Map()): WebAssembly.Memory {
  if (areFilesTooLong(files)) throw new Error(`The audio files of a patch can have up to ${maxFileSamples} samples together, and these have more`)
  const headerBytes = files.length * fileFields * integerBytes
  const pages = Math.max(1, Math.ceil((headerBytes + countSamples(files) * sampleBytes) / pageBytes))
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages, shared: true })
  const header = new Int32Array(memory.buffer, 0, files.length * fileFields)
  const addresses = new Map<AudioFileData | null, number>()
  let end = headerBytes
  for (const file of new Set(files)) {
    const length = getLength(file)
    addresses.set(file, end)
    if (file && file.left.length > 0) {
      new Float32Array(memory.buffer, end, length).set(file.left)
      new Float32Array(memory.buffer, end + length * sampleBytes, length).set(file.right)
    }
    end += 2 * length * sampleBytes
  }
  for (const [i, file] of files.entries()) header.set([addresses.get(file)!, getLength(file), Math.max(1, counts.get(i) ?? 1)], i * fileFields)
  return memory
}

/** That of each side, which is never 0. */
function getLength(file: AudioFileData | null): number {
  return Math.max(1, file?.left.length ?? 0)
}

/** What counts towards `maxFileSamples`. */
export function countSamples(files: readonly (AudioFileData | null)[]): number {
  return Array.from(new Set(files)).reduce((sum, file) => sum + 2 * getLength(file), 0)
}
