import { areFilesTooLong, createFileMemory, type AudioFileData } from '../engine/file-memory'
import { maxFileSamples, type ParamInfo } from '../runtime/abi'
import type { AudioFiles } from './audio-files'
import { isFileValue, type ParamValuesByName } from './param-values'

/** What a patch reads its audio files from. */
export interface PreparedAudio {
  /** Missing if the patch has no files. */
  memory?: WebAssembly.Memory
  /** Why it plays without its files, or null. */
  problem: string | null
}

const nothing: PreparedAudio = { problem: null }

/** Gets the audio files of a patch ready, and keeps them for its next version, so that they are not copied again. */
export class PatchAudio {
  private last: { ids: readonly (string | null)[]; prepared: PreparedAudio } | null = null

  constructor(private readonly files: Pick<AudioFiles, 'load' | 'library'>) {}

  /** Gives the same memory as the last time if the files are the same. One that is missing or cannot be read is silent. */
  async prepare(params: readonly ParamInfo[], values: ParamValuesByName): Promise<PreparedAudio> {
    const picked = params.filter(({ isFile }) => isFile).map(({ name }) => values.get(name))
    if (picked.length === 0) return nothing
    const ids = picked.map((value) => (isFileValue(value) && this.files.library.get(value.audio) ? value.audio : null))
    if (this.last && isSameList(ids, this.last.ids)) return this.last.prepared
    const loaded = await Promise.all(ids.map(async (id) => (id === null ? null : this.files.load(id))))
    const loadedIds = ids.map((id, i) => (loaded[i] ? id : null))
    if (this.last && isSameList(loadedIds, this.last.ids)) return this.last.prepared
    const audio = loaded.map((buffer) => buffer && readSides(buffer))
    const prepared = createPrepared(audio)
    this.last = { ids: loadedIds, prepared }
    return prepared
  }
}

/** All of the files are silent if there is a problem. */
function createPrepared(audio: readonly (AudioFileData | null)[]): PreparedAudio {
  const memory = createFileMemory(audio.map(() => null))
  if (areFilesTooLong(audio)) return { memory, problem: `The audio files of a patch can have up to ${maxFileSamples} samples together, which is about 10 minutes, and these are longer` }
  try {
    return { memory: createFileMemory(audio), problem: null }
  } catch {
    return { memory, problem: 'There is not enough memory for the audio files' }
  }
}

function readSides(buffer: AudioBuffer): AudioFileData {
  return { left: buffer.getChannelData(0), right: buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0) }
}

function isSameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}
