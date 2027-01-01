import { isShape } from './audio-shape'
import { removeExtension } from './download'
import { SavedLibrary, type ContentType, type KeyValueStorage, type Saved, type SavedKind } from './saved-library'

/** What is known about an audio file, apart from its name. The audio itself is in an `AudioStorage`. */
export interface AudioContent {
  /** That of the file that it came from, such as ".wav", for a download. Empty if it had none. */
  extension: string
  /** What `createShape` gives for it, for the list. Empty until it was decoded. */
  shape: string
}

/** The id is that of `findAudioId`, so the same file always has the same one, in every browser. */
export type SavedAudio = Saved<AudioContent>

export const audioKind: SavedKind = {
  noun: 'file',
  plural: 'files',
  prefix: 'yxz1.audio.',
  defaultName: 'Audio',
  isNameInCode: false,
}

const audioContent: ContentType<AudioContent> = {
  copy: ({ extension, shape }) => ({ extension, shape }),
  format: ({ extension, shape }) => ({ extension, ...(shape !== '' && { shape }) }),
  parse: ({ extension, shape }) => ({ extension: typeof extension === 'string' ? extension : '', shape: isShape(shape) ? shape : '' }),
}

/** The names of the audio files that the browser keeps. */
export class AudioLibrary extends SavedLibrary<AudioContent> {
  constructor(storage: KeyValueStorage | null) {
    super(storage, audioKind, audioContent)
  }

  /** Adds a file by its id, or returns the one that is there already, whatever name that has. */
  add(id: string, fileName: string, shape = ''): SavedAudio {
    const [name, extension] = removeExtension(fileName)
    return this.get(id) ?? this.restore({ id, name: this.tidyName(name), extension, shape })
  }
}

/** Stands for the content of a file: the first half of its SHA-256, in hexadecimal digits. */
export async function findAudioId(bytes: ArrayBuffer): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Whether anything, also from outside, can be the id of a file. */
export function isAudioId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{32}$/.test(value)
}
