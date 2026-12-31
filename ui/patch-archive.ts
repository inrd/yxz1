import { fileNameReplacements, removeExtension, replaceChars, restoreChars } from './download'
import type { PatchFile } from './patch-files'
import { createZip, readZip } from './zip'

/** In a zip. All that it has is audio, whatever the extension. */
const audioFolder = 'audio'

export interface ArchiveAudio {
  /** With its extension. */
  name: string
  /** Rejects with a message for the user if it is damaged. */
  read: () => Promise<File>
}

/** What a zip has for the import. */
export interface Archive {
  files: PatchFile[]
  audio: ArchiveAudio[]
}

export const isArchive = (name: string) => /\.zip$/i.test(name)

/** A zip with a file as it would be exported without the audio, and the audio files exactly as they were added. */
export async function exportArchive({ name, text }: PatchFile, audio: readonly File[], date: Date): Promise<{ name: string; content: Blob }> {
  const files = audio.map((file) => ({ name: `${audioFolder}/${replaceChars(file.name, fileNameReplacements)}`, content: file }))
  return { name: `${removeExtension(name)[0]}.zip`, content: await createZip([{ name, content: new Blob([text]) }, ...files], date) }
}

/** The other way round, also after somebody unpacked the zip and packed it again. Rejects with a message for the user if it has nothing to import. */
export async function readArchive(file: File): Promise<Archive> {
  const entries = await readZip(file).catch(() => {
    throw new Error(`"${file.name}" is not a zip file that can be read, or it is damaged`)
  })
  const read = (entry: (typeof entries)[number], name: string) =>
    entry.read().catch(() => {
      throw new Error(`"${name}" in "${file.name}" is damaged`)
    })
  const archive: Archive = { files: [], audio: [] }
  for (const entry of entries) {
    // Some systems take the accents off the letters.
    const folders = entry.name.normalize('NFC').split('/')
    const name = folders.pop()!
    // What macOS adds for itself.
    if (folders[0] === '__MACOSX' || name === '.DS_Store') continue
    if (folders.at(-1) === audioFolder) archive.audio.push({ name: restoreChars(name), read: async () => new File([await read(entry, name)], restoreChars(name)) })
    else if (/\.(txt|json)$/i.test(name)) archive.files.push({ name, text: await (await read(entry, name)).text() })
  }
  if (archive.files.length + archive.audio.length === 0) throw new Error(`"${file.name}" has no patches or audio files`)
  return archive
}
