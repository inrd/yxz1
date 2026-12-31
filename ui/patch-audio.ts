import { areFilesTooLong, countSamples, createFileMemory, type AudioFileData } from '../engine/file-memory'
import { maxFileSamples, type ParamInfo } from '../runtime/abi'
import type { AudioFiles } from './audio-files'
import { listFiles, type ParamValuesByName } from './param-values'

/** What a patch reads its audio files from. */
export interface PreparedAudio {
  /** Missing if the patch has no files. */
  memory?: WebAssembly.Memory
  /** Why it plays without its files, or null. */
  problem: string | null
  /** How many samples the files have, as they count towards the limit, also if these are too many. */
  samples: number
}

const nothing: PreparedAudio = { problem: null, samples: 0 }

/** Gets the audio files of a patch ready, and keeps them for its next version, so that they are not copied again. */
export class PatchAudio {
  private last: { ids: readonly (string | null)[]; counts: ReadonlyMap<number, number>; prepared: PreparedAudio } | null = null

  constructor(private readonly files: Pick<AudioFiles, 'load' | 'library'>) {}

  /** Gives the same memory as the last time if the files are the same. One that is missing or cannot be read is silent. */
  async prepare(params: readonly ParamInfo[], values: ParamValuesByName): Promise<PreparedAudio> {
    const picked = params.flatMap((param) => (param.isFile ? [{ param, files: listFiles(values.get(param.name)).slice(0, param.count ?? 1) }] : []))
    if (picked.length === 0) return nothing
    // One for each file that there can be, because each has a number of its own.
    const ids = picked.flatMap(({ param, files }) =>
      Array.from({ length: param.count ?? 1 }, (_, i) => (files[i] && this.files.library.get(files[i].audio) ? files[i].audio : null)),
    )
    // One that is missing still counts, so that the others keep their places.
    const counts = new Map(picked.flatMap(({ param, files }) => (param.count === undefined ? [] : [[param.file, files.length]])))
    const isLast = (ids: readonly (string | null)[]) => this.last !== null && isSameList(ids, this.last.ids) && isSameList([...counts].flat(), [...this.last.counts].flat())
    if (isLast(ids)) return this.last!.prepared
    // The same file can be in a list more than once.
    const loads = new Map(Array.from(new Set(ids.filter((id) => id !== null)), (id) => [id, this.files.load(id)]))
    const loaded = await Promise.all(ids.map((id) => (id === null ? null : loads.get(id)!)))
    const loadedIds = ids.map((id, i) => (loaded[i] ? id : null))
    if (isLast(loadedIds)) return this.last!.prepared
    // The same file is a single object, so that it takes up memory only once.
    const sides = new Map(loaded.flatMap((buffer, i) => (buffer ? [[ids[i]!, readSides(buffer)]] : [])))
    const audio = ids.map((id) => (id === null ? null : (sides.get(id) ?? null)))
    const prepared = createPrepared(audio, counts)
    this.last = { ids: loadedIds, counts, prepared }
    return prepared
  }
}

/** All of the files are silent if there is a problem. */
function createPrepared(audio: readonly (AudioFileData | null)[], counts: ReadonlyMap<number, number>): PreparedAudio {
  const memory = createFileMemory(audio.map(() => null), counts)
  const samples = countSamples(audio.filter((file) => file !== null))
  if (areFilesTooLong(audio)) return { memory, samples, problem: `The audio files of a patch can have up to ${maxFileSamples} samples together, which is about 10 minutes, and these are longer` }
  try {
    return { memory: createFileMemory(audio, counts), samples, problem: null }
  } catch {
    return { memory, samples, problem: 'There is not enough memory for the audio files' }
  }
}

function readSides(buffer: AudioBuffer): AudioFileData {
  return { left: buffer.getChannelData(0), right: buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0) }
}

function isSameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}
